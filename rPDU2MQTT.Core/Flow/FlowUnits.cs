namespace rPDU2MQTT.Core.Flow;

/// <summary>Canonical unit, unit conversion and additivity per metric.</summary>
public static class FlowUnits
{
    // metric -> canonical unit, factors to it, and whether it sums up the tree.
    private static readonly Dictionary<string, (string Canonical, Dictionary<string, double> Factors, bool Additive)> Table =
        new(StringComparer.OrdinalIgnoreCase)
        {
            // --- Extensive: quantities that flow, and therefore sum from the leaves upward. ---
            ["realpower"] = ("W", new(StringComparer.OrdinalIgnoreCase) { ["W"] = 1, ["kW"] = 1_000, ["MW"] = 1_000_000 }, true),
            ["apparentpower"] = ("VA", new(StringComparer.OrdinalIgnoreCase) { ["VA"] = 1, ["kVA"] = 1_000 }, true),
            ["energy"] = ("kWh", new(StringComparer.OrdinalIgnoreCase) { ["kWh"] = 1, ["Wh"] = 0.001, ["MWh"] = 1_000 }, true),
            // Energy since the current period began.
            [EnergyPeriod.Metric] = ("kWh", new(StringComparer.OrdinalIgnoreCase) { ["kWh"] = 1, ["Wh"] = 0.001, ["MWh"] = 1_000 }, true),
            ["current"] = ("A", new(StringComparer.OrdinalIgnoreCase) { ["A"] = 1, ["mA"] = 0.001 }, true),
            [FlowLegs.CurrentL1] = ("A", new(StringComparer.OrdinalIgnoreCase) { ["A"] = 1, ["mA"] = 0.001 }, true),
            [FlowLegs.CurrentL2] = ("A", new(StringComparer.OrdinalIgnoreCase) { ["A"] = 1, ["mA"] = 0.001 }, true),
            // --- Intensive: a condition at a point, not a quantity that flows. Never summed. ---
            ["voltage"] = ("V", new(StringComparer.OrdinalIgnoreCase) { ["mV"] = 0.001, ["V"] = 1, ["kV"] = 1_000 }, false),
            ["frequency"] = ("Hz", new(StringComparer.OrdinalIgnoreCase) { ["Hz"] = 1 }, false),
            ["powerfactor"] = ("", new(StringComparer.OrdinalIgnoreCase) { [""] = 1 }, false),
            ["soc"] = ("%", new(StringComparer.OrdinalIgnoreCase) { ["%"] = 1, ["fraction"] = 100 }, false),
            ["percent"] = ("%", new(StringComparer.OrdinalIgnoreCase) { ["%"] = 1, ["fraction"] = 100 }, false),
            // Fahrenheit is an offset, not a factor: bind °C or K.
            ["temperature"] = ("°C", new(StringComparer.OrdinalIgnoreCase) { ["°C"] = 1, ["C"] = 1, ["K"] = 1 }, false),
        };

    /// <summary>Every metric this build understands.</summary>
    public static readonly string[] Metrics = Table.Keys.ToArray();

    /// <summary>Metrics a source may bind: all but the derived daily energy.</summary>
    public static readonly string[] Bindable =
        [.. Metrics.Where(m => !string.Equals(m, EnergyPeriod.Metric, StringComparison.OrdinalIgnoreCase))];

    /// <summary>The unit the flow/exports express <paramref name="metric"/> in (blank for the unitless power factor).</summary>
    public static string Canonical(string metric) => Table.TryGetValue(metric, out var t) ? t.Canonical : "";

    /// <summary><c>instant</c>, <c>period</c> (re-bases each period) or <c>lifetime</c> (never re-bases).</summary>
    public static string Epoch(string metric)
        => string.Equals(metric, EnergyPeriod.Metric, StringComparison.OrdinalIgnoreCase) ? "period"
         : string.Equals(Canonical(metric), "kWh", StringComparison.Ordinal) ? "lifetime"
         : "instant";

    /// <summary>The input units offered for <paramref name="metric"/>, canonical first-or-natural order.</summary>
    public static IReadOnlyList<string> UnitsFor(string metric)
        => Table.TryGetValue(metric, out var t) ? t.Factors.Keys.ToList() : Array.Empty<string>();

    /// <summary>Whether the metric sums up the tree. Unknown metrics are treated as additive.</summary>
    public static bool IsAdditive(string metric) => !Table.TryGetValue(metric, out var t) || t.Additive;

    /// <summary>
    /// Factor to multiply a reading in <paramref name="unit"/> by to express it in <paramref name="metric"/>'s
    /// canonical unit. A blank/unknown unit is treated as already canonical (factor 1), so a binding with no
    /// declared unit behaves exactly as before this existed.
    /// </summary>
    public static double ToCanonicalFactor(string metric, string? unit)
    {
        if (string.IsNullOrWhiteSpace(unit)) return 1;
        return Table.TryGetValue(metric, out var t) && t.Factors.TryGetValue(unit.Trim(), out var f) ? f : 1;
    }
}
