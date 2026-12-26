using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Integrations.Prometheus;

namespace rPDU2MQTT.Services;

/// <summary>
/// Chooses the backend per call from the live configuration.
/// </summary>
public sealed class FlowHistoryRouter(HttpClient http, Config cfg, Core.History.LocalSeriesStore? store = null,
                                      IEnumerable<Core.History.IHistoryBackend>? plugins = null) : IMeasurementHistory
{
    private readonly PrometheusFlowHistory prometheus = new(http, cfg);
    private readonly Integrations.Local.LocalFlowHistory? local = store is null ? null : new(cfg, store);
    // Backends contributed by plugins, by id.
    private readonly Dictionary<string, IMeasurementHistory> plugged = (plugins ?? [])
        .ToDictionary(p => p.HistoryId, p => p.CreateHistory(http, cfg), StringComparer.OrdinalIgnoreCase);
    private readonly Integrations.HomeAssistant.HomeAssistantHistory homeAssistant = new(http, cfg);

    /// <summary>Every backend by id, whichever is chosen, so history can be copied between them.</summary>
    public IReadOnlyDictionary<string, IMeasurementHistory> Backends
    {
        get
        {
            var all = new Dictionary<string, IMeasurementHistory>(plugged, StringComparer.OrdinalIgnoreCase)
            {
                ["prometheus"] = prometheus, ["homeassistant"] = homeAssistant,
            };
            if (local is not null) all["local"] = local;
            return all;
        }
    }

    private IMeasurementHistory Current => cfg.History.Provider?.ToLowerInvariant() switch
    {
        "homeassistant" => homeAssistant,
        "local" when local is not null => local,
        { } id when plugged.TryGetValue(id, out var plugin) => plugin,
        _ => prometheus,
    };

    public string Id => Current.Id;

    public IEnergySummaries? Summaries(string basis) => cfg.History.Enabled ? Current.Summaries(basis) : null;

    public bool HasStats(string metric) => cfg.History.Enabled && Current.HasStats(metric);

    public IReadOnlyList<ReadingStats?> Stats(string node, string metric, IReadOnlyList<(DateTime From, DateTime To)> ranges, bool p90)
        => cfg.History.Enabled ? Current.Stats(node, metric, ranges, p90) : new ReadingStats?[ranges.Count];

    public Task<IReadOnlyDictionary<string, double>> ValuesAtAsync(
        IReadOnlyCollection<string> nodeIds, string metric, DateTime atUtc, CancellationToken ct)
        => cfg.History.Enabled
            ? Current.ValuesAtAsync(nodeIds, metric, atUtc, ct)
            : Task.FromResult<IReadOnlyDictionary<string, double>>(new Dictionary<string, double>());

    public Task<(bool Ok, string Detail)> ProbeAsync(CancellationToken ct)
        => cfg.History.Enabled ? Current.ProbeAsync(ct) : Task.FromResult((false, "history is turned off"));

    public Task<IReadOnlyList<IReadOnlyDictionary<string, double>>> SeriesAsync(
        IReadOnlyCollection<string> nodeIds, string metric, IReadOnlyList<DateTime> steps, CancellationToken ct)
        => Current.SeriesAsync(nodeIds, metric, steps, ct);
}
