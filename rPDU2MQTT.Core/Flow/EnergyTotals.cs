using System.Security.Cryptography;
using System.Text;
using rPDU2MQTT.Core.History;
using rPDU2MQTT.Models.Config;

namespace rPDU2MQTT.Core.Flow;

/// <summary>What a node's daily total is worked out from besides its own readings.</summary>
public sealed class EnergyShape
{
    private static readonly StringComparer Ids = StringComparer.OrdinalIgnoreCase;

    public EnergyFlowConfig Flow { get; }
    public TimeZoneInfo Zone { get; }
    public int StartHour { get; }
    public IReadOnlySet<string> Slices { get; }
    public IReadOnlyList<UntrackedSeries.Plan> Plans { get; }

    /// <summary>Identifies everything above, so totals stored under another shape are not read.</summary>
    public string Basis { get; }

    public EnergyShape(FlowGraph graph, EnergyFlowConfig flow)
    {
        Flow = flow;
        Zone = EnergyPeriod.Resolve(flow.Aggregation.PeriodTimeZone);
        StartHour = flow.Aggregation.PeriodStartHour;
        Slices = UntrackedSeries.Slices(graph, flow);
        Plans = UntrackedSeries.For(graph, Slices);

        static string List(IEnumerable<string> ids) => string.Join(',', ids.Select(i => i.ToLowerInvariant()).Order(StringComparer.Ordinal));
        var parts = Plans.Select(p => $"plan|{p.Node}|{p.Parent}|{List(p.Tracked)}|{List(p.Added)}|{List(p.Removed)}")
            .Concat(BreakerLegs.Of(flow).Values.DistinctBy(b => b.Id, Ids)
                .Select(b => $"legs|{b.Id}|{List(b.Chain.Legs.Select(l => $"{l.Channel}/{l.Clamp?.Whole}/{l.Clamp?.Reversed}"))}"))
            .Order(StringComparer.Ordinal).Prepend($"1|{Zone.Id}|{StartHour}");
        Basis = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join('\n', parts))));
    }
}

/// <summary>Energy added up over groups of days, from the stored week, month and year totals where whole ones fit and from daily totals elsewhere.</summary>
public sealed class EnergyTotals(IMeasurementHistory history, DailyEnergy daily)
{
    private static readonly StringComparer Ids = StringComparer.OrdinalIgnoreCase;

    public sealed record Total(Dictionary<string, double> Values, Dictionary<string, int> Days);

    /// <summary>Consecutive days grouped by the period they fall in, oldest first.</summary>
    public static IReadOnlyList<(DateOnly Start, IReadOnlyList<(DateTime AtUtc, string Day, bool Complete)> Days)> Group(
        EnergySpan span, IReadOnlyList<(DateTime AtUtc, string Day, bool Complete)> days)
        => [.. days.GroupBy(d => EnergySpans.StartOf(span, DateOnly.ParseExact(d.Day, "yyyy-MM-dd")))
                   .Select(g => (g.Key, (IReadOnlyList<(DateTime, string, bool)>)[.. g]))];

    /// <summary>One total per group for each of <paramref name="nodes"/>. The groups are consecutive runs of days.</summary>
    public async Task<IReadOnlyList<Total>> ReadAsync(EnergyShape shape, IReadOnlyCollection<string> nodes,
        IReadOnlyList<IReadOnlyList<(DateTime AtUtc, string Day, bool Complete)>> groups, DateTime nowUtc, CancellationToken ct)
    {
        var totals = groups.Select(_ => new Total(new(Ids), new(Ids))).ToList();
        var summaries = history.Summaries(shape.Basis);
        var stored = summaries is null ? [] : nodes.Where(summaries.Covers).Distinct(Ids).ToList();
        var rest = nodes.Except(stored, Ids).ToList();

        bool Ended((DateTime AtUtc, string Day, bool Complete) day)
            => day.Complete || EnergyPeriod.NextRollover(day.AtUtc, shape.Zone, shape.StartHour) - day.AtUtc <= TimeSpan.FromMinutes(1);
        void Add(int group, string node, double value, int days)
        {
            var (values, counts) = totals[group];
            values[node] = values.GetValueOrDefault(node) + value;
            counts[node] = counts.GetValueOrDefault(node) + days;
        }
        async Task AddDays(IReadOnlyCollection<string> of, List<(int Group, (DateTime AtUtc, string Day, bool Complete) Day)> days)
        {
            if (of.Count == 0) return;
            for (var first = 0; first < days.Count;)
            {
                var last = first;
                while (last + 1 < days.Count && Date(days[last + 1].Day) == Date(days[last].Day).AddDays(1)) last++;
                var run = days[first..(last + 1)];
                var read = await DaysAsync(shape, of, [.. run.Select(d => d.Day)], nowUtc, ct);
                for (var i = 0; i < run.Count; i++)
                    foreach (var node in of)
                        if (read[i].TryGetValue(node, out var value)) Add(run[i].Group, node, value, 1);
                first = last + 1;
            }
        }

        await AddDays(rest, [.. groups.SelectMany((g, i) => g.Select(d => (i, d)))]);
        if (summaries is null || stored.Count == 0) return totals;

        var whole = new List<(int Group, EnergySpan Span, DateOnly Start)>();
        var loose = new List<(int, (DateTime AtUtc, string Day, bool Complete))>();
        for (var g = 0; g < groups.Count; g++)
            for (var d = 0; d < groups[g].Count;)
            {
                var start = Date(groups[g][d]);
                var span = EnergySpans.All.Reverse().Select(s => (EnergySpan?)s).FirstOrDefault(s =>
                    EnergySpans.StartOf(s!.Value, start) == start && summaries.Keeps(s.Value, start)
                    && EnergySpans.Next(s.Value, start).AddDays(-1) is var end && end <= summaries.Through && end <= Date(groups[g][^1])
                    && Ended(groups[g][d + end.DayNumber - start.DayNumber]));
                if (span is not { } s) { loose.Add((g, groups[g][d++])); continue; }
                whole.Add((g, s, start));
                d += EnergySpans.Next(s, start).DayNumber - start.DayNumber;
            }

        if (whole.Count > 0)
            foreach (var node in stored)
            {
                ct.ThrowIfCancellationRequested();
                var read = summaries.Read(node);
                foreach (var (group, span, start) in whole)
                    if (read(span, start) is { } t) Add(group, node, t.Total, t.Days);
            }
        await AddDays(stored, loose);
        return totals;
    }

    /// <summary>One total per node per day, with breakers read leg by leg and untracked nodes worked out.</summary>
    public async Task<IReadOnlyList<IReadOnlyDictionary<string, double>>> DaysAsync(EnergyShape shape, IReadOnlyCollection<string> nodes,
        IReadOnlyList<(DateTime AtUtc, string Day, bool Complete)> days, DateTime nowUtc, CancellationToken ct)
    {
        var plans = shape.Plans.Where(p => nodes.Contains(p.Node, Ids)).ToList();
        var asked = BreakerLegs.With(shape.Flow, nodes.Concat(UntrackedSeries.Inputs(plans)));
        var stored = await daily.ReadAsync(asked, days, shape.Zone, shape.StartHour, nowUtc, ct);
        return UntrackedSeries.ApplyDaily(plans, [.. stored.Select(day => BreakerLegs.Fill(shape.Flow, EnergyPeriod.Metric, day))]);
    }

    private static DateOnly Date(string day) => DateOnly.ParseExact(day, "yyyy-MM-dd");
    private static DateOnly Date((DateTime AtUtc, string Day, bool Complete) day) => Date(day.Day);
}

/// <summary>Works out and stores the week, month and year totals.</summary>
public sealed class EnergySummaryBuilder(LocalSeriesStore store, EnergyTotals totals)
{
    /// <summary>The nodes whose totals a page can ask for.</summary>
    public static IReadOnlyList<string> Nodes(FlowGraph graph, EnergyFlowConfig flow)
        => [.. BreakerLegs.With(flow, FlowLanes.For(graph.Nodes).Select(l => l.Id))
            .Concat(BreakerLegs.Of(flow).Keys).Distinct(StringComparer.OrdinalIgnoreCase)];

    /// <summary>Do the stored totals lack a finished day, a node, or a change to the flow?</summary>
    public bool Due(EnergyShape shape, IReadOnlyCollection<string> nodes, DateTime nowUtc)
        => store.Summaries.Current() is not { } built || built.Basis != shape.Basis || built.Through < LastDay(shape, nowUtc)
           || nodes.Except(built.Nodes, StringComparer.OrdinalIgnoreCase).Any();

    /// <summary>Work out every whole week, month and year the daily totals reach. False when they changed meanwhile.</summary>
    public async Task<bool> BuildAsync(EnergyShape shape, IReadOnlyCollection<string> nodes, DateTime nowUtc, CancellationToken ct)
    {
        var since = store.Summaries.Generation;
        foreach (var node in BreakerLegs.With(shape.Flow, nodes.Concat(UntrackedSeries.Inputs(shape.Plans))))
        {
            store.RollupDays(node, EnergyPeriod.Metric, nowUtc, int.MaxValue);
            store.RollupDays(node, "energy", nowUtc, int.MaxValue);
        }

        var through = LastDay(shape, nowUtc);
        var year = nodes.SelectMany(n => new[] { store.FirstDayYear(n, EnergyPeriod.Metric), store.FirstDayYear(n, "energy"), store.Summaries.FirstYear(n),
            store.FirstReading(LocalSeriesStore.FolderFor(n, EnergyPeriod.Metric))?.Year }).Min() ?? through.Year;
        // The week holding 1 January begins in the year before.
        var from = new DateOnly(year, 1, 1).AddDays(-6);
        var end = EnergyPeriod.PeriodStart(nowUtc, shape.Zone, shape.StartHour).AddSeconds(-1);
        var days = EnergyPeriod.RecentPeriodEnds(end, shape.Zone, shape.StartHour, through.DayNumber - from.DayNumber + 1);
        var read = await totals.DaysAsync(shape, nodes, days, nowUtc, ct);

        var periods = EnergySpans.All.SelectMany(span => Enumerable.Range(0, days.Count).GroupBy(d => EnergySpans.StartOf(span, from.AddDays(d)))
            .Where(g => g.Key >= from && EnergySpans.Next(span, g.Key).AddDays(-1) <= through)
            .Select(g => (Span: span, Start: g.Key, Days: g.ToList()))).ToList();
        foreach (var node in nodes)
        {
            ct.ThrowIfCancellationRequested();
            var kept = store.Summaries.Read(node);
            // Daily totals before the first one are gone, so what is stored from then is used where it is fuller.
            var first = Enumerable.Range(0, days.Count).Where(d => read[d].ContainsKey(node)).Select(d => (DateOnly?)from.AddDays(d)).FirstOrDefault() ?? DateOnly.MaxValue;
            (double Total, int Days) Add(EnergySpan span, IReadOnlyList<int> of)
            {
                double total = 0;
                var counted = 0;
                for (var i = 0; i < of.Count;)
                {
                    var at = from.AddDays(of[i]);
                    var used = false;
                    foreach (var part in EnergySpans.All.Reverse().Where(s => s < span && at < first && EnergySpans.StartOf(s, at) == at))
                    {
                        var length = EnergySpans.Next(part, at).DayNumber - at.DayNumber;
                        if (i + length > of.Count || kept(part, at) is not { } held || held.Days <= of.Skip(i).Take(length).Count(d => read[d].ContainsKey(node))) continue;
                        (total, counted, i, used) = (total + held.Total, counted + held.Days, i + length, true);
                        break;
                    }
                    if (used) continue;
                    if (read[of[i]].TryGetValue(node, out var value)) (total, counted) = (total + value, counted + 1);
                    i++;
                }
                return (total, counted);
            }
            var found = periods.Select(p => (p.Span, p.Start, Sum: Add(p.Span, p.Days), Kept: kept(p.Span, p.Start)))
                .Where(f => f.Start < first && f.Kept?.Days > f.Sum.Days ? false : f.Sum.Days > 0 || f.Kept is not null)
                .Select(f => (f.Span, f.Start, f.Sum.Total, f.Sum.Days)).ToList();
            store.Summaries.Write(node, found);
        }
        return store.Summaries.Commit(new(shape.Basis, through, [.. nodes]), since);
    }

    private static DateOnly LastDay(EnergyShape shape, DateTime nowUtc)
        => DateOnly.ParseExact(EnergyPeriod.KeyFor(EnergyPeriod.PeriodStart(nowUtc, shape.Zone, shape.StartHour).AddSeconds(-1), shape.Zone, shape.StartHour), "yyyy-MM-dd");
}
