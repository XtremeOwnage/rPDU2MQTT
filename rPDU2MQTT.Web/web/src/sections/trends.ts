import { el, formatMeasure } from '../helpers.js';
import { homeEnergy, selfSufficiencyPct, netSelfProducedPct, sumKnown } from '../energy.js';
import { barChart, pieChart, KIND_COLOR, type Line } from '../charts.js';
import { trendsPage, isReturn, signed, type TrendsPage } from './trends-shared.js';

/// Amps at different voltages do not add up either.
const apart = (p: TrendsPage) => !p.adds() || p.body()?.units === 'A';
const ROLE_COLOR: Record<string, string> = { grid: KIND_COLOR.grid, solar: KIND_COLOR.solar, battery: KIND_COLOR.battery, home: KIND_COLOR.load };

const SPARE = ['var(--series-1)', 'var(--series-3)', 'var(--series-5)', 'var(--series-6)', 'var(--series-7)', 'var(--series-2)'];

/// A line per grid, solar, battery and home node.
function byNode(all: any[]): Line[] {
  const used = new Set<string>();
  let spare = 0;
  return all.filter((s: any) => ROLE_COLOR[s.balance]).map((s: any) => {
    let color = ROLE_COLOR[s.balance];
    if (used.has(color)) color = SPARE[spare++ % SPARE.length];
    used.add(color);
    return { label: s.label || s.node, color, values: signed(s) };
  });
}

export function addTrendsSection(nav: any, sections: any) {
  const tableBox = el('div', { class: 'trend-table-wrap' });
  const summaryBox = el('div', { class: 'trend-sum' });
  const { link, sec } = trendsPage(nav, sections, {
    label: 'Trends',
    icon: '▦',
    stackable: false,
    above: () => [summaryBox],
    below: () => [tableBox],
    timeline: (p, whole) => {
      if (apart(p)) return byNode(whole?.series || []);
      const all: any[] = whole?.series || [];
      const n = all[0]?.values?.length || 0;
      const lines: Line[] = [];
      ([['grid', 'Grid', KIND_COLOR.grid], ['solar', 'Solar', KIND_COLOR.solar], ['home', 'Home', KIND_COLOR.load]] as const).forEach(([role, label, color]) => {
        const list = all.filter((s: any) => s.balance === role && !isReturn(s));
        if (list.length) lines.push({ label, color, values: Array.from({ length: n }, (_, d) => sumKnown(list.map((s: any) => signed(s)[d]))) });
      });
      return lines;
    },
    render: (p) => {
      const body = p.body();
      summaryBox.innerHTML = '';
      if (!body?.ok) return;

      const days = p.days();
      const units = body.units ?? 'kWh';
      const partial: string | null = body.partial || null;
      const all: any[] = body.series || [];
      const sumOf = (list: any[]) => days.map((_, d) => sumKnown(list.map((s: any) => signed(s)[d])));
      const ofKind = (role: string, want?: (s: any) => boolean) =>
        all.filter((s: any) => s.balance === role && (!want || want(s)));
      const byKind = (role: string) => {
        const members = ofKind(role);
        return members.length ? sumOf(members) : null;
      };
      let drawn = 0;

      // What cannot be added up is drawn node by node.
      if (apart(p)) {
        tableBox.innerHTML = '';
        const lines = byNode(all);
        if (lines.length) p.section(`${p.metricName().charAt(0).toUpperCase()}${p.metricName().slice(1)} by source`, '',
          barChart({ days, lines, units, stacked: false, kind: p.kind(), log: p.log(), partial, fitTo: p.fitTo(), height: p.leadHeight() }), lines);
        else p.charts.appendChild(el('div', { class: 'desc', text: 'No grid, solar, battery or home data in this window.' }));
        p.status.textContent = p.statusLine(days.filter((_, d) => !lines.some(l => l.values[d] != null)).length);
        return;
      }

      // --- Shares of the window ----------------------------------------------------------------------
      // Power samples are added up as energy.
      const step = Number(body.stepSeconds) || 0;
      const each = p.summable() ? 1 : p.addsAsEnergy() ? step / 3_600_000 : 0;
      if (each) {
        const total = (role: string, back: boolean) => each * Math.abs(sumKnown(sumOf(ofKind(role, (s: any) => isReturn(s) === back))) || 0);
        const pies = ([
          ['Sources', [['Solar', KIND_COLOR.solar, total('solar', false)], ['Battery out', KIND_COLOR.battery, total('battery', false)],
            ['Grid import', KIND_COLOR.grid, total('grid', false)]]],
          ['Uses', [['Home', KIND_COLOR.load, total('home', false)], ['Battery in', '#2f8f52', total('battery', true)],
            ['Grid export', '#6fb0e0', total('grid', true)]]],
        ] as [string, [string, string, number][]][])
          .map(([title, slices]) => ({ title, slices: slices.filter(([, , v]) => v > 0).map(([label, color, value]) => ({ label, color, value })) }))
          .filter(x => x.slices.length > 1);
        if (pies.length) p.charts.appendChild(el('div', { class: 'trend-pies' }, ...pies.map(x =>
          el('div', { class: 'trend-pie' }, el('h3', { text: x.title }), pieChart({ slices: x.slices, units: p.summable() ? units : 'kWh' })))));
      }

      // --- Grid ------------------------------------------------------------------------------------
      const gridSupply = ofKind('grid', (s: any) => !isReturn(s));
      const gridReturn = ofKind('grid', (s: any) => isReturn(s));
      const gridIn = byKind('grid');
      if (gridSupply.length) {
        const exports_ = gridReturn.length ? sumOf(gridReturn) : null;
        const gridLines: Line[] = [{ label: 'Import', color: KIND_COLOR.grid, values: sumOf(gridSupply) }];
        if (exports_) gridLines.push({ label: 'Export', color: '#6fb0e0', values: exports_ });
        p.section(p.perDay() ? `Grid per ${p.period()}` : 'Grid',
          exports_ ? 'Import above zero, export below.' : 'Import.',
          barChart({ days, lines: gridLines, units, stacked: true, kind: p.kind(), log: p.log(), partial, fitTo: p.fitTo() }), gridLines);
        drawn++;
      }

      const solar = byKind('solar'), batt = byKind('battery'), load = byKind('home');

      // --- Solar share ------------------------------------------------------------------------------
      if (p.summable() && (solar || gridIn) && (load || gridIn) && (load || solar)) {
        const imported = gridSupply.length ? sumOf(gridSupply) : null;
        const homeOn = (d: number) => homeEnergy({
          ...(solar ? { solar: solar[d] } : {}),
          ...(batt ? { battery: batt[d] } : {}),
          ...(gridIn ? { grid: gridIn[d] } : {}),
          ...(load ? { load: load[d] } : {}),
        });
        const back = gridReturn.length ? sumOf(gridReturn) : null;
        const ns = days.map((_, d) => imported?.[d] != null && back?.[d] != null
          ? netSelfProducedPct(homeOn(d), imported[d]! + back[d]!) : null);
        const ss = days.map((_, d) => gridIn && imported ? selfSufficiencyPct(homeOn(d), imported[d]) : null);
        const shareLines: Line[] = [];
        if (ns.some(v => v != null)) shareLines.push({ label: 'Self-produced (net)', color: KIND_COLOR.solar, values: ns });
        if (ss.some(v => v != null)) shareLines.push({ label: 'Self-sufficiency', color: 'var(--good)', values: ss });
        if (shareLines.length) {
          const top = Math.max(100, ...ns.map(v => v ?? 0));
          p.section(p.perDay() ? `Solar share per ${p.period()}` : 'Solar share',
            'Share of home energy. Net counts export against import.',
            barChart({ days, lines: shareLines, units: '%', stacked: false, kind: 'line', max: top, pct: true, ref: 100, partial, fitTo: p.fitTo() }), shareLines);
          drawn++;
        }
      }

      // --- Where the energy came from -------------------------------------------------------------
      const supplyLines: Line[] = [];
      ([['solar', 'Solar'], ['battery', 'Battery out'], ['grid', 'Grid import']] as [string, string][])
        .forEach(([k, label]) => {
          const v = sumOf(ofKind(k, (s: any) => !isReturn(s)));
          if (v.some(x => x != null)) supplyLines.push({ label, color: KIND_COLOR[k], values: v });
        });
      ([['battery', 'Battery in', '#2f8f52'], ['grid', 'Grid export', '#6fb0e0']] as [string, string, string][])
        .forEach(([k, label, colour]) => {
          const list = ofKind(k, (s: any) => isReturn(s));
          if (!list.length) return;
          const v = sumOf(list);
          if (v.some(x => x != null)) supplyLines.push({ label, color: colour, values: v });
        });
      if (supplyLines.length > 1) {
        p.section(p.perDay() ? `Where the ${p.period()}’s ${p.metricName()} came from` : `Where the ${p.metricName()} is coming from`,
          'Supply above zero; battery charge and grid export below.',
          barChart({ days, lines: supplyLines, units, stacked: true, kind: p.kind(), log: p.log(), partial, fitTo: p.fitTo() }), supplyLines);
        drawn++;
      }

      // --- The same thing as a table ---------------------------------------------------------------
      tableBox.innerHTML = '';
      const positive = (list: any[]) => sumOf(list).map(v => (v == null ? null : Math.abs(v)));
      const resetOn = (list: any[]) => days.map((_, d) => list.some((x: any) => x.reset?.[d]));
      const resets: Record<string, boolean[]> = {
        Solar: resetOn(ofKind('solar')),
        'Battery charged': resetOn(ofKind('battery', (x: any) => isReturn(x))),
        'Battery discharged': resetOn(ofKind('battery', (x: any) => !isReturn(x))),
        'Grid used': resetOn(ofKind('grid', (x: any) => !isReturn(x))),
        'Grid exported': resetOn(ofKind('grid', (x: any) => isReturn(x))),
      };
      resets['Net grid'] = days.map((_, d) => resets['Grid used'][d] || resets['Grid exported'][d]);
      resets.Load = days.map((_, d) => Object.entries(resets).some(([k, on]) => k !== 'Load' && on[d]));
      const gridBack = ofKind('grid', (x: any) => isReturn(x));
      const used = sumOf(ofKind('grid', (x: any) => !isReturn(x))), sent = positive(gridBack);
      const netGrid = days.map((_, d) => used[d] == null ? null
        : !gridBack.length ? used[d]
          : sent[d] == null ? null : used[d]! - sent[d]!);
      const columns: [string, (number | null)[] | null][] = [
        ['Load', null], ['Solar', byKind('solar')],
        ['Battery charged', positive(ofKind('battery', (x: any) => isReturn(x)))],
        ['Battery discharged', sumOf(ofKind('battery', (x: any) => !isReturn(x)))],
        ['Grid used', used],
        ['Grid exported', sent],
        ['Net grid', netGrid],
      ];
      const loadKind = byKind('home');
      columns[0][1] = days.map((_, d) => homeEnergy({
        ...(loadKind ? { load: loadKind[d] } : {}),
        ...(loadKind ? {} : {
          ...(solar ? { solar: solar[d] } : {}),
          ...(batt ? { battery: batt[d] } : {}),
          ...(gridIn ? { grid: gridIn[d] } : {}),
        }),
      }));
      const shown = columns.filter(([, v]) => v && v.some(x => x != null)) as [string, (number | null)[]][];
      if (p.summable() && shown.length) {
        const col = (name: string) => shown.find(([label]) => label === name)?.[1] || null;
        const fig = (v: number | null) => v == null ? '—' : formatMeasure(Math.round(v * (p.cost() ? 100 : 10)) / (p.cost() ? 100 : 10), units);
        const share = (of: (number | null)[] | null, by: (number | null)[] | null, f: (home: number, x: number) => number | null) => {
          if (!of || !by) return null;
          const both = days.map((_, d) => d).filter(d => of[d] != null && by[d] != null);
          return both.length ? f(both.reduce((a, d) => a + of[d]!, 0), both.reduce((a, d) => a + by[d]!, 0)) : null;
        };
        const tile = (label: string, value: string, sub: string, cls: string, title: string) =>
          summaryBox.appendChild(el('div', { class: 'trend-sum-tile ' + cls, title },
            el('div', { class: 'trend-sum-label', text: label }),
            el('div', { class: 'trend-sum-value', text: value }),
            el('div', { class: 'trend-sum-sub', text: sub })));
        const home = col('Load'), sol = col('Solar'), net = col('Net grid'), inn = col('Grid used'), out = col('Grid exported');
        const soFar = partial ? 'incl. today so far' : `over ${days.length} ${p.perDay() ? `${p.period()}s` : 'readings'}`;
        if (home) tile('Home', fig(sumKnown(home)), soFar, 'home', 'Measured load, else the balance of the measured sources.');
        if (sol) tile('Solar', fig(sumKnown(sol)), soFar, 'solar', 'Solar produced in the window.');
        if (net) tile('Net grid', fig(sumKnown(net)),
          out ? `${fig(sumKnown(inn || []))} in · ${fig(sumKnown(out))} out` : 'all import', 'grid', 'Grid used − grid exported.');
        const ss = share(home, inn, (h, x) => selfSufficiencyPct(h, x));
        if (ss != null) tile('Self-sufficiency', `${Math.round(ss)}%`, 'not from the grid', 'battery', 'Over the days with both a load and a grid reading.');
        const ns = out ? share(home, net, (h, x) => netSelfProducedPct(h, x)) : null;
        if (ns != null) tile('Self-produced (net)', `${Math.round(ns)}%`, 'export counted against import', 'solar', 'Over the days with both a load and a net grid reading.');

        const scale = p.cost() ? 100 : 10;
        const num = (v: number | null) => (v == null ? '—' : Math.round(v * scale) / scale === 0 ? '0' : (Math.round(v * scale) / scale).toLocaleString('en-US'));
        const table = el('table', { class: 'trend-table' });
        const why: Record<string, string> = {
          Load: 'Measured load, else the balance of the measured sources.',
          'Net grid': 'Grid used − grid exported.',
        };
        table.appendChild(el('thead', {}, el('tr', {}, el('th', { text: !p.perDay() ? 'At' : { day: 'Day', week: 'Week of', month: 'Month', year: 'Year' }[p.period()] }),
          ...shown.map(([label]) => el('th', { text: `${label} (${units})`, title: why[label] || '' })))));
        const rows = el('tbody');
        days.map((day, d) => ({ day, d })).reverse().forEach(({ day, d }) => {
          const tr = el('tr', { class: day === partial ? 'is-partial' : '' });
          tr.dataset.day = day;
          tr.appendChild(el('th', { text: day + (day === partial ? ' · so far' : '') }));
          shown.forEach(([label, values]) => tr.appendChild(el('td', {
            text: num(values[d]),
            class: values[d] != null && resets[label]?.[d] ? 'is-reset' : '',
            title: values[d] != null && resets[label]?.[d]
              ? 'Counter re-based during the day; known to have run since.' : '',
          })));
          rows.appendChild(tr);
        });
        table.appendChild(rows);
        const foot = el('tr', { class: 'is-total' });
        foot.appendChild(el('th', { text: 'Total' }));
        shown.forEach(([, values]) => {
          const known = values.filter((v): v is number => v != null);
          foot.appendChild(el('td', {
            text: known.length ? num(known.reduce((a, v) => a + v, 0)) : '—',
            title: known.length === values.length ? '' : `${values.length - known.length} of ${values.length} readings are missing.`,
            class: known.length === values.length ? '' : 'is-partial',
          }));
        });
        table.appendChild(el('tfoot', {}, foot));
        tableBox.appendChild(el('h3', { text: !p.perDay() ? 'Reading by reading' : { day: 'Day by day', week: 'Week by week', month: 'Month by month', year: 'Year by year' }[p.period()] }));
        tableBox.appendChild(table);
      }

      if (!drawn)
        p.charts.appendChild(el('div', { class: 'desc', text: 'No grid, solar or battery data in this window.' }));

      const gaps = days.filter((_, d) => !all.some((s: any) => s.values[d] != null)).length;
      p.status.textContent = p.statusLine(gaps);
    },
  });
  return { link, sec };
}
