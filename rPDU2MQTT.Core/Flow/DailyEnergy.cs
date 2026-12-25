using System.Collections.Concurrent;

namespace rPDU2MQTT.Core.Flow;

/// <summary>Daily totals from history: the recorded daily total, checked against the rise of the energy counter.</summary>
public sealed class DailyEnergy(IMeasurementHistory history)
{
    private const string Counter = "energy";
    private const string Power = "realpower";
    private const double SlackKWh = 1;
    private const double SlackShare = 0.05;
    private const double PowerCoverage = 0.75;

    private static readonly StringComparer Ids = StringComparer.OrdinalIgnoreCase;
    private readonly ConcurrentDictionary<(string Node, DateTime End, double Total, double? Rise), double> settled = new();

    /// <summary>One total per node per period, in the order of <paramref name="periods"/> (consecutive, oldest first).</summary>
    public async Task<IReadOnlyList<IReadOnlyDictionary<string, double>>> ReadAsync(
        IReadOnlyCollection<string> nodes, IReadOnlyList<(DateTime AtUtc, string Day, bool Complete)> periods,
        TimeZoneInfo zone, int startHour, DateTime nowUtc, CancellationToken ct)
    {
        if (periods.Count == 0) return [];
        var ends = periods.Select(p => p.AtUtc).ToList();
        var starts = ends.Select(e => EnergyPeriod.PeriodStart(e, zone, startHour)).ToList();
        var totalsTask = history.SeriesAsync(nodes, EnergyPeriod.Metric, ends, ct);
        var countersTask = history.SeriesAsync(nodes, Counter, [starts[0].AddSeconds(-1), .. ends], ct);
        var totals = await totalsTask;
        var counters = await countersTask;

        var days = totals.Select(t => new Dictionary<string, double>(t, Ids)).ToList();
        var disputed = new Dictionary<int, Dictionary<string, (double Total, double? Rise)>>();
        foreach (var node in nodes.Distinct(Ids))
        {
            var rises = Rises([.. counters.Select(c => c.TryGetValue(node, out var v) ? (double?)v : null)]);
            // Days after the first recorded total with none are withheld on purpose.
            var firstTotal = totals.TakeWhile(t => !t.ContainsKey(node)).Count();
            for (var d = 0; d < days.Count; d++)
            {
                var rise = rises[d + 1];
                // No counter to check against. One that only lacks its opening reading follows a gap.
                if (rise is null && (d == 0 || !counters[d + 1].ContainsKey(node))) continue;
                if (!days[d].TryGetValue(node, out var total))
                {
                    if (d < firstTotal && rise is { } r) days[d][node] = r;
                    continue;
                }
                // The period in progress is tracked live.
                if ((nowUtc - ends[d]).Duration() < TimeSpan.FromMinutes(1)) continue;
                if (rise is { } up && Math.Abs(total - up) <= Math.Max(SlackKWh, SlackShare * Math.Max(total, up))) continue;
                if (settled.TryGetValue((node, ends[d], total, rise), out var known)) { days[d][node] = known; continue; }
                (disputed.TryGetValue(d, out var at) ? at : disputed[d] = new(Ids))[node] = (total, rise);
            }
        }

        for (var first = 0; first < days.Count; first++)
        {
            if (!disputed.ContainsKey(first)) continue;
            var last = first;
            while (disputed.ContainsKey(last + 1)) last++;
            await Settle(first, last);
            first = last;
        }
        return days;

        async Task Settle(int first, int last)
        {
            var asked = Enumerable.Range(first, last - first + 1).SelectMany(d => disputed[d].Keys).Distinct(Ids).ToList();
            var hours = new List<DateTime>();
            for (var at = starts[first].AddSeconds(-1); at <= ends[last]; at = at.AddHours(1)) hours.Add(at);
            var totalTask = history.SeriesAsync(asked, EnergyPeriod.Metric, hours, ct);
            var counterTask = history.SeriesAsync(asked, Counter, hours, ct);
            var powerTask = history.SeriesAsync(asked, Power, hours, ct);
            var hourlyTotal = await totalTask;
            var hourlyCounter = await counterTask;
            var hourlyPower = await powerTask;

            for (var d = first; d <= last; d++)
            {
                var within = Enumerable.Range(0, hours.Count).Where(i => hours[i] > starts[d] && hours[i] <= ends[d]).ToList();
                foreach (var (node, (total, rise)) in disputed[d])
                {
                    double[] Read(IReadOnlyList<IReadOnlyDictionary<string, double>> from, IEnumerable<int> at)
                        => [.. at.Where(i => i >= 0 && i < from.Count && from[i].ContainsKey(node)).Select(i => from[i][node])];
                    var watts = Read(hourlyPower, within);
                    var expected = within.Count > 0 && watts.Length >= PowerCoverage * within.Count
                        ? watts.Average() / 1000 * (ends[d] - starts[d]).TotalHours : (double?)null;
                    var value = Choose(total, rise, Read(hourlyTotal, within), Read(hourlyCounter, within.Prepend(within.FirstOrDefault() - 1)), expected);
                    settled[(node, ends[d], total, rise)] = value;
                    days[d][node] = value;
                }
            }
        }
    }

    /// <summary>The figure closest to the energy the power readings add up to; without those, the counter's rise unless most of it came in one step.</summary>
    internal static double Choose(double total, double? rise, IReadOnlyList<double> hourlyTotals, IReadOnlyList<double> hourlyCounter, double? expected)
    {
        // The recorded total's own rises, which survive a restart that dropped it mid-day.
        IReadOnlyList<double> seen = [.. hourlyTotals, total];
        var climbed = seen[0] + seen.Zip(seen.Skip(1), (a, b) => Math.Max(0, b - a)).Sum();
        if (rise is not { } counted) return climbed;
        if (expected is { } e) return new[] { total, climbed, counted }.MinBy(v => Math.Abs(v - e));

        var steps = hourlyCounter.Zip(hourlyCounter.Skip(1), (a, b) => b >= a ? b - a : b).ToList();
        return counted > climbed && steps.Count >= 12 && steps.Max() <= counted / 2 ? counted : climbed;
    }

    /// <summary>The counter's rise at each reading. A fall is a reset, unless it is under 10% or the next reading recovers.</summary>
    internal static double?[] Rises(IReadOnlyList<double?> raw)
    {
        var rises = new double?[raw.Count];
        double? mark = null;
        for (var i = 0; i < raw.Count; i++)
        {
            if (raw[i] is not { } v) { mark = null; continue; }
            var next = i + 1 < raw.Count ? raw[i + 1] : null;
            if (mark is not { } m) { mark = v; continue; }
            if (v >= m) { rises[i] = v - m; mark = v; }
            else if (next >= m) rises[i] = 0;
            else if (v >= m * 0.9) { rises[i] = 0; mark = v; }
            else rises[i] = mark = v;
        }
        return rises;
    }
}
