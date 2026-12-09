// Trends timeline: drawn, and a dragged window fetches that stretch.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom, query } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8'))
  .filter(n => n.key !== '_README');
const fail = (m) => { console.error('trends timeline check FAILED: ' + m); process.exit(1); };
const tick = (ms = 60) => new Promise(r => setTimeout(r, ms));

// Day-end readings of the energy counter, one before the window then seven days, each ending at 05:00 UTC.
const dayEnd = (i) => new Date(Date.UTC(2026, 6, 31, 5) + i * 86_400_000).toISOString();
const nodes = [
  { node: 'solar', label: 'Solar', kind: 'solar', balance: 'solar' },
  { node: 'grid', label: 'Grid', kind: 'grid', balance: 'grid' },
  { node: 'battery', label: 'Battery', kind: 'battery', balance: 'battery' },
];
const whole = {
  ok: true, metric: 'energy', units: 'kWh', source: 'prometheus',
  days: Array.from({ length: 8 }, (_, i) => dayEnd(i).slice(0, 10)),
  at: Array.from({ length: 8 }, (_, i) => dayEnd(i)),
  series: nodes.map((n, k) => ({ ...n, values: Array.from({ length: 8 }, (_, i) => 100 * (k + 1) + i * 10 * (k + 1)) })),
};
// A picked stretch comes back sampled, not as daily totals.
const detail = {
  ok: true, metric: 'energy', units: 'kWh', source: 'prometheus', stepSeconds: 3600,
  at: ['2026-08-02T00:00:00Z', '2026-08-02T01:00:00Z', '2026-08-02T02:00:00Z', '2026-08-02T03:00:00Z'],
  series: nodes.map((n, k) => ({ ...n, values: [10 * (k + 1), 11 * (k + 1), 13 * (k + 1), 16 * (k + 1)] })),
};

const asked = [];
const { sandbox, getEl } = makeDom({
  bodies: (url) => {
    if (url.includes('/api/flow/series')) {
      asked.push(url);
      return structuredClone(url.includes('from=') ? detail : whole);
    }
    if (url.includes('/api/flow/metrics'))
      return { ok: true, metrics: [
        { metric: 'realpower', units: 'W', epoch: 'instant' },
        { metric: 'energy', units: 'kWh', epoch: 'lifetime' }] };
    return url.includes('/api/schema') ? schema
      : url.includes('/api/instances') ? { ok: true, instances: [] }
      : url.includes('/api/config') ? { EnergyFlow: { Nodes: [], Links: [] }, History: { Enabled: true } }
      : { ok: true };
  },
});
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'app.js' });
await tick(50);

const link = query(getEl('nav'), 'a', true).find(a => a.dataset.label === 'Trends');
if (!link) fail('no Trends page');
link.click();
await tick(300);
const sec = query(getEl('sections'), '.section', true).find(s => s.classList.contains('active'));

const strip = () => query(sec, '.trend-timeline');
const svg = () => query(strip(), 'svg');
const picks = () => asked.filter(u => u.includes('from='));
if (!strip() || strip().hidden) fail('Trends has no timeline');
if (query(svg(), 'polyline', true).filter(p => p.attrs.class === 'trend-timeline-line').length !== 2)
  fail('the timeline does not draw grid and solar');
const s = svg(); s.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1200, height: 72 });
s._on.pointerdown[0]({ clientX: 100, pointerId: 1, preventDefault() { } });
sandbox.window.dispatch('pointermove', { clientX: 600, pointerId: 1 });
sandbox.window.dispatch('pointerup', { clientX: 600, pointerId: 1 });
await tick();
if (picks().length !== 1) fail(`drawing a window fetched ${picks().length} stretches`);
console.log('trends timeline check passed');
