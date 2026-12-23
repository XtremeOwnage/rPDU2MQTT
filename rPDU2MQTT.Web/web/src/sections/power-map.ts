// The Power Map page: PDUs, their outlets and what each one feeds, live.
import { activate, api, btn, el, formatMeasure, instanceSelector, navLink, svgEl, withInstance } from '../helpers.js';
import { liveWhileActive, realtimeLive } from '../realtime.js';
import { state } from '../state.js';
import { hideHiddenNodes } from '../flow-view.js';
import { hideNodeCard, moveNodeCard, showNodeCard, updateNodeCard } from '../flow-focus.js';
import { heldReading, readingRows, refreshReadings } from '../flow-card.js';
import { makeMenu } from '../context-menu.js';
import { openHistorySheet } from '../history-sheet.js';
import { editNodeOnNextOpen } from './nodes.js';
import { attachMapView, pmDots, pmPath, type PmView } from '../map-view.js';
import { pmLayout, powerMap, type PmEdge, type PmMap, type PmNode, type PmScope, type PmStatus } from '../power-map.js';

const PM_STATUS: Record<PmStatus, string> = { on: 'On', warn: 'Degraded', bad: 'Alarm', off: 'Off', none: 'No data' };
const PM_KINDS: Record<string, string> = { pdu: 'PDU', panel: 'Panel', breaker: 'Breaker', inverter: 'Inverter', battery: 'Battery', solar: 'Solar', grid: 'Grid' };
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
const pmPref = (key: string, fallback: string) => { try { return localStorage.getItem('rpdu-power-map-' + key) ?? fallback; } catch { return fallback; } };
const pmKeep = (key: string, value: string) => { try { localStorage.setItem('rpdu-power-map-' + key, value); } catch { /* this session only */ } };

export function addPowerMapSection(nav: any, sections: any) {
  const link = navLink(nav, 'Power Map', '⎇');
  const sec = el('div', { class: 'section' }); sections.appendChild(sec);

  const scopeSel = el('select', { title: 'What the map covers' }) as HTMLSelectElement;
  ([['devices', 'PDUs and devices'], ['supply', 'With supply'], ['all', 'Everything']] as [PmScope, string][])
    .forEach(([v, t]) => scopeSel.appendChild(el('option', { value: v, text: t })));
  scopeSel.value = pmPref('scope', 'devices');
  if (!scopeSel.value) scopeSel.value = 'devices';
  const find = el('input', { type: 'text', placeholder: 'Find…', 'aria-label': 'Find' });
  const toggle = (label: string, key: string, onChange: () => void) => {
    const box = el('input', { type: 'checkbox' }) as HTMLInputElement;
    box.checked = pmPref(key, '1') !== '0';
    box.onchange = () => { pmKeep(key, box.checked ? '1' : '0'); onChange(); };
    return { box, wrap: el('label', {}, box, label) };
  };
  const hideIdle = toggle('Hide idle', 'hide-idle', () => { kept.clear(); render(); });
  const animate = toggle('Animate', 'animate', () => render());
  const instSel = instanceSelector(() => { kept.clear(); syncLive(); load(); });
  const count = el('span', { class: 'ld-count' });
  sec.appendChild(el('div', { class: 'flow-head' }, el('h2', { text: 'Power Map' }),
    el('div', { class: 'ld-toolbar' }, scopeSel, find, hideIdle.wrap, animate.wrap, instSel.wrap, count)));
  const wrap = el('div'); sec.appendChild(wrap);

  let graph: any = null, devices: any[] = [], wiring: any[] = [], devicesAt = 0;
  let map: PmMap = { nodes: [], edges: [], idle: 0 };
  let drawn = '', stage: any = null, zoom: any = null, dots: any = null, held = false;
  let boxes: ReturnType<typeof pmLayout>['box'] = new Map();
  let cardFor: string | null = null, traced: string | null = null;
  /// Cards already shown, which stay when their load drops to zero.
  const kept = new Set<string>();
  const parts = { node: new Map<string, any>(), edge: [] as any[] };
  const menu = makeMenu(() => stage, 'ctx-menu', () => { if (held) render(); });

  const watts = (v: number | null) => v == null ? 'no data' : formatMeasure(Math.abs(v) < 10 ? Math.round(v * 10) / 10 : Math.round(v), graph?.units || 'W');
  const feedsOf = (id: string) => map.edges.filter(e => e.to === id);
  const fedBy = (id: string) => map.edges.filter(e => e.from === id);
  const nameOf = (id: string) => map.nodes.find(n => n.id === id)?.label || id;

  /// Under the name: what the cable's pill does not already say.
  const subOf = (n: PmNode): string => {
    if (n.value == null || n.status === 'none') return n.status === 'none' && n.note ? n.note : PM_STATUS.none;
    const feeds = feedsOf(n.id);
    if (feeds.length === 1 && feeds[0].outlet != null && n.kind === 'outlet') {
      const today = heldReading(n.ids[0], 'energy_d');
      return today ? `${formatMeasure(Math.round(today.value * 100) / 100, today.units)} today` : PM_STATUS[n.status];
    }
    return watts(n.value);
  };
  const pillOf = (e: PmEdge) => `Outlet ${e.outlet} · ${e.status === 'off' ? 'off' : watts(e.value)}`;
  const cableWidth = (v: number | null) => v == null || v <= 0 ? 1.5 : Math.min(6, 1.5 + Math.log10(1 + v) * 0.9);

  const trace = (ids: Set<string> | null) => {
    if (!stage) return;
    stage.classList[ids ? 'add' : 'remove']('pm-focus');
    parts.node.forEach((p, id) => p.g.classList[ids?.has(id) ? 'add' : 'remove']('on-path'));
    parts.edge.forEach((p, i) => {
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
  const refocus = () => {
    const q = String(find.value || '').trim().toLowerCase();
    const hits = q ? map.nodes.filter(n => [n.label, ...n.ids].some(t => t.toLowerCase().includes(q))).map(n => n.id) : [];
    trace(q ? new Set(hits) : traced && parts.node.has(traced) ? lineage(traced) : null);
    return hits;
  };
  const reveal = (id: string) => { const b = boxes.get(id); if (b) zoom?.reveal(b.x + b.w / 2, b.y + b.h / 2); };
  find.oninput = () => { const hits = refocus(); if (hits.length) reveal(hits[0]); };

  const cardRows = (n: PmNode): any[] => {
    const model = devices.find((d: any) => d.node === n.id)?.model;
    const row = (name: string, value: string) => el('div', { class: 'nh-row' }, el('span', { class: 'nh-name', text: name }), el('span', { class: 'nh-num', text: value }));
    const rows: any[] = [el('div', { class: 'nh-title', text: n.label })];
    rows.push(el('div', { class: 'nh-sub', text: [model, n.ids.join(' · ')].filter(Boolean).join(' · ') }));
    if (n.description) rows.push(el('div', { class: 'nh-description', text: n.description }));
    rows.push(el('div', { class: 'nh-value' + (n.value == null ? ' nh-unknown' : ''), text: watts(n.value) }));
    if (n.note) rows.push(el('div', { class: 'nh-warn', text: n.note }));
    if (n.ids.length === 1) rows.push(...readingRows(n.ids[0], 'realpower'));
    const feeds = feedsOf(n.id);
    if (feeds.length) rows.push(el('div', { class: 'nh-head', text: 'Fed by' }),
      ...feeds.map(e => row(nameOf(e.from) + (e.outlet != null ? ` · outlet ${e.outlet}` : ''), e.status === 'off' ? 'off' : watts(e.value))));
    return rows;
  };
  const showCard = (ev: any, id: string) => {
    const n = map.nodes.find(x => x.id === id);
    if (!n || zoom?.busy()) return;
    cardFor = id;
    showNodeCard(sec, ev, cardRows(n));
    loadReadings();
  };

  const loadReadings = () => refreshReadings(withInstance('/api/flow/readings', instSel)).then(fresh => {
    if (!fresh) return;
    paint();
    const n = cardFor && map.nodes.find(x => x.id === cardFor);
    if (n) updateNodeCard(cardRows(n));
  });

  const openMenu = (e: any, n: PmNode) => {
    e.preventDefault?.(); e.stopPropagation?.();
    hideNodeCard();
    const kids = fedBy(n.id);
    menu.open(e, [
      { label: n.label, head: true },
      { label: traced === n.id ? 'Clear the trace' : 'Trace', run: () => { traced = traced === n.id ? null : n.id; find.value = ''; refocus(); } },
      { label: 'History…', run: () => openHistorySheet({
        title: n.label, nodes: n.ids, lineLabel: n.label, editNode: false,
        labelOf: (id: string) => (graph?.nodes || []).find((x: any) => x.id === id)?.label || id,
        parts: n.ids.length > 1 ? n.ids : kids.flatMap(k => k.outletId ? [k.outletId] : map.nodes.find(x => x.id === k.to)?.ids || []),
        partsLabel: n.ids.length > 1 ? 'Feeds' : 'What it feeds',
      }) },
      (state.data?.EnergyFlow?.Nodes || []).some((x: any) => x.Id === n.id) && {
        label: 'Edit this node', disabled: state.viewer,
        run: () => {
          editNodeOnNextOpen(n.id);
          (Array.from(document.querySelectorAll('nav a')) as any[]).find(a => a.dataset.label === 'Nodes')?.click();
        },
      },
    ]);
  };

  const put = (g: any, name: string, value: string) => { if (g.getAttribute(name) !== value) g.setAttribute(name, value); };
  const say = (g: any, text: string) => { if (g.textContent !== text) g.textContent = text; };

  /// Readings and states onto what is already drawn.
  const paint = () => {
    map.nodes.forEach(n => {
      const p = parts.node.get(n.id);
      if (!p) return;
      put(p.g, 'class', `pm-node is-${n.status}` + (p.g.classList.contains('on-path') ? ' on-path' : ''));
      say(p.sub, subOf(n));
      put(p.g, 'aria-label', `${n.label}, ${watts(n.value)}, ${n.note || PM_STATUS[n.status]}`);
    });
    map.edges.forEach((e, i) => {
      const p = parts.edge[i];
      if (!p) return;
      p.width = cableWidth(e.value);
      p.flowing = e.status !== 'off' && (e.value ?? 0) > 0;
      put(p.g, 'class', `pm-cable is-${e.status}` + (p.g.classList.contains('on-path') ? ' on-path' : ''));
      put(p.line, 'stroke-width', p.width.toFixed(1));
      if (!p.text) return;
      const text = pillOf(e), half = text.length * 3.35 + 9;
      say(p.text, text);
      put(p.pill, 'x', (p.x - half).toFixed(1));
      put(p.pill, 'width', (half * 2).toFixed(1));
    });
    dots?.wake();
  };
  const still = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const running = () => animate.box.checked && sec.classList.contains('active') && !still();

  const legend = () => el('div', { class: 'pm-legend' },
    el('span', { class: 'pm-legend-item' }, el('span', { class: 'pm-key-cable' }), 'Power cable, wider for more power'),
    ...(Object.keys(PM_STATUS) as PmStatus[]).map(s => el('span', { class: 'pm-legend-item' }, el('span', { class: `pm-key is-${s}` }), PM_STATUS[s])));

  /// The card nearest the middle of the pane, to hold still over a redraw.
  const centre = (v: PmView, pane: any, has: (id: string) => boolean) => {
    const x = (pane.clientWidth / 2 - v.x) / v.z, y = (pane.clientHeight / 2 - v.y) / v.z;
    let best: string | null = null, least = Infinity;
    boxes.forEach((b, id) => {
      const far = Math.hypot(b.x + b.w / 2 - x, b.y + b.h / 2 - y);
      if (far < least && has(id)) { least = far; best = id; }
    });
    return best as string | null;
  };
  const drop = () => {
    zoom?.detach(); dots?.stop();
    zoom = null; dots = null; stage = null; drawn = '';
    boxes = new Map(); parts.node.clear(); parts.edge = [];
    wrap.innerHTML = '';
  };

  const redraw = () => {
    const old = zoom?.chosen() ? { view: zoom.view() as PmView, boxes, near: centre(zoom.view(), stage.children[0], id => map.nodes.some(n => n.id === id)) } : null;
    hideNodeCard();
    drop();
    const pane = el('div', { class: 'pm-pane' });
    stage = el('div', { class: 'flow-stage' }, pane, menu.el);
    wrap.append(stage, legend());
    const at = pmLayout(map, pane.clientWidth || 0, pane.clientHeight || 0);
    boxes = at.box;
    const sheet = (cls: string) => svgEl('svg', { viewBox: `0 0 ${at.width} ${at.height}`, width: at.width, height: at.height, class: 'pm-svg ' + cls });
    const wires = sheet('pm-wires'), svg = sheet('pm-cards'), canvas = el('canvas', { class: 'pm-dots' });
    map.edges.forEach((e, i) => {
      const r = at.routes[i];
      const g = svgEl('g', { class: 'pm-cable', 'data-from': e.from, 'data-to': e.to });
      const line = svgEl('path', { d: r.d, class: 'pm-line' });
      g.append(line);
      wires.appendChild(g);
      parts.edge.push({ g, line, x: r.x, path: pmPath(r.turns, 8), width: 0, flowing: false });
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
    map.nodes.forEach(n => {
      const b = at.box.get(n.id)!, cy = b.y + b.h / 2, tx = b.x + 54;
      const g = svgEl('g', { class: 'pm-node', 'data-node': n.id, tabindex: 0, role: 'button' });
      g.append(
        svgEl('rect', { class: 'pm-card', x: b.x, y: b.y, width: b.w, height: b.h, rx: 9 }),
        svgEl('rect', { class: 'pm-bar', x: b.x + 6, y: b.y + 6, width: 5, height: b.h - 12, rx: 2.5 }),
        svgEl('rect', { class: 'pm-ring', x: b.x + 17, y: cy - 15, width: 30, height: 30, rx: 8 }),
        svgEl('path', { class: 'pm-icon', d: PM_ICONS[n.kind] || PM_ICONS.outlet, transform: `translate(${b.x + 22.4} ${cy - 9.6}) scale(.8)` }));
      b.lines.forEach((t, i) => {
        const text = svgEl('text', { class: 'pm-name', x: tx, y: b.y + 20 + i * 17 });
        text.textContent = t;
        g.appendChild(text);
      });
      const sub = svgEl('text', { class: 'pm-sub', x: tx, y: b.y + 21 + b.lines.length * 17 });
      g.appendChild(sub);
      g.addEventListener('mouseenter', (e: any) => showCard(e, n.id));
      g.addEventListener('mousemove', moveNodeCard);
      g.addEventListener('mouseleave', () => { cardFor = null; hideNodeCard(); });
      const now = () => map.nodes.find(x => x.id === n.id) || n;
      g.addEventListener('click', (e: any) => openMenu(e, now()));
      g.addEventListener('contextmenu', (e: any) => openMenu(e, now()));
      g.addEventListener('focus', () => { if (g.matches?.(':focus-visible')) reveal(n.id); });
      g.addEventListener('keydown', (e: any) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const r = g.getBoundingClientRect();
        openMenu({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() }, now());
      });
      svg.appendChild(g);
      parts.node.set(n.id, { g, sub });
    });
    pane.addEventListener('click', () => { menu.close(); traced = null; refocus(); });
    pane.append(wires, canvas, svg);

    dots = pmDots(canvas, running, () => parts.edge.filter(p => p.flowing && (!stage.classList.contains('pm-focus') || p.g.classList.contains('on-path'))), () => zoom.view());
    const show = (v: PmView) => {
      const t = `translate(${v.x.toFixed(2)}px,${v.y.toFixed(2)}px) scale(${v.z.toFixed(4)})`;
      wires.style.transform = t; svg.style.transform = t;
      if (zoom) dots.follow();
    };
    zoom = attachMapView(pane, at.width, at.height, (wrap.clientWidth || 0) < 700 ? 0.6 : 0, v => { if (menu.isOpen()) menu.close(); hideNodeCard(); show(v); }, () => { if (held) render(); });
    if (old) {
      const a = old.near && old.boxes.get(old.near), b = old.near && boxes.get(old.near), z = old.view.z;
      zoom.restore(a && b ? { z, x: old.view.x + (a.x - b.x) * z, y: old.view.y + (a.y - b.y) * z } : old.view);
    }
    const zb = (label: string, title: string, act: () => void) => { const b = btn(label); b.title = title; b.onclick = act; return b; };
    stage.appendChild(el('div', { class: 'flow-zoom pm-zoom' },
      zb('+', 'Zoom in', () => zoom.zoomBy(1.4)), zb('−', 'Zoom out', () => zoom.zoomBy(1 / 1.4)), zb('⤢', 'Fit to the page', () => zoom.fit())));
  };

  const render = () => {
    if (!graph) return;
    if (menu.isOpen() || zoom?.busy()) { held = true; return; }
    held = false;
    const seen = hideHiddenNodes(graph.nodes || [], graph.links || []);
    map = powerMap({ ...graph, ...seen }, devices, { scope: scopeSel.value as PmScope, hideIdle: hideIdle.box.checked, wiring, keep: kept });
    map.nodes.forEach(n => kept.add(n.id));
    if (!map.nodes.length) {
      drop();
      wrap.appendChild(el('div', { class: 'desc', text: 'No nodes to show.' }));
      count.textContent = '';
      return;
    }
    const shape = JSON.stringify([map.nodes.map(n => [n.id, n.label, n.kind]), map.edges.map(e => [e.from, e.to, e.outlet])]);
    if (shape !== drawn) { redraw(); drawn = shape; }
    paint();
    refocus();
    count.textContent = `${map.nodes.length} node(s) · ${map.edges.length} cable(s)` + (map.idle ? ` · ${map.idle} idle hidden` : '');
  };
  scopeSel.onchange = () => { pmKeep('scope', scopeSel.value); kept.clear(); drop(); render(); };

  const loadDevices = async () => {
    devicesAt = Date.now();
    const r = await api(withInstance('/api/flow/devices', instSel));
    if (!r.body?.ok) return;
    devices = r.body.devices || [];
    wiring = r.body.wiring || [];
  };
  const load = async () => {
    const [r] = await Promise.all([api(withInstance('/api/flow', instSel)), loadDevices()]);
    if (!r.body?.ok) {
      drop(); graph = null;
      wrap.appendChild(el('div', { class: 'desc', style: { color: 'var(--bad)' }, text: r.body?.message || 'Could not load the power map.' }));
      return;
    }
    graph = r.body;
    render();
    loadReadings();
  };
  const syncLive = liveWhileActive(sec, () => 'flow:realpower' + (instSel.get() ? '|' + instSel.get() : ''), async (live: any) => {
    if (!live?.ok) return;
    graph = live;
    if (Date.now() - devicesAt > 5000) { await loadDevices(); loadReadings(); }
    render();
  });
  setInterval(() => { if (sec.classList.contains('active') && !realtimeLive()) load(); }, 15000);
  link.onclick = () => { activate(link, sec); syncLive(); load(); };
  return { link, load };
}
