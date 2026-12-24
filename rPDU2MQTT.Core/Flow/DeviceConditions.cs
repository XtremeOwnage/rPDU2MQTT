using rPDU2MQTT.Core;
using rPDU2MQTT.Models.PDU;

namespace rPDU2MQTT.Core.Flow;

/// <summary>An outlet's switch state and alarm. <c>Alarm</c> is null when none is active.</summary>
public sealed record OutletCondition(string Node, int Number, string? State, string? Alarm);

/// <summary>A PDU's model, alarm and outlets.</summary>
public sealed record DeviceCondition(string Node, string? Model, string? Alarm, bool Stale, IReadOnlyList<OutletCondition> Outlets);

/// <summary>The condition of each polled device, keyed by flow node id.</summary>
public static class DeviceConditions
{
    public const string Warning = "warning";
    public const string Alarmed = "alarm";

    /// <param name="stateOf">The state to report for an outlet, e.g. one just switched.</param>
    public static DeviceCondition For(Device device, bool stale = false, Func<Outlet, string?>? stateOf = null) => new(
        FlowNodeId.ForPdu(device.Entity_Name),
        string.IsNullOrWhiteSpace(device.Entity_Model) ? null : device.Entity_Model.Trim(),
        Worst([device.Alarm, .. device.Entity.SelectMany(e => e.Measurements.Select(m => m.Alarm).Append(e.Alarm))]),
        stale,
        [.. device.Outlets.OrderBy(o => o.Key).Select(o => new OutletCondition(
            FlowNodeId.ForOutlet(device.Entity_Name, o.Key),
            o.Key + 1,
            stateOf is null ? o.State : stateOf(o),
            o.RelayFailure ? Alarmed : Worst([o.Alarm, .. o.Measurements.Select(m => m.Alarm)])))]);

    /// <summary>The most severe active alarm, or null.</summary>
    public static string? Worst(IEnumerable<Alarm?> alarms)
    {
        string? worst = null;
        foreach (var a in alarms)
        {
            if (string.Equals(AlarmPayload.State(a), "none", StringComparison.OrdinalIgnoreCase)) continue;
            if (!string.Equals(a!.Severity?.Trim(), Warning, StringComparison.OrdinalIgnoreCase)) return Alarmed;
            worst = Warning;
        }
        return worst;
    }
}
