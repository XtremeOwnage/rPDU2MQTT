// Shared by the two Trends pages: the window, interval and metric controls, the fetch, and how the answer is read.
import { api, btn, el, activate, navLink, instanceSelector, withInstance } from '../helpers.js';
import { hideCard, type Line } from '../charts.js';
import { followRange, periodWindow, rangeSpan } from '../history-control.js';
import { timelineStrip, type Span } from './timeline.js';
import { tempSeries, tempUnit } from '../temp-units.js';
import { isExtreme, statName, statSelect } from '../aggregation.js';
import { energyPrice, currency, toCost } from '../cost.js';

export type Period = 'day' | 'week' | 'month' | 'year';

/// day -> Daily.
export const PERIOD_WORD: Record<Period, string> = { day: 'Daily', week: 'Weekly', month: 'Monthly', year: 'Yearly' };

export type Metric = { metric: string; units: string; epoch?: string; additive?: boolean };

/// A window that can be charted: its query, its name, the metric it implies, and roughly how long it is.
export type Range = { value: string; text: string; wants: 'power' | 'energy'; seconds: number };

export const RANGES: Range[] = [
  { value: 'today=1', text: 'today so far', wants: 'power', seconds: 86_400 },
  { value: 'today=1&back=1', text: 'yesterday', wants: 'power', seconds: 86_400 },
  { value: 'minutes=60', text: 'last hour', wants: 'power', seconds: 3_600 },
  { value: 'minutes=180', text: 'last 3 hours', wants: 'power', seconds: 10_800 },
  { value: 'minutes=360', text: 'last 6 hours', wants: 'power', seconds: 21_600 },
  { value: 'minutes=720', text: 'last 12 hours', wants: 'power', seconds: 43_200 },
  { value: 'minutes=1440', text: 'last 24 hours', wants: 'power', seconds: 86_400 },
  { value: 'days=7', text: 'last 7 days', wants: 'energy', seconds: 7 * 86_400 },
  { value: 'days=14', text: 'last 14 days', wants: 'energy', seconds: 14 * 86_400 },
  { value: 'days=30', text: 'last 30 days', wants: 'energy', seconds: 30 * 86_400 },
  { value: 'days=90', text: 'last 90 days', wants: 'energy', seconds: 90 * 86_400 },
  { value: 'days=365', text: 'last 12 months', wants: 'energy', seconds: 365 * 86_400 },
  { value: 'days=1826', text: 'last 5 years', wants: 'energy', seconds: 1826 * 86_400 },
];

/// The recent windows offered as one click beside the calendar periods.
export const RECENT: [string, string][] = [['minutes=60', 'Last hour'], ['minutes=360', 'Last 6 hours'], ['minutes=1440', 'Last 24 hours']];

/// Auto fits the samples to the chart, and days, weeks or months to a longer window.
export const INTERVALS: [string, string][] = [
  ['auto', 'auto'], ['60', '1 min'], ['300', '5 min'], ['900', '15 min'], ['1800', '30 min'],
  ['3600', '1 hour'], ['10800', '3 hours'], ['21600', '6 hours'], ['43200', '12 hours'], ['day', 'per day'], ['week', 'per week'],
  ['month', 'per month'], ['year', 'per year'],
];

/// The steps a fitted interval snaps to.
const NICE_STEPS = [60, 300, 900, 1800, 3600, 10_800, 21_600, 43_200, 86_400];

/// The narrowest a sampled bar is drawn.
export const MIN_BAR_PX = 6;

export const LABELS: Record<string, string> = {
  realpower: 'power', apparentpower: 'apparent power', current: 'current', voltage: 'voltage',
  frequency: 'frequency', energy: 'energy', cost: 'cost', powerfactor: 'power factor', soc: 'state of charge',
  percent: 'percent', temperature: 'temperature', current_l1: 'current, leg 1', current_l2: 'current, leg 2',
};
export const RATES = ['W', 'VA', 'A', 'V', 'Hz'];
/// A reading of the moment, not a running total.
export const isRate = (m: Metric) => (m.epoch ? m.epoch === 'instant' : RATES.includes(m.units));

/// The smallest offered step that fits `seconds` into `points` samples.
export function stepToFit(seconds: number, points: number) {
  const raw = seconds / Math.max(1, points);
  return NICE_STEPS.find(s => s >= raw) ?? NICE_STEPS[NICE_STEPS.length - 1];
}

/// 3600 -> "1 hour".
export function durationText(seconds: number) {
  const named = INTERVALS.find(([v]) => Number(v) === seconds);
  if (named) return named[1];
  return seconds >= 3600 ? `${Math.round(seconds / 3600)} hours` : `${Math.round(seconds / 60)} min`;
}

/// The return lanes: battery charge and grid export.
export const isReturn = (s: any) => String(s.node || '').endsWith('#in');

/// Return lanes are negative.
export const signed = (s: any): (number | null)[] =>
  isReturn(s) ? s.values.map((v: any) => (v == null ? null : -Math.abs(v))) : s.values;

export type TrendsPage = {
  sec: any; charts: any; status: any;
  body: () => any;
  load: () => Promise<void>;
  draw: () => void;
  days: () => string[];
  perDay: () => boolean;
  /// What one bar covers when it holds daily totals.
  period: () => Period;
  summable: () => boolean;
  rate: () => boolean;
  metricName: () => string;
  /// The bars hold a min, max or p90.
  extreme: () => boolean;
  /// Values of several nodes can be added together: not a min, max or p90, nor a voltage or temperature.
  adds: () => boolean;
  /// Power samples that can be added up as energy.
  addsAsEnergy: () => boolean;
  /// Energy charted as cost.
  cost: () => boolean;
  stacked: () => boolean;
  log: () => boolean;
  kind: () => 'bar' | 'line' | 'area';
  fitTo: () => number;
  leadHeight: () => number;
  section: (title: string, note: string, made: { svg: any; gaps: number }, legend: Line[]) => number;
  statusLine: (gaps: number) => string;
  showRange: (value: string) => void;
};

export type TrendsSpec = {
  label: string;
  icon: string;
  /// Whether the page offers the stacked choice; a page whose charts must net their signs always stacks.
  stackable: boolean;
  /// Asks for each series' figures over the whole window.
  range?: boolean;
  controls?: (page: TrendsPage) => any[];
  above?: (page: TrendsPage) => any[];
  below?: (page: TrendsPage) => any[];
  render: (page: TrendsPage) => void;
  loaded?: (page: TrendsPage) => void;
  /// On landing here; true when the page started its own load.
  activated?: (page: TrendsPage) => boolean;
  /// The lines drawn on the timeline over the whole loaded range. A page that gives none has no timeline.
  timeline?: (page: TrendsPage, whole: any) => Line[];
};

export function trendsPage(nav: any, sections: any, spec: TrendsSpec) {
  const link = navLink(nav, spec.label, spec.icon);
  const sec = el('div', { class: 'section trends-page' }); sections.appendChild(sec);
  sec.appendChild(el('h2', { text: spec.label }));
  // Written when the answer arrives, so it describes what was actually charted.
  const desc = el('div', { class: 'desc' });
  sec.appendChild(desc);

  const bar = el('div', { class: 'ld-toolbar trend-bar' });
  const refresh = btn('Refresh');
  const instSel = instanceSelector(() => load());
  const status = el('span', { class: 'ld-count' });
  const charts = el('div', { class: 'trend-charts' });
  let body: any = null;
  // The whole range as loaded, and the stretch of it picked on the timeline. `body` is whichever is shown.
  let whole: any = null;
  let picked: Span | null = null;
  const strip = spec.timeline
    ? timelineStrip(span => { picked = span; if (span) loadPicked(); else { body = whole; draw(); } }, {
      // Zooming out past the header's window would leave it.
      can: () => !fromHeader && (!!spanOfRange(rangeSel.value) || !!wider()),
      go: () => { const r = wider(); if (r) useRange(r); },
      zoomTo: (s) => useRange(customRange(s)),
    })
    : null;
  const unpick = () => { picked = null; strip?.clear(); };

  // Windows up to now. A past day or run of days is picked in the header, which this page follows.
  const rangeSel = el('select', { title: 'How far back to chart.' }) as HTMLSelectElement;
  RANGES.filter(r => !r.value.includes('back=')).forEach(r => rangeSel.appendChild(el('option', { value: r.value, text: r.text })));
  rangeSel.value = 'days=30';
  // Hidden while the header shows the past: the header decides the window then.
  const rangeLab = el('label', { class: 'ld-inst' }, 'Show ', rangeSel);
  // Windows the period buttons add, which RANGES does not list.
  const added = new Map<string, Range>();
  const rangeOf = (): Range => RANGES.find(r => r.value === rangeSel.value) || added.get(rangeSel.value)
    || { value: rangeSel.value, text: rangeSel.value, wants: 'power', seconds: 86_400 };
  /// Whole days a custom range covers, 0 for any other range.
  const customDays = () => { const sp = spanOfRange(rangeSel.value); return sp ? Math.ceil((sp.to - sp.from) / 86_400_000) : 0; };
  const multiDay = () => rangeSel.value.startsWith('days=') || customDays() >= 2;
  /// The two instants of a zoomed-to range, or null for any other range.
  const spanOfRange = (value: string): Span | null => {
    const m = /^from=([^&]+)&to=([^&]+)$/.exec(value);
    if (!m) return null;
    const from = Date.parse(decodeURIComponent(m[1])), to = Date.parse(decodeURIComponent(m[2]));
    return Number.isFinite(from) && Number.isFinite(to) && to > from ? { from, to } : null;
  };
  /// A range of two instants, listed in the dropdown so it reads back there.
  const customRange = (s: Span): Range => {
    const value = `from=${encodeURIComponent(new Date(s.from).toISOString())}&to=${encodeURIComponent(new Date(s.to).toISOString())}`;
    const at = (t: number) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const range: Range = { value, text: `${at(s.from)} → ${at(s.to)}`, wants: rate() ? 'power' : 'energy', seconds: Math.round((s.to - s.from) / 1000) };
    if (!added.has(value)) { added.set(value, range); rangeSel.appendChild(el('option', { value, text: range.text })); }
    return range;
  };
  // Only the zoomed-to range being shown stays listed.
  const useRange = (r: Range) => {
    rangeSel.value = r.value;
    Array.from(rangeSel.children).forEach((o: any) => {
      if (o.value !== r.value && spanOfRange(o.value)) { added.delete(o.value); o.remove(); }
    });
    rangeSel.onchange!({} as any);
  };
  // The next longer range, which zooming out past the whole timeline loads: a zoomed-to range doubles about its middle.
  const wider = (): Range | undefined => {
    const custom = spanOfRange(rangeSel.value);
    if (!custom) return RANGES.find(r => /^(minutes|days)=/.test(r.value) && r.seconds > rangeOf().seconds);
    const w = 2 * (custom.to - custom.from);
    const longest = RANGES[RANGES.length - 1];
    if (w >= longest.seconds * 1000) return longest;
    const to = Math.min(Date.now(), (custom.from + custom.to) / 2 + w / 2);
    return customRange({ from: to - w, to });
  };

  const intervalSel = el('select', { title: 'Sample spacing. Auto fits the chart width.' }) as HTMLSelectElement;
  INTERVALS.forEach(([v, t]) => intervalSel.appendChild(el('option', { value: v, text: t })));
  intervalSel.value = 'auto';
  const daily = (choice: string) => ['day', 'week', 'month', 'year'].includes(choice);
  /// The period the days are added up by, or '' for one total per day. Single days go back a year.
  const per = () => {
    const choice = intervalSel.value, days = rangeOf().seconds / 86_400;
    if (daily(choice) && choice !== 'day') return choice;
    if (choice === 'day') return days > 366 ? 'week' : '';
    return days > 732 ? 'month' : days > 120 ? 'week' : '';
  };
  // Per day and longer only exist across days.
  const syncIntervals = () => {
    Array.from(intervalSel.children).filter((o: any) => daily(o.value)).forEach((o: any) => { o.disabled = !multiDay(); });
    if (!multiDay() && daily(intervalSel.value)) intervalSel.value = 'auto';
  };
  intervalSel.onchange = () => load();

  const fitTo = () => charts.clientWidth || 1200;
  const maxPoints = () => Math.max(24, Math.floor((fitTo() - 64) / MIN_BAR_PX));
  // The step asked for and the step used once the window is fitted to what the chart can draw; null is per day.
  const plan = (): { asked: number | null; used: number | null } => {
    const choice = intervalSel.value;
    if (daily(choice) || (choice === 'auto' && rangeSel.value.startsWith('days='))) return { asked: null, used: null };
    const fit = stepToFit(rangeOf().seconds, maxPoints());
    if (choice === 'auto') return { asked: null, used: fit };
    const asked = Number(choice);
    return { asked, used: Math.max(asked, fit) };
  };

  let METRICS: Metric[] = [
    { metric: 'realpower', units: 'W', epoch: 'instant' },
    { metric: 'energy', units: 'kWh', epoch: 'lifetime' },
  ];
  const metricSel = el('select', { title: 'Measurement to chart.' }) as HTMLSelectElement;
  let metricChosen = false;
  const unitsOf = (m: string) => (chartable().find(x => x.metric === m) || { units: '' }).units;
  const epochOf = (m: string) => (chartable().find(x => x.metric === m) || {}).epoch || '';
  const rate = () => { const m = chartable().find(x => x.metric === metricSel.value); return !!m && isRate(m); };
  /// Values of several nodes can be added together.
  const adds = () => !extreme() && chartable().find(m => m.metric === metricSel.value)?.additive !== false;
  const powerMetric = () => measured().find(m => m.units === 'W') || measured().find(isRate);
  const stat = statSelect(() => {
    // Energy is a total: any other choice charts the power behind it.
    const power = powerMetric();
    if (!rate() && stat.sel.value !== 'total' && power) { metricSel.value = power.metric; metricChosen = true; }
    syncStack(); load();
  });
  const totalOpt = el('option', { value: 'total', text: 'total' });
  stat.sel.insertBefore(totalOpt, stat.sel.firstChild);
  const statLab = el('label', { class: 'ld-inst' }, 'use ', stat.sel);
  let hasStats = true;
  /// Energy and cost are always totals.
  const statNow = () => (rate() && hasStats && stat.sel.value !== 'total' ? stat.sel.value : 'last');
  const extreme = () => isExtreme(statNow());
  const syncStat = () => {
    const power = powerMetric();
    statLab.hidden = !hasStats || !power;
    totalOpt.hidden = totalOpt.disabled = rate();
    const of = rate() || !power ? '' : ` ${LABELS[power.metric] || power.metric}`;
    Array.from(stat.sel.children).forEach((o: any) => { if (o !== totalOpt) o.textContent = statName(o.value) + of; });
    if (!rate()) stat.sel.value = 'total';
    else if (stat.sel.value === 'total') stat.sel.value = 'last';
  };
  const statQuery = () => (statNow() === 'last' ? '' : `&stat=${statNow()}`) + (spec.range && rate() ? '&range=1' : '');
  /// Notes what the answer supports. True when it has to be asked for again.
  const readStats = (b: any) => {
    if (rate() && b?.stats === false && !b.ok) { hasStats = false; syncStat(); return true; }
    if (b?.ok && rate()) { hasStats = b.stats !== false; syncStat(); }
    return false;
  };
  const metricName = () => (statNow() === 'last' ? '' : `${statName(statNow())} `) + (LABELS[metricSel.value] || metricSel.value);
  const cost = () => metricSel.value === 'cost';
  // Only power and the energy counter are offered; per day is read from its daily totals.
  const measured = () => METRICS.filter(m => m.metric !== 'cost' && (m.epoch || '') !== 'period');
  const energyFor = (_range: string) => measured().find(m => !isRate(m));
  // Cost is the energy counter priced, offered once a price is set.
  const chartable = (): Metric[] => {
    const energy = energyFor(''), price = energyPrice();
    return energy && price ? [...measured(), { metric: 'cost', units: currency(), epoch: energy.epoch }] : measured();
  };
  // What the history backend is asked for: cost is read as the energy it prices.
  const asked = (perDay = false) => {
    const metric = cost() ? (energyFor('')?.metric || 'energy') : metricSel.value;
    return perDay && epochOf(metric) === 'lifetime' ? `${metric}_d` : metric;
  };
  const priced = (b: any) => {
    tempSeries(b);
    const price = energyPrice(); if (cost() && b?.ok && price) toCost(b, price); };
  const impliedMetric = () => {
    const found = rangeOf().wants === 'power' ? chartable().find(isRate) : energyFor(rangeSel.value);
    return (found || chartable()[0]).metric;
  };
  const fillMetrics = () => {
    metricSel.innerHTML = '';
    chartable().forEach(m => metricSel.appendChild(el('option', { value: m.metric, text: (LABELS[m.metric] || m.metric) + (m.units ? ` (${m.units === '°C' ? tempUnit() : m.units})` : '') })));
    if (!metricChosen) metricSel.value = impliedMetric();
  };
  metricSel.onchange = () => { metricChosen = true; load(); };

  const chartSel = el('select', { title: 'Draw the series as bars, lines or filled areas.' }) as HTMLSelectElement;
  [['bar', 'bars'], ['line', 'lines'], ['area', 'areas']].forEach(([v, t]) => chartSel.appendChild(el('option', { value: v, text: t })));
  // Both dashboards open as stacked areas.
  chartSel.value = 'area';
  const stackBox = el('input') as HTMLInputElement;
  stackBox.type = 'checkbox';
  stackBox.checked = true;
  stackBox.title = 'Stack the series.';
  const logBox = el('input') as HTMLInputElement;
  logBox.type = 'checkbox';
  logBox.title = 'Use a logarithmic scale.';
  // Lines and log scales are never stacked.
  const syncStack = () => { stackBox.disabled = chartSel.value === 'line' || logBox.checked || !adds(); };
  logBox.onchange = () => { syncStack(); draw(); };
  chartSel.onchange = () => { syncStack(); draw(); };
  stackBox.onchange = () => draw();

  // The header's time decides the window; the dropdown is for looking closer while live.
  let fromHeader = false;
  // Options added for the header's window, dropped again on the way back to live.
  const headerOpts = new Set<string>();
  const headerOption = (value: string, text: string) => {
    if (Array.from(rangeSel.children).some((o: any) => o.value === value)) return;
    rangeSel.appendChild(el('option', { value, text }));
    headerOpts.add(value);
  };
  followRange(sec, r => {
    const span = rangeSpan(r);
    rangeLab.hidden = !!span;
    if (!span) {
      if (!fromHeader) return;
      fromHeader = false;
      Array.from(rangeSel.children).forEach((o: any) => { if (headerOpts.has(o.value)) { added.delete(o.value); o.remove(); } });
      headerOpts.clear();
      rangeSel.value = 'days=30';
      rangeSel.onchange!({} as any);
      return;
    }
    fromHeader = true;
    const { day, days } = span;
    const today = new Date().toLocaleDateString('en-CA');
    const yesterday = periodWindow('yesterday').day;
    const end = encodeURIComponent(new Date(`${day}T23:59:59`).toISOString());
    let range: string;
    let text: string;
    if (days < 2) {
      range = day === today ? 'today=1' : day === yesterday ? 'today=1&back=1' : '';
      if (!range) {
        useRange(customRange({ from: new Date(`${day}T00:00:00`).getTime(), to: new Date(`${day}T23:59:59`).getTime() }));
        return;
      }
      text = range === 'today=1' ? '' : 'yesterday';
    } else {
      range = day === today ? `days=${days}` : `days=${days}&at=${end}`;
      text = day === today ? `last ${days} days` : `${days} days to ${day}`;
    }
    if (text && !RANGES.some(x => x.value === range) && !added.has(range))
      added.set(range, { value: range, text, wants: 'energy', seconds: days * 86_400 });
    if (text) headerOption(range, text);
    rangeSel.value = range;
    unpick();
    syncIntervals();
    if (days >= 2) { const energy = energyFor(range); if (energy) { metricSel.value = energy.metric; metricChosen = true; } }
    else if (!metricChosen) metricSel.value = impliedMetric();
    load();
  });
  rangeSel.onchange = () => {
    unpick(); syncIntervals(); if (!metricChosen) metricSel.value = impliedMetric(); load(); };

  // Counter readings to per-bar differences. A fall is a reset, counted from zero and marked.
  // A fall that recovers later, or is under 10%, is noise, not a reset.
  const toDeltas = (b: any) => {
    let resets = 0;
    (b.series || []).forEach((s: any) => {
      const raw = s.values as (number | null)[];
      s.reset = raw.map(() => false);
      // Highest later reading before the next gap.
      const ahead: number[] = raw.map(() => -Infinity);
      for (let i = raw.length - 2; i >= 0; i--)
        ahead[i] = raw[i + 1] == null ? -Infinity : Math.max(raw[i + 1]!, ahead[i + 1]);
      let mark: number | null = null;
      s.values = raw.map((v, i) => {
        if (v == null) return null;
        if (i === 0 || raw[i - 1] == null || mark == null) { mark = v; return null; }
        if (v >= mark) { const d = v - mark; mark = v; return d; }
        if (v >= mark * 0.9) { if (ahead[i] < mark) mark = v; return 0; }
        // A single low reading the next one recovers from is not a reset.
        if ((raw[i + 1] ?? -Infinity) >= mark) return 0;
        s.reset[i] = true;
        resets++;
        mark = v;
        return v;
      });
    });
    b.deltas = true;
    b.resets = resets;
  };

  const perDay = () => !!body?.days;
  const period = (): Period => body?.per || 'day';
  const summable = () => (perDay() || !!body?.deltas) && !rate();
  const running = () => !rangeSel.value.includes('back=') && !rangeSel.value.includes('at=');
  const leadHeight = () => Math.max(240, Math.min(Math.round((window.innerHeight || 900) * 0.34), 420));

  // A day carries the server's period key; a sampled instant is named in the reader's clock, with its date past a day.
  const days = (): string[] => {
    if (body?.days) return body.days;
    const at: string[] = body?.at || [];
    const long = at.length > 1 && new Date(at[at.length - 1]).getTime() - new Date(at[0]).getTime() > 36 * 3_600_000;
    return at.map(iso => long
      ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
      : new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  };

  // Where a sampled window fell, in the reader's own clock.
  const windowNote = (at: string[] | undefined) => {
    if (perDay() || !at?.length) return '';
    const from = new Date(at[0]), to = new Date(at[at.length - 1]);
    const clock = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return ` · ${from.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${clock(from)} → ${clock(to)}`;
  };

  const describe = () => {
    if (perDay()) { desc.textContent = `${PERIOD_WORD[period()]} ${rate() ? (statNow() === 'last' ? 'latest ' : '') + metricName() : `${metricName()} totals`}.`; return; }
    const every = body?.stepSeconds ? `every ${durationText(body.stepSeconds)}` : 'sampled';
    desc.textContent = `${metricName().charAt(0).toUpperCase()}${metricName().slice(1)}${body?.deltas ? ' change' : ''}, ${every}.`;
  };

  const section = (title: string, note: string, made: { svg: any; gaps: number }, legend: Line[]) => {
    const box = el('div', { style: { margin: '18px 0 4px' } });
    box.appendChild(el('h3', { text: title, style: { margin: '4px 0', fontSize: '15px' } }));
    if (note) box.appendChild(el('div', { class: 'desc', text: note }));
    const scroll = el('div', { style: { overflowX: 'auto', paddingBottom: '4px' } });
    scroll.appendChild(made.svg);
    box.appendChild(scroll);
    if (legend.length) {
      const row = el('div', { class: 'ld-toolbar', style: { flexWrap: 'wrap', gap: '10px' } });
      legend.forEach(l => row.appendChild(el('span', { class: 'desc', style: { margin: '0' } },
        el('span', { class: 'trend-swatch', style: { background: l.color } }), l.label)));
      box.appendChild(row);
    }
    charts.appendChild(box);
    // A window still filling opens at its newest bars; one that has ended opens at its start.
    if (running()) scroll.scrollLeft = scroll.scrollWidth;
    return made.gaps;
  };

  const statusLine = (gaps: number) => {
    // A picked stretch is fitted by its own length, not the range's.
    const p = picked ? { asked: null, used: null } : plan();
    const widened = p.asked != null && p.used != null && p.used > p.asked
      ? ` · interval widened from ${durationText(p.asked)} to ${durationText(p.used)} to fit the chart` : '';
    const capped = body?.requestedStepSeconds && body?.stepSeconds > body.requestedStepSeconds
      ? ` · sampled every ${durationText(body.stepSeconds)}, the finest this window allows` : '';
    return `${days().length} ${perDay() ? `${period()}(s)` : 'sample(s)'} from ${body.source}`
      + windowNote(body.at)
      + (gaps ? ` · ${gaps} with no reading` : '')
      + (body.resets ? ` · ${body.resets} counted from a counter reset` : '')
      + (body.partial ? ` · ${body.partial} still in progress` : '')
      + widened + capped;
  };

  const showRange = (value: string) => {
    const clean = value.replace(/&step=\d+/g, '');
    // While the header shows the past, its window is the one charted.
    if (fromHeader || !Array.from(rangeSel.children).some((o: any) => o.value === clean)) return;
    rangeSel.value = clean;
    unpick();
    syncIntervals();
    if (!metricChosen) metricSel.value = impliedMetric();
  };

  /// Where each loaded value sits in time, and the range the timeline spans. A day's total belongs to the day it ends.
  const placed = (b: any): { points: number[]; bounds: Span } | null => {
    const ends = ((b?.at || []) as string[]).map(iso => new Date(iso).getTime());
    if (!ends.length) return null;
    if (b.from) {
      const starts = (b.from as string[]).map(iso => new Date(iso).getTime());
      return { points: ends.map((t, i) => (t + starts[i]) / 2), bounds: { from: starts[0], to: ends[ends.length - 1] } };
    }
    if (b.days) return { points: ends.map(t => t - 43_200_000), bounds: { from: ends[0] - 86_400_000, to: ends[ends.length - 1] } };
    return ends.length > 1 ? { points: ends, bounds: { from: ends[0], to: ends[ends.length - 1] } } : null;
  };

  const drawStrip = () => {
    if (!strip) return;
    const where = whole?.ok ? placed(whole) : null;
    strip.el.hidden = !where;
    if (where) strip.draw({ lines: spec.timeline!(page, whole), points: where.points, bounds: where.bounds, width: fitTo() });
  };

  const draw = () => { hideCard(); charts.innerHTML = ''; describe(); summarise(); spec.render(page); drawStrip(); };

  /// The stretch picked on the timeline, sampled finely enough to fill the chart.
  const loadPicked = async () => {
    const span = picked;
    if (!span) return;
    status.textContent = 'loading…';
    const seconds = Math.max(60, (span.to - span.from) / 1000);
    const fit = stepToFit(seconds, maxPoints());
    const choice = intervalSel.value;
    const step = choice === 'auto' || daily(choice) ? fit : Math.max(Number(choice), fit);
    const query = `from=${encodeURIComponent(new Date(span.from).toISOString())}`
      + `&to=${encodeURIComponent(new Date(span.to).toISOString())}`
      + `&step=${step}&metric=${encodeURIComponent(asked())}` + statQuery();
    let r: any;
    try { r = await api(withInstance('/api/flow/series?' + query, instSel)); }
    catch (e: any) { r = { body: { ok: false, message: 'Could not reach the bridge: ' + (e?.message || 'the request failed') } }; }
    // Superseded by a newer pick.
    if (picked !== span) return;
    const b = r.body;
    if (readStats(b)) { loadPicked(); return; }
    const epoch = epochOf(metricSel.value);
    if (b?.ok && (epoch === 'lifetime' || epoch === 'period')) toDeltas(b);
    priced(b);
    body = b?.ok ? b : whole;
    draw();
    if (!b?.ok) status.textContent = b?.message || 'Could not load that stretch of time.';
  };

  function summarise() {
    const pick = (s: HTMLSelectElement) => s.selectedOptions?.[0]?.text || s.value;
    opts.textContent = `${pick(rangeSel)} · ${pick(metricSel)} ${bar.classList.contains('opts-open') ? '▴' : '▾'}`;
    opts.title = 'Chart options';
  }
  const load = async (): Promise<void> => {
    syncStat(); syncStack();
    status.textContent = 'loading…';
    const p = plan();
    const counterEpoch = epochOf(metricSel.value);
    // Per day over a custom range: the days ending on its last one.
    const span = spanOfRange(rangeSel.value);
    const range = p.used == null && span ? `days=${customDays()}&at=${encodeURIComponent(new Date(span.to).toISOString())}` : rangeSel.value;
    const query = range + (p.used != null ? `&step=${p.used}` : per() ? `&per=${per()}` : '') + '&metric=' + encodeURIComponent(asked(p.used == null)) + statQuery();
    let r: any;
    try { r = await api(withInstance('/api/flow/series?' + query, instSel)); }
    catch (e: any) { r = { body: { ok: false, message: 'Could not reach the bridge: ' + (e?.message || 'the request failed') } }; }
    if (readStats(r.body)) return load();
    body = r.body;
    if (body?.ok && !body.days && (counterEpoch === 'lifetime' || counterEpoch === 'period')) toDeltas(body);
    priced(body);
    if (!body?.ok) {
      whole = null;
      draw();
      status.textContent = '';
      charts.appendChild(el('div', { class: 'desc', style: { color: 'var(--bad)' }, text: body?.message || 'Could not load the series.' }));
      return;
    }
    whole = body;
    spec.loaded?.(page);
    if (picked) { await loadPicked(); return; }
    draw();
  };

  const page: TrendsPage = {
    sec, charts, status, body: () => body, load, draw, days, perDay, period, summable, rate, metricName, cost, extreme, adds,
    addsAsEnergy: () => rate() && !perDay() && !extreme() && body?.units === 'W' && Number(body?.stepSeconds) > 0,
    stacked: () => stackBox.checked && chartSel.value !== 'line' && !logBox.checked && adds(),
    log: () => logBox.checked,
    kind: () => chartSel.value as 'bar' | 'line' | 'area', fitTo, leadHeight, section, statusLine, showRange,
  };

  // Phones fold the options behind one button that says what is charted.
  const opts = btn('');
  opts.classList.add('trend-opts');
  opts.onclick = () => { bar.classList.toggle('opts-open'); summarise(); };
  refresh.classList.add('trend-refresh');
  bar.append(opts, refresh,
    rangeLab,
    el('label', { class: 'ld-inst' }, 'every ', intervalSel),
    el('label', { class: 'ld-inst' }, 'of ', metricSel),
    statLab,
    el('label', { class: 'ld-inst' }, 'as ', chartSel),
    ...(spec.stackable ? [el('label', { class: 'ld-inst' }, stackBox, ' stacked')] : []),
    el('label', { class: 'ld-inst' }, logBox, ' log scale'),
    ...(spec.controls?.(page) || []),
    instSel.wrap, status);
  sec.appendChild(bar);
  if (strip) sec.appendChild(strip.el);
  (spec.above?.(page) || []).forEach(x => sec.appendChild(x));
  sec.appendChild(charts);
  (spec.below?.(page) || []).forEach(x => sec.appendChild(x));
  fillMetrics();
  syncIntervals();
  syncStack();

  refresh.onclick = () => load();
  let metricsAsked = false;
  const loadMetrics = async () => {
    if (metricsAsked) return;
    metricsAsked = true;
    try {
      const r: any = await api('/api/flow/metrics');
      if (r?.body?.ok && r.body.metrics?.length) { METRICS = r.body.metrics; fillMetrics(); }
    } catch { /* the page still works with the metrics it was seeded with */ }
  };

  link.onclick = () => { activate(link, sec); loadMetrics(); if (!spec.activated?.(page) && !body) load(); };
  // Landing here from another page's click is collected when this section becomes visible.
  window.addEventListener('rpdu:activate', () => { if (sec.classList.contains('active')) spec.activated?.(page); });
  return { link, sec, page };
}
