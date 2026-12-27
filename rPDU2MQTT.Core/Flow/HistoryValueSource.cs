using rPDU2MQTT.Classes;

namespace rPDU2MQTT.Core.Flow;

/// <summary>History's current value for nodes with no live reading. Must be last in the composite.</summary>
public sealed class HistoryValueSource : IFlowValueSource, IDisposable
{
    private readonly IMeasurementHistory history;
    private readonly Config cfg;
    private readonly Func<IReadOnlyCollection<string>> nodesToRead;
    private readonly TimeSpan refresh;

    // metric -> node -> value, refreshed on a timer.
    private readonly Dictionary<string, IReadOnlyDictionary<string, double>> byMetric = new(StringComparer.OrdinalIgnoreCase);
    private readonly SemaphoreSlim gate = new(1, 1);
    private DateTime fetchedAt = DateTime.MinValue;
    private Timer? timer;

    /// <param name="nodesToRead">Nodes to read on every refresh.</param>
    public HistoryValueSource(
        IMeasurementHistory history, Config cfg, Func<IReadOnlyCollection<string>> nodesToRead, TimeSpan? refresh = null)
    {
        this.history = history;
        this.cfg = cfg;
        this.nodesToRead = nodesToRead;
        this.refresh = refresh ?? TimeSpan.FromSeconds(60);
    }

    /// <summary>Start refreshing.</summary>
    public void Start()
        => timer ??= new Timer(async _ => await RefreshAsync(CancellationToken.None), null, TimeSpan.Zero, refresh);

    public bool TryGetValue(string nodeId, string metric, out double value)
    {
        value = 0;
        // The local store would repeat a stopped live reading.
        if (history.Id == "local") return false;
        // Nothing fetched in the last two refreshes.
        if (byMetric.Count == 0 || DateTime.UtcNow - fetchedAt > refresh * 2) return false;
        return byMetric.TryGetValue(metric, out var nodes) && nodes.TryGetValue(nodeId, out value);
    }

    /// <summary>Fetch the latest stored values. Public for tests.</summary>
    public async Task RefreshAsync(CancellationToken ct)
    {
        if (!await gate.WaitAsync(0, ct)) return;   // a slow backend must not queue refreshes behind itself
        try
        {
            var nodes = nodesToRead();
            if (nodes.Count == 0) return;

            var now = DateTime.UtcNow;
            var fetched = new Dictionary<string, IReadOnlyDictionary<string, double>>(StringComparer.OrdinalIgnoreCase);
            foreach (var metric in FlowTiers.Metrics(cfg))
                fetched[metric] = await history.ValuesAtAsync(nodes, metric, now, ct);

            foreach (var (metric, values) in fetched) byMetric[metric] = values;
            fetchedAt = now;
        }
        catch (Exception ex)
        {
            // The previous values stay until they age out.
            Serilog.Log.Debug($"History value source refresh failed: {ex.Message}");
        }
        finally { gate.Release(); }
    }

    public void Dispose()
    {
        timer?.Dispose();
        gate.Dispose();
    }
}
