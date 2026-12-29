// Kiosk: theme from the URL, and the top-loads list.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom } from './domstub.mjs';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const plugin = '../../plugins/rPDU2MQTT.Plugin.Kiosk/wwwroot/';
const page = async (file, names) => (await read(plugin + file)).replace(/return mount;\s*$/, `Object.assign(globalThis, { ${names} });`);
const code = await read('../wwwroot/app.js');
const fail = (m) => { console.error('kiosk check FAILED: ' + m); process.exit(1); };
const schema = JSON.parse(await read('./schema.fixture.json')).filter(n => n.key !== '_README');
const flow = {
  ok: true, units: 'W', metric: 'realpower',
  nodes: [{ id: 'grid', label: 'Grid', kind: 'grid', value: 900 }, { id: 'panel', label: 'Panel', kind: 'panel', value: 900 },
    { id: 'rack', label: 'Rack', kind: 'node', value: 700 }, { id: 'lamp', label: 'Lamp', kind: 'node', value: 0 }],
  links: [{ source: 'grid', target: 'panel', value: 900 }, { source: 'panel', target: 'rack', value: 700 }, { source: 'panel', target: 'lamp', value: 0 }],
};
const builtIn = [{ Id: 'overview', Name: 'Overview', Type: 'overview', Enabled: true, RequireSignIn: true }, { Id: 'sankey', Name: 'Sankey', Type: 'sankey', Enabled: true, RequireSignIn: true }];
const asked = [];
const { sandbox } = makeDom({
  bodies: (url) => {
    asked.push(url.split('?')[0]);
    return url.includes('/api/schema') ? schema
      : url.includes('/api/config') ? { EnergyFlow: { Nodes: [], Links: [] }, History: { Enabled: false } }
      : url.includes('/kiosk/views') ? { ok: true, result: { ok: true, views: builtIn } }
      : /\/api\/flow(\?|$)/.test(url) ? flow : { ok: true };
  },
});
sandbox.URLSearchParams = URLSearchParams;
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'app.js' });
await new Promise(r => setTimeout(r, 50));
const run = (js) => vm.runInContext(js, sandbox);
run(`(() => { ${await page('kiosk.js', 'kioskTheme, kkNice, kkSplit, kkSocLevel, kkLoads, kkViewId, kkFlowSettings')} })()`);
run(`(() => { ${await page('kiosk-views.js', 'kioskViews: mount, kvSlug, kvFreeId')} })()`);

if (run("kioskTheme('?theme=dark')") !== 'dark') fail('?theme=dark is not dark');
if (run("kioskTheme('?theme=light')") !== 'light') fail('?theme=light is not light');
if (run("kioskTheme('?theme=blue')") !== null) fail('an unknown theme is not ignored');
if (run("kioskTheme('')") !== null) fail('no theme does not follow the system');
for (const [v, want] of [[0, 0], [7.2, 8], [1800, 2000], [2300, 2500], [4100, 5000], [9600, 10000]])
  if (run(`kkNice(${v})`) !== want) fail(`the axis above ${v} is ${run(`kkNice(${v})`)}, not ${want}`);

const split = (p) => run(`JSON.stringify(kkSplit(${JSON.stringify(p)}))`);
let s = JSON.parse(split({ solar: 6800, home: 2600, battery: -2400, grid: -1800 }));
if (s.solarHome !== 2600 || s.solarBattery !== 2400 || s.solarGrid !== 1800 || s.gridHome || s.batteryHome) fail('midday split ' + JSON.stringify(s));
s = JSON.parse(split({ solar: 400, home: 2900, battery: 1200, grid: 1300 }));
if (s.solarHome !== 400 || s.batteryHome !== 1200 || s.gridHome !== 1300 || s.solarGrid) fail('evening split ' + JSON.stringify(s));
s = JSON.parse(split({ solar: 0, home: 1000, battery: -2000, grid: 3000 }));
if (s.gridHome !== 1000 || s.gridBattery !== 2000) fail('grid charging split ' + JSON.stringify(s));

if (run('kkSocLevel(82)') !== 'good' || run('kkSocLevel(46)') !== 'warn' || run('kkSocLevel(12)') !== 'bad' || run('kkSocLevel(null)') !== 'none') fail('battery colour levels');

const graph = {
  nodes: [
    { id: 'solar', label: 'Solar', kind: 'solar', value: 3000 },
    { id: 'grid', label: 'Grid', kind: 'grid', value: 1000 },
    { id: 'panel', label: 'Panel', kind: 'panel', value: 4000 },
    { id: 'hvac', label: 'HVAC', kind: 'node', value: 2500 },
    { id: 'rack', label: 'Rack', kind: 'node', value: 1500 },
    { id: 'ups', label: 'UPS', kind: 'node', value: 1200 },
    { id: 'rack#unmeasured', label: 'Unmeasured load', kind: 'unmeasured', value: 300, synthetic: true },
  ],
  links: [
    { source: 'solar', target: 'panel', value: 3000 }, { source: 'grid', target: 'panel', value: 1000 },
    { source: 'panel', target: 'hvac', value: 2500 }, { source: 'panel', target: 'rack', value: 1500 },
    { source: 'rack', target: 'ups', value: 1200 }, { source: 'rack', target: 'rack#unmeasured', value: 300 },
  ],
};
const loads = JSON.parse(run(`JSON.stringify(kkLoads(${JSON.stringify(graph.nodes)}, ${JSON.stringify(graph.links)}))`));
if (loads.map(l => l.label).join() !== 'HVAC,UPS') fail('loads now ' + JSON.stringify(loads));
const split2 = JSON.parse(run(`JSON.stringify(kkLoads([{id:'s',kind:'solar',balance:'solar',value:5},{id:'g',kind:'grid',balance:'grid',value:5},{id:'a',kind:'node',value:3},{id:'b',kind:'node',value:4}], [{source:'s',target:'a',value:3},{source:'g',target:'b',value:4}]))`));
if (split2.map(l => l.label).join() !== 'b,a') fail('loads with no common hub ' + JSON.stringify(split2));

if (run("kkViewId('/kiosk')") !== null || run("kkViewId('/kiosk/')") !== null || run("kkViewId('/kiosk/floor-plan')") !== 'floor-plan') fail('the view an address names');

// Every flow view draws using only signed-out requests.
for (const type of ['sankey', 'sunburst', 'treemap', 'map']) {
  asked.length = 0;
  run(`globalThis.box = el('div'); globalThis.shown = flowView(box, kkFlowSettings({ Type: '${type}', Node: 'panel' }));`);
  await run('shown.show()');
  await new Promise(r => setTimeout(r, 20));
  const drawn = run('box.children[0].textContent');
  if (!drawn.includes('Rack')) fail(`${type} does not draw the rack`);
  if (run('box.children[0].querySelectorAll("[data-node]").map(n => n.attrs["data-node"]).includes("grid")')) fail(`${type} draws what is above its start node`);
  const extra = asked.filter(u => !['/api/flow', '/api/flow/devices', '/api/flow/readings'].includes(u));
  if (extra.length) fail(`${type} asks for ${extra.join()}`);
}
// Expand all includes groups added later.
run('globalThis.kept = state.data; state.data = { EnergyFlow: { Groups: [{ Id: "ga", Members: [] }] } }; fixFlowView(kkFlowSettings({ ExpandAll: true })); ensureGroupState();');
if (run('collapsedGroups.has("ga")')) fail('Expand all leaves a group collapsed');
run('state.data.EnergyFlow.Groups.push({ Id: "gb", Members: [] }); ensureGroupState();');
if (run('collapsedGroups.has("gb")')) fail('Expand all leaves a new group collapsed');
run('fixFlowView(kkFlowSettings({})); state.data.EnergyFlow.Groups.push({ Id: "gc", Members: [] }); ensureGroupState();');
if (!run('collapsedGroups.has("gc")')) fail('a group does not start collapsed');
run('state.data = kept;');

// Either half can be drawn alone.
flow.nodes.push({ id: 'pump', label: 'Pump', kind: 'node', value: 200 }); flow.links.push({ source: 'panel', target: 'pump', value: 200 });
for (const type of ['sunburst', 'treemap']) for (const [off, there, gone] of [['Destinations', 'Grid', 'Rack'], ['Sources', 'Rack', 'Grid']]) {
  run(`globalThis.box = el('div'); globalThis.shown = flowView(box, kkFlowSettings({ Type: '${type}', ${off}: false }));`);
  await run('shown.show()');
  await new Promise(r => setTimeout(r, 20));
  const drawn = run('[...box.querySelectorAll(".sunburst-svg, .treemap")].map(e => e.textContent).join()');
  if (!drawn.includes(there) || drawn.includes(gone)) fail(`${type} without ${off}: ${drawn}`);
}
flow.nodes.pop(); flow.links.pop();

// Adaptive hides small nodes only on small displays.
for (const [w, h, all] of [[2600, 1500, true], [320, 60, false]]) {
  run(`globalThis.box = el('div'); globalThis.shown = flowView(box, kkFlowSettings({ Type: 'treemap', HideAdaptive: true })); shown.sec.clientWidth = ${w}; shown.sec.clientHeight = ${h};`);
  flow.nodes.push({ id: 'tiny', label: 'Tiny', kind: 'node', value: 40 }); flow.links.push({ source: 'panel', target: 'tiny', value: 40 });
  await run('shown.show()');
  await new Promise(r => setTimeout(r, 20));
  flow.nodes.pop(); flow.links.pop();
  if (run('box.children[0].textContent.includes("Tiny")') !== all) fail(`adaptive at ${w} by ${h}`);
}

if (run('localStorage.getItem("rpdu-flow-mode")')) fail('a kiosk view changed the browser\'s own Flow settings');

if (run("kvSlug('Floor Plan: Upstairs')") !== 'floor-plan-upstairs') fail('an address from a name');
if (run("kvFreeId([{ Id: 'map' }, { Id: 'map-2' }], 'Map')") !== 'map-3') fail('a taken address');
run('globalThis.sec = el("div"); globalThis.views = kioskViews(sec, pluginPageHost());');
await run('views.show()');
const text = run('sec.textContent');
if (!text.includes('/kiosk/overview') || !text.includes('/kiosk/sankey')) fail('the page does not list each address');
if (run('state.data.Plugins?.kiosk')) fail('opening the page changed the configuration');
run('const on = sec.querySelectorAll("input")[1]; on.checked = false; on.onchange();');
if (run('state.data.Plugins.kiosk.Views.length') !== 2 || run('state.data.Plugins.kiosk.Views[1].Enabled') !== false) fail('turning a view off');
// Settings and options show their help.
const node = (key, description, more = {}) => ({ key, label: key, description, type: 'string', ...more });
sandbox.kioskSchema = { key: 'kiosk', label: 'Kiosk', type: 'object', properties: [{ key: 'Views', type: 'list', valueSchema: { type: 'object', properties: [
  node('Metric', 'What the diagram measures.', { type: 'enum', enumValues: ['realpower', 'current'], enumDescriptions: ['In watts.', 'In amps.'] }),
  node('HideEmpty', 'Leave out nodes at 0.', { type: 'bool' }),
] } }] };
run('state.schema.push(kioskSchema); const openRow = [...sec.querySelectorAll("button")].filter(b => b.textContent === "Settings")[1]; openRow.onclick();');
const marks = run('JSON.stringify([...sec.querySelectorAll(".hint")].map(h => h.attrs.title || h.title))');
for (const want of ['What the diagram measures.', 'In watts.', 'In amps.', 'Leave out nodes at 0.'])
  if (!marks.includes(want)) fail(`the kiosk settings do not show "${want}": ${marks}`);
console.log('kiosk: theme from the URL, round axes, power split, battery levels, loads, flow views, addresses, settings, help');
