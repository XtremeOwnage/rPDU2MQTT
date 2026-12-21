using rPDU2MQTT.Classes;
using rPDU2MQTT.Helpers;
using rPDU2MQTT.Models.PDU;

namespace rPDU2MQTT.Plugin.EmonCms;

/// <summary>An EmonCMS input as returned by <c>input/get_inputs</c>: its id, key and processlist.</summary>
public sealed record EmonInput(int Id, string Name, string ProcessList, string? Node = null);

/// <summary>An EmonCMS feed as returned by <c>feed/list</c>.</summary>
public sealed record EmonFeed(int Id, string Name, string? Tag, string? ProcessList = null);

/// <summary>A feed we want to exist. DataType 1 = realtime, 2 = daily (kWh/d).</summary>
public sealed record DesiredFeed(string Name, string Tag, int Engine, int IntervalSeconds, int DataType);

public sealed record DesiredProcess(string Process, string Feed, bool InputArg = false);

/// <summary>An input and the ordered processlist we want on it; order matters, as some steps rewrite the value passed on.</summary>
public sealed record DesiredInputLog(string InputName, IReadOnlyList<DesiredProcess> Steps)
{
    /// <summary>The feed the first step writes — the one a history read for this input looks up.</summary>
    public string StorageFeed => Steps[0].Feed;
}

/// <summary>A friendly virtual feed sourced from a storage feed.</summary>
public sealed record DesiredVirtualFeed(string Name, string Tag, string SourceFeed);

/// <summary>Inputs and feeds EmonCMS holds for this bridge that it no longer sends or provisions, or why none were looked for.</summary>
public sealed record EmonStalePlan(IReadOnlyList<EmonInput> Inputs, IReadOnlyList<EmonFeed> Feeds, string? Refused = null);

/// <summary>The full set of EmonCMS objects the config wants, before reconciling against what exists.</summary>
public sealed record EmonDesiredState(
    IReadOnlyList<DesiredFeed> Feeds,
    IReadOnlyList<DesiredInputLog> Inputs,
    IReadOnlyList<DesiredVirtualFeed> Virtuals);

/// <summary>
/// Computes, purely from the readings + config, the EmonCMS feeds/processlists/virtual-feeds we want (#163).
/// Storage feeds are named idempotently (stable ids) so they don't churn on a rename; a daily energy type
/// adds a second daily feed; virtual feeds carry the friendly name and source from the storage feed. The
/// provisioner diffs this against what exists and applies the difference (feed ids come from EmonCMS).
/// </summary>
public static class EmonCmsFeedPlanner
{
    /// <summary>Who writes a type's feed once the configured preference has met what is actually available.</summary>
    private enum Producer { None, Local, EmonCms }

    /// <summary>The preference, resolved against what each side can actually supply here.</summary>
    private static Producer Resolve(Models.Config.EmonCmsCalculation mode, bool local, bool emon) => mode switch
    {
        Models.Config.EmonCmsCalculation.ForceLocal => local ? Producer.Local : Producer.None,
        Models.Config.EmonCmsCalculation.ForceEmonCms => emon ? Producer.EmonCms : Producer.None,
        _ => local ? Producer.Local : emon ? Producer.EmonCms : Producer.None,
    };

    private const string PowerMetric = Core.Flow.FlowGraphBuilder.DefaultMetric;
    private const string VoltageMetric = "voltage";
    private const string CurrentMetric = "current";
    private const string EnergyMetric = "energy";
    private const string DailyMetric = Core.Flow.EnergyPeriod.Metric;

    /// <param name="flow">
    /// The energy-flow graphs to provision feeds for, one per exported metric (see <c>FlowTiers.Graphs</c>).
    /// Null skips them — the feeds a hierarchy needs are the ones its history is read from, so a caller that
    /// can build the graphs should pass them.
    /// </param>
    public static EmonDesiredState BuildDesired(
        PduData data, Config config, IReadOnlyList<(string Metric, Core.Flow.FlowGraph Graph)>? flow = null,
        IReadOnlyDictionary<string, string>? instances = null)
    {
        var f = config.EmonCMS.Feeds;
        var calc = f.Calculations ?? new Models.Config.EmonCmsCalculationsConfig();
        var defaultTag = string.IsNullOrWhiteSpace(f.Tag) ? config.EmonCMS.Node : f.Tag!;
        // The PDU instance each device was polled from; with one PDU configured it can only be that one.
        string? InstanceOf(string device) => instances is not null && instances.TryGetValue(device, out var i) ? i
            : config.Pdus.Count == 1 ? config.Pdus.Keys.First() : null;

        // An override's tags, or the EmonCMS defaults; a blank virtual tag follows the storage tag it pairs with.
        (string Storage, string Virtual) Tags(string? storage, string? virtualTag)
        {
            var s = string.IsNullOrWhiteSpace(storage) ? defaultTag : storage.Trim();
            var v = !string.IsNullOrWhiteSpace(virtualTag) ? virtualTag.Trim() : string.IsNullOrWhiteSpace(f.Virtual.Tag) ? s : f.Virtual.Tag!;
            return (s, v);
        }
        (string Storage, string Virtual) ForDevice(string device, string? instance)
        {
            instance = string.IsNullOrEmpty(instance) ? InstanceOf(device) : instance;
            config.Pdus.TryGetValue(instance ?? "", out var pdu);
            string? Expand(string? t) => t?.Replace("{device}", device).Replace("{instance}", instance ?? "");
            return Tags(Expand(pdu?.EmonCmsTag), Expand(pdu?.EmonCmsVirtualTag));
        }
        // A PDU or outlet node is filed as its PDU's feeds are; a configured node by its own override.
        (string Storage, string Virtual) ForNode(Core.Flow.FlowNode node)
        {
            var parts = node.Id.Split(':');
            if (parts.Length >= 2 && parts[0] is "pdu" or "outlet")
                return ForDevice(parts[1], null);
            var cfgNode = config.EnergyFlow.Nodes.FirstOrDefault(n => string.Equals(n.Id, node.Id, StringComparison.OrdinalIgnoreCase));
            string? Expand(string? t) => t?.Replace("{node}", node.Id).Replace("{label}", node.Label).Replace("{kind}", node.Kind);
            return Tags(Expand(cfgNode?.EmonCmsTag), Expand(cfgNode?.EmonCmsVirtualTag));
        }
        var byType = new Dictionary<string, Models.Config.EmonCmsFeedTypeConfig>(StringComparer.OrdinalIgnoreCase);
        foreach (var t in f.Types) if (!string.IsNullOrWhiteSpace(t.Type)) byType[t.Type.Trim()] = t;

        var feeds = new Dictionary<string, DesiredFeed>(StringComparer.Ordinal);
        var inputs = new List<DesiredInputLog>();
        var virtuals = new Dictionary<string, DesiredVirtualFeed>(StringComparer.Ordinal);
        var seenInputs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        // Readings are grouped by what they measure, so an outlet's power and energy are decided together:
        // what it does not report, EmonCMS derives from what it does.
        foreach (var g in MetricsHelper.EnumerateReadings(data).GroupBy(r => (r.Device, r.Source)))
        {
            var reported = g.Select(r => r.Type).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var hasPower = reported.Contains(PowerMetric);
            var hasEnergy = reported.Contains(EnergyMetric);
            string? InputOf(string metric) => g.FirstOrDefault(x => string.Equals(x.Type, metric, StringComparison.OrdinalIgnoreCase))
                is { } other ? MetricsHelper.EmonCmsInputName(other, config) : null;

            foreach (var r in g)
            {
                if (!byType.TryGetValue(r.Type, out var typeCfg) || !typeCfg.Enabled) continue;
                var inputName = MetricsHelper.EmonCmsInputName(r, config);
                if (!seenInputs.Add(inputName)) continue;

                var (tag, virtualTagOfItem) = ForDevice(r.Device, r.InstanceId);
                var storageName = MetricsHelper.EmonCmsStorageFeedName(r, config);
                feeds[storageName] = new DesiredFeed(storageName, tag,
                    (int)(typeCfg.Engine ?? f.Engine), typeCfg.IntervalSeconds, DataType: 1);

                // A derived type's feed, named from this same reading, or null when it is switched off.
                string? Derived(string metric, int dataType)
                {
                    if (!byType.TryGetValue(metric, out var cfg) || !cfg.Enabled) return null;
                    var name = MetricsHelper.EmonCmsStorageFeedName(r with { Type = metric, Units = cfg.Units }, config);
                    feeds[name] = new DesiredFeed(name, tag, (int)(cfg.Engine ?? f.Engine), cfg.IntervalSeconds, dataType);
                    return name;
                }

                Producer Who(string metric, bool local, bool emon)
                    => byType.TryGetValue(metric, out var c) && c.Enabled ? Resolve(c.Calculation, local, emon) : Producer.None;

                var steps = new List<DesiredProcess>();
                if (string.Equals(r.Type, EnergyMetric, StringComparison.OrdinalIgnoreCase))
                {
                    // The reading is a counter: logged as it arrives, or accumulated by EmonCMS to drop resets.
                    var mine = Who(EnergyMetric, local: true, emon: true);
                    steps.Add(mine == Producer.EmonCms
                        ? new(ProcessSlot.KwhAccumulator, storageName)
                        : new(ProcessSlot.LogToFeed, storageName));
                    if (calc.DailyFromEnergy && Who(DailyMetric, local: false, emon: true) == Producer.EmonCms && Derived(DailyMetric, 2) is { } daily)
                        steps.Add(new(ProcessSlot.KwhToKwhd, daily));
                    if (calc.PowerFromEnergy && !hasPower && Who(PowerMetric, local: false, emon: true) == Producer.EmonCms && Derived(PowerMetric, 1) is { } power)
                        steps.Add(new(ProcessSlot.KwhToPower, power));
                }
                else if (string.Equals(r.Type, PowerMetric, StringComparison.OrdinalIgnoreCase))
                {
                    if (Who(PowerMetric, local: true, emon: hasEnergy) == Producer.Local)
                        steps.Add(new(ProcessSlot.LogToFeed, storageName));
                    if (!hasEnergy)
                    {
                        if (calc.EnergyFromPower && Who(EnergyMetric, local: false, emon: true) == Producer.EmonCms && Derived(EnergyMetric, 1) is { } energy)
                            steps.Add(new(ProcessSlot.PowerToKwh, energy));
                        if (calc.DailyFromPower && Who(DailyMetric, local: false, emon: true) == Producer.EmonCms && Derived(DailyMetric, 2) is { } daily)
                            steps.Add(new(ProcessSlot.PowerToKwhd, daily));
                    }
                    // Last: division rewrites the value.
                    if (calc.VoltageFromPowerAndCurrent && !reported.Contains(VoltageMetric) && InputOf(CurrentMetric) is { } amps
                        && Who(VoltageMetric, local: false, emon: true) == Producer.EmonCms && Derived(VoltageMetric, 1) is { } volts)
                        steps.AddRange([new(ProcessSlot.DivideInput, amps, InputArg: true), new(ProcessSlot.LogToFeed, volts)]);
                    else if (calc.CurrentFromPowerAndVoltage && !reported.Contains(CurrentMetric) && InputOf(VoltageMetric) is { } v
                        && Who(CurrentMetric, local: false, emon: true) == Producer.EmonCms && Derived(CurrentMetric, 1) is { } current)
                        steps.AddRange([new(ProcessSlot.DivideInput, v, InputArg: true), new(ProcessSlot.LogToFeed, current)]);
                }
                else
                {
                    steps.Add(new(ProcessSlot.LogToFeed, storageName));
                    if (string.Equals(r.Type, CurrentMetric, StringComparison.OrdinalIgnoreCase) && calc.PowerFromVoltageAndCurrent
                        && !hasPower && !(hasEnergy && calc.PowerFromEnergy) && InputOf(VoltageMetric) is { } volts
                        && Who(PowerMetric, local: false, emon: true) == Producer.EmonCms && Derived(PowerMetric, 1) is { } power)
                        steps.AddRange([new(ProcessSlot.TimesInput, volts, InputArg: true), new(ProcessSlot.LogToFeed, power)]);
                }
                if (steps.Count == 0) continue;
                inputs.Add(new DesiredInputLog(inputName, steps));

                if (f.Virtual.Enabled)
                {
                    var friendly = MetricsHelper.EmonCmsVirtualFeedName(r, config);
                    var virtualTag = virtualTagOfItem;
                    if (!(string.Equals(friendly, storageName, StringComparison.Ordinal) && string.Equals(virtualTag, tag, StringComparison.Ordinal)))
                        virtuals[friendly] = new DesiredVirtualFeed(friendly, virtualTag, storageName);
                }
            }
        }

        // Every flow node gets power, energy and energy/d; EmonCMS derives whichever it does not report.
        if (flow is not null && config.EmonCMS.ExportFlowNodes)
        {
            // Which metrics each node sources itself; a summed or inferred value is not an input.
            var sourced = new Dictionary<string, HashSet<string>>(StringComparer.OrdinalIgnoreCase);
            var tiersOf = new Dictionary<string, Core.Flow.FlowNode>(StringComparer.OrdinalIgnoreCase);
            foreach (var (metric, graph) in flow)
                foreach (var t in Core.Flow.FlowTiers.Of(graph, config.EmonCMS.NodeTags))
                {
                    tiersOf[t.Node.Id] = t.Node;
                    if (t.Node.Derivation == Core.Flow.FlowDerivation.Measured || t.Node.Unreported)
                        (sourced.TryGetValue(t.Node.Id, out var have)
                            ? have
                            : sourced[t.Node.Id] = new HashSet<string>(StringComparer.OrdinalIgnoreCase)).Add(metric);
                }
            // A bound source counts whether or not it has a reading at this moment, so the plan does not flip with the live values.
            foreach (var n in config.EnergyFlow.Nodes)
                foreach (var src in n.AllSources())
                    foreach (var key in Core.Flow.FlowMetricKey.Keys(src.Metric ?? "", src.Direction))
                    {
                        var lane = key.EndsWith(Core.Flow.FlowMetricKey.InSuffix, StringComparison.Ordinal);
                        var id = lane ? n.Id + Core.Flow.FlowMetricKey.InSuffix : n.Id;
                        if (string.IsNullOrEmpty(n.Id) || !tiersOf.ContainsKey(id)) continue;
                        (sourced.TryGetValue(id, out var have) ? have : sourced[id] = new HashSet<string>(StringComparer.OrdinalIgnoreCase))
                            .Add(lane ? key[..^Core.Flow.FlowMetricKey.InSuffix.Length] : key);
                    }

            string powerMetric = Core.Flow.FlowGraphBuilder.DefaultMetric;
            string? energyMetric = flow.Select(x => x.Metric)
                .FirstOrDefault(m => string.Equals(Core.Flow.FlowUnits.Canonical(m), "kWh", StringComparison.Ordinal)
                                  && !string.Equals(m, Core.Flow.EnergyPeriod.Metric, StringComparison.OrdinalIgnoreCase));

            foreach (var (nodeId, node) in tiersOf)
            {
                var have = sourced.TryGetValue(nodeId, out var h) ? h : new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                var hasPower = have.Contains(powerMetric);
                var hasEnergy = energyMetric is not null && have.Contains(energyMetric);
                // Sources neither: still exported, and the power it is given is what the rest derives from.
                if (!hasPower && !hasEnergy) hasPower = true;

                var (tag, virtualTagOfNode) = ForNode(node);

                string? FeedFor(string? metric, int dataType)
                {
                    if (metric is null || !byType.TryGetValue(metric, out var typeCfg) || !typeCfg.Enabled) return null;
                    var name = MetricsHelper.EmonCmsFlowInputName(node.Id, node.Label, node.Kind, metric, config);
                    feeds[name] = new DesiredFeed(name, tag, (int)(typeCfg.Engine ?? f.Engine), typeCfg.IntervalSeconds, dataType);
                    return name;
                }

                var powerFeed = FeedFor(powerMetric, 1);
                var energyFeed = FeedFor(energyMetric, 1);
                var dailyFeed = FeedFor(DailyMetric, 2);
                Producer Who(string metric, bool local, bool emon)
                    => byType.TryGetValue(metric, out var c) && c.Enabled ? Resolve(c.Calculation, local, emon) : Producer.None;

                // Power is read, never calculated from watts; only an energy counter can stand in for it.
                var power = Who(powerMetric, hasPower, hasEnergy && calc.PowerFromEnergy);
                // Energy is the counter logged as it arrives, or EmonCMS accumulating it / integrating watts.
                var energy = energyMetric is null ? Producer.None : Who(energyMetric, hasEnergy, hasEnergy || (hasPower && calc.EnergyFromPower));
                // The daily total has no local reading on a flow node — this pass never sends one.
                var daily = Who(DailyMetric, false, (hasEnergy && calc.DailyFromEnergy) || (!hasEnergy && hasPower && calc.DailyFromPower));

                // kWh-to-Power is last: it hands watts to whatever follows it.
                if (hasEnergy && energyFeed is not null)
                {
                    var steps = new List<DesiredProcess>();
                    if (energy == Producer.EmonCms) steps.Add(new(ProcessSlot.KwhAccumulator, energyFeed));
                    else if (energy == Producer.Local) steps.Add(new(ProcessSlot.LogToFeed, energyFeed));
                    if (daily == Producer.EmonCms && dailyFeed is not null) steps.Add(new(ProcessSlot.KwhToKwhd, dailyFeed));
                    if (power == Producer.EmonCms && powerFeed is not null) steps.Add(new(ProcessSlot.KwhToPower, powerFeed));

                    var name = MetricsHelper.EmonCmsFlowInputName(node.Id, node.Label, node.Kind, energyMetric!, config);
                    if (steps.Count > 0 && seenInputs.Add(name)) inputs.Add(new DesiredInputLog(name, steps));
                }

                // Neither derivation changes the watts passed on, so both follow the plain log.
                if (hasPower && powerFeed is not null)
                {
                    var steps = new List<DesiredProcess>();
                    if (power == Producer.Local) steps.Add(new(ProcessSlot.LogToFeed, powerFeed));
                    if (!hasEnergy)
                    {
                        if (energy == Producer.EmonCms && energyFeed is not null) steps.Add(new(ProcessSlot.PowerToKwh, energyFeed));
                        if (daily == Producer.EmonCms && dailyFeed is not null) steps.Add(new(ProcessSlot.PowerToKwhd, dailyFeed));
                    }
                    var name = MetricsHelper.EmonCmsFlowInputName(node.Id, node.Label, node.Kind, powerMetric, config);
                    if (steps.Count > 0 && seenInputs.Add(name)) inputs.Add(new DesiredInputLog(name, steps));
                }

                if (f.Virtual.Enabled)
                    foreach (var (metric, feedName) in new (string? Metric, string? Feed)[] { (powerMetric, powerFeed), (energyMetric, energyFeed) })
                    {
                        if (metric is null || feedName is null) continue;
                        var friendly = MetricsHelper.EmonCmsFlowFeedName(node.Label, metric, config);
                        var virtualTag = virtualTagOfNode;
                        if (!(string.Equals(friendly, feedName, StringComparison.Ordinal) && string.Equals(virtualTag, tag, StringComparison.Ordinal)))
                            virtuals[friendly] = new DesiredVirtualFeed(friendly, virtualTag, feedName);
                    }
            }

            // Every other configured metric is logged as it arrives; only power and the counter substitute.
            // Nothing derives a voltage or a frequency, so a node that does not report one gets no feed for
            // it however the type is configured — an enabled type is permission to record, not to invent.
            foreach (var (metric, graph) in flow)
            {
                if (string.Equals(metric, powerMetric, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(metric, DailyMetric, StringComparison.OrdinalIgnoreCase)
                    || (energyMetric is not null && string.Equals(metric, energyMetric, StringComparison.OrdinalIgnoreCase)))
                    continue;
                if (!byType.TryGetValue(metric, out var typeCfg) || !typeCfg.Enabled) continue;

                foreach (var t in Core.Flow.FlowTiers.Of(graph, config.EmonCMS.NodeTags))
                {
                    if (!(sourced.TryGetValue(t.Node.Id, out var reports) && reports.Contains(metric))) continue;
                    var inputName = MetricsHelper.EmonCmsFlowInputName(t.Node.Id, t.Node.Label, t.Node.Kind, metric, config);
                    if (!seenInputs.Add(inputName)) continue;
                    var (tag, virtualTagOfTier) = ForNode(t.Node);

                    feeds[inputName] = new DesiredFeed(inputName, tag,
                        (int)(typeCfg.Engine ?? f.Engine), typeCfg.IntervalSeconds, DataType: 1);
                    inputs.Add(new DesiredInputLog(inputName, [new(ProcessSlot.LogToFeed, inputName)]));

                    if (f.Virtual.Enabled)
                    {
                        var friendly = MetricsHelper.EmonCmsFlowFeedName(t.Node.Label, metric, config);
                        var virtualTag = virtualTagOfTier;
                        if (!(string.Equals(friendly, inputName, StringComparison.Ordinal) && string.Equals(virtualTag, tag, StringComparison.Ordinal)))
                            virtuals[friendly] = new DesiredVirtualFeed(friendly, virtualTag, inputName);
                    }
                }
            }
        }

        return new EmonDesiredState(feeds.Values.ToList(), inputs, virtuals.Values.ToList());
    }

    /// <summary>The feed id an input's processlist logs to (its first <c>log_to_feed</c>), or null.</summary>
    public static int? LinkedFeedId(string? processList, string logToFeedProcess)
    {
        if (string.IsNullOrWhiteSpace(processList)) return null;
        foreach (var pair in processList.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var parts = pair.Split(':', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            if (parts.Length == 2 && ProcessSlot.Normalize(parts[0]) == ProcessSlot.Normalize(logToFeedProcess) && int.TryParse(parts[1], out var id))
                return id;
        }
        return null;
    }

    /// <summary>A missing input ends the list: the steps after it would log a wrong value.</summary>
    public static string BuildInputProcessList(IReadOnlyList<DesiredProcess> steps, Func<string, int?> feedId, Func<string, int?>? inputId = null)
    {
        var pairs = new List<string>();
        foreach (var st in steps)
        {
            var id = st.InputArg ? inputId?.Invoke(st.Feed) : feedId(st.Feed);
            if (id is null)
            {
                if (st.InputArg) break;
                continue;
            }
            pairs.Add($"{st.Process}:{id}");
        }
        return string.Join(",", pairs);
    }

    /// <summary>
    /// What is stale: an input under one of <paramref name="inputNodes"/> that is not in <paramref name="postedInputs"/>,
    /// and a feed not in <paramref name="desired"/> that is either under one of <paramref name="storageTags"/> or is a virtual
    /// feed under one of <paramref name="virtualTags"/> reading one of those feeds or a feed that no longer exists.
    /// </summary>
    public static EmonStalePlan Stale(
        IReadOnlyCollection<string> postedInputs, IReadOnlySet<string> inputNodes, EmonDesiredState desired,
        IReadOnlyList<EmonInput> inputs, IReadOnlyList<EmonFeed> feeds, IReadOnlySet<string> storageTags, IReadOnlySet<string> virtualTags)
    {
        // With nothing sent or planned, everything would look stale; that is a cold start, not a cleanup.
        if (postedInputs.Count == 0 || desired.Feeds.Count == 0)
            return new([], [], "Nothing is being sent or provisioned yet, so every input and feed would look stale. Wait for the first poll, then try again.");

        var posted = new HashSet<string>(postedInputs, StringComparer.OrdinalIgnoreCase);
        var staleInputs = inputs.Where(i => i.Node is not null && inputNodes.Contains(i.Node) && !posted.Contains(i.Name)).ToList();

        var wanted = new HashSet<string>(desired.Feeds.Select(f => f.Name).Concat(desired.Virtuals.Select(v => v.Name)), StringComparer.Ordinal);
        var byId = feeds.GroupBy(f => f.Id).ToDictionary(g => g.Key, g => g.First());
        bool Storage(EmonFeed f) => f.Tag is not null && storageTags.Contains(f.Tag);
        bool OurVirtual(EmonFeed f)
        {
            if (f.Tag is null || !virtualTags.Contains(f.Tag)) return false;
            return SourceFeedId(f.ProcessList) is { } source && (!byId.TryGetValue(source, out var read) || Storage(read));
        }
        var staleFeeds = feeds.Where(f => !wanted.Contains(f.Name) && (Storage(f) || OurVirtual(f))).ToList();
        return new(staleInputs, staleFeeds);
    }

    /// <summary>The feed a virtual feed reads: the argument of its first source-feed step, by id_num or key.</summary>
    public static int? SourceFeedId(string? processList)
    {
        foreach (var pair in (processList ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var parts = pair.Split(':', StringSplitOptions.TrimEntries);
            if (parts.Length == 2 && (parts[0] == "53" || parts[0] == ProcessSlot.SourceFeed) && int.TryParse(parts[1], out var id))
                return id;
        }
        return null;
    }
}
