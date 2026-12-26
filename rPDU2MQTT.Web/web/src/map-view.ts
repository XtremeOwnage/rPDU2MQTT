// Pan and zoom for a drawing placed by a transform, and the dots that run along its lines.

export type PmView = { z: number; x: number; y: number };
export type PmPath = { pts: number[][]; at: number[]; length: number };

const PM_ZOOM_MIN = 0.1, PM_ZOOM_MAX = 4, PM_EDGE = 80;

/// The view that shows all of a `w` by `h` drawing in the pane, never smaller than `floor`; when it does not fit, `lead` is its left edge.
export function pmWhole(w: number, h: number, paneW: number, paneH: number, floor = 0, lead = 0, most = 1.25): PmView {
  if (!w || !h || !paneW || !paneH) return { z: 1, x: 0, y: 0 };
  const z = Math.max(floor, Math.min(most, (paneW - 24) / w, (paneH - 24) / h));
  return { z, x: w * z < paneW ? (paneW - w * z) / 2 : 12 - lead * z, y: h * z < paneH ? (paneH - h * z) / 2 : 12 };
}

/// The view scaled by `factor` with the pane point (px, py) held still.
export function pmZoomAt(v: PmView, px: number, py: number, factor: number): PmView {
  const z = Math.min(PM_ZOOM_MAX, Math.max(PM_ZOOM_MIN, v.z * factor)), k = z / v.z;
  return { z, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
}

/// Wheel and pinch zoom, drag to pan. `draw` gets each new view, `settled` runs when a gesture ends.
export function attachMapView(pane: any, w: number, h: number, floor: number, lead: number, draw: (v: PmView) => void, settled: () => void, most?: number) {
  let view: PmView = { z: 1, x: 0, y: 0 }, goal = view, chosen = false, moving = false;
  let frame = 0, last = 0, quiet: any = null;
  const raf = (globalThis as any).requestAnimationFrame;
  const size = () => ({ w: pane.clientWidth || 0, h: pane.clientHeight || 0 });
  const bound = (v: PmView): PmView => {
    const p = size();
    if (!p.w || !p.h) return v;
    return { z: v.z, x: Math.min(p.w - PM_EDGE, Math.max(PM_EDGE - w * v.z, v.x)), y: Math.min(p.h - PM_EDGE, Math.max(PM_EDGE - h * v.z, v.y)) };
  };
  const step = (now: number) => {
    frame = 0;
    const part = 1 - Math.exp(-Math.min(50, now - last) / 45);
    last = now;
    const mix = (a: number, b: number) => a + (b - a) * part;
    const near = Math.abs(goal.z / view.z - 1) < 0.002 && Math.hypot(goal.x - view.x, goal.y - view.y) < 0.5;
    view = near ? goal : { z: mix(view.z, goal.z), x: mix(view.x, goal.x), y: mix(view.y, goal.y) };
    draw(view);
    if (near) rest(); else frame = raf(step);
  };
  const rest = () => {
    clearTimeout(quiet);
    quiet = setTimeout(() => {
      if (pts.size || frame) return;
      moving = false;
      pane.classList.remove('is-moving');
      settled();
    }, 160);
  };
  const go = (v: PmView, glide: boolean) => {
    goal = bound(v);
    if (!moving) { moving = true; pane.classList.add('is-moving'); }
    if (!raf) { view = goal; draw(view); rest(); return; }
    if (!glide) view = goal;
    if (!frame) { last = performance.now() - 16; frame = raf(step); }
  };
  const jump = (v: PmView) => { view = goal = bound(v); draw(view); };
  const whole = () => { const p = size(); return pmWhole(w, h, p.w, p.h, chosen ? 0 : floor, lead, most); };
  const local = (e: any) => { const r = pane.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  const onWheel = (e: any) => {
    e.preventDefault();
    chosen = true;
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    const dx = (e.deltaX || 0) * unit, dy = (e.deltaY || 0) * unit;
    if (!e.ctrlKey && (e.shiftKey || Math.abs(dx) > Math.abs(dy))) { go({ ...goal, x: goal.x - (dx || dy) }, true); return; }
    const by = Math.max(-240, Math.min(240, dy));
    const [px, py] = local(e);
    // A trackpad pinch arrives as Ctrl + small steps.
    go(pmZoomAt(goal, px, py, Math.exp(-by * (e.ctrlKey && Math.abs(by) < 50 ? 0.01 : 0.002))), true);
  };

  const pts = new Map<number, number[]>();
  let start: number[] | null = null, dragged = false;
  const onDown = (e: any) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!pts.size) dragged = false;
    pts.set(e.pointerId, local(e));
    start = local(e);
  };
  const onMove = (e: any) => {
    const was = pts.get(e.pointerId);
    if (!was) return;
    const now = local(e);
    if (!dragged && pts.size === 1 && start && Math.hypot(now[0] - start[0], now[1] - start[1]) < 4) return;
    if (!dragged) { dragged = true; try { pane.setPointerCapture?.(e.pointerId); } catch { /* the pointer is already up */ } }
    chosen = true;
    let next = { ...goal };
    if (pts.size === 2) {
      const other = [...pts.entries()].find(([id]) => id !== e.pointerId)![1];
      const before = Math.hypot(was[0] - other[0], was[1] - other[1]), after = Math.hypot(now[0] - other[0], now[1] - other[1]);
      if (before && after) next = pmZoomAt(next, (now[0] + other[0]) / 2, (now[1] + other[1]) / 2, after / before);
      next.x += (now[0] - was[0]) / 2; next.y += (now[1] - was[1]) / 2;
    } else { next.x += now[0] - was[0]; next.y += now[1] - was[1]; }
    pts.set(e.pointerId, now);
    go(next, false);
  };
  const onUp = (e: any) => { if (pts.delete(e.pointerId) && moving) rest(); };
  const onClick = (e: any) => { if (dragged) { dragged = false; e.stopPropagation(); e.preventDefault(); } };
  const onScroll = () => { pane.scrollLeft = 0; pane.scrollTop = 0; };

  const on: [string, any, any][] = [['wheel', onWheel, { passive: false }], ['pointerdown', onDown, undefined], ['pointermove', onMove, undefined],
    ['pointerup', onUp, undefined], ['pointercancel', onUp, undefined], ['click', onClick, true], ['scroll', onScroll, undefined]];
  on.forEach(([type, fn, opts]) => pane.addEventListener(type, fn, opts));
  let ro: any = null;
  try {
    ro = new (globalThis as any).ResizeObserver(() => jump(chosen ? view : whole()));
    ro.observe(pane);
  } catch { /* no ResizeObserver */ }

  jump(whole());
  return {
    view: () => view,
    chosen: () => chosen,
    busy: () => moving || pts.size > 0,
    fit: () => { go(whole(), true); chosen = false; },
    zoomBy: (factor: number) => { chosen = true; const p = size(); go(pmZoomAt(goal, p.w / 2, p.h / 2, factor), true); },
    /// Take up a view from before a redraw.
    restore: (v: PmView) => { chosen = true; jump(v); },
    /// Bring a point of the drawing into the pane.
    reveal: (x: number, y: number) => {
      const p = size(), px = goal.x + x * goal.z, py = goal.y + y * goal.z;
      if (px > 40 && py > 40 && px < p.w - 40 && py < p.h - 40) return;
      chosen = true;
      go({ z: goal.z, x: p.w / 2 - x * goal.z, y: p.h / 2 - y * goal.z }, true);
    },
    detach: () => {
      on.forEach(([type, fn, opts]) => pane.removeEventListener(type, fn, opts));
      ro?.disconnect();
      clearTimeout(quiet);
      if (frame) (globalThis as any).cancelAnimationFrame?.(frame);
    },
  };
}

/// A line as points with the distance to each, its corners rounded by `r`.
export function pmPath(turns: number[][], r: number): PmPath {
  const pts: number[][] = [turns[0]];
  for (let i = 1; i < turns.length - 1; i++) {
    const [a, c, b] = [turns[i - 1], turns[i], turns[i + 1]];
    const inLen = Math.hypot(c[0] - a[0], c[1] - a[1]), outLen = Math.hypot(b[0] - c[0], b[1] - c[1]);
    const rr = Math.min(r, inLen / 2, outLen / 2);
    if (rr < 1) { pts.push(c); continue; }
    const p = [c[0] - (c[0] - a[0]) / inLen * rr, c[1] - (c[1] - a[1]) / inLen * rr];
    const q = [c[0] + (b[0] - c[0]) / outLen * rr, c[1] + (b[1] - c[1]) / outLen * rr];
    for (let k = 0; k <= 4; k++) {
      const t = k / 4, u = 1 - t;
      pts.push([u * u * p[0] + 2 * u * t * c[0] + t * t * q[0], u * u * p[1] + 2 * u * t * c[1] + t * t * q[1]]);
    }
  }
  pts.push(turns[turns.length - 1]);
  const at = [0];
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, at, length: at[at.length - 1] };
}

const PM_DOT_GAP = 48, PM_DOT_MS = 33;

/// Steps, so a small change of load does not make the dots jump.
const pmDotSpeed = (width: number) => 16 * Math.max(1, Math.round(Math.sqrt(width)));

/// Dots along the lines, on a canvas of their own so the drawing is not repainted.
export function pmDots(canvas: any, live: () => boolean, lines: () => { path: PmPath; width: number }[], view: () => PmView) {
  const g = canvas.getContext?.('2d'), raf = (globalThis as any).requestAnimationFrame;
  let frame = 0, last = 0, colour = '', stopped = false;
  const paint = (now: number) => {
    last = now;
    const ratio = window.devicePixelRatio || 1, cw = canvas.clientWidth, ch = canvas.clientHeight;
    const W = Math.round(cw * ratio), H = Math.round(ch * ratio);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, cw, ch);
    if (!live()) return;
    const v = view();
    g.fillStyle = colour;
    g.beginPath();
    lines().forEach(({ path, width }) => {
      const r = Math.max(0.8, Math.min(width * 0.3 + 0.5, 6) * v.z);
      for (let s = (now / 1000 * pmDotSpeed(width)) % PM_DOT_GAP, i = 1; s < path.length; s += PM_DOT_GAP) {
        while (path.at[i] < s) i++;
        const t = (s - path.at[i - 1]) / (path.at[i] - path.at[i - 1] || 1), a = path.pts[i - 1], b = path.pts[i];
        const x = v.x + (a[0] + (b[0] - a[0]) * t) * v.z, y = v.y + (a[1] + (b[1] - a[1]) * t) * v.z;
        if (x < -4 || y < -4 || x > cw + 4 || y > ch + 4) continue;
        g.moveTo(x + r, y);
        g.arc(x, y, r, 0, 7);
      }
    });
    g.fill();
  };
  const tick = (now: number) => {
    frame = 0;
    if (stopped) return;
    if (now - last >= PM_DOT_MS - 4) paint(now);
    if (live()) frame = raf(tick);
  };
  return {
    /// Start, or pick up a change of theme or state.
    wake: () => {
      if (!g || !raf || stopped) return;
      colour = getComputedStyle(canvas).color;
      if (!frame) frame = raf(tick);
    },
    /// Keep the dots on their lines while the view moves.
    follow: () => { if (g && raf && !stopped && live()) paint(performance.now()); },
    stop: () => { stopped = true; if (frame) (globalThis as any).cancelAnimationFrame?.(frame); },
  };
}
