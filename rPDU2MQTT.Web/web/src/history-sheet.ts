import { api, btn, closeSheet, el, formatMeasure, openSheet } from './helpers.js';
import { tempUnit, toTemp } from './temp-units.js';
import { isExtreme, statName, statSelect } from './aggregation.js';
import { sparkline, type Line } from './charts.js';
import { editNodeOnNextOpen } from './sections/nodes.js';
import { currentRange, rangeLabel, rangeSpan } from './history-control.js';

export const HISTORY_WINDOWS: [string, string][] = [
  ['minutes=60&step=30', 'Last hour'],
  ['minutes=360&step=60', 'Last 6 hours'],
  ['minutes=1440&step=900', 'Last 24 hours'],
  ['days=7&step=3600', 'Last 7 days'],
  ['days=30&step=21600', 'Last 30 days'],
];
const HISTORY_DEFAULT = 'minutes=1440&step=900';
export const HISTORY_METRICS: [string, string][] = [
  ['realpower', 'Power (W)'],
  ['current', 'Current (A)'],
  ['voltage', 'Voltage (V)'],
  ['apparentpower', 'Apparent (VA)'],
  ['temperature', 'Temperature (°C)'],
  ['energy_d', 'Energy (kWh)'],
];
/// Metrics where a total is the sum of its legs.
const ADDS_UP = new Set(['realpower', 'apparentpower', 'energy_d', 'energy']);
const LEG_COLOURS = ['var(--series-1)', 'var(--series-2)'];
const WINDOW_KEY = 'rpdu2mqtt.history.window';
const rememberedWindow = () => {
  try { const v = localStorage.getItem(WINDOW_KEY); return HISTORY_WINDOWS.some(([q]) => q === v) ? v! : HISTORY_DEFAULT; }
  catch { return HISTORY_DEFAULT; }
};

export type HistoryRequest = {
  title: string;
  /// Empty means nothing to chart
  nodes: string[];
  lineLabel: string;
  labelOf?: (id: string) => string;
  metric?: string;
  empty?: string;
  footer?: any[];
  editNode?: boolean;
  /// Nodes drawn as separate strips under the total.
  parts?: string[];
  partsLabel?: string;
  /// Channels measuring one leg each.
  legs?: string[];
  /// Overrides the remembered window.
  window?: string;
};

/// The header's time as a window, while it shows the past
function headerWindow(): string {
  const span = rangeSpan(currentRange());
  if (!span) return '';
  const from = new Date(`${span.day}T00:00:00`);
  from.setDate(from.getDate() - (span.days - 1));
  const to = Math.min(Date.now(), new Date(`${span.day}T23:59:59`).getTime());
  const step = span.days <= 1 ? Math.max(60, Math.min(900, Math.round((to - from.getTime()) / 96000))) : span.days <= 7 ? 3600 : span.days <= 31 ? 21600 : 86400;
  return `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(new Date(to).toISOString())}&step=${step}`;
}

export function openHistorySheet(o: HistoryRequest) {
  const nodes = o.nodes.filter(Boolean);
  const labelOf = o.labelOf || ((id: string) => id);
  const metric = o.metric || 'realpower';
  const plot = el('div', { class: 'ps-chart' });
  const legend = el('div', { class: 'ld-toolbar ps-legend', style: { flexWrap: 'wrap', gap: '10px' } });
  const note = el('div', { class: 'desc' });
  const breakdown = el('div', { class: 'hs-parts' });
  const parts = (o.parts || []).filter(id => id && !(nodes.length === 1 && nodes[0] === id));
  // The header's past time wins over the sheet's own windows, which look back from now.
  const fromHeader = headerWindow();
  let window = fromHeader || (o.window && HISTORY_WINDOWS.some(([q]) => q === o.window) ? o.window : rememberedWindow());
  let metricNow = metric;
  const legs = o.legs || [];
  const legBox = el('input', { title: 'Draw each leg as its own line.' }) as HTMLInputElement;
  legBox.type = 'checkbox';
  legBox.onchange = () => load();
  const logBox = el('input', { title: 'Use a logarithmic scale.' }) as HTMLInputElement;
  logBox.type = 'checkbox';
  logBox.onchange = () => load();
  const stat = statSelect(() => load());
  // Several nodes are added up into one line.
  stat.allowExtremes(nodes.length < 2);
  const statLab = el('label', { class: 'ld-inst' }, 'use ', stat.sel);
  let hasStats = true;

  const load = async () => {
    if (!nodes.length) {
      plot.innerHTML = '';
      note.textContent = o.empty || 'Nothing is measuring this, so there is nothing to chart.';
      return;
    }
    plot.innerHTML = '';
    note.textContent = 'Reading…';
    let r: any;
    const reading = !metricNow.startsWith('energy');
    statLab.hidden = !reading || !hasStats;
    const use = reading && hasStats ? stat.sel.value : 'last';
    const wanted = `&nodes=${encodeURIComponent([...nodes, ...parts].join(','))}`;
    try { r = await api(`/api/flow/series?${window}&metric=${metricNow}${wanted}${legs.length ? '&legs=1' : ''}${use === 'last' ? '' : `&stat=${use}`}${reading ? '&range=1' : ''}`); }
    catch (e: any) { r = { body: { ok: false, message: e?.message || 'the request failed' } }; }
    const body = r?.body;
    if (!body?.ok) { note.textContent = body?.message || 'Could not read the history.'; return; }
    if (reading) { hasStats = body.stats !== false; statLab.hidden = !hasStats; }
    if (metricNow === 'temperature') {
      (body.series || []).forEach((s: any) => {
        s.values = (s.values || []).map((v: any) => (typeof v === 'number' ? toTemp(v) : v));
        if (s.range) ['min', 'max', 'avg', 'last', 'p90'].forEach(k => { if (s.range[k] != null) s.range[k] = toTemp(s.range[k]); });
      });
      body.units = tempUnit();
    }
    const all = body.series || [];
    const own = all.filter((s: any) => nodes.includes(s.node));
    const ofLegs = legs.map(id => all.find((s: any) => s.node === id)).filter(Boolean);
    const split = legBox.checked && ofLegs.length > 0;
    const series = !own.length && legs.length && ofLegs.length === legs.length && ADDS_UP.has(metricNow) ? ofLegs : own;
    if (!series.length && !split) { note.textContent = `The history backend holds nothing for ${nodes.join(', ')} in this window.`; return; }
    if (series.length > 1 && isExtreme(use)) { note.textContent = `No ${statName(use)} for a sum of its legs.`; return; }
    // A missing reading at any moment makes the total null.
    const at: string[] = body.at || [];
    const values = at.map((_, i) => {
      let total = 0;
      for (const s of series) { const v = s.values?.[i]; if (v == null) return null; total += v; }
      return total as number | null;
    });
    const units = body.units || 'W';
    const lines: Line[] = split
      ? ofLegs.map((s: any) => ({ label: s.label || labelOf(s.node), color: LEG_COLOURS[legs.indexOf(s.node) % LEG_COLOURS.length], values: s.values || [] }))
      : [{ label: o.lineLabel, color: 'var(--accent)', values }];
    legend.innerHTML = '';
    lines.forEach(l => legend.appendChild(el('span', { class: 'desc', style: { margin: '0' } },
      el('span', { class: 'trend-swatch', style: { background: l.color } }), l.label)));
    if (!split && (nodes.length > 1 || nodes[0] !== o.lineLabel))
      nodes.forEach(id => legend.appendChild(el('span', { class: 'desc', style: { margin: '0' } }, `${labelOf(id)} (${id})`)));
    const when = (i: number) => (at[i] ? new Date(at[i]).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
    plot.appendChild(sparkline({
      values, color: 'var(--accent)', units, width: 560, height: 160, grid: true, log: logBox.checked, at: when,
      lines: split ? lines : undefined,
    }));
    const amount = (v: number) => formatMeasure(Number(v.toFixed(2)), units);
    const moment = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const summary = (vs: (number | null)[], from: string, whole?: any) => {
      const known = vs.filter((v): v is number => v != null);
      if (!known.length) return `No readings stored for ${from} in this window.`;
      if (whole) return `${known.length} of ${vs.length} readings · peak ${amount(whole.max)} at ${moment(whole.maxAt)} · low ${amount(whole.min)} at ${moment(whole.minAt)}`
        + ` · average ${amount(whole.avg)}${whole.p90 == null ? '' : ` · p90 ${amount(whole.p90)}`} · latest ${amount(whole.last)} · from ${from}`;
      const peak = known.reduce((a, v) => Math.max(a, v), -Infinity);
      const peakAt = when(vs.findIndex(v => v === peak));
      return `${known.length} of ${vs.length} readings · peak ${amount(peak)}${peakAt ? ` at ${peakAt}` : ''}`
        + ` · average ${amount(known.reduce((a, v) => a + v, 0) / known.length)} · latest ${amount(known[known.length - 1])} · from ${from}`;
    };
    note.textContent = '';
    if (split) ofLegs.forEach((s: any, i: number) => note.appendChild(el('div', { text: `${lines[i].label}: ${summary(lines[i].values, s.node, s.range)}` })));
    else note.textContent = summary(values, nodes.join(nodes.length > 1 && values.every(v => v == null) ? ', ' : ' + '), series.length === 1 ? series[0].range : undefined);

    breakdown.innerHTML = '';
    if (legs.length) strips(legs, 'Its legs', all, units);
    if (parts.length) strips(parts, o.partsLabel || 'What it is made of', all, units);
  };

  const strips = (ids: string[], head: string, all: any[], units: string) => {
    const held = ids.map(id => ({ id, s: all.find((x: any) => x.node === id) })).filter(x => x.s);
    if (!held.length) {
      breakdown.appendChild(el('div', { class: 'desc', text: `${head}: nothing stored in this window.` }));
      return;
    }
    breakdown.appendChild(el('div', { class: 'hs-parts-head', text: head }));
    held.map(({ id, s }) => {
      const vs: (number | null)[] = (s.values || []).map((v: any) => (typeof v === 'number' ? v : null));
      const seen = vs.filter((v): v is number => v != null);
      return { id, label: s.label || labelOf(id), vs, latest: [...vs].reverse().find(v => v != null) ?? null, avg: seen.length ? seen.reduce((a, v) => a + v, 0) / seen.length : null };
    }).sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1)).forEach(part => {
      const row = el('div', { class: 'hs-part' });
      row.dataset.node = part.id;
      row.appendChild(el('span', { class: 'hs-part-name', text: part.label, title: part.id }));
      row.appendChild(sparkline({ values: part.vs, color: 'var(--accent)', units, width: 132, height: 34, log: logBox.checked }));
      row.appendChild(el('span', { class: 'hs-part-num', text: part.latest == null ? 'no data' : formatMeasure(Number(part.latest.toFixed(2)), units) }));
      breakdown.appendChild(row);
    });
  };

  const picker = el('div', { class: 'ld-toolbar', style: { flexWrap: 'wrap', gap: '6px' } });
  const buttons = HISTORY_WINDOWS.map(([q, label]) => {
    const b = btn(label);
    b.onclick = () => {
      window = q;
      try { localStorage.setItem(WINDOW_KEY, q); } catch { }
      buttons.forEach(x => x.classList.remove('primary'));
      b.classList.add('primary');
      load();
    };
    picker.appendChild(b);
    return b;
  });
  const markWindow = () => buttons.forEach((b, i) => b.classList.toggle('primary', HISTORY_WINDOWS[i][0] === window));
  markWindow();
  if (fromHeader) {
    buttons.forEach(b => { b.hidden = true; });
    picker.insertBefore(el('span', { class: 'desc', style: { margin: '0' }, text: `${rangeLabel(currentRange())}, as picked above.` }), picker.firstChild);
  }
  const metricSel = el('select', { class: 'hs-metric', title: 'Which measurement to chart.' }) as HTMLSelectElement;
  HISTORY_METRICS.forEach(([v, t]) => metricSel.appendChild(el('option', { value: v, text: t.replace('°C', tempUnit()) })));
  if (!HISTORY_METRICS.some(([v]) => v === metricNow)) metricSel.appendChild(el('option', { value: metricNow, text: metricNow }));
  metricSel.value = metricNow;
  metricSel.onchange = () => { metricNow = metricSel.value; load(); };
  picker.appendChild(el('label', { class: 'ld-inst' }, 'Show ', metricSel));
  picker.appendChild(statLab);
  picker.appendChild(el('label', { class: 'ld-inst' }, logBox, ' log scale'));
  if (legs.length > 1) picker.appendChild(el('label', { class: 'ld-inst' }, legBox, ' split by leg'));

  const toNode = btn('Edit node');
  toNode.hidden = !nodes.length || o.editNode === false;
  toNode.title = nodes.length ? `Open ${labelOf(nodes[0])} (${nodes[0]}) in the node editor.` : '';
  toNode.onclick = () => {
    closeSheet();
    editNodeOnNextOpen(nodes[0]);
    (Array.from(document.querySelectorAll('nav a')) as any[]).find(a => a.dataset.label === 'Nodes')?.click();
  };
  openSheet({
    title: o.title,
    body: el('div', {}, picker, plot, legend, note, breakdown),
    footer: [toNode, ...(o.footer || [])],
  });
  load();
}
