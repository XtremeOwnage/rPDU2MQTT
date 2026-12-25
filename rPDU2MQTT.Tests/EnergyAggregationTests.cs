using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Services;
using Xunit;

namespace rPDU2MQTT.Tests;

/// <summary>The service around the integrator: which nodes it samples, what it reports, and.</summary>
public class EnergyAggregationTests
{
    /// <summary>A source whose readings the test controls.</summary>
    private sealed class Fixed : IFlowValueSource
    {
        public readonly Dictionary<(string, string), double> Values = new();
        public bool TryGetValue(string nodeId, string metric, out double value)
            => Values.TryGetValue((nodeId, metric), out value);
    }

    private static Config ConfigWith(params string[] nodeIds)
    {
        var c = new Config();
        c.EnergyFlow.Aggregation.Enabled = true;
        foreach (var id in nodeIds) c.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = id, Label = id });
        return c;
    }

    [Fact]
    public void AMeasuredEnergySource_BeatsTheDerivedOne()
    {
        var measured = new Fixed();
        measured.Values[("solar", "energy")] = 91.5;      // a real energy binding
        var derived = new Fixed();
        derived.Values[("solar", "energy")] = 12.0;       // what the aggregator would offer

        var composite = new CompositeFlowValueSource(measured, derived);

        Assert.True(composite.TryGetValue("solar", "energy", out var v));
        Assert.Equal(91.5, v);
    }

    [Fact]
    public void ANodeNeverSampled_ReportsNothing_RatherThanZero()
    {
        var svc = new EnergyAggregationService(ConfigWith("solar"), new Fixed(), new MemoryEnergyStore());

        Assert.False(svc.TryGetValue("solar", "energy", out _));
    }

    [Fact]
    public void ItOnlyAnswersForEnergy()
    {
        var svc = new EnergyAggregationService(ConfigWith("solar"), new Fixed(), new MemoryEnergyStore());
        Assert.False(svc.TryGetValue("solar", "realpower", out _));
        Assert.False(svc.TryGetValue("solar", "voltage", out _));
    }

    [Fact]
    public void TotalsAreCarriedOverFromTheStore()
    {
        var store = new MemoryEnergyStore();
        store.Save(new Dictionary<string, EnergyState>
        {
            ["solar"] = new(42.0, new DateTime(2026, 7, 31, 12, 0, 0, DateTimeKind.Utc), 1000, 0),
        });

        var svc = new EnergyAggregationService(ConfigWith("solar"), new Fixed(), store);
        Assert.Equal(1, svc.LoadTotals());

        Assert.True(svc.TryGetValue("solar", "energy", out var v));
        Assert.Equal(42.0, v);   // carried over, not restarted at 0
    }

    /// <summary>A snapshot cache holding one PDU whose outlet counter the test moves.</summary>
    private sealed class OnePdu : rPDU2MQTT.Core.ISnapshotCache
    {
        private readonly Models.PDU.Measurement m = new() { Type = "energy", Value = "0", Units = "kWh" };
        private readonly rPDU2MQTT.Core.PduSnapshot snap;

        public OnePdu()
        {
            var outlet = new Models.PDU.Outlet { Key = 3, Entity_Name = "o3", Entity_DisplayName = "Kube05" };
            outlet.Measurements.Add(m);
            var device = new Models.PDU.Device { Key = "rack_pdu_1", Entity_Name = "rack_pdu_1", Entity_DisplayName = "Rack-PDU-1" };
            device.Outlets.Add(outlet);
            var data = new Models.PDU.PduData();
            data.Devices.Add(device);
            snap = new rPDU2MQTT.Core.PduSnapshot("i1", DateTime.UtcNow, data);
        }

        public void Reads(double kWh) => m.Value = kWh.ToString(System.Globalization.CultureInfo.InvariantCulture);
        public rPDU2MQTT.Core.PduSnapshot? Latest => snap;
        public rPDU2MQTT.Core.PduSnapshot? Get(string instanceId) => snap;
        public IReadOnlyCollection<rPDU2MQTT.Core.PduSnapshot> All => new[] { snap };
    }

    private static Config PeriodConfig()
    {
        var c = new Config();
        c.EnergyFlow.Aggregation.Enabled = false;        // integration off: periods must not depend on it
        c.EnergyFlow.Aggregation.TrackPeriods = true;
        c.EnergyFlow.Aggregation.PeriodTimeZone = "UTC";
        return c;
    }

    [Fact]
    public void AnOutletsDailyTotal_IsTheRiseOfItsOwnCounter_NotItsLifetimeFigure()
    {
        var pdus = new OnePdu();
        var svc = new EnergyAggregationService(PeriodConfig(), new Fixed(), new MemoryEnergyStore(), pdus);
        var t0 = new DateTime(2026, 8, 1, 8, 0, 0, DateTimeKind.Utc);

        pdus.Reads(7371.006);
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddDays(-1));   // the day before, so today is a whole day
        svc.Sample(TimeSpan.FromMinutes(2), t0);
        Assert.True(svc.TryGetValue("outlet:rack_pdu_1:3", EnergyPeriod.Metric, out var first));
        Assert.Equal(0, first);            // first sighting establishes a mark, it does not claim energy

        pdus.Reads(7375.506);
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddHours(4));
        Assert.True(svc.TryGetValue("outlet:rack_pdu_1:3", EnergyPeriod.Metric, out var today));
        Assert.Equal(4.5, today, 6);
    }

    [Fact]
    public void TheDailyTotal_RestartsAtMidnight_WhileTheOutletsOwnCounterRunsOn()
    {
        var pdus = new OnePdu();
        var svc = new EnergyAggregationService(PeriodConfig(), new Fixed(), new MemoryEnergyStore(), pdus);

        pdus.Reads(100);
        svc.Sample(TimeSpan.FromMinutes(2), new DateTime(2026, 7, 31, 20, 0, 0, DateTimeKind.Utc));
        svc.Sample(TimeSpan.FromMinutes(2), new DateTime(2026, 8, 1, 20, 0, 0, DateTimeKind.Utc));
        pdus.Reads(110);
        svc.Sample(TimeSpan.FromMinutes(2), new DateTime(2026, 8, 1, 23, 0, 0, DateTimeKind.Utc));
        Assert.True(svc.TryGetValue("outlet:rack_pdu_1:3", EnergyPeriod.Metric, out var beforeMidnight));
        Assert.Equal(10, beforeMidnight, 6);
        svc.Sample(TimeSpan.FromMinutes(2), new DateTime(2026, 8, 1, 23, 59, 50, DateTimeKind.Utc));

        pdus.Reads(112);
        svc.Sample(TimeSpan.FromMinutes(2), new DateTime(2026, 8, 2, 1, 0, 0, DateTimeKind.Utc));
        Assert.True(svc.TryGetValue("outlet:rack_pdu_1:3", EnergyPeriod.Metric, out var newDay));
        Assert.Equal(2, newDay, 6);        // the new day counts only what has accrued since it began
    }

    [Fact]
    public void WithPeriodsOff_NothingIsTracked_AndTheLifetimeMetricIsUnaffected()
    {
        var pdus = new OnePdu();
        var cfg = PeriodConfig();
        cfg.EnergyFlow.Aggregation.TrackPeriods = false;
        var svc = new EnergyAggregationService(cfg, new Fixed(), new MemoryEnergyStore(), pdus);

        pdus.Reads(7371.006);
        svc.Sample(TimeSpan.FromMinutes(2), new DateTime(2026, 8, 1, 8, 0, 0, DateTimeKind.Utc));

        Assert.False(svc.TryGetValue("outlet:rack_pdu_1:3", EnergyPeriod.Metric, out _));
        Assert.False(svc.TryGetValue("outlet:rack_pdu_1:3", "energy", out _));
    }

    [Fact]
    public void ANodeBoundToARealEnergyCounter_StillGetsADailyTotal()
    {
        var cfg = PeriodConfig();
        cfg.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "flexboss" });
        var live = new Fixed();
        var svc = new EnergyAggregationService(cfg, live, new MemoryEnergyStore());
        var t0 = new DateTime(2026, 8, 1, 8, 0, 0, DateTimeKind.Utc);

        live.Values[("flexboss", "energy")] = 740;
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddDays(-1));   // the day before, so today is a whole day
        svc.Sample(TimeSpan.FromMinutes(2), t0);
        live.Values[("flexboss", "energy")] = 752.5;
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddHours(6));

        Assert.True(svc.TryGetValue("flexboss", EnergyPeriod.Metric, out var today));
        Assert.Equal(12.5, today, 6);

        Assert.False(svc.TryGetValue("flexboss", "energy", out _));
    }

    [Fact]
    public void ADailyTotalWhoseSourceWentStale_IsWithheld()
    {
        var cfg = PeriodConfig();
        cfg.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "grid" });
        cfg.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "panel" });
        var live = new Fixed();
        var svc = new EnergyAggregationService(cfg, live, new MemoryEnergyStore());
        var t0 = new DateTime(2026, 8, 1, 8, 0, 0, DateTimeKind.Utc);

        live.Values[("grid", "energy")] = 100;
        live.Values[("panel", "energy")] = 50;
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddDays(-1));
        svc.Sample(TimeSpan.FromMinutes(2), t0);
        live.Values[("grid", "energy")] = 104;
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddMinutes(1));
        Assert.True(svc.TryGetValue("grid", EnergyPeriod.Metric, out var v));
        Assert.Equal(4, v, 6);

        live.Values.Remove(("grid", "energy"));
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddMinutes(10));

        Assert.False(svc.TryGetValue("grid", EnergyPeriod.Metric, out _));
        Assert.True(svc.TryGetValue("panel", EnergyPeriod.Metric, out _));

        live.Values[("grid", "energy")] = 110;
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddMinutes(11));
        Assert.True(svc.TryGetValue("grid", EnergyPeriod.Metric, out v));
        Assert.Equal(10, v, 6);
    }

    [Fact]
    public void TheReturnLane_GetsItsOwnDailyTotal_RatherThanNettingOffTheSupply()
    {
        var cfg = PeriodConfig();
        cfg.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "battery", Kind = "battery" });
        var live = new Fixed();
        var svc = new EnergyAggregationService(cfg, live, new MemoryEnergyStore());
        var t0 = new DateTime(2026, 8, 1, 8, 0, 0, DateTimeKind.Utc);

        live.Values[("battery", "energy")] = 26.1;
        live.Values[("battery", "energy#in")] = 32.2;
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddDays(-1));   // the day before, so today is a whole day
        svc.Sample(TimeSpan.FromMinutes(2), t0);
        live.Values[("battery", "energy")] = 28.1;
        live.Values[("battery", "energy#in")] = 35.2;
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddHours(3));

        Assert.True(svc.TryGetValue("battery", EnergyPeriod.Metric, out var discharged));
        Assert.True(svc.TryGetValue("battery", "energy_d#in", out var charged));
        Assert.Equal(2, discharged, 6);
        Assert.Equal(3, charged, 6);
    }

    [Fact]
    public void WithIntegrationOff_ADerivedLifetimeTotal_IsNotOffered()
    {
        var cfg = PeriodConfig();
        cfg.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "inverter" });
        var live = new Fixed();
        live.Values[("inverter", "realpower")] = 1000;

        var svc = new EnergyAggregationService(cfg, live, new MemoryEnergyStore());
        var t0 = new DateTime(2026, 8, 1, 8, 0, 0, DateTimeKind.Utc);
        svc.Sample(TimeSpan.FromMinutes(2), t0);
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddMinutes(1));

        Assert.False(svc.TryGetValue("inverter", "energy", out _));
    }
    private static Config DailyCounterConfig(string id, string? direction = null)
    {
        var c = PeriodConfig();
        var node = new EnergyFlowNode { Id = id, Label = id };
        node.Sources.Add(new EnergyFlowSource
        {
            Type = "mqtt", Topic = "sa/pv_energy", Metric = "energy", Accumulation = "period",
            Direction = direction ?? "out",
        });
        c.EnergyFlow.Nodes.Add(node);
        return c;
    }

    [Fact]
    public void ADailyCounter_GivesTheNodeACumulativeTotalOfItsOwn()
    {
        var live = new Fixed();
        var svc = new EnergyAggregationService(DailyCounterConfig("solar"), live, new MemoryEnergyStore());
        var t0 = new DateTime(2026, 9, 8, 8, 0, 0, DateTimeKind.Utc);

        live.Values[("solar", EnergyPeriod.Metric)] = 10;      // first sighting only sets the mark
        svc.Sample(TimeSpan.FromMinutes(2), t0);
        live.Values[("solar", EnergyPeriod.Metric)] = 27.4;
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddHours(6));

        Assert.True(svc.TryGetValue("solar", "energy", out var beforeMidnight));
        Assert.Equal(17.4, beforeMidnight, 6);

        live.Values[("solar", EnergyPeriod.Metric)] = 0;
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddHours(17));
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddHours(17).AddMinutes(2));
        live.Values[("solar", EnergyPeriod.Metric)] = 5;
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddHours(22));

        Assert.True(svc.TryGetValue("solar", "energy", out var after));
        Assert.Equal(22.4, after, 6);
    }

    [Fact]
    public void ADailyCounterResettingMidDay_StillGivesTheLocalDaysTotal()
    {
        var live = new Fixed();
        var svc = new EnergyAggregationService(DailyCounterConfig("solar"), live, new MemoryEnergyStore());
        var day = new DateTime(2026, 9, 8, 0, 0, 0, DateTimeKind.Utc);

        void At(double hours, double counter)
        {
            live.Values[("solar", FlowMetricKey.DailyCounter)] = counter;
            svc.Sample(TimeSpan.FromMinutes(2), day.AddHours(hours));
        }

        At(-0.02, 40);
        At(0.02, 40);
        Assert.True(svc.TryGetValue("solar", "energy", out var lifetime));
        At(12, 46);
        At(12.02, 0.1);
        At(12.04, 0.2);
        At(23, 9.2);

        Assert.True(svc.TryGetValue("solar", EnergyPeriod.Metric, out var today));
        Assert.Equal(15, today, 6);
        Assert.True(svc.TryGetValue("solar", "energy", out var after));
        Assert.Equal(lifetime + 15, after, 6);
    }

    [Fact]
    public void ADailyCountersReturnLane_GetsACumulativeTotalToo()
    {
        var live = new Fixed();
        var svc = new EnergyAggregationService(DailyCounterConfig("battery", "in"), live, new MemoryEnergyStore());
        var t0 = new DateTime(2026, 9, 8, 8, 0, 0, DateTimeKind.Utc);
        var inKey = FlowMetricKey.For(EnergyPeriod.Metric, "in");

        live.Values[("battery", inKey)] = 1;
        svc.Sample(TimeSpan.FromMinutes(2), t0);
        live.Values[("battery", inKey)] = 3.4;
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddHours(3));

        Assert.True(svc.TryGetValue("battery", FlowMetricKey.For("energy", "in"), out var charged));
        Assert.Equal(2.4, charged, 6);
    }

    [Fact]
    public void ALifetimeCountersReturnLane_KeepsTheSamePrecedenceAsItsSupplyLane()
    {
        var cfg = PeriodConfig();
        cfg.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "grid" });
        var live = new Fixed();
        var svc = new EnergyAggregationService(cfg, live, new MemoryEnergyStore());
        var t0 = new DateTime(2026, 9, 8, 8, 0, 0, DateTimeKind.Utc);
        var inKey = FlowMetricKey.For("energy", "in");

        live.Values[("grid", inKey)] = 100;
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddDays(-1));   // the day before, so today is a whole day
        svc.Sample(TimeSpan.FromMinutes(2), t0);
        live.Values[("grid", inKey)] = 121.9;
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddHours(3));

        Assert.False(svc.TryGetValue("grid", inKey, out _));
        Assert.True(svc.TryGetValue("grid", FlowMetricKey.For(EnergyPeriod.Metric, "in"), out var today));
        Assert.Equal(21.9, today, 6);
    }

    [Fact]
    public void ALifetimeCounter_StillKeepsItsOwnEpoch()
    {
        var cfg = PeriodConfig();
        cfg.EnergyFlow.Nodes.Add(new EnergyFlowNode { Id = "flexboss" });
        var live = new Fixed();
        var svc = new EnergyAggregationService(cfg, live, new MemoryEnergyStore());
        var t0 = new DateTime(2026, 9, 8, 8, 0, 0, DateTimeKind.Utc);

        live.Values[("flexboss", "energy")] = 740;
        svc.Sample(TimeSpan.FromMinutes(2), t0);
        live.Values[("flexboss", "energy")] = 752.5;
        svc.Sample(TimeSpan.FromMinutes(2), t0.AddHours(6));

        Assert.False(svc.TryGetValue("flexboss", "energy", out _));
    }

}
