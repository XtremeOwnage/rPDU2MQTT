using Microsoft.Extensions.Hosting;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Flow;

namespace rPDU2MQTT.Services;

/// <summary>Derives energy (kWh) from the power readings already being collected.</summary>
public sealed class EnergyAggregationService : BackgroundService, IFlowValueSource, Core.Flow.IPeriodTotalsReady, Core.Flow.IPeriodTotalsOrigin
{
    private const string PowerMetric = "realpower";
    private const string EnergyMetric = "energy";

    private readonly Config cfg;
    private readonly IFlowValueSource upstream;
    private readonly IEnergyStore store;
    private readonly Core.ISnapshotCache? snapshots;
    private readonly Core.LeaderState? leader;
    private readonly TimeZoneInfo zone;
    private volatile Dictionary<string, EnergyState> states = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Nodes whose device zeroes its energy counter each day (<c>Accumulation: period</c>).</summary>
    private readonly HashSet<string> dailyCounters;

    /// <summary>Recorded readings of a node's metric between two instants, oldest first.</summary>
    public delegate IReadOnlyList<(DateTime At, double Value)> HistoryReadings(string node, string metric, DateTime fromUtc, DateTime toUtc);

    private readonly HistoryReadings? history;
    private readonly HashSet<string> rebuildTried = new(StringComparer.OrdinalIgnoreCase);

    public EnergyAggregationService(Config cfg, IFlowValueSource upstream, IEnergyStore store, Core.ISnapshotCache? snapshots = null,
                                    Core.LeaderState? leader = null, HistoryReadings? history = null)
    {
        this.cfg = cfg;
        this.history = history;
        this.upstream = upstream;
        this.store = store;
        this.snapshots = snapshots;
        this.leader = leader;
        if (leader is not null)
            leader.SteppingDown += () =>
            {
                if (!loaded) return;
                try { store.Save(states); }
                catch (Exception ex) { Log.Warning($"Could not hand over the energy totals: {ex.Message}"); }
            };
        zone = EnergyPeriod.Resolve(cfg.EnergyFlow.Aggregation.PeriodTimeZone, m => Log.Warning(m));
        dailyCounters = cfg.EnergyFlow.Nodes
            .Where(n => !string.IsNullOrWhiteSpace(n.Id))
            .Where(n => n.AllSources().Any(s => FlowMetricKey.IsPeriod(s.Accumulation)
                                                && string.Equals(s.Metric, EnergyMetric, StringComparison.OrdinalIgnoreCase)))
            .Select(n => n.Id!.Trim())
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
    }

    private bool Integrating => cfg.EnergyFlow.Aggregation.Enabled;
    private bool Periods => cfg.EnergyFlow.Aggregation.TrackPeriods;

    private static readonly string EnergyInMetric = FlowMetricKey.For(EnergyMetric, "in");
    private static readonly string PeriodInMetric = FlowMetricKey.For(EnergyPeriod.Metric, "in");
    private static readonly string DailyCounterInMetric = FlowMetricKey.For(FlowMetricKey.DailyCounter, "in");
    private static readonly string PowerInMetric = FlowMetricKey.For(PowerMetric, "in");
    private static readonly string OwnTotalInMetric = FlowMetricKey.For(FlowMetricKey.OwnEnergyTotal, "in");

    /// <summary>The measurement a PDU reports its own cumulative energy under.</summary>
    private string OutletEnergyMetric
        => string.IsNullOrWhiteSpace(cfg.HASS.EnergyDashboard.EnergyMeasurementType)
            ? EnergyMetric
            : cfg.HASS.EnergyDashboard.EnergyMeasurementType;

    /// <summary>The derived total for a node, if one has been accumulated.</summary>
    public bool TryGetValue(string nodeId, string metric, out double value)
    {
        value = 0;

        // The return lane (battery charge / grid export) is a counter in its own right, daily and lifetime alike.
        var key = nodeId;
        if (metric.StartsWith(FlowMetricKey.OwnEnergyTotal, StringComparison.OrdinalIgnoreCase))
        {
            if (string.Equals(metric, OwnTotalInMetric, StringComparison.OrdinalIgnoreCase)) key += FlowMetricKey.InSuffix;
            else if (!string.Equals(metric, FlowMetricKey.OwnEnergyTotal, StringComparison.OrdinalIgnoreCase)) return false;
            if (!loaded || !states.TryGetValue(key, out var own) || own.LastSampleUtc == default) return false;
            value = own.KWh;
            return true;
        }
        if (string.Equals(metric, PeriodInMetric, StringComparison.OrdinalIgnoreCase))
        {
            key = nodeId + FlowMetricKey.InSuffix;
            metric = EnergyPeriod.Metric;
        }
        else if (string.Equals(metric, EnergyInMetric, StringComparison.OrdinalIgnoreCase))
        {
            key = nodeId + FlowMetricKey.InSuffix;
            metric = EnergyMetric;
        }

        var period = string.Equals(metric, EnergyPeriod.Metric, StringComparison.OrdinalIgnoreCase);
        if (!period && !string.Equals(metric, EnergyMetric, StringComparison.OrdinalIgnoreCase))
            return false;

        if (!states.TryGetValue(key, out var s) || s.LastSampleUtc == default)
            return false;

        if (period ? !Periods : !(Integrating || (s.LastCounterKWh is not null && Periods)))
            return false;

        // A period total is only meaningful once its baseline was captured.
        if (period && (s.PeriodKey is null || s.PeriodPartial || Stale(s)))
            return false;

        // KWh on a counter-observed state is OUR re-based total.
        if (!period && s.LastCounterKWh is not null && !dailyCounters.Contains(nodeId))
            return false;

        value = period ? s.PeriodKWh : s.KWh;
        return true;
    }

    /// <summary>No fresh reading within the gap the integrator still counts.</summary>
    private bool Stale(EnergyState s)
    {
        var agg = cfg.EnergyFlow.Aggregation;
        var limit = Math.Max(agg.MaxGapSeconds, 3 * agg.SampleIntervalSeconds);
        return (newestSampleUtc - Utc(s.LastSampleUtc)).TotalSeconds > limit;
    }

    private static DateTime Utc(DateTime t) => t.Kind == DateTimeKind.Utc ? t : DateTime.SpecifyKind(t, DateTimeKind.Utc);

    private static DateTime Newest(IEnumerable<EnergyState> all)
        => all.Select(x => Utc(x.LastSampleUtc)).DefaultIfEmpty(default).Max();

    /// <summary>The latest sample held, the clock a node's own last sample is judged against.</summary>
    private DateTime newestSampleUtc;

    /// <summary>Continue from wherever the last run got to.</summary>
    /// <param name="mirror">Re-reading another process's totals: say nothing about what did not carry over, since nothing restarted.</param>
    public int LoadTotals(bool mirror = false)
    {
        if (!store.TryLoad(out var read)) return states.Count;
        states = new Dictionary<string, EnergyState>(read, StringComparer.OrdinalIgnoreCase);
        newestSampleUtc = Newest(states.Values);
        loaded = true;
        CarriedOverNodes = states.Count;
        AccumulatingSinceUtc = DateTime.UtcNow;
        if (Periods && CarriedOverNodes == 0 && !mirror)
            Log.Warning($"Daily energy totals did not carry over: the {StoreKind} store held nothing. "
                      + "Today's figures accumulate from now, not from the period boundary — which is what "
                      + "a restart on an ephemeral store does every time it happens.");
        return states.Count;
    }

    /// <summary>How many node states came back from the store, and when today's figures really start.</summary>
    public int CarriedOverNodes { get; private set; }

    public DateTime AccumulatingSinceUtc { get; private set; } = DateTime.UtcNow;

    /// <summary>Where those totals live, named so the fix for losing them is obvious.</summary>
    public string StoreKind => store.GetType().Name switch
    {
        "RedisEnergyStore" => "cache",
        "FileEnergyStore" => "file",
        _ => "memory",
    };

    /// <summary>Whether the carried-over totals are in yet.</summary>
    public bool PeriodTotalsReady => !Periods || loaded;
    private volatile bool loaded;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var agg = cfg.EnergyFlow.Aggregation;
        var carried = LoadTotals();
        Log.Information($"Energy aggregation: sampling power every {agg.SampleIntervalSeconds}s "
                      + $"(gaps over {agg.MaxGapSeconds}s are not counted); carried over {carried} node total(s).");
        if (Periods)
        {
            var hour = agg.PeriodStartHour is >= 0 and <= 23 ? agg.PeriodStartHour : 0;
            Log.Information($"Energy periods: daily totals roll over at {hour:00}:00 {zone.Id} "
                          + $"(next {EnergyPeriod.NextRollover(DateTime.UtcNow, zone, hour):yyyy-MM-dd HH:mm} UTC), so every "
                          + "node's figure covers the same window and the flow roll-up adds up.");
        }

        var maxGap = TimeSpan.FromSeconds(Math.Max(1, agg.MaxGapSeconds));
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(Math.Max(1, agg.SampleIntervalSeconds)));
        try
        {
            do
            {
                try
                {
                    Tick(maxGap, DateTime.UtcNow);
                }
                catch (Exception ex) { Log.Warning($"Energy aggregation pass failed: {ex.Message}"); }
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) { /* shutting down */ }
        finally
        {
            if (Leading && loaded)
                try { store.Save(states); } catch (Exception ex) { Log.Warning($"Could not persist energy totals on shutdown: {ex.Message}"); }
        }
    }

    private bool Leading => leader is null || leader.IsLeader;

    private bool mirroring;

    /// <summary>One timer tick: mirror as a standby, else load if not yet loaded and sample.</summary>
    internal void Tick(TimeSpan maxGap, DateTime now)
    {
        if (!Leading)
        {
            LoadTotals(mirror: true);
            mirroring = true;
            return;
        }
        if (mirroring) { LoadTotals(mirror: true); mirroring = false; }
        else if (!loaded) LoadTotals();
        if (loaded) Sample(maxGap, now);
    }

    /// <summary>One pass: integrate node power, and fold in every outlet's own counter.</summary>
    internal void Sample(TimeSpan maxGap) => Sample(maxGap, DateTime.UtcNow);

    internal void Sample(TimeSpan maxGap, DateTime now)
    {
        var next = new Dictionary<string, EnergyState>(states, StringComparer.OrdinalIgnoreCase);
        var periodKey = Periods ? EnergyPeriod.KeyFor(now, zone, cfg.EnergyFlow.Aggregation.PeriodStartHour) : null;
        DateTime? periodStart = Periods ? EnergyPeriod.PeriodStart(now, zone, cfg.EnergyFlow.Aggregation.PeriodStartHour) : null;
        var sampled = 0;

        static EnergyState Prev(Dictionary<string, EnergyState> d, string k) => d.TryGetValue(k, out var s) ? s : EnergyState.Empty;

        foreach (var node in cfg.EnergyFlow.Nodes)
        {
            var id = node.Id?.Trim();
            if (string.IsNullOrEmpty(id)) continue;

            if (Periods && upstream.TryGetValue(id, EnergyMetric, out var counter))
            {
                next[id] = Rebuild(id, ObserveLifetime(id, "energy", Held(next, node, id, "out", periodKey), counter, now, periodKey, periodStart), now);
                sampled++;
            }
            else if (Periods && (upstream.TryGetValue(id, FlowMetricKey.DailyCounter, out var daily)
                                 || upstream.TryGetValue(id, EnergyPeriod.Metric, out daily)))
            {
                next[id] = EnergyIntegrator.Observe(Held(next, node, id, "out", periodKey), daily, now, periodKey, periodStart);
                sampled++;
            }
            else if (Integrating && upstream.TryGetValue(id, PowerMetric, out var watts))
            {
                next[id] = Bridge(Prev(next, id), watts, now, maxGap, periodKey);
                sampled++;
            }

            var inId = id + FlowMetricKey.InSuffix;
            if (Periods && upstream.TryGetValue(id, EnergyInMetric, out var inCounter))
            {
                next[inId] = Rebuild(inId, ObserveLifetime(id, "energy (in)", Held(next, node, inId, "in", periodKey), inCounter, now, periodKey, periodStart), now);
                sampled++;

                AuditDirection(id, next, now);
            }
            else if (Periods && (upstream.TryGetValue(id, DailyCounterInMetric, out var dailyIn)
                                 || upstream.TryGetValue(id, PeriodInMetric, out dailyIn)))
            {
                next[inId] = EnergyIntegrator.Observe(Held(next, node, inId, "in", periodKey), dailyIn, now, periodKey, periodStart);
                sampled++;
                AuditDirection(id, next, now);
            }
            else if (Integrating && upstream.TryGetValue(id, PowerInMetric, out var wattsIn))
            {
                next[inId] = Bridge(Prev(next, inId), wattsIn, now, maxGap, periodKey);
                sampled++;
            }
        }

        sampled += SampleOutlets(next, periodKey, periodStart, now);

        newestSampleUtc = Newest(next.Values);
        states = next;
        if (sampled > 0) store.Save(next);
    }

    /// <summary>Restores a daily total from the lifetime counter's recorded readings when they show more than is held.</summary>
    internal EnergyState Rebuild(string key, EnergyState s, DateTime now)
    {
        if (s.PeriodKey is null || s.LastCounterKWh is not { } counter || history is null) return s;
        if (s.SourceChangedIn == s.PeriodKey) return s;
        if (!rebuildTried.Add(key + "|" + s.PeriodKey)) return s;

        var start = EnergyPeriod.PeriodStart(now, zone, cfg.EnergyFlow.Aggregation.PeriodStartHour);
        IReadOnlyList<(DateTime At, double Value)> points;
        try { points = history(key, EnergyMetric, start, now); }
        catch (Exception ex) { Log.Warning($"Energy-flow: could not read history to rebuild today's total for '{key}': {ex.Message}"); return s; }

        const double Slack = 0.5;
        var opening = points.Where(p => p.At <= start + EnergyIntegrator.BoundarySlack).Select(p => p.Value).ToList();
        if (opening.Count == 0)
            return Skip("no reading within 15 minutes of the period start");
        var first = opening.Min();
        if (points.Any(p => p.Value < first - Slack) || counter < points.Max(p => p.Value) - Slack)
            return Skip("the counter reset during the period");

        var rise = Math.Max(0, counter - first);
        if (!s.PeriodPartial && rise <= s.PeriodKWh + 0.1) return s;
        Log.Information($"Energy-flow: rebuilt today's total for '{key}' from history: {rise:0.###} kWh since {start:u}.");
        return s with { PeriodStartKWh = s.KWh - rise, PeriodPartial = false };

        EnergyState Skip(string why)
        {
            Log.Information($"Energy-flow: did not rebuild today's total for '{key}' from history: {why}.");
            return s;
        }
    }

    private static EnergyState Bridge(EnergyState prev, double watts, DateTime now, TimeSpan maxGap, string? periodKey)
        => EnergyIntegrator.Accumulate(prev, watts, now, maxGap, periodKey) with { Bridged = prev.LastCounterKWh is not null };

    private static EnergyState Resume(EnergyState prev)
        => prev.Bridged ? prev with { LastCounterKWh = null, PendingResetKWh = null, Bridged = false } : prev;

    /// <summary>What is held for a lane, ready for the next reading of the counter it is bound to now.</summary>
    private static EnergyState Held(Dictionary<string, EnergyState> held, Models.Config.EnergyFlowNode node, string key, string direction, string? periodKey)
        => Resume(EnergyIntegrator.Rebind(held.TryGetValue(key, out var s) ? s : EnergyState.Empty, CounterSource(node, direction), periodKey));

    /// <summary>Identifies the energy binding behind a lane; null when the node has none of its own.</summary>
    internal static string? CounterSource(Models.Config.EnergyFlowNode node, string direction)
    {
        var bound = node.AllSources()
            .Where(s => string.Equals(s.Metric, EnergyMetric, StringComparison.OrdinalIgnoreCase))
            .Where(s => FlowMetricKey.IsSplit(s.Direction)
                        || string.Equals(s.Direction, "in", StringComparison.OrdinalIgnoreCase) == (direction == "in"))
            .Select(s => string.Join('|', new object?[]
            {
                s.Type, s.Accumulation, s.Direction, s.Unit, s.Scale, s.Topic, s.JsonField, s.Connection, s.Register, s.RegisterType,
                s.DataType, s.WordOrder, s.Feed,
                string.Join(',', s.Settings.OrderBy(kv => kv.Key, StringComparer.Ordinal).Select(kv => $"{kv.Key}={kv.Value}")),
            }.Select(v => Convert.ToString(v, System.Globalization.CultureInfo.InvariantCulture))))
            .Order(StringComparer.Ordinal)
            .ToList();
        return bound.Count == 0 ? null : string.Join('\n', bound);
    }

    /// <summary>Fold in a reading of a counter declared <c>lifetime</c>, warning once if it restarts.</summary>
    private EnergyState ObserveLifetime(string id, string lane, EnergyState prev, double counter, DateTime now, string? periodKey, DateTime? periodStart)
    {
        var observed = EnergyIntegrator.Observe(prev, counter, now, periodKey, periodStart);
        if (prev.LastCounterKWh is { } was && observed.LastCounterKWh is { } mark && mark < was
            && warnedReset.Add(id + "|" + lane))
            Log.Warning($"Energy-flow: the {lane} counter on node '{id}' is declared 'lifetime' but restarted — it "
                      + $"read {was:0.###} and is now {mark:0.###}. If the device zeroes it each day, set that source's "
                      + "Accumulation to 'period': as it stands the cumulative sensor is withheld from every "
                      + "reading below the highest day yet seen, which is what leaves Home Assistant's energy "
                      + "sources unknown. If the meter really was replaced, nothing needs doing.");
        return observed;
    }

    private readonly HashSet<string> warnedReset = new(StringComparer.OrdinalIgnoreCase);

    private readonly HashSet<string> warnedDirection = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Where each node's counters stood at the start of the current comparison window.</summary>
    private readonly Dictionary<string, (DateTime At, double Out, double In)> directionWindow = new(StringComparer.OrdinalIgnoreCase);

    private static readonly TimeSpan DirectionWindow = TimeSpan.FromMinutes(10);

    private void AuditDirection(string id, Dictionary<string, EnergyState> next, DateTime now)
    {
        var outNow = next.TryGetValue(id, out var o) ? o.KWh : 0;
        var inNow = next.TryGetValue(id + FlowMetricKey.InSuffix, out var i) ? i.KWh : 0;

        if (!directionWindow.TryGetValue(id, out var start))
        {
            directionWindow[id] = (now, outNow, inNow);
            return;
        }
        if (now - start.At < DirectionWindow) return;
        directionWindow[id] = (now, outNow, inNow);   // next window starts here either way

        if (!upstream.TryGetValue(id, PowerMetric, out var pOut)) return;
        upstream.TryGetValue(id, FlowMetricKey.For(PowerMetric, "in"), out var pIn);

        var outRise = Math.Max(0, outNow - start.Out);
        var inRise = Math.Max(0, inNow - start.In);

        if (!DirectionAudit.LooksInverted(pOut, pIn, outRise, inRise))
        {
            warnedDirection.Remove(id);   // it agrees again; a later contradiction is worth saying afresh
            return;
        }
        if (warnedDirection.Add(id))
            Log.Warning(DirectionAudit.Explain(id, pOut, pIn, outRise, inRise));
    }

    /// <summary>Fold each outlet's firmware counter into a total of our own.</summary>
    private int SampleOutlets(Dictionary<string, EnergyState> next, string? periodKey, DateTime? periodStart, DateTime now)
    {
        if (!Periods || snapshots is null) return 0;

        var metric = OutletEnergyMetric;
        var sampled = 0;

        foreach (var snapshot in snapshots.All)
            foreach (var device in snapshot.Data.Devices)
                foreach (var outlet in device.Outlets)
                {
                    var m = outlet.Measurements.FirstOrDefault(x => string.Equals(x.Type, metric, StringComparison.OrdinalIgnoreCase));
                    if (m is null || !double.TryParse(m.Value, System.Globalization.NumberStyles.Any,
                            System.Globalization.CultureInfo.InvariantCulture, out var counter))
                        continue;

                    var id = Core.Flow.FlowNodeId.ForOutlet(device.Entity_Name, outlet.Key);
                    next[id] = EnergyIntegrator.Observe(
                        next.TryGetValue(id, out var prev) ? prev : EnergyState.Empty, counter, now, periodKey, periodStart);
                    sampled++;

                }

        return sampled;
    }
}
