import { api, btn, closeSheet, el, formatMeasure, openSheet } from './helpers.js';
import { tempUnit, toTemp } from './temp-units.js';
import { sparkline } from './charts.js';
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
  /// The parts are a breaker's legs, which are not nodes of their own.
  legs?: boolean;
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
  const step = span.days <= 1 ? 900 : span.days <= 7 ? 3600 : span.days <= 31 ? 21600 : 86400;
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
  const logBox = el('input', { title: 'Use a logarithmic scale.' }) as HTMLInputElement;
  logBox.type = 'checkbox';
  logBox.onchange = () => load();

  const load = async () => {
    if (!nodes.length) {
      plot.innerHTML = '';
      note.textContent = o.empty || 'Nothing is measuring this, so there is nothing to chart.';
      return;
    }
    plot.innerHTML = '';
    note.textContent = 'Reading…';
    let r: any;
    try { r = await api(`/api/flow/series?${window}&metric=${metricNow}${o.legs ? '&legs=1' : ''}`); }
    catch (e: any) { r = { body: { ok: false, message: e?.message || 'the request failed' } }; }
    const body = r?.body;
    if (!body?.ok) { note.textContent = body?.message || 'Could not read the history.'; return; }
    if (metricNow === 'temperature') {
      (body.series || []).forEach((s: any) => { s.values = (s.values || []).map((v: any) => (typeof v === 'number' ? toTemp(v) : v)); });
      body.units = tempUnit();
    }
    const all = body.series || [];
    const own = all.filter((s: any) => nodes.includes(s.node));
    const ofLegs = o.legs ? all.filter((s: any) => parts.includes(s.node)) : [];
    const series = !own.length && ofLegs.length === parts.length ? ofLegs : own;
    if (!series.length) { note.textContent = `The history backend holds nothing for ${nodes.join(', ')} in this window.`; return; }
    // A missing reading at any moment makes the total null.
    const at: string[] = body.at || [];
    const values = at.map((_, i) => {
      let total = 0;
      for (const s of series) { const v = s.values?.[i]; if (v == null) return null; total += v; }
      return total as number | null;
    });
    const known = values.filter((v): v is number => v != null);
    const units = body.units || 'W';
    legend.innerHTML = '';
    legend.appendChild(el('span', { class: 'desc', style: { margin: '0' } },
      el('span', { class: 'trend-swatch', style: { background: 'var(--accent)' } }), o.lineLabel));
    if (nodes.length > 1 || nodes[0] !== o.lineLabel)
      nodes.forEach(id => legend.appendChild(el('span', { class: 'desc', style: { margin: '0' } }, `${labelOf(id)} (${id})`)));
    plot.appendChild(sparkline({
      values, color: 'var(--accent)', units, width: 560, height: 160, grid: true, log: logBox.checked,
      at: (i: number) => at[i] ? new Date(at[i]).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '',
    }));
    const when = (i: number) => (at[i] ? new Date(at[i]).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
    const peak = known.length ? Math.max(...known) : null;
    const peakAt = peak == null ? '' : when(values.findIndex(v => v === peak));
    const last = [...values].reverse().find(v => v != null);
    note.textContent = known.length
      ? `${known.length} of ${values.length} readings · peak ${formatMeasure(Math.round(peak!), units)}`
        + `${peakAt ? ` at ${peakAt}` : ''} · average ${Math.round(known.reduce((a, v) => a + v, 0) / known.length).toLocaleString('en-US')} ${units}`
        + `${last == null ? '' : ` · latest ${Math.round(last).toLocaleString('en-US')} ${units}`} · from ${nodes.join(' + ')}`
      : `No readings stored for ${nodes.join(', ')} in this window.`;

    breakdown.innerHTML = '';
    if (!parts.length) return;
    const held = parts.map(id => ({ id, s: all.find((x: any) => x.node === id) })).filter(x => x.s);
    if (!held.length) {
      breakdown.appendChild(el('div', { class: 'desc', text: `Nothing is stored for what ${o.lineLabel} is made of in this window.` }));
      return;
    }
    breakdown.appendChild(el('div', { class: 'hs-parts-head', text: o.partsLabel || 'What it is made of' }));
    held.map(({ id, s }) => {
      const vs: (number | null)[] = (s.values || []).map((v: any) => (typeof v === 'number' ? v : null));
      const seen = vs.filter((v): v is number => v != null);
      return { id, label: s.label || labelOf(id), vs, latest: [...vs].reverse().find(v => v != null) ?? null, avg: seen.length ? seen.reduce((a, v) => a + v, 0) / seen.length : null };
    }).sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1)).forEach(part => {
      const row = el('div', { class: 'hs-part' });
      row.dataset.node = part.id;
      row.appendChild(el('span', { class: 'hs-part-name', text: part.label, title: part.id }));
      row.appendChild(sparkline({ values: part.vs, color: 'var(--accent)', units, width: 132, height: 34, log: logBox.checked }));
      row.appendChild(el('span', { class: 'hs-part-num', text: part.latest == null ? 'no data' : `${Math.round(part.latest).toLocaleString('en-US')} ${units}` }));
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
  picker.appendChild(el('label', { class: 'ld-inst' }, logBox, ' log scale'));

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
