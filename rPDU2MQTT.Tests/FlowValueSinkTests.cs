using rPDU2MQTT.Abstractions.Flow;
using rPDU2MQTT.Core.Flow;
using Xunit;

namespace rPDU2MQTT.Tests;

public class FlowValueSinkTests
{
    private static MeasurementSnapshot Snapshot(string source, DateTimeOffset at, long version, double value)
        => new(source, at, version, [new MeasurementReading("n", Metric.RealPower, value, 900)]);

    [Fact]
    public async Task AnOlderSnapshotFromOneSourceIsIgnored()
    {
        var cache = new FlowValueCache();
        var sink = new FlowValueSink(cache);
        var t = DateTimeOffset.UtcNow;

        await sink.EmitAsync(Snapshot("s", t, 5, 500));
        await sink.EmitAsync(Snapshot("s", t.AddSeconds(-1), 3, 999));

        Assert.True(cache.TryGetValue("n", Metric.RealPower.CanonicalName(), out var v));
        Assert.Equal(500, v);
    }

    [Fact]
    public async Task ASourceThatRestartedIsNotLockedOut()
    {
        var cache = new FlowValueCache();
        var sink = new FlowValueSink(cache);
        var t = DateTimeOffset.UtcNow;

        await sink.EmitAsync(Snapshot("s", t, 900, 500));
        await sink.EmitAsync(Snapshot("s", t.AddSeconds(30), 1, 750));

        Assert.True(cache.TryGetValue("n", Metric.RealPower.CanonicalName(), out var v));
        Assert.Equal(750, v);
    }

    [Fact]
    public async Task SourcesAreOrderedIndependently()
    {
        var cache = new FlowValueCache();
        var sink = new FlowValueSink(cache);
        var t = DateTimeOffset.UtcNow;

        await sink.EmitAsync(Snapshot("high", t, 500, 100));
        await sink.EmitAsync(Snapshot("low", t.AddSeconds(1), 1, 250));

        Assert.True(cache.TryGetValue("n", Metric.RealPower.CanonicalName(), out var v));
        Assert.Equal(250, v);
    }

    [Fact]
    public async Task ReleaseDropsOnlyTheSourcesUnboundValues()
    {
        var cache = new FlowValueCache();
        var sink = new FlowValueSink(cache);
        var t = DateTimeOffset.UtcNow;
        await sink.EmitAsync(new MeasurementSnapshot("mqtt", t, 1,
            [new MeasurementReading("a", Metric.RealPower, 1, 900), new MeasurementReading("b", Metric.RealPower, 2, 900)]));
        await sink.EmitAsync(new MeasurementSnapshot("modbus", t, 1, [new MeasurementReading("c", Metric.RealPower, 3, 900)]));

        sink.Release("mqtt", (node, _) => node == "b");

        var p = Metric.RealPower.CanonicalName();
        Assert.False(cache.TryGetValue("a", p, out _));
        Assert.True(cache.TryGetValue("b", p, out _));
        Assert.True(cache.TryGetValue("c", p, out _));
    }
}
