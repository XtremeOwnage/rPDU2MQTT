// Power map: which outlet feeds which device, laid out top to bottom.
import { polyline } from './ribbons.js';

export type PmStatus = 'on' | 'warn' | 'bad' | 'off' | 'none';
export type PmScope = 'devices' | 'supply' | 'all';
export type PmNode = {
  id: string;
  /// Flow node ids behind this card; two when a device has two feeds.
  ids: string[];
  label: string;
  kind: string;
  value: number | null;
  status: PmStatus;
  note?: string;
  description?: string;
  /// A card standing for the smaller loads of one node.
  folds?: string;
};
export type PmEdge = { from: string; to: string; value: number | null; outlet?: number; outletId?: string; status: PmStatus };
export type PmMap = { nodes: PmNode[]; edges: PmEdge[]; idle: number };
export type PmBox = { x: number; y: number; w: number; h: number; lines: string[] };
export type PmRoute = { d: string; x: number; y: number; row: number };
export type PmLayout = { width: number; height: number; box: Map<string, PmBox>; routes: PmRoute[] };

const PM_FOLD_OVER = 12, PM_FOLD_KEEP = 8;
const pmPlainOutlet = (label: string) => /^outlet[\s_#-]*\d*$/i.test(label.trim());
const pmWorst = (all: PmStatus[]): PmStatus => {
  if (!all.length) return 'none';
  if (all.includes('bad')) return 'bad';
  if (all.every(s => s === all[0])) return all[0];
  return 'warn';
};

/// The cards and cables for a flow graph and the outlet conditions that go with it.
export function powerMap(graph: any, devices: any[], opts: { scope: PmScope; hideIdle: boolean; open?: Set<string> }): PmMap {
  const outlets = new Map<string, any>(), pdus = new Map<string, any>();
  (devices || []).forEach((d: any) => {
    pdus.set(d.node, d);
    (d.outlets || []).forEach((o: any) => outlets.set(o.node, { ...o, stale: d.stale }));
  });
  const real = (id: string) => !String(id).includes('#');
  const all = new Map<string, any>((graph.nodes || []).filter((n: any) => real(n.id)).map((n: any) => [n.id, n]));
  const links = (graph.links || []).filter((l: any) => all.has(l.source) && all.has(l.target));
  const out = new Map<string, any[]>(), into = new Map<string, any[]>();
  links.forEach((l: any) => {
    out.set(l.source, [...(out.get(l.source) || []), l]);
    into.set(l.target, [...(into.get(l.target) || []), l]);
  });

  const reach = (from: string[], next: (id: string) => string[]) => {
    const seen = new Set(from);
    for (let todo = [...from]; todo.length;) next(todo.pop()!).forEach(id => { if (!seen.has(id)) { seen.add(id); todo.push(id); } });
    return seen;
  };
  const strips = [...all.values()].filter(n => n.kind === 'pdu').map(n => n.id);
  let shown = new Set(all.keys());
  if (opts.scope !== 'all' && strips.length) {
    shown = reach(strips, id => (out.get(id) || []).map(l => l.target));
    if (opts.scope === 'supply') reach(strips, id => (into.get(id) || []).map(l => l.source)).forEach(id => shown.add(id));
  }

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

  // An outlet wired on to one node is that node's cable, not a card of its own.
  const passes = (n: any) => n.kind === 'outlet' && (into.get(n.id) || []).length === 1
    && (out.get(n.id) || []).length === 1 && shown.has(out.get(n.id)![0].target);

  const cards = new Map<string, PmNode>(), cardOf = new Map<string, string>();
  shown.forEach(id => {
    const n = all.get(id);
    if (passes(n)) return;
    const label = String(n.label || id);
    // Outlets carrying the same name feed the same device.
    const leaf = n.kind === 'outlet' && !(out.get(id) || []).length;
    const key = leaf && !pmPlainOutlet(label) ? 'device:' + label.trim().toLowerCase() : id;
    cardOf.set(id, key);
    const s = statusOf(n), held = cards.get(key);
    if (!held) { cards.set(key, { id: key, ids: [id], label, kind: n.kind || 'node', value: n.value ?? null, ...s, description: n.description }); return; }
    held.ids.push(id);
    held.value = held.value == null || n.value == null ? null : held.value + n.value;
    const merged = pmWorst([held.status, s.status]);
    const down = (x: PmStatus) => x === 'off' || x === 'none';
    held.note = merged === 'warn' && down(held.status) !== down(s.status) ? 'One feed down' : held.note || s.note;
    held.status = merged;
  });

  let edges: PmEdge[] = [];
  links.forEach((l: any) => {
    if (!shown.has(l.source) || !shown.has(l.target)) return;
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

  const nodes = () => [...cards.values()];
  let idle = 0;
  if (opts.hideIdle) for (let again = true; again;) {
    again = false;
    const feeding = new Set(edges.map(e => e.from));
    nodes().forEach(n => {
      if (feeding.has(n.id) || n.kind === 'pdu' || n.value !== 0 || n.status === 'bad' || n.status === 'warn') return;
      if (n.status === 'off' && !pmPlainOutlet(n.label)) return;
      cards.delete(n.id); idle++; again = true;
    });
    edges = edges.filter(e => cards.has(e.from) && cards.has(e.to));
  }

  // The smaller loads under a crowded node share one card.
  if (opts.scope !== 'devices') {
    const feeds = new Map<string, number>(), feeding = new Set(edges.map(e => e.from));
    edges.forEach(e => feeds.set(e.to, (feeds.get(e.to) || 0) + 1));
    [...feeding].forEach(id => {
      if (opts.open?.has(id)) return;
      const ends = edges.filter(e => e.from === id && !feeding.has(e.to) && feeds.get(e.to) === 1)
        .map(e => cards.get(e.to)!).sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
      if (ends.length <= PM_FOLD_OVER) return;
      const small = ends.slice(PM_FOLD_KEEP), gone = new Set(small.map(n => n.id)), key = id + '#more';
      const known = small.filter(n => n.value != null);
      const value = known.length ? known.reduce((sum, n) => sum + n.value!, 0) : null;
      const status = small.some(n => n.status === 'bad') ? 'bad' : small.some(n => n.status === 'warn') ? 'warn' : value == null ? 'none' : 'on';
      gone.forEach(g => cards.delete(g));
      edges = edges.filter(e => !gone.has(e.to));
      cards.set(key, { id: key, ids: small.flatMap(n => n.ids), label: `${small.length} more`, kind: 'more', value, status, folds: id });
      edges.push({ from: id, to: key, value, status: value == null ? 'none' : 'on' });
    });
  }
  return { nodes: nodes(), edges, idle };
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

/// Least-squares positions in the given order, each at least its gap from the one before.
function pmSpread(want: number[], gap: number[]): number[] {
  const off: number[] = [];
  want.forEach((_, i) => off.push(i ? off[i - 1] + gap[i] : 0));
  const blocks: { sum: number; n: number }[] = [];
  want.forEach((w, i) => {
    blocks.push({ sum: w - off[i], n: 1 });
    while (blocks.length > 1 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].n > blocks[blocks.length - 1].sum / blocks[blocks.length - 1].n) {
      const b = blocks.pop()!, a = blocks[blocks.length - 1];
      a.sum += b.sum; a.n += b.n;
    }
  });
  const at: number[] = [];
  blocks.forEach(b => { for (let i = 0; i < b.n; i++) at.push(b.sum / b.n + off[at.length]); });
  return at;
}

const PM_GAP = 28, PM_PILL_W = 128, PM_PILL_H = 22, PM_LANE = 9;

/// Card positions and cable routes.
export function pmLayout(map: PmMap): PmLayout {
  type Slot = { id: string; w: number; h: number; x: number; card: boolean };
  type Seg = { from: Slot; to: Slot; edge: number; sx: number; tx: number; lane: number };
  const box = new Map<string, PmBox>();
  if (!map.nodes.length) return { width: 0, height: 0, box, routes: [] };
  const kids = new Map<string, string[]>(), feeders = new Map<string, string[]>();
  map.edges.forEach(e => {
    kids.set(e.from, [...(kids.get(e.from) || []), e.to]);
    feeders.set(e.to, [...(feeders.get(e.to) || []), e.from]);
  });

  const depth = new Map<string, number>();
  const down = (id: string, seen: Set<string>): number => {
    if (depth.has(id)) return depth.get(id)!;
    if (seen.has(id)) return 0;
    seen.add(id);
    const d = Math.max(-1, ...(feeders.get(id) || []).map(f => down(f, seen))) + 1;
    seen.delete(id);
    depth.set(id, d);
    return d;
  };
  map.nodes.forEach(n => down(n.id, new Set()));
  // A feeder sits just above the first thing it feeds.
  [...map.nodes].sort((a, b) => depth.get(b.id)! - depth.get(a.id)!).forEach(n => {
    const under = (kids.get(n.id) || []).map(k => depth.get(k)!);
    if (under.length) depth.set(n.id, Math.max(depth.get(n.id)!, Math.min(...under) - 1));
  });

  const layers: Slot[][] = Array.from({ length: Math.max(...depth.values()) + 1 }, () => []);
  const slot = new Map<string, Slot>(), lines = new Map<string, string[]>();
  const place = (n: PmNode) => {
    if (slot.has(n.id)) return;
    const text = pmWrap(n.label);
    lines.set(n.id, text);
    const feeds = (feeders.get(n.id) || []).length;
    const s: Slot = { id: n.id, w: Math.max(130, Math.min(150, Math.max(...text.map(t => t.length)) * PM_CHAR + 34), feeds * 34), h: 66 + text.length * 18, x: 0, card: true };
    slot.set(n.id, s);
    layers[depth.get(n.id)!].push(s);
  };
  // Depth first, so what one node feeds starts out side by side.
  const byId = new Map(map.nodes.map(n => [n.id, n]));
  const walk = (id: string) => { if (slot.has(id)) return; place(byId.get(id)!); (kids.get(id) || []).forEach(walk); };
  map.nodes.filter(n => !(feeders.get(n.id) || []).length).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })).forEach(n => walk(n.id));
  map.nodes.forEach(n => walk(n.id));

  const segs: Seg[][] = layers.map(() => []);
  const chains = map.edges.map((e, edge) => {
    const chain: Seg[] = [];
    let at = slot.get(e.from)!;
    const last = depth.get(e.to)!;
    for (let d = depth.get(e.from)!; d < last; d++) {
      let to = slot.get(e.to)!;
      if (d + 1 < last) { to = { id: `${edge}:${d}`, w: 10, h: 0, x: 0, card: false }; layers[d + 1].push(to); }
      const seg = { from: at, to, edge, sx: 0, tx: 0, lane: -1 };
      segs[d].push(seg); chain.push(seg);
      at = to;
    }
    return chain;
  });

  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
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

  layers.forEach(l => { let x = 0; l.forEach(s => { s.x = x + s.w / 2; x += s.w + PM_GAP; }); });
  const settle = (d: number, up: boolean) => {
    const l = layers[d];
    const want = l.map(s => { const n = near(s, d, up); return n.length ? mean(n.map(x => x.x)) : s.x; });
    pmSpread(want, l.map((s, i) => i ? (s.w + l[i - 1].w) / 2 + PM_GAP : 0)).forEach((x, i) => { l[i].x = x; });
  };
  for (let pass = 0; pass < 8; pass++) {
    for (let d = layers.length - 2; d >= 0; d--) settle(d, false);
    if (pass < 7) for (let d = 1; d < layers.length; d++) settle(d, true);
  }
  const all = layers.flat();
  const left = Math.min(...all.map(s => s.x - s.w / 2)) - 40;
  all.forEach(s => { s.x -= left; });
  const width = Math.max(...all.map(s => s.x + s.w / 2)) + 40;

  // Cables leave and arrive side by side, in the order they fan out.
  const fan = (s: Slot, list: Seg[], arriving: boolean) => {
    if (!list.length) return;
    list.sort((a, b) => arriving ? a.from.x - b.from.x : a.to.x - b.to.x);
    const step = list.length < 2 ? 0 : Math.min(arriving ? 34 : 15, (s.w - 28) / (list.length - 1));
    list.forEach((g, i) => { const x = s.x + (i - (list.length - 1) / 2) * step; if (arriving) g.tx = x; else g.sx = x; });
  };
  layers.forEach((l, d) => l.forEach(s => {
    fan(s, segs[d].filter(g => g.from === s), false);
    fan(s, (segs[d - 1] || []).filter(g => g.to === s), true);
  }));

  const routes: PmRoute[] = map.edges.map(() => ({ d: '', x: 0, y: 0, row: 0 }));
  const top: number[] = [24], tall = layers.map(l => Math.max(0, ...l.map(s => s.h)));
  const laneY: number[][] = [];
  segs.forEach((list, d) => {
    if (d === layers.length - 1) return;
    list.forEach(g => {
      const alone = list.filter(o => o.from === g.from).length === 1;
      if (Math.abs(g.sx - g.tx) < 1 || (alone && Math.abs(g.sx - g.tx) < g.from.w / 2 - 16)) g.sx = g.tx;
    });
    const bent = list.filter(g => g.sx !== g.tx).sort((a, b) => Math.abs(b.sx - b.tx) - Math.abs(a.sx - a.tx));
    const clash = (g: Seg, o: Seg, lane: number) => {
      const apart = Math.max(g.sx, g.tx) + 12 < Math.min(o.sx, o.tx) || Math.max(o.sx, o.tx) + 12 < Math.min(g.sx, g.tx);
      return (lane === o.lane && !apart) || (Math.abs(g.sx - o.tx) < 5 && lane > o.lane) || (Math.abs(g.tx - o.sx) < 5 && lane < o.lane);
    };
    const put: Seg[] = [];
    bent.forEach(g => {
      let lane = 0;
      while (lane < bent.length && put.some(o => clash(g, o, lane))) lane++;
      g.lane = lane; put.push(g);
    });
    const lanes = Math.max(0, ...put.map(g => g.lane + 1));

    // Pills stand above the card they feed, stacked where they would touch.
    const ends = list.filter(g => g.to.card && map.edges[g.edge].outlet != null).sort((a, b) => a.tx - b.tx);
    const rowEnd: number[] = [];
    ends.forEach(g => {
      let row = 0;
      while (rowEnd[row] != null && g.tx - PM_PILL_W / 2 < rowEnd[row] + 4) row++;
      rowEnd[row] = g.tx + PM_PILL_W / 2;
      routes[g.edge].row = row;
    });
    const y0 = top[d] + tall[d];
    laneY[d] = Array.from({ length: lanes }, (_, i) => y0 + 24 + i * PM_LANE);
    top[d + 1] = y0 + 44 + lanes * PM_LANE + (rowEnd.length ? rowEnd.length * PM_PILL_H + 10 : 0);
  });

  layers.forEach((l, d) => l.filter(s => s.card).forEach(s =>
    box.set(s.id, { x: s.x - s.w / 2, y: top[d], w: s.w, h: s.h, lines: lines.get(s.id)! })));
  chains.forEach((chain, i) => {
    if (!chain.length) return;
    const pts: number[][] = [];
    chain.forEach((g, k) => {
      const d = depth.get(map.edges[i].from)! + k;
      const y1 = g.from.card ? top[d] + g.from.h : top[d];
      pts.push([g.sx, y1]);
      if (g.sx !== g.tx) pts.push([g.sx, laneY[d][g.lane]], [g.tx, laneY[d][g.lane]]);
      pts.push([g.tx, top[d + 1]]);
    });
    const turns = pts.filter((p, k) => !k || k === pts.length - 1 || !(p[0] === pts[k - 1][0] && p[0] === pts[k + 1][0]));
    const end = chain[chain.length - 1];
    routes[i] = { ...routes[i], d: polyline(turns, 8), x: end.tx, y: top[depth.get(map.edges[i].to)!] - 17 - routes[i].row * PM_PILL_H };
  });
  return { width: Math.ceil(width), height: Math.ceil(top[layers.length - 1] + tall[layers.length - 1] + 24), box, routes };
}
