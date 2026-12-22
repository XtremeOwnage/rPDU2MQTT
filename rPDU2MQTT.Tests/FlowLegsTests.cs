using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Models.PDU;
using Xunit;

namespace rPDU2MQTT.Tests;

public class FlowLegsTests
{
    private sealed class Fixed(Dictionary<string, double> v) : IFlowValueSource
    {
        public bool TryGetValue(string node, string metric, out double value) => v.TryGetValue(node + "|" + metric, out value);
    }

    private static EnergyFlowConfig Wiring() => new()
    {
        Nodes =
        {
            new() { Id = "grid", Kind = "grid", Sources = { new() { Metric = "current" } } },
            new() { Id = "solar", Kind = "solar", Sources = { new() { Metric = "current" } } },
            new() { Id = "inv", Kind = "inverter" },
            new() { Id = "main", Kind = "panel", Sources = { new() { Metric = "current_l1" }, new() { Metric = "current_l2" } } },
            new() { Id = "ch1", Kind = "breaker" },
            new() { Id = "ch2", Kind = "breaker" },
            new() { Id = "ch3", Kind = "breaker" },
            new() { Id = "ch5", Kind = "breaker" },
        },
        Links = { new() { From = "grid", To = "inv" }, new() { From = "solar", To = "inv" }, new() { From = "inv", To = "main" } },
        Panels =
        {
            new PanelConfig
            {
                Id = "p", Node = "main",
                Breakers =
                {
                    new BreakerConfig { Slot = 1, Number = "1,3", Poles = 2, Description = "Range", State = BreakerState.Identified },
                    new BreakerConfig { Slot = 4, Number = "B04", State = BreakerState.Identified },
                    new BreakerConfig { Slot = 6, Number = "B06", State = BreakerState.Identified },
                },
            },
        },
        Clamps =
        {
            new CtClampConfig { Panel = "p", Breaker = "1,3", Leg = 1, Channel = "ch1" },
            new CtClampConfig { Panel = "p", Breaker = "1,3", Leg = 2, Channel = "ch2" },
            new CtClampConfig { Panel = "p", Breaker = "B04", Channel = "ch3", Reversed = true },
            new CtClampConfig { Panel = "p", Breaker = "B06", Channel = "ch5" },
        },
    };

    private static readonly Dictionary<string, double> Readings = new()
    {
        ["grid|current"] = 30, ["solar|current"] = 12,
        ["main|current_l1"] = 25, ["main|current_l2"] = 29,
        ["ch1|current"] = 20, ["ch2|current"] = 22, ["ch3|current"] = -7, ["ch5|current"] = 5,
    };

    private static FlowGraph Build(string metric, Dictionary<string, double>? readings = null, EnergyFlowConfig? flow = null)
        => FlowGraphBuilder.Build(new PduData(), flow ?? Wiring(), metric, new Fixed(readings ?? Readings));

    private static FlowNode Node(FlowGraph g, string id) => g.Nodes.Single(n => n.Id == id);

    [Theory]
    [InlineData(1, 1)] [InlineData(2, 1)] [InlineData(3, 2)] [InlineData(4, 2)] [InlineData(5, 1)] [InlineData(6, 1)] [InlineData(8, 2)]
    public void RowsAlternateLegs(int slot, int leg) => Assert.Equal(leg, FlowLegs.BusLeg(slot));

    [Fact]
    public void L1_KeepsOnlyWhatIsOnL1()
    {
        var g = Build(FlowLegs.CurrentL1);

        Assert.Equal(FlowLegs.CurrentL1, g.Metric);
        Assert.Equal(25, Node(g, "main").Value);
        Assert.Equal(20, Node(g, "breaker:p:1,3").Value);
        Assert.Equal(20, Node(g, "ch1").Value);
        Assert.Equal(0, Node(g, "ch2").Value);
        Assert.Equal(0, Node(g, "ch3").Value);
        Assert.Equal(5, Node(g, "ch5").Value);
        Assert.Null(Node(g, "main").Throughput);
        Assert.Null(Node(g, "main").Imbalance);
    }

    [Fact]
    public void L2_TakesEachPoleOnItsOwnLeg()
    {
        var g = Build(FlowLegs.CurrentL2);

        Assert.Equal(29, Node(g, "main").Value);
        Assert.Equal(22, Node(g, "breaker:p:1,3").Value);
        Assert.Equal(7, Node(g, "ch3").Value);
        Assert.Equal(0, Node(g, "ch5").Value);
        Assert.Null(Node(g, "main").Throughput);
    }

    [Fact]
    public void DcAndInverter_AreNotJudgedInAmps()
    {
        var g = Build(FlowLegs.CurrentL1);

        Assert.Equal(0, Node(g, "solar").Value);
        Assert.Null(Node(g, "inv").Imbalance);
        Assert.Null(Node(g, "inv").Throughput);
    }

    [Fact]
    public void LegBoundWithoutReading_IsUnavailable()
    {
        var readings = new Dictionary<string, double>(Readings);
        readings.Remove("main|current_l2");

        Assert.True(Node(Build(FlowLegs.CurrentL2, readings), "main").Unreported);
        Assert.False(Node(Build(FlowLegs.CurrentL1, readings), "main").Unreported);
    }

    [Fact]
    public void ReversedClamp_DoesNotZeroCurrent()
    {
        var g = Build("current");

        Assert.Equal(7, Node(g, "ch3").Value);
    }

    [Fact]
    public void SupplyOfUnknownSize_IsNotContradicted()
    {
        var flow = Wiring();
        flow.Nodes.Single(n => n.Id == "inv").Kind = "node";
        flow.Nodes.Single(n => n.Id == "solar").Sources.Clear();
        flow.Nodes.Add(new() { Id = "gen" });
        flow.Links.Add(new() { From = "gen", To = "inv" });
        flow.Panels.Clear();
        flow.Nodes.Single(n => n.Id == "main").Sources = [new() { Metric = "current" }];
        var readings = new Dictionary<string, double>(Readings) { ["main|current"] = 54 };
        readings.Remove("solar|current");

        var g = Build("current", readings, flow);

        Assert.Contains(g.Edges!, e => e.Target == "inv" && !e.Known);
        Assert.Null(Node(g, "inv").Imbalance);
    }

    [Fact]
    public void PlainCurrent_OfANodeMeasuredPerLeg_IsItsLargerLeg()
    {
        var g = Build("current");

        Assert.Equal(29, Node(g, "main").Value);
    }

    [Fact]
    public void UnmeteredPv_StillLeavesTheGridLinkKnown()
    {
        var flow = Wiring();
        flow.Nodes.Single(n => n.Id == "solar").Sources.Clear();
        flow.Nodes.Add(new() { Id = "grid_untracked", Mode = "untracked" });
        flow.Links.Add(new() { From = "grid", To = "grid_untracked" });
        var readings = new Dictionary<string, double>(Readings);
        readings.Remove("solar|current");

        var g = Build(FlowLegs.CurrentL1, readings, flow);

        var edge = Assert.Single(g.Edges!, e => e.Source == "grid" && e.Target == "inv");
        Assert.True(edge.Known);
        Assert.Equal(0, Node(g, "solar").Value);
    }

    [Fact]
    public void GridExportOnALeg_IsAReturnLane()
    {
        var flow = Wiring();
        var grid = flow.Nodes.Single(n => n.Id == "grid");
        grid.Sources.Add(new() { Metric = "current_l1", Direction = "split" });
        var readings = new Dictionary<string, double>(Readings)
        {
            ["grid|current_l1"] = 0, ["grid|current_l1#in"] = 4, ["grid|current#in"] = 9,
        };

        var g = Build(FlowLegs.CurrentL1, readings, flow);

        Assert.Equal(4, Assert.Single(g.Links, l => l.Target == "grid#in").Value);
    }

    [Fact]
    public void Current_ShowsEachNodeAtItsLargerLeg()
    {
        var g = Build("current");

        Assert.Equal("current", g.Metric);
        Assert.Equal(29, Node(g, "main").Value);
        Assert.Equal(22, Node(g, "breaker:p:1,3").Value);
        Assert.Equal(5, Node(g, "ch5").Value);
        Assert.Equal(7, Node(g, "ch3").Value);
        Assert.Equal(12, Node(g, "solar").Value);
        Assert.Equal(54, Assert.Single(g.Links, l => l.Source == "inv" && l.Target == "main").Value);
        Assert.False(Assert.Single(g.Edges!, l => l.Source == "solar" && l.Target == "inv").Known);
        Assert.Equal([25, 29], Node(g, "main").Legs!);
        Assert.Equal([5, 0], Node(g, "ch5").Legs!);
        Assert.All(g.Nodes, n => Assert.Null(n.Imbalance));
    }

    [Fact]
    public void Current_FlagsANodeContradictedOnEitherLeg()
    {
        var readings = new Dictionary<string, double>(Readings) { ["main|current_l2"] = 20 };

        var g = Build("current", readings);

        Assert.NotNull(Node(g, "main").Throughput);
    }

    [Fact]
    public void Grid_SuppliesTheInverterWhatItReads()
    {
        var readings = new Dictionary<string, double>(Readings) { ["grid|current_l1"] = 10, ["grid|current_l2"] = 29 };
        var flow = Wiring();
        flow.Nodes.Single(n => n.Id == "grid").Sources.AddRange([new() { Metric = "current_l1" }, new() { Metric = "current_l2" }]);
        flow.Nodes.Add(new() { Id = "grid_untracked", Mode = "untracked" });
        flow.Links.Add(new() { From = "grid", To = "grid_untracked" });

        var g = Build(FlowLegs.CurrentL1, readings, flow);

        Assert.Equal(10, Assert.Single(g.Edges!, e => e.Source == "grid" && e.Target == "inv").Value);
        Assert.Null(Node(g, "grid").Throughput);
    }

    [Fact]
    public void Exporting_GridSuppliesNothing()
    {
        var flow = new EnergyFlowConfig
        {
            Nodes =
            {
                new() { Id = "grid", Kind = "grid", Mode = "none", CreateUntracked = true, Sources = { new() { Metric = "current", Direction = "split" },
                    new() { Metric = "current_l1", Direction = "split" }, new() { Metric = "current_l2", Direction = "split" } } },
                new() { Id = "inv", Kind = "inverter", CreateUntracked = true },
                new() { Id = "solar", Kind = "solar", Sources = { new() { Metric = "realpower" } } },
                new() { Id = "battery", Kind = "battery", Sources = { new() { Metric = "current", Direction = "split" } } },
                new() { Id = "main", Kind = "panel", Mode = "none", Sources = { new() { Metric = "current_l1" }, new() { Metric = "current_l2" } } },
                new() { Id = "sub", Kind = "panel", Mode = "none", Sources = { new() { Metric = "current" } } },
            },
            Links =
            {
                new() { From = "battery", To = "inv" }, new() { From = "solar", To = "inv" }, new() { From = "grid", To = "inv" },
                new() { From = "inv", To = "main" }, new() { From = "inv", To = "sub" },
            },
        };
        var readings = new Dictionary<string, double>
        {
            ["grid|current"] = 0, ["grid|current#in"] = 23.5,
            ["grid|current_l1"] = 0, ["grid|current_l1#in"] = 24.3, ["grid|current_l2"] = 0, ["grid|current_l2#in"] = 23.6,
            ["battery|current"] = 0, ["battery|current#in"] = 0,
            ["main|current_l1"] = 8.7, ["main|current_l2"] = 8.0, ["sub|current"] = 1.0, ["solar|realpower"] = 11000,
        };

        foreach (var metric in new[] { FlowLegs.CurrentL1, FlowLegs.CurrentL2, FlowLegs.Current })
        {
            var g = Build(metric, readings, flow);
            var supply = g.Links.SingleOrDefault(l => l.Source == "grid" && l.Target == "inv");
            Assert.True(supply is null || supply.Value == 0, $"{metric}: grid -> inverter {supply?.Value}");
            Assert.Null(Node(g, "grid").Throughput);
        }
    }
}
