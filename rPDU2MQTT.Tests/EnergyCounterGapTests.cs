using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Services;
using Xunit;

namespace rPDU2MQTT.Tests;

/// <summary>Daily totals when a node's counter changes or goes silent across the day boundary.</summary>
public class EnergyCounterGapTests
{
    private static readonly DateTime Day = new(2026, 10, 23, 0, 0, 0, DateTimeKind.Utc);
    private static readonly TimeSpan Gap = TimeSpan.FromMinutes(2);

    private sealed class Counter : IFlowValueSource
    {
        public double Value;
        public string Metric = "energy";
        public bool TryGetValue(string nodeId, string metric, out double value)
        {
            value = Value;
            return nodeId == "main" && metric == Metric;
        }
    }

    private static Config Cfg(string topic, string direction = "out")
    {
        var cfg = new Config();
        cfg.EnergyFlow.Aggregation.Enabled = true;
        cfg.EnergyFlow.Aggregation.TrackPeriods = true;
        cfg.EnergyFlow.Aggregation.PeriodTimeZone = "UTC";
        cfg.EnergyFlow.Nodes.Add(new EnergyFlowNode
        {
            Id = "main",
            Sources = { new EnergyFlowSource { Metric = "energy", Topic = topic, Direction = direction } },
        });
        return cfg;
    }

    private static double Today(EnergyAggregationService svc, string metric = EnergyPeriod.Metric)
    {
        Assert.True(svc.TryGetValue("main", metric, out var v));
        return v;
    }

    [Theory]
    [InlineData("out", "energy", "energy_d")]
    [InlineData("in", "energy#in", "energy_d#in")]
    public void AHigherCounter_IsNotBookedAsTodaysEnergy(string direction, string metric, string daily)
    {
        var cfg = Cfg("old", direction);
        var live = new Counter { Value = 100, Metric = metric };
        var svc = new EnergyAggregationService(cfg, live, new MemoryEnergyStore());
        svc.Sample(Gap, Day.AddHours(-1));
        svc.Sample(Gap, Day.AddMinutes(1));
        live.Value = 103;
        svc.Sample(Gap, Day.AddHours(6));

        cfg.EnergyFlow.Nodes[0].Sources[0].Topic = "new";
        live.Value = 155;
        svc.Sample(Gap, Day.AddHours(6).AddSeconds(10));
        Assert.Equal(3, Today(svc, daily), 3);

        live.Value = 157;
        svc.Sample(Gap, Day.AddHours(7));
        Assert.Equal(5, Today(svc, daily), 3);
    }

    [Fact]
    public void AChangeAcrossARestart_IsNotBookedOrRebuiltFromTheOldCountersHistory()
    {
        var store = new MemoryEnergyStore();
        var live = new Counter { Value = 100 };
        List<(DateTime At, double Value)> recorded = [(Day.AddMinutes(1), 100), (Day.AddHours(6), 103)];
        EnergyAggregationService Start(string topic)
        {
            var svc = new EnergyAggregationService(Cfg(topic), live, store, history: (_, _, _, _) => recorded);
            svc.LoadTotals();
            return svc;
        }

        var before = Start("old");
        before.Sample(Gap, Day.AddHours(-1));
        before.Sample(Gap, Day.AddMinutes(1));
        live.Value = 103;
        before.Sample(Gap, Day.AddHours(6));

        live.Value = 155;
        Start("new").Sample(Gap, Day.AddHours(6).AddSeconds(10));
        var again = Start("new");
        again.Sample(Gap, Day.AddHours(6).AddSeconds(20));

        Assert.Equal(3, Today(again), 3);
    }

    [Fact]
    public void ATotalSavedWithoutItsSource_KeepsCounting()
    {
        var store = new MemoryEnergyStore();
        store.Save(new Dictionary<string, EnergyState> { ["main"] = new(50, Day.AddHours(5), 0, 0, "2026-10-23", 45, 100) });
        var svc = new EnergyAggregationService(Cfg("old"), new Counter { Value = 102 }, store);
        svc.LoadTotals();

        svc.Sample(Gap, Day.AddHours(6));

        Assert.Equal(7, Today(svc), 3);
    }

    /// <summary>Held at 22:11 on the 21st; the counter comes back on the 23rd.</summary>
    private static EnergyAggregationService AfterAnOutage(double counter, DateTime back)
    {
        var store = new MemoryEnergyStore();
        store.Save(new Dictionary<string, EnergyState>
        {
            ["main"] = new(2256.219, Day.AddDays(-2).AddHours(22), 0, 0, "2026-10-21", 2220.921, 2256.219),
        });
        var svc = new EnergyAggregationService(Cfg("old"), new Counter { Value = counter }, store);
        svc.LoadTotals();
        svc.Sample(Gap, back);
        return svc;
    }

    [Fact]
    public void AnOutageAcrossMidnight_IsNotBookedToToday()
    {
        var svc = AfterAnOutage(2311.12, Day.AddHours(7).AddMinutes(47));

        Assert.False(svc.TryGetValue("main", EnergyPeriod.Metric, out _));
        Assert.Equal(2311.12, Today(svc, FlowMetricKey.OwnEnergyTotal), 3);
    }

    [Fact]
    public void AnOutageEndingAtMidnight_StartsTodayFromZero()
        => Assert.Equal(0, Today(AfterAnOutage(2311.12, Day.AddMinutes(2))), 3);

    [Fact]
    public void ACounterSilentOvernightWithNoRise_KeepsItsDailyFigure()
        => Assert.Equal(0.05, Today(AfterAnOutage(2256.269, Day.AddHours(7))), 3);
}
