using rPDU2MQTT.Models.Config;

namespace rPDU2MQTT.Core.Flow;

/// <summary>A problem found in the panel mapping (#457).</summary>
/// <param name="Kind">What was found, for the page to group and style by.</param>
/// <param name="Breakers">The breakers involved, as "panel/number".</param>
public sealed record PanelFinding(string Kind, string Severity, string Message, IReadOnlyList<string> Breakers, IReadOnlyList<string> Channels);

/// <summary>Checks the panel mapping against itself and the live readings (#457).</summary>
public static class PanelAudit
{
    public const string ChannelShared = "channel-shared";
    public const string ChannelUnmapped = "channel-unmapped";
    public const string UnusedLive = "unused-live";
    public const string HalfClamped = "half-clamped";
    public const string OverRating = "over-rating";
    public const string ChannelIsATier = "channel-is-a-tier";
    public const string PanelMultiFed = "panel-multi-fed";
    public const string CircuitMultiFed = "circuit-multi-fed";

    /// <summary>Power at or below this, in watts, is ignored as noise.</summary>
    public const double Floor = 5;

    /// <param name="channels">Node ids to check for a missing breaker.</param>
    public static IReadOnlyList<PanelFinding> Check(EnergyFlowConfig? flow, IFlowValueSource? live, IEnumerable<string>? channels = null,
        string metric = FlowGraphBuilder.DefaultMetric)
    {
        var f = BreakerLegs.Fold(flow ?? new EnergyFlowConfig(), out _);
        var map = PanelMap.For(f);
        var found = new List<PanelFinding>();
        var ids = StringComparer.OrdinalIgnoreCase;
        string Ref(BreakerChain c) => Circuits.RefOf(c);
        double? Read(string node, string m = "") => live is not null && live.TryGetValue(node, string.IsNullOrEmpty(m) ? metric : m, out var v) ? v : null;

        // Configured feeders of each node.
        var feeders = new Dictionary<string, List<string>>(ids);
        void Feeds(string? from, string? to)
        {
            if (string.IsNullOrWhiteSpace(from) || string.IsNullOrWhiteSpace(to)) return;
            if (!feeders.TryGetValue(to, out var list)) feeders[to] = list = new();
            if (!list.Contains(from, ids)) list.Add(from);
        }
        foreach (var l in f.Links) Feeds(l.From, l.To);
        foreach (var (child, parent) in f.Parents) Feeds(parent, child);
        List<string> FedBy(string? node) => node is not null && feeders.TryGetValue(node, out var list) ? list : [];

        // Panels with more than one feeder.
        foreach (var panel in f.Panels)
        {
            var fed = FedBy(panel.Node);
            if (fed.Count > 1)
                found.Add(new PanelFinding(PanelMultiFed, "bad",
                    $"{(string.IsNullOrWhiteSpace(panel.Name) ? panel.Id : panel.Name)} is fed by {fed.Count} nodes: {string.Join(", ", fed)}. A panel is fed from one place — drop the ones that do not feed it.",
                    [], [.. fed]));
        }

        // Channels mapped to more than one breaker.
        var byChannel = new Dictionary<string, List<BreakerChain>>(ids);
        foreach (var chain in map.Chains)
            foreach (var ch in PanelNodes.Channels(chain))
            {
                if (!byChannel.TryGetValue(ch, out var list)) byChannel[ch] = list = new();
                list.Add(chain);
            }
        foreach (var (ch, chains) in byChannel.Where(x => x.Value.Count > 1))
            found.Add(new PanelFinding(ChannelShared, "bad",
                $"{ch} is mapped to {chains.Count} breakers: {string.Join(", ", chains.Select(Ref))}. Only one of them is measured by it; the others report power that is not theirs.",
                [.. chains.Select(Ref)], [ch]));

        foreach (var chain in map.Chains)
        {
            var b = chain.Breaker;
            var state = BreakerState.Of(b.State);
            var chans = PanelNodes.Channels(chain);

            // Clamps pointed at a breaker's own tier.
            foreach (var ch in chans.Where(c => c.StartsWith("breaker:", StringComparison.OrdinalIgnoreCase)))
                found.Add(new PanelFinding(ChannelIsATier, "bad",
                    $"{Ref(chain)} is mapped to {ch}, which is a breaker's own tier rather than something that reads. Pick the monitor channel measuring the circuit; until then the breaker has no power.",
                    [Ref(chain)], [ch]));

            // Unused breakers drawing power.
            if (state == BreakerState.Unused)
                foreach (var ch in chans)
                    if (Read(ch) is { } w && w > Floor)
                        found.Add(new PanelFinding(UnusedLive, "warn",
                            $"{Ref(chain)} is marked unused, but {ch} is drawing {Math.Round(w)} W. Either it feeds something after all, or the clamp is on another circuit.",
                            [Ref(chain)], [ch]));

            // Double-pole breakers with one leg measured.
            if (Math.Max(1, b.Poles) == 2 && !chain.Legs.Any(l => l.Clamp?.Whole == true) && chain.Legs.Count(l => l.Channel is not null) == 1)
                found.Add(new PanelFinding(HalfClamped, "warn",
                    $"{Ref(chain)} is a double-pole breaker with only one leg measured, so its power stays unknown. Clamp the other leg, or tick “one CT measures the whole circuit”.",
                    [Ref(chain)], [.. chans]));

            // Breakers over their rating.
            if (b.Amps is > 0 && PanelMap.Power(chain, live, "current", out var gap) is { } amps && gap == PowerGap.None && amps > b.Amps.Value)
                found.Add(new PanelFinding(OverRating, "bad",
                    $"{Ref(chain)} reads {Math.Round(amps, 1)} A on a {b.Amps} A breaker. A breaker over its rating trips; check that the clamp is on the right wire and its rating is right.",
                    [Ref(chain)], [.. chans]));
        }

        // Circuits also fed from outside their panel.
        foreach (var b in PanelNodes.For(f))
        {
            var extra = FedBy(b.Id).Where(x => !ids.Equals(x, b.PanelNode)).ToList();
            if (extra.Count == 0) continue;
            found.Add(new PanelFinding(CircuitMultiFed, "bad",
                $"{Ref(b.Chain)} is {b.Id}, which is also fed by {string.Join(", ", extra)}. The circuit hangs off the graph twice, so its power is counted under both. Drop that link, or point the breaker at the node that really measures it.",
                [Ref(b.Chain)], [.. extra]));
        }

        // Nodes drawing power with no breaker at or above them.
        var mapped = new HashSet<string>(byChannel.Keys, ids);
        foreach (var chain in map.Chains)
        {
            mapped.Add(PanelNodes.IdFor(chain.Panel.Id, chain.Breaker.Number));
            if (!string.IsNullOrWhiteSpace(chain.Breaker.Node)) mapped.Add(chain.Breaker.Node.Trim());
        }
        var panelNodes = new HashSet<string>(f.Panels.Select(p => p.Node).Where(x => !string.IsNullOrWhiteSpace(x))!, ids);
        // Stops at a panel: its feeding breaker does not cover its circuits.
        bool UnderBreaker(string node)
        {
            var seen = new HashSet<string>(ids);
            var queue = new Queue<string>([node]);
            while (queue.TryDequeue(out var at))
            {
                if (!seen.Add(at) || panelNodes.Contains(at)) continue;
                if (mapped.Contains(at)) return true;
                foreach (var from in FedBy(at)) queue.Enqueue(from);
            }
            return false;
        }
        foreach (var node in (channels ?? []).Distinct(ids))
        {
            if (panelNodes.Contains(node) || UnderBreaker(node)) continue;
            if (Read(node) is not { } w || w <= Floor) continue;
            found.Add(new PanelFinding(ChannelUnmapped, "warn",
                $"{node} is drawing {Math.Round(w)} W and no breaker is mapped to it. Map it to the breaker it measures, so its power is counted as a circuit.",
                [], [node]));
        }
        return found;
    }
}
