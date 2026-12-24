using rPDU2MQTT.Classes;
using rPDU2MQTT.Models.PDU;

namespace rPDU2MQTT.Core.Integrations;

/// <summary>An integration that polls hardware into snapshots. The host owns the timer, the lease and staleness.</summary>
public interface IDeviceSourcePlugin
{
    /// <summary>The id its snapshots are filed under. Unique, and stable across restarts.</summary>
    string InstanceId { get; }

    /// <summary>Every instance to poll, for a plugin with more than one.</summary>
    IReadOnlyCollection<string> InstanceIds(Config cfg) => [InstanceId];

    /// <summary>How often to poll.</summary>
    TimeSpan PollInterval(Config cfg) => TimeSpan.FromSeconds(Math.Max(5, cfg.Primary.PollInterval));

    /// <summary>How often to poll one instance.</summary>
    TimeSpan PollInterval(Config cfg, string instanceId) => PollInterval(cfg);

    /// <summary>Read the device, or null when there is nothing to report. Throw when the read fails.</summary>
    Task<PduData?> PollAsync(Config cfg, CancellationToken ct);

    /// <summary>Read one instance.</summary>
    Task<PduData?> PollAsync(Config cfg, string instanceId, CancellationToken ct) => PollAsync(cfg, ct);
}

public static class DeviceSourcePluginExtensions
{
    /// <summary>Whether <paramref name="instanceId"/> is one of the plugin's instances.</summary>
    public static bool Owns(this IDeviceSourcePlugin plugin, Config cfg, string? instanceId)
        => instanceId is not null && plugin.InstanceIds(cfg).Contains(instanceId, StringComparer.OrdinalIgnoreCase);
}
