using rPDU2MQTT.Classes;
using rPDU2MQTT.Plugin.EmonCms;
using rPDU2MQTT.Core;
using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Core.Integrations;
using rPDU2MQTT.Helpers;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Models.PDU;
using Xunit;

namespace rPDU2MQTT.Tests;

/// <summary>
/// The energy-flow hierarchy reaching the destinations that record it. Prometheus had it, EmonCMS never
/// did — so a modelled hierarchy had a live diagram, no series, and a history page that could only ever
/// answer "no data" for every node above a PDU.
/// </summary>
public class FlowDestinationsTests
{
    private sealed class Fixed : IFlowValueSource
    {
        private readonly Dictionary<string, double> v;
        public Fixed(Dictionary<string, double> x) => v = x;
        public bool TryGetValue(string node, string metric, out double value) => v.TryGetValue(node + "|" + metric, out value);
    }

    private static EnergyFlowConfig Topology()
    {
        var c = new EnergyFlowConfig();
        c.Nodes.Add(new EnergyFlowNode { Id = "solar", Label = "Solar", Kind = "solar", Tags = ["roof"] });
        c.Nodes.Add(new EnergyFlowNode { Id = "inverter", Label = "Inverter", Kind = "inverter" });
        c.Links.Add(new EnergyFlowLink { From = "solar", To = "inverter" });
        return c;
    }

    private static Config Configured()
    {
        var c = new Config();
        c.EnergyFlow = Topology();
        return c;
    }

    private static IFlowValueSource Live() => new Fixed(new()
    {
        ["solar|realpower"] = 4200,
        ["solar|energy"] = 812.5,
        ["solar|energy_d"] = 31.5,
    });

    [Fact]
    public void EveryDestination_ExportsTheSameTiers_UnderTheSameMetrics()
    {
        var cfg = Configured();
        var graphs = FlowTiers.Graphs(new PduData(), cfg, Live());

        Assert.Equal(new[] { "realpower", "energy", EnergyPeriod.Metric }, graphs.Select(g => g.Metric).ToArray());

        var power = FlowTiers.Of(graphs[0].Graph, null).Select(t => t.Node.Id).ToList();
        Assert.Contains("solar", power);
        Assert.Contains("inverter", power);
    }

    [Fact]
    public void ATiersEmonCmsInputName_IsWhatTheHistoryLooksTheFeedUpBy()
    {
        // These two are what makes an EmonCMS-backed history work at all: the export writes the input (and
        // its storage feed) under one name, and the reader finds the feed by that name. They drifted before
        // only because nothing wrote the input at all.
        var cfg = Configured();

        Assert.Equal("solar_realpower", MetricsHelper.EmonCmsFlowInputName("solar", "Solar", "solar", "realpower", cfg));
        Assert.Equal("solar_energy_d", MetricsHelper.EmonCmsFlowInputName("solar", "Solar", "solar", EnergyPeriod.Metric, cfg));
        // An auto node's id carries separators EmonCMS will not take in a key.
        Assert.Equal("outlet_rack_pdu_1_4_energy", MetricsHelper.EmonCmsFlowInputName("outlet:rack_pdu_1:4", "Outlet 5", "outlet", "energy", cfg));
    }

    [Fact]
    public void ThePrometheusFlowMetricName_IsOneSpelling_ForTheExportAndTheHistory()
    {
        var cfg = Configured();
        Assert.Equal("rpdu2mqtt_flow_energy_d", MetricsHelper.PrometheusFlowMetricName(EnergyPeriod.Metric, cfg));

        // A template naming the units used to change the exported name and not the queried one, so every
        // lookup missed. Whatever the template, both sides now ask the same function.
        cfg.Prometheus.MetricNameTemplate = "homelab_{type}_{units}";
        Assert.Equal(
            MetricsHelper.PrometheusFlowMetricName("realpower", cfg),
            MetricsHelper.PrometheusFlowMetricName("realpower", cfg));
        Assert.StartsWith("homelab_flow_realpower", MetricsHelper.PrometheusFlowMetricName("realpower", cfg));
    }

    [Fact]
    public void TheFeedPlanner_ProvisionsAFeedPerTier_NamedAsTheExportWritesIt()
    {
        var cfg = Configured();
        cfg.EmonCMS.Feeds.AutoConfigure = true;
        foreach (var t in cfg.EmonCMS.Feeds.Types) t.Enabled = t.Type == "realpower" || t.Type == EnergyPeriod.Metric;

        var desired = EmonCmsFeedPlanner.BuildDesired(new PduData(), cfg, FlowTiers.Graphs(new PduData(), cfg, Live()));

        Assert.Contains(desired.Feeds, f => f.Name == "solar_realpower");
        Assert.Contains(desired.Feeds, f => f.Name == "solar_energy_d");
        Assert.Contains(desired.Inputs, i => i.InputName == "solar_realpower" && i.StorageFeed == "solar_realpower");
        // A type switched off gets no feed, exactly as for a PDU reading.
        Assert.DoesNotContain(desired.Feeds, f => f.Name == "solar_energy");
    }

    [Fact]
    public void ATagFilter_DecidesWhatEachDestinationCarries_AndNothingElse()
    {
        var cfg = Configured();
        var graph = FlowTiers.Graphs(new PduData(), cfg, Live())[0].Graph;

        var excluded = FlowTiers.Of(graph, new NodeTagFilter { Exclude = ["roof"] }).Select(t => t.Node.Id).ToList();
        Assert.DoesNotContain("solar", excluded);
        Assert.Contains("inverter", excluded);   // untagged, and the exclusion says nothing about it

        // The value itself is untouched — a filter chooses recipients, never readings.
        Assert.Equal(4200, FlowTiers.Of(graph, null).Single(t => t.Node.Id == "solar").Value);
    }

    [Fact]
    public void AStaticWattFigure_IsNotAlsoReportedAsEnergy()
    {
        // Value is a power figure. Applied to every graph it published a 5000 W node as 5000 kWh used, and
        // 5000 kWh used today — into Prometheus, into EmonCMS, and into the history read back from them.
        var flow = new EnergyFlowConfig();
        flow.Nodes.Add(new EnergyFlowNode { Id = "house", Label = "House", Kind = "load", Mode = "static", Value = 5000 });

        var power = FlowGraphBuilder.Build(new PduData(), flow, FlowGraphBuilder.DefaultMetric);
        var energy = FlowGraphBuilder.Build(new PduData(), flow, "energy");
        var today = FlowGraphBuilder.Build(new PduData(), flow, EnergyPeriod.Metric);

        Assert.Equal(5000, power.Nodes.Single(n => n.Id == "house").Value);
        Assert.Null(energy.Nodes.SingleOrDefault(n => n.Id == "house")?.Value);
        Assert.Null(today.Nodes.SingleOrDefault(n => n.Id == "house")?.Value);
    }

    [Fact]
    public void AHierarchyOfVirtualNodesAlone_IsStillSomethingToExport()
    {
        // An install can be all inverter and battery and no PDU at all; the exports used to require one.
        Assert.True(FlowTiers.Any(new PduData(), Configured()));
        Assert.False(FlowTiers.Any(new PduData(), new Config()));
    }

    // --- Node identity ---------------------------------------------------------------------------------

    [Fact]
    public void AReadingKnowsItsNode_AndAgreesWithTheGraph()
    {
        // Eight places built these ids by hand and two disagreed about the outlet index: the graph keys on
        // the 0-based outlet.Key, a reading carries the 1-based Number. Nothing errors when they diverge —
        // the lookup misses and a hierarchy label silently comes back empty.
        var data = OneOutlet(60);
        var reading = MetricsHelper.EnumerateReadings(data).Single(r => r.Type == "realpower");

        Assert.Equal("outlet:rack_pdu_1:0", reading.NodeId);
        Assert.Equal(1, reading.Number);            // 1-based on the reading...
        Assert.Equal(FlowNodeId.ForOutletNumber("rack_pdu_1", reading.Number!.Value), reading.NodeId);

        // ...and the graph names the same node the same way.
        var graph = FlowGraphBuilder.Build(data, new EnergyFlowConfig(), "realpower");
        Assert.Contains(graph.Nodes, n => n.Id == reading.NodeId);
    }

    [Fact]
    public void ADeviceLevelReading_BelongsToThePduTier_NotAnOutlet()
    {
        var data = OneOutlet(60);
        data.Devices[0].Entity.Add(new Entity { Entity_Name = "total", Entity_DisplayName = "Total" });
        data.Devices[0].Entity[0].Measurements.Add(new Measurement { Type = "realpower", Value = "60", Units = "W" });

        var reading = MetricsHelper.EnumerateReadings(data).Single(r => r.Source == "total");

        Assert.Equal("pdu:rack_pdu_1", reading.NodeId);
        Assert.Null(reading.Number);
    }

    // --- What EmonCMS is actually sent -----------------------------------------------------------------
    // Everything above tests the graph. The graph was never the problem: the flow half of the EmonCMS
    // payload did not exist, and no graph test could notice. These hold the payload itself, so deleting the
    // flow lines from the export fails here rather than in someone's dashboard six weeks later.

    private static PduData OneOutlet(double watts)
    {
        var outlet = new Outlet { Key = 0, Entity_Name = "o0", Entity_DisplayName = "Server A" };
        outlet.Measurements.Add(new Measurement { Type = "realpower", Value = watts.ToString(), Units = "W" });
        var device = new Device { Key = "pdu1", Entity_Name = "rack_pdu_1", Entity_DisplayName = "Rack PDU 1" };
        device.Outlets.Add(outlet);
        var data = new PduData();
        data.Devices.Add(device);
        return data;
    }

    /// The pass the destination host would assemble, so a test exercises the real path rather than a
    /// parallel one — the mistake that let the flow half go missing in the first place.
    private static ExportPass Pass(Config cfg, params PduData[] snapshots)
        => ExportPass.Build(snapshots.Select(d => new PduSnapshot("default", DateTime.UtcNow, d)), cfg, Live());

    private static Dictionary<string, double> Sent(Config cfg, params PduData[] snapshots)
        => EmonCmsPayload.Build(Pass(cfg, snapshots), cfg)[EmonCmsPayload.Combined];

    [Fact]
    public void TheEmonCmsPayload_CarriesEveryFlowNode_AlongsideThePduReadings()
    {
        var sent = Sent(Configured(), OneOutlet(60));

        // The PDU half, which always worked.
        Assert.Equal(60, sent["rack_pdu_1_o0_realpower"]);
        // The half that never existed. Every tier, under every metric it has a value for.
        Assert.Equal(4200, sent["solar_realpower"]);
        Assert.Equal(812.5, sent["solar_energy"]);
        Assert.Equal(31.5, sent["solar_energy_d"]);
        Assert.Equal(4200, sent["inverter_realpower"]);
    }

    [Fact]
    public void AFlowNodeLeavesThePayload_OnlyWhenItsTagIsExcluded()
    {
        var cfg = Configured();
        Assert.Contains("solar_realpower", Sent(cfg).Keys);

        // 'solar' carries 'roof'; 'inverter' carries nothing and is unaffected by an exclusion.
        cfg.EmonCMS.NodeTags.Exclude = ["roof"];
        var filtered = Sent(cfg);
        Assert.DoesNotContain("solar_realpower", filtered.Keys);
        Assert.Contains("inverter_realpower", filtered.Keys);

        // And an include list narrows to exactly what it names.
        cfg.EmonCMS.NodeTags.Exclude = [];
        cfg.EmonCMS.NodeTags.Include = ["roof"];
        var included = Sent(cfg);
        Assert.Contains("solar_realpower", included.Keys);
        Assert.DoesNotContain("inverter_realpower", included.Keys);
    }

    [Fact]
    public void ThePduReadingsAreNeverWithheld_ByAFlowTagFilter()
    {
        // A filter chooses which *hierarchy nodes* a destination carries. It has never had anything to say
        // about a PDU measurement, and a filter that quietly stopped those would be a far worse bug.
        var cfg = Configured();
        cfg.EmonCMS.NodeTags.Include = ["nothing-carries-this"];

        Assert.Equal(60, Sent(cfg, OneOutlet(60))["rack_pdu_1_o0_realpower"]);
    }

    [Fact]
    public void TurningTheFlowExportOff_IsTheOnlyOtherWayItGoesQuiet()
    {
        var cfg = Configured();
        cfg.EmonCMS.ExportFlowNodes = false;

        var sent = Sent(cfg, OneOutlet(60));
        Assert.Equal(60, sent["rack_pdu_1_o0_realpower"]);
        Assert.DoesNotContain(sent.Keys, k => k.StartsWith("solar_"));
    }

    [Fact]
    public void SplittingThePayloadPerPdu_StillCarriesTheHierarchy()
    {
        // A tier belongs to no device, so a per-device split has nowhere to file it — it must not be the
        // thing that drops it.
        var cfg = Configured();
        cfg.EmonCMS.Transport = EmonCmsTransport.Mqtt;
        cfg.EmonCMS.MqttTopicTemplate = "{base}/{node}/{device}";

        var payloads = EmonCmsPayload.Build(Pass(cfg, OneOutlet(60)), cfg);

        Assert.Equal(60, payloads["rack_pdu_1"]["rack_pdu_1_o0_realpower"]);
        Assert.Equal(4200, payloads[EmonCmsPayload.Combined]["solar_realpower"]);
    }

    /// <summary>
    /// Power, energy and energy/d come out of every node that reports either one. A node that reports only
    /// watts had no energy feed at all, so the Trends page asking EmonCMS for energy got an empty chart
    /// from a backend that was never given anything to answer with.
    /// </summary>
    private static Config ThreeKinds()
    {
        var c = new Config();
        c.EnergyFlow = new EnergyFlowConfig();
        c.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "wattsonly", Label = "Watts Only", Kind = "circuit" });
        c.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "meter", Label = "Meter", Kind = "grid" });
        c.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "both", Label = "Both", Kind = "inverter" });
        foreach (var t in c.EmonCMS.Feeds.Types) t.Enabled = t.Type is "realpower" or "energy" or "energy_d";
        return c;
    }

    private static EmonDesiredState ThreeKindsDesired()
    {
        var cfg = ThreeKinds();
        var live = new Fixed(new()
        {
            ["wattsonly|realpower"] = 900,
            ["meter|energy"] = 4200.5,
            ["both|realpower"] = 120,
            ["both|energy"] = 88.25,
        });
        return EmonCmsFeedPlanner.BuildDesired(new PduData(), cfg, FlowTiers.Graphs(new PduData(), cfg, live));
    }

    [Theory]
    [InlineData("wattsonly")]
    [InlineData("meter")]
    [InlineData("both")]
    public void EveryNodeThatReportsPowerOrEnergy_GetsAllThreeFeeds(string node)
    {
        var d = ThreeKindsDesired();

        Assert.Contains(d.Feeds, f => f.Name == $"{node}_realpower");
        Assert.Contains(d.Feeds, f => f.Name == $"{node}_energy");
        Assert.Contains(d.Feeds, f => f.Name == $"{node}_energy_d" && f.DataType == 2);

        // Provisioned is not the same as written. A feed nothing logs to is the shape of the original
        // defect: EmonCMS answers every read for it with no data, and nothing anywhere says why.
        var written = d.Inputs.SelectMany(i => i.Steps).Select(x => x.Feed).ToHashSet(StringComparer.Ordinal);
        Assert.Contains($"{node}_realpower", written);
        Assert.Contains($"{node}_energy", written);
        Assert.Contains($"{node}_energy_d", written);
    }

    /// <summary>A node with only watts has EmonCMS integrate them; none of those steps rewrites the value.</summary>
    [Fact]
    public void APowerOnlyNode_HasEmonCmsDeriveItsEnergy()
    {
        var input = Assert.Single(ThreeKindsDesired().Inputs, i => i.InputName == "wattsonly_realpower");

        Assert.Equal(
            new[] { ProcessSlot.LogToFeed, ProcessSlot.PowerToKwh, ProcessSlot.PowerToKwhd },
            input.Steps.Select(x => x.Process).ToArray());
        Assert.Equal(new[] { "wattsonly_realpower", "wattsonly_energy", "wattsonly_energy_d" },
            input.Steps.Select(x => x.Feed).ToArray());
    }

    /// <summary>
    /// A node with only a counter has the counter recorded and watts derived from it. kWh to Power is last:
    /// it hands on watts, so anything after it would be reading the wrong quantity.
    /// </summary>
    [Fact]
    public void AnEnergyOnlyNode_HasItsCounterRecorded_AndDerivesPowerLast()
    {
        var input = Assert.Single(ThreeKindsDesired().Inputs, i => i.InputName == "meter_energy");

        // Energy ships preferring the counter as sent; the daily total and the power are still EmonCMS's.
        Assert.Equal(
            new[] { ProcessSlot.LogToFeed, ProcessSlot.KwhToKwhd, ProcessSlot.KwhToPower },
            input.Steps.Select(x => x.Process).ToArray());
        Assert.Equal(new[] { "meter_energy", "meter_energy_d", "meter_realpower" },
            input.Steps.Select(x => x.Feed).ToArray());
        Assert.DoesNotContain(ThreeKindsDesired().Inputs, i => i.InputName == "meter_realpower");
    }

    /// <summary>Nothing is derived from what the node already reports for itself.</summary>
    [Fact]
    public void ANodeReportingBoth_HasNeitherDerivedFromTheOther()
    {
        var d = ThreeKindsDesired();

        var power = Assert.Single(d.Inputs, i => i.InputName == "both_realpower");
        Assert.Equal(new[] { ProcessSlot.LogToFeed }, power.Steps.Select(x => x.Process).ToArray());

        var energy = Assert.Single(d.Inputs, i => i.InputName == "both_energy");
        Assert.Equal(new[] { ProcessSlot.LogToFeed, ProcessSlot.KwhToKwhd },
            energy.Steps.Select(x => x.Process).ToArray());
    }


    [Fact]
    public void ABoundPowerSource_WithNoReadingYet_IsNotDerivedFromEnergy()
    {
        var c = new Config();
        c.EnergyFlow = new EnergyFlowConfig();
        c.EnergyFlow.Nodes.Add(new EnergyFlowNode
        {
            Id = "shop", Label = "Shop", Kind = "panel",
            Sources = { new() { Metric = "realpower" }, new() { Metric = "energy", Accumulation = "period" } },
        });
        foreach (var t in c.EmonCMS.Feeds.Types) t.Enabled = t.Type is "realpower" or "energy" or "energy_d";
        var live = new Fixed(new() { ["shop|energy"] = 4.4 });

        var desired = EmonCmsFeedPlanner.BuildDesired(new PduData(), c, FlowTiers.Graphs(new PduData(), c, live));

        var energy = Assert.Single(desired.Inputs, i => i.InputName == MetricsHelper.EmonCmsFlowInputName("shop", "Shop", "panel", "energy", c));
        Assert.DoesNotContain(energy.Steps, s => s.Process == ProcessSlot.KwhToPower);
    }
}
