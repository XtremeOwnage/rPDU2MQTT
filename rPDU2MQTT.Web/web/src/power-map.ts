// Power map: which outlet feeds which device.

export type PmStatus = 'on' | 'warn' | 'bad' | 'off' | 'none';
export type PmNode = {
  id: string;
  /// Flow node ids of this card; two for dual feeds.
  ids: string[];
  label: string;
  kind: string;
  value: number | null;
  status: PmStatus;
  note?: string;
  description?: string;
  /// The first flow node behind it.
  node?: any;
  /// The inputs in series, in wiring order.
  series?: string[];
  /// Least height of the card, for the cables on its sides.
  least?: number;
};
export type PmEdge = { from: string; to: string; value: number | null; outlet?: number; outletId?: string; status: PmStatus;
  /// From one input to the next of those in series.
  series?: boolean;
  /// The last input in series; no cable is drawn.
  framed?: boolean;
  /// Room kept for the cable, in drawing units.
  room?: number };
export type PmMap = { nodes: PmNode[]; edges: PmEdge[] };
export type PmBox = { x: number; y: number; w: number; h: number; lines: string[] };
export type PmRoute = { turns: number[][]; x: number; y: number; row: number };
/// Map direction; auto picks the larger.
export type PmDirection = 'down' | 'across' | 'auto';
export type PmRegion = { id: string; title: string; kind: string; x: number; y: number; w: number; h: number };
export type PmLayout = { width: number; height: number; box: Map<string, PmBox>; routes: PmRoute[]; regions: PmRegion[] };

/// The most a circuit may carry, in amps.
export type PmRating = { node: string; amps: number; breaker?: number | null; wire?: number | null };
/// Share of its circuit's rating a cable carries; null when there is none.
export function pmLoad(map: PmMap, e: PmEdge, ratings: Map<string, PmRating>): number | null {
  if (e.series) return null;
  const share = (v: number | null, r: PmRating) => v == null ? null : Math.abs(v) / r.amps;
  const into = ratings.get(e.to), from = ratings.get(e.from);
  if (into) return share(map.nodes.find(n => n.id === e.to)?.value ?? null, into);
  return from && map.nodes.find(n => n.id === e.from)?.kind === 'breaker' ? share(e.value, from) : null;
}
export const PM_LOAD: [number, string, string][] = [[0.8, 'var(--bad)', '80% and over'], [0.6, 'var(--warn)', '60% to 80%'], [0, 'var(--good)', 'Under 60%']];
export function pmLoadTint(share: number | null): string { return share == null ? 'var(--muted)' : PM_LOAD.find(([from]) => share >= from)![1]; }

const pmPlainOutlet = (label: string) => /^outlet[\s_#-]*\d*$/i.test(label.trim());
const pmWorst = (all: PmStatus[]): PmStatus => {
  if (!all.length) return 'none';
  if (all.includes('bad')) return 'bad';
  if (all.every(s => s === all[0])) return all[0];
  return 'warn';
};

/// Cards and cables for a flow graph. `wiring` adds the links at zero.
export function powerMap(graph: any, devices: any[], wiring: any[] = [], metric = 'realpower'): PmMap {
  const outlets = new Map<string, any>(), pdus = new Map<string, any>();
  (devices || []).forEach((d: any) => {
    pdus.set(d.node, d);
    (d.outlets || []).forEach((o: any) => outlets.set(o.node, { ...o, stale: d.stale }));
  });
  const all = new Map<string, any>((graph.nodes || []).map((n: any) => [n.id, n]));
  const links = (graph.links || []).filter((l: any) => all.has(l.source) && all.has(l.target) && !l.unaccounted);
  const pair = (l: any) => l.source + '\n' + l.target;
  const linked = new Set(links.map(pair));
  wiring.forEach((l: any) => {
    if (all.has(l.source) && all.has(l.target) && !linked.has(pair(l))) links.push({ source: l.source, target: l.target, value: 0, known: true });
  });
  links.sort((a: any, b: any) => pair(a) < pair(b) ? -1 : 1);
  const out = new Map<string, any[]>(), into = new Map<string, any[]>();
  links.forEach((l: any) => {
    out.set(l.source, [...(out.get(l.source) || []), l]);
    into.set(l.target, [...(into.get(l.target) || []), l]);
  });

  const statusOf = (n: any): { status: PmStatus; note?: string } => {
    const o = outlets.get(n.id), d = pdus.get(n.id);
    const held = o || d;
    if (held?.alarm) return { status: held.alarm === 'warning' ? 'warn' : 'bad', note: held.alarm === 'warning' ? 'PDU warning' : 'PDU alarm' };
    if (held?.stale) return { status: 'none', note: 'Not reporting' };
    if (o?.state === 'off') return { status: 'off', note: 'Outlet off' };
    if (n.value == null) return { status: 'none', note: 'No data' };
    if (n.partial || n.unreported) return { status: 'warn', note: n.partial ? 'Partly reporting' : 'Own source not reporting' };
    return { status: 'on' };
  };

  // An outlet feeding one node is drawn as that node's cable.
  const passes = (n: any) => n.kind === 'outlet' && (into.get(n.id) || []).length === 1
    && (out.get(n.id) || []).length === 1;

  const cards = new Map<string, PmNode>(), cardOf = new Map<string, string>();
  all.forEach((n, id) => {
    if (passes(n)) return;
    const label = String(n.label || id);
    // Outlets carrying the same name feed the same device.
    const leaf = n.kind === 'outlet' && !(out.get(id) || []).length;
    const key = leaf && !pmPlainOutlet(label) ? 'device:' + label.trim().toLowerCase() : id;
    cardOf.set(id, key);
    const s = statusOf(n), held = cards.get(key);
    if (!held) { cards.set(key, { id: key, ids: [id], label, kind: n.kind || 'node', value: n.value ?? null, ...s, description: n.description, node: n }); return; }
    held.ids.push(id);
    held.value = held.value == null || n.value == null ? null : held.value + n.value;
    const merged = pmWorst([held.status, s.status]);
    const down = (x: PmStatus) => x === 'off' || x === 'none';
    held.note = merged === 'warn' && down(held.status) !== down(s.status) ? 'One feed down' : held.note || s.note;
    held.status = merged;
  });

  const edges: PmEdge[] = [];
  links.forEach((l: any) => {
    const s = all.get(l.source), t = all.get(l.target);
    if (passes(t)) return;
    const via = passes(s) ? s : t.kind === 'outlet' ? t : null;
    const from = passes(s) ? cardOf.get(into.get(s.id)![0].source) : cardOf.get(l.source);
    const to = cardOf.get(l.target);
    if (!from || !to || from === to) return;
    const o = via && outlets.get(via.id);
    edges.push({
      from, to, value: via ? via.value ?? null : l.known === false ? null : l.value,
      outlet: via ? o?.number ?? (Number(/:(\d+)$/.exec(via.id)?.[1] ?? NaN) + 1 || undefined) : undefined,
      outletId: via?.id, status: via ? statusOf(via).status : l.known === false ? 'none' : 'on',
    });
  });

  const order = new Map(wiring.map((l: any, i: number) => [pair(l), i] as [string, number]));
  cards.forEach(string => {
    if (string.node?.inputWiring !== 'series') return;
    const panels = edges.filter(e => e.to === string.id && !edges.some(x => x.to === e.from) && edges.filter(x => x.from === e.from).length === 1);
    if (panels.length < 2) return;
    const rank = (e: PmEdge) => order.get(e.from + '\n' + e.to) ?? Infinity, name = (e: PmEdge) => cards.get(e.from)!.label;
    panels.sort((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b)) || name(a).localeCompare(name(b), undefined, { numeric: true }));
    string.series = panels.map(e => e.from);
    // Series inputs share current; their watts add up.
    const amps = /^current/.test(metric), seen: number[] = [];
    const known = panels.map(e => e.value).filter((v): v is number => v != null);
    panels.forEach((e, i) => {
      if (e.value != null) seen.push(e.value);
      e.value = amps ? (known.length ? Math.max(...known) : null) : seen.length ? pmSum(seen) : null;
      e.status = known.length ? 'on' : 'none';
      e.series = true;
      e.to = panels[i + 1]?.from ?? string.id;
      e.framed = i === panels.length - 1;
    });
  });

  return { nodes: [...cards.values()], edges };
}

const PM_CHAR = 7.7, PM_TEXT_W = 122;
/// A label on at most two lines.
export function pmWrap(label: string): string[] {
  const max = Math.floor(PM_TEXT_W / PM_CHAR);
  const cut = (s: string) => s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
  if (label.length <= max) return [label];
  const at = Math.max(label.lastIndexOf(' ', max), label.lastIndexOf('-', max - 1) + 1, label.lastIndexOf('_', max - 1) + 1);
  const head = at > 0 ? label.slice(0, at).trimEnd() : label.slice(0, max);
  return [head, cut(label.slice(head.length).trim())];
}

/// Weighted least-squares positions, in order, with minimum gaps.
function pmSpread(want: number[], gap: number[], weight: number[]): number[] {
  const off: number[] = [];
  want.forEach((_, i) => off.push(i ? off[i - 1] + gap[i] : 0));
  const blocks: { sum: number; mass: number; n: number }[] = [];
  want.forEach((w, i) => {
    blocks.push({ sum: (w - off[i]) * weight[i], mass: weight[i], n: 1 });
    while (blocks.length > 1 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].mass > blocks[blocks.length - 1].sum / blocks[blocks.length - 1].mass) {
      const b = blocks.pop()!, a = blocks[blocks.length - 1];
      a.sum += b.sum; a.mass += b.mass; a.n += b.n;
    }
  });
  const at: number[] = [];
  blocks.forEach(b => { for (let i = 0; i < b.n; i++) at.push(b.sum / b.mass + off[at.length]); });
  return at;
}

const PM_GAP = 28, PM_PILL_W = 128, PM_PILL_H = 22, PM_ROWS = 5, PM_HEAD = 24, PM_PAD = 14, PM_SIDE = 64, PM_FRAME = 58, PM_LINK = 12;
const PM_CABLE_MIN = 1.5, PM_CABLE_MAX = 34;

/// Cable width by load; the largest is `widest`.
export const pmCable = (v: number | null, widest: number) =>
  v == null || v <= 0 ? 1.2 : Math.max(PM_CABLE_MIN, PM_CABLE_MAX * Math.min(1, v / widest));
const pmRoom = (e: PmEdge) => (e.room ?? 2) + 3;
const pmSum = (v: number[]) => v.reduce((a, b) => a + b, 0);

/// The map split into the parts no cable joins.
function pmParts(map: PmMap): PmMap[] {
  const root = new Map(map.nodes.map(n => [n.id, n.id]));
  const top = (id: string): string => { while (root.get(id) !== id) id = root.get(id)!; return id; };
  map.edges.forEach(e => root.set(top(e.from), top(e.to)));
  const parts = new Map<string, PmMap>();
  map.nodes.forEach(n => {
    if (!parts.has(top(n.id))) parts.set(top(n.id), { nodes: [], edges: [] });
    parts.get(top(n.id))!.nodes.push(n);
  });
  map.edges.forEach(e => parts.get(top(e.from))!.edges.push(e));
  return [...parts.values()];
}

const PM_IN = 'port-in', PM_OUT = 'port-out';
const pmIsPort = (n: PmNode) => n.kind === PM_IN || n.kind === PM_OUT;
/// Box `w` by `h` holding a `cw` by `ch` card, offset `c` and `inset`. `pin`/`pout`: cable ends. `slides`: exit can move.
type PmUnit = { w: number; h: number; c: number; cw: number; ch: number; inset: number; slides?: boolean; pin?: Map<number, number>; pout?: Map<number, number> };
type PmPlan = { width: number; height: number; box: Map<string, PmBox>; routes: Map<PmEdge, PmRoute>; regions: PmRegion[] };
type PmGroup = { id: string; title: string; kind: string; ids: Set<string>; root?: string; string?: PmNode; bare?: boolean };
/// Import and battery left of a node, export right. `loads`: nodes fed only by one of them.
type PmSide = { of: string; kind: string; title: string; right: boolean; ids: string[]; loads: Map<string, string[]> };

/// `across` sizes are turned: `w` is the card's height.
function pmCardSize(n: PmNode, edges: PmEdge[], least = n.least || 0, across = false) {
  const lines = pmWrap(n.label), long = Math.max(...lines.map(t => t.length)) * PM_CHAR + 64;
  const into = edges.filter(e => e.to === n.id), out = edges.filter(e => e.from === n.id);
  const need = Math.max(pmSum(into.map(pmRoom)), pmSum(out.map(pmRoom))) + 20;
  if (across) return { w: Math.max(34 + lines.length * 17, need), h: Math.max(n.kind === 'outlet' ? 168 : 138, long), lines };
  const w = Math.max(n.kind === 'outlet' ? 168 : 138, long, Math.min(into.length * 34, 272), need);
  return { w, h: Math.max(34 + lines.length * 17, least), lines };
}

const PM_SOURCES = ['grid', 'battery'];
const PM_WIRING = [...PM_SOURCES, 'inverter', 'panel', 'pdu', 'breaker', 'outlet'];

/// Groups in a border, and nodes beside the one they connect to.
export function pmGroups(map: PmMap, within: string | null): { groups: PmGroup[]; sides: PmSide[] } {
  const nodes = map.nodes.filter(n => !pmIsPort(n)), byId = new Map(map.nodes.map(n => [n.id, n]));
  const kids = new Map<string, string[]>(map.nodes.map(n => [n.id, []])), feeders = new Map<string, string[]>(map.nodes.map(n => [n.id, []]));
  map.edges.forEach(e => { kids.get(e.from)!.push(e.to); feeders.get(e.to)!.push(e.from); });
  const grow = (ids: Set<string>, joins: (n: PmNode) => boolean) => {
    for (let size = -1; size !== ids.size;) { size = ids.size; nodes.forEach(n => { if (!ids.has(n.id) && joins(n)) ids.add(n.id); }); }
    return ids;
  };
  const found: PmGroup[] = [];
  if (within == null) {
    const all = (ids: string[], set: Set<string>) => ids.length > 0 && ids.every(i => set.has(i));
    const ids: Set<string> = new Set(nodes.filter(n => n.kind === 'solar').map(n => n.id));
    if (ids.size) grow(ids, n => !PM_WIRING.includes(n.kind) && kids.get(n.id)!.length > 0 && (all(kids.get(n.id)!, ids) || all(feeders.get(n.id)!, ids)));
    if (ids.size > 1 && !nodes.some(n => n.series && n.series.length + 1 === ids.size)) found.push({ id: 'region:solar', title: 'Solar', kind: 'solar', ids });
  }
  /// A node and all that feeds only it.
  const supply = (id: string) => {
    const ids = new Set([id]);
    return grow(ids, f => !PM_SOURCES.includes(f.kind) && kids.get(f.id)!.length > 0 && kids.get(f.id)!.every(k => ids.has(k)));
  };
  const parallel = nodes.filter(n => n.id !== within && n.node?.inputWiring === 'parallel' && feeders.get(n.id)!.length > 1);
  parallel.forEach(n => {
    const ids = supply(n.id);
    found.push({ id: 'region:' + n.id, title: `${feeders.get(n.id)!.length} in parallel`, kind: [...ids].some(id => byId.get(id)!.kind === 'solar') ? 'solar' : n.kind, ids });
  });
  // A node on one string is kept level with those on several.
  if (parallel.length) nodes.filter(n => feeders.get(n.id)!.length === 1 && byId.get(feeders.get(n.id)![0])!.series)
    .forEach(n => found.push({ id: 'supply:' + n.id, title: '', kind: n.kind, ids: supply(n.id), bare: true }));
  nodes.filter(n => n.series).forEach(n => found.push({ id: 'region:' + n.id, title: '', kind: n.kind, ids: new Set([n.id, ...n.series!]), string: n }));
  if (within != null) nodes.filter(n => n.id !== within).forEach(n => {
    const own = feeders.get(n.id)!.filter(f => !pmIsPort(byId.get(f)!) && !feeders.get(f)!.length && kids.get(f)!.length === 1);
    if (own.length > 2) found.push({ id: 'region:' + n.id, title: '', kind: n.kind, ids: new Set([n.id, ...own]) });
  });
  const loads = (root: PmNode) => {
    const ids = new Set([root.id]);
    return grow(ids, n => ![...PM_SOURCES, 'solar', 'inverter'].includes(n.kind) && feeders.get(n.id)!.length > 0 && feeders.get(n.id)!.every(f => ids.has(f)));
  };
  found.push(...nodes.filter(n => (n.kind === 'panel' || n.kind === 'pdu') && n.id !== within)
    .map(n => ({ id: 'region:' + n.id, title: n.kind === 'panel' ? n.label : '', kind: n.kind, root: n.id, ids: loads(n) }))
    .filter(g => g.ids.size > 2).sort((a, b) => b.ids.size - a.ids.size));

  // Boxed nodes must not feed one another in a circle.
  const loops = (groups: PmGroup[]) => {
    const seat = new Map<string, string>();
    groups.forEach(g => g.ids.forEach(id => seat.set(id, g.id)));
    const next = new Map<string, Set<string>>(), state = new Map<string, number>();
    map.edges.forEach(e => {
      const a = seat.get(e.from) || e.from, b = seat.get(e.to) || e.to;
      if (a !== b) next.set(a, (next.get(a) || new Set()).add(b));
    });
    const visit = (id: string): boolean => {
      if (state.get(id)) return state.get(id) === 1;
      state.set(id, 1);
      const round = [...next.get(id) || []].some(visit);
      state.set(id, 2);
      return round;
    };
    return [...next.keys()].some(visit);
  };
  const groups: PmGroup[] = [], taken = new Set<string>();
  found.forEach(g => {
    if (within != null && !g.string && g.ids.size === nodes.length) return;
    if ([...g.ids].some(id => taken.has(id)) || loops([...groups, g])) return;
    groups.push(g);
    g.ids.forEach(id => taken.add(id));
  });

  const sides: PmSide[] = [];
  if (within == null) nodes.filter(n => PM_SOURCES.includes(n.kind)).forEach(n => {
    const loads = kids.get(n.id)!.filter(k => !kids.get(k)!.length && feeders.get(k)!.length === 1 && !PM_WIRING.includes(byId.get(k)!.kind));
    const rest = [...kids.get(n.id)!, ...feeders.get(n.id)!], own = rest.some(id => !loads.includes(id)) ? loads : [];
    const ends = new Set(rest.filter(id => !own.includes(id))), [of] = ends;
    if (ends.size !== 1 || PM_SOURCES.includes(byId.get(of)!.kind) || (taken.has(of) && !groups.some(g => g.root === of))) return;
    const right = n.kind === 'grid' && !kids.get(n.id)!.length, title = n.kind === 'battery' ? 'Battery' : right ? 'Grid export' : 'Grid import';
    let side = sides.find(s => s.of === of && s.title === title);
    if (!side) sides.push(side = { of, kind: n.kind, title, right, ids: [], loads: new Map() });
    side.ids.push(n.id);
    side.loads.set(n.id, own);
  });
  sides.sort((a, b) => b.title.localeCompare(a.title));
  return { groups, sides };
}

/// Joins turns, dropping repeats and points on a straight line.
function pmJoin(...legs: number[][][]): number[][] {
  const out: number[][] = [], same = (a: number, b: number) => Math.abs(a - b) < 0.01;
  legs.flat().forEach(p => {
    const b = out[out.length - 1], a = out[out.length - 2];
    if (b && same(b[0], p[0]) && same(b[1], p[1])) return;
    if (a && ((same(a[0], b[0]) && same(b[0], p[0])) || (same(a[1], b[1]) && same(b[1], p[1])))) out.pop();
    out.push(p);
  });
  return out;
}

/// A plan with its two axes swapped.
function pmTurned(p: PmPlan): PmPlan {
  const swap = <T extends { x: number; y: number; w: number; h: number }>(b: T): T => ({ ...b, x: b.y, y: b.x, w: b.h, h: b.w });
  return {
    width: p.height, height: p.width, regions: p.regions.map(swap),
    box: new Map([...p.box].map(([id, b]) => [id, swap(b)])),
    routes: new Map([...p.routes].map(([e, r]) => [e, { ...r, x: r.y, y: r.x, turns: r.turns.map(([x, y]) => [y, x]) }])),
  };
}

/// Series inputs in a frame, row by row.
function pmString(string: PmNode, panels: PmNode[], edges: PmEdge[], rows: number, across: boolean): PmPlan {
  const sizes = panels.map(n => pmCardSize(n, [])), w = Math.max(...sizes.map(s => s.w)), h = Math.max(...sizes.map(s => s.h));
  const cols = Math.ceil(panels.length / rows), dx = w + PM_LINK, dy = h + PM_LINK;
  const box = new Map<string, PmBox>(), routes = new Map<PmEdge, PmRoute>();
  const width = Math.max((cols - 1) * dx + w + PM_PAD * 2, 250), height = PM_FRAME + (Math.ceil(panels.length / cols) - 1) * dy + h + PM_PAD;
  const most = Math.floor((width - 64) / PM_CHAR), label = string.label;
  box.set(string.id, { x: 0, y: 0, w: width, h: height, lines: [label.length > most ? label.slice(0, most - 1) + '…' : label] });
  panels.forEach((n, i) => {
    const row = Math.floor(i / cols), at = i % cols;
    box.set(n.id, { x: PM_PAD + (row % 2 ? cols - 1 - at : at) * dx, y: PM_FRAME + row * dy, w, h, lines: sizes[i].lines });
  });
  const side = (mine: PmEdge[], far: boolean) => {
    let at = ((across ? height : width) - pmSum(mine.map(pmRoom))) / 2;
    mine.forEach(e => {
      at += pmRoom(e) / 2;
      const [x, y] = across ? [far ? width : 0, at] : [at, far ? height : 0];
      routes.set(e, { turns: [[x, y]], x, y, row: 0 });
      at += pmRoom(e) / 2;
    });
  };
  side(edges.filter(e => !box.has(e.from)), false);
  side(edges.filter(e => !box.has(e.to)), true);
  edges.filter(e => !routes.has(e)).forEach(e => {
    if (e.framed) { routes.set(e, { turns: [], x: 0, y: 0, row: 0 }); return; }
    const a = box.get(e.from)!, b = box.get(e.to)!, x = a.x + w / 2, y = a.y + h / 2;
    const turns = a.y !== b.y ? [[x, a.y + h], [x, b.y]] : b.x > a.x ? [[a.x + w, y], [b.x, y]] : [[a.x, y], [b.x + w, y]];
    routes.set(e, { turns, x, y, row: 0 });
  });
  const plan = { width, height, box, routes, regions: [] };
  return across ? pmTurned(plan) : plan;
}

/// The map laid out left to right.
function pmAcross(map: PmMap, rows: number): PmPlan {
  const { sides } = pmGroups(map, null), turned = new Map<PmEdge, PmEdge>();
  const edges = map.edges.map(e => {
    if (!sides.some(s => !s.right && s.of === e.from && s.ids.includes(e.to))) return e;
    const back = { ...e, from: e.to, to: e.from };
    turned.set(back, e);
    return back;
  });
  const plan = pmLevel({ nodes: map.nodes, edges }, rows, null, false, 0, true);
  turned.forEach((e, back) => {
    const r = plan.routes.get(back)!;
    plan.routes.delete(back);
    plan.routes.set(e, { ...r, turns: [...r.turns].reverse() });
  });
  return pmTurned(plan);
}

/// Regions laid out separately, then placed as cards.
function pmLevel(map: PmMap, rows: number, within: string | null, inside = false, head = 0, across = false): PmPlan {
  const found = pmGroups(map, within), groups = found.groups, sides = across ? [] : found.sides;
  // Left to right, sources and exports are ordinary regions.
  if (across) found.sides.forEach(s => groups.push({ id: `region:${s.title.toLowerCase().replace(' ', '-')}:${s.of}`, title: s.title, kind: s.kind, ids: new Set([...s.ids, ...[...s.loads.values()].flat()]) }));
  if (!groups.length && !sides.length) return pmFlat(map, rows, new Map(), inside, head, across);
  const byId = new Map(map.nodes.map(n => [n.id, n]));
  const beside = new Set(sides.flatMap(s => [...s.ids, ...[...s.loads.values()].flat()])), aside = (e: PmEdge) => beside.has(e.from) || beside.has(e.to);
  const edges = map.edges.filter(e => !aside(e)), sideEdges = (s: PmSide) => map.edges.filter(e => (e.from === s.of && s.ids.includes(e.to)) || (e.to === s.of && s.ids.includes(e.from)));
  const seat = new Map<string, PmGroup>();
  groups.forEach(g => g.ids.forEach(id => seat.set(id, g)));
  const least = (id: string) => Math.max(0, ...[true, false].map(right => pmSum(sides.filter(s => s.of === id && s.right === right).flatMap(sideEdges).map(pmRoom)) + 14));

  const inner = new Map(groups.map(g => {
    const nodes = map.nodes.filter(n => g.ids.has(n.id)).map(n => g.root === n.id ? { ...n, least: least(n.id) } : n), mine: PmEdge[] = [];
    const ins = new Map<PmEdge, PmEdge>(), outs = new Map<PmEdge, PmEdge>();
    edges.forEach((e, i) => {
      const a = g.ids.has(e.from), b = g.ids.has(e.to);
      if (!a && !b) return;
      if (a && b) { mine.push(e); return; }
      const port = { id: `port:${i}`, ids: [], label: '', kind: b ? PM_IN : PM_OUT, value: null, status: 'on' as PmStatus };
      const leg = b ? { ...e, from: port.id } : { ...e, to: port.id, outlet: undefined };
      nodes.push(port); mine.push(leg);
      (b ? ins : outs).set(e, leg);
    });
    return [g, { plan: g.string ? pmString(g.string, g.string.series!.map(id => byId.get(id)!), mine, rows, across) : pmLevel({ nodes, edges: mine }, rows, g.root ?? g.id, true, g.title ? PM_HEAD : 0, across), ins, outs }] as const;
  }));

  const outer: PmMap = {
    nodes: [...map.nodes.filter(n => !seat.has(n.id) && !beside.has(n.id)), ...groups.map(g => ({ id: g.id, ids: [], label: g.title || byId.get(g.root!)?.label || g.id, kind: g.kind, value: null, status: 'on' as PmStatus }))],
    edges: [],
  };
  const between = new Map<PmEdge, PmEdge>();
  edges.forEach(e => {
    const a = seat.get(e.from), b = seat.get(e.to);
    if (a && a === b) return;
    const leg = { ...e, from: a?.id || e.from, to: b?.id || e.to, outlet: b ? undefined : e.outlet };
    outer.edges.push(leg); between.set(e, leg);
  });

  // The boxes on one side of a node, one above the other.
  const wingOf = (of: string | undefined, right: boolean) => {
    const mine = sides.filter(s => s.of === of && s.right === right);
    if (!mine.length) return undefined;
    const cards: { id: string; side: PmSide; x: number; y: number; w: number; h: number; lines: string[]; by?: string }[] = [], frames: { side: PmSide; y: number; h: number }[] = [];
    let y = 0;
    mine.forEach((side, k) => {
      const top = y + (k ? 16 : 0);
      y = top + PM_HEAD + PM_PAD;
      const add = (id: string, x: number, tall: number, by?: string) => {
        const size = pmCardSize(byId.get(id)!, [], tall);
        cards.push({ id, side, x: PM_PAD + x, y, ...size, by });
        y += size.h + 14;
      };
      side.ids.forEach(id => {
        add(id, 0, pmSum(sideEdges(side).filter(e => e.from === id || e.to === id).map(pmRoom)) + 10);
        side.loads.get(id)!.forEach(load => add(load, 26, 0, id));
      });
      frames.push({ side, y: top, h: y - top });
    });
    const w = Math.max(...cards.map(c => c.x + c.w)) + PM_PAD, mains = cards.filter(c => !c.by).map(c => c.y + c.h / 2);
    return { cards, frames, w, h: y, middle: pmSum(mains) / mains.length };
  };
  const wings = new Map<string, { of: string; left: ReturnType<typeof wingOf>; right: ReturnType<typeof wingOf>; middle: number }>();
  const units = new Map<string, PmUnit>();
  const wrap = (id: string, of: string | undefined, w: number, h: number, middle: number, more: Partial<PmUnit>) => {
    const left = wingOf(of, false), right = wingOf(of, true), mine = [left, right].filter(b => !!b);
    const l = left ? left.w + PM_SIDE : 0, r = right ? right.w + PM_SIDE : 0;
    const inset = Math.max(0, ...mine.map(b => b!.middle - middle));
    units.set(id, { w: l + w + r, h: Math.max(inset + h, ...mine.map(b => inset + middle - b!.middle + b!.h)), c: (l - r) / 2, cw: w, ch: h, inset, ...more });
    if (mine.length) wings.set(id, { of: of!, left, right, middle });
  };
  inner.forEach(({ plan, ins, outs }, g) => {
    const pin = new Map<number, number>(), pout = new Map<number, number>(), half = plan.width / 2;
    ins.forEach((leg, e) => pin.set(outer.edges.indexOf(between.get(e)!), plan.routes.get(leg)!.turns[0][0] - half));
    outs.forEach((leg, e) => pout.set(outer.edges.indexOf(between.get(e)!), plan.routes.get(leg)!.turns.slice(-1)[0][0] - half));
    const root = g.root && plan.box.get(g.root);
    wrap(g.id, g.root, plan.width, plan.height, root ? root.y + root.h / 2 : 0, { pin, pout, slides: !!g.string });
  });
  const text = new Map<string, string[]>();
  sides.filter(s => !seat.has(s.of)).forEach(s => {
    if (units.has(s.of)) return;
    const size = pmCardSize(byId.get(s.of)!, outer.edges, least(s.of));
    text.set(s.of, size.lines);
    wrap(s.of, s.of, size.w, size.h, size.h / 2, {});
  });

  const plan = pmFlat(outer, rows, units, inside, head, across);
  const box = new Map<string, PmBox>(), routes = new Map<PmEdge, PmRoute>(), regions: PmRegion[] = [];
  const at = new Map<PmGroup, PmBox>();
  const shift = (turns: number[][], b: PmBox) => turns.map(([x, y]) => [x + b.x, y + b.y]);
  plan.box.forEach((b, id) => { if (!inner.has(groups.find(g => g.id === id)!)) box.set(id, text.has(id) ? { ...b, lines: text.get(id)! } : b); });
  inner.forEach(({ plan: p }, g) => {
    const b = plan.box.get(g.id)!;
    at.set(g, b);
    if (!g.string && !g.bare) regions.push({ id: g.id, title: g.title, kind: g.kind, x: b.x, y: b.y, w: b.w, h: b.h });
    p.regions.forEach(r => regions.push({ ...r, x: r.x + b.x, y: r.y + b.y }));
    p.box.forEach((c, id) => { if (byId.has(id) && g.ids.has(id)) box.set(id, { ...c, x: c.x + b.x, y: c.y + b.y }); });
  });
  edges.forEach(e => {
    const a = seat.get(e.from), b = seat.get(e.to);
    if (a && a === b) {
      const r = inner.get(a)!.plan.routes.get(e)!, o = at.get(a)!;
      routes.set(e, { ...r, turns: shift(r.turns, o), x: r.x + o.x, y: r.y + o.y });
      return;
    }
    const mid = plan.routes.get(between.get(e)!)!;
    const first = a && inner.get(a)!.plan.routes.get(inner.get(a)!.outs.get(e)!)!, last = b && inner.get(b)!.plan.routes.get(inner.get(b)!.ins.get(e)!)!;
    const turns = pmJoin(first && !a!.string ? shift(first.turns, at.get(a!)!) : [], mid.turns, last ? shift(last.turns, at.get(b!)!) : []);
    const o = b && at.get(b)!;
    routes.set(e, last ? { ...last, turns, x: last.x + o!.x, y: last.y + o!.y } : { ...mid, turns });
  });
  wings.forEach(({ of: id, left, right, middle }, unit) => {
    const core = plan.box.get(unit)!, of = box.get(id)!;
    [left, right].forEach((wing, k) => {
      if (!wing) return;
      const x = k ? core.x + core.w + PM_SIDE : core.x - PM_SIDE - wing.w, y = core.y + middle - wing.middle, bend = k ? core.x + core.w + PM_SIDE / 2 : core.x - PM_SIDE / 2;
      wing.frames.forEach(({ side, y: top, h }) => regions.push({ id: `region:${side.title.toLowerCase().replace(' ', '-')}:${unit}`, title: side.title, kind: side.kind, x, y: y + top, w: wing.w, h }));
      const linked = (c: string) => map.edges.filter(e => (e.from === c && e.to === id) || (e.to === c && e.from === id));
      let from = of.y + of.h / 2 - pmSum(wing.cards.filter(c => !c.by).flatMap(c => linked(c.id)).map(pmRoom)) / 2;
      wing.cards.forEach(c => {
        const b = { x: x + c.x, y: y + c.y, w: wing.w - c.x - PM_PAD, h: c.h, lines: c.lines };
        box.set(c.id, b);
        if (c.by) {
          const main = box.get(c.by)!, down = main.x + 13;
          map.edges.filter(e => e.from === c.by && e.to === c.id).forEach(e => routes.set(e, { turns: [[down, main.y + main.h], [down, b.y + b.h / 2], [b.x, b.y + b.h / 2]], x: down, y: b.y, row: 0 }));
          return;
        }
        const own = linked(c.id);
        let to = b.y + b.h / 2 - pmSum(own.map(pmRoom)) / 2;
        own.forEach(e => {
          const y0 = from + pmRoom(e) / 2, y1 = to + pmRoom(e) / 2;
          const turns = pmJoin([[k ? of.x + of.w : of.x, y0], [bend, y0], [bend, y1], [k ? b.x : b.x + b.w, y1]]);
          routes.set(e, { turns: e.from === id ? turns : turns.reverse(), x: bend, y: y1, row: 0 });
          from += pmRoom(e); to += pmRoom(e);
        });
      });
    });
  });
  return { width: plan.width, height: plan.height, box, routes, regions };
}

/// Card positions and cable routes that best fill the pane.
export function pmLayout(map: PmMap, paneW = 0, paneH = 0, direction: PmDirection = 'down'): PmLayout {
  if (!map.nodes.length) return { width: 0, height: 0, box: new Map(), routes: [], regions: [] };
  const parts = pmParts(map), scale = (w: number, h: number) => paneW && paneH ? Math.min(paneW / w, paneH / h) : 1 / w;
  type Plan = { all: PmPlan[]; at: { x: number; y: number }[]; width: number; height: number };
  let best: Plan | null = null;
  const ways = direction === 'auto' ? [false, true] : [direction === 'across'];
  for (const across of ways) for (let rows = 1; rows <= (paneW && paneH ? PM_ROWS : 1); rows++) {
    const all = parts.map(p => across ? pmAcross(p, rows) : pmLevel(p, rows, null));
    const widest = Math.max(...all.map(l => l.width)), total = all.reduce((sum, l) => sum + l.width, 0);
    for (let k = 0; k <= 12; k++) {
      const wrapAt = widest + (total - widest) * (paneW ? k / 12 : 1) + 1;
      const at: { x: number; y: number }[] = [];
      let x = 0, y = 0, tall = 0, width = 0;
      all.forEach(l => {
        if (x && x + l.width > wrapAt) { x = 0; y += tall; tall = 0; }
        at.push({ x, y });
        x += l.width; tall = Math.max(tall, l.height); width = Math.max(width, x);
      });
      const height = y + tall;
      if (!best || scale(width, height) > scale(best.width, best.height) * 1.02) best = { all, at, width, height };
      if (parts.length === 1 || !paneW) break;
    }
  }
  const plan = best!, box = new Map<string, PmBox>(), routeOf = new Map<PmEdge, PmRoute>(), regions: PmRegion[] = [];
  plan.all.forEach((l, i) => {
    const { x, y } = plan.at[i];
    l.box.forEach((b, id) => box.set(id, { ...b, x: b.x + x, y: b.y + y }));
    l.regions.forEach(r => regions.push({ ...r, x: r.x + x, y: r.y + y }));
    l.routes.forEach((r, e) => routeOf.set(e, { ...r, turns: r.turns.map(([a, b]) => [a + x, b + y]), x: r.x + x, y: r.y + y }));
  });
  return { width: plan.width, height: plan.height, box, routes: map.edges.map(e => routeOf.get(e)!), regions };
}

/// One level in layers, top to bottom. `units` have their own size.
function pmFlat(map: PmMap, rows: number, units: Map<string, PmUnit>, inside: boolean, head: number, across: boolean): PmPlan {
  const between = across ? 14 : PM_GAP, pillW = across ? PM_PILL_H : PM_PILL_W, pillH = across ? PM_PILL_W + 4 : PM_PILL_H, pillUp = across ? PM_PILL_W / 2 + 10 : 17;
  const over = across ? 0 : head, before = across ? head : 0;
  /// A load's place in its block; `dx` is where its cable enters.
  type Cell = { id: string; x: number; y: number; w: number; h: number; dx: number; turn: number };
  type Slot = Partial<PmUnit> & { id: string; w: number; h: number; x: number; card: boolean; cells?: Map<number, Cell>; outs?: Map<number, Cell> };
  type Seg = { from: Slot; to: Slot; edge: number; sx: number; tx: number; lane: number };
  const box = new Map<string, PmBox>();
  if (!map.nodes.length) return { width: 0, height: 0, box, routes: new Map(), regions: [] };
  const kids = new Map<string, string[]>(), feeders = new Map<string, string[]>();
  map.edges.forEach(e => {
    kids.set(e.from, [...(kids.get(e.from) || []), e.to]);
    feeders.set(e.to, [...(feeders.get(e.to) || []), e.from]);
  });

  const byId = new Map(map.nodes.map(n => [n.id, n]));
  const plain = (id: string) => !units.has(id) && !pmIsPort(byId.get(id)!);
  const room = map.edges.map(pmRoom);
  const blockOf = new Map<string, string>(), blocks = new Map<string, number[]>();
  if (rows > 1) kids.forEach((_, from) => {
    const ends = map.edges.map((e, i) => i).filter(i => map.edges[i].from === from && plain(map.edges[i].to) && !kids.has(map.edges[i].to) && feeders.get(map.edges[i].to)!.length === 1);
    if (ends.length < 4) return;
    ends.sort((a, b) => (map.edges[a].outlet ?? 0) - (map.edges[b].outlet ?? 0));
    blocks.set('block:' + from, ends);
    ends.forEach(i => blockOf.set(map.edges[i].to, 'block:' + from));
  });
  // The sources of one node stack above it the same way.
  if (rows > 1) feeders.forEach((_, to) => {
    const ends = map.edges.map((e, i) => i).filter(i => map.edges[i].to === to && plain(map.edges[i].from) && !feeders.has(map.edges[i].from) && kids.get(map.edges[i].from)!.length === 1);
    if (ends.length < 4) return;
    const name = (i: number) => byId.get(map.edges[i].from)!.label;
    ends.sort((a, b) => name(a).localeCompare(name(b), undefined, { numeric: true }));
    blocks.set('above:' + to, ends);
    ends.forEach(i => blockOf.set(map.edges[i].from, 'above:' + to));
  });
  const seat = (id: string) => blockOf.get(id) || id;

  const ins = map.nodes.filter(n => n.kind === PM_IN), outs = map.nodes.filter(n => n.kind === PM_OUT);
  const depth = new Map<string, number>(ins.map(n => [n.id, 0]));
  const down = (id: string, seen: Set<string>): number => {
    if (depth.has(id)) return depth.get(id)!;
    if (seen.has(id)) return 0;
    seen.add(id);
    const d = Math.max(ins.length ? 0 : -1, ...(feeders.get(id) || []).map(f => down(f, seen))) + 1;
    seen.delete(id);
    depth.set(id, d);
    return d;
  };
  map.nodes.forEach(n => down(n.id, new Set()));
  // A feeder sits just above the first thing it feeds.
  map.nodes.filter(n => n.kind !== PM_IN).sort((a, b) => depth.get(b.id)! - depth.get(a.id)!).forEach(n => {
    const under = (kids.get(n.id) || []).map(k => depth.get(k)!);
    if (under.length) depth.set(n.id, Math.max(depth.get(n.id)!, Math.min(...under) - 1));
  });

  const lowest = Math.max(...map.nodes.filter(n => n.kind !== PM_OUT).map(n => depth.get(n.id)!));
  outs.forEach(n => depth.set(n.id, lowest + 1));

  const layers: Slot[][] = Array.from({ length: Math.max(...depth.values()) + 1 }, () => []);
  const slot = new Map<string, Slot>(), lines = new Map<string, string[]>();
  const sizeOf = (n: PmNode) => {
    if (pmIsPort(n)) { lines.set(n.id, []); return { w: Math.max(...map.edges.map((e, i) => e.from === n.id || e.to === n.id ? room[i] : 0)), h: 0 }; }
    const { lines: text, ...size } = pmCardSize(n, map.edges, undefined, across);
    lines.set(n.id, text);
    return size;
  };
  // Cables to lower rows use the gutter left of each column.
  const gutters = (ends: number[], cols: number, skip: number, from: (row: number) => number) => {
    const count = Math.ceil(ends.length / cols), used = Array.from({ length: cols }, () => 0), dx = new Map<number, number>();
    ends.map((i, k) => ({ i, col: k % cols, order: from(Math.floor(k / cols)) })).filter(e => e.order !== skip).sort((a, b) => a.order - b.order).forEach(({ i, col }) => {
      dx.set(i, -5 - used[col] - room[i] / 2);
      used[col] += room[i] + 1;
    });
    return { count, dx, gap: Math.max(between, ...used.map(u => u + 10)) };
  };
  const stack = (ends: number[]) => {
    const cells = new Map<number, Cell>(), sizes = ends.map(i => sizeOf(byId.get(map.edges[i].to)!));
    const w = Math.max(...sizes.map(s => s.w)), cols = Math.ceil(ends.length / rows);
    const { dx, gap } = gutters(ends, cols, 0, row => row), width = cols * (w + gap);
    const lead = ends.some(i => map.edges[i].outlet != null) ? 22 + pillH : 26;
    let y = 0;
    for (let at = 0; at < ends.length; at += cols) {
      const row = at / cols, mine = ends.slice(at, at + cols), h = Math.max(...sizes.slice(at, at + cols).map(s => s.h)), thick = Math.max(...mine.map(i => room[i]));
      if (row) y += lead + thick;
      mine.forEach((i, c) => {
        const x = c * (w + gap) + gap - width / 2;
        cells.set(i, { id: map.edges[i].to, x, y, w, h: sizes[at + c].h, dx: row ? x + dx.get(i)! : x + w / 2, turn: row ? y - lead - thick / 2 + 8 : 0 });
      });
      y += h;
    }
    return { w: width, h: y, cells };
  };
  const stackAbove = (ends: number[]) => {
    const outs = new Map<number, Cell>(), sizes = ends.map(i => sizeOf(byId.get(map.edges[i].from)!));
    const w = Math.max(...sizes.map(s => s.w)), h = Math.max(...sizes.map(s => s.h)), cols = Math.ceil(ends.length / rows);
    const count = Math.ceil(ends.length / cols), { dx, gap } = gutters(ends, cols, 0, row => count - 1 - row), width = cols * (w + gap);
    const lead = 18 + Math.max(...ends.map(i => room[i]));
    ends.forEach((i, k) => {
      const row = Math.floor(k / cols), up = count - 1 - row, x = (k % cols) * (w + gap) + gap - width / 2, y = row * (h + lead);
      outs.set(i, { id: map.edges[i].from, x, y, w, h, dx: up ? x + dx.get(i)! : x + w / 2, turn: up ? y + h + lead / 2 : 0 });
    });
    return { w: width, h: count * h + (count - 1) * lead, outs };
  };
  const place = (n: PmNode) => {
    const id = seat(n.id), ends = blocks.get(id);
    if (slot.has(id)) return;
    const s: Slot = { id, x: 0, card: true, ...(units.has(id) ? units.get(id)! : !ends ? sizeOf(n) : id.startsWith('above:') ? stackAbove(ends) : stack(ends)) };
    slot.set(id, s);
    layers[depth.get(n.id)!].push(s);
  };
  // Depth first, so what one node feeds starts out side by side.
  const walk = (id: string) => { if (slot.has(seat(id))) return; place(byId.get(id)!); (kids.get(id) || []).forEach(walk); };
  map.nodes.filter(n => !(feeders.get(n.id) || []).length).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })).forEach(n => walk(n.id));
  map.nodes.forEach(n => walk(n.id));

  const segs: Seg[][] = layers.map(() => []);
  const chains = map.edges.map((e, edge) => {
    const chain: Seg[] = [];
    let at = slot.get(seat(e.from))!;
    const last = depth.get(e.to)!, end = slot.get(seat(e.to))!;
    for (let d = depth.get(e.from)!; d < last; d++) {
      let to = end;
      if (d + 1 < last) { to = { id: `${edge}:${d}`, w: 10, h: 0, x: 0, card: false }; layers[d + 1].push(to); }
      const seg = { from: at, to, edge, sx: 0, tx: 0, lane: -1 };
      segs[d].push(seg); chain.push(seg);
      at = to;
    }
    return chain;
  });

  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  /// Where a cable meets its slot, from the slot's middle.
  const offOut = (g: Seg) => (g.from.c || 0) + (g.from.pout?.get(g.edge) ?? 0);
  const offIn = (g: Seg) => (g.to.c || 0) + (g.to.pin?.get(g.edge) ?? 0);
  const near = (s: Slot, d: number, up: boolean) => up
    ? (segs[d - 1] || []).filter(g => g.to === s).map(g => g.from)
    : segs[d].filter(g => g.from === s).map(g => g.to);
  const crossings = () => segs.reduce((sum, list, d) => {
    const a = new Map(layers[d].map((s, i) => [s, i])), b = new Map((layers[d + 1] || []).map((s, i) => [s, i]));
    let n = 0;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++)
      if ((a.get(list[i].from)! - a.get(list[j].from)!) * (b.get(list[i].to)! - b.get(list[j].to)!) < 0) n++;
    return sum + n;
  }, 0);
  let best = layers.map(l => [...l]), fewest = crossings();
  for (let sweep = 0; sweep < 8 && fewest; sweep++) {
    const up = sweep % 2 === 0;
    for (let k = 1; k < layers.length; k++) {
      const d = up ? k : layers.length - 1 - k;
      const other = new Map(layers[up ? d - 1 : d + 1].map((s, i) => [s, i]));
      const key = new Map(layers[d].map((s, i) => { const n = near(s, d, up); return [s, n.length ? mean(n.map(x => other.get(x)!)) : i]; }));
      layers[d].sort((a, b) => key.get(a)! - key.get(b)!);
    }
    const now = crossings();
    if (now < fewest) { fewest = now; best = layers.map(l => [...l]); }
  }
  best.forEach((l, d) => { layers[d] = l; });

  const isPort = (s: Slot) => byId.has(s.id) && pmIsPort(byId.get(s.id)!);
  const apart = (a: Slot, b: Slot) => (a.w + b.w) / 2 + (isPort(a) && isPort(b) ? 3 : between);
  layers.forEach(l => l.forEach((s, i) => { s.x = i ? l[i - 1].x + apart(l[i - 1], s) : s.w / 2; }));
  const settle = (d: number, up: boolean) => {
    const l = layers[d];
    const mine = l.map(s => (up ? segs[d - 1] || [] : segs[d]).filter(g => (up ? g.to : g.from) === s));
    const pull = (g: Seg) => room[g.edge] ** 2;
    const want = l.map((s, i) => mine[i].length
      ? pmSum(mine[i].map(g => pull(g) * (up ? g.from.x + offOut(g) - offIn(g) : g.to.x + offIn(g) - offOut(g)))) / pmSum(mine[i].map(pull)) : s.x);
    pmSpread(want, l.map((s, i) => i ? apart(l[i - 1], s) : 0), mine.map(m => pmSum(m.map(pull)) ** 3 || 1)).forEach((x, i) => { l[i].x = x; });
  };
  for (let pass = 0; pass < 8; pass++) {
    for (let d = layers.length - 2; d >= 0; d--) settle(d, false);
    if (pass < 7) for (let d = 1; d < layers.length; d++) settle(d, true);
  }
  const all = layers.flat(), margin = inside ? PM_PAD : 20;
  const left = Math.min(...all.map(s => s.x - s.w / 2)) - margin - before;
  all.forEach(s => { s.x -= left; });
  const width = Math.max(...all.map(s => s.x + s.w / 2)) + margin;

  // Cables fan out in order.
  const entry = (g: Seg) => g.to.x + offIn(g) + (g.to.cells?.get(g.edge)?.dx ?? 0);
  const leave = (g: Seg) => g.from.x + offOut(g) + (g.from.outs?.get(g.edge)?.dx ?? 0);
  const fan = (s: Slot, list: Seg[], arriving: boolean) => {
    if (!list.length) return;
    if (!arriving && (s.outs || s.pout)) { list.forEach(g => { g.sx = leave(g); }); return; }
    if (arriving && (s.cells || s.pin)) { list.forEach(g => { g.tx = entry(g); }); return; }
    list.sort((a, b) => arriving ? leave(a) - leave(b) : entry(a) - entry(b));
    const least = list.map(g => room[g.edge]), wish = least.map(w => Math.max(w, arriving ? 34 : 15));
    const spare = Math.max(0, (s.cw ?? s.w) - 20 - pmSum(least)), k = Math.min(1, spare / (pmSum(wish) - pmSum(least) || 1));
    const each = least.map((w, i) => w + (wish[i] - w) * k);
    const x = s.x + (s.c || 0) - pmSum(each) / 2;
    // The widest cable runs straight where the card has room for it.
    const at = each.map((w, i) => pmSum(each.slice(0, i)) + w / 2 + x), wide = least.indexOf(Math.max(...least));
    const by = (arriving ? list[wide].sx : entry(list[wide])) - at[wide], spareEach = ((s.cw ?? s.w) - 12 - pmSum(each)) / 2;
    const move = Math.abs(by) <= spareEach ? by : 0;
    list.forEach((g, i) => { if (arriving) g.tx = at[i] + move; else g.sx = at[i] + move; });
  };
  layers.forEach((l, d) => l.forEach(s => {
    fan(s, segs[d].filter(g => g.from === s), false);
    fan(s, (segs[d - 1] || []).filter(g => g.to === s), true);
  }));

  const routes: PmRoute[] = map.edges.map(() => ({ turns: [], x: 0, y: 0, row: 0 }));
  // A block can overhang its layer when nothing is below.
  const held = new Set<Slot>();
  for (;;) {
    const top: number[] = [ins.length ? 0 : inside ? over + PM_PAD : 24], tall = layers.map(l => Math.max(0, ...l.map(s => s.cells && !held.has(s) ? Math.max(...[...s.cells.values()].filter(c => !c.turn).map(c => c.h)) : s.h)));
    const laneY: number[][] = [];
    segs.forEach((list, d) => {
      if (d === layers.length - 1) return;
      list.forEach(g => {
        if (g.from.slides && list.filter(o => o.from === g.from).length === 1) {
          const x = g.from.x + (g.from.c || 0), reach = (g.from.cw ?? g.from.w) / 2 - room[g.edge] / 2 - 14;
          g.sx = Math.min(x + reach, Math.max(x - reach, g.tx));
        }
        const off = Math.abs(g.sx - g.tx) + room[g.edge] / 2 + 8;
        const free = !g.from.pout && !g.from.outs && list.filter(o => o.from === g.from).length === 1;
        const open = !g.to.pin && !g.to.cells && list.filter(o => o.to === g.to).length === 1;
        if (free && off < (g.from.cw ?? g.from.w) / 2) g.sx = g.tx;
        else if (open && off < (g.to.cw ?? g.to.w) / 2) g.tx = g.sx;
        else if (Math.abs(g.sx - g.tx) < 1 && !g.to.pin) g.tx = g.sx;
      });
      const bent = list.filter(g => g.sx !== g.tx).sort((a, b) => Math.abs(b.sx - b.tx) - Math.abs(a.sx - a.tx));
      const both = (g: Seg, o: Seg) => (room[g.edge] + room[o.edge]) / 2;
      const spans = (g: Seg, x: number, by: number) => x > Math.min(g.sx, g.tx) - by && x < Math.max(g.sx, g.tx) + by;
      /// Cost of `g` above `o`: crossings and overlaps.
      const cost = (g: Seg, o: Seg) => +spans(o, g.tx, both(g, o)) + +spans(g, o.sx, both(g, o)) + (Math.abs(g.tx - o.sx) < both(g, o) ? 3 : 0);
      const worse = bent.map(g => bent.map(o => g === o ? 0 : cost(o, g) - cost(g, o)));
      const clear = (g: Seg, o: Seg) => Math.max(g.sx, g.tx) + both(g, o) + 6 < Math.min(o.sx, o.tx) || Math.max(o.sx, o.tx) + both(g, o) + 6 < Math.min(g.sx, g.tx);
      const put: Seg[] = [], at = new Map(bent.map((g, i) => [g, i])), waiting = bent.map((_, i) => i);
      const owed = bent.map((_, i) => pmSum(worse.map(row => Math.max(0, row[i]))));
      while (waiting.length) {
        // Next: the cable that least needs another above it, longest first.
        const i = waiting.reduce((a, b) => owed[b] < owed[a] ? b : a), g = bent[i];
        waiting.splice(waiting.indexOf(i), 1);
        waiting.forEach(j => { owed[j] -= Math.max(0, worse[i][j]); });
        g.lane = Math.max(0, ...put.filter(o => worse[at.get(o)!][i] || !clear(g, o)).map(o => o.lane + 1));
        put.push(g);
      }
      const lanes = Math.max(0, ...put.map(g => g.lane + 1));

      // Pills above the card they feed, stacked to avoid overlap.
      const ends = list.filter(g => g.to.card && map.edges[g.edge].outlet != null && !g.to.cells?.get(g.edge)?.turn).sort((a, b) => a.tx - b.tx);
      const rowEnd: number[] = [];
      ends.forEach(g => {
        let row = 0;
        while (rowEnd[row] != null && g.tx - pillW / 2 < rowEnd[row] + 4) row++;
        rowEnd[row] = g.tx + pillW / 2;
        routes[g.edge].row = row;
      });
      const thick = Array.from({ length: lanes }, (_, i) => Math.max(7, ...put.filter(g => g.lane === i).map(g => room[g.edge])));
      let y = top[d] + tall[d] + (lanes ? 12 : 0);
      laneY[d] = thick.map(t => { y += t; return y - t / 2; });
      const port = layers[d + 1].every(isPort) || layers[d].every(isPort), titled = d === 0 && ins.length > 0;
      top[d + 1] = Math.max(y + (port ? PM_PAD : lanes ? 20 : 34), titled ? over + PM_PAD : 0) + (rowEnd.length ? rowEnd.length * pillH + 10 : 0);
    });
    const floor = Math.max(...layers.map((l, d) => outs.length && d === layers.length - 1 ? 0 : top[d] + Math.max(0, ...l.map(s => s.h)))) + (inside ? PM_PAD : 24);
    if (outs.length) top[layers.length - 1] = Math.max(top[layers.length - 1], floor);

    const solid = new Map<string, PmBox>();
    layers.forEach((l, d) => l.filter(s => s.card).forEach(s => {
      const cells = s.cells || s.outs;
      if (cells) cells.forEach(c => box.set(c.id, { x: s.x + c.x, y: top[d] + c.y, w: c.w, h: c.h, lines: lines.get(c.id)! }));
      else box.set(s.id, { x: s.x + (s.c || 0) - (s.cw ?? s.w) / 2, y: top[d] + (s.inset || 0), w: s.cw ?? s.w, h: s.ch ?? s.h, lines: lines.get(s.id) || [] });
      solid.set(s.id, { x: s.x - s.w / 2, y: top[d], w: s.w, h: s.h, lines: [] });
    }));
    chains.forEach((chain, i) => {
      if (!chain.length) return;
      const pts: number[][] = [];
      chain.forEach((g, k) => {
        const d = depth.get(map.edges[i].from)! + k;
        const y1 = g.from.card ? top[d] + (g.from.inset || 0) + (g.from.ch ?? g.from.h) : top[d];
        pts.push([g.sx, y1]);
        if (g.sx !== g.tx) pts.push([g.sx, laneY[d][g.lane]], [g.tx, laneY[d][g.lane]]);
        pts.push([g.tx, top[d + 1] + (g.to.inset || 0)]);
      });
      const turns = pts.filter((p, k) => !k || k === pts.length - 1 || !(p[0] === pts[k - 1][0] && p[0] === pts[k + 1][0]));
      const exit = chain[0].from.outs?.get(i);
      if (exit) {
        const c = box.get(exit.id)!, x = c.x + c.w / 2, y = c.y - exit.y + exit.turn;
        turns.splice(0, 1, [x, c.y + c.h], ...(exit.turn ? [[x, y], [chain[0].sx, y]] : []));
      }
      const end = chain[chain.length - 1], cell = end.to.cells?.get(i);
      const b = box.get(map.edges[i].to)!;
      if (cell?.turn) {
        const y = b.y - cell.y + cell.turn, x = b.x + b.w / 2;
        turns.splice(turns.length - 1, 1, [end.tx, y], [x, y], [x, b.y]);
      }
      routes[i] = { ...routes[i], turns, x: turns[turns.length - 1][0], y: b.y - pillUp - routes[i].row * pillH };
    });
    const hanging = layers.flatMap((l, d) => l.filter(s => s.cells && !held.has(s) && s.h > tall[d]).map(s => ({ s, x0: s.x - s.w / 2, x1: s.x + s.w / 2, y0: top[d] + tall[d], y1: top[d] + s.h + 12 })));
    const blocked = hanging.filter(({ s, x0, x1, y0, y1 }) => {
      const own = new Set([...s.cells!.values()].map(c => c.id));
      const hits = (ax: number, bx: number, ay: number, by: number) => Math.max(ax, bx) > x0 && Math.min(ax, bx) < x1 && Math.max(ay, by) > y0 && Math.min(ay, by) < y1;
      return [...solid].some(([id, b]) => id !== s.id && hits(b.x, b.x + b.w, b.y - 40, b.y + b.h))
        || map.edges.some((e, i) => !own.has(e.to) && routes[i].turns.some((p, k, t) => k > 0 && hits(p[0], t[k - 1][0], p[1], t[k - 1][1])));
    });
    if (blocked.length) { blocked.forEach(b => held.add(b.s)); continue; }
    return { width: Math.ceil(width), height: outs.length ? top[layers.length - 1] : Math.ceil(floor), box, routes: new Map(map.edges.map((e, i) => [e, routes[i]])), regions: [] };
  }
}
