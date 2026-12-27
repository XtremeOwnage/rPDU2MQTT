namespace rPDU2MQTT.Core.Flow;

/// <summary>Reads stored node values (#372).</summary>
public interface IMeasurementHistory
{
    /// <summary>Backend name in config ("prometheus", "emoncms").</summary>
    string Id { get; }

    /// <summary>One reading per node at each of <paramref name="steps"/>.</summary>
    async Task<IReadOnlyList<IReadOnlyDictionary<string, double>>> SeriesAsync(
        IReadOnlyCollection<string> nodeIds, string metric, IReadOnlyList<DateTime> steps, CancellationToken ct)
    {
        var out_ = new List<IReadOnlyDictionary<string, double>>(steps.Count);
        foreach (var at in steps) out_.Add(await ValuesAtAsync(nodeIds, metric, at, ct));
        return out_;
    }

    /// <summary>Each node's readings in [from, to), at most one per interval.</summary>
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

    /// <summary>Each node's value at <paramref name="atUtc"/>; nodes with no data are omitted.</summary>
    Task<IReadOnlyDictionary<string, double>> ValuesAtAsync(
        IReadOnlyCollection<string> nodeIds, string metric, DateTime atUtc, CancellationToken ct);

    /// <summary>Stored week, month and year totals for <paramref name="basis"/>, or null.</summary>
    IEnergySummaries? Summaries(string basis) => null;

    /// <summary>Whether <see cref="Stats"/> supports a metric.</summary>
    bool HasStats(string metric) => false;

    /// <summary>A node's stats over each [from, to), oldest first; null where nothing was recorded.</summary>
    IReadOnlyList<ReadingStats?> Stats(string node, string metric, IReadOnlyList<(DateTime From, DateTime To)> ranges, bool p90)
        => new ReadingStats?[ranges.Count];

    /// <summary>Is the backend answering? Reported on the Status board.</summary>
    Task<(bool Ok, string Detail)> ProbeAsync(CancellationToken ct);
}

/// <summary>Values at one past instant, as a live source for <see cref="FlowGraphBuilder"/>.</summary>
public sealed class HistoricalFlowValueSource : IFlowValueSource
{
    /// <summary>No other source may fill gaps.</summary>
    public bool Exclusive => true;

    /// <summary>Untracked values are calculated, not read.</summary>
    public bool SlicesWorkedOut { get; init; }

    private readonly IReadOnlyDictionary<string, double> values;
    private readonly string metric;

    /// <param name="values">Node id to value.</param>
    /// <param name="metric">The metric of those values.</param>
    public HistoricalFlowValueSource(IReadOnlyDictionary<string, double> values, string metric)
    {
        this.values = values;
        this.metric = metric;
    }

    public bool TryGetValue(string nodeId, string metric, out double value)
    {
        value = 0;

        // energy_d#in is stored as its own node.
        if (metric.EndsWith(FlowMetricKey.InSuffix, StringComparison.Ordinal))
        {
            var baseMetric = metric[..^FlowMetricKey.InSuffix.Length];
            if (!string.Equals(baseMetric, this.metric, StringComparison.OrdinalIgnoreCase)) return false;
            return values.TryGetValue(nodeId + FlowMetricKey.InSuffix, out value);
        }

        // Only answers for its own metric.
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
