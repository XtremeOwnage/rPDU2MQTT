using System.Globalization;
using rPDU2MQTT.Core.Status;
using rPDU2MQTT.Models.Config;

namespace rPDU2MQTT.Core.Flow;

/// <summary>Status cards for circuits at or over the configured share of their rating.</summary>
public static class CircuitAlerts
{
    public static IReadOnlyList<ComponentStatus> Check(EnergyFlowConfig? flow, IFlowValueSource? live)
    {
        if (flow?.CircuitAlerts is not { Enabled: true } settings || live is null) return [];
        var found = new List<ComponentStatus>();
        foreach (var (circuit, rating) in CircuitRating.Rated(flow))
        {
            var amps = live.TryGetValue(circuit.Id, FlowLegs.Current, out var own) ? own : PanelMap.Power(circuit.Chain, live, FlowLegs.Current);
            if (amps is not { } a || !double.IsFinite(a)) continue;
            var percent = Math.Abs(a) / rating.Amps * 100;
            if (percent < settings.Percent) continue;
            var over = percent >= 100;
            var panel = string.IsNullOrWhiteSpace(circuit.Chain.Panel.Name) ? circuit.Chain.Panel.Id : circuit.Chain.Panel.Name;
            var node = flow.Nodes.FirstOrDefault(n => string.Equals(n.Id, circuit.Id, StringComparison.OrdinalIgnoreCase))?.Label;
            var title = string.IsNullOrWhiteSpace(circuit.Chain.Breaker.Description) && !string.IsNullOrWhiteSpace(node) ? node : circuit.Label;
            found.Add(new($"circuit:{circuit.Id}", title, over ? StatusLevel.Bad : StatusLevel.Warn, over ? "Overloaded" : "High load",
                string.Create(CultureInfo.InvariantCulture, $"{Math.Abs(a):0.#} A of {rating.Amps:0.#} A ({percent:0}%), {panel} {circuit.Chain.Breaker.Number}"),
                null, AgeStyle.None, 0, 5));
        }
        return found;
    }
}
