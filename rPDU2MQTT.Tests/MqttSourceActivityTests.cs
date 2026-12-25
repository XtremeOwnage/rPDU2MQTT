using rPDU2MQTT.Abstractions.Flow;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Core.Status;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Services;
using Xunit;

namespace rPDU2MQTT.Tests;

/// <summary>Offline and silent MQTT sources (#643).</summary>
public class MqttSourceActivityTests
{
    private const string Power = "esphome/devices/n31/sensor/hwh_power/state";
    private const string Status = "esphome/devices/n31/status";
    private static readonly DateTime T0 = new(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc);

    private static MqttSourceActivity Bound(params string[] topics)
    {
        var a = new MqttSourceActivity();
        a.Bind(topics, T0);
        return a;
    }

    private static DateTime Publish(MqttSourceActivity a, string topic, int count, int seconds, DateTime from)
    {
        for (var i = 0; i < count; i++) a.Arrived(topic, false, from = from.AddSeconds(seconds));
        return from;
    }

    private static Dictionary<string, List<(string NodeId, EnergyFlowSource Source)>> Bindings(params (string Node, EnergyFlowSource Source)[] sources)
        => EnergyFlowMqttSourceService.BuildBindings(sources.Select(s => new EnergyFlowNode { Id = s.Node, Sources = [s.Source] }));

    [Theory]
    [InlineData(Power, Status)]
    [InlineData("solar_assistant/inverter_1/pv_power/state", "solar_assistant/status")]
    [InlineData("n30/l1_power", "n30/status")]
    public void StatusTopics_CoverTheDevice(string topic, string status)
        => Assert.Contains(status, MqttSourceActivity.StatusTopics(topic));

    [Fact]
    public void StatusTopics_IgnoreOtherDevices()
        => Assert.DoesNotContain("esphome/devices/n30/status", MqttSourceActivity.StatusTopics(Power));

    [Fact]
    public void Offline_ExpiresOnlyThatDevicesReadings()
    {
        var bindings = Bindings(
            ("hwh", new EnergyFlowSource { Topic = Power, Metric = "realpower" }),
            ("meter", new EnergyFlowSource { Topic = "esphome/devices/n31/sensor/total/state", Metric = "energy", StaleAfterSeconds = 0 }),
            ("other", new EnergyFlowSource { Topic = "esphome/devices/n30/sensor/p/state", Metric = "realpower" }));
        var cache = new FlowValueCache();
        foreach (var topic in bindings.Keys) EnergyFlowMqttSourceService.Apply(bindings, cache, topic, "4800", T0);

        Assert.Equal(1, EnergyFlowMqttSourceService.Expire(bindings, cache, Status));

        Assert.False(cache.TryGetValue("hwh", "realpower", T0, out _));
        Assert.True(cache.TryGetValue("meter", "energy", T0, out _));
        Assert.True(cache.TryGetValue("other", "realpower", T0, out _));
        Assert.True(cache.TryDescribe("hwh", "realpower", T0, out var r));
        Assert.False(r.Fresh);

        EnergyFlowMqttSourceService.Apply(bindings, cache, Power, "10", T0);
        Assert.True(cache.TryGetValue("hwh", "realpower", T0, out var v));
        Assert.Equal(10, v);
    }

    [Fact]
    public void Offline_WithholdsASumUntilThePartReturns()
    {
        const string b = "esphome/devices/n30/sensor/p/state";
        var bindings = Bindings(
            ("main", new EnergyFlowSource { Topic = Power, Metric = "realpower" }),
            ("main", new EnergyFlowSource { Topic = b, Metric = "realpower" }));
        var cache = new FlowValueCache();
        EnergyFlowMqttSourceService.Apply(bindings, cache, Power, "1", T0);
        EnergyFlowMqttSourceService.Apply(bindings, cache, b, "2", T0);
        EnergyFlowMqttSourceService.Expire(bindings, cache, Status);

        EnergyFlowMqttSourceService.Apply(bindings, cache, b, "2", T0);
        Assert.False(cache.TryGetValue("main", "realpower", T0, out _));
        EnergyFlowMqttSourceService.Apply(bindings, cache, Power, "3", T0);
        Assert.True(cache.TryGetValue("main", "realpower", T0, out var v));
        Assert.Equal(5, v);
    }

    [Fact]
    public async Task Sink_ExpiresOnlyWhatTheSourceWrote()
    {
        var cache = new FlowValueCache();
        var sink = new FlowValueSink(cache);
        Assert.True(Metrics.TryParse("realpower", out var power));
        await sink.EmitAsync(new("mqtt", DateTimeOffset.UtcNow, 1, [new("a", power, 1, 900)]));
        await sink.EmitAsync(new("modbus", DateTimeOffset.UtcNow, 1, [new("b", power, 2, 900)]));

        sink.Expire("mqtt", "a", power);
        sink.Expire("mqtt", "b", power);

        Assert.False(cache.TryGetValue("a", power.CanonicalName(), out _));
        Assert.True(cache.TryGetValue("b", power.CanonicalName(), out _));
    }

    [Fact]
    public void RetainedValueFromAnOfflineDeviceIsIgnored_LiveOneIsNot()
    {
        var a = Bound(Power);
        Assert.True(a.ApplyStatus(Status, "offline", true, T0));
        Assert.False(a.Arrived(Power, true, T0.AddSeconds(1)));
        Assert.Equal((SourceState.Offline, Status), a.StateOf(Power, 900, T0.AddSeconds(1)));

        Assert.True(a.Arrived(Power, false, T0.AddSeconds(2)));
        Assert.Equal(SourceState.Reporting, a.StateOf(Power, 900, T0.AddSeconds(2)).State);

        Assert.False(a.ApplyStatus(Status, "offline", true, T0.AddSeconds(3)));
        Assert.Equal(SourceState.Reporting, a.StateOf(Power, 900, T0.AddSeconds(3)).State);
        Assert.True(a.ApplyStatus(Status, "offline", false, T0.AddSeconds(4)));
        Assert.Equal(SourceState.Offline, a.StateOf(Power, 900, T0.AddSeconds(4)).State);
    }

    [Fact]
    public void Online_ClearsOffline_AndOtherPayloadsAreIgnored()
    {
        var a = Bound(Power);
        Assert.False(a.ApplyStatus(Status, "42", false, T0));
        a.ApplyStatus(Status, "offline", false, T0);
        a.ApplyStatus(Status, "online", false, T0);
        Assert.Equal(SourceState.Reporting, a.StateOf(Power, 900, T0).State);
    }

    [Fact]
    public void StaleAfter_FollowsThePublishInterval()
    {
        var a = Bound(Power);
        Assert.Equal(900, a.StaleAfter(Power, 900));

        var last = Publish(a, Power, 40, 30, T0);

        Assert.Equal(90, a.StaleAfter(Power, 900));
        Assert.Equal(30, a.StaleAfter(Power, 30));
        Assert.Equal(0, a.StaleAfter(Power, 0));
        Assert.Equal(SourceState.Reporting, a.StateOf(Power, 900, last.AddSeconds(90)).State);
        Assert.Equal(SourceState.Silent, a.StateOf(Power, 900, last.AddSeconds(91)).State);
    }

    [Fact]
    public void StaleAfter_HasAFloor()
    {
        var a = Bound(Power);
        Publish(a, Power, 1000, 1, T0);
        Assert.Equal(60, a.StaleAfter(Power, 900));
    }

    [Fact]
    public void StaleAfter_KeepsTheLimitForATopicThatPublishesOnChange()
    {
        var a = Bound(Power);
        var last = Publish(a, Power, 1, 1, T0);
        last = Publish(a, Power, 1, 600, last);
        Publish(a, Power, 500, 5, last);
        Assert.Equal(900, a.StaleAfter(Power, 900));
    }

    [Fact]
    public void OutagesAndReconnectsAreNotIntervals()
    {
        var a = Bound(Power);
        var last = Publish(a, Power, 40, 30, T0);
        a.ApplyStatus(Status, "offline", false, last);
        last = Publish(a, Power, 1, 7200, last);
        a.ConnectionReset();
        Publish(a, Power, 1, 7200, last);
        Assert.Equal(90, a.StaleAfter(Power, 900));
    }

    [Fact]
    public void Describe_NamesOfflineAndSilentSources()
    {
        const string silent = "tele/kettle/power";
        var bindings = Bindings(
            ("hwh", new EnergyFlowSource { Topic = Power, Metric = "realpower" }),
            ("kettle", new EnergyFlowSource { Topic = silent, Metric = "realpower" }));
        var a = Bound([.. bindings.Keys]);

        Assert.Equal(HealthLevel.Good, EnergyFlowMqttSourceService.Describe(bindings, a, 2, 0, T0).Level);

        a.ApplyStatus(Status, "offline", false, T0);
        var health = EnergyFlowMqttSourceService.Describe(bindings, a, 2, 0, T0.AddSeconds(901));
        Assert.Equal(HealthLevel.Warn, health.Level);
        Assert.Equal("Offline: esphome/devices/n31 (1 binding(s)) · Silent: tele/kettle/power", health.Detail);

        var board = new StatusBoard();
        board.Report("mqtt-source", StatusBoard.ComponentKind.Integration, StatusBoard.From(health, "MQTT sources"));
        Assert.Equal(StatusLevel.Warn, board.For("mqtt-source")!.Level);
        Assert.Equal("Sources offline", board.For("mqtt-source")!.State);
    }
}
