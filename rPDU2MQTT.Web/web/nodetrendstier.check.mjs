// Node Trends: a node and the nodes it already counts are never added together.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom, query } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8'))
  .filter(n => n.key !== '_README');
const fail = (m) => { console.error('node trends tier check FAILED: ' + m); process.exit(1); };

const series = {
  ok: true, metric: 'energy', units: 'kWh', source: 'prometheus',
  days: ['2026-08-01', '2026-08-02', '2026-08-03'],
  series: [
    { node: 'strips', label: 'AC Heat Strips', kind: 'breaker', values: [0, 10, 20] },
    { node: 'strips_l1', label: 'AC Heat Strips L1', kind: 'breaker', counted: ['strips'], values: [0, 5, 10] },
    { node: 'strips_l2', label: 'AC Heat Strips L2', kind: 'breaker', counted: ['strips'], values: [0, 5, 10] },
    { node: 'fridge', label: 'Fridge', kind: 'breaker', values: [0, 2, 4] },
  ],
};

const { sandbox, getEl } = makeDom({
  bodies: (url) => url.includes('/api/flow/series') ? structuredClone(series)
    : url.includes('/api/flow/metrics') ? { ok: true, metrics: [{ metric: 'energy', units: 'kWh', epoch: 'lifetime' }] }
    : url.includes('/api/schema') ? schema
    : url.includes('/api/instances') ? { ok: true, instances: [] }
    : url.includes('/api/config') ? { EnergyFlow: { Nodes: [], Links: [] }, History: { Enabled: true } }
    : { ok: true },
});
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'app.js' });
await new Promise(r => setTimeout(r, 50));
query(getEl('nav'), 'a', true).find(a => a.dataset.label === 'Node Trends').click();
await new Promise(r => setTimeout(r, 300));
const sec = query(getEl('sections'), '.section', true).find(s => s.classList.contains('active'));
if (!sec) fail('no Node Trends section');

const charts = query(sec, '.trend-charts') || sec;
const text = charts.textContent;
if (!text.includes('AC Heat Strips')) fail('the breaker is not charted');
if (text.includes('AC Heat Strips L1') || text.includes('AC Heat Strips L2')) fail('a leg is charted beside its breaker');
if (!text.includes('83.3%')) fail(`shares are not of the breaker and the fridge alone: ${text.match(/\d+\.\d%/g)}`);

const l1 = query(sec, 'button', true).find(b => b.textContent === '● AC Heat Strips L1');
if (!l1) fail('the leg is not selected');
if (!l1.title.includes('counted in AC Heat Strips')) fail(`the leg's chip does not say what counts it: ${l1.title}`);

// Without the breaker, its legs are charted.
query(sec, 'button', true).find(b => b.textContent === '● AC Heat Strips').click();
await new Promise(r => setTimeout(r, 50));
if (!(query(sec, '.trend-charts') || sec).textContent.includes('AC Heat Strips L1')) fail('the legs are not charted without their breaker');

console.log('node trends tier: a node beside the nodes it counts is charted once');
