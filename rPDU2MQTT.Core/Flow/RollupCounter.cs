namespace rPDU2MQTT.Core.Flow;

/// <summary>One reading a roll-up is the sum of.</summary>
/// <param name="Leaving">Subtracted from the roll-up rather than added.</param>
public sealed record EnergyPart(string Id, double Value, bool Leaving = false);

/// <summary>How much each roll-up's parts rose since the last pass. A part's reset or absence adds nothing.</summary>
public sealed class RollupCounter
{
    private readonly Dictionary<string, Dictionary<string, EnergyState>> held = new(StringComparer.Ordinal);

    public double Advance(string key, IReadOnlyList<EnergyPart> parts)
    {
        if (!held.TryGetValue(key, out var states)) held[key] = states = new(StringComparer.OrdinalIgnoreCase);
        double net = 0;
        foreach (var part in parts)
        {
            var before = states.TryGetValue(part.Id, out var s) ? s : EnergyState.Empty;
            var after = states[part.Id] = EnergyIntegrator.Observe(before, part.Value, DateTime.UtcNow);
            net += part.Leaving ? before.KWh - after.KWh : after.KWh - before.KWh;
        }
        return net;
    }

    /// <summary>The readings a node's value is the sum of, or null when they do not account for it.</summary>
    public static IReadOnlyList<EnergyPart>? PartsOf(FlowGraph graph, string id)
    {
        var nodes = new Dictionary<string, FlowNode>(StringComparer.OrdinalIgnoreCase);
        foreach (var n in graph.Nodes) nodes[n.Id] = n;
        if (nodes.GetValueOrDefault(id) is not { Value: { } value } node) return null;
        if (node.Derivation == FlowDerivation.Measured) return [new(node.Id, value)];

        if (value == 0) return [];
        return Side(l => l.Target, l => l.Source) ?? Side(l => l.Source, l => l.Target);

        IReadOnlyList<EnergyPart>? Side(Func<FlowLink, string> near, Func<FlowLink, string> far)
        {
            var links = graph.Edges.Where(l => l.Known && l.Value > 0 && Same(near(l), id)).ToList();
            if (links.Count == 0 || !Close(links.Sum(l => l.Value), value)) return null;
            // An inferred far end is a difference of counters; one feeding or fed by others is only partly this node's.
            if (links.Any(l => nodes.GetValueOrDefault(far(l)) is not { Value: { } v, Derivation: not FlowDerivation.Inferred } || !Close(v, l.Value))) return null;
            return [.. links.Select(l => new EnergyPart(far(l), l.Value))];
        }
    }

    /// <summary>The members a group's value is the sum of.</summary>
    public static IReadOnlyList<EnergyPart> PartsOf(FlowGraph graph, Models.Config.EnergyFlowGroup group)
        => [.. group.Members.Select(m => FlowExport.TryNodeValue(graph, m, out var v) ? new EnergyPart(m, v) : null).OfType<EnergyPart>()];

    private static bool Same(string a, string b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
    private static bool Close(double a, double b) => Math.Abs(a - b) <= 1e-6 * Math.Max(1, Math.Abs(b));
}
