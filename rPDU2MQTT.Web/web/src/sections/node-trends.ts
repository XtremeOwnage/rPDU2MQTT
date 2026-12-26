// Node Trends.
import { btn, el, formatAmount } from '../helpers.js';
import { kindMeta } from '../flow-vocabulary.js';
import { barChart, rankChart, type Line } from '../charts.js';
import { takeFocus } from '../state.js';
import { trendsPage, PERIOD_WORD, signed, isReturn, type TrendsPage } from './trends-shared.js';
import { sumKnown } from '../energy.js';

/// Nodes drawn in their own colour
const OWN_COLOURS = 7;
/// The categorical order, defined in styles.css for each theme.
const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)',
  'var(--series-5)', 'var(--series-6)', 'var(--series-7)', 'var(--series-8)'];
const OTHER_COLOUR = 'var(--faint)';
/// Ranked rows before the rest fold into one.
const RANKED = 10;

export function addNodeTrendsSection(nav: any, sections: any) {
  const off = new Set<string>();
  const sort = { col: 1, desc: true };
  let filter = '';
  let overlayId = '';
  let pending: { nodes: string[]; range: string | null; label: string | null } | null = null;
  let page: TrendsPage;
  let colours = new Map<string, string>();

  const tagRow = el('div', { class: 'nt-chips' });
  const search = el('input', { class: 'trend-search' }) as HTMLInputElement;
  search.type = 'search';
  search.placeholder = 'Filter nodes';
  search.title = 'Show only the nodes whose name, id or tags contain this text.';
  const listTools = el('div', { class: 'nt-tools' });
  const searchRow = el('div', { class: 'nt-search' }, search, listTools);
  const picker = el('div', { class: 'nt-list' });
  const nodesPanel = el('div', { class: 'nt-nodes' }, searchRow, picker);
  const face = el('span', { class: 'ss-face' });
  const faceBtn = el('button', { class: 'ss-btn nt-btn', type: 'button', title: 'Choose what is charted: by kind, by tag, or node by node.' },
    face, el('span', { class: 'ss-caret', text: '▾' }));
  faceBtn.setAttribute('aria-haspopup', 'dialog');
  faceBtn.setAttribute('aria-expanded', 'false');
  const resetHolder = el('span');
  const kindRow = el('div', { class: 'nt-chips' });
  const kindBlock = el('div', { class: 'nt-block' }, el('div', { class: 'nt-head', text: 'Kinds' }), kindRow);
  const tagBlock = el('div', { class: 'nt-block' }, el('div', { class: 'nt-head', text: 'Tags' }), tagRow);
  const nodeBlock = el('div', { class: 'nt-block' }, el('div', { class: 'nt-head', text: 'Nodes' }), nodesPanel);
  const pop = el('div', { class: 'nt-pop', role: 'dialog' }, kindBlock, tagBlock, nodeBlock);
  pop.hidden = true;
  const nodesBar = el('div', { class: 'nt-bar' }, el('span', { class: 'desc', style: { margin: '0' }, text: 'Charting' }),
    el('div', { class: 'nt-anchor' }, faceBtn, pop), resetHolder);
  const outside = (e: any) => { if (!nodesBar.contains(e.target)) setOpen(false); };
  const setOpen = (on: boolean) => {
    if (on === !pop.hidden) return;
    pop.hidden = !on;
    faceBtn.setAttribute('aria-expanded', String(on));
    if (on) document.addEventListener('pointerdown', outside, true);
    else document.removeEventListener('pointerdown', outside, true);
  };
  faceBtn.onclick = () => setOpen(pop.hidden);
  pop.onkeydown = (e: any) => { if (e.key === 'Escape') { e.preventDefault(); setOpen(false); faceBtn.focus?.(); } };
  const table = el('div');
  const overlaySel = el('select', { title: 'Draw one more series as a line over the chart, on the same axis.' }) as HTMLSelectElement;

  const all = (): any[] => page.body()?.series || [];
  const shown = () => all().filter((s: any) => !off.has(s.node));
  /// The selected nodes no other selected node already counts.
  const topTier = (list: any[]) => {
    const ids = new Set(list.map((s: any) => s.node));
    return list.filter((s: any) => !(s.counted || []).some((h: string) => ids.has(h)));
  };
  const holderOf = (s: any) => {
    const h = (s.counted || []).find((id: string) => !off.has(id));
    return h ? all().find((x: any) => x.node === h) : null;
  };
  const matches = (s: any) => !filter
    || [s.label, s.node, ...(s.tags || [])].some(t => String(t || '').toLowerCase().includes(filter));

  const kindOf = (s: any): string => s.kind || 'node';
  const KINDS_KEY = 'rpdu-node-trends-kinds';
  /// Default kinds, first present wins.
  const DEFAULT_KINDS = ['breaker', 'load', 'outlet', 'panel', 'pdu'];

  const resetSelection = (useSaved = true) => {
    off.clear();
    const kinds = new Set(all().map(kindOf));
    let saved: string[] = [];
    if (useSaved) {
      try { saved = JSON.parse(localStorage.getItem(KINDS_KEY) || '[]').filter((k: string) => kinds.has(k)); }
      catch { saved = []; }
    }
    const one = DEFAULT_KINDS.find(k => kinds.has(k));
    const preferred = ['solar', 'battery', 'grid', 'load'].filter(k => kinds.has(k));
    const pick = saved.length ? saved : one ? [one] : preferred.length >= 2 ? preferred : [];
    if (pick.length) all().forEach((s: any) => { if (!pick.includes(kindOf(s))) off.add(s.node); });
  };

  const saveKinds = () => {
    const kinds = [...new Set(all().map(kindOf))];
    const on = kinds.filter(k => all().filter((s: any) => kindOf(s) === k).every((s: any) => !off.has(s.node)));
    try { localStorage.setItem(KINDS_KEY, JSON.stringify(on)); } catch { /* private mode: this session only */ }
  };

  const KIND_ORDER = ['grid', 'solar', 'battery', 'inverter', 'panel', 'breaker', 'pdu', 'outlet', 'load', 'node', 'unmeasured'];
  const kindName = (k: string) => k === 'pdu' ? 'PDU' : k === 'outlet' ? 'Outlet' : k === 'unmeasured' ? 'Unmeasured'
    : kindMeta(k)[0] === k ? kindMeta(k)[1] : k;

  const kindsOnPage = () => [...new Set(all().map(kindOf))]
    .sort((a, b) => ((KIND_ORDER.indexOf(a) + 1 || 99) - (KIND_ORDER.indexOf(b) + 1 || 99)) || a.localeCompare(b));

  const drawKinds = () => {
    kindRow.innerHTML = '';
    const kinds = kindsOnPage();
    kindBlock.hidden = kinds.length < 2;
    if (kinds.length < 2) return;
    kinds.forEach(kind => {
      const members = all().filter((s: any) => kindOf(s) === kind);
      const allOn = members.every((s: any) => !off.has(s.node));
      const chip = btn(`${allOn ? '● ' : '○ '}${kindName(kind)} (${members.length})`);
      if (allOn) chip.classList.add('chip-on');
      chip.title = `${allOn ? 'Take' : 'Add'} the ${members.length} ${kindName(kind).toLowerCase()} node(s) ${allOn ? 'off' : 'to'} the chart.`;
      chip.onclick = () => {
        members.forEach((s: any) => allOn ? off.add(s.node) : off.delete(s.node));
        saveKinds();
        page.draw();
      };
      kindRow.appendChild(chip);
    });
  };

  const weight = (s: any) => (s.values as (number | null)[]).reduce((a: number, v) => a + Math.abs(v ?? 0), 0);

  const assignColours = (selected: any[]) => {
    const own = selected.length > OWN_COLOURS + 1
      ? [...selected].sort((a, b) => weight(b) - weight(a)).slice(0, OWN_COLOURS)
      : selected;
    const taken = new Set<number>();
    colours = new Map();
    [...own].sort((a, b) => all().indexOf(a) - all().indexOf(b)).forEach((s: any) => {
      let slot = all().indexOf(s) % SERIES.length;
      while (taken.has(slot)) slot = (slot + 1) % SERIES.length;
      taken.add(slot);
      colours.set(s.node, SERIES[slot]);
    });
    return { own, rest: selected.filter((s: any) => !colours.has(s.node)) };
  };

  const drawTags = () => {
    tagRow.innerHTML = '';
    const tags = new Set<string>();
    all().forEach((s: any) => (s.tags || []).forEach((t: string) => tags.add(t)));
    tagBlock.hidden = !tags.size;
    if (!tags.size) return;
    [...tags].sort().forEach(tag => {
      const members = all().filter((s: any) => (s.tags || []).includes(tag));
      const allOn = members.every((s: any) => !off.has(s.node));
      const chip = btn((allOn ? '● ' : '○ ') + tag);
      if (allOn) chip.classList.add('chip-on');
      chip.title = `${allOn ? 'Take' : 'Add'} the ${members.length} node(s) tagged "${tag}" ${allOn ? 'off' : 'to'} the chart. Tags combine, as kinds do.`;
      chip.onclick = () => {
        members.forEach((s: any) => allOn ? off.add(s.node) : off.delete(s.node));
        page.draw();
      };
      tagRow.appendChild(chip);
    });
  };

  const drawPicker = () => {
    picker.innerHTML = '';
    const visible = all().filter(matches);
    all().forEach((s: any, i: number) => {
      if (!matches(s)) return;
      const on = !off.has(s.node);
      const chip = btn((on ? '● ' : '○ ') + (s.label || s.node), 'nt-node');
      chip.title = (on ? 'On the chart — click to take it off' : 'Off the chart — click to add it')
        + ((s.tags || []).length ? `\ntags: ${(s.tags || []).join(', ')}` : '');
      if (on) {
        chip.classList.add('chip-on');
        const holder = holderOf(s);
        if (holder) chip.title += `\ncounted in ${holder.label || holder.node}`;
        else if (colours.has(s.node)) chip.style.borderColor = colours.get(s.node)!;
        else chip.title += '\ndrawn as part of Other';
      }
      chip.onclick = () => { if (on) off.add(s.node); else off.delete(s.node); page.draw(); };
      picker.appendChild(chip);
    });
    if (filter && !visible.length) picker.appendChild(el('span', { class: 'desc', style: { margin: '0' }, text: `no node matches "${filter}"` }));
    const allBtn = btn('All');
    allBtn.title = filter ? 'Chart every node matching the filter.' : 'Chart every node.';
    allBtn.onclick = () => { visible.forEach((s: any) => off.delete(s.node)); page.draw(); };
    const none = btn('None');
    none.title = 'Take every node off the chart, then add kinds, tags or nodes back.';
    none.onclick = () => { all().forEach((s: any) => off.add(s.node)); page.draw(); };
    const reset = btn('Reset');
    reset.title = 'Back to the default: one kind that splits the total without counting it twice — circuits where there are any.';
    reset.onclick = () => {
      try { localStorage.removeItem(KINDS_KEY); } catch { /* private mode */ }
      resetSelection(false);
      page.draw();
    };
    listTools.innerHTML = '';
    listTools.append(allBtn, none);
    resetHolder.innerHTML = '';
    resetHolder.append(reset);
    face.textContent = describe();
  };

  const describe = () => {
    const charted = shown();
    const count = `${charted.length} of ${all().length} nodes`;
    if (!charted.length) return 'No nodes';
    if (charted.length === all().length) return `All ${all().length} nodes`;
    const kinds = kindsOnPage().filter(k => charted.some((s: any) => kindOf(s) === k));
    const whole = kinds.every(k => all().filter((s: any) => kindOf(s) === k).every((s: any) => !off.has(s.node)));
    if (whole && kinds.length <= 2) return `${kinds.map(kindName).join(' + ')} · ${count}`;
    return count;
  };
  search.oninput = () => { filter = search.value.trim().toLowerCase(); drawPicker(); };

  const fillOverlay = () => {
    overlaySel.innerHTML = '';
    overlaySel.appendChild(el('option', { value: '', text: 'nothing' }));
    all().forEach((s: any) => overlaySel.appendChild(el('option', { value: s.node, text: s.label || s.node })));
    if (!all().some((s: any) => s.node === overlayId)) overlayId = '';
    overlaySel.value = overlayId;
  };
  overlaySel.onchange = () => { overlayId = overlaySel.value; page.draw(); };

  const byNodeTitle = (p: TrendsPage) => p.perDay()
    ? `${PERIOD_WORD[p.period()]} ${p.metricName()} by node`
    : `${p.metricName().charAt(0).toUpperCase()}${p.metricName().slice(1)} by node`;

  const moment = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  const drawTable = (p: TrendsPage, series: any[], days: string[], units: string, partial: string | null) => {
    const step = Number(p.body().stepSeconds) || 0;
    const inUnits = units ? ` (${units})` : '';
    const rows = series.map((s: any) => {
      const vals = s.values
        .map((v: any, d: number) => [v, days[d]] as [number | null, string])
        .filter(([v]: any) => v != null);
      const sum = vals.reduce((a: number, [v]: any) => a + v, 0);
      const best = vals.reduce((a: any, b: any) => (b[0] > (a?.[0] ?? -Infinity) ? b : a), null as any);
      const r = p.rate() ? s.range : null;
      const kwh = units !== 'W' ? null : r ? (r.avg * r.coveredSeconds) / 3_600_000 : p.addsAsEnergy() ? (sum * step) / 3_600_000 : null;
      return {
        label: s.label || s.node,
        headline: p.summable() ? sum : r ? r.max : (best ? best[0] : null),
        kwh,
        mean: r ? r.avg : vals.length ? sum / vals.length : null,
        covered: vals.length,
        peakAt: r ? moment(r.maxAt) : best ? best[1] : '',
        peakValue: best ? best[0] : null,
        low: r?.min ?? null, lowAt: r ? moment(r.minAt) : '', p90: r?.p90 ?? null, latest: r?.last ?? null,
      };
    });

    const perDay = p.perDay();
    const whole = rows.some((r: any) => r.latest != null);
    const figure = (head: string, of: (r: any) => number | null, sub?: (r: any) => string) => ({ head: `${head}${inUnits}`, num: true,
      text: (r: any) => of(r) == null ? '—' : formatAmount(of(r)!), sub, sort: (r: any) => of(r) ?? -Infinity });
    type Column = { head: string; num: boolean; text: (r: any) => string; sub?: (r: any) => string; sort: (r: any) => any; title?: string; cls?: string };
    const cols: Column[] = [
      { head: 'Node', num: false, text: r => r.label, sort: r => r.label.toLowerCase() },
      { head: p.summable() ? `Total${inUnits}` : `Peak${inUnits}`, num: true,
        text: r => r.headline == null ? '—' : formatAmount(r.headline),
        sort: r => r.headline ?? -Infinity,
        sub: whole ? r => r.peakAt : undefined,
        title: !p.summable() ? 'The highest reading in the window. These are not added up: a sum of them would be a quantity of nothing.'
          : 'Summed over the days that reported' + (partial ? `, including ${partial} as far as it has got.` : '.') },
      ...(whole ? [figure('Low', r => r.low, r => r.lowAt), figure('Average', r => r.mean), figure('p90', r => r.p90), figure('Latest', r => r.latest)] : []),
      ...(units === 'W' && rows.some((r: any) => r.kwh != null) ? [{ head: 'Energy (kWh, est.)', num: true,
        text: (r: any) => r.kwh == null ? '—' : formatAmount(r.kwh, 3),
        sort: (r: any) => r.kwh ?? -Infinity,
        title: whole ? 'The average over the time that has readings.' : `Each sample held for its ${step}s step and added up. An estimate covering only the samples that exist.` }] : []),
      ...(whole ? [] : [{ head: `Mean per ${perDay ? p.period() : 'sample'}${inUnits}`, num: true,
        text: (r: any) => r.mean == null ? '—' : formatAmount(r.mean), sort: (r: any) => r.mean ?? -Infinity,
        title: !perDay || !partial ? undefined
          : `Over the days that reported. ${partial} is one of them and is only part-way through, so the mean reads low until it ends.` }]),
      { head: `${!perDay ? 'Samples' : { day: 'Days', week: 'Weeks', month: 'Months', year: 'Years' }[p.period()]} with data`, num: true,
        text: r => `${r.covered} of ${days.length}`, sort: r => r.covered,
        cls: rows.every((r: any) => r.covered === days.length) ? 'col-full' : '' },
      p.summable() ? { head: `Peak${inUnits}`, num: true,
        text: r => r.peakValue == null ? '—' : formatAmount(r.peakValue),
        sub: r => r.peakAt ? r.peakAt + (r.peakAt === partial ? ' · so far' : '') : '',
        sort: r => r.peakValue ?? -Infinity,
        title: perDay ? `The highest ${p.period()} in the window, and which it was.` : 'The highest reading in the window, and when it was.' }
        : { head: 'Peak at', num: false, text: r => r.peakAt || '—', sort: r => r.peakAt },
    ].filter(c => !whole || c.head !== 'Peak at') as Column[];

    if (sort.col >= cols.length) sort.col = 0;
    const key = cols[sort.col].sort;
    rows.sort((a: any, b: any) => {
      const x = key(a), y = key(b);
      const c = typeof x === 'string' ? String(x).localeCompare(String(y)) : (x < y ? -1 : x > y ? 1 : 0);
      return sort.desc ? -c : c;
    });

    const t = el('table', { class: 'ld' });
    const head = el('tr');
    cols.forEach((c, i) => {
      const th = el('th', { class: (c.num ? 'num sortable ' : 'sortable ') + (c.cls || '') });
      th.append(c.head + (sort.col === i ? (sort.desc ? ' ▾' : ' ▴') : ''));
      th.title = (c.title ? c.title + '\n' : '') + 'Click to sort by this column.';
      th.onclick = () => { if (sort.col === i) sort.desc = !sort.desc; else { sort.col = i; sort.desc = c.num; } p.draw(); };
      head.appendChild(th);
    });
    t.appendChild(el('thead', {}, head));
    const tb = el('tbody');
    rows.forEach((r: any) => {
      const tr = el('tr');
      cols.forEach(c => {
        const sub = c.sub?.(r);
        tr.appendChild(el('td', { class: (c.num ? 'num ' : '') + (c.cls || '') },
          c.text(r), ...(sub ? [el('div', { class: 'nt-sub', text: sub })] : [])));
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    table.appendChild(t);
  };

  const drawInsights = (p: TrendsPage, series: any[], days: string[], units: string, partial: string | null) => {
    const body = p.body();
    const step = Number(body.stepSeconds) || 0;
    const width = p.fitTo();
    const color = (s: any) => colours.get(s.node) || OTHER_COLOUR;
    const readings = (s: any) => (s.values as (number | null)[])
      .map((v, d) => [v, d] as [number | null, number]).filter(([v]) => v != null) as [number, number][];
    const own = topTier(series).filter((s: any) => !isReturn(s));
    const estimated = p.addsAsEnergy();
    const amount = (s: any) => {
      const sum = readings(s).reduce((a, [v]) => a + v, 0);
      return p.summable() ? sum : estimated ? (sum * step) / 3_600_000 : null;
    };

    const ranked = own.map((s: any) => ({ s, value: amount(s) })).filter(x => x.value != null && x.value > 0)
      .sort((a, b) => (b.value as number) - (a.value as number));
    if (ranked.length >= 2) {
      p.section('Total energy by node',
        `Each selected node's total energy over the window${estimated ? ', estimated from its power readings' : ''}, and its share of the selected nodes' total.`,
        rankChart({ items: ranked.map(x => ({ label: x.s.label || x.s.node, value: x.value as number, color: color(x.s) })),
          units: estimated ? 'kWh' : units, share: true, fitTo: width, fold: RANKED }), []);
    }

    const at: string[] = body.at || [];
    if (!p.perDay() && !p.extreme() && at.length && new Set(at.map(iso => new Date(iso).getHours())).size >= 2) {
      const hourOf = at.map(iso => new Date(iso).getHours());
      const perHour = body.deltas && step > 0 ? 3600 / step : 1;
      const lines: Line[] = (ranked.length ? ranked.map(x => x.s) : own).slice(0, 5).map((s: any) => ({
        label: s.label || s.node, color: color(s),
        values: Array.from({ length: 24 }, (_, h) => {
          const inHour = readings(s).filter(([, d]) => hourOf[d] === h).map(([v]) => v);
          return inHour.length ? (inHour.reduce((a, v) => a + v, 0) / inHour.length) * perHour : null;
        }),
      }));
      if (lines.length) {
        p.section(`Average ${p.metricName()} by hour of day`,
          (body.deltas ? `Energy per hour, averaged over every day in the window` : `Average ${p.metricName()} in each hour, over every day in the window`)
          + (lines.length < own.length ? ', for the five largest selected nodes.' : '.') + ' An hour with no reading is left empty.',
          barChart({ days: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`), lines,
            units: body.deltas ? `${units}/h` : units, stacked: false, kind: 'line', log: p.log(), fitTo: width, height: 220 }), lines);
      }
    }

    if (p.addsAsEnergy()) {
      const floor = series.filter((s: any) => !isReturn(s)).map((s: any) => {
        const v = readings(s).map(([x]) => x).sort((a, b) => a - b);
        if (v.length < 12) return null;
        const value = v[Math.floor(v.length * 0.05)];
        return value > 0 ? { label: s.label || s.node, value, color: color(s), note: `${v.length} samples` } : null;
      }).filter(Boolean) as { label: string; value: number; color: string; note: string }[];
      if (floor.length) {
        p.section('Base load by node',
          'Each selected node\'s base load: the power that 5% of its readings fall below. A base load above zero is power drawn even at the node\'s quietest.',
          rankChart({ items: floor, units, fitTo: width, fold: RANKED }), []);
      }
    }
  };

  const created = trendsPage(nav, sections, {
    label: 'Node Trends',
    icon: '▥',
    stackable: true,
    range: true,
    controls: () => [el('label', { class: 'ld-inst' }, 'overlay ', overlaySel)],
    timeline: (p, whole) => {
      const selected = topTier((whole?.series || []).filter((s: any) => !off.has(s.node)));
      const lines: Line[] = selected.filter((s: any) => colours.has(s.node))
        .map((s: any) => ({ label: s.label || s.node, color: colours.get(s.node)!, values: signed(s) }));
      const rest = selected.filter((s: any) => !colours.has(s.node));
      if (rest.length && p.adds()) {
        const n = rest[0].values.length;
        lines.push({ label: 'Other', color: OTHER_COLOUR, values: Array.from({ length: n }, (_, d) => sumKnown(rest.map((s: any) => signed(s)[d]))) });
      }
      return lines;
    },
    above: () => [nodesBar],
    below: () => [table],
    loaded: () => {
      if (pending) {
        off.clear();
        const wanted = new Set(pending.nodes.flatMap(id => [id, id + '#in']));
        all().forEach((s: any) => { if (!wanted.has(s.node)) off.add(s.node); });
        if (off.size === all().length) resetSelection();
        pending = null;
      } else if (!off.size) resetSelection();
      fillOverlay();
    },
    activated: (p) => {
      const want = takeFocus();
      if (!want) return false;
      pending = want;
      if (want.range) p.showRange(want.range);
      p.load();
      return true;
    },
    render: (p) => {
      const body = p.body();
      const fold = assignColours(body?.ok ? topTier(shown()) : []);
      drawKinds(); drawTags(); drawPicker(); table.innerHTML = '';
      if (!body?.ok) return;

      const days = p.days();
      const series = shown();
      const units = body.units ?? 'kWh';
      const partial: string | null = body.partial || null;
      const over = overlayId ? all().find((s: any) => s.node === overlayId) : null;
      const overlay: Line | undefined = over
        ? { label: over.label || over.node, color: 'var(--accent)', values: signed(over) } : undefined;

      if (!series.length) {
        const box = el('div', { style: { margin: '18px 0 4px' } });
        box.appendChild(el('h3', { text: byNodeTitle(p), style: { margin: '4px 0', fontSize: '15px' } }));
        box.appendChild(el('div', { class: 'desc', text: 'No nodes selected — pick one above, or press Reset. The whole-system charts are on the Trends page.' }));
        p.charts.appendChild(box);
        p.status.textContent = p.statusLine(0);
        return;
      }

      const lines: Line[] = fold.own.map((s: any) => ({ label: s.label || s.node, color: colours.get(s.node)!, values: signed(s) }));
      if (fold.rest.length && p.adds())
        lines.push({ label: `Other (${fold.rest.length} nodes)`, color: OTHER_COLOUR,
          values: days.map((_, d) => sumKnown(fold.rest.map((s: any) => signed(s)[d]))) });
      const legend = overlay ? [...lines, { ...overlay, label: `${overlay.label} (overlay)` }] : lines;
      const gaps = p.section(byNodeTitle(p),
        (fold.rest.length && !p.adds() ? `The ${fold.own.length} largest of the nodes selected above.` : 'The nodes selected above.') + (!partial ? ''
          : p.kind() === 'bar' ? ' The faded bar is today, still in progress — it counts in the totals below, so far.'
          : ' The last day is today, still in progress — it counts in the totals below, so far.'),
        barChart({ days, lines, units, stacked: p.stacked(), kind: p.kind(), log: p.log(), partial, fitTo: p.fitTo(), height: p.leadHeight(), overlay }), legend);

      drawInsights(p, series, days, units, partial);
      drawTable(p, series, days, units, partial);
      p.status.textContent = p.statusLine(gaps);
      p.status.title = gaps ? 'Those are drawn as empty slots and left out of the totals. The backend holds nothing for them.' : '';
    },
  });
  page = created.page;
  return { link: created.link, sec: created.sec };
}
