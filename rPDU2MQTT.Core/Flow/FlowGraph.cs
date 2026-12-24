namespace rPDU2MQTT.Core.Flow;

/// <summary>
/// How a <see cref="FlowNode"/> came by its value.
/// </summary>
public static class FlowDerivation
{
    /// <summary>The node reports this value itself — a live source, a static value, an outlet measurement.</summary>
    public const string Measured = "measured";
    /// <summary>Aggregated from links that are themselves known: a PDU's outlets, a panel's circuits.</summary>
    public const string Summed = "summed";
    /// <summary>Back-filled by conservation: the only unmeasured path into a node whose demand is known.</summary>
    public const string Inferred = "inferred";
    /// <summary>Nothing measures it and nothing determines it. <c>Value</c> is null.</summary>
    public const string Unknown = "unknown";
}

/// <summary>A node in an energy/power flow graph (a PDU, an outlet, a circuit, …).</summary>
/// <param name="Id">Stable unique id (used to wire links).</param>
/// <param name="Label">Human-readable display name.</param>
/// <param name="Kind">Node kind: <c>pdu</c>, <c>outlet</c>, <c>circuit</c>, <c>total</c>, … (for styling/grouping).</param>
/// <param name="Value">
/// The node's power/energy for this graph's metric, or <see langword="null"/> when it is <b>unknown</b>.
/// </param>
/// <param name="Imbalance">
/// How far this node's flows exceed what it claims. For an unmeasured node that is <c>outflow - inflow</c>;
/// for a measured one it is how far its throughput exceeds its own reading. <see langword="null"/> when they
/// reconcile, or when there is not enough determined on both sides to compare.
/// </param>
/// <param name="Derivation">How this node's value was arrived at — see <see cref="FlowDerivation"/>.</param>
/// <param name="Throughput">
/// What passes through the node, when that is more than its own reading covers. <see langword="null"/> when
/// the reading covers it, the node is not measured, or there is not enough on both sides to tell.
/// </param>
/// <param name="Unreported">The node has its own source for this metric and it is not reporting, so its children's sum is not a stand-in for it.</param>
public sealed record FlowNode(
    string Id, string Label, string Kind, double? Value = null, double? Imbalance = null,
    string Derivation = FlowDerivation.Unknown, IReadOnlyList<string>? Tags = null, double? Throughput = null,
    bool Unreported = false, string? Within = null)
{
    /// <summary>The node that already counts this one — a group holding it, or a node above it — so a total
    /// by kind adds it once. Null when nothing else here holds it.</summary>
    public string? Within { get; init; } = Within;

    /// <summary>The headline total this node counts toward — <c>solar</c>, <c>grid</c>, <c>battery</c> or
    /// <c>home</c> — or null. See <see cref="EnergyBalance"/>; a page sums by this, never by kind.</summary>
    public string? Balance { get; init; }

    /// <summary>The operator's notes on this node, from its config. Null when it has none.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string? Description { get; init; }

    /// <summary>Summed from its reporting feeders while at least one is not reporting.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingDefault)]
    public bool Partial { get; init; }

    /// <summary>How the nodes feeding this DC node are wired: <c>series</c>, <c>parallel</c>, or null.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string? InputWiring { get; init; }

    /// <summary>In the current view, the node's L1 and L2 amps. Null outside it.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public double?[]? Legs { get; init; }

    /// <summary>A node the builder invented: a return lane (<c>…#in</c>) or unmetered remainder (<c>…#unmeasured</c>).</summary>
    public bool Synthetic => Id.Contains('#');

    /// <summary>A bidirectional node's return lane: battery charge, grid export.</summary>
    public bool ReturnLane => Id.EndsWith(FlowMetricKey.InSuffix, StringComparison.Ordinal);
}

/// <summary>A weighted link between two <see cref="FlowNode"/>s (energy flows Source → Target).</summary>
/// <param name="Known">
/// Is <paramref name="Value"/> derived from measurements? False means the link exists but nothing determines
/// how much flows along it; it carries 0 and must be presented as "no data", never as zero flow.
/// </param>
public sealed record FlowLink(string Source, string Target, double Value, bool Known = true)
{
    /// <summary>The target's reading beyond what a partial source accounts for.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingDefault)]
    public bool Unaccounted { get; init; }
}

/// <summary>
/// A directed, weighted flow graph (nodes + links) suitable for a Sankey diagram. Today it is derived
/// automatically from a PDU snapshot (PDU → outlets, weighted by a measurement); user-defined / cross-
/// source links (#129) can later be merged into the same shape.
/// </summary>
/// <param name="Metric">The measurement the link values represent (e.g. <c>realpower</c>).</param>
/// <param name="Units">The units of the link values (e.g. <c>W</c>).</param>
public sealed record FlowGraph(
    IReadOnlyList<FlowNode> Nodes,
    IReadOnlyList<FlowLink> Links,
    string Metric,
    string Units)
{
    /// <summary>Every edge the topology has, drawn or not: a link carrying nothing right now is still a feed.</summary>
    [System.Text.Json.Serialization.JsonIgnore]
    public IReadOnlyList<FlowLink> Edges { get; init; } = [];

    /// <summary>The nodes valued as their parent's untracked slice, made by hand or asked for by the parent.</summary>
    [System.Text.Json.Serialization.JsonIgnore]
    public IReadOnlySet<string> Untracked { get; init; } = new HashSet<string>();

    /// <summary>In a per-leg current graph, the DC nodes (PV, batteries and what feeds them).</summary>
    [System.Text.Json.Serialization.JsonIgnore]
    public IReadOnlySet<string> Dc { get; init; } = new HashSet<string>();
}
