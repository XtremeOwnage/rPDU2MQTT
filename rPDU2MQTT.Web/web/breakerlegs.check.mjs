// Two-pole breakers measured per leg (#598): one row on the Nodes page, combined on MQTT Import, two channels per directory line.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom, query } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8')).filter(n => n.key !== '_README');
const fail = (m) => { console.error('breaker legs check FAILED: ' + m); process.exit(1); };
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const node = (Id, Label, Tags) => ({ Id, Label, Kind: 'breaker', Tags, Sources: [{ Type: 'mqtt', Topic: 't/' + Id, Metric: 'realpower' }] });
const cfg = {
  History: { Enabled: false },
  EnergyFlow: {
    Nodes: [
      { Id: 'panel', Label: 'Main Panel', Kind: 'panel' },
      node('n31_1_1', 'Dryer L1', ['imported']), node('n31_2_10', 'Dryer L2', ['n31']),
      { Id: 'motor', Label: 'Drum', Kind: 'load' },
    ],
    Links: [{ From: 'panel', To: 'n31_1_1' }, { From: 'panel', To: 'n31_2_10' }, { From: 'n31_1_1', To: 'motor' }],
    Groups: [{ Id: 'laundry', Members: ['n31_1_1', 'n31_2_10'] }],
    Panels: [{ Id: 'main', Name: 'Main', Slots: 12, Node: 'panel', Breakers: [{ Slot: 1, Number: '1,3', Poles: 2, Description: 'Dryer', State: 'identified' }] }],
    Clamps: [1, 2].map(Leg => ({ Panel: 'main', Breaker: '1,3', Leg, Channel: Leg === 1 ? 'n31_1_1' : 'n31_2_10' })),
  },
};
const reading = (device, i) => ({ id: device, label: device, device, topic: `t/${device}`, metric: 'realpower', unit: 'W' });
const row = { line: '5,7', number: '5,7', slot: 5, poles: 2, half: null, wire: '', amps: null, channel: 'n31_1_1', channelKnown: true, channel2: 'n31_2_10', channel2Known: true, description: 'Oven', state: 'identified', note: null, effect: 'add' };

const { sandbox, getEl } = makeDom({
  bodies: (url) => url.includes('/api/schema') ? schema
    : url.includes('/api/instances') ? { ok: true, instances: [] }
    : url.includes('/api/config') ? cfg
    : url.includes('/api/mqtt/profiles') ? { ok: true, profiles: [] }
    : url.includes('/api/mqtt/importable') ? { ok: true, scanned: 2, readings: ['Water Heater L1', 'Water Heater L2', 'Fan'].map(reading) }
    : url.includes('/api/panels/import') ? { ok: true, rows: [row] }
    : url.includes('/api/panels') ? { ok: true, findings: [], panels: cfg.EnergyFlow.Panels.map(p => ({ id: p.Id, name: p.Name, slots: p.Slots, node: p.Node, breakers: [] })) }
    : url.includes('/api/flow') ? { ok: true, nodes: [], links: [], legs: [] }
    : { ok: true },
});
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'app.js' });
await wait(50);
const open = async (label) => {
  query(getEl('nav'), 'a', true).find(a => a.dataset.label === label).click();
  await wait(150);
  return query(getEl('sections'), '.section', true).find(s => s.classList.contains('active'));
};
const flow = cfg.EnergyFlow;

let sec = await open('Nodes');
const rows = query(query(sec, 'tbody'), 'tr', true);
const ids = rows.map(r => query(r, 'code').textContent);
if (!same(ids, ['panel', 'motor', 'breaker:main:1,3'])) fail(`the Nodes page lists ${ids.join(' | ')}`);
const text = rows[2].textContent;
for (const want of ['Dryer', 'imported, n31', 'Main Panel', 'n31_1_1, n31_2_10', 'Edit breaker'])
  if (!text.includes(want)) fail(`the breaker's row has no "${want}": ${text}`);
if (!same(flow.Links, [{ From: 'panel', To: 'breaker:main:1,3' }, { From: 'breaker:main:1,3', To: 'motor' }])) fail(`links still name the legs: ${JSON.stringify(flow.Links)}`);
if (!same(flow.Groups[0].Members, ['breaker:main:1,3'])) fail('the group still names the legs');
if (!flow.Nodes.some(n => n.Id === 'n31_1_1')) fail('the leg lost its bindings');

sec = await open('MQTT Import');
const button = (t) => query(sec, 'button', true).find(b => (b.textContent || '').startsWith(t));
button('Scan broker').click();
await wait(100);
const bar = query(sec, '.mi-combine');
const tick = (label, on = true) => {
  const cb = query(query(sec, 'tr', true).find(r => r.textContent.includes(label)), 'input');
  cb.checked = on; cb.onchange({});
};
if (!bar.hidden) fail('combining is offered with nothing selected');
tick('Water Heater L1'); tick('Water Heater L2'); tick('Fan');
if (!bar.hidden) fail('combining is offered for three channels');
tick('Fan', false);
if (bar.hidden) fail('combining is not offered for two channels');
const [target, slot] = query(bar, 'select', true);
target.value = target.children.find(o => /^New breaker/.test(o.textContent)).value;
target.onchange();
if (slot.children.some(o => o.value === '1' || o.value === '3')) fail('a taken slot is offered');
if (query(bar, 'input').value !== 'Water Heater') fail(`the breaker is named "${query(bar, 'input').value}"`);
slot.value = '2'; slot.onchange();
button('Add 2 selected').click();
await wait(50);
const heater = flow.Panels[0].Breakers.find(b => b.Number === '2,4');
if (!heater || heater.Poles !== 2 || heater.Description !== 'Water Heater') fail('no two-pole breaker was made');
const clamps = flow.Clamps.filter(c => c.Breaker === '2,4').map(c => [c.Leg, c.Channel]);
if (!same(clamps, [[1, 'water_heater_l1'], [2, 'water_heater_l2']])) fail(`the legs are ${JSON.stringify(clamps)}`);

sec = await open('Breaker Panels');
button('Import…').onclick();
await wait(50);
const sheet = query(getEl('overlay'), '.sheet');
const paste = query(sheet, 'textarea');
paste.value = '5,7,N31,1,1,N31,2,10: Oven'; paste.oninput();
await wait(400);
if (!/n31_1_1 . n31_2_10/.test(query(sheet, '.ps-row').textContent)) fail('the preview does not show both channels');
query(sheet, 'button', true).find(b => b.textContent === 'Apply to the panel').onclick();
if (!same(flow.Clamps.filter(c => c.Breaker === '5,7').map(c => [c.Leg, c.Channel]), [[1, 'n31_1_1'], [2, 'n31_2_10']])) fail('a line with two channels did not map both legs');

console.log('breaker legs: one node per two-pole breaker; legs combine on import; two channels per directory line');
process.exit(0);
