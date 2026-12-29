using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Models.Config;
using Xunit;

namespace rPDU2MQTT.Tests;

public class CircuitRatingTests
{
    [Theory]
    [InlineData("14 AWG", "", 15)]
    [InlineData("14awg", "", 15)]
    [InlineData("12 AWG THWN", "copper", 20)]
    [InlineData("12/2 NM-B", "", 20)]
    [InlineData("12-2", "", 20)]
    [InlineData("#10", "", 30)]
    [InlineData("12 AWG", "aluminium", 15)]
    [InlineData("14 AWG", "aluminium", null)]
    [InlineData("6 AWG", "", 55)]
    [InlineData("6 AWG THHN", "", 65)]
    [InlineData("6/3 NM-B", "", 55)]
    [InlineData("6 AWG THWN-2", "", 65)]
    [InlineData("2/0 AWG", "copper", 175)]
    [InlineData("4/0 SER", "aluminium", 180)]
    [InlineData("250 kcmil", "", 255)]
    [InlineData("2.5 mm2", "", null)]
    [InlineData("4 mm²", "", null)]
    [InlineData("13 AWG", "", null)]
    [InlineData("unknown", "", null)]
    [InlineData("", "", null)]
    [InlineData(null, null, null)]
    public void WireAmps_ReadsThePrintedSize(string? gauge, string? conductor, int? expected) =>
        Assert.Equal(expected, CircuitRating.WireAmps(gauge, conductor));

    private static EnergyFlowConfig With(params BreakerConfig[] breakers) => new()
    {
        Panels = { new PanelConfig { Id = "main", Breakers = [.. breakers] } },
    };

    [Theory]
    [InlineData(20, "14 AWG", 15.0)]
    [InlineData(15, "12 AWG", 15.0)]
    [InlineData(20, "", 20.0)]
    [InlineData(null, "14 AWG", 15.0)]
    [InlineData(null, "", null)]
    public void For_TakesTheLowerOfBreakerAndWire(int? amps, string gauge, double? expected)
    {
        var flow = With(new BreakerConfig { Slot = 1, Number = "1", Amps = amps, Gauge = gauge, State = BreakerState.Identified });
        Assert.Equal(expected, CircuitRating.For(flow).SingleOrDefault()?.Amps);
    }

    [Fact]
    public void For_NamesTheNodeTheBreakerIsDrawnAs()
    {
        var flow = With(
            new BreakerConfig { Slot = 1, Number = "1", Amps = 20, Node = "kitchen", State = BreakerState.Identified },
            new BreakerConfig { Slot = 2, Number = "2", Amps = 15, State = BreakerState.Identified },
            new BreakerConfig { Slot = 5, Number = "5,7", Poles = 2, Amps = 40, State = BreakerState.Identified });
        flow.Nodes.AddRange([new() { Id = "l1" }, new() { Id = "l2" }]);
        flow.Clamps.AddRange([
            new() { Label = "a", Panel = "main", Breaker = "2", Channel = "plugin:meter" },
            new() { Label = "b", Panel = "main", Breaker = "5,7", Leg = 1, Channel = "l1" },
            new() { Label = "c", Panel = "main", Breaker = "5,7", Leg = 2, Channel = "l2" }]);
        Assert.Equal(["breaker:main:5,7", "kitchen", "plugin:meter"], CircuitRating.For(flow, ["plugin:meter"]).Select(r => r.Node).Order());
    }

    [Fact]
    public void For_SkipsANodeSharedByTwoBreakers() => Assert.Empty(CircuitRating.For(With(
        new BreakerConfig { Slot = 1, Number = "1", Amps = 20, Node = "shed", State = BreakerState.Identified },
        new BreakerConfig { Slot = 2, Number = "2", Amps = 20, Node = "shed", State = BreakerState.Identified })));
}
