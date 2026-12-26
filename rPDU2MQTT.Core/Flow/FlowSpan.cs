namespace rPDU2MQTT.Core.Flow;

/// <summary>
/// Energy over a window of days, from the daily totals that already exist.
/// </summary>
public static class FlowSpan
{
    /// <summary>The metric a span can be taken over. Anything else is refused.</summary>
    public const string SpannableMetric = "energy_d";

    // Which instants represent the last N days is EnergyPeriod.RecentPeriodEnds, and only that.

    /// <summary>
    /// Add up one reading per node per day, and count the days each node actually had.
    /// </summary>
    public static (Dictionary<string, double> Totals, Dictionary<string, int> Days) Fold(
        IEnumerable<IReadOnlyDictionary<string, double>> daily)
    {
        var totals = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
        var days = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var day in daily)
        {
            foreach (var (node, value) in day)
            {
                totals[node] = totals.TryGetValue(node, out var t) ? t + value : value;
                days[node] = days.TryGetValue(node, out var d) ? d + 1 : 1;
            }
        }
        return (totals, days);
    }

    /// <summary>Each day with every untracked node worked out from that day's readings, and dropped where it can't be.</summary>
    public static IReadOnlyList<IReadOnlyDictionary<string, double>> WithSlices(
        FlowGraph shape, Models.Config.EnergyFlowConfig flow, IReadOnlyList<IReadOnlyDictionary<string, double>> perDay)
    {
        var slices = UntrackedSeries.Slices(shape, flow);
        var plans = UntrackedSeries.For(shape, slices);
        return UntrackedSeries.ApplyDaily(plans, [.. perDay.Select(day => (IReadOnlyDictionary<string, double>)day
            .Where(kv => !slices.Contains(kv.Key)).ToDictionary(kv => kv.Key, kv => kv.Value, StringComparer.OrdinalIgnoreCase))]);
    }

    /// <summary>
    /// The nodes whose window is short, with the number of days each actually covered. Empty when every
    /// node that reported at all reported for the whole window.
    /// </summary>
    public static IReadOnlyList<(string Node, int Days)> Incomplete(IReadOnlyDictionary<string, int> days, int expected)
        => days.Where(kv => kv.Value < expected)
               .OrderBy(kv => kv.Key, StringComparer.Ordinal)
               .Select(kv => (kv.Key, kv.Value))
               .ToList();
}
