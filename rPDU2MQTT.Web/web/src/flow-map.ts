// Flow map: a card per node, with cables between them.
import { api, btn, el, formatFlow, svgEl } from './helpers.js';
import { KIND_COLOR, SOURCE_COLOR, sourceColor } from './charts.js';
import { polyline } from './ribbons.js';
import { hideNodeCard, moveNodeCard } from './flow-focus.js';
import { heldReading } from './flow-card.js';
import { attachMapView, pmDots, pmPath, pmWhole, type PmView } from './map-view.js';
import { PM_LOAD, pmCable, pmLayout, pmLoad, pmLoadTint, powerMap, type PmBox, type PmDirection, type PmEdge, type PmMap, type PmNode, type PmRating, type PmRegion, type PmStatus } from './power-map.js';

const PM_STATUS: Record<PmStatus, string> = { on: 'On', warn: 'Degraded', bad: 'Alarm', off: 'Off', none: 'No data' };
const PM_ICONS: Record<string, string> = {
  pdu: 'M13 3 6 13h5l-1 8 8-11h-6z',
  outlet: 'M9 3v5M15 3v5M6 8h12v4a6 6 0 0 1-12 0zM12 18v3',
  panel: 'M5 3h14v18H5zM12 3v18M8 8h1M8 12h1M8 16h1M15 8h1M15 12h1M15 16h1',
  breaker: 'M12 3v5M12 16v5M12 16 7 9M10 8h4M10 16h4',
  inverter: 'M3 5h18v14H3zM6 12c2-5 4-5 6 0s4 5 6 0',
  battery: 'M4 8h14v9H4zM18 11h2v3h-2M8 10v5M12 10v5',
  solar: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
  grid: 'M9 3h6l3 18M9 3 6 21M4 8h16M7 13h10M8 8l9 5M16 8l-9 5M7 13l11 8M17 13 6 21',
};

export type FlowMapDraw = {
  /// What Flow's filters left, and what they started from.
  nodes: any[]; links: any[];
  pool: { nodes: any[]; links: any[] };
  /// When this changes, the map is refitted.
  key: string;
  units: string; metric: string;
  live: boolean; animate: boolean;
  tag: string | null;
  banner: any;
  /// Path of the outlet states, and of the readings.
  devicesPath: string;
  readings: (again: () => void) => void;
  direction?: PmDirection;
  /// The most the map is enlarged to fill the pane.
  most?: number;
  /// Colour cables by their circuit's load.
  load?: boolean;
  onMenu: (e: any, n: PmNode) => void;
  onOut: () => void;
  onHover: (e: any, n: PmNode, rows: (readings: any[]) => any[]) => void;
};

export function makeFlowMap(menu: any, active: () => boolean, onStill: () => void) {
  const pair = (l: any) => l.source + '\n' + l.target;
  let now: FlowMapDraw | null = null, key = '';
  let devices: any[] = [], wiring: any[] = [], devicesAt = 0, devicesFrom = '';
  let map: PmMap = { nodes: [], edges: [] };
  let ratings = new Map<string, PmRating>(), foot: any = null;
  let drawn = '', find: any = null, root: any = null, stage: any = null, banners: any = null, zoom: any = null, dots: any = null;
  const inside = (r: PmRegion, b: PmBox) => b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h;
  let solar = new Set<string>();
  let boxes: ReturnType<typeof pmLayout>['box'] = new Map();
  let traced: string | null = null, sought = '', widest = 0;
  /// Cable room, so cards move only when a load outgrows it.
  const rooms = new Map<string, number>();
  /// Nodes and links already drawn, kept at zero.
  const seenNodes = new Map<string, any>(), seenLinks = new Map<string, any>();
  const parts = { node: new Map<string, any>(), edge: [] as any[] };

  const reading = (v: number | null) => {
    if (v == null) return 'no data';
    const places = /^(W|VA)$/.test(now!.units) ? 10 : 100;
    return formatFlow(Math.abs(v) >= 5 ? v : Math.round(v * places) / places, now!.units);
  };
  const feedsOf = (id: string) => map.edges.filter(e => e.to === id);
  const fedBy = (id: string) => map.edges.filter(e => e.from === id);
  const nameOf = (id: string) => map.nodes.find(n => n.id === id)?.label || id;

  const percent = (n: PmNode) => {
    const r = now!.load && ratings.get(n.id);
    return r && n.value != null && n.status !== 'none' ? `${Math.round(Math.abs(n.value) / r.amps * 100)}%` : '';
  };
  /// Under the name: what the cable's pill does not already say.
  const subOf = (n: PmNode): string => {
    const load = percent(n);
    if (load) return `${reading(n.value)} · ${load}`;
    if (n.series) return `${reading(n.value)} · ${n.series.length} in series`;
    if (n.value == null || n.status === 'none') return n.status === 'none' && n.note ? n.note : PM_STATUS.none;
    const feeds = feedsOf(n.id);
    if (n.kind !== 'outlet' || feeds.length !== 1 || feeds[0].outlet == null) return reading(n.value);
    const other = !now!.live ? null : heldReading(n.ids[0], now!.metric === 'energy_d' ? 'realpower' : 'energy_d');
    if (!other) return PM_STATUS[n.status];
    return formatFlow(Math.abs(other.value) >= 5 ? other.value : Math.round(other.value * 100) / 100, other.units) + (now!.metric === 'energy_d' ? ' now' : ' today');
  };
  const pillOf = (e: PmEdge) => `Outlet ${e.outlet} · ${e.status === 'off' ? 'off' : reading(e.value)}`;
  const put = (g: any, name: string, value: string) => { if (g.getAttribute(name) !== value) g.setAttribute(name, value); };
  const sizeCables = () => {
    const most = Math.max(1e-9, ...map.edges.map(e => e.value ?? 0));
    if (most > widest || most < widest / 2) widest = most;
    const wide = map.edges.map(e => pmCable(e.value, widest)), keys = map.edges.map(e => [e.from, e.to, e.outlet].join('\n'));
    const tight = wide.some((w, i) => w > (rooms.get(keys[i]) ?? 0));
    if (tight) wide.forEach((w, i) => rooms.set(keys[i], Math.max(rooms.get(keys[i]) ?? 0, Math.min(34, Math.max(4, w * 1.6)))));
    map.edges.forEach((e, i) => { e.room = rooms.get(keys[i]); });
    return tight;
  };
  const tintOf = (n: PmNode | undefined): string => !n ? KIND_COLOR.load
    : solar.has(n.id) ? SOURCE_COLOR.solar : sourceColor(n.kind, !fedBy(n.id).length) || KIND_COLOR[n.kind] || KIND_COLOR.load;
  /// Cable colour: its source, or the grid or battery it feeds.
  const cableTint = (e: PmEdge) => {
    if (now!.load) return pmLoadTint(pmLoad(map, e, ratings));
    const [from, to] = [e.from, e.to].map(id => map.nodes.find(n => n.id === id));
    return tintOf(to?.kind === 'grid' || to?.kind === 'battery' ? to : from);
  };
  /// The cable ends at the arrowhead.
  const shape = (p: any) => {
    const t = p.turns as number[][], [x, y] = t[t.length - 1], [a, b] = t[t.length - 2], leg = Math.hypot(x - a, y - b) || 1;
    const ux = (x - a) / leg, uy = (y - b) / leg, long = p.flowing ? Math.min(leg * 0.7, 5 + p.width * 0.4) : 0, half = p.width / 2 + 3;
    put(p.line, 'd', polyline([...t.slice(0, -1), [x - ux * long * 0.9, y - uy * long * 0.9]], 8 + p.width / 2));
    put(p.head, 'd', p.flowing ? `M${[[x, y], [x - ux * long - uy * half, y - uy * long + ux * half], [x - ux * long + uy * half, y - uy * long - ux * half]].map(q => q.map(v => v.toFixed(1)).join(',')).join('L')}Z` : '');
  };

  const trace = (ids: Set<string> | null) => {
    if (!stage) return;
    stage.classList[ids ? 'add' : 'remove']('pm-focus');
    parts.node.forEach((p, id) => p.g.classList[ids?.has(id) ? 'add' : 'remove']('on-path'));
    parts.edge.forEach((p, i) => {
      if (!p) return;
      const e = map.edges[i], on = ids?.has(e.from) && ids.has(e.to) ? 'add' : 'remove';
      [p.g, p.tag].forEach(g => g?.classList[on]('on-path'));
    });
  };
  const lineage = (id: string) => {
    const seen = new Set([id]);
    const go = (at: string, next: (x: string) => string[], mine: Set<string>) => next(at).forEach(x => { if (!mine.has(x)) { mine.add(x); seen.add(x); go(x, next, mine); } });
    go(id, x => feedsOf(x).map(e => e.from), new Set([id]));
    go(id, x => fedBy(x).map(e => e.to), new Set([id]));
    return seen;
  };
  const refocus = (): string[] => {
    const q = sought.trim().toLowerCase(), tag = now?.tag?.toLowerCase();
    const having = (test: (n: PmNode) => boolean) => map.nodes.filter(test).map(n => n.id);
    const hits = q ? having(n => [n.label, ...n.ids].some(t => t.toLowerCase().includes(q))) : [];
    trace(q ? new Set(hits) : traced && parts.node.has(traced) ? lineage(traced)
      : tag ? new Set(having(n => (n.node?.tags || []).some((t: string) => t.toLowerCase() === tag))) : null);
    return hits;
  };
  const reveal = (id: string) => { const b = boxes.get(id); if (b) zoom?.reveal(b.x + b.w / 2, b.y + b.h / 2); };

  const cardRows = (n: PmNode, readings: any[]): any[] => {
    const model = devices.find((d: any) => d.node === n.id)?.model;
    const row = (name: string, value: string) => el('div', { class: 'nh-row' }, el('span', { class: 'nh-name', text: name }), el('span', { class: 'nh-num', text: value }));
    const rows: any[] = [el('div', { class: 'nh-title', text: n.label })];
    rows.push(el('div', { class: 'nh-sub', text: [model || n.kind, n.ids.join(' · ')].join(' · ') }));
    if (n.description) rows.push(el('div', { class: 'nh-description', text: n.description }));
    rows.push(el('div', { class: 'nh-value' + (n.value == null ? ' nh-unknown' : ''), text: reading(n.value) }));
    const load = percent(n), limit = ratings.get(n.id);
    if (load) rows.push(row('Load', `${load} of ${limit!.amps} A`),
      ...([['Breaker', limit!.breaker], ['Wire', limit!.wire]] as [string, number | null][]).filter(([, a]) => a != null).map(([name, a]) => row(name, `${a} A`)));
    if (n.note) rows.push(el('div', { class: 'nh-warn', text: n.note }));
    if (n.ids.length === 1) rows.push(...readings);
    if (n.series) {
      rows.push(el('div', { class: 'nh-head', text: `${n.series.length} in series` }), ...n.series.map(id => row(nameOf(id), reading(map.nodes.find(x => x.id === id)?.value ?? null))));
      return rows;
    }
    const feeds = feedsOf(n.id).filter(e => !e.series);
    if (feeds.length) rows.push(el('div', { class: 'nh-head', text: 'Fed by' }),
      ...feeds.map(e => row(nameOf(e.from) + (e.outlet != null ? ` · outlet ${e.outlet}` : ''), e.status === 'off' ? 'off' : reading(e.value))));
    return rows;
  };

  const say = (g: any, text: string) => { if (g.textContent !== text) g.textContent = text; };

  /// Readings and states onto what is already drawn.
  const paint = () => {
    map.nodes.forEach(n => {
      const p = parts.node.get(n.id);
      if (!p) return;
      put(p.g, 'class', `pm-node is-${n.status}` + (p.g.classList.contains('on-path') ? ' on-path' : ''));
      put(p.g, 'style', `--pm-tint:${tintOf(n)}`);
      say(p.sub, subOf(n));
      put(p.g, 'aria-label', `${n.label}, ${[reading(n.value), percent(n)].filter(Boolean).join(', ')}, ${n.note || PM_STATUS[n.status]}`);
    });
    map.edges.forEach((e, i) => {
      const p = parts.edge[i];
      if (!p) return;
      // Links inside a series frame only show order.
      p.width = e.series ? 3 : pmCable(e.value, widest);
      p.flowing = !e.series && e.status !== 'off' && (e.value ?? 0) > 0;
      put(p.g, 'class', `pm-cable is-${e.status}` + (p.g.classList.contains('on-path') ? ' on-path' : ''));
      put(p.line, 'stroke-width', p.width.toFixed(1));
      put(p.g, 'style', `--pm-tint:${cableTint(e)}`);
      shape(p);
      if (!p.text) return;
      const text = pillOf(e), half = text.length * 3.35 + 9;
      say(p.text, text);
      put(p.pill, 'x', (p.x - half).toFixed(1));
      put(p.pill, 'width', (half * 2).toFixed(1));
    });
    dots?.wake();
  };
  const still = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const running = () => !!now?.animate && active() && !!root && !still();

  const legend = () => el('div', { class: 'pm-legend' },
    el('span', { class: 'pm-legend-item' }, el('span', { class: 'pm-key-cable' }), 'Width to scale'),
    ...(now!.load ? [...PM_LOAD.map(([, colour, name]) => [name, colour]).reverse(), ['No rating', 'var(--muted)']]
      : [['Solar', SOURCE_COLOR.solar], ['Grid import', SOURCE_COLOR.grid], ['Grid export', SOURCE_COLOR.gridExport], ['Battery', SOURCE_COLOR.battery]])
      .map(([name, colour]) => el('span', { class: 'pm-legend-item' }, el('span', { class: 'pm-key-tint', style: { background: colour } }), name)),
    ...(Object.keys(PM_STATUS) as PmStatus[]).map(s => el('span', { class: 'pm-legend-item' }, el('span', { class: `pm-key is-${s}` }), PM_STATUS[s])));

  /// The card nearest the middle, kept still over a redraw.
  const centre = (v: PmView, pane: any, has: (id: string) => boolean) => {
    const x = (pane.clientWidth / 2 - v.x) / v.z, y = (pane.clientHeight / 2 - v.y) / v.z;
    let best: string | null = null, least = Infinity;
    boxes.forEach((b, id) => {
      const far = Math.hypot(b.x + b.w / 2 - x, b.y + b.h / 2 - y);
      if (far < least && has(id)) { least = far; best = id; }
    });
    return best as string | null;
  };
  const redraw = () => {
    const pane = stage.children[0];
    const old = zoom?.chosen() ? { view: zoom.view() as PmView, boxes, near: centre(zoom.view(), pane, id => map.nodes.some(n => n.id === id)) } : null;
    hideNodeCard();
    zoom?.detach(); dots?.stop();
    zoom = null; dots = null;
    parts.node.clear(); parts.edge = [];
    pane.innerHTML = '';
    const at = pmLayout(map, pane.clientWidth || 0, pane.clientHeight || 0, now!.direction);
    boxes = at.box;
    solar = new Set(map.nodes.filter(n => at.regions.some(r => r.kind === 'solar' && inside(r, at.box.get(n.id)!))).map(n => n.id));
    const sheet = (cls: string) => svgEl('svg', { viewBox: `0 0 ${at.width} ${at.height}`, width: at.width, height: at.height, class: 'pm-svg ' + cls });
    const wires = sheet('pm-wires'), svg = sheet('pm-cards'), canvas = el('canvas', { class: 'pm-dots' });
    at.regions.forEach(r => {
      const g = svgEl('g', { class: 'pm-region', 'data-region': r.id, style: `--pm-tint:${r.kind === 'grid' ? 'var(--muted)' : KIND_COLOR[r.kind] || KIND_COLOR.load}` });
      g.append(svgEl('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: 12 }));
      if (r.title) {
        const title = svgEl('text', { class: 'pm-region-name', x: r.x + 14, y: r.y + 23 });
        title.textContent = r.title;
        g.append(title);
      }
      wires.appendChild(g);
    });
    map.edges.forEach((e, i) => {
      const r = at.routes[i];
      if (e.framed) { parts.edge.push(null); return; }
      const g = svgEl('g', { class: 'pm-cable', 'data-from': e.from, 'data-to': e.to });
      const line = svgEl('path', { class: 'pm-line' }), head = svgEl('path', { class: 'pm-head' });
      g.append(line, head);
      wires.appendChild(g);
      parts.edge.push({ g, line, head, turns: r.turns, x: r.x, path: pmPath(r.turns, 8 + (e.room ?? 0) / 2), width: 0, flowing: false });
    });
    map.edges.forEach((e, i) => {
      if (e.outlet == null) return;
      const p = parts.edge[i], r = at.routes[i];
      p.pill = svgEl('rect', { class: 'pm-pill', y: r.y - 9, height: 18, rx: 9 });
      p.text = svgEl('text', { class: 'pm-pill-text', x: r.x, y: r.y + 4, 'text-anchor': 'middle' });
      const g = svgEl('g', { class: 'pm-cable pm-tag' });
      g.append(p.pill, p.text);
      svg.appendChild(g);
      p.tag = g;
    });
    // Frames go beneath the cards in them.
    [...map.nodes.filter(n => n.series), ...map.nodes.filter(n => !n.series)].forEach(n => {
      const b = at.box.get(n.id)!, h = n.series ? 51 : b.h, cy = b.y + h / 2, tx = b.x + 54, top = b.y + (h - 34 - b.lines.length * 17) / 2;
      const g = svgEl('g', { class: 'pm-node', 'data-node': n.id, tabindex: 0, role: 'button' });
      g.append(
        svgEl('rect', { class: 'pm-card' + (n.series ? ' pm-frame' : ''), x: b.x, y: b.y, width: b.w, height: b.h, rx: 9 }),
        svgEl('rect', { class: 'pm-bar', x: b.x + 6, y: b.y + 6, width: 5, height: h - 12, rx: 2.5 }),
        svgEl('rect', { class: 'pm-ring', x: b.x + 17, y: cy - 15, width: 30, height: 30, rx: 8 }),
        svgEl('path', { class: 'pm-icon', d: PM_ICONS[n.kind] || PM_ICONS.outlet, transform: `translate(${b.x + 22.4} ${cy - 9.6}) scale(.8)` }));
      b.lines.forEach((t, i) => {
        const text = svgEl('text', { class: 'pm-name', x: tx, y: top + 20 + i * 17 });
        text.textContent = t;
        g.appendChild(text);
      });
      const sub = svgEl('text', { class: 'pm-sub', x: tx, y: top + 21 + b.lines.length * 17 });
      g.appendChild(sub);
      const current = () => map.nodes.find(x => x.id === n.id) || n;
      const openMenu = (e: any) => { e.preventDefault?.(); e.stopPropagation?.(); hideNodeCard(); now!.onMenu(e, current()); };
      g.addEventListener('mouseenter', (e: any) => { if (zoom?.busy()) return; const at = current(); now!.onHover(e, at, readings => cardRows(at, readings)); });
      g.addEventListener('mousemove', moveNodeCard);
      g.addEventListener('mouseleave', hideNodeCard);
      g.addEventListener('click', (e: any) => openMenu(e));
      g.addEventListener('contextmenu', (e: any) => openMenu(e));
      g.addEventListener('focus', () => { if (g.matches?.(':focus-visible')) reveal(n.id); });
      g.addEventListener('keydown', (e: any) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const r = g.getBoundingClientRect();
        openMenu({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() });
      });
      svg.appendChild(g);
      parts.node.set(n.id, { g, sub });
    });
    pane.append(wires, canvas, svg);

    const first = Math.min(...[...boxes.values()].map(b => b.y));
    const lead = Math.min(...[...boxes.values()].filter(b => b.y < first + 60).map(b => b.x));
    dots = pmDots(canvas, running, () => parts.edge.filter(p => p?.flowing && (!stage.classList.contains('pm-focus') || p.g.classList.contains('on-path'))), () => zoom.view());
    const show = (v: PmView) => {
      const t = `translate(${v.x.toFixed(2)}px,${v.y.toFixed(2)}px) scale(${v.z.toFixed(4)})`;
      wires.style.transform = t; svg.style.transform = t;
      if (zoom) dots.follow();
    };
    zoom = attachMapView(pane, at.width, at.height, (pane.clientWidth || 0) < 700 ? 0.6 : 0, lead, v => { if (menu.isOpen()) menu.close(); hideNodeCard(); show(v); }, onStill, now!.most);
    if (old) {
      const a = old.near && old.boxes.get(old.near), b = old.near && boxes.get(old.near), z = old.view.z;
      zoom.restore(a && b ? { z, x: old.view.x + (a.x - b.x) * z, y: old.view.y + (a.y - b.y) * z } : old.view);
    }
  };

  const build = (host: any) => {
    const pane = el('div', { class: 'pm-pane' });
    pane.addEventListener('click', () => { menu.close(); traced = null; refocus(); });
    pane.addEventListener('dblclick', () => now?.onOut());
    find = el('input', { type: 'text', class: 'pm-find', placeholder: 'Find…', 'aria-label': 'Find', value: sought });
    find.oninput = () => { sought = String(find.value || ''); const hits = refocus(); if (hits.length && sought) reveal(hits[0]); };
    const zb = (label: string, title: string, act: () => void) => { const b = btn(label); b.title = title; b.onclick = act; return b; };
    stage = el('div', { class: 'flow-stage' }, pane, menu.el, el('div', { class: 'flow-zoom pm-zoom' },
      zb('+', 'Zoom in', () => zoom?.zoomBy(1.4)), zb('−', 'Zoom out', () => zoom?.zoomBy(1 / 1.4)), zb('⤢', 'Fit to the page', () => zoom?.fit())));
    banners = el('div');
    foot = el('div');
    root = el('div', { class: 'flow-map' }, banners, stage, el('div', { class: 'pm-foot' }, foot, find));
    host.appendChild(root);
  };

  /// The graph, plus nodes that went quiet.
  const steady = (d: FlowMapDraw) => {
    const nodes = new Map<string, any>(d.nodes.map(n => [n.id, n])), links = new Map<string, any>(d.links.filter(l => !l.unaccounted).map(l => [pair(l), l]));
    const poolNodes = new Map<string, any>(d.pool.nodes.map(n => [n.id, n])), poolLinks = new Map<string, any>(d.pool.links.filter(l => !l.unaccounted).map(l => [pair(l), l]));
    seenNodes.forEach((n, id) => { if (!nodes.has(id) && (poolNodes.has(id) || id.includes('#'))) nodes.set(id, poolNodes.get(id) || { ...n, value: 0 }); });
    seenLinks.forEach((l, k) => { if (!links.has(k) && nodes.has(l.source) && nodes.has(l.target)) links.set(k, poolLinks.get(k) || { ...l, value: 0, known: true }); });
    nodes.forEach((n, id) => seenNodes.set(id, n));
    links.forEach((l, k) => seenLinks.set(k, l));
    return { nodes: [...nodes.values()], links: [...links.values()] };
  };

  const render = () => {
    const d = now;
    if (!d || !root) return;
    map = powerMap(steady(d), d.live ? devices : [], wiring, d.metric);
    const tight = sizeCables();
    const layout = JSON.stringify([d.direction, map.nodes.map(n => [n.id, n.label, n.kind]), map.edges.map(e => [e.from, e.to, e.outlet])]);
    if (layout !== drawn || tight) { redraw(); drawn = layout; }
    paint();
    refocus();
  };

  const loadDevices = async () => {
    const path = now!.devicesPath;
    if (path === devicesFrom && Date.now() - devicesAt < 5000) return;
    if (path !== devicesFrom) { devices = []; wiring = []; ratings = new Map(); }
    devicesAt = Date.now(); devicesFrom = path;
    const r = await api(path);
    if (!r.body?.ok || path !== devicesFrom) return;
    devices = r.body.devices || [];
    wiring = r.body.wiring || [];
    ratings = new Map((r.body.ratings || []).map((x: PmRating) => [x.node, x]));
    if (zoom?.busy() || menu.isOpen()) return;
    render();
  };

  const forget = () => { key = ''; };
  return {
    /// Whether the map is already in the page.
    holds: (host: any) => !!root && host.contains(root),
    draw: (host: any, d: FlowMapDraw) => {
      if (!root || !host.contains(root)) { drop(); build(host); }
      if (d.key !== key) {
        if (key.split('\n')[0] !== d.key.split('\n')[0]) traced = null;
        key = d.key;
        seenNodes.clear(); seenLinks.clear(); rooms.clear(); widest = 0;
      }
      if (d.load !== now?.load || !foot.children.length) { now = d; foot.innerHTML = ''; foot.appendChild(legend()); }
      now = d;
      banners.innerHTML = '';
      if (d.banner) banners.appendChild(d.banner);
      render();
      loadDevices();
      if (d.live) d.readings(paint);
      return map;
    },
    /// The next draw starts from what the filters leave.
    forget,
    drop: () => drop(),
    fit: () => zoom?.fit(),
    /// The scale a graph would be drawn at.
    scaleFor: (nodes: any[], links: any[], d: Pick<FlowMapDraw, 'metric' | 'direction'>): number => {
      const pane = stage?.children[0], w = pane?.clientWidth || 0, h = pane?.clientHeight || 0;
      if (!w || !h) return 1;
      const trial = powerMap({ nodes, links }, devices, wiring, d.metric), most = Math.max(1e-9, ...trial.edges.map(e => e.value ?? 0));
      trial.edges.forEach(e => { e.room = Math.min(34, Math.max(4, pmCable(e.value, most) * 1.6)); });
      const at = pmLayout(trial, w, h, d.direction);
      return pmWhole(at.width, at.height, w, h, 0, 0, Infinity).z;
    },
    chosen: () => !!zoom?.chosen(),
    scale: () => zoom ? zoom.view().z : 1,
    busy: () => !!zoom?.busy(),
    trace: (id: string) => { traced = traced === id ? null : id; sought = ''; if (find) find.value = ''; refocus(); },
    traced: () => traced,
    stage: () => stage,
  };

  function drop() {
    zoom?.detach(); dots?.stop();
    zoom = null; dots = null; drawn = '';
    boxes = new Map(); parts.node.clear(); parts.edge = [];
    root?.remove();
    root = null; stage = null; banners = null;
  }
}
