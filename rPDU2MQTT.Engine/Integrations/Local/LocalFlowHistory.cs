using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Core.History;

namespace rPDU2MQTT.Integrations.Local;

/// <summary>History the bridge keeps itself, in a directory of fixed-interval files (#502).</summary>
public sealed class LocalFlowHistory(Config cfg, LocalSeriesStore store) : IMeasurementHistory
{
    public string Id => "local";

    public LocalSeriesStore Store { get; } = store;

    public IEnergySummaries? Summaries(string basis) => Store.Summaries.For(basis);

    public bool HasStats(string metric) => ReadingStatsStore.Holds(metric);

    public IReadOnlyList<ReadingStats?> Stats(string node, string metric, IReadOnlyList<(DateTime From, DateTime To)> ranges, bool p90)
        => Store.Stats.Read(node, metric, ranges, p90, DateTime.UtcNow);

    public Task<IReadOnlyDictionary<string, double>> ValuesAtAsync(
        IReadOnlyCollection<string> nodeIds, string metric, DateTime atUtc, CancellationToken ct)
    {
        var found = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
        foreach (var node in nodeIds)
        {
            ct.ThrowIfCancellationRequested();
            var value = Store.ValueAt(node, metric, atUtc);
            if (!double.IsNaN(value)) found[node] = value;
        }
        return Task.FromResult<IReadOnlyDictionary<string, double>>(found);
    }

    public Task<IReadOnlyList<IReadOnlyDictionary<string, double>>> SeriesAsync(
        IReadOnlyCollection<string> nodeIds, string metric, IReadOnlyList<DateTime> steps, CancellationToken ct)
    {
        var perStep = steps.Select(_ => new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase)).ToList();
        foreach (var node in nodeIds)
        {
            ct.ThrowIfCancellationRequested();
            var values = Store.Series(node, metric, steps);
            for (var i = 0; i < values.Length; i++)
                if (!double.IsNaN(values[i])) perStep[i][node] = values[i];
        }
        return Task.FromResult<IReadOnlyList<IReadOnlyDictionary<string, double>>>(
            perStep.Cast<IReadOnlyDictionary<string, double>>().ToList());
    }

    public Task<IReadOnlyDictionary<string, IReadOnlyList<(DateTime At, double Value)>>> ReadingsAsync(
        IReadOnlyCollection<string> nodeIds, string metric, DateTime fromUtc, DateTime toUtc, int intervalSeconds, CancellationToken ct)
    {
        var found = new Dictionary<string, IReadOnlyList<(DateTime, double)>>(StringComparer.OrdinalIgnoreCase);
        foreach (var node in nodeIds)
        {
            ct.ThrowIfCancellationRequested();
            var points = Store.Readings(node, metric, fromUtc, toUtc, intervalSeconds);
            if (points.Count > 0) found[node] = points;
        }
        return Task.FromResult<IReadOnlyDictionary<string, IReadOnlyList<(DateTime, double)>>>(found);
    }

    /// <summary>Is the directory there, writable, and holding anything yet?</summary>
    public Task<(bool Ok, string Detail)> ProbeAsync(CancellationToken ct)
    {
        var root = Store.Root;
        try
        {
            Directory.CreateDirectory(root);
            var probe = Path.Combine(root, ".writable");
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
        }
        catch (Exception ex) { return Task.FromResult((false, $"{root} cannot be written to: {ex.Message}")); }

        var series = Store.Folders().Count;
        var megabytes = Size(root) / 1024d / 1024d;
        return Task.FromResult((true, series == 0
            ? $"{root} is ready, with nothing stored yet — the first readings arrive within {cfg.EnergyFlow.Aggregation.SampleIntervalSeconds}s"
            : $"{root} · {series} series · {megabytes:0.#} MB"));
    }

    private static long Size(string root)
    {
        try { return new DirectoryInfo(root).EnumerateFiles("*.rts", SearchOption.AllDirectories).Sum(f => f.Length); }
        catch (IOException) { return 0; }
        catch (UnauthorizedAccessException) { return 0; }
    }
}
