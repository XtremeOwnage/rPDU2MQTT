using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Services;

namespace rPDU2MQTT.Tests;

public class EnergyStoreReadFailureTests
{
    private sealed class FlakyStore : IEnergyStore
    {
        public Dictionary<string, EnergyState> Held = new();
        public bool Down;
        public int Saves;
        public IReadOnlyDictionary<string, EnergyState> Load() => Down ? new Dictionary<string, EnergyState>() : Held;
        public bool TryLoad(out IReadOnlyDictionary<string, EnergyState> states)
        {
            states = Load();
            return !Down;
        }
        public void Save(IReadOnlyDictionary<string, EnergyState> states) => Saves++;
    }

    private sealed class NoValues : IFlowValueSource
    {
        public bool TryGetValue(string nodeId, string metric, out double value) { value = 0; return false; }
    }

    private static EnergyAggregationService Service(IEnergyStore store)
    {
        var cfg = new Config();
        cfg.EnergyFlow.Aggregation.TrackPeriods = true;
        return new EnergyAggregationService(cfg, new NoValues(), store);
    }

    private static readonly EnergyState Grid = new(51.2, DateTime.UtcNow, 0, 0, "2026-12-08", 0, 4000);

    [Fact]
    public void AFailedFirstReadLeavesTotalsNotReady()
    {
        var store = new FlakyStore { Held = { ["grid"] = Grid }, Down = true };
        var svc = Service(store);

        svc.LoadTotals();

        Assert.False(svc.PeriodTotalsReady);
        Assert.False(svc.TryGetValue("grid", EnergyPeriod.Metric, out _));

        store.Down = false;
        svc.LoadTotals();

        Assert.True(svc.PeriodTotalsReady);
        Assert.True(svc.TryGetValue("grid", EnergyPeriod.Metric, out var v));
        Assert.Equal(51.2, v, 3);
    }

    [Fact]
    public void AFailedReloadKeepsTheTotalsHeld()
    {
        var store = new FlakyStore { Held = { ["grid"] = Grid } };
        var svc = Service(store);
        svc.LoadTotals();

        store.Down = true;
        svc.LoadTotals(mirror: true);

        Assert.True(svc.TryGetValue("grid", EnergyPeriod.Metric, out var v));
        Assert.Equal(51.2, v, 3);
    }

    [Fact]
    public void RedisStore_ReportsAFailedRead()
    {
        var store = new RedisEnergyStore(new DownCache(), "p:");
        Assert.False(store.TryLoad(out var states));
        Assert.Empty(states);
    }

    private sealed class DownCache : ICacheClient
    {
        public IReadOnlyDictionary<string, string> HashGetAll(string key) => throw new TimeoutException("timeout");
        public void HashSet(string key, IReadOnlyDictionary<string, string> fields) => throw new TimeoutException("timeout");
        public bool Ping() => false;
    }

    [Fact]
    public void APeriodStartedMidDayIsPartialUntilTheNextRollover()
    {
        var at = new DateTime(2026, 12, 8, 15, 15, 0, DateTimeKind.Utc);
        var first = EnergyIntegrator.Observe(EnergyState.Empty, 133.2, at, "2026-12-08");
        Assert.True(first.PeriodPartial);

        var next = EnergyIntegrator.Observe(first, 140, at.AddDays(1), "2026-12-09");
        Assert.False(next.PeriodPartial);
    }

    [Fact]
    public void APartialPeriodHasNoDailyFigure()
    {
        var store = new FlakyStore { Held = { ["grid"] = Grid with { PeriodPartial = true } } };
        var svc = Service(store);
        svc.LoadTotals();

        Assert.False(svc.TryGetValue("grid", EnergyPeriod.Metric, out _));
    }

    private sealed class Counter : IFlowValueSource
    {
        public double Value;
        public bool TryGetValue(string nodeId, string metric, out double value)
        {
            value = Value;
            return nodeId == "grid" && metric == "energy";
        }
    }

    private static EnergyAggregationService WithHistory(Counter live, List<(DateTime, double)> recorded, IEnergyStore? store = null)
    {
        var cfg = new Config();
        cfg.EnergyFlow.Aggregation.TrackPeriods = true;
        cfg.EnergyFlow.Aggregation.PeriodTimeZone = "UTC";
        cfg.EnergyFlow.Nodes.Add(new rPDU2MQTT.Models.Config.EnergyFlowNode { Id = "grid" });
        return new EnergyAggregationService(cfg, live, store ?? new MemoryEnergyStore(), history:
            (node, metric, from, to) => node == "grid" && metric == "energy"
                ? recorded.Where(p => p.Item1 >= from && p.Item1 < to).ToList() : []);
    }

    [Fact]
    public void AMidDayStartIsRebuiltFromTheRecordedCounter()
    {
        var day = new DateTime(2026, 12, 8, 0, 0, 0, DateTimeKind.Utc);
        var live = new Counter { Value = 133.2 };
        var svc = WithHistory(live, [(day.AddMinutes(1), 73.9), (day.AddHours(7), 125.1), (day.AddHours(15), 133.2)]);

        svc.Sample(TimeSpan.FromMinutes(2), day.AddHours(15));

        Assert.True(svc.TryGetValue("grid", EnergyPeriod.Metric, out var today));
        Assert.Equal(59.3, today, 3);
    }

    [Fact]
    public void ACounterThatResetDuringTheDayIsNotRebuilt()
    {
        var day = new DateTime(2026, 12, 8, 0, 0, 0, DateTimeKind.Utc);
        var live = new Counter { Value = 20 };
        var svc = WithHistory(live, [(day.AddMinutes(1), 73.9), (day.AddHours(7), 125.1), (day.AddHours(8), 2), (day.AddHours(15), 20)]);

        svc.Sample(TimeSpan.FromMinutes(2), day.AddHours(15));

        Assert.False(svc.TryGetValue("grid", EnergyPeriod.Metric, out _));
    }

    [Fact]
    public void NoHistoryFromThePeriodStartLeavesThePeriodPartial()
    {
        var day = new DateTime(2026, 12, 8, 0, 0, 0, DateTimeKind.Utc);
        var live = new Counter { Value = 133.2 };
        var svc = WithHistory(live, [(day.AddHours(9), 125.1)]);

        svc.Sample(TimeSpan.FromMinutes(2), day.AddHours(15));

        Assert.False(svc.TryGetValue("grid", EnergyPeriod.Metric, out _));
    }

    [Fact]
    public void AHeldTotalBelowTheRecordedRiseIsRestored()
    {
        var day = new DateTime(2026, 12, 8, 0, 0, 0, DateTimeKind.Utc);
        var live = new Counter { Value = 133.2 };
        var store = new MemoryEnergyStore();
        store.Save(new Dictionary<string, EnergyState> { ["grid"] = new(8.2, day.AddHours(15), 0, 0, "2026-12-08", 0, 133.2) });
        var svc = WithHistory(live, [(day.AddMinutes(1), 73.9), (day.AddHours(15), 133.2)], store);
        svc.LoadTotals();

        svc.Sample(TimeSpan.FromMinutes(2), day.AddHours(15).AddSeconds(10));

        Assert.True(svc.TryGetValue("grid", EnergyPeriod.Metric, out var today));
        Assert.Equal(59.3, today, 3);
    }

    [Fact]
    public void WhileTheStoreCannotBeRead_TicksNeverSaveOverIt()
    {
        var day = new DateTime(2026, 12, 8, 15, 0, 0, DateTimeKind.Utc);
        var store = new FlakyStore { Held = { ["grid"] = Grid }, Down = true };
        var cfg = new Config();
        cfg.EnergyFlow.Aggregation.TrackPeriods = true;
        cfg.EnergyFlow.Aggregation.PeriodTimeZone = "UTC";
        cfg.EnergyFlow.Nodes.Add(new rPDU2MQTT.Models.Config.EnergyFlowNode { Id = "grid" });
        var svc = new EnergyAggregationService(cfg, new Counter { Value = 4001 }, store);

        for (var i = 0; i < 3; i++) svc.Tick(TimeSpan.FromMinutes(2), day.AddSeconds(10 * i));
        Assert.Equal(0, store.Saves);
        Assert.False(svc.TryGetValue("grid", EnergyPeriod.Metric, out _));

        store.Down = false;
        svc.Tick(TimeSpan.FromMinutes(2), day.AddMinutes(1));
        Assert.True(svc.TryGetValue("grid", EnergyPeriod.Metric, out var today));
        Assert.Equal(52.2, today, 3);
    }

    [Fact]
    public void ASpikeInTheRecordedCounter_DoesNotStopTheRebuild()
    {
        var day = new DateTime(2026, 12, 8, 0, 0, 0, DateTimeKind.Utc);
        var live = new Counter { Value = 165.8 };
        var svc = WithHistory(live, [(day.AddMinutes(1), 88.3), (day.AddHours(5).AddMinutes(9), 111.2),
                                     (day.AddHours(5).AddMinutes(10), 99.4), (day.AddHours(20), 164.3)]);

        svc.Sample(TimeSpan.FromMinutes(2), day.AddHours(20).AddMinutes(30));

        Assert.True(svc.TryGetValue("grid", EnergyPeriod.Metric, out var today));
        Assert.Equal(77.5, today, 3);
    }

    [Theory]
    [InlineData(0, 1, true)]
    [InlineData(-30, 1, true)]
    [InlineData(-120, 1, false)]
    [InlineData(0, 7, false)]
    public void TheCurrentMomentIsAnsweredLive(int secondsAgo, int span, bool live)
    {
        var now = new DateTime(2026, 12, 9, 2, 40, 48, DateTimeKind.Utc);
        var at = FlowMoment.Historical(now.AddSeconds(secondsAgo), span, now);
        Assert.Equal(live, at is null);
    }
}
