using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Core.History;
using rPDU2MQTT.Integrations.Local;
using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Models.PDU;
using Xunit;

namespace rPDU2MQTT.Tests;

/// <summary>Local days, and the week, month and year totals added up from them.</summary>
public class EnergySummaryTests : IDisposable
{
    private static readonly TimeZoneInfo Chicago = TimeZoneInfo.FindSystemTimeZoneById("America/Chicago");
    private readonly string root = Path.Combine(Path.GetTempPath(), "rpdu-summaries-" + Guid.NewGuid().ToString("N")[..8]);

    public void Dispose()
    {
        try { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); } catch (IOException) { }
    }

    private LocalSeriesStore Store(TimeZoneInfo? zone = null, int startHour = 0) => new(root, zone: zone ?? Chicago, dayStartHour: startHour);

    private static DateTime Local(int y, int m, int d, int h = 0, TimeZoneInfo? zone = null) => EnergyPeriod.Instant(new DateTime(y, m, d, h, 0, 0), zone ?? Chicago);

    /// <summary>Write hour buckets the way a roll-up leaves them: `rate` kWh each hour, zeroed at each local midnight.</summary>
    private static void Fill(LocalSeriesStore store, string node, DateTime from, DateTime to, Func<DateTime, double> rate, TimeZoneInfo zone, Func<DateTime, bool>? skip = null)
    {
        var total = new List<(DateTime, double)>();
        var counter = new List<(DateTime, double)>();
        double day = 0, life = 1000;
        for (var at = from; at < to; at = at.AddHours(1))
        {
            if (EnergyPeriod.PeriodStart(at, zone) == at) day = 0;
            day += rate(at);
            life += rate(at);
            if (skip?.Invoke(at) == true) continue;
            total.Add((at.AddMinutes(59), day));
            counter.Add((at.AddMinutes(59), life));
        }
        store.Import(node, "energy_d", total, to);
        store.Import(node, "energy", counter, to);
    }

    [Theory]
    [InlineData("America/Chicago", 0)]
    [InlineData("America/Chicago", 5)]
    [InlineData("Asia/Kolkata", 0)]
    [InlineData("UTC", 0)]
    public void TheDayTierEndsAtTheLocalDayEnd(string id, int startHour)
    {
        var zone = TimeZoneInfo.FindSystemTimeZoneById(id);
        var store = Store(zone, startHour);
        var from = Local(2026, 10, 25, startHour, zone);
        // Over the end of daylight saving in Chicago, on 1 November.
        for (var at = from; at < from.AddDays(12); at = at.AddMinutes(10)) store.Write("n", "energy", at, (at - from).TotalMinutes);
        store.Rollup("n", "energy", from.AddDays(12), buckets: 20000);

        for (var d = 0; d < 11; d++)
        {
            var start = Local(2026, 10, 25, startHour, zone).AddHours(3);
            start = EnergyPeriod.PeriodStart(start.AddDays(d), zone, startHour);
            var end = EnergyPeriod.NextRollover(start, zone, startHour);
            var stored = store.Readings("n", "energy", start, end, 86400);
            Assert.Equal([(start, (end - from).TotalMinutes - 10)], stored);
        }
    }

    [Fact]
    public void AYearOfDays_IsReadFromTheDayTierAlone()
    {
        var store = Store();
        var now = Local(2026, 12, 20, 9);
        Fill(store, "n", Local(2026, 1, 1), now, _ => 1, Chicago);
        var ends = EnergyPeriod.RecentPeriodEnds(now.AddHours(-9).AddSeconds(-1), Chicago, 0, 350).Select(e => e.AtUtc).ToList();
        var before = store.Series("n", "energy_d", ends, now);
        foreach (var finer in new[] { "raw", "minute", "hour" })
            Directory.Delete(Path.Combine(root, LocalSeriesStore.FolderFor("n", "energy_d"), finer), true);

        var values = store.Series("n", "energy_d", ends, now);
        Assert.Equal(before, values);
        Assert.Equal(350, values.Length);
        // 8 March is an hour short, 1 November an hour long.
        Assert.Equal(1, values.Count(v => v == 23));
        Assert.Equal(1, values.Count(v => v == 25));
        Assert.Equal(348, values.Count(v => v == 24));
    }

    [Fact]
    public void ADayWhoseEndWasNotRecorded_HasNoDailyTotal()
    {
        var store = Store();
        var from = Local(2026, 9, 1);
        Fill(store, "n", from, from.AddDays(3), _ => 1, Chicago, at => at >= from.AddHours(24 + 15) && at < from.AddHours(48));

        var ends = Enumerable.Range(1, 3).Select(d => from.AddDays(d).AddSeconds(-1)).ToList();
        Assert.Equal([24, double.NaN, 24], store.Series("n", "energy_d", ends, from.AddDays(200)));
    }

    [Fact]
    public void ExistingHours_FillTheDayTierOnce_AndUtcDaysAreLeftAlone()
    {
        var utc = Store(TimeZoneInfo.Utc);
        var now = Local(2026, 6, 1);
        Fill(utc, "n", Local(2026, 3, 1), now, _ => 1, Chicago);
        var old = Path.Combine(root, LocalSeriesStore.FolderFor("n", "energy_d"), "day", "2026.rts");
        var stored = File.ReadAllBytes(old);

        var store = Store();
        store.Rollup("n", "energy_d", now);

        Assert.Equal(92, store.Readings("n", "energy_d", Local(2026, 3, 1), now, 86400).Count);
        Assert.Equal(stored, File.ReadAllBytes(old));
    }

    private sealed class Live : IFlowValueSource
    {
        public bool TryGetValue(string nodeId, string metric, out double value) { value = 1; return true; }
    }

    private static (EnergyShape Shape, IReadOnlyList<string> Nodes) Flow(params string[] nodes)
    {
        var flow = new EnergyFlowConfig();
        flow.Nodes.AddRange(nodes.Select(n => new EnergyFlowNode { Id = n, Label = n }));
        flow.Aggregation.PeriodTimeZone = "America/Chicago";
        var graph = FlowGraphBuilder.Build(new PduData(), flow, "energy_d", new Live());
        return (new EnergyShape(graph, flow), EnergySummaryBuilder.Nodes(graph, flow));
    }

    /// <summary>A store's history that counts the readings asked of it.</summary>
    private sealed class Counted(IMeasurementHistory inner) : IMeasurementHistory
    {
        public int Steps;
        public string Id => inner.Id;
        public IEnergySummaries? Summaries(string basis) => inner.Summaries(basis);
        public Task<IReadOnlyList<IReadOnlyDictionary<string, double>>> SeriesAsync(IReadOnlyCollection<string> nodes, string metric, IReadOnlyList<DateTime> steps, CancellationToken ct)
        {
            Steps += steps.Count;
            return inner.SeriesAsync(nodes, metric, steps, ct);
        }
        public Task<IReadOnlyDictionary<string, double>> ValuesAtAsync(IReadOnlyCollection<string> nodes, string metric, DateTime at, CancellationToken ct) => inner.ValuesAtAsync(nodes, metric, at, ct);
        public Task<(bool Ok, string Detail)> ProbeAsync(CancellationToken ct) => inner.ProbeAsync(ct);
    }

    private static (EnergyTotals Totals, Counted History) Reader(LocalSeriesStore store)
    {
        var history = new Counted(new LocalFlowHistory(new Config(), store));
        return (new(history, new DailyEnergy(history)), history);
    }

    [Fact]
    public async Task StoredTotals_MatchTheDaysTheyAreMadeOf()
    {
        var store = Store();
        var now = Local(2026, 12, 23, 15);
        Fill(store, "a", Local(2025, 8, 28), now, at => 1 + at.Hour / 24d, Chicago);
        Fill(store, "b", Local(2025, 8, 28), now, at => at.Day / 10d, Chicago, at => at.Month == 3 && at.Day is > 4 and < 9);
        var (shape, nodes) = Flow("a", "b", "nothing");
        var days = EnergyPeriod.RecentPeriodEnds(now, Chicago, 0, 700);

        foreach (var span in EnergySpans.All)
        {
            var groups = EnergyTotals.Group(span, days).Select(g => g.Days).ToList();
            store.Summaries.Invalidate();
            var (plain, plainReads) = Reader(store);
            var expected = await plain.ReadAsync(shape, nodes, groups, now, default);
            var (building, _) = Reader(store);
            Assert.True(await new EnergySummaryBuilder(store, building).BuildAsync(shape, nodes, now, default));
            var (quick, quickReads) = Reader(store);
            var found = await quick.ReadAsync(shape, nodes, groups, now, default);

            for (var g = 0; g < groups.Count; g++)
            {
                Assert.Equal(expected[g].Days.OrderBy(d => d.Key), found[g].Days.Where(d => d.Value > 0).OrderBy(d => d.Key));
                Assert.All(expected[g].Values, v => Assert.Equal(v.Value, found[g].Values[v.Key], 6));
            }
            Assert.True(expected.Sum(t => t.Values.GetValueOrDefault("a")) > 10000);
            Assert.True(quickReads.Steps < plainReads.Steps / 4, $"{quickReads.Steps} of {plainReads.Steps}");
        }
    }

    [Fact]
    public async Task StoredTotals_AreDroppedWhenHistoryOrTheFlowChanges_AndRebuiltNextDay()
    {
        var store = Store();
        var now = Local(2026, 7, 10, 15);
        Fill(store, "a", Local(2026, 1, 1), now, _ => 1, Chicago);
        var (shape, nodes) = Flow("a");
        var (totals, _) = Reader(store);
        var builder = new EnergySummaryBuilder(store, totals);
        Assert.True(builder.Due(shape, nodes, now));
        Assert.True(await builder.BuildAsync(shape, nodes, now, default));

        Assert.False(builder.Due(shape, nodes, now));
        Assert.True(builder.Due(shape, nodes, now.AddDays(1)));
        Assert.True(builder.Due(shape, [.. nodes, "new"], now));
        Assert.NotNull(store.Summaries.For(shape.Basis));
        Assert.Null(store.Summaries.For("another"));

        store.Import("a", "energy_d", [(now.AddDays(-30), 5)], now);
        Assert.Null(store.Summaries.For(shape.Basis));
        await builder.BuildAsync(shape, nodes, now, default);
        store.Rename([("a", "b")], ["energy_d", "energy"]);
        Assert.Null(store.Summaries.For(shape.Basis));
    }

    [Fact]
    public async Task TotalsTurnedOff_AreAddedUpFromShorterOnes_AndComeBack()
    {
        var now = Local(2026, 7, 10, 15);
        Fill(Store(), "a", Local(2026, 1, 1), now, _ => 1, Chicago);
        var (shape, nodes) = Flow("a");
        var months = EnergyTotals.Group(EnergySpan.Month, EnergyPeriod.RecentPeriodEnds(now, Chicago, 0, 190)).Select(g => g.Days).ToList();
        long[] stored = [];
        double[] expected = [];
        foreach (var keep in new[] { new SummaryKeep(), new SummaryKeep(Week: 0, Month: 0, Year: 0), new SummaryKeep() })
        {
            var store = new LocalSeriesStore(root, zone: Chicago, keep: keep);
            var (totals, _) = Reader(store);
            var builder = new EnergySummaryBuilder(store, totals);
            Assert.True(builder.Due(shape, nodes, now));
            Assert.True(await builder.BuildAsync(shape, nodes, now, default));
            var records = store.Measure(now).Tiers.Where(t => t.Name is "week" or "month").Select(t => t.Records).ToArray();
            if (stored.Length == 0) stored = records;
            Assert.Equal(keep.Month == 0 ? [0, 0] : stored, records);
            var read = (await totals.ReadAsync(shape, nodes, months, now, default)).Select(t => t.Values["a"]).ToArray();
            if (expected.Length == 0) expected = read;
            Assert.Equal(expected, read);
        }
        Assert.True(stored[1] >= 6);
    }

    [Fact]
    public async Task APastMonth_EndingAMomentBeforeMidnight_IsOneStoredTotal()
    {
        var store = Store();
        var now = Local(2026, 7, 10, 15);
        Fill(store, "a", Local(2026, 1, 1), now, _ => 1, Chicago);
        var (shape, nodes) = Flow("a");
        var (building, _) = Reader(store);
        await new EnergySummaryBuilder(store, building).BuildAsync(shape, nodes, now, default);

        var (totals, reads) = Reader(store);
        var june = EnergyPeriod.RecentPeriodEnds(Local(2026, 7, 1).AddSeconds(-1), Chicago, 0, 30);
        var read = await totals.ReadAsync(shape, nodes, [june], now, default);

        Assert.Equal(720, read[0].Values["a"], 6);
        Assert.Equal(30, read[0].Days["a"]);
        Assert.Equal(0, reads.Steps);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AYearsEnergy_IsBuiltFromMonths_WhenTheDaysAreGone(bool clearYear)
    {
        var store = Store();
        var now = Local(2026, 7, 10, 15);
        Fill(store, "a", Local(2025, 1, 1), now, _ => 1, Chicago);
        var (shape, nodes) = Flow("a");
        var (totals, _) = Reader(store);
        var builder = new EnergySummaryBuilder(store, totals);
        await builder.BuildAsync(shape, nodes, now, default);
        var year = EnergyPeriod.RecentPeriodEnds(Local(2026, 1, 1).AddSeconds(-1), Chicago, 0, 365);
        Assert.Equal(8760, (await totals.ReadAsync(shape, nodes, [year], now, default))[0].Values["a"], 6);

        foreach (var set in new[] { "raw", "minute", "hour", "day" }) store.AskClear(set);
        if (clearYear) store.AskClear("year");
        store.DoAsked(now);
        Assert.True(builder.Due(shape, nodes, now));
        await builder.BuildAsync(shape, nodes, now, default);
        var read = (await totals.ReadAsync(shape, nodes, [year], now, default))[0];
        Assert.Equal((8760, 365), (Math.Round(read.Values["a"], 6), read.Days["a"]));
    }

    [Fact]
    public async Task DailyFiguresOff_EnergyIsAddedUpFromTheHours()
    {
        var now = Local(2026, 7, 10, 15);
        Fill(Store(), "a", Local(2025, 11, 1), now, _ => 1, Chicago);
        var store = new LocalSeriesStore(root, zone: Chicago, dayKeepDays: 0);
        store.Trim(now);
        var (shape, nodes) = Flow("a");
        var (totals, _) = Reader(store);
        await new EnergySummaryBuilder(store, totals).BuildAsync(shape, nodes, now, default);
        Assert.Equal(0, store.Measure(now).Tiers.Single(t => t.Name == "day").Records);
        var december = EnergyPeriod.RecentPeriodEnds(Local(2026, 1, 1).AddSeconds(-1), Chicago, 0, 31);
        var days = EnergyPeriod.RecentPeriodEnds(now, Chicago, 0, 20);
        Assert.Equal(744, (await totals.ReadAsync(shape, nodes, [december], now, default))[0].Values["a"], 6);
        Assert.Equal(19 * 24 + 15, (await totals.ReadAsync(shape, nodes, [days], now, default))[0].Values["a"], 6);
        Assert.True(store.Measure(now).Tiers.Single(t => t.Name == "month").Records >= 8);
    }
}
