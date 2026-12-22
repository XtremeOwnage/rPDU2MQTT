using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Models.PDU;

namespace rPDU2MQTT.Tests;

public class DeviceConditionsTests
{
    private static Alarm A(string? state, string? severity = null) => new() { State = state!, Severity = severity! };

    private static Outlet O(int key, string state, Alarm? alarm = null, Alarm? reading = null)
    {
        var o = new Outlet { Key = key, State = state, Alarm = alarm! };
        o.Measurements.Add(new Measurement { Type = "realpower", Value = "10", Units = "W", Alarm = reading! });
        return o;
    }

    [Fact]
    public void Outlets_AreKeyedByFlowNode_AndNumberedFromOne()
    {
        var device = new Device { Key = "k", Entity_Name = "rack_1", Entity_DisplayName = "Rack 1", Entity_Model = " VRC " };
        device.Outlets.AddRange([O(1, "off"), O(0, "on")]);

        var c = DeviceConditions.For(device, stale: true);

        Assert.Equal(FlowNodeId.ForPdu("rack_1"), c.Node);
        Assert.Equal("VRC", c.Model);
        Assert.True(c.Stale);
        Assert.Null(c.Alarm);
        Assert.Equal([(FlowNodeId.ForOutlet("rack_1", 0), 1, "on"), (FlowNodeId.ForOutlet("rack_1", 1), 2, "off")],
            c.Outlets.Select(o => (o.Node, o.Number, o.State!)));
    }

    [Theory]
    [InlineData("none", null, null)]
    [InlineData("", "alarm", null)]
    [InlineData("tripped", "warning", "warning")]
    [InlineData("tripped", "alarm", "alarm")]
    [InlineData("tripped", null, "alarm")]
    public void Alarm_OnAReading_IsTheOutletsAlarm(string state, string? severity, string? expected)
    {
        var device = new Device { Entity_Name = "r" };
        device.Outlets.Add(O(0, "on", reading: A(state, severity)));
        Assert.Equal(expected, DeviceConditions.For(device).Outlets[0].Alarm);
    }

    [Fact]
    public void Worst_PrefersAlarmOverWarning() =>
        Assert.Equal("alarm", DeviceConditions.Worst([A("tripped", "warning"), null, A("tripped", "alarm"), A("none")]));

    [Fact]
    public void RelayFailure_IsAnAlarm()
    {
        var device = new Device { Entity_Name = "r" };
        var o = O(0, "on");
        o.RelayFailure = true;
        device.Outlets.Add(o);
        Assert.Equal("alarm", DeviceConditions.For(device).Outlets[0].Alarm);
    }

    [Fact]
    public void StateOf_OverridesTheReportedState()
    {
        var device = new Device { Entity_Name = "r" };
        device.Outlets.Add(O(0, "on"));
        Assert.Equal("off", DeviceConditions.For(device, stateOf: _ => "off").Outlets[0].State);
    }
}
