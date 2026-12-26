using rPDU2MQTT.Core.Flow;
using Xunit;

namespace rPDU2MQTT.Tests;

public class DailyEnergyTests
{
    private static readonly DateTime Day0 = new(2026, 12, 18, 0, 0, 0, DateTimeKind.Utc);

    /// <summary>Hourly readings by metric; the reading in force at a moment is the last at or before it.</summary>
    private sealed class Hourly(Dictionary<string, Func<int, double?>> readings) : IMeasurementHistory
    {
        public int Calls;
        public string Id => "test";
        public Task<IReadOnlyDictionary<string, double>> ValuesAtAsync(IReadOnlyCollection<string> nodes, string metric, DateTime at, CancellationToken ct)
        {
            Interlocked.Increment(ref Calls);
            var hour = (int)Math.Floor((at - Day0).TotalHours);
            var found = new Dictionary<string, double>();
            if (readings.TryGetValue(metric, out var read) && read(hour) is { } v)
                foreach (var n in nodes) found[n] = v;
            return Task.FromResult<IReadOnlyDictionary<string, double>>(found);
        }
        public Task<(bool Ok, string Detail)> ProbeAsync(CancellationToken ct) => Task.FromResult((true, ""));
    }

    private static async Task<double?[]> Read(Hourly history, int days, DateTime? now = null)
    {
        var periods = EnergyPeriod.RecentPeriodEnds(Day0.AddDays(days).AddSeconds(-1), TimeZoneInfo.Utc, 0, days);
        var read = await new DailyEnergy(history).ReadAsync(["n"], periods, TimeZoneInfo.Utc, 0, now ?? Day0.AddDays(30), default);
        return [.. read.Select(d => d.TryGetValue("n", out var v) ? (double?)v : null)];
    }

    private static double? InDay(int hour) => (hour % 24 + 24) % 24 + 1;

    [Fact]
    public async Task ACounterThatJumps_KeepsTheRecordedTotal()
    {
        var values = await Read(new(new()
        {
            ["energy_d"] = InDay,
            ["energy"] = h => 100 + h + (h >= 40 ? 400 : 0),
            ["realpower"] = _ => 1000,
        }), 3);
        Assert.Equal([24, 24, 24], values);
    }

    [Fact]
    public async Task ATotalThatWasNotTracked_IsReadFromTheCounter()
    {
        var tracked = new Dictionary<string, Func<int, double?>> { ["energy_d"] = _ => 0, ["energy"] = h => 100 + h, ["realpower"] = _ => 1000 };
        Assert.Equal([24, 24], await Read(new(tracked), 2));
        tracked.Remove("realpower");
        Assert.Equal([24, 24], await Read(new(tracked), 2));
    }

    [Fact]
    public async Task ACounterThatResetsWeekly_IsNotDisputed()
    {
        var history = new Hourly(new() { ["energy_d"] = InDay, ["energy"] = h => h < 24 ? 300 + h : h - 23 });
        Assert.Equal([24, 24, 24], await Read(history, 3));
        Assert.Equal(7, history.Calls);
    }

    [Fact]
    public async Task AWithheldTotal_StaysEmpty()
    {
        var values = await Read(new(new() { ["energy_d"] = h => h is >= 24 and < 48 ? null : InDay(h), ["energy"] = h => 100 + h }), 3);
        Assert.Equal([24, null, 24], values);
    }

    [Fact]
    public async Task WithNoRecordedTotals_TheCounterAnswers()
        => Assert.Equal([24, 24], await Read(new(new() { ["energy"] = h => 100 + h }), 2));

    [Fact]
    public async Task TheDayInProgress_KeepsTheRecordedTotal()
    {
        var history = new Hourly(new() { ["energy_d"] = _ => 5, ["energy"] = h => 100 + h * 10, ["realpower"] = _ => 10_000 });
        Assert.Equal([5], await Read(history, 1, Day0.AddDays(1).AddSeconds(-1)));
    }

    [Fact]
    public void ATotalDroppedMidDay_IsAddedUpAcrossTheRestart()
        => Assert.Equal(87, DailyEnergy.Choose(33, 465, [20, 65, 11, 33], [], 89));

    
}
