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
}
