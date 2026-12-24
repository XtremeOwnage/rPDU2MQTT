using rPDU2MQTT.Models.Config;

namespace rPDU2MQTT.Core.Flow;

/// <summary>How the nodes feeding a node are wired.</summary>
public static class InputWiring
{
    public const string Series = "series";
    public const string Parallel = "parallel";

    /// <summary>Marks a string in configs from before <see cref="EnergyFlowNode.InputWiring"/>.</summary>
    private const string LegacySeriesTag = "pv-string";

    public static string? Of(EnergyFlowNode node) => node.InputWiring?.Trim().ToLowerInvariant() switch
    {
        Series => Series,
        Parallel => Parallel,
        _ => node.Tags.Contains(LegacySeriesTag, StringComparer.OrdinalIgnoreCase) ? Series : null,
    };

    private static readonly HashSet<string> AcKinds = new(StringComparer.OrdinalIgnoreCase) { "inverter", "grid", "panel", "breaker", "pdu", "outlet", "load" };

    /// <summary>The nodes on the DC side: PV and batteries, what feeds them, and plain nodes they alone feed.</summary>
    public static HashSet<string> DcSide(IReadOnlyDictionary<string, string> kinds, IReadOnlyDictionary<string, List<string>> feeders)
    {
        var dc = new HashSet<string>(kinds.Where(k => k.Value is "solar" or "battery").Select(k => k.Key), StringComparer.OrdinalIgnoreCase);
        bool Ac(string id) => kinds.TryGetValue(id, out var k) && AcKinds.Contains(k);
        for (var size = -1; size != dc.Count;)
        {
            size = dc.Count;
            foreach (var (id, from) in feeders)
            {
                if (dc.Contains(id)) dc.UnionWith(from.Where(f => !Ac(f)));
                else if (!Ac(id) && from.Count > 0 && from.All(dc.Contains)) dc.Add(id);
            }
        }
        return dc;
    }

    /// <summary>The value of a node from the readings of its inputs, or null when the metric does not combine.</summary>
    public static double? Combine(string? wiring, string metric, IReadOnlyCollection<double> inputs)
    {
        if (inputs.Count == 0) return null;
        if (Shared(wiring, metric)) return inputs.Max();
        if (wiring == Series && Is(metric, "voltage")) return inputs.Sum();
        return FlowUnits.IsAdditive(metric) ? inputs.Sum() : null;
    }

    /// <summary>Whether every input carries the same value of this metric.</summary>
    public static bool Shared(string? wiring, string metric) =>
        (wiring == Series && Is(metric, "current")) || (wiring == Parallel && Is(metric, "voltage"));

    private static bool Is(string metric, string name) => string.Equals(metric, name, StringComparison.OrdinalIgnoreCase);
}
