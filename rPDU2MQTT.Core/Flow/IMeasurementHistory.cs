namespace rPDU2MQTT.Core.Flow;

/// <summary>
/// Reads what a set of nodes read at a past instant (#372) — the third capability an integration can carry,
/// paired with <c>IMeasurementSource</c> and <c>IMeasurementDestination</c>.
///
/// <para>
/// Node-addressed, so it answers for a PDU outlet (<c>outlet:rack_pdu_1:3</c>) exactly as it does for a
/// virtual tier: whatever a destination stored, this reads back.
/// </para>
/// </summary>
public interface IMeasurementHistory
{
    /// <summary>Which backend this is, as named in config ("prometheus", "emoncms").</summary>
    string Id { get; }

    /// <summary>One reading per node at each of <paramref name="steps"/>.</summary>
    async Task<IReadOnlyList<IReadOnlyDictionary<string, double>>> SeriesAsync(
        IReadOnlyCollection<string> nodeIds, string metric, IReadOnlyList<DateTime> steps, CancellationToken ct)
    {
        var out_ = new List<IReadOnlyDictionary<string, double>>(steps.Count);
        foreach (var at in steps) out_.Add(await ValuesAtAsync(nodeIds, metric, at, ct));
        return out_;
    }

    /// <summary>The readings each node has in [from, to), at most one per interval, and none where the backend holds none.</summary>
    async Task<IReadOnlyDictionary<string, IReadOnlyList<(DateTime At, double Value)>>> ReadingsAsync(
        IReadOnlyCollection<string> nodeIds, string metric, DateTime fromUtc, DateTime toUtc, int intervalSeconds, CancellationToken ct)
    {
        var steps = new List<DateTime>();
        for (var at = fromUtc; at < toUtc; at = at.AddSeconds(Math.Max(1, intervalSeconds))) steps.Add(at);
        var series = await SeriesAsync(nodeIds, metric, steps, ct);
        var found = new Dictionary<string, List<(DateTime, double)>>(StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < steps.Count && i < series.Count; i++)
            foreach (var (node, value) in series[i])
                (found.TryGetValue(node, out var list) ? list : found[node] = []).Add((steps[i], value));
        return found.ToDictionary(kv => kv.Key, kv => (IReadOnlyList<(DateTime, double)>)kv.Value, StringComparer.OrdinalIgnoreCase);
    }

    /// <summary>The value each node held at <paramref name="atUtc"/>; nodes with no data are omitted.</summary>
    Task<IReadOnlyDictionary<string, double>> ValuesAtAsync(
        IReadOnlyCollection<string> nodeIds, string metric, DateTime atUtc, CancellationToken ct);

    /// <summary>Stored week, month and year energy totals worked out from <paramref name="basis"/>, or null when there are none.</summary>
    IEnergySummaries? Summaries(string basis) => null;

    /// <summary>Can <see cref="Stats"/> answer for a metric?</summary>
    bool HasStats(string metric) => false;

    /// <summary>A node's min, max, average, last and p90 over each [from, to), oldest first; null where nothing was recorded.</summary>
    IReadOnlyList<ReadingStats?> Stats(string node, string metric, IReadOnlyList<(DateTime From, DateTime To)> ranges, bool p90)
        => new ReadingStats?[ranges.Count];

    /// <summary>Is the backend answering? Reported on the Status board.</summary>
    Task<(bool Ok, string Detail)> ProbeAsync(CancellationToken ct);
}

/// <summary>
/// A point-in-time answer dressed as the live source, so <see cref="FlowGraphBuilder"/> needs no notion of
/// history at all: it asks the same question and gets the values for that instant.
/// </summary>
public sealed class HistoricalFlowValueSource : IFlowValueSource
{
    /// <summary>Nothing else may fill a gap in a past instant — least of all the present.</summary>
    public bool Exclusive => true;

    /// <summary>The untracked figures held were worked out from the nodes around them, not read back.</summary>
    public bool SlicesWorkedOut { get; init; }

    private readonly IReadOnlyDictionary<string, double> values;
    private readonly string metric;

    /// <param name="values">Node id -> value, for one metric.</param>
    /// <param name="metric">The metric those values are in. A request for any other metric finds nothing.</param>
    public HistoricalFlowValueSource(IReadOnlyDictionary<string, double> values, string metric)
    {
        this.values = values;
        this.metric = metric;
    }

    public bool TryGetValue(string nodeId, string metric, out double value)
    {
        value = 0;

        // The in-direction is asked for as a metric suffix (energy_d#in) but stored as a node of its own.
        if (metric.EndsWith(FlowMetricKey.InSuffix, StringComparison.Ordinal))
        {
            var baseMetric = metric[..^FlowMetricKey.InSuffix.Length];
            if (!string.Equals(baseMetric, this.metric, StringComparison.OrdinalIgnoreCase)) return false;
            return values.TryGetValue(nodeId + FlowMetricKey.InSuffix, out value);
        }

        // Answering a metric these values are not in would hand the power roll-up an energy figure.
        if (!string.Equals(metric, this.metric, StringComparison.OrdinalIgnoreCase)) return false;
        return values.TryGetValue(nodeId, out value);
    }
}

/// <summary>Point-in-time values for several metrics.</summary>
public sealed class HistoricalFlowValues : IFlowValueSource
{
    public bool Exclusive => true;

    private readonly Dictionary<string, HistoricalFlowValueSource> byMetric = new(StringComparer.OrdinalIgnoreCase);

    public HistoricalFlowValues(IReadOnlyDictionary<string, IReadOnlyDictionary<string, double>> values)
    {
        foreach (var (metric, v) in values) byMetric[metric] = new HistoricalFlowValueSource(v, metric);
    }

    public bool TryGetValue(string nodeId, string metric, out double value)
    {
        value = 0;
        var baseMetric = metric.EndsWith(FlowMetricKey.InSuffix, StringComparison.Ordinal) ? metric[..^FlowMetricKey.InSuffix.Length] : metric;
        return byMetric.TryGetValue(baseMetric, out var source) && source.TryGetValue(nodeId, metric, out value);
    }
}
