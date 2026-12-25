using System.Text.Json;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core;
using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Integrations.Mqtt;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Models.PDU;
using rPDU2MQTT.Plugin.Locations;
using Xunit;

namespace rPDU2MQTT.Tests;

/// <summary>A roll-up's lifetime energy carries on from what was last published when a member resets.</summary>
public class RollupEnergyTests
{
    private sealed class Live : IFlowValueSource
    {
        public readonly Dictionary<string, double> Values = new();
        public double this[string node] { set => Values[node + "|energy"] = value; }
        public bool TryGetValue(string node, string metric, out double value) => Values.TryGetValue(node + "|" + metric, out value);
    }

    private sealed class Peaks : IEnergyStore
    {
        public readonly Dictionary<string, double> Saved = new();
        public IReadOnlyDictionary<string, EnergyState> Load() => new Dictionary<string, EnergyState>();
        public void Save(IReadOnlyDictionary<string, EnergyState> states) { }
        public IReadOnlyDictionary<string, double> LoadPeaks() => new Dictionary<string, double>(Saved);
        public void SavePeak(string key, double value) => Saved[key] = value;
    }

    private sealed class Captured : IMessagePublisher
    {
        public Dictionary<string, string> Sent { get; } = new();
        public Task PublishAsync(string topic, string payload, bool retain, CancellationToken ct, DateTime? at = null)
        { Sent[topic] = payload; return Task.CompletedTask; }
    }

    private sealed class Rig(Config cfg, Live live, Peaks peaks, ExportContributions? contributions = null)
    {
        private readonly Captured pub = new();
        private MqttIntegration? mqtt;

        public async Task<double?> Energy(string id)
        {
            mqtt ??= new MqttIntegration(cfg, pub, live, peaks, contributions);
            await mqtt.SendAsync(ExportPass.Build([new PduSnapshot("pdu", DateTime.UtcNow, new PduData())], cfg, live), CancellationToken.None);
            var state = pub.Sent.Where(kv => !kv.Key.Contains("/config") && !string.IsNullOrWhiteSpace(kv.Value))
                .Select(kv => JsonDocument.Parse(kv.Value).RootElement.Clone())
                .Single(v => v.GetProperty("id").GetString() == id);
            var e = state.GetProperty("energy");
            return e.ValueKind == JsonValueKind.Null ? null : e.GetDouble();
        }
    }

    private static Config Exporting()
    {
        var cfg = new Config();
        cfg.EnergyFlow.MqttExport = true;
        return cfg;
    }

    /// <summary>A PV string of three panels feeding an MPPT.</summary>
    private static (Config, Live) String(bool lastPanelMeasured = true)
    {
        var cfg = Exporting();
        var live = new Live();
        cfg.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "string", Label = "String", Kind = "solar" });
        cfg.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "mppt", Label = "MPPT", Kind = "solar" });
        cfg.EnergyFlow.Links.Add(new EnergyFlowLink { From = "string", To = "mppt" });
        foreach (var p in new[] { "p1", "p2", "p3" })
        {
            cfg.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = p, Label = p, Kind = "solar" });
            cfg.EnergyFlow.Links.Add(new EnergyFlowLink { From = p, To = "string" });
            live.Values[p + "|realpower"] = 100;
            if (p != "p3" || lastPanelMeasured) live[p] = 100;
        }
        return (cfg, live);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task AStringWhosePanelsWereWiped_CarriesOnFromTheLastPublishedFigure(bool lastPanelMeasured)
    {
        var (cfg, live) = String(lastPanelMeasured);
        var peaks = new Peaks { Saved = { ["string|energy"] = 715 } };
        var rig = new Rig(cfg, live, peaks);

        Assert.Equal(715, (await rig.Energy("string"))!.Value, 6);
        live["p1"] = 102;
        live["p2"] = 101;
        Assert.Equal(718, (await rig.Energy("string"))!.Value, 6);
        Assert.Equal(718, peaks.Saved["string|energy"], 6);

        // A restart starts from the same figure.
        Assert.Equal(718, (await new Rig(cfg, live, peaks).Energy("string"))!.Value, 6);
    }

    [Fact]
    public async Task APanelDroppingOutAndBack_IsNotCountedTwice()
    {
        var (cfg, live) = String();
        var rig = new Rig(cfg, live, new Peaks());
        Assert.Equal(300, (await rig.Energy("string"))!.Value, 6);

        live.Values.Remove("p3|energy");
        live["p1"] = 101;
        var held = await rig.Energy("string");
        Assert.True(held is null or (>= 300 and <= 301.000001), $"{held}");

        live["p3"] = 100.5;
        Assert.Equal(301.5, (await rig.Energy("string"))!.Value, 6);
    }

    [Fact]
    public async Task ABreakerWithOneLegReset_CarriesOn()
    {
        var cfg = Exporting();
        var live = new Live { ["l1"] = 40, ["l2"] = 160 };
        live.Values["l1|realpower"] = live.Values["l2|realpower"] = 500;
        cfg.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "main", Label = "Main", Kind = "panel" });
        foreach (var id in new[] { "l1", "l2" }) cfg.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = id, Label = id, Kind = "breaker" });
        cfg.EnergyFlow.Clamps.Add(new CtClampConfig { Panel = "main", Breaker = "1,3", Leg = 1, Channel = "l1" });
        cfg.EnergyFlow.Clamps.Add(new CtClampConfig { Panel = "main", Breaker = "1,3", Leg = 2, Channel = "l2" });
        cfg.EnergyFlow.Panels.Add(new PanelConfig
        {
            Id = "main", Node = "main",
            Breakers = [new BreakerConfig { Slot = 1, Number = "1,3", Poles = 2, Description = "Heat", State = BreakerState.Identified }],
        });
        var rig = new Rig(cfg, live, new Peaks());
        const string id2 = "breaker:main:1,3";

        Assert.Equal(200, (await rig.Energy(id2))!.Value, 6);
        live["l1"] = 0;
        await rig.Energy(id2);
        Assert.Equal(200, (await rig.Energy(id2))!.Value, 6);
        live["l1"] = 2;
        live["l2"] = 163;
        Assert.Equal(205, (await rig.Energy(id2))!.Value, 6);
    }

    [Fact]
    public async Task ARoomCarriesOn_LessWhatLeavesIt()
    {
        var cfg = Exporting();
        var live = new Live { ["feed"] = 50, ["shed"] = 10 };
        live.Values["feed|realpower"] = 100;
        live.Values["shed|realpower"] = 20;
        cfg.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "feed", Label = "Feed", Kind = "load" });
        cfg.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "shed", Label = "Shed", Kind = "load" });
        cfg.EnergyFlow.Links.Add(new EnergyFlowLink { From = "feed", To = "shed" });
        cfg.Plugins["locations"] = PluginConfigBinder.ToNode(new LocationSettings
        {
            Sites = [new SiteConfig { Id = "home", Floors = [new FloorConfig { Id = "ground", Rooms = [new RoomConfig { Id = "den", Name = "Den" }, new RoomConfig { Id = "out", Name = "Out" }] }] }],
        });
        EntityExtensions.Write(cfg.EnergyFlow.Nodes[0], "locations", new NodeLocation { Location = "den" });
        EntityExtensions.Write(cfg.EnergyFlow.Nodes[1], "locations", new NodeLocation { Location = "out" });
        var rig = new Rig(cfg, live, new Peaks { Saved = { ["location:den|energy"] = 246 } }, new ExportContributions([new LocationContributor()]));

        Assert.Equal(246, (await rig.Energy("location:den"))!.Value, 6);
        live["feed"] = 55;
        live["shed"] = 12;
        Assert.Equal(249, (await rig.Energy("location:den"))!.Value, 6);
    }

    [Fact]
    public void AStringWithAnUnmeasuredPanel_FollowsTheMpptsOwnCounter()
    {
        var (cfg, live) = String(lastPanelMeasured: false);
        live["mppt"] = 260;
        var part = Assert.Single(RollupCounter.PartsOf(FlowGraphBuilder.Build(new PduData(), cfg.EnergyFlow, "energy", live), "string")!);
        Assert.Equal(new EnergyPart("mppt", 260), part);
    }

    [Fact]
    public void WhatLeavesBeforeItArrives_IsTakenOffTheNextRise()
    {
        var guard = new CumulativeExport(new Peaks { Saved = { ["a"] = 100 } });
        Assert.Equal(100, guard.Follow("a", 10, -2));
        Assert.Equal(100, guard.Follow("a", 11, 1));
        Assert.Equal(102, guard.Follow("a", 14, 3));
    }
}
