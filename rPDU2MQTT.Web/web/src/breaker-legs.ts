// Two-pole breakers measured by a channel per leg: the breaker is the node, the channels feed it.
export type LegBreaker = { id: string; label: string; derived: boolean; panel: any; breaker: any; channels: string[] };

const lower = (v: any) => String(v || '').trim().toLowerCase();

/// Every breaker measured by a channel per leg.
export function legBreakers(flow: any): LegBreaker[] {
  const nodes = new Set<string>((flow?.Nodes || []).map((n: any) => lower(n.Id)).filter(Boolean));
  const out: LegBreaker[] = [];
  (flow?.Panels || []).forEach((p: any) => (p.Breakers || []).forEach((b: any) => {
    if (!b.Number || lower(b.State) === 'unused') return;
    const clamps = [1, 2].slice(0, Number(b.Poles) || 1).map(leg => (flow.Clamps || []).find((c: any) =>
      lower(c.Panel) === lower(p.Id) && lower(c.Breaker) === lower(b.Number) && (Number(c.Leg) || 1) === leg)).filter(Boolean);
    if (clamps.some((c: any) => c.Whole)) return;
    const channels = clamps.map((c: any) => String(c.Channel || '').trim()).filter(Boolean);
    if (new Set(channels.map(lower)).size < 2) return;
    const named = String(b.Node || '').trim();
    if (named && !nodes.has(lower(named))) return;
    out.push({
      id: named || `breaker:${p.Id}:${b.Number}`, derived: !named, panel: p, breaker: b, channels,
      label: String(b.Description || '').trim() || `${p.Name || p.Id} ${b.Number}`,
    });
  }));
  return out;
}

/// Leg channel id (lower case) to its breaker, as BreakerLegs.Of resolves it.
export function breakerLegs(flow: any): Map<string, LegBreaker> {
  const legs = new Map<string, LegBreaker>();
  const breakers = legBreakers(flow);
  if (!breakers.length) return legs;
  const nodes = new Set<string>((flow.Nodes || []).map((n: any) => lower(n.Id)));
  const taken = new Set<string>([...breakers.map(b => lower(b.id)), ...(flow.Panels || []).map((p: any) => lower(p.Node))]);
  // A channel that is a whole circuit elsewhere stays a node.
  (flow.Panels || []).forEach((p: any) => (p.Breakers || []).forEach((b: any) => {
    if (breakers.some(x => x.breaker === b)) return;
    if (b.Node) { taken.add(lower(b.Node)); return; }
    (flow.Clamps || []).filter((c: any) => lower(c.Panel) === lower(p.Id) && lower(c.Breaker) === lower(b.Number)).forEach((c: any) => taken.add(lower(c.Channel)));
  }));
  breakers.forEach(b => b.channels.forEach(ch => {
    if (nodes.has(lower(ch)) && !taken.has(lower(ch)) && !legs.has(lower(ch))) legs.set(lower(ch), b);
  }));
  return legs;
}

/// Points links, groups and balance lists that name a leg at its breaker.
export function rewireLegs(flow: any) {
  const legs = breakerLegs(flow);
  if (!legs.size) return;
  const isLeg = (id: any) => legs.has(lower(id));
  const to = (id: any) => legs.get(lower(id))?.id || id;
  const links: any[] = flow.Links || [];
  if (links.some(l => isLeg(l.From) || isLeg(l.To))) {
    const seen = new Set<string>();
    const kept = links.map(l => ({ l, moved: isLeg(l.From) || isLeg(l.To), From: to(l.From), To: to(l.To) })).filter(x => {
      const key = lower(x.From) + '\n' + lower(x.To);
      const again = seen.has(key);
      seen.add(key);
      return !x.moved || (!again && lower(x.From) !== lower(x.To));
    }).map(x => (x.moved ? { ...x.l, From: x.From, To: x.To } : x.l));
    links.splice(0, links.length, ...kept);
  }
  const lists = [...(flow.Groups || []).map((g: any) => g.Members), ...['Solar', 'Grid', 'Battery', 'Home'].map(k => flow.Balance?.[k])];
  lists.forEach((ids: any) => { if (Array.isArray(ids) && ids.some(isLeg)) ids.splice(0, ids.length, ...new Set(ids.map(to))); });
}

/// Records which channel measures one leg of a breaker, or clears it.
export function setLegChannel(clamps: any[], panelId: string, number: string, leg: number, channel: string, wire: string, whole = false) {
  const existing = clamps.find((c: any) => c.Panel === panelId && c.Breaker === number && (c.Leg || 1) === leg);
  if (!channel) {
    if (existing) clamps.splice(clamps.indexOf(existing), 1);
    return;
  }
  if (existing) { existing.Channel = channel; existing.Whole = whole; if (wire) existing.Wire = wire; return; }
  clamps.push({ Label: `${number} L${leg}`, Panel: panelId, Breaker: number, Leg: leg, Wire: wire, Channel: channel, Whole: whole });
}
