// Flow at a past moment: the timeline under the header's time picks the moment.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom, query, pickRange } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8'))
  .filter(n => n.key !== '_README');
const fail = (m) => { console.error('flow timeline check FAILED: ' + m); process.exit(1); };

const at = ['2025-04-21T10:00:00Z', '2025-04-21T10:05:00Z', '2025-04-21T10:10:00Z'];
const series = { ok: true, metric: 'realpower', units: 'W', source: 'local', stepSeconds: 300, at,
  series: [{ node: 'grid', label: 'Grid', kind: 'grid', values: [100, 200, 300] }] };
const graph = (historical) => ({ ok: true, metric: 'realpower', units: 'W', historical, at: at[2], source: 'local',
  nodes: [{ id: 'grid', label: 'Grid', kind: 'grid', value: 100, derivation: 'measured' },
          { id: 'panel', label: 'Panel', kind: 'panel', value: 100, derivation: 'measured' }],
  links: [{ source: 'grid', target: 'panel', value: 100 }] });

const asked = [];
const { sandbox, getEl } = makeDom({
  bodies: (url) => {
    asked.push(url);
    if (url.includes('/api/flow/series')) return series;
    return url.includes('/api/schema') ? schema
      : url.includes('/api/instances') ? { ok: true, instances: [] }
      : url.includes('/api/config') ? { EnergyFlow: { Nodes: [], Links: [] }, History: { Enabled: true } }
      : url.includes('/api/flow/live') ? { ok: true, values: [] }
      : url.includes('/api/flow/withheld') ? { ok: true, sources: [] }
      : url.includes('/api/flow') ? graph(url.includes('at='))
      : { ok: true };
  },
});
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'app.js' });
await new Promise(r => setTimeout(r, 50));
const tick = () => new Promise(r => setTimeout(r, 50));
query(getEl('nav'), 'a', true).find(a => a.dataset.label === 'Flow').click();
await tick();

const sec = query(getEl('sections'), '.section', true).find(x => query(x, '.flow-gestures', true).length > 0);
if (!sec) fail('could not find the Flow section');
const strip = query(sec, '.trend-timeline', false);
if (!strip) fail('the Flow page has no timeline');
if (!strip.hidden) fail('the timeline shows while live');

const flowAsks = () => asked.filter(u => /\/api\/flow(\?|$)/.test(u));
await pickRange(getEl, { day: '2025-04-21', time: '12:00' });
await tick();
if (!asked.some(u => u.includes('/api/flow/series?from='))) fail('the timeline was not loaded');
if (strip.hidden) fail('the timeline is hidden at a past moment');

const svg = query(strip, 'svg', false);
svg.dispatch('pointerdown', { clientX: 0, pointerId: 1 });
sandbox.window.dispatch('pointerup', { pointerId: 1 });
await tick();
if (!flowAsks().at(-1).includes('at=' + encodeURIComponent(new Date(at[0]).toISOString())))
  fail(`clicking the timeline did not load that moment: ${flowAsks().at(-1)}`);

query(strip, 'button', true).find(b => b.textContent === '▶').click();
await tick();
if (!flowAsks().at(-1).includes('at=' + encodeURIComponent(new Date(at[1]).toISOString())))
  fail(`▶ did not step to the next reading: ${flowAsks().at(-1)}`);

await pickRange(getEl, { day: '2025-04-21', days: '7' });
await tick();
if (!strip.hidden) fail('the timeline shows over a run of days');

await pickRange(getEl, { live: true });
await tick();
if (!strip.hidden) fail('the timeline stays after switching back to live');
if (flowAsks().at(-1).includes('at=')) fail('switching back still asks for a past moment');

console.log('flow timeline check: OK');
