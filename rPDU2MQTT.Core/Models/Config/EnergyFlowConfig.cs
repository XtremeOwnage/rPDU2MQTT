using System.ComponentModel;
using System.Text.Json.Serialization;
using YamlDotNet.Serialization;

namespace rPDU2MQTT.Models.Config;

/// <summary>
/// User-defined energy-flow hierarchy (#129). Lets you place the auto-derived PDU/outlet nodes (and
/// future producers) under custom upstream nodes — breakers, transfer-switch outputs, a "Total" root —
/// so the flow/Sankey shows the whole path (outlet → PDU → breaker → transfer switch → total). Optional;
/// when empty, only the auto-derived PDU → outlet flow is shown.
/// </summary>
public class EnergyFlowConfig
{
    /// <summary>Deriving energy (kWh) from the power readings already being collected.</summary>
    [Description("Accumulate energy (kWh) from the power readings, for nodes that report power but not energy.")]
    public EnergyAggregationConfig Aggregation { get; set; } = new();

    /// <summary>
    /// Custom upstream nodes that aren't auto-derived from a PDU (e.g. a breaker, a transfer-switch
    /// output, the grid "Total"). Auto nodes use ids like <c>pdu:&lt;name&gt;</c> / <c>outlet:&lt;pdu&gt;:&lt;n&gt;</c>.
    /// </summary>
    [Description("Custom upstream flow nodes (breakers, transfer-switch outputs, Total, ...), keyed by a stable id.")]
    public List<EnergyFlowNode> Nodes { get; set; } = new();

    /// <summary>
    /// Directed energy-flow links — each entry means energy flows <c>From</c> → <c>To</c>. A node may be
    /// the <c>To</c> of several links (multiple feeders, e.g. a transfer switch fed by grid + generator +
    /// inverter), and a producer is just a link pointing into the thing it powers (solar → inverter).
    /// Endpoints may be custom node ids or auto ids (<c>pdu:…</c> / <c>outlet:…</c>).
    /// </summary>
    [Description("Directed energy-flow links (From feeds To). Allows multiple feeders per node and producer inputs.")]
    public List<EnergyFlowLink> Links { get; set; } = new();

    /// <summary>
    /// Named groups of nodes shown as a single collapsible node on the flow graphs (e.g. three MPPTs shown
    /// as one "Incoming PV"). Purely presentational for the members — they keep their own links and their own
    /// exports — but the group itself has a rolled-up total (the sum of its members) that is exported like any
    /// other tier when <see cref="MqttExport"/> is on. Collapse/expand is a per-viewer UI state; this only
    /// defines which nodes belong together.
    /// </summary>
    /// <summary>
    /// Tags for nodes that have no configuration of their own — the PDUs and outlets the bridge derives
    /// from what it polls.
    ///
    /// <para>
    /// A custom node carries its own <c>Tags</c>, but an outlet has no entry to put them on: there are
    /// hundreds of them and they appear because the PDU reports them. A rule matches by node id, so one
    /// line tags a whole PDU and everything under it (<c>outlet:rack_pdu_1:*</c>) and another tags a single
    /// outlet — without inventing an inheritance nobody can see. Tags never change a reading; they change
    /// what a view shows and what the exports are allowed to carry.
    /// </para>
    /// </summary>
    [Description("Tags for derived nodes (PDUs and outlets), which have no entry of their own to carry them. Matched by node id with '*' as a wildcard, e.g. 'outlet:rack_pdu_1:*'.")]
    public List<AutoTagRule> AutoTags { get; set; } = new();

    /// <summary>
    /// Tags declared up front, with what each one is for. Optional: a tag typed onto a node still works and
    /// still appears everywhere tags are listed. Declaring one lets it exist before anything carries it —
    /// so a filter can be set up ahead of the nodes it will select — and gives it a description, which is
    /// the only place the intent behind "local-only" can be written down rather than remembered.
    /// </summary>
    [Description("Tags declared up front, each with what it is for. Optional — a tag typed onto a node works without being declared. Declaring one lets it exist before anything carries it, and gives it a description.")]
    public List<TagDefinition> Tags { get; set; } = new();

    [Description("Named groups of nodes shown as one collapsible node on the flow graphs (e.g. three MPPTs as one 'Incoming PV'). Members keep their own links/exports; the group also exports its summed total.")]
    public List<EnergyFlowGroup> Groups { get; set; } = new();

    /// <summary>
    /// Which nodes are the site's solar, grid, battery and home figures. Separate from <see cref="EnergyFlowNode.Kind"/>
    /// because what a node is and what it counts toward are different questions: an inverter's reading is
    /// the house load, and the MPPT strings a PV total is made of are solar but must not be added to it.
    /// Empty keeps the older rule — every node of the kind, once.
    /// </summary>
    [Description("Which nodes make up the site's Solar, Grid, Battery and Home totals on the energy pages, Trends and the Home Assistant Energy Dashboard. Each list is summed. Leave every list empty to total nodes by their kind instead.")]
    public EnergyBalanceConfig Balance { get; set; } = new();

    /// <summary>
    /// Electrical panels and the breakers in their slots (#452) — the panel directory that otherwise lives on
    /// paper. Which channel a breaker is measured by is mapped separately (#454).
    /// </summary>
    [Description("Electrical panels and the breakers in their slots: breaker number, rating, wire label and what each one feeds, including the circuits nobody has identified yet.")]
    public List<PanelConfig> Panels { get; set; } = new();

    /// <summary>
    /// The CT clamps on the panels' wires and the monitor channel each is plugged into (#454), so a breaker's
    /// power comes from the channel measuring it.
    /// </summary>
    [Description("CT clamps: which breaker's wire each one is on, the monitor channel it is plugged into, its rating, and whether it is on backwards.")]
    public List<CtClampConfig> Clamps { get; set; } = new();

    /// <summary>Legacy; migrated by LegacyLocations.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [JsonPropertyName("Sites")]
    [YamlMember(Alias = "Sites")]
    public object? LegacySites { get; set; }

    /// <summary>Legacy; migrated by LegacyLocations.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [JsonPropertyName("Placements")]
    [YamlMember(Alias = "Placements")]
    public object? LegacyPlacements { get; set; }

    /// <summary>Legacy; migrated by LegacyLocations.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [JsonPropertyName("Runs")]
    [YamlMember(Alias = "Runs")]
    public object? LegacyRuns { get; set; }

    /// <summary>Legacy; migrated by LegacyLocations.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [JsonPropertyName("AutoLocations")]
    [YamlMember(Alias = "AutoLocations")]
    public object? LegacyAutoLocations { get; set; }

    /// <summary>
    /// Legacy single-feeder map (child id → parent id), superseded by <see cref="Links"/>. Still honored on
    /// load (each entry behaves like a link parent → child) so older configs keep working.
    /// </summary>
    [Description("Legacy single-feeder map (child id -> parent id). Prefer Links; still honored for back-compat.")]
    public Dictionary<string, string> Parents { get; set; } = new();

    /// <summary>
    /// Back-fill a node's value from what it feeds, when the topology leaves exactly one path for that load
    /// to have arrived by.
    ///
    /// <para>
    /// Sound arithmetic — the load really is being drawn and it really did come from somewhere — but it is a
    /// statement about a hierarchy someone drew, not a measurement, and it is only as true as that hierarchy.
    /// So it is a switch you can see and turn off, not something the code quietly does on your behalf, and
    /// anything it produces is labelled <c>inferred</c> everywhere it is shown.
    /// </para>
    /// <para>
    /// Turning it off does not fabricate the other way: a node it would have filled in simply reads "no data"
    /// and its links draw as unknown, which is the honest rendering of a hierarchy nobody is metering.
    /// </para>
    /// </summary>
    [DefaultValue(true)]
    [Description("Work out an unmeasured node's value from what it feeds, when exactly one path could have supplied it. Sound arithmetic, but it describes the hierarchy you drew rather than anything measured — so results are always labelled 'inferred'. Turn it off to show 'no data' instead.")]
    public bool InferFromConservation { get; set; } = true;

    /// <summary>Publish each hierarchy tier's rolled-up value to MQTT every poll (#164).</summary>
    [DefaultValue(false)]
    [Description("Publish each energy-hierarchy tier's rolled-up value to MQTT every poll.")]
    public bool MqttExport { get; set; }

    /// <summary>Which nodes the MQTT export (and the Home Assistant discovery built from it) receives (#342).</summary>
    [Description("Limit the MQTT export to nodes with particular tags. Empty exports every node. Filtering changes only what is sent — never a value, and never any other destination.")]
    public NodeTagFilter MqttExportTags { get; set; } = new();

    /// <summary>Template for the per-node MQTT topic. Placeholders: {parent} {id} {label} {kind} {metric} {units}.</summary>
    [DefaultValue("{parent}/energyflow/{id}")]
    [Description("Template for each tier's MQTT topic. Placeholders: {parent} (MQTT parent topic), {id}, {label}, {kind}, {metric}, {units}. e.g. '{parent}/energyflow/{id}'.")]
    [TemplateVariables("parent", "id", "label", "kind", "metric", "units")]
    public string MqttTopicTemplate { get; set; } = "{parent}/energyflow/{id}";

    internal EnergyFlowConfig Copy() => (EnergyFlowConfig)MemberwiseClone();
}

/// <summary>
/// A named group of flow nodes, shown as one collapsible node on the graphs and exported as their sum
/// (#groups). The members are unchanged — they keep their links and export individually; the group is an
/// overlay plus a rolled-up total.
/// </summary>
/// <summary>The nodes each headline total is made of (see <see cref="EnergyFlowConfig.Balance"/>).</summary>
public class EnergyBalanceConfig
{
    [Description("Nodes whose output is solar production — a PV total, never the strings it is made of.")]
    public List<string> Solar { get; set; } = new();

    [Description("Nodes metering the grid connection: import out, export in.")]
    public List<string> Grid { get; set; } = new();

    [Description("Nodes metering battery banks: discharge out, charge in.")]
    public List<string> Battery { get; set; } = new();

    [Description("Nodes whose reading is what the home used — an inverter's load output, a whole-house meter. Empty works it out from the other three.")]
    public List<string> Home { get; set; } = new();
}

/// <summary>A tag the configuration declares, and what it is for.</summary>
public class TagDefinition
{
    [Description("The tag itself, as it is written on a node, a rule or a destination filter.")]
    public string Name { get; set; } = "";

    [Description("What this tag is for, in your own words. Shown wherever the tag is listed.")]
    public string Description { get; set; } = "";
}

/// <summary>Tags applied to every derived node whose id matches a pattern.</summary>
public class AutoTagRule
{
    [Description("Node id to match, with '*' matching any run of characters. e.g. 'outlet:rack_pdu_1:*' for every outlet on that PDU, 'pdu:*' for every PDU, or a single outlet's full id.")]
    public string Match { get; set; } = "";

    [Description("Tags to apply to every node the pattern matches. A tag never changes a reading — only what a view shows and what the exports may carry.")]
    public List<string> Tags { get; set; } = new();
}

public class EnergyFlowGroup
{
    [Description("Stable unique id for the group (used in the group's exported topic/metric).")]
    public string Id { get; set; } = "";

    [Description("Human-readable label shown on the flow diagram when the group is collapsed.")]
    public string Label { get; set; } = "";

    [DefaultValue("node")]
    [Description("What the group represents, for diagram styling: 'node', 'panel', 'breaker', 'inverter', 'battery', 'solar', 'grid', or 'load'.")]
    [AllowedValues("node", "panel", "breaker", "inverter", "battery", "solar", "grid", "load")]
    public string Kind { get; set; } = "node";

    [Description("The ids of the member nodes this group aggregates.")]
    public List<string> Members { get; set; } = new();

    [Description("Id of the group this group is nested in. It shows only while that group is expanded.")]
    public string? Parent { get; set; }

    [DefaultValue("replace")]
    [Description("How the group draws when expanded: 'replace' shows its members in place of the group node, 'parents' draws the members feeding the group node, 'children' draws the group node feeding its members.")]
    [AllowedValues("replace", "parents", "children")]
    public string Expand { get; set; } = "replace";

    [DefaultValue(false)]
    [Description("Expanding this group also expands every group nested in it.")]
    public bool ExpandChildren { get; set; }

    internal EnergyFlowGroup WithMembers(List<string> members)
    {
        var copy = (EnergyFlowGroup)MemberwiseClone();
        copy.Members = members;
        return copy;
    }
}

/// <summary>A directed energy-flow link: energy flows <see cref="From"/> → <see cref="To"/>.</summary>
public class EnergyFlowLink
{
    [Description("Source node id — energy flows out of here.")]
    public string From { get; set; } = "";

    [Description("Target node id — energy flows into here.")]
    public string To { get; set; } = "";
}

/// <summary>A custom flow node (see <see cref="EnergyFlowConfig.Nodes"/>).</summary>
public class EnergyFlowNode : IExtensible
{
    [Description("Stable unique id used to wire parents/children.")]
    public string Id { get; set; } = "";

    [Description("Human-readable label shown in the flow diagram.")]
    public string Label { get; set; } = "";

    [Description("Optional free-text notes about this node: what it is, where it is, anything worth knowing. Shown in the editor and on the diagrams' hover cards; never affects a reading.")]
    public string? Description { get; set; }

    /// <summary>
    /// What this node represents (#129). Purely descriptive today — it drives the diagram's styling and
    /// which fields/metrics the editor offers (a battery has storage but no frequency, etc.) — but leaves
    /// room for kind-specific behaviour (battery charge/discharge, inverter efficiency) later. <c>node</c>
    /// is the plain virtual node it has always been.
    /// </summary>
    [DefaultValue("node")]
    [Description("What this node represents: 'node' (generic), 'panel', 'breaker' (a circuit that feeds other nodes), 'inverter', 'battery', 'solar', 'grid', or 'load' (where power is used, so it feeds nothing). Drives styling and the fields the editor offers.")]
    [AllowedValues("node", "panel", "breaker", "inverter", "battery", "solar", "grid", "load")]
    public string Kind { get; set; } = "node";

    /// <summary>
    /// A directly-known value for this node, used when it has no children (a leaf) and no live
    /// <see cref="Sources"/> reading has arrived. A manual/known figure — e.g. an untracked load, or a
    /// panel you're modelling before its CT clamp is ingested. Ignored when the node aggregates children.
    /// </summary>
    [Description("Optional fixed value for a leaf node. Used only when no live source has reported for it.")]
    public double? Value { get; set; }

    /// <summary>
    /// Full-scale reading for this node's gauge — an array's peak output, an inverter's rating, a main
    /// breaker's size.
    ///
    /// <para>
    /// A gauge is a claim about proportion: it says "this much of what is possible". Only the operator knows
    /// what is possible, so there is no default and nothing is inferred. Without it the Energy Overview shows
    /// the plain reading, which is the honest rendering of a quantity whose ceiling nobody has stated.
    /// Guessing one from the highest value seen so far would make the needle mean something different every
    /// day and would quietly redefine "full" on the first spike.
    /// </para>
    /// </summary>
    [Description("Full-scale value for this node's gauge, in the metric's canonical unit (W for power). For example a PV array's peak output. Leave blank to show the plain reading instead — no ceiling is ever guessed.")]
    public double? Max { get; set; }

    /// <summary>
    /// Free-form labels for grouping nodes across the hierarchy (#342) — "upstairs", "critical", "rack-1".
    ///
    /// <para>
    /// Deliberately unvalidated and with no fixed vocabulary: the useful groupings cut across the wiring
    /// (everything on a UPS, everything in one room) and nobody can guess them in advance. A tag never
    /// affects a value or a roll-up; it only decides what a view shows.
    /// </para>
    /// </summary>
    [Description("Free-form tags for filtering the diagram and the energy views — e.g. 'critical', 'rack-1', 'upstairs'. A tag never changes a reading, only what a view shows.")]
    public List<string> Tags { get; set; } = new();

    /// <summary>Legacy; migrated by LegacyLocations.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [JsonPropertyName("Location")]
    [YamlMember(Alias = "Location")]
    public string? LegacyLocation { get; set; }

    [Description("The circuit this node is plugged into, as the panel id and breaker number: 'main_panel/B06'. A circuit then shows it among its metered devices and reports what is left unmetered.")]
    public string Circuit { get; set; } = "";

    [DefaultValue(false)]
    [Description("Left off the flow diagrams. Still listed and editable.")]
    public bool Hidden { get; set; }

    /// <summary>
    /// Show what this node measures beyond its children as a node of its own beneath it. Left blank, a panel,
    /// an inverter and the grid are switched on when the config is loaded, since unmetered load is the thing
    /// worth seeing there.
    /// </summary>
    [Description("Add an Untracked node beneath this one, for what it measures beyond its children. Left blank, it is turned on for panels, inverters and the grid when the config loads.")]
    public bool? CreateUntracked { get; set; }

    [Description("EmonCMS tag this node's feeds are filed under. Blank uses EmonCMS.Feeds.Tag. Placeholders: {node}, {label}, {kind}.")]
    [TemplateVariables("node", "label", "kind")]
    public string? EmonCmsTag { get; set; }

    [Description("EmonCMS tag this node's virtual feeds are filed under. Blank uses EmonCMS.Feeds.Virtual.Tag. Placeholders: {node}, {label}, {kind}.")]
    [TemplateVariables("node", "label", "kind")]
    public string? EmonCmsVirtualTag { get; set; }

    [ExtensionPoint(EntityKind.Node)]
    [Description("Settings plugins keep on this node, keyed by plugin id. Kept as they are while the plugin is not loaded.")]
    public Dictionary<string, object?>? Ext { get; set; }

    /// <summary>For <see cref="Kind"/> <c>battery</c>: usable storage capacity in kWh. Metadata for the
    /// diagram/state-of-charge display; does not affect the power roll-up.</summary>
    [Description("For a battery node: usable storage capacity in kWh (display metadata; optional).")]
    public double? StorageKwh { get; set; }

    /// <summary>
    /// How this node's value is decided when it has no direct measurement (#129). A live source or static
    /// <see cref="Value"/> always wins regardless — this only governs nodes the graph would otherwise have
    /// to infer:
    /// <list type="bullet">
    /// <item><c>auto</c> (default): aggregate children. As an upstream feeder it carries a node's unmet
    /// demand only when it is the <i>single</i> unmeasured path into that node, where conservation leaves no
    /// other answer. Several unmeasured feeders into one node is a genuine unknown, and none of them are
    /// given a value — splitting the load between them would state a figure nobody supplied.</item>
    /// <item><c>static</c>: a fixed leaf valued at <see cref="Value"/> (still superseded by a live source).
    /// This is the mode that gives the fixed value meaning; with no value set it contributes nothing.</item>
    /// <item><c>residual</c>: the designated "untracked" absorber on the <em>feeder</em> side — takes the
    /// demand a node still needs after every measured feeder has supplied its bit (e.g. house load not
    /// behind a PDU or CT clamp).</item>
    /// <item><c>untracked</c>: the mirror on the <em>child</em> side — placed under a parent that has a
    /// measured total (a bound source / fixed value), it shows the slice of that total the parent's tracked
    /// children don't account for (HA-style untracked consumption). Contributes nothing if the parent has no
    /// measured total.</item>
    /// <item><c>none</c>: never inferred — contributes nothing unless it has a real value/children, so an
    /// unmeasured source (e.g. Grid, when solar already covers the load) simply drops out instead of being
    /// assigned a fabricated figure.</item>
    /// </list>
    /// </summary>
    [DefaultValue("auto")]
    [Description("How to value this node when it has no direct measurement: 'auto' (aggregate children; carries unmet demand only when it is the single path into a node — never splits a load between several unmeasured feeders), 'static' (a fixed leaf at Value), 'residual' (the designated absorber of what its target still needs — this is how you say where unaccounted power comes from), 'untracked' (show a measured parent's unaccounted consumption), or 'none' (never inferred). A live source always wins.")]
    [AllowedValues("auto", "static", "residual", "untracked", "none")]
    public string Mode { get; set; } = "auto";

    [Description("For a DC node (PV, battery, MPPT): how the nodes feeding it are wired, 'series' (volts add, amps are shared) or 'parallel' (amps add, volts are shared). Watts and energy add either way. Used for the metrics this node has no reading of its own for.")]
    [AllowedValues("series", "parallel")]
    public string? InputWiring { get; set; }

    /// <summary>
    /// Live value bindings for this node (#205), one per metric — the seam <see cref="Value"/> always
    /// described. Each binds a metric (realpower, energy, …) to an external source; a fresh reading
    /// supersedes <see cref="Value"/>, and binding several metrics lets the same node drive the power, the
    /// energy roll-up, voltage, etc. Every binding carries a <see cref="EnergyFlowSource.Type"/> (only
    /// <c>mqtt</c> today) so more ingest kinds can be added without reshaping the model.
    /// </summary>
    [Description("Live value bindings for this node, one per metric. Each binds a metric to an external source (Type 'mqtt' today). Supersedes Value.")]
    public List<EnergyFlowSource> Sources { get; set; } = new();

    /// <summary>
    /// Legacy pre-<see cref="Sources"/> MQTT bindings (#205). Still honored on load so older configs keep
    /// working; the GUI migrates these into <see cref="Sources"/> (each was implicitly <c>Type: mqtt</c>).
    /// </summary>
    [Description("Deprecated: use Sources. Legacy MQTT bindings (implicitly Type 'mqtt'); still honored for back-compat.")]
    public List<EnergyFlowSource> Mqtt { get; set; } = new();

    /// <summary>Every effective binding — the new <see cref="Sources"/> plus any legacy <see cref="Mqtt"/>.</summary>
    public IEnumerable<EnergyFlowSource> AllSources() => Sources.Concat(Mqtt);
}

/// <summary>
/// Binds one external source to one metric of a flow node (#205). Built for producers that already publish
/// their data — Solar Assistant, CT clamps, an inverter bridge — so it joins the same hierarchy, roll-ups
/// and exports as the PDU outlets. <see cref="Type"/> selects the ingest; the transport-specific fields
/// (today just the MQTT ones) apply per type.
/// </summary>
public class EnergyFlowSource
{
    [DefaultValue("mqtt")]
    [Description("Where this value comes from: 'mqtt' (subscribe to a broker topic), 'modbus' (read a register from a Modbus TCP connection), 'emoncms' (read an EmonCMS feed's current value), 'homeassistant' (read an entity's state), or 'derived' (work it out from this node's other readings — current as power ÷ voltage, for a meter that reports watts and volts but no amps).")]
    [AllowedValues("mqtt", "modbus", "emoncms", "homeassistant", "derived")]
    public string Type { get; set; } = "mqtt";

    [DefaultValue("realpower")]
    [Description("Which measurement this source supplies. The power, energy and current of a node are rolled up through the hierarchy; the rest — voltage, frequency, power factor, state of charge, any other percentage, temperature — are read at the node and shown, never summed.")]
    [MetricChoices]
    public string Metric { get; set; } = "realpower";

    /// <summary>
    /// Which way energy flows for this source, so a bidirectional role (battery, grid) can bind both
    /// directions on the same node (#energy-rollup). Framed relative to the node itself:
    /// <list type="bullet">
    /// <item><c>out</c> (default): energy leaving this node toward the home — battery <em>discharge</em>,
    /// grid <em>import</em>, solar <em>production</em>. This is the supply direction and the only one older
    /// single-direction configs ever meant.</item>
    /// <item><c>in</c>: energy flowing back into this node from the home — battery <em>charge</em>,
    /// grid <em>export</em>.</item>
    /// </list>
    /// Home Assistant's Energy Dashboard uses exactly this split: a battery's <c>out</c> becomes
    /// <c>stat_energy_from</c> and its <c>in</c> becomes <c>stat_energy_to</c>; a grid's <c>out</c> is
    /// <c>flow_from</c> (consumption) and its <c>in</c> is <c>flow_to</c> (return).
    /// </summary>
    /// <summary>
    /// Whether this source's counter runs forever or restarts each period.
    ///
    /// <list type="bullet">
    /// <item><c>lifetime</c> (default): a cumulative counter that only rises — a PDU's firmware total, an
    /// inverter's all-time production. Its daily figure is derived by taking its rise since the period
    /// began.</item>
    /// <item><c>period</c>: a counter the device itself resets each day, so the reading <em>already is</em>
    /// the daily total and is used as-is.</item>
    /// </list>
    ///
    /// <para>
    /// It belongs to the topic, not the publisher: ESPHome's <c>energy_d</c> resets at midnight while its
    /// <c>total_energy</c> does not, and Solar Assistant's <c>total/…_energy</c> family is cumulative. A
    /// daily counter declared <c>lifetime</c> loses the day at every rollover, and its cumulative sensor is
    /// then withheld as a meter running backwards, leaving Home Assistant's energy sources with no statistic
    /// to read. A <c>lifetime</c> counter caught restarting is warned about once.
    /// </para>
    /// </summary>
    [DefaultValue("lifetime")]
    [Description("Whether this counter runs forever or restarts each day: 'lifetime' (default — a cumulative total whose rise is measured) or 'period' (the device resets it daily, so the reading already is today's total). Only meaningful for energy. Check the topic before choosing: a publisher can offer both kinds, and firmware changes which. A daily counter tagged 'lifetime' is read as a meter running backwards every midnight and stops being published; a lifetime counter tagged 'period' is republished every poll as if that whole total were today's.")]
    [AllowedValues("lifetime", "period")]
    public string Accumulation { get; set; } = "lifetime";

    [DefaultValue("out")]
    [Description("Which way energy flows for this source, relative to the node: 'out' (default — battery discharge, grid import, solar production), 'in' (battery charge, grid export), or 'split' — one signed value fanned into both directions, positive as out and the magnitude of negative as in (for a single ± power/current topic or register). Only meaningful for directional metrics (realpower, apparentpower, current, energy); ignored for voltage/frequency/powerfactor/soc.")]
    [AllowedValues("out", "in", "split")]
    public string Direction { get; set; } = "out";

    /// <summary>
    /// The unit the source publishes this value in (e.g. <c>kW</c>, <c>Wh</c>). The reading is converted to
    /// the metric's canonical unit (W, kWh, V, …) on ingest so every export stays consistent. Blank assumes
    /// the value is already canonical. See <see cref="rPDU2MQTT.Core.Flow.FlowUnits"/>.
    /// </summary>
    [Description("Unit the source publishes in (e.g. kW, Wh, mV). Converted to the metric's canonical unit (W, kWh, V, …) on ingest. Blank = already canonical.")]
    public string? Unit { get; set; }

    [Description("For Type 'mqtt': the topic carrying this value, e.g. 'solar_assistant/inverter_1/pv_power/state'. Subscribed on the configured broker.")]
    public string Topic { get; set; } = "";

    /// <summary>
    /// For JSON payloads: the field to read, dotted for nesting (<c>battery.power</c>). Blank treats the
    /// whole payload as the number, which is what Solar Assistant's <c>/state</c> topics publish.
    /// </summary>
    [Description("For JSON payloads, the field to read (dotted for nesting, e.g. 'battery.power'). Blank = the whole payload is the number.")]
    public string? JsonField { get; set; }

    [DefaultValue(1.0)]
    [Description("Multiplier applied to the received value — for unit conversion, e.g. 0.001 to turn W into kW, or -1 to flip a sign convention.")]
    public double Scale { get; set; } = 1.0;

    [DefaultValue(900)]
    [Range(0, 86400, ErrorMessage = "StaleAfterSeconds must be between 0 and 86400.")]
    [Description("Ignore the last value once it is this old, so a dead publisher stops silently propping up the flow. 0 disables the check (value never expires).")]
    public int StaleAfterSeconds { get; set; } = 900;

    // --- Type 'modbus' -----------------------------------------------------------------------------

    [Description("For Type 'modbus': the id of the Modbus connection (from the Modbus section) to read from.")]
    public string? Connection { get; set; }

    [Description("For Type 'modbus': the register address to read (0-based).")]
    public int Register { get; set; }

    [DefaultValue("holding")]
    [Description("For Type 'modbus': which register bank — 'holding' (function 3) or 'input' (function 4).")]
    [AllowedValues("holding", "input")]
    public string RegisterType { get; set; } = "holding";

    [DefaultValue("uint16")]
    [Description("For Type 'modbus': how to decode the register(s) — uint16, int16, uint32, int32, or float32.")]
    [AllowedValues("uint16", "int16", "uint32", "int32", "float32")]
    public string DataType { get; set; } = "uint16";

    [DefaultValue("big")]
    [Description("For Type 'modbus' 32-bit values: word order — 'big' (ABCD, high word first) or 'little' (CDAB, word-swapped).")]
    [AllowedValues("big", "little")]
    public string WordOrder { get; set; } = "big";

    // --- Type 'emoncms' ----------------------------------------------------------------------------

    /// <summary>
    /// Which EmonCMS feed this binding reads: its numeric id, or its name.
    ///
    /// <para>
    /// A name is resolved against the server's feed list, so the binding survives a re-provision that hands
    /// the feed a new id. Names are not unique across EmonCMS tags — <c>solar/energy</c> and
    /// <c>grid/energy</c> are both "energy" — so a name may be qualified with its tag as
    /// <c>tag/name</c>. An unqualified name that matches feeds under more than one tag is reported as
    /// ambiguous and read as nothing, rather than silently picking one of them.
    /// </para>
    /// </summary>
    [Description("For Type 'emoncms': the feed to read — its numeric id (e.g. 945), or its name (e.g. '1_power'). Qualify a name with its tag as 'tag/name' when the same name exists under several tags.")]
    public string? Feed { get; set; }

    // --- Plugin-supplied source types --------------------------------------------------------------

    /// <summary>
    /// Whatever a plugin-supplied source type needs that has no field of its own here — an HTTP path, an
    /// SNMP OID, a vendor's device id.
    ///
    /// <para>
    /// The built-in types keep their typed fields above. Moving those in here would migrate every existing
    /// binding for no benefit to anyone already using them, and rewriting every node's wiring is not a
    /// change to make casually. A plugin cannot add a property to this class, so it gets an open bag —
    /// the same arrangement as <c>Config.Plugins</c>, for the same reason.
    /// </para>
    /// </summary>
    [Description("Extra settings for a plugin-supplied source type. The built-in mqtt and modbus types use the fields above instead.")]
    public Dictionary<string, object?> Settings { get; set; } = new();
}
