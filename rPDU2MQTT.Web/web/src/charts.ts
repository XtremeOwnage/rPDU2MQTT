// Day-by-day bar charts
import { el, formatNum, formatMeasure } from './helpers.js';

// Fixed source colours, the same in every view.
export const SOURCE_HUE = { solar: 46, grid: 2, gridExport: 140, battery: 212 };
export const SOURCE_COLOR = { solar: '#f2c230', grid: '#e5534b', gridExport: '#3fb950', battery: '#4f8cff' };

// The kinds worth a colour of their own
export const KIND_COLOR: Record<string, string> = {
  solar: SOURCE_COLOR.solar,
  battery: SOURCE_COLOR.battery,
  grid: SOURCE_COLOR.grid,
  load: '#b06fd0',
  outlet: '#7f8ea3',
  pdu: '#5c7fa3',
  panel: '#c98b3f',
  breaker: '#d9a55c',
  inverter: '#3fb0a8',
};
/// The fixed colour for a solar, grid or battery node
export const sourceColor = (kind: string | undefined, sink = false): string | null =>
  kind === 'solar' ? SOURCE_COLOR.solar : kind === 'battery' ? SOURCE_COLOR.battery
  : kind === 'grid' ? (sink ? SOURCE_COLOR.gridExport : SOURCE_COLOR.grid) : null;
export const sourceHue = (kind: string | undefined, sink = false): number | null =>
  kind === 'solar' ? SOURCE_HUE.solar : kind === 'battery' ? SOURCE_HUE.battery
  : kind === 'grid' ? (sink ? SOURCE_HUE.gridExport : SOURCE_HUE.grid) : null;
export const colorFor = (kind: string, i: number) =>
  KIND_COLOR[kind] || ['#4f8cff', '#46c46a', '#d08700', '#b06fd0', '#3fb0a8', '#c05c5c'][i % 6];

/// One drawable series
export type Line = { label: string; color: string; values: (number | null)[] };

export const SVG = 'http://www.w3.org/2000/svg';
export const svgTag = (tag: string, attrs: Record<string, any>) => {
  const e = document.createElementNS(SVG, tag);
  Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, String(v)));
  return e;
};

/// The hover card.
export let card: any = null;
export function hoverCard(): any {
  if (!card) {
    card = el('div', { class: 'node-card trend-card' });
    document.body.appendChild(card);
  }
  return card;
}
export function hideCard() { if (card) card.classList.remove('show'); }

// A day-by-day bar chart.
export function niceStep(raw: number) {
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  return ([1, 2, 2.5, 5, 10].find(m => m * mag >= raw - 1e-12) ?? 10) * mag;
}

/// Logarithmic axis, linear below its lowest decade so zero and negative values can be drawn.
export function logAxis(values: number[]): { at: (v: number) => number; top: number; bottom: number; ticks: number[] } | null {
  const sizes = values.map(Math.abs).filter(v => v > 0 && Number.isFinite(v));
  if (!sizes.length) return null;
  const power = (v: number) => Math.floor(Math.log10(v) + 1e-9);
  // At most five decades, and no finer than an axis label can show.
  const low = Math.max(power(Math.min(...sizes)), power(Math.max(...sizes)) - 4, -3);
  const floor = Math.pow(10, low);
  const at = (v: number) => {
    const size = Math.abs(v) / floor;
    return Math.sign(v) * (size <= 1 ? size : 1 + Math.log10(size));
  };
  const reach = (peak: number) => {
    if (peak <= 0) return [];
    const marks: number[] = [];
    for (let e = low; ; e++)
      for (const m of [1, 2, 5]) {
        marks.push(Number(`${m}e${e}`));
        if (marks[marks.length - 1] >= peak) return marks;
      }
  };
  const up = reach(Math.max(...values)), down = reach(-Math.min(...values)).map(v => -v);
  const decade = (v: number) => /^-?1e/.test(v.toExponential());
  const marks = [...up, ...down];
  return {
    at, top: up[up.length - 1] ?? 0, bottom: down[down.length - 1] ?? 0,
    // In label priority order.
    ticks: [0, ...marks.filter(decade), ...marks.filter(v => !decade(v))],
  };
}

/// A donut with its total in the middle and a legend of amounts and shares.
export function pieChart(opts: { slices: { label: string; color: string; value: number }[]; units: string; size?: number }): any {
  const size = opts.size || 180, r = size / 2 - 2, hole = r * 0.6, c = size / 2;
  const total = opts.slices.reduce((a, s) => a + s.value, 0);
  const text = (v: number) => formatMeasure(Number(v.toFixed(1)), opts.units);
  const share = (v: number) => `${formatNum(Number((v / total * 100).toFixed(1)))}%`;
  const svg = svgTag('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: 'trend-pie-svg' });
  const pt = (rad: number, turn: number) => `${(c + rad * Math.sin(turn * 2 * Math.PI)).toFixed(2)},${(c - rad * Math.cos(turn * 2 * Math.PI)).toFixed(2)}`;
  let from = 0;
  opts.slices.forEach(s => {
    // A full circle has no arc of its own.
    const to = from + Math.min(s.value / total, 0.99999);
    const wide = to - from > 0.5 ? 1 : 0;
    const path = svgTag('path', {
      d: `M${pt(r, from)} A${r},${r} 0 ${wide} 1 ${pt(r, to)} L${pt(hole, to)} A${hole},${hole} 0 ${wide} 0 ${pt(hole, from)} Z`,
      fill: s.color, stroke: 'var(--bg)', 'stroke-width': 2, class: 'trend-slice',
    });
    const title = svgTag('title', {});
    title.textContent = `${s.label}: ${text(s.value)} (${share(s.value)})`;
    path.appendChild(title);
    svg.appendChild(path);
    from = to;
  });
  const mid = svgTag('text', { x: c, y: c + 5, 'text-anchor': 'middle', fill: 'var(--fg)', 'font-size': 16, 'font-weight': 650 });
  mid.textContent = text(total);
  svg.appendChild(mid);
  return el('div', { class: 'trend-pie-row' }, svg, el('div', { class: 'trend-pie-legend' }, ...opts.slices.map(s =>
    el('div', {}, el('span', { class: 'trend-swatch', style: { background: s.color } }), el('span', { text: s.label }),
      el('b', { text: share(s.value) }), el('span', { class: 'desc', text: text(s.value) })))));
}

/// The ticks that fit `gap` pixels apart, earlier ones first.
export function spaced(ticks: number[], y: (v: number) => number, gap = 14): number[] {
  const kept: number[] = [];
  ticks.forEach(t => { if (kept.every(k => Math.abs(y(k) - y(t)) >= gap)) kept.push(t); });
  return kept;
}

export function barChart(opts: {
  days: string[]; lines: Line[]; units: string; stacked: boolean; max?: number; pct?: boolean;
  partial?: string | null;
  /// Fit the chart into this many pixels instead of letting it grow at 26px a bar.
  fitTo?: number;
  /// Chart height in px.
  height?: number;
  /// A second series drawn as a line over the bars, on the same axis.
  overlay?: Line;
  /// Bars, lines or filled areas.
  kind?: 'bar' | 'line' | 'area';
  /// A dashed reference line at this value.
  ref?: number;
  /// Logarithmic value axis. Series are drawn from zero, not stacked.
  log?: boolean;
}): { svg: any; gaps: number } {
  const { days, lines, units } = opts;
  const kind = opts.kind || 'bar';
  const stacked = opts.stacked && kind !== 'line' && !opts.log;
  const has = (d: number) => lines.some(l => l.values[d] != null);
  const dayTotal = (d: number) => lines.reduce((s, l) => s + (l.values[d] ?? 0), 0);

  // Charge and export are negative quantities
  const posOf = (d: number) => lines.reduce((s, l) => s + Math.max(0, l.values[d] ?? 0), 0);
  const negOf = (d: number) => lines.reduce((s, l) => s + Math.min(0, l.values[d] ?? 0), 0);
  const overlay = opts.overlay;
  const overlaid = overlay ? overlay.values.filter((v): v is number => v != null) : [];
  const peak = opts.max ?? Math.max(
    stacked ? Math.max(...days.map((_, d) => (has(d) ? posOf(d) : 0)), 0)
      : Math.max(...lines.flatMap(l => l.values.map(v => v ?? 0)), 0),
    ...overlaid, 0);
  const trough = Math.min(
    stacked ? Math.min(...days.map((_, d) => (has(d) ? negOf(d) : 0)), 0)
      : Math.min(...lines.flatMap(l => l.values.map(v => v ?? 0)), 0),
    ...overlaid, 0);
  const step = niceStep(((peak - trough) || 1) / 5);
  const log = opts.log
    ? logAxis([...lines.flatMap(l => l.values.filter((v): v is number => v != null)), ...overlaid]) : null;
  const top = log ? log.top : Math.ceil(peak / step - 1e-9) * step;
  const bottom = log ? log.bottom : Math.floor(trough / step + 1e-9) * step;
  const at = log ? log.at : (v: number) => v;
  const span = (at(top) - at(bottom)) || step;

  // Fitted charts take the whole pane
  const W = opts.fitTo && opts.fitTo > 0 ? Math.max(280, opts.fitTo) : Math.max(720, days.length * 26);
  const H = opts.height && opts.height > 0 ? opts.height : 240;
  const padL = 56, padB = 40, padT = 12, padR = 8;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const slot = plotW / days.length;
  const x = (d: number) => padL + slot * d;
  const barW = Math.min(Math.max(3, slot * 0.72), 48);
  const y = (v: number) => padT + plotH - ((at(v) - at(bottom)) / span) * plotH;
  const zeroY = y(0);
  // A day key is charted without its year
  const tickText = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) ? day.slice(5) : day;
  // As many axis labels as fit the width, at most 12.
  const labelPx = Math.max(1, ...days.map(dd => tickText(dd).length)) * 6.5 + 12;
  const every = Math.ceil(days.length / Math.max(2, Math.min(12, Math.floor(plotW / labelPx))));

  const svg = svgTag('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'trend-chart' });

  const places = step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step) - 1e-9));
  const ticks: number[] = [];
  if (log) ticks.push(...spaced(log.ticks, y));
  else for (let v = bottom; v <= top + step / 2; v += step) ticks.push(Number(v.toFixed(places)) || 0);
  for (const v of ticks) {
    const yy = y(v);
    svg.appendChild(svgTag('line', { x1: padL, y1: yy, x2: W - padR, y2: yy, stroke: 'var(--line)', 'stroke-width': 1 }));
    const t = svgTag('text', { x: padL - 6, y: yy + 4, 'text-anchor': 'end', fill: 'var(--muted)', 'font-size': 11 });
    t.textContent = formatNum(v) + (opts.pct ? '%' : '');
    svg.appendChild(t);
  }

  let gaps = 0;
  days.forEach((day, d) => {
    if (!has(d)) {
      gaps++;
      const g = svgTag('rect', {
        x: x(d) + (slot - barW) / 2, y: padT, width: barW, height: plotH,
        fill: 'var(--line)', opacity: 0.25, class: 'trend-gap',
      });
      const title = document.createElementNS(SVG, 'title');
      title.textContent = `${day} — no reading from the history backend`;
      g.appendChild(title);
      svg.appendChild(g);
    } else if (kind === 'bar') {
      // The period still in progress is drawn faded
      const partial = day === opts.partial;
      const paint = (attrs: Record<string, any>) => {
        const r = svgTag('rect', partial ? { ...attrs, opacity: 0.55 } : attrs);
        if (partial) {
          const t = document.createElementNS(SVG, 'title');
          t.textContent = `${day} — still in progress, not a full day`;
          r.appendChild(t);
        }
        svg.appendChild(r);
      };
      if (stacked) {
        // Each sign stacks away from zero on its own side.
        let up = 0, down = 0;
        lines.forEach(l => {
          const v = l.values[d];
          if (v == null || v === 0) return;
          const from = v > 0 ? up : down;
          const to = from + v;
          paint({
            x: x(d) + (slot - barW) / 2, y: Math.min(y(from), y(to)), width: barW,
            height: Math.max(1, Math.abs(y(to) - y(from))), fill: l.color,
          });
          if (v > 0) up = to; else down = to;
        });
      } else {
        const each = barW / lines.length;
        lines.forEach((l, i) => {
          const v = l.values[d];
          if (v == null || v === 0) return;
          paint({
            x: x(d) + (slot - barW) / 2 + each * i, y: Math.min(zeroY, y(v)),
            width: Math.max(1, each - 1), height: Math.max(1, Math.abs(y(v) - zeroY)), fill: l.color,
          });
        });
      }
    }

    if (d % every === 0) {
      const t = svgTag('text', { x: x(d) + slot / 2, y: H - padB + 16, 'text-anchor': 'middle', fill: 'var(--muted)', 'font-size': 11 });
      t.textContent = tickText(day);
      svg.appendChild(t);
    }
  });

  if (kind !== 'bar') {
    const up = days.map(() => 0), down = days.map(() => 0);
    const cx = (d: number) => (x(d) + slot / 2).toFixed(1);
    lines.forEach(l => {
      const base: number[] = [], top: number[] = [];
      // A series with no positive reading stacks below the line, zeros included
      const below = !l.values.some(v => v != null && v > 0) && l.values.some(v => v != null && v < 0);
      days.forEach((_, d) => {
        const v = l.values[d];
        if (v == null) { base.push(NaN); top.push(NaN); return; }
        const down_ = below || v < 0;
        const from = stacked ? (down_ ? down[d] : up[d]) : 0;
        base.push(from); top.push(from + v);
        if (stacked) { if (down_) down[d] = from + v; else up[d] = from + v; }
      });
      let run: number[] = [];
      const flush = () => {
        if (run.length === 1)
          svg.appendChild(svgTag('circle', { cx: cx(run[0]), cy: y(top[run[0]]).toFixed(1), r: 2.5, fill: l.color, class: kind === 'area' ? 'trend-area' : 'trend-line' }));
        else if (run.length > 1 && kind === 'area') {
          const pts = run.map(d => `${cx(d)},${y(top[d]).toFixed(1)}`)
            .concat([...run].reverse().map(d => `${cx(d)},${y(base[d]).toFixed(1)}`));
          svg.appendChild(svgTag('polygon', { points: pts.join(' '), fill: l.color, 'fill-opacity': stacked ? 0.85 : 0.35, stroke: l.color, 'stroke-width': 1, class: 'trend-area' }));
        } else if (run.length > 1)
          svg.appendChild(svgTag('polyline', { points: run.map(d => `${cx(d)},${y(top[d]).toFixed(1)}`).join(' '), fill: 'none', stroke: l.color, 'stroke-width': 2, class: 'trend-line' }));
        run = [];
      };
      days.forEach((_, d) => { if (Number.isNaN(top[d])) flush(); else run.push(d); });
      flush();
    });
  }

  if (overlay) {
    let run: string[] = [];
    const flush = () => {
      if (run.length > 1)
        svg.appendChild(svgTag('polyline', { points: run.join(' '), fill: 'none', stroke: overlay.color, 'stroke-width': 2, class: 'trend-overlay' }));
      else if (run.length === 1) {
        const [cx, cy] = run[0].split(',');
        svg.appendChild(svgTag('circle', { cx, cy, r: 2, fill: overlay.color, class: 'trend-overlay' }));
      }
      run = [];
    };
    days.forEach((_, d) => {
      const v = overlay.values[d];
      if (v == null) flush();
      else run.push(`${(x(d) + slot / 2).toFixed(1)},${y(v).toFixed(1)}`);
    });
    flush();
  }

  // Zero line.
  svg.appendChild(svgTag('line', { x1: padL, y1: zeroY, x2: W - padR, y2: zeroY, stroke: 'var(--muted)', 'stroke-width': 1 }));
  if (opts.ref != null && opts.ref >= bottom && opts.ref <= top)
    svg.appendChild(svgTag('line', { x1: padL, y1: y(opts.ref), x2: W - padR, y2: y(opts.ref), stroke: 'var(--muted)', 'stroke-width': 1, 'stroke-dasharray': '4 4', class: 'trend-ref' }));

  // A full-height hit area per day, over the bars.
  days.forEach((day, d) => {
    const hit = svgTag('rect', {
      x: x(d), y: padT, width: slot, height: plotH, fill: 'transparent', class: 'trend-hit', 'data-day': day,
    });
    const show = (ev: any) => {
      const c = hoverCard();
      c.innerHTML = '';
      c.appendChild(el('div', { class: 'nh-title', text: day + (day === opts.partial ? ' · so far' : '') }));
      if (day === opts.partial)
        c.appendChild(el('div', { class: 'desc', style: { margin: '0 0 2px' }, text: 'still in progress — not a full day' }));
      if (!has(d)) {
        c.appendChild(el('div', { class: 'nh-warn', text: 'no reading from the history backend' }));
      } else {
        lines.forEach(l => {
          const v = l.values[d];
          c.appendChild(el('div', { class: 'nh-row' },
            el('span', { class: 'nh-name' },
              el('span', { class: 'trend-swatch', style: { background: l.color } }),
              l.label),
            el('span', { class: 'nh-num', text: v == null ? '—' : opts.pct ? `${formatNum(Number(v.toFixed(2)))}%` : formatMeasure(Number(v.toFixed(2)), units) })));
        });
        if (stacked && lines.length > 1)
          c.appendChild(el('div', { class: 'nh-row nh-total' },
            el('span', { class: 'nh-name', text: 'Total' }),
            el('span', { class: 'nh-num', text: formatMeasure(Number(dayTotal(d).toFixed(2)), units) })));
      }
      if (overlay) {
        const v = overlay.values[d];
        c.appendChild(el('div', { class: 'nh-row' },
          el('span', { class: 'nh-name' },
            el('span', { class: 'trend-swatch', style: { background: overlay.color } }),
            `${overlay.label} (overlay)`),
          el('span', { class: 'nh-num', text: v == null ? '—' : formatMeasure(Number(v.toFixed(2)), units) })));
      }
      c.classList.add('show');
      const px = (ev && ev.clientX) || 0, py = (ev && ev.clientY) || 0;
      c.style.left = Math.max(8, px + 14) + 'px';
      c.style.top = Math.max(8, py + 14) + 'px';
    };
    hit.addEventListener('mouseenter', show);
    hit.addEventListener('mousemove', show);
    hit.addEventListener('mouseleave', hideCard);
    svg.appendChild(hit);
  });

  return { svg, gaps };
}

// Gradient ids have to be unique in a document
let sparkSeq = 0;

/// A tile's trend
export function sparkline(opts: {
  values: (number | null)[]; color: string; units: string; width?: number; height?: number;
  at?: (i: number) => string;      // what to call point i when someone hovers it
  grid?: boolean;
  fromZero?: boolean;
  /// Logarithmic value axis.
  log?: boolean;
  /// Several lines on one scale, drawn instead of `values`.
  lines?: Line[];
}): any {
  const { units } = opts;
  const lines: Line[] = opts.lines?.length ? opts.lines : [{ label: '', color: opts.color, values: opts.values }];
  const { values } = lines[0];
  const w = opts.width ?? 132, h = opts.height ?? 40;
  const pad = 3;                                   // room for the 2px stroke and the hover dot's ring
  // With a grid, the scale needs room down the left and the times need room along the bottom.
  const padL = opts.grid ? 56 : pad, padB = opts.grid ? 16 : pad;

  const known = lines.flatMap(l => l.values).filter((v): v is number => v != null && Number.isFinite(v));
  if (known.length < 2) {
    const empty = el('div', { class: 'spark spark-empty', text: known.length ? '—' : '' });
    empty.title = known.length ? 'Only one reading in this window' : 'No readings stored for this window';
    return empty;
  }

  const log = opts.log ? logAxis(known) : null;
  const lo = log ? log.bottom : opts.fromZero === false ? Math.min(...known) : Math.min(...known, 0);
  const hi = log ? log.top : Math.max(...known);
  const scaled = log ? log.at : (v: number) => v;
  const span = scaled(hi) - scaled(lo) || 1;
  const x = (i: number) => padL + (values.length === 1 ? 0 : (i * (w - padL - pad)) / (values.length - 1));
  const y = (v: number) => h - padB - ((scaled(v) - scaled(lo)) / span) * (h - padB - pad);

  const svg = svgTag('svg', {
    viewBox: `0 0 ${w} ${h}`, width: w, height: h, class: 'spark' + (opts.grid ? ' spark-gridded' : ''),
    // Stretching would distort the grid labels.
    preserveAspectRatio: opts.grid ? 'xMidYMid meet' : 'none', role: 'img',
    'aria-label': `Trend: ${formatNum(known[0])} to ${formatNum(known[known.length - 1])} ${units}`,
  });

  // A light grid, drawn first so it sits behind the line
  if (opts.grid) {
    const ticks = log ? spaced(log.ticks, y).sort((a, b) => a - b) : [0, 1, 2, 3, 4].map(i => lo + (span / 4) * i);
    ticks.forEach((v, i) => {
      const yy = y(v);
      svg.appendChild(svgTag('line', { x1: padL, y1: yy, x2: w - pad, y2: yy, class: 'spark-grid' }));
      const label = svgTag('text', { x: padL - 6, y: yy + 3, 'text-anchor': 'end', class: 'spark-axis' });
      // Units on the top line only
      label.textContent = formatNum(log ? v : Number(v.toFixed(hi < 10 ? 2 : 0))) + (i === ticks.length - 1 && units ? ' ' + units : '');
      svg.appendChild(label);
    });
    const steps = 4;
    for (let i = 1; i < steps && opts.at; i++) {
      const idx = Math.round(((values.length - 1) * i) / steps), xx = x(idx);
      svg.appendChild(svgTag('line', { x1: xx, y1: pad, x2: xx, y2: h - padB, class: 'spark-grid' }));
      const when = svgTag('text', { x: xx, y: h - 4, 'text-anchor': 'middle', class: 'spark-axis' });
      when.textContent = opts.at(idx);
      svg.appendChild(when);
    }
  }

  // Baseline.
  svg.appendChild(svgTag('line', {
    x1: pad, y1: (h - pad).toFixed(1), x2: w - pad, y2: (h - pad).toFixed(1),
    stroke: 'var(--line)', 'stroke-width': 1, 'stroke-opacity': '0.7',
  }));

  lines.forEach(l => drawLine(l));
  function drawLine({ values, color }: Line) {
    const fillId = 'sparkfill-' + (++sparkSeq);
    if (lines.length === 1) {
      const defs = svgTag('defs', {});
      const grad = svgTag('linearGradient', { id: fillId, x1: '0', y1: '0', x2: '0', y2: '1' });
      grad.appendChild(svgTag('stop', { offset: '0', 'stop-color': color, 'stop-opacity': '0.38' }));
      grad.appendChild(svgTag('stop', { offset: '1', 'stop-color': color, 'stop-opacity': '0.02' }));
      defs.appendChild(grad);
      svg.appendChild(defs);
    }

    // Runs of consecutive readings.
    const runs: { i: number; v: number }[][] = [];
    let run: { i: number; v: number }[] = [];
    values.forEach((v, i) => {
      if (v == null || !Number.isFinite(v)) { if (run.length) runs.push(run); run = []; return; }
      run.push({ i, v: v as number });
    });
    if (run.length) runs.push(run);

    for (const r of runs) {
      if (r.length === 1) {
        // A lone reading between gaps is a dot
        svg.appendChild(svgTag('circle', { cx: x(r[0].i), cy: y(r[0].v), r: 1.6, fill: color, class: 'spark-dot' }));
        continue;
      }
      const line = r.map(p => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' L');
      if (lines.length === 1)
        svg.appendChild(svgTag('path', {
          d: `M${line} L${x(r[r.length - 1].i).toFixed(1)},${h - pad} L${x(r[0].i).toFixed(1)},${h - pad} Z`,
          fill: `url(#${fillId})`, stroke: 'none',
        }));
      svg.appendChild(svgTag('path', {
        d: `M${line}`, fill: 'none', stroke: color, 'stroke-width': '2',
        'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'spark-line',
      }));
    }

    // The latest reading, marked
    if (!runs.length) return;
    const latest = runs[runs.length - 1][runs[runs.length - 1].length - 1];
    svg.appendChild(svgTag('circle', {
      cx: x(latest.i), cy: y(latest.v), r: 2.4, fill: color, stroke: 'var(--panel2)', 'stroke-width': '1.5',
    }));
  }

  // Where the pointer is, drawn on the chart
  const cross = svgTag('line', { class: 'spark-cross', x1: 0, x2: 0, y1: pad, y2: h - padB, visibility: 'hidden' });
  const cursors = lines.map(l => svgTag('circle', { class: 'spark-cursor', cx: 0, cy: 0, r: 3, fill: l.color, visibility: 'hidden' }));
  svg.appendChild(cross);
  cursors.forEach(c => svg.appendChild(c));

  // The hover layer.
  const hit = svgTag('rect', { x: 0, y: 0, width: w, height: h, fill: 'transparent', class: 'spark-hit' });
  svg.appendChild(hit);
  hit.addEventListener('mousemove', (ev: any) => {
    const box = svg.getBoundingClientRect?.() ?? { left: 0, width: w };
    const scale = box.width ? box.width / w : 1;
    const px = (ev.clientX - box.left) / scale;
    const frac = (px - padL) / Math.max(1, w - padL - pad);
    const i = Math.max(0, Math.min(values.length - 1, Math.round(frac * (values.length - 1))));
    const c = hoverCard();
    c.innerHTML = '';
    c.appendChild(el('div', { class: 'nc-title', text: opts.at ? opts.at(i) : `Point ${i + 1}` }));
    lines.forEach(l => c.appendChild(el('div', {},
      l.label ? el('span', { class: 'trend-swatch', style: { background: l.color } }) : '',
      `${l.label ? l.label + ': ' : ''}${l.values[i] == null ? 'no reading' : formatMeasure(l.values[i]!, units)}`)));
    c.classList.add('show');
    c.style.left = `${ev.clientX + 12}px`;
    c.style.top = `${ev.clientY + 12}px`;

    const at = x(i);
    cross.setAttribute('x1', String(at));
    cross.setAttribute('x2', String(at));
    cross.setAttribute('visibility', 'visible');
    lines.forEach((l, n) => {
      const v = l.values[i], cursor = cursors[n];
      if (v == null) { cursor.setAttribute('visibility', 'hidden'); return; }
      cursor.setAttribute('cx', String(at));
      cursor.setAttribute('cy', String(y(v)));
      cursor.setAttribute('visibility', 'visible');
    });
  });
  hit.addEventListener('mouseleave', () => {
    hideCard();
    cross.setAttribute('visibility', 'hidden');
    cursors.forEach(c => c.setAttribute('visibility', 'hidden'));
  });

  return svg;
}

/// A ranking
export function rankChart(opts: {
  items: { label: string; value: number; color: string; note?: string }[];
  units: string;
  /// Draw a ring of each item's share of the total beside the bars.
  share?: boolean;
  fitTo?: number;
  fold?: number;
}): { svg: any; gaps: number } {
  const sorted = opts.items.filter(i => i.value > 0).sort((a, b) => b.value - a.value);
  const items = opts.fold && sorted.length > opts.fold + 1
    ? [...sorted.slice(0, opts.fold), {
      label: `${sorted.length - opts.fold} more`, color: 'var(--faint)',
      value: sorted.slice(opts.fold).reduce((s, i) => s + i.value, 0),
    } as typeof sorted[number]]
    : sorted;
  const total = items.reduce((s, i) => s + i.value, 0);
  const W = opts.fitTo && opts.fitTo > 0 ? Math.max(280, opts.fitTo) : 720;
  const rowH = 22, padT = 8;
  const ring = opts.share && total > 0 ? 180 : 0;
  // Too narrow for the ring beside the bars
  const narrow = W < 560;
  const rowsTop = narrow ? ring : 0;
  const H = narrow ? ring + padT * 2 + items.length * rowH : Math.max(ring, padT * 2 + items.length * rowH);
  const svg = svgTag('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'trend-chart trend-rank' });
  const pct = (v: number) => `${(v / total * 100).toFixed(1)}%`;
  const titled = (node: any, text: string) => {
    const t = document.createElementNS(SVG, 'title');
    t.textContent = text;
    node.appendChild(t);
    return node;
  };
  const describe = (it: typeof items[number]) =>
    `${it.label}: ${formatMeasure(Number(it.value.toFixed(2)), opts.units)}${opts.share ? ` · ${pct(it.value)}` : ''}${it.note ? ` · ${it.note}` : ''}`;

  if (ring) {
    const cx = narrow ? W / 2 : ring / 2, cy = narrow ? ring / 2 : H / 2, r = 70, inner = 42;
    const at = (rad: number, a: number) => `${(cx + rad * Math.cos(a)).toFixed(2)},${(cy + rad * Math.sin(a)).toFixed(2)}`;
    let angle = -Math.PI / 2;
    items.forEach(it => {
      const frac = it.value / total;
      // A whole ring cannot be drawn as one arc, so it is two circles instead.
      if (frac >= 0.9999) {
        svg.appendChild(titled(svgTag('circle', { cx, cy, r: (r + inner) / 2, fill: 'none', stroke: it.color, 'stroke-width': r - inner, class: 'trend-slice' }), describe(it)));
        return;
      }
      const end = angle + frac * 2 * Math.PI;
      const large = frac > 0.5 ? 1 : 0;
      const d = `M ${at(r, angle)} A ${r} ${r} 0 ${large} 1 ${at(r, end)} L ${at(inner, end)} A ${inner} ${inner} 0 ${large} 0 ${at(inner, angle)} Z`;
      svg.appendChild(titled(svgTag('path', { d, fill: it.color, class: 'trend-slice' }), describe(it)));
      angle = end;
    });
  }

  const valueText = (it: typeof items[number]) =>
    `${formatMeasure(Number(it.value.toFixed(2)), opts.units)}${opts.share ? ` · ${pct(it.value)}` : ''}${it.note ? ` · ${it.note}` : ''}`;
  const nameW = narrow ? Math.round(W * 0.3) : 160;
  const maxChars = narrow ? Math.max(6, Math.floor((nameW - 8) / 6.5)) : 24;
  const x0 = (narrow ? 0 : ring) + nameW;
  const valueW = Math.min(190, Math.max(0, ...items.map(it => valueText(it).length)) * 6 + 8);
  const barMax = Math.max(24, W - x0 - valueW - 8);
  const top = items.length ? items[0].value : 1;
  items.forEach((it, i) => {
    const yy = rowsTop + padT + i * rowH;
    const name = svgTag('text', { x: x0 - 8, y: yy + 15, 'text-anchor': 'end', fill: 'var(--fg)', 'font-size': 12 });
    name.textContent = it.label.length > maxChars ? it.label.slice(0, maxChars - 1) + '…' : it.label;
    svg.appendChild(name);
    const w = Math.max(1, Math.min(1, it.value / top) * barMax);
    svg.appendChild(titled(svgTag('rect', { x: x0, y: yy + 4, width: w, height: rowH - 8, fill: it.color, class: 'trend-rank-bar' }), describe(it)));
    const value = svgTag('text', { x: x0 + w + 6, y: yy + 15, fill: 'var(--muted)', 'font-size': 11 });
    value.textContent = valueText(it);
    svg.appendChild(value);
  });
  return { svg, gaps: 0 };
}
