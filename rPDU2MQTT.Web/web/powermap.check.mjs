// Flow drawn as a map.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom, query } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8')).filter(n => n.key !== '_README');
const fail = (m) => { console.error('power map check FAILED: ' + m); process.exit(1); };
const wait = (ms) => new Promise(r => setTimeout(r, ms));

const nodes = [], links = [], devices = [];
const node = (id, label, kind, value, more = {}) => nodes.push({ id, label, kind, value, ...more });
const link = (source, target, value) => links.push({ source, target, value: value ?? 0, known: value != null });
const pdu = (id, outlets, more = {}) => {
  node(`pdu:${id}`, id, 'pdu', outlets.reduce((s, o) => s + (o[2] || 0), 0));
  devices.push({ node: `pdu:${id}`, model: 'VRC', alarm: null, stale: false, outlets: outlets.map(([n, , , state = 'on', alarm = null]) => ({ node: `outlet:${id}:${n - 1}`, number: n, state, alarm })), ...more });
  outlets.forEach(([n, label, w]) => { node(`outlet:${id}:${n - 1}`, label, 'outlet', w); link(`pdu:${id}`, `outlet:${id}:${n - 1}`, w); });
};
pdu('rack-1', [[1, 'Outlet 1', 0], [4, 'kube06', 24], [7, 'Old NAS', 0, 'off'], [8, 'Tower', 4], [9, 'nas', 46, 'on', 'warning'], [12, 'Strip feed', 60]]);
pdu('rack-2', [[10, 'Tower', 289], [11, 'UPS', 5, 'on', 'alarm'], [12, 'Pair', 0, 'off']]);
pdu('strip', [[1, 'TV', 60], [2, 'Pair', 9]]);
pdu('gone', [[1, 'Attic', 7]], { stale: true });
link('outlet:rack-1:11', 'pdu:strip', 60);
node('panel', 'Main Panel', 'panel', 2000);
link('panel', 'pdu:rack-1', 134);
link('panel', 'pdu:rack-2', 294);
for (let i = 1; i <= 14; i++) { node(`b${i}`, `Circuit ${i}`, 'breaker', i === 14 ? null : i * 10); link('panel', `b${i}`, i === 14 ? null : i * 10); }
node('panel#unmeasured', 'Unmeasured', 'node', 12); link('panel', 'panel#unmeasured', 12);
const graph = { ok: true, metric: 'realpower', units: 'W', nodes, links };

const asked = [];
const { sandbox, getEl, storage } = makeDom({
  bodies: (url) => { asked.push(url); return url.includes('/api/schema') ? schema
    : url.includes('/api/instances') ? { ok: true, instances: [] }
    : url.includes('/api/config') ? { EnergyFlow: { Nodes: [{ Id: 'panel' }], Links: [] } }
    : url.includes('/api/flow/devices') ? { ok: true, devices, wiring: [{ source: 'panel', target: 'pdu:strip-off' }], ratings: [{ node: 'b13', amps: 200, breaker: 200, wire: null }] }
    : url.includes('/api/flow/readings') ? { ok: true, nodes: [{ node: 'outlet:rack-1:3', readings: [{ metric: 'energy_d', value: 0.274, units: 'kWh' }] }] }
    : url.includes('/api/flow') ? graph : { ok: true }; },
});
storage.set('rpdu-flow-mode', 'map');
storage.set('rpdu-flow-hide-empty', '0');
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'app.js' });
await wait(60);
query(getEl('nav'), 'a', true).find(a => a.dataset.label === 'Flow')?.click();
await wait(150);
const sec = query(getEl('sections'), '.section', true).find(s => s.classList.contains('active'));
if (!sec) fail('the page did not open');

const cards = () => query(sec, '[data-node]', true);
const card = (id) => cards().find(c => c.attrs['data-node'] === id);
const text = (c) => query(c, 'text', true).map(t => t.textContent);
const statusOf = (id) => /is-(\w+)/.exec(card(id)?.attrs.class || '')?.[1];
const pills = () => query(sec, '.pm-pill-text', true).map(t => t.textContent);
const cables = () => query(sec, 'g', true).filter(g => g.attrs['data-from']).map(g => `${g.attrs['data-from']}>${g.attrs['data-to']}`);

if (!card('device:tower')) fail('two outlets of one name are not one device');
if (!text(card('device:tower')).includes('293 W')) fail(`a device on two feeds does not add them up: ${text(card('device:tower'))}`);
for (const want of ['Outlet 8 · 4 W', 'Outlet 10 · 289 W', 'Outlet 12 · 60 W', 'Outlet 7 · off'])
  if (!pills().includes(want)) fail(`no pill reads "${want}": ${pills().join(', ')}`);
if (card('outlet:rack-1:11') || card('device:strip feed')) fail('an outlet feeding a strip is drawn as a device');
if (!cables().includes('pdu:rack-1>pdu:strip')) fail(`the strip is not cabled to its PDU: ${cables().join(', ')}`);
if (!text(card('device:kube06')).includes('24 W') || cards().some(c => /kWh/.test(text(c).join()))) fail(`a power map shows energy: ${text(card('device:kube06'))}`);
for (const [id, want] of [['device:kube06', 'on'], ['device:old nas', 'off'], ['device:nas', 'warn'], ['device:ups', 'bad'], ['device:pair', 'warn'], ['pdu:gone', 'none'], ['device:attic', 'none']])
  if (statusOf(id) !== want) fail(`${id} reads ${statusOf(id)}, not ${want}`);

// A new reading lands on the drawing already there.
const before = card('device:kube06');
nodes.find(n => n.id === 'outlet:rack-1:3').value = 31;
query(getEl('nav'), 'a', true).find(a => a.dataset.label === 'Flow').click();
await wait(150);
if (card('device:kube06') !== before) fail('a new reading redrew the map');
if (!pills().includes('Outlet 4 · 31 W')) fail(`the pill did not follow the reading: ${pills().join(', ')}`);

// Loads and links at zero stay.
const kube = nodes.find(n => n.id === 'outlet:rack-1:3');
kube.value = 0;
query(getEl('nav'), 'a', true).find(a => a.dataset.label === 'Flow').click();
await wait(150);
if (card('device:kube06') !== before) fail('a load going idle redrew the map');
kube.value = 24;
const wired = sandbox.powerMap({ ...graph, links: links.filter(l => l.target !== 'b1') }, devices, [{ source: 'panel', target: 'b1' }]);
if (!wired.edges.some(e => e.to === 'b1' && e.value === 0)) fail('a link left out at zero is not drawn');

// Cable width follows load; only live cables have arrows.
const cable = (to) => query(sec, 'g', true).find(g => g.attrs['data-to'] === to), widthOf = (to) => Number(query(cable(to), 'path', true)[0].attrs['stroke-width']);
if (Math.abs(widthOf('pdu:rack-2') / widthOf('pdu:rack-1') - 294 / 134) > 0.1) fail(`294 W and 134 W are drawn ${widthOf('pdu:rack-2')} and ${widthOf('pdu:rack-1')} wide`);
if (!query(cable('pdu:rack-2'), 'path', true)[1].attrs.d || query(cable('device:old nas'), 'path', true)[1].attrs.d) fail('the arrows do not show which cables carry load');

// Horizontal puts what a panel feeds to its right.
const directionRow = query(sec, '.flow-view-section', true).find(s => query(s, '.flow-view-title')?.textContent === 'Direction');
if (!directionRow || query(directionRow, 'input', true).length !== 3) fail('Direction is not a row of its own');
const way = (v) => { const r = query(sec, 'input', true).find(i => (i.name || i.attrs.name) === 'flow-map-direction' && (i.value || i.attrs.value) === v); r.checked = true; r.onchange(); };
const boxOf = (id) => query(card(id), 'rect', true)[0].attrs;
if (!(Number(boxOf('pdu:rack-2').y) > Number(boxOf('panel').y))) fail('the map does not start vertical');
way('across');
if (!(Number(boxOf('pdu:rack-2').x) > Number(boxOf('panel').x) + Number(boxOf('panel').width))) fail('the horizontal map does not run to the right');
way('down');

// Wheel zooms, drag pans, and a drag is not a click.
const pane = query(sec, '.pm-pane', true)[0];
pane.clientWidth = 800; pane.clientHeight = 600;
const at0 = () => { const m = /translate\((-?[\d.]+)px,(-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(query(pane, '.pm-cards', true)[0].style.transform); return m.slice(1).map(Number); };
let taken = 0;
const send = (type, more) => pane._on[type].forEach(f => f({ deltaX: 0, deltaY: 0, deltaMode: 0, pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100, preventDefault() { taken++; }, stopPropagation() { }, ...more }));
const [x0, , z0] = at0();
send('wheel', { deltaY: -100 });
const [x1, y1, z1] = at0();
if (!taken || !(z1 > z0)) fail('the wheel did not zoom in');
if (Math.abs((100 - x0) / z0 - (100 - x1) / z1) > 0.5) fail('the wheel did not zoom about the pointer');
send('pointerdown', {}); send('pointermove', { clientX: 140, clientY: 130 }); send('pointerup', {});
const [x2, y2, z2] = at0();
if (z2 !== z1 || Math.abs(x2 - x1 - 40) > 0.1 || Math.abs(y2 - y1 - 30) > 0.1) fail(`a drag did not pan: ${x1},${y1} to ${x2},${y2}`);
taken = 0; send('click', {});
if (!taken) fail('a drag ends in a click');

// Cables coloured by their circuit's load, with Current only.
{
  const loads = { nodes: [{ id: 'p', kind: 'panel', value: 40 }, { id: 'b', kind: 'breaker', value: 12 }, { id: 'c', kind: 'breaker', value: null }, { id: 'x', kind: 'node', value: 9 }], edges: [] };
  const rated = new Map([['b', { node: 'b', amps: 15 }], ['c', { node: 'c', amps: 15 }], ['p', { node: 'p', amps: 100 }]]);
  for (const [from, to, value, want] of [['p', 'b', 12, 0.8], ['b', 'x', 9, 0.6], ['p', 'c', null, null], ['p', 'x', 9, null], ['x', 'y', 9, null]])
    if (sandbox.pmLoad(loads, { from, to, value }, rated) !== want) fail(`the load of ${from} to ${to} is ${sandbox.pmLoad(loads, { from, to, value }, rated)}`);
  for (const [share, want] of [[0.59, 'good'], [0.6, 'warn'], [0.8, 'bad'], [1.4, 'bad'], [null, 'muted']])
    if (sandbox.pmLoadTint(share) !== `var(--${want})`) fail(`a load of ${share} is ${sandbox.pmLoadTint(share)}`);

  const toggle = () => query(sec, 'label', true).find(l => /Circuit load/.test(l.textContent || ''));
  const tint = () => query(sec, 'g', true).find(g => g.attrs['data-from'] === 'panel' && g.attrs['data-to'] === 'b13').attrs.style;
  if (toggle()) fail('Circuit load is offered for power');
  const metric = query(sec, 'select', true).find(s => query(s, 'option', true).some(o => o.value === 'current'));
  Object.assign(graph, { metric: 'current', units: 'A' });
  metric.value = 'current'; metric.onchange();
  await wait(150);
  if (!toggle()) fail('Circuit load is not offered for current');
  if (/%/.test(text(card('b13')).join())) fail('the load shows before it is asked for');
  const box = query(toggle(), 'input'); box.checked = true; box.onchange();
  await wait(50);
  if (!text(card('b13')).includes('130 A · 65%')) fail(`the card gives no load: ${text(card('b13'))}`);
  if (tint() !== '--pm-tint:var(--warn)') fail(`a cable at 65% is ${tint()}`);
  if (!/80% and over/.test(query(sec, '.pm-legend').textContent)) fail('the legend does not give the load bands');
  Object.assign(graph, { metric: 'realpower', units: 'W' });
  metric.value = 'realpower'; metric.onchange();
  await wait(150);
  if (/%/.test(text(card('b13')).join())) fail('the load shows for power');
}

// The menu drills, and the filters are Flow's own.
card('pdu:rack-2')._on.click[0]({ clientX: 1, clientY: 1, preventDefault() { }, stopPropagation() { } });
const item = (text) => query(sec, 'button', true).find(b => b.textContent === text);
if (!item('Trace') || !item('History…')) fail('a card has no menu');
item('Drill into this').click();
await wait(50);
if (card('panel') || !card('device:tower')) fail('drilling into a PDU does not narrow the map to it');
const modes = query(sec, 'select', true)[0];
modes.value = 'sankey'; modes.onchange();
if (query(sec, '.pm-pane', true).length || !query(sec, '.sankey-svg', true).length) fail('leaving Map does not draw the Sankey');

// Layout: no two cards overlap, and every cable has a route.
for (let i = 1; i <= 24; i++) { node(`p${i}`, `B1-${i}`, 'solar', 100); link(`p${i}`, 'string', 100); }
node('string', 'B1', 'solar', 2400); link('string', 'inv', 2400);
node('inv', 'Inverter', 'inverter', 2000); link('inv', 'panel', 2000);
node('grid', 'Grid', 'grid', 100); link('grid', 'inv', 100);
node('grid#export', 'Grid (export)', 'grid', 900); link('inv', 'grid#export', 900);
node('grid#untracked', 'Grid: Untracked', 'unmeasured', 0); link('grid', 'grid#untracked', 0);
node('battery', 'Battery', 'battery', 400); link('battery', 'inv', 400);
const map = sandbox.powerMap(graph, devices);
for (const pane of [[], [900, 900], [1600, 700], [1400, 550, 'across'], [900, 900, 'across']]) {
const at = sandbox.pmLayout(map, ...pane), across = pane[2] === 'across';
const boxes = [...at.box.entries()];
if (boxes.length !== map.nodes.length) fail(`${map.nodes.length} cards, ${boxes.length} placed`);
for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
  const [a, p] = boxes[i], [b, q] = boxes[j];
  if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) fail(`${a} and ${b} overlap`);
}
if (at.routes.some(r => r.turns.length < 2 || r.turns.flat().some(v => !Number.isFinite(v)))) fail('a cable has no route');
map.edges.forEach((e, i) => map.edges.forEach((f, j) => {
  if (i < j && e.outlet != null && f.outlet != null && Math.abs(at.routes[i].x - at.routes[j].x) < 120 && Math.abs(at.routes[i].y - at.routes[j].y) < 18)
    fail(`the pills of outlets ${e.outlet} and ${f.outlet} overlap`);
}));
// Regions hold only their own cards and do not overlap.
at.regions.forEach((r, i) => at.regions.slice(i + 1).forEach(q => {
  const cross = r.x < q.x + q.w && q.x < r.x + r.w && r.y < q.y + q.h && q.y < r.y + r.h;
  const holds = (a, b) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
  if (cross && !holds(r, q) && !holds(q, r)) fail(`the regions ${r.id} and ${q.id} overlap`);
}));
boxes.forEach(([id, b]) => at.regions.forEach(r => {
  if (b.x < r.x + r.w && r.x < b.x + b.w && b.y < r.y + r.h && r.y < b.y + b.h && !(b.x >= r.x && b.x + b.w <= r.x + r.w && b.y >= r.y && b.y + b.h <= r.y + r.h)) fail(`${id} lies across the border of ${r.id}`);
}));
const region = (id) => at.regions.find(r => r.id === id) || fail(`no region ${id}: ${at.regions.map(r => r.id).join(', ')}`);
const isIn = (id, r) => { const b = at.box.get(id); return b.x >= r.x && b.x < r.x + r.w && b.y >= r.y && b.y < r.y + r.h; };
if (!isIn('p1', region('region:solar')) || !isIn('string', region('region:solar')) || isIn('panel', region('region:solar'))) fail('the solar region does not hold the solar nodes');
if (!isIn('b1', region('region:panel')) || !isIn('device:kube06', region('region:panel'))) fail('the panel region does not hold what the panel feeds');
for (const [side, id] of [['grid-import', 'grid'], ['grid-import', 'grid#untracked'], ['grid-export', 'grid#export'], ['battery', 'battery']]) if (!isIn(id, region(`region:${side}:inv`))) fail(`${id} is not in the ${side} region`);
const inv = at.box.get('inv');
if (!(region('region:grid-export:inv').x > inv.x + inv.w)) fail('grid export is not right of the inverter');
for (const side of ['grid-import', 'battery']) { const r = region(`region:${side}:inv`); if (!(r.x + r.w < inv.x)) fail(`${side} is not left of the inverter`); }
map.edges.forEach((e) => { if ([e.from, e.to].some(id => /^(grid|battery)/.test(id))) return; const [a, b] = [at.box.get(e.from), at.box.get(e.to)]; if (across ? a.x >= b.x : a.y >= b.y) fail(`${e.from} is drawn past ${e.to}`); });
// No cable runs through a card it does not belong to.
map.edges.forEach((e, i) => at.routes[i].turns.slice(1).forEach((q, k) => {
  const p = at.routes[i].turns[k];
  boxes.forEach(([id, b]) => {
    if (Math.max(p[0], q[0]) > b.x + 1 && Math.min(p[0], q[0]) < b.x + b.w - 1 && Math.max(p[1], q[1]) > b.y + 1 && Math.min(p[1], q[1]) < b.y + b.h - 1) fail(`the cable ${e.from} to ${e.to} runs through ${id}`);
  });
}));
}
// Series inputs chain; parallel strings share a region.
{
  const n = [{ id: 'mppt', label: 'MPPT', kind: 'node', value: 90, inputWiring: 'parallel' }, { id: 'pv', label: 'Solar', kind: 'solar', value: 90 }], l = [{ source: 'mppt', target: 'pv', value: 90, known: true }], order = [];
  for (const s of ['x', 'y']) {
    n.push({ id: s, label: s, kind: 'solar', value: 45, inputWiring: 'series' }); l.push({ source: s, target: 'mppt', value: 45, known: true });
    for (const i of [3, 1, 2]) { n.push({ id: s + i, label: s + i, kind: 'solar', value: i === 2 ? null : 20 }); l.push({ source: s + i, target: s, value: i === 2 ? 0 : 20, known: i !== 2 }); order.push({ source: s + i, target: s }); }
  }
  const chain = (m) => m.edges.filter(e => e.series && e.from.startsWith('x')).map(e => `${e.from}>${e.to}:${e.value}`).sort().join(' ');
  const pv = sandbox.powerMap({ nodes: n, links: l }, [], order);
  if (chain(pv) !== 'x1>x2:40 x2>x:40 x3>x1:20') fail(`the panels are not chained in link order: ${chain(pv)}`);
  if (chain(sandbox.powerMap({ nodes: n, links: l }, [], order, 'current')) !== 'x1>x2:20 x2>x:20 x3>x1:20') fail('panels in series do not share one current');
  for (const pane of [[], [900, 900], [400, 900], [1400, 550, 'across']]) {
    const at = sandbox.pmLayout(pv, ...pane), titles = at.regions.map(r => r.title).sort().join(', ');
    if (titles !== '2 in parallel, Solar') fail(`the wiring is not shown: ${titles}`);
    if (at.box.size !== n.length || at.routes.some((r, i) => r.turns.length < 2 && !pv.edges[i].framed)) fail('a string is not drawn');
    // A string frames its panels; its cable leaves from the frame.
    const x = at.box.get('x'), out = at.routes[pv.edges.findIndex(e => e.from === 'x')].turns[0];
    if ([1, 2, 3].map(i => at.box.get('x' + i)).some(p => p.x < x.x || p.y < x.y || p.x + p.w > x.x + x.w || p.y + p.h > x.y + x.h)) fail('a string does not frame its panels');
    if (Math.abs(pane[2] ? out[0] - x.x - x.w : out[1] - x.y - x.h) > 1) fail('the cable of a string does not leave from its frame');
  }
}
// Cables do not cross where avoidable.
{
  const legs = (r) => r.turns.slice(1).map((p, k) => [Math.min(p[0], r.turns[k][0]), Math.min(p[1], r.turns[k][1]), Math.max(p[0], r.turns[k][0]), Math.max(p[1], r.turns[k][1])]);
  const n = [], l = [], add = (id, kind, value, more) => n.push({ id, label: id, kind, value, ...more }), join = (source, target, value) => l.push({ source, target, value, known: true });
  add('Solar', 'solar', 12600); add('inv', 'inverter', 12600); join('Solar', 'inv', 12600);
  for (const [id, value] of [['MPPT_1', 2790], ['MPPT_2', 7010], ['MPPT_3', 2760]]) { add(id, 'node', value); join(id, 'Solar', value); }
  for (const [id, to, watts] of [['B1', 'MPPT_2', 348], ['B2', 'MPPT_2', 350], ['C1', 'MPPT_3', 309]]) {
    add(id, 'solar', watts * 12, { inputWiring: 'series' }); join(id, to, watts * 12);
    for (let i = 1; i <= 12; i++) { add(`${id}-${i}`, 'solar', watts); join(`${id}-${i}`, id, watts); }
  }
  const pv = sandbox.powerMap({ nodes: n, links: l }, []);
  pv.edges.forEach(e => { e.room = Math.max(4, e.value / 500); });
  for (const pane of [[], [1500, 800], [900, 900], [400, 900], [1400, 550, 'across']]) {
    const at = sandbox.pmLayout(pv, ...pane);
    at.routes.forEach((a, i) => at.routes.slice(i + 1).forEach((b, k) => {
      const [p, q] = [pv.edges[i], pv.edges[i + 1 + k]];
      if (legs(a).some(s => legs(b).some(t => s[0] < t[2] + 1 && t[0] < s[2] + 1 && s[1] < t[3] + 1 && t[1] < s[3] + 1)))
        fail(`the cable of ${p.from} meets the cable of ${q.from} at ${pane.join(' by ')}`);
    }));
  }
}
// Series and parallel are offered on the DC side only.
{
  const kinds = { pv: 'solar', mppt: 'node', inv: 'inverter', grid: 'grid', bat: 'battery', panel: 'panel', load: 'node' };
  const dc = sandbox.dcSide(id => kinds[id], [['pv', 'mppt'], ['mppt', 'inv'], ['grid', 'inv'], ['inv', 'bat'], ['inv', 'panel'], ['panel', 'load']].map(([From, To]) => ({ From, To })));
  if ([...dc].sort().join() !== 'bat,mppt,pv') fail(`the DC side is ${[...dc].join(', ')}`);
}
// Auto takes whichever way is larger.
for (const pane of [[1800, 500], [600, 1500]]) {
  const z = (way) => { const at = sandbox.pmLayout(map, ...pane, way); return Math.min(pane[0] / at.width, pane[1] / at.height); };
  if (z('auto') < Math.max(z('down'), z('across')) / 1.03) fail(`auto does not take the larger way at ${pane.join(' by ')}`);
}
const wide = sandbox.pmLayout(map), fitted = sandbox.pmLayout(map, 900, 900);
if (!(fitted.width < wide.width)) fail('a crowded node does not stack its loads');

console.log('power map: outlets, feeds, states, idle loads, widths, regions, zoom, pan and layout');
process.exit(0);
