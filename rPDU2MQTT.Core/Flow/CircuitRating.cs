using System.Text.RegularExpressions;
using rPDU2MQTT.Models.Config;

namespace rPDU2MQTT.Core.Flow;

/// <summary>The most a circuit may carry, in amps: the lower of its breaker and its wire.</summary>
public sealed record CircuitRating(string Node, double Amps, int? Breaker, int? Wire)
{
    private static readonly StringComparer Ids = StringComparer.OrdinalIgnoreCase;

    // NEC Table 310.16, with 14, 12 and 10 AWG held to 240.4(D).
    private static readonly Dictionary<string, (int? Cu60, int? Cu75, int? Al60, int? Al75)> Ampacity = new()
    {
        ["14"] = (15, 15, null, null), ["12"] = (20, 20, 15, 15), ["10"] = (30, 30, 25, 25),
        ["8"] = (40, 50, 35, 40), ["6"] = (55, 65, 40, 50), ["4"] = (70, 85, 55, 65), ["3"] = (85, 100, 65, 75),
        ["2"] = (95, 115, 75, 90), ["1"] = (110, 130, 85, 100),
        ["1/0"] = (125, 150, 100, 120), ["2/0"] = (145, 175, 115, 135), ["3/0"] = (165, 200, 130, 155), ["4/0"] = (195, 230, 150, 180),
        ["250"] = (215, 255, 170, 205), ["300"] = (240, 285, 195, 230), ["350"] = (260, 310, 210, 250), ["400"] = (280, 335, 225, 270),
        ["500"] = (320, 380, 260, 310), ["600"] = (350, 420, 285, 340), ["750"] = (400, 475, 320, 385),
    };

    private static readonly Regex Size = new(@"^\s*#?\s*(?<size>[1-4]/0|\d+)(?![\d.,])(?!\s*mm)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly Regex Type60 = new(@"\b(NM|NMC|UF|TW)(-B)?\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly Regex Type75 = new(@"\b(THW|THWN|THHW|THHN|XHH|XHHW|RHW|RHH|USE|SER|SEU)(-2)?\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    /// <summary>What a wire carries by its printed size, or null when the size is not known.</summary>
    public static int? WireAmps(string? gauge, string? conductor = null)
    {
        if (string.IsNullOrWhiteSpace(gauge) || Size.Match(gauge) is not { Success: true } m) return null;
        var size = m.Groups["size"].Value;
        if (!Ampacity.TryGetValue(size, out var a)) return null;
        // 60 °C up to 1 AWG unless the type is rated higher (110.14(C)).
        var hot = !Type60.IsMatch(gauge) && (Type75.IsMatch(gauge) || size.Contains('/') || int.Parse(size) >= 250);
        return string.Equals(conductor?.Trim(), "aluminium", StringComparison.OrdinalIgnoreCase)
            ? (hot ? a.Al75 : a.Al60)
            : (hot ? a.Cu75 : a.Cu60);
    }

    /// <summary>The rating of each circuit with a breaker size or a known wire size.</summary>
    /// <param name="known">Every node id on the graph.</param>
    public static IReadOnlyList<CircuitRating> For(EnergyFlowConfig? flow, IEnumerable<string>? known = null)
    {
        return [.. Rated(flow, known).Select(r => r.Rating)];
    }

    internal static IEnumerable<(BreakerNode Circuit, CircuitRating Rating)> Rated(EnergyFlowConfig? flow, IEnumerable<string>? known = null)
    {
        var folded = BreakerLegs.Fold(flow ?? new EnergyFlowConfig(), out _);
        var ids = PanelNodes.NodeIds(folded);
        ids.UnionWith(known ?? []);
        // A node standing for several breakers has no single rating.
        foreach (var at in PanelNodes.For(folded, ids).GroupBy(b => b.Id, Ids).Where(g => g.Count() == 1).Select(g => g.Single()))
        {
            var b = at.Chain.Breaker;
            int? breaker = b.Amps is > 0 ? b.Amps : null, wire = WireAmps(b.Gauge, b.Conductor);
            if ((breaker ?? wire) is { } amps) yield return (at, new(at.Id, Math.Min(amps, wire ?? amps), breaker, wire));
        }
    }
}
