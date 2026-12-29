using System.Globalization;
using System.Text.Json;
using HiveMQtt.Client;
using HiveMQtt.Client.Events;
using HiveMQtt.MQTT5.Types;
using Microsoft.Extensions.Hosting;
using rPDU2MQTT.Abstractions.Flow;
using rPDU2MQTT.Abstractions.Pipeline;
using rPDU2MQTT.Classes;
using rPDU2MQTT.Core.Flow;
using rPDU2MQTT.Models.Config;

namespace rPDU2MQTT.Services;

/// <summary>Feeds energy-flow nodes from MQTT topics bound in their sources.</summary>
public sealed class EnergyFlowMQTTSourceService : BackgroundService, IFlowValueSource, IFlowValueDiagnostics, IWithheldSources, Core.Integrations.IIntegration, Core.Integrations.IStatusProvider
{
    public string Id => "mqtt-source";
    public string DisplayName => "MQTT sources";
    public Core.Integrations.IntegrationGroup Group => Core.Integrations.IntegrationGroup.Integrations;

    /// <summary>On when any topic is bound.</summary>
    public bool Enabled(Config c) => Core.Integrations.SourceBindings.For(c, "mqtt").Count > 0;

    public Core.Integrations.IntegrationHealth Status(Config c)
    {
        var bound = Core.Integrations.SourceBindings.For(c, "mqtt").Count;
        if (bound == 0) return new(Core.Integrations.HealthLevel.Off, "No topics bound");

        return Describe(bindings, activity, bound, ((IWithheldSources)this).Withheld.Count, DateTime.UtcNow);
    }

    internal static Core.Integrations.IntegrationHealth Describe(
        IReadOnlyDictionary<string, List<(string NodeId, EnergyFlowSource Source)>> bindings,
        MQTTSourceActivity activity, int bound, int withheld, DateTime nowUtc)
    {
        var states = bindings
            .SelectMany(b => b.Value.Select(x => (Topic: b.Key, At: activity.StateOf(b.Key, x.Source.StaleAfterSeconds, nowUtc))))
            .ToList();
        var offline = states.Where(s => s.At.State == SourceState.Offline)
            .GroupBy(s => s.At.StatusTopic!, StringComparer.Ordinal).OrderBy(g => g.Key, StringComparer.Ordinal)
            .Select(g => $"{g.Key[..^"/status".Length]} ({g.Count()} binding(s))").ToList();
        var silent = states.Where(s => s.At.State == SourceState.Silent)
            .Select(s => s.Topic).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();

        var detail = new List<string>();
        if (offline.Count > 0) detail.Add("Offline: " + Listed(offline));
        if (silent.Count > 0) detail.Add("Silent: " + Listed(silent));
        if (withheld > 0) detail.Add($"{withheld} of {bound} binding(s) withheld");

        if (detail.Count == 0) return new(Core.Integrations.HealthLevel.Good, "Subscribed", $"{bound} binding(s)");
        var summary = offline.Count > 0 ? "Sources offline" : silent.Count > 0 ? "Sources silent" : "Sources withheld";
        return new(Core.Integrations.HealthLevel.Warn, summary, string.Join(" · ", detail));
    }

    private static string Listed(List<string> items)
        => string.Join(", ", items.Take(3)) + (items.Count > 3 ? $", +{items.Count - 3} more" : "");

    private readonly HiveMQClient mqtt;
    private readonly Config cfg;
    private readonly FlowValueCache latest = new();
    private volatile Dictionary<string, List<(string NodeId, EnergyFlowSource Source)>> bindings = new(StringComparer.Ordinal);
    private readonly MQTTSourceActivity activity = new();
    private readonly MessageInbox<MQTT5PublishMessage> inbox;
    private readonly HashSet<string> subscribed = new(StringComparer.Ordinal);
    private readonly ISnapshotSink<MeasurementSnapshot>? sink;
    private long version;
    private long received;
    private readonly IPeriodAuditor? auditor;

    /// <summary>Bindings whose readings are being withheld.</summary>
    public IReadOnlyCollection<WithheldSource> Withheld =>
        auditor is null ? [] : [.. auditor.Withheld.Where(w => bindings.ContainsKey(w.Source))];

    public EnergyFlowMQTTSourceService(MQTTServiceDependencies deps, ISnapshotSink<MeasurementSnapshot>? sink = null,
                                       IPeriodAuditor? auditor = null)
    {
        mqtt = deps.Mqtt as HiveMQClient
            ?? throw new InvalidOperationException("Expected a HiveMQClient instance for energy-flow MQTT sources.");
        cfg = deps.Cfg;
        this.sink = sink;
        this.auditor = auditor;
        inbox = new(Receive, ex => Log.Warning($"Energy-flow: could not read a message ({ex.Message})."));
    }

    public bool TryGetValue(string nodeId, string metric, out double value)
        => latest.TryGetValue(nodeId, metric, out value);

    public bool TryDescribe(string nodeId, string metric, out FlowReading reading)
        => latest.TryDescribe(nodeId, metric, out reading);

    public IReadOnlyCollection<(string Node, string Metric)> ReportedKeys => latest.Keys;

    private volatile bool connectionReset;

    private void OnReconnected(object? sender, HiveMQtt.Client.Events.AfterConnectEventArgs e)
    {
        connectionReset = true;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        Log.Information("Energy-flow MQTT ingest started — reconciling broker subscriptions from EnergyFlow.Nodes.");
        var reading = inbox.RunAsync(stoppingToken);
        mqtt.OnMessageReceived += OnMessageReceived;
        mqtt.AfterConnect += OnReconnected;
        try
        {
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(15));
            do
            {
                try { await Reconcile(stoppingToken); }
                catch (OperationCanceledException) { return; }
                catch (Exception ex) { Log.Warning($"Energy-flow MQTT sources: {ex.Message}"); }
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) { /* shutting down */ }
        finally
        {
            mqtt.OnMessageReceived -= OnMessageReceived;
            mqtt.AfterConnect -= OnReconnected;
            await reading;
        }
    }

    /// <summary>Bring the broker subscriptions in line with the config.</summary>
    private long lastDesiredCount = -1;

    private async Task Reconcile(CancellationToken ct)
    {
        if (connectionReset)
        {
            connectionReset = false;
            if (subscribed.Count > 0)
                Log.Information($"Energy-flow: MQTT reconnected — re-establishing {subscribed.Count} subscription(s).");
            subscribed.Clear();
            activity.ConnectionReset();
        }

        var desired = BuildBindings(Core.Integrations.SourceBindings.Nodes(cfg));
        activity.Bind(desired.Keys, DateTime.UtcNow);
        bindings = desired;
        var statusTopics = desired.Keys.SelectMany(MQTTSourceActivity.StatusTopics)
            .Where(t => !desired.ContainsKey(t)).ToHashSet(StringComparer.Ordinal);
        ReleaseUnbound(desired);

        var bindingCount = desired.Values.Sum(v => v.Count);
        if (bindingCount != lastDesiredCount)
        {
            Log.Information($"Energy-flow MQTT ingest: {bindingCount} binding(s) across {desired.Count} topic(s) from {cfg.EnergyFlow.Nodes.Count} node(s).");
            lastDesiredCount = bindingCount;
        }

        foreach (var topic in desired.Keys.Concat(statusTopics))
        {
            if (!subscribed.Add(topic)) continue;
            try
            {
                var result = await MQTTSubscriptions.SubscribeAsync(mqtt, topic, QualityOfService.AtLeastOnceDelivery);

                var granted = result.Subscriptions.All(sub => (int)sub.SubscribeReasonCode <= 2);
                if (statusTopics.Contains(topic))
                {
                    if (!granted) Log.Warning($"Energy-flow: no read permission on status topic {topic}.");
                }
                else if (granted)
                {
                    Log.Information($"Energy-flow: subscribed to {topic}.");
                }
                else
                {
                    subscribed.Remove(topic);
                    var codes = string.Join(", ", result.Subscriptions.Select(sub => sub.SubscribeReasonCode.ToString()));
                    Log.Error($"Energy-flow: subscription to {topic} was NOT granted ({codes}). The MQTT account likely lacks read permission on this topic — no values will arrive for the nodes bound to it.");
                }
            }
            catch (Exception ex)
            {
                subscribed.Remove(topic);
                Log.Warning($"Energy-flow: could not subscribe to {topic}: {ex.Message}");
            }
            if (ct.IsCancellationRequested) return;
        }

        foreach (var topic in subscribed.Where(t => !desired.ContainsKey(t) && !statusTopics.Contains(t)).ToList())
        {
            try
            {
                await mqtt.UnsubscribeAsync(topic);
                MQTTSubscriptions.Forget(topic);
                subscribed.Remove(topic);
                Log.Information($"Energy-flow: unsubscribed from {topic}.");
            }
            catch (Exception ex) { Log.Warning($"Energy-flow: could not unsubscribe from {topic}: {ex.Message}"); }
        }
    }

    /// <summary>Forget readings for (node, metric) pairs no longer bound to a topic.</summary>
    private void ReleaseUnbound(Dictionary<string, List<(string NodeId, EnergyFlowSource Source)>> desired)
    {
        var bound = BoundKeys(desired);
        foreach (var key in latest.Keys.Where(k => !bound.Contains(Canonical(k.Node, k.Metric))))
            latest.Remove(key.Node, key.Metric);
        (sink as FlowValueSink)?.Release("mqtt", (node, metric) => bound.Contains(Canonical(node, metric)));
    }

    internal static HashSet<(string Node, string Metric)> BoundKeys(
        IReadOnlyDictionary<string, List<(string NodeId, EnergyFlowSource Source)>> bindings)
        => [.. BuildParts(bindings).Keys.Select(k => Canonical(k.Node, k.Key))];

    private static (string, string) Canonical(string node, string metric)
        => (node, Metrics.TryParse(metric, out var m) ? m.CanonicalName() : metric.ToLowerInvariant());

    /// <summary>Whether this reading may be published as the day's total.</summary>
    private bool Audit(string nodeId, string source, string? direction, string periodKey, double value)
    {
        if (auditor is null) return true;
        try
        {
            var allowed = auditor.Allow(nodeId, source, direction, periodKey, value);
            return allowed;
        }
        catch (Exception ex)
        {
            Log.Debug($"Energy-flow: could not consult the period audit ({ex.Message}).");
            return true;
        }
    }

    /// <summary>The period a reading belongs to.</summary>
    private string CurrentPeriodKey(DateTime nowUtc)
    {
        var agg = cfg.EnergyFlow.Aggregation;
        return EnergyPeriod.KeyFor(nowUtc, EnergyPeriod.Resolve(agg.PeriodTimeZone), agg.PeriodStartHour);
    }

    private void OnMessageReceived(object? sender, OnMessageReceivedEventArgs e)
    {
        inbox.Post(e.PublishMessage);
    }

    private void Receive(MQTT5PublishMessage message)
    {
        if (message.Topic is not { } topic) return;
        var now = DateTime.UtcNow;
        var current = bindings;

        if (topic.EndsWith("/status", StringComparison.Ordinal)
            && activity.ApplyStatus(topic, message.PayloadAsString, message.Retain, now))
        {
            var expired = Expire(current, latest, topic, (node, metric) =>
            {
                if (Metrics.TryParse(metric, out var m)) (sink as FlowValueSink)?.Expire("mqtt", node, m);
            });
            if (expired > 0) Log.Warning($"Energy-flow: {topic} is offline; {expired} binding(s) unavailable.");
        }

        if (current.ContainsKey(topic) && !activity.Arrived(topic, message.Retain, now)) return;

        List<MeasurementReading>? readings = sink is null ? null : new();
        Apply(current, latest, topic, message.PayloadAsString, now,
            readings is null ? null : (node, metric, value, stale) =>
            {
                if (Metrics.TryParse(metric, out var m)) readings.Add(new MeasurementReading(node, m, value, stale));
            },
            Audit, CurrentPeriodKey(now), activity.StaleAfter);

        if (sink is not null && readings is { Count: > 0 })
        {
            _ = sink.EmitAsync(new MeasurementSnapshot("mqtt", now, System.Threading.Interlocked.Increment(ref version), readings));
            if (System.Threading.Interlocked.Increment(ref received) is var n && (n == 1 || n % 100 == 0))
                Log.Information($"Energy-flow MQTT ingest: received {n} message(s); latest from '{topic}' → {readings.Count} reading(s).");
        }
    }

    /// <summary>Topic → (node, source) lookup for the nodes' MQTT bindings.</summary>
    internal static Dictionary<string, List<(string NodeId, EnergyFlowSource Source)>> BuildBindings(IEnumerable<EnergyFlowNode> nodes)
    {
        var desired = new Dictionary<string, List<(string, EnergyFlowSource)>>(StringComparer.Ordinal);
        foreach (var node in nodes)
        {
            if (string.IsNullOrWhiteSpace(node.Id)) continue;
            foreach (var src in node.AllSources())
            {
                if (!string.Equals(src.Type, "mqtt", StringComparison.OrdinalIgnoreCase)) continue;
                if (string.IsNullOrWhiteSpace(src.Topic) || string.IsNullOrWhiteSpace(src.Metric)) continue;
                var topic = src.Topic.Trim();
                if (!desired.TryGetValue(topic, out var list)) desired[topic] = list = new();
                list.Add((node.Id.Trim(), src));
            }
        }
        return desired;
    }

    /// <summary>Mark every reading covered by a status topic stale, except bindings set to never expire.</summary>
    internal static int Expire(
        IReadOnlyDictionary<string, List<(string NodeId, EnergyFlowSource Source)>> bindings,
        FlowValueCache cache, string statusTopic, Action<string, string>? onExpired = null)
    {
        var count = 0;
        foreach (var (topic, list) in bindings)
        {
            if (!MQTTSourceActivity.StatusTopics(topic).Contains(statusTopic)) continue;
            foreach (var (nodeId, src) in list)
            {
                if (src.StaleAfterSeconds <= 0) continue;
                count++;
                foreach (var key in FlowMetricKey.Keys(FlowMetricKey.ForAccumulation(src.Metric, src.Accumulation), src.Direction))
                {
                    cache.Expire(nodeId, key, PartId(topic, src));
                    onExpired?.Invoke(nodeId, key);
                }
            }
        }
        return count;
    }

    /// <summary>Route one received message into the cache.</summary>
    internal static void Apply(
        IReadOnlyDictionary<string, List<(string NodeId, EnergyFlowSource Source)>> bindings,
        FlowValueCache cache, string? topic, string? payload, DateTime nowUtc,
        Action<string, string, double, int>? onReading = null,
        Func<string, string, string?, string, double, bool>? auditor = null,
        string? periodKey = null,
        Func<string, int, int>? staleAfter = null)
    {
        if (topic is null || !bindings.TryGetValue(topic, out var list) || string.IsNullOrWhiteSpace(payload))
            return;

        var sums = PartsByKey.GetValue(bindings, BuildParts);

        foreach (var (nodeId, src) in list)
        {
            if (!TryParse(payload, src.JsonField, out var raw))
            {
                Log.Debug($"Energy-flow: could not read a number from {topic} for node '{nodeId}' (payload: {Truncate(payload)}).");
                continue;
            }
            var value = raw * FlowUnits.ToCanonicalFactor(src.Metric, src.Unit) * src.Scale;
            if (auditor is not null && periodKey is not null && PeriodCounterAudit.Applies(src)
                && !auditor(nodeId, topic, src.Direction, periodKey, value))
                continue;

            var part = PartId(topic, src);
            var stale = staleAfter?.Invoke(topic, src.StaleAfterSeconds) ?? src.StaleAfterSeconds;
            foreach (var (key, v) in FlowMetricKey.Fan(FlowMetricKey.ForAccumulation(src.Metric, src.Accumulation), src.Direction, value))
            {
                IReadOnlyCollection<string> expected = sums.TryGetValue((nodeId, key), out var e) ? e : new[] { part };
                if (!cache.SetPart(nodeId, key, part, expected, v, stale, nowUtc, out var total)) continue;
                onReading?.Invoke(nodeId, key, total, stale);
            }
        }
    }

    private static readonly System.Runtime.CompilerServices.ConditionalWeakTable<
        IReadOnlyDictionary<string, List<(string NodeId, EnergyFlowSource Source)>>,
        Dictionary<(string Node, string Key), HashSet<string>>> PartsByKey = new();

    private static string PartId(string topic, EnergyFlowSource src) => topic + "\n" + src.JsonField;

    /// <summary>The sources writing each (node, key).</summary>
    private static Dictionary<(string Node, string Key), HashSet<string>> BuildParts(
        IReadOnlyDictionary<string, List<(string NodeId, EnergyFlowSource Source)>> bindings)
    {
        var map = new Dictionary<(string, string), HashSet<string>>();
        foreach (var (topic, list) in bindings)
            foreach (var (nodeId, src) in list)
                foreach (var key in FlowMetricKey.Keys(FlowMetricKey.ForAccumulation(src.Metric, src.Accumulation), src.Direction))
                {
                    if (!map.TryGetValue((nodeId, key), out var set)) map[(nodeId, key)] = set = new(StringComparer.Ordinal);
                    set.Add(PartId(topic, src));
                }
        return map;
    }

    private static string Truncate(string s) => s.Length <= 80 ? s : s[..80] + "…";

    /// <summary>Read a number from a bare payload or a dotted JSON field.</summary>
    internal static bool TryParse(string payload, string? jsonField, out double value)
    {
        value = 0;
        payload = payload.Trim();
        if (string.IsNullOrEmpty(payload)) return false;

        if (string.IsNullOrWhiteSpace(jsonField))
            return double.TryParse(payload, NumberStyles.Any, CultureInfo.InvariantCulture, out value);

        try
        {
            using var doc = JsonDocument.Parse(payload);
            var el = doc.RootElement;
            foreach (var part in jsonField.Split('.', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (el.ValueKind != JsonValueKind.Object || !el.TryGetProperty(part, out el))
                    return false;
            }
            return el.ValueKind switch
            {
                JsonValueKind.Number => el.TryGetDouble(out value),
                JsonValueKind.String => double.TryParse(el.GetString(), NumberStyles.Any, CultureInfo.InvariantCulture, out value),
                _ => false,
            };
        }
        catch (JsonException) { return false; }
    }
}
