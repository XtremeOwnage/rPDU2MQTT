using rPDU2MQTT.Core.Flow;
using Xunit;

namespace rPDU2MQTT.Tests;

/// <summary>Saving the period-counter audit neither holds up readings nor loses verdicts.</summary>
public class PeriodAuditorSaveTests
{
    private sealed class Store : IPeriodAuditStore
    {
        public readonly ManualResetEventSlim Release = new(true);
        public readonly ManualResetEventSlim Saving = new();
        public Dictionary<string, PeriodCounterAudit.State> Held = new();
        public bool ReadFails;
        public int Saves;

        public IReadOnlyDictionary<string, PeriodCounterAudit.State> Load() => Held;

        public bool TryLoad(out IReadOnlyDictionary<string, PeriodCounterAudit.State> states)
        {
            states = ReadFails ? new Dictionary<string, PeriodCounterAudit.State>() : Held;
            return !ReadFails;
        }

        public void Save(IReadOnlyDictionary<string, PeriodCounterAudit.State> states)
        {
            Interlocked.Increment(ref Saves);
            Saving.Set();
            Release.Wait(TimeSpan.FromSeconds(30));
            Held = new(states);
        }
    }

    private static Dictionary<string, PeriodCounterAudit.State> Contradicted()
    {
        var audit = new Dictionary<string, PeriodCounterAudit.State>();
        PeriodCounterAudit.Allow(audit, "2026-08-04", "solar", "pv", "out", 129.9, null);
        PeriodCounterAudit.Allow(audit, "2026-08-05", "solar", "pv", "out", 130.4, null);
        return audit;
    }

    [Fact]
    public async Task ASlowSave_DoesNotBlockReadings()
    {
        var store = new Store();
        store.Release.Reset();
        var auditor = new PeriodAuditor(store, _ => { });

        auditor.Allow("pv", "a", null, "2026-08-04", 1);
        Assert.True(store.Saving.Wait(TimeSpan.FromSeconds(10)));

        var readings = Task.Run(() =>
        {
            for (var i = 2; i <= 500; i++) auditor.Allow("pv", "a", null, "2026-08-04", i);
            return auditor.Withheld.Count;
        });
        var first = await Task.WhenAny(readings, Task.Delay(TimeSpan.FromSeconds(10)));
        store.Release.Set();
        Assert.Same(readings, first);

        auditor.Dispose();
        Assert.Equal(500, store.Held["pv|a|"].HighWater);
        Assert.InRange(store.Saves, 2, 3);
    }

    [Fact]
    public void AFailedRead_IsNotSavedOver()
    {
        var store = new Store { Held = Contradicted(), ReadFails = true };
        var auditor = new PeriodAuditor(store, _ => { });

        auditor.Allow("home", "a", null, "2026-08-05", 1);
        Assert.False(auditor.Flush());
        Assert.Equal(0, store.Saves);

        store.ReadFails = false;
        Assert.True(auditor.Flush());
        Assert.Equal(2, store.Held.Count);
        Assert.False(auditor.Allow("solar", "pv", "out", "2026-08-05", 131));
    }

    [Fact]
    public void AFailedReload_KeepsTheVerdicts()
    {
        var store = new Store { Held = Contradicted() };
        var auditor = new PeriodAuditor(store, _ => { });

        store.ReadFails = true;
        auditor.Reload();

        Assert.Single(auditor.Withheld);
    }
}
