using Microsoft.Extensions.Logging;
using rPDU2MQTT.Abstractions.Flow;
using rPDU2MQTT.Abstractions.Pipeline;

namespace rPDU2MQTT.Core.Flow;

/// <summary>Writes measurement snapshots into the value cache; a snapshot older by both version and time is ignored.</summary>
public sealed class FlowValueSink : ISnapshotSink<MeasurementSnapshot>
{
    private readonly FlowValueCache cache;
    private readonly ILogger<FlowValueSink>? log;
    private readonly Dictionary<string, (long Version, DateTimeOffset At)> sourceSeen = new(StringComparer.Ordinal);
    private readonly System.Collections.Concurrent.ConcurrentDictionary<(string Node, string Metric), string> owners = new();
    private readonly object gate = new();

    public FlowValueSink(FlowValueCache cache, ILogger<FlowValueSink>? log = null)
    {
        this.cache = cache;
        this.log = log;
    }

    public ValueTask EmitAsync(MeasurementSnapshot snapshot, CancellationToken cancellationToken = default)
    {
        lock (gate)
        {
            if (sourceSeen.TryGetValue(snapshot.SourceId, out var seen)
                && snapshot.Version <= seen.Version && snapshot.TimestampUtc <= seen.At)
            {
                log?.LogTrace("Flow ingest from {Source}: v{Version}@{At} not newer than v{SeenV}@{SeenAt}, ignored.",
                    snapshot.SourceId, snapshot.Version, snapshot.TimestampUtc, seen.Version, seen.At);
                return ValueTask.CompletedTask;
            }
            sourceSeen[snapshot.SourceId] = (snapshot.Version, snapshot.TimestampUtc);
        }

        var now = DateTime.UtcNow;
        foreach (var r in snapshot.Readings)
        {
            var metric = r.Metric.CanonicalName();
            cache.Set(r.NodeId, metric, r.Value, r.StaleAfterSeconds, now);
            owners[(r.NodeId, metric)] = snapshot.SourceId;
        }

        log?.LogDebug("Flow ingest from {Source} v{Version}: {Count} reading(s).",
            snapshot.SourceId, snapshot.Version, snapshot.Readings.Count);

        return ValueTask.CompletedTask;
    }

    /// <summary>Mark a value stale if this source wrote it last.</summary>
    public void Expire(string sourceId, string nodeId, Metric metric)
    {
        var key = (nodeId, metric.CanonicalName());
        if (owners.TryGetValue(key, out var owner) && owner == sourceId) cache.Expire(key.nodeId, key.Item2);
    }

    /// <summary>Drop values last written by a source that no longer binds them.</summary>
    public void Release(string sourceId, Func<string, string, bool> stillBound)
    {
        foreach (var (key, owner) in owners)
        {
            if (owner != sourceId || stillBound(key.Node, key.Metric)) continue;
            if (owners.TryRemove(new KeyValuePair<(string, string), string>(key, owner)))
                cache.Remove(key.Node, key.Metric);
        }
    }
}
