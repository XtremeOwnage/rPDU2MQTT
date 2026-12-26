using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Core.History;
using Xunit;

namespace rPDU2MQTT.Tests;

/// <summary>Min, max, average, last and p90 of a reading over days, weeks, months, years and any range.</summary>
public class ReadingStatsTests : IDisposable
{
    private static readonly TimeZoneInfo Chicago = TimeZoneInfo.FindSystemTimeZoneById("America/Chicago");
    private readonly string root = Path.Combine(Path.GetTempPath(), "rpdu-stats-" + Guid.NewGuid().ToString("N")[..8]);
    private readonly DateTime now = Local(2026, 11, 20, 14);
    private readonly DateTime spike = Local(2026, 10, 14, 7).AddMinutes(23);

    public void Dispose()
    {
        try { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); } catch (IOException) { }
    }

    private static DateTime Local(int y, int m, int d, int h = 0) => EnergyPeriod.Instant(new DateTime(y, m, d, h, 0, 0), Chicago);

    private LocalSeriesStore Store() => new(root, zone: Chicago);

    /// <summary>A reading a minute from 20 September, across the end of daylight saving on 1 November.</summary>
    private List<(DateTime At, double Value)> Readings()
    {
        var points = new List<(DateTime, double)>();
        var random = new Random(5);
        for (var at = Local(2026, 9, 20, 6); at < now; at = at.AddMinutes(1))
            points.Add((at, at == spike ? 9000 : 100 + Math.Round(random.NextDouble() * 400, 3)));
        return points;
    }

    private static void Same(IEnumerable<(DateTime At, double Value)> readings, ReadingStats? got)
    {
        var expected = readings.ToList();
        Assert.NotNull(got);
        Assert.Equal(expected.Max(p => p.Value), got.Max);
        Assert.Equal(expected.MaxBy(p => p.Value).At, got.MaxAt);
        Assert.Equal(expected.Min(p => p.Value), got.Min);
        Assert.Equal(expected.MinBy(p => p.Value).At, got.MinAt);
        Assert.Equal(expected[^1].Value, got.Last);
        Assert.Equal(expected.Select(p => p.Value).Order().ElementAt((int)Math.Ceiling(expected.Count * 0.9) - 1), got.P90);
    }

    [Fact]
    public void AnyRange_HasTheStatsOfItsReadings()
    {
        var store = Store();
        var readings = Readings();
        store.Import("n", "realpower", readings, now);
        Assert.True(store.Stats.Fill("n", "realpower", now) > 55);
        Assert.Equal(0, store.Stats.Fill("n", "realpower", now));

        (DateTime From, DateTime To)[] ranges =
        [
            (Local(2026, 10, 14), Local(2026, 10, 15)),
            (Local(2026, 11, 1), Local(2026, 11, 2)),
            (Local(2026, 10, 1), Local(2026, 11, 1)),
            (Local(2026, 10, 11), Local(2026, 10, 18)),
            (spike.AddMinutes(-90), spike.AddHours(30)),
            (Local(2026, 10, 3, 5), Local(2026, 10, 29, 17)),
        ];
        foreach (var range in ranges)
        {
            var got = store.Stats.Read("n", "realpower", [range], true, now)[0];
            var within = readings.Where(p => p.At >= range.From && p.At < range.To).ToList();
            Same(within, got);
            Assert.Equal(within.Average(p => p.Value), got!.Avg, 6);
        }

        var all = store.Stats.Read("n", "realpower", [(Local(2026, 1, 1), now)], false, now)[0]!;
        Assert.Equal((9000, spike), (all.Max, all.MaxAt));
        Assert.Equal(readings[^1].Value, all.Last);
        Assert.Null(store.Stats.Read("n", "realpower", [(Local(2026, 8, 1), Local(2026, 9, 1))], true, now)[0]);
    }

    [Fact]
    public void ARangeReadsTheSame_BeforeAndAfterTheBackfill()
    {
        var store = Store();
        store.Import("n", "realpower", Readings(), now);
        (DateTime, DateTime)[] month = [(Local(2026, 10, 1), Local(2026, 11, 1))];
        var before = store.Stats.Read("n", "realpower", month, true, now)[0]!;
        store.Stats.Fill("n", "realpower", now);
        var after = store.Stats.Read("n", "realpower", month, true, now)[0]!;
        Assert.Equal(before with { Avg = 0 }, after with { Avg = 0 });
        Assert.Equal(before.Avg, after.Avg, 6);
    }

    [Fact]
    public void StepsWithinADay_EachHaveTheirOwn()
    {
        var store = Store();
        var readings = Readings();
        store.Import("n", "realpower", readings, now);
        // From a day only the minute tier holds into days the raw tier does.
        var from = now.AddDays(-9);
        List<(DateTime From, DateTime To)> steps = [.. Enumerable.Range(0, 9 * 24).Select(h => (from.AddHours(h), from.AddHours(h + 1)))];
        var got = store.Stats.Read("n", "realpower", steps, true, now);
        for (var i = 0; i < steps.Count; i++)
            Same(readings.Where(p => p.At >= steps[i].From && p.At < steps[i].To), got[i]);
    }

    [Fact]
    public void ADayWithNoReadings_IsLeftOut()
    {
        var store = Store();
        store.Import("n", "realpower", Readings().Where(p => p.At < Local(2026, 10, 5) || p.At >= Local(2026, 10, 6)), now);
        store.Stats.Fill("n", "realpower", now);
        Assert.Null(store.Stats.Read("n", "realpower", [(Local(2026, 10, 5), Local(2026, 10, 6))], true, now)[0]);
        Assert.Equal(6 * 86400, store.Stats.Read("n", "realpower", [(Local(2026, 10, 4), Local(2026, 10, 11))], false, now)[0]!.CoveredSeconds);
    }

    [Fact]
    public void CorrectedReadings_AreWorkedOutAgain()
    {
        var store = Store();
        store.Import("n", "realpower", Readings(), now);
        store.Stats.Fill("n", "realpower", now);
        store.Import("n", "realpower", [(spike, 250d)], now, replace: true);

        foreach (var filled in new[] { false, true })
        {
            if (filled) store.Stats.Fill("n", "realpower", now);
            Assert.True(store.Stats.Read("n", "realpower", [(Local(2026, 10, 1), Local(2026, 11, 1))], true, now)[0]!.Max < 1000);
            Assert.True(store.Stats.Read("n", "realpower", [(Local(2026, 10, 14), Local(2026, 10, 15))], true, now)[0]!.Max < 1000);
        }
    }

    [Fact]
    public void ARenamedNode_KeepsItsStats()
    {
        var store = Store();
        store.Import("old", "realpower", Readings(), now);
        store.Stats.Fill("old", "realpower", now);
        store.Rename([("old", "new")], ["realpower"]);
        store.Stats.Fill("new", "realpower", now);
        Assert.Equal(spike, store.Stats.Read("new", "realpower", [(Local(2026, 10, 1), Local(2026, 11, 1))], true, now)[0]!.MaxAt);
        Assert.Null(store.Stats.Read("old", "realpower", [(Local(2026, 10, 1), Local(2026, 11, 1))], true, now)[0]);
    }

    [Fact]
    public void Energy_HasNone()
    {
        var store = Store();
        store.Import("n", "energy", Readings(), now);
        Assert.Equal(0, store.Stats.Fill("n", "energy", now));
        Assert.False(ReadingStatsStore.Holds("energy_d"));
    }

    private LocalSeriesStore Store(SummaryKeep keep) => new(root, zone: Chicago, keep: keep);

    [Fact]
    public void SummariesTurnedOff_AreDeleted_AndRangesReadTheSame()
    {
        var store = Store();
        store.Import("n", "realpower", Readings(), now);
        store.Stats.Fill("n", "realpower", now);
        (DateTime, DateTime)[] month = [(Local(2026, 10, 1), Local(2026, 11, 1))];
        var stored = store.Stats.Read("n", "realpower", month, true, now)[0]!;

        store = Store(new SummaryKeep(Week: 0, Month: 0, Year: 0));
        store.Stats.Fill("n", "realpower", now);
        var tiers = store.Measure(now).Tiers.ToDictionary(t => t.Name);
        Assert.Equal((0, 0, 0), (tiers["week"].Records, tiers["month"].Records, tiers["year"].Records));
        Assert.True(tiers["daystats"].Records > 55);
        var got = store.Stats.Read("n", "realpower", month, true, now)[0]!;
        Assert.Equal(stored with { Avg = 0 }, got with { Avg = 0 });
        Assert.Equal(stored.Avg, got.Avg, 6);

        // Back on, they are worked out again.
        store = Store();
        store.Stats.Fill("n", "realpower", now);
        Assert.Equal(2, store.Measure(now).Tiers.Single(t => t.Name == "month").Records);
        Assert.Equal(stored.Max, store.Stats.Read("n", "realpower", month, true, now)[0]!.Max);
    }

    [Fact]
    public void ALongerPeriod_IsWorkedOut_WhenItsDaysAreNotKept()
    {
        var later = Local(2027, 1, 8, 14);
        var store = Store(new SummaryKeep(Day: 1));
        store.Import("n", "realpower", Readings(), later);
        store.Stats.Fill("n", "realpower", later);
        var tiers = store.Measure(later).Tiers.ToDictionary(t => t.Name);
        Assert.Equal(0, tiers["daystats"].Records);
        Assert.Equal(3, tiers["month"].Records);
        Assert.Equal(1, tiers["year"].Records);
        Assert.Equal((9000, spike), store.Stats.Read("n", "realpower", [(Local(2026, 10, 1), Local(2026, 11, 1))], false, later)[0] is { } s ? (s.Max, s.MaxAt) : default);
    }

    [Fact]
    public void ARebuild_KeepsPeaksWhoseReadingsAreGone()
    {
        var store = Store();
        store.Import("n", "realpower", Readings(), now);
        // Between two minutes, so only the raw tier holds it.
        var brief = now.AddDays(-3).AddSeconds(20);
        store.Write("n", "realpower", brief, 7000);
        store.Write("n", "realpower", brief.AddSeconds(30), 100);
        store.Rollup("n", "realpower", now, 20000);
        store.Stats.Fill("n", "realpower", now);

        var later = now.AddDays(20);
        store.Trim(later);
        store.AskRebuild();
        Assert.True(store.StartRebuild(later));
        Assert.False(store.RebuildAsked);
        store.Stats.Fill("n", "realpower", later);
        var day = EnergyPeriod.PeriodStart(brief, Chicago);
        Assert.Equal((7000, brief), store.Stats.Read("n", "realpower", [(day, EnergyPeriod.NextRollover(day, Chicago))], false, later)[0] is { } s ? (s.Max, s.MaxAt) : default);
        Assert.Equal(7000, store.Stats.Read("n", "realpower", [(Local(2026, 11, 1), Local(2026, 12, 1))], false, later)[0]!.Max);
    }

    [Fact]
    public void Measure_CountsWhatIsStored()
    {
        var store = Store();
        store.Import("n", "realpower", Readings(), now);
        Assert.Equal((1, 0), store.Measure(now) is var before ? (before.Series, before.UpToDate) : default);
        store.Stats.Fill("n", "realpower", now);
        var after = store.Measure(now);
        Assert.Equal((1, 1), (after.Series, after.UpToDate));
        var tiers = after.Tiers.ToDictionary(t => t.Name);
        Assert.Equal(Local(2026, 9, 20, 6), tiers["minute"].Oldest);
        Assert.Equal(Directory.GetFiles(root, "*.rts", SearchOption.AllDirectories).Length, after.Tiers.Sum(t => t.Files));
        // September and October; 20 September to 19 November; the weeks from 20 September to 14 November.
        Assert.Equal((2, 61, 8), (tiers["month"].Records, tiers["daystats"].Records, tiers["week"].Records));
    }
}
