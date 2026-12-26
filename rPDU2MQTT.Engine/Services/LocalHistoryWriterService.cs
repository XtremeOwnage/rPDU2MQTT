using Microsoft.Extensions.Hosting;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core;
using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Core.History;
using rPDU2MQTT.Models.PDU;
using Serilog;

namespace rPDU2MQTT.Services;

/// <summary>Fills the bridge's own history (#502): every node's readings, on a timer, into the local store.</summary>
public sealed class LocalHistoryWriterService(Config cfg, IFlowValueSource live, LocalSeriesStore store,
                                              ISnapshotCache? snapshots = null, LeaderState? leader = null) : BackgroundService
{
    /// <summary>Every metric this build understands, read from the one table that defines them.</summary>
    private static string[] Metrics => FlowUnits.Metrics;

    /// <summary>How often the coarser tiers are filled and old chunks dropped.</summary>
    private static readonly TimeSpan Housekeeping = TimeSpan.FromMinutes(5);

    /// <summary>The least time between two tries at the week, month and year totals.</summary>
    private static readonly TimeSpan SummariesEvery = TimeSpan.FromHours(1);

    private readonly EnergySummaryBuilder summaries = new(store, Totals(cfg, store));
    private DateTime summarisedAt = DateTime.MinValue;
    private DateTime keptUpTo = DateTime.MinValue;
    private Task housekeeping = Task.CompletedTask;
    internal Func<System.Action, Task> RunHousekeeping { get; set; } = Task.Run;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!Recording)
        {
            Log.Information("Local history: not recording — History.LocalEnabled is off, so nothing is kept here.");
            return;
        }

        var every = TimeSpan.FromSeconds(Math.Max(1, cfg.EnergyFlow.Aggregation.SampleIntervalSeconds));
        Log.Information($"Local history: storing every node's readings in {store.Root} every {every.TotalSeconds:0}s "
                      + $"(raw {store.Tiers[0].KeepDays}d, minute {store.Tiers[1].KeepDays}d, hour {store.Tiers[2].KeepDays}d, day {store.Tiers[3].KeepDays}d; 0 is off).");

        using var timer = new PeriodicTimer(every);
        try
        {
            do
            {
                // A standby records nothing; the leader it replaces is still writing.
                try { if (leader is null || leader.IsLeader) Sweep(DateTime.UtcNow, background: true); }
                catch (Exception ex) { Log.Warning($"Local history: a sweep failed ({ex.Message})."); }
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) { /* shutting down */ }
    }

    /// <summary>Recording is a destination of its own: the readings are kept whatever the pages are reading from.</summary>
    internal bool Recording => cfg.History.LocalEnabled;

    /// <summary>One pass: what every node reads now, stored.</summary>
    internal int Sweep(DateTime now, bool background = false)
    {
        var data = snapshots?.Latest?.Data ?? new PduData();

        // The same graphs the exports send, one per metric: a node whose value is worked out from the PDU readings.
        var readings = new List<(string Node, string Metric, double Value)>();
        var seen = new HashSet<(string, string)>();
        void Add(string node, string metric, double value)
        {
            if (double.IsFinite(value) && seen.Add((node, metric))) readings.Add((node, metric, value));
        }
        foreach (var metric in Metrics)
        {
            var graph = FlowGraphBuilder.Build(data, cfg.EnergyFlow, metric, live);
            foreach (var node in graph.Nodes)
            {
                if (live.TryGetValue(node.Id, metric, out var value)) Add(node.Id, metric, value);
                // The unmetered remainder is arithmetic about the hierarchy, and is not stored, as it is not exported.
                else if (node.Value is { } computed && FlowExport.ToMetricsStore(node) && FlowLegs.LegOf(metric) is null) Add(node.Id, metric, computed);

                // The return lane of a bidirectional node.
                if (live.TryGetValue(node.Id, metric + FlowMetricKey.InSuffix, out var back)) Add(node.Id + FlowMetricKey.InSuffix, metric, back);
            }
        }

        // A breaker's legs are not nodes, but its per-leg history is read back.
        foreach (var leg in BreakerLegs.Of(cfg.EnergyFlow).Keys)
            foreach (var metric in Metrics)
                if (live.TryGetValue(leg, metric, out var value)) Add(leg, metric, value);

        if (readings.Count > 0) store.WriteSweep(now, readings);

        // Rolling up and trimming are the same sweep's work, done rarely: both are idempotent.
        if ((now - keptUpTo >= Housekeeping || store.Asked().Count > 0) && housekeeping.IsCompleted)
        {
            keptUpTo = now;
            var series = readings.Select(r => (r.Node, r.Metric)).Distinct().ToList();
            void Keep()
            {
                try
                {
                    foreach (var (node, metric) in series)
                        store.Rollup(node, metric, now);
                    store.Trim(now);
                    if (store.DoAsked(now) is { Count: > 0 } did)
                    {
                        summarisedAt = DateTime.MinValue;
                        Log.Information($"Local history: done as asked: {string.Join(", ", did)}.");
                    }
                    Summarise(data, now);
                    FillStats(series, now);
                }
                catch (Exception ex) { Log.Warning($"Local history: housekeeping failed ({ex.Message})."); }
            }
            if (background) housekeeping = RunHousekeeping(Keep);
            else Keep();
        }
        return readings.Count;
    }

    private static EnergyTotals Totals(Config cfg, LocalSeriesStore store)
    {
        var history = new Integrations.Local.LocalFlowHistory(cfg, store);
        return new(history, new DailyEnergy(history));
    }

    /// <summary>The longest one pass spends on min, max and average; a backfill carries on in the next.</summary>
    private static readonly TimeSpan StatsBudget = TimeSpan.FromMinutes(1);

    private void FillStats(IReadOnlyList<(string Node, string Metric)> series, DateTime now)
    {
        var clock = System.Diagnostics.Stopwatch.StartNew();
        foreach (var (node, metric) in series)
        {
            if (clock.Elapsed > StatsBudget) return;
            store.Stats.Fill(node, metric, now);
        }
        // Series no longer recorded.
        foreach (var folder in store.Folders().Where(ReadingStatsStore.HoldsFolder))
        {
            if (clock.Elapsed > StatsBudget) return;
            store.Stats.Fill(folder, now);
        }
    }

    private void Summarise(PduData data, DateTime now)
    {
        if (now - summarisedAt < SummariesEvery) return;
        var graph = FlowGraphBuilder.Build(data, cfg.EnergyFlow, EnergyPeriod.Metric, live);
        var shape = new EnergyShape(graph, cfg.EnergyFlow);
        var nodes = EnergySummaryBuilder.Nodes(graph, cfg.EnergyFlow);
        if (!summaries.Due(shape, nodes, now)) return;
        summarisedAt = now;
        var clock = System.Diagnostics.Stopwatch.StartNew();
        if (summaries.BuildAsync(shape, nodes, now, CancellationToken.None).GetAwaiter().GetResult())
            Log.Information($"Local history: week, month and year energy totals worked out for {nodes.Count} nodes in {clock.Elapsed.TotalSeconds:0.0}s.");
    }
}
