using rPDU2MQTT.Models.Config;
using rPDU2MQTT.Models.PDU;

namespace rPDU2MQTT.Core.Flow;

/// <summary>Builds a <see cref="FlowGraph"/> from a PDU snapshot, merged with the optional user-defined hierarchy (<see cref="EnergyFlowConfig"/>, #129).</summary>
public static class FlowGraphBuilder
{
    public const string DefaultMetric = "realpower";

    /// <summary>Where a group's anchor node feeds a target and its members feed that same target, re-point the members at the anchor so the chain reads members → anchor → target.</summary>
    public static IReadOnlyList<EnergyFlowLink> NestGroupMembers(EnergyFlowConfig flow)
    {
        if (flow.Groups.Count == 0 || flow.Links.Count == 0) return flow.Links;

        // A member only nests under an anchor that is itself a node in the graph.
        var nodeIds = new HashSet<string>(flow.Nodes.Select(n => n.Id ?? ""), StringComparer.OrdinalIgnoreCase);
        var anchorOf = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var g in flow.Groups)
        {
            if (string.IsNullOrEmpty(g.Id) || !nodeIds.Contains(g.Id)) continue;
            foreach (var m in g.Members)
                if (!string.IsNullOrEmpty(m) && !string.Equals(m, g.Id, StringComparison.OrdinalIgnoreCase))
                    anchorOf[m] = g.Id;
        }
        if (anchorOf.Count == 0) return flow.Links;

        var anchorFeeds = new HashSet<string>(
            flow.Links.Where(l => !string.IsNullOrEmpty(l.From) && anchorOf.Values.Contains(l.From, StringComparer.OrdinalIgnoreCase))
                      .Select(l => l.From + "␟" + l.To),
            StringComparer.OrdinalIgnoreCase);

        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var result = new List<EnergyFlowLink>(flow.Links.Count);
        foreach (var l in flow.Links)
        {
            var from = l.From ?? ""; var to = l.To ?? "";
            // Only rewrite when the anchor demonstrably feeds the same target.
            if (anchorOf.TryGetValue(from, out var anchor) && anchorFeeds.Contains(anchor + "␟" + to))
                to = anchor;
            if (string.Equals(from, to, StringComparison.OrdinalIgnoreCase)) continue;   // member already fed its anchor
            if (!seen.Add(from + "␟" + to)) continue;                                    // rewriting can collide
            result.Add(new EnergyFlowLink { From = from, To = to });
        }
        return result;
    }

    public static FlowGraph Build(PduData data, string metric = DefaultMetric)
        => Build(data, null, metric);

    /// <param name="live">
    /// Optional supplier of live leaf values for custom nodes (MQTT/Solar Assistant today, #205). A live
    /// reading for the metric being built wins over the node's static <c>Value</c>.
    /// </param>
    public static FlowGraph Build(PduData data, EnergyFlowConfig? flow, string metric = DefaultMetric, IFlowValueSource? live = null)
        => string.Equals(metric, FlowLegs.Current, StringComparison.OrdinalIgnoreCase) && FlowLegs.Aware(flow)
            ? ByLargerLeg(data, flow!, live)
            : BuildOne(data, flow, metric, live);

    /// <summary>Current per leg: each node valued at its larger leg with both legs attached, each link at L1 + L2; DC nodes keep their own current.</summary>
    private static FlowGraph ByLargerLeg(PduData data, EnergyFlowConfig flow, IFlowValueSource? live)
    {
        var plain = BuildOne(data, flow, FlowLegs.Current, live);
        var l1 = BuildOne(data, flow, FlowLegs.CurrentL1, live);
        var l2 = BuildOne(data, flow, FlowLegs.CurrentL2, live);
        var dc = l1.Dc;
        var cmp = StringComparer.OrdinalIgnoreCase;

        static double? Larger(double? a, double? b) => a is null ? b : b is null ? a : Math.Max(a.Value, b.Value);
        var a = l1.Nodes.ToDictionary(n => n.Id, cmp);
        var b = l2.Nodes.ToDictionary(n => n.Id, cmp);
        var p = plain.Nodes.ToDictionary(n => n.Id, cmp);
        var nodes = new List<FlowNode>();
        var wholeOnly = new HashSet<string>(cmp);
        foreach (var id in a.Keys.Union(b.Keys, cmp))
        {
            if (dc.Contains(id) && p.TryGetValue(id, out var own)) { nodes.Add(own); continue; }
            a.TryGetValue(id, out var x);
            b.TryGetValue(id, out var y);
            var pick = x is null ? y! : y is null ? x
                : x.Value is null ? x : y.Value is null ? y : y.Value > x.Value ? y : x;
            // A past moment may hold the breaker's current but not each leg's.
            if (live is { Exclusive: true } && x?.Value is null && y?.Value is null && p.TryGetValue(id, out var kept) && kept.Value is not null)
            {
                nodes.Add(kept);
                wholeOnly.Add(id);
                continue;
            }
            nodes.Add(pick with
            {
                Value = x?.Value is null || y?.Value is null ? (x is null || y is null ? pick.Value : null) : pick.Value,
                Imbalance = Larger(x?.Imbalance, y?.Imbalance),
                Throughput = Larger(x?.Throughput, y?.Throughput),
                Unreported = (x?.Unreported ?? false) || (y?.Unreported ?? false),
                Partial = (x?.Partial ?? false) || (y?.Partial ?? false),
                Legs = [x is null ? 0 : x.Value, y is null ? 0 : y.Value],
            });
        }
        foreach (var n in plain.Nodes)
            if (dc.Contains(n.Id) && !nodes.Any(m => cmp.Equals(m.Id, n.Id))) nodes.Add(n);

        // Without leg readings, a link to a measured node takes its whole current.
        bool Whole(FlowLink l) => (wholeOnly.Contains(l.Source) || wholeOnly.Contains(l.Target)) && !dc.Contains(l.Source)
            && l.Known && p.TryGetValue(l.Target, out var to) && to.Derivation == FlowDerivation.Measured && nodes.Any(n => cmp.Equals(n.Id, l.Target));

        List<FlowLink> Merge(IReadOnlyList<FlowLink> one, IReadOnlyList<FlowLink> two, IReadOnlyList<FlowLink> own)
        {
            static string Key(FlowLink l) => l.Source + "␟" + l.Target;
            var first = one.GroupBy(Key, cmp).ToDictionary(g => g.Key, g => g.First(), cmp);
            var second = two.GroupBy(Key, cmp).ToDictionary(g => g.Key, g => g.First(), cmp);
            var result = own.Where(Whole).ToList();
            var taken = result.Select(Key).ToHashSet(cmp);
            foreach (var key in first.Keys.Union(second.Keys, cmp))
            {
                if (taken.Contains(key)) continue;
                first.TryGetValue(key, out var x);
                second.TryGetValue(key, out var y);
                var link = x ?? y!;
                if (dc.Contains(link.Source) && dc.Contains(link.Target)) continue;
                // DC amps into an inverter have no AC equivalent.
                var fromDc = dc.Contains(link.Source);
                result.Add(link with
                {
                    Value = fromDc ? 0 : (x?.Value ?? 0) + (y?.Value ?? 0),
                    Known = !fromDc && (x?.Known ?? true) && (y?.Known ?? true),
                    Unaccounted = (x?.Unaccounted ?? false) || (y?.Unaccounted ?? false),
                });
            }
            result.AddRange(own.Where(l => dc.Contains(l.Source) && dc.Contains(l.Target)));
            return result;
        }

        return new FlowGraph([.. nodes.OrderBy(n => n.Id, cmp)], Merge(l1.Links, l2.Links, plain.Links), FlowLegs.Current, plain.Units)
        {
            Edges = Merge(l1.Edges, l2.Edges, plain.Edges),
            Untracked = new HashSet<string>(l1.Untracked.Concat(l2.Untracked), cmp),
        };
    }

    private static FlowGraph BuildOne(PduData data, EnergyFlowConfig? flow, string metric, IFlowValueSource? live)
    {
        var whole = flow ?? new EnergyFlowConfig();
        flow = BreakerLegs.Fold(whole, out var legs);
        // A per-leg view reads current and keeps what is on that leg.
        var view = metric;
        var viewLeg = FlowLegs.LegOf(view);
        if (viewLeg is not null) metric = FlowLegs.Current;
        var label = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var kind = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var tags = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
        var leaf = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);   // outlet id -> measured value
        var outgoing = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
        var units = "";

        void AddEdge(string from, string to)
        {
            if (!outgoing.TryGetValue(from, out var list)) outgoing[from] = list = new();
            // The same edge twice is one edge: wired by hand and derived from the directory is still one feed.
            if (list.Any(x => string.Equals(x, to, StringComparison.OrdinalIgnoreCase))) return;
            list.Add(to);
        }

        // Following the edges already added, can `a` reach `b`?
        bool Reaches(string a, string b)
        {
            var stack = new Stack<string>();
            stack.Push(a);
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            while (stack.Count > 0)
            {
                var x = stack.Pop();
                if (!seen.Add(x)) continue;
                if (outgoing.TryGetValue(x, out var kids))
                    foreach (var k in kids)
                    {
                        if (string.Equals(k, b, StringComparison.OrdinalIgnoreCase)) return true;
                        stack.Push(k);
                    }
            }
            return false;
        }

        // Add an edge only if it keeps the graph acyclic.
        bool AddEdgeSafe(string from, string to)
        {
            if (string.Equals(from, to, StringComparison.OrdinalIgnoreCase)) return false;  // self-loop
            if (Reaches(to, from)) return false;                                            // would close a cycle
            AddEdge(from, to);
            return true;
        }

        // Nodes the user has explicitly wired a feeder for (via Links or legacy Parents).
        var explicitlyFed = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var l in flow.Links) if (!string.IsNullOrEmpty(l.To)) explicitlyFed.Add(l.To);
        foreach (var child in flow.Parents.Keys) if (!string.IsNullOrEmpty(child)) explicitlyFed.Add(child);

        // Auto-derived base flow: each PDU feeds its outlets, weighted by the chosen measurement.
        foreach (var device in data.Devices)
        {
            var pduId = FlowNodeId.ForPdu(device.Entity_Name);
            foreach (var outlet in device.Outlets)
            {
                var outletId = FlowNodeId.ForOutlet(device.Entity_Name, outlet.Key);
                var m = outlet.Measurements.FirstOrDefault(x => string.Equals(x.Type, metric, StringComparison.OrdinalIgnoreCase));

                double value;
                // An exclusive source answers for every node or not at all.
                if (live is { Exclusive: true })
                {
                    if (!live.TryGetValue(outletId, metric, out var stored)) continue;
                    value = stored;
                    if (string.IsNullOrEmpty(units)) units = FlowUnits.Canonical(metric);
                }
                else if (m is not null && double.TryParse(m.Value, System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out var reported))
                {
                    value = reported;
                    if (string.IsNullOrEmpty(units)) units = m.Units;
                }
                // A metric the PDU doesn't report natively but that something derives for this outlet —
                else if (live is not null && live.TryGetValue(outletId, metric, out var derived))
                {
                    value = derived;
                    if (string.IsNullOrEmpty(units)) units = FlowUnits.Canonical(metric);
                }
                else continue;

                // A switched-off outlet reads 0.
                if (value < 0) continue;

                label[outletId] = outlet.Entity_DisplayName; kind[outletId] = "outlet"; leaf[outletId] = value;
                label[pduId] = device.Entity_DisplayName; kind[pduId] = "pdu";
                // Derived nodes have no config entry to carry tags, so theirs come from the rules (#342).
                var outletTags = device.OutletTags.Concat(AutoTags.For(flow.AutoTags, outletId)).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                if (outletTags.Count > 0) tags[outletId] = outletTags;
                var pduTags = device.Tags.Concat(AutoTags.For(flow.AutoTags, pduId)).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                if (pduTags.Count > 0) tags[pduId] = pduTags;
                // Skip the auto PDU link when the user has wired an explicit feeder for this outlet.
                if (!explicitlyFed.Contains(outletId))
                    AddEdge(pduId, outletId);
            }

            // The PDU's own meter, for an instantaneous metric.
            if (live is not { Exclusive: true } && label.ContainsKey(pduId) && FlowUnits.Epoch(metric) == "instant"
                && RootMeasurement(device, metric) is { } own && own >= 0)
                leaf[pduId] = own;
        }

        // Custom upstream nodes (#129).
        foreach (var n in flow.Nodes)
            if (!string.IsNullOrEmpty(n.Id))
            {
                label[n.Id] = string.IsNullOrEmpty(n.Label) ? n.Id : n.Label;
                // The node's declared kind (battery, inverter, panel, …) styles the diagram.
                if (!kind.ContainsKey(n.Id)) kind[n.Id] = string.IsNullOrWhiteSpace(n.Kind) ? "node" : n.Kind.Trim().ToLowerInvariant();
                // Tags travel with the node so a view can filter on them (#342).
                var tagged = (n.Tags ?? [])
                    .Select(t => t?.Trim() ?? "")
                    .Where(t => t.Length > 0)
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .ToList();
                if (tagged.Count > 0) tags[n.Id] = tagged;
                // History works a derived slice out again rather than trust the stored figure.
                var derivedSlice = live is { Exclusive: true } and not HistoricalFlowValueSource { SlicesWorkedOut: true } && UntrackedNode.Derived(n);
                if (!derivedSlice && live is not null && live.TryGetValue(n.Id, metric, out var liveValue))
                {
                    // A live reading is authoritative even at 0: solar at night generates nothing.
                    leaf[n.Id] = Math.Max(0, liveValue);
                }
                // A node measured per leg carries its larger leg as its current.
                else if (viewLeg is null && live is not null && string.Equals(metric, FlowLegs.Current, StringComparison.OrdinalIgnoreCase)
                         && FlowLegs.LargerLeg(live, n.Id) is { } amps)
                    leaf[n.Id] = amps;
                // The static Value is a power figure (watts) — the field is offered and labelled as one.
                else if (n.Value is > 0 && string.Equals(metric, DefaultMetric, StringComparison.OrdinalIgnoreCase))
                    leaf[n.Id] = n.Value.Value;
            }

        // Breakers are named before the links are read.
        var legNodes = (legs.Count == 0 ? [] : whole.Nodes).ToLookup(n => n.Id ?? "", StringComparer.OrdinalIgnoreCase);
        var breakers = PanelNodes.For(flow, new HashSet<string>(label.Keys, StringComparer.OrdinalIgnoreCase));
        foreach (var b in breakers)
        {
            if (b.Derived && !label.ContainsKey(b.Id))
            {
                label[b.Id] = b.Label;
                kind[b.Id] = "breaker";
                var breakerTags = AutoTags.For(flow.AutoTags, b.Id);
                if (breakerTags.Count > 0) tags[b.Id] = breakerTags.ToList();
            }
            if (!label.ContainsKey(b.Id)) continue;
            var legTags = b.Channels.Where(legs.ContainsKey).SelectMany(ch => legNodes[ch].SelectMany(n => n.Tags ?? []));
            foreach (var t in (b.Chain.Breaker.Tags ?? []).Concat(legTags))
            {
                var tag = t?.Trim() ?? "";
                if (tag.Length == 0) continue;
                if (!tags.TryGetValue(b.Id, out var list)) tags[b.Id] = list = [];
                if (!list.Contains(tag, StringComparer.OrdinalIgnoreCase)) list.Add(tag);
            }
        }

        // Custom directed links (From feeds To) plus legacy Parents (parent feeds child).
        var wiredEdges = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        static string EdgeKey(string from, string to) => from + "␟" + to;
        foreach (var l in NestGroupMembers(flow))
            if (!string.IsNullOrEmpty(l.From) && !string.IsNullOrEmpty(l.To) && label.ContainsKey(l.From) && label.ContainsKey(l.To))
                if (AddEdgeSafe(l.From, l.To)) wiredEdges.Add(EdgeKey(l.From, l.To));
        foreach (var (child, parent) in flow.Parents)
            if (!string.IsNullOrEmpty(child) && !string.IsNullOrEmpty(parent) && label.ContainsKey(child) && label.ContainsKey(parent))
                if (AddEdgeSafe(parent, child)) wiredEdges.Add(EdgeKey(parent, child));
        foreach (var device in data.Devices)
        {
            var pduId = FlowNodeId.ForPdu(device.Entity_Name);
            var up = device.Upstream?.Trim();
            if (!string.IsNullOrEmpty(up) && !explicitlyFed.Contains(pduId) && label.ContainsKey(up) && label.ContainsKey(pduId))
                if (AddEdgeSafe(up, pduId)) wiredEdges.Add(EdgeKey(up, pduId));
        }
        bool Wired(string from, string to) => wiredEdges.Contains(EdgeKey(from, to));

        // Each mapped breaker is a tier between its panel and its channels (#458).
        var breakerUnknown = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var b in breakers)
        {
            // A channel named after itself takes the name of the breaker measuring it.
            if (!b.Derived && !string.IsNullOrWhiteSpace(b.Chain.Breaker.Description)
                && label.TryGetValue(b.Id, out var own) && (string.IsNullOrWhiteSpace(own) || string.Equals(own, b.Id, StringComparison.OrdinalIgnoreCase)))
                label[b.Id] = b.Label;
            if (!label.ContainsKey(b.Id)) continue;
            var power = PanelMap.Power(b.Chain, live, metric, out var gap);
            if (power is { } p && gap == PowerGap.None) leaf[b.Id] = Math.Max(0, p);
            else if (b.Channels.Count > 0) breakerUnknown.Add(b.Id);
            foreach (var ch in b.Channels)
            {
                if (!label.ContainsKey(ch) || string.Equals(ch, b.Id, StringComparison.OrdinalIgnoreCase)) continue;
                // The breaker carries its channels; a link straight from the panel to one would count it twice.
                if (!string.IsNullOrEmpty(b.PanelNode) && outgoing.TryGetValue(b.PanelNode, out var direct))
                    direct.RemoveAll(x => string.Equals(x, ch, StringComparison.OrdinalIgnoreCase));
                AddEdgeSafe(b.Id, ch);
            }
            if (!string.IsNullOrEmpty(b.PanelNode) && label.ContainsKey(b.PanelNode)) AddEdgeSafe(b.PanelNode, b.Id);
        }

        // What a measured node carries beyond its children, as a node of its own where it asks for one.
        var takesSpare = new HashSet<string>(flow.Nodes.Where(n => !string.IsNullOrEmpty(n.Id) && UntrackedNode.TakesSpare(n)).Select(n => n.Id),
                                             StringComparer.OrdinalIgnoreCase);
        var untrackedIds = new HashSet<string>(flow.Nodes.Where(n => !string.IsNullOrEmpty(n.Id) && UntrackedNode.Is(n)).Select(n => n.Id),
                                               StringComparer.OrdinalIgnoreCase);
        foreach (var n in flow.Nodes)
        {
            if (string.IsNullOrEmpty(n.Id) || UntrackedNode.Is(n) || !UntrackedNode.Wanted(n)) continue;
            if (!leaf.ContainsKey(n.Id) || !outgoing.TryGetValue(n.Id, out var below) || below.Count == 0) continue;
            if (below.Any(takesSpare.Contains)) continue;
            var uid = UntrackedNode.IdFor(n.Id);
            if (!label.ContainsKey(uid)) label[uid] = UntrackedNode.LabelFor(label.TryGetValue(n.Id, out var pl) ? pl : n.Id);
            if (!kind.ContainsKey(uid)) kind[uid] = "unmeasured";
            if (!AddEdgeSafe(n.Id, uid)) continue;
            untrackedIds.Add(uid);
            if (live is HistoricalFlowValueSource { SlicesWorkedOut: true } && live.TryGetValue(uid, metric, out var workedOut)) leaf[uid] = workedOut;
        }

        var (legMissing, offLeg, dcNodes) = viewLeg is { } onLeg
            ? KeepLeg(onLeg, flow, view, live, label, kind, leaf, outgoing, breakers, breakerUnknown)
            : (new HashSet<string>(StringComparer.OrdinalIgnoreCase), new HashSet<string>(StringComparer.OrdinalIgnoreCase), new HashSet<string>(StringComparer.OrdinalIgnoreCase));

        // Which feeders point into each node.
        var incoming = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
        foreach (var (from, kids) in outgoing)
            foreach (var to in kids)
            {
                if (!incoming.TryGetValue(to, out var fs)) incoming[to] = fs = new();
                fs.Add(from);
            }

        // Per-node value mode (#129): governs how an unmeasured node is valued.
        var mode = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var n in flow.Nodes)
            if (!string.IsNullOrEmpty(n.Id))
                mode[n.Id] = string.IsNullOrWhiteSpace(n.Mode) ? "auto" : n.Mode.Trim().ToLowerInvariant();
        foreach (var id in untrackedIds) mode[id] = UntrackedNode.Mode;
        string Mode(string id) => mode.TryGetValue(id, out var m) ? m : "auto";

        // Return lanes (charging, export) leave through the node's first child, beyond that child's reading.
        var inKey = FlowMetricKey.For(metric, "in");
        var lanes = new List<(string Node, string Hub, double Drawn)>();
        double? Drawn(string id)
        {
            if (viewLeg is not null && live!.TryGetValue(id, FlowMetricKey.For(view, "in"), out var onLegIn)) return onLegIn;
            if (offLeg.Contains(id)) return null;
            return live!.TryGetValue(id, inKey, out var drawn) ? drawn : null;
        }
        if (live is not null)
            foreach (var n in flow.Nodes)
                if (!string.IsNullOrEmpty(n.Id) && outgoing.TryGetValue(n.Id, out var fed) && fed.Count > 0
                    && Drawn(n.Id) is { } drawn && drawn > 0)
                    lanes.Add((n.Id, fed[0], drawn));
        var returned = lanes.GroupBy(l => l.Hub, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.Sum(l => l.Drawn), StringComparer.OrdinalIgnoreCase);

        // Need(id): power this node must receive = its known value (outlet sink or producer).
        var needMemo = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
        double Need(string id, HashSet<string> path)
        {
            if (needMemo.TryGetValue(id, out var cached)) return cached;
            if (!path.Add(id)) return 0;   // cycle guard
            double v = (leaf.TryGetValue(id, out var lv)
                ? lv
                : (outgoing.TryGetValue(id, out var kids) ? kids.Sum(k => EdgeFlow(id, k, path)) : 0)) + returned.GetValueOrDefault(id);
            path.Remove(id);
            needMemo[id] = v;
            return v;
        }
        // Demand a single child draws through one of its feeders, split if it has several.
        double DemandShare(string child, HashSet<string> path)
            => Need(child, path) / Math.Max(1, incoming.TryGetValue(child, out var f) ? f.Count : 1);
        // What one feeder supplies of a child: its own reading into an inverter, else what the others' meters leave.
        double ShareOf(string from, string child, HashSet<string> path)
            => Converts(child) ? Math.Max(0, leaf[from] - (outgoing.TryGetValue(from, out var siblings)
                    ? siblings.Where(c => !string.Equals(c, child, StringComparison.OrdinalIgnoreCase) && leaf.ContainsKey(c)).Sum(c => leaf[c]) : 0))
            : FedAlongside(from, child)
                ? Math.Max(0, Need(child, path) - incoming[child]
                    .Where(f => !string.Equals(f, from, StringComparison.OrdinalIgnoreCase)).Sum(f => leaf[f]))
                : DemandShare(child, path);

        // A 'none' node never infers a value.
        static bool Inert(string m) => m is "none" or "static";

        // Whether a node's leftover is output rather than load.
        bool Produces(string id)
            => kind.TryGetValue(id, out var k) && k is "solar" or "grid" or "battery" or "inverter";

        // A node whose reading is shared out among things that meter themselves.
        bool Distributes(string id)
            => kind.TryGetValue(id, out var k) && k is "panel" or "breaker" or "pdu" or "outlet" or "load";

        // Which unmeasured feeders may supply what a node still needs after its measured feeders are counted.
        var expectsReading = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var n in flow.Nodes)
        {
            if (string.IsNullOrEmpty(n.Id) || leaf.ContainsKey(n.Id)) continue;
            // Metric-specific on purpose: a node bound only for realpower is not failing to report energy.
            if (n.AllSources().Any(src => string.Equals(
                    FlowMetricKey.ForAccumulation(src.Metric ?? "", src.Accumulation), metric, StringComparison.OrdinalIgnoreCase)))
                expectsReading.Add(n.Id);
        }
        // A breaker missing a leg's reading is unavailable.
        foreach (var id in breakerUnknown) expectsReading.Add(id);
        foreach (var id in legMissing) expectsReading.Add(id);
        bool Unavailable(string id) => expectsReading.Contains(id);

        // A DC node whose inputs are wired in series or parallel is worked out from those reporting, and so is a solar node fed only by solar nodes.
        var rolledUp = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var partial = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        bool IsSolar(string id) => kind.TryGetValue(id, out var k) && k == "solar";
        var dcSide = InputWiring.DcSide(kind, incoming);
        var inputWiring = flow.Nodes.Where(n => !string.IsNullOrEmpty(n.Id) && dcSide.Contains(n.Id)).GroupBy(n => n.Id, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => InputWiring.Of(g.First()), StringComparer.OrdinalIgnoreCase);
        string? Wiring(string id) => inputWiring.GetValueOrDefault(id);
        for (var grew = true; grew;)
        {
            grew = false;
            foreach (var (id, feeders) in incoming)
            {
                if (leaf.ContainsKey(id) || (Wiring(id) is null && !IsSolar(id)) || Mode(id) != "auto" || Unavailable(id) || feeders.Count == 0) continue;
                if (!feeders.All(f => (leaf.ContainsKey(f) || Unavailable(f)) && (Wiring(id) is not null || IsSolar(f)) && outgoing.TryGetValue(f, out var o) && o.Count == 1)) continue;
                if (!feeders.Any(leaf.ContainsKey)) continue;
                var values = feeders.Where(leaf.ContainsKey).Select(f => leaf[f]).ToList();
                if (InputWiring.Combine(Wiring(id), metric, values) is not { } combined) continue;
                leaf[id] = combined;
                rolledUp.Add(id);
                if (feeders.Any(f => Unavailable(f) || partial.Contains(f))) partial.Add(id);
                grew = true;
            }
        }

        // Every node that ended up carrying a conservation back-fill.
        var inferred = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        // Does this node have more than one feeder?
        bool HasAlternatives(string to)
            => (incoming.TryGetValue(to, out var fs) ? fs.Count : 0) > 1;

        List<string> Absorbers(string to)
        {
            // Switched off: an attribution among alternatives is not made.
            if (HasAlternatives(to) && !flow.InferFromConservation) return new List<string>();

            var feeders = incoming.TryGetValue(to, out var fs) ? fs : new List<string>();
            var unmeasured = feeders.Where(f => !leaf.ContainsKey(f) && !Inert(Mode(f)) && !Unavailable(f)).ToList();
            var residual = unmeasured.Where(f => Mode(f) == "residual").ToList();
            if (residual.Count > 0) return residual;
            return unmeasured.Count == 1 ? unmeasured : new List<string>();
        }

        // Is the flow along this link determined by measurements at all?
        bool Knowable(string from, string to)
        {
            // An intensive metric — voltage, frequency, power factor, state of charge, temperature.
            if (!FlowUnits.IsAdditive(metric)) return false;
            // Inputs in series share one current; it doesn't flow in from each.
            if (InputWiring.Shared(Wiring(to), metric)) return false;

            if (leaf.ContainsKey(from)) return !Undetermined(from, to);   // a measured producer supplies a real figure
            if (Inert(Mode(from))) return true;              // 'none'/'static': deliberately contributes nothing

            // A feeder whose own source has stopped reporting carries an unknowable amount — not zero.
            if (Unavailable(from)) return false;

            var feeders = incoming.TryGetValue(to, out var fs) ? fs : new List<string>();
            var unmeasured = feeders.Where(f => !leaf.ContainsKey(f) && !Inert(Mode(f)) && !Unavailable(f)).ToList();

            // A designated residual is told what it carries, so its own flow is determined.
            if (feeders.Where(leaf.ContainsKey).Any(f => Undetermined(f, to))) return false;
            var residuals = unmeasured.Count(f => Mode(f) == "residual");
            if (residuals > 0) return Mode(from) == "residual" && residuals == 1;

            // One unmeasured path is determined by conservation.
            if (HasAlternatives(to) && !flow.InferFromConservation) return false;
            return unmeasured.Count <= 1;
        }

        // A child's share of a measured parent that nothing determines.
        bool Undetermined(string from, string to)
        {
            if (Inert(Mode(to))) return false;
            var kids = outgoing.TryGetValue(from, out var k) ? k : new List<string>();
            var untracked = kids.Where(c => Mode(c) == "untracked").ToList();
            if (untracked.Count > 0)
                return Mode(to) != "untracked"
                    ? Split(from, to)
                    : untracked.Count > 1 || kids.Any(c => Mode(c) != "untracked" && Split(from, c));
            var metered = kids.Count > 1 || Distributes(from) ? kids.Where(leaf.ContainsKey).ToList() : new List<string>();
            if (metered.Contains(to, StringComparer.OrdinalIgnoreCase)) return Split(from, to);
            if (leaf.ContainsKey(to)) return false;
            var estimated = kids.Where(c => !metered.Contains(c, StringComparer.OrdinalIgnoreCase) && !Inert(Mode(c))).ToList();
            if (metered.Count == 0 && kids.Count <= 1) return false;
            var fromSpare = estimated.Count == 1
                || (estimated.Count(c => Mode(c) == "residual") == 1 && Mode(to) == "residual");
            if (fromSpare) return metered.Any(c => Split(from, c));
            return Split(from, to) || Need(to, new HashSet<string>(StringComparer.OrdinalIgnoreCase)) <= 0;
        }

        // A child with several feeders: what each one supplies is not measured.
        bool MultiFed(string id) => incoming.TryGetValue(id, out var f) && f.Count > 1;

        // Every other feeder is a meter feeding only that child, so this one supplies the rest.
        bool FedAlongside(string from, string to)
            => incoming.TryGetValue(to, out var fs) && fs.Count > 1
               && fs.All(f => string.Equals(f, from, StringComparison.OrdinalIgnoreCase)
                              || (leaf.ContainsKey(f) && outgoing.TryGetValue(f, out var o) && o.Count == 1));
        bool Split(string from, string to) => MultiFed(to) && !FedAlongside(from, to);

        // EdgeFlow(from -> to): how much flows along one link.
        double EdgeFlow(string from, string to, HashSet<string> path)
        {
            if (leaf.TryGetValue(from, out var produced))
            {
                var kids = outgoing.TryGetValue(from, out var k) ? k : new List<string>();

                // Untracked children only make sense under a parent with a known total (this measured leaf).
                var untracked = kids.Where(c => Mode(c) == "untracked").ToList();
                if (untracked.Count > 0)
                {
                    if (Mode(to) == "untracked" && leaf.TryGetValue(to, out var ownSlice)) return ownSlice;
                    var trackedDraw = kids.Where(c => Mode(c) != "untracked").Sum(c => ShareOf(from, c, path));
                    var spare = Math.Max(0, produced - trackedDraw);
                    return Mode(to) == "untracked" ? spare : ShareOf(from, to, path);
                }

                // A metered child draws its own reading.
                var metered = kids.Count > 1 || Distributes(from)
                    ? kids.Where(leaf.ContainsKey).ToList()
                    : new List<string>();
                if (metered.Count > 0)
                {
                    var meteredDraw = metered.Sum(c => ShareOf(from, c, path));
                    if (metered.Contains(to, StringComparer.OrdinalIgnoreCase)) return ShareOf(from, to, path);
                    if (Inert(Mode(to))) return 0;

                    // What the metered children leave goes to the one unmeasured child.
                    var estimated = kids.Where(c => !metered.Contains(c, StringComparer.OrdinalIgnoreCase) && !Inert(Mode(c))).ToList();
                    if (estimated.Count == 0) return 0;
                    var spare = Math.Max(0, produced - meteredDraw);
                    if (estimated.Count == 1) return spare;
                    var residual = estimated.Where(c => Mode(c) == "residual").ToList();
                    if (residual.Count == 1)
                        return Mode(to) == "residual"
                            ? Math.Max(0, spare - estimated.Where(c => Mode(c) != "residual").Sum(c => Need(c, path)))
                            : Need(to, path);
                    return Need(to, path);
                }

                if (kids.Count <= 1) return produced;
                return Need(to, path);
            }

            if (Inert(Mode(from))) return 0;

            var absorbers = Absorbers(to);
            if (!absorbers.Contains(from, StringComparer.OrdinalIgnoreCase)) return 0;

            var feeders = incoming.TryGetValue(to, out var fs) ? fs : new List<string>();
            var measured = feeders.Where(leaf.ContainsKey).Sum(f => EdgeFlow(f, to, path));
            var remainder = Math.Max(0, Need(to, path) - measured);
            var share = remainder / absorbers.Count;
            // Only an attribution gets the label.
            if (share > 0 && HasAlternatives(to)) inferred.Add(from);
            return share;
        }

        // Every edge the topology has, valued by the flow it carries.
        var edges = new List<FlowLink>();
        var links = new List<FlowLink>();
        // Every node the topology wires up, whether or not its link survives the filter below.
        var wired = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (from, kids) in outgoing)
            foreach (var to in kids)
            {
                wired.Add(from); wired.Add(to);

                var known = Knowable(from, to);
                var value = known ? EdgeFlow(from, to, new HashSet<string>(StringComparer.OrdinalIgnoreCase)) : 0;
                edges.Add(new FlowLink(from, to, value, known));

                // A known-but-zero link is normally left off the diagram, unless dropping it would detach the chain below.
                var passThroughZero = Wired(from, to) && incoming.TryGetValue(from, out var upstream) && upstream.Count > 0;

                // The same reasoning one step earlier, for the link into an inert node that sits mid-chain.
                var midChainInert = Inert(Mode(to)) && outgoing.TryGetValue(to, out var below) && below.Count > 0;

                // A measured-zero leaf stays attached.

                var measuredZeroLeaf = leaf.ContainsKey(to)
                    && !(outgoing.TryGetValue(to, out var beneath) && beneath.Count > 0);

                if (known && value <= 0 && !passThroughZero && !midChainInert && !measuredZeroLeaf) continue;

                links.Add(new FlowLink(from, to, value, known));
            }

        // The return lane: a battery being charged, a grid being exported to.
        foreach (var (nodeId, hub, drawn) in lanes)
        {
            var sinkId = nodeId + FlowMetricKey.InSuffix;
            var k = kind.TryGetValue(nodeId, out var nk) ? nk : "node";
            label[sinkId] = FlowMetricKey.ReturnLabel(label.TryGetValue(nodeId, out var nl) ? nl : nodeId, k);
            kind[sinkId] = k;
            leaf[sinkId] = drawn;
            if (tags.TryGetValue(nodeId, out var nt)) tags[sinkId] = nt;
            links.Add(new FlowLink(hub, sinkId, drawn, true));
            edges.Add(new FlowLink(hub, sinkId, drawn, true));
            wired.Add(hub); wired.Add(sinkId);
        }

        // What a measured node takes in beyond a partial string's known share.
        var accountedFor = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (target, feeders) in incoming)
        {
            if (!leaf.TryGetValue(target, out var reading) || rolledUp.Contains(target)) continue;
            var partials = feeders.Where(partial.Contains).ToList();
            if (partials.Count != 1) continue;
            var arriving = links.Where(l => string.Equals(l.Target, target, StringComparison.OrdinalIgnoreCase)).ToList();
            if (arriving.Any(l => !l.Known)) continue;
            var gap = reading - arriving.Sum(l => l.Value);
            if (gap <= 1 || gap <= reading * 0.02) continue;
            links.Add(new FlowLink(partials[0], target, gap, true) { Unaccounted = true });
            accountedFor.Add(target);
        }

        // Name the load nobody is metering, instead of drawing it as a blank slab.
        var unmeasured = new List<FlowLink>();
        foreach (var id in outgoing.Keys)
        {
            double inflow = 0, outflow = 0;
            bool anyIn = false, anyOut = false;
            foreach (var l in links)
            {
                if (!l.Known) continue;
                if (string.Equals(l.Target, id, StringComparison.OrdinalIgnoreCase)) { inflow += l.Value; anyIn = true; }
                if (string.Equals(l.Source, id, StringComparison.OrdinalIgnoreCase)) { outflow += l.Value; anyOut = true; }
            }
            if (!anyOut) continue;
            // What the node actually passes: its own measurement if it has one, else what reached it.
            double total = leaf.TryGetValue(id, out var measured) ? measured : (anyIn ? inflow : 0);
            var gap = total - outflow;
            if (total <= 0 || gap <= 1 || gap <= total * 0.02) continue;

            var uid = id + "#unmeasured";
            label[uid] = Produces(id) ? "Unaccounted output" : "Unmeasured load";
            kind[uid] = "unmeasured";
            leaf[uid] = gap;
            unmeasured.Add(new FlowLink(id, uid, gap, true));
        }
        foreach (var l in unmeasured) { links.Add(l); edges.Add(l); wired.Add(l.Source); wired.Add(l.Target); }

        // A node's own value: its measurement if it has one.
        double? ValueOf(string id)
        {
            if (leaf.TryGetValue(id, out var measured)) return measured;

            // A node whose own source has stopped reporting is unknown.
            if (Unavailable(id)) return null;

            var (inflow, outflow, anyIn, anyOut) = Sides(id);
            return anyIn || anyOut ? Math.Max(inflow, outflow) : null;
        }

        // What this node's known edges say arrives at it and leaves it.
        (double In, double Out, bool AnyIn, bool AnyOut) Sides(string id)
        {
            double inflow = 0, outflow = 0;
            bool anyIn = false, anyOut = false;
            foreach (var l in edges)
            {
                if (!l.Known) continue;
                var intoMe = string.Equals(l.Target, id, StringComparison.OrdinalIgnoreCase);
                var outOfMe = string.Equals(l.Source, id, StringComparison.OrdinalIgnoreCase);
                if (!intoMe && !outOfMe) continue;

                var farEnd = intoMe ? l.Source : l.Target;
                if (l.Value <= 0 && !leaf.ContainsKey(farEnd)) continue;

                if (intoMe) { inflow += l.Value; anyIn = true; }
                if (outOfMe) { outflow += l.Value; anyOut = true; }
            }
            return (inflow, outflow, anyIn, anyOut);
        }

        // Outflow a node's supply cannot account for.
        double? ImbalanceOf(string id)
        {
            if (accountedFor.Contains(id) || Converts(id)) return null;
            // A supply of unknown size cannot be contradicted.
            if (edges.Any(l => !l.Known && string.Equals(l.Target, id, StringComparison.OrdinalIgnoreCase))) return null;
            var (inflow, outflow, anyIn, anyOut) = Sides(id);
            if (!anyIn || !anyOut) return null;

            // A node whose own reading is smaller than what passes through it is NOT contradicted.
            var gap = outflow - inflow;
            // Rounding noise and honest conversion loss are not contradictions.
            return gap > 1 && gap > inflow * 0.02 ? gap : null;
        }

        // What actually passes through a measured node, when its own reading covers less than that.
        double? ThroughputOf(string id)
        {
            if (!leaf.TryGetValue(id, out var reading) || Converts(id)) return null;
            var (inflow, outflow, anyIn, anyOut) = Sides(id);
            // A source with no feeders is judged by what it sends out alone.
            var root = !incoming.ContainsKey(id);
            if (!anyOut || (!anyIn && !root)) return null;
            var throughput = Math.Max(inflow, outflow);
            var over = throughput - reading;
            return over > 1 && over > reading * 0.02 ? throughput : null;
        }

        // Current is not conserved through an inverter.
        bool Converts(string id)
            => string.Equals(metric, FlowLegs.Current, StringComparison.OrdinalIgnoreCase)
               && kind.TryGetValue(id, out var k) && k == "inverter";

        // Where a node's number came from.
        string DerivationOf(string id)
        {
            if (rolledUp.Contains(id)) return FlowDerivation.Summed;
            if (leaf.ContainsKey(id)) return FlowDerivation.Measured;
            if (ValueOf(id) is null) return FlowDerivation.Unknown;
            // A node that absorbed a remainder is inferred even if it also sums children.
            return inferred.Contains(id) ? FlowDerivation.Inferred : FlowDerivation.Summed;
        }

        // Every node the user declared, plus every auto (pdu/outlet) node that reported a measurement —
        var shown = label.Keys.Where(id => wired.Contains(id) || leaf.ContainsKey(id)).ToList();
        // What already counts each of them, so a total by kind adds the same energy once (#491).
        var topology = FlowTopology.For(data, flow);
        var within = shown.ToDictionary(id => id, id => CountOnce.CountedBy(flow, id, shown, topology), StringComparer.OrdinalIgnoreCase);
        var notes = (flow?.Nodes ?? []).Where(n => !string.IsNullOrWhiteSpace(n.Description) && !string.IsNullOrWhiteSpace(n.Id))
            .GroupBy(n => n.Id, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First().Description!.Trim(), StringComparer.OrdinalIgnoreCase);
        var nodes = shown
            .Select(id => new FlowNode(id, label[id], kind.TryGetValue(id, out var k) ? k : "node",
                                       ValueOf(id), ImbalanceOf(id), DerivationOf(id),
                                       tags.TryGetValue(id, out var t) ? t : null, ThroughputOf(id),
                                       Unavailable(id), within[id])
            {
                // A return lane counts toward its node's total, and is judged by what holds that node.
                Balance = EnergyBalance.RoleOf(flow, id, KindOf(id), within.TryGetValue(BaseOf(id), out var holder) ? holder : within[id]),
                Description = notes.TryGetValue(BaseOf(id), out var note) ? note : null,
                Partial = partial.Contains(id),
                InputWiring = Wiring(id),
            })
            .OrderBy(n => n.Id, StringComparer.OrdinalIgnoreCase)
            .ToList();

        return new FlowGraph(nodes, links, view, units) { Edges = edges, Untracked = untrackedIds, Dc = dcNodes };

        static string BaseOf(string id) => id.EndsWith(FlowMetricKey.InSuffix, StringComparison.Ordinal) ? id[..^FlowMetricKey.InSuffix.Length] : id;
        string KindOf(string id) => kind.TryGetValue(BaseOf(id), out var bk) ? bk : kind.TryGetValue(id, out var k2) ? k2 : "node";
    }

    /// <summary>
    /// Narrows current readings to one leg: a node's own reading for that leg, its breaker pole's, or its current
    /// when it sits on that leg, else 0. Returns the nodes bound for this leg with no reading, and the nodes off it.
    /// </summary>
    private static (HashSet<string> Missing, HashSet<string> Off, HashSet<string> Dc) KeepLeg(
        int leg, EnergyFlowConfig flow, string legMetric, IFlowValueSource? live,
        Dictionary<string, string> label, Dictionary<string, string> kind, Dictionary<string, double> leaf,
        Dictionary<string, List<string>> outgoing, IReadOnlyList<BreakerNode> breakers, HashSet<string> breakerUnknown)
    {
        var bit = FlowLegs.Bit(leg);
        var missing = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var off = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var mask = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var bound = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);

        foreach (var n in flow.Nodes)
            if (!string.IsNullOrEmpty(n.Id) && FlowLegs.BoundMask(n) is var m && m != FlowLegs.None)
                bound[n.Id] = mask[n.Id] = m;

        var breakerIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var b in breakers)
        {
            if (!label.ContainsKey(b.Id)) continue;
            breakerIds.Add(b.Id);
            mask.TryAdd(b.Id, FlowLegs.MaskOf(b.Chain.Breaker));
            var whole = b.Chain.Legs.Any(l => l.Clamp?.Whole == true);
            foreach (var pole in b.Chain.Legs)
                if (pole.Channel is { } ch && !string.Equals(ch, b.Id, StringComparison.OrdinalIgnoreCase) && !bound.ContainsKey(ch))
                    mask[ch] = whole ? FlowLegs.MaskOf(b.Chain.Breaker) : FlowLegs.Bit(FlowLegs.BusLeg(FlowLegs.PoleSlot(b.Chain.Breaker, pole.Leg)));
        }

        var incoming = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
        foreach (var (from, kids) in outgoing)
            foreach (var to in kids)
            {
                if (!incoming.TryGetValue(to, out var fs)) incoming[to] = fs = new();
                fs.Add(from);
            }

        // PV and batteries are DC, and so is everything feeding them.
        var dc = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var stack = new Stack<string>(kind.Where(k => k.Value is "solar" or "battery").Select(k => k.Key));
        while (stack.Count > 0)
        {
            var id = stack.Pop();
            if (!dc.Add(id)) continue;
            if (incoming.TryGetValue(id, out var fs)) foreach (var f in fs) stack.Push(f);
        }

        int MaskOf(string id, HashSet<string> path)
        {
            if (mask.TryGetValue(id, out var m)) return m;
            if (dc.Contains(id)) return mask[id] = FlowLegs.None;
            if (!path.Add(id)) return FlowLegs.Both;
            var feeders = incoming.TryGetValue(id, out var fs) ? fs : new List<string>();
            m = feeders.Count == 0 ? FlowLegs.Both : feeders.Aggregate(FlowLegs.None, (acc, f) => acc | MaskOf(f, path));
            path.Remove(id);
            return mask[id] = m;
        }

        foreach (var id in label.Keys.ToList())
        {
            var onLeg = (MaskOf(id, new HashSet<string>(StringComparer.OrdinalIgnoreCase)) & bit) != 0;
            if (live is not null && live.TryGetValue(id, legMetric, out var own))
                leaf[id] = Math.Max(0, own);
            else if (bound.TryGetValue(id, out var legs) && (legs & bit) != 0)
            {
                leaf.Remove(id);
                missing.Add(id);
            }
            else if (!onLeg)
            {
                off.Add(id);
                leaf[id] = 0;
                breakerUnknown.Remove(id);
            }
        }

        foreach (var b in breakers)
        {
            if (!breakerIds.Contains(b.Id) || bound.ContainsKey(b.Id) || (FlowLegs.MaskOf(b.Chain.Breaker) & bit) == 0) continue;
            if (PanelMap.LegCurrent(b.Chain, live, leg, out var gap) is { } amps && gap == PowerGap.None)
            {
                leaf[b.Id] = amps;
                breakerUnknown.Remove(b.Id);
            }
            else if (b.Channels.Count > 0)
            {
                leaf.Remove(b.Id);
                breakerUnknown.Add(b.Id);
            }
        }
        return (missing, off, dc);
    }

    /// <summary>The device's whole-unit reading for <paramref name="metric"/>: its root entity, as laid out by the PDU.</summary>
    private static double? RootMeasurement(Models.PDU.Device device, string metric)
    {
        var root = device.Layout is not null && device.Layout.TryGetValue(0, out var top) && top.Length > 0
            ? top[0].Split('/', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).LastOrDefault()
            : null;
        var entity = root is null ? null : device.Entity.FirstOrDefault(e => e.Key == root);
        var m = entity?.Measurements.FirstOrDefault(x => string.Equals(x.Type, metric, StringComparison.OrdinalIgnoreCase));
        return m is not null && double.TryParse(m.Value, System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out var v)
            ? v : null;
    }
}
