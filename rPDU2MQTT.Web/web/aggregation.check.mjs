// The aggregation picker on Trends, Node Trends and the node history window.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom, query } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8')).filter(n => n.key !== '_README');
const fail = (m) => { console.error('aggregation check FAILED: ' + m); process.exit(1); };
const wait = (ms) => new Promise(r => setTimeout(r, ms));

const range = { min: 11, minAt: '2026-08-01T07:12:00Z', max: 4321, maxAt: '2026-08-01T09:41:00Z', avg: 500, last: 160, p90: 777, coveredSeconds: 7200 };
let solars = 1, stats = true;
const asked = [];
const answer = (url) => {
  const stat = /[?&]stat=(\w+)/.exec(url)?.[1] || 'last';
  const volts = url.includes('metric=voltage');
  const energy = !volts && !url.includes('metric=realpower');
  const lane = (node, kind, balance) => ({ node, label: node, kind, balance, values: [100, 110, 120], ...(url.includes('range=1') && stats ? { range } : {}) });
  return {
    ok: true, metric: energy ? 'energy_d' : 'realpower', units: energy ? 'kWh' : volts ? 'V' : 'W', source: 'local', stat, stats: stats && !energy, stepSeconds: 3600,
    ...(energy ? { days: ['2026-07-30', '2026-07-31', '2026-08-01'] } : {}),
    at: [6, 7, 8].map(h => new Date(Date.UTC(2026, 7, 1, h)).toISOString()),
    series: [lane('grid', 'grid', 'grid'), lane('pv', 'solar', 'solar'), ...(solars > 1 ? [lane('pv2', 'solar', 'solar')] : []), lane('home', 'load', 'home')],
  };
};
const { sandbox, getEl } = makeDom({
  bodies: (url) => {
    if (url.includes('/api/flow/series')) { asked.push(decodeURIComponent(url)); return structuredClone(answer(url)); }
    return url.includes('/api/flow/metrics') ? { ok: true, metrics: [{ metric: 'realpower', units: 'W', epoch: 'instant' }, { metric: 'energy', units: 'kWh', epoch: 'lifetime' },
      { metric: 'voltage', units: 'V', epoch: 'instant', additive: false }] }
      : url.includes('/api/schema') ? schema
      : url.includes('/api/instances') ? { ok: true, instances: [] }
      : url.includes('/api/config') ? { EnergyFlow: { Nodes: [], Links: [] }, History: { Enabled: true } }
      : url.includes('/api/flow') ? { ok: true, nodes: [], links: [] }
      : { ok: true };
  },
});
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'app.js' });
await wait(50);

const pages = query(getEl('nav'), 'a', true).filter(a => / ?Trends$/.test(a.dataset.label || ''));
const active = () => query(getEl('sections'), '.section', true).find(s => s.classList.contains('active'));
const pick = async (sel, value) => { sel.value = value; asked.length = 0; sel.onchange(); await wait(40); };
const selectWith = (root, value) => query(root, 'select', true).find(s => (s.children || []).some(o => o.value === value));
for (const link of pages) {
  const name = link.dataset.label;
  solars = 1; stats = true;
  link.click();
  await wait(100);
  const sec = active();
  const use = selectWith(sec, 'p90');
  if (!use) fail(`${name}: no aggregation picker`);
  const hidden = () => query(sec, 'label', true).find(l => (l.children || []).includes(use)).hidden;
  if (hidden() || use.value !== 'total') fail(`${name}: energy does not show the picker on total`);
  if (/stat=/.test(asked.at(-1))) fail(`${name}: asked for an aggregation of energy: ${asked.at(-1)}`);
  // Any other choice charts the power behind the energy, over the same days.
  await pick(use, 'max');
  if (!/days=30&metric=realpower&stat=max/.test(asked.at(-1))) fail(`${name}: max on energy did not chart the max power: ${asked.at(-1)}`);
  if (selectWith(sec, 'realpower').value !== 'realpower') fail(`${name}: the measurement still says energy`);
  await pick(selectWith(sec, 'realpower'), 'energy');
  if (use.value !== 'total') fail(`${name}: back on energy, the picker does not say total`);
  await pick(selectWith(sec, 'realpower'), 'realpower');
  await pick(selectWith(sec, 'minutes=360'), 'minutes=360');
  if (hidden()) fail(`${name}: power has no aggregation picker`);
  if (use.value !== 'last' || /stat=/.test(asked.at(-1))) fail(`${name}: power does not open on latest: ${asked.at(-1)}`);

  await pick(use, 'max');
  if (!/stat=max/.test(asked.at(-1))) fail(`${name}: max was not asked for: ${asked.at(-1)}`);
  if (!/max power/i.test(sec.textContent)) fail(`${name}: the charts do not say they hold the max`);
  if (/Sources|Total energy by node|Base load/.test(sec.textContent)) fail(`${name}: peaks were added up as energy`);

  if (name === 'Trends') {
    // Two solar nodes peak at different times, so each has its own line.
    solars = 2;
    await pick(use, 'max');
    if (use.value !== 'max' || !/pv2/.test(sec.textContent)) fail('Trends: the max of two solar nodes is not drawn node by node');
    solars = 1;
  } else if (!/4,?321/.test(sec.textContent) || !/777/.test(sec.textContent)) fail('Node Trends: the table does not give the peak and p90 of the whole window');

  // Any recorded reading takes them, and volts are never stacked.
  await pick(selectWith(sec, 'realpower'), 'voltage');
  if (!/metric=voltage&stat=max/.test(asked.at(-1)) || !/Max voltage by/.test(sec.textContent)) fail(`${name}: max voltage was not charted: ${asked.at(-1)}`);
  if (/Sources|Energy \(kWh|Other/.test(sec.textContent)) fail(`${name}: voltages were added up`);

  stats = false;
  await pick(use, 'last');
  if (!hidden()) fail(`${name}: offers an aggregation the history backend cannot give`);
}

stats = true;
const sheet = async (nodes) => {
  asked.length = 0;
  sandbox.openHistorySheet({ title: 'x', nodes, lineLabel: nodes[0] });
  await wait(40);
  return query(getEl('overlay'), '.stat-select', true).at(-1);
};
const one = await sheet(['home']);
if (!one) fail('the history window has no aggregation picker');
if (/stat=/.test(asked.at(-1))) fail('the history window does not open on latest');
await pick(one, 'max');
if (!/stat=max/.test(asked.at(-1)) || !/range=1/.test(asked.at(-1))) fail(`the history window did not ask for the max: ${asked.at(-1)}`);
const two = await sheet(['pv', 'home']);
if (!two.children.find(o => o.value === 'max').disabled) fail('the history window adds up the peaks of two nodes');

console.log('aggregation: latest by default, average, min, max and p90 on request, a total on energy, and no summed peaks');
process.exit(0);
