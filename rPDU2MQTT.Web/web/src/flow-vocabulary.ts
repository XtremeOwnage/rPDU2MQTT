// The shared vocabulary: metrics, node kinds, node modes, source types, Modbus shapes.
export const METRICS: [string, string, string, string[]][] = [
  ['realpower', 'Power', 'W', ['W', 'kW', 'MW']],
  ['apparentpower', 'Apparent power', 'VA', ['VA', 'kVA']],
  ['energy', 'Energy', 'kWh', ['Wh', 'kWh', 'MWh']],
  ['current', 'Current', 'A', ['A', 'mA']],
  ['current_l1', 'Current L1', 'A', ['A', 'mA']],
  ['current_l2', 'Current L2', 'A', ['A', 'mA']],
  ['voltage', 'Voltage', 'V', ['mV', 'V', 'kV']],
  ['frequency', 'Frequency', 'Hz', ['Hz']],
  ['powerfactor', 'Power factor', '', ['']],
  ['soc', 'State of charge', '%', ['%', 'fraction']],
  ['percent', 'Percentage', '%', ['%', 'fraction']],
  ['temperature', 'Temperature', '°C', ['°C', 'K']],
];
// Which metrics the flow may sum from the leaves upward. Mirrors FlowUnits.IsAdditive.
export const ADDITIVE_METRICS = new Set(['realpower', 'apparentpower', 'energy', 'energy_d', 'current', 'current_l1', 'current_l2']);
export const isAdditiveMetric = (key?: string) => ADDITIVE_METRICS.has(key || '');
export const SOURCE_METRICS = METRICS.map(m => m[0]);
export const metricMeta = (key?: string) => METRICS.find(m => m[0] === key) || METRICS[0];
// Metrics the diagram can be drawn by but nothing can be *bound* to, so they stay out of METRICS.
export const DERIVED_METRIC_LABELS: Record<string, string> = { energy_d: 'Energy', cost_d: 'Cost', cost: 'Cost' };
export const metricLabel = (key?: string) => DERIVED_METRIC_LABELS[key || ''] || metricMeta(key)[1];
// The live-cache key a source reads under, given its direction.
export const sourceMetricKey = (src: any) => { const m = src.Metric || 'realpower'; return src.Direction === 'in' ? m + '#in' : m; };

// What a virtual node represents — mirrors [AllowedValues] on EnergyFlowNode.Kind.
export const NODE_KINDS: [string, string, string[]][] = [
  ['node', 'Virtual node', SOURCE_METRICS],
  ['panel', 'Electrical panel', ['realpower', 'apparentpower', 'current', 'current_l1', 'current_l2', 'voltage', 'energy', 'powerfactor']],
  ['breaker', 'Breaker / circuit', ['realpower', 'apparentpower', 'current', 'current_l1', 'current_l2', 'voltage', 'energy', 'powerfactor']],
  ['inverter', 'Inverter', SOURCE_METRICS],
  ['battery', 'Battery', ['realpower', 'energy', 'current', 'voltage', 'soc']],
  ['solar', 'Solar / PV', ['realpower', 'energy', 'current', 'voltage']],
  ['grid', 'Grid', SOURCE_METRICS],
  ['load', 'Load', ['realpower', 'apparentpower', 'energy', 'current', 'current_l1', 'current_l2', 'voltage', 'powerfactor']],
];
/// A load is where power is used, so it feeds nothing; a circuit that feeds other nodes is a breaker.
export const feedsNothing = (kind?: string) => kind === 'load';
/// Kinds whose leftover is worth a node of its own; the bridge ticks Create untracked for them when it loads the config.
export const untrackedByDefault = (kind?: string) => kind === 'panel' || kind === 'inverter' || kind === 'grid';
export const kindMeta = (kind?: string) => NODE_KINDS.find(k => k[0] === (kind || 'node')) || NODE_KINDS[0];

// Source binding types — mirrors [AllowedValues] on EnergyFlowSource.Type.
// The built-in source types, and their labels. A plugin's type is appended from the schema at render
// time (see sourceTypes()), so contributing one needs no edit here.
export const BUILTIN_SOURCE_TYPES: [string, string][] = [
  ['mqtt', 'MQTT topic'], ['modbus', 'Modbus TCP'],
  ['emoncms', 'EmonCMS feed'], ['homeassistant', 'Home Assistant entity'],
  ['derived', 'Calculated'],
];


/// Every source type on offer: the built-ins, plus whatever the server says a plugin contributed.
///
/// Read from the schema rather than kept in step by hand — the server already fills the Type field's
/// choices with the plugin types it loaded, and duplicating that list here is how the dropdown ends up
/// missing a type the backend accepts.
export function sourceTypes(schema: any[]): [string, string][] {
  const known = new Map<string, string>(BUILTIN_SOURCE_TYPES);
  // EnergyFlow -> Nodes -> Sources -> Type carries the enum the server built.
  const find = (nodes: any[]): any => {
    for (const n of nodes || []) {
      if (n.key === 'Type' && Array.isArray(n.enumValues)) return n;
      const deeper = find(n.properties || (n.valueSchema ? [n.valueSchema] : []));
      if (deeper) return deeper;
    }
    return null;
  };
  const flow = (schema || []).find((n: any) => n.key === 'EnergyFlow');
  const typeNode = flow ? find(flow.properties || []) : null;
  const labels = typeNode?.enumLabels || {};
  (typeNode?.enumValues || []).forEach((v: string) => {
    if (v && !known.has(v)) known.set(v, labels[v] || v);
  });
  return [...known.entries()] as [string, string][];
}

// Metrics whose sign carries direction, so inverting one is meaningful (export vs import, charge vs discharge).
export const SIGNED_METRICS = ['realpower', 'apparentpower', 'current'];
// Metrics where an in/out direction means anything at all.
export const DIRECTIONAL_METRICS = [...SIGNED_METRICS, 'energy'];

// Why a "Current" cell can sit empty — the thing every new binding trips over.
export const LIVE_HINT = 'Latest live value. MQTT updates when the device sends, Modbus on the next poll. New or changed bindings are read after you save.';
export const MODBUS_REGISTER_TYPES = ['holding', 'input'];
export const MODBUS_DATATYPES = ['uint16', 'int16', 'uint32', 'int32', 'float32'];
export const MODBUS_WORDORDERS = ['big', 'little'];

// Mirrors [AllowedValues] on EnergyFlowNode.InputWiring.
export const INPUT_WIRINGS: [string, string][] = [
  ['', 'Not set'],
  ['series', 'Series (volts add, amps shared)'],
  ['parallel', 'Parallel (amps add, volts shared)'],
];

const AC_KINDS = ['inverter', 'grid', 'panel', 'breaker', 'pdu', 'outlet', 'load'];
// Mirrors InputWiring.DcSide.
export function dcSide(kindOf: (id: string) => string | undefined, links: any[]): Set<string> {
  const feeders = new Map<string, string[]>(), dc = new Set<string>();
  links.forEach(l => feeders.set(l.To, [...(feeders.get(l.To) || []), l.From]));
  const ac = (id: string) => AC_KINDS.includes(kindOf(id) || 'node');
  links.flatMap(l => [l.From, l.To]).forEach(id => { if (['solar', 'battery'].includes(kindOf(id) || '')) dc.add(id); });
  for (let size = -1; size !== dc.size;) {
    size = dc.size;
    feeders.forEach((from, id) => {
      if (dc.has(id)) from.forEach(f => { if (!ac(f)) dc.add(f); });
      else if (!ac(id) && from.every(f => dc.has(f))) dc.add(id);
    });
  }
  return dc;
}

// How an unmeasured node is valued — mirrors [AllowedValues] on EnergyFlowNode.Mode.
export const NODE_MODES: [string, string, string][] = [
  ['none', 'None (nothing inferred)', 'No data unless it has its own reading or children. The default for a new node.'],
  ['auto', 'Auto (aggregate)', 'The sum of its children. If it is the only feeder of a node, what that node uses. With several unmeasured feeders, set one of them to residual.'],
  ['static', 'Static (fixed value)', 'A fixed leaf valued at the number you enter (still superseded by a bound live source). Reveals the Fixed value field.'],
  ['residual', 'Residual (untracked feeder)', 'Whatever the node it feeds still needs after its measured feeders. Use it for the feeder you cannot measure.'],
  ['untracked', 'Untracked (child of a measured parent)', 'Place under a parent that has a measured total (a bound source or fixed value): shows the slice of that total its tracked siblings don’t account for. Contributes nothing if the parent has no measured total.'],
];
