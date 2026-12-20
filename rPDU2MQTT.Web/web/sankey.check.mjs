// Sankey regression check for the night-time case (ToDo.md, image.png): the MPPTs feed a Solar (PV)
// aggregate which feeds the inverter, and after dark every one of them reads 0 W while the grid carries
// the whole load.
//
// What went wrong: the barycenter weighted each feeder by its link value, so a zero-carrying link had no
// pull at all — `w` stayed 0, bary() returned Infinity, and the entire solar chain sorted to the bottom
// of its column while the inverter it feeds stayed up beside the grid. The ribbons joining them scaled to
// 0 px, so nothing visibly connected them either: five orphan markers stranded at the bottom-left.
//
// This asserts the two properties that were violated: the chain stays vertically together, and every link
// is drawn thick enough to see.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom, query } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8'))
  .filter(n => n.key !== '_README');

// Night: solar chain measured at 0 W, grid carrying 2242 W through the inverter to the panel.
const nightGraph = {
  ok: true, metric: 'realpower', units: 'W',
  nodes: [
    { id: 'MPPT_1', label: 'MPPT_1', value: 0 },
    { id: 'MPPT_2', label: 'MPPT_2', value: 0 },
    { id: 'MPPT_3', label: 'MPPT_3', value: 0 },
    { id: 'solar', label: 'Solar (PV)', value: 0 },
    { id: 'grid', label: 'Grid', value: 2242 },
    { id: 'inverter', label: 'EG4 FlexBoss 21', value: 2242 },
    { id: 'panel', label: 'Main Panel', value: 2242 },
  ],
  links: [
    { source: 'MPPT_1', target: 'solar', value: 0 },
    { source: 'MPPT_2', target: 'solar', value: 0 },
    { source: 'MPPT_3', target: 'solar', value: 0 },
    { source: 'solar', target: 'inverter', value: 0 },
    { source: 'grid', target: 'inverter', value: 2242 },
    { source: 'inverter', target: 'panel', value: 2242 },
  ],
};

const { sandbox, getEl } = makeDom({
  bodies: (url) =>
    url.includes('/api/schema') ? schema :
    url.includes('/api/instances') ? { ok: true, instances: [] } :
    url.includes('/api/config') ? { EnergyFlow: { Nodes: [], Links: [] } } :
    url.includes('/api/flow') ? nightGraph :
    { ok: true },
});

vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'app.js' });
await new Promise(r => setTimeout(r, 50));

const nav = getEl('nav');
const flowLink = query(nav, 'a', true).find(a => a.dataset.label === 'Flow');
if (!flowLink) { console.error('sankey check FAILED: no Flow tab'); process.exit(1); }
flowLink.click();
await new Promise(r => setTimeout(r, 50));

const fail = (m) => { console.error('sankey check FAILED: ' + m); process.exit(1); };

/// Render a second graph in a fresh sandbox and return its ribbons.
async function render(graph, want = 'path') {
  const { sandbox: sb, getEl: ge } = makeDom({
    bodies: (url) =>
      url.includes('/api/schema') ? schema :
      url.includes('/api/instances') ? { ok: true, instances: [] } :
      url.includes('/api/config') ? { EnergyFlow: { Nodes: [], Links: [] } } :
      url.includes('/api/flow') ? graph :
      { ok: true },
  });
  vm.createContext(sb);
  vm.runInContext(code, sb, { filename: 'app.js' });
  await new Promise(r => setTimeout(r, 40));
  query(ge('nav'), 'a', true).find(a => a.dataset.label === 'Flow').click();
  await new Promise(r => setTimeout(r, 50));
  if (want === 'rect') return query(ge('sections'), 'rect', true).filter(r => r.attrs['data-node']);
  if (want === 'text') return query(ge('sections'), 'text', true).filter(t => t.attrs && t.attrs['data-node']);
  return query(ge('sections'), 'path', true).filter(p => p.attrs['fill-opacity'] !== undefined);
}

// Node bars are <rect x y width height>; the Sankey's are the ones at the node width (12).
const bars = query(getEl('sections'), 'rect', true)
  .filter(r => r.attrs.width === '12')
  .map(r => ({ x: Number(r.attrs.x), y: Number(r.attrs.y), h: Number(r.attrs.height) }));
if (bars.length < 7) fail(`expected 7 node bars, found ${bars.length}`);

// Columns by x; within the solar chain's columns, the chain must not be flung to the bottom.
const byX = new Map();
for (const b of bars) { const k = b.x; byX.set(k, [...(byX.get(k) || []), b]); }
const xs = [...byX.keys()].sort((a, b) => a - b);
if (xs.length !== 4) fail(`expected 4 columns, got ${xs.length}`);

// Column 0 holds the three MPPTs and the grid; column 1 holds Solar (PV) alone. The MPPTs feed Solar,
// so they must sit level with it. Before the fix they sorted below the grid's full-height bar — measured at
// y=557/580/603 against Solar at y=29, a ~530px climb along ribbons that scaled to nothing.
const solarY = byX.get(xs[1])[0].y;
const drift = Math.max(...byX.get(xs[0]).map(b => b.h < 10 ? Math.abs(b.y - solarY) : 0));
if (drift > 100) fail(`an idle MPPT sits ${Math.round(drift)}px from the Solar node it feeds — the chain drifted apart`);

// Every ribbon must be visible. A zero-valued band used to scale to ~1px at 30% opacity, i.e. nothing.
// (The Flow tab also renders the hierarchy editor, whose edges are stroked paths with no fill-opacity —
// select on that attribute so only the Sankey's filled ribbons are considered.)
const ribbons = query(getEl('sections'), 'path', true).filter(p => p.attrs['fill-opacity'] !== undefined);
if (ribbons.length !== 6) fail(`expected 6 ribbons, found ${ribbons.length}`);
for (const r of ribbons) {
  const op = Number(r.attrs['fill-opacity']);
  if (!(op >= 0.3)) fail(`a ribbon is drawn at ${op} opacity — an idle branch has to stay visible`);
}

// --- The other half of the same trade-off: a column that is already correctly placed must be left alone.
//
// A source whose targets' heights sum to its own stacks its ribbons flush by construction, so those bands
// should leave and arrive at the same y. The drift rescue above used to fire on every column regardless,
// which lifted such targets off the source's edge and bent a straight band into an S — ribbons rising out
// of the top of the panel that fed them before turning back down.
const flat = await render({
  ok: true, metric: 'realpower', units: 'W',
  nodes: [
    { id: 'panel', label: 'Main Panel', value: 100 },
    { id: 'a', label: 'A', value: 60 },
    { id: 'b', label: 'B', value: 40 },
  ],
  links: [
    { source: 'panel', target: 'a', value: 60 },
    { source: 'panel', target: 'b', value: 40 },
  ],
});
// The invariant is direction, not exact flatness: stacked targets sit a gap apart, so a later ribbon drifts
// gently DOWN by the accumulated gaps and that is correct. A ribbon travelling UP means the target column
// was moved above the source feeding it, which is the S — and that is what must never happen.
for (const r of flat) {
  const m = /^M[\d.-]+,([\d.-]+) C[\d.-]+,[\d.-]+ [\d.-]+,([\d.-]+)/.exec(r.attrs.d);
  if (!m) continue;
  const dy = Number(m[2]) - Number(m[1]);
  if (dy < -2)
    fail(`a ribbon rises ${(-dy).toFixed(1)}px out of the node feeding it — the target column sits above its source`);
  if (dy > 40)
    fail(`a ribbon whose targets exactly fill its source drops ${dy.toFixed(1)}px — far more than the stacking gaps`);
}

// --- The unmetered remainder sits below every measured sibling (#366).
//
// It is what is left after the metered children are subtracted, and it changes size as they do, so ordering
// it by magnitude moves it up and down the column between readings.
const withRemainder = await render({
  ok: true, metric: 'realpower', units: 'W',
  nodes: [
    { id: 'panel', label: 'Main Panel', value: 6722 },
    { id: 'panel#unmeasured', label: 'Unmeasured load', kind: 'unmeasured', value: 5915 },
    { id: 'pdu_1', label: 'Rack-PDU-1', value: 500 },
    { id: 'fridge', label: 'fridge', value: 307 },
  ],
  links: [
    { source: 'panel', target: 'panel#unmeasured', value: 5915 },
    { source: 'panel', target: 'pdu_1', value: 500 },
    { source: 'panel', target: 'fridge', value: 307 },
  ],
}, 'rect');

const yOf = (id) => {
  const r = withRemainder.find(x => x.attrs['data-node'] === id);
  if (!r) fail(`no node drawn for ${id}`);
  return Number(r.attrs.y);
};
const remainderY = yOf('panel#unmeasured');
for (const id of ['pdu_1', 'fridge']) {
  if (remainderY < yOf(id))
    fail(`the unmetered remainder is drawn above ${id} — it is the last figure calculated and belongs below`);
}

// --- Two parents, each with a remainder: every child stays in its own parent's block.
//
// Reported from a live diagram: PDU-1's "Unmeasured load" was drawn below PDU-2's devices, so its ribbon
// swept across the whole of PDU-2's block to reach it. The remainder was being sorted below every measured
// node in the COLUMN rather than below its own siblings, which is only the same thing when there is one
// parent — and the check only ever had one.
const twoParents = await render({
  ok: true, metric: 'energy_d', units: 'kWh',
  nodes: [
    { id: 'panel', label: 'Main Panel', value: 138.876 },
    { id: 'pdu_1', label: 'Rack-PDU-1', value: 47.685 },
    { id: 'pdu_2', label: 'Rack-PDU-2', value: 45.897 },
    { id: 'kube01', label: 'Proxmox: Kube01', value: 1.99 },
    { id: 'kube05', label: 'Proxmox: Kube05', value: 1.37 },
    { id: 'nas', label: 'Synology: NAS', value: 1.075 },
    { id: 'pdu_1#unmeasured', label: 'Unmeasured load', kind: 'unmeasured', value: 43.25 },
    { id: 'r730xd', label: 'Dell: r730XD', value: 5.841 },
    { id: 'edgerouter', label: 'Edgerouter', value: 0.321 },
    { id: 'crs504', label: 'CRS504', value: 0.188 },
    { id: 'pdu_2#unmeasured', label: 'Unmeasured load', kind: 'unmeasured', value: 39.547 },
  ],
  links: [
    { source: 'panel', target: 'pdu_1', value: 47.685 },
    { source: 'panel', target: 'pdu_2', value: 45.897 },
    { source: 'pdu_1', target: 'kube01', value: 1.99 },
    { source: 'pdu_1', target: 'kube05', value: 1.37 },
    { source: 'pdu_1', target: 'nas', value: 1.075 },
    { source: 'pdu_1', target: 'pdu_1#unmeasured', value: 43.25 },
    { source: 'pdu_2', target: 'r730xd', value: 5.841 },
    { source: 'pdu_2', target: 'edgerouter', value: 0.321 },
    { source: 'pdu_2', target: 'crs504', value: 0.188 },
    { source: 'pdu_2', target: 'pdu_2#unmeasured', value: 39.547 },
  ],
}, 'rect');

const y2 = (id) => {
  const r = twoParents.find(x => x.attrs['data-node'] === id);
  if (!r) fail(`no node drawn for ${id}`);
  return Number(r.attrs.y);
};
const firstFamily = ['kube01', 'kube05', 'nas', 'pdu_1#unmeasured'].map(y2);
const secondFamily = ['r730xd', 'edgerouter', 'crs504', 'pdu_2#unmeasured'].map(y2);

// Each parent's children occupy a contiguous band: the lowest of PDU-1's is above the highest of PDU-2's.
if (Math.max(...firstFamily) > Math.min(...secondFamily))
  fail('a child of Rack-PDU-1 is drawn below a child of Rack-PDU-2 — the two families interleave, '
     + 'so their ribbons have to cross');

// ...and each remainder is the last of ITS OWN family, not of the column.
if (y2('pdu_1#unmeasured') < Math.max(...['kube01', 'kube05', 'nas'].map(y2)))
  fail("Rack-PDU-1's remainder is drawn above its own measured siblings");
if (y2('pdu_2#unmeasured') < Math.max(...['r730xd', 'edgerouter', 'crs504'].map(y2)))
  fail("Rack-PDU-2's remainder is drawn above its own measured siblings");

// --- Two parents whose children are NOT all terminal --------------------------------------------------
//
// The case above has every child terminal, so nothing downstream pulls on any of them and grouping by
// feeder is the only thing deciding the order. Live, two of a panel's six circuits went on to feed rack
// PDUs — and ordering by what a node FEEDS pulled exactly those two to the top of the column, while their
// four siblings, with nothing downstream to be pulled by, fell to the bottom. The other panel's circuits
// stacked in between, and every one of the split family's ribbons crossed the chart to reach it.
const mixed = await render({
  ok: true, metric: 'realpower', units: 'W',
  nodes: [
    { id: 'inverter', label: 'Inverter', kind: 'inverter', value: 2340 },
    { id: 'main', label: 'Main Panel', kind: 'panel', value: 1090 },
    { id: 'sub', label: 'Sub Panel', kind: 'panel', value: 1250 },
    // Main's circuits: two of them feed something further, four do not.
    { id: 'living', label: 'Livingroom Circuit', kind: 'load', value: 591 },
    { id: 'bedroom', label: 'Master Bedroom Circuit', kind: 'load', value: 98.54 },
    { id: 'freezer', label: 'deep_freezer', kind: 'load', value: 126.1 },
    { id: 'fridge', label: 'fridge', kind: 'load', value: 97 },
    // Sub's circuits: all terminal.
    { id: 'minisplit', label: 'Office Minisplit', kind: 'load', value: 113.91 },
    { id: 'light', label: 'Light Circuit', kind: 'load', value: 76.11 },
    { id: 'heater', label: 'Hot Water Heater', kind: 'load', value: 1.81 },
    { id: 'utility', label: 'Utility Room', kind: 'load', value: 0.76 },
    // What the two non-terminal circuits feed.
    { id: 'pdu_a', label: 'Rack-PDU-1', kind: 'pdu', value: 311 },
    { id: 'pdu_b', label: 'Rack-PDU-2', kind: 'pdu', value: 317 },
    { id: 'fan', label: 'bedroom_fan', kind: 'load', value: 98.54 },
  ],
  links: [
    { source: 'inverter', target: 'main', value: 1090 },
    { source: 'inverter', target: 'sub', value: 1250 },
    { source: 'main', target: 'living', value: 591 },
    { source: 'main', target: 'bedroom', value: 98.54 },
    { source: 'main', target: 'freezer', value: 126.1 },
    { source: 'main', target: 'fridge', value: 97 },
    { source: 'sub', target: 'minisplit', value: 113.91 },
    { source: 'sub', target: 'light', value: 76.11 },
    { source: 'sub', target: 'heater', value: 1.81 },
    { source: 'sub', target: 'utility', value: 0.76 },
    { source: 'living', target: 'pdu_a', value: 311 },
    { source: 'living', target: 'pdu_b', value: 317 },
    { source: 'bedroom', target: 'fan', value: 98.54 },
  ],
}, 'rect');

const y3 = (id) => {
  const r = mixed.find(x => x.attrs['data-node'] === id);
  if (!r) fail(`no node drawn for ${id}`);
  return Number(r.attrs.y);
};
const mainKids = ['living', 'bedroom', 'freezer', 'fridge'].map(y3);
const subKids = ['minisplit', 'light', 'heater', 'utility'].map(y3);

// Each panel's circuits occupy one contiguous band, whichever panel ends up on top.
const overlaps = Math.max(...mainKids) > Math.min(...subKids) && Math.max(...subKids) > Math.min(...mainKids);
if (overlaps)
  fail('a panel\'s circuits are split around the other panel\'s — the circuits that feed a rack PDU were '
     + 'pulled away from their own siblings, so their ribbons cross the chart');

// --- A bar taller than the flow it passes on carries its name among its ribbons -----------------------
//
// The label is drawn to the right of the bar, among the outgoing ribbons. A panel receiving 1,120 W and
// passing 180 W onward — the rest being unmetered load the operator has switched off — has ribbons
// covering a sixth of its own bar, so where that sixth sits decides whether its name lands beside them or
// in empty space. Asserted against where the ribbons ACTUALLY attach rather than against an assumption
// about it: this check first went in believing they hang from the bar's top, which stopped being true.
const lopsidedGraph = {
  ok: true, metric: 'realpower', units: 'W',
  nodes: [
    { id: 'inverter', label: 'Inverter', kind: 'inverter', value: 1120 },
    { id: 'panel', label: 'Main Panel', kind: 'panel', value: 1120 },
    { id: 'a', label: 'Circuit A', kind: 'load', value: 120 },
    { id: 'b', label: 'Circuit B', kind: 'load', value: 60 },
  ],
  links: [
    { source: 'inverter', target: 'panel', value: 1120 },
    { source: 'panel', target: 'a', value: 120 },
    { source: 'panel', target: 'b', value: 60 },
  ],
};
const lopsided = await render(lopsidedGraph, 'rect');

const panelBar = lopsided.find(x => x.attrs['data-node'] === 'panel');
if (!panelBar) fail('no panel bar drawn');
const barTop = Number(panelBar.attrs.y), barH = Number(panelBar.attrs.height);
const lopsidedText = await render(lopsidedGraph, 'text');
const panelLabel = lopsidedText.find(t => t.attrs['data-node'] === 'panel');
if (!panelLabel) fail('the panel bar has no label');
const ly = Number(panelLabel.attrs.y);

// The bar has to be tall enough for what it RECEIVES — that part is honest and stays.
if (!(barH > 100)) fail(`the panel bar should be sized for the 1,120 W it receives, got ${barH}px`);

// Where its outgoing ribbons actually meet the bar, read off the ribbons themselves.
const outbound = await render(lopsidedGraph, 'path');
const leftEdge = Number(panelBar.attrs.x) + 12;                      // the bar's right side, where they leave
const attachYs = outbound
  .filter(p => p.attrs['data-src'] === 'panel' && p.attrs.d)
  .flatMap(p => [...p.attrs.d.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)]
    .filter(m => Math.abs(Number(m[1]) - leftEdge) < 1)
    .map(m => Number(m[2])));
if (!attachYs.length) fail('could not find where the panel\'s ribbons meet its bar');
const bandTop = Math.min(...attachYs), bandFoot = Math.max(...attachYs);

if (ly < bandTop - 1 || ly > bandFoot + 1)
  fail(`the panel's label (y=${ly}) is outside the band its ribbons occupy (${bandTop}..${bandFoot}) `
     + `on a bar spanning ${barTop}..${Math.round(barTop + barH)}, stranding its name in empty space`);

// --- Where a column sits against a much larger parent ------------------------------------------------
// A 3,012 W panel whose drawn children total ~640 W carries all of them in a fifth of its bar, so where
// that fifth sits is what the children have to line up with. The children must meet the ribbons, wherever
// on the bar they leave from — relaxing them toward a point no ribbon touches pushed the column 141px down
// the canvas (#404 follow-up), and the same mistake read the other way would hold them at a top the
// ribbons no longer leave from.
{
  const bigParent = {
    ok: true, metric: 'realpower', units: 'W',
    nodes: [
      { id: 'panel', label: 'Main Panel', value: 3012 },
      { id: 'pdu1', label: 'Rack-PDU-1', value: 309 },
      { id: 'pdu2', label: 'Rack-PDU-2', value: 287 },
      { id: 'fridge', label: 'fridge', value: 44 },
    ],
    links: [
      { source: 'panel', target: 'pdu1', value: 309 },
      { source: 'panel', target: 'pdu2', value: 287 },
      { source: 'panel', target: 'fridge', value: 44 },
    ],
  };
  const dom = makeDom({
    bodies: (url) =>
      url.includes('/api/schema') ? schema :
      url.includes('/api/instances') ? { ok: true, instances: [] } :
      url.includes('/api/config') ? { EnergyFlow: { Nodes: [], Links: [] } } :
      url.includes('/api/flow') ? bigParent :
      { ok: true },
  });
  vm.createContext(dom.sandbox);
  vm.runInContext(code, dom.sandbox, { filename: 'app.js' });
  await new Promise(r => setTimeout(r, 60));
  query(dom.getEl('nav'), 'a', true).find(a => a.dataset.label === 'Flow').click();
  await new Promise(r => setTimeout(r, 200));

  const rects = query(dom.getEl('sections'), 'rect', true).filter(r => r.attrs['data-node']);
  const bars = Object.fromEntries(rects.map(r => [r.attrs['data-node'], Math.round(+r.attrs.y)]));
  if (bars.pdu1 == null || bars.panel == null) fail(`the diagram did not draw: ${JSON.stringify(bars)}`);

  // Where the panel's ribbons actually leave it, read off the ribbons rather than assumed.
  const panelRect = rects.find(r => r.attrs['data-node'] === 'panel');
  const edge = Number(panelRect.attrs.x) + 12;
  const leaveYs = query(dom.getEl('sections'), 'path', true)
    .filter(p => p.attrs && p.attrs['data-src'] === 'panel' && p.attrs.d)
    .flatMap(p => [...p.attrs.d.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)]
      .filter(m => Math.abs(Number(m[1]) - edge) < 1)
      .map(m => Number(m[2])));
  if (!leaveYs.length) fail('could not find where the panel\'s ribbons leave its bar');

  // The first child sits where the first ribbon leaves — not at a top the ribbons never touch, and not
  // a third of the canvas below them.
  const firstLeave = Math.min(...leaveYs);
  if (Math.abs(bars.pdu1 - firstLeave) > 30)
    fail(`the first child is at ${bars.pdu1} while the first ribbon leaves the panel at ${Math.round(firstLeave)} `
       + `— ${Math.abs(Math.round(bars.pdu1 - firstLeave))}px apart, so the ribbons sweep across the canvas`);
  if (bars.pdu2 < bars.pdu1) fail('the children are out of order');
}

// --- A single-child chain sits beside its parent.
const chain = await render({
  ok: true, metric: 'realpower', units: 'W',
  nodes: [
    { id: 'panel', label: 'Main Panel', value: 1000 },
    { id: 'big', label: 'Big', value: 800 },
    { id: 'strip', label: 'Strip', value: 200 },
    { id: 'pc', label: 'PC', value: 100 },
    { id: 'outlet', label: 'Outlet', value: 100 },
    { id: 'tvstrip', label: 'TV Strip', value: 100 },
    { id: 'tv', label: 'TV', value: 100 },
    { id: 'l1', label: 'L1', value: 400 },
    { id: 'l2', label: 'L2', value: 400 },
  ],
  links: [
    { source: 'panel', target: 'big', value: 800 },
    { source: 'panel', target: 'strip', value: 200 },
    { source: 'strip', target: 'pc', value: 100 },
    { source: 'strip', target: 'outlet', value: 100 },
    { source: 'outlet', target: 'tvstrip', value: 100 },
    { source: 'tvstrip', target: 'tv', value: 100 },
    { source: 'big', target: 'l1', value: 400 },
    { source: 'big', target: 'l2', value: 400 },
  ],
}, 'rect');
const chainY = (id) => Number(chain.find(x => x.attrs['data-node'] === id).attrs.y);
for (const id of ['tvstrip', 'tv'])
  if (Math.abs(chainY(id) - chainY('outlet')) > 2)
    fail(`${id} sits at y=${chainY(id)}, not beside the outlet it hangs from (y=${chainY('outlet')})`);

// --- The pane the diagram lives in ------------------------------------------------------------------
// The hierarchy IS the page, so it grows to its own height: a pane capped at 74vh put a scrollbar inside
// the page's scrollbar, and the graph read as an iframe someone had embedded (#395).
const stage = query(getEl('sections'), 'div', true).find(d => (d.attrs?.class || d.className || '') === 'flow-stage');
if (!stage) fail('the diagram is not on a stage, so nothing can be pinned over it');
const pane = (stage.children || [])[0];
if (pane?.style?.maxHeight) fail(`the diagram pane is capped at ${pane.style.maxHeight} — the page scrolls twice`);

// Zoom belongs on the diagram, not in a toolbar under it.
const zoom = query(stage, 'div', true).find(d => (d.attrs?.class || d.className || '') === 'flow-zoom');
if (!zoom) fail('no zoom controls pinned on the diagram');
const labels = (zoom.children || []).map(b => b.textContent);
if (labels.length < 3) fail(`expected zoom in, out and fit; got ${labels.join(' ')}`);
if (!labels.includes('+') || !labels.includes('\u2212')) fail(`no zoom in/out control: ${labels.join(' ')}`);

console.log(`sankey: night-time chain holds together (MPPTs within ${Math.round(drift)}px of Solar), `
  + `${ribbons.length} ribbons all visible; each parent's remainder sits below its OWN siblings and the two families do not interleave; the pane is uncapped and carries its own zoom controls`);
