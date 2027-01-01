// A reading is shown at a scale a person reads.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom, query } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8'))
  .filter(n => n.key !== '_README');
const fail = (m) => { console.error('units check FAILED: ' + m); process.exit(1); };

/// Render one flow graph and hand back every label the diagram drew.
const labelsFor = async (units, values, { mode = 'sankey', legs = {}, config = {} } = {}) => {
  const nodes = Object.entries(values).map(([id, value], i) => ({
    id, label: id, kind: i === 0 ? 'grid' : 'load', value, derivation: 'measured', legs: legs[id],
  }));
  const first = Object.keys(values)[0];
  const graph = {
    ok: true, metric: 'realpower', units,
    nodes,
    links: Object.keys(values).slice(1).map(id => ({ source: first, target: id, value: values[id] })),
  };
  const { sandbox, getEl, storage } = makeDom({
    bodies: (url) => url.includes('/api/schema') ? schema
      : url.includes('/api/instances') ? { ok: true, instances: [] }
      : url.includes('/api/config') ? { EnergyFlow: { Nodes: [], Links: [] }, History: { Enabled: false }, ...config }
      : url.includes('/api/flow/live') ? { ok: true, values: [] }
      : url.includes('/api/flow/withheld') ? { ok: true, sources: [] }
      : url.includes('/api/flow') ? graph
      : { ok: true },
  });
  storage.set('rpdu-flow-mode', mode);
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'app.js' });
  await new Promise(r => setTimeout(r, 50));
  query(getEl('nav'), 'a', true).find(a => a.dataset.label === 'Flow').click();
  await new Promise(r => setTimeout(r, 300));

  const sec = query(getEl('sections'), '.section', true).find(x => x.classList.contains('active'));
  if (!sec) fail('could not find the Flow section');
  return [...query(sec, 'text', true), ...query(sec, '.treemap-val', true)].map(t => t.textContent || '').join(' | ');
};

const must = (haystack, needle, why) => {
  if (!haystack.includes(needle)) fail(`${why} — expected "${needle}" in: ${haystack.slice(0, 200)}`);
};
const mustNot = (haystack, needle, why) => {
  if (haystack.includes(needle)) fail(`${why} — did not expect "${needle}" in: ${haystack.slice(0, 200)}`);
};

// --- Watts step to kilowatts past a thousand, and not before ------------------------------------------
{
  const l = await labelsFor('W', { grid: 6744, big: 1038.87, small: 250, tiny: 1.77 });
  must(l, '6.74 kW', 'a six-kilowatt supply is still being written out in watts');
  must(l, '1.04 kW', 'a reading just past a thousand did not step up');
  must(l, '250 W', 'a 250 W load must stay in watts rather than become "0.25 kW"');
  must(l, '1.8 W', 'a small reading keeps one decimal');
  mustNot(l, '6,744 W', 'the unscaled figure is still being drawn');
}

// --- Kilowatt-hours step to megawatt-hours ------------------------------------------------------------
{
  const l = await labelsFor('kWh', { grid: 8682.303, day: 16.489 });
  must(l, '8.68 MWh', 'a kWh total past a thousand did not step to MWh');
  must(l, '16 kWh', 'a kWh total is not whole');
  mustNot(l, '16.489', 'a kWh total kept its decimals');
}
{
  const l = await labelsFor('kWh', { grid: 4621.3, mid: 557.7, big: 2_500_000 });
  must(l, '4.62 MWh', 'thousands of kWh did not step to MWh');
  must(l, '558 kWh', 'a value from 100 up kept its decimals');
  must(l, '2.50 GWh', 'millions of kWh did not step to GWh');
}
{
  const l = await labelsFor('W', { grid: 250.4, small: 12.34 });
  must(l, '250 W', 'a value from 100 up kept its decimals');
  must(l, '12 W', 'a reading from 5 up is not whole');
  mustNot(l, '12.34', 'a reading from 5 up kept its decimals');
}

// --- Every Flow view: whole from 5 up, one decimal from 1, two below ---------------------------------------------------
for (const mode of ['sankey', 'treemap', 'sunburst', 'map']) {
  const l = await labelsFor('A', { grid: 44.467, big: 35.748, mid: 5.4, small: 3.385, tiny: 0.678 }, { mode });
  for (const want of mode === 'sunburst' ? ['44 A'] : ['36 A', '5 A', '3.4 A', '0.68 A']) must(l, want, `${mode} amps`);
  for (const not of ['44.4', '35.7', '5.4 A', '3.38', '0.678']) mustNot(l, not, `${mode} amps`);
}
{
  const l = await labelsFor('A', { grid: 40.5, ev: 17.6 }, { legs: { grid: [21.719, 18.781], ev: [8.9, 8.7] } });
  for (const want of ['L1 22 A', 'L2 19 A', 'L1 9 A', 'L2 9 A']) must(l, want, 'legs are not whole');
}
{
  const l = await labelsFor('$', { grid: 12.34, load: 6.5 }, { config: { Gui: { Currency: '$', EnergyPrice: 0.12 } } });
  must(l, '$12.34', 'cost lost its cents');
  must(l, '$6.50', 'cost lost its cents');
}

// --- Units with no ladder are left exactly as they are ------------------------------------------------
{
  const l = await labelsFor('V', { grid: 1200, leg: 240 });
  must(l, '1,200 V', 'volts must not be rescaled — 1.2 kV is not how this is read');
  must(l, '240 V', 'an ordinary voltage was altered');
}

console.log('units: watts step to kW past a thousand (6,744 W -> 6.74 kW) and not below it, kWh steps to '
  + 'MWh, a unit with no ladder (V) is not rescaled, and Flow values are whole from 5 up');
