using rPDU2MQTT.Classes;
using rPDU2MQTT.Extensions;
using rPDU2MQTT.Helpers;
using rPDU2MQTT.Models.HomeAssistant;
using rPDU2MQTT.Models.HomeAssistant.baseClasses;
using rPDU2MQTT.Models.PDU;
using rPDU2MQTT.Models.PDU.DummyDevices;
using rPDU2MQTT.Models.PDU.OneView;
using rPDU2MQTT.Services.baseTypes;
using System.Diagnostics.CodeAnalysis;

namespace rPDU2MQTT.Services;

/// <summary>
/// This class publishes metrics from the PDU, to MQTT.
/// </summary>
public class HomeAssistantDiscoveryService : baseDiscoveryService
{
    private readonly SemaphoreSlim discoveryLock = new(1, 1);

    // Built each discovery run: "deviceKey/outletIndex" -> (outlet, owning device), for mirroring
    // group member switches with an identifying name.
    private Dictionary<string, (Outlet Outlet, Device Device)> memberOutletLookup = new();
    /// <summary>The room name of each PDU and outlet by its discovery identifier, for the current pass.</summary>
    private Dictionary<string, string> deviceAreas = new();

    private readonly Core.Integrations.ExportContributions contributions;
    private readonly Core.Integrations.IntegrationRegistry? integrations;
    /// <summary>Set while discovering a plugin's devices: whether that plugin switches outlets.</summary>
    private bool? pluginSwitches;

    public HomeAssistantDiscoveryService(MQTTServiceDependencies deps, DiscoveryCoordinator coordinator,
        Core.Integrations.ExportContributions? contributions = null, Core.Integrations.IntegrationRegistry? integrations = null) : base(deps)
    {
        this.contributions = contributions ?? Core.Integrations.ExportContributions.None;
        this.integrations = integrations;
        // Allow the "Rediscover" diagnostic button to trigger an on-demand republish.
        coordinator.PublishedDevices = () => (HasPublished, PublishedDeviceIds);
        coordinator.RediscoverRequested += Execute;
        // Allow the "Clear discovery" action (GUI) to remove the retained discovery messages.
        coordinator.ClearRequested += ClearDiscoveries;
    }

    private async Task ClearDiscoveries(CancellationToken cancellationToken)
    {
        await discoveryLock.WaitAsync(cancellationToken);
        try
        {
            var cleared = await ClearAllDiscoveries(cancellationToken);
            Log.Information($"Cleared {cleared} Home Assistant discovery topic(s).");
        }
        finally
        {
            discoveryLock.Release();
        }
    }

    protected override async Task Execute(CancellationToken cancellationToken)
    {
        // Read every pass, not once at startup: this is what lets the GUI toggle take effect without a
        // restart. Turning it off stops publishing; it deliberately does not retract what is already
        // retained, because "stop publishing" and "delete every device from Home Assistant" are different
        // requests and the second one has its own button.
        if (!cfg.HASS.DiscoveryEnabled)
        {
            Log.Debug("Home Assistant discovery is disabled; skipping this pass.");
            return;
        }

        // The timer and the on-demand rediscover trigger can both call this; don't overlap.
        if (!await discoveryLock.WaitAsync(0, cancellationToken))
        {
            Log.Debug("Discovery already in progress; skipping this request.");
            return;
        }

        try
        {
            Log.Debug("Starting discovery job.");

            // Collect every entity, then publish one device-based discovery message per device.
            var components = new List<baseEntity>();
            PduData? data = null;

            // A PDU that cannot be read costs its own entities, not everyone's: a plugin device is fine and
            // still deserves its sensors. Without this, one unreachable PDU means no discovery at all.
            try { data = pdu is null ? null : await pdu.ReadAsync(cancellationToken); }
            catch (Exception ex) { Log.Warning($"Discovery could not read the PDU ({ex.Message}); publishing what else it has."); }

            var pluginSnapshots = FreshSnapshotsWithId().Where(s => s.Data.PDUs.Length == 0 && s.Data.Devices.Count > 0).ToList();

            // The room each PDU and outlet is in, by its discovery identifier (#467).
            var placed = new PduData();
            if (data is not null) placed.Devices.AddRange(data.Devices);
            foreach (var s in pluginSnapshots) placed.Devices.AddRange(s.Data.Devices);
            var rooms = contributions.Areas(cfg, Core.Flow.FlowTopology.For(placed, cfg.EnergyFlow));
            deviceAreas = placed.Devices
                .SelectMany(d => d.Outlets.Select(o => (o.Entity_Identifier, Node: Core.Flow.FlowNodeId.ForOutlet(d.Entity_Name, o.Key)))
                    .Prepend((d.Entity_Identifier, Node: Core.Flow.FlowNodeId.ForPdu(d.Entity_Name))))
                .Where(x => !string.IsNullOrEmpty(x.Entity_Identifier) && rooms.ContainsKey(x.Node))
                .GroupBy(x => x.Entity_Identifier!)
                .ToDictionary(g => g.Key, g => rooms[g.First().Node]);

            if (data is not null)
            {
                // Lookup (deviceKey/index -> outlet) so group devices can mirror their member switches.
                memberOutletLookup = data.Devices
                    .SelectMany(d => d.Outlets.Select(o => (key: $"{d.Key}/{o.Key}", value: (Outlet: o, Device: d))))
                    .ToDictionary(x => x.key, x => x.value);

                // Discover PDUs, Outlets, etc...
                foreach (rPDU nestedPDU in data.PDUs)
                {
                    var pduDevice = nestedPDU.GetDiscoveryDevice();
                    collectDiscovery(nestedPDU.Devices, pduDevice, components);
                }

                // Discover OneView Groups.
                var firstPDU = data.PDUs.FirstOrDefault()?.GetDiscoveryDevice();
                if (firstPDU is not null)
                    collectDiscovery(data.Groups, firstPDU, components);
            }

            // Devices a plugin supplies. They reach Home Assistant by the same route a PDU's do — the same
            // entity builders, the same identifiers — because nothing downstream should be able to tell
            // which kind of hardware reported a reading. They have no rPDU document (that is the Vertiv
            // model), so the parent device is built from the instance that reported them.
            foreach (var snapshot in pluginSnapshots)
            {
                var switches = PluginSwitches(snapshot.InstanceId);
                var parent = PluginDiscoveryDevice(snapshot);
                foreach (var device in snapshot.Data.Devices)
                {
                    pluginSwitches = switches && device.Controllable;
                    try { collectDiscovery(device, parent, components); }
                    finally { pluginSwitches = null; }
                }
            }

            // Bridge device with diagnostic action buttons.
            components.AddRange(BuildDiagnosticButtons());

            await PublishDeviceDiscoveries(components, cancellationToken);

            Log.Information("Discovery information published.");
        }
        finally
        {
            discoveryLock.Release();
        }
    }

    /// <summary>
    /// The Home Assistant device a plugin's devices hang under. Keyed by the instance id, which a plugin is
    /// told to keep stable across restarts — an identifier that moves mints a second device in Home
    /// Assistant and orphans every entity on the first.
    /// </summary>
    private DiscoveryDevice PluginDiscoveryDevice(Core.PduSnapshot snapshot)
    {
        var first = snapshot.Data.Devices[0];
        return new DiscoveryDevice
        {
            UniqueIdentifier = $"rPDU2MQTT_{snapshot.InstanceId}",
            Name = first.Entity_DisplayName ?? snapshot.InstanceId,
            Manufacturer = first.Entity_Make ?? "rPDU2MQTT plugin",
            Model = first.Entity_Model ?? snapshot.InstanceId,
        };
    }

    private bool PluginSwitches(string instanceId)
        => integrations?.All.Any(i => i is Core.Integrations.IDeviceSourcePlugin d && i is Core.Integrations.IDeviceControlPlugin c
            && string.Equals(d.InstanceId, instanceId, StringComparison.OrdinalIgnoreCase) && c.Supports("on") && c.Supports("off")) == true;

    /// <summary>Buttons for the bridge device: rediscover and restart (see DiagnosticService).</summary>
    private IEnumerable<baseEntity> BuildDiagnosticButtons()
    {
        var bridge = new DiscoveryDevice
        {
            UniqueIdentifier = "rPDU2MQTT",
            Name = "rPDU2MQTT",
            Manufacturer = "rPDU2MQTT",
            Model = "MQTT Bridge",
        };

        yield return BuildButton("rPDU2MQTT_rediscover", "Rediscover",
            MQTTHelper.JoinPaths(cfg.MQTT.ParentTopic, MQTTHelper.RediscoverSuffix), bridge);
        yield return BuildButton("rPDU2MQTT_restart", "Restart",
            MQTTHelper.JoinPaths(cfg.MQTT.ParentTopic, MQTTHelper.RestartSuffix), bridge, deviceClass: "restart");
    }

    // Power-on action options (Geist values; "last" restores the pre-outage state).
    private static readonly string[] PowerOnActions = { "on", "off", "last" };

    /// <summary>
    /// Write-action entities for a controllable outlet: switch, reboot button, on/off/reboot delays
    /// (number), power-on action (select), and a reset-statistics button.
    /// </summary>
    private void collectOutletOperations(Outlet outlet, DiscoveryDevice parent, List<baseEntity> components)
    {
        var id = outlet.Entity_Identifier;
        var basePath = outlet.GetTopicPath();
        string state(string field) => MQTTHelper.JoinPaths(basePath, field);
        string command(string field) => MQTTHelper.JoinPaths(basePath, field, MqttPath.Set.ToJsonString());

        components.Add(BuildSwitch(outlet, parent));
        components.Add(BuildButton(id + "_reboot", "Reboot",
            MQTTHelper.JoinPaths(basePath, MqttPath.Reboot.ToJsonString()), parent, deviceClass: "restart"));

        components.Add(BuildNumber(id + "_onDelay", "On Delay", state("onDelay"), command("onDelay"), parent, min: 0, max: 3600, step: 1, unit: "s"));
        components.Add(BuildNumber(id + "_offDelay", "Off Delay", state("offDelay"), command("offDelay"), parent, min: 0, max: 3600, step: 1, unit: "s"));
        components.Add(BuildNumber(id + "_rebootDelay", "Reboot Delay", state("rebootDelay"), command("rebootDelay"), parent, min: 0, max: 3600, step: 1, unit: "s"));

        components.Add(BuildSelect(id + "_poaAction", "Power-On Action", state("poaAction"), command("poaAction"), PowerOnActions, parent));

        components.Add(BuildButton(id + "_resetStats", "Reset Statistics",
            MQTTHelper.JoinPaths(basePath, "resetStats"), parent));
    }

    private void collectDiscovery<TEntity>([AllowNull] TEntity entity, DiscoveryDevice parent, List<baseEntity> components) where TEntity : BaseEntity
    {
        if (entity is null)
            return;
        else if (entity is Device device)
        {
            // Create a device, to represent this device. It's the physical PDU shown in HA, so it
            // inherits the MAC/IP connections from the PDU-level device.
            var newParent = parent.CreateChild(device, inheritConnections: true);
            ApplyMakeModelOverride(newParent, device);
            newParent.SuggestedArea = deviceAreas.GetValueOrDefault(device.Entity_Identifier ?? "");

            // Device-level alarm.
            components.Add(BuildAlarm(device, newParent));

            // Discover outlets.
            collectDiscovery(device.Outlets, newParent, components);

            #region Hack - Discover Entities
            // Discover Entity
            // Hack- but, for my testing data, my PDU exposes four seperate entities.
            // (outlets) -> (breaker0, breaker1) -> (phase0)
            // And, total0
            // I don't really see any value in getting the data for the breakers, as it doesn't really correspond to any useful data.
            // As such- the phase0, and total0 entities are the only interesting ones...
            // And, as it turns out- they both expose the same data, but, phase0 exposes more sensors (such as voltage, and other data that does not total very well)
            // So- Only want to discover the ROOT value.
            // To do this- we are just going to find the entity, at the top of the layout.

            // In my testing, the root entity, contains a single name, "entity/phase0". So- this extracts "phase0".
            string? rootEntityName = null;
            if (device.Layout is not null && device.Layout.TryGetValue(0, out var rootLayout) && rootLayout.Length > 0)
                rootEntityName = rootLayout[0].Split("/", StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).LastOrDefault();

            if (!string.IsNullOrEmpty(rootEntityName))
            {
                var rootEntity = device.Entity.FirstOrDefault(o => o.Key == rootEntityName);
                collectDiscovery(rootEntity!, newParent, components);
            }
            #endregion

        }
        else if (entity is Outlet outlet)
        {
            // Create a device to represent the outlet. Prefix with the PDU name so outlets
            // stay distinguishable across multiple PDUs (e.g. "Rack-PDU-1 Dell: r730XD").
            var newParent = parent.CreateChild(outlet, prefixWithParentName: true);

            newParent.SuggestedArea = deviceAreas.GetValueOrDefault(outlet.Entity_Identifier ?? "");

            // Surface the physical outlet number (1-based, matching the PDU UI) in the device info.
            newParent.SerialNumber = $"Outlet {outlet.Key + 1}";

            // Remap Make/Model, IF specified in the configuration.
            RemapColumns(newParent, "Outlet", outlet.Name);
            // Per-outlet Make/Model override wins over the remap/inherited values.
            ApplyMakeModelOverride(newParent, outlet);

            // Discover outlet's state.
            components.Add(BuildState(outlet, newParent));

            // Outlet-level alarm.
            components.Add(BuildAlarm(outlet, newParent));

            // When write-actions are enabled, expose the controllable switch plus the outlet
            // operations: reboot, configurable delays, power-on action, and a reset-stats button.
            if (pluginSwitches is { } switches)
            {
                if (switches) components.Add(BuildSwitch(outlet, newParent));
            }
            else if (cfg.Primary.ActionsEnabled)
                collectOutletOperations(outlet, newParent, components);

            // Discover measurements
            collectDiscovery(outlet.Measurements, newParent, components);
        }
        else if (entity is Entity pduEntity)
        {
            // Discover measurements
            collectDiscovery(pduEntity.Measurements, parent, components);
        }
        else if (entity is Measurement measurement)
        {
            if (BuildMeasurement(measurement, parent) is { } sensor)
                components.Add(sensor);

            // Its threshold alarm, where the PDU has one (#99) — the high/low limits configured per circuit,
            // phase, outlet or total. Named after the reading so it can be told apart from the outlet's own
            // alarm on the same device, and only created where the hardware actually reports one, so a PDU
            // with no alarms configured gains no entities.
            if (Core.AlarmPayload.Reported(measurement.Alarm))
            {
                components.Add(BuildAlarm(measurement, parent, $"{measurement.Entity_DisplayName} Alarm"));
            }
        }
        else if (entity is GroupMeasurement groupMeasurement)
        {
            components.AddRange(BuildGroupMeasurements(groupMeasurement, parent));
        }
        else if (entity is OneViewGroup group)
        {
            // Create a device to represent the group.
            var newParent = parent.CreateChild(group);

            // Remap Make/Model, IF specified in the configuration.
            RemapColumns(newParent, "Oneview Group", group.Label);
            ApplyMakeModelOverride(newParent, group);

            // Discover measurements (per-group aggregate, and the cluster-wide PduTotal rollup).
            collectDiscovery(group.Entity.Outlets.Concat(group.Entity.PduTotal).SelectMany(o => o.Measurements), newParent, components);

            // Group actions (fan out to member outlets). The "Total"/"Unassigned" pseudo-groups have
            // no member mapping, so only offer actions on real groups.
            if (cfg.Primary.ActionsEnabled && group.MemberOutlets.Count > 0)
            {
                var control = MQTTHelper.JoinPaths(group.GetTopicPath(), "control");
                components.Add(BuildButton(group.Entity_Identifier + "_allOn", "All On", control, newParent, payloadPress: "on"));
                components.Add(BuildButton(group.Entity_Identifier + "_allOff", "All Off", control, newParent, payloadPress: "off"));
                components.Add(BuildButton(group.Entity_Identifier + "_rebootAll", "Reboot All", control, newParent, deviceClass: "restart", payloadPress: "reboot"));

                // Mirror each member outlet's switch onto the group device (distinct id; shares the
                // outlet's real state/command topics so it controls the actual outlet).
                foreach (var (deviceId, index) in group.MemberOutlets)
                    if (memberOutletLookup.TryGetValue($"{deviceId}/{index}", out var member))
                    {
                        var sw = BuildSwitch(member.Outlet, newParent);
                        // unique_id stays raw-key based (stable across renames).
                        sw.ID = group.Entity_Identifier + "_" + member.Outlet.Entity_Identifier + "_switch";
                        var number = (member.Outlet.Key + 1).ToString();
                        // entity/object_id — stable + templated (defaults to serial_outlet_number).
                        sw.Name = (string.IsNullOrWhiteSpace(cfg.HASS.GroupMemberObjectIdTemplate) ? "{serial}_outlet_{number}" : cfg.HASS.GroupMemberObjectIdTemplate)
                            .Replace("{serial}", member.Device.Key)
                            .Replace("{number}", number)
                            .Replace("{device}", member.Device.Entity_DisplayName)
                            .Replace("{group}", group.Entity_DisplayName)
                            .FormatName();
                        // Friendly display name (names can repeat across members); customizable.
                        sw.DisplayName = (string.IsNullOrWhiteSpace(cfg.HASS.GroupMemberNameTemplate) ? "{device} — Outlet {number} ({outlet})" : cfg.HASS.GroupMemberNameTemplate)
                            .Replace("{device}", member.Device.Entity_DisplayName)
                            .Replace("{outlet}", member.Outlet.Entity_DisplayName)
                            .Replace("{number}", number)
                            .Replace("{group}", group.Entity_DisplayName);
                        components.Add(sw);
                    }
            }
        }
    }

    private void collectDiscovery<TEntity>(IEnumerable<TEntity> entities, DiscoveryDevice parent, List<baseEntity> components)
        where TEntity : BaseEntity
    {
        foreach (var entity in entities)
            collectDiscovery(entity, parent, components);
    }

    private void collectDiscovery<TKey, TEntity>(Dictionary<TKey, TEntity> entities, DiscoveryDevice parent, List<baseEntity> components) where TKey : notnull where TEntity : BaseEntity
    {
        foreach (var (_, entity) in entities)
            collectDiscovery(entity, parent, components);
    }
}
