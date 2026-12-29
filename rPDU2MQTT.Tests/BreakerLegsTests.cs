using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Models.PDU;
using Xunit;

namespace rPDU2MQTT.Tests;

/// <summary>A breaker measured leg by leg is one node (#598).</summary>
public class BreakerLegsTests
{
    private const string Dryer = "breaker:main:31,33";

    private sealed class Fixed(Dictionary<string, double> v, bool exclusive = false) : IFlowValueSource
    {
        public bool Exclusive => exclusive;
        public bool TryGetValue(string node, string metric, out double value) => v.TryGetValue(node + "|" + metric, out value);
    }

    private static EnergyFlowConfig Flow() => new()
    {
        Nodes =
        {
            new() { Id = "panel", Kind = "panel" },
            new() { Id = "l1", Label = "Dryer L1", Kind = "breaker", Tags = ["imported", "n31"] },
            new() { Id = "l2", Label = "Dryer L2", Kind = "breaker", Tags = ["imported"] },
            new() { Id = "motor", Kind = "load" },
        },
        Links = { new() { From = "panel", To = "l1" }, new() { From = "panel", To = "l2" }, new() { From = "l1", To = "motor" }, new() { From = "l2", To = "motor" } },
        Groups = { new() { Id = "laundry", Members = ["l1", "l2"] } },
        Panels = { new() { Id = "main", Node = "panel", Breakers = { new() { Slot = 31, Number = "31,33", Poles = 2, Description = "Dryer", State = BreakerState.Identified, Tags = ["240v"] } } } },
        Clamps =
        {
            new() { Panel = "main", Breaker = "31,33", Leg = 1, Channel = "l1" },
            new() { Panel = "main", Breaker = "31,33", Leg = 2, Channel = "l2" },
        },
    };

    private static FlowGraph Build(EnergyFlowConfig flow, string metric, Dictionary<string, double> v, bool past = false)
        => FlowGraphBuilder.Build(new PduData(), flow, metric, new Fixed(v, past));

    [Fact]
    public void LinksAndTagsOnTheLegs_MoveToTheBreaker()
    {
        var flow = Flow();
        var g = Build(flow, "realpower", new() { ["l1|realpower"] = 1000, ["l2|realpower"] = 1200 });

        Assert.DoesNotContain(g.Nodes, n => n.Id is "l1" or "l2");
        var dryer = g.Nodes.Single(n => n.Id == Dryer);
        Assert.Equal(2200, dryer.Value);
        Assert.Equal(["240v", "imported", "n31"], dryer.Tags);
        Assert.Single(g.Links, l => l.Source == "panel" && l.Target == Dryer);
        Assert.Single(g.Links, l => l.Source == Dryer && l.Target == "motor");
        Assert.Equal(4, flow.Links.Count);
        Assert.Equal(4, flow.Nodes.Count);
    }

    [Theory]
    [InlineData("energy_d", 3, 4, 7)]
    [InlineData("voltage", 119, 121, 121)]
    [InlineData("frequency", 60, 60, 60)]
    [InlineData("current", 9, 11, 11)]
    public void LegsCombineByMetric(string metric, double one, double two, double expected)
    {
        var g = Build(Flow(), metric, new() { [$"l1|{metric}"] = one, [$"l2|{metric}"] = two });
        Assert.Equal(expected, g.Nodes.Single(n => n.Id == Dryer).Value);
    }

    [Fact]
    public void PowerFactor_IsRealOverApparent()
    {
        var chain = PanelMap.For(Flow()).Chains[0];
        var live = new Dictionary<string, double> { ["l1|powerfactor"] = 1, ["l2|powerfactor"] = 0.5, ["l1|realpower"] = 100, ["l2|realpower"] = 50, ["l1|apparentpower"] = 100, ["l2|apparentpower"] = 100 };
        Assert.Equal(0.75, PanelMap.Power(chain, new Fixed(live), "powerfactor"));
        live.Remove("l2|apparentpower");
        Assert.Null(PanelMap.Power(chain, new Fixed(live), "powerfactor"));
    }

    [Theory]
    [InlineData("realpower")]
    [InlineData("current")]
    public void APastMoment_UsesTheBreakersOwnStoredReading(string metric)
    {
        var g = Build(Flow(), metric, new() { [$"{Dryer}|{metric}"] = 15 }, past: true);
        Assert.Equal(15, g.Nodes.Single(n => n.Id == Dryer).Value);
    }

    private static EnergyFlowConfig Metered()
    {
        var flow = Flow();
        flow.Nodes[0].Mode = "none";
        flow.Nodes[0].Sources = [new() { Metric = "current_l1", Topic = "a" }, new() { Metric = "current_l2", Topic = "b" }];
        flow.Nodes.Add(new() { Id = "inverter", Kind = "inverter", Mode = "none" });
        flow.Nodes.Add(new() { Id = "fridge", Kind = "breaker", Mode = "none" });
        flow.Links.Add(new() { From = "inverter", To = "panel" });
        flow.Links.Add(new() { From = "panel", To = "fridge" });
        flow.Panels[0].Breakers.Add(new() { Slot = 1, Number = "1", Poles = 1, State = BreakerState.Identified });
        flow.Clamps.Add(new() { Panel = "main", Breaker = "1", Leg = 1, Channel = "fridge" });
        return flow;
    }

    [Fact]
    public void APastMoment_WithLegReadings_AddsBothLegsOnTheLinks()
    {
        var values = new HistoricalFlowValues(new Dictionary<string, IReadOnlyDictionary<string, double>>
        {
            ["current"] = new Dictionary<string, double> { ["panel"] = 47, [Dryer] = 40, ["l1"] = 40, ["l2"] = 39, ["fridge"] = 2 },
            ["current_l1"] = new Dictionary<string, double> { ["panel"] = 44 },
            ["current_l2"] = new Dictionary<string, double> { ["panel"] = 47 },
        });
        var g = FlowGraphBuilder.Build(new PduData(), Metered(), "current", values);

        Assert.Equal(47, g.Nodes.Single(n => n.Id == "panel").Value);
        Assert.Equal(79, g.Links.Single(l => l.Source == "panel" && l.Target == Dryer).Value);
        Assert.Equal(2, g.Links.Single(l => l.Source == "panel" && l.Target == "fridge").Value);
    }

    [Fact]
    public void APastMoment_CarriesThePanelsCurrentOnItsLinks()
    {
        var flow = Metered();
        var g = Build(flow, "current", new() { ["inverter|current"] = 47, ["panel|current"] = 47, [$"{Dryer}|current"] = 40, ["fridge|current"] = 2 }, past: true);

        double Amps(string from, string to) => g.Links.Single(l => l.Source == from && l.Target == to).Value;
        Assert.Equal(47, g.Nodes.Single(n => n.Id == "panel").Value);
        Assert.Equal(40, Amps("panel", Dryer));
        Assert.Equal(2, Amps("panel", "fridge"));
        Assert.Equal(47, Amps("inverter", "panel"));
    }

    [Fact]
    public void ABreakerWithNoStoredReading_IsFilledFromBothLegs()
    {
        var flow = Flow();
        Assert.Equal(7, BreakerLegs.Fill(flow, "energy_d", new Dictionary<string, double> { ["l1"] = 3, ["l2"] = 4 })[Dryer]);
        Assert.False(BreakerLegs.Fill(flow, "energy_d", new Dictionary<string, double> { ["l1"] = 3 }).ContainsKey(Dryer));
        Assert.Equal([Dryer, "l1", "l2"], BreakerLegs.With(flow, [Dryer]));
    }

    [Fact]
    public void Migrate_RepointsLinksAndGroups_AndKeepsTheLegNodes()
    {
        var flow = Flow();
        flow.Balance.Home = ["l1", "l2"];
        BreakerLegs.Migrate(flow);

        Assert.Equal([("panel", Dryer), (Dryer, "motor")], flow.Links.Select(l => (l.From, l.To)));
        Assert.Equal([Dryer], flow.Groups[0].Members);
        Assert.Equal([Dryer], flow.Balance.Home);
        Assert.Contains(flow.Nodes, n => n.Id == "l1");
    }

    [Fact]
    public void ANamedNode_FedByItsLegs_StaysTheBreaker()
    {
        var flow = Flow();
        flow.Nodes.Add(new() { Id = "dryer", Kind = "load" });
        flow.Panels[0].Breakers[0].Node = "dryer";
        flow.Links.Add(new() { From = "l1", To = "dryer" });

        var g = Build(flow, "realpower", new() { ["l1|realpower"] = 1000, ["l2|realpower"] = 1200 });
        Assert.Equal(2200, g.Nodes.Single(n => n.Id == "dryer").Value);
        Assert.DoesNotContain(g.Nodes, n => n.Id is "l1" or "l2");
    }

    [Fact]
    public void LegsStayNodes_WhenNoBreakerNodeReplacesThem()
    {
        var unused = Flow();
        unused.Panels[0].Breakers[0].State = BreakerState.Unused;
        Assert.Empty(BreakerLegs.Of(unused));

        var missing = Flow();
        missing.Panels[0].Breakers[0].Node = "nothing_by_this_name";
        Assert.Empty(BreakerLegs.Of(missing));

        var whole = Flow();
        whole.Clamps[0].Whole = true;
        Assert.Empty(BreakerLegs.Of(whole));
    }

    [Theory]
    [InlineData("1,3,N31,1,1,N31,2,10: Dryer", "n31_1_1", "n31_2_10", "Dryer")]
    [InlineData("1,3,N31,5,N31,6: Dryer", "n31_5", "n31_6", "Dryer")]
    [InlineData("1,3: N31,1,1: N31,2,10: Dryer", "n31_1_1", "n31_2_10", "Dryer")]
    [InlineData("1,3,N31,1,1: Dryer, 2", "n31_1_1", "", "Dryer, 2")]
    [InlineData("1,N31,1,1: Dryer", "n31_1_1", "", "Dryer")]
    public void ADirectoryLine_ReadsAChannelPerLeg(string line, string one, string two, string description)
    {
        var row = PanelDirectoryImport.ParseLine(line);
        Assert.Equal((one, two, description), (row.Channel, row.Channel2, row.Description));
    }
}
