// Ribbon and wire paths.

export type RibbonStyle = 'curved' | 'ortho' | 'ortho-round';

/// Where a ribbon starts and ends, and how thick it is.
export type Band = { x1: number; sTop: number; x2: number; tTop: number; h: number };

const r2 = (n: number) => Math.round(n * 100) / 100;

/// The closed outline of a curved ribbon.
export function ribbonOutline(_style: RibbonStyle, b: Band): string {
  return curvedBand(b);
}

/// The line a particle follows at fraction `f` across the band.
export function lanePath(_style: RibbonStyle, b: Band, f: number): string {
  const sY = b.sTop + b.h * f, tY = b.tTop + b.h * f;
  const xc = (b.x1 + b.x2) / 2;
  return `M${r2(b.x1)},${r2(sY)} C${r2(xc)},${r2(sY)} ${r2(xc)},${r2(tY)} ${r2(b.x2)},${r2(tY)}`;
}

function curvedBand({ x1, sTop, x2, tTop, h }: Band): string {
  const xc = (x1 + x2) / 2;
  return `M${r2(x1)},${r2(sTop)} C${r2(xc)},${r2(sTop)} ${r2(xc)},${r2(tTop)} ${r2(x2)},${r2(tTop)} `
       + `L${r2(x2)},${r2(tTop + h)} C${r2(xc)},${r2(tTop + h)} ${r2(xc)},${r2(sTop + h)} ${r2(x1)},${r2(sTop + h)} Z`;
}

/// A polyline with each corner optionally rounded by `r`.
export function polyline(pts: number[][], r: number): string {
  let d = `M${r2(pts[0][0])},${r2(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1], [cx, cy] = pts[i], [nx, ny] = pts[i + 1];
    const inLen = Math.hypot(cx - px, cy - py), outLen = Math.hypot(nx - cx, ny - cy);
    // First and last legs can give up more to a corner than shared ones.
    const inBudget = i === 1 ? inLen * 0.6 : inLen / 2;
    const outBudget = i === pts.length - 2 ? outLen * 0.6 : outLen / 2;
    const rr = Math.min(r, inBudget, outBudget);
    if (rr <= 0.5) { d += ` L${r2(cx)},${r2(cy)}`; continue; }
    const ax = cx - ((cx - px) / inLen) * rr, ay = cy - ((cy - py) / inLen) * rr;
    const bx = cx + ((nx - cx) / outLen) * rr, by = cy + ((ny - cy) / outLen) * rr;
    d += ` L${r2(ax)},${r2(ay)} Q${r2(cx)},${r2(cy)} ${r2(bx)},${r2(by)}`;
  }
  const last = pts[pts.length - 1];
  return d + ` L${r2(last[0])},${r2(last[1])}`;
}

/// A wire: out of the source, along its trunk, into the target.
export type Wire = { x1: number; sy: number; x2: number; ty: number; trunkX: number };

export function wirePath(style: RibbonStyle, w: Wire): string {
  if (Math.abs(w.ty - w.sy) <= 0.5) return `M${r2(w.x1)},${r2(w.sy)} L${r2(w.x2)},${r2(w.ty)}`;
  const x = Math.min(Math.max(w.trunkX, w.x1 + 2), w.x2 - 2);
  const r = style === 'ortho-round' ? 10 : 0;
  return polyline([[w.x1, w.sy], [x, w.sy], [x, w.ty], [w.x2, w.ty]], r);
}

/// Wire thickness for a band of thickness `h`.
export function wireWidth(h: number): number {
  return Math.max(1.5, Math.min(10, 1.5 + Math.sqrt(Math.max(0, h)) * 0.6));
}
