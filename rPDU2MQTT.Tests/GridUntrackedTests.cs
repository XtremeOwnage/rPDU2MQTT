using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Models.PDU;
using Xunit;

public class GridUntrackedTests
{
    private sealed class Fixed(Dictionary<string, double> v) : IFlowValueSource
    {
        public bool TryGetValue(string node, string metric, out double value) => v.TryGetValue(node + "|" + metric, out value);
    }

    private static FlowGraph Build(Dictionary<string, double> values) => FlowGraphBuilder.Build(new PduData(), new EnergyFlowConfig
    {
        Nodes =
        {
            new() { Id = "grid", Kind = "grid", CreateUntracked = true },
            new() { Id = "pv", Kind = "solar" },
            new() { Id = "battery", Kind = "battery" },
            new() { Id = "inverter", Kind = "inverter", CreateUntracked = true },
            new() { Id = "main", Kind = "panel" },
            new() { Id = "sub", Kind = "panel" },
        },
        Links =
        {
            new() { From = "grid", To = "inverter" },
            new() { From = "pv", To = "inverter" },
            new() { From = "battery", To = "inverter" },
            new() { From = "inverter", To = "main" },
            new() { From = "inverter", To = "sub" },
        },
    }, FlowGraphBuilder.DefaultMetric, new Fixed(values));

    private static double Link(FlowGraph g, string from, string to) => g.Links.Single(l => l.Source == from && l.Target == to).Value;

    [Fact]
    public void ExportAndChargingThroughTheInverterAreNotGridUntracked()
    {
        var g = Build(new()
        {
            ["grid|realpower"] = 56100, ["grid|realpower#in"] = 3700,
            ["pv|realpower"] = 17300,
            ["battery|realpower"] = 0, ["battery|realpower#in"] = 1900,
            ["inverter|realpower"] = 67200,
            ["main|realpower"] = 41847, ["sub|realpower"] = 22518,
        });

        Assert.Equal(55500, Link(g, "grid", "inverter"), 3);
        Assert.Equal(600, Link(g, "grid", UntrackedNode.IdFor("grid")), 3);
        Assert.Equal(2835, Link(g, "inverter", UntrackedNode.IdFor("inverter")), 3);
        Assert.Null(g.Nodes.Single(n => n.Id == "inverter").Imbalance);
    }

    [Fact]
    public void WithoutReturnLanesTheGridSuppliesWhatTheInverterReads()
    {
        var g = Build(new()
        {
            ["grid|realpower"] = 50000, ["pv|realpower"] = 17300, ["battery|realpower"] = 0,
            ["inverter|realpower"] = 67200, ["main|realpower"] = 41847, ["sub|realpower"] = 22518,
        });

        Assert.Equal(49900, Link(g, "grid", "inverter"), 3);
        Assert.Equal(100, Link(g, "grid", UntrackedNode.IdFor("grid")), 3);
    }

    private static readonly Dictionary<string, double> Day = new()
    {
        ["grid|energy"] = 56.1, ["grid|energy#in"] = 3.7,
        ["pv|energy"] = 17.3,
        ["battery|energy"] = 0.1, ["battery|energy#in"] = 1.9,
        ["inverter|energy"] = 67.2,
        ["main|energy"] = 41.847, ["sub|energy"] = 22.518,
    };

    [Fact]
    public void TheRebuiltCounterMatchesTheDiagram()
    {
        var g = FlowGraphBuilder.Build(new PduData(), new EnergyFlowConfig
        {
            Nodes =
            {
                new() { Id = "grid", Kind = "grid", CreateUntracked = true },
                new() { Id = "pv", Kind = "solar" },
                new() { Id = "battery", Kind = "battery" },
                new() { Id = "inverter", Kind = "inverter" },
            },
            Links =
            {
                new() { From = "grid", To = "inverter" },
                new() { From = "pv", To = "inverter" },
                new() { From = "battery", To = "inverter" },
            },
        }, "energy", new Fixed(Day));
        var plan = Assert.Single(UntrackedSeries.For(g));
        Assert.Equal(["inverter"], plan.Tracked);
        Assert.Equal(["battery#in", "grid#in"], plan.Added.OrderBy(x => x));
        Assert.Equal(["battery", "pv"], plan.Removed.OrderBy(x => x));

        var ids = new[] { "grid", "grid#in", "pv", "battery", "battery#in", "inverter" };
        IReadOnlyDictionary<string, double> At(double f) => ids.ToDictionary(id => id,
            id => 1000 + f * Day[id.EndsWith("#in") ? id[..^3] + "|energy#in" : id + "|energy"], StringComparer.OrdinalIgnoreCase);
        var steps = new[] { At(0), At(1) };

        var rebuilt = UntrackedSeries.Rebuild(plan, steps)!;
        Assert.Equal(56.1 - (67.2 + 3.7 + 1.9 - 17.3 - 0.1), rebuilt[1]!.Value, 6);
        Assert.Equal(Link(g, "grid", UntrackedNode.IdFor("grid")), rebuilt[1]!.Value, 6);

        var counter = new UntrackedCounter();
        foreach (var step in steps) counter.Advance(plan, id => step.TryGetValue(id, out var v) ? v : null);
        Assert.Equal(rebuilt[1]!.Value, counter.Advance(plan, id => steps[1].TryGetValue(id, out var v) ? v : null)!.Value, 6);
    }
}
