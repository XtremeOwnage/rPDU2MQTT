using rPDU2MQTT.Models.Config;

namespace rPDU2MQTT.Core.Flow;

/// <summary>Split-phase legs: which leg a breaker pole sits on, and the per-leg current metrics.</summary>
public static class FlowLegs
{
    public const string Current = "current";
    public const string CurrentL1 = "current_l1";
    public const string CurrentL2 = "current_l2";

    /// <summary>Bit for each leg; a node on both legs carries <see cref="Both"/>.</summary>
    public const int None = 0, L1 = 1, L2 = 2, Both = 3;

    /// <summary>The leg a per-leg current metric is for, or null for any other metric.</summary>
    public static int? LegOf(string? metric)
        => string.Equals(metric, CurrentL1, StringComparison.OrdinalIgnoreCase) ? 1
         : string.Equals(metric, CurrentL2, StringComparison.OrdinalIgnoreCase) ? 2
         : null;

    /// <summary>The quantity a metric measures: <c>current</c> for a per-leg current, else the metric itself.</summary>
    public static string Base(string? metric) => LegOf(metric) is null ? metric ?? "" : Current;

    public static int Bit(int leg) => leg == 2 ? L2 : L1;

    /// <summary>Bus leg of a slot: rows alternate L1, L2 down the panel, both columns of a row on the same leg.</summary>
    public static int BusLeg(int slot) => PanelConfig.RowOf(Math.Max(1, slot)) % 2 == 1 ? 1 : 2;

    /// <summary>The slot pole <paramref name="pole"/> (1-based) of a breaker occupies.</summary>
    public static int PoleSlot(BreakerConfig breaker, int pole) => breaker.Slot + 2 * (pole - 1);

    /// <summary>The legs a breaker's poles sit on.</summary>
    public static int MaskOf(BreakerConfig breaker)
    {
        var mask = None;
        for (var pole = 1; pole <= Math.Max(1, breaker.Poles); pole++)
            mask |= Bit(BusLeg(PoleSlot(breaker, pole)));
        return mask;
    }

    /// <summary>The larger of a node's per-leg current readings, or null when it has neither.</summary>
    public static double? LargerLeg(IFlowValueSource live, string nodeId)
    {
        double? amps = null;
        if (live.TryGetValue(nodeId, CurrentL1, out var l1)) amps = Math.Max(0, l1);
        if (live.TryGetValue(nodeId, CurrentL2, out var l2)) amps = Math.Max(amps ?? 0, l2);
        return amps;
    }

    /// <summary>Whether the config says anything about legs: a panel with breakers, or a per-leg source.</summary>
    public static bool Aware(EnergyFlowConfig? flow)
        => flow is not null && (flow.Panels.Any(p => p.Breakers.Count > 0) || flow.Nodes.Any(n => BoundMask(n) != None));

    /// <summary>The legs a node's own sources measure.</summary>
    public static int BoundMask(EnergyFlowNode node)
    {
        var mask = None;
        foreach (var s in node.AllSources())
            mask |= LegOf(s.Metric) is { } leg ? Bit(leg) : None;
        return mask;
    }
}
