// The Energy board is drawn from /api/flow without waiting on the trend series.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom, query } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8'))
  .filter(n => n.key !== '_README');
const fail = (m) => { console.error('energy-trend check FAILED: ' + m); process.exit(1); };
const cn = (e) => String((e && (e.className || (e.attrs && e.attrs.class))) || '');

const cfg = { EnergyFlow: { Nodes: [{ Id: 'grid', Kind: 'grid' }, { Id: 'solar', Kind: 'solar' }], Links: [] }, History: { Enabled: true } };
const today = {
  ok: true, metric: 'energy_d', units: 'kWh',
  nodes: [{ id: 'solar', label: 'Solar', kind: 'solar', balance: 'solar', value: 41.2 }, { id: 'grid', label: 'Grid', kind: 'grid', balance: 'grid', value: 2.0 }],
  links: [],
};

let seriesAsked = 0;
const { sandbox, getEl } = makeDom({
  bodies: (url) =>
    url.includes('/api/schema') ? schema :
    url.includes('/api/config') ? cfg :
    url.includes('/api/instances') ? { ok: true, instances: [] } :
    url.includes('/api/flow/series') ? (seriesAsked++, new Promise(() => { })) :
    url.includes('/api/flow/live') ? { ok: true, values: [] } :
    url.includes('/api/flow') ? today :
    { ok: true },
});
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'app.js' });
await new Promise(r => setTimeout(r, 50));
query(getEl('nav'), 'a', true).find(a => a.dataset.label === 'Energy').click();
await new Promise(r => setTimeout(r, 400));

if (!seriesAsked) fail('the trend series was never asked for');
const tiles = query(getEl('sections'), 'div', true).filter(d => cn(d).includes('energy-tile'));
if (!tiles.some(t => t.textContent.includes('Solar'))) fail('the board waits on the trend series before drawing');
console.log('energy-trend check passed');
process.exit(0);
