// Power map: which outlet feeds which device, laid out top to bottom.
import { polyline } from './ribbons.js';

export type PmStatus = 'on' | 'warn' | 'bad' | 'off' | 'none';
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
  /// The first flow node behind it.
  node?: any;
};
export type PmEdge = { from: string; to: string; value: number | null; outlet?: number; outletId?: string; status: PmStatus };
export type PmMap = { nodes: PmNode[]; edges: PmEdge[] };
export type PmBox = { x: number; y: number; w: number; h: number; lines: string[] };
export type PmRoute = { d: string; turns: number[][]; x: number; y: number; row: number };
export type PmLayout = { width: number; height: number; box: Map<string, PmBox>; routes: PmRoute[] };

const pmPlainOutlet = (label: string) => /^outlet[\s_#-]*\d*$/i.test(label.trim());
const pmWorst = (all: PmStatus[]): PmStatus => {
  if (!all.length) return 'none';
  if (all.includes('bad')) return 'bad';
  if (all.every(s => s === all[0])) return all[0];
  return 'warn';
};

/// The cards and cables for a flow graph and the outlet conditions that go with it.
/// `wiring` has the links the graph leaves out at zero.
export function powerMap(graph: any, devices: any[], wiring: any[] = []): PmMap {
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

  // An outlet wired on to one node is that node's cable, not a card of its own.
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

const PM_GAP = 28, PM_PILL_W = 128, PM_PILL_H = 22, PM_LANE = 7, PM_ROWS = 5;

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

/// Card positions and cable routes, arranged to show the map as large as the pane allows.
export function pmLayout(map: PmMap, paneW = 0, paneH = 0): PmLayout {
  if (!map.nodes.length) return { width: 0, height: 0, box: new Map(), routes: [] };
  const parts = pmParts(map), scale = (w: number, h: number) => paneW && paneH ? Math.min(paneW / w, paneH / h) : 1 / w;
  type Plan = { all: PmLayout[]; at: { x: number; y: number }[]; width: number; height: number };
  let best: Plan | null = null;
  for (let rows = 1; rows <= (paneW && paneH ? PM_ROWS : 1); rows++) {
    const all = parts.map(p => pmLayoutRows(p, rows));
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
  const plan = best!, box = new Map<string, PmBox>(), routeOf = new Map<PmEdge, PmRoute>();
  parts.forEach((p, i) => {
    const { x, y } = plan.at[i], l = plan.all[i];
    l.box.forEach((b, id) => box.set(id, { ...b, x: b.x + x, y: b.y + y }));
    p.edges.forEach((e, k) => {
      const r = l.routes[k], turns = r.turns.map(([a, b]) => [a + x, b + y]);
      routeOf.set(e, { ...r, turns, d: turns.length ? polyline(turns, 8) : '', x: r.x + x, y: r.y + y });
    });
  });
  return { width: plan.width, height: plan.height, box, routes: map.edges.map(e => routeOf.get(e)!) };
}

function pmLayoutRows(map: PmMap, rows: number): PmLayout {
  /// Where one load sits in its block: `dx` is where its cable enters the block's top edge.
  type Cell = { id: string; x: number; y: number; w: number; h: number; dx: number; turn: number };
  type Slot = { id: string; w: number; h: number; x: number; card: boolean; cells?: Map<number, Cell>; outs?: Map<number, Cell> };
  type Seg = { from: Slot; to: Slot; edge: number; sx: number; tx: number; lane: number };
  const box = new Map<string, PmBox>();
  if (!map.nodes.length) return { width: 0, height: 0, box, routes: [] };
  const kids = new Map<string, string[]>(), feeders = new Map<string, string[]>();
  map.edges.forEach(e => {
    kids.set(e.from, [...(kids.get(e.from) || []), e.to]);
    feeders.set(e.to, [...(feeders.get(e.to) || []), e.from]);
  });

  const byId = new Map(map.nodes.map(n => [n.id, n]));
  const blockOf = new Map<string, string>(), blocks = new Map<string, number[]>();
  if (rows > 1) kids.forEach((_, from) => {
    const ends = map.edges.map((e, i) => i).filter(i => map.edges[i].from === from && !kids.has(map.edges[i].to) && feeders.get(map.edges[i].to)!.length === 1);
    if (ends.length < 4) return;
    ends.sort((a, b) => (map.edges[a].outlet ?? 0) - (map.edges[b].outlet ?? 0));
    blocks.set('block:' + from, ends);
    ends.forEach(i => blockOf.set(map.edges[i].to, 'block:' + from));
  });
  // The sources of one node stack above it the same way.
  if (rows > 1) feeders.forEach((_, to) => {
    const ends = map.edges.map((e, i) => i).filter(i => map.edges[i].to === to && !feeders.has(map.edges[i].from) && kids.get(map.edges[i].from)!.length === 1);
    if (ends.length < 4) return;
    const name = (i: number) => byId.get(map.edges[i].from)!.label;
    ends.sort((a, b) => name(a).localeCompare(name(b), undefined, { numeric: true }));
    blocks.set('above:' + to, ends);
    ends.forEach(i => blockOf.set(map.edges[i].from, 'above:' + to));
  });
  const seat = (id: string) => blockOf.get(id) || id;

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
  const sizeOf = (n: PmNode) => {
    const text = pmWrap(n.label);
    lines.set(n.id, text);
    const feeds = (feeders.get(n.id) || []).length;
    return { w: Math.max(n.kind === 'outlet' ? 168 : 138, Math.max(...text.map(t => t.length)) * PM_CHAR + 64, Math.min(feeds * 34, 272)), h: 34 + text.length * 17 };
  };
  const stack = (ends: number[]) => {
    const cells = new Map<number, Cell>(), sizes = ends.map(i => sizeOf(byId.get(map.edges[i].to)!));
    const w = Math.max(...sizes.map(s => s.w)), cols = Math.ceil(ends.length / rows);
    const width = cols * (w + PM_GAP);
    const lead = ends.some(i => map.edges[i].outlet != null) ? 26 + PM_PILL_H : 30;
    let y = 0;
    for (let at = 0; at < ends.length; at += cols) {
      const row = at / cols, h = Math.max(...sizes.slice(at, at + cols).map(s => s.h));
      if (row) y += lead;
      ends.slice(at, at + cols).forEach((i, c) => {
        const x = c * (w + PM_GAP) + PM_GAP - width / 2;
        cells.set(i, { id: map.edges[i].to, x, y, w, h: sizes[at + c].h, dx: row ? x - 5 - (row - 1) * 6 : x + w / 2, turn: row ? y - lead + 12 : 0 });
      });
      y += h;
    }
    return { w: width, h: y, cells };
  };
  const stackAbove = (ends: number[]) => {
    const outs = new Map<number, Cell>(), sizes = ends.map(i => sizeOf(byId.get(map.edges[i].from)!));
    const w = Math.max(...sizes.map(s => s.w)), h = Math.max(...sizes.map(s => s.h)), cols = Math.ceil(ends.length / rows);
    const width = cols * (w + PM_GAP), count = Math.ceil(ends.length / cols);
    ends.forEach((i, k) => {
      const row = Math.floor(k / cols), up = count - 1 - row, x = (k % cols) * (w + PM_GAP) + PM_GAP - width / 2, y = row * (h + 24);
      outs.set(i, { id: map.edges[i].from, x, y, w, h, dx: up ? x - 5 - (up - 1) * 6 : x + w / 2, turn: up ? y + h + 10 : 0 });
    });
    return { w: width, h: count * h + (count - 1) * 24, outs };
  };
  const place = (n: PmNode) => {
    const id = seat(n.id), ends = blocks.get(id);
    if (slot.has(id)) return;
    const s: Slot = { id, x: 0, card: true, ...(!ends ? sizeOf(n) : id.startsWith('above:') ? stackAbove(ends) : stack(ends)) };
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
  const left = Math.min(...all.map(s => s.x - s.w / 2)) - 20;
  all.forEach(s => { s.x -= left; });
  const width = Math.max(...all.map(s => s.x + s.w / 2)) + 20;

  // Cables leave and arrive side by side, in the order they fan out.
  const entry = (g: Seg) => g.to.x + (g.to.cells?.get(g.edge)?.dx ?? 0);
  const leave = (g: Seg) => g.from.x + (g.from.outs?.get(g.edge)?.dx ?? 0);
  const fan = (s: Slot, list: Seg[], arriving: boolean) => {
    if (!list.length) return;
    if (!arriving && s.outs) { list.forEach(g => { g.sx = leave(g); }); return; }
    if (arriving && s.cells) { list.forEach(g => { g.tx = entry(g); }); return; }
    list.sort((a, b) => arriving ? leave(a) - leave(b) : entry(a) - entry(b));
    const step = list.length < 2 ? 0 : Math.min(arriving ? 34 : 15, (s.w - 28) / (list.length - 1));
    list.forEach((g, i) => { const x = s.x + (i - (list.length - 1) / 2) * step; if (arriving) g.tx = x; else g.sx = x; });
  };
  layers.forEach((l, d) => l.forEach(s => {
    fan(s, segs[d].filter(g => g.from === s), false);
    fan(s, (segs[d - 1] || []).filter(g => g.to === s), true);
  }));

  const routes: PmRoute[] = map.edges.map(() => ({ d: '', turns: [], x: 0, y: 0, row: 0 }));
  // A block may hang past its layer while nothing below is in its way.
  const held = new Set<Slot>();
  for (;;) {
    const top: number[] = [24], tall = layers.map(l => Math.max(0, ...l.map(s => s.cells && !held.has(s) ? Math.max(...[...s.cells.values()].filter(c => !c.turn).map(c => c.h)) : s.h)));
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
      const ends = list.filter(g => g.to.card && map.edges[g.edge].outlet != null && !g.to.cells?.get(g.edge)?.turn).sort((a, b) => a.tx - b.tx);
      const rowEnd: number[] = [];
      ends.forEach(g => {
        let row = 0;
        while (rowEnd[row] != null && g.tx - PM_PILL_W / 2 < rowEnd[row] + 4) row++;
        rowEnd[row] = g.tx + PM_PILL_W / 2;
        routes[g.edge].row = row;
      });
      const y0 = top[d] + tall[d];
      laneY[d] = Array.from({ length: lanes }, (_, i) => y0 + 18 + i * PM_LANE);
      top[d + 1] = y0 + 34 + lanes * PM_LANE + (rowEnd.length ? rowEnd.length * PM_PILL_H + 10 : 0);
    });

    layers.forEach((l, d) => l.filter(s => s.card).forEach(s => {
      const cells = s.cells || s.outs;
      if (cells) cells.forEach(c => box.set(c.id, { x: s.x + c.x, y: top[d] + c.y, w: c.w, h: c.h, lines: lines.get(c.id)! }));
      else box.set(s.id, { x: s.x - s.w / 2, y: top[d], w: s.w, h: s.h, lines: lines.get(s.id)! });
    }));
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
      routes[i] = { ...routes[i], turns, x: turns[turns.length - 1][0], y: b.y - 17 - routes[i].row * PM_PILL_H };
    });
    const hanging = layers.flatMap((l, d) => l.filter(s => s.cells && !held.has(s) && s.h > tall[d]).map(s => ({ s, x0: s.x - s.w / 2, x1: s.x + s.w / 2, y0: top[d] + tall[d], y1: top[d] + s.h + 12 })));
    const blocked = hanging.filter(({ s, x0, x1, y0, y1 }) => {
      const own = new Set([...s.cells!.values()].map(c => c.id));
      const hits = (ax: number, bx: number, ay: number, by: number) => Math.max(ax, bx) > x0 && Math.min(ax, bx) < x1 && Math.max(ay, by) > y0 && Math.min(ay, by) < y1;
      return [...box].some(([id, b]) => !own.has(id) && hits(b.x, b.x + b.w, b.y - 40, b.y + b.h))
        || map.edges.some((e, i) => !own.has(e.to) && routes[i].turns.some((p, k, t) => k > 0 && hits(p[0], t[k - 1][0], p[1], t[k - 1][1])));
    });
    if (blocked.length) { blocked.forEach(b => held.add(b.s)); continue; }
    return { width: Math.ceil(width), height: Math.ceil(Math.max(...[...box.values()].map(b => b.y + b.h)) + 24), box, routes };
  }
}
