// Sankey layout checks.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom, query } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8'))
  .filter(n => n.key !== '_README');

// Night: solar chain at 0 W, grid carrying 2242 W.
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

/// Render a graph in a fresh sandbox and return its elements.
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

// Node bars are the rects at the node width (12).
const bars = query(getEl('sections'), 'rect', true)
  .filter(r => r.attrs.width === '12')
  .map(r => ({ x: Number(r.attrs.x), y: Number(r.attrs.y), h: Number(r.attrs.height) }));
if (bars.length < 7) fail(`expected 7 node bars, found ${bars.length}`);

// Group bars into columns by x.
const byX = new Map();
for (const b of bars) { const k = b.x; byX.set(k, [...(byX.get(k) || []), b]); }
const xs = [...byX.keys()].sort((a, b) => a - b);
if (xs.length !== 4) fail(`expected 4 columns, got ${xs.length}`);

// Idle MPPTs sit level with the Solar node they feed.
const solarY = byX.get(xs[1])[0].y;
const drift = Math.max(...byX.get(xs[0]).map(b => b.h < 10 ? Math.abs(b.y - solarY) : 0));
if (drift > 100) fail(`an idle MPPT sits ${Math.round(drift)}px from the Solar node it feeds — the chain drifted apart`);

// Every ribbon must be visible.
const ribbons = query(getEl('sections'), 'path', true).filter(p => p.attrs['fill-opacity'] !== undefined);
if (ribbons.length !== 6) fail(`expected 6 ribbons, found ${ribbons.length}`);
for (const r of ribbons) {
  const op = Number(r.attrs['fill-opacity']);
  if (!(op >= 0.3)) fail(`a ribbon is drawn at ${op} opacity — an idle branch has to stay visible`);
}

// --- Targets that exactly fill their source stay in line with it.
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
// Ribbons may drift down by the stacking gaps, never up.
for (const r of flat) {
  const m = /^M[\d.-]+,([\d.-]+) C[\d.-]+,[\d.-]+ [\d.-]+,([\d.-]+)/.exec(r.attrs.d);
  if (!m) continue;
  const dy = Number(m[2]) - Number(m[1]);
  if (dy < -2)
    fail(`a ribbon rises ${(-dy).toFixed(1)}px out of the node feeding it — the target column sits above its source`);
  if (dy > 40)
    fail(`a ribbon whose targets exactly fill its source drops ${dy.toFixed(1)}px — far more than the stacking gaps`);
}

// --- The unmetered remainder sits below its measured siblings (#366).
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

// --- Two parents, each with a remainder: families do not interleave.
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

if (Math.max(...firstFamily) > Math.min(...secondFamily))
  fail('a child of Rack-PDU-1 is drawn below a child of Rack-PDU-2 — the two families interleave, '
     + 'so their ribbons have to cross');

// Each remainder is last in its own family.
if (y2('pdu_1#unmeasured') < Math.max(...['kube01', 'kube05', 'nas'].map(y2)))
  fail("Rack-PDU-1's remainder is drawn above its own measured siblings");
if (y2('pdu_2#unmeasured') < Math.max(...['r730xd', 'edgerouter', 'crs504'].map(y2)))
  fail("Rack-PDU-2's remainder is drawn above its own measured siblings");

// --- Two parents whose children are not all terminal.
const mixed = await render({
  ok: true, metric: 'realpower', units: 'W',
  nodes: [
    { id: 'inverter', label: 'Inverter', kind: 'inverter', value: 2340 },
    { id: 'main', label: 'Main Panel', kind: 'panel', value: 1090 },
    { id: 'sub', label: 'Sub Panel', kind: 'panel', value: 1250 },
    { id: 'living', label: 'Livingroom Circuit', kind: 'load', value: 591 },
    { id: 'bedroom', label: 'Master Bedroom Circuit', kind: 'load', value: 98.54 },
    { id: 'freezer', label: 'deep_freezer', kind: 'load', value: 126.1 },
    { id: 'fridge', label: 'fridge', kind: 'load', value: 97 },
    { id: 'minisplit', label: 'Office Minisplit', kind: 'load', value: 113.91 },
    { id: 'light', label: 'Light Circuit', kind: 'load', value: 76.11 },
    { id: 'heater', label: 'Hot Water Heater', kind: 'load', value: 1.81 },
    { id: 'utility', label: 'Utility Room', kind: 'load', value: 0.76 },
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

// Each panel's circuits occupy one contiguous band.
const overlaps = Math.max(...mainKids) > Math.min(...subKids) && Math.max(...subKids) > Math.min(...mainKids);
if (overlaps)
  fail('a panel\'s circuits are split around the other panel\'s — the circuits that feed a rack PDU were '
     + 'pulled away from their own siblings, so their ribbons cross the chart');

// --- The label sits within the bar's outgoing ribbons.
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

// The bar is sized for what it receives.
if (!(barH > 100)) fail(`the panel bar should be sized for the 1,120 W it receives, got ${barH}px`);

// Where the outgoing ribbons meet the bar.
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

// --- Children line up with the ribbons of a much larger parent (#404).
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

  // Where the panel's ribbons leave it.
  const panelRect = rects.find(r => r.attrs['data-node'] === 'panel');
  const edge = Number(panelRect.attrs.x) + 12;
  const leaveYs = query(dom.getEl('sections'), 'path', true)
    .filter(p => p.attrs && p.attrs['data-src'] === 'panel' && p.attrs.d)
    .flatMap(p => [...p.attrs.d.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)]
      .filter(m => Math.abs(Number(m[1]) - edge) < 1)
      .map(m => Number(m[2])));
  if (!leaveYs.length) fail('could not find where the panel\'s ribbons leave its bar');

  // The first child sits where the first ribbon leaves.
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

// --- A strip sits beside its outlet when the outlet also feeds other loads.
for (const [other, kind] of [['outlet#unmeasured', 'unmeasured'], ['lamp', 'load'], ['strip2', 'load']]) {
  const nested = await render({
    ok: true, metric: 'realpower', units: 'W',
    nodes: [
      { id: 'panel', label: 'Main Panel', value: 1000 },
      { id: 'big', label: 'Big', value: 800 },
      { id: 'strip', label: 'Strip', value: 200 },
      { id: 'outlet', label: 'Outlet', value: 110 },
      { id: 'pc', label: 'PC', value: 90 },
      { id: 'tvstrip', label: 'TV Strip', value: 100 },
      { id: other, label: other, kind, value: 10 },
      { id: 'tv', label: 'TV', value: 100 },
      { id: 'l1', label: 'L1', value: 400 },
      { id: 'l2', label: 'L2', value: 400 },
      ...(other === 'strip2' ? [{ id: 'fan', label: 'Fan', value: 10 }] : []),
    ],
    links: [
      { source: 'panel', target: 'big', value: 800 },
      { source: 'panel', target: 'strip', value: 200 },
      { source: 'big', target: 'l1', value: 400 },
      { source: 'big', target: 'l2', value: 400 },
      { source: 'strip', target: 'outlet', value: 110 },
      { source: 'strip', target: 'pc', value: 90 },
      { source: 'outlet', target: 'tvstrip', value: 100 },
      { source: 'outlet', target: other, value: 10 },
      { source: 'tvstrip', target: 'tv', value: 100 },
      ...(other === 'strip2' ? [{ source: 'strip2', target: 'fan', value: 10 }] : []),
    ],
  }, 'rect');
  const at = (id) => Number(nested.find(x => x.attrs['data-node'] === id).attrs.y);
  for (const id of ['tvstrip', 'tv'])
    if (Math.abs(at(id) - at('outlet')) > 8)
      fail(`beside ${other}, ${id} sits at y=${at(id)}, not beside its outlet (y=${at('outlet')})`);
}

// --- A column taller than the pane does not lift the next column off its feeder.
const leaves = Array.from({ length: 40 }, (_, i) => `leaf${i}`);
const tall = await render({
  ok: true, metric: 'realpower', units: 'W',
  nodes: [
    { id: 'panel', label: 'Main Panel', value: 400 },
    { id: 'sub', label: 'Sub Panel', value: 5 },
    ...leaves.map(id => ({ id, label: id, value: 10 })),
    { id: 'last', label: 'Last', value: 5 },
    { id: 'end', label: 'End', value: 5 },
  ],
  links: [
    ...leaves.map(id => ({ source: 'panel', target: id, value: 10 })),
    { source: 'sub', target: 'last', value: 5 },
    { source: 'last', target: 'end', value: 5 },
  ],
}, 'rect');
const tallY = (id) => Number(tall.find(x => x.attrs['data-node'] === id).attrs.y);
if (Math.abs(tallY('end') - tallY('last')) > 2)
  fail(`end sits at y=${tallY('end')}, not beside its feeder (y=${tallY('last')})`);

// --- The diagram pane is uncapped (#395).
const stage = query(getEl('sections'), 'div', true).find(d => (d.attrs?.class || d.className || '') === 'flow-stage');
if (!stage) fail('the diagram is not on a stage, so nothing can be pinned over it');
const pane = (stage.children || [])[0];
if (pane?.style?.maxHeight) fail(`the diagram pane is capped at ${pane.style.maxHeight} — the page scrolls twice`);

// Zoom controls are pinned on the diagram.
const zoom = query(stage, 'div', true).find(d => (d.attrs?.class || d.className || '') === 'flow-zoom');
if (!zoom) fail('no zoom controls pinned on the diagram');
const labels = (zoom.children || []).map(b => b.textContent);
if (labels.length < 3) fail(`expected zoom in, out and fit; got ${labels.join(' ')}`);
if (!labels.includes('+') || !labels.includes('\u2212')) fail(`no zoom in/out control: ${labels.join(' ')}`);

console.log(`sankey: night-time chain holds together (MPPTs within ${Math.round(drift)}px of Solar), `
  + `${ribbons.length} ribbons all visible; each parent's remainder sits below its OWN siblings and the two families do not interleave; the pane is uncapped and carries its own zoom controls`);
