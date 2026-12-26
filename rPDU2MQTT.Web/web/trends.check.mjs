// Trends: the whole system over the chosen window — the grid, self-sufficiency, and where the energy came from.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom, query, pickRange } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8'))
  .filter(n => n.key !== '_README');
const fail = (m) => { console.error('trends check FAILED: ' + m); process.exit(1); };

// Seven daily totals, two of them missing.
const series = {
  ok: true, metric: 'energy_d', units: 'kWh', source: 'prometheus',
  days: ['2026-08-01', '2026-08-02', '2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07'],
  partial: '2026-08-07',
  series: [
    { node: 'solar', label: 'Solar', kind: 'solar', balance: 'solar', values: [30, 32, null, null, 28, 34, 35] },
    // The strings the PV total is grouped from: the same energy again, which a per-kind total must not add.
    { node: 'mppt_1', label: 'MPPT 1', kind: 'solar', within: 'solar', values: [18, 19, null, null, 17, 20, 21] },
    { node: 'mppt_2', label: 'MPPT 2', kind: 'solar', within: 'solar', values: [12, 13, null, null, 11, 14, 14] },
    { node: 'grid', label: 'Grid', kind: 'grid', balance: 'grid', values: [5, 4, null, null, 9, 6, 3] },
    { node: 'battery', label: 'Battery', kind: 'battery', balance: 'battery', values: [8, 9, null, null, 7, 2, 2] },
    { node: 'battery#in', label: 'Battery (charging)', kind: 'battery', balance: 'battery', values: [10, 11, null, null, 9, 3, 8] },
    // Nothing read from the export meter at the end of the last day: the import is known, the net is not.
    { node: 'grid#in', label: 'Grid (export)', kind: 'grid', balance: 'grid', values: [1, 2, null, null, 4, 0, null] },
  ],
};

const power = {
  ok: true, metric: 'realpower', units: 'W', source: 'prometheus', stepSeconds: 300,
  at: ['2026-08-08T18:00:00Z', '2026-08-08T18:05:00Z', '2026-08-08T18:10:00Z', '2026-08-08T18:15:00Z'],
  series: [
    { node: 'solar', label: 'Solar', kind: 'solar', balance: 'solar', values: [4200, 4400, null, 3900] },
    { node: 'grid', label: 'Grid', kind: 'grid', balance: 'grid', values: [0, 0, null, 120] },
  ],
};

// Totals the server added up: two periods, the second still in progress.
const added = (per) => ({
  ok: true, metric: 'energy_d', units: 'kWh', source: 'local', per,
  days: { week: ['2026-07-26', '2026-08-02'], month: ['2026-07', '2026-08'], year: ['2025', '2026'] }[per],
  from: ['2026-07-26T05:00:00Z', '2026-08-02T05:00:00Z'], at: ['2026-08-02T04:59:59Z', '2026-08-08T18:00:00Z'],
  partial: { week: '2026-08-02', month: '2026-08', year: '2026' }[per],
  series: [
    { node: 'solar', label: 'Solar', kind: 'solar', balance: 'solar', values: [30, 129] },
    { node: 'grid', label: 'Grid', kind: 'grid', balance: 'grid', values: [5, 22] },
    { node: 'grid#in', label: 'Grid (export)', kind: 'grid', balance: 'grid', values: [1, 6] },
  ],
});

const asked = [];
const { sandbox, getEl } = makeDom({
  bodies: (url) => {
    if (url.includes('/api/flow/series')) {
      asked.push(url);
      const per = /[?&]per=(\w+)/.exec(url)?.[1];
      if (per) return structuredClone(added(per));
      return (url.includes('minutes=') || url.includes('today=1') || url.includes('step=')) ? structuredClone(power) : structuredClone(series);
    }
    if (url.includes('/api/flow/metrics'))
      return { ok: true, metrics: [
        { metric: 'realpower', units: 'W', epoch: 'instant' },
        { metric: 'energy', units: 'kWh', epoch: 'lifetime' },
        { metric: 'energy_d', units: 'kWh', epoch: 'period' }] };
    return url.includes('/api/schema') ? schema
      : url.includes('/api/instances') ? { ok: true, instances: [] }
      : url.includes('/api/config') ? { EnergyFlow: { Nodes: [], Links: [] }, History: { Enabled: true } }
      : { ok: true };
  },
});
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'app.js' });
await new Promise(r => setTimeout(r, 50));

const link = query(getEl('nav'), 'a', true).find(a => a.dataset.label === 'Trends');
if (!link) fail('no Trends page');
asked.length = 0;
link.click();
await new Promise(r => setTimeout(r, 300));

const sec = query(getEl('sections'), '.section', true).find(s => s.classList.contains('active'));
if (!sec) fail('clicking Trends activated no section');
if (!asked.length || !/days=30/.test(asked[0]) || !/metric=energy_d(&|$)/.test(asked[0])) fail(`the default range was not requested as daily totals: ${asked[0]}`);

// The shares of the window, as pies: solar 159 of 159 + 28 out of the battery + 27 imported.
const pies = query(sec, '.trend-pie', true);
if (pies.map(p => query(p, 'h3').textContent).join() !== 'Sources,Uses') fail(`the pies are wrong: ${pies.map(p => p.textContent).join(' | ')}`);
if (query(pies[0], 'path', true).length !== 3 || !/Solar\s*74\.3%\s*159 kWh/.test(pies[0].textContent)) fail(`the sources pie is wrong: ${pies[0].textContent}`);

const charts = query(sec, 'svg', true).filter(s => s.attrs.class === 'trend-chart');
const headings = query(sec, 'h3', true).map(h => h.textContent).filter(h => !['Sources', 'Uses'].includes(h));
for (const want of ['Grid per day', 'Solar share per day', 'Where the day’s energy came from'])
  if (!headings.includes(want)) fail(`no "${want}" chart (got: ${headings.join(', ')})`);

// The page opens as stacked areas.
const chartTypeSel = query(sec, 'select', true).find(x => (x.children || []).some(o => o.value === 'area'));
if (!chartTypeSel || chartTypeSel.value !== 'area') fail(`the page does not open as area charts: ${chartTypeSel?.value}`);
if (!['polygon', 'circle'].flatMap(t => query(charts[headings.indexOf('Grid per day')], t, true)).some(e => e.attrs.class === 'trend-area'))
  fail('the grid chart does not open as a stacked area');

// Export stacks below the line on every day, including 2026-08-06 when it reads 0. Signed, that zero is -0,
// and -0 >= 0 had it stacked on top of import, drawing a spike up to the import line.
{
  const grid = charts[headings.indexOf('Grid per day')];
  const zero = query(grid, 'line', true).find(l => l.attrs.stroke === 'var(--muted)');
  const exportArea = query(grid, 'polygon', true).filter(e => e.attrs.class === 'trend-area' && e.attrs.fill === '#6fb0e0');
  if (!zero || !exportArea.length) fail('no export area or zero line on the grid chart');
  const zeroY = Number(zero.attrs.y1);
  const ys = exportArea.flatMap(e => String(e.attrs.points).split(' ').map(p => Number(p.split(',')[1])));
  if (ys.some(y => y < zeroY - 0.5)) fail(`the export area rises above the zero line: highest y ${Math.min(...ys)}, zero at ${zeroY}`);
}

// Nothing here is about a selection: the per-node chart, its picker and its totals are the Node Trends page.
if (headings.some(h => /by node/.test(h))) fail(`a per-node chart is drawn on the whole-system page: ${headings.join(', ')}`);
const buttons = query(sec, 'button', true).map(b => b.textContent);
if (buttons.includes('None') || buttons.includes('Reset')) fail('the whole-system page offers a node selection');
const rowHead = (r) => (query(r, 'th')?.textContent || '');
if (query(sec, 'tbody tr', true).map(rowHead).some(h => /Solar|Grid|Battery|MPPT/.test(h)))
  fail('the whole-system page lists per-node totals');

// The same figures as a table, so a number can be read off rather than measured with the eye.
const table = query(sec, '.trend-table');
if (!table) fail('the charts are not also given as a table');
const heads = query(query(table, 'thead'), 'th', true).map(h => h.textContent);
for (const want of ['Day', 'Load (kWh)', 'Solar (kWh)', 'Battery charged (kWh)', 'Battery discharged (kWh)', 'Grid used (kWh)', 'Grid exported (kWh)', 'Net grid (kWh)'])
  if (!heads.includes(want)) fail(`the table has no "${want}" column: ${heads.join(' | ')}`);
const bodyRows = query(query(table, 'tbody'), 'tr', true);
// Newest first: the day being asked about is nearly always the last one.
if (bodyRows[0]?.dataset?.day !== '2026-08-07') fail(`the table does not start at the newest day: ${bodyRows[0]?.dataset?.day}`);
const cellsOn = (day) => query(bodyRows.find(r => r.dataset.day === day), 'td', true).map(td => td.textContent);
// 2026-08-05: solar 28, battery 7 out and 9 in, grid 9 in and 4 out, leaving the home 31.
// …and the net of the meter: 9 used less 4 exported.
if (cellsOn('2026-08-05').join('|') !== '31|28|9|7|9|4|5') fail(`the day's row does not match what was charted: ${cellsOn('2026-08-05').join('|')}`);
// A day the export meter was not read is a day the net cannot be said, even though the import is known.
if (cellsOn('2026-08-07')[4] !== '3') fail(`the import for the last day is wrong: ${cellsOn('2026-08-07').join('|')}`);
if (cellsOn('2026-08-07')[6] !== '—') fail(`a net was given for a day with no export reading: ${cellsOn('2026-08-07').join('|')}`);

// A day nothing reported is empty, not zero.
if (cellsOn('2026-08-03').some(c => c !== '—')) fail(`a day with no readings was given numbers: ${cellsOn('2026-08-03').join('|')}`);
// The strings the PV total is made of are not added to it here either.
if (cellsOn('2026-08-06')[1] !== '34') fail(`the table added the strings to the total they are part of: ${cellsOn('2026-08-06').join('|')}`);
const totals = query(query(table, 'tfoot'), 'td', true);
if (!totals.length || totals[1].textContent !== '159') fail(`the solar total over the window is wrong: ${totals.map(t => t.textContent).join('|')}`);
if (!/readings are missing/.test(totals[1].title || totals[1].attrs?.title || '')) fail('a total summed over missing days does not say so');

// The window in figures above the charts: the same solar total as the table's footer.
const sum = query(sec, '.trend-sum');
if (!sum || !/Solar\s*159 kWh/.test(sum.textContent)) fail(`the window summary does not give the solar total: ${sum?.textContent}`);
if (!/Self-sufficiency/.test(sum.textContent) || !/Self-produced \(net\)/.test(sum.textContent)) fail(`the window summary has no shares: ${sum.textContent}`);

// Net self-production and self-sufficiency share one chart, as two lines on one percent axis.
// Self-sufficiency on 2026-08-05: home 28 + (7 - 9) + (9 - 4) = 31, of which 9 was imported: 70.97%.
const ssChart = charts[headings.indexOf('Solar share per day')];
const ssHits = query(ssChart, 'rect', true).filter(r => (r.attrs.class || '') === 'trend-hit');
ssHits.find(h => h.attrs['data-day'] === '2026-08-05').dispatch('mouseenter', { clientX: 10, clientY: 10 });
if (!query(sandbox.document.body, '.trend-card').textContent.includes('70.97')) fail('self-sufficiency for the day is wrong');
// 2026-08-03 has no reading from anything, so no percentage is given.
ssHits.find(h => h.attrs['data-day'] === '2026-08-03').dispatch('mouseenter', { clientX: 10, clientY: 10 });
if (!/no reading|—/.test(query(sandbox.document.body, '.trend-card').textContent)) fail('a day missing an input was given a percentage anyway');

// Net on 2026-08-05: 31 used less 9 - 4 from the grid: 83.87%, with a reference line at 100%.
const nsChart = ssChart;
query(nsChart, 'rect', true).filter(r => (r.attrs.class || '') === 'trend-hit')
  .find(h => h.attrs['data-day'] === '2026-08-05').dispatch('mouseenter', { clientX: 10, clientY: 10 });
if (!query(sandbox.document.body, '.trend-card').textContent.includes('83.87')) fail('net self-production for the day is wrong');
if (!query(nsChart, 'line', true).some(l => l.attrs.class === 'trend-ref')) fail('no 100% line on the net solar chart');

// Charge and export are below the line and subtract: 28 + 7 + 9 - 9 - 4 = 31.
const supplyChart = charts[headings.indexOf('Where the day’s energy came from')];
query(supplyChart, 'rect', true).filter(r => (r.attrs.class || '') === 'trend-hit')
  .find(h => h.attrs['data-day'] === '2026-08-05').dispatch('mouseenter', { clientX: 5, clientY: 5 });
const supplyText = query(sandbox.document.body, '.trend-card').textContent;
if (!/-9|−9/.test(supplyText) || !/-4|−4/.test(supplyText)) fail(`charge and export are not negative: "${supplyText}"`);
if (!supplyText.includes('31')) fail(`the day's energy does not net out: "${supplyText}"`);
if (!query(supplyChart, 'line', true).some(l => l.attrs.stroke === 'var(--muted)')) fail('no zero line on a chart that draws both signs');

// A node another one already counts is not added to it: the PV total is 28 for the day, not 28 plus the two
// strings it is made of (#491).
if (!/Solar\s*28\b/.test(supplyText)) fail(`solar for the day is not the PV total alone: "${supplyText}"`);

// Days nothing at all reported are counted.
if (!/2 with no reading/.test(query(sec, 'span', true).map(s => s.textContent).join(' '))) fail('the missing days are not counted');

// The interval applies here too: seven days at an hour.
const rangeSel = query(sec, 'select', true).find(x => (x.children || []).some(o => (o.value || '').includes('minutes=')));
const intervalSel = query(sec, 'select', true).find(x => (x.children || []).some(o => o.value === 'day'));
if (!intervalSel) fail('no interval control on the whole-system page');
rangeSel.value = 'days=7';
rangeSel.onchange({});
await new Promise(r => setTimeout(r, 300));
intervalSel.value = 'week';
intervalSel.onchange({});
await new Promise(r => setTimeout(r, 300));
if (/step=/.test(asked.at(-1)) || !/per=week/.test(asked.at(-1))) fail(`weeks were not read from daily totals: ${asked.at(-1)}`);
const weekRows = query(query(sec, '.trend-table'), 'tr', true).filter(r => r.dataset.day);
if (weekRows.map(r => r.dataset.day).join() !== '2026-08-02,2026-07-26') fail(`the weeks are wrong: ${weekRows.map(r => r.dataset.day).join()}`);
if (query(weekRows[0], 'td', true)[1].textContent !== '129') fail(`the week's solar is wrong: ${weekRows[0].textContent}`);
if (!query(sec, 'h3', true).some(h => h.textContent === 'Grid per week')) fail('the grid is not charted per week');
for (const [per, title] of [['month', 'Month by month'], ['year', 'Year by year']]) {
  intervalSel.value = per;
  intervalSel.onchange({});
  await new Promise(r => setTimeout(r, 300));
  if (!asked.at(-1).includes(`per=${per}`)) fail(`${per}s were not asked for: ${asked.at(-1)}`);
  if (!query(sec, 'h3', true).some(h => h.textContent === title)) fail(`the table is not per ${per}`);
}
// A longer window is added up without being asked.
for (const [range, per] of [['days=90', ''], ['days=365', 'week'], ['days=1826', 'month']]) {
  rangeSel.value = range;
  intervalSel.value = 'auto';
  rangeSel.onchange({});
  await new Promise(r => setTimeout(r, 300));
  if ((/per=(\w+)/.exec(asked.at(-1))?.[1] || '') !== per) fail(`${range} is added up by the wrong period: ${asked.at(-1)}`);
}
rangeSel.value = 'days=7';
rangeSel.onchange({});
await new Promise(r => setTimeout(r, 300));
intervalSel.value = '3600';
intervalSel.onchange({});
await new Promise(r => setTimeout(r, 300));
if (!/days=7/.test(asked.at(-1)) || !/step=3600/.test(asked.at(-1))) fail(`seven days at an hour was not asked for: ${asked.at(-1)}`);

// Self-sufficiency is a share of energy; instantaneous power is a different quantity and is not charted as one.
intervalSel.value = 'auto';
rangeSel.value = 'minutes=360';
rangeSel.onchange({});
await new Promise(r => setTimeout(r, 300));
const intraHeads = query(sec, 'h3', true).map(h => h.textContent);
const powerPie = query(sec, '.trend-pie');
if (!powerPie || !/Solar\s*99%\s*1 kWh/.test(powerPie.textContent)) fail(`power is not added up into the pie: ${powerPie?.textContent}`);
if (!intraHeads.includes('Grid')) fail(`the grid is not charted within a day: ${intraHeads.join(', ')}`);
if (intraHeads.some(h => /Solar share/.test(h)) || query(sec, '.trend-sum')?.children?.length) fail('a share of energy was drawn from instantaneous power');

// The chart type applies here too. Stacking is not a choice on this page: import and export, supply and
// return have to net against each other.
const chartSel = query(sec, 'select', true).find(x => (x.children || []).some(o => o.value === 'line'));
if (!chartSel) fail('no chart type control on the whole-system page');
const boxes = query(sec, 'label', true).filter(l => query(l, 'input', true).some(i => i.type === 'checkbox'));
if (boxes.some(l => /stacked/.test(l.textContent))) fail('the whole-system page offers unstacking');
if (!boxes.some(l => /log scale/.test(l.textContent))) fail('no log scale choice on the whole-system page');
chartSel.value = 'line';
chartSel.onchange({});
await new Promise(r => setTimeout(r, 50));
const gridSvg = query(query(sec, '.trend-charts'), 'svg', true)[query(sec, 'h3', true).map(h => h.textContent).indexOf('Grid')];
if (!['polyline', 'circle'].flatMap(t => query(gridSvg, t, true)).some(e => e.attrs.class === 'trend-line')) fail('choosing lines drew no line on the grid chart');

// Past days are picked in the header: the page has no date range of its own, and hides its window while the header's applies.
if (query(sec, 'select', true).some(x => (x.children || []).some(o => o.value === 'custom'))) fail('the page still offers a custom range of its own');
if (query(sec, 'input', true).some(i => (i.attrs?.type || i.type) === 'date')) fail('the page has its own date inputs beside the header\'s');
const showSel = query(sec, 'select', true).find(x => (x.children || []).some(o => (o.value || '').includes('minutes=')));
if ((showSel.children || []).some(o => (o.value || '').includes('back='))) fail('the Show dropdown offers yesterday beside the header\'s');
asked.length = 0;
await pickRange(getEl, { day: '2026-09-10', days: '14' });
if (!asked.some(u => /days=1[45]&at=2026-09-1[01]/.test(decodeURIComponent(u)))) fail(`the header's days were not asked as days ending on its last day: ${asked[0]}`);
if (!showSel.parent.hidden) fail('the Show dropdown stays beside the header\'s past window');
await pickRange(getEl, { live: true });
if (showSel.parent.hidden) fail('the Show dropdown did not come back with live');

console.log('trends: the whole system over the chosen window — grid, self-sufficiency and where the energy came from, '
  + 'signed and netted, a node another one already counts left out of its kind\u2019s total, and the same figures '
  + 'as a table, newest day first, with the net of the meter, an empty day empty and a total that says when it '
  + 'is summed over gaps; '
  + 'no per-node selection on the page; empty days counted; the interval applies here too');
