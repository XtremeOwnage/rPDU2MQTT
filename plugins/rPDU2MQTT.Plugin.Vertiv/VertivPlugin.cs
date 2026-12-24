using rPDU2MQTT.Core;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Models.PDU;

namespace rPDU2MQTT.Plugin.Vertiv;

/// <summary>Vertiv rPDU: instances, polling, writes, status and probe.</summary>
public sealed class VertivPlugin : IIntegration, IStatusProvider, IDeviceSourcePlugin, IDeviceControlPlugin, IPduInstanceProvider
{
    private ISnapshotCache? snapshots;
    private PduInstanceRegistry? registry;

    public IPduInstances Attach(Config cfg, ISnapshotCache snapshots)
    {
        this.snapshots = snapshots;
        return registry = new PduInstanceRegistry(cfg, new PduInstanceFactory(cfg));
    }

    public string InstanceId => registry?.PrimaryId ?? Config.DefaultInstanceKey;

    public IReadOnlyCollection<string> InstanceIds(Config cfg) => registry?.All.Keys.ToList() ?? [];

    public TimeSpan PollInterval(Config cfg, string instanceId)
        => TimeSpan.FromSeconds(Math.Max(1, cfg.Pdus.TryGetValue(instanceId, out var c) ? c.PollInterval : 5));

    public Task<PduData?> PollAsync(Config cfg, CancellationToken ct) => PollAsync(cfg, InstanceId, ct);

    public async Task<PduData?> PollAsync(Config cfg, string instanceId, CancellationToken ct)
        => registry?.All.TryGetValue(instanceId, out var pdu) == true ? await pdu.ReadAsync(ct) : null;

    public bool Supports(string action) => action is "on" or "off" or "reboot" or "resetstats";

    /// <summary>Actions an outlet through the PDU that reported the device.</summary>
    public async Task<string> ControlOutletAsync(Config cfg, string deviceId, int outletIndex, string action, CancellationToken ct)
    {
        var pdus = registry?.All ?? new Dictionary<string, PDU>();
        var (id, key) = (snapshots?.All ?? []).Where(s => pdus.ContainsKey(s.InstanceId))
            .SelectMany(s => s.Data.Devices.Select(d => (s.InstanceId, d.Key, d.Entity_Name)))
            .Where(d => string.Equals(d.Key, deviceId, StringComparison.OrdinalIgnoreCase)
                     || string.Equals(d.Entity_Name, deviceId, StringComparison.OrdinalIgnoreCase))
            .Select(d => (d.InstanceId, d.Key)).FirstOrDefault();
        if (id is null || !pdus.TryGetValue(id, out var pdu))
            throw new InvalidOperationException($"No PDU has reported device '{deviceId}'.");
        if (!(cfg.Pdus.TryGetValue(id, out var c) && c.ActionsEnabled))
            throw new InvalidOperationException($"Write actions are disabled for PDU instance '{id}' (ActionsEnabled is false).");

        Log.Information($"PDU '{id}': {deviceId} outlet {outletIndex} → {action}.");
        if (action == "resetstats") await pdu.ResetOutletStatsAsync(key, outletIndex, ct);
        else await pdu.ControlOutletAsync(key, outletIndex, action, ct);
        return $"{deviceId} outlet {outletIndex}: {action}.";
    }

    public string Id => "vertiv";
    public string DisplayName => "Vertiv rPDU";
    public IntegrationGroup Group => IntegrationGroup.Sources;

    public bool Enabled(Config c) => c.ConfiguredPdus.Any();

    /// <summary>Freshness of each configured PDU, judged against its own poll interval.</summary>
    public IntegrationHealth Status(Config c)
    {
        if (!Enabled(c)) return new(HealthLevel.Off, "No PDUs configured");

        var now = DateTime.UtcNow;
        var fresh = new List<string>();
        var stale = new List<string>();
        var silent = new List<string>();

        foreach (var (id, pdu) in c.ConfiguredPdus)
        {
            var snapshot = snapshots?.Get(id);
            if (snapshot is null) { silent.Add(id); continue; }
            if (SnapshotFreshness.IsStale(snapshot.TimestampUtc, pdu.PollInterval, now)) stale.Add(id);
            else fresh.Add(id);
        }

        if (stale.Count == 0 && silent.Count == 0)
            return new(HealthLevel.Good, "Polling", $"{fresh.Count} PDU(s)");

        var detail = string.Join(" · ",
            new[]
            {
                stale.Count > 0 ? $"stale: {string.Join(", ", stale)}" : null,
                silent.Count > 0 ? $"no data yet: {string.Join(", ", silent)}" : null,
            }.Where(x => x is not null));

        return fresh.Count > 0
            ? new(HealthLevel.Warn, $"{fresh.Count} of {c.ConfiguredPdus.Count()} polling", detail)
            : new(HealthLevel.Bad, "Not polling", detail);
    }

    /// <summary>Reads each configured PDU now.</summary>
    public async Task<(bool Ok, string Detail)> ProbeAsync(Config c, CancellationToken ct)
    {
        if (!Enabled(c)) return (true, "no PDUs configured");
        if (registry is null) return (false, "no PDU reader in this process");

        var reached = new List<string>();
        var failed = new List<string>();

        foreach (var id in c.ConfiguredPdus.Select(kv => kv.Key))
        {
            try
            {
                var data = await PollAsync(c, id, ct);
                if (data is null) { failed.Add($"{id}: nothing returned"); continue; }
                var outlets = data.Devices?.Sum(d => d.Outlets?.Count ?? 0) ?? 0;
                reached.Add($"{id}: {data.Devices?.Count ?? 0} device(s), {outlets} outlet(s)");
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception ex) { failed.Add($"{id}: {ex.Message}"); }
        }

        return failed.Count == 0
            ? (true, string.Join(" · ", reached))
            : (false, string.Join(" · ", failed.Concat(reached)));
    }
}
