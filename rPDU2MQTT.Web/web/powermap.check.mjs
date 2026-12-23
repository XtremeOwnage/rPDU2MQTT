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
    : url.includes('/api/flow/devices') ? { ok: true, devices, wiring: [{ source: 'panel', target: 'pdu:strip-off' }] }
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
if (!text(card('device:kube06')).includes('0.27 kWh today')) fail(`today's energy is not shown: ${text(card('device:kube06'))}`);
for (const [id, want] of [['device:kube06', 'on'], ['device:old nas', 'off'], ['device:nas', 'warn'], ['device:ups', 'bad'], ['device:pair', 'warn'], ['pdu:gone', 'none'], ['device:attic', 'none']])
  if (statusOf(id) !== want) fail(`${id} reads ${statusOf(id)}, not ${want}`);

// A new reading lands on the drawing already there.
const before = card('device:kube06');
nodes.find(n => n.id === 'outlet:rack-1:3').value = 31;
query(getEl('nav'), 'a', true).find(a => a.dataset.label === 'Flow').click();
await wait(150);
if (card('device:kube06') !== before) fail('a new reading redrew the map');
if (!pills().includes('Outlet 4 · 31 W')) fail(`the pill did not follow the reading: ${pills().join(', ')}`);

// A load that drops to zero stays, and so does a link the graph leaves out at zero.
const kube = nodes.find(n => n.id === 'outlet:rack-1:3');
kube.value = 0;
query(getEl('nav'), 'a', true).find(a => a.dataset.label === 'Flow').click();
await wait(150);
if (card('device:kube06') !== before) fail('a load going idle redrew the map');
kube.value = 24;
const wired = sandbox.powerMap({ ...graph, links: links.filter(l => l.target !== 'b1') }, devices, [{ source: 'panel', target: 'b1' }]);
if (!wired.edges.some(e => e.to === 'b1' && e.value === 0)) fail('a link left out at zero is not drawn');

// The wheel zooms about the pointer, a drag pans, and a drag is not a click.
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
node('string', 'B1', 'solar', 2400); link('string', 'panel', 2400);
const map = sandbox.powerMap(graph, devices);
for (const pane of [[], [900, 900], [1600, 700]]) {
const at = sandbox.pmLayout(map, ...pane);
const boxes = [...at.box.entries()];
if (boxes.length !== map.nodes.length) fail(`${map.nodes.length} cards, ${boxes.length} placed`);
for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
  const [a, p] = boxes[i], [b, q] = boxes[j];
  if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) fail(`${a} and ${b} overlap`);
}
if (at.routes.some(r => !r.d || /NaN|undefined/.test(r.d))) fail('a cable has no route');
map.edges.forEach((e, i) => map.edges.forEach((f, j) => {
  if (i < j && e.outlet != null && f.outlet != null && Math.abs(at.routes[i].x - at.routes[j].x) < 100 && Math.abs(at.routes[i].y - at.routes[j].y) < 18)
    fail(`the pills of outlets ${e.outlet} and ${f.outlet} overlap`);
}));
map.edges.forEach((e) => { if (at.box.get(e.from).y >= at.box.get(e.to).y) fail(`${e.from} is drawn below ${e.to}`); });
// No cable runs through a card it does not belong to.
map.edges.forEach((e, i) => at.routes[i].turns.slice(1).forEach((q, k) => {
  const p = at.routes[i].turns[k];
  boxes.forEach(([id, b]) => {
    if (Math.max(p[0], q[0]) > b.x + 1 && Math.min(p[0], q[0]) < b.x + b.w - 1 && Math.max(p[1], q[1]) > b.y + 1 && Math.min(p[1], q[1]) < b.y + b.h - 1) fail(`the cable ${e.from} to ${e.to} runs through ${id}`);
  });
}));
}
const wide = sandbox.pmLayout(map), fitted = sandbox.pmLayout(map, 900, 900);
if (!(fitted.width < wide.width)) fail('a crowded node does not stack its loads');

console.log('power map: outlets, feeds, states, idle loads, zoom, pan and layout');
process.exit(0);
