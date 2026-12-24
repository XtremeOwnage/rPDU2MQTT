using rPDU2MQTT.Models.Config;

namespace rPDU2MQTT.Core.Flow;

/// <summary>Channels that are one leg of a multi-pole breaker. The breaker is the node; its legs only feed it.</summary>
public static class BreakerLegs
{
    private static readonly StringComparer Ids = StringComparer.OrdinalIgnoreCase;

    /// <summary>Each leg's channel, and the breaker it belongs to. Empty when no breaker is measured leg by leg.</summary>
    public static IReadOnlyDictionary<string, BreakerNode> Of(EnergyFlowConfig? flow)
    {
        var legs = new Dictionary<string, BreakerNode>(Ids);
        if (flow is null || flow.Panels.Count == 0 || flow.Clamps.Count == 0) return legs;

        var nodes = PanelNodes.NodeIds(flow);
        var breakers = PanelNodes.For(flow, nodes);
        var taken = new HashSet<string>(breakers.Select(b => b.Id).Concat(flow.Panels.Select(p => p.Node ?? "")), Ids);
        foreach (var b in breakers)
        {
            if (b.Channels.Count < 2 || (!b.Derived && !nodes.Contains(b.Id))) continue;
            foreach (var ch in b.Channels)
                if (nodes.Contains(ch) && !taken.Contains(ch)) legs.TryAdd(ch, b);
        }
        return legs;
    }

    /// <summary>The flow with leg nodes removed and everything that named one naming its breaker.</summary>
    public static EnergyFlowConfig Fold(EnergyFlowConfig flow, out IReadOnlyDictionary<string, BreakerNode> legs)
    {
        var found = legs = Of(flow);
        if (found.Count == 0) return flow;
        var folded = flow.Copy();
        folded.Nodes = [.. flow.Nodes.Where(n => string.IsNullOrWhiteSpace(n.Id) || !found.ContainsKey(n.Id))];
        Rewire(folded, found);
        return folded;
    }

    /// <summary>Points links, groups and balance lists that name a leg at its breaker. Leg nodes stay, as they hold the bindings.</summary>
    public static void Migrate(EnergyFlowConfig? flow)
    {
        if (flow is null || Of(flow) is not { Count: > 0 } legs) return;
        Rewire(flow, legs);
    }

    private static void Rewire(EnergyFlowConfig flow, IReadOnlyDictionary<string, BreakerNode> legs)
    {
        bool Leg(string? id) => id is not null && legs.ContainsKey(id);
        string To(string id) => legs.TryGetValue(id, out var b) ? b.Id : id;

        if (flow.Links.Any(l => Leg(l.From) || Leg(l.To)))
        {
            var seen = new HashSet<string>(Ids);
            var links = new List<EnergyFlowLink>();
            foreach (var l in flow.Links)
            {
                var moved = Leg(l.From) || Leg(l.To);
                var link = moved ? new EnergyFlowLink { From = To(l.From ?? ""), To = To(l.To ?? "") } : l;
                if (moved && Ids.Equals(link.From, link.To)) continue;
                if (!seen.Add(link.From + "␟" + link.To) && moved) continue;
                links.Add(link);
            }
            flow.Links = links;
        }

        if (flow.Parents.Any(p => Leg(p.Key) || Leg(p.Value)))
        {
            var parents = new Dictionary<string, string>(flow.Parents.Comparer);
            foreach (var (child, parent) in flow.Parents)
                if (!Ids.Equals(To(child), To(parent ?? ""))) parents.TryAdd(To(child), To(parent ?? ""));
            flow.Parents = parents;
        }

        List<string> Moved(List<string> ids) => ids.Any(Leg) ? [.. ids.Select(To).Distinct(Ids)] : ids;
        if (flow.Groups.Any(g => g.Members.Any(Leg)))
            flow.Groups = [.. flow.Groups.Select(g => g.Members.Any(Leg) ? g.WithMembers(Moved(g.Members)) : g)];

        var b = flow.Balance;
        if (b is not null && b.Solar.Concat(b.Grid).Concat(b.Battery).Concat(b.Home).Any(Leg))
            flow.Balance = new EnergyBalanceConfig { Solar = Moved(b.Solar), Grid = Moved(b.Grid), Battery = Moved(b.Battery), Home = Moved(b.Home) };
    }

    /// <summary>The ids to read history for: those given, and the legs of any breaker among them.</summary>
    public static List<string> With(EnergyFlowConfig? flow, IEnumerable<string> ids)
    {
        var asked = ids.Distinct(Ids).ToList();
        var set = new HashSet<string>(asked, Ids);
        asked.AddRange(Of(flow).Where(l => set.Contains(l.Value.Id) && !set.Contains(l.Key)).Select(l => l.Key));
        return asked;
    }

    /// <summary>Stored values with each breaker that has none of its own worked out from its legs.</summary>
    public static IReadOnlyDictionary<string, double> Fill(EnergyFlowConfig? flow, string metric, IReadOnlyDictionary<string, double> stored)
    {
        var legs = Of(flow);
        if (legs.Count == 0) return stored;
        Dictionary<string, double>? filled = null;
        var source = new HistoricalFlowValueSource(stored, metric);
        foreach (var b in legs.Values.DistinctBy(b => b.Id, Ids))
            if (!stored.ContainsKey(b.Id) && PanelMap.Power(b.Chain, source, metric) is { } value)
                (filled ??= new Dictionary<string, double>(stored, Ids))[b.Id] = Math.Max(0, value);
        return filled ?? stored;
    }
}
