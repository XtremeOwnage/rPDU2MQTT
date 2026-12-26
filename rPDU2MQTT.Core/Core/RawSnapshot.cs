using rPDU2MQTT.Extensions;
using rPDU2MQTT.Models.PDU;
using rPDU2MQTT.Models.PDU.DummyDevices;

namespace rPDU2MQTT.Core.Transport;

// Wire contract for one poll. A field not listed here is lost on the way to the consumer.

public sealed record RawSnapshot(string InstanceId, DateTime TimestampUtc, List<RawDevice> Devices);

public sealed record RawDevice(
    string? Key, string? Name, string? Label, string? EntityName, string? DisplayName,
    string? Make, string? Model, string? State, string? Type,
    List<RawOutlet> Outlets, List<RawEntity> Entities, Alarm? Alarm = null,
    // layout[0] names the root entity for Home Assistant discovery.
    Dictionary<int, string[]>? Layout = null,
    string? IpAddress = null, string? MacAddress = null, string? Firmware = null, string? Hardware = null);

public sealed record RawOutlet(
    int Key, string? Name, string? Label, string? EntityName, string? DisplayName,
    string? Make, string? Model, string? State, List<RawMeasurement> Measurements, Alarm? Alarm = null,
    // Published by PublishOutletConfig and backing the writable delay/power-on entities in Home Assistant.
    long OnDelay = 0, long OffDelay = 0, long RebootDelay = 0, string? PoaAction = null);

public sealed record RawEntity(
    string? Key, string? Name, string? Label, string? EntityName, string? DisplayName,
    List<RawMeasurement> Measurements);

public sealed record RawMeasurement(
    string? Key, string? Type, string? EntityName, string? DisplayName, string? Value, string? Units, string? State,
    Alarm? Alarm = null);

/// <summary>Maps between the live <see cref="PduData"/> model and the <see cref="RawSnapshot"/> wire form.</summary>
public static class RawSnapshotMapper
{
    /// <summary>Producer side: project a transformed snapshot onto the wire contract.</summary>
    public static RawSnapshot ToWire(string instanceId, DateTime timestampUtc, PduData data) =>
        new(instanceId, timestampUtc, data.Devices.Select(ToWire).ToList());

    private static RawDevice ToWire(Device d) => new(
        d.Key, d.Name, d.Label, d.Entity_Name, d.Entity_DisplayName, d.Entity_Make, d.Entity_Model, d.State, d.Type,
        d.Outlets.Select(ToWire).ToList(), d.Entity.Select(ToWire).ToList(), d.Alarm, d.Layout,
        d.IpAddress, d.MacAddress, d.Firmware, d.Hardware);

    private static RawOutlet ToWire(Outlet o) => new(
        o.Key, o.Name, o.Label, o.Entity_Name, o.Entity_DisplayName, o.Entity_Make, o.Entity_Model, o.State,
        o.Measurements.Select(ToWire).ToList(), o.Alarm,
        o.OnDelay, o.OffDelay, o.RebootDelay, o.PoaAction);

    private static RawEntity ToWire(Entity e) => new(
        e.Key, e.Name, e.Label, e.Entity_Name, e.Entity_DisplayName, e.Measurements.Select(ToWire).ToList());

    private static RawMeasurement ToWire(Measurement m) => new(
        m.Key, m.Type, m.Entity_Name, m.Entity_DisplayName, m.Value, m.Units, m.State, m.Alarm);

    /// <summary>
    /// Restores the topic wiring and identifiers, which are not on the wire. Must match what the poller does.
    /// </summary>
    /// <param name="data">The rebuilt graph, straight out of <see cref="ToData"/>.</param>
    /// <param name="parentTopic">The MQTT parent topic — the root of every path (<c>MQTT.ParentTopic</c>).</param>
    /// <param name="rootIdentifier">The root's <c>Entity_Identifier</c>, which every child id is built from.</param>
    public static void Rewire(PduData data, string parentTopic, string rootIdentifier)
    {
        // Stands in for the poller's root document, which is not on the wire.
        var root = new DummyEntity
        {
            Record_Key = parentTopic ?? "",
            Record_Parent = null,
            Entity_Identifier = rootIdentifier ?? "",
        };

        data.Devices.SetParentAndIdentifier(root, o => o.Key);
        foreach (var device in data.Devices)
        {
            device.Entity.SetParentAndIdentifier(BaseEntity.FromDevice(device, MqttPath.Entity), o => o.Key);
            device.Outlets.SetParentAndIdentifier(BaseEntity.FromDevice(device, MqttPath.Outlets), o => o.Key.ToString());

            foreach (var entity in device.Entity)
                entity.Measurements.SetParentAndIdentifier(BaseEntity.FromDevice(entity, MqttPath.Measurements), o => o.Type);
            foreach (var outlet in device.Outlets)
                outlet.Measurements.SetParentAndIdentifier(BaseEntity.FromDevice(outlet, MqttPath.Measurements), o => o.Type);
        }
    }

    /// <summary>Consumer side: rebuild a ready-to-render <see cref="PduData"/> (keys + computed names restored).</summary>
    public static PduData ToData(RawSnapshot snapshot)
    {
        var data = new PduData();
        foreach (var d in snapshot.Devices)
        {
            var device = new Device
            {
                Key = d.Key!, Name = d.Name!, Label = d.Label!, State = d.State!, Type = d.Type!,
                Entity_Name = d.EntityName!, Entity_DisplayName = d.DisplayName!, Entity_Make = d.Make, Entity_Model = d.Model,
                Alarm = d.Alarm!, Layout = d.Layout!,
                IpAddress = d.IpAddress, MacAddress = d.MacAddress, Firmware = d.Firmware, Hardware = d.Hardware,
            };
            foreach (var o in d.Outlets)
                device.Outlets.Add(ToOutlet(o));
            foreach (var e in d.Entities)
                device.Entity.Add(ToEntity(e));
            data.Devices.Add(device);
        }
        return data;
    }

    private static Outlet ToOutlet(RawOutlet o)
    {
        var outlet = new Outlet
        {
            Key = o.Key, Name = o.Name!, Label = o.Label!, State = o.State!,
            Entity_Name = o.EntityName!, Entity_DisplayName = o.DisplayName!, Entity_Make = o.Make, Entity_Model = o.Model,
            Alarm = o.Alarm!,
            OnDelay = o.OnDelay, OffDelay = o.OffDelay, RebootDelay = o.RebootDelay, PoaAction = o.PoaAction!,
        };
        foreach (var m in o.Measurements)
            outlet.Measurements.Add(ToMeasurement(m));
        return outlet;
    }

    private static Entity ToEntity(RawEntity e)
    {
        var entity = new Entity
        {
            Key = e.Key!, Name = e.Name!, Label = e.Label!,
            Entity_Name = e.EntityName!, Entity_DisplayName = e.DisplayName!,
        };
        foreach (var m in e.Measurements)
            entity.Measurements.Add(ToMeasurement(m));
        return entity;
    }

    private static Measurement ToMeasurement(RawMeasurement m) => new()
    {
        Key = m.Key!, Type = m.Type!, Value = m.Value!, Units = m.Units!, State = m.State!,
        Entity_Name = m.EntityName!, Entity_DisplayName = m.DisplayName!,
        Alarm = m.Alarm!,
    };
}
