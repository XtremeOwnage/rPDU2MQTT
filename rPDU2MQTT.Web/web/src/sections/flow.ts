// Flow page.
import { activate, api, attachZoom, btn, closeSheet, el, ensure, formatMeasure, formatNum, instanceSelector, navLink, svgEl, toast, withInstance } from '../helpers.js';
import { busyInSection, liveWhileActive, realtimeLive } from '../realtime.js';
import { configSaveUrl, setBaseline, refreshDirty, invalidText } from '../dirty.js';
import { state } from '../state.js';
import { exportData } from '../overrides.js';
import { isAdditiveMetric, metricLabel, feedsNothing } from '../flow-vocabulary.js';
import { historyControl, historyQuery, historyNote, followRange, rangeSpan, rangeMoment, currentRange } from '../history-control.js';
import { timelineStrip } from './timeline.js';
import { stepToFit } from './trends-shared.js';
import type { Line } from '../charts.js';
import { withheldBanner, contradictionBanner, contradictionShare } from '../flow-banners.js';
import { focusPath, clearFocus, focusedNode, focusTag, tagToggles, activeTag, showNodeCard, moveNodeCard, hideNodeCard, recheckNodeCard, updateNodeCard } from '../flow-focus.js';
import { applyHideEmptyPref, applyHideNoDataPref, applyHideSmallPref, groupChips, mapDirectionRadios, viewSwitches, applyUnmeasuredPref, collapseGraph, ensureGroupState, hideHiddenNodes, explodeExpandedGroups, nestExpandedGroups, toggleGroup, drawnMembers, expandMode, foldedInto, flowGroups, groupToggles, ribbonStyle, fixFlowView, adaptiveHide, collapsedGroups, hideEmpty, hideNoData, hideSmallPercent, mapDirection, circuitLoadToggle, showCircuitLoad, showUnmeasured, type FlowView } from '../flow-view.js';
import { editNodeOnNextOpen, flowCandidates, renderNodeManager, syncNodeModal, wouldLoop } from './nodes.js';
import { renderNodeEditor } from './node-editor.js';
import { makeMenu } from '../context-menu.js';
import { openHistorySheet } from '../history-sheet.js';
import { drawSunburst } from '../sunburst.js';
import { makeFlowMap } from '../flow-map.js';
import type { PmDirection } from '../power-map.js';
import { exportFlow } from '../flow-export.js';
import { drawTreemap } from '../treemap.js';
import { findHub } from '../flow-tree.js';
import { sourceColor } from '../charts.js';
import { flowCardRows, readingRows, refreshReadings } from '../flow-card.js';
import { templateHelp } from '../template-field.js';
import { rewireLegs } from '../breaker-legs.js';
import { COST_OF, currency, energyPrice, priceGraph } from '../cost.js';

const FLOW_STRIP_POINTS = 300;
const FLOW_STRIP_COLOURS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)'];

// Migrate an EnergyFlow config in place (idempotent).
export function migrateEnergyFlow(flow: any) {
  const links = ensure(flow, 'Links', []);
  const legacy = ensure(flow, 'Parents', {});
  if (Object.keys(legacy).length) {
    Object.entries(legacy).forEach(([child, parent]) => { if (parent && child && !links.some((l: any) => l.From === parent && l.To === child)) links.push({ From: parent, To: child }); });
    Object.keys(legacy).forEach(k => delete legacy[k]);
  }
  ensure(flow, 'Nodes', []).forEach((n: any) => {
    if (n.Mqtt && n.Mqtt.length) { n.Sources = (n.Sources || []).concat(n.Mqtt.map((s: any) => ({ Type: 'mqtt', ...s }))); delete n.Mqtt; }
    if (n.Value != null && (!n.Mode || n.Mode === 'auto')) n.Mode = 'static';
  });
  rewireLegs(flow);
}

export async function saveConfig(onSaved: () => void) {
  refreshDirty();
  if (invalidText()) { toast(`${invalidText()}.`, false); return; }
  const payload = exportData();
  const r = await api(configSaveUrl(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const ok = r.ok && r.body.ok;
  toast(r.body.message || (ok ? 'Saved.' : 'Save failed.'), ok);
  if (ok) { setBaseline(payload); onSaved(); }
}

const CONTRADICTION_SHARE = 0.25;
/// Height of the Sources and Destinations titles.
const FIXED_TITLE = 26;

/// A diagram with fixed settings and no controls.
export type FixedFlow = FlowView & { mode: string; metric: string; node: string | null; animate: boolean; direction: PmDirection;
  /// The halves of a treemap or sunburst to draw.
  halves: 'both' | 'in' | 'out' };
/// Minimum fit scale for the map.
const ADAPTIVE_ZOOM = 0.8;
/// Shares tried in turn, in percent.
const ADAPTIVE_STEPS = [0, 0.25, 0.5, 1, 1.5, 2, 3, 4, 5];
/// Minimum pixels for a name in a treemap box or sunburst arc.
const ADAPTIVE_BOX = 70 * 34, ADAPTIVE_ARC = 14;

export function addFlowSection(nav: any, sections: any, fixed?: FixedFlow) {
  if (fixed) fixFlowView(fixed);
  const link = navLink(nav, "Flow", "⇄");
  const sec = document.createElement('div'); sec.className = 'section'; sections.appendChild(sec);
  const head = el('div', { class: 'flow-head' });
  head.appendChild(el('h2', { text: 'Flow' }));
  sec.appendChild(head);

  const bar = document.createElement('div'); bar.className = 'ld-toolbar';
  const refresh = btn('Refresh');
  const instSel = fixed ? { wrap: el('span'), get: () => '' } : instanceSelector(() => load());
  // The metric that sets link width.
  const metricSel = el('select', { title: 'Draw the flow by this measurement.' }) as HTMLSelectElement;
  [['realpower', 'Power (W)'], ['energy_d', 'Energy (kWh)'],
   ['apparentpower', 'Apparent (VA)'], ['current', 'Current (A)']]
    .forEach(([v, t]) => metricSel.appendChild(el('option', { value: v, text: t })));
  const syncCostOptions = () => {
    const was = metricSel.value;
    Array.from(metricSel.children).forEach((o: any) => { if (COST_OF[o.value]) o.remove(); });
    if (!energyPrice()) { metricSel.value = COST_OF[was] || was; return; }
    const energy = Array.from(metricSel.children).find((o: any) => o.value === 'energy_d') as any;
    metricSel.insertBefore(el('option', { value: 'cost_d', text: `Cost (${currency()})` }), energy?.nextSibling || null);
    metricSel.value = was;
  };
  syncCostOptions();
  if (fixed) metricSel.value = energyPrice() ? fixed.metric : COST_OF[fixed.metric] || fixed.metric;
  /// Cost is requested as energy.
  const measured = () => COST_OF[metricSel.value] || metricSel.value;
  const priced = (g: any) => { const price = energyPrice(); return COST_OF[metricSel.value] && price && g?.ok ? priceGraph(g, price) : g; };
  const count = document.createElement('span'); count.className = 'ld-count';
  const animKey = 'rpdu2mqtt.flow.animate';
  const animateFlow = () => fixed ? fixed.animate : localStorage.getItem(animKey) === '1';

  const dayNote = el('span', { class: 'ld-count' }) as HTMLElement;
  dayNote.style.cssText = 'margin-left:8px';
  const showDayNote = async () => {
    dayNote.textContent = '';
    dayNote.removeAttribute('title');
    if (measured() !== 'energy_d') return;
    let p: any;
    try { p = (await api('/api/time')).body?.period; } catch { return; }
    if (!p) return;
    if (!p.tracked) {
      dayNote.textContent = '· daily totals are not being tracked';
      dayNote.style.color = 'var(--warn, #d08700)';
      dayNote.title = 'Set EnergyFlow.Aggregation.TrackPeriods to on. Without it nothing re-bases the counters, and this view has no data to draw.';
      return;
    }
    const hrs = Math.floor(p.secondsUntilRollover / 3600), mins = Math.round(p.secondsUntilRollover % 3600 / 60);
    dayNote.textContent = `· day ${p.key} in ${p.zone}, rolls in ${hrs ? hrs + 'h ' : ''}${mins}m`;
    dayNote.style.color = p.configured && p.resolved ? '' : 'var(--warn, #d08700)';
    dayNote.title = !p.resolved
      ? `The configured zone "${p.configured}" did not resolve on the server; it is using ${p.zone} instead.`
      : p.configured
        ? `Every figure below covers ${p.key} in ${p.zone}, starting ${String(p.startHour).padStart(2, '0')}:00. Server time there is now ${String(p.time).replace('T', ' ').slice(0, 16)}.`
        : `No period time zone is configured, so the server's own zone (${p.zone}) is used — in a container that is usually UTC, which is unlikely to be the day you mean. Set EnergyFlow.Aggregation.PeriodTimeZone.`;
  };
  metricSel.onchange = () => { load(); showDayNote(); };
  // Filled by draw(), which knows which nodes can be drilled into.
  const drillSlot = el('span', { class: 'flow-drill-slot' });
  const modeSel = el('select', { title: 'How the flow is drawn.' }) as HTMLSelectElement;
  const MODES = [['sankey', 'Sankey'], ['sunburst', 'Sunburst'], ['treemap', 'Treemap'], ['map', 'Map']];
  MODES.forEach(([v, t]) => modeSel.appendChild(el('option', { value: v, text: t })));
  try { const m = localStorage.getItem('rpdu-flow-mode'); modeSel.value = MODES.some(([v]) => v === m) ? m! : 'sankey'; } catch { modeSel.value = 'sankey'; }
  if (fixed) modeSel.value = fixed.mode;
  modeSel.onchange = () => { try { localStorage.setItem('rpdu-flow-mode', modeSel.value); } catch { /* this session only */ } refit = true; redrawBoth(); };
  const viewBtn = btn('View ▾');
  viewBtn.title = 'Hide empty/small/no-data nodes, unmeasured load, animation, routing, groups and tags.';
  const exportBtn = btn('Export ▾');
  exportBtn.title = 'Save the drawing as a picture.';
  const exportSlot = el('span', { class: 'flow-export' }, exportBtn);
  const exportMenu = makeMenu(exportSlot);
  exportSlot.appendChild(exportMenu.el);
  const exportAs = async (type: 'svg' | 'png') => {
    const at = new Date(), stamp = `${hist.day() || at.toLocaleDateString('en-CA')}-${at.toTimeString().slice(0, 5).replace(':', '')}`;
    try {
      if (!await exportFlow(stage, type, `flow-${modeSel.value}-${metricSel.value}-${stamp}`)) toast('Nothing to export.', false);
    } catch (e: any) { toast(`Export failed: ${e?.message || e}`, false); }
  };
  exportBtn.onclick = (e: any) => exportMenu.open(e, [{ label: 'PNG', run: () => exportAs('png') }, { label: 'SVG', run: () => exportAs('svg') }]);
  bar.append(modeSel, metricSel, drillSlot, instSel.wrap, viewBtn, exportSlot, refresh, count, dayNote);
  head.appendChild(bar);
  const hist = historyControl(() => load(), true);
  const strip = timelineStrip(s => { if (s) pickMoment(s.from); }, undefined, { moment: true });
  strip.el.hidden = true;
  let stripRange: { at: number; day: string; minutes: number } | null = null;
  const pickMoment = (t: number) => {
    const d = new Date(t);
    const time = [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
    hist.set(d.toLocaleDateString('en-CA'), 1, time);
    load();
  };
  const loadStrip = async () => {
    const asked = stripRange;
    if (!asked) return;
    const step = stepToFit(asked.minutes * 60, FLOW_STRIP_POINTS);
    const end = Math.min(Date.now(), new Date(`${asked.day}T23:59:59`).getTime());
    const r = await api(withInstance(`/api/flow/series?from=${encodeURIComponent(new Date(end - asked.minutes * 60_000).toISOString())}`
      + `&to=${encodeURIComponent(new Date(end).toISOString())}&step=${step}&metric=realpower`, instSel));
    if (stripRange !== asked) return;
    const b = r.body;
    const points = ((b?.at || []) as string[]).map(iso => new Date(iso).getTime());
    if (!b?.ok || points.length < 2) { strip.el.hidden = true; return; }
    const peak = (s: any) => Math.max(0, ...s.values.filter((v: any) => v != null).map((v: number) => Math.abs(v)));
    const lines: Line[] = (b.series || []).filter((s: any) => !String(s.node).endsWith('#in'))
      .sort((x: any, y: any) => peak(y) - peak(x)).slice(0, FLOW_STRIP_COLOURS.length)
      .map((s: any, i: number) => ({ label: s.label || s.node, color: FLOW_STRIP_COLOURS[i], values: s.values }));
    strip.el.hidden = false;
    strip.draw({ lines, points, bounds: { from: points[0], to: points[points.length - 1] }, width: 1200 });
    const at = Math.min(points[points.length - 1], Math.max(points[0], asked.at));
    strip.set({ from: at, to: at });
  };
  if (!fixed) followRange(sec, r => {
    const span = rangeSpan(r);
    // Switch metric only when leaving live.
    const leftLive = !hist.day();
    hist.set(span ? span.day : '', span ? span.days : 1, span ? span.time : '');
    if (span && ((leftLive && !span.time) || span.days > 1) && measured() !== 'energy_d') { metricSel.value = 'energy_d'; showDayNote(); }
    stripRange = span && span.days === 1 ? rangeMoment(r) : null;
    if (!stripRange) strip.el.hidden = true;
    syncPanels();
    load();
    loadStrip();
  });
  const historyPanel = el('div', { class: 'flow-panel' }, hist.row, strip.el);
  const viewBody = el('div', { class: 'flow-view-body' });
  const viewPanel = el('div', { class: 'flow-panel' }, viewBody);
  sec.append(historyPanel, viewPanel);
  let viewOpen = false;
  const syncPanels = () => {
    historyPanel.hidden = !hist.day();
    viewPanel.hidden = !viewOpen;
    viewBtn.textContent = (activeTag ? `View · ${activeTag}` : 'View') + (viewOpen ? ' ▴' : ' ▾');
    viewBtn.classList[activeTag ? 'add' : 'remove']('primary');
  };
  viewBtn.onclick = () => { viewOpen = !viewOpen; syncPanels(); };
  syncPanels();
  const wrap = document.createElement('div'); sec.appendChild(wrap);

  const subPage = (label: string, icon: string, desc: string, paths?: string, group?: string) => {
    const l = navLink(nav, label, icon);
    l.classList.add('nav-child');
    if (paths) l.dataset.section = paths;
    if (group) l.dataset.navGroup = group;
    const s = document.createElement('div'); s.className = 'section'; sections.appendChild(s);
    s.appendChild(el('h2', { text: label }));
    s.appendChild(el('div', { class: 'desc', text: desc }));
    const body = document.createElement('div'); s.appendChild(body);
    return { link: l, sec: s, body };
  };

  const treePage = subPage('Roll-up', '∑',
    'What each node rolls up, per metric: measured leaves report their source, aggregates sum their children, residuals take the remainder.');
  const treePanel = treePage.body;
  const edPage = subPage('Hierarchy', '⑃',
    'How the nodes are wired together. Energy flows left → right.', 'EnergyFlow.Links,EnergyFlow.Parents', 'Energy Setup');
  const ed: any = edPage.body;
  const settingsPage = subPage('Settings', '⚙',
    'Energy roll-up and export settings.', 'EnergyFlow.*', 'Energy Setup');
  let lastGraph: any = null;
  let withheldSources: any[] = [];

  const redrawBoth = () => { flowMap.forget(); if (lastGraph) draw(lastGraph); renderTree(); };

  const renderTree = async () => {
    treePanel.innerHTML = '';
    let r: any; try { r = await api('/api/flow/tree'); } catch { r = { body: { ok: false } }; }
    if (!r.body || !r.body.ok) {
      const dd = document.createElement('div'); dd.className = 'desc';
      dd.textContent = 'Node tree unavailable' + (r.body && r.body.message ? ': ' + r.body.message : ' (single-node cluster or nothing provisioned yet).');
      treePanel.appendChild(dd); return;
    }
    const nodes = r.body.nodes || [];
    if (!nodes.length) {
      const dd = document.createElement('div'); dd.className = 'desc';
      dd.textContent = 'No node values yet — add energy-flow nodes and feed a source; they are rolled up here.';
      treePanel.appendChild(dd); return;
    }

    ensureGroupState();
    const toggles = groupToggles(redrawBoth, false);
    if (toggles) treePanel.appendChild(toggles);

    const t = document.createElement('table'); t.className = 'ld';
    const hr = document.createElement('tr'); ['Node', 'Rolled-up values'].forEach(x => { const th = document.createElement('th'); th.textContent = x; hr.appendChild(th); });
    const thead = document.createElement('thead'); thead.appendChild(hr); t.appendChild(thead);
    const tb = document.createElement('tbody');

    const metricsText = (metrics: any[]) => (metrics || []).map((m: any) => m.metric + ': ' + formatNum(m.value)).join(', ');
    const byNode: any = {}; nodes.forEach((n: any) => { byNode[n.node] = n; });

    const row = (label: string, metrics: any[], opts?: { indent?: boolean; head?: boolean }) => {
      const tr = document.createElement('tr');
      const c1 = document.createElement('td'); c1.textContent = label;
      if (opts?.indent) c1.style.paddingLeft = '24px';
      if (opts?.head) c1.style.fontWeight = '600';
      const c2 = document.createElement('td'); c2.style.cssText = 'color:var(--muted);font-size:12px;';
      c2.textContent = metricsText(metrics);
      tr.appendChild(c1); tr.appendChild(c2); tb.appendChild(tr);
    };

    const groupMetrics = (g: any) => {
      const sums: Record<string, number> = {};
      (g.Members || []).forEach((m: string) => (byNode[m]?.metrics || []).forEach((mm: any) => { sums[mm.metric] = (sums[mm.metric] || 0) + mm.value; }));
      return Object.entries(sums).map(([metric, value]) => ({ metric, value }));
    };

    const allMembers = new Set<string>();
    flowGroups().forEach((g: any) => (g.Members || []).forEach((m: string) => allMembers.add(m)));

    nodes.forEach((n: any) => { if (!allMembers.has(n.node)) row(n.node, n.metrics); });

    flowGroups().forEach((g: any) => {
      row((g.Label || g.Id) + '  (group)', groupMetrics(g), { head: true });
      if (!collapsedGroups.has(g.Id))
        (g.Members || []).forEach((m: string) => { if (byNode[m]) row(byNode[m].node, byNode[m].metrics, { indent: true }); });
    });

    t.appendChild(tb); treePanel.appendChild(t);
  };

  let stage: any = null;
  let heldGraph: any = null;
  let zoom: any = null;
  let treeZooms: any[] = [];
  let drillTo: string | null = fixed?.node || null;
  let refit = false;
  const menu = makeMenu(() => stage, 'ctx-menu', () => {
    const held = heldGraph;
    heldGraph = null;
    if (held) { lastGraph = held; draw(held); }
  });

  const flowMap = makeFlowMap(menu, () => sec.classList.contains('active'), () => { if (heldGraph) drawWhenStill(); });

  const DRILLABLE = ['panel', 'breaker', 'inverter', 'pdu', 'node'];

  /// One node and everything beneath it.
  const drilled = (graph: any, id: string | null) => {
    if (!id || !(graph.nodes || []).some((n: any) => n.id === id)) return graph;
    const kept = new Set<string>([id]);
    const stack = [id];
    while (stack.length) {
      const at = stack.pop()!;
      (graph.links || []).forEach((l: any) => {
        if (l.source === at && !kept.has(l.target)) { kept.add(l.target); stack.push(l.target); }
      });
    }
    return {
      ...graph,
      nodes: (graph.nodes || []).filter((n: any) => kept.has(n.id)),
      links: (graph.links || []).filter((l: any) => kept.has(l.source) && kept.has(l.target)),
    };
  };

  /// Nodes that can be drilled into.
  const drillable = (graph: any) => (graph?.nodes || [])
    .filter((n: any) => !String(n.id).includes('#')
      && DRILLABLE.includes(n.kind || 'node')
      && (graph.links || []).some((l: any) => l.source === n.id))
    .sort((a: any, b: any) => String(a.label || a.id).localeCompare(String(b.label || b.id)));

  const drill = (id: string | null) => {
    drillTo = id || null;
    refit = true;
    hideNodeCard();
    redrawBoth();
  };

  let cardFor: string | null = null;
  let breakerLegsNow: any[] = [], drawnUnits = '';
  const legsOf = (id: string) => breakerLegsNow.filter(l => l.breaker === id);
  const withReadings = (id: string, rows: (readings: any[]) => any[]) => {
    cardFor = id;
    const legs = legsOf(id);
    const perLeg = () => !legs.length ? [] : [el('div', { class: 'nh-head', text: 'Legs' }), ...legs.map(l => el('div', { class: 'nh-row' },
      el('span', { class: 'nh-name', text: l.label }),
      el('span', { class: 'nh-num', text: l.value == null ? '—' : formatMeasure(l.value, drawnUnits) })))];
    const build = (readings: any[]) => rows([...perLeg(), ...readings]);
    if (historyQuery(hist)) return build([]);
    refreshReadings(withInstance('/api/flow/readings', instSel))
      .then(fresh => { if (fresh && cardFor === id) updateNodeCard(build(readingRows(id, measured()))); });
    return build(readingRows(id, measured()));
  };

  sec.addEventListener('focusout', () => setTimeout(() => {
    if (!heldGraph || menu.isOpen() || busyInSection(sec)) return;
    const held = heldGraph;
    heldGraph = null;
    lastGraph = held;
    draw(held);
  }, 0));

  /// `grow`: how much larger than the pane the Sankey is laid out before scaling down.
  let resized: any = null;
  if (!fixed) window.addEventListener('resize', () => {
    clearTimeout(resized);
    resized = setTimeout(() => { if (adaptiveHide() && sec.classList.contains('active') && !busyInSection(sec) && !menu.isOpen()) redrawBoth(); }, 300);
  });

  let adaptiveStep = 0, adaptiveAt = 0, adaptiveFor = '', adaptiveRuns = 0;
  const draw = (graph: any, grow = 1) => {
    const held = (wrap as any).offsetHeight || 0;
    if (held) wrap.style.minHeight = held + 'px';
    const keptView = zoom?.view?.();
    const keptTreeViews = treeZooms.map(z => z.view?.());
    [zoom, ...treeZooms].forEach(z => { try { if (typeof z === 'function') z(); } catch { /* already gone */ } });
    treeZooms = [];
    const paneW = Math.round(Number((sec as any).clientWidth) || Number((wrap as any).clientWidth) || 0);
    const paneTop = Number((wrap as any).getBoundingClientRect?.()?.top) || 0;
    const paneH = fixed ? Number((sec as any).clientHeight) || 0 : Math.round((Number((globalThis as any).innerHeight) || 0) - Math.max(0, paneTop) - 80);
    const mapped = modeSel.value === 'map';
    if (!mapped) flowMap.drop();
    if (!mapped || !flowMap.holds(wrap)) { wrap.innerHTML = ''; Promise.resolve().then(() => recheckNodeCard(wrap)); }
    ensureGroupState();
    const whole = graph;
    breakerLegsNow = whole.legs || [];
    drawnUnits = whole.units || '';
    if (!fixed && drillTo && !(graph.nodes || []).some((n: any) => n.id === drillTo)) drillTo = null;
    graph = drilled(graph, drillTo);
    const visible = hideHiddenNodes((graph.nodes || []).slice(), (graph.links || []).slice());
    const collapsed = collapseGraph(visible.nodes, visible.links);
    const exploded = explodeExpandedGroups(collapsed.nodes, collapsed.links);
    const expanded = nestExpandedGroups(exploded.nodes, exploded.links);
    const shown = applyUnmeasuredPref(expanded.nodes, expanded.links);
    const zeroed = applyHideEmptyPref(shown.nodes, shown.links);
    const without = (percent: number) => {
      const emptied = applyHideSmallPref(zeroed.nodes, zeroed.links, percent);
      return { emptied, folded: applyHideNoDataPref(emptied.nodes, emptied.links) };
    };
    // Hide more at once; hide less at most once a minute.
    const adaptive = adaptiveHide();
    if (!adaptive) adaptiveFor = '';
    const direction = fixed ? fixed.direction : mapDirection;
    const view = JSON.stringify([direction, paneW, (globalThis as any).innerHeight, modeSel.value, metricSel.value, historyQuery(hist), instSel.get(), drillTo, hideEmpty, hideNoData, showUnmeasured, [...collapsedGroups]]);
    // Keep the user's zoom.
    const ease = adaptive && grow === 1 && !(mapped && flowMap.chosen()) && (view !== adaptiveFor || Date.now() - adaptiveAt > (adaptiveRuns < 4 ? 4_000 : 60_000));
    if (ease && (!mapped || flowMap.stage())) { if (view !== adaptiveFor) adaptiveRuns = 0; adaptiveFor = view; adaptiveAt = Date.now(); adaptiveRuns++; if (!mapped) adaptiveStep = 0; }
    if (ease && mapped && flowMap.stage()) {
      const seen = (step: number) => { const { nodes, links } = without(ADAPTIVE_STEPS[step]).folded; return links.length ? flowMap.scaleFor(nodes, links, { metric: measured(), direction }) : 0; };
      const scales: number[] = [];
      const full = fixed ? 1 : ADAPTIVE_ZOOM;
      for (let k = 0; k < ADAPTIVE_STEPS.length; k++) { scales.push(seen(k)); if (scales[k] >= full * (k < adaptiveStep ? 1.05 : 1)) break; }
      const want = Math.min(full, Math.max(...scales) * 0.9), step = scales.findIndex(z => z >= want);
      if (step !== adaptiveStep || flowMap.scale() < want * 0.93) flowMap.forget();
      adaptiveStep = step;
    }
    const share = (): number => {
      if (!adaptive) return hideSmallPercent;
      const half = paneW >= 900 && (!fixed || fixed.halves === 'both') ? paneW / 2 : paneW, tall = fixed ? paneH : 700;
      if (modeSel.value === 'treemap') return Math.min(5, 100 * ADAPTIVE_BOX / Math.max(1, half * tall));
      if (modeSel.value === 'sunburst') return Math.min(5, 100 * ADAPTIVE_ARC / (Math.PI * Math.max(1, Math.min(half, tall))));
      return ADAPTIVE_STEPS[adaptiveStep];
    };
    const { emptied, folded } = without(share());
    syncPanels();
    const drillSel = el('select', { class: 'flow-drill', title: 'Draw one node and everything beneath it.' }) as HTMLSelectElement;
    drillSel.appendChild(el('option', { value: '', text: 'The whole diagram' }));
    drillable(whole).forEach((n: any) => drillSel.appendChild(el('option', { value: n.id, text: `${n.label || n.id} and below` })));
    if (drillTo && !drillable(whole).some((n: any) => n.id === drillTo)) {
      const named = (whole.nodes || []).find((n: any) => n.id === drillTo);
      drillSel.appendChild(el('option', { value: drillTo, text: `${named?.label || drillTo} and below` }));
    }
    drillSel.value = drillTo || '';
    drillSel.onchange = () => drill(drillSel.value || null);
    drillSlot.innerHTML = '';
    drillSlot.appendChild(drillSel);
    viewBody.innerHTML = '';
    const viewSection = (title: string, body: HTMLElement) =>
      viewBody.appendChild(el('div', { class: 'flow-view-section' }, el('div', { class: 'flow-view-title', text: title }), body));
    const switches = viewSwitches(redrawBoth, !mapped);
    if (mapped && measured() === 'current') switches.append(circuitLoadToggle(redrawBoth));
    viewSection('Display', switches);
    if (mapped) viewSection('Direction', mapDirectionRadios(() => { refit = true; redrawBoth(); }));
    const chips = groupChips(redrawBoth);
    if (chips) viewSection('Groups', chips);
    const controls = el('div');
    const links = folded.links;
    const nodes = folded.nodes;
    if (!links.length) { hideNodeCard(); flowMap.drop(); wrap.innerHTML = '<div class="desc" style="color:var(--muted)">No measured power flow to display. Define an EnergyFlow hierarchy, or check that outlets report power.</div>'; count.textContent = ''; return; }

    if (modeSel.value === 'sunburst' || modeSel.value === 'treemap') {
      if (withheldSources.length) wrap.appendChild(withheldBanner(withheldSources));
      const viewOpts = {
        units: graph.units || '',
        onOpen: (id: string) => drill(id),
        onOut: () => drill(drillTo ? ((whole.links || []).find((l: any) => l.target === drillTo)?.source || null) : null),
        card: (id: string, place: any) => withReadings(id, (readings) => flowCardRows(nodes.find((n: any) => n.id === id) || { id }, place,
          { units: graph.units || '', metric: metricSel.value, nodes, links, readings })),
        host: sec,
      };
      const sunburst = modeSel.value === 'sunburst';
      const paneWidth = wrap.clientWidth || sec.clientWidth || 1000;
      const hub = !!findHub(nodes, links).hub, only = hub && fixed && fixed.halves !== 'both' ? fixed.halves : null;
      const pair = hub && !only;
      const side = pair && paneWidth >= 900;
      const half = side ? Math.floor((paneWidth - 6) / 2) : paneWidth;
      const zooms: any[] = [];
      const one = (dir: 'in' | 'out') => {
        const pane = el('div', { class: 'tree-zoom' });
        if (sunburst) {
          const svg = drawSunburst(nodes, links, { ...viewOpts, dir });
          const base = Math.min(half - 4, 760);
          pane.appendChild(svg);
          if (!fixed) zooms.push(attachZoom(pane, svg, base, base, true));
        } else {
          const map = drawTreemap(nodes, links, { ...viewOpts, dir, width: half, height: fixed ? Math.max(200, paneH / (pair && !side ? 2 : 1) - (pair ? FIXED_TITLE : 0)) : side ? Math.round(Math.min(half * 1.1, 700)) : undefined });
          pane.appendChild(map);
          if (fixed) return pane;
          const base = half - 4;
          zooms.push(attachZoom(pane, map, base, base, true, (z) => { map.style.width = `${Math.round(base * z)}px`; }));
        }
        return pane;
      };
      const view = pair
        ? el('div', { class: 'flow-tree-pair' + (side ? ' is-side' : '') + (sunburst ? '' : ' is-tight') },
            el('div', { class: 'flow-tree-half' }, el('div', { class: 'flow-tree-title', text: 'Sources' }), one('in')),
            el('div', { class: 'flow-tree-half' }, el('div', { class: 'flow-tree-title', text: 'Destinations' }), one('out')))
        : one(only || 'out');
      stage = el('div', { class: 'flow-stage ' + (sunburst ? 'sunburst-stage' : 'treemap-stage') }, view, menu.el);
      wrap.appendChild(stage);
      treeZooms = zooms;
      if (fixed) {
        // Both sunbursts at one scale.
        const suns = sunburst ? [...stage.querySelectorAll('.sunburst-svg')] : [];
        const boxes = suns.map((s: any) => s.getBBox?.()).filter((b: any) => b?.width);
        const w = Math.max(...boxes.map((b: any) => b.width)), h = Math.max(...boxes.map((b: any) => b.height));
        boxes.forEach((b: any, i: number) => suns[i].setAttribute('viewBox', `${b.x + b.width / 2 - w / 2} ${b.y + b.height / 2 - h / 2} ${w} ${h}`));
        refit = false;
        wrap.style.minHeight = '';
        return;
      }
      if (!refit) zooms.forEach((z, i) => { if (keptTreeViews[i]) z.setView(keptTreeViews[i]); });
      const zoomAll = (act: (z: any) => void) => () => zooms.forEach(act);
      const zb = (label: string, title: string, act: () => void) => { const b = btn(label); b.title = title; b.onclick = act; return b; };
      stage.appendChild(el('div', { class: 'flow-zoom' },
        zb('+', 'Zoom in', zoomAll(z => z.zoomBy(1.2))),
        zb('−', 'Zoom out', zoomAll(z => z.zoomBy(1 / 1.2))),
        zb('⤢', 'Fit to the page', zoomAll(z => z.fit()))));
      const hints = el('div', { class: 'desc flow-gestures', style: { margin: '4px 2px 0', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } });
      hints.appendChild(el('span', { text: sunburst ? 'Hover for details · click an arc to centre on it · click the middle to go back out.'
        : 'Hover for details · click a box to open it · click the top bar to go back out.' }));
      hints.appendChild(el('span', { class: 'on-touch', text: 'Swipe to pan · pinch to zoom.' }));
      hints.appendChild(el('span', { class: 'on-mouse', text: 'Drag to pan · Ctrl/⌘ + scroll to zoom.' }));
      wrap.appendChild(hints);
      zoom = null;
      refit = false;
      count.textContent = `${nodes.length} node(s)`;
      wrap.style.minHeight = '';
      return;
    }

    const units = graph.units || '';
    // Which metric is actually on screen.
    const lifetimeEnergy = String(graph.metric || metricSel.value || '').toLowerCase() === 'energy';
    const incoming: any = {}, outgoing: any = {};
    nodes.forEach((n: any) => { incoming[n.id] = []; outgoing[n.id] = []; });
    links.forEach((l: any) => { (outgoing[l.source] = outgoing[l.source] || []).push(l); (incoming[l.target] = incoming[l.target] || []).push(l); });
    const byId: any = {};
    nodes.forEach((n: any) => { byId[n.id] = n; });
    const known = (id: string) => byId[id] && byId[id].value != null;
    const nodeValue = (id: string) => known(id) ? byId[id].value : 0;
    // A node whose legs differ reads each leg.
    const legLine = (n: any) => {
      const [a, b] = Array.isArray(n?.legs) ? n.legs : [];
      const [x, y] = [formatMeasure(a, units), formatMeasure(b, units)];
      return a > 0 && b > 0 && x !== y ? [`L1 ${x}`, `L2 ${y}`] : null;
    };
    const legReading = (n: any) => legLine(n)?.join(' · ') ?? formatMeasure(nodeValue(n.id), units);

    const nodeHistory = (n: any, window?: string) => {
      const named = n.label || n.id;
      // A breaker's own tier is edited on its panel.
      const onPanel = String(n.id).startsWith('breaker:') && !(state.data?.EnergyFlow?.Nodes || []).some((x: any) => x.Id === n.id);
      const toPanel = btn('Edit breaker', 'edit-only');
      toPanel.onclick = () => { closeSheet(); (document.querySelector('nav a[data-label="Breaker Panels"]') as any)?.click(); };
      openHistorySheet({
        title: named,
        nodes: n.ids || [n.id],
        lineLabel: named,
        labelOf: (id: string) => byId[id]?.label || id,
        metric: measured(),
        empty: 'Nothing is measuring this node, so there is nothing to chart.',
        legs: n.ids?.length > 1 ? [] : legsOf(n.id).map(l => l.id),
        parts: n.ids?.length > 1 ? n.ids : (outgoing[n.id] || []).map((l: any) => l.target),
        partsLabel: n.ids?.length > 1 ? 'Feeds' : 'What it feeds',
        window,
        editNode: !onPanel,
        footer: onPanel ? [toPanel] : [],
      });
    };

    const nodeMenu = (e: any, n: any, tracing = { label: 'Trace its supply', on: () => !!focusedNode, start: () => focusPath(svg, incoming, n.id), clear: () => clearFocus(svg) }, more: any[] = []) => {
      e.preventDefault?.();
      e.stopPropagation?.();
      const named = n.label || n.id;
      menu.open(e, [
        { label: named, head: true },
        { label: tracing.label, run: tracing.start },
        ...more,
        ...(rangeSpan(currentRange()) ? [] : [{ label: 'Last 7 days…', run: () => nodeHistory(n, 'days=7&step=3600') }]),
        { label: 'History…', run: () => nodeHistory(n) },
        {
          label: 'Drill into this',
          disabled: !(outgoing[n.id] || []).length || drillTo === n.id,
          run: () => drill(n.id),
        },
        ...(drillTo ? [
          { label: 'Out one level', disabled: !(incoming[drillTo] || []).length, run: () => drill((incoming[drillTo!] || [])[0]?.source || null) },
          { label: 'Show the whole diagram', run: () => drill(null) },
        ] : []),
        { label: 'Clear the trace', disabled: !tracing.on(), run: tracing.clear },
        {
          label: 'Edit this node',
          disabled: state.viewer || !(state.data?.EnergyFlow?.Nodes || []).some((x: any) => x.Id === n.id),
          run: () => {
            editNodeOnNextOpen(n.id);
            (Array.from(document.querySelectorAll('nav a')) as any[]).find(a => a.dataset.label === 'Nodes')?.click();
          },
        },
      ]);
    };

    if (modeSel.value === 'map') {
      const groupOf = (n: any) => flowGroups().find((g: any) => n.group ? g.Id === n.id : (g.Members || []).includes(n.id) || (g.Id === n.id && (g.Members || []).length));
      const toggle = (g: any) => { toggleGroup(g); redrawBoth(); };
      const map = flowMap.draw(wrap, {
        nodes, links, pool: expanded, units, metric: measured(), live: !historyQuery(hist), animate: animateFlow(), tag: activeTag,
        direction, most: fixed ? 2.5 : undefined, load: !fixed && measured() === 'current' && showCircuitLoad,
        key: [drillTo || '', metricSel.value, historyQuery(hist), instSel.get()].join('\n'),
        banner: withheldSources.length ? withheldBanner(withheldSources) : null,
        devicesPath: withInstance('/api/flow/devices', instSel),
        readings: (again) => { refreshReadings(withInstance('/api/flow/readings', instSel)).then(fresh => { if (fresh) again(); }); },
        onHover: (e, n, rows) => showNodeCard(sec, e, withReadings(n.ids[0], rows)),
        onOut: () => { if (drillTo) drill(null); },
        onMenu: (e, n) => {
          const g = groupOf(n.node || n);
          if (g && n.node?.group && !n.node.expanded) { toggle(g); return; }
          nodeMenu(e, n, { label: 'Trace', on: () => !!flowMap.traced(), start: () => flowMap.trace(n.id), clear: () => flowMap.trace(flowMap.traced()!) },
            g ? [{ label: `Collapse ${g.Label || g.Id}`, run: () => toggle(g) }] : []);
        },
      });
      stage = flowMap.stage();
      if (adaptive && adaptiveFor !== view && !flowMap.chosen()) { draw(whole); return; }
      zoom = flowMap;
      if (refit) flowMap.fit();
      refit = false;
      const tagRow = tagToggles(nodes, null, () => redrawBoth());
      if (tagRow) viewSection('Tags', tagRow);
      count.textContent = `${map.nodes.length} node(s) · ${map.edges.length} cable(s)`
        + (emptied.hidden ? ` · ${emptied.hidden} small hidden` : '') + (folded.hidden ? ` · ${folded.hidden} with no data hidden` : '');
      wrap.style.minHeight = '';
      return;
    }

    // Column = longest path from a root.
    const colMemo: any = {};
    const col = (id: string, seen?: Set<string>): number => {
      if (colMemo[id] != null) return colMemo[id];
      seen = seen || new Set();
      if (seen.has(id)) return 0;
      seen.add(id);
      const ins = incoming[id] || [];
      const c = ins.length ? Math.max(...ins.map((l: any) => col(l.source, seen) + 1)) : 0;
      seen.delete(id);
      return colMemo[id] = c;
    };
    nodes.forEach((n: any) => col(n.id));

    nodes.slice().sort((a: any, b: any) => colMemo[b.id] - colMemo[a.id]).forEach((n: any) => {
      const outs = outgoing[n.id] || [];
      if (outs.length) colMemo[n.id] = Math.max(0, Math.min(...outs.map((l: any) => colMemo[l.target])) - 1);
    });
    const minCol = Math.min(...nodes.map((n: any) => colMemo[n.id]));
    if (minCol > 0) nodes.forEach((n: any) => { colMemo[n.id] -= minCol; });

    const maxCol = Math.max(0, ...nodes.map((n: any) => colMemo[n.id]));

    const cols: any[] = [];
    nodes.forEach((n: any) => { const c = colMemo[n.id]; (cols[c] = cols[c] || []).push(n); });

    const gap = 6;
    const W = fixed ? Math.max(480, paneW) * grow : Math.max(960, Math.min(paneW ? paneW - 8 : 960, 2400));
    const shownIds = new Set<string>(nodes.map((n: any) => n.id));
    const outlined = (d: any) => !collapsedGroups.has(d.Id) && !foldedInto(d) && expandMode(d) === 'replace' && !shownIds.has(d.Id) && drawnMembers(d, shownIds).length > 0;
    const levels = (x: any, seen: Set<string>): number => Math.max(0, ...flowGroups()
      .filter((d: any) => d.Parent === x.Id && !seen.has(d.Id) && outlined(d))
      .map((d: any) => 1 + levels(d, new Set([...seen, d.Id]))));
    const outlines = flowGroups().filter(outlined);
    const outlineTop = outlines.length ? 14 + 13 * Math.max(...outlines.map((g: any) => levels(g, new Set([g.Id])))) : 0;
    const padTop = 22 + outlineTop, nodeW = 12, usableH = fixed ? Math.max(240, paneH * grow - 2 * padTop) : Math.max(520, Math.min(paneH || 0, 2400));
    const leftPad = 16, rightGutter = 232;
    const throughput = (id: string) => {
      let inSum = 0, outSum = 0;
      (incoming[id] || []).forEach((l: any) => { if (l.known !== false) inSum += l.value || 0; });
      (outgoing[id] || []).forEach((l: any) => { if (l.known !== false) outSum += l.value || 0; });
      return Math.max(nodeValue(id) || 0, inSum, outSum);
    };

    const maxTotal = Math.max(1, ...cols.map(cn => cn.reduce((s: number, n: any) => s + throughput(n.id), 0)));
    const pxPerUnit = usableH / maxTotal;
    const colX = (c: number) => leftPad + (maxCol > 0 ? c * ((W - leftPad - rightGutter - nodeW) / maxCol) : 0);

    const pos: any = {};
    const labelRow = 14;

    const labelY = (id: string, p: any) => {
      const out = stackTotal(id, 'out');
      return out > 0 ? p.y + stackStart(id) + out / 2 : p.y + p.h / 2;
    };
    // A link's pull on the layout.
    const wFloor = maxTotal / 1000;
    const linkW = (l: any) => Math.max(l.value || 0, wFloor);
    const bary = (id: string) => { let w = 0, s = 0; (incoming[id] || []).forEach((l: any) => { const sp = pos[l.source]; if (sp) { s += (sp.y + sp.h / 2) * linkW(l); w += linkW(l); } }); return w ? s / w : Infinity; };
    const obary = (id: string) => { let w = 0, s = 0; (outgoing[id] || []).forEach((l: any) => { const tp = pos[l.target]; if (tp) { s += (tp.y + tp.h / 2) * linkW(l); w += linkW(l); } }); return w ? s / w : Infinity; };

    // Stack a column in its current order; returns its bottom y.
    const placeColumn = (cn: any[], c: number) => {
      let y = padTop;
      cn.forEach((n: any) => {
        const h = known(n.id) ? Math.max(2, throughput(n.id) * pxPerUnit) : 3;
        const rowH = Math.max(h, legLine(n) ? labelRow * 2 : labelRow);
        pos[n.id] = { x: colX(c), y: y + (rowH - h) / 2, h, outOff: 0, inOff: 0 };
        y += rowH + gap;
      });
      return y;
    };

    const remainder = (id: string) => (id || '').includes('#unmeasured') ? 1 : 0;

    const cmp = (x: number, y: number) => x === y ? 0 : x - y;

    const tieBreak = (a: any, b: any) => (remainder(a.id) - remainder(b.id)) || (nodeValue(b.id) - nodeValue(a.id));

    const orderOf = () => cols.map(cn => (cn || []).map((n: any) => n.id).join(',')).join('|');
    for (let sweep = 0; sweep < 4; sweep++) {
      const before = orderOf();
      // Roots stack by size; other columns follow their feeders.
      cols.forEach((cn, c) => {
        if (c === 0) { if (sweep === 0) cn.sort((a: any, b: any) => tieBreak(a, b)); }
        else cn.sort((a: any, b: any) => cmp(bary(a.id), bary(b.id)) || tieBreak(a, b));
        placeColumn(cn, c);
      });
      for (let c = cols.length - 2; c >= 0; c--) {
        if (!cols[c]) continue;
        cols[c].sort((a: any, b: any) => cmp(bary(a.id), bary(b.id)) || cmp(obary(a.id), obary(b.id)) || tieBreak(a, b));
        placeColumn(cols[c], c);
      }
      if (orderOf() === before) break;
    }
    let bottom = padTop;
    cols.forEach((cn, c) => { bottom = Math.max(bottom, placeColumn(cn, c)); });
    const floor = Math.max(padTop + usableH, bottom - gap);

    const ribbonH = (l: any) => (l.known === false || l.value * pxPerUnit < 1.5) ? 1.5 : l.value * pxPerUnit;

    const stackTotal = (id: string, side: 'out' | 'in') =>
      (((side === 'out' ? outgoing[id] : incoming[id]) || []) as any[])
        .reduce((sum: number, l: any) => sum + ribbonH(l), 0);

    const stackStart = (id: string) => {
      const larger = Math.max(stackTotal(id, 'out'), stackTotal(id, 'in'));
      return Math.max(0, ((pos[id]?.h ?? 0) - larger) / 2);
    };

    const attachments = () => {
      const at = new Map<any, { from: number; to: number }>();
      const outOff: Record<string, number> = {}, inOff: Record<string, number> = {};
      [...links]
        .sort((a: any, b: any) =>
          (pos[a.target]?.y ?? 0) - (pos[b.target]?.y ?? 0) ||
          (pos[a.source]?.y ?? 0) - (pos[b.source]?.y ?? 0))
        .forEach((l: any) => {
          const sp = pos[l.source], tp = pos[l.target];
          if (!sp || !tp) return;
          const h = ribbonH(l);
          const so = outOff[l.source] ?? stackStart(l.source);
          const to = inOff[l.target] ?? stackStart(l.target);
          at.set(l, { from: sp.y + so + h / 2, to: tp.y + to + h / 2 });
          outOff[l.source] = so + h;
          inOff[l.target] = to + h;
        });
      return at;
    };

    const rowOf = (id: string) => Math.max(pos[id].h, labelRow);

    const separate = (cn: any[]) => {
      let y = padTop;
      cn.forEach((n: any) => {
        if (pos[n.id].y < y) pos[n.id].y = y;
        y = pos[n.id].y + rowOf(n.id) + gap;
      });
      const foot = y - gap;
      if (foot > floor) {
        let limit = floor;
        for (let i = cn.length - 1; i >= 0; i--) {
          const id = cn[i].id;
          if (pos[id].y + rowOf(id) > limit) pos[id].y = limit - rowOf(id);
          limit = pos[id].y - gap;
        }
        let top = padTop;   // and never above the top margin
        cn.forEach((n: any) => {
          if (pos[n.id].y < top) pos[n.id].y = top;
          top = pos[n.id].y + rowOf(n.id) + gap;
        });
      }
    };

    const relaxColumn = (c: number, side: 'out' | 'in') => {
      const cn = cols[c];
      if (!cn || !cn.length) return;
      const at = attachments();
      cn.forEach((n: any) => {
        const feeds = ((outgoing[n.id] || []) as any[]).length > 0;
        const ins = (incoming[n.id] || []) as any[];
        const soleFeeder = ins.length === 1;
        if (side === 'out' ? !feeds : feeds && !soleFeeder) return;
        const links = ((side === 'out' ? outgoing[n.id] : incoming[n.id]) || [])
          .map((l: any) => at.get(l)).filter(Boolean);
        if (!links.length) return;
        const theirs = links.map((a: any) => side === 'out' ? a.to : a.from);
        const mine = links.map((a: any) => side === 'out' ? a.from : a.to);
        const head = (xs: number[]) => Math.min(...xs);
        pos[n.id].y += head(theirs) - head(mine);
      });
      separate(cn);
    };

    for (let pass = 0; pass < 6; pass++) {
      for (let c = cols.length - 2; c >= 0; c--) relaxColumn(c, 'out');
      for (let c = 1; c < cols.length; c++) relaxColumn(c, 'in');
    }
    cols.forEach((cn: any[]) => { if (cn && cn.length) separate(cn); });
    bottom = Math.max(bottom, ...cols.filter(Boolean).flatMap((cn: any[]) => cn.map((n: any) => pos[n.id].y + rowOf(n.id))));

    const totalH = Math.ceil(Math.max(padTop + usableH, bottom)) + padTop;
    if (adaptive && grow === 1 && totalH > usableH * 1.1 + 2 * padTop && adaptiveStep < ADAPTIVE_STEPS.length - 1) { adaptiveStep++; draw(whole); return; }
    if (fixed && grow === 1 && paneH > 240 && totalH > paneH * 1.02) { draw(whole, totalH / paneH); return; }
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${totalH}`, width: W, height: totalH, class: 'sankey-svg', style: 'display:block' });
    const colors = ['#49f', '#4f9', '#fa4', '#f49', '#9f4', '#4ff', '#f94', '#a9f'];
    const kindOf: Record<string, string> = {};
    nodes.forEach((n: any) => { kindOf[n.id] = n.kind; });
    const feedsOut = new Set(links.map((l: any) => l.source));
    const tintOf = (id: string) => sourceColor(kindOf[id], !feedsOut.has(id)) || colors[colMemo[id] % colors.length];
    svg.addEventListener('click', () => { menu.close(); clearFocus(svg); });
    svg.addEventListener('dblclick', () => { if (drillTo) drill(null); });
    focusedNode = null;

    svg.addEventListener('contextmenu', (e: any) => {
      e.preventDefault?.();
      menu.open(e, [
        { label: 'The diagram', head: true },
        { label: 'Clear the trace', disabled: !focusedNode, run: () => clearFocus(svg) },
        { label: 'Fit to the page', run: () => (zoom as any)?.fit?.() },
        { label: 'Refresh', run: () => load() },
      ]);
    });

    const wires = ribbonStyle !== 'curved';
    const trunkOf = new Map<string, number>();
    if (wires) {
      const bySpan = new Map<string, Set<string>>();
      links.forEach((l: any) => {
        const s2 = pos[l.source], t2 = pos[l.target];
        if (!s2 || !t2) return;
        const key = `${s2.x + nodeW}|${t2.x}`;
        (bySpan.get(key) ?? bySpan.set(key, new Set()).get(key)!).add(l.source);
      });
      for (const [key, srcs] of bySpan) {
        const [left, right] = key.split('|').map(Number);
        const ordered = [...srcs].sort((a, b) => (pos[a]?.y ?? 0) - (pos[b]?.y ?? 0));
        ordered.forEach((src, i) =>
          trunkOf.set(`${src}|${key}`, left + (right - left) * (0.25 + 0.5 * (i + 0.5) / ordered.length)));
      }
    }

    nodes.forEach((n: any) => {
      if (!pos[n.id]) return;
      pos[n.id].outOff = stackStart(n.id);
      pos[n.id].inOff = stackStart(n.id);
    });
    let flowClipSeq = 0;
    links.sort((a: any, b: any) =>
      (pos[a.target]?.y ?? 0) - (pos[b.target]?.y ?? 0) ||
      (pos[a.source]?.y ?? 0) - (pos[b.source]?.y ?? 0)
    ).forEach((l: any) => {
      const s = pos[l.source], t = pos[l.target];
      if (!s || !t) return;
      const unknownLink = l.known === false;
      const idleLink = !unknownLink && l.value * pxPerUnit < 1.5;
      const h = (unknownLink || idleLink) ? 1.5 : l.value * pxPerUnit;
      const x1 = s.x + nodeW, x2 = t.x;
      const sTop = s.y + s.outOff, tTop = t.y + t.inOff;
      const color = l.unaccounted ? 'var(--muted)' : tintOf(l.source);
      const band = { x1, sTop, x2, tTop, h };
      if (wires) {
        const d = wirePath(ribbonStyle, { x1, sy: sTop + h / 2, x2, ty: tTop + h / 2, trunkX: trunkOf.get(`${l.source}|${x1}|${x2}`) ?? (x1 + x2) / 2 });
        const width = unknownLink || idleLink ? 1.5 : wireWidth(h);
        svg.appendChild(svgEl('path', {
          d, fill: 'none', 'fill-opacity': '0',
          stroke: unknownLink ? 'var(--muted)' : color, 'stroke-width': width,
          'stroke-opacity': unknownLink ? '0.5' : '0.85', 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
          class: 'flow-ribbon flow-wire', 'data-src': l.source, 'data-dst': l.target,
        }));
        if (animateFlow() && !unknownLink && !idleLink && !l.unaccounted) {
          const intensity = l.value / Math.max(1, maxTotal);
          const duration = Math.max(0.9, Math.min(6, 3.2 - intensity * 9));
          const stream = svgEl('path', {
            d, fill: 'none', stroke: 'var(--fg)', 'stroke-opacity': '0.55',
            'stroke-width': Math.max(1.2, width * 0.45), 'stroke-linecap': 'round', 'stroke-dasharray': '6 26',
            class: 'flow-stream', 'data-src': l.source, 'data-dst': l.target,
          });
          stream.style.animationDuration = `${duration.toFixed(2)}s`;
          svg.appendChild(stream);
        }
        s.outOff += h; t.inOff += h;
        return;
      }
      const ribbonPath = ribbonOutline(ribbonStyle, band);
      svg.appendChild(svgEl('path', {
        d: ribbonPath,
        fill: unknownLink ? 'var(--muted)' : color,
        'fill-opacity': unknownLink ? '0.35' : idleLink ? '0.55' : '0.3',
        class: 'flow-ribbon',
        'data-src': l.source, 'data-dst': l.target,
      }));

      if (animateFlow() && !unknownLink && !idleLink && !l.unaccounted) {
        const clipId = `fs${flowClipSeq++}`;
        const clip = svgEl('clipPath', { id: clipId });
        clip.appendChild(svgEl('path', { d: ribbonPath }));
        svg.appendChild(clip);

        const lanes = Math.max(1, Math.min(6, Math.round(h / 16)));
        const laneW = Math.max(1.5, Math.min(3.5, (h / lanes) * 0.4));
        const intensity = l.value / Math.max(1, maxTotal);
        const duration = Math.max(0.9, Math.min(6, 3.2 - intensity * 9));

        for (let i = 0; i < lanes; i++) {
          const f = (i + 0.5) / lanes;                       // this lane's position across the band
          const stream = svgEl('path', {
            d: lanePath(ribbonStyle, band, f),
            fill: 'none', stroke: color, 'stroke-opacity': lanes > 1 ? '0.42' : '0.5',
            'stroke-width': laneW,
            'stroke-linecap': 'round',
            'stroke-dasharray': '9 31',
            'clip-path': `url(#${clipId})`,
            class: 'flow-stream',
            'data-src': l.source, 'data-dst': l.target,
          });
          stream.style.animationDuration = `${duration.toFixed(2)}s`;
          stream.style.animationDelay = `${(-duration * (i / Math.max(1, lanes))).toFixed(2)}s`;
          svg.appendChild(stream);
        }
      }

      s.outOff += h; t.inOff += h;
    });

    const memberGroup: Record<string, any> = {};
    const groupById: Record<string, any> = {};
    flowGroups().forEach((g: any) => { groupById[g.Id] = g; (g.Members || []).forEach((m: string) => { memberGroup[m] = g; }); });

    // Outline around an expanded 'replace' group, with a collapse tab.
    outlines.forEach((g: any) => {
      const ids = drawnMembers(g, shownIds).filter(id => pos[id]);
      if (!ids.length) return;
      const lvl = levels(g, new Set([g.Id])), padX = 3 + 3 * lvl, padY = 3 + 13 * lvl;
      const cols: Record<string, { top: number, bottom: number, x: number }> = {};
      ids.forEach(id => {
        const p = pos[id], c = cols[p.x] || (cols[p.x] = { top: p.y, bottom: p.y + p.h, x: p.x });
        c.top = Math.min(c.top, p.y); c.bottom = Math.max(c.bottom, p.y + p.h);
      });
      const collapse = () => { toggleGroup(g); redrawBoth(); };
      Object.values(cols).forEach((c, i) => {
        const box = svgEl('rect', { x: c.x - padX, y: c.top - padY, width: nodeW + 2 * padX, height: c.bottom - c.top + 2 * padY, rx: 4,
          fill: 'none', stroke: 'var(--muted)', 'stroke-dasharray': '4 3', 'stroke-width': '1', 'pointer-events': 'stroke', class: 'flow-group-outline' });
        const t = svgEl('title'); t.textContent = `${g.Label || g.Id}. Click to collapse.`; box.appendChild(t);
        box.style.cursor = 'pointer'; box.addEventListener('click', collapse);
        svg.appendChild(box);
        if (i) return;
        const tab = svgEl('text', { x: c.x - padX, y: c.top - padY - 3, fill: 'var(--fg)', 'font-size': '10', 'font-weight': '600',
          'paint-order': 'stroke', stroke: 'var(--panel2)', 'stroke-width': '3', 'stroke-linejoin': 'round', class: 'flow-group-tab' });
        tab.textContent = `▾ ${g.Label || g.Id}`;
        const tt = svgEl('title'); tt.textContent = 'Click to collapse'; tab.appendChild(tt);
        tab.style.cursor = 'pointer'; tab.addEventListener('click', collapse);
        svg.appendChild(tab);
      });
    });

    const contradicted: { id: string, label: string, share: number }[] = [];
    nodes.forEach((n: any) => {
      const p = pos[n.id]; if (!p) return;
      const unknownNode = !known(n.id);
      const rect = svgEl('rect', {
        x: p.x, y: p.y, width: nodeW, height: p.h, rx: 2,
        fill: unknownNode ? 'var(--muted)' : tintOf(n.id),
        'fill-opacity': unknownNode ? '0.45' : '1',
        'data-node': n.id,
      });
      svg.appendChild(rect);
      if (n.partial && !unknownNode) {
        const shown = Math.min(p.h, Math.max(2, nodeValue(n.id) * pxPerUnit));
        if (p.h - shown > 0.5)
          svg.appendChild(svgEl('rect', { x: p.x, y: p.y + shown, width: nodeW, height: p.h - shown, fill: 'var(--muted)', 'fill-opacity': '0.45', 'pointer-events': 'none' }));
      }
      const lab = svgEl('text', {
        x: p.x + nodeW + 6, y: labelY(n.id, p), fill: 'var(--fg)', 'font-size': '11', 'font-weight': n.kind === 'outlet' ? '400' : '600',
        'dominant-baseline': 'middle', 'paint-order': 'stroke', stroke: 'var(--panel2)', 'stroke-width': '3', 'stroke-linejoin': 'round',
        'data-node': n.id,
      });
      const labGroup = svgEl('g', {});
      const explain = (text: string) => {
        const t = svgEl('title');
        t.textContent = text;
        labGroup.appendChild(t);
      };
      const inferredNode = n.derivation === 'inferred';
      lab.textContent = unknownNode ? `${n.label} · no data`
        : `${n.label}${legLine(n) ? '' : ' · ' + legReading(n)}${inferredNode ? ' · inferred' : ''}`;
      if (unknownNode) {
        lab.setAttribute('fill', 'var(--muted)');
        lab.setAttribute('font-style', 'italic');
        explain('Nothing measures this node, and no single path determines it. Bind a live source to it, or mark one of its feeders as "residual" to say where the remainder comes from.');
      }
      else if (inferredNode) {
        lab.setAttribute('font-style', 'italic');
        lab.setAttribute('fill-opacity', '0.85');
        explain('Nothing measures this node. The figure is what conservation requires: the load '
          + 'downstream is really being drawn, and the hierarchy you drew leaves exactly one path it could '
          + 'have arrived by. It is only as true as that hierarchy. Bind a source to measure it, or turn off '
          + '"Infer from a single supply path" under Energy roll-up to show no data instead.');
      }
      else if (n.imbalance != null) {
        lab.textContent += ' ⚠';
        const reading = nodeValue(n.id);
        const share = lifetimeEnergy ? null : contradictionShare(n, reading);
        if (share != null && share >= CONTRADICTION_SHARE) {
          lab.setAttribute('fill', 'var(--warn, #d08700)');
          lab.setAttribute('class', 'flow-contradicted');
          contradicted.push({ id: n.id, label: n.label, share });
        }
        explain(n.derivation === 'measured'
          ? `This node reports ${formatMeasure(reading, units)}, but ${formatMeasure(reading + n.imbalance, units)} `
            + `passes through it — ${formatMeasure(n.imbalance, units)} more than it accounts for. Its sensor is `
            + 'probably measuring one leg rather than the whole node (an inverter bound to its AC-load output '
            + 'while it also charges a battery), or a source is scaled wrongly. The bar is drawn to the '
            + 'throughput so the ribbons fit; the label is the reading.'
          : `This node passes ${formatMeasure(reading, units)} to what it feeds, but only `
            + `${formatMeasure(reading - n.imbalance, units)} arrives from its feeders — a shortfall of `
            + `${formatMeasure(n.imbalance, units)}, which no supply accounts for.`
            + (measured() === 'energy'
              ? ' On lifetime energy this is expected: these counters started at different times and cannot be compared. Switch to "Energy", where every figure covers the same window.'
              : ' Check that the feeders into this node are all wired and reporting.'));
      }
      const legs = unknownNode ? null : legLine(n);
      if (legs) {
        const name = lab.textContent || '';
        const x = lab.getAttribute('x') || '0';
        lab.textContent = '';
        // One line per leg where it fits.
        const lines = p.h >= labelRow * (1 + legs.length) ? legs : [legs.join(' · ')];
        lab.appendChild(Object.assign(svgEl('tspan', { x, dy: `${-0.6 * lines.length}em` }), { textContent: name }));
        lines.forEach((line: string) => lab.appendChild(Object.assign(svgEl('tspan', { x, dy: '1.2em', 'font-weight': '400' }), { textContent: line })));
      }
      labGroup.appendChild(lab);
      svg.appendChild(labGroup);

      const card = (readings: any[]) => {
        const rows: any[] = [];
        rows.push(el('div', { class: 'nh-title', text: n.label }));
        rows.push(el('div', { class: 'nh-sub', text: `${n.kind || 'node'} · ${n.id}` }));
        if (n.description) rows.push(el('div', { class: 'nh-description', text: n.description }));
        rows.push(el('div', { class: 'nh-value' + (unknownNode ? ' nh-unknown' : '') },
          unknownNode ? 'no data' : legReading(n),
          el('span', { class: 'nh-metric', text: ' ' + metricLabel(metricSel.value).toLowerCase() })));
        if (!unknownNode && n.derivation && n.derivation !== 'measured')
          rows.push(el('div', { class: n.derivation === 'inferred' ? 'nh-warn' : 'desc', style: { margin: '2px 0 0' } },
            n.derivation === 'inferred'
              ? 'inferred — nothing measures this; conservation leaves one path it could have come by'
              : 'summed from what it feeds'));
        if (n.partial)
          rows.push(el('div', { class: 'nh-warn', text: 'not every feeder is reporting' }));
        if (n.imbalance != null)
          rows.push(el('div', { class: 'nh-warn', text: `${formatMeasure(n.imbalance, units)} more leaves than arrives` }));
        if (n.throughput != null)
          rows.push(el('div', { class: 'desc', style: { margin: '2px 0 0' },
            text: `its sensor covers this leg; ${formatMeasure(n.throughput, units)} passes through the node` }));
        rows.push(...readings);

        const side = (title: string, ls: any[], other: (l: any) => string) => {
          if (!ls.length) return;
          rows.push(el('div', { class: 'nh-head', text: title }));
          ls.forEach((l: any) => rows.push(el('div', { class: 'nh-row' },
            el('span', { class: 'nh-name', text: byId[other(l)]?.label || other(l) }),
            el('span', { class: 'nh-num', text: l.known === false ? '—' : formatMeasure(l.value, units) }))));
        };
        side('Fed by', incoming[n.id] || [], (l: any) => l.source);
        side('Feeds', outgoing[n.id] || [], (l: any) => l.target);

        return rows;
      };
      [rect, lab].forEach((elm: any) => {
        elm.addEventListener('contextmenu', (e: any) => nodeMenu(e, n));
        elm.addEventListener('dblclick', (e: any) => {
          e.preventDefault?.();
          e.stopPropagation?.();
          menu.close();
          if (drillTo === n.id) { drill((incoming[n.id] || [])[0]?.source || null); return; }
          if ((outgoing[n.id] || []).length) drill(n.id);
        });
        elm.addEventListener('mouseenter', (e: any) => showNodeCard(sec, e, withReadings(n.id, card)));
        elm.addEventListener('mousemove', (e: any) => moveNodeCard(e));
        elm.addEventListener('mouseleave', hideNodeCard);
      });

      if (!(n.group || memberGroup[n.id] || groupById[n.id])) {
        [rect, lab].forEach((elm: any) => {
          elm.style.cursor = 'pointer';
          elm.addEventListener('click', (e: any) => nodeMenu(e, n));
        });
      }

      const anchorOf = groupById[n.id] && (groupById[n.id].Members || []).length ? groupById[n.id] : null;
      const grp = n.group ? groupById[n.id] : (memberGroup[n.id] || anchorOf);
      if (grp) {
        const toggle = () => { toggleGroup(grp); redrawBoth(); };
        [rect, lab].forEach(elm => { elm.style.cursor = 'pointer'; elm.addEventListener('click', toggle); });
        const hint = svgEl('title');
        hint.textContent = n.group && !n.expanded ? `${n.label}: ${(grp.Members || []).length} node(s). Click to expand.`
          : grp.Id === n.id ? `${grp.Label || grp.Id}. Click to collapse.`
          : `In ${grp.Label || grp.Id}. Click to collapse.`;
        rect.appendChild(hint);
        if (n.group || anchorOf) lab.textContent = (n.group && !n.expanded ? '▸ ' : '▾ ') + lab.textContent;
      }
    });

    const unknownCount = nodes.filter((n: any) => !known(n.id)).length;
    count.textContent = `${nodes.length} node(s) · ${links.length} link(s)`
      + (unknownCount ? ` · ${unknownCount} with no data` : '')
      + (emptied.hidden ? ` · ${emptied.hidden} small hidden` : '')
      + (folded.hidden ? ` · ${folded.hidden} with no data hidden` : '');
    count.title = unknownCount
      ? 'These nodes have no source. Add one, or set a feeder to residual.'
      : '';
    const taggedById = new Map<string, any>(nodes.map((n: any) => [n.id, n]));
    const applyTag = (tag: string | null) => {
      if (tag) focusTag(svg, taggedById, tag); else clearFocus(svg);
      syncPanels();
      const fresh = tagToggles(nodes, svg, applyTag);
      if (fresh && tagRow.parentNode) { tagRow.replaceWith(fresh); tagRow = fresh; }
    };
    let tagRow = tagToggles(nodes, svg, applyTag) as any;
    if (tagRow) {
      controls.appendChild(tagRow);
      viewSection('Tags', controls);
      if (activeTag) focusTag(svg, taggedById, activeTag);
    }

    if (fixed) {
      svg.setAttribute('width', '100%');
      svg.setAttribute('height', '100%');
      stage = el('div', { class: 'flow-stage' }, svg);
      wrap.appendChild(stage);
      wrap.style.minHeight = '';
      return;
    }

    if (withheldSources.length) wrap.appendChild(withheldBanner(withheldSources));
    if (contradicted.length) wrap.appendChild(contradictionBanner(contradicted, (id) => focusPath(svg, incoming, id)));

    const scroll = el('div', { style: { overflow: 'auto', border: '1px solid var(--line)', borderRadius: '6px' } });
    scroll.appendChild(svg);
    stage = el('div', { class: 'flow-stage' }, scroll, menu.el);
    wrap.appendChild(stage);

    zoom = attachZoom(scroll, svg, W, totalH, true, undefined, 0.8);
    if (keptView && !refit) zoom.setView(keptView);
    refit = false;

    const zoomBtn = (label: string, title: string, act: () => void) => {
      const b = btn(label);
      b.title = title;
      b.onclick = act;
      return b;
    };
    stage.appendChild(el('div', { class: 'flow-zoom' },
      zoomBtn('+', 'Zoom in', () => (zoom as any).zoomBy(1.2)),
      zoomBtn('−', 'Zoom out', () => (zoom as any).zoomBy(1 / 1.2)),
      zoomBtn('⤢', 'Fit the diagram to the page', () => (zoom as any).fit())));

    const hints = el('div', { class: 'desc flow-gestures', style: { margin: '4px 2px 0', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } });
    const fitBtn = btn('Fit');
    fitBtn.onclick = () => (zoom as any).fit();
    fitBtn.style.padding = '1px 8px';
    fitBtn.style.fontSize = '11px';
    hints.appendChild(fitBtn);
    hints.appendChild(el('span', { class: 'on-touch', text: 'Swipe to pan · pinch to zoom.' }));
    hints.appendChild(el('span', { class: 'on-mouse', text: 'Drag to pan · Ctrl/⌘ + scroll to zoom.' }));
    wrap.appendChild(hints);
    wrap.style.minHeight = '';
  };

  // --- EnergyFlow settings
  const renderSettings = () => {
    const flow = ensure(state.data, 'EnergyFlow', {});
    migrateEnergyFlow(flow);
    const agg = ensure(flow, 'Aggregation', {});
    const body = settingsPage.body;
    body.innerHTML = '';

    const bar3 = el('div', { class: 'ld-toolbar' });
    const save = btn('Save', 'primary');
    save.onclick = () => saveConfig(load);
    bar3.append(save); body.appendChild(bar3);

    // MQTT export of the hierarchy (#164).
    body.appendChild(el('h3', { text: 'MQTT export', style: { margin: '14px 0 4px' } }));
    const exportRow = el('div', { class: 'ld-toolbar' });
    const topicIn = el('input', { type: 'text', placeholder: '{parent}/energyflow/{id}', style: { width: '280px' } });
    topicIn.value = flow.MqttTopicTemplate || '';
    topicIn.disabled = !flow.MqttExport;
    topicIn.onchange = () => { flow.MqttTopicTemplate = topicIn.value.trim() || undefined; refreshDirty(); };
    const expChk = el('input', { type: 'checkbox' }); expChk.checked = !!flow.MqttExport;
    expChk.onchange = () => { flow.MqttExport = expChk.checked; topicIn.disabled = !expChk.checked; refreshDirty(); };
    exportRow.append(el('label', {}, expChk, ' Export tiers to MQTT'), el('span', { class: 'desc', style: { margin: '0' }, text: 'Topic:' }), topicIn);
    body.appendChild(exportRow);
    body.appendChild(templateHelp(topicIn, ['parent', 'id', 'label', 'kind', 'metric', 'units'], { blankTemplate: '{parent}/energyflow/{id}' }));

    // How the energy roll-up is accumulated, and when the day ends.
    body.appendChild(el('h3', { text: 'Energy roll-up', style: { margin: '14px 0 4px' } }));
    body.appendChild(el('div', { class: 'desc' },
      'Daily totals re-base every node and outlet at the same moment, so the figures can be compared and summed. '
      + 'Lifetime counters can’t: a PDU’s has run since it was commissioned, a node’s since you bound it. '
      + 'Draw the diagram with Show → “Energy”.'));

    const aggRow = el('div', { class: 'ld-toolbar' });

    const trackChk = el('input', { type: 'checkbox' }) as HTMLInputElement;
    trackChk.checked = agg.TrackPeriods !== false;   // defaults on
    const zoneSel = el('select', { style: { minWidth: '200px' } }) as HTMLSelectElement;
    const hourSel = el('select') as HTMLSelectElement;
    for (let h = 0; h < 24; h++) hourSel.appendChild(el('option', { value: String(h), text: String(h).padStart(2, '0') + ':00' }));
    hourSel.value = String(agg.PeriodStartHour || 0);

    const zoneNode = (state.schema || []).find((n: any) => n.key === 'EnergyFlow')?.properties
      ?.find((n: any) => n.key === 'Aggregation')?.properties?.find((n: any) => n.key === 'PeriodTimeZone');
    const zones: string[] = zoneNode?.enumValues || [''];
    zones.forEach(z => zoneSel.appendChild(el('option', { value: z, text: z || '(server’s own zone)' })));
    zoneSel.value = agg.PeriodTimeZone || '';

    const syncAgg = () => {
      zoneSel.disabled = hourSel.disabled = !trackChk.checked;
      agg.TrackPeriods = trackChk.checked;
      agg.PeriodTimeZone = zoneSel.value || undefined;
      agg.PeriodStartHour = Number(hourSel.value) || undefined;
      refreshDirty();
      showDayNote();
    };
    trackChk.onchange = zoneSel.onchange = hourSel.onchange = syncAgg;
    zoneSel.disabled = hourSel.disabled = !trackChk.checked;

    aggRow.append(
      el('label', {}, trackChk, ' Track daily totals'),
      el('span', { class: 'desc', style: { margin: '0' }, text: 'Day ends at:' }), hourSel, zoneSel);
    body.appendChild(aggRow);

    const clock = el('div', { class: 'desc' }) as HTMLElement;
    body.appendChild(clock);
    api('/api/time').then((r: any) => {
      const t = r.body; if (!t || !t.ok || !t.host || !t.period) return;
      const p = t.period;
      clock.textContent = `Server clock: ${String(t.host.time).replace('T', ' ').slice(0, 19)} (${t.host.zone}). `
        + (p.tracked
          ? `Current day ${p.key}, next rollover ${String(p.nextRolloverLocal).replace('T', ' ').slice(0, 16)} ${p.zone}.`
          : 'Daily totals are off, so “Energy” has nothing to draw.');
      if (p.tracked && !p.resolved) {
        clock.textContent += ` The saved zone "${p.configured}" does not exist on the server — it is using ${p.zone}.`;
        clock.style.color = 'var(--bad, #d05a5a)';
      } else if (p.tracked && !p.configured) {
        clock.textContent += ' No zone set, so the server’s own is used — usually UTC in a container.';
        clock.style.color = 'var(--warn, #d08700)';
      }
    }).catch(() => { });

    body.appendChild(el('h3', { text: 'What the diagram may state', style: { margin: '14px 0 4px' } }));

    const inferRow = el('div', { class: 'desc' }) as HTMLElement;
    const inferChk = el('input', { type: 'checkbox' }) as HTMLInputElement;
    inferChk.checked = flow.InferFromConservation !== false;   // defaults on
    inferChk.onchange = () => { flow.InferFromConservation = inferChk.checked ? undefined : false; refreshDirty(); };
    inferRow.append(el('label', {}, inferChk,
      ' Show what an unmeasured node must be supplying when it is the only feeder, labelled “inferred”'));
    body.appendChild(inferRow);

    const aggIntegrate = el('div', { class: 'desc' }) as HTMLElement;
    const intChk = el('input', { type: 'checkbox' }) as HTMLInputElement;
    intChk.checked = !!agg.Enabled;
    intChk.onchange = () => { agg.Enabled = intChk.checked; refreshDirty(); };
    aggIntegrate.append(el('label', {}, intChk,
      ' Work out kWh for nodes that report only watts'));
    body.appendChild(aggIntegrate);

    body.appendChild(el('h3', { text: 'Circuit alerts', style: { margin: '14px 0 4px' } }));
    const alertCfg = ensure(flow, 'CircuitAlerts', {});
    const alertChk = el('input', { type: 'checkbox' }) as HTMLInputElement;
    const alertAt = el('input', { type: 'number', min: '1', max: '200', step: '1', style: { width: '80px' } }) as HTMLInputElement;
    alertChk.checked = alertCfg.Enabled !== false;   // defaults on
    alertAt.value = String(alertCfg.Percent ?? 100);
    alertAt.disabled = !alertChk.checked;
    alertChk.onchange = () => { alertCfg.Enabled = alertChk.checked; alertAt.disabled = !alertChk.checked; refreshDirty(); };
    alertAt.onchange = () => {
      alertCfg.Percent = Math.min(200, Math.max(1, Math.round(Number(alertAt.value)) || 100));
      alertAt.value = String(alertCfg.Percent);
      refreshDirty();
    };
    body.appendChild(el('div', { class: 'ld-toolbar' },
      el('label', {}, alertChk, ' Alert when a circuit reaches'), alertAt,
      el('span', { class: 'desc', style: { margin: '0' }, text: '% of its breaker or wire rating' })));

    body.appendChild(el('div', { class: 'desc', style: { marginTop: '14px' } },
      '“Hide empty”, “Hide small”, “Unmeasured load” and “Animate flow” are on the Flow page and saved per browser.'));
  };

  // --- Hierarchy editor
  const colors = ['#4f8cff', '#46c46a', '#fa4', '#f49', '#9f4', '#4ff'];
  const NW = 190, NH = 46;

  const renderEditor = () => {
    if (ed._cleanup) ed._cleanup();
    const flow = ensure(state.data, 'EnergyFlow', {});
    migrateEnergyFlow(flow);
    const customNodes = ensure(flow, 'Nodes', []);
    const links = ensure(flow, 'Links', []);
    ed.innerHTML = '';

    ed.appendChild(el('div', { class: 'desc', text: 'Drag a node onto another to make that one its only feeder. Drag a node’s right ● onto another to add a feed. Click ✕ on a link to remove it, double-click a node to rename it. Dashed PDU to outlet links are automatic.' }));

    const bar2 = el('div', { class: 'ld-toolbar' });
    const save = btn('Save', 'primary');
    save.onclick = () => saveConfig(load);
    bar2.append(save); ed.appendChild(bar2);

    // Candidate nodes (from the built graph + custom defs).
    const cand = flowCandidates(lastGraph, customNodes);
    const nm = (id: string): string => (cand.get(id) || {}).label || id;
    const byLabel = (a: string, b: string) => (cand.get(a).label || a).localeCompare(cand.get(b).label || b);

    const autoParent = (id: string) => { const m = /^outlet:(.+):\d+$/.exec(id); return m ? 'pdu:' + m[1] : null; };

    // Edges: Links, plus PDU to outlet.
    const customTo = new Set(links.map((l: any) => l.To));
    const edges: any[] = [];
    cand.forEach((c: any) => { const ap = autoParent(c.id); if (ap && cand.has(ap) && !customTo.has(c.id)) edges.push({ from: ap, to: c.id, custom: false }); });
    links.forEach((l: any) => { if (cand.has(l.From) && cand.has(l.To)) edges.push({ from: l.From, to: l.To, custom: true, ref: l }); });

    const incoming: any = {}, outgoing: any = {};
    cand.forEach((_: any, id: string) => { incoming[id] = []; outgoing[id] = []; });
    edges.forEach(e => { outgoing[e.from].push(e); incoming[e.to].push(e); });
    const colMemo: any = {};
    const col = (id: string, seen?: Set<string>): number => {
      if (colMemo[id] != null) return colMemo[id];
      seen = seen || new Set(); if (seen.has(id)) return 0; seen.add(id);
      const ins = incoming[id] || [];
      const c = ins.length ? Math.max(...ins.map((e: any) => col(e.from, seen) + 1)) : 0;
      seen.delete(id); return colMemo[id] = c;
    };
    [...cand.keys()].forEach(id => col(id));
    const colX: any = {};
    [...cand.keys()].sort((a, b) => colMemo[b] - colMemo[a]).forEach(id => {
      const outs = outgoing[id] || [];
      const placed = outs.map((e: any) => colX[e.to]).filter((c: any) => typeof c === 'number');
      colX[id] = placed.length ? Math.max(0, Math.min(...placed) - 1) : colMemo[id];
    });
    const minC = Math.min(...([...cand.keys()].map(id => colX[id]) as number[]));
    if (minC > 0) [...cand.keys()].forEach(id => { colX[id] -= minC; });
    // Whether from→to creates a loop.
    const reaches = (a: string, b: string) => { const stack = [a], seen = new Set(); while (stack.length) { const x = stack.pop()!; if (x === b) return true; if (seen.has(x)) continue; seen.add(x); (outgoing[x] || []).forEach((e: any) => stack.push(e.to)); } return false; };

    // Stack each column; order by the feeders' average position.
    const padX = 22, padY = 18, rowGap = 16, step = NW + 96;
    const cols: any[] = [];
    [...cand.keys()].forEach(id => { const c = colX[id]; (cols[c] = cols[c] || []).push(id); });
    const pos: any = {};
    const bary = (id: string) => { const ins = incoming[id] || []; if (!ins.length) return 1e9; let s = 0, w = 0; ins.forEach((e: any) => { const p = pos[e.from]; if (p) { s += p.y + NH / 2; w++; } }); return w ? s / w : 1e9; };
    cols.forEach((ids, c) => {
      if (c === 0) ids.sort((a: string, b: string) => (cand.get(a).kind === 'pdu' ? 0 : 1) - (cand.get(b).kind === 'pdu' ? 0 : 1) || byLabel(a, b));
      else ids.sort((a: string, b: string) => (bary(a) - bary(b)) || byLabel(a, b));
      let y = padY;
      ids.forEach((id: string) => { pos[id] = { x: padX + c * step, y }; y += NH + rowGap; });
    });

    const W = Math.max(640, ...[...cand.keys()].map(id => pos[id].x + NW + padX));
    const H = Math.max(260, ...[...cand.keys()].map(id => pos[id].y + NH + padY));
    const scroll = el('div', { style: { overflow: 'auto', border: '1px solid var(--line)', borderRadius: '6px', marginTop: '10px', maxHeight: '72vh' } });
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, style: 'background:var(--panel2); display:block' });
    scroll.appendChild(svg); ed.appendChild(scroll);
    ed.appendChild(el('div', { class: 'desc', style: { margin: '4px 2px 0', fontSize: '11px' }, text: 'Drag the canvas background to pan · scroll to move · Ctrl/⌘ + scroll to zoom · drag a node onto another to set its feeder · drag a node’s ● onto another to add a feed.' }));
    const detachZoom = attachZoom(scroll, svg, W, H, false, undefined, 0.85);
    const defs = svgEl('defs', {}); svg.appendChild(defs);
    [['fh-arrow', 'var(--faint)'], ['fh-arrow-c', '#7cc0ff']].forEach(([id, fill]) => {
      const mk = svgEl('marker', { id, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' });
      mk.appendChild(svgEl('path', { d: 'M0,0 L10,5 L0,10 z', fill })); defs.appendChild(mk);
    });
    const edgeLayer = svgEl('g', {}); svg.appendChild(edgeLayer);
    const nodeLayer = svgEl('g', {}); svg.appendChild(nodeLayer);

    const edgeD = (a: any, b: any) => { const x1 = a.x + NW, y1 = a.y + NH / 2, x2 = b.x, y2 = b.y + NH / 2, xc = (x1 + x2) / 2; return `M${x1},${y1} C${xc},${y1} ${xc},${y2} ${x2},${y2}`; };
    edges.forEach(e => {
      const a = pos[e.from], b = pos[e.to];
      if (!a || !b) return;   // nothing to draw between a node that was never placed
      edgeLayer.appendChild(svgEl('path', { d: edgeD(a, b), fill: 'none', stroke: e.custom ? '#5ab0ff' : 'var(--faint)', 'stroke-width': e.custom ? 3.5 : 2, 'stroke-opacity': e.custom ? '0.95' : '0.7', 'stroke-dasharray': e.custom ? '' : '5 4', 'marker-end': `url(#${e.custom ? 'fh-arrow-c' : 'fh-arrow'})`, 'pointer-events': 'none' }));
      if (e.custom) {
        edgeLayer.appendChild(svgEl('path', { class: 'flow-line', d: edgeD(a, b), fill: 'none', stroke: '#eaf5ff', 'stroke-opacity': '0.95', 'stroke-width': '3.4', 'stroke-linecap': 'round', 'stroke-dasharray': '8 10', 'pointer-events': 'none' }));
        const mx = (a.x + NW + b.x) / 2, my = (a.y + b.y) / 2 + NH / 2;
        const del = svgEl('text', { x: mx, y: my, 'text-anchor': 'middle', 'dominant-baseline': 'middle', fill: 'var(--bad)', 'font-size': '15', style: 'cursor:pointer' });
        del.textContent = '✕'; del.onclick = () => { const i = links.indexOf(e.ref); if (i >= 0) links.splice(i, 1); toast(`${nm(e.from)} → ${nm(e.to)} removed.`, true); renderEditor(); };
        edgeLayer.appendChild(del);
      }
    });

    const nodeG: any = {};
    [...cand.values()].forEach((c: any) => {
      const p = pos[c.id], color = colors[col(c.id) % colors.length];
      const g = svgEl('g', { transform: `translate(${p.x},${p.y})`, style: 'cursor:default' }); g.dataset.id = c.id;
      g.appendChild(svgEl('rect', { width: NW, height: NH, rx: 7, fill: 'var(--panel)', stroke: color, 'stroke-width': 2 }));
      const t1 = svgEl('text', { x: 11, y: 19, fill: 'var(--fg)', 'font-size': '12', 'font-weight': '600' }); t1.textContent = c.label.length > 26 ? c.label.slice(0, 25) + '…' : c.label; g.appendChild(t1);
      const t2 = svgEl('text', { x: 11, y: 35, fill: 'var(--muted)', 'font-size': '10' }); t2.textContent = c.id; g.appendChild(t2);
      g.appendChild(svgEl('circle', { cx: NW, cy: NH / 2, r: 7, fill: color, style: 'cursor:crosshair', 'data-port': c.id }));
      if (c.custom) {
        const rm = svgEl('text', { x: NW - 13, y: 15, fill: 'var(--bad)', 'font-size': '13', style: 'cursor:pointer', 'data-rm': c.id }); rm.textContent = '✕'; g.appendChild(rm);
        // Rename in place: double-click the node to relabel it.
        t1.setAttribute('title', 'Double-click to rename'); g.style.cursor = 'pointer';
        g.addEventListener('dblclick', (e: any) => {
          e.preventDefault();
          const node = customNodes.find((n: any) => n.Id === c.id); if (!node) return;
          const next = window.prompt(`Rename “${node.Label || node.Id}” (ID ${node.Id} is unchanged)`, node.Label || node.Id);
          if (next == null) return; // cancelled
          node.Label = next.trim() || node.Id;
          toast(`Renamed to ${node.Label}. Save the hierarchy to keep it.`, true);
          renderEditor();
        });
      }
      nodeLayer.appendChild(g); nodeG[c.id] = g;
    });

    const toUser = (cx: number, cy: number) => {
      try { return new DOMPoint(cx, cy).matrixTransform(svg.getScreenCTM().inverse()); } catch { return { x: cx, y: cy }; }
    };
    let linkFrom: any = null, tempLine: any = null, hovered: any = null;
    // Dragging a node itself, to drop it on whatever should feed it.
    let dragNode: any = null, dragFrom: any = null, dragging = false, dragLine: any = null;
    let panStart: any = null, panning = false;
    scroll.style.cursor = 'grab';
    const highlight = (id: any) => {
      if (id === hovered) return;
      if (hovered && nodeG[hovered]) { const rc = nodeG[hovered].querySelector('rect'); rc.setAttribute('stroke', colors[col(hovered) % colors.length]); rc.setAttribute('stroke-width', '2'); }
      hovered = id;
      if (hovered && nodeG[hovered]) { const rc = nodeG[hovered].querySelector('rect'); rc.setAttribute('stroke', '#46c46a'); rc.setAttribute('stroke-width', '3'); }
    };
    const targetUnder = (cx: number, cy: number, self?: any) => { const hit: any = document.elementFromPoint(cx, cy); const gn = hit && hit.closest && hit.closest('g[data-id]'); return gn && gn.dataset.id !== (self ?? linkFrom) ? gn.dataset.id : null; };

    const setParent = (child: string, parent: string) => {
      if (child === parent) return;
      if (feedsNothing((cand.get(parent) || {}).kind)) {
        toast(`${nm(parent)} is a load, and a load does not feed anything. If it is a circuit that feeds ${nm(child)}, set its kind to Breaker.`, false);
        return;
      }
      if (reaches(child, parent)) { toast(`${nm(parent)} is already downstream of ${nm(child)} — that would be a loop.`, false); return; }
      if (links.some((l: any) => l.From === parent && l.To === child)) { toast(`${nm(parent)} already feeds ${nm(child)}.`, false); return; }

      const existing = links.filter((l: any) => l.To === child);
      if (existing.length && !confirm(
        `${nm(child)} is already fed by ${existing.map((l: any) => nm(l.From)).join(', ')}.\n\n`
        + `Replace that with ${nm(parent)}?\n\n`
        + `To keep both, cancel and drag ${nm(parent)}’s ● onto ${nm(child)} instead.`)) return;
      existing.forEach((l: any) => { const i = links.indexOf(l); if (i >= 0) links.splice(i, 1); });

      const derived = autoParent(child);
      links.push({ From: parent, To: child });
      toast(existing.length ? `${nm(parent)} now feeds ${nm(child)}, in place of ${existing.map((l: any) => nm(l.From)).join(', ')}.`
          : derived && derived !== parent ? `${nm(parent)} now feeds ${nm(child)}, in place of the derived ${nm(derived)} link.`
          : `${nm(parent)} now feeds ${nm(child)}.`, true);
      renderEditor();
    };
    const onDown = (e: any) => {
      const portId = e.target.getAttribute && e.target.getAttribute('data-port');
      const rmId = e.target.getAttribute && e.target.getAttribute('data-rm');
      if (rmId) { const i = customNodes.findIndex((n: any) => n.Id === rmId); if (i >= 0) customNodes.splice(i, 1); for (let j = links.length - 1; j >= 0; j--) if (links[j].From === rmId || links[j].To === rmId) links.splice(j, 1); renderEditor(); return; }
      if (portId) { linkFrom = portId; tempLine = svgEl('path', { d: '', fill: 'none', stroke: '#5ab0ff', 'stroke-width': 2, 'stroke-dasharray': '4 3', 'pointer-events': 'none' }); edgeLayer.appendChild(tempLine); e.preventDefault(); return; }
      const onNode = e.target.closest ? e.target.closest('g[data-id]') : null;
      if (onNode && onNode.dataset && onNode.dataset.id) {
        dragNode = onNode.dataset.id;
        dragFrom = { x: e.clientX, y: e.clientY };
        e.preventDefault();
        return;
      }
      panStart = { x: e.clientX, y: e.clientY, sl: scroll.scrollLeft, st: scroll.scrollTop };
      e.preventDefault();   // don't rubber-band-select node labels while dragging
    };
    const onMove = (e: any) => {
      if (dragNode) {
        if (!dragging && Math.hypot(e.clientX - dragFrom.x, e.clientY - dragFrom.y) <= 4) return;
        if (!dragging) {
          dragging = true;
          scroll.style.cursor = 'grabbing';
          dragLine = svgEl('path', { d: '', fill: 'none', stroke: '#46c46a', 'stroke-width': 2, 'stroke-dasharray': '4 3', 'pointer-events': 'none' });
          edgeLayer.appendChild(dragLine);
        }
        const u = toUser(e.clientX, e.clientY), a = pos[dragNode];
        dragLine.setAttribute('d', `M${u.x},${u.y} L${a.x},${a.y + NH / 2}`);
        highlight(targetUnder(e.clientX, e.clientY, dragNode));
        return;
      }
      if (panStart && !linkFrom) {
        const dx = e.clientX - panStart.x, dy = e.clientY - panStart.y;
        if (panning || Math.hypot(dx, dy) > 4) {
          panning = true; scroll.style.cursor = 'grabbing';
          scroll.scrollLeft = panStart.sl - dx; scroll.scrollTop = panStart.st - dy;
        }
        return;
      }
      if (!linkFrom) return;
      const u = toUser(e.clientX, e.clientY), a = pos[linkFrom];
      tempLine.setAttribute('d', `M${a.x + NW},${a.y + NH / 2} L${u.x},${u.y}`);
      highlight(targetUnder(e.clientX, e.clientY));
    };
    const onUp = (e: any) => {
      if (dragNode) {
        const child = dragNode, tgt = dragging ? targetUnder(e.clientX, e.clientY, dragNode) : null;
        if (dragLine) dragLine.remove();
        dragLine = null; dragNode = null; dragging = false;
        scroll.style.cursor = 'grab';
        highlight(null);
        if (tgt) setParent(child, tgt);
        return;
      }
      if (panStart) { const wasPanning = panning; panStart = null; panning = false; scroll.style.cursor = 'grab'; if (wasPanning) return; }
      if (!linkFrom) return;
      const src = linkFrom, tgt = targetUnder(e.clientX, e.clientY);
      if (tempLine) tempLine.remove(); linkFrom = null; highlight(null);
      if (!tgt || src === tgt) return;
      if (feedsNothing((cand.get(src) || {}).kind)) { toast(`${nm(src)} is a load, and a load does not feed anything. If it is a circuit, set its kind to Breaker.`, false); return; }
      if (reaches(tgt, src)) { toast('That would create a feeder loop.', false); return; }
      if (links.some((l: any) => l.From === src && l.To === tgt)) { toast('That feed already exists.', false); return; }
      links.push({ From: src, To: tgt });
      toast(`${nm(src)} → ${nm(tgt)} added.`, true);
      renderEditor();
    };
    svg.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    ed._cleanup = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); detachZoom(); };
  };

  const load = async () => {
    let path = withInstance('/api/flow', instSel);
    if (measured() && measured() !== 'realpower') path += (path.includes('?') ? '&' : '?') + 'metric=' + measured();
    const past = historyQuery(hist);
    if (past) path += (path.includes('?') ? '&' : '?') + past.slice(1);
    const [r, w] = await Promise.all([api(path), fixed ? { body: null } as any : api('/api/flow/withheld')]);
    withheldSources = (w.body && w.body.ok && w.body.sources) || [];
    if (!r.body.ok) { hideNodeCard(); flowMap.drop(); wrap.innerHTML = '<div class="desc" style="color:var(--bad)">' + (r.body.message || 'Could not load flow data.') + '</div>'; count.textContent = ''; lastGraph = null; redrawSubPages(); return; }
    hist.setNote(historyNote(r.body));
    lastGraph = priced(r.body);
    draw(lastGraph);
    redrawSubPages();
  };
  refresh.onclick = load;

  const redrawSubPages = () => {
    if (edPage.sec.classList.contains('active')) renderEditor();
    if (treePage.sec.classList.contains('active')) renderTree();
  };

  const openSubPage = async (page: any, render: () => void) => {
    activate(page.link, page.sec);
    if (!lastGraph) await load();
    render();
  };
  treePage.link.onclick = () => openSubPage(treePage, renderTree);
  edPage.link.onclick = () => openSubPage(edPage, renderEditor);
  settingsPage.link.onclick = () => { activate(settingsPage.link, settingsPage.sec); renderSettings(); };

  const syncLive = liveWhileActive(sec,
    () => 'flow:' + (measured() || 'realpower') + (instSel.get() ? '|' + instSel.get() : ''),
    (live: any) => {
      if (hist.day() || !live || !live.ok) return;
      const body = priced(live);
      if (menu.isOpen() || busyInSection(sec)) { heldGraph = body; return; }
      if (zoom?.busy?.()) { heldGraph = body; drawWhenStill(); return; }
      lastGraph = body;
      draw(body);
    });

  let stillTimer: any = null;
  const drawWhenStill = () => {
    if (stillTimer) return;
    stillTimer = setInterval(() => {
      if (!heldGraph) { clearInterval(stillTimer); stillTimer = null; return; }
      if (zoom?.busy?.() || menu.isOpen() || busyInSection(sec)) return;
      clearInterval(stillTimer); stillTimer = null;
      const held = heldGraph;
      heldGraph = null;
      lastGraph = held;
      draw(held);
    }, 300);
  };
  metricSel.addEventListener('change', () => syncLive());

  link.onclick = () => { activate(link, sec); syncCostOptions(); syncLive(); load(); showDayNote(); };
  return { sec, show: () => { sec.classList.add('active'); syncLive(); return load(); }, redraw: redrawBoth };
}
