using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Transport;
using rPDU2MQTT.Models.PDU;

namespace rPDU2MQTT.Core.Integrations;

/// <summary>Reads device instances for the poller.</summary>
public interface IDeviceReader
{
    /// <summary>Does this reader own <paramref name="instanceId"/>?</summary>
    bool Handles(string instanceId, Config cfg);

    /// <summary>Read it now, or null when there is nothing to report.</summary>
    Task<PduData?> ReadAsync(string instanceId, Config cfg, CancellationToken ct);

    /// <summary>How often this instance wants polling.</summary>
    TimeSpan Interval(string instanceId, Config cfg) => TimeSpan.FromSeconds(Math.Max(1, cfg.Primary.PollInterval));
}

/// <summary>Adapts each <see cref="IDeviceSourcePlugin"/> to the reader the poller asks.</summary>
public sealed class PluginDeviceReader : IDeviceReader
{
    private readonly IReadOnlyList<IDeviceSourcePlugin> plugins;

    public PluginDeviceReader(IEnumerable<IDeviceSourcePlugin> plugins) => this.plugins = plugins.ToList();

    /// <summary>Every device instance the loaded plugins provide.</summary>
    public IEnumerable<string> InstanceIds(Config cfg) => plugins.SelectMany(p => p.InstanceIds(cfg));

    public bool Handles(string instanceId, Config cfg) => Find(instanceId, cfg) is not null;

    public async Task<PduData?> ReadAsync(string instanceId, Config cfg, CancellationToken ct)
    {
        if (Find(instanceId, cfg) is not { } plugin) return null;
        var data = await plugin.PollAsync(cfg, instanceId, ct);
        if (data is null) return null;

        // Gives each entity its topic path and unique_id when the plugin has not.
        if (data.Devices.Count > 0 && data.Devices[0].Record_Parent is null)
            RawSnapshotMapper.Rewire(data, cfg.MQTT.ParentTopic,
                cfg.Overrides?.rPDU2MQTT?.ID is { Length: > 0 } id ? id : "rPDU2MQTT");

        return data;
    }

    public TimeSpan Interval(string instanceId, Config cfg)
        => Find(instanceId, cfg)?.PollInterval(cfg, instanceId) ?? TimeSpan.FromSeconds(Math.Max(1, cfg.Primary.PollInterval));

    private IDeviceSourcePlugin? Find(string instanceId, Config cfg)
        => plugins.FirstOrDefault(p => p.Owns(cfg, instanceId));
}
