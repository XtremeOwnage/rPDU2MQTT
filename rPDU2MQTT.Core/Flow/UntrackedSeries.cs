namespace rPDU2MQTT.Core.Flow;

/// <summary>An untracked node's counter over a window, rebuilt from the counters it is the difference of.</summary>
public static class UntrackedSeries
{
    private static readonly StringComparer Ids = StringComparer.OrdinalIgnoreCase;

    /// <summary>One untracked node, the parent it is a slice of, and the siblings that account for the rest.</summary>
    /// <param name="Added">Return lanes leaving through a tracked sibling, drawn from the parent on top of the sibling's reading.</param>
    /// <param name="Removed">The tracked siblings' other feeders, whose supply the parent does not carry.</param>
    public sealed record Plan(string Node, string Parent, IReadOnlyList<string> Tracked,
                              IReadOnlyList<string>? Added = null, IReadOnlyList<string>? Removed = null)
    {
        public IReadOnlyList<string> Added { get; init; } = Added ?? [];
        public IReadOnlyList<string> Removed { get; init; } = Removed ?? [];
    }

    /// <summary>Is <paramref name="metric"/> read as a counter and differenced by the reader?</summary>
    public static bool Differenced(string metric, bool perDay)
        => FlowUnits.Epoch(metric) switch { "lifetime" => true, "period" => !perDay, _ => false };

    /// <summary>Every slice in <paramref name="graph"/> with no meter of its own, residual ones included.</summary>
    public static IReadOnlySet<string> Slices(FlowGraph graph, Models.Config.EnergyFlowConfig flow)
    {
        var slices = new HashSet<string>(graph.Untracked, Ids);
        foreach (var n in flow.Nodes.Where(n => !string.IsNullOrEmpty(n.Id)))
            if (UntrackedNode.Derived(n)) slices.Add(n.Id);
            else slices.Remove(n.Id);
        return slices;
    }

    /// <summary>The untracked nodes in <paramref name="graph"/> that can be rebuilt: one feeder, and the only untracked child of it.</summary>
    public static IReadOnlyList<Plan> For(FlowGraph graph) => For(graph, graph.Untracked);

    /// <summary>As <see cref="For(FlowGraph)"/>, for the given slices — residual nodes take a parent's spare too.</summary>
    public static IReadOnlyList<Plan> For(FlowGraph graph, IReadOnlySet<string> slices)
    {
        var plans = new List<Plan>();
        foreach (var node in graph.Nodes.Select(n => n.Id).Where(slices.Contains))
        {
            var feeders = graph.Edges.Where(e => Ids.Equals(e.Target, node)).Select(e => e.Source).Distinct(Ids).ToList();
            if (feeders is not [var parent]) continue;
            // A return lane or an unmetered remainder is the builder's own, not a child the parent feeds.
            var siblings = graph.Edges.Where(e => Ids.Equals(e.Source, parent) && !e.Target.Contains('#'))
                .Select(e => e.Target).Distinct(Ids).ToList();
            if (siblings.Count(slices.Contains) != 1) continue;
            var tracked = siblings.Where(c => !slices.Contains(c)).ToList();
            var added = graph.Edges.Where(e => tracked.Contains(e.Source, Ids) && e.Target.EndsWith(FlowMetricKey.InSuffix, StringComparison.Ordinal))
                .Select(e => e.Target).Distinct(Ids).ToList();
            var removed = graph.Edges.Where(e => tracked.Contains(e.Target, Ids) && !Ids.Equals(e.Source, parent))
                .Select(e => e.Source).Distinct(Ids).ToList();
            plans.Add(new Plan(node, parent, tracked, added, removed));
        }
        return plans;
    }

    /// <summary>The ids whose readings a rebuild needs besides the node itself.</summary>
    public static IEnumerable<string> Inputs(IEnumerable<Plan> plans)
        => plans.SelectMany(p => p.Tracked.Concat(p.Added).Concat(p.Removed).Prepend(p.Parent)).Distinct(Ids);

    /// <summary>The rise of a counter at each step, read the way the Trends pages read one: a fall is a reset and the reading is what has accumulated since, unless the counter recovers later or fell by less than 10%.</summary>
    public static double?[] Rises(IReadOnlyList<double?> raw)
    {
        var rises = new double?[raw.Count];
        // Highest later reading before the next gap.
        var ahead = new double[raw.Count];
        Array.Fill(ahead, double.NegativeInfinity);
        for (var i = raw.Count - 2; i >= 0; i--)
            ahead[i] = raw[i + 1] is { } next ? Math.Max(next, ahead[i + 1]) : double.NegativeInfinity;
        double? mark = null;
        for (var i = 0; i < raw.Count; i++)
        {
            if (raw[i] is not { } v) { mark = null; continue; }
            if (mark is not { } m) { mark = v; continue; }
            if (v >= m) { rises[i] = v - m; mark = v; continue; }
            if (ahead[i] >= m) { rises[i] = 0; continue; }
            if (v >= m * 0.9) { rises[i] = 0; mark = v; continue; }
            rises[i] = v;
            mark = v;
        }
        return rises;
    }

    /// <summary>The node's counter rebuilt over the steps: zero at the first step its parent has a reading, then rising by whatever the parent rose beyond its tracked siblings.</summary>
    public static double?[]? Rebuild(Plan plan, IReadOnlyList<IReadOnlyDictionary<string, double>> perStep)
    {
        double?[] Raw(string id) => perStep.Select(s => s.TryGetValue(id, out var v) ? (double?)v : null).ToArray();
        var parentRaw = Raw(plan.Parent);
        if (parentRaw.All(v => v is null)) return null;

        var parent = Rises(parentRaw);
        // A sibling with nothing at all in the window is not part of the parent's draw here, as in the live graph.
        var tracked = plan.Tracked.Select(Raw).Where(r => r.Any(v => v is not null)).Select(Rises).ToList();
        var added = plan.Added.Select(Raw).Select(Rises).ToList();
        var removed = plan.Removed.Select(Raw).Select(Rises).ToList();
        double Sum(List<double?[]> rises, int i) => rises.Sum(r => r[i] ?? 0);

        var counter = new double?[perStep.Count];
        double? total = null;
        for (var i = 0; i < perStep.Count; i++)
        {
            if (total is null)
            {
                if (parentRaw[i] is not null) counter[i] = total = 0;
                continue;
            }
            if (parent[i] is not { } rise || tracked.Any(t => t[i] is null)) continue;
            var draw = Math.Max(0, tracked.Sum(t => t[i]!.Value) + Sum(added, i) - Sum(removed, i));
            total += Math.Max(0, rise - draw);
            counter[i] = total;
        }
        return counter;
    }

    /// <summary>Each day with the planned nodes' recorded totals replaced by their parent's total less its tracked children's.</summary>
    public static IReadOnlyList<IReadOnlyDictionary<string, double>> ApplyDaily(
        IReadOnlyCollection<Plan> plans, IReadOnlyList<IReadOnlyDictionary<string, double>> perDay)
        => [.. perDay.Select(day =>
        {
            var filled = new Dictionary<string, double>(day, Ids);
            double Sum(IEnumerable<string> ids) => ids.Sum(id => day.TryGetValue(id, out var v) ? v : 0);
            foreach (var plan in plans)
            {
                if (day.TryGetValue(plan.Parent, out var total))
                    filled[plan.Node] = Math.Max(0, total - Math.Max(0, Sum(plan.Tracked) + Sum(plan.Added) - Sum(plan.Removed)));
                else filled.Remove(plan.Node);
            }
            return (IReadOnlyDictionary<string, double>)filled;
        })];

    /// <summary>Each step with the planned nodes' recorded readings replaced by their rebuilt counters.</summary>
    public static IReadOnlyList<IReadOnlyDictionary<string, double>> Apply(
        IEnumerable<Plan> plans, IReadOnlyList<IReadOnlyDictionary<string, double>> perStep)
    {
        var steps = perStep.Select(s => new Dictionary<string, double>(s, Ids)).ToList();
        foreach (var plan in plans)
        {
            if (Rebuild(plan, perStep) is not { } counter) continue;
            for (var i = 0; i < steps.Count; i++)
            {
                if (counter[i] is { } v) steps[i][plan.Node] = v;
                else steps[i].Remove(plan.Node);
            }
        }
        return steps;
    }
}
