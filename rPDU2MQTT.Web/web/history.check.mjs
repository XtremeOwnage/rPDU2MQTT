// The "show a past moment" control on the Flow page (#372).
//
// A historical view is the same diagram built from the values of that instant, so the risk is that it
// looks exactly like the live one. The page has to request the moment and then say it is showing one.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom, query, pickRange } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8'))
  .filter(n => n.key !== '_README');
const fail = (m) => { console.error('history check FAILED: ' + m); process.exit(1); };

const live = {
  ok: true, metric: 'realpower', units: 'W',
  nodes: [{ id: 'grid', label: 'Grid', kind: 'grid', value: 7080, derivation: 'measured' },
          { id: 'panel', label: 'Panel', kind: 'panel', value: 7080, derivation: 'measured' }],
  links: [{ source: 'grid', target: 'panel', value: 7080 }],
};
const past = {
  ok: true, metric: 'realpower', units: 'W', historical: true,
  at: '2026-08-07T12:00:00Z', source: 'prometheus',
  nodes: [{ id: 'grid', label: 'Grid', kind: 'grid', value: 1234, derivation: 'measured' },
          { id: 'panel', label: 'Panel', kind: 'panel', value: 1234, derivation: 'measured' }],
  links: [{ source: 'grid', target: 'panel', value: 1234 }],
};

// A week of daily totals, summed by the server, with one node short of the window.
const week = {
  ok: true, metric: 'energy_d', units: 'kWh', historical: true,
  at: '2026-08-08T04:59:59Z', source: 'prometheus', spanDays: 7,
  incomplete: [{ node: 'panel', days: 5 }],
  nodes: [{ id: 'grid', label: 'Grid', kind: 'grid', value: 210, derivation: 'measured' },
          { id: 'panel', label: 'Panel', kind: 'panel', value: 150, derivation: 'measured' }],
  links: [{ source: 'grid', target: 'panel', value: 150 }],
};

const asked = [];
const historyAsked = [];
const { sandbox, getEl } = makeDom({
  bodies: (url) => {
    if (url.includes('/api/flow?') || url.endsWith('/api/flow')) asked.push(url);
    if (url.includes('/api/history/store'))
      return { ok: true, path: '/data/history', fromEnvironment: true, recording: true, series: 42, bytes: 28 * 1024 * 1024,
               tiers: [{ name: 'raw', intervalSeconds: 10, keepDays: 7 }, { name: 'minute', intervalSeconds: 60, keepDays: 90 }] };
    const ask = /\/api\/history\/(rebuild|clear)\?set=(\w+)/.exec(url);
    if (ask) { historyAsked.push(`${ask[1]}.${ask[2]}`); return { ok: true, message: 'Started.' }; }
    if (url.includes('/api/history/stats'))
      return { ok: true, recording: true, series: 9, upToDate: 4, energyThrough: '2026-08-06', yesterday: '2026-08-06', asked: historyAsked,
               tiers: [{ name: 'raw', series: 42, files: 336, records: 123456, bytes: 27 * 1024 * 1024, oldest: '2026-08-01T00:00:00Z', keepDays: 7 },
                       { name: 'day', series: 40, files: 50, records: 1000, bytes: 8000, oldest: '2026-07-01T00:00:00Z', keepDays: 36500 },
                       { name: 'daystats', series: 21, files: 30, records: 234, bytes: 2240, oldest: '2026-07-05T00:00:00Z', keepDays: 36500 },
                       { name: 'month', series: 41, files: 0, records: 77, bytes: 4096, oldest: '2026-07-01T00:00:00Z', keepDays: 36500 },
                       { name: 'year', series: 0, files: 0, records: 0, bytes: 0, oldest: null, keepDays: 36500 }] };
    return url.includes('/api/schema') ? schema
      : url.includes('/api/instances') ? { ok: true, instances: [] }
      : url.includes('/api/config') ? { EnergyFlow: { Nodes: [], Links: [] }, History: { Enabled: true } }
      : url.includes('/api/flow/live') ? { ok: true, values: [] }
      : url.includes('/api/flow/withheld') ? { ok: true, sources: [] }
      : url.includes('span=7') ? week
      : url.includes('at=') ? past
      : url.includes('/api/flow') ? live
      : { ok: true };
  },
});
// This check is the one place the push channel has to be real: the bug it guards against is a live push
// landing on a page that is showing a past moment. The shared stub leaves EventSource out so every other
// check exercises the polling fallback, so the stream is supplied here and nowhere else.
const streams = [];
sandbox.EventSource = class {
  constructor(url) { this.url = url; this._on = {}; streams.push(this); setTimeout(() => this.onopen?.(), 0); }
  addEventListener(type, fn) { (this._on[type] ||= []).push(fn); }
  close() { this.closed = true; }
};
const pushLive = (data) => {
  const open = streams.filter(s => !s.closed);
  if (!open.length) fail('the page never opened a push stream, so the live-update path is untested');
  let delivered = 0;
  open.forEach(s => Object.values(s._on).forEach(fns => fns.forEach(fn => { delivered++; fn({ data: JSON.stringify(data) }); })));
  if (!delivered) fail('the push stream carried no feed, so the live-update path is untested');
};

vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'app.js' });
await new Promise(r => setTimeout(r, 50));
query(getEl('nav'), 'a', true).find(a => a.dataset.label === 'Flow').click();
await new Promise(r => setTimeout(r, 300));

// Both the Flow and Energy pages carry the control, so scope to the Flow section — its gesture footer is
// the marker. Matched by class, not by the sentence in it: the wording is copy and changes.
const flowSection = () => query(getEl('sections'), '.section', true)
  .find(x => query(x, '.flow-gestures', true).length > 0);
if (!flowSection()) fail('could not find the Flow section');

const labels = () => query(flowSection(), 'text', true).map(t => t.textContent).join(' ');
if (!labels().includes('7.08 kW')) fail(`the live view did not render: ${labels().slice(0, 120)}`);

// Which of the two you are looking at, said in one place. An empty date reads as "not set yet" as easily
// as "now", and a diagram of last Tuesday looks exactly like a diagram of this second.
const badge = () => query(flowSection(), 'span', true).find(x => /^(LIVE|HISTORICAL)$/.test(x.textContent));
if (!badge()) fail('nothing says whether the page is showing live or historical data');
if (badge().textContent !== 'LIVE') fail(`the page opened on live data but reads "${badge().textContent}"`);

// The moment is picked once, in the app bar, for every page: the page carries no date controls of its own.
if (query(flowSection(), 'input', true).some(i => (i.attrs?.type || i.type) === 'date'))
  fail('the Flow page has its own date picker beside the app bar\'s');
const rangeBtn = (cls) => query(getEl('st-range'), 'button', true).find(b => String(b.className || b.attrs?.class || '').includes(cls));

// A day with no time picked asks for the day's totals.
await pickRange(getEl, { day: '2026-08-03' });

// The request carried the moment, as an absolute instant rather than the browser's wall clock.
const withAt = asked.filter(u => u.includes('at='));
if (!withAt.length) fail(`no request carried the day: ${asked.join(' | ')}`);
if (!/at=\d{4}-\d{2}-\d{2}T[^&]*Z/.test(decodeURIComponent(withAt.at(-1))))
  fail(`the day was not sent as a UTC instant: ${withAt.at(-1)}`);
// A past day is an energy question, so the metric moved with it.
if (!withAt.at(-1).includes('metric=energy_d'))
  fail(`choosing a day did not switch the metric to energy: ${withAt.at(-1)}`);

if (badge().textContent !== 'HISTORICAL') fail('a past moment is still badged as live data');
// The app bar says which moment every page is showing, and offers the way back.
if (!/Aug 3, 2026/.test(rangeBtn('range-open')?.textContent || '')) fail(`the app bar does not name the day shown: ${rangeBtn('range-open')?.textContent}`);
if (rangeBtn('range-live')?.hidden !== false) fail('no Back to live button beside a past moment');

// The arrows step a day without opening the picker.
const stepBack = query(getEl('st-range'), 'button', true).find(b => b.textContent === '◀');
if (!stepBack) fail('no previous-day control');
stepBack.onclick();
await new Promise(r => setTimeout(r, 300));
if (!/Aug 2, 2026/.test(rangeBtn('range-open').textContent)) fail(`the previous-day arrow did not step the date: ${rangeBtn('range-open').textContent}`);

// The diagram is the past one...
if (!labels().includes('1.23 kW')) fail('the diagram did not switch to the historical values');
// ...and the page says so, rather than looking exactly like the live view.
const shown = query(flowSection(), 'span', true).map(s => s.textContent).join(' ');
if (!/showing .* from prometheus/.test(shown)) fail(`the page does not say it is showing a past moment: ${shown.slice(0, 160)}`);

// A live push must not overwrite a past view: it carries the current readings, and painting them under a
// chosen date shows live figures labelled as that date.
pushLive(live);
await new Promise(r => setTimeout(r, 100));
if (labels().includes('7.08 kW')) fail('a live update replaced the historical view');
if (!labels().includes('1.23 kW')) fail('the historical view was lost');

// An optional time: blank means the end of the day, so the day's totals are complete.
const instantOf = (u) => Date.parse(decodeURIComponent(u).match(/at=([^&]+)/)[1]);
const endOfDay = instantOf(asked.filter(u => u.includes('at=')).at(-1));
await pickRange(getEl, { day: '2026-08-02', time: '06:30:00' });
const withTime = instantOf(asked.filter(u => u.includes('at=')).at(-1));
// 06:30:00 rather than the 23:59:59 a blank time means — the same day, 17h29m59s earlier.
if (endOfDay - withTime !== 62999_000)
  fail(`a chosen time was not the moment asked for: ${new Date(withTime).toISOString()} vs end of day ${new Date(endOfDay).toISOString()}`);

// Power at a chosen moment is a legitimate question, so the metric stays yours once you set it. Picking a
// day defaults to energy, but the default was re-imposed on every load: choosing Power put the diagram back
// on energy the moment anything refreshed.
const metricSel = query(flowSection(), 'select', true)
  .find(x => (x.children || []).some(o => (o.value || (o.attrs && o.attrs.value)) === 'energy_d'));
if (!metricSel) fail('no metric selector on the Flow page');
metricSel.value = 'realpower';
metricSel.onchange({});
await new Promise(r => setTimeout(r, 300));
const asPower = decodeURIComponent(asked.filter(u => u.includes('at=')).at(-1));
if (asPower.includes('metric=energy_d')) fail(`choosing Power at a past moment was overridden: ${asPower}`);

// ...and stepping to another day keeps it, rather than snapping back to energy on every press.
stepBack.onclick();
await new Promise(r => setTimeout(r, 300));
if (metricSel.value !== 'realpower') fail('stepping a day discarded the chosen metric');

metricSel.value = 'energy_d';
metricSel.onchange({});
await new Promise(r => setTimeout(r, 300));

// A span adds up whole days: a week is the sum of seven daily totals, which is a question the single-instant
// view could not ask at all.
await pickRange(getEl, { day: '2026-08-01', days: '7' });

const spanned = decodeURIComponent(asked.filter(u => u.includes('span=')).at(-1) || '');
if (!spanned) fail(`choosing a span asked for no window: ${asked.slice(-3).join(' | ')}`);
if (!spanned.includes('span=7')) fail(`the window was not requested: ${spanned}`);
// Only the daily total can be added across days, so asking for a week asks for that metric.
if (!spanned.includes('metric=energy_d')) fail(`a span was requested on a metric that cannot be summed: ${spanned}`);
if (!labels().includes('210')) fail('the diagram does not show the summed window');

// A window with days missing from it is not that window.
const spanNote = query(flowSection(), 'span', true).map(x => x.textContent).join(' ');
if (!/7 days to/.test(spanNote)) fail(`the page does not say it is showing a window: ${spanNote.slice(0, 160)}`);
if (!/panel 5\/7d/.test(spanNote)) fail(`a short window is not declared: ${spanNote.slice(0, 200)}`);

// The arrows move by what is on screen: a week at a time on a week, not a day at a time. Stepping one day
// through a 30-day window is 30 presses, each of them a fresh set of history queries.
const dayOf = (u) => new Date(instantOf(u)).toISOString().slice(0, 10);
const beforeStep = dayOf(asked.filter(u => u.includes('span=')).at(-1));
stepBack.onclick();
await new Promise(r => setTimeout(r, 300));
const afterStep = dayOf(asked.filter(u => u.includes('span=')).at(-1));
const days = (a, b) => Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 86400000);
if (days(beforeStep, afterStep) !== 7)
  fail(`the arrow stepped ${days(beforeStep, afterStep)} day(s) on a 7-day window, not 7`);

// Back to live returns to now and drops the note.
await pickRange(getEl, { live: true });
if (!labels().includes('7.08 kW')) fail('Live did not return to the current values');
if (badge().textContent !== 'LIVE') fail('returning to live left the page badged as historical');
if (/showing .* from/.test(query(flowSection(), 'span', true).map(s => s.textContent).join(' ')))
  fail('the historical note survived returning to live');
if (rangeBtn('range-live')?.hidden !== true) fail('Back to live is still offered while live');

// --- The settings page shows the chosen provider's settings, and only those --------------------------
//
// It carried the Prometheus URL whichever provider was picked, which reads as the URL that will be queried.
const historyLink = query(getEl('nav'), 'a', true).find(a => a.dataset.section === 'History');
if (!historyLink) fail('no History settings page');
historyLink.click();
await new Promise(r => setTimeout(r, 100));
const historySection = query(getEl('sections'), '.section', true).find(s => query(s, 'h2').textContent === 'History');

const hidden = (elm) => elm.classList.contains('is-hidden');
const fieldFor = (key) => query(historySection, '.field', true).find(f => f.dataset?.key === key);
const promField = fieldFor('PrometheusUrl');
const emonPointer = query(historySection, '.feature-pointer', true).find(d => d.textContent.includes('EmonCMS history'));
const localField = fieldFor('LocalPath');
if (!promField) fail('the History page does not render the Prometheus URL at all');
if (!emonPointer) fail('the History page never points at where EmonCMS is configured');
if (!localField) fail('the History page does not say where the bridge keeps its own readings');
// Each resolution's retention is a setting of its own, and all of them belong to the local store.
const keepFields = ['LocalRawKeepDays', 'LocalMinuteKeepDays', 'LocalHourKeepDays', 'LocalDayKeepDays', 'LocalWeekKeepDays', 'LocalMonthKeepDays', 'LocalYearKeepDays']
  .map((name, i) => {
    const field = fieldFor(name);
    if (!field) fail(`the History page has no retention setting for ${name} readings`);
    return field;
  });
// …drawn together in a box of their own, named for what they are.
const boxes = query(historySection, '.setting-group', true);
const boxNamed = name => boxes.find(b => (query(b, 'legend')?.textContent || '') === name);
const box = boxNamed('Retention');
if (!box) fail(`the retention settings are not in a Retention box; the boxes are: ${boxes.map(b => query(b, 'legend')?.textContent).join(' | ')}`);
if (keepFields.some(f => !box.contains(f))) fail('a retention setting is outside the retention box');
// Every setting on the page sits in a box with the settings it belongs with.
for (const [name, keys] of [['Reading', ['Provider', 'PrometheusUrl', 'ToleranceSeconds', 'ValueFallback']], ['Local storage', ['LocalEnabled', 'LocalPath']]]) {
  const group = boxNamed(name);
  if (!group) fail(`the History page has no ${name} box`);
  for (const key of keys) if (fieldFor(key) && !group.contains(fieldFor(key))) fail(`${key} is outside the ${name} box`);
}
if (!boxNamed('Copy history')) fail('copying history has no box of its own');
if (!boxNamed('Reading').contains(emonPointer)) fail('the EmonCMS pointer is not beside the provider it explains');
// The labels are words, not property names.
const keepLabels = keepFields.map(f => (query(f, 'label')?.textContent || ''));
for (const want of ['Raw retention (days)', 'Minutely retention (days)', 'Hourly retention (days)', 'Daily retention (days)'])
  if (!keepLabels.includes(want)) fail(`"${want}" is not one of the retention labels: ${keepLabels.join(' | ')}`);
if ((query(fieldFor('PrometheusUrl'), 'label')?.textContent || '') !== 'Prometheus URL')
  fail(`the Prometheus URL is labelled "${query(fieldFor('PrometheusUrl'), 'label')?.textContent}"`);
if (!/Use Local Recording/.test(query(fieldFor('LocalEnabled'), 'label')?.textContent || ''))
  fail('LocalEnabled is still labelled with its property name');

// Recording is a destination, not a backend: the store's own settings are on the page whatever the pages
// read from, while a backend's settings belong to that backend.
if (hidden(localField)) fail('the local store\'s directory is hidden');
if (!hidden(promField)) fail('the Prometheus URL shows while the bridge keeps its own history');
if (keepFields.some(f => hidden(f))) fail('a retention setting is hidden');
if (!hidden(emonPointer)) fail('the EmonCMS pointer shows while the bridge keeps its own history');
if (!fieldFor('LocalEnabled')) fail('there is no way to say whether the bridge keeps its own copy of the readings');

// An empty LocalPath resolves at runtime, so the page says what it resolved to rather than showing a blank
// box on a bridge that is writing readings somewhere.
const where = query(boxNamed('Local storage'), '.history-facts');
const whereText = where?.textContent || '';
if (!/\/data\/history/.test(whereText)) fail(`the Local storage box does not say where the readings are being written: ${whereText}`);
if (!/RPDU2MQTT_HISTORY_DIRECTORY/.test(whereText)) fail('the page does not say the directory came from the deployment');
if (!/Series\s*42/.test(whereText) || !/28\.0 MB/.test(whereText)) fail(`the page does not say how much is stored: ${whereText}`);

if (query(fieldFor('LocalPath'), 'input').placeholder !== '/data/history') fail('the empty directory box does not show the directory in use');

// A row per stored set: its switch, its retention, what it holds, and clearing or rebuilding it.
if (boxNamed('Summaries') && query(historySection, '.setting-group', true).some(b => query(b, 'legend')?.textContent === 'Summaries')) fail('an empty Summaries box is left behind');
const holds = 'min, max, avg, last, p90, energy total';
for (const want of [/4 of 9 series/, /Backfilling/, /every reading/, /42\s*336\s*123,456\s*27\.0 MB/, /40\s*80\s*1,234\s*10 KB/, /41\s*shared\s*77\s*4 KB\s*2026-07-01/, /0\s*0\s*0\s*0 B\s*(First saved|—)/])
  if (!want.test(box.textContent)) fail(`the Retention box does not show ${want}: ${box.textContent}`);
const rowOf = name => query(box, 'tr', true).find(r => query(r, 'strong')?.textContent === name);
for (const [name, keep, on] of [['Raw', 'LocalRawKeepDays'], ['Hour', 'LocalHourKeepDays', 'LocalHourReadings'], ['Day', 'LocalDayKeepDays', 'LocalDaySummaries'], ['Week', 'LocalWeekKeepDays', 'LocalWeekSummaries'], ['Year', 'LocalYearKeepDays', 'LocalYearSummaries']]) {
  if (!rowOf(name)?.contains(fieldFor(keep))) fail(`${keep} is not in the ${name} row`);
  if (on && !rowOf(name).contains(fieldFor(on))) fail(`${on} is not in the ${name} row`);
  if (!['Raw', 'Hour'].includes(name) && !rowOf(name).textContent.includes(holds)) fail(`the ${name} row does not say what it holds`);
}
const yearKeep = query(fieldFor('LocalYearKeepDays'), 'input'), saveBtn = getEl('btn-save');
yearKeep.value = '30'; yearKeep.oninput({});
const yearError = query(fieldFor('LocalYearKeepDays'), '.field-error');
if (!/at least 731/.test(yearError?.textContent || '') || hidden(yearError) || !saveBtn.disabled) fail(`30 days of yearly summaries is accepted: ${yearError?.textContent}`);
if (!/Yearly retention.*at least 731/.test(getEl('save-count').textContent)) fail(`the save bar does not name the setting to fix: ${getEl('save-count').textContent}`);
yearKeep.value = '731'; yearKeep.oninput({});
if (yearError.textContent || saveBtn.disabled) fail('the error stays after the value is put right');
yearKeep.value = '36500'; yearKeep.oninput({});

const press = (row, text) => query(row, 'button', true).find(b => b.textContent === text);
const weekSwitch = query(fieldFor('LocalWeekSummaries'), 'input'), weekKeep = query(fieldFor('LocalWeekKeepDays'), 'input');
weekSwitch.checked = false; weekSwitch.onchange({});
if (!weekKeep.disabled) fail('weekly retention can be edited while weekly summaries are off');
weekSwitch.checked = true; weekSwitch.onchange({});
if (weekKeep.disabled) fail('weekly retention stays disabled after weekly summaries are turned back on');

if (!press(rowOf('Raw'), 'Rebuild').disabled) fail('raw readings can be rebuilt, though nothing finer is kept');
const warnings = [];
let answers = [];
sandbox.confirm = text => { warnings.push(text); return answers.shift() ?? false; };
for (const name of ['Raw', 'Minute']) {
  const always = query(rowOf(name), 'input', true)[0];
  if (!always?.checked || !always.disabled) fail(`${name} readings can be turned off`);
}
for (const [on, keep] of [['LocalHourReadings', 'LocalHourKeepDays'], ['LocalDaySummaries', 'LocalDayKeepDays']]) {
  const box = query(fieldFor(on), 'input'), days = query(fieldFor(keep), 'input');
  if (days.min !== undefined && Number(days.min) < 31) fail(`${keep} may be ${days.min} days`);
  box.checked = false; box.onchange({});
  if (!box.checked || days.disabled || !/deleted/.test(warnings.at(-1))) fail(`${on} was turned off without a yes`);
  answers = [true];
  box.checked = false; box.onchange({});
  if (box.checked || !days.disabled) fail(`${on} could not be turned off`);
  box.checked = true; box.onchange({});
}
warnings.length = 0;
await press(rowOf('Raw'), 'Clear').onclick();
if (historyAsked.length || !/123,456 records of 42 series/.test(warnings[0])) fail(`clearing was not refused after a warning: ${warnings} ${historyAsked}`);
answers = [true, false];
await press(rowOf('Raw'), 'Clear').onclick();
if (historyAsked.length || !/cannot be undone/.test(warnings[2])) fail('raw readings were cleared without a second yes');
answers = [true, true];
await press(rowOf('Raw'), 'Clear').onclick();
await new Promise(r => setTimeout(r, 50));
if (historyAsked.join() !== 'clear.raw' || !/Clearing…/.test(rowOf('Raw').textContent)) fail(`raw readings were not cleared: ${historyAsked}`);
await press(rowOf('Month'), 'Rebuild').onclick();
query(box, 'button', true).find(b => b.textContent === 'Rebuild all summaries').onclick();
await new Promise(r => setTimeout(r, 50));
if (historyAsked.join() !== 'clear.raw,rebuild.month,rebuild.summaries') fail(`the wrong rebuilds were asked for: ${historyAsked}`);

const localSwitch = query(fieldFor('LocalEnabled'), 'input');
const inTable = () => query(query(box, 'tbody'), 'input', true).concat(query(box, 'button', true));
localSwitch.checked = false; localSwitch.onchange({});
if (inTable().some(i => !i.disabled) || hidden(query(box, '.ov-alert'))) fail('the Retention box can be used while local recording is off');
localSwitch.checked = true; localSwitch.onchange({});
if (weekKeep.disabled || press(rowOf('Day'), 'Clear').disabled || !hidden(query(box, '.ov-alert'))) fail('the Retention box stays off after local recording is turned back on');

const provider = query(historySection, 'select', true)[0];
if (!provider) fail('no provider control on the History page');
provider.value = 'prometheus';
provider.onchange({});
await new Promise(r => setTimeout(r, 100));
if (hidden(promField)) fail('the Prometheus URL is hidden while Prometheus is the provider');
// …and they stay on the page: the readings are kept whatever is being read from.
if (hidden(localField)) fail('the local store\'s directory went away when another backend was chosen');
if (keepFields.some(f => hidden(f))) fail('a retention setting went away when another backend was chosen');

provider.value = 'emoncms';
provider.onchange({});
await new Promise(r => setTimeout(r, 100));
if (!hidden(promField)) fail('the Prometheus URL stayed on the page after switching to EmonCMS');
if (hidden(emonPointer)) fail('switching to EmonCMS did not say where EmonCMS is configured');

provider.value = 'prometheus';
provider.onchange({});
await new Promise(r => setTimeout(r, 100));
if (hidden(promField)) fail('switching back to Prometheus did not bring its URL back');

// …and back to the bridge's own store, which is where a fresh install starts.
provider.value = 'local';
provider.onchange({});
await new Promise(r => setTimeout(r, 100));
if (!hidden(promField)) fail('the Prometheus URL stayed on the page after switching to the local store');

// A test button has to end with a verdict. The action toasted `r.body.message`, so an answer carrying no
// message toasted nothing and a fetch that threw never got there — leaving "Testing…" on screen, which
// reads as a test still running rather than one that failed.
const testBtn = query(historySection, 'button', true).find(b => b.textContent === 'Test history backend');
if (!testBtn) fail('no Test button on the History page');
testBtn.click();
await new Promise(r => setTimeout(r, 100));
const verdict = query(historySection, 'div', true).find(d => (d.className || '').includes('test-result'));
if (!verdict || !verdict.textContent.trim())
  fail('the test button said nothing about how the test ended');
if (!/test-ok|test-bad/.test(verdict.className)) fail(`the verdict does not say whether it passed: "${verdict.textContent}"`);
if (testBtn.disabled) fail('the test button was left disabled after the test finished');

console.log('history: the app bar\'s time picker sends the Flow page a moment as a UTC instant, which it '
  + 'renders and says which backend it came from; the arrows step by what is shown; the metric you chose is kept; Back to live returns to now; the settings page shows only the chosen '
  + 'provider\'s settings \u2014 the bridge\'s own store by default \u2014 with human labels and the retention '
  + 'settings in a box of their own, while the store\'s own settings, a '
  + 'retention per resolution, stay on the page whatever is read from, since it records either way; and says '
  + 'how the test ended');
