using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Models.PDU;
using Xunit;

public class SolarStringFlowTests
{
    private sealed class Fixed(Dictionary<string, double> v) : IFlowValueSource
    {
        public bool TryGetValue(string node, string metric, out double value) => v.TryGetValue(node + "|" + metric, out value);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void TwoStringsOfMeasuredPanels_OnOneMppt_EachCarryTheirSum(bool grouped)
    {
        var flow = new EnergyFlowConfig();
        var readings = new Dictionary<string, double> { ["mppt|realpower"] = 500 };
        flow.Nodes.Add(new() { Id = "inverter", Kind = "inverter" });
        flow.Nodes.Add(new() { Id = "mppt", Kind = "node" });
        flow.Links.Add(new() { From = "mppt", To = "inverter" });
        foreach (var (s, watts) in new[] { ("a", 100.0), ("b", 150.0) })
        {
            flow.Nodes.Add(new() { Id = s, Kind = "solar", Tags = { "pv-string" } });
            flow.Links.Add(new() { From = s, To = "mppt" });
            for (var i = 0; i < 2; i++)
            {
                var panel = $"{s}{i}";
                flow.Nodes.Add(new() { Id = panel, Kind = "solar" });
                flow.Links.Add(new() { From = panel, To = s });
                readings[panel + "|realpower"] = watts;
            }
        }

        if (grouped)
            foreach (var s in new[] { "a", "b" })
                flow.Groups.Add(new EnergyFlowGroup { Id = s, Kind = "solar", Label = s, Members = { s + "0", s + "1" } });

        var g = FlowGraphBuilder.Build(new PduData(), flow, "realpower", new Fixed(readings));

        var a = Assert.Single(g.Links, l => l.Source == "a" && l.Target == "mppt");
        var b = Assert.Single(g.Links, l => l.Source == "b" && l.Target == "mppt");
        Assert.True(a.Known && b.Known);
        Assert.Equal(200, a.Value);
        Assert.Equal(300, b.Value);
        Assert.Equal(FlowDerivation.Summed, g.Nodes.Single(n => n.Id == "a").Derivation);
    }
    [Fact]
    public void StringWithAnUnreportedPanel_SumsWhatReports_AndTheMpptRestIsUnaccounted()
    {
        var flow = new EnergyFlowConfig();
        var readings = new Dictionary<string, double> { ["mppt|realpower"] = 2000, ["p0|realpower"] = 100, ["p1|realpower"] = 150 };
        flow.Nodes.Add(new() { Id = "inverter", Kind = "inverter" });
        flow.Nodes.Add(new() { Id = "mppt", Kind = "node" });
        flow.Nodes.Add(new() { Id = "s", Kind = "solar", Tags = { "pv-string" } });
        flow.Links.Add(new() { From = "mppt", To = "inverter" });
        flow.Links.Add(new() { From = "s", To = "mppt" });
        foreach (var p in new[] { "p0", "p1", "p2" })
        {
            flow.Nodes.Add(new() { Id = p, Kind = "solar", Sources = { new() { Metric = "realpower" } } });
            flow.Links.Add(new() { From = p, To = "s" });
        }

        var g = FlowGraphBuilder.Build(new PduData(), flow, "realpower", new Fixed(readings));

        var s = g.Nodes.Single(n => n.Id == "s");
        Assert.Equal(250, s.Value);
        Assert.True(s.Partial);
        Assert.Null(s.Imbalance);
        var known = Assert.Single(g.Links, l => l.Source == "s" && l.Target == "mppt" && !l.Unaccounted);
        Assert.Equal(250, known.Value);
        var rest = Assert.Single(g.Links, l => l.Source == "s" && l.Target == "mppt" && l.Unaccounted);
        Assert.Equal(1750, rest.Value);
        Assert.Null(g.Nodes.Single(n => n.Id == "mppt").Imbalance);
    }

    [Theory]
    [InlineData("current", 7.0)]
    [InlineData("voltage", 68.0)]
    [InlineData("temperature", null)]
    public void SeriesString_CurrentIsShared_VoltageAdds(string metric, double? expected)
    {
        var flow = new EnergyFlowConfig();
        var readings = new Dictionary<string, double>
        {
            ["p0|current"] = 6.5, ["p1|current"] = 7.0, ["p0|voltage"] = 34, ["p1|voltage"] = 34,
            ["p0|temperature"] = 20, ["p1|temperature"] = 21,
        };
        flow.Nodes.Add(new() { Id = "s", Kind = "solar", Tags = { "pv-string" } });
        foreach (var p in new[] { "p0", "p1" })
        {
            flow.Nodes.Add(new() { Id = p, Kind = "solar" });
            flow.Links.Add(new() { From = p, To = "s" });
        }

        var g = FlowGraphBuilder.Build(new PduData(), flow, metric, new Fixed(readings));

        Assert.Equal(expected, g.Nodes.Single(n => n.Id == "s").Value);
        if (metric == "current") Assert.All(g.Edges.Where(l => l.Target == "s"), l => Assert.False(l.Known));
    }

    // Two series strings of panels in parallel.
    [Theory]
    [InlineData("realpower", 200.0, 100.0, 300.0)]
    [InlineData("voltage", 68.0, 66.0, 68.0)]
    [InlineData("current", 7.0, 3.0, 10.0)]
    public void InputWiring_CombinesEachMetric(string metric, double a, double b, double both)
    {
        var flow = new EnergyFlowConfig();
        flow.Nodes.Add(new() { Id = "both", InputWiring = "parallel" });
        var readings = new Dictionary<string, double>();
        foreach (var (s, volts, amps, watts) in new[] { ("a", 34.0, 7.0, 100.0), ("b", 33.0, 3.0, 50.0) })
        {
            flow.Nodes.Add(new() { Id = s, InputWiring = "Series" });
            flow.Links.Add(new() { From = s, To = "both" });
            foreach (var p in new[] { s + "0", s + "1" })
            {
                flow.Nodes.Add(new() { Id = p, Kind = "solar" });
                flow.Links.Add(new() { From = p, To = s });
                (readings[p + "|voltage"], readings[p + "|current"], readings[p + "|realpower"]) = (volts, amps, watts);
            }
        }

        var g = FlowGraphBuilder.Build(new PduData(), flow, metric, new Fixed(readings));

        double? Value(string id) => g.Nodes.Single(n => n.Id == id).Value;
        Assert.Equal(a, Value("a"));
        Assert.Equal(b, Value("b"));
        Assert.Equal(both, Value("both"));
        Assert.Equal("series", g.Nodes.Single(n => n.Id == "a").InputWiring);
        Assert.Equal("parallel", g.Nodes.Single(n => n.Id == "both").InputWiring);
    }

    [Fact]
    public void InputWiring_AppliesOnlyToTheDcSide()
    {
        var flow = new EnergyFlowConfig();
        foreach (var (id, kind) in new[] { ("pv", "solar"), ("mppt", "node"), ("inv", "inverter"), ("grid", "grid"), ("bat", "battery"), ("panel", "panel"), ("load", "node") })
            flow.Nodes.Add(new() { Id = id, Kind = kind, InputWiring = "series" });
        foreach (var (from, to) in new[] { ("pv", "mppt"), ("mppt", "inv"), ("grid", "inv"), ("inv", "bat"), ("inv", "panel"), ("panel", "load") })
            flow.Links.Add(new() { From = from, To = to });

        var g = FlowGraphBuilder.Build(new PduData(), flow, "realpower",
            new Fixed(new() { ["pv|realpower"] = 100, ["grid|realpower"] = 100, ["bat|realpower"] = 20, ["load|realpower"] = 50 }));

        Assert.Equal(["bat", "mppt", "pv"], g.Nodes.Where(n => n.InputWiring is not null).Select(n => n.Id));
    }

    [Fact]
    public void InputWiring_LeavesANodesOwnReadingAlone()
    {
        var flow = new EnergyFlowConfig();
        flow.Nodes.Add(new() { Id = "mppt", InputWiring = "parallel" });
        foreach (var s in new[] { "a", "b" }) { flow.Nodes.Add(new() { Id = s, Kind = "solar" }); flow.Links.Add(new() { From = s, To = "mppt" }); }

        var g = FlowGraphBuilder.Build(new PduData(), flow, "voltage",
            new Fixed(new() { ["mppt|voltage"] = 400, ["a|voltage"] = 410, ["b|voltage"] = 411 }));

        Assert.Equal(400, g.Nodes.Single(n => n.Id == "mppt").Value);
    }
}
