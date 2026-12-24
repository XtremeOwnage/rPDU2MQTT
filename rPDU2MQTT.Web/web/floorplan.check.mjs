import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom, query, pickRange } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
const page = (f) => readFile(new URL('../../plugins/rPDU2MQTT.Plugin.Locations/wwwroot/floor-plans.' + f, import.meta.url), 'utf8');
const pageJs = await page('js'), css = await page('css');
const pages = [{ id: 'floor-plans', title: 'Floor Plans', group: 'Energy Flow', icon: '⌗', configSection: 'Plugins.locations' }];
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8')).filter(n => n.key !== '_README');
const fail = (m) => { console.error('floor plan check FAILED: ' + m); process.exit(1); };
const wait = (ms) => new Promise(r => setTimeout(r, ms));

const rect = (x1, y1, x2, y2) => [{ X: x1, Y: y1 }, { X: x2, Y: y1 }, { X: x2, Y: y2 }, { X: x1, Y: y2 }];
const config = {
  History: { Enabled: false },
  Gui: { DistanceUnits: 'imperial' },
  Plugins: {
    locations: {
      Sites: [{
        Id: 'home', Name: 'Home',
        Floors: [{
          Id: 'ground', Name: 'Ground', Level: 0, Width: 1000, Height: 700, Image: '',
          Rooms: [
            { Id: 'kitchen', Name: 'Kitchen', Shape: rect(0, 0, 400, 300) },
            { Id: 'office', Name: 'Office', Shape: rect(400, 0, 800, 300) },
            { Id: 'garage', Name: 'Garage', Shape: [] },
          ],
          Areas: [{ Id: 'front', Name: 'Front', Rooms: ['kitchen', 'office'], Shape: [] }],
        }],
      }],
      Placements: [{ Id: 'fridge', Kind: 'appliance', Label: 'Fridge', Room: 'kitchen', Floor: 'ground', X: 100, Y: 100, Circuit: 'main/B06', Node: 'plug_fridge' }],
    },
  },
  EnergyFlow: {
    Nodes: [{ Id: 'desk', Label: 'Desk', Tags: ['office'] }],
    Links: [],
    Panels: [{ Id: 'main', Name: 'Main Panel', Slots: 12, Breakers: [{ Slot: 6, Number: 'B06', Description: 'Kitchen', Ext: { locations: { Rooms: ['kitchen'] } } }] }],
    Clamps: [{ Panel: 'main', Breaker: 'B06', Channel: 'ch5' }],
  },
};

const loc = () => config.Plugins.locations;

const places = [
  { id: 'home', name: 'Home', kind: 'site', site: 'home', floor: null, value: 500, state: 'known', nodes: [], missing: [], split: [] },
  { id: 'ground', name: 'Ground', kind: 'floor', site: 'home', floor: 'ground', value: 500, state: 'known', nodes: [], missing: [], split: [] },
  { id: 'kitchen', name: 'Kitchen', kind: 'room', site: 'home', floor: 'ground', value: 300, state: 'known', nodes: [{ id: 'ch5', label: 'N30 1-5' }], missing: [], split: [] },
  { id: 'office', name: 'Office', kind: 'room', site: 'home', floor: 'ground', value: null, state: 'unknown', nodes: [{ id: 'printer', label: 'Printer' }], missing: [{ id: 'printer', label: 'Printer' }], split: [] },
  { id: 'garage', name: 'Garage', kind: 'room', site: 'home', floor: 'ground', value: null, state: 'unmetered', nodes: [], missing: [], split: [] },
  { id: 'front', name: 'Front', kind: 'area', site: 'home', floor: 'ground', value: null, state: 'unknown', nodes: [], missing: [{ id: 'printer', label: 'Printer' }], split: [] },
];
const circuits = [{
  ref: 'main/B06', panel: 'main', panelName: 'Main Panel', number: 'B06', description: 'Kitchen', amps: 20, state: 'identified',
  node: 'ch5', channels: ['ch5'], power: 500, current: 8, gap: 'none', devices: [{ node: 'plug_fridge', label: 'Fridge plug', value: 150 }],
  remainder: 350, remainderState: 'known', exceeded: false, rooms: ['kitchen'], placements: ['fridge'],
}];
const nodes = [
  { id: 'ch5', label: 'N30 1-5', kind: 'breaker', value: 500, location: 'kitchen', placed: 'kitchen', circuit: null },
  { id: 'plug_fridge', label: 'Fridge plug', kind: 'load', value: 150, location: 'kitchen', placed: 'kitchen', circuit: null },
];
const locations = (loc) => ({
  ok: true, metric: 'realpower', units: 'W', problems: [], message: null, places, circuits, nodes,
  placements: (loc?.Placements || []).map(p => ({ id: p.Id, value: p.Node === 'plug_fridge' ? 150 : null, circuitKnown: p.Circuit === 'main/B06' })),
});
const migrateTags = [{ tag: 'office', count: 1, suggest: 'room', id: 'office', name: 'Office' }, { tag: 'critical', count: 2, suggest: 'skip', id: 'critical', name: 'Critical' }];
const migratePlan = {
  creates: [{ id: 'laundry', name: 'Laundry', kind: 'room', floor: 'ground', tag: 'laundry' }],
  nodes: [{ node: 'desk', location: 'office', tags: ['office'], note: null }],
  rules: [{ match: 'outlet:rack:*', location: 'office', tag: 'office' }],
  removeTags: ['office'],
  skipped: [{ what: "room 'office'", why: 'Already exists as a room.' }],
};
const posted = {};
const asked = [];
const haPlan = {
  rooms: [{ room: 'kitchen', name: 'Kitchen', action: 'create', areaId: null, areaName: null, why: 'No area of this name exists, so one is created.' }],
  devices: [{ deviceId: 'd1', deviceName: 'Fridge plug', roomId: 'kitchen', room: 'Kitchen', action: 'set', currentArea: null, why: "Put in 'Kitchen'." }],
  leftAlone: [{ areaId: 'attic', name: 'Attic' }],
};

const { sandbox, getEl } = makeDom({
  bodies: (url, opts) => {
    // The plugin's actions answer as { ok, result }.
    const action = (result) => ({ ok: true, result });
    if (url.includes('/api/integrations/locations/totals')) {
      asked.push(url);
      const body = locations(JSON.parse(opts.body).Plugins?.locations);
      // A past moment: the kitchen circuit as history held it then.
      return action(url.includes('at=') ? { ...body, historical: true, at: '2026-08-03T19:30:00Z', source: 'prometheus', circuits: circuits.map(c => ({ ...c, current: 17 })) } : body);
    }
    if (url.includes('/api/integrations/locations/load-series')) {
      asked.push(url);
      return action({ ok: true, source: 'prometheus', at: ['2026-08-03T00:00:00Z', '2026-08-03T12:00:00Z', '2026-08-03T23:59:00Z'], circuits: [{ ref: 'main/B06', amps: 20, values: [4, 17, null] }] });
    }
    if (url.includes('/api/integrations/locations/migrate')) { const b = JSON.parse(opts.body); posted.migrate = b; return action({ ok: true, tags: migrateTags, plan: b.mappings ? migratePlan : { creates: [], nodes: [], rules: [], removeTags: [], skipped: [] } }); }
    if (url.includes('/api/integrations/locations/areas-preview')) return action({ ok: true, plan: haPlan });
    if (url.includes('/api/integrations/locations/areas-apply')) return action({ ok: true, plan: haPlan, linked: { kitchen: 'area_kitchen' }, failed: [], message: 'Published 1 room(s) as areas.' });
    if (url.includes('/api/plans/storage')) return { ok: true, where: 'the directory /app/plans', limits: 'PNG, JPEG, WebP or SVG, up to 10 MB.', persistent: false, configWritable: true, why: 'No plan storage is configured, so uploaded plan images are lost when it restarts.' };
    if (url.endsWith('/api/integrations/locations/pages/floor-plans.js')) return pageJs;
    if (url.endsWith('/api/integrations/locations/pages/floor-plans.css')) return css;
    if (url.endsWith('/api/integrations')) return { ok: true, integrations: [{ id: 'locations', pages }] };
    if (url.includes('/api/schema')) return schema;
    if (url.includes('/api/instances')) return { ok: true, instances: [] };
    if (url.includes('/api/config')) return config;
    if (url.includes('/api/flow')) return { ok: true, nodes, links: [] };
    return { ok: true };
  },
});
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'app.js' });
await wait(50);

const lib = vm.runInContext('(function () {\n' + pageJs.replace(/\nreturn mount;\n?$/, '\nreturn { planSnap, planShapeAt, planContains, planRect, planCentroid, planParseLen, planFmtLen, planUnitSystem, planHistory, planSolve, planCornerAngle, planUnion, planRefsAfterMerge, planFaces, planJoin, planArea, planWallMass, planInset, planLabelPoint };\n') + '})()', sandbox);
const { planSnap, planShapeAt, planContains, planRect, planCentroid, planParseLen, planFmtLen, planUnitSystem, planHistory, planUnion, planRefsAfterMerge, planFaces, planJoin, planArea, planWallMass, planInset, planLabelPoint } = lib;
const ring = [rect(0, 0, 300, 100), rect(0, 200, 300, 300), rect(0, 100, 100, 200), rect(200, 100, 300, 200)];
const hole = planFaces(ring).filter(f => !planShapeAt(ring.map((r, i) => ({ Id: 'r' + i, Shape: r })), f.at));
if (hole.length !== 1 || Math.abs(Math.abs(planArea(hole[0].shape)) - 10000) > 1) fail(`the space enclosed by rooms was not found: ${JSON.stringify(hole)}`);
const cut = planFaces([rect(0, 0, 200, 100), rect(150, 0, 250, 100)]);
if (cut.length !== 3 || planJoin(cut.map(f => f.shape))?.length !== 4) fail(`overlapping outlines did not cut into three regions that join back up: ${JSON.stringify(cut)}`);
const ell = planUnion(rect(0, 0, 400, 100), rect(300, 100, 400, 300));
if (!ell || ell.length !== 6) fail(`an L-shaped merge came out wrong: ${JSON.stringify(ell)}`);
const strip = planUnion(rect(0, 0, 400, 100), rect(400, 0, 600, 100));
if (!strip || strip.length !== 4 || planRect({ X: 0, Y: 0 }, { X: 600, Y: 100 }).some(q => !strip.some(r => r.X === q.X && r.Y === q.Y))) fail(`two rooms end to end did not merge into one box: ${JSON.stringify(strip)}`);
if (planUnion(rect(0, 0, 100, 100), rect(200, 0, 300, 100))) fail('rooms apart were merged');
if (planUnion(rect(0, 0, 200, 100), rect(100, 0, 300, 100))) fail('overlapping rooms were merged');
const mc = planRefsAfterMerge([
  { Id: 'h', Kind: 'horizontal', Refs: [{ Room: 'b', Edge: 2 }] },
  { Id: 's', Kind: 'horizontal', Refs: [{ Room: 'a', Edge: 1 }] },
  { Id: 'c', Kind: 'colinear', Refs: [{ Room: 'a', Edge: 0 }, { Room: 'b', Edge: 0 }] },
], 'a', 'b', { a: rect(0, 0, 400, 100), b: rect(400, 0, 600, 100) }, strip).constraints;
if (mc.length !== 1 || mc[0].Id !== 'h' || mc[0].Refs[0].Room !== 'a') fail(`constraints were not carried over a merge: ${JSON.stringify(mc)}`);
if (typeof planSnap !== 'function') fail('the plan geometry is not in the plugin page');
const office = rect(400, 0, 800, 300);
const s1 = planSnap({ X: 405, Y: 4 }, [office], 12, 10);
if (s1.to !== 'corner' || s1.pt.X !== 400 || s1.pt.Y !== 0) fail(`a point beside a corner did not snap to it: ${JSON.stringify(s1)}`);
const s2 = planSnap({ X: 395, Y: 150 }, [office], 12, 10);
if (s2.to !== 'edge' || s2.pt.X !== 400 || s2.pt.Y !== 150) fail(`a point beside an edge did not snap onto it: ${JSON.stringify(s2)}`);
const s3 = planSnap({ X: 386, Y: 147 }, [office], 12, 10, 11.4);
if (s3.to !== 'edge' || Math.abs(s3.pt.X - 388.6) > 0.01 || s3.pt.Y !== 150) fail(`a point beside a room did not snap to the far face of its wall: ${JSON.stringify(s3)}`);
const s4 = planSnap({ X: 386, Y: 147 }, [office.slice().reverse()], 12, 10, 11.4);
if (Math.abs(s4.pt.X - 388.6) > 0.01) fail(`the wall face depends on which way the room was drawn: ${JSON.stringify(s4)}`);
const s5 = planSnap({ X: 412, Y: 150 }, [office], 12, 10, 11.4);
if (s5.pt.X !== 400) fail(`a point inside a room snapped to the outside face of its wall: ${JSON.stringify(s5)}`);
if (!planContains(office, { X: 500, Y: 100 }) || planContains(office, { X: 100, Y: 100 })) fail('containment is wrong');
if (planShapeAt([{ Id: 'office', Shape: office }, { Id: 'closet', Shape: rect(420, 20, 480, 80) }], { X: 450, Y: 50 })?.Id !== 'closet') fail('a point in a closet inside a room is not in the closet');
{
  const L = [{ X: 0, Y: 0 }, { X: 400, Y: 0 }, { X: 400, Y: 40 }, { X: 40, Y: 40 }, { X: 40, Y: 400 }, { X: 0, Y: 400 }];
  const at = planLabelPoint(L);
  if (!planContains(L, at)) fail(`an L-shaped room's name fell outside it: ${JSON.stringify(at)}`);
  const r = planLabelPoint(planRect({ X: 0, Y: 0 }, { X: 100, Y: 50 }));
  if (Math.abs(r.X - 50) > 1 || Math.abs(r.Y - 25) > 1) fail(`a rectangle's name is not at its middle: ${JSON.stringify(r)}`);
}
const c = planCentroid(planRect({ X: 0, Y: 0 }, { X: 100, Y: 50 }));
if (c.X !== 50 || c.Y !== 25) fail(`the centre of a rectangle is not its middle: ${JSON.stringify(c)}`);
const near = (a, b) => Math.abs(a - b) < 1e-6;
const ft = 0.3048, inch = 0.0254;
[[`12' 6"`, 12 * ft + 6 * inch], ['12ft 6in', 12 * ft + 6 * inch], ['12 6', 12 * ft + 6 * inch], ['150"', 150 * inch], ['12', 12 * ft], ['12′ 6″', 12 * ft + 6 * inch]]
  .forEach(([t, m]) => { if (!near(planParseLen(t, 'imperial'), m)) fail(`"${t}" did not read as ${m} m: ${planParseLen(t, 'imperial')}`); });
[['3.75 m', 3.75], ['3m 75cm', 3.75], ['375 cm', 3.75], ['3750mm', 3.75], ['3.75', 3.75], ['3,75', 3.75]]
  .forEach(([t, m]) => { if (!near(planParseLen(t, 'metric'), m)) fail(`"${t}" did not read as ${m} m: ${planParseLen(t, 'metric')}`); });
if (planParseLen('twelve', 'imperial') !== null) fail('nonsense read as a length');
if (planFmtLen(12 * ft + 6 * inch, 'imperial') !== '12′ 6″') fail(`12 ft 6 in was written ${planFmtLen(12 * ft + 6 * inch, 'imperial')}`);
if (planFmtLen(4.5 * inch, 'imperial') !== '4½″' || !near(planParseLen('4½"', 'imperial'), 4.5 * inch)) fail(`a wall's thickness is not written or read to the half inch: ${planFmtLen(4.5 * inch, 'imperial')}`);
const wm = planWallMass([{ Id: 'a', Shape: rect(0, 0, 100, 100) }, { Id: 'b', Shape: rect(100, 0, 200, 50) }]);
if (wm.filter(w => w.shared).length !== 2 || wm.filter(w => w.shared && w.draw).length !== 1 || wm.filter(w => !w.shared).length !== 7) fail(`the walls between and around two rooms are wrong: ${JSON.stringify(wm)}`);
const ins = planInset(rect(0, 0, 100, 100), [0, 5, 0, 0]);
if (ins[1].X !== 95 || ins[2].X !== 95 || ins[0].X !== 0) fail(`a room's inside is not inset from its shared wall: ${JSON.stringify(ins)}`);
if (planFmtLen(0.85, 'metric') !== '85 cm' || planFmtLen(3.75, 'metric') !== '3.75 m') fail('metric lengths are not written as a tape reads them');
if (planUnitSystem('auto', 'en-US') !== 'imperial' || planUnitSystem('auto', 'en-GB') !== 'metric' || planUnitSystem('metric', 'en-US') !== 'metric') fail('the unit setting is not followed');
const box = { v: 1 };
const h = planHistory(() => box, v => { box.v = v.v; });
h.push(); box.v = 2; h.push(); box.v = 3;
h.undo(); if (box.v !== 2) fail('undo did not go back one step');
h.undo(); if (box.v !== 1) fail('undo did not go back two steps');
h.redo(); if (box.v !== 2) fail('redo did not come forward');
h.push(); box.v = 9; if (h.canRedo()) fail('a new change did not clear what could be redone');

// --- The constraint solver ---
const { planSolve } = lib;
const sq = () => ({ Id: 'a', Shape: rect(0, 0, 400, 300) });
const near1 = (a, b) => Math.abs(a - b) <= 1;
{
  const a = sq();
  const r = planSolve([a], [{ Id: 'c', Kind: 'length', Refs: [{ Room: 'a', Edge: 0 }], Value: 500 }], new Set(['a#0', 'a#3']));
  if (!near1(Math.hypot(a.Shape[1].X - a.Shape[0].X, a.Shape[1].Y - a.Shape[0].Y), 500) || r.unmet.length) fail(`a fixed length did not hold: ${JSON.stringify(a.Shape)}`);
  if (a.Shape[0].X !== 0 || a.Shape[0].Y !== 0) fail('a held corner moved');
}
{
  const a = { Id: 'a', Shape: [{ X: 0, Y: 0 }, { X: 100, Y: 12 }, { X: 60, Y: 90 }] };
  planSolve([a], [{ Id: 'h', Kind: 'horizontal', Refs: [{ Room: 'a', Edge: 0 }] }]);
  if (!near1(a.Shape[0].Y, a.Shape[1].Y)) fail(`a level wall is not level: ${JSON.stringify(a.Shape)}`);
}
{
  const a = { Id: 'a', Shape: [{ X: 0, Y: 0 }, { X: 100, Y: 0 }, { X: 60, Y: 90 }] };
  planSolve([a], [{ Id: 'g', Kind: 'angle', Refs: [{ Room: 'a', Corner: 1 }], Value: 90 * Math.sign(lib.planCornerAngle(a, 1)) }], new Set(['a#0', 'a#1']));
  if (!near1(Math.abs(lib.planCornerAngle(a, 1)), 90)) fail(`a square corner is not square: ${lib.planCornerAngle(a, 1)}`);
}
{
  const a = { Id: 'a', Shape: rect(0, 0, 100, 100) }, b = { Id: 'b', Shape: [{ X: 200, Y: 0 }, { X: 300, Y: 30 }, { X: 300, Y: 100 }, { X: 200, Y: 100 }] };
  planSolve([a, b], [{ Id: 'p', Kind: 'perpendicular', Refs: [{ Room: 'a', Edge: 0 }, { Room: 'b', Edge: 0 }] }], new Set(['a#0', 'a#1', 'a#2', 'a#3']));
  const d = Math.atan2(b.Shape[1].Y - b.Shape[0].Y, b.Shape[1].X - b.Shape[0].X) * 180 / Math.PI;
  if (!near1(Math.abs(d), 90)) fail(`two walls held square are not: ${d}°`);
}
{
  const a = { Id: 'a', Shape: rect(0, 0, 100, 100) }, b = { Id: 'b', Shape: rect(150, 10, 250, 110) };
  planSolve([a, b], [{ Id: 'l', Kind: 'colinear', Refs: [{ Room: 'a', Edge: 0 }, { Room: 'b', Edge: 0 }] }], new Set(['a#0', 'a#1', 'a#2', 'a#3']));
  if (!near1(b.Shape[0].Y, 0) || !near1(b.Shape[1].Y, 0)) fail(`two walls held in line are not: ${JSON.stringify(b.Shape)}`);
}
{
  const a = { Id: 'a', Shape: rect(0, 0, 400, 300) }, b = { Id: 'b', Shape: rect(400, 0, 800, 300) };
  planSolve([a, b], [{ Id: 'k', Kind: 'length', Refs: [{ Room: 'a', Edge: 0 }], Value: 450 }], new Set(['a#0', 'a#3', 'b#1', 'b#2']));
  if (!near1(a.Shape[1].X, 450) || !near1(b.Shape[0].X, 450)) fail(`a shared corner did not move in both rooms: ${a.Shape[1].X}, ${b.Shape[0].X}`);
}
{
  const a = { Id: 'a', Shape: rect(0, 0, 400, 300), Locked: true };
  const r = planSolve([a], [{ Id: 'k', Kind: 'length', Refs: [{ Room: 'a', Edge: 0 }], Value: 500 }]);
  if (a.Shape[1].X !== 400) fail('a locked room was moved by a constraint');
  if (!r.unmet.includes('k')) fail('a constraint a lock prevents is not reported as unmet');
  const b = { Id: 'b', Shape: rect(0, 0, 400, 300) };
  const c = planSolve([b], [{ Id: 'x', Kind: 'length', Refs: [{ Room: 'b', Edge: 0 }], Value: 500 }, { Id: 'y', Kind: 'length', Refs: [{ Room: 'b', Edge: 0 }], Value: 300 }]);
  if (!c.unmet.length) fail('two lengths for one wall are not reported as conflicting');
}

{
  const two = { Id: 'two', Shape: rect(350, 200, 650, 400) }, four = { Id: 'four', Shape: rect(350, 50, 650, 200) };
  const before = JSON.parse(JSON.stringify([two, four]));
  two.Shape = rect(350, 200, 750, 400);
  planSolve([two, four], [], new Set(['two#0', 'two#1', 'two#2', 'two#3']), 120, { before, hold: ['two'] });
  if (JSON.stringify(four.Shape) !== JSON.stringify(rect(350, 50, 750, 200))) fail(`the room above did not follow the wall it shares: ${JSON.stringify(four.Shape)}`);
}
{
  const a = { Id: 'a', Shape: rect(0, 0, 100, 100) }, b = { Id: 'b', Shape: rect(130, 20, 230, 120) };
  const join = [{ Id: 'j', Kind: 'coincident', Refs: [{ Room: 'a', Corner: 1 }, { Room: 'b', Corner: 0 }] }];
  const before = planSolve([a, b], join, new Set(), 0);
  if (!before.unmet.includes('j')) fail('two corners apart are not reported as unjoined');
  const r = planSolve([a, b], join, new Set(['a#0', 'a#1', 'a#2', 'a#3']), 120, { hold: [] });
  if (r.unmet.length || b.Shape[0].X !== 100 || b.Shape[0].Y !== 0 || a.Shape[1].X !== 100) fail(`joining did not bring the second corner to the first: ${JSON.stringify(b.Shape)}`);
  if (b.Shape[1].Y !== 0 || b.Shape[3].X !== 100) fail(`the joined room did not stay square: ${JSON.stringify(b.Shape)}`);
  a.Shape = rect(0, 50, 100, 150);
  planSolve([a, b], join, new Set(['a#0', 'a#1', 'a#2', 'a#3']), 120, { hold: ['a'] });
  if (b.Shape[0].X !== 100 || b.Shape[0].Y !== 50) fail(`a joined room did not follow the room it is joined to: ${JSON.stringify(b.Shape)}`);
}
{
  // A corner on a wall stays on the wall's line.
  const a = { Id: 'a', Shape: rect(0, 0, 100, 100) }, b = { Id: 'b', Shape: rect(110, 30, 210, 130) };
  const r = planSolve([a, b], [{ Id: 'w', Kind: 'coincident', Refs: [{ Room: 'b', Corner: 0 }, { Room: 'a', Edge: 1 }] }], new Set(['a#0', 'a#1', 'a#2', 'a#3']), 120, { hold: [] });
  if (r.unmet.length || !near1(b.Shape[0].X, 100) || !near1(b.Shape[0].Y, 30)) fail(`a corner held on a wall is not on it: ${JSON.stringify(b.Shape)}`);
}
{
  const a = { Id: 'a', Shape: rect(0, 0, 200, 100) };
  const hv = [0, 1, 2, 3].map(i => ({ Id: `square_${i}`, Kind: i % 2 ? 'vertical' : 'horizontal', Refs: [{ Room: 'a', Edge: i }] }));
  a.Shape[2] = { X: 260, Y: 140 };
  planSolve([a], hv, new Set(['a#2']), 120, { hold: ['a'] });
  if (JSON.stringify(a.Shape) !== JSON.stringify(rect(0, 0, 260, 140))) fail(`a room held square did not stay a rectangle: ${JSON.stringify(a.Shape)}`);
}

// --- The page ---
const link = query(getEl('nav'), 'a', true).find(a => a.dataset.label === 'Floor Plans');
if (!link) fail('no Floor Plans page in the nav');
link.click();
await wait(100);
const sec = query(getEl('sections'), '.section', true).find(s => s.classList.contains('active'));
if (!sec) fail('clicking Floor Plans activated no section');
const svg = query(sec, 'svg.fp-svg');
if (!svg) fail('no plan drawn');
svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1060, height: 760 });
const at = (x, y) => ({ clientX: x + 30, clientY: y + 30 });
const buttons = (root = sec) => query(root, 'button', true);
const button = (text, root = sec) => buttons(root).find(b => (b.textContent || '').trim() === text);
const modeTab = (name) => query(sec, '.fp-layer', true).find(b => textOf(b) === name);
const toolBtn = (name) => query(sec, '.fp-tool', true).find(b => b.getAttribute('aria-label') === name);
const polygonFor = (room) => query(sec, 'polygon', true).find(p => p.dataset?.room === room);
const itemEl = (id) => query(sec, 'g', true).find(g => g.dataset?.item === id);
const labels = () => query(sec, 'text', true).map(t => t.textContent);
const side = () => query(sec, '.fp-side');
const sheet = () => query(getEl('overlay'), '.sheet');
const shut = () => getEl('overlay').onclick({ target: getEl('overlay') });
const textOf = (n) => (n?.textContent || '').replace(/\s+/g, ' ');
const key = (k, extra = {}) => sandbox.window.dispatch('keydown', { key: k, target: { tagName: 'BODY' }, preventDefault() { }, ...extra });
const floor = () => loc().Sites[0].Floors[0];
const roomById = (id) => floor().Rooms.find(r => r.Id === id);
const undoButton = () => buttons().find(b => b.getAttribute('aria-label') === 'Undo');
let pid = 1;
const tap = (target, x, y) => {
  const id = pid++;
  svg.dispatch('pointerdown', { ...at(x, y), pointerId: id, button: 0, target });
  svg.dispatch('pointerup', { ...at(x, y), pointerId: id, target });
};
const drag = (target, from, to, mods = {}) => {
  const id = pid++;
  svg.dispatch('pointerdown', { ...at(...from), pointerId: id, button: 0, target, ...mods });
  svg.dispatch('pointermove', { ...at((from[0] + to[0]) / 2, (from[1] + to[1]) / 2), pointerId: id, target, ...mods });
  svg.dispatch('pointermove', { ...at(...to), pointerId: id, target, ...mods });
  svg.dispatch('pointerup', { ...at(...to), pointerId: id, target, ...mods });
};

const kitchen = polygonFor('kitchen');
if (!kitchen?.classList.contains('is-known')) fail(`the kitchen is not shaded as known: ${kitchen?.className}`);
if (!/color-mix/.test(kitchen.style.fill || '')) fail(`the kitchen is not shaded by its reading: ${kitchen.style.fill}`);
if (!polygonFor('office')?.classList.contains('is-unknown')) fail('the office, waiting on a reading, is not drawn as unknown');
const tooSmall = labels();
if (tooSmall.some(t => /Kitchen\s*300 W/.test(t))) fail(`a 40px-wide kitchen kept a label wider than itself: ${JSON.stringify(tooSmall)}`);
svg.dispatch('wheel', { deltaX: 0, deltaY: -300, deltaMode: 0, preventDefault() { }, clientX: 50, clientY: 50 });
if (!labels().some(t => /Kitchen\s*300 W/.test(t))) fail(`the kitchen's label does not carry its reading: ${JSON.stringify(labels())}`);
if (!labels().some(t => /Office\s*no data/.test(t))) fail(`the office does not read "no data": ${JSON.stringify(labels())}`);
if (labels().some(t => /Office\s*0 W/.test(t))) fail('an unknown room is labelled 0 W');
key('0');
if (!/Garage\s*unmetered/.test(textOf(side()))) fail(`the garage is not listed as unmetered: ${textOf(side())}`);
const legend = textOf(query(sec, '.fp-legend'));
if (!/unmetered/.test(legend) || !/no data/.test(legend)) fail(`the legend does not say what unshaded rooms mean: ${legend}`);
if (!itemEl('fridge') || itemEl('fridge').classList.contains('is-unknown')) fail('the fridge is not on the plan, or is marked unknown');
if (!query(sec, '.fp-scalebar-text')?.textContent) fail('there is no scale bar');
if (!query(sec, '.fp-palette').hidden) fail('the drawing tools show while only viewing');

// A metered item shows its reading under it while viewing.
if (!labels().some(t => t === '150 W')) fail(`the fridge's reading is not shown on the plan: ${JSON.stringify(labels())}`);

button('Circuits', sec).onclick();
await wait(20);
const loadBox = () => query(query(sec, '.fp-show-menu'), 'label', true).find(l => /Live load/.test(textOf(l)));
if (!loadBox()) fail('the Show menu in the Circuits view does not offer the live load');
const loadIn = query(loadBox(), 'input', false);
loadIn.checked = true; loadIn.onchange();
if (!itemEl('fridge').classList.contains('is-load-easy')) fail(`8 A on a 20 A breaker is not coloured as easy: ${itemEl('fridge').className}`);
if (!query(sec, '.fp-chip', true).some(b => /B06.*40%/.test(textOf(b)))) fail(`the circuit's chip does not give its load: ${textOf(query(sec, '.fp-legend'))}`);
if (!/80% and over/.test(textOf(query(sec, '.fp-legend')))) fail('the legend does not give the load bands');
circuits[0].current = 17;
button('Power now', sec).onclick(); await wait(20); button('Circuits', sec).onclick(); await wait(20);
if (!itemEl('fridge').classList.contains('is-load-over')) fail(`17 A on a 20 A breaker is not coloured as over: ${itemEl('fridge').className}`);
circuits[0].current = null;
button('Power now', sec).onclick(); await wait(20); button('Circuits', sec).onclick(); await wait(20);
if (!itemEl('fridge').classList.contains('is-load-none') || (itemEl('fridge').children.find(c => c.classList.contains('fp-item-disc'))?.style.stroke)) fail('a circuit with no current reading was coloured');
circuits[0].current = 8;
const loadOff = query(loadBox(), 'input', false);
loadOff.checked = false; loadOff.onchange();
button('Power now', sec).onclick(); await wait(20);
if (query(sec, '.fp-show-menu') && loadBox()) fail('the live load is offered outside the Circuits view');

button('Circuits', sec).onclick(); await wait(20);
const loadAgain = query(loadBox(), 'input', false);
loadAgain.checked = true; loadAgain.onchange();
asked.length = 0;
await pickRange(getEl, { day: '2026-08-03', time: '14:30' });
await wait(50);
if (!asked.some(u => u.includes('/totals') && /at=2026-08-03T\d\d%3A30/.test(u))) fail(`the plan did not ask for the moment picked: ${asked.join(' | ')}`);
if (!asked.some(u => u.includes('/load-series') && u.includes('from=') && u.includes('to='))) fail(`the timeline's loads were not asked for: ${asked.join(' | ')}`);
if (!itemEl('fridge').classList.contains('is-load-over')) fail(`the past moment's 17 A was not shown: ${itemEl('fridge').className}`);
if (!/Showing .* from prometheus/.test(textOf(query(sec, '.fp-status')))) fail(`nothing says a past moment is shown: ${textOf(query(sec, '.fp-status'))}`);
const timeline = () => query(sec, '.fp-timeline');
if (!timeline() || timeline().hidden) fail('no timeline to move through the past');
if (!/Load/.test(textOf(query(sec, '.fp-show-menu'))) || /Live load/.test(textOf(query(sec, '.fp-show-menu')))) fail('the load is still called live while showing the past');
button('Today', sec).onclick(); await wait(20);
if (!asked.at(-1).includes('period=today') || asked.at(-1).includes('at=')) fail(`Today asked for the past moment: ${asked.at(-1)}`);
if (!timeline().hidden) fail('the timeline shows on Today');
button('Circuits', sec).onclick(); await wait(20);
await pickRange(getEl, { live: true });
await wait(50);
if (asked.at(-1).includes('at=')) fail(`back to live still asked for the past: ${asked.at(-1)}`);
if (!itemEl('fridge').classList.contains('is-load-easy')) fail(`back to live did not show the live load: ${itemEl('fridge').className}`);
if (!timeline().hidden) fail('the timeline stays up while live');
query(loadBox(), 'input', false).checked = false; query(loadBox(), 'input', false).onchange();
button('Power now', sec).onclick(); await wait(20);

tap(itemEl('fridge'), 100, 100);
if (!itemEl('fridge').classList.contains('is-focus')) fail('tapping an item did not highlight its circuit');
if (!polygonFor('kitchen').classList.contains('is-circuit')) fail('the room the circuit serves is not highlighted');
key('Escape');

tap(kitchen, 200, 150);
if (!/Kitchen/.test(textOf(query(side(), 'h3')))) fail(`tapping the kitchen did not select it: ${textOf(side())}`);
if (!/Main Panel · B06/.test(textOf(side()))) fail(`the kitchen does not list the circuit serving it: ${textOf(side())}`);
if (!/Floor area/.test(textOf(side()))) fail('the kitchen does not give its floor area');
query(side(), '.fp-list-row', true).find(b => /B06/.test(textOf(b))).onclick();
if (!/Unmetered remainder\s*350 W/.test(textOf(sheet()))) fail(`the circuit does not report its unmetered remainder: ${textOf(sheet())}`);
if (!/Placed on it.*Fridge/.test(textOf(sheet()))) fail('the circuit does not list what is placed on it');
const officeBox = query(query(sheet(), 'label', true).find(l => /Office/.test(textOf(l))), 'input', false);
officeBox.checked = true; officeBox.onchange();
const served = () => config.EnergyFlow.Panels[0].Breakers[0].Ext?.locations?.Rooms;
if (!served().includes('office')) fail('ticking a room the circuit serves did not record it on the breaker');
shut();
key('z', { ctrlKey: true });
if (served().includes('office')) fail('Ctrl+Z did not undo ticking a room');
key('y', { ctrlKey: true });
if (!served().includes('office')) fail('Ctrl+Y did not redo it');
key('Escape');

button('Edit', sec).onclick();
if (query(sec, '.fp-palette').hidden) fail('the tools do not show in Edit');
button('‹ All rooms', side())?.onclick();
query(side(), '.fp-list-row', true).find(b => /Garage/.test(textOf(b))).onclick();
if (query(side(), '.fp-name')?.value !== 'Garage') fail('the garage could not be selected from the list');
button('Draw outline', side()).onclick();
drag(svg, [850, 50], [950, 250]);
const drawn = roomById('garage').Shape, meant = rect(850, 50, 950, 250);
if (drawn.length !== 4 || drawn.some((q, i) => Math.abs(q.X - meant[i].X) > 7.62 || Math.abs(q.Y - meant[i].Y) > 7.62)) fail(`the garage was not given the rectangle drawn: ${JSON.stringify(drawn)}`);

// A room added by its inside measurements, in feet and inches.
toolBtn('Room').onclick();
button('Add a room by size…', sec).onclick();
const [nameIn, wIn, hIn] = query(sheet(), 'input', true);
nameIn.value = 'Den'; wIn.value = `12' 6"`; hIn.value = '10';
button('Add room', sheet()).onclick();
const den = floor().Rooms.find(r => r.Name === 'Den');
if (!den) fail('adding a room by size made no room');
const widthOf = (r) => Math.max(...r.Shape.map(p => p.X)) - Math.min(...r.Shape.map(p => p.X));
const depthOf = (r) => Math.max(...r.Shape.map(p => p.Y)) - Math.min(...r.Shape.map(p => p.Y));
if (Math.abs(widthOf(den) - 381) > 0.2 || Math.abs(depthOf(den) - 304.8) > 0.2) fail(`the den is not 12' 6" by 10': ${widthOf(den)} × ${depthOf(den)} units at 100 units a metre`);
const widthIn = query(side(), 'input', true).find(i => i.classList.contains('fp-len'));
if (widthIn?.value !== '12′ 6″') fail(`the den's width does not read back in feet and inches: ${widthIn?.value}`);
widthIn.value = '14'; widthIn.onchange();
const denNow = () => floor().Rooms.find(r => r.Name === 'Den');
if (Math.abs(widthOf(denNow()) - 14 * ft * 100) > 0.2) fail(`typing a new width did not resize the room: ${widthOf(denNow())}`);
if (!labels().some(t => /′/.test(t))) fail('the selected room shows no wall lengths');
key('z', { ctrlKey: true });
if (Math.abs(widthOf(denNow()) - 381) > 0.2) fail(`undo did not put the width back: ${widthOf(denNow())}`);

toolBtn('Outline').onclick();
tap(svg, 820, 330); tap(svg, 960, 336); tap(svg, 960, 420);
button('Finish outline', sec).onclick();
const traced = floor().Rooms[floor().Rooms.length - 1];
if (traced.Shape.length !== 3 || traced.Shape[1].Y !== traced.Shape[0].Y) fail(`a nearly level wall was not made level: ${JSON.stringify(traced.Shape)}`);
if (traced.Shape[2].X !== traced.Shape[1].X) fail(`a nearly plumb wall was not made plumb: ${JSON.stringify(traced.Shape)}`);

toolBtn('Item').onclick();
query(sec, '.fp-kind', true).find(b => b.getAttribute('aria-label') === 'Outlet').onclick();
tap(svg, 300, 200);
const placement = (kind) => loc().Placements.find(p => p.Kind === kind);
if (placement('outlet')?.Room !== 'kitchen' || placement('outlet').Floor !== 'ground') fail(`the outlet is not in the room it was placed in: ${JSON.stringify(placement('outlet'))}`);
query(sec, '.fp-kind', true).find(b => b.getAttribute('aria-label') === 'Light').onclick();
tap(svg, 600, 600);
const porch = placement('fixture');
if (!porch || porch.Room !== '' || porch.Floor !== 'ground') fail(`a light placed outdoors is not kept outdoors on the floor: ${JSON.stringify(porch)}`);
if (!itemEl(porch.Id)) fail('the outdoor light is not drawn');
query(sec, '.fp-kind', true).find(b => b.getAttribute('aria-label') === 'Utility pole').onclick();
tap(svg, 950, 650);
if (!placement('pole')) fail('a utility pole could not be placed');

// Select: drag the outlet into the office; it moves there.
toolBtn('Select').onclick();
const outletId = placement('outlet').Id;
drag(itemEl(outletId), [300, 200], [600, 100]);
if (placement('outlet').Room !== 'office' || Math.abs(placement('outlet').X - 600) > 15) fail(`dragging the outlet into the office did not move it there: ${JSON.stringify(placement('outlet'))}`);

toolBtn('Item').onclick();
query(sec, '.fp-kind', true).find(b => b.getAttribute('aria-label') === 'Outlet').onclick();
tap(svg, 50, 290);
const wallOutlet = loc().Placements[loc().Placements.length - 1];
if (wallOutlet.Kind !== 'outlet' || wallOutlet.Y !== 300 || wallOutlet.Room !== 'kitchen') fail(`an outlet dropped by the kitchen's wall did not sit on it: ${JSON.stringify(wallOutlet)}`);
if (wallOutlet.Facing !== 270) fail(`the wall outlet does not face into the kitchen: ${wallOutlet.Facing}`);
const drawnAt = (itemEl(wallOutlet.Id).getAttribute('transform') || '').match(/translate\(([-\d.]+),([-\d.]+)\)/);
if (!drawnAt || !(Number(drawnAt[2]) < 300)) fail(`the wall outlet is drawn across its wall rather than beside it: ${itemEl(wallOutlet.Id).getAttribute('transform')}`);
if (!query(sec, 'line', true).some(l => l.classList.contains('fp-item-stub'))) fail('the wall outlet is not joined to its wall');
const before = loc().Placements.length;
key('d', { ctrlKey: true });
if (loc().Placements.length !== before + 1) fail('Ctrl+D did not duplicate the selected outlet');
key('z', { ctrlKey: true });
if (loc().Placements.length !== before) fail('undo did not remove the duplicate');

toolBtn('Door').onclick();
tap(svg, 396, 150);
const door = floor().Openings?.[0];
if (!door || door.X !== 400 || Math.abs(Math.abs(door.Angle) - 90) > 0.01) fail(`the door did not snap into the wall: ${JSON.stringify(door)}`);
if (Math.abs(door.Width - 91.4) > 0.2) fail(`a door is not 36 inches wide by default: ${door.Width}`);
if (!query(sec, 'g', true).some(g => g.classList.contains('fp-op'))) fail('the door is not drawn');
toolBtn('Window').onclick();
tap(svg, 200, 4);
if (floor().Openings.length !== 2 || floor().Openings[1].Kind !== 'window') fail('a window could not be put in the wall');

toolBtn('Select').onclick();
key('Escape');
drag(svg, [-20, -20], [405, 305]);
if (!/\d+ selected/.test(textOf(side()))) fail(`a box drag did not select several things: ${textOf(side())}`);
const boxed = Number(textOf(query(side(), 'h3')).match(/(\d+) selected/)[1]);
if (boxed !== 3) fail(`the box caught ${boxed} things, not the kitchen, its door and its window`);
tap(polygonFor('office'), 600, 150);
svg.dispatch('pointerdown', { ...at(600, 150), pointerId: 900, button: 0, target: polygonFor('office'), shiftKey: true });
svg.dispatch('pointerup', { ...at(600, 150), pointerId: 900, target: polygonFor('office'), shiftKey: true });
drag(svg, [-20, -20], [405, 305]);
svg.dispatch('pointerdown', { ...at(600, 150), pointerId: 901, button: 0, target: polygonFor('office'), shiftKey: true });
svg.dispatch('pointerup', { ...at(600, 150), pointerId: 901, target: polygonFor('office'), shiftKey: true });
if (Number(textOf(query(side(), 'h3')).match(/(\d+) selected/)?.[1]) !== boxed + 1) fail(`Shift-click did not add the office to the selection: ${textOf(query(side(), 'h3'))}`);
const fridgeY = loc().Placements.find(p => p.Id === 'fridge').Y;
drag(polygonFor('kitchen'), [200, 150], [200, 250]);
const fridgeMoved = loc().Placements.find(p => p.Id === 'fridge').Y - fridgeY;
const officeMoved = roomById('office').Shape[0].Y;
if (fridgeMoved < 90 || officeMoved < 90) fail(`dragging the kitchen did not move the rest of the selection with it: fridge ${fridgeMoved}, office ${officeMoved}`);
key('z', { ctrlKey: true });
if (roomById('office').Shape[0].Y !== 0 || loc().Placements.find(p => p.Id === 'fridge').Y !== fridgeY) fail('undo did not put the whole group back');
tap(polygonFor('kitchen'), 200, 150);
svg.dispatch('pointerdown', { ...at(600, 150), pointerId: 902, button: 0, target: polygonFor('office'), shiftKey: true });
svg.dispatch('pointerup', { ...at(600, 150), pointerId: 902, target: polygonFor('office'), shiftKey: true });
if (!button('Merge rooms', side())) fail(`two rooms selected offer no Merge: ${textOf(side())}`);
button('Merge rooms', side()).onclick();
if (roomById('office') || roomById('kitchen')?.Shape.length !== 4 || Math.max(...roomById('kitchen').Shape.map(q => q.X)) !== 800) fail(`the kitchen and office did not merge: ${JSON.stringify(floor().Rooms)}`);
if (floor().Areas[0].Rooms.join() !== 'kitchen') fail(`the area still names the merged room: ${floor().Areas[0].Rooms}`);
key('z', { ctrlKey: true });
if (!roomById('office') || roomById('kitchen').Shape.length !== 4) fail('undo did not split the merged rooms');
tap(polygonFor('office'), 600, 150);
button('Take in space', side()).onclick();
drag(svg, [300, 0], [400, 300]);
const kx = Math.max(...roomById('kitchen').Shape.map(q => q.X)), ox = Math.min(...roomById('office').Shape.map(q => q.X));
if (Math.abs(kx - 300) > 4 || Math.abs(kx - ox) > 0.5 || roomById('office').Shape.length !== 4) fail(`the office did not take in the strip from the kitchen: kitchen ${JSON.stringify(roomById('kitchen').Shape)}, office ${JSON.stringify(roomById('office').Shape)}`);
key('z', { ctrlKey: true });
if (Math.max(...roomById('kitchen').Shape.map(q => q.X)) !== 400) fail('undo did not give the kitchen its strip back');
loc().Sites.forEach(st => st.Floors.forEach(f => { f.InteriorWall = 20; f.ExteriorWall = 15; }));
tap(polygonFor('kitchen'), 200, 150);
if (!query(sec, 'line', true).some(l => l.classList.contains('fp-wallmass'))) fail(`walls are not drawn at the floor's thickness: ${query(sec, 'line', true).length} lines, ${query(sec, 'polygon', true).length} polygons, rooms ${JSON.stringify(floor().Rooms.map(r => r.Id))} mode ${textOf(query(sec, '.fp-opts'))}`);
loc().Sites.forEach(st => st.Floors.forEach(f => { f.InteriorWall = 0; f.ExteriorWall = 0; }));
tap(polygonFor('kitchen'), 200, 150);
if (query(sec, 'line', true).some(l => l.classList.contains('fp-wallmass'))) fail('walls are still drawn thick with no thickness set');

key('a', { ctrlKey: true });
if (!/\d+ selected/.test(textOf(side()))) fail('Ctrl+A did not select everything');
key('Escape');

const plotHandle = (side) => query(sec, 'rect', true).find(r => r.dataset?.plot === side);
drag(plotHandle('r'), [1000, 350], [1100, 350]);
if (!(floor().Width > 1090 && floor().Width < 1110)) fail(`dragging the right edge did not widen the plot: ${floor().Width}`);
key('z', { ctrlKey: true });
drag(plotHandle('l'), [0, 350], [-100, 350]);
if (!(floor().Width > 1090) || !(roomById('kitchen').Shape[0].X > 90)) fail(`dragging the left edge did not grow the plot leftwards: ${floor().Width}, kitchen at ${roomById('kitchen').Shape[0].X}`);
key('z', { ctrlKey: true });
if (floor().Width !== 1000 || roomById('kitchen').Shape[0].X !== 0) fail('undo did not put the plot back');

// The wheel zooms about the pointer; with Shift it pans.
key('0');
const vbBefore = svg.getAttribute('viewBox');
const vbWidth = () => Number(svg.getAttribute('viewBox').split(' ')[2]);
svg.dispatch('wheel', { deltaX: 0, deltaY: -120, deltaMode: 0, preventDefault() { }, clientX: 300, clientY: 300 });
if (!(vbWidth() < Number(vbBefore.split(' ')[2]))) fail('the wheel did not zoom in');
key('0');
svg.dispatch('wheel', { deltaX: 0, deltaY: 120, deltaMode: 0, shiftKey: true, preventDefault() { }, clientX: 300, clientY: 300 });
if (svg.getAttribute('viewBox') === vbBefore || vbWidth() !== Number(vbBefore.split(' ')[2])) fail('Shift+wheel did not pan without zooming');
key('0');
if (svg.getAttribute('viewBox') !== vbBefore) fail('0 did not fit the floor back into view');

tap(itemEl(wallOutlet.Id), 50, 290);
const pickers = query(side(), '.ss', true);
if (pickers.length < 2) fail('the item panel has no searchable pickers');
const [circuitPick, meterPick] = pickers;
// With no circuit known, the meter is picked on its own.
query(meterPick, 'button', false).onclick();
const meters = query(meterPick, '.ss-opt', true).map(textOf);
if (meters.some(t => /N30 1-5/.test(t))) fail(`a breaker's channel is offered as the meter for an outlet: ${meters.join(' | ')}`);
if (!meters.some(t => /Fridge plug/.test(t))) fail(`a smart plug is not offered as a meter: ${meters.join(' | ')}`);
query(circuitPick, 'button', false).onclick();
const search = query(circuitPick, 'input', false);
if (!search || !search.classList.contains('ss-search')) fail('opening the circuit picker shows no search box');
search.value = 'kitch'; search.oninput();
const offered = query(circuitPick, '.ss-opt', true);
if (offered.length !== 1 || !/B06/.test(textOf(offered[0]))) fail(`searching the circuits did not narrow them: ${offered.map(textOf).join(' | ')}`);
offered[0].onclick();
if (loc().Placements.find(p => p.Id === wallOutlet.Id).Circuit !== 'main/B06') fail('picking from the searched list did not set the circuit');
if (query(side(), '.ss', true).length !== 1) fail('an item on a known circuit still offers a separate meter');
key('Escape');

toolBtn('Wire').onclick();
tap(itemEl('fridge'), 100, 100);
tap(svg, 300, 100);
tap(itemEl(outletId), 600, 100);
const run = loc().Runs?.[0];
if (!run || run.From !== 'fridge' || run.To !== outletId || run.Points.length !== 1) fail(`the wire was not drawn between the two: ${JSON.stringify(run)}`);
if (run.Circuit !== 'main/B06' || placement('outlet').Circuit !== 'main/B06') fail(`wiring the outlet to the fridge did not put it on the fridge's circuit: ${placement('outlet').Circuit}`);
if (!query(sec, 'polyline', true).some(p => p.classList.contains('fp-run-line'))) fail('the wire is not drawn');

const chip = query(sec, '.fp-chip', true).find(b => /B06/.test(textOf(b)));
if (!chip) fail('the circuits on the floor are not listed');
toolBtn('Select').onclick();
key('Escape');
chip.onclick();
if (!itemEl(porch.Id).classList.contains('is-dim') || itemEl('fridge').classList.contains('is-dim')) fail('picking a circuit did not fade what is not on it');
query(sec, '.fp-chip', true).find(b => /B06/.test(textOf(b))).onclick();
if (itemEl(porch.Id).classList.contains('is-dim')) fail('picking the circuit again did not bring everything back');
if (!button('Print', sec)) fail('there is no way to print the plan');

// The circuit's sheet says how much cable is drawn for it.
tap(itemEl('fridge'), 100, 100);
query(side(), '.fp-list-row', true).find(b => /B06/.test(textOf(b))).onclick();
if (!/Cable drawn\s*\d/.test(textOf(sheet()))) fail(`the circuit does not say how much cable is drawn for it: ${textOf(sheet())}`);
shut();

toolBtn('Wire').onclick();
tap(svg, 394, 6);
tap(svg, 520, 12);
button('Finish here', sec).onclick();
const cornerRun = loc().Runs[loc().Runs.length - 1];
if (cornerRun.Points[0].X !== 400 || cornerRun.Points[0].Y !== 0) fail(`a bend next to a wall corner did not land on it: ${JSON.stringify(cornerRun.Points)}`);
key('z', { ctrlKey: true });

key('0');
const vbStill = svg.getAttribute('viewBox');
const kitchenBefore = JSON.stringify(roomById('kitchen').Shape);
svg.dispatch('pointerdown', { ...at(200, 150), pointerId: 950, button: 1, target: polygonFor('kitchen'), preventDefault() { } });
svg.dispatch('pointermove', { ...at(260, 190), pointerId: 950, target: polygonFor('kitchen') });
svg.dispatch('pointerup', { ...at(260, 190), pointerId: 950, target: polygonFor('kitchen') });
if (svg.getAttribute('viewBox') === vbStill) fail('a middle-button drag did not pan the plan');
if (JSON.stringify(roomById('kitchen').Shape) !== kitchenBefore) fail('a middle-button drag moved the room under it');
key('0');

modeTab('Floor plan').onclick();
toolBtn('Select').onclick();
const denId = floor().Rooms.find(r => r.Name === 'Den').Id;
tap(polygonFor(denId), 500, 350);
const cornerHandle = (i) => query(sec, 'circle', true).find(c => c.dataset?.corner === String(i));
tap(cornerHandle(1), 0, 0); tap(cornerHandle(1), 0, 0);
if (roomById(denId).Shape.length !== 3) fail(`double-tapping a corner did not remove it: ${roomById(denId).Shape.length} corners`);
if (!query(side(), '.fp-name')) fail('tapping a corner deselected the room');
key('z', { ctrlKey: true });
tap(cornerHandle(2), 0, 0);
key('Delete');
if (roomById(denId).Shape.length !== 3 || !roomById(denId)) fail('Delete on a picked corner did not remove just that corner');
key('z', { ctrlKey: true });
tap(query(sec, 'polyline', true).find(p => p.dataset?.run === loc().Runs[0].Id), 300, 100);
const bendHandle = query(sec, 'circle', true).find(c => c.dataset?.runpt === '0');
tap(bendHandle, 0, 0); tap(bendHandle, 0, 0);
if (loc().Runs[0].Points.length !== 0) fail(`double-tapping a wire bend did not remove it: ${JSON.stringify(loc().Runs[0].Points)}`);
key('z', { ctrlKey: true });
key('Escape');

toolBtn('Select').onclick();
tap(itemEl(outletId), 600, 100);
const gfciBox = query(side(), 'label', true).find(l => /GFCI outlet/.test(textOf(l)));
if (!gfciBox) fail('an outlet cannot be marked as a GFCI');
const gfciInput = query(gfciBox, 'input', false);
gfciInput.checked = true; gfciInput.onchange();
if (!placement('outlet').Gfci) fail('ticking GFCI did not mark the outlet');
if (!query(itemEl(outletId), 'g', true).some(g => g.classList.contains('fp-gfci'))) fail('a GFCI outlet is not marked on the plan');
toolBtn('Wire').onclick();
tap(itemEl(outletId), 600, 100);
tap(itemEl(wallOutlet.Id), 50, 290);
toolBtn('Select').onclick();
tap(itemEl(outletId), 600, 100);
if (!/Protects/.test(textOf(side())) || !/1 downstream/.test(textOf(side()))) fail(`the GFCI does not list what it protects: ${textOf(side())}`);
if (!itemEl(wallOutlet.Id).classList.contains('is-protected')) fail('what the GFCI protects is not shown on the plan');
if (!itemEl(porch.Id).classList.contains('is-dim')) fail('what the GFCI does not protect is not faded');
tap(itemEl(wallOutlet.Id), 50, 290);
if (!/Protected by\s*GFCI/.test(textOf(side()))) fail(`a protected outlet does not say which GFCI protects it: ${textOf(side())}`);
key('Escape');

modeTab('Wiring').onclick();
toolBtn('Item').onclick();
query(sec, '.fp-kind', true).find(b => b.getAttribute('aria-label') === 'Light').onclick();
tap(svg, 200, 150);
const gangLight = loc().Placements[loc().Placements.length - 1];
query(sec, '.fp-kind', true).find(b => b.getAttribute('aria-label') === 'Switch').onclick();
tap(svg, 120, 150);
const sw = loc().Placements[loc().Placements.length - 1];
if (sw.Kind !== 'switch') fail(`a switch could not be placed: ${JSON.stringify(sw)}`);
toolBtn('Select').onclick();
tap(itemEl(sw.Id), 120, 150);
const gangCount = query(side(), 'label', true).find(l => /^Gangs/.test(textOf(l)));
if (!gangCount) fail('a switch has no gang count');
query(gangCount, 'input', false).value = '2'; query(gangCount, 'input', false).onchange();
if (sw.Gangs?.length !== 2) fail(`setting two gangs did not: ${JSON.stringify(sw.Gangs)}`);
button('Pick on plan', side()).onclick();
tap(itemEl(gangLight.Id), 200, 150);
if (JSON.stringify(sw.Gangs[0].Controls) !== JSON.stringify([gangLight.Id])) fail(`picking the light on the plan did not put it on gang 1: ${JSON.stringify(sw.Gangs)}`);
if (!query(sec, 'line', true).some(l => l.classList.contains('fp-switch-leg'))) fail('what the switch controls is not drawn');
key('Escape');
const deadBox = query(side(), 'label', true).filter(l => /Controls nothing/.test(textOf(l)))[1];
const deadInput = query(deadBox, 'input', false);
deadInput.checked = true; deadInput.onchange();
if (!sw.Gangs[1].Dead || sw.Gangs[0].Dead) fail(`gang 2 was not marked as controlling nothing: ${JSON.stringify(sw.Gangs)}`);
if (!query(itemEl(sw.Id), 'line', true).some(l => l.classList.contains('fp-glyph-dead'))) fail('a dead gang is not struck through on the plan');
const wayPick = () => query(side(), 'select', true).find(x => query(x, 'option', true).some(o => textOf(o) === '3-way'));
wayPick().value = '3'; wayPick().onchange();
if (sw.Gangs[0].Way !== 3) fail(`gang 1 was not made a 3-way: ${JSON.stringify(sw.Gangs)}`);
toolBtn('Item').onclick();
query(sec, '.fp-kind', true).find(b => b.getAttribute('aria-label') === 'Switch').onclick();
tap(svg, 300, 150);
const sw2 = loc().Placements[loc().Placements.length - 1];
toolBtn('Select').onclick();
tap(itemEl(sw2.Id), 300, 150);
wayPick().value = '3'; wayPick().onchange();
button('Pick on plan', side()).onclick();
tap(itemEl(gangLight.Id), 200, 150);
key('Escape');
button('Off', side()).onclick();
if (!itemEl(gangLight.Id).classList.contains('is-lit')) fail('flipping one 3-way did not light the light');
tap(itemEl(sw.Id), 120, 150);
query(side(), 'button', true).find(b => textOf(b) === 'Off').onclick();
if (!itemEl(gangLight.Id).classList.contains('is-dark')) fail('flipping the other 3-way did not turn the light off');
button('Reset simulation', side()).onclick();
toolBtn('Wire').onclick();
tap(itemEl(sw2.Id), 300, 150);
tap(itemEl(gangLight.Id), 200, 150);
const loopRun = loc().Runs[loc().Runs.length - 1];
toolBtn('Select').onclick();
tap(query(sec, 'polyline', true).find(p => p.dataset?.run === loopRun.Id), 250, 150);
const carries = () => query(query(side(), 'label', true).find(l => /^Carries/.test(textOf(l))), 'select', false);
carries().value = 'loop'; carries().onchange();
if (!loopRun.SwitchLoop) fail('a wire could not be marked as a switch loop');
const loopG = query(sec, 'g', true).find(x => x.classList?.contains('is-loop'));
if (!loopG || query(loopG, 'path', true).some(x => x.classList.contains('fp-run-arrow'))) fail('a switch loop is drawn with a direction arrow');
toolBtn('Wire').onclick();
tap(itemEl(sw.Id), 120, 150);
tap(itemEl(sw2.Id), 300, 150);
const travRun = loc().Runs[loc().Runs.length - 1];
if (!travRun.Traveler) fail(`a wire between two switches is not travelers: ${JSON.stringify(travRun)}`);
if (!query(sec, 'g', true).some(x => x.classList?.contains('is-traveler'))) fail('travelers are not drawn as travelers');
if (carries().value !== 'traveler') fail('the wire panel does not show it carries travelers');
toolBtn('Select').onclick();
tap(itemEl(sw.Id), 120, 150);
toolBtn('Wire').onclick();
tap(itemEl(sw.Id), 120, 150);
tap(itemEl(gangLight.Id), 200, 150);
const gangRun = loc().Runs[loc().Runs.length - 1];
toolBtn('Select').onclick();
tap(query(sec, 'polyline', true).find(p => p.dataset?.run === gangRun.Id), 160, 150);
const gangField = query(side(), 'label', true).find(l => /^Supply side gang/.test(textOf(l)));
if (!gangField) fail(`a wire from a two-gang switch offers no gang: ${textOf(side())}`);
query(gangField, 'select', false).value = '2'; query(gangField, 'select', false).onchange();
if (gangRun.FromGang !== 2) fail(`the wire was not tied to gang 2: ${JSON.stringify(gangRun)}`);
const cutGang = query(side(), 'label', true).find(l => /Disconnected/.test(textOf(l)));
query(cutGang, 'input', false).checked = true; query(cutGang, 'input', false).onchange();
tap(itemEl(sw.Id), 120, 150);
if (!/Disconnected/.test(textOf(side()))) fail(`a gang whose wire is disconnected is not flagged: ${textOf(side())}`);
tap(query(sec, 'polyline', true).find(p => p.dataset?.run === loopRun.Id), 250, 150);
const cutBox = query(side(), 'label', true).find(l => /Disconnected/.test(textOf(l)));
query(cutBox, 'input', false).checked = true; query(cutBox, 'input', false).onchange();
if (!query(sec, 'line', true).some(l => l.classList.contains('fp-run-cap'))) fail('a disconnected wire is not drawn capped');
key('Escape');
toolBtn('Item').onclick();
query(sec, '.fp-kind', true).find(b => b.getAttribute('aria-label') === 'Junction box').onclick();
tap(svg, 160, 220);
const jbox = loc().Placements[loc().Placements.length - 1];
toolBtn('Wire').onclick();
tap(itemEl(sw.Id), 120, 150); tap(itemEl(jbox.Id), 160, 220);
toolBtn('Wire').onclick();
tap(itemEl(jbox.Id), 160, 220); tap(itemEl(gangLight.Id), 200, 150);
toolBtn('Select').onclick();
tap(itemEl(sw.Id), 120, 150);
if (query(sec, 'line', true).some(l => l.classList.contains('fp-switch-leg'))) fail('a switch wired to its light through a junction box still draws a separate link');
if (query(sec, 'g', true).filter(x => x.classList?.contains('is-switched')).length !== 2) fail('the wires from the switch to its light are not highlighted');
key('Escape');
tap(itemEl(gangLight.Id), 200, 150);
if (!/Switched by/.test(textOf(side()))) fail(`a switched light does not say what switches it: ${textOf(side())}`);
if (!query(itemEl(sw.Id), 'circle', true).some(c => c.classList.contains('fp-halo'))) fail('the switch is not lit when its light is selected');
key('Delete');
if (sw.Gangs[0].Controls.length) fail('deleting the light left it on the switch');
key('z', { ctrlKey: true });
key('Escape');

toolBtn('Door').onclick();
if (!/Tap a wall to put a door/.test(textOf(query(sec, '.fp-opts'))) || !query(sec, '.fp-hint').hidden) fail(`the Door tool's help is not in its options bar: ${textOf(query(sec, '.fp-opts'))}`);
toolBtn('Measure').onclick();
tap(svg, 0, 0); tap(svg, 400, 0);
if (!/13′ 1″/.test(textOf(query(sec, '.fp-opts')))) fail(`the measured line does not read its length: ${textOf(query(sec, '.fp-opts'))}`);
query(query(sec, '.fp-opts'), 'input', false).value = `20'`;
button('Set scale', sec).onclick();
if (Math.abs(floor().Scale - 400 / (20 * ft)) > 0.01) fail(`setting the scale from a 20 ft wall did not: ${floor().Scale}`);
undoButton().onclick();
if (floor().Scale !== undefined && floor().Scale !== 100) fail(`the undo button did not put the scale back: ${floor().Scale}`);

// An outdoor zone is drawn as ground, with a texture.
toolBtn('Outdoor').onclick();
drag(svg, [50, 400], [350, 650]);
const yard = floor().Rooms.find(r => r.Outdoor);
if (!yard || yard.Surface !== 'grass') fail(`an outdoor zone was not made, or not grass: ${JSON.stringify(yard)}`);
if (!query(sec, 'polygon', true).some(p => p.getAttribute('fill') === 'url(#fp-tex-grass)')) fail('the yard is not drawn with a grass texture');
if (!query(sec, 'pattern', true).some(p => p.getAttribute('id') === 'fp-tex-wood')) fail('the textures are not defined');

// Delete removes the selection, and Ctrl+Z brings it back.
toolBtn('Select').onclick();
tap(itemEl(porch.Id), 600, 600);
key('Delete');
if (loc().Placements.some(p => p.Id === porch.Id)) fail('Delete did not remove the selected item');
key('z', { ctrlKey: true });
if (!loc().Placements.some(p => p.Id === porch.Id)) fail('Ctrl+Z did not bring the deleted item back');

button('Background', sec).onclick();
if (!query(sheet(), '.fp-drop') || !button('Choose an image…', sheet())) fail('the background sheet offers nowhere to upload an image');
shut();

button('Tools…', sec).onclick();
button('Rooms from tags…', sheet()).onclick();
await wait(20);
if (query(sheet(), 'select', true)[0].value !== 'room') fail('a tag that reads like a room is not suggested as one');
button('Preview', sheet()).onclick();
await wait(20);
if (!/Places created.*Laundry/.test(textOf(sheet()))) fail(`the preview does not say what would change: ${textOf(sheet())}`);
if (floor().Rooms.some(r => r.Id === 'laundry')) fail('previewing wrote something');
button('Apply', sheet()).onclick();
if (!floor().Rooms.some(r => r.Id === 'laundry')) fail('applying did not create the room');
if (config.EnergyFlow.Nodes[0].Ext?.locations?.Location !== 'office' || config.EnergyFlow.Nodes[0].Tags.includes('office')) fail('applying did not place the node and drop its tag');

button('Tools…', sec).onclick();
button('Publish rooms to Home Assistant…', sheet()).onclick();
await wait(20);
if (!/Kitchen.*create/.test(textOf(sheet())) || !/Attic/.test(textOf(sheet()))) fail('the Home Assistant preview does not say what it would do');
buttons(sheet()).find(b => /^Apply/.test(b.textContent)).onclick();
await wait(20);
if (roomById('kitchen').HaArea !== 'area_kitchen') fail('the kitchen did not remember the area it was published as');

modeTab('Floor plan').onclick();
toolBtn('Select').onclick();
const doorId = floor().Openings[0].Id;
tap(query(sec, 'rect', true).find(r => r.dataset?.opening === doorId), 400, 150);
const doorWidth = query(side(), 'input', true).find(i => i.classList.contains('fp-len'));
if (doorWidth?.value !== '3′') fail(`the door's width does not read in feet: ${doorWidth?.value}`);
drag(query(sec, 'rect', true).find(r => r.dataset?.opening === doorId), [400, 150], [600, 297]);
const moved = floor().Openings[0];
if (moved.Y !== 300 || Math.abs(moved.Angle) % 180 !== 0) fail(`dragging the door onto the office's bottom wall did not line it up with it: ${JSON.stringify(moved)}`);
button('Rotate 90°', side()).onclick();
if (floor().Openings[0].Angle === moved.Angle && Math.abs(floor().Openings[0].Angle) % 180 === 0) fail('rotating the door did nothing');

tap(query(sec, 'polyline', true).find(p => p.dataset?.run), 300, 100);
if (!/Length on the plan/.test(textOf(side())) || !/Supply side\s*Fridge/.test(textOf(side()))) fail(`the wire's panel does not describe it: ${textOf(side())}`);

modeTab('Floor plan').onclick();
toolBtn('Select').onclick();
key('Escape');
tap(polygonFor('kitchen'), 200, 150);
const kCorner = (i) => query(sec, 'circle', true).find(c => c.dataset?.corner === String(i));
drag(kCorner(1), [400, 0], [420, 0]);
if (!(Math.abs(roomById('office').Shape[0].X - roomById('kitchen').Shape[1].X) < 0.01) || !(roomById('kitchen').Shape[1].X > 410)) fail(`a shared corner did not move in both rooms: kitchen ${JSON.stringify(roomById('kitchen').Shape[1])}, office ${JSON.stringify(roomById('office').Shape[0])}`);
key('z', { ctrlKey: true });
tap(polygonFor('office'), 600, 150);
const wallMid = (i) => query(sec, 'circle', true).find(c => c.dataset?.mid === String(i));
drag(wallMid(3), [400, 150], [430, 150]);
const oS = roomById('office').Shape, kS = roomById('kitchen').Shape;
if (!(oS[0].X > 420 && oS[3].X > 420 && Math.abs(oS[0].X - oS[3].X) < 0.01)) fail(`sliding the office's wall did not move it square: ${JSON.stringify(oS)}`);
if (!(Math.abs(kS[1].X - oS[0].X) < 0.01 && Math.abs(kS[2].X - oS[3].X) < 0.01)) fail(`the kitchen did not follow the wall it shares: ${JSON.stringify(kS)}`);
key('z', { ctrlKey: true });

toolBtn('Constrain').onclick();
tap(svg, 200, 2);
if (!/Kitchen wall 1/.test(textOf(query(sec, '.fp-opts')))) fail(`tapping a wall with Constrain did not pick it: ${textOf(query(sec, '.fp-opts'))}`);
button('Fix length', sec).onclick();
const fixedLen = floor().Constraints?.find(c => c.Kind === 'length');
if (!fixedLen || Math.abs(fixedLen.Value - 400) > 0.5) fail(`fixing a wall's length did not record it: ${JSON.stringify(floor().Constraints)}`);
if (!query(sec, 'g', true).some(g => g.classList.contains('fp-cons'))) fail('the constraint is not shown on the plan');
tap(svg, 2, 150);
tap(svg, 200, 298);
button('Parallel', sec).onclick();
if (!floor().Constraints.some(c => c.Kind === 'parallel')) fail('two walls could not be held parallel');
toolBtn('Select').onclick();
tap(polygonFor('kitchen'), 200, 150);
drag(kCorner(0), [0, 0], [-0, 40]);
const k0 = roomById('kitchen').Shape;
if (Math.abs(Math.hypot(k0[1].X - k0[0].X, k0[1].Y - k0[0].Y) - 400) > 1) fail(`the fixed wall did not keep its length: ${JSON.stringify(k0)}`);
if (!/Constraints/.test(textOf(side())) || !/fixed at/.test(textOf(side()))) fail('the room does not list its constraints');
key('z', { ctrlKey: true }); key('z', { ctrlKey: true }); key('z', { ctrlKey: true });
if ((floor().Constraints || []).length) fail(`undo did not take the constraints back: ${JSON.stringify(floor().Constraints)}`);

tap(polygonFor('kitchen'), 200, 150);
if (!button('Square up', side())?.disabled) fail('a square room offers to be squared up');
drag(kCorner(2), [400, 300], [450, 350]);
const sqK = roomById('kitchen').Shape, sqO = roomById('office').Shape;
if (!(sqK[0].X === 0 && sqK[0].Y === 0 && sqK[1].Y === 0 && sqK[1].X === sqK[2].X && sqK[2].Y === sqK[3].Y && sqK[3].X === 0 && Math.abs(sqK[2].X - 450) < 16 && Math.abs(sqK[2].Y - 350) < 16))
  fail(`a room did not stay a rectangle while its corner was dragged: ${JSON.stringify(sqK)}`);
if (sqO[0].X !== sqK[1].X || sqO[2].Y !== sqK[2].Y || sqO[1].X !== 800) fail(`the office did not follow the corners it shares, square: ${JSON.stringify(roomById('office').Shape)}`);
key('z', { ctrlKey: true });
drag(kCorner(2), [400, 300], [420, 330], { shiftKey: true });
const skK = roomById('kitchen').Shape;
if (skK[1].X === skK[2].X && skK[2].Y === skK[3].Y) fail(`Shift did not let the corner go free: ${JSON.stringify(skK)}`);
const sqUp = button('Square up', side());
if (!sqUp || sqUp.disabled) fail('a skewed room cannot be squared up');
sqUp.onclick();
const upK = roomById('kitchen').Shape;
if (!(upK[0].Y === upK[1].Y && upK[1].X === upK[2].X && upK[2].Y === upK[3].Y && upK[3].X === upK[0].X)) fail(`Square up left it skewed: ${JSON.stringify(upK)}`);
if ((floor().Constraints || []).length) fail(`Square up stored constraints: ${JSON.stringify(floor().Constraints)}`);
key('z', { ctrlKey: true }); key('z', { ctrlKey: true });

// The same constraint twice is refused.
toolBtn('Constrain').onclick();
tap(svg, 2, 150); tap(svg, 798, 150); button('Parallel', sec).onclick();
tap(svg, 798, 150); tap(svg, 2, 150); button('Parallel', sec).onclick();
if (floor().Constraints.filter(c => c.Kind === 'parallel').length !== 1) fail(`the same constraint was added twice: ${JSON.stringify(floor().Constraints)}`);
if (!query(sec, 'line', true).some(l => l.classList.contains('fp-cons-link'))) fail('paired walls are not joined on the plan');
toolBtn('Select').onclick();
tap(polygonFor('kitchen'), 200, 150);
if (!query(sec, 'line', true).some(l => l.classList.contains('fp-cons-link'))) fail('a selected room does not show its constraints');
toolBtn('Constrain').onclick();
key('z', { ctrlKey: true });
toolBtn('Select').onclick();

toolBtn('Constrain').onclick();
tap(svg, 2, 298);
tap(svg, 798, 298);
const joinBtn = button('Join', sec);
if (!joinBtn) fail(`two corners picked offer no Join: ${textOf(query(sec, '.fp-opts'))}`);
joinBtn.onclick();
const joined = floor().Constraints.find(c => c.Kind === 'coincident');
if (!joined) fail('joining two corners recorded nothing');
if (roomById('office').Shape[2].X !== 0 || roomById('office').Shape[2].Y !== 300) fail(`the second corner did not come to the first: ${JSON.stringify(roomById('office').Shape)}`);
if (JSON.stringify(roomById('kitchen').Shape) !== JSON.stringify(rect(0, 0, 400, 300))) fail(`the corner picked first moved: ${JSON.stringify(roomById('kitchen').Shape)}`);
key('z', { ctrlKey: true });
tap(svg, 798, 298);
tap(svg, 200, 2);
if (!button('On wall', sec)) fail(`a corner and a wall picked offer no On wall: ${textOf(query(sec, '.fp-opts'))}`);
button('Clear', sec).onclick();
toolBtn('Select').onclick();

toolBtn('Wall').onclick();
tap(svg, 600, 0); tap(svg, 600, 300); tap(svg, 600, 300);
const halves = floor().Rooms.filter(r => /^Office/.test(r.Name));
if (halves.length !== 2 || (floor().Walls || []).length || halves.some(r => Math.abs(Math.max(...r.Shape.map(q => q.X)) - Math.min(...r.Shape.map(q => q.X)) - 200) > 16)) fail(`a wall across the office did not split it: ${JSON.stringify(halves)} walls ${JSON.stringify(floor().Walls)}`);
if (!floor().Areas[0].Rooms.includes(halves[1].Id)) fail('the area that took in the office does not take in its new half');
key('z', { ctrlKey: true });
if (floor().Rooms.filter(r => /^Office/.test(r.Name)).length !== 1) fail('undo did not put the split office back');
toolBtn('Select').onclick();

toolBtn('Wall').onclick();
tap(svg, 100, 500); tap(svg, 300, 500); tap(svg, 300, 500);
const wl = (floor().Walls || [])[0];
if (!wl || wl.Points.length !== 2 || Math.abs(wl.Points[1].X - wl.Points[0].X - 200) > 16 || wl.Points[0].Y !== wl.Points[1].Y) fail(`the Wall tool did not draw a wall: ${JSON.stringify(floor().Walls)}`);
if (!/Wall/.test(textOf(side())) || !/Thickness/.test(textOf(side()))) fail('a new wall is not selected with its thickness');
toolBtn('Wall').onclick();
tap(svg, wl.Points[1].X + 4, wl.Points[1].Y + 5); tap(svg, wl.Points[1].X + 4, 700); tap(svg, wl.Points[1].X + 4, 700);
const wNext = floor().Walls[1];
if (!wNext || wNext.Points[0].X !== wl.Points[1].X || wNext.Points[0].Y !== wl.Points[1].Y) fail(`a wall started by another's end did not snap to it: ${JSON.stringify(floor().Walls)}`);
key('z', { ctrlKey: true });
toolBtn('Select').onclick();
tap(query(sec, 'polyline', true).find(l => l.dataset?.wall), 150, 500);
const wEnd = query(sec, 'circle', true).find(c => c.dataset?.runpt === '1');
if (!wEnd) fail('a selected wall has no handle on its end');
const wY = wl.Points[0].Y;
drag(wEnd, [300, 500], [300, 600]);
if (Math.abs(floor().Walls[0].Points[1].Y - 600) > 16) fail(`dragging a wall's end did not move it: ${JSON.stringify(floor().Walls[0])}`);
key('z', { ctrlKey: true });
toolBtn('Door').onclick();
tap(svg, 200, 505);
const wDoor = floor().Openings.find(o => near1(o.Y, wY));
if (!wDoor || Math.abs(Number(wDoor.Angle) % 180) > 0.5) fail(`a door tapped onto a standalone wall did not sit in it: ${JSON.stringify(floor().Openings)}`);
key('z', { ctrlKey: true });
toolBtn('Select').onclick();
tap(query(sec, 'polyline', true).find(l => l.dataset?.wall), 150, 500);
if (!/standalone/.test(textOf(side()))) fail('tapping a wall does not select it');
key('Delete');
if ((floor().Walls || []).length) fail(`Delete did not remove the wall: ${JSON.stringify(floor().Walls)}`);
key('z', { ctrlKey: true }); key('z', { ctrlKey: true });
if ((floor().Walls || []).length) fail(`undo did not take the wall back: ${JSON.stringify(floor().Walls)}`);

toolBtn('Wall').onclick();
tap(svg, 600, 400); tap(svg, 640, 600); tap(svg, 640, 600);
const cw = floor().Walls[0];
toolBtn('Constrain').onclick();
tap(svg, 620, 500); tap(svg, 2, 150);
button('Parallel', sec).onclick();
const cwc = floor().Constraints.find(c => c.Kind === 'parallel' && c.Refs.some(r => r.Room === cw.Id));
if (!cwc) fail(`a standalone wall cannot be constrained: ${JSON.stringify(floor().Constraints)}`);
if (Math.abs(floor().Walls[0].Points[0].X - floor().Walls[0].Points[1].X) > 1) fail(`the wall was not made parallel to the kitchen's side: ${JSON.stringify(floor().Walls[0])}`);
toolBtn('Select').onclick();
tap(query(sec, 'polyline', true).find(l => l.dataset?.wall), 620, 500);
const cwEnd = query(sec, 'circle', true).find(c => c.dataset?.runpt === '1');
drag(cwEnd, [620, 600], [700, 650]);
const cwp = floor().Walls[0].Points;
if (Math.abs(cwp[0].X - cwp[1].X) > 1) fail(`dragging a constrained wall's end broke its constraint: ${JSON.stringify(cwp)}`);
tap(query(sec, 'polyline', true).find(l => l.dataset?.wall), cwp[0].X, 500);
key('Delete');
if ((floor().Constraints || []).some(c => c.Refs.some(r => r.Room === cw.Id))) fail('deleting a wall left its constraints behind');
key('z', { ctrlKey: true }); key('z', { ctrlKey: true }); key('z', { ctrlKey: true }); key('z', { ctrlKey: true });
if ((floor().Walls || []).length || (floor().Constraints || []).length) fail(`undo did not take the constrained wall back: ${JSON.stringify(floor())}`);

// A locked room does not move, reshape or delete.
tap(polygonFor('kitchen'), 200, 150);
button(' Lock', side())?.onclick?.() ?? query(side(), 'button', true).find(b => b.classList.contains('fp-lock')).onclick();
if (!roomById('kitchen').Locked) fail('the room could not be locked');
const kBefore = JSON.stringify(roomById('kitchen').Shape);
drag(polygonFor('kitchen'), [200, 150], [260, 200]);
if (JSON.stringify(roomById('kitchen').Shape) !== kBefore) fail('a locked room moved');
key('Delete');
if (!roomById('kitchen')) fail('a locked room was deleted');
query(side(), 'button', true).find(b => b.classList.contains('fp-lock')).onclick();
if (roomById('kitchen').Locked) fail('the room could not be unlocked');
// …and a single wall can be locked.
query(side(), '.fp-wall-row', true)[0].querySelectorAll('button')[1].onclick();
if (!(roomById('kitchen').LockedWalls || []).includes(0)) fail('a wall could not be locked');
drag(kCorner(1), [400, 0], [420, 30]);
if (roomById('kitchen').Shape[1].X !== 400) fail('a corner of a locked wall moved');
key('z', { ctrlKey: true });

act_surface: {
  const surfaceSel = query(side(), 'select', true).find(x => query(x, 'option', true).some(o => o.value === 'carpet'));
  surfaceSel.value = 'carpet'; surfaceSel.onchange();
  const colour = query(side(), 'input', true).find(i => i.classList.contains('fp-colour'));
  colour.value = '#aa3344'; colour.onchange();
  if (roomById('kitchen').SurfaceColor !== '#aa3344') fail('the carpet colour was not kept');
  if (!query(sec, 'pattern', true).some(p => p.getAttribute('id') === 'fp-tex-carpet-aa3344')) fail('the recoloured carpet has no pattern of its own');
  if (!query(sec, 'polygon', true).some(p => p.getAttribute('fill') === 'url(#fp-tex-carpet-aa3344)')) fail('the kitchen is not drawn in its carpet colour');
}

if (query(sec, '.fp-banner').hidden || !/will not be kept/.test(textOf(query(sec, '.fp-banner')))) fail(`there is no warning that plan images will be lost: ${textOf(query(sec, '.fp-banner'))}`);
button('Export…', sec).onclick();
['This floor as SVG', 'This floor as PNG', 'All floor plans (JSON)', 'Import floor plans…'].forEach(t => { if (!button(t, sheet())) fail(`the export sheet has no "${t}"`); });
shut();
const more = button('More…', sec);
if (!more) fail('there is no More menu for a phone');
more.onclick();
['Add a floor', 'Floor settings', 'Background', 'Tools…'].forEach(t => { if (!button(t, sheet())) fail(`More has no "${t}" while editing`); });
['Export…', 'Print'].forEach(t => { if (button(t, sheet())) fail(`More offers "${t}" while editing`); });
if (!button('Export…', sec).classList.contains('fp-off') || button('Floor settings', sec).classList.contains('fp-off')) fail('the bar shows Export while editing, or hides Floor settings');
shut();
button('View', sec).onclick();
button('More…', sec).onclick();
['Export…', 'Print'].forEach(t => { if (!button(t, sheet())) fail(`More has no "${t}" while viewing`); });
if (button('Floor settings', sheet())) fail('More offers Floor settings while viewing');
button('Export…', sheet()).onclick();
if (!button('This floor as SVG', sheet())) fail('More › Export did not open the export sheet');
shut();
button('Edit', sec).onclick();

modeTab('Interior').onclick();
toolBtn('Item').onclick();
query(sec, '.fp-kind', true).find(b => b.getAttribute('aria-label') === 'Washer').onclick();
key('0');
tap(svg, 30, 150);
const washer = loc().Placements.find(p => p.Label === 'Washer');
if (!washer) fail('a washer could not be placed');
if (Math.abs(washer.Width - 68.6) > 0.2 || Math.abs(washer.Depth - 76.2) > 0.2) fail(`the washer is not 27 by 30 inches: ${washer.Width} × ${washer.Depth}`);
if (Math.abs(washer.X - (washer.Depth / 2 + 0.5)) > 0.2 || washer.Rotation !== 270) fail(`the washer does not stand with its back to the wall, facing the room: ${JSON.stringify(washer)}`);
if (washer.Room !== 'kitchen') fail('the washer is not in the kitchen');
const body = query(sec, 'g', true).find(g => g.classList.contains('fp-body') && g.dataset?.item === washer.Id);
if (!body || Number(query(body, 'rect', false)?.getAttribute('width')) !== washer.Width) fail('the washer is not drawn at its size');
if (washer.Footprint !== 'washer') fail('the washer does not remember what it is');
if (!query(body, 'g', true).some(g => g.classList.contains('fp-art')) || !query(body, 'circle', true).length) fail('the washer is not drawn as a washer');
// Its corner handle sizes it, and the knob turns it.
toolBtn('Select').onclick();
tap(body, washer.X, washer.Y);
const rs = query(sec, 'rect', true).find(r => r.dataset?.resize === washer.Id);
const knob = query(sec, 'circle', true).find(c => c.dataset?.rotate === washer.Id);
if (!rs || !knob) fail('a selected appliance has no handles to size and turn it');
const wBefore = washer.Width;
const rx = Number(rs.getAttribute('x')) + Number(rs.getAttribute('width')) / 2, ry = Number(rs.getAttribute('y')) + Number(rs.getAttribute('height')) / 2;
drag(rs, [rx, ry], [rx + 20, ry]);
const w2 = loc().Placements.find(p => p.Id === washer.Id);
if (w2.Width === wBefore && w2.Depth === washer.Depth) fail('dragging the corner did not resize the washer');
key('z', { ctrlKey: true });
drag(query(sec, 'circle', true).find(c => c.dataset?.rotate === washer.Id), [Number(knob.getAttribute('cx')), Number(knob.getAttribute('cy'))], [washer.X, washer.Y - 200]);
if (loc().Placements.find(p => p.Id === washer.Id).Rotation !== 0) fail(`turning the washer to face down the plan did not: ${loc().Placements.find(p => p.Id === washer.Id).Rotation}`);
key('z', { ctrlKey: true });
if (!/Size/.test(textOf(side())) || !button('Draw as an icon', side())) fail('the appliance panel does not offer its size');
key('Escape');

// Constraints can be hidden.
toolBtn('Constrain').onclick();
tap(svg, 200, 2);
button('Fix length', sec).onclick();
const consBox = query(sec, 'label', true).find(l => /^\s*Constraints/.test(textOf(l)));
if (!consBox) fail('there is no checkbox to show or hide constraints');
const cb = query(consBox, 'input', false);
cb.checked = false; cb.onchange();
if (query(sec, 'g', true).some(g => g.classList.contains('fp-cons'))) fail('hiding constraints left them drawn');
cb.checked = true; cb.onchange();
if (!query(sec, 'g', true).some(g => g.classList.contains('fp-cons'))) fail('showing constraints did not bring them back');
key('z', { ctrlKey: true });
toolBtn('Select').onclick();

// Right-clicking opens a menu for whatever it was aimed at.
toolBtn('Select').onclick();
key('Escape');
const menu = () => query(sec, '.fp-menu');
const menuItem = (t) => query(menu(), 'button', true).find(b => (b.textContent || '').trim() === t);
const rightClick = (target, x, y) => svg.dispatch('contextmenu', { ...at(x, y), target, preventDefault() { } });
rightClick(itemEl('fridge'), 100, 100);
if (menu().hidden) fail('right-clicking an item opened no menu');
if (!/Fridge/.test(textOf(menu())) || !menuItem('Duplicate') || !menuItem('Wire from here')) fail(`the item menu is not about the item: ${textOf(menu())}`);
const items0 = loc().Placements.length;
menuItem('Duplicate').onclick();
if (loc().Placements.length !== items0 + 1) fail('Duplicate from the menu did nothing');
if (!menu().hidden) fail('the menu stayed open after a choice');
key('z', { ctrlKey: true });
rightClick(polygonFor('kitchen'), 200, 150);
if (!/Kitchen/.test(textOf(menu())) || !menuItem('Lock it')) fail(`the room menu is not about the room: ${textOf(menu())}`);
menuItem('Lock it').onclick();
if (!roomById('kitchen').Locked) fail('locking from the menu did nothing');
rightClick(polygonFor('kitchen'), 200, 150);
menuItem('Unlock it').onclick();
if (roomById('kitchen').Locked) fail('unlocking from the menu did nothing');
rightClick(svg, 900, 600);
if (!menuItem('Fit the floor in view') || !menuItem('Background image…')) fail(`the menu on bare plot offers nothing: ${textOf(menu())}`);
key('Escape');
if (!menu().hidden) fail('Escape did not close the menu');
// Right-button drag: pans with any tool, and opens no menu whichever order the browser sends contextmenu in.
const rightPress = (menuOn, dx, dy, id) => {
  const target = polygonFor('kitchen');
  const ev = (x, y) => ({ ...at(x, y), pointerId: id, button: 2, target, preventDefault() { }, stopPropagation() { this.stopped = true; } });
  const contextmenu = (e) => { sandbox.window.dispatch('contextmenu', e); if (!e.stopped) svg.dispatch('contextmenu', e); };
  sandbox.window.dispatch('pointerdown', ev(200, 150));
  svg.dispatch('pointerdown', ev(200, 150));
  if (menuOn === 'press') contextmenu(ev(200, 150));
  if (dx || dy) svg.dispatch('pointermove', ev(200 + dx, 150 + dy));
  svg.dispatch('pointerup', ev(200 + dx, 150 + dy));
  if (menuOn === 'release') contextmenu(ev(200 + dx, 150 + dy));
};
let rightId = 960;
for (const menuOn of ['press', 'release']) {
  for (const name of ['Select', 'Room']) {
    toolBtn(name).onclick();
    key('0');
    const view = svg.getAttribute('viewBox');
    const rooms = JSON.stringify(floor().Rooms);
    rightPress(menuOn, 60, 40, rightId++);
    if (svg.getAttribute('viewBox') === view) fail(`a right-button drag did not pan with ${name} (menu on ${menuOn})`);
    if (JSON.stringify(floor().Rooms) !== rooms) fail(`a right-button drag changed the rooms with ${name}`);
    if (!menu().hidden) fail(`a right-button drag opened the menu (menu on ${menuOn})`);
    rightPress(menuOn, 0, 0, rightId++);
    if (menu().hidden) fail(`a right-click opened no menu with ${name} (menu on ${menuOn})`);
    key('Escape');
  }
}
toolBtn('Select').onclick();
key('0');
button('View', sec).onclick();
rightClick(itemEl('fridge'), 100, 100);
if (menuItem('Duplicate') || menuItem('Delete') || menuItem('Wire from here') || !menuItem('Edit this floor')) fail(`the item menu offers editing while viewing: ${textOf(menu())}`);
key('Escape');
rightClick(svg, 900, 600);
if (menuItem('Add a room here') || menuItem('Background image…') || !menuItem('Fit the floor in view') || !menuItem('Edit this floor')) fail(`the plot menu offers editing while viewing: ${textOf(menu())}`);
menuItem('Edit this floor').onclick();
if (!button('Edit', sec).classList.contains('is-on')) fail('Edit this floor did not switch to Edit');

button('Floor settings', sec).onclick();
const plotW = query(sheet(), 'input', true).find(i => i.classList.contains('fp-len'));
plotW.value = '40'; plotW.onchange();
if (Math.abs(floor().Width - 40 * ft * 100) > 1) fail(`setting the plot width to 40 ft did not: ${floor().Width}`);
const groundSel = query(sheet(), 'select', true).find(x => query(x, 'option', true).some(o => o.value === 'grass'));
groundSel.value = 'grass'; groundSel.onchange();
if (floor().Ground !== 'grass') fail('the ground could not be set to grass');
shut();
if (!query(sec, 'rect', true).some(r => r.getAttribute('fill') === 'url(#fp-tex-grass)' && r.classList.contains('fp-paper'))) fail('the ground is not drawn as grass');

button('+ Floor', sec).onclick();
query(sheet(), 'input', true).find(i => (i.placeholder || i.getAttribute('placeholder')) === 'Ground floor').value = 'Upstairs';
button('Add floor', sheet()).onclick();
const upstairs = loc().Sites[0].Floors.find(f => f.Name === 'Upstairs');
if (!upstairs || Math.abs(upstairs.Width - 60 * ft * 100) > 1) fail(`adding a floor did not make a 60 ft plot: ${JSON.stringify(upstairs)}`);
if (!query(sec, '.fp-empty').hidden) fail('the empty-floor card covers the plan while drawing');
button('View', sec).onclick();
if (query(sec, '.fp-empty').hidden) fail('an empty floor does not say how to start');

button('Edit', sec).onclick();
if (!sec.classList.contains('is-full')) fail('Edit does not fill the screen');
const edFloor = query(query(sec, '.fp-edbar'), 'select', false);
edFloor.value = 'ground'; edFloor.onchange();
if (!polygonFor('kitchen')) fail('the editor\'s own floor picker did not change floors');
modeTab('Wiring').onclick();
if (!toolBtn('Room').hidden || toolBtn('Wire').hidden || toolBtn('Item').hidden) fail('Wiring shows the room tools, or hides its own');
toolBtn('Select').onclick();
key('Escape');
const kitchenShape = JSON.stringify(roomById('kitchen').Shape);
drag(polygonFor('kitchen'), [200, 150], [260, 180]);
if (JSON.stringify(roomById('kitchen').Shape) !== kitchenShape) fail('a room moved under Wiring');
tap(polygonFor('kitchen'), 200, 150);
if (query(side(), '.fp-name')?.value === 'Kitchen') fail('a room was selected under Wiring');
modeTab('Floor plan').onclick();
const fridgeAt = JSON.stringify(loc().Placements.find(p => p.Id === 'fridge'));
if (!itemEl('fridge').classList.contains('is-aside')) fail('an item is not faded under Floor plan');
drag(itemEl('fridge'), [100, 100], [160, 130]);
if (JSON.stringify(loc().Placements.find(p => p.Id === 'fridge')) !== fridgeAt) fail('an item moved under Floor plan');
tap(itemEl('fridge'), 100, 100);
if (!modeTab('Interior').classList.contains('is-on') || query(side(), 'input', true).every(i => i.value !== 'Fridge')) fail('tapping the fridge under Floor plan did not select it in its own mode');
key('r');
if (!modeTab('Floor plan').classList.contains('is-on') || !toolBtn('Room').classList.contains('is-on')) fail('the Room tool\'s key did not take Edit to Floor plan');
modeTab('Interior').onclick();
toolBtn('Floor').onclick();
query(sec, '.fp-kind', true).find(b => b.getAttribute('aria-label') === 'Tile').onclick();
tap(polygonFor('kitchen'), 200, 150);
if (roomById('kitchen').Surface !== 'tile' || roomById('kitchen').SurfaceColor) fail(`the Floor tool did not tile the kitchen: ${roomById('kitchen').Surface}`);
key('z', { ctrlKey: true });
if (roomById('kitchen').Surface !== 'carpet') fail('undo did not put the carpet back');
toolBtn('Select').onclick();
drag(polygonFor('kitchen'), [200, 150], [260, 180]);
if (JSON.stringify(roomById('kitchen').Shape) !== kitchenShape) fail('a room moved under Interior');
button('Done', sec).onclick();
if (sec.classList.contains('is-full') || !button('View', sec).classList.contains('is-on')) fail('Done did not go back to viewing');

if (!/\.fp-svg\s*\{[^}]*touch-action:\s*none/.test(css)) fail('the plan does not take over touch, so a pinch would zoom the page');
if (!/@media \(max-width:\s*1100px\)\s*\{\s*\.fp-body,\s*\.fp-body\.is-editing\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/.test(css)) fail('the layout does not drop to one column on a narrow screen');

console.log('floor plan check: shading, sizes in feet, undo and redo, drawing, items indoors and out, doors and windows, wires, scale, textures, tags and Home Assistant OK');
