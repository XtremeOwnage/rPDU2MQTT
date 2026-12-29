// ── state.ts ────────────────────────────────────────────────────
// Shared app state, set on load().
const state                                                                    = { schema: [], data: {}, derivations: [], viewer: false };

/// One page asking another to open on something specific; consumed once by the page that lands.
const focus                                                                         =
  { nodes: null, range: null, label: null };

/// Ask a page to open focused on these nodes. `range` is a Trends range value, e.g. 'today=1&step=300'.
function requestFocus(nodes          , range               , label               ) {
  focus.nodes = nodes.length ? [...nodes] : null;
  focus.range = range;
  focus.label = label;
}

/// Take and clear the pending request.
function takeFocus() {
  if (!focus.nodes) return null;
  const taken = { nodes: focus.nodes, range: focus.range, label: focus.label };
  focus.nodes = null; focus.range = null; focus.label = null;
  return taken;
}

// ── helpers.ts ──────────────────────────────────────────────────
// Generic helpers

const api = (p        , opt      ) => fetch(p, opt).then(async r => ({ ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) }));

function ensure(obj     , key        , fallback     ) { if (obj[key] === undefined || obj[key] === null) obj[key] = fallback; return obj[key]; }

// --- DOM helpers ---------------------------------------------------------------------------------
function el(tag        , props      , ...children       )      {
  const e      = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'style') Object.assign(e.style, v);
    else if (k === 'text') e.textContent = v;
    else if (k in e) e[k] = v; else e.setAttribute(k, v       );
  }
  for (const c of children) if (c != null) e.append(c);
  return e;
}
// A small ".small" button (add a class like "danger"/"primary" via cls).
function btn(label        , cls         )      { return el('button', { class: 'small' + (cls ? ' ' + cls : ''), text: label }); }

async function busyButton(b                   , work                    )               {
  if (b.classList.contains('is-busy')) return;
  clearTimeout((b       )._resultTimer);
  b.classList.remove('btn-ok', 'btn-bad');
  b.classList.add('is-busy'); b.disabled = true;
  let ok                 = true, out     ;
  try { out = await work(); ok = out === null ? null : out !== false && out?.ok !== false; }
  catch (e) { ok = false; throw e; }
  finally {
    b.classList.remove('is-busy'); b.disabled = false;
    if (ok !== null) b.classList.add(ok ? 'btn-ok' : 'btn-bad');
    (b       )._resultTimer = setTimeout(() => b.classList.remove('btn-ok', 'btn-bad'), 4000);
  }
  return out;
}

/// A number rounded to `places`, or to a whole number from 100 up.
const formatAmount = (v        , places = 2) => formatNum(Number(v.toFixed(Math.abs(v) >= 100 ? 0 : places)));

function formatNum(v     ) { return (typeof v === 'number' && Number.isFinite(v)) ? v.toLocaleString('en-US', { maximumFractionDigits: 3 }) : String(v); }

// Units that step by a thousand, smallest first.
const UNIT_STEPS             = [
  ['W', 'kW', 'MW', 'GW'],
  ['Wh', 'kWh', 'MWh', 'GWh'],
  ['VA', 'kVA', 'MVA'],
  ['var', 'kvar', 'Mvar'],
];

/// Value with its unit, stepped up past 1,000 (6744 W -> "6.74 kW", 4621.3 kWh -> "4.62 MWh")
function formatMeasure(value     , units         )         {
  const u = (units || '').trim();
  // Cost reads as money
  if (u && typeof value === 'number' && Number.isFinite(value) && energyPrice() && u === currency())
    return `${value < 0 ? '-' : ''}${u}${Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (typeof value !== 'number' || !Number.isFinite(value)) return `${formatNum(value)} ${u}`.trim();

  const ladder = UNIT_STEPS.find(l => l.some(x => x === u));
  const start = ladder ? ladder.indexOf(u) : -1;
  if (start < 0) return `${formatNum(value)} ${u}`.trim();

  let v = value, i = start;
  while (Math.abs(v) >= 1000 && i < ladder .length - 1) { v /= 1000; i++; }
  if (i === start) return `${formatNum(Math.abs(v) >= 100 ? Math.round(v) : v)} ${u}`.trim();
  const digits = Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2;
  return `${v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${ladder [i]}`;
}

// SVG element helper (separate namespace from el()).
function svgEl(tag        , attrs      )      {
  const e      = document.createElementNS('http://www.w3.org/2000/svg', tag);
  // A null or undefined attribute is left off, never written as the text "null".
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) e.setAttribute(k, v       );
  return e;
}

// Stacked, self-dismissing toasts.
function toast(msg        , good          ) {
  const host      = document.getElementById('toasts');
  if (!host || !msg) return;
  const cls = 'toast ' + (good ? 'good' : 'bad');
  const last      = host.lastChild;
  if (last && last.dataset && last.dataset.msg === msg) { clearTimeout(last._timer); last.className = cls; last._timer = setTimeout(() => dismissToast(last), toastLife(msg)); return; }

  const t      = el('div', { class: cls });
  t.dataset.msg = msg;
  t.append(
    el('span', { class: 'toast-icon', text: good ? '✓' : '✕' }),
    el('span', { class: 'toast-msg', text: msg }),
    el('button', { class: 'toast-close', title: 'Dismiss', text: '✕', onclick: () => dismissToast(t) }),
  );
  host.appendChild(t);
  // Cap the stack so a chatty loop can't paper over the page.
  while (host.children.length > 4) host.removeChild(host.children[0]);
  t._timer = setTimeout(() => dismissToast(t), toastLife(msg));
}
// Long messages need longer to read
function toastLife(msg        ) { return Math.min(14000, 4000 + msg.length * 45); }
function dismissToast(t     ) {
  if (!t || t._gone) return;
  t._gone = true; clearTimeout(t._timer); t.classList.add('leaving');
  setTimeout(() => t.remove(), 200);
}

// --- Overlay sheet -------------------------------------------------------------------------------
function openSheet(opts     ) {
  const overlay      = document.getElementById('overlay');
  if (!overlay) return { close() { } };
  closeSheet();

  const sheet = el('div', { class: 'sheet' + (opts.wide ? ' wide' : '') + (opts.class ? ' ' + opts.class : '') });
  const close = () => closeSheet();

  if (opts.title || opts.search) {
    const head = el('div', { class: 'sheet-head' });
    if (opts.search) head.appendChild(opts.search);
    else head.appendChild(el('div', { class: 'sheet-title', text: opts.title }));
    head.appendChild(el('button', { class: 'icon-btn', title: 'Close', text: '✕', onclick: close }));
    sheet.appendChild(head);
  }
  const body = el('div', { class: 'sheet-body' });
  if (opts.body) body.appendChild(opts.body);
  sheet.appendChild(body);
  if (opts.footer) { const f = el('div', { class: 'sheet-foot' }); (opts.footer         ).forEach(b => f.appendChild(b)); sheet.appendChild(f); }

  overlay.innerHTML = '';
  overlay.appendChild(sheet);
  overlay.classList.remove('is-hidden');
  overlay.onclick = (e     ) => { if (e.target === overlay) close(); };
  openSheetEsc = opts.onClose;
  return { close, body };
}
let openSheetEsc      = null;
function closeSheet() {
  const overlay      = document.getElementById('overlay');
  if (!overlay || overlay.classList.contains('is-hidden')) return;
  overlay.classList.add('is-hidden');
  overlay.innerHTML = '';
  const fn = openSheetEsc; openSheetEsc = null;
  if (typeof fn === 'function') fn();
}
function sheetIsOpen() {
  const overlay      = document.getElementById('overlay');
  return !!overlay && !overlay.classList.contains('is-hidden');
}

// Copy text, and say honestly whether it worked.
async function copyText(text        )                   {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through to the fallback */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}

// Make an element copy some text when clicked, with the feedback that goes with it.
function copyOnClick(node     , text        , label         ) {
  node.style.cursor = 'pointer';
  node.title = 'Click to copy';
  node.onclick = async () => {
    const ok = await copyText(text);
    toast(ok ? `Copied: ${label || text}` : 'Could not copy — your browser blocked it (try selecting the text).', ok);
  };
  return node;
}

// Hand the viewer a file to save.
function saveFile(data     , name        , type        ) {
  const a      = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

// A URL-friendly slug for a nav label (used to put the active tab in the address bar).
function slug(text        )         {
  return (text || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// A nav entry
function navLink(nav     , label        , icon         ) {
  const a      = el('a');
  a.dataset.label = label;
  a.tabIndex = 0;
  a.setAttribute('role', 'link');
  a.onkeydown = (e     ) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); a.click(); } };
  a.append(el('span', { class: 'nav-icon', text: icon || '•' }), el('span', { class: 'nav-label', text: label }));
  nav.appendChild(a);
  return a;
}
function navLabel(link     ) { return (link?.dataset?.label || link?.textContent || '')          ; }
/// Whether a nav link is the page a URL hash names
function navMatches(link     , wanted        ) { return slug(navLabel(link)) === wanted || (!!wanted && link?.dataset?.was === wanted); }

function activate(link     , sec     ) {
  document.querySelectorAll('nav a').forEach(a => a.classList.remove('active'));
  document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
  link.classList.add('active'); sec.classList.add('active');
  // Reflect the active tab in the URL hash so a refresh (or a shared link) reopens it.
  const s = slug(navLabel(link));
  if (s && decodeURIComponent((location.hash || '').slice(1)) !== s) location.hash = s;
  try { window.dispatchEvent?.(new CustomEvent('rpdu:activate')); } catch { /* no CustomEvent: sections just keep polling */ }
}

// Mouse-wheel zoom for an SVG inside a scroll container.
function attachZoom(scroll     , svg     , baseW        , baseH        , pan = false, onScale                      , readable = 0) {
  let z = 1; const min = 0.15, max = 6;
  // True once the reader has zoomed themselves
  let chosen = false;
  // True once the reader pressed Fit
  let whole = false;
  const autoFit = () => whole ? fitZoom() : Math.max(readable, fitZoom());
  const apply = () => { if (onScale) onScale(z); else { svg.setAttribute('width', Math.round(baseW * z)); svg.setAttribute('height', Math.round(baseH * z)); } };
  apply();

  const width = () => scroll.clientWidth || scroll.getBoundingClientRect?.().width || 0;

  /// The zoom that fits the diagram to the pane's width.
  const fitZoom = () => {
    const w = width();
    return !w || !baseW ? z : Math.min(1, Math.max(min, (w - 6) / baseW));
  };

  /// Scale the diagram down until it fits the pane's width, and go back to its top-left corner
  const fit = (floor = 0) => {
    const next = Math.max(floor, fitZoom());
    if (Math.abs(next - z) < 0.005) return;
    z = next; apply(); movedAt = Date.now(); scroll.scrollLeft = 0; scroll.scrollTop = 0;
  };

  // When the reader last touched the pane
  let touchedAt = 0, movedAt = 0;
  const touched = () => { touchedAt = Date.now(); };
  // A scroll this code made itself
  const onScroll = () => { if (Date.now() - movedAt > 150) touched(); };

  /// Zoom about a point given in client coordinates, keeping whatever is under it still.
  const zoomAbout = (clientX        , clientY        , factor        ) => {
    const r = scroll.getBoundingClientRect();
    const cx = scroll.scrollLeft + (clientX - r.left), cy = scroll.scrollTop + (clientY - r.top);
    const prev = z;
    z = Math.min(max, Math.max(min, z * factor));
    if (z === prev) return;
    chosen = true;
    apply();
    const k = z / prev;
    scroll.scrollLeft = cx * k - (clientX - r.left);
    scroll.scrollTop = cy * k - (clientY - r.top);
  };

  // A phone has no wheel and no Ctrl, so the desktop gesture leaves touch with no zoom at all
  try { scroll.style.touchAction = 'pan-x pan-y'; } catch { /* older stub styles */ }

  const onWheel = (e     ) => {
    if (!(e.ctrlKey || e.metaKey)) return;   // plain wheel: let the container scroll normally
    e.preventDefault();
    zoomAbout(e.clientX, e.clientY, e.deltaY < 0 ? 1.1 : 1 / 1.1);
  };
  scroll.addEventListener('wheel', onWheel, { passive: false });
  const cleanups = [() => scroll.removeEventListener('wheel', onWheel)];

  // --- Pinch, for touch and trackpad-as-pointer. Two live pointers own the gesture; one is a pan.
  const pts = new Map                                  ();
  let pinchFrom = 0;
  const spread = () => {
    const [a, b] = [...pts.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const mid = () => {
    const [a, b] = [...pts.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };

  const onPointerDown = (e     ) => {
    touched();
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) pinchFrom = spread();
  };
  const onPointerMove = (e     ) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size !== 2 || !pinchFrom) return;
    e.preventDefault?.();
    const now = spread();
    if (!now) return;
    const m = mid();
    zoomAbout(m.x, m.y, now / pinchFrom);
    pinchFrom = now;
  };
  const forget = (e     ) => { touched(); pts.delete(e.pointerId); if (pts.size < 2) pinchFrom = 0; };
  scroll.addEventListener('scroll', onScroll, { passive: true });
  cleanups.push(() => scroll.removeEventListener('scroll', onScroll));

  scroll.addEventListener('pointerdown', onPointerDown);
  scroll.addEventListener('pointermove', onPointerMove, { passive: false });
  scroll.addEventListener('pointerup', forget);
  scroll.addEventListener('pointercancel', forget);
  cleanups.push(() => {
    scroll.removeEventListener('pointerdown', onPointerDown);
    scroll.removeEventListener('pointermove', onPointerMove);
    scroll.removeEventListener('pointerup', forget);
    scroll.removeEventListener('pointercancel', forget);
  });

  if (pan) {
    // `armed` on press, but only actually pan once the pointer passes a small threshold.
    let armed = false, panning = false, sx = 0, sy = 0, sl = 0, st = 0;
    scroll.style.cursor = 'grab';
    const onDown = (e     ) => {
      if (e.button !== 0 || pts.size > 1) return;
      armed = true; panning = false; sx = e.clientX; sy = e.clientY; sl = scroll.scrollLeft; st = scroll.scrollTop;
    };
    // Track on window so a drag that runs past the container edge keeps panning until release.
    const onMove = (e     ) => {
      // Two fingers is a pinch, and on touch the browser is already scrolling for us.
      if (!armed || pts.size > 1) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (!panning && Math.hypot(dx, dy) < 4) return;   // still within click tolerance — leave the click alone
      panning = true; scroll.style.cursor = 'grabbing';
      scroll.scrollLeft = sl - dx; scroll.scrollTop = st - dy;
    };
    const onUp = () => { if (!armed) return; armed = false; if (panning) { panning = false; scroll.style.cursor = 'grab'; } };
    scroll.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    cleanups.push(() => {
      scroll.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    });
  }

  // Open fitted when the pane cannot show the diagram at its own size
  if (width() && width() < baseW) fit(readable);

  // Follow a rotation or a pane resize, unless the reader has since set their own zoom.
  let ro      = null;
  let seenW = width();
  try {
    ro = new (globalThis       ).ResizeObserver(() => {
      const w = width();
      if (!w || Math.abs(w - seenW) < 1) return;
      seenW = w;
      if (!chosen) keepPlace(autoFit());
    });
    ro.observe(scroll);
    cleanups.push(() => ro.disconnect());
  } catch { /* no ResizeObserver: the fit on open is what matters */ }

  const detach = () => cleanups.forEach(f => f());
  (detach       ).fit = () => { chosen = false; whole = true; fit(); };
  /// The view as it stands, for a redraw to pick up again
  const span = () => ({
    x: Math.max(0, (scroll.scrollWidth || 0) - (scroll.clientWidth || 0)),
    y: Math.max(0, (scroll.scrollHeight || 0) - (scroll.clientHeight || 0)),
  });
  (detach       ).view = () => {
    const { x, y } = span();
    return { z, chosen, whole, left: x ? scroll.scrollLeft / x : 0, top: y ? scroll.scrollTop / y : 0 };
  };
  const keepPlace = (next        , at                                ) => {
    const before = span();
    const left = at ? at.left : before.x ? scroll.scrollLeft / before.x : 0;
    const top = at ? at.top : before.y ? scroll.scrollTop / before.y : 0;
    z = Math.min(max, Math.max(min, next));
    apply();
    const { x, y } = span();
    movedAt = Date.now();
    scroll.scrollLeft = left * x;
    scroll.scrollTop = top * y;
  };

  /// Put a view back after a redraw
  (detach       ).setView = (v     ) => {
    if (!v || !(v.z > 0)) return;
    chosen = !!v.chosen;
    whole = !!v.whole;
    keepPlace(chosen ? v.z : autoFit(), { left: v.left || 0, top: v.top || 0 });
  };
  /// Is the reader in the middle of moving the pane
  (detach       ).busy = (quietMs = 800) => pts.size > 0 || Date.now() - touchedAt < quietMs;
  /// Zoom from a button rather than a gesture
  (detach       ).zoomBy = (factor        ) => {
    const r = scroll.getBoundingClientRect?.() || { left: 0, top: 0, width: 0, height: 0 };
    zoomAbout(r.left + r.width / 2, r.top + r.height / 2, factor);
  };
  return detach;
}

// --- Multi-PDU: per-tab instance selector ---
let _instancesCache      = null;
async function getInstances() {
  if (_instancesCache) return _instancesCache;
  const r = await api('/api/instances');
  _instancesCache = (r.body && r.body.ok) ? (r.body.instances || []) : [];
  return _instancesCache;
}
// A per-tab PDU instance picker.
function instanceSelector(onChange                       ) {
  const sel      = el('select');
  const wrap = el('label', { class: 'ld-inst', style: { display: 'none' } }, 'Instance ', sel);
  getInstances().then((list       ) => {
    if (list.length <= 1) return;
    list.forEach(i => sel.appendChild(el('option', { value: i.id, text: i.id + (i.primary ? ' (primary)' : '') })));
    sel.value = (list.find(i => i.primary) || list[0]).id;
    wrap.style.display = '';
  });
  sel.onchange = () => onChange && onChange(sel.value);
  return { wrap, get: () => sel.value || '' };
}
function withInstance(path        , instSel     ) {
  const v = instSel.get();
  return v ? path + (path.includes('?') ? '&' : '?') + 'instance=' + encodeURIComponent(v) : path;
}

// ── temp-units.ts ───────────────────────────────────────────────
// Temperatures are stored in °C and shown in Gui.TemperatureUnits.

function tempIsF()          {
  const pref = state.data?.Gui?.TemperatureUnits;
  if (pref === 'fahrenheit') return true;
  if (pref === 'celsius') return false;
  const l = String((globalThis       ).navigator?.language || '').toLowerCase();
  return /^en-(us|lr|bs|bz|ky|pw)\b/.test(l) || l === 'en-us';
}
const tempUnit = () => (tempIsF() ? '°F' : '°C');
const toTemp = (c        ) => (tempIsF() ? c * 9 / 5 + 32 : c);
/// Converts a response's temperatures.
function tempSeries(b     ) {
  if (!b?.ok || b.units !== '°C') return;
  (b.series || []).forEach((s     ) => {
    s.values = (s.values || []).map((v     ) => (typeof v === 'number' ? toTemp(v) : v));
    if (s.range) ['min', 'max', 'avg', 'last', 'p90'].forEach(k => { if (s.range[k] != null) s.range[k] = toTemp(s.range[k]); });
  });
  b.units = tempUnit();
}
const fromTemp = (v        ) => (tempIsF() ? (v - 32) * 5 / 9 : v);
const fmtTemp = (c        , digits = 0) => `${(Number(toTemp(c).toFixed(digits)) || 0).toFixed(digits)} ${tempUnit()}`;

// ── theme.ts ────────────────────────────────────────────────────
// Light / dark / follow-the-system theming.
//
// The GUI was dark-only, which is fine at 2am in a rack room and rough on a laptop in daylight. The
// stylesheet carries both palettes; this file only decides which one is in force, by setting
// `data-theme` on <html> (absent = follow the OS). index.html applies the stored choice inline before
// first paint so a reload never flashes the wrong palette.
//
// Anything that paints from the tokens (the flow SVG reads var(--accent) & friends) is repainted by
// listening for the `rpdu:theme` event.

const THEME_KEY = 'rpdu-theme';
const THEME_ORDER = ['system', 'dark', 'light'];
const THEME_GLYPH                         = { system: '◐', dark: '☾', light: '☀' };
const THEME_NAME                         = { system: 'Follow system', dark: 'Dark', light: 'Light' };

function readTheme()         {
  try { const v = localStorage.getItem(THEME_KEY); return THEME_ORDER.includes(v       ) ? (v          ) : 'system'; }
  catch { return 'system'; }
}

function applyTheme(theme        ) {
  const root      = document.documentElement;
  if (!root) return;
  // No attribute = the stylesheet's prefers-color-scheme branch decides.
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* private mode: the choice just won't persist */ }
  window.dispatchEvent?.(new CustomEvent('rpdu:theme', { detail: { theme } }));
}

// Wire the app-bar button: click cycles system -> dark -> light, and the glyph says where you are.
function initTheme() {
  const btn      = document.getElementById('st-theme');
  let theme = readTheme();
  const paint = () => {
    if (!btn) return;
    btn.textContent = THEME_GLYPH[theme];
    btn.title = `Theme: ${THEME_NAME[theme]} — click to switch`;
  };
  applyTheme(theme);
  paint();
  if (btn) btn.onclick = () => {
    theme = THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length];
    applyTheme(theme);
    paint();
  };
}

// ── realtime.ts ─────────────────────────────────────────────────
// The browser end of the push channel (#281).
//
// One EventSource carries every feed. A caller says which feed it wants and gets a callback whenever
// the server pushes a new value; the connection is (re)opened with exactly the set of feeds currently
// wanted, so nothing is computed for a tab you aren't looking at.
//
// Why SSE rather than SignalR/WebSockets: the bundle is built with the Node binary alone (no npm), so a
// client library can't be pulled in — and EventSource is already in every browser, with reconnection,
// which is most of what a hub would have bought us. See Gui/GuiEventHub.cs for the server half.
//
// Every consumer must still work without this: `realtimeLive()` reports whether the stream is actually
// carrying data, and each section keeps its manual refresh (and its polling fallback) for when it isn't.

const rtHandlers = new Map                                  ();
const rtStateWatchers = new Set                         ();
let rtSource      = null;
let rtOpenKeys = '';
let rtReopen      = null;
let rtState = 'idle';   // idle | connecting | live | down

// Whether the push stream is currently delivering. Sections use it to decide between "stay live" and
// "poll on a timer" — never assume it's up.
function realtimeLive() { return rtState === 'live'; }

function onRealtimeState(fn                         ) {
  rtStateWatchers.add(fn);
  fn(rtState);
  return () => rtStateWatchers.delete(fn);
}

function setRtState(s        ) {
  if (s === rtState) return;
  rtState = s;
  rtStateWatchers.forEach(fn => { try { fn(s); } catch { /* a broken watcher must not stop the rest */ } });
}

// A restart we asked for, so the disconnection that follows can be explained instead of alarming.
//
// Switching version, forcing a re-pull or restarting a tier all take the bridge away for a few seconds.
// The stream drops, and the app bar went bright red "Offline — the live update stream dropped", which is
// true and useless: it reads as a fault at the exact moment the thing is working as instructed, and the
// page looks hung rather than busy. Anyone who has just clicked "Switch" knows why it went away; the UI
// should too.
//
// Deliberately time-boxed. If the bridge doesn't come back inside the window, the honest report is that
// it is down — an "Updating…" that never clears would hide a rollout that actually failed.
let restartUntil = 0;
let restartWhy = '';
const restartWatchers = new Set            ();

/// Told whenever a restart is expected, so something can watch for the bridge coming back.
function onExpectRestart(fn            ) {
  restartWatchers.add(fn);
  return () => restartWatchers.delete(fn);
}

function expectRestart(why        , seconds = 150) {
  restartWhy = why;
  restartUntil = Date.now() + seconds * 1000;
  // Re-render watchers now: the drop usually lands a moment later, but the pill should change the
  // instant the action is taken, not when the socket happens to notice.
  rtStateWatchers.forEach(fn => { try { fn(rtState); } catch { /* as above */ } });
  restartWatchers.forEach(fn => { try { fn(); } catch { /* as above */ } });
}

/// The reason we're expecting a gap, or null once the window has passed.
function expectedRestart()                {
  if (Date.now() >= restartUntil) return null;
  return restartWhy;
}

/// Clear the window early — the stream is back, so the restart is over.
function restartFinished() {
  if (!restartUntil) return;
  restartUntil = 0; restartWhy = '';
}

// Subscribe to a feed key ("status", "board", "livedata:pdu2", "flow:realpower"). Returns an
// unsubscribe function; the connection re-opens with the reduced feed set when the last one goes.
function subscribeLive(key        , handler                     ) {
  if (typeof EventSource === 'undefined') return () => { };   // no push here; callers fall back to polling
  let set = rtHandlers.get(key);
  if (!set) { set = new Set(); rtHandlers.set(key, set); }
  set.add(handler);
  scheduleReopen();
  return () => {
    const s = rtHandlers.get(key);
    if (!s) return;
    s.delete(handler);
    if (!s.size) rtHandlers.delete(key);
    scheduleReopen();
  };
}

// Subscriptions arrive in bursts (a tab opening wires several at once), so coalesce them into one
// reconnect rather than tearing the stream down per handler.
function scheduleReopen() {
  clearTimeout(rtReopen);
  rtReopen = setTimeout(openStream, 30);
}

function openStream() {
  const keys = [...rtHandlers.keys()].sort();
  const wanted = keys.join(',');
  if (wanted === rtOpenKeys && rtSource) return;

  if (rtSource) { rtSource.close(); rtSource = null; }
  rtOpenKeys = wanted;
  if (!wanted) { setRtState('idle'); return; }

  setRtState('connecting');
  const src = new EventSource('/api/events?topics=' + encodeURIComponent(wanted));
  rtSource = src;

  src.onopen = () => { if (rtSource === src) setRtState('live'); };
  // EventSource retries on its own (the server sends `retry:`), so a drop is "down" until it re-opens.
  src.onerror = () => { if (rtSource === src) setRtState('down'); };

  for (const key of keys) {
    src.addEventListener(key, (ev     ) => {
      if (rtSource !== src) return;
      setRtState('live');
      let data     ;
      try { data = JSON.parse(ev.data); } catch { return; }
      const set = rtHandlers.get(key);
      if (!set) return;
      // Copy first: a handler may unsubscribe itself (a tab closing) while we're iterating.
      [...set].forEach(fn => { try { fn(data); } catch (e) { console.error('live handler failed for ' + key, e); } });
    });
  }
}

// Keep a section live for as long as it is on screen: subscribes on activation, drops on the way out,
// so nothing is computed for a page nobody is looking at. `keyOf()` is re-read on every check, so a
// section can change what it watches (a different PDU instance, a different metric) just by returning a
// different key and calling the returned sync().
function liveWhileActive(sec     , keyOf              , handler                     ) {
  let off      = null;
  let key = '';
  // A reading that lands while a control is in use waits for it to be let go.
  const deliver = holdWhileBusy(sec, handler);
  const sync = () => {
    const want = sec.classList.contains('active') ? keyOf() : '';
    if (want === key) return;
    key = want;
    if (off) { off(); off = null; }
    if (want) off = subscribeLive(want, deliver);
  };
  // activate() announces every tab switch, so this needs no knowledge of the nav.
  window.addEventListener?.('rpdu:activate', sync);
  sync();
  return sync;
}

/// Is someone using a control in this section — a dropdown they have opened, a box they are typing in?
/// A redraw rebuilds those controls, which closes the dropdown under the hand that opened it.
function busyInSection(sec     )          {
  const active      = document.activeElement;
  if (!active || active === document.body || !sec?.contains?.(active)) return false;
  return /^(select|input|textarea)$/i.test(active.tagName || '');
}

/// Wrap a handler so an update arriving while a control is in use is held, and delivered as soon as it is
/// let go. A control left focused does not freeze the page: past `maxHoldMs` the update goes through.
function holdWhileBusy(sec     , handler                     , maxHoldMs = 60_000) {
  let held      = null;
  let since = 0;
  const flush = () => {
    if (held === null) return;
    const data = held;
    held = null;
    since = 0;
    handler(data);
  };
  // Let go of the control, and whatever arrived meanwhile is drawn.
  sec?.addEventListener?.('focusout', () => setTimeout(() => { if (!busyInSection(sec)) flush(); }, 0));
  return (data     ) => {
    if (!busyInSection(sec)) { flush(); handler(data); return; }
    if (since && Date.now() - since >= maxHoldMs) { held = data; flush(); return; }
    if (!since) since = Date.now();
    held = data;
  };
}

// ── ranges.ts ───────────────────────────────────────────────────
// Settings outside their schema's range.

const NO_LIMIT = 2_147_483_647;

/// A number setting's range error, or ''.
function rangeMessage(node     , value     )         {
  if ((node.type !== 'int' && node.type !== 'double') || value === null || value === undefined || value === '') return '';
  const n = Number(value);
  if (!Number.isFinite(n)) return 'Must be a number';
  if (node.type === 'int' && !Number.isInteger(n)) return 'Must be a whole number';
  if (node.min != null && n < node.min) return `Must be at least ${Number(node.min).toLocaleString()}`;
  if (node.max != null && node.max < NO_LIMIT && n > node.max) return `Must be ${Number(node.max).toLocaleString()} or less`;
  return '';
}

/// Every setting out of range.
function rangeErrors(schema       , data     )               {
  const found               = [];
  const walk = (node     , value     , path          , label        ) => {
    if (value === null || value === undefined) return;
    if (node.type === 'object') (node.properties || []).forEach((p     ) => walk(p, value[p.key], [...path, p.key], p.label || p.key));
    else if ((node.type === 'list' || node.type === 'dictionary') && node.valueSchema && typeof value === 'object')
      Object.keys(value).forEach(k => walk(node.valueSchema, value[k], [...path, k], node.valueSchema.label || label));
    else {
      const message = rangeMessage(node, value);
      if (message) found.push({ path, label, message });
    }
  };
  (schema || []).forEach(n => n.isPlugin ? walk(n, data?.Plugins?.[n.key], ['Plugins', n.key], n.label) : walk(n, data?.[n.key], [n.key], n.label));
  return found;
}

// ── dirty.ts ────────────────────────────────────────────────────
// Unsaved-change tracking.

let dirtyBaseline      = {};
let dirtyChanges        = [];
let outOfRange               = [];
const dirtyWatchers = new Set                          ();
// Path to .field element.
const dirtyFields = new Map             ();
// Paths whose values must never be shown in the review list.
const dirtySecrets = new Set        ();

let renames                     = [];

function pathKey(path          ) { return path.join('.'); }

// Node renames since the last save, chained.
function noteRename(from        , to        ) {
  const prior = renames.find(r => r[1] === from);
  if (prior) prior[1] = to; else renames.push([from, to]);
  renames = renames.filter(([a, b]) => a !== b);
}

// The save URL, with pending renames.
function configSaveUrl() {
  return renames.length ? `/api/config?renames=${encodeURIComponent(JSON.stringify(renames))}` : '/api/config';
}

// Set the saved state, on load and after a save.
function setBaseline(data      ) {
  dirtyBaseline = JSON.parse(JSON.stringify(data ?? exportData()));
  renames = [];
  refreshDirty();
}

// Register a field so changes can be marked.
function registerField(path          , fieldEl     , secret          ) {
  dirtyFields.set(pathKey(path), fieldEl);
  if (secret) dirtySecrets.add(pathKey(path));
}
function clearFieldRegistry() { dirtyFields.clear(); dirtySecrets.clear(); }

function changes() { return dirtyChanges; }
const invalidSettings = () => outOfRange;
/// The first range error, and how many more.
function invalidText() {
  const [first, ...more] = outOfRange;
  return first ? `${first.label}: ${first.message.toLowerCase()}${more.length ? ` (and ${more.length} more)` : ''}` : '';
}
function isDirty() { return dirtyChanges.length > 0; }

function onDirty(fn                          ) {
  dirtyWatchers.add(fn);
  fn(dirtyChanges);
  return () => dirtyWatchers.delete(fn);
}

// Recompute the changes after an edit, load, save or discard.
function refreshDirty() {
  const now = exportData();
  dirtyChanges = diffConfig(dirtyBaseline, now);
  outOfRange = rangeErrors(state.schema, now);
  const wrong = new Map(outOfRange.map(e => [pathKey(e.path), e.message]));

  const changed = new Set(dirtyChanges.map(c => pathKey(c.path)));
  dirtyFields.forEach((fieldEl, key) => {
    // A container is marked when anything in it changed.
    const hit = changed.has(key) || [...changed].some(c => c.startsWith(key + '.'));
    if (fieldEl.classList) fieldEl.classList[hit ? 'add' : 'remove']('dirty');
    markInvalid(fieldEl, wrong.get(key) || '');
  });

  dirtyWatchers.forEach(fn => { try { fn(dirtyChanges); } catch { /* one bad watcher must not block the rest */ } });
}

// Range error under a field.
function markInvalid(fieldEl     , message        ) {
  let note = fieldEl.rangeNote;
  if (!note && !message) return;
  if (!note) {
    note = fieldEl.rangeNote = document.createElement('div');
    note.className = 'field-error';
    note.setAttribute('role', 'alert');
    fieldEl.appendChild(note);
  }
  note.textContent = message;
  note.hidden = !message;
  fieldEl.classList[message ? 'add' : 'remove']('invalid');
  fieldEl.querySelector('input')?.setAttribute('aria-invalid', String(!!message));
}

// Discard edits. The caller rebuilds the form.
function discardChanges() {
  state.data = JSON.parse(JSON.stringify(dirtyBaseline));
  renames = [];
  return state.data;
}

// Pending edits under a nav entry's paths.
function changeCountFor(spec        , claimed           = []) {
  const under = (path          , p        ) => p.split('.').every((k, i) => path[i] === k);
  const prefixes = spec.split(',').map(s => s.trim()).filter(Boolean);
  const owners = claimed.filter(q => !q.endsWith('.*'));
  return dirtyChanges.filter(c => prefixes.some(p => p.endsWith('.*')
    ? under(c.path, p.slice(0, -2)) && !owners.some(q => under(c.path, q))
    : under(c.path, p))).length;
}

// --- Diff ------------------------------------------------------------------------------------------

function isPlainObject(v     ) { return v != null && typeof v === 'object' && !Array.isArray(v); }

// Empty is empty however it's spelled.
function prune(v     )      {
  if (v === null || v === undefined || v === '') return undefined;
  if (Array.isArray(v)) {
    const arr = v.map(prune).filter(x => x !== undefined);
    return arr.length ? arr : undefined;
  }
  if (isPlainObject(v)) {
    const out      = {};
    for (const k of Object.keys(v)) { const p = prune(v[k]); if (p !== undefined) out[k] = p; }
    return Object.keys(out).length ? out : undefined;
  }
  return v;
}

function same(a     , b     ) { return JSON.stringify(a ?? null) === JSON.stringify(b ?? null); }

function diffConfig(before     , after     ) {
  const out        = [];
  walk(prune(before), prune(after), [], [], out);
  return out;
}

/// Name of a list entry on the review sheet.
function entryName(entry     , index        ) {
  for (const k of ['Type', 'Id', 'Name', 'Key']) if (entry && typeof entry[k] === 'string' && entry[k]) return entry[k];
  return `#${index + 1}`;
}

// `path` matches the form's fields; `label` is shown on the review sheet.
function walk(a     , b     , path          , label          , out       ) {
  if (same(a, b)) return;

  // Recurse while both sides are object-shaped (or absent).
  const objectish = (v     ) => v === undefined || isPlainObject(v);
  if ((isPlainObject(a) || isPlainObject(b)) && objectish(a) && objectish(b)) {
    const keys = [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])];
    for (const k of keys) walk((a || {})[k], (b || {})[k], [...path, k], [...label, k], out);
    return;
  }

  // Same length: report the edited setting, not the list.
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && [...a, ...b].every(isPlainObject)) {
    a.forEach((_     , i        ) => walk(a[i], b[i], [...path, String(i)], [...label, entryName(b[i], i)], out));
    return;
  }

  out.push({ path, label, key: pathKey(path), from: a, to: b, secret: dirtySecrets.has(pathKey(path)) });
}

// --- Display ---------------------------------------------------------------------------------------

// A change's value as text. Secrets are masked.
function formatValue(v     , secret          ) {
  if (v === undefined || v === null) return '(not set)';
  if (secret) return '••••••';
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  if (Array.isArray(v)) return `${v.length} ${v.length === 1 ? 'entry' : 'entries'}`;
  if (isPlainObject(v)) {
    const s = JSON.stringify(v);
    return s.length > 120 ? s.slice(0, 117) + '…' : s;
  }
  return String(v);
}

// ── tags.ts ─────────────────────────────────────────────────────
// Tag vocabulary, chip editor, and rename/remove across every holder and filter.

/// Where a tag can be defined: a node, a breaker, or an auto-tag rule.
function tagHolders()                                                                                                 {
  const flow = (state.data || {}).EnergyFlow || {};
  const out        = [];
  (flow.Nodes || []).forEach((n     ) => out.push({
    list: () => n.Tags, set: (v          ) => { n.Tags = v.length ? v : undefined; },
    what: 'node', name: n.Label || n.Id || '(unnamed)',
  }));
  (flow.Panels || []).forEach((p     ) => (p.Breakers || []).forEach((b     ) => out.push({
    list: () => b.Tags, set: (v          ) => { b.Tags = v.length ? v : undefined; },
    what: 'breaker', name: `${p.Name || p.Id} ${b.Number || b.Slot}${b.Description ? ' — ' + b.Description : ''}`,
  })));
  (flow.AutoTags || []).forEach((r     ) => out.push({
    list: () => r.Tags, set: (v          ) => { r.Tags = v; },
    what: 'rule', name: r.Match || '(empty match)',
  }));
  return out;
}

/// Per-destination tag filters.
function tagReferences()                                                                                    {
  const d = state.data || {};
  const filters                  = [
    [(d.Prometheus || {}).NodeTags, 'Prometheus'],
    [(d.EmonCMS || {}).NodeTags, 'EmonCMS'],
    [(d.EnergyFlow || {}).MqttExportTags, 'MQTT export'],
    [((d.HomeAssistant || {}).EnergyDashboard || {}).NodeTags, 'HA Energy Dashboard'],
  ];
  const out        = [];
  filters.forEach(([f, where]) => {
    if (!f) return;
    out.push({ list: () => f.Include, set: (v          ) => { f.Include = v; }, where: where + ' include' });
    out.push({ list: () => f.Exclude, set: (v          ) => { f.Exclude = v; }, where: where + ' exclude' });
  });
  return out;
}

/// Declared tags, used or not.
function declaredTags()                                           {
  const flow = (state.data || {}).EnergyFlow || {};
  return (flow.Tags || []).filter((t     ) => t && String(t.Name || '').trim());
}

/// A declared tag's description.
function tagDescription(tag        )         {
  const d = declaredTags().find(x => String(x.Name).trim().toLowerCase() === tag.trim().toLowerCase());
  return (d && d.Description) || '';
}

/// Declare a tag. False when it already exists.
function declareTag(name        , description = '')          {
  const n = (name || '').trim();
  if (!n) return false;
  const flow = (state.data || {}).EnergyFlow || ((state.data || {}).EnergyFlow = {});
  const list = flow.Tags || (flow.Tags = []);
  if (list.some((t     ) => String(t.Name || '').trim().toLowerCase() === n.toLowerCase())) return false;
  list.push({ Name: n, Description: description });
  return true;
}

/// Undeclare a tag without removing it from holders.
function undeclareTag(name        ) {
  const flow = (state.data || {}).EnergyFlow || {};
  if (!flow.Tags) return;
  flow.Tags = flow.Tags.filter((t     ) => String(t.Name || '').trim().toLowerCase() !== name.trim().toLowerCase());
}

/// Every tag the document defines, in a stable order.
function knownTags()           {
  const seen = new Map                ();
  declaredTags().forEach(d => {
    const k = String(d.Name || '').trim();
    if (k && !seen.has(k.toLowerCase())) seen.set(k.toLowerCase(), k);
  });
  tagHolders().forEach(h => (h.list() || []).forEach(t => {
    const k = String(t || '').trim();
    if (k && !seen.has(k.toLowerCase())) seen.set(k.toLowerCase(), k);
  }));
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/// How many things carry a tag, and what they are.
function tagUsage(tag        )                                              {
  const same = (t        ) => t.trim().toLowerCase() === tag.trim().toLowerCase();
  return {
    holders: tagHolders().filter(h => (h.list() || []).some(same)).map(h => `${h.what}: ${h.name}`),
    references: tagReferences().filter(r => (r.list() || []).some(same)).map(r => r.where),
  };
}

/// Rename a tag everywhere.
function renameTag(from        , to        ) {
  declaredTags().forEach((d     ) => {
    if (String(d.Name).trim().toLowerCase() === from.trim().toLowerCase()) d.Name = to.trim();
  });
  const same = (t        ) => t.trim().toLowerCase() === from.trim().toLowerCase();
  const swap = (v                      ) => {
    if (!v) return undefined;
    const out           = [];
    v.forEach(t => { const next = same(t) ? to.trim() : t; if (next && !out.some(x => x.toLowerCase() === next.toLowerCase())) out.push(next); });
    return out;
  };
  [...tagHolders(), ...tagReferences()].forEach((h     ) => {
    const current = h.list();
    if (!current || !current.some(same)) return;
    h.set(swap(current) || []);
  });
}

/// Remove a tag from everything that carries or names it.
function removeTag(tag        ) {
  undeclareTag(tag);
  const same = (t        ) => t.trim().toLowerCase() === tag.trim().toLowerCase();
  [...tagHolders(), ...tagReferences()].forEach((h     ) => {
    const current = h.list();
    if (!current || !current.some(same)) return;
    h.set(current.filter((t        ) => !same(t)));
  });
}

// Shared <datalist> for free-entry tag boxes.
const DATALIST_ID = 'rpdu-known-tags';
function syncTagDatalist() {
  let dl      = document.getElementById(DATALIST_ID);
  if (!dl) {
    dl = el('datalist', { id: DATALIST_ID });
    document.body.appendChild(dl);
  }
  dl.innerHTML = '';
  knownTags().forEach(t => dl.appendChild(el('option', { value: t })));
  return dl;
}

/// Chip editor for a tag list. Edits `arr` in place.
function tagInput(arr          , opts                  = {})              {
  const wrap = el('div', { class: 'tag-input' });
  const changed = () => { syncTagDatalist(); refreshDirty(); opts.onChange?.(); draw(); };

  const add = (raw        ) => {
    const t = (raw || '').trim();
    if (!t) return false;
    if (arr.some(x => String(x).trim().toLowerCase() === t.toLowerCase())) return true;   // already there
    arr.push(t);
    changed();
    return true;
  };

  const draw = () => {
    wrap.innerHTML = '';
    arr.forEach((t, i) => {
      const chip = el('span', { class: 'tag-chip' }, el('span', { text: String(t) }));
      const x = el('button', { class: 'tag-x', title: `Remove “${t}”`, text: '✕' });
      x.onclick = () => { arr.splice(i, 1); changed(); };
      chip.appendChild(x);
      if (opts.strict && !knownTags().some(k => k.toLowerCase() === String(t).trim().toLowerCase())) {
        chip.classList.add('tag-unknown');
        chip.title = `No node or rule carries “${t}”, so this line does nothing.`;
      }
      wrap.appendChild(chip);
    });

    const known = knownTags().filter(k => !arr.some(x => String(x).trim().toLowerCase() === k.toLowerCase()));

    if (opts.strict) {
      if (!known.length) {
        wrap.appendChild(el('span', {
          class: 'desc', style: { margin: '0' },
          text: arr.length ? 'every tag is already listed' : 'no tags defined yet — tag a node or add a rule on the Nodes page',
        }));
        return;
      }
      const sel = el('select', { class: 'tag-pick' })                     ;
      sel.appendChild(el('option', { value: '', text: '+ add tag…' }));
      known.forEach(k => sel.appendChild(el('option', { value: k, text: k })));
      sel.onchange = () => { if (sel.value) add(sel.value); };
      wrap.appendChild(sel);
      return;
    }

    syncTagDatalist();
    if (known.length) {
      const pick = el('select', { class: 'tag-pick' })                     ;
      pick.appendChild(el('option', { value: '', text: `existing (${known.length})…` }));
      known.forEach(k => pick.appendChild(el('option', { value: k, text: k })));
      pick.onchange = () => { if (pick.value) add(pick.value); };
      wrap.appendChild(pick);
    }
    const input = el('input', {
      type: 'text', class: 'tag-new', placeholder: opts.placeholder || 'add tag…', list: DATALIST_ID,
    })                    ;
    input.onkeydown = (ev     ) => {
      if (ev.key !== 'Enter' && ev.key !== ',' && ev.key !== 'Tab') return;
      if (ev.key === 'Tab' && !input.value.trim()) return;   // let Tab move on when there's nothing to commit
      ev.preventDefault();
      if (add(input.value)) input.value = '';
      // Restore focus after redraw.
      (wrap.querySelector('.tag-new')                    )?.focus();
    };
    // Commit on blur.
    input.onblur = () => { if (input.value.trim()) { add(input.value); input.value = ''; } };
    wrap.appendChild(input);
  };

  draw();
  return wrap;
}

// ── template-field.ts ───────────────────────────────────────────
// Help for a templated text field: what each {placeholder} means, an example of what it becomes, and a
// preview of the whole template filled in. Click a placeholder to insert it at the cursor, or drag it in.
//
// The placeholders a field takes come from the server ([TemplateVariables] on the setting, served as
// `templateVars` in the schema), so any templated setting drawn from the schema gets this for nothing; a
// hand-built field passes its list and, where it knows them, the real values (the node being edited).

const firstPdu = () => Object.keys(state.data?.Pdus || {})[0];

/// Every placeholder the server fills in, what it stands for, and a plausible value for the preview.
const TEMPLATE_VARS                              = {
  device: { what: 'PDU name', example: () => 'rack_pdu_1' },
  instance: { what: 'PDU entry key (Pdus)', example: () => firstPdu() || 'default' },
  serial: { what: 'PDU serial number', example: () => 'A1B2C3D4' },
  source: { what: 'Outlet or source ID', example: () => 'dell_md1200' },
  outlet: { what: 'Outlet ID (same as {source})', example: () => 'dell_md1200' },
  name: { what: 'Display name', example: () => 'Dell MD1200' },
  number: { what: 'Outlet number', example: () => '7' },
  group: { what: 'Outlet group name', example: () => 'Rack A' },
  type: { what: 'Measurement type', example: () => 'realpower' },
  metric: { what: 'Metric', example: () => 'realpower' },
  units: { what: 'Units', example: () => 'W' },
  node: { what: 'Node ID', example: () => 'solar' },
  id: { what: 'Node ID', example: () => 'solar' },
  label: { what: 'Node label', example: () => 'Solar (PV)' },
  kind: { what: 'Node kind', example: () => 'solar' },
  parent: { what: 'MQTT parent topic', example: () => state.data?.MQTT?.ParentTopic || 'rPDU2MQTT' },
  base: { what: 'EmonCMS MQTT base topic', example: () => state.data?.EmonCMS?.MqttBaseTopic || 'emon' },
};

/// The placeholder chips and the preview for `input`, which must sync its model in its `onchange`.
function templateHelp(input     , vars          , opts                   = {}) {
  const exampleOf = (v        ) => opts.examples?.[v] ?? TEMPLATE_VARS[v]?.example() ?? v;
  const box = el('div', { class: 'tpl-help' });
  let dragging = false;

  const chips = el('div', { class: 'tpl-vars' });
  vars.forEach(v => {
    const token = '{' + v + '}';
    const chip = el('button', { class: 'tpl-chip', type: 'button' },
      el('code', { class: 'tpl-token', text: token }),
      el('span', { class: 'tpl-eg', text: exampleOf(v) }))                     ;
    chip.draggable = true;
    chip.title = `${TEMPLATE_VARS[v]?.what || v} — e.g. ${exampleOf(v)}. Click to insert at the cursor, or drag into the field.`;
    chip.dataset.var = v;
    chip.onclick = () => {
      const len = String(input.value || '').length;
      const s = input.selectionStart ?? len, e = input.selectionEnd ?? len;
      input.value = String(input.value || '').slice(0, s) + token + String(input.value || '').slice(e);
      const pos = s + token.length;
      input.focus?.();
      input.setSelectionRange?.(pos, pos);
      sync();
    };
    chip.addEventListener('dragstart', (ev     ) => {
      dragging = true;
      ev.dataTransfer?.setData('text/plain', token);
      if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'copy';
    });
    chip.addEventListener('dragend', () => { dragging = false; input.focus?.(); });
    chips.appendChild(chip);
  });

  const preview = el('div', { class: 'tpl-preview' });
  const draw = () => {
    preview.innerHTML = '';
    const typed = String(input.value || '');
    box.classList.toggle('is-blank', !typed);
    const value = typed || opts.blankTemplate || '';
    preview.appendChild(el('span', { class: 'tpl-arrow', text: '→' }));
    if (!value) {
      preview.appendChild(el('span', { class: 'tpl-blank', text: opts.whenBlank || 'blank' }));
      return;
    }
    if (!typed) preview.appendChild(el('span', { class: 'tpl-blank', text: 'default: ' }));
    // Literal text as typed, each placeholder as the value it becomes, and anything in braces this field
    // does not know as an error: it would be written out as-is.
    value.split(/(\{[A-Za-z_]+\})/).forEach(part => {
      if (!part) return;
      const m = /^\{([A-Za-z_]+)\}$/.exec(part);
      if (!m) { preview.appendChild(el('span', { class: 'tpl-lit', text: part })); return; }
      if (vars.includes(m[1])) preview.appendChild(el('span', { class: 'tpl-val', text: exampleOf(m[1]), title: part }));
      else preview.appendChild(el('span', { class: 'tpl-bad', text: part, title: `${part} is not a placeholder here; it is written as-is.` }));
    });
  };
  /// Write the new text through the field's own handler, so the model and the save bar see it.
  const sync = () => {
    if (typeof input.onchange === 'function') input.onchange({ target: input });
    refreshDirty();
    draw();
  };
  input.addEventListener('input', draw);
  input.addEventListener('change', draw);
  // A dropped placeholder lands where the pointer is; the browser inserts it, and it is kept from there.
  input.addEventListener('drop', () => setTimeout(sync, 0));
  draw();

  // The placeholders are shown while the field is being edited; otherwise only the preview of what it
  // holds. A click on a chip takes focus from the field for a moment, so closing waits to see where it went.
  const open = () => {
    box.classList.add('is-open');
    // Opening near the foot of a dialog would put the chips under its pinned footer.
    setTimeout(() => {
      const panel = box.closest?.('.sheet-panel');
      if (!panel?.getBoundingClientRect) return;
      const foot = panel.querySelector('.sheet-sticky-foot');
      const limit = (foot || panel).getBoundingClientRect().top - (foot ? 8 : 0);
      const over = box.getBoundingClientRect().bottom - limit;
      if (over > 0) panel.scrollTop += over;
    }, 0);
  };
  const closeUnlessInside = () => setTimeout(() => {
    const at = document.activeElement;
    if (dragging || at === input || (at && box.contains(at))) return;
    box.classList.remove('is-open');
  }, 150);
  input.addEventListener('focus', open);
  input.addEventListener('blur', closeUnlessInside);
  box.addEventListener('focusout', closeUnlessInside);

  box.append(chips, preview);
  return box;
}

// ── choices.ts ──────────────────────────────────────────────────

/// The help for one choice; blank means the default.
function choiceHelp(node     , v        )         {
  const help = (x     ) => node?.enumDescriptions?.[(node.enumValues || []).indexOf(x)] || '';
  return help(v) || (v === '' && node?.default ? help(String(node.default)) : '');
}

/// The schema of a setting, by its path. Lists and maps are stepped into.
function schemaAt(...path          )      {
  let nodes        = state.schema || [], found      = null;
  for (const key of path) {
    found = nodes.find((n     ) => n.key === key);
    if (!found) return null;
    nodes = found.properties || found.valueSchema?.properties || [];
  }
  return found;
}

/// Puts each choice's help on its option, and the chosen one's on the dropdown.
function choiceTips(sel     , ...path          ) {
  const node = schemaAt(...path);
  Array.from(sel.children || []).forEach((o     ) => { o.title = choiceHelp(node, o.value) || o.title || ''; });
  const base = sel.title || '';
  const show = () => { sel.title = choiceHelp(node, sel.value) || base; };
  sel.addEventListener('change', show);
  show();
  return sel;
}

/// The chosen option's help, as a line under the dropdown.
function choiceLine(sel     , path          , fallback = '') {
  choiceTips(sel, ...path);
  const node = schemaAt(...path);
  const line = el('div', { class: 'desc choice-help' });
  const show = () => { line.textContent = choiceHelp(node, sel.value) || fallback; };
  sel.addEventListener('change', show);
  show();
  return line;
}

// ── flow-vocabulary.ts ──────────────────────────────────────────
// The shared vocabulary: metrics, node kinds, node modes, source types, Modbus shapes.
const METRICS                                       = [
  ['realpower', 'Power', 'W', ['W', 'kW', 'MW']],
  ['apparentpower', 'Apparent power', 'VA', ['VA', 'kVA']],
  ['energy', 'Energy', 'kWh', ['Wh', 'kWh', 'MWh']],
  ['current', 'Current', 'A', ['A', 'mA']],
  ['current_l1', 'Current L1', 'A', ['A', 'mA']],
  ['current_l2', 'Current L2', 'A', ['A', 'mA']],
  ['voltage', 'Voltage', 'V', ['mV', 'V', 'kV']],
  ['frequency', 'Frequency', 'Hz', ['Hz']],
  ['powerfactor', 'Power factor', '', ['']],
  ['soc', 'State of charge', '%', ['%', 'fraction']],
  ['percent', 'Percentage', '%', ['%', 'fraction']],
  ['temperature', 'Temperature', '°C', ['°C', 'K']],
];
// Which metrics the flow may sum from the leaves upward. Mirrors FlowUnits.IsAdditive.
const ADDITIVE_METRICS = new Set(['realpower', 'apparentpower', 'energy', 'energy_d', 'current', 'current_l1', 'current_l2']);
const isAdditiveMetric = (key         ) => ADDITIVE_METRICS.has(key || '');
const SOURCE_METRICS = METRICS.map(m => m[0]);
const metricMeta = (key         ) => METRICS.find(m => m[0] === key) || METRICS[0];
// Metrics the diagram can be drawn by but nothing can be *bound* to, so they stay out of METRICS.
const DERIVED_METRIC_LABELS                         = { energy_d: 'Energy', cost_d: 'Cost', cost: 'Cost' };
const metricLabel = (key         ) => DERIVED_METRIC_LABELS[key || ''] || metricMeta(key)[1];
// The live-cache key a source reads under, given its direction.
const sourceMetricKey = (src     ) => { const m = src.Metric || 'realpower'; return src.Direction === 'in' ? m + '#in' : m; };

// What a virtual node represents — mirrors [AllowedValues] on EnergyFlowNode.Kind.
const NODE_KINDS                               = [
  ['node', 'Virtual node', SOURCE_METRICS],
  ['panel', 'Electrical panel', ['realpower', 'apparentpower', 'current', 'current_l1', 'current_l2', 'voltage', 'energy', 'powerfactor']],
  ['breaker', 'Breaker / circuit', ['realpower', 'apparentpower', 'current', 'current_l1', 'current_l2', 'voltage', 'energy', 'powerfactor']],
  ['inverter', 'Inverter', SOURCE_METRICS],
  ['battery', 'Battery', ['realpower', 'energy', 'current', 'voltage', 'soc']],
  ['solar', 'Solar / PV', ['realpower', 'energy', 'current', 'voltage']],
  ['grid', 'Grid', SOURCE_METRICS],
  ['load', 'Load', ['realpower', 'apparentpower', 'energy', 'current', 'current_l1', 'current_l2', 'voltage', 'powerfactor']],
];
/// A load is where power is used, so it feeds nothing; a circuit that feeds other nodes is a breaker.
const feedsNothing = (kind         ) => kind === 'load';
/// Kinds whose leftover is worth a node of its own; the bridge ticks Create untracked for them when it loads the config.
const untrackedByDefault = (kind         ) => kind === 'panel' || kind === 'inverter' || kind === 'grid';
const kindMeta = (kind         ) => NODE_KINDS.find(k => k[0] === (kind || 'node')) || NODE_KINDS[0];

// Source binding types — mirrors [AllowedValues] on EnergyFlowSource.Type.
// The built-in source types, and their labels. A plugin's type is appended from the schema at render
// time (see sourceTypes()), so contributing one needs no edit here.
const BUILTIN_SOURCE_TYPES                     = [
  ['mqtt', 'MQTT topic'], ['modbus', 'Modbus TCP'],
  ['emoncms', 'EmonCMS feed'], ['homeassistant', 'Home Assistant entity'],
  ['derived', 'Calculated'],
];

/// Every source type on offer: the built-ins, plus whatever the server says a plugin contributed.
///
/// Read from the schema rather than kept in step by hand — the server already fills the Type field's
/// choices with the plugin types it loaded, and duplicating that list here is how the dropdown ends up
/// missing a type the backend accepts.
function sourceTypes(schema       )                     {
  const known = new Map                (BUILTIN_SOURCE_TYPES);
  // EnergyFlow -> Nodes -> Sources -> Type carries the enum the server built.
  const find = (nodes       )      => {
    for (const n of nodes || []) {
      if (n.key === 'Type' && Array.isArray(n.enumValues)) return n;
      const deeper = find(n.properties || (n.valueSchema ? [n.valueSchema] : []));
      if (deeper) return deeper;
    }
    return null;
  };
  const flow = (schema || []).find((n     ) => n.key === 'EnergyFlow');
  const typeNode = flow ? find(flow.properties || []) : null;
  const labels = typeNode?.enumLabels || {};
  (typeNode?.enumValues || []).forEach((v        ) => {
    if (v && !known.has(v)) known.set(v, labels[v] || v);
  });
  return [...known.entries()]                      ;
}

// Metrics whose sign carries direction, so inverting one is meaningful (export vs import, charge vs discharge).
const SIGNED_METRICS = ['realpower', 'apparentpower', 'current'];
// Metrics where an in/out direction means anything at all.
const DIRECTIONAL_METRICS = [...SIGNED_METRICS, 'energy'];

// Why a "Current" cell can sit empty — the thing every new binding trips over.
const LIVE_HINT = 'Latest live value. MQTT updates when the device sends, Modbus on the next poll. New or changed bindings are read after you save.';
const MODBUS_REGISTER_TYPES = ['holding', 'input'];
const MODBUS_DATATYPES = ['uint16', 'int16', 'uint32', 'int32', 'float32'];
const MODBUS_WORDORDERS = ['big', 'little'];

// Mirrors [AllowedValues] on EnergyFlowNode.InputWiring.
const INPUT_WIRINGS                     = [
  ['', 'Not set'],
  ['series', 'Series (volts add, amps shared)'],
  ['parallel', 'Parallel (amps add, volts shared)'],
];

const AC_KINDS = ['inverter', 'grid', 'panel', 'breaker', 'pdu', 'outlet', 'load'];
// Mirrors InputWiring.DcSide.
function dcSide(kindOf                                    , links       )              {
  const feeders = new Map                  (), dc = new Set        ();
  links.forEach(l => feeders.set(l.To, [...(feeders.get(l.To) || []), l.From]));
  const ac = (id        ) => AC_KINDS.includes(kindOf(id) || 'node');
  links.flatMap(l => [l.From, l.To]).forEach(id => { if (['solar', 'battery'].includes(kindOf(id) || '')) dc.add(id); });
  for (let size = -1; size !== dc.size;) {
    size = dc.size;
    feeders.forEach((from, id) => {
      if (dc.has(id)) from.forEach(f => { if (!ac(f)) dc.add(f); });
      else if (!ac(id) && from.every(f => dc.has(f))) dc.add(id);
    });
  }
  return dc;
}

// How an unmeasured node is valued — mirrors [AllowedValues] on EnergyFlowNode.Mode.
const NODE_MODES                     = [
  ['none', 'None (nothing inferred)'],
  ['auto', 'Auto (aggregate)'],
  ['static', 'Static (fixed value)'],
  ['residual', 'Residual (untracked feeder)'],
  ['untracked', 'Untracked (child of a measured parent)'],
];

// ── source-editors.ts ───────────────────────────────────────────
// Which editor a source binding gets, keyed by its type.
//
// A binding's Source and Details columns are type-specific: MQTT wants a topic picker and a JSON field,
// Modbus wants a connection and a register spec. Those two are built into this bundle because they are
// genuinely bespoke — a topic browser and a register scanner are not a form.
//
// Everything else falls back to the generic editor, which reads and writes the binding's open `Settings`
// bag. That is what lets a plugin contribute a source type without shipping any TypeScript: it declares
// the type on the server, the node editor offers it in the dropdown, and its settings are editable here
// as ordinary key/value rows. A plugin that later wants a bespoke editor registers one; nothing else has
// to change.

/// Renders the Source and Details cells for one binding. Returns the two cells, in order.

const editors = new Map                      ();

/// Register a bespoke editor for a source type. Built-ins call this; a future plugin editor would too.
function registerSourceEditor(type        , editor              ) {
  editors.set(type.toLowerCase(), editor);
}

/// The editor for a type, or null when it should use the generic one.
function sourceEditorFor(type                    )                      {
  return editors.get((type || 'mqtt').toLowerCase()) || null;
}

/// The generic editor: the binding's own Settings, as editable rows.
///
/// Deliberately shows what is there rather than guessing what should be — the server knows a plugin's
/// source type exists but nothing describes its fields, and inventing a form for fields nobody declared
/// would be worse than an honest key/value list.
function genericSourceEditor(src     , onChange            )             {
  if (!src.Settings) src.Settings = {};

  const rows = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } });

  const draw = () => {
    rows.innerHTML = '';
    Object.keys(src.Settings).forEach(key => {
      const row = el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } });
      const k = el('input', { type: 'text', value: key, style: { width: '110px' } })                    ;
      const v = el('input', { type: 'text', value: String(src.Settings[key] ?? ''), style: { width: '150px' } })                    ;
      k.onchange = () => {
        if (!k.value.trim() || k.value === key) { k.value = key; return; }
        src.Settings[k.value.trim()] = src.Settings[key];
        delete src.Settings[key];
        onChange(); draw();
      };
      v.onchange = () => { src.Settings[key] = v.value; onChange(); };
      const del = btn('✕', 'danger');
      del.title = `Remove '${key}'`;
      del.onclick = () => { delete src.Settings[key]; onChange(); draw(); };
      row.append(k, v, del);
      rows.appendChild(row);
    });

    const add = btn('+ setting');
    add.onclick = () => {
      let name = 'setting', n = 1;
      while (name in src.Settings) name = `setting${++n}`;
      src.Settings[name] = '';
      onChange(); draw();
    };
    rows.appendChild(add);
  };
  draw();

  return [
    el('td', {}, el('span', { class: 'desc', style: { margin: '0' }, text: 'plugin source' })),
    el('td', {}, rows),
  ];
}

// --- IoTaWatt: pick a series off the device -----------------------------------------------------------

let iotaWattSeriesCache                        = null;

/// Every configured IoTaWatt's series with its current value, fetched once per page load.
function iotaWattSeries(force = false)                 {
  if (force || !iotaWattSeriesCache) {
    iotaWattSeriesCache = api('/api/integrations/iotawatt/series', { method: 'POST' })
      .then(r => (r.body?.result?.devices || [])         )
      .catch(() => []         );
  }
  return iotaWattSeriesCache;
}

/// Device (only when more than one is configured) and series, as dropdowns filled from the device.
function iotaWattSourceEditor(src     , onChange            )             {
  if (!src.Settings) src.Settings = {};
  const devices        = ((state.data?.Plugins?.iotawatt?.Devices) || []).filter((d     ) => d && d.Id && d.Enabled !== false);

  const deviceSel = el('select', { style: { width: 'auto' } })                     ;
  devices.forEach(d => deviceSel.appendChild(el('option', { value: d.Id, text: d.Name || d.Id })));
  if (src.Settings.Device) deviceSel.value = src.Settings.Device;
  deviceSel.style.display = devices.length > 1 ? '' : 'none';

  const seriesSel = el('select', { style: { width: 'auto', minWidth: '160px' } })                     ;
  const detail = el('div', { class: 'desc', style: { margin: '0' }, text: '' });
  const refresh = btn('↻');
  refresh.title = 'Read the series list from the IoTaWatt again.';

  const device = () => devices.length > 1 ? deviceSel.value : (devices[0]?.Id || '');

  const draw = (force = false) => {
    seriesSel.innerHTML = '';
    seriesSel.appendChild(el('option', { value: '', text: 'loading…' }));
    iotaWattSeries(force).then(all => {
      const d = all.find(x => x.device === device()) || (devices.length <= 1 ? all[0] : null);
      const list        = d?.series || [];
      const current = src.Settings.Series || '';
      seriesSel.innerHTML = '';
      seriesSel.appendChild(el('option', { value: '', text: list.length ? '— pick a series —' : 'none found' }));
      list.forEach(x => seriesSel.appendChild(el('option', {
        value: x.name, text: `${x.name}${x.value != null ? ` · ${formatNum(x.value)} ${x.unit || ''}` : ''}`,
      })));
      if (current && !list.some(x => x.name === current))
        seriesSel.appendChild(el('option', { value: current, text: `${current} (not on device)` }));
      seriesSel.value = current;

      const picked = list.find(x => x.name === current);
      detail.style.color = d && !d.ok ? 'var(--bad)' : 'var(--muted)';
      detail.textContent = d && !d.ok ? (d.message || 'Could not read the IoTaWatt.')
        : !devices.length ? 'No IoTaWatt is configured.'
        : !current ? 'No series chosen — this binding will supply nothing.'
        : picked ? `${picked.unit || ''} input${picked.value != null ? ` · now ${formatNum(picked.value)}` : ''}`
        : `“${current}” is not on this IoTaWatt.`;
    });
  };

  deviceSel.onchange = () => { src.Settings.Device = deviceSel.value || undefined; onChange(); draw(); };
  seriesSel.onchange = () => {
    if (seriesSel.value) src.Settings.Series = seriesSel.value; else delete src.Settings.Series;
    if (devices.length > 1) src.Settings.Device = deviceSel.value;
    onChange(); draw();
  };
  refresh.onclick = () => draw(true);
  draw();

  return [el('td', {}, deviceSel, ' ', seriesSel, ' ', refresh), el('td', {}, detail)];
}

registerSourceEditor('iotawatt', iotaWattSourceEditor);

// --- EG4 / LuxPower: pick a field read off the inverter -----------------------------------------------

let eg4FieldsCache                        = null;

function eg4Fields(force = false)                 {
  if (force || !eg4FieldsCache) {
    eg4FieldsCache = api('/api/integrations/eg4/fields', { method: 'POST' })
      .then(r => (r.body?.result?.devices || [])         )
      .catch(() => []         );
  }
  return eg4FieldsCache;
}

/// Inverter (only when more than one is configured) and the fields that fit the binding's metric.
function eg4SourceEditor(src     , onChange            )             {
  if (!src.Settings) src.Settings = {};
  const inverters        = ((state.data?.Plugins?.eg4?.Inverters) || []).filter((d     ) => d && d.Id && d.Enabled !== false);

  const deviceSel = el('select', { style: { width: 'auto' } })                     ;
  inverters.forEach(d => deviceSel.appendChild(el('option', { value: d.Id, text: d.Id })));
  if (src.Settings.Device) deviceSel.value = src.Settings.Device;
  deviceSel.style.display = inverters.length > 1 ? '' : 'none';

  const fieldSel = el('select', { style: { width: 'auto', minWidth: '180px' } })                     ;
  const detail = el('div', { class: 'desc', style: { margin: '0' }, text: '' });
  const refresh = btn('↻');
  refresh.title = 'Read the inverter again.';

  const device = () => inverters.length > 1 ? deviceSel.value : (inverters[0]?.Id || '');
  const fits = (f     ) => f.metric === (src.Metric || 'realpower')
    && (f.metric !== 'energy' || f.period === (src.Accumulation === 'period'));

  const draw = (force = false) => {
    eg4Fields(force).then(all => {
      const d = all.find(x => x.device === device()) || (inverters.length <= 1 ? all[0] : null);
      const list        = d?.fields || [];
      const current = src.Settings.Field || '';
      fieldSel.innerHTML = '';
      fieldSel.appendChild(el('option', { value: '', text: list.length ? '— pick a field —' : 'none found' }));
      list.filter(fits).forEach(f => fieldSel.appendChild(el('option', {
        value: f.name, text: `${f.label}${f.value != null ? ` · ${formatNum(f.value)} ${f.unit}` : ''}`,
      })));
      const picked = list.find(f => f.name === current);
      if (current && !(picked && fits(picked)))
        fieldSel.appendChild(el('option', { value: current, text: `${picked?.label || current} (does not fit)` }));
      fieldSel.value = current;

      detail.style.color = d && !d.ok ? 'var(--bad)' : 'var(--muted)';
      detail.textContent = d && !d.ok ? (d.message || 'Could not read the inverter.')
        : !inverters.length ? 'No inverter is configured.'
        : !current ? 'No field chosen.'
        : !picked ? `“${current}” is not an EG4 field.`
        : !fits(picked) ? `${picked.label} is ${picked.metric}${picked.metric === 'energy' ? (picked.period ? ', period' : ', lifetime') : ''}.`
        : picked.value != null ? `now ${formatNum(picked.value)} ${picked.unit}` : '';
    });
  };

  deviceSel.onchange = () => { src.Settings.Device = deviceSel.value || undefined; onChange(); draw(); };
  fieldSel.onchange = () => {
    if (fieldSel.value) src.Settings.Field = fieldSel.value; else delete src.Settings.Field;
    if (inverters.length > 1) src.Settings.Device = deviceSel.value;
    onChange(); draw();
  };
  refresh.onclick = () => draw(true);
  draw();

  return [el('td', {}, deviceSel, ' ', fieldSel, ' ', refresh), el('td', {}, detail)];
}

registerSourceEditor('eg4', eg4SourceEditor);

// ── energy.ts ───────────────────────────────────────────────────

function homeEnergy(parts             )                {
  if (parts.load !== undefined) return parts.load;

  const present = ([parts.solar, parts.battery, parts.grid]                                 )
    .filter(v => v !== undefined)                     ;
  if (!present.length) return null;
  if (present.some(v => v == null)) return null;
  return present.reduce((a, b) => a  + b , 0);
}

function selfSufficiencyPct(home               , gridImport               )                {
  if (home == null || gridImport == null || home <= 0) return null;
  const covered = home - Math.max(0, gridImport);
  return Math.max(0, Math.min(100, (covered / home) * 100));
}

function coveredEnergy(home               , gridImport               )                {
  if (home == null || gridImport == null) return null;
  return Math.max(0, home - Math.max(0, gridImport));
}

function netSelfProducedPct(home               , gridNet               )                {
  if (home == null || gridNet == null || home <= 0) return null;
  return Math.max(0, ((home - gridNet) / home) * 100);
}

function shareBand(pct        )         {
  return pct > 90 ? 1 : pct > 75 ? 2 : pct > 50 ? 3 : pct > 25 ? 4 : 5;
}

function sumKnown(values                               )                {
  const known = values.filter(v => v != null)            ;
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

/// Per step: solar + (battery out − in) + (grid out − in). A missing reading is a gap; an absent `#in` lane is 0.
function homeBalanceTrend(rows                                ,
                                 roles                                                        )                           {
  const outs = [...roles.solar, ...roles.battery, ...roles.grid];
  if (!outs.length || outs.some(id => !rows.has(id))) return null;
  const ins = [...roles.battery, ...roles.grid].map(id => rows.get(id + '#in')).filter(Boolean)                       ;
  const ok = (v                           )              => v != null && Number.isFinite(v);
  const points = Math.max(...outs.map(id => rows.get(id) .length));
  const values                    = [];
  for (let i = 0; i < points; i++) {
    const out = outs.map(id => rows.get(id) [i]), back = ins.map(r => r[i]);
    values.push(out.every(ok) && back.every(ok)
      ? out.reduce((a, b) => a + b, 0) - back.reduce((a, b) => a + b, 0)
      : null);
  }
  return values.some(v => v != null) ? values : null;
}

// ── cost.ts ─────────────────────────────────────────────────────
// Energy as cost (#515): readings in kWh times the price per kWh from the GUI settings.

/// The price of a kWh from the GUI settings, or null when none is set.
function energyPrice()                {
  const v = Number(state.data?.Gui?.EnergyPrice);
  return Number.isFinite(v) && v > 0 ? v : null;
}

const currency = () => String(state.data?.Gui?.Currency || '').trim() || '$';

/// The energy metric each cost metric prices.
const COST_OF                         = { cost_d: 'energy_d', cost: 'energy' };

/// kWh per unit of an energy metric.
const KWH_PER                         = { Wh: 0.001, kWh: 1, MWh: 1000 };

const costFactor = (units        , price        ) => price * (KWH_PER[units] ?? 1);

/// Energy series as cost. Linear, so it holds for deltas and totals alike.
function toCost(b     , price        ) {
  const factor = costFactor(b.units, price);
  (b.series || []).forEach((s     ) => { s.values = s.values.map((v     ) => (v == null ? null : v * factor)); });
  b.units = currency();
}

/// An energy flow graph as cost: a copy, since a live body may be shared.
function priceGraph(g     , price        ) {
  const factor = costFactor(g.units, price);
  const times = (v     ) => (typeof v === 'number' ? v * factor : v);
  return {
    ...g,
    units: currency(),
    nodes: (g.nodes || []).map((n     ) => ({ ...n, value: times(n.value), imbalance: times(n.imbalance), throughput: times(n.throughput) })),
    links: (g.links || []).map((l     ) => ({ ...l, value: times(l.value) })),
  };
}

// ── history-control.ts ──────────────────────────────────────────
// The "show a past moment" control, its query (`at`, `span`) and the sentence describing what came back.

/// The periods people actually ask for. One click each, rather than a date, a time and a span to assemble.

/// Shortest first.
const PERIODS                        = [
  ['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['lastweek', 'Last week'],
  ['month', 'This month'], ['lastmonth', 'Last month'], ['year', 'This year'],
];

/// Which day a period ends on, and how many days it covers — in the reader's own calendar, because that is
/// the calendar the words "this month" were said in.
function periodWindow(key           , now       = new Date())                                {
  const iso = (d      ) => d.toLocaleDateString('en-CA');
  if (key === 'yesterday') {
    const d = new Date(now.getTime());
    d.setDate(d.getDate() - 1);
    return { day: iso(d), days: 1 };
  }
  if (key === 'week') return { day: iso(now), days: now.getDay() + 1 };
  if (key === 'lastweek') {
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay() - 1);
    return { day: iso(end), days: 7 };
  }
  if (key === 'lastmonth') {
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    return { day: iso(end), days: end.getDate() };
  }
  if (key === 'month') return { day: iso(now), days: now.getDate() };
  if (key === 'year') {
    const jan1 = new Date(now.getFullYear(), 0, 1);
    // Whole days between two local midnights: the difference in ms divided by a day is off by an hour
    // twice a year, and rounding puts it back.
    return { day: iso(now), days: Math.round((now.setHours(0, 0, 0, 0) - jan1.getTime()) / 86_400_000) + 1 };
  }
  return { day: iso(now), days: 1 };
}

/// The time every data page shows, set from the header and followed by each page.
/// A preset period, or a day (optionally a time on it) and how many days to it.

const LIVE              = { kind: 'live' };
const RANGE_KEY = 'rpdu-range';
const sameRange = (a             , b             ) => JSON.stringify(a) === JSON.stringify(b);
// Kept for the browser session, so a new visit opens live.
let sharedRange              = (() => {
  try {
    const r = JSON.parse(sessionStorage.getItem(RANGE_KEY) || 'null');
    if (r?.kind === 'period' && PERIODS.some(([k]) => k === r.key)) return { kind: 'period', key: r.key };
    if (r?.kind === 'day' && /^\d{4}-\d{2}-\d{2}$/.test(r.day)) return { kind: 'day', day: r.day, time: String(r.time || ''), days: Math.max(1, Number(r.days) || 1) };
  } catch { /* none kept */ }
  return LIVE;
})();
/// Bumped on every change, so a page that was not showing can tell it has a change to catch up on.
let rangeVersion = sharedRange.kind === 'live' ? 0 : 1;

const currentRange = () => sharedRange;

/// The day a range ends on, the time on it ('' for the whole day) and the days it covers; null for live.
function rangeSpan(r             )                                                     {
  if (r.kind === 'period') return { ...periodWindow(r.key), time: '' };
  if (r.kind === 'day') return { day: r.day, time: r.time, days: r.days };
  return null;
}

/// For a page that shows one moment: the time picked, or the end of the day (now, for today); null for live.
/// `minutes` is how far back the range reaches, for a timeline around it.
function rangeMoment(r             , now         = Date.now())                                                      {
  const span = rangeSpan(r);
  if (!span) return null;
  const end = new Date(`${span.day}T${span.time || '23:59:59'}`).getTime();
  return { at: Math.min(now, end), day: span.day, minutes: span.days * 1440 };
}

/// How the range reads on the header button.
function rangeLabel(r             )         {
  if (r.kind === 'live') return 'Live';
  if (r.kind === 'period') return (PERIODS.find(([k]) => k === r.key) || [, ''])[1]          ;
  const day = new Date(`${r.day}T12:00:00`).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  if (r.days > 1) return `${r.days} days to ${day}`;
  return r.time ? `${day}, ${r.time.slice(0, 5)}` : day;
}

function setRange(r             ) {
  if (sameRange(r, sharedRange)) return;
  sharedRange = r;
  rangeVersion++;
  try { sessionStorage.setItem(RANGE_KEY, JSON.stringify(r)); } catch { /* this page only */ }
  try { window.dispatchEvent?.(new CustomEvent('rpdu:range')); } catch { /* no CustomEvent: pages keep their own */ }
}

/// Applies the shared range to a page while it is showing: at once if it is, when it is next opened if not.
function followRange(sec             , apply                          ) {
  // Marks the page as one that shows the header's time, so it gets no "live only" banner.
  sec.dataset.followsRange = '1';
  let seen = 0;
  const sync = () => {
    if (seen === rangeVersion || !sec.classList.contains('active')) return;
    seen = rangeVersion;
    apply(sharedRange);
  };
  window.addEventListener?.('rpdu:range', sync);
  window.addEventListener?.('rpdu:activate', sync);
}

/// The groups whose pages show readings. A page there that does not follow the header's time says so while a
/// past time is picked, rather than showing live readings under a header naming another day.
const DATA_GROUPS = ['Dashboards', 'Tools'];
function syncLiveOnlyBanner() {
  document.querySelectorAll('.range-banner').forEach((b     ) => b.remove());
  if (sharedRange.kind === 'live') return;
  const link      = ([...document.querySelectorAll('nav a')]         ).find(a => a.classList.contains('active'));
  const sec      = ([...document.querySelectorAll('.section')]         ).find(s => s.classList.contains('active'));
  if (!link || !sec || sec.dataset?.followsRange) return;
  const wrap = ([...document.querySelectorAll('.nav-group-wrap')]         ).find(w => w.contains(link));
  const group = wrap?.querySelector('.nav-group')?.textContent || '';
  if (!DATA_GROUPS.includes(group)) return;
  const back = btn('Back to live');
  back.onclick = () => setRange(LIVE);
  const banner = el('div', { class: 'range-banner' },
    el('span', { class: 'ov-alert-icon', text: '⚠', 'aria-hidden': 'true' }),
    el('span', { class: 'range-banner-text', text: `This page shows live readings only. The time picked above (${rangeLabel(sharedRange)}) does not apply here.` }),
    back);
  // Under the page's title, which may sit in a header row of its own.
  const head = ([...sec.children]         ).find(c => c.tagName === 'H2' || c.querySelector?.('h2'));
  sec.insertBefore(banner, head ? head.nextSibling : sec.firstChild);
}
window.addEventListener?.('rpdu:range', syncLiveOnlyBanner);
window.addEventListener?.('rpdu:activate', syncLiveOnlyBanner);

/// The header's time control: "Back to live" while showing the past, and a button that opens the picker.
function rangeBar()              {
  const wrap = el('span', { class: 'range-bar' });
  const live = el('button', { class: 'range-live', type: 'button', title: 'Back to the current reading' },
    el('span', { class: 'dot good' }), el('span', { text: 'Back to live' }))                     ;
  const open = el('button', { class: 'range-open', type: 'button', title: 'Show a time in the past on every page' })                     ;
  // The arrows move by what is shown: a day at a time on a day, a week at a time on a week.
  const prev = el('button', { class: 'range-step', type: 'button', text: '◀' })                     ;
  const next = el('button', { class: 'range-step', type: 'button', text: '▶' })                     ;
  prev.onclick = () => stepRange(-1);
  next.onclick = () => stepRange(1);
  live.onclick = () => setRange(LIVE);
  open.onclick = () => openRangePicker();
  wrap.append(live, prev, open, next);
  const sync = () => {
    const past = sharedRange.kind !== 'live';
    live.hidden = prev.hidden = next.hidden = !past;
    const span = rangeSpan(sharedRange);
    const step = !span ? '' : span.days === 1 ? 'day' : span.days === 7 ? 'week' : `${span.days} days`;
    prev.title = `Previous ${step}`;
    next.title = `Next ${step}`;
    next.disabled = !!span && span.day >= new Date().toLocaleDateString('en-CA');
    open.textContent = '';
    open.append(el('span', { class: 'range-icon', text: '🕘', 'aria-hidden': 'true' }), el('span', { text: past ? rangeLabel(sharedRange) : 'Historical' }));
    open.classList[past ? 'add' : 'remove']('is-past');
    // The past exists only with a history backend.
    wrap.classList[((state.data && state.data.History) || {}).Enabled ? 'remove' : 'add']('is-hidden');
  };
  window.addEventListener?.('rpdu:range', sync);
  window.addEventListener?.('rpdu:activate', sync);
  syncRangeBar = sync;
  sync();
  return wrap;
}
let syncRangeBar = () => { };

/// Moves the shown range back or forward by its own length, never past today: nothing is recorded there.
function stepRange(dir        ) {
  const span = rangeSpan(sharedRange);
  if (!span) return;
  const d = new Date(span.day + 'T12:00:00');   // midday, so a DST shift cannot land on the previous day
  d.setDate(d.getDate() + dir * span.days);
  const today = new Date().toLocaleDateString('en-CA');
  const day = d.toLocaleDateString('en-CA');
  setRange({ kind: 'day', day: day > today ? today : day, time: span.time, days: span.days });
}
/// Re-reads whether History is on, once the configuration has loaded.
const refreshRangeBar = () => syncRangeBar();

/// The picker: one-click periods, or a day, a time on it and how many days to it.
function openRangePicker() {
  const body = el('div', { class: 'range-sheet' });
  const pick = (r             ) => { setRange(r); closeSheet(); };

  body.appendChild(el('div', { class: 'range-h', text: 'Periods' }));
  const grid = el('div', { class: 'range-grid' });
  PERIODS.forEach(([key, label]) => {
    const b = btn(label);
    if (sharedRange.kind === 'period' && sharedRange.key === key) b.classList.add('primary');
    b.onclick = () => pick({ kind: 'period', key });
    grid.appendChild(b);
  });
  body.appendChild(grid);

  const today = new Date().toLocaleDateString('en-CA');
  const cur = sharedRange.kind === 'day' ? sharedRange : null;
  const capped = (d        ) => d > today ? today : d;

  // Whole days: one day's totals, or several added up. A time of day says nothing about a run of days.
  body.appendChild(el('div', { class: 'range-h', text: 'Whole days' }));
  const span = el('select')                     ;
  [['1', '1 day'], ['7', '7 days'], ['14', '14 days'], ['30', '30 days'], ['90', '90 days']]
    .forEach(([v, t]) => span.appendChild(el('option', { value: v, text: t })));
  const curDays = cur && !cur.time ? String(cur.days) : '1';
  if (!Array.from(span.children).some((o     ) => o.value === curDays)) span.appendChild(el('option', { value: curDays, text: `${curDays} days` }));
  span.value = curDays;
  const endDay = el('input', { type: 'date', max: today, value: cur && !cur.time ? cur.day : today })                    ;
  const showDays = btn('Show these days', 'primary');
  showDays.onclick = () => {
    if (!endDay.value) return;
    pick({ kind: 'day', day: capped(endDay.value), time: '', days: Math.max(1, Number(span.value) || 1) });
  };
  body.appendChild(el('div', { class: 'range-form range-days' },
    el('label', {}, el('span', { text: 'How many' }), span),
    el('label', {}, el('span', { text: 'Ending on' }), endDay),
    showDays));

  // One moment: the readings as they stood at that time.
  body.appendChild(el('div', { class: 'range-h', text: 'One moment' }));
  const atDay = el('input', { type: 'date', max: today, value: cur?.time ? cur.day : today })                    ;
  const atTime = el('input', { type: 'time', value: cur?.time || '' })                    ;
  const showMoment = btn('Show this moment', 'primary');
  showMoment.onclick = () => {
    if (!atDay.value || !atTime.value) { atTime.focus?.(); return; }
    pick({ kind: 'day', day: capped(atDay.value), time: atTime.value, days: 1 });
  };
  body.appendChild(el('div', { class: 'range-form range-moment' },
    el('label', {}, el('span', { text: 'Day' }), atDay),
    el('label', {}, el('span', { text: 'Time' }), atTime),
    showMoment));
  body.appendChild(el('div', { class: 'desc', text: 'Every data page shows this until you go back to live.' }));

  const live = btn('Back to live');
  live.onclick = () => pick(LIVE);
  openSheet({ title: 'Show a time in the past', body, footer: [live] });
}

/// The `at`/`span` part of a flow query, and the sentence that says what came back.
function historyQuery(hist                                          )         {
  const at = hist.at();
  if (!at) return '';
  const span = hist.span();
  return '&at=' + encodeURIComponent(at) + (span > 1 ? '&span=' + span : '');
}

function historyNote(body     )         {
  if (!body || !body.historical) return '';
  const when = new Date(body.at).toLocaleString();
  const days = Number(body.spanDays) || 1;
  const what = days > 1 ? `${days} days to ${new Date(body.at).toLocaleDateString()}` : when;
  // A window with days missing from it is not that window.
  const short = (body.incomplete || [])                                    ;
  const gap = short.length
    ? ` · incomplete: ${short.slice(0, 4).map(x => `${x.node} ${x.days}/${days}d`).join(', ')}${short.length > 4 ? `, +${short.length - 4} more` : ''}`
    : '';
  return `showing ${what} from ${body.source}${gap}`;
}

/// Which part of the moment was just changed, so the caller can tell a whole day from an instant.

/// A "show this moment instead of now" control (#372). Returns the ISO instant to request, or '' for live.
/// `headless` keeps the controls out of the page: only the LIVE/HISTORICAL badge and the note are shown, and the
/// header's picker sets the moment through `set`.
function historyControl(onChange                             , headless = false)

  {
  const row = el('div', { class: 'ld-toolbar history-bar', style: { flexWrap: 'wrap', gap: '8px', margin: '0 0 8px' } });
  // Separate date and time inputs, not a datetime-local: that control reports '' until both halves are filled.
  const input = el('input', { type: 'date' })                    ;
  const timeIn = el('input', { type: 'time', step: '1' })                    ;
  const prev = btn('◀');
  const next = btn('▶');
  const live = btn('Live', 'primary');
  // Which of the two things you are looking at, said plainly and in the same place every time.
  const badge = el('span', { class: 'pill good', text: 'LIVE' });
  const note = el('span', { class: 'desc', style: { margin: '0' } });

  live.title = 'Back to the current reading';

  const today = () => new Date().toLocaleDateString('en-CA');   // yyyy-mm-dd in local time
  const spanDays = () => Math.max(1, Number(spanSel.value) || 1);

  // The arrows move by whatever is being shown: a day at a time on a single day.
  const step = (dir        ) => {
    const from = input.value || today();
    const d = new Date(from + 'T12:00:00');   // midday, so a DST shift cannot land on the previous day
    d.setDate(d.getDate() + dir * spanDays());
    const iso = d.toLocaleDateString('en-CA');
    input.value = iso > today() ? today() : iso;   // no future days: there is nothing recorded there
    onChange('day');
  };

  input.onchange = () => onChange('day');
  timeIn.onchange = () => onChange('time');
  prev.onclick = () => step(-1);
  next.onclick = () => step(1);
  const stepLabel = () => { const n = spanDays(); return n === 1 ? 'day' : n === 7 ? 'week' : `${n} days`; };
  live.onclick = () => { input.value = ''; timeIn.value = ''; spanSel.value = '1'; syncSpan(); note.textContent = ''; onChange('live'); };

  // The picker exists only if there is a backend to read from.
  const historyOn = () => !!((state.data && state.data.History) || {}).Enabled;
  const syncEnabled = () => {
    const on = historyOn();
    row.classList[on ? 'remove' : 'add']('is-hidden');
    // A day still selected when the feature is switched off has to stop being requested.
    if (!on && input.value) { input.value = ''; timeIn.value = ''; spanSel.value = '1'; note.textContent = ''; onChange('live'); }
  };

  // One control rather than five: the arrows and inputs share a border and only the outer corners round.
  const group = el('div', { class: 'input-group' }, prev, input, timeIn, next);

  // How much of the past to add up.
  const spanSel = el('select', { title: 'Add up the daily totals over this many days, ending on the chosen day.' })                     ;
  [['1', 'that day'], ['7', '7 days to it'], ['30', '30 days to it']]
    .forEach(([v, t]) => spanSel.appendChild(el('option', { value: v, text: t })));
  spanSel.onchange = () => { syncSpan(); onChange('span'); };

  // A time within the day says nothing about a week of them, so the two cannot both be set.
  const syncSpan = () => {
    prev.title = 'Previous ' + stepLabel();
    next.title = 'Next ' + stepLabel();
    const many = spanDays() > 1;
    timeIn.disabled = many;
    if (many) timeIn.value = '';
    timeIn.title = many
      ? 'Not used over a span of days — each day is counted whole.'
      : 'Optional. Leave blank for the end of the day — the day’s complete totals.';
  };

  if (headless) row.append(badge, note);
  else row.append(badge, el('span', { class: 'desc', style: { margin: '0' }, text: 'At:' }), group,
    el('span', { class: 'desc', style: { margin: '0' }, text: 'covering' }), spanSel, live, note);
  syncSpan();
  syncEnabled();
  window.addEventListener?.('rpdu:activate', syncEnabled);
  return {
    row,
    /// Back to the current reading, as the Live button does.
    goLive: () => live.onclick ({}       ),
    /// Show a period: the day it ends on, and how many days it covers. A span the fixed list does not offer
    /// (this month is however many days into the month it is) is added to it, so the control still reads as
    /// one setting rather than going blank.
    set: (day        , days        , time = '') => {
      input.value = day;
      timeIn.value = days > 1 ? '' : time;
      const want = String(Math.max(1, days));
      if (!Array.from(spanSel.children).some((o     ) => o.value === want))
        spanSel.appendChild(el('option', { value: want, text: `${want} days to it` }));
      spanSel.value = want;
      syncSpan();
    },
    /// The instant to ask for.
    at: () => {
      if (!historyOn() || !input.value) return '';
      const when = new Date(`${input.value}T${timeIn.value || '23:59:59'}`);
      const now = new Date();
      return (when > now ? now : when).toISOString();
    },
    day: () => (historyOn() ? input.value : ''),
    time: () => timeIn.value,
    /// Days to add up, ending on the chosen day. 1 is the plain "that moment" view.
    span: () => (historyOn() && input.value ? spanDays() : 1),
    setNote: (t        ) => {
      note.textContent = t;
      // The badge follows what was actually rendered.
      const past = !!t;
      badge.className = 'pill ' + (past ? 'warn' : 'good');
      badge.textContent = past ? 'HISTORICAL' : 'LIVE';
      badge.title = past ? t : 'These are the latest readings.';
    },
  };
}

// The tag selected on the diagram, kept across redraws: the Sankey repaints on every live push.

// ── charts.ts ───────────────────────────────────────────────────
// Day-by-day bar charts

// Fixed source colours, the same in every view.
const SOURCE_HUE = { solar: 46, grid: 2, gridExport: 140, battery: 212 };
const SOURCE_COLOR = { solar: '#f2c230', grid: '#e5534b', gridExport: '#3fb950', battery: '#4f8cff' };

// The kinds worth a colour of their own
const KIND_COLOR                         = {
  solar: SOURCE_COLOR.solar,
  battery: SOURCE_COLOR.battery,
  grid: SOURCE_COLOR.grid,
  load: '#b06fd0',
  outlet: '#7f8ea3',
  pdu: '#5c7fa3',
  panel: '#c98b3f',
  breaker: '#d9a55c',
  inverter: '#3fb0a8',
};
/// The fixed colour for a solar, grid or battery node
const sourceColor = (kind                    , sink = false)                =>
  kind === 'solar' ? SOURCE_COLOR.solar : kind === 'battery' ? SOURCE_COLOR.battery
  : kind === 'grid' ? (sink ? SOURCE_COLOR.gridExport : SOURCE_COLOR.grid) : null;
const sourceHue = (kind                    , sink = false)                =>
  kind === 'solar' ? SOURCE_HUE.solar : kind === 'battery' ? SOURCE_HUE.battery
  : kind === 'grid' ? (sink ? SOURCE_HUE.gridExport : SOURCE_HUE.grid) : null;
const colorFor = (kind        , i        ) =>
  KIND_COLOR[kind] || ['#4f8cff', '#46c46a', '#d08700', '#b06fd0', '#3fb0a8', '#c05c5c'][i % 6];

/// One drawable series

const SVG = 'http://www.w3.org/2000/svg';
const svgTag = (tag        , attrs                     ) => {
  const e = document.createElementNS(SVG, tag);
  Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, String(v)));
  return e;
};

/// The hover card.
let card      = null;
function hoverCard()      {
  if (!card) {
    card = el('div', { class: 'node-card trend-card' });
    document.body.appendChild(card);
  }
  return card;
}
function hideCard() { if (card) card.classList.remove('show'); }

// A day-by-day bar chart.
function niceStep(raw        ) {
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  return ([1, 2, 2.5, 5, 10].find(m => m * mag >= raw - 1e-12) ?? 10) * mag;
}

/// Logarithmic axis, linear below its lowest decade so zero and negative values can be drawn.
function logAxis(values          )                                                                                     {
  const sizes = values.map(Math.abs).filter(v => v > 0 && Number.isFinite(v));
  if (!sizes.length) return null;
  const power = (v        ) => Math.floor(Math.log10(v) + 1e-9);
  // At most five decades, and no finer than an axis label can show.
  const low = Math.max(power(Math.min(...sizes)), power(Math.max(...sizes)) - 4, -3);
  const floor = Math.pow(10, low);
  const at = (v        ) => {
    const size = Math.abs(v) / floor;
    return Math.sign(v) * (size <= 1 ? size : 1 + Math.log10(size));
  };
  const reach = (peak        ) => {
    if (peak <= 0) return [];
    const marks           = [];
    for (let e = low; ; e++)
      for (const m of [1, 2, 5]) {
        marks.push(Number(`${m}e${e}`));
        if (marks[marks.length - 1] >= peak) return marks;
      }
  };
  const up = reach(Math.max(...values)), down = reach(-Math.min(...values)).map(v => -v);
  const decade = (v        ) => /^-?1e/.test(v.toExponential());
  const marks = [...up, ...down];
  return {
    at, top: up[up.length - 1] ?? 0, bottom: down[down.length - 1] ?? 0,
    // In label priority order.
    ticks: [0, ...marks.filter(decade), ...marks.filter(v => !decade(v))],
  };
}

/// A donut with its total in the middle and a legend of amounts and shares.
function pieChart(opts                                                                                             )      {
  const size = opts.size || 180, r = size / 2 - 2, hole = r * 0.6, c = size / 2;
  const total = opts.slices.reduce((a, s) => a + s.value, 0);
  const text = (v        ) => formatMeasure(Number(v.toFixed(1)), opts.units);
  const share = (v        ) => `${formatNum(Number((v / total * 100).toFixed(1)))}%`;
  const svg = svgTag('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: 'trend-pie-svg' });
  const pt = (rad        , turn        ) => `${(c + rad * Math.sin(turn * 2 * Math.PI)).toFixed(2)},${(c - rad * Math.cos(turn * 2 * Math.PI)).toFixed(2)}`;
  let from = 0;
  opts.slices.forEach(s => {
    // A full circle has no arc of its own.
    const to = from + Math.min(s.value / total, 0.99999);
    const wide = to - from > 0.5 ? 1 : 0;
    const path = svgTag('path', {
      d: `M${pt(r, from)} A${r},${r} 0 ${wide} 1 ${pt(r, to)} L${pt(hole, to)} A${hole},${hole} 0 ${wide} 0 ${pt(hole, from)} Z`,
      fill: s.color, stroke: 'var(--bg)', 'stroke-width': 2, class: 'trend-slice',
    });
    const title = svgTag('title', {});
    title.textContent = `${s.label}: ${text(s.value)} (${share(s.value)})`;
    path.appendChild(title);
    svg.appendChild(path);
    from = to;
  });
  const mid = svgTag('text', { x: c, y: c + 5, 'text-anchor': 'middle', fill: 'var(--fg)', 'font-size': 16, 'font-weight': 650 });
  mid.textContent = text(total);
  svg.appendChild(mid);
  return el('div', { class: 'trend-pie-row' }, svg, el('div', { class: 'trend-pie-legend' }, ...opts.slices.map(s =>
    el('div', {}, el('span', { class: 'trend-swatch', style: { background: s.color } }), el('span', { text: s.label }),
      el('b', { text: share(s.value) }), el('span', { class: 'desc', text: text(s.value) })))));
}

/// The ticks that fit `gap` pixels apart, earlier ones first.
function spaced(ticks          , y                       , gap = 14)           {
  const kept           = [];
  ticks.forEach(t => { if (kept.every(k => Math.abs(y(k) - y(t)) >= gap)) kept.push(t); });
  return kept;
}

function barChart(opts

 )                             {
  const { days, lines, units } = opts;
  const kind = opts.kind || 'bar';
  const stacked = opts.stacked && kind !== 'line' && !opts.log;
  const has = (d        ) => lines.some(l => l.values[d] != null);
  const dayTotal = (d        ) => lines.reduce((s, l) => s + (l.values[d] ?? 0), 0);

  // Charge and export are negative quantities
  const posOf = (d        ) => lines.reduce((s, l) => s + Math.max(0, l.values[d] ?? 0), 0);
  const negOf = (d        ) => lines.reduce((s, l) => s + Math.min(0, l.values[d] ?? 0), 0);
  const overlay = opts.overlay;
  const overlaid = overlay ? overlay.values.filter((v)              => v != null) : [];
  const peak = opts.max ?? Math.max(
    stacked ? Math.max(...days.map((_, d) => (has(d) ? posOf(d) : 0)), 0)
      : Math.max(...lines.flatMap(l => l.values.map(v => v ?? 0)), 0),
    ...overlaid, 0);
  const trough = Math.min(
    stacked ? Math.min(...days.map((_, d) => (has(d) ? negOf(d) : 0)), 0)
      : Math.min(...lines.flatMap(l => l.values.map(v => v ?? 0)), 0),
    ...overlaid, 0);
  const step = niceStep(((peak - trough) || 1) / 5);
  const log = opts.log
    ? logAxis([...lines.flatMap(l => l.values.filter((v)              => v != null)), ...overlaid]) : null;
  const top = log ? log.top : Math.ceil(peak / step - 1e-9) * step;
  const bottom = log ? log.bottom : Math.floor(trough / step + 1e-9) * step;
  const at = log ? log.at : (v        ) => v;
  const span = (at(top) - at(bottom)) || step;

  // Fitted charts take the whole pane
  const W = opts.fitTo && opts.fitTo > 0 ? Math.max(280, opts.fitTo) : Math.max(720, days.length * 26);
  const H = opts.height && opts.height > 0 ? opts.height : 240;
  const padL = 56, padB = 40, padT = 12, padR = 8;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const slot = plotW / days.length;
  const x = (d        ) => padL + slot * d;
  const barW = Math.min(Math.max(3, slot * 0.72), 48);
  const y = (v        ) => padT + plotH - ((at(v) - at(bottom)) / span) * plotH;
  const zeroY = y(0);
  // A day key is charted without its year
  const tickText = (day        ) => /^\d{4}-\d{2}-\d{2}$/.test(day) ? day.slice(5) : day;
  // As many axis labels as fit the width, at most 12.
  const labelPx = Math.max(1, ...days.map(dd => tickText(dd).length)) * 6.5 + 12;
  const every = Math.ceil(days.length / Math.max(2, Math.min(12, Math.floor(plotW / labelPx))));

  const svg = svgTag('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'trend-chart' });

  const places = step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step) - 1e-9));
  const ticks           = [];
  if (log) ticks.push(...spaced(log.ticks, y));
  else for (let v = bottom; v <= top + step / 2; v += step) ticks.push(Number(v.toFixed(places)) || 0);
  for (const v of ticks) {
    const yy = y(v);
    svg.appendChild(svgTag('line', { x1: padL, y1: yy, x2: W - padR, y2: yy, stroke: 'var(--line)', 'stroke-width': 1 }));
    const t = svgTag('text', { x: padL - 6, y: yy + 4, 'text-anchor': 'end', fill: 'var(--muted)', 'font-size': 11 });
    t.textContent = formatNum(v) + (opts.pct ? '%' : '');
    svg.appendChild(t);
  }

  let gaps = 0;
  days.forEach((day, d) => {
    if (!has(d)) {
      gaps++;
      const g = svgTag('rect', {
        x: x(d) + (slot - barW) / 2, y: padT, width: barW, height: plotH,
        fill: 'var(--line)', opacity: 0.25, class: 'trend-gap',
      });
      const title = document.createElementNS(SVG, 'title');
      title.textContent = `${day} — no reading from the history backend`;
      g.appendChild(title);
      svg.appendChild(g);
    } else if (kind === 'bar') {
      // The period still in progress is drawn faded
      const partial = day === opts.partial;
      const paint = (attrs                     ) => {
        const r = svgTag('rect', partial ? { ...attrs, opacity: 0.55 } : attrs);
        if (partial) {
          const t = document.createElementNS(SVG, 'title');
          t.textContent = `${day} — still in progress`;
          r.appendChild(t);
        }
        svg.appendChild(r);
      };
      if (stacked) {
        // Each sign stacks away from zero on its own side.
        let up = 0, down = 0;
        lines.forEach(l => {
          const v = l.values[d];
          if (v == null || v === 0) return;
          const from = v > 0 ? up : down;
          const to = from + v;
          paint({
            x: x(d) + (slot - barW) / 2, y: Math.min(y(from), y(to)), width: barW,
            height: Math.max(1, Math.abs(y(to) - y(from))), fill: l.color,
          });
          if (v > 0) up = to; else down = to;
        });
      } else {
        const each = barW / lines.length;
        lines.forEach((l, i) => {
          const v = l.values[d];
          if (v == null || v === 0) return;
          paint({
            x: x(d) + (slot - barW) / 2 + each * i, y: Math.min(zeroY, y(v)),
            width: Math.max(1, each - 1), height: Math.max(1, Math.abs(y(v) - zeroY)), fill: l.color,
          });
        });
      }
    }

    if (d % every === 0) {
      const t = svgTag('text', { x: x(d) + slot / 2, y: H - padB + 16, 'text-anchor': 'middle', fill: 'var(--muted)', 'font-size': 11 });
      t.textContent = tickText(day);
      svg.appendChild(t);
    }
  });

  if (kind !== 'bar') {
    const up = days.map(() => 0), down = days.map(() => 0);
    const cx = (d        ) => (x(d) + slot / 2).toFixed(1);
    lines.forEach(l => {
      const base           = [], top           = [];
      // A series with no positive reading stacks below the line, zeros included
      const below = !l.values.some(v => v != null && v > 0) && l.values.some(v => v != null && v < 0);
      days.forEach((_, d) => {
        const v = l.values[d];
        if (v == null) { base.push(NaN); top.push(NaN); return; }
        const down_ = below || v < 0;
        const from = stacked ? (down_ ? down[d] : up[d]) : 0;
        base.push(from); top.push(from + v);
        if (stacked) { if (down_) down[d] = from + v; else up[d] = from + v; }
      });
      let run           = [];
      const flush = () => {
        if (run.length === 1)
          svg.appendChild(svgTag('circle', { cx: cx(run[0]), cy: y(top[run[0]]).toFixed(1), r: 2.5, fill: l.color, class: kind === 'area' ? 'trend-area' : 'trend-line' }));
        else if (run.length > 1 && kind === 'area') {
          const pts = run.map(d => `${cx(d)},${y(top[d]).toFixed(1)}`)
            .concat([...run].reverse().map(d => `${cx(d)},${y(base[d]).toFixed(1)}`));
          svg.appendChild(svgTag('polygon', { points: pts.join(' '), fill: l.color, 'fill-opacity': stacked ? 0.85 : 0.35, stroke: l.color, 'stroke-width': 1, class: 'trend-area' }));
        } else if (run.length > 1)
          svg.appendChild(svgTag('polyline', { points: run.map(d => `${cx(d)},${y(top[d]).toFixed(1)}`).join(' '), fill: 'none', stroke: l.color, 'stroke-width': 2, class: 'trend-line' }));
        run = [];
      };
      days.forEach((_, d) => { if (Number.isNaN(top[d])) flush(); else run.push(d); });
      flush();
    });
  }

  if (overlay) {
    let run           = [];
    const flush = () => {
      if (run.length > 1)
        svg.appendChild(svgTag('polyline', { points: run.join(' '), fill: 'none', stroke: overlay.color, 'stroke-width': 2, class: 'trend-overlay' }));
      else if (run.length === 1) {
        const [cx, cy] = run[0].split(',');
        svg.appendChild(svgTag('circle', { cx, cy, r: 2, fill: overlay.color, class: 'trend-overlay' }));
      }
      run = [];
    };
    days.forEach((_, d) => {
      const v = overlay.values[d];
      if (v == null) flush();
      else run.push(`${(x(d) + slot / 2).toFixed(1)},${y(v).toFixed(1)}`);
    });
    flush();
  }

  // Zero line.
  svg.appendChild(svgTag('line', { x1: padL, y1: zeroY, x2: W - padR, y2: zeroY, stroke: 'var(--muted)', 'stroke-width': 1 }));
  if (opts.ref != null && opts.ref >= bottom && opts.ref <= top)
    svg.appendChild(svgTag('line', { x1: padL, y1: y(opts.ref), x2: W - padR, y2: y(opts.ref), stroke: 'var(--muted)', 'stroke-width': 1, 'stroke-dasharray': '4 4', class: 'trend-ref' }));

  // A full-height hit area per day, over the bars.
  days.forEach((day, d) => {
    const hit = svgTag('rect', {
      x: x(d), y: padT, width: slot, height: plotH, fill: 'transparent', class: 'trend-hit', 'data-day': day,
    });
    const show = (ev     ) => {
      const c = hoverCard();
      c.innerHTML = '';
      c.appendChild(el('div', { class: 'nh-title', text: day + (day === opts.partial ? ' · so far' : '') }));
      if (day === opts.partial)
        c.appendChild(el('div', { class: 'desc', style: { margin: '0 0 2px' }, text: 'still in progress' }));
      if (!has(d)) {
        c.appendChild(el('div', { class: 'nh-warn', text: 'no reading from the history backend' }));
      } else {
        lines.forEach(l => {
          const v = l.values[d];
          c.appendChild(el('div', { class: 'nh-row' },
            el('span', { class: 'nh-name' },
              el('span', { class: 'trend-swatch', style: { background: l.color } }),
              l.label),
            el('span', { class: 'nh-num', text: v == null ? '—' : opts.pct ? `${formatNum(Number(v.toFixed(2)))}%` : formatMeasure(Number(v.toFixed(2)), units) })));
        });
        if (stacked && lines.length > 1)
          c.appendChild(el('div', { class: 'nh-row nh-total' },
            el('span', { class: 'nh-name', text: 'Total' }),
            el('span', { class: 'nh-num', text: formatMeasure(Number(dayTotal(d).toFixed(2)), units) })));
      }
      if (overlay) {
        const v = overlay.values[d];
        c.appendChild(el('div', { class: 'nh-row' },
          el('span', { class: 'nh-name' },
            el('span', { class: 'trend-swatch', style: { background: overlay.color } }),
            `${overlay.label} (overlay)`),
          el('span', { class: 'nh-num', text: v == null ? '—' : formatMeasure(Number(v.toFixed(2)), units) })));
      }
      c.classList.add('show');
      const px = (ev && ev.clientX) || 0, py = (ev && ev.clientY) || 0;
      c.style.left = Math.max(8, px + 14) + 'px';
      c.style.top = Math.max(8, py + 14) + 'px';
    };
    hit.addEventListener('mouseenter', show);
    hit.addEventListener('mousemove', show);
    hit.addEventListener('mouseleave', hideCard);
    svg.appendChild(hit);
  });

  return { svg, gaps };
}

// Gradient ids have to be unique in a document
let sparkSeq = 0;

/// A tile's trend
function sparkline(opts

 )      {
  const { units } = opts;
  const lines         = opts.lines?.length ? opts.lines : [{ label: '', color: opts.color, values: opts.values }];
  const { values } = lines[0];
  const w = opts.width ?? 132, h = opts.height ?? 40;
  const pad = 3;                                   // room for the 2px stroke and the hover dot's ring
  // With a grid, the scale needs room down the left and the times need room along the bottom.
  const padL = opts.grid ? 56 : pad, padB = opts.grid ? 16 : pad;

  const known = lines.flatMap(l => l.values).filter((v)              => v != null && Number.isFinite(v));
  if (known.length < 2) {
    const empty = el('div', { class: 'spark spark-empty', text: known.length ? '—' : '' });
    empty.title = known.length ? 'Only one reading in this window' : 'No readings stored for this window';
    return empty;
  }

  const log = opts.log ? logAxis(known) : null;
  const lo = log ? log.bottom : opts.fromZero === false ? Math.min(...known) : Math.min(...known, 0);
  const hi = log ? log.top : Math.max(...known);
  const scaled = log ? log.at : (v        ) => v;
  const span = scaled(hi) - scaled(lo) || 1;
  const x = (i        ) => padL + (values.length === 1 ? 0 : (i * (w - padL - pad)) / (values.length - 1));
  const y = (v        ) => h - padB - ((scaled(v) - scaled(lo)) / span) * (h - padB - pad);

  const svg = svgTag('svg', {
    viewBox: `0 0 ${w} ${h}`, width: w, height: h, class: 'spark' + (opts.grid ? ' spark-gridded' : ''),
    // Stretching would distort the grid labels.
    preserveAspectRatio: opts.grid ? 'xMidYMid meet' : 'none', role: 'img',
    'aria-label': `Trend: ${formatNum(known[0])} to ${formatNum(known[known.length - 1])} ${units}`,
  });

  // A light grid, drawn first so it sits behind the line
  if (opts.grid) {
    const ticks = log ? spaced(log.ticks, y).sort((a, b) => a - b) : [0, 1, 2, 3, 4].map(i => lo + (span / 4) * i);
    ticks.forEach((v, i) => {
      const yy = y(v);
      svg.appendChild(svgTag('line', { x1: padL, y1: yy, x2: w - pad, y2: yy, class: 'spark-grid' }));
      const label = svgTag('text', { x: padL - 6, y: yy + 3, 'text-anchor': 'end', class: 'spark-axis' });
      // Units on the top line only
      label.textContent = formatNum(log ? v : Number(v.toFixed(hi < 10 ? 2 : 0))) + (i === ticks.length - 1 && units ? ' ' + units : '');
      svg.appendChild(label);
    });
    const steps = 4;
    for (let i = 1; i < steps && opts.at; i++) {
      const idx = Math.round(((values.length - 1) * i) / steps), xx = x(idx);
      svg.appendChild(svgTag('line', { x1: xx, y1: pad, x2: xx, y2: h - padB, class: 'spark-grid' }));
      const when = svgTag('text', { x: xx, y: h - 4, 'text-anchor': 'middle', class: 'spark-axis' });
      when.textContent = opts.at(idx);
      svg.appendChild(when);
    }
  }

  // Baseline.
  svg.appendChild(svgTag('line', {
    x1: pad, y1: (h - pad).toFixed(1), x2: w - pad, y2: (h - pad).toFixed(1),
    stroke: 'var(--line)', 'stroke-width': 1, 'stroke-opacity': '0.7',
  }));

  lines.forEach(l => drawLine(l));
  function drawLine({ values, color }      ) {
    const fillId = 'sparkfill-' + (++sparkSeq);
    if (lines.length === 1) {
      const defs = svgTag('defs', {});
      const grad = svgTag('linearGradient', { id: fillId, x1: '0', y1: '0', x2: '0', y2: '1' });
      grad.appendChild(svgTag('stop', { offset: '0', 'stop-color': color, 'stop-opacity': '0.38' }));
      grad.appendChild(svgTag('stop', { offset: '1', 'stop-color': color, 'stop-opacity': '0.02' }));
      defs.appendChild(grad);
      svg.appendChild(defs);
    }

    // Runs of consecutive readings.
    const runs                               = [];
    let run                             = [];
    values.forEach((v, i) => {
      if (v == null || !Number.isFinite(v)) { if (run.length) runs.push(run); run = []; return; }
      run.push({ i, v: v           });
    });
    if (run.length) runs.push(run);

    for (const r of runs) {
      if (r.length === 1) {
        // A lone reading between gaps is a dot
        svg.appendChild(svgTag('circle', { cx: x(r[0].i), cy: y(r[0].v), r: 1.6, fill: color, class: 'spark-dot' }));
        continue;
      }
      const line = r.map(p => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' L');
      if (lines.length === 1)
        svg.appendChild(svgTag('path', {
          d: `M${line} L${x(r[r.length - 1].i).toFixed(1)},${h - pad} L${x(r[0].i).toFixed(1)},${h - pad} Z`,
          fill: `url(#${fillId})`, stroke: 'none',
        }));
      svg.appendChild(svgTag('path', {
        d: `M${line}`, fill: 'none', stroke: color, 'stroke-width': '2',
        'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'spark-line',
      }));
    }

    // The latest reading, marked
    if (!runs.length) return;
    const latest = runs[runs.length - 1][runs[runs.length - 1].length - 1];
    svg.appendChild(svgTag('circle', {
      cx: x(latest.i), cy: y(latest.v), r: 2.4, fill: color, stroke: 'var(--panel2)', 'stroke-width': '1.5',
    }));
  }

  // Where the pointer is, drawn on the chart
  const cross = svgTag('line', { class: 'spark-cross', x1: 0, x2: 0, y1: pad, y2: h - padB, visibility: 'hidden' });
  const cursors = lines.map(l => svgTag('circle', { class: 'spark-cursor', cx: 0, cy: 0, r: 3, fill: l.color, visibility: 'hidden' }));
  svg.appendChild(cross);
  cursors.forEach(c => svg.appendChild(c));

  // The hover layer.
  const hit = svgTag('rect', { x: 0, y: 0, width: w, height: h, fill: 'transparent', class: 'spark-hit' });
  svg.appendChild(hit);
  hit.addEventListener('mousemove', (ev     ) => {
    const box = svg.getBoundingClientRect?.() ?? { left: 0, width: w };
    const scale = box.width ? box.width / w : 1;
    const px = (ev.clientX - box.left) / scale;
    const frac = (px - padL) / Math.max(1, w - padL - pad);
    const i = Math.max(0, Math.min(values.length - 1, Math.round(frac * (values.length - 1))));
    const c = hoverCard();
    c.innerHTML = '';
    c.appendChild(el('div', { class: 'nc-title', text: opts.at ? opts.at(i) : `Point ${i + 1}` }));
    lines.forEach(l => c.appendChild(el('div', {},
      l.label ? el('span', { class: 'trend-swatch', style: { background: l.color } }) : '',
      `${l.label ? l.label + ': ' : ''}${l.values[i] == null ? 'no reading' : formatMeasure(l.values[i] , units)}`)));
    c.classList.add('show');
    c.style.left = `${ev.clientX + 12}px`;
    c.style.top = `${ev.clientY + 12}px`;

    const at = x(i);
    cross.setAttribute('x1', String(at));
    cross.setAttribute('x2', String(at));
    cross.setAttribute('visibility', 'visible');
    lines.forEach((l, n) => {
      const v = l.values[i], cursor = cursors[n];
      if (v == null) { cursor.setAttribute('visibility', 'hidden'); return; }
      cursor.setAttribute('cx', String(at));
      cursor.setAttribute('cy', String(y(v)));
      cursor.setAttribute('visibility', 'visible');
    });
  });
  hit.addEventListener('mouseleave', () => {
    hideCard();
    cross.setAttribute('visibility', 'hidden');
    cursors.forEach(c => c.setAttribute('visibility', 'hidden'));
  });

  return svg;
}

/// A ranking
function rankChart(opts

 )                             {
  const sorted = opts.items.filter(i => i.value > 0).sort((a, b) => b.value - a.value);
  const items = opts.fold && sorted.length > opts.fold + 1
    ? [...sorted.slice(0, opts.fold), {
      label: `${sorted.length - opts.fold} more`, color: 'var(--faint)',
      value: sorted.slice(opts.fold).reduce((s, i) => s + i.value, 0),
    }                         ]
    : sorted;
  const total = items.reduce((s, i) => s + i.value, 0);
  const W = opts.fitTo && opts.fitTo > 0 ? Math.max(280, opts.fitTo) : 720;
  const rowH = 22, padT = 8;
  const ring = opts.share && total > 0 ? 180 : 0;
  // Too narrow for the ring beside the bars
  const narrow = W < 560;
  const rowsTop = narrow ? ring : 0;
  const H = narrow ? ring + padT * 2 + items.length * rowH : Math.max(ring, padT * 2 + items.length * rowH);
  const svg = svgTag('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'trend-chart trend-rank' });
  const pct = (v        ) => `${(v / total * 100).toFixed(1)}%`;
  const titled = (node     , text        ) => {
    const t = document.createElementNS(SVG, 'title');
    t.textContent = text;
    node.appendChild(t);
    return node;
  };
  const describe = (it                      ) =>
    `${it.label}: ${formatMeasure(Number(it.value.toFixed(2)), opts.units)}${opts.share ? ` · ${pct(it.value)}` : ''}${it.note ? ` · ${it.note}` : ''}`;

  if (ring) {
    const cx = narrow ? W / 2 : ring / 2, cy = narrow ? ring / 2 : H / 2, r = 70, inner = 42;
    const at = (rad        , a        ) => `${(cx + rad * Math.cos(a)).toFixed(2)},${(cy + rad * Math.sin(a)).toFixed(2)}`;
    let angle = -Math.PI / 2;
    items.forEach(it => {
      const frac = it.value / total;
      // A whole ring cannot be drawn as one arc, so it is two circles instead.
      if (frac >= 0.9999) {
        svg.appendChild(titled(svgTag('circle', { cx, cy, r: (r + inner) / 2, fill: 'none', stroke: it.color, 'stroke-width': r - inner, class: 'trend-slice' }), describe(it)));
        return;
      }
      const end = angle + frac * 2 * Math.PI;
      const large = frac > 0.5 ? 1 : 0;
      const d = `M ${at(r, angle)} A ${r} ${r} 0 ${large} 1 ${at(r, end)} L ${at(inner, end)} A ${inner} ${inner} 0 ${large} 0 ${at(inner, angle)} Z`;
      svg.appendChild(titled(svgTag('path', { d, fill: it.color, class: 'trend-slice' }), describe(it)));
      angle = end;
    });
  }

  const valueText = (it                      ) =>
    `${formatMeasure(Number(it.value.toFixed(2)), opts.units)}${opts.share ? ` · ${pct(it.value)}` : ''}${it.note ? ` · ${it.note}` : ''}`;
  const nameW = narrow ? Math.round(W * 0.3) : 160;
  const maxChars = narrow ? Math.max(6, Math.floor((nameW - 8) / 6.5)) : 24;
  const x0 = (narrow ? 0 : ring) + nameW;
  const valueW = Math.min(190, Math.max(0, ...items.map(it => valueText(it).length)) * 6 + 8);
  const barMax = Math.max(24, W - x0 - valueW - 8);
  const top = items.length ? items[0].value : 1;
  items.forEach((it, i) => {
    const yy = rowsTop + padT + i * rowH;
    const name = svgTag('text', { x: x0 - 8, y: yy + 15, 'text-anchor': 'end', fill: 'var(--fg)', 'font-size': 12 });
    name.textContent = it.label.length > maxChars ? it.label.slice(0, maxChars - 1) + '…' : it.label;
    svg.appendChild(name);
    const w = Math.max(1, Math.min(1, it.value / top) * barMax);
    svg.appendChild(titled(svgTag('rect', { x: x0, y: yy + 4, width: w, height: rowH - 8, fill: it.color, class: 'trend-rank-bar' }), describe(it)));
    const value = svgTag('text', { x: x0 + w + 6, y: yy + 15, fill: 'var(--muted)', 'font-size': 11 });
    value.textContent = valueText(it);
    svg.appendChild(value);
  });
  return { svg, gaps: 0 };
}

// ── managed-nodes.ts ────────────────────────────────────────────
// Nodes an integration manages, from its ManagedNodes rules.

let managedRules                = [];
function setManagedRules(rules               ) { managedRules = rules; }

const sameText = (a     , b     ) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

/// The integration that manages this node, or null.
function managedBy(n     )                {
  const r = managedRules.find(r =>
    (r.sourceType && (n?.Sources || []).some((s     ) => sameText(s.Type, r.sourceType))) ||
    (r.tag && (n?.Tags || []).some((t     ) => sameText(t, r.tag))));
  return r ? r.integration : null;
}

// ── breaker-legs.ts ─────────────────────────────────────────────
// Two-pole breakers measured by a channel per leg: the breaker is the node, the channels feed it.

const lower = (v     ) => String(v || '').trim().toLowerCase();

/// Every breaker measured by a channel per leg.
function legBreakers(flow     )               {
  const nodes = new Set        ((flow?.Nodes || []).map((n     ) => lower(n.Id)).filter(Boolean));
  const out               = [];
  (flow?.Panels || []).forEach((p     ) => (p.Breakers || []).forEach((b     ) => {
    if (!b.Number || lower(b.State) === 'unused') return;
    const clamps = [1, 2].slice(0, Number(b.Poles) || 1).map(leg => (flow.Clamps || []).find((c     ) =>
      lower(c.Panel) === lower(p.Id) && lower(c.Breaker) === lower(b.Number) && (Number(c.Leg) || 1) === leg)).filter(Boolean);
    if (clamps.some((c     ) => c.Whole)) return;
    const channels = clamps.map((c     ) => String(c.Channel || '').trim()).filter(Boolean);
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
function breakerLegs(flow     )                          {
  const legs = new Map                    ();
  const breakers = legBreakers(flow);
  if (!breakers.length) return legs;
  const nodes = new Set        ((flow.Nodes || []).map((n     ) => lower(n.Id)));
  const taken = new Set        ([...breakers.map(b => lower(b.id)), ...(flow.Panels || []).map((p     ) => lower(p.Node))]);
  // A channel that is a whole circuit elsewhere stays a node.
  (flow.Panels || []).forEach((p     ) => (p.Breakers || []).forEach((b     ) => {
    if (breakers.some(x => x.breaker === b)) return;
    if (b.Node) { taken.add(lower(b.Node)); return; }
    (flow.Clamps || []).filter((c     ) => lower(c.Panel) === lower(p.Id) && lower(c.Breaker) === lower(b.Number)).forEach((c     ) => taken.add(lower(c.Channel)));
  }));
  breakers.forEach(b => b.channels.forEach(ch => {
    if (nodes.has(lower(ch)) && !taken.has(lower(ch)) && !legs.has(lower(ch))) legs.set(lower(ch), b);
  }));
  return legs;
}

/// Points links, groups and balance lists that name a leg at its breaker.
function rewireLegs(flow     ) {
  const legs = breakerLegs(flow);
  if (!legs.size) return;
  const isLeg = (id     ) => legs.has(lower(id));
  const to = (id     ) => legs.get(lower(id))?.id || id;
  const links        = flow.Links || [];
  if (links.some(l => isLeg(l.From) || isLeg(l.To))) {
    const seen = new Set        ();
    const kept = links.map(l => ({ l, moved: isLeg(l.From) || isLeg(l.To), From: to(l.From), To: to(l.To) })).filter(x => {
      const key = lower(x.From) + '\n' + lower(x.To);
      const again = seen.has(key);
      seen.add(key);
      return !x.moved || (!again && lower(x.From) !== lower(x.To));
    }).map(x => (x.moved ? { ...x.l, From: x.From, To: x.To } : x.l));
    links.splice(0, links.length, ...kept);
  }
  const lists = [...(flow.Groups || []).map((g     ) => g.Members), ...['Solar', 'Grid', 'Battery', 'Home'].map(k => flow.Balance?.[k])];
  lists.forEach((ids     ) => { if (Array.isArray(ids) && ids.some(isLeg)) ids.splice(0, ids.length, ...new Set(ids.map(to))); });
}

/// Records which channel measures one leg of a breaker, or clears it.
function setLegChannel(clamps       , panelId        , number        , leg        , channel        , wire        , whole = false) {
  const existing = clamps.find((c     ) => c.Panel === panelId && c.Breaker === number && (c.Leg || 1) === leg);
  if (!channel) {
    if (existing) clamps.splice(clamps.indexOf(existing), 1);
    return;
  }
  if (existing) { existing.Channel = channel; existing.Whole = whole; if (wire) existing.Wire = wire; return; }
  clamps.push({ Label: `${number} L${leg}`, Panel: panelId, Breaker: number, Leg: leg, Wire: wire, Channel: channel, Whole: whole });
}

// ── context-menu.ts ─────────────────────────────────────────────
// The little menu a right-click opens, positioned inside the box it was aimed at. The floor plan and the
// flow diagram both use it; each keeps its own class so its own styling still applies.

/// A menu element to append to `host` (which must be positioned), and the two calls that work it. The host
/// may be given as a function, for a box built after the menu it holds.
function makeMenu(host     , cls = 'ctx-menu', onClose             ) {
  const menu = el('div', { class: cls });
  menu.hidden = true;
  const close = () => { if (!menu.hidden) { menu.hidden = true; menu.innerHTML = ''; onClose?.(); } };
  // Escape is how a menu is dismissed everywhere else, so it is how this one is dismissed too, and a click
  // anywhere but inside it is the other way out — including on the page around the box it was opened over.
  document.addEventListener('keydown', (e     ) => { if (e.key === 'Escape' && !menu.hidden) close(); });
  document.addEventListener('mousedown', (e     ) => {
    if (!menu.hidden && !(menu.contains?.(e?.target) ?? false)) close();
  });
  const open = (e     , entries                                          ) => {
    menu.innerHTML = '';
    const rows = entries.filter(Boolean)               ;
    rows.forEach(x => {
      if (x.head) { menu.appendChild(el('div', { class: `${cls}-head`, text: x.label })); return; }
      const b = el('button', { class: `${cls}-item` + (x.danger ? ' is-danger' : ''), type: 'button', text: x.label });
      b.disabled = !!x.disabled;
      b.onclick = () => { close(); x.run?.(); };
      menu.appendChild(b);
    });
    // Kept inside the box: a menu opened near an edge would otherwise hang off it.
    const box = typeof host === 'function' ? host() : host;
    const r = box?.getBoundingClientRect?.() || { left: 0, top: 0, width: 800, height: 600 };
    const x = Math.max(4, Math.min((e.clientX ?? 0) - r.left, r.width - 230));
    const y = Math.max(4, Math.min((e.clientY ?? 0) - r.top, Math.max(4, r.height - 40 - rows.length * 34)));
    menu.style.left = `${Math.round(x)}px`;
    menu.style.top = `${Math.round(y)}px`;
    menu.hidden = false;
  };
  return { el: menu, open, close, isOpen: () => !menu.hidden };
}

// ── aggregation.ts ──────────────────────────────────────────────

/// A statistic over a period.

const STATS                   = [['last', 'latest'], ['avg', 'average'], ['min', 'min'], ['max', 'max'], ['p90', 'p90']];

/// Not additive across nodes.
const isExtreme = (stat        ) => stat === 'min' || stat === 'max' || stat === 'p90';

const statName = (stat        ) => STATS.find(([v]) => v === stat)?.[1] || stat;

function statSelect(changed            ) {
  const sel = el('select', { class: 'stat-select', title: 'Which reading of each interval to chart.' })                     ;
  STATS.forEach(([v, t]) => sel.appendChild(el('option', { value: v, text: t })));
  sel.value = 'last';
  sel.onchange = changed;
  return {
    sel,
    /// Offers min, max and p90, or resets to latest. True when the choice changed.
    allowExtremes: (on         ) => {
      Array.from(sel.children).forEach((o     ) => { o.disabled = !on && isExtreme(o.value); });
      if (on || !isExtreme(sel.value)) return false;
      sel.value = 'last';
      return true;
    },
  };
}

// ── history-sheet.ts ────────────────────────────────────────────

const HISTORY_WINDOWS                     = [
  ['minutes=60&step=30', 'Last hour'],
  ['minutes=360&step=60', 'Last 6 hours'],
  ['minutes=1440&step=900', 'Last 24 hours'],
  ['days=7&step=3600', 'Last 7 days'],
  ['days=30&step=21600', 'Last 30 days'],
];
const HISTORY_DEFAULT = 'minutes=1440&step=900';
const HISTORY_METRICS                     = [
  ['realpower', 'Power (W)'],
  ['current', 'Current (A)'],
  ['voltage', 'Voltage (V)'],
  ['apparentpower', 'Apparent (VA)'],
  ['temperature', 'Temperature (°C)'],
  ['energy_d', 'Energy (kWh)'],
];
/// Metrics where a total is the sum of its legs.
const ADDS_UP = new Set(['realpower', 'apparentpower', 'energy_d', 'energy']);
const LEG_COLOURS = ['var(--series-1)', 'var(--series-2)'];
const WINDOW_KEY = 'rpdu2mqtt.history.window';
const rememberedWindow = () => {
  try { const v = localStorage.getItem(WINDOW_KEY); return HISTORY_WINDOWS.some(([q]) => q === v) ? v  : HISTORY_DEFAULT; }
  catch { return HISTORY_DEFAULT; }
};

/// The header's time as a window, while it shows the past
function headerWindow()         {
  const span = rangeSpan(currentRange());
  if (!span) return '';
  const from = new Date(`${span.day}T00:00:00`);
  from.setDate(from.getDate() - (span.days - 1));
  const to = Math.min(Date.now(), new Date(`${span.day}T23:59:59`).getTime());
  const step = span.days <= 1 ? Math.max(60, Math.min(900, Math.round((to - from.getTime()) / 96000))) : span.days <= 7 ? 3600 : span.days <= 31 ? 21600 : 86400;
  return `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(new Date(to).toISOString())}&step=${step}`;
}

function openHistorySheet(o                ) {
  const nodes = o.nodes.filter(Boolean);
  const labelOf = o.labelOf || ((id        ) => id);
  const metric = o.metric || 'realpower';
  const plot = el('div', { class: 'ps-chart' });
  const legend = el('div', { class: 'ld-toolbar ps-legend', style: { flexWrap: 'wrap', gap: '10px' } });
  const note = el('div', { class: 'desc' });
  const breakdown = el('div', { class: 'hs-parts' });
  const parts = (o.parts || []).filter(id => id && !(nodes.length === 1 && nodes[0] === id));
  // The header's past time overrides the sheet's windows.
  const fromHeader = headerWindow();
  let window = fromHeader || (o.window && HISTORY_WINDOWS.some(([q]) => q === o.window) ? o.window : rememberedWindow());
  let metricNow = metric;
  const legs = o.legs || [];
  const legBox = el('input', { title: 'Draw each leg as its own line.' })                    ;
  legBox.type = 'checkbox';
  legBox.onchange = () => load();
  const logBox = el('input', { title: 'Use a logarithmic scale.' })                    ;
  logBox.type = 'checkbox';
  logBox.onchange = () => load();
  const stat = statSelect(() => load());
  // Several nodes are summed.
  stat.allowExtremes(nodes.length < 2);
  const statLab = el('label', { class: 'ld-inst' }, 'use ', stat.sel);
  let hasStats = true;

  const load = async () => {
    if (!nodes.length) {
      plot.innerHTML = '';
      note.textContent = o.empty || 'Nothing is measuring this, so there is nothing to chart.';
      return;
    }
    plot.innerHTML = '';
    note.textContent = 'Reading…';
    let r     ;
    const reading = !metricNow.startsWith('energy');
    statLab.hidden = !reading || !hasStats;
    const use = reading && hasStats ? stat.sel.value : 'last';
    const wanted = `&nodes=${encodeURIComponent([...nodes, ...parts].join(','))}`;
    try { r = await api(`/api/flow/series?${window}&metric=${metricNow}${wanted}${legs.length ? '&legs=1' : ''}${use === 'last' ? '' : `&stat=${use}`}${reading ? '&range=1' : ''}`); }
    catch (e     ) { r = { body: { ok: false, message: e?.message || 'the request failed' } }; }
    const body = r?.body;
    if (!body?.ok) { note.textContent = body?.message || 'Could not read the history.'; return; }
    if (reading) { hasStats = body.stats !== false; statLab.hidden = !hasStats; }
    if (metricNow === 'temperature') { body.units ||= '°C'; tempSeries(body); }
    const all = body.series || [];
    const own = all.filter((s     ) => nodes.includes(s.node));
    const ofLegs = legs.map(id => all.find((s     ) => s.node === id)).filter(Boolean);
    const split = legBox.checked && ofLegs.length > 0;
    const series = !own.length && legs.length && ofLegs.length === legs.length && ADDS_UP.has(metricNow) ? ofLegs : own;
    if (!series.length && !split) { note.textContent = `The history backend holds nothing for ${nodes.join(', ')} in this window.`; return; }
    if (series.length > 1 && isExtreme(use)) { note.textContent = `No ${statName(use)} for a sum of its legs.`; return; }
    // A missing reading at any moment makes the total null.
    const at           = body.at || [];
    const values = at.map((_, i) => {
      let total = 0;
      for (const s of series) { const v = s.values?.[i]; if (v == null) return null; total += v; }
      return total                 ;
    });
    const units = body.units || 'W';
    const lines         = split
      ? ofLegs.map((s     ) => ({ label: s.label || labelOf(s.node), color: LEG_COLOURS[legs.indexOf(s.node) % LEG_COLOURS.length], values: s.values || [] }))
      : [{ label: o.lineLabel, color: 'var(--accent)', values }];
    legend.innerHTML = '';
    lines.forEach(l => legend.appendChild(el('span', { class: 'desc', style: { margin: '0' } },
      el('span', { class: 'trend-swatch', style: { background: l.color } }), l.label)));
    if (!split && (nodes.length > 1 || nodes[0] !== o.lineLabel))
      nodes.forEach(id => legend.appendChild(el('span', { class: 'desc', style: { margin: '0' } }, `${labelOf(id)} (${id})`)));
    const when = (i        ) => (at[i] ? new Date(at[i]).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
    plot.appendChild(sparkline({
      values, color: 'var(--accent)', units, width: 560, height: 160, grid: true, log: logBox.checked, at: when,
      lines: split ? lines : undefined,
    }));
    const amount = (v        ) => formatMeasure(Number(v.toFixed(2)), units);
    const moment = (iso        ) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const summary = (vs                   , from        , whole      ) => {
      const known = vs.filter((v)              => v != null);
      if (!known.length) return `No readings stored for ${from} in this window.`;
      if (whole) return `${known.length} of ${vs.length} readings · peak ${amount(whole.max)} at ${moment(whole.maxAt)} · low ${amount(whole.min)} at ${moment(whole.minAt)}`
        + ` · average ${amount(whole.avg)}${whole.p90 == null ? '' : ` · p90 ${amount(whole.p90)}`} · latest ${amount(whole.last)} · from ${from}`;
      const peak = known.reduce((a, v) => Math.max(a, v), -Infinity);
      const peakAt = when(vs.findIndex(v => v === peak));
      return `${known.length} of ${vs.length} readings · peak ${amount(peak)}${peakAt ? ` at ${peakAt}` : ''}`
        + ` · average ${amount(known.reduce((a, v) => a + v, 0) / known.length)} · latest ${amount(known[known.length - 1])} · from ${from}`;
    };
    note.textContent = '';
    if (split) ofLegs.forEach((s     , i        ) => note.appendChild(el('div', { text: `${lines[i].label}: ${summary(lines[i].values, s.node, s.range)}` })));
    else note.textContent = summary(values, nodes.join(nodes.length > 1 && values.every(v => v == null) ? ', ' : ' + '), series.length === 1 ? series[0].range : undefined);

    breakdown.innerHTML = '';
    if (legs.length) strips(legs, 'Its legs', all, units);
    if (parts.length) strips(parts, o.partsLabel || 'What it is made of', all, units);
  };

  const strips = (ids          , head        , all       , units        ) => {
    const held = ids.map(id => ({ id, s: all.find((x     ) => x.node === id) })).filter(x => x.s);
    if (!held.length) {
      breakdown.appendChild(el('div', { class: 'desc', text: `${head}: nothing stored in this window.` }));
      return;
    }
    breakdown.appendChild(el('div', { class: 'hs-parts-head', text: head }));
    held.map(({ id, s }) => {
      const vs                    = (s.values || []).map((v     ) => (typeof v === 'number' ? v : null));
      const seen = vs.filter((v)              => v != null);
      return { id, label: s.label || labelOf(id), vs, latest: [...vs].reverse().find(v => v != null) ?? null, avg: seen.length ? seen.reduce((a, v) => a + v, 0) / seen.length : null };
    }).sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1)).forEach(part => {
      const row = el('div', { class: 'hs-part' });
      row.dataset.node = part.id;
      row.appendChild(el('span', { class: 'hs-part-name', text: part.label, title: part.id }));
      row.appendChild(sparkline({ values: part.vs, color: 'var(--accent)', units, width: 132, height: 34, log: logBox.checked }));
      row.appendChild(el('span', { class: 'hs-part-num', text: part.latest == null ? 'no data' : formatMeasure(Number(part.latest.toFixed(2)), units) }));
      breakdown.appendChild(row);
    });
  };

  const picker = el('div', { class: 'ld-toolbar', style: { flexWrap: 'wrap', gap: '6px' } });
  const buttons = HISTORY_WINDOWS.map(([q, label]) => {
    const b = btn(label);
    b.onclick = () => {
      window = q;
      try { localStorage.setItem(WINDOW_KEY, q); } catch { }
      buttons.forEach(x => x.classList.remove('primary'));
      b.classList.add('primary');
      load();
    };
    picker.appendChild(b);
    return b;
  });
  const markWindow = () => buttons.forEach((b, i) => b.classList.toggle('primary', HISTORY_WINDOWS[i][0] === window));
  markWindow();
  if (fromHeader) {
    buttons.forEach(b => { b.hidden = true; });
    picker.insertBefore(el('span', { class: 'desc', style: { margin: '0' }, text: `${rangeLabel(currentRange())}, as picked above.` }), picker.firstChild);
  }
  const metricSel = el('select', { class: 'hs-metric', title: 'Which measurement to chart.' })                     ;
  HISTORY_METRICS.forEach(([v, t]) => metricSel.appendChild(el('option', { value: v, text: t.replace('°C', tempUnit()) })));
  if (!HISTORY_METRICS.some(([v]) => v === metricNow)) metricSel.appendChild(el('option', { value: metricNow, text: metricNow }));
  metricSel.value = metricNow;
  metricSel.onchange = () => { metricNow = metricSel.value; load(); };
  picker.appendChild(el('label', { class: 'ld-inst' }, 'Show ', metricSel));
  picker.appendChild(statLab);
  picker.appendChild(el('label', { class: 'ld-inst' }, logBox, ' log scale'));
  if (legs.length > 1) picker.appendChild(el('label', { class: 'ld-inst' }, legBox, ' split by leg'));

  const toNode = btn('Edit node');
  toNode.hidden = !nodes.length || o.editNode === false;
  toNode.title = nodes.length ? `Open ${labelOf(nodes[0])} (${nodes[0]}) in the node editor.` : '';
  toNode.onclick = () => {
    closeSheet();
    editNodeOnNextOpen(nodes[0]);
    (Array.from(document.querySelectorAll('nav a'))         ).find(a => a.dataset.label === 'Nodes')?.click();
  };
  openSheet({
    title: o.title,
    body: el('div', {}, picker, plot, legend, note, breakdown),
    footer: [toNode, ...(o.footer || [])],
  });
  load();
}

// ── energy-diagram.ts ───────────────────────────────────────────
// The animated energy diagram: a hub with an arm per source, dots travelling the way the power is going.
// Shared, because the home page and the Energy page must not draw the same system two different ways.

// A central hub with Solar (top), Grid (left), Battery (right), Home (bottom).
const HUB = { x: 220, y: 150 };
const NODEPOS                                           = {
  solar: { x: 220, y: 46 }, grid: { x: 66, y: 150 }, battery: { x: 374, y: 150 }, home: { x: 220, y: 254 },
};

/// How an arm's dots run: which way, how fast, how many. Rebuilt only when this changes, so a refresh with
/// the same flow leaves the dots where they are instead of restarting them.
const motionOf = (a         ) => {
  const mag = Math.abs(a.flow ?? 0);
  if (a.flow == null || mag <= 1) return 'still';
  const toHub = a.key === 'home' ? false : (a.flow ?? 0) >= 0;
  const kw = mag / 1000;
  const dur = Math.max(2.2, 6 - Math.min(3.5, kw * 0.9));       // more power → faster
  const count = Math.min(5, Math.max(2, Math.round(1 + kw)));    // …and denser
  // Rounded, so the ordinary jitter of a live reading does not restart the animation every refresh.
  return `${toHub ? 'in' : 'out'}|${(Math.round(dur * 4) / 4).toFixed(2)}|${count}`;
};

/// Draw the arms into `target`. A refresh of the same arms updates the figures in place: the diagram is
/// not replaced, so it neither flashes nor restarts its animation. `onOpen`, when given, makes a node clickable.
function drawEnergyFlow(target     , arms           , onOpen                                     ) {
    const shape = arms.map(a => a.key + ':' + (a.ids || []).join(',')).join(';');
    const existing = target.firstChild;
    if (existing && existing.dataset?.shape === shape) {
      arms.forEach(a => {
        const g = existing.querySelector?.(`[data-arm="${a.key}"]`);
        if (!g) return;
        const val = g.querySelector?.('.energy-node-val');
        if (val && val.textContent !== a.text) val.textContent = a.text;
        const live = a.flow != null && Math.abs(a.flow) > 1;
        g.classList[live ? 'add' : 'remove']('live');
        const dots = existing.querySelector?.(`[data-dots="${a.key}"]`);
        const motion = motionOf(a);
        if (dots && dots.dataset.motion !== motion) drawDots(dots, a, motion);
      });
      return;
    }

    target.innerHTML = '';
    // Frame only the arms that exist.
    const ys = arms.map(a => NODEPOS[a.key].y);
    // Below a node sits its label (+42) and value (+57); above it, the ring (r 26).
    const y0 = Math.min(HUB.y, ...ys) - 40, y1 = Math.max(HUB.y, ...ys) + 70;
    const svg = svgEl('svg', {
      viewBox: `12 ${y0} 416 ${y1 - y0}`,
      width: '100%', preserveAspectRatio: 'xMidYMid meet', class: 'energy-flow-svg',
    });
    svg.dataset.shape = shape;
    const lines = svgEl('g', {}); const dotLayer = svgEl('g', {}); const nodes = svgEl('g', {});
    svg.append(lines, dotLayer, nodes);

    arms.forEach(a => {
      const p = NODEPOS[a.key];
      // Base connector (always visible, dim) between the node and the hub.
      lines.appendChild(svgEl('line', { x1: p.x, y1: p.y, x2: HUB.x, y2: HUB.y, class: 'energy-arm' }));

      const dots = svgEl('g', {});
      dots.dataset.dots = a.key;
      drawDots(dots, a, motionOf(a));
      dotLayer.appendChild(dots);

      // Node: a coloured ring with its icon, a label and the live figure.
      const mag = Math.abs(a.flow ?? 0);
      const g = svgEl('g', { class: 'energy-node' + (a.flow != null && mag > 1 ? ' live' : '') });
      g.dataset.arm = a.key;
      g.appendChild(svgEl('circle', { cx: p.x, cy: p.y, r: 26, class: 'energy-node-ring', style: `stroke:${a.color}` }));
      const icon = svgEl('text', { x: p.x, y: p.y + 1, class: 'energy-node-icon' }); icon.textContent = a.icon; g.appendChild(icon);
      const lab = svgEl('text', { x: p.x, y: p.y + 42, class: 'energy-node-label' }); lab.textContent = a.label; g.appendChild(lab);
      const val = svgEl('text', { x: p.x, y: p.y + 57, class: 'energy-node-val' }); val.textContent = a.text; g.appendChild(val);
      // Click through to this node's own day. The whole group is the target — asking anyone to hit the
      // 26px ring exactly is asking them not to bother.
      if (onOpen && a.ids && a.ids.length) onOpen(a, g);
      nodes.appendChild(g);
    });

    // A small hub dot where the arms meet.
    nodes.appendChild(svgEl('circle', { cx: HUB.x, cy: HUB.y, r: 5, class: 'energy-hub' }));
    target.appendChild(svg);
  }

/// The dots travelling one arm. Direction: >0 supplies the hub (node→hub); <0 draws from it (hub→node).
/// Home only ever consumes.
function drawDots(group     , a         , motion        ) {
  group.innerHTML = '';
  group.dataset.motion = motion;
  if (motion === 'still') return;
  const [dir, durS, countS] = motion.split('|');
  const dur = Number(durS), count = Number(countS);
  const p = NODEPOS[a.key];
  const [sx, sy, ex, ey] = dir === 'in' ? [p.x, p.y, HUB.x, HUB.y] : [HUB.x, HUB.y, p.x, p.y];
  for (let i = 0; i < count; i++) {
    const dot = svgEl('circle', { r: 3.4, fill: a.color, class: 'energy-dot' });
    dot.appendChild(svgEl('animateMotion', { dur: `${dur}s`, repeatCount: 'indefinite', begin: `-${(dur / count) * i}s`, path: `M${sx},${sy} L${ex},${ey}` }));
    group.appendChild(dot);
  }
}

// ── flow-banners.ts ─────────────────────────────────────────────
// The banners above the flow chart: sources the bridge is withholding, and figures their own flows contradict.

/// Which banners the reader has opened. Kept across the chart's live redraws, which rebuild them every few
/// seconds; not across a reload, where each starts folded again.
const opened = new Set        ();

/// A banner folded to its one-line headline. Someone opening the Flow page is there for the diagram: the
/// explanation took half a phone's screen on every visit, with no way to put it away, while the headline
/// alone says what is wrong and that there is more to read.
function foldable(key        , headline        , body               )              {
  const box = el('div', { class: 'flow-contradiction' });
  box.dataset.banner = key;
  const inner = el('div', { class: 'flow-banner-body' });
  body.forEach(b => inner.appendChild(b));
  const toggle = el('button', { class: 'flow-banner-toggle', type: 'button' });
  const set = (open         ) => {
    inner.hidden = !open;
    toggle.textContent = open ? 'Hide' : 'Show';
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    box.classList.toggle('is-open', open);
  };
  toggle.onclick = () => {
    const open = inner.hidden;
    if (open) opened.add(key); else opened.delete(key);
    set(open);
  };
  box.appendChild(el('div', { class: 'flow-banner-head' }, el('strong', { text: headline }), toggle));
  box.appendChild(inner);
  set(opened.has(key));
  return box;
}

/// The banner naming every binding the bridge is dropping, and why.
function withheldBanner(sources       )              {
  const parts                = [el('div', {
    class: 'desc',
    style: { margin: '2px 0 6px' },
    text: 'These bindings are reporting, but what they report can be shown to be wrong, so it is not being '
        + 'used. The nodes below show no data for them rather than a figure that is not what it claims.',
  })];
  sources.forEach((w     ) => {
    const row = el('div', { class: 'nh-warn', style: { margin: '3px 0' } });
    row.appendChild(el('strong', { text: `${w.node} · ${w.source}: ` }));
    row.appendChild(el('span', { text: w.reason || '' }));
    parts.push(row);
  });
  return foldable('withheld', sources.length === 1
    ? '1 source is being withheld'
    : `${sources.length} sources are being withheld`, parts);
}

/// The banner naming every node whose figure its own flows contradict, drawn above the chart.
function contradictionBanner(items                                                , onFocus                      )              {
  const n = items.length;
  const row = el('div', { class: 'ld-toolbar', style: { gap: '6px', flexWrap: 'wrap' } });
  items.forEach(it => {
    const b = btn(`${it.label} · ${Math.round(it.share * 100)}% unaccounted`);
    b.onclick = () => onFocus(it.id);
    row.appendChild(b);
  });
  return foldable('contradicted', n === 1
    ? '1 node’s figure is contradicted by its own flows'
    : `${n} nodes’ figures are contradicted by their own flows`, [
    el('div', {
      class: 'desc',
      style: { margin: '2px 0 6px' },
      text: 'More than a quarter of what passes through them is unaccounted for — too much to be rounding or '
          + 'sampling skew. Usually a source scaled wrongly, a sensor measuring one leg of the node, or a '
          + 'counter that is not the kind it was configured as. The readings are still shown; treat them as '
          + 'suspect until the gap is explained.',
    }),
    row,
  ]);
}

/// What fraction of a node's throughput its own flows cannot account for, or null when there is no gap.
function contradictionShare(n     , reading               )                {
  if (n.imbalance == null || reading == null || !isFinite(reading)) return null;
  // The denominator is what the node is handling — the larger of its two sides.
  const throughput = typeof n.throughput === 'number' ? n.throughput : reading;
  if (!(throughput > 0)) return null;
  return Math.min(1, Math.abs(n.imbalance) / throughput);
}

// Show the "Unmeasured load" node on the diagram?

// ── flow-focus.ts ───────────────────────────────────────────────
// Highlighting on the flow chart: the supply path behind a node, the nodes carrying a tag.

let activeTag                = null;

/// Chips for every tag in use, highlighting the nodes carrying it (#342).
function tagToggles(nodes       , svg     , apply                              )                     {
  const all = new Map                ();   // lower-case key -> first spelling seen
  nodes.forEach(n => (n.tags || []).forEach((t        ) => {
    const k = t.toLowerCase();
    if (!all.has(k)) all.set(k, t);
  }));
  if (!all.size) return null;   // nothing tagged: an empty row of controls is just clutter

  const row = el('div', { class: 'ld-toolbar', style: { flexWrap: 'wrap', gap: '6px', margin: '0 0 8px' } });
  row.appendChild(el('span', { class: 'desc', style: { margin: '0' }, text: 'Tags:' }));
  [...all.values()].sort((a, b) => a.localeCompare(b)).forEach(tag => {
    const on = activeTag != null && activeTag.toLowerCase() === tag.toLowerCase();
    const chip = btn(tag, on ? 'primary' : undefined);
    chip.title = on
      ? 'Showing every node with this tag; click to clear.'
      : `Highlight the nodes tagged “${tag}”. Nothing is hidden and no figure changes — the rest are dimmed.`;
    // Read the state at click time.
    chip.onclick = () => {
      const selected = activeTag != null && activeTag.toLowerCase() === tag.toLowerCase();
      activeTag = selected ? null : tag;
      apply(activeTag);
    };
    row.appendChild(chip);
  });
  return row;
}

/// The strip above a view: the switches that change how it is drawn, then the group chips.

// The dedicated Nodes tab (#129): configure the virtual nodes — kind, how they're valued.
let focusedNode                = null;

function focusPath(svg     , incoming     , id        ) {
  if (focusedNode === id) { clearFocus(svg); return; }
  focusedNode = id;

  // Everything that feeds it, transitively.
  const onPath = new Set        ([id]);
  const links = new Set        ();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop() ;
    (incoming[cur] || []).forEach((l     ) => {
      links.add(l.source + '' + l.target);
      if (!onPath.has(l.source)) { onPath.add(l.source); stack.push(l.source); }
    });
  }

  svg.querySelectorAll('[data-node]').forEach((e     ) =>
    e.classList[onPath.has(e.getAttribute('data-node')) ? 'add' : 'remove']('on-path'));
  svg.querySelectorAll('[data-src]').forEach((e     ) =>
    e.classList[links.has(e.getAttribute('data-src') + '' + e.getAttribute('data-dst')) ? 'add' : 'remove']('on-path'));
  svg.classList.add('flow-focus');
}

/// Highlight every node carrying `tag`, dimming the rest (#342).
function focusTag(svg     , nodesById                  , tag        ) {
  const tagged = new Set        ();
  nodesById.forEach((n, id) => {
    if ((n.tags || []).some((t        ) => t.toLowerCase() === tag.toLowerCase())) tagged.add(id);
  });

  focusedNode = null;
  svg.querySelectorAll('[data-node]').forEach((e     ) =>
    e.classList[tagged.has(e.getAttribute('data-node')) ? 'add' : 'remove']('on-path'));
  // Ribbons stay dim throughout: a link is not tagged.
  svg.querySelectorAll('[data-src]').forEach((e     ) => e.classList.remove('on-path'));
  svg.classList.add('flow-focus');
}

function clearFocus(svg     ) {
  focusedNode = null;
  if (!svg) return;
  svg.classList.remove('flow-focus');
  svg.querySelectorAll('.on-path').forEach((e     ) => e.classList.remove('on-path'));
}

// --- Node hover card ------------------------------------------------------------------------------
let nodeCardEl      = null;
/// The element the card is shown for, and the pointer's last place over it.
let nodeCardOver      = null, nodeCardAt = { clientX: 0, clientY: 0 };

function showNodeCard(host     , ev     , rows       ) {
  if (!nodeCardEl) {
    nodeCardEl = el('div', { class: 'node-card' });
    document.body.appendChild(nodeCardEl);
    document.addEventListener('mousemove', (e     ) => { if (nodeCardOver && !nodeCardOver.contains(e.target)) hideNodeCard(); });
  }
  nodeCardEl.innerHTML = '';
  rows.forEach(r => nodeCardEl.appendChild(r));
  nodeCardEl.classList.add('show');
  nodeCardOver = ev.currentTarget || null;
  moveNodeCard(ev);
}

// Follow the pointer, but flip to the other side rather than hanging off the edge of the window.
function moveNodeCard(ev     ) {
  if (!nodeCardEl || !nodeCardEl.classList.contains('show')) return;
  nodeCardAt = { clientX: ev.clientX, clientY: ev.clientY };
  const pad = 14;
  const w = nodeCardEl.offsetWidth || 260, h = nodeCardEl.offsetHeight || 120;
  const vw = window.innerWidth || 1200, vh = window.innerHeight || 800;
  const x = ev.clientX + pad + w > vw ? ev.clientX - pad - w : ev.clientX + pad;
  const y = Math.min(Math.max(pad, ev.clientY - h / 2), vh - h - pad);
  nodeCardEl.style.left = Math.max(pad, x) + 'px';
  nodeCardEl.style.top = y + 'px';
}

/// Replace what an open card shows, where it is.
function updateNodeCard(rows       ) {
  if (!nodeCardEl || !nodeCardEl.classList.contains('show')) return;
  nodeCardEl.innerHTML = '';
  rows.forEach(r => nodeCardEl.appendChild(r));
}

function hideNodeCard() { nodeCardOver = null; if (nodeCardEl) nodeCardEl.classList.remove('show'); }

/// After a redraw: show the card of what is now under the pointer, or none.
function recheckNodeCard(host     ) {
  if (!nodeCardEl || !nodeCardEl.classList.contains('show')) return;
  nodeCardOver = null;
  const under      = document.elementFromPoint(nodeCardAt.clientX, nodeCardAt.clientY);
  if (under && host.contains(under))
    for (let e = under; e && e !== host && !nodeCardOver; e = e.parentElement) e.dispatchEvent(new MouseEvent('mouseenter', nodeCardAt));
  if (!nodeCardOver) hideNodeCard();
}

// Device templates and the panels that import them live in node-templates.ts.

// ── ribbons.ts ──────────────────────────────────────────────────
// Ribbon and wire paths.

/// Where a ribbon starts and ends, and how thick it is.

const r2 = (n        ) => Math.round(n * 100) / 100;

/// The closed outline of a curved ribbon.
function ribbonOutline(_style             , b      )         {
  return curvedBand(b);
}

/// The line a particle follows at fraction `f` across the band.
function lanePath(_style             , b      , f        )         {
  const sY = b.sTop + b.h * f, tY = b.tTop + b.h * f;
  const xc = (b.x1 + b.x2) / 2;
  return `M${r2(b.x1)},${r2(sY)} C${r2(xc)},${r2(sY)} ${r2(xc)},${r2(tY)} ${r2(b.x2)},${r2(tY)}`;
}

function curvedBand({ x1, sTop, x2, tTop, h }      )         {
  const xc = (x1 + x2) / 2;
  return `M${r2(x1)},${r2(sTop)} C${r2(xc)},${r2(sTop)} ${r2(xc)},${r2(tTop)} ${r2(x2)},${r2(tTop)} `
       + `L${r2(x2)},${r2(tTop + h)} C${r2(xc)},${r2(tTop + h)} ${r2(xc)},${r2(sTop + h)} ${r2(x1)},${r2(sTop + h)} Z`;
}

/// A polyline with each corner optionally rounded by `r`.
function polyline(pts            , r        )         {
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

function wirePath(style             , w      )         {
  if (Math.abs(w.ty - w.sy) <= 0.5) return `M${r2(w.x1)},${r2(w.sy)} L${r2(w.x2)},${r2(w.ty)}`;
  const x = Math.min(Math.max(w.trunkX, w.x1 + 2), w.x2 - 2);
  const r = style === 'ortho-round' ? 10 : 0;
  return polyline([[w.x1, w.sy], [x, w.sy], [x, w.ty], [w.x2, w.ty]], r);
}

/// Wire thickness for a band of thickness `h`.
function wireWidth(h        )         {
  return Math.max(1.5, Math.min(10, 1.5 + Math.sqrt(Math.max(0, h)) * 0.6));
}

// ── flow-view.ts ────────────────────────────────────────────────
// Flow diagram view switches and node groups.

const collapsedGroups = new Set        ();
const seenGroups = new Set        ();

function flowGroups()        {
  return (state.data?.EnergyFlow?.Groups || []).filter((g     ) => g && g.Id);
}

// Drop hidden nodes, and feeders that only feed hidden nodes.
function hideHiddenNodes(nodes       , links       )                                 {
  const hidden = new Set        ((state.data?.EnergyFlow?.Nodes || []).filter((n     ) => n?.Hidden).map((n     ) => n.Id));
  if (!hidden.size) return { nodes, links };
  for (let grew = true; grew;) {
    grew = false;
    nodes.forEach((n     ) => {
      if (hidden.has(n.id)) return;
      const out = links.filter((l     ) => l.source === n.id);
      if (out.length && out.every((l     ) => hidden.has(l.target))) { hidden.add(n.id); grew = true; }
    });
  }
  return { nodes: nodes.filter((n     ) => !hidden.has(n.id)), links: links.filter((l     ) => !hidden.has(l.source) && !hidden.has(l.target)) };
}

const expandMode = (g     )         => g?.Expand || 'replace';

function descendantGroups(g     )        {
  const all = flowGroups(), out        = [], seen = new Set        ([g.Id]);
  for (let i = -1; i < out.length; i++) {
    const id = i < 0 ? g.Id : out[i].Id;
    all.forEach((x     ) => { if (x.Parent === id && !seen.has(x.Id)) { seen.add(x.Id); out.push(x); } });
  }
  return out;
}

function toggleGroup(g     ) {
  const expand = collapsedGroups.has(g.Id);
  const ids = [g.Id, ...(g.ExpandChildren ? descendantGroups(g).map((d     ) => d.Id) : [])];
  ids.forEach(id => expand ? collapsedGroups.delete(id) : collapsedGroups.add(id));
}

// Drawn node ids in an expanded group, nested groups included.
function drawnMembers(g     , present             )           {
  const ids = new Set        ();
  [g, ...descendantGroups(g)].forEach((x     ) => {
    if (x !== g && present.has(x.Id)) ids.add(x.Id);
    (x.Members || []).forEach((m        ) => { if (present.has(m)) ids.add(m); });
  });
  ids.delete(g.Id);
  return [...ids];
}

// 'parents' and 'children' modes keep the group node.
function nestExpandedGroups(nodes       , links       )                                 {
  const depth = (g     ) => { let d = 0; for (let p = g, seen = new Set        (); p?.Parent && !seen.has(p.Id); d++) { seen.add(p.Id); p = flowGroups().find((x     ) => x.Id === p.Parent); } return d; };
  const groups = flowGroups().filter((g     ) => expandMode(g) !== 'replace' && !collapsedGroups.has(g.Id) && !foldedInto(g))
    .sort((a     , b     ) => depth(b) - depth(a));
  let outNodes = nodes, outLinks = links;
  groups.forEach((g     ) => {
    const present = new Set        (outNodes.map((n     ) => n.id));
    if (present.has(g.Id)) return;
    const set = new Set(drawnMembers(g, present));
    if (!set.size) return;
    const merged                      = {};
    const add = (source        , target        , value        , known         ) => {
      const k = source + '\u0000' + target;
      if (!merged[k]) merged[k] = { source, target, value: 0, known: true };
      merged[k].value += value || 0;
      if (!known) merged[k].known = false;
    };
    const parents = expandMode(g) === 'parents';
    const kept        = [];
    outLinks.forEach((l     ) => {
      const crosses = parents ? set.has(l.source) && !set.has(l.target) : !set.has(l.source) && set.has(l.target);
      if (!crosses) { kept.push(l); return; }
      add(l.source, g.Id, l.value, l.known !== false); add(g.Id, l.target, l.value, l.known !== false);
    });
    if (!parents) set.forEach(m => {
      if (outLinks.some((l     ) => l.target === m)) return;
      const out = outLinks.filter((l     ) => l.source === m);
      if (out.length) add(g.Id, m, out.reduce((a        , l     ) => a + (l.value || 0), 0), out.every((l     ) => l.known !== false));
    });
    const own = Object.values(merged).filter((l     ) => l.source === g.Id);
    if (!own.length) return;
    const value = own.reduce((a        , l     ) => a + l.value, 0);
    const kinds = new Set([...set].map(id => outNodes.find((n     ) => n.id === id)?.kind).filter(Boolean));
    const kind = g.Kind || (kinds.size === 1 ? [...kinds][0] : 'node');
    outNodes = outNodes.concat([{ id: g.Id, label: g.Label || g.Id, kind, value, group: true, expanded: true }]);
    outLinks = kept.concat(Object.values(merged));
  });
  return { nodes: outNodes, links: outLinks };
}

// Groups start collapsed, unless the view expands all.
let expandAll = false;
function ensureGroupState() {
  flowGroups().forEach((g     ) => { if (!seenGroups.has(g.Id)) { seenGroups.add(g.Id); if (!expandAll) collapsedGroups.add(g.Id); } });
}

// The outermost collapsed group this group is nested in.
function foldedInto(g     )             {
  const byId                      = {};
  flowGroups().forEach((x     ) => { byId[x.Id] = x; });
  const seen = new Set        ([g.Id]);
  let host      = null;
  for (let p = byId[g.Parent]; p && !seen.has(p.Id); p = byId[p.Parent]) {
    seen.add(p.Id);
    if (collapsedGroups.has(p.Id)) host = p;
  }
  return host;
}

// Node id -> the collapsed group it folds into.
function collapsedMemberMap()                      {
  const map                      = {};
  flowGroups().forEach((g     ) => {
    const host = foldedInto(g) || (collapsedGroups.has(g.Id) ? g : null);
    if (!host) return;
    (g.Members || []).forEach((m        ) => { map[m] = host; });
    if (host !== g) map[g.Id] = host;
  });
  return map;
}

// Members replace an expanded anchor group that feeds one target.
function explodeExpandedGroups(nodes       , links       )                                 {
  const groups = flowGroups().filter((g     ) => g && g.Id && !collapsedGroups.has(g.Id) && expandMode(g) === 'replace');
  if (!groups.length) return { nodes, links };

  let outNodes = nodes, outLinks = links;
  groups.forEach((g     ) => {
    const byId      = {}; outNodes.forEach((n     ) => { byId[n.id] = n; });
    if (!byId[g.Id]) return;
    const members = (g.Members || []).filter((m        ) => byId[m]);
    if (!members.length) return;

    const feedsAnchor = outLinks.filter((l     ) => l.target === g.Id && members.includes(l.source));
    const anchorFeeds = outLinks.filter((l     ) => l.source === g.Id);
    if (!feedsAnchor.length || anchorFeeds.length !== 1) return;

    const target = anchorFeeds[0];
    const kept = outLinks.filter((l     ) => l.source !== g.Id && !(l.target === g.Id && members.includes(l.source)));
    outLinks = kept.concat(feedsAnchor.map((ml     ) => ({
      source: ml.source, target: target.target, value: ml.value,
      known: ml.known !== false && target.known !== false,
    })));
    outNodes = outNodes.filter((n     ) => n.id !== g.Id);
  });
  return { nodes: outNodes, links: outLinks };
}

function collapseGraph(nodes       , links       )                                 {
  const memberOf = collapsedMemberMap();
  if (!Object.keys(memberOf).length) return { nodes, links };

  const byId      = {}; nodes.forEach(n => { byId[n.id] = n; });
  const groupNode                      = {};
  flowGroups().forEach((g     ) => {
    if (!collapsedGroups.has(g.Id) || foldedInto(g)) return;
    if (!Object.keys(memberOf).some(id => memberOf[id] === g && byId[id])) return;
    const anchor = byId[g.Id];
    let sum = 0, known = false;
    (g.Members || []).forEach((m        ) => { const n = byId[m]; if (n && n.value != null) { sum += n.value; known = true; } });
    const kinds = new Set((g.Members || []).map((m        ) => byId[m]?.kind).filter(Boolean));
    const kind = g.Kind || (kinds.size === 1 ? [...kinds][0] : 'node');
    groupNode[g.Id] = anchor
      ? { ...anchor, value: anchor.value != null ? anchor.value : (known ? sum : null), group: true }
      : { id: g.Id, label: g.Label || g.Id, kind, value: known ? sum : null, group: true };
  });

  const remap = (id        ) => (memberOf[id] ? memberOf[id].Id : id);
  const present = new Set        ();
  const outNodes = nodes.filter(n => !memberOf[n.id] && !groupNode[n.id]);
  const merged                      = {};
  links.forEach(l => {
    const s = remap(l.source), t = remap(l.target);
    if (s === t) return;
    present.add(s); present.add(t);
    const k = s + '\u0000' + t;
    if (!merged[k]) merged[k] = { source: s, target: t, value: 0, known: true };
    merged[k].value += (l.value || 0);
    if (l.known === false) merged[k].known = false;
  });
  Object.values(groupNode).forEach((gn     ) => { if (present.has(gn.id) || byId[gn.id]) outNodes.push(gn); });
  return { nodes: outNodes, links: Object.values(merged) };
}

let showUnmeasured = (() => { try { return localStorage.getItem('rpdu-flow-unmeasured') !== '0'; } catch { return true; } })();

function setShowUnmeasured(on         ) {
  showUnmeasured = on;
  try { localStorage.setItem('rpdu-flow-unmeasured', on ? '1' : '0'); } catch { /* private mode: this session only */ }
}

/// Drop unmetered remainders when switched off.
function applyUnmeasuredPref(nodes       , links       )                                 {
  if (showUnmeasured) return { nodes, links };
  const hidden = new Set(nodes.filter((n     ) => String(n.id || '').endsWith('#unmeasured')).map((n     ) => n.id));
  if (!hidden.size) return { nodes, links };
  return {
    nodes: nodes.filter((n     ) => !hidden.has(n.id)),
    links: links.filter((l     ) => !hidden.has(l.target) && !hidden.has(l.source)),
  };
}

/// A full-screen view's settings.

function fixFlowView(v          ) {
  hideEmpty = v.hideEmpty; hideNoData = v.hideNoData; hideSmallPercent = v.hideSmall; showUnmeasured = v.unmeasured;
  ribbonStyle = RIBBON_STYLES.some(([id]) => id === v.routing) ? v.routing                : 'curved';
  expandAll = v.expandAll;
  v.expand.forEach(id => { seenGroups.add(id); collapsedGroups.delete(id); });
}

/// "Hide empty" preference.
let hideEmpty = (() => { try { return localStorage.getItem('rpdu-flow-hide-empty') !== '0'; } catch { return true; } })();

function setHideEmpty(on         ) {
  hideEmpty = on;
  try { localStorage.setItem('rpdu-flow-hide-empty', on ? '1' : '0'); } catch { /* private mode: this session only */ }
}

/// Drop zero nodes with nothing live downstream. Unknown values stay.
function applyHideEmptyPref(nodes       , links       )                                 {
  if (!hideEmpty) return { nodes, links };

  const carrying = (n     ) => n.value != null && Math.abs(n.value) > 0;
  const byId = new Map             (nodes.map((n     ) => [n.id, n]));
  const out = new Map                  ();
  links.forEach((l     ) => out.set(l.source, [...(out.get(l.source) || []), l.target]));

  const feedsSomethingLive = new Map                 ();
  const walking = new Set        ();
  const live = (id        )          => {
    if (feedsSomethingLive.has(id)) return feedsSomethingLive.get(id) ;
    if (walking.has(id)) return false;
    walking.add(id);
    const answer = (out.get(id) || []).some(t => {
      const n = byId.get(t);
      return (n && carrying(n)) || live(t);
    });
    walking.delete(id);
    feedsSomethingLive.set(id, answer);
    return answer;
  };

  const keep = (id        ) => {
    const n = byId.get(id);
    if (!n) return false;
    return n.value == null || carrying(n) || live(id);
  };

  return {
    nodes: nodes.filter((n     ) => keep(n.id)),
    links: links.filter((l     ) => keep(l.source) && keep(l.target)),
  };
}

/// "Hide small" share of the total; below zero is adaptive.
const HIDE_SMALL_CHOICES                     = [[0, 'Off'], [-1, 'Adaptive'], [0.5, 'under 0.5%'], [1, 'under 1%'], [2, 'under 2%'], [5, 'under 5%']];
let hideSmallPercent = (() => {
  try {
    const v = Number(localStorage.getItem('rpdu-flow-hide-small') || '0');
    return HIDE_SMALL_CHOICES.some(([p]) => p === v) ? v : 0;
  } catch { return 0; }
})();

function setHideSmall(percent        ) {
  hideSmallPercent = percent;
  try { localStorage.setItem('rpdu-flow-hide-small', String(percent)); } catch { /* private mode: this session only */ }
}

/// Hide only what does not fit.
const adaptiveHide = () => hideSmallPercent < 0;

/// Drop small nodes with nothing larger downstream; returns the count.
function applyHideSmallPref(nodes       , links       , percent = hideSmallPercent)                                                 {
  if (!(percent > 0)) return { nodes, links, hidden: 0 };

  const byId = new Map             (nodes.map((n     ) => [n.id, n]));
  const out = new Map                  ();
  const fed = new Set        ();
  links.forEach((l     ) => { out.set(l.source, [...(out.get(l.source) || []), l.target]); fed.add(l.target); });

  const size = (n     ) => typeof n?.value === 'number' ? Math.abs(n.value) : null;
  const roots = nodes.filter((n     ) => !fed.has(n.id) && size(n) != null);
  const total = roots.length ? roots.reduce((sum        , n     ) => sum + size(n) , 0)
    : Math.max(0, ...nodes.map((n     ) => size(n) ?? 0));
  if (!(total > 0)) return { nodes, links, hidden: 0 };
  const floor = total * percent / 100;
  const large = (n     ) => size(n) == null || size(n)  >= floor;

  const feedsLarge = new Map                 ();
  const walking = new Set        ();
  const reaches = (id        )          => {
    if (feedsLarge.has(id)) return feedsLarge.get(id) ;
    if (walking.has(id)) return false;
    walking.add(id);
    const answer = (out.get(id) || []).some(t => {
      const n = byId.get(t);
      return (n && size(n) != null && size(n)  >= floor) || reaches(t);
    });
    walking.delete(id);
    feedsLarge.set(id, answer);
    return answer;
  };

  const keep = (id        ) => byId.has(id) && (large(byId.get(id)) || reaches(id));
  const kept = nodes.filter((n     ) => keep(n.id));
  return {
    nodes: kept,
    links: links.filter((l     ) => keep(l.source) && keep(l.target)),
    hidden: nodes.length - kept.length,
  };
}

/// "Hide small" picker, per browser.
function hideSmallSelect(onChange            )              {
  const lbl = el('label', {
    class: 'desc',
    style: { margin: '0', display: 'inline-flex', alignItems: 'center', gap: '4px' },
    title: 'Hide branches below this share of the total. Nodes with no data stay.',
  });
  const sel      = el('select', { style: { width: 'auto' } });
  HIDE_SMALL_CHOICES.forEach(([p, label]) => sel.appendChild(el('option', { value: String(p), text: label })));
  sel.value = String(hideSmallPercent);
  sel.onchange = () => { setHideSmall(Number(sel.value) || 0); onChange(); };
  lbl.append(document.createTextNode('Hide small'), sel);
  return lbl;
}

/// "Hide no data" preference.
let hideNoData = (() => { try { return localStorage.getItem('rpdu-flow-hide-no-data') === '1'; } catch { return false; } })();

function setHideNoData(on         ) {
  hideNoData = on;
  try { localStorage.setItem('rpdu-flow-hide-no-data', on ? '1' : '0'); } catch { /* private mode: this session only */ }
}

/// Drop no-data nodes with no data downstream; returns the count.
function applyHideNoDataPref(nodes       , links       )                                                 {
  if (!hideNoData) return { nodes, links, hidden: 0 };

  const byId = new Map             (nodes.map((n     ) => [n.id, n]));
  const out = new Map                  ();
  links.forEach((l     ) => out.set(l.source, [...(out.get(l.source) || []), l.target]));

  const reachesData = new Map                 ();
  const walking = new Set        ();
  const feedsData = (id        )          => {
    if (reachesData.has(id)) return reachesData.get(id) ;
    if (walking.has(id)) return false;
    walking.add(id);
    const answer = (out.get(id) || []).some(t => byId.get(t)?.value != null || feedsData(t));
    walking.delete(id);
    reachesData.set(id, answer);
    return answer;
  };

  const keep = (id        ) => byId.has(id) && (byId.get(id).value != null || feedsData(id));
  const kept = nodes.filter((n     ) => keep(n.id));
  return {
    nodes: kept,
    links: links.filter((l     ) => keep(l.source) && keep(l.target)),
    hidden: nodes.length - kept.length,
  };
}

/// "Unmeasured load" switch.
function unmeasuredToggle(onToggle            )              {
  const lbl = el('label', {
    class: 'desc',
    style: { margin: '0', display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer' },
    title: 'Add a node for power a parent uses that none of its metered children account for.',
  });
  const cb      = el('input', { type: 'checkbox' });
  cb.checked = showUnmeasured;
  cb.onchange = () => { setShowUnmeasured(cb.checked); onToggle(); };
  lbl.append(cb, document.createTextNode('Unmeasured load'));
  return lbl;
}

/// Ribbon routing.

const RIBBON_KEY = 'rpdu-flow-ribbon';
const RIBBON_STYLES                                  = [
  ['curved', 'Curved ribbons', 'The default: each ribbon sweeps from source to target as one smooth band.'],
  ['ortho', 'Wiring', 'Each link a wire, thickness by flow, run along one trunk per source with square corners.'],
  ['ortho-round', 'Wiring, rounded', 'The same wiring with rounded corners.'],
];

let ribbonStyle              = (() => {
  try {
    const v = localStorage.getItem(RIBBON_KEY);
    return RIBBON_STYLES.some(([id]) => id === v) ? v                : 'curved';
  } catch { return 'curved'; }
})();

function setRibbonStyle(v             ) {
  ribbonStyle = v;
  try { localStorage.setItem(RIBBON_KEY, v); } catch { /* private mode: this session only */ }
}

/// Ribbon routing picker.
function ribbonStyleSelect(onChange            )              {
  const lbl = el('label', {
    class: 'desc',
    style: { margin: '0', display: 'inline-flex', alignItems: 'center', gap: '4px' },
    title: 'How the ribbons are drawn between nodes.',
  });
  const sel      = el('select', { style: { width: 'auto' } });
  RIBBON_STYLES.forEach(([id, label, why]) => {
    const opt = el('option', { value: id, text: label });
    opt.title = why;
    sel.appendChild(opt);
  });
  sel.value = ribbonStyle;
  sel.onchange = () => { setRibbonStyle(sel.value); onChange(); };
  lbl.append(document.createTextNode('Routing'), sel);
  return lbl;
}

/// "Animate flow" switch.
function animateToggle(onToggle            )              {
  const lbl = el('label', {
    class: 'desc',
    style: { margin: '0', display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer' },
    title: 'Move dots along each ribbon. Faster means more power for the ribbon\u2019s width.',
  });
  const cb      = el('input', { type: 'checkbox' });
  cb.checked = localStorage.getItem('rpdu2mqtt.flow.animate') === '1';
  cb.onchange = () => { localStorage.setItem('rpdu2mqtt.flow.animate', cb.checked ? '1' : '0'); onToggle(); };
  lbl.append(cb, document.createTextNode('Animate flow'));
  return lbl;
}

/// "Circuit load" switch: map cables coloured by share of the circuit's rating.
let showCircuitLoad = (() => { try { return localStorage.getItem('rpdu-flow-circuit-load') === '1'; } catch { return false; } })();

function circuitLoadToggle(onToggle            )              {
  const lbl = el('label', {
    class: 'desc',
    style: { margin: '0', display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer' },
    title: 'Percent of the breaker or wire rating, whichever is lower.',
  });
  const cb      = el('input', { type: 'checkbox' });
  cb.checked = showCircuitLoad;
  cb.onchange = () => {
    showCircuitLoad = cb.checked;
    try { localStorage.setItem('rpdu-flow-circuit-load', cb.checked ? '1' : '0'); } catch { /* private mode: this session only */ }
    onToggle();
  };
  lbl.append(cb, document.createTextNode('Circuit load'));
  return lbl;
}

/// Which way the map runs.
const MAP_DIRECTIONS                     = [['down', 'Vertical'], ['across', 'Horizontal'], ['auto', 'Auto']];
let mapDirection = (() => {
  try {
    const v = localStorage.getItem('rpdu-flow-map-direction') || '';
    return MAP_DIRECTIONS.some(([id]) => id === v) ? v : 'down';
  } catch { return 'down'; }
})()                              ;

/// Map direction picker.
function mapDirectionRadios(onChange            )              {
  const row = el('span', { class: 'desc flow-direction', role: 'radiogroup', 'aria-label': 'Direction' });
  MAP_DIRECTIONS.forEach(([id, label]) => {
    const r      = el('input', { type: 'radio', name: 'flow-map-direction', value: id });
    r.checked = id === mapDirection;
    r.onchange = () => {
      mapDirection = id                       ;
      try { localStorage.setItem('rpdu-flow-map-direction', id); } catch { /* private mode: this session only */ }
      onChange();
    };
    row.append(el('label', {}, r, label));
  });
  return row;
}

/// The diagram view switches.
function viewSwitches(onToggle            , ribbons = true)              {
  const row = el('div', { class: 'flow-view-switches' });
  row.append(hideEmptyToggle(onToggle), hideSmallSelect(onToggle), hideNoDataToggle(onToggle),
             unmeasuredToggle(onToggle), animateToggle(onToggle));
  if (ribbons) row.append(ribbonStyleSelect(onToggle));
  return row;
}

/// One collapse/expand chip per visible group.
function groupChips(onToggle            )                     {
  const groups = flowGroups();
  if (!groups.length) return null;
  const row = el('div', { class: 'flow-view-chips' });
  groups.forEach((g     ) => {
    const count = (g.Members || []).length;
    if (foldedInto(g) || (g.Parent && !count)) return;
    const on = collapsedGroups.has(g.Id);
    const chip = btn(`${on ? '▸' : '▾'} ${g.Label || g.Id} (${count})`);
    chip.title = count === 0 ? 'No members. Add them on the Groups page.'
      : on ? `Collapsed. Click to expand its ${count} member(s).` : 'Expanded. Click to collapse into one node.';
    chip.onclick = () => {
      if (count === 0) { toast(`“${g.Label || g.Id}” has no members. Add them on the Groups page.`, false); return; }
      toggleGroup(g); onToggle();
    };
    row.appendChild(chip);
  });
  return row;
}

/// View switches and group chips in one strip.
function groupToggles(onToggle            , drawn = true)                     {
  const chips = groupChips(onToggle);
  if (!drawn && !chips) return null;
  const row = el('div', { class: 'ld-toolbar', style: { flexWrap: 'wrap', gap: '6px', margin: '0 0 8px' } });
  if (drawn) row.appendChild(viewSwitches(onToggle));
  if (chips) row.append(el('span', { class: 'desc', style: { margin: '0' }, text: 'Groups:' }), chips);
  return row;
}

// Nodes available for wiring: drawn nodes plus custom ones.

/// "Hide no data" switch.
function hideNoDataToggle(onToggle            )              {
  const lbl = el('label', {
    class: 'desc',
    style: { margin: '0', display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer' },
    title: 'Hide nodes that have no reading and feed nothing that does.',
  });
  const cb      = el('input', { type: 'checkbox' });
  cb.checked = hideNoData;
  cb.onchange = () => { setHideNoData(cb.checked); onToggle(); };
  lbl.append(cb, document.createTextNode('Hide no data'));
  return lbl;
}

/// "Hide empty" switch.
function hideEmptyToggle(onToggle            )              {
  const lbl = el('label', {
    class: 'desc',
    style: { margin: '0', display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer' },
    title: 'Hide branches reading zero, such as outlets that are off. Nodes with no data stay.',
  });
  const cb      = el('input', { type: 'checkbox' });
  cb.checked = hideEmpty;
  cb.onchange = () => { setHideEmpty(cb.checked); onToggle(); };
  lbl.append(cb, document.createTextNode('Hide empty'));
  return lbl;
}

// ── node-templates.ts ───────────────────────────────────────────
// Ready-made device templates, and the two panels that import them (MQTT Import, and the Nodes page).

// Ready-made device templates (EG4 inverters, meters, …), fetched once and cached.
let nodeTemplatesCache               = null;
async function loadNodeTemplates()                 {
  if (nodeTemplatesCache) return nodeTemplatesCache;
  const r = await api('/api/node-templates');
  nodeTemplatesCache = (r.body?.ok && r.body.templates) ? r.body.templates : [];
  return nodeTemplatesCache;
}

// Instantiate a template into the live config: its Modbus connection (if any) and its pre-wired nodes.
function instantiateTemplate(tpl     , prefix        , host        , unitId        , flow     )           {
  const nodes = ensure(flow, 'Nodes', []);
  const links = ensure(flow, 'Links', []);
  let connId                    ;
  if (tpl.transport === 'modbus' && tpl.modbus) {
    const conns = ensure(ensure(state.data, 'Modbus', {}), 'Connections', []);
    connId = prefix;
    conns.push({ Id: connId, Name: tpl.name, Host: host || '', Port: tpl.modbus.port, UnitId: unitId,
      PollIntervalSeconds: tpl.modbus.pollIntervalSeconds, Framing: tpl.modbus.framing || 'tcp', Enabled: true });
  }
  const idOf = (key        ) => prefix + '-' + key;
  const added           = [];
  (tpl.nodes || []).forEach((tn     ) => {
    const node      = { Id: idOf(tn.key), Label: tn.label, Kind: tn.kind, Sources: (tn.sources || []).map((s     ) => {
      const src      = { Type: tpl.transport, Metric: s.metric };
      if (s.unit) src.Unit = s.unit;
      if (s.scale != null && s.scale !== 1) src.Scale = s.scale;
      if (tpl.transport === 'modbus') {
        src.Connection = connId; src.Register = s.register; src.RegisterType = s.registerType;
        src.DataType = s.dataType; src.WordOrder = s.wordOrder;
      } else { if (s.topic) src.Topic = s.topic; if (s.jsonField) src.JsonField = s.jsonField; }
      return src;
    }) };
    nodes.push(node); added.push(node.Id);
    if (tn.feedsKey) links.push({ From: idOf(tn.key), To: idOf(tn.feedsKey) });
  });
  return added;
}

function renderImportPanel(flow     , existingIds             , rerender            )              {
  const panel = el('div', { class: 'tpl-import' });
  panel.appendChild(el('div', { class: 'desc', text: 'Fill in the nodes and registers of a known device. The addresses come from the community, so check them against your firmware.' }));
  const row = el('div', { class: 'ld-toolbar' });
  const sel = el('select', { style: { width: 'auto' } })                     ;
  const prefixIn = el('input', { type: 'text', placeholder: 'ID prefix (e.g. eg4)' })                    ;
  const hostIn = el('input', { type: 'text', placeholder: 'Modbus host / IP' })                    ;
  const unitIn = el('input', { type: 'number', placeholder: 'unit', style: { width: '70px' } })                    ;
  const importBtn = btn('Import', 'primary');
  const note = el('div', { class: 'desc' });
  row.append(sel, prefixIn, hostIn, unitIn, importBtn);
  panel.append(row, note);

  loadNodeTemplates().then(tpls => {
    if (!tpls.length) { note.textContent = 'No device templates available.'; return; }
    tpls.forEach((t     ) => sel.appendChild(el('option', { value: t.id, text: t.vendor + ' · ' + t.name })));
    const showMeta = () => {
      const t = tpls.find((x     ) => x.id === sel.value);
      if (!t) return;
      prefixIn.value = t.id; hostIn.style.display = t.transport === 'modbus' ? '' : 'none';
      unitIn.style.display = t.transport === 'modbus' ? '' : 'none';
      unitIn.value = t.modbus ? String(t.modbus.unitId) : '';
      note.innerHTML = '';
      note.append(el('span', { text: (t.description || '') + ' ' }));
      if (t.sourceUrl) { const a = document.createElement('a'); a.href = t.sourceUrl; a.target = '_blank'; a.textContent = 'Register source ↗'; a.style.color = 'var(--accent)'; note.appendChild(a); }
    };
    sel.onchange = showMeta; showMeta();
    importBtn.onclick = () => {
      const t = tpls.find((x     ) => x.id === sel.value); if (!t) return;
      const prefix = (prefixIn.value || '').trim(); if (!prefix) { toast('An ID prefix is required.', false); return; }
      const clash = (t.nodes || []).map((n     ) => prefix + '-' + n.key).find((id        ) => existingIds.has(id));
      if (clash) { toast(`Node ID '${clash}' already exists — pick a different prefix.`, false); return; }
      const added = instantiateTemplate(t, prefix, hostIn.value.trim(), parseInt(unitIn.value) || 1, flow);
      toast(`Imported ${t.name}: ${added.length} node(s). Set the Modbus host if needed, then Save.`, true);
      rerender();
    };
  });
  return panel;
}

// ── palette.ts ──────────────────────────────────────────────────
// Ctrl+K page switcher.
//
// The nav has grown to five groups and twenty-odd pages, several of them collapsed; finding "HA Energy
// Mapping" meant remembering which group it hides under. This types straight to it. It reads the nav
// rather than keeping its own list, so a new page is reachable the moment it's rendered.

function paletteItems() {
  const out        = [];
  document.querySelectorAll('.nav-group-wrap').forEach((wrap     ) => {
    const group = wrap.querySelector('.nav-group')?.textContent || '';
    wrap.querySelectorAll('a').forEach((a     ) => out.push({ label: a.dataset?.label || a.textContent, group, link: a }));
  });
  // Pages outside any group (the Status landing page).
  const nav      = document.getElementById('nav');
  nav?.querySelectorAll('a').forEach((a     ) => {
    if (!out.some(i => i.link === a)) out.unshift({ label: a.dataset?.label || a.textContent, group: '', link: a });
  });
  return out;
}

function openPalette() {
  const items = paletteItems();
  const input      = el('input', { class: 'sheet-search', type: 'text', placeholder: 'Jump to a page…' });
  const list      = el('div');
  let shown        = items;
  let sel = 0;

  const choose = (i     ) => { closeSheet(); i?.link?.click(); };

  const render = () => {
    const q = (input.value || '').trim().toLowerCase();
    shown = q ? items.filter(i => (i.label + ' ' + i.group).toLowerCase().includes(q)) : items;
    if (sel >= shown.length) sel = Math.max(0, shown.length - 1);
    list.innerHTML = '';
    if (!shown.length) { list.appendChild(el('div', { class: 'cmd-empty', text: 'No page matches “' + input.value + '”.' })); return; }
    shown.forEach((i, idx) => {
      const row = el('div', { class: 'cmd-item', role: 'option', onclick: () => choose(i) },
        el('span', { text: i.label }),
        i.group ? el('span', { class: 'cmd-group', text: i.group }) : null);
      row.setAttribute('aria-selected', String(idx === sel));
      // Hovering moves the highlight, so mouse and keyboard don't disagree about what Enter does.
      row.onmouseenter = () => { sel = idx; paint(); };
      list.appendChild(row);
    });
  };
  const paint = () => [...list.children].forEach((c     , idx        ) => c.setAttribute?.('aria-selected', String(idx === sel)));

  input.oninput = () => { sel = 0; render(); };
  input.onkeydown = (e     ) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, shown.length - 1); paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); paint(); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(shown[sel]); }
    else if (e.key === 'Escape') { e.preventDefault(); closeSheet(); }
  };

  render();
  openSheet({ search: input, body: list });
  input.focus?.();
}

function initPalette() {
  const opener      = document.getElementById('cmd-open');
  if (opener) opener.onclick = () => openPalette();
  window.addEventListener('keydown', (e     ) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); sheetIsOpen() ? closeSheet() : openPalette(); }
  });
}

// ── stack-tables.ts ─────────────────────────────────────────────
/// On a phone, a table wider than the screen stacks: each row becomes a card, each cell headed by its column.
///
/// Decided by measurement, not per page: a table that fits stays a table, so a short numeric one keeps its
/// columns to compare down, and only the ones that would scroll sideways change shape. A table that must keep
/// its columns opts out with `ld-nostack`. Every page renders its own tables, often on each live update, so
/// one observer heads the cells wherever they are drawn.
const PHONE = '(max-width: 560px)';

const headings = (table                  )           => {
  const row = table.tHead?.rows[table.tHead.rows.length - 1];
  const out           = [];
  if (!row) return out;
  for (const th of Array.from(row.cells)) {
    const text = (th.textContent || '').trim();
    for (let i = 0; i < (th.colSpan || 1); i++) out.push(text);
  }
  return out;
};

const label = (table                  ) => {
  const names = headings(table);
  if (!names.length) return;
  for (const body of Array.from(table.tBodies)) for (const tr of Array.from(body.rows)) {
    let col = 0;
    for (const td of Array.from(tr.cells)) {
      // A cell the page headed itself keeps its own words.
      if (!td.dataset.label && names[col]) td.dataset.label = names[col];
      // A card has no column to keep aligned, so a cell saying only "nothing here" is left out of it.
      td.classList.toggle('ld-blank', !td.querySelector('input, select, button, textarea, svg, img') && /^[\s—–-]*$/.test(td.textContent || ''));
      col += td.colSpan || 1;
    }
  }
};

const settle = (phone         ) => {
  document.querySelectorAll                  ('table.ld:not(.ld-nostack)').forEach(table => {
    const auto = table.classList.contains('ld-auto-stack');
    if (!phone) { if (auto) table.classList.remove('ld-stack', 'ld-auto-stack'); return; }
    if (table.classList.contains('ld-stack')) { label(table); return; }
    // Hidden (another page, a closed panel): measured when it is shown.
    if (!table.offsetParent) return;
    const room = (table.parentElement?.clientWidth || 0);
    if (room && table.scrollWidth > room + 2) {
      table.classList.add('ld-stack', 'ld-auto-stack');
      label(table);
    }
  });
};

function initStackTables() {
  const mq = typeof window !== 'undefined' ? window.matchMedia?.(PHONE) : null;
  if (!mq || typeof MutationObserver === 'undefined') return;
  let queued = false;
  const run = () => { queued = false; settle(mq.matches); };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(run); } };
  new MutationObserver(queue).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'open'] });
  mq.addEventListener?.('change', queue);
  queue();
}

// ── phone-nav.ts ────────────────────────────────────────────────
/// Navigation on a phone: a tab bar along the bottom for the pages read most, and a drawer that opens on the
/// group holding the page being read rather than on forty links.

const NARROW = '(max-width: 860px)';
const TABS                     = [['Overview', '⌂'], ['Energy', '⚡'], ['Flow', '⇄'], ['PDU Data', '∿']];

const narrow = () => { try { return !!window.matchMedia?.(NARROW).matches; } catch { return false; } };
const link = (label        )      => document.querySelector(`#nav a[data-label="${label}"]`);

/// Opens the drawer with only the active page's group expanded; the others stay a tap away.
function openNav() {
  if (narrow()) {
    const active = document.querySelector('#nav a.active');
    document.querySelectorAll('#nav .nav-group-wrap').forEach((g     ) => g.classList.toggle('collapsed', !(active && g.contains(active))));
  }
  document.body.classList.add('nav-open');
  (document.querySelector('#nav a.active')       )?.scrollIntoView?.({ block: 'center' });
}

function initPhoneNav(toggle            ) {
  if (typeof document === 'undefined' || !document.body) return;
  const bar = el('div', { class: 'tabbar', role: 'navigation', 'aria-label': 'Main pages' });
  const tabs = TABS.map(([label, icon]) => {
    const b = el('button', { class: 'tab', type: 'button' }, el('span', { class: 'tab-icon', text: icon, 'aria-hidden': 'true' }), el('span', { class: 'tab-label', text: label }));
    b.onclick = () => { document.body.classList.remove('nav-open'); link(label)?.click(); };
    return { label, b };
  });
  const more = el('button', { class: 'tab', type: 'button' }, el('span', { class: 'tab-icon', text: '☰', 'aria-hidden': 'true' }), el('span', { class: 'tab-label', text: 'More' }));
  more.onclick = toggle;
  tabs.forEach(t => bar.appendChild(t.b));
  bar.appendChild(more);
  document.body.appendChild(bar);
  const sync = () => {
    const open = document.body.classList.contains('nav-open');
    let any = false;
    tabs.forEach(t => {
      const a = link(t.label);
      t.b.hidden = !a;
      const on = !open && !!a?.classList.contains('active');
      any = any || on;
      t.b.classList.toggle('is-active', on);
      t.b.setAttribute('aria-current', on ? 'page' : 'false');
    });
    // "More" is the tab lit for every page the bar does not name, and while the drawer is open.
    more.classList.toggle('is-active', open || (!any && !!document.querySelector('#nav a.active')));
  };
  window.addEventListener('rpdu:activate', sync);
  if (typeof MutationObserver !== 'undefined') new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  sync();
}

// ── overrides.ts ────────────────────────────────────────────────
// Overrides editor (driven by live PDU data) + the config export/prune helpers.

function ovGet(path          ) { let o = state.data.Overrides; for (const p of path) { if (o == null) return undefined; o = o[p]; } return o; }
function ovSet(path          , val     ) {
  let o = state.data.Overrides = state.data.Overrides || {};
  for (let i = 0; i < path.length - 1; i++) { if (o[path[i]] == null) o[path[i]] = {}; o = o[path[i]]; }
  const last = path[path.length - 1];
  if (val === undefined || val === null || val === '') delete o[last]; else o[last] = val;
}

function ovText(label        , path          , placeholder         ) {
  const f = document.createElement('label'); f.className = 'ov-field';
  const s = document.createElement('span'); s.textContent = label; f.appendChild(s);
  const inp = document.createElement('input'); inp.type = 'text';
  const v = ovGet(path); if (v != null) inp.value = v;
  if (placeholder) inp.placeholder = placeholder;
  inp.onchange = () => ovSet(path, inp.value.trim());
  f.appendChild(inp); return f;
}
function ovEnabled(path          ) {
  const f = document.createElement('label'); f.className = 'ov-field ov-check';
  const inp = document.createElement('input'); inp.type = 'checkbox'; inp.checked = ovGet(path) !== false;
  // Checked == default (true) -> drop the key; unchecked -> persist Enabled:false.
  inp.onchange = () => ovSet(path, inp.checked ? undefined : false);
  const s = document.createElement('span'); s.textContent = 'Enabled';
  f.appendChild(inp); f.appendChild(s); return f;
}
// ph: { name, id } placeholders showing the current (default) values.
// makeModel: also render Manufacturer/Model overrides (devices/outlets/groups, not measurements).
function overrideFields(objPath          , ph     , makeModel          ) {
  ph = ph || {};
  const wrap = document.createElement('div'); wrap.className = 'ov-fields';
  wrap.appendChild(ovText('Name (display)', [...objPath, 'Name'], ph.name));
  wrap.appendChild(ovText('ID (object_id)', [...objPath, 'ID'], ph.id));
  if (makeModel) {
    // Keep Make + Model together on one line.
    const pair = document.createElement('div'); pair.className = 'ov-pair';
    pair.appendChild(ovText('Make (manufacturer)', [...objPath, 'Make'], 'e.g. Dell'));
    pair.appendChild(ovText('Model', [...objPath, 'Model'], 'e.g. PowerEdge R730xd'));
    wrap.appendChild(pair);
  }
  wrap.appendChild(ovEnabled([...objPath, 'Enabled']));
  if (makeModel) {
    const note = document.createElement('div'); note.className = 'ov-note';
    note.textContent = 'Make/Model: leave blank to use the PDU’s value (or the Remap Model/Manufacturer result, if those toggles are enabled).';
    wrap.appendChild(note);
  }
  return wrap;
}
// A muted line of "label value" context bits; empty values are skipped.
function ovContext(parts       ) {
  const span = document.createElement('span'); span.className = 'ov-sub';
  span.textContent = parts.filter(p => p[1]).map(p => (p[0] ? p[0] + ' ' : '') + p[1]).join('   ·   ');
  return span;
}
function overrideCard(title        , contextParts       , objPath          , ph     , makeModel          ) {
  const card = document.createElement('div'); card.className = 'ov-card';
  const head = document.createElement('div'); head.className = 'ov-head';
  const t = document.createElement('div'); t.className = 'ov-title'; t.textContent = title; head.appendChild(t);
  if (contextParts && contextParts.some(p => p[1])) head.appendChild(ovContext(contextParts));
  card.appendChild(head);
  card.appendChild(overrideFields(objPath, ph, makeModel));
  return card;
}
function groupHeader(title        , sub               ) {
  const w = document.createElement('div'); w.className = 'ov-group';
  const h = document.createElement('h3'); h.textContent = title; w.appendChild(h);
  if (sub) { const d = document.createElement('div'); d.className = 'desc'; d.textContent = sub; w.appendChild(d); }
  return w;
}
function outletRow(deviceKey        , o     ) {
  const row = document.createElement('div'); row.className = 'ov-outlet';
  const lab = document.createElement('div'); lab.className = 'ov-outlet-label';
  const strong = document.createElement('strong'); strong.textContent = 'Outlet ' + o.index; lab.appendChild(strong);
  const friendly = o.label || o.name;
  if (friendly) { const s = document.createElement('span'); s.textContent = ' — ' + friendly; lab.appendChild(s); }
  row.appendChild(lab);
  if (o.name || o.displayName) row.appendChild(ovContext([['PDU name:', o.name], ['discovered as:', o.displayName]]));
  row.appendChild(overrideFields(['Devices', deviceKey, 'Outlets', String(o.index)], { name: o.displayName, id: o.objectId }, true));
  return row;
}
function deviceCard(dev     ) {
  const card = document.createElement('div'); card.className = 'ov-card';
  const head = document.createElement('div'); head.className = 'ov-head';
  const friendly = dev.label || dev.name || dev.key;
  const t = document.createElement('div'); t.className = 'ov-title'; t.textContent = 'Device: ' + friendly; head.appendChild(t);
  head.appendChild(ovContext([['key', dev.key], ['PDU name:', dev.name], ['discovered as:', dev.displayName]]));
  card.appendChild(head);
  card.appendChild(overrideFields(['Devices', dev.key], { name: dev.displayName, id: dev.objectId }, true));

  // Merge live outlets with any override-only outlet keys (e.g. disabled ones not in live data).
  const live = dev.outlets || [];
  const ovOutlets = ovGet(['Devices', dev.key, 'Outlets']) || {};
  const merged = [...live];
  Object.keys(ovOutlets).forEach(idx => { if (!live.some((o     ) => String(o.index) === String(idx))) merged.push({ index: Number(idx), displayName: '(not currently discovered)' }); });
  if (merged.length) {
    const ol = document.createElement('div'); ol.className = 'ov-outlets';
    merged.sort((a     , b     ) => a.index - b.index).forEach((o     ) => ol.appendChild(outletRow(dev.key, o)));
    card.appendChild(ol);
  }
  return card;
}

async function renderOverrides(container     ) {
  container.dataset.loaded = '1';
  container.innerHTML = '<div class="desc">Loading live PDU data…</div>';
  const r = await api('/api/live');
  ensure(state.data, 'Overrides', {}); ensure(state.data.Overrides, 'Devices', {}); ensure(state.data.Overrides, 'Measurements', {});
  container.innerHTML = '';
  if (!r.body.ok) {
    const w = document.createElement('div'); w.className = 'desc'; w.style.color = 'var(--bad)';
    w.textContent = (r.body.message || 'Could not load live data.') + ' Showing existing overrides only.';
    container.appendChild(w);
  }
  const lv = r.body.ok ? r.body : { devices: [], measurements: [], groups: [] };
  const ov = state.data.Overrides;

  container.appendChild(overrideCard('Bridge (rPDU2MQTT)', [['', 'the top-level bridge device']], ['PDU'], {}, true));

  container.appendChild(groupHeader('Devices', 'Each discovered device and its outlets. Leave a field blank to keep the value shown in the placeholder.'));
  const liveKeys = new Set();
  lv.devices.forEach((d     ) => { liveKeys.add(d.key); container.appendChild(deviceCard(d)); });
  Object.keys(ov.Devices || {}).filter(k => !liveKeys.has(k)).forEach(k => container.appendChild(deviceCard({ key: k, displayName: '(not currently discovered)', outlets: [] })));

  container.appendChild(groupHeader('Measurements', 'Applied to every measurement of this type, across all outlets.'));
  const units      = {}; (lv.measurements || []).forEach((m     ) => { units[m.type] = m.units; });
  const types = [...new Set([...(lv.measurements || []).map((m     ) => m.type), ...Object.keys(ov.Measurements || {})])];
  types.forEach(tp => container.appendChild(overrideCard('measurement: ' + tp, [['units:', units[tp]]], ['Measurements', tp], {})));

  if (lv.groups && lv.groups.length) {
    container.appendChild(groupHeader('OneView Groups', null));
    lv.groups.forEach((g     ) => container.appendChild(overrideCard('Group: ' + (g.label || g.name || g.key), [['key', g.key], ['discovered as:', g.displayName]], ['OneviewGroups', 'Overrides', g.key], { name: g.displayName }, true)));
  }
}

// Show the generated paths produced by the current (unsaved) overrides, computed server-side
// against the real processing pipeline so it matches what would actually be published.
async function previewOverridePaths(box     ) {
  box.innerHTML = '<div class="desc">Computing paths with your unsaved edits…</div>';
  const r = await fetch('/api/paths/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(exportData()) })
    .then(async res => ({ ok: res.ok, body: await res.json().catch(() => ({}       )) }));
  box.innerHTML = '';
  if (!r.body.ok) { box.innerHTML = '<div class="desc" style="color:var(--bad)">' + (r.body.message || 'Could not compute paths.') + '</div>'; return; }
  const note = document.createElement('div'); note.className = 'desc';
  note.innerHTML = 'Paths with unsaved overrides applied. Note: overrides change the <b>HA name/object_id</b> and <b>Prometheus device/source labels</b>; the <b>MQTT topic</b> and <b>EmonCMS key</b> derive from the PDU’s raw keys and are not affected.';
  box.appendChild(note);
  box.appendChild(pathsTable(r.body.rows || [], !!r.body.prometheusEnabled, !!r.body.emonEnabled));
}

// Strip empty override objects so untouched entries don't pollute the saved config.
function exportData() {
  const clone = JSON.parse(JSON.stringify(state.data));
  if (clone.Overrides) pruneEmpty(clone.Overrides);
  return clone;
}
function pruneEmpty(o     )      {
  if (o && typeof o === 'object' && !Array.isArray(o)) {
    for (const k of Object.keys(o)) {
      const v = pruneEmpty(o[k]);
      if (v === undefined) delete o[k];
    }
    if (Object.keys(o).length === 0) return undefined;
  }
  return o;
}

// ── circuit-finder.ts ───────────────────────────────────────────
// Which circuit is this load on? Switch the load itself on and off, and watch which channel steps with it.
// The maths only (#471, #494): the readings between taps become states, each toggle is a step per channel,
// and a step counts when it clears that channel's own noise.

/// One reading of every channel, on the server's clock (ms).

/// A tap: from this moment (server clock, ms) the load is in this state.

/// One state of the load: what each channel read while it lasted — the median, how many readings, and how
/// much they wandered (a robust standard deviation; null with fewer than three readings).

/// A channel, scored on how it moved with the load.

/// The smallest step ever called a change, in watts, whatever a channel's noise.
const NOISE_FLOOR = 5;

/// How many noise widths a step must clear. Three keeps a channel's own wander from passing as a load.
const CLEAR_BY = 3;

const median = (xs          ) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/// Scaled median absolute deviation: a standard deviation that a single odd reading does not drag about.
const robustSpread = (xs          ) => {
  if (xs.length < 3) return null;
  const m = median(xs);
  return 1.4826 * median(xs.map(x => Math.abs(x - m)));
};

/// The states the taps mark out. A state's first poll after its tap may still be the old state (the PDU had
/// not read the switch yet), and its last seconds may already be the next one (switched, not yet tapped), so
/// both ends are left out — unless that leaves nothing, when the whole stretch is used and the median copes.
function levelsFrom(samples          , taps       , opts                                                    )          {
  return taps.map((tap, i) => {
    const open = i + 1 >= taps.length;
    const end = open ? opts.now : taps[i + 1].t;
    // The state still open runs up to now, inclusive; a closed one stops short of the tap that ended it.
    const before = (t        , margin        ) => open ? t <= end : t < end - margin;
    const inner = samples.filter(s => s.t >= tap.t + opts.settleMs && before(s.t, opts.guardMs));
    const used = inner.length ? inner : samples.filter(s => s.t >= tap.t && before(s.t, 0));
    const per                           = {};
    used.forEach(s => Object.entries(s.v).forEach(([k, v]) => { if (Number.isFinite(v)) (per[k] ||= []).push(v); }));
    const level        = { on: tap.on, from: tap.t, to: end, mean: {}, n: {}, spread: {} };
    Object.entries(per).forEach(([k, xs]) => { level.mean[k] = median(xs); level.n[k] = xs.length; level.spread[k] = robustSpread(xs); });
    return level;
  });
}

/// A channel's noise: the typical spread of its readings within a state, over the states that had enough.
function noiseOf(levels         , node        )                {
  const spreads = levels.map(l => l.spread[node]).filter((x)              => x != null);
  return spreads.length ? median(spreads) : null;
}

/// A load's own draw bounds the step to expect; without it, anything that clears the noise counts.
const expected = (watts                ) => watts && watts > 0 ? { least: 0.4 * watts, most: 2.5 * watts } : { least: 0, most: Infinity };

/// The smallest step that clears this channel's noise between two states of these sizes.
const threshold = (noise               , n1        , n2        ) =>
  Math.max(NOISE_FLOOR, noise == null ? 0 : CLEAR_BY * noise * Math.sqrt(1 / Math.max(1, n1) + 1 / Math.max(1, n2)));

/// Two channels stepping by roughly the same amount are the two legs of one 240 V breaker.
const paired = (a           , b           ) => Math.abs(a.step - b.step) <= 0.3 * Math.max(a.step, b.step);

/// How far ahead the leader has to be to be called: its score against the next one's.
const STANDS_OUT = 2;

function analyse(levels         , opts                                                                                                  = {})          {
  const labels = opts.labels || {};
  const offered = opts.offered || (() => true);
  const { least, most } = expected(opts.watts);
  const toggles = Math.max(0, levels.length - 1);
  const nodes = new Set        ();
  levels.forEach(l => Object.keys(l.mean).forEach(k => { if (offered(k)) nodes.add(k); }));

  const all              = [];
  nodes.forEach(node => {
    const noise = noiseOf(levels, node);
    const steps           = [], widths           = [];
    let matched = 0, score = 0;
    for (let i = 1; i < levels.length; i++) {
      const before = levels[i - 1].mean[node], after = levels[i].mean[node];
      if (before == null || after == null) continue;
      // On should raise a channel and off should lower it; a change the other way is not this load.
      const step = (levels[i].on ? 1 : -1) * (after - before);
      const need = threshold(noise, levels[i - 1].n[node], levels[i].n[node]);
      // In noise widths: CLEAR_BY is the line between a step and a wobble.
      const width = CLEAR_BY * step / need;
      const plausible = step >= least && step <= most;
      steps.push(step);
      widths.push(width);
      if (width >= CLEAR_BY && plausible) matched++;
      // Capped, so one huge toggle cannot outvote several; a step of the wrong size for a known draw counts
      // for nothing either way.
      score += plausible ? Math.max(-10, Math.min(20, width)) : Math.min(0, width);
    }
    if (!steps.length) return;
    all.push({ node, label: labels[node] || node, matched, step: median(steps), noise, missed: steps.length - matched,
      score, clarity: median(widths) });
  });

  const candidates = all.filter(c => c.score > 0).sort((a, b) => b.score - a.score || b.step - a.step);
  const [first, second, third] = candidates;
  // Ahead: it followed more toggles than the next channel, or as many and scored well above it. Channels
  // that followed the same toggles by the same amount — the panel shifting together — are never ahead.
  const aheadOf = (c           , next            ) => !next || next.score <= 0 || c.matched > next.matched
    || c.score >= STANDS_OUT * next.score;
  // Clear of the noise on half the toggles or more, and well ahead of everything else. A load need not show on every
  // toggle — a slow poll or a load that cycles misses one — but it has to be the one that moves.
  // Half the toggles: a load that fails to switch once misses two — the switch, and the one back.
  const strong = (c            ) => !!c && c.matched >= Math.max(1, Math.ceil(toggles / 2));
  const legs = strong(first) && strong(second) && paired(first, second) && aheadOf(second, third);
  const found = legs ? [first, second] : strong(first) && aheadOf(first, second) ? [first] : [];
  // One toggle followed is a lead, not an answer: it takes two to tell a load from something that moved.
  const done = toggles >= 2 && found.length > 0 && found.every(c => c.matched >= 2);
  const why = toggles && !found.length ? whyNothing(candidates, all, levels, opts.watts) : null;
  return { toggles, candidates, found, done, why, verdict: verdictOf(toggles, candidates, found, done, legs, why) };
}

const watts = (w        ) => `${Math.round(w).toLocaleString('en-US')} W`;

/// Nothing stands out: say whether that is because everything moved a little together, or nothing moved, and
/// what a load would have to draw to be seen on these channels.
function whyNothing(candidates             , all             , levels         , load                )         {
  const parts           = [];
  const top = candidates.slice(0, 6);
  // Several channels stepping by about the same small amount is the whole panel shifting, not one load.
  const together = top.length >= 3 && top.every(c => Math.abs(c.step - top[0].step) <= Math.max(5, 0.3 * Math.abs(top[0].step)));
  if (together) parts.push(`${top.length} channels moved about ${watts(top[0].step)} together — a shift across the panel, not one load.`);
  else if (candidates[0]) parts.push(`Largest: ${candidates[0].label} ${candidates[0].step >= 0 ? '+' : ''}${watts(candidates[0].step)}`
    + (candidates[0].noise != null ? `, against ±${watts(candidates[0].noise)} of noise.` : '.'));
  else parts.push('No channel moved the way the load did.');
  const noises = all.map(c => c.noise).filter((x)              => x != null).sort((a, b) => a - b);
  if (noises.length) {
    const held = median(levels.map(l => Math.max(1, ...Object.values(l.n))));
    const needs = threshold(noises[Math.floor(noises.length / 2)], held, held);
    parts.push(`A load has to draw about ${watts(needs)} to be seen on these channels`
      + (load && load < needs ? ` — ${watts(load)} is below that.` : '.'));
  }
  if (levels.some(l => Math.max(0, ...Object.values(l.n)) < 2)) parts.push('Hold each state for two readings or more.');
  return parts.join(' ');
}

function verdictOf(toggles        , candidates             , found             , done         , legs         , why               )         {
  if (!toggles) return 'Now switch the load ON, then tap. There is nothing to compare against yet.';
  const lead = found[0];
  if (legs) return `${done ? '' : 'Leading: '}both legs of a 240 V breaker — ${found[0].label} and ${found[1].label}, stepping ${watts(found[0].step)} each.`
    + (done ? '' : ' Toggle again to confirm.');
  if (lead && done) return `${lead.label} — stepping ${watts(lead.step)} with the load, followed ${lead.matched} of ${toggles} toggles, well ahead of any other channel.`;
  if (lead) return `Leading: ${lead.label}, ${lead.step >= 0 ? '+' : ''}${watts(lead.step)}. Toggle again to confirm.`;
  return `No channel stands out yet. ${why || ''}`.trim();
}

// ── circuit-session.ts ──────────────────────────────────────────
// A Circuit Finder session (#494): the taps someone makes, and the readings the server recorded around them.
//
// The server records every channel while a session is open (/api/circuit-finder/samples), so a tap is only
// a timestamp and there is nothing to wait for between taps. The page fetches what it has not seen every few
// seconds; a phone that locks its screen misses nothing, since the readings were taken on the server.

function circuitSession(opts                                                                    ) {
  const url = opts.url || (() => '/api/circuit-finder/samples');
  let samples           = [];
  /// Taps on this device's clock; placed on the server's by `offset` when the states are worked out.
  let taps                                = [];
  let offset = 0;
  let pollSeconds = 5;
  let keepMinutes = 30;
  let lastT = 0;
  let timer      = null;
  let failed                = null;
  const labels                         = {};
  const kinds                         = {};

  const fetchNew = async () => {
    const sent = Date.now();
    let r     ;
    try { r = await api(`${url()}${url().includes('?') ? '&' : '?'}since=${lastT}`); }
    catch (e     ) { failed = String(e?.message || e); opts.onChange(); return; }
    const body = r?.body;
    if (!body?.ok) { failed = body?.message || 'The readings could not be fetched.'; opts.onChange(); return; }
    failed = null;
    // The server's clock against this one, taken at the middle of the round trip.
    offset = Number(body.now) - (sent + Date.now()) / 2;
    pollSeconds = Number(body.pollSeconds) > 0 ? Number(body.pollSeconds) : pollSeconds;
    keepMinutes = Number(body.keepMinutes) > 0 ? Number(body.keepMinutes) : keepMinutes;
    (body.channels || []).forEach((c     ) => { labels[c.id] = c.label || c.id; kinds[c.id] = c.kind || 'node'; });
    (body.samples || []).forEach((s     ) => { if (s.t > lastT) { samples.push({ t: s.t, v: s.v || {} }); lastT = s.t; } });
    // Nothing older than the server keeps is any use.
    const cutoff = Number(body.now) - keepMinutes * 60_000;
    if (samples.length && samples[0].t < cutoff) samples = samples.filter(s => s.t >= cutoff);
    opts.onChange();
  };

  /// Keep the server recording, and keep up with what it records.
  const start = () => {
    if (timer) return;
    fetchNew();
    timer = setInterval(() => { if (!opts.alive()) { stop(); return; } fetchNew(); }, 2000);
  };
  const stop = () => { if (timer) clearInterval(timer); timer = null; };

  const serverNow = () => Date.now() + offset;
  const tapsOnServer = ()        => taps.map(t => ({ t: t.at + offset, on: t.on }));
  /// A tap names the state the load is now in: off first, then alternating.
  const tap = () => { taps.push({ at: Date.now(), on: taps.length ? !taps[taps.length - 1].on : false }); fetchNew(); };
  const undo = () => { taps.pop(); opts.onChange(); };
  const reset = () => { taps = []; opts.onChange(); };

  const levels = ()          => levelsFrom(samples, tapsOnServer(), {
    now: serverNow(),
    // The first poll after a tap can still be the old state; the last seconds before the next tap can
    // already be the new one (switched, not yet tapped).
    settleMs: pollSeconds * 1000,
    guardMs: 3000,
  });

  /// The state open now: which it is, how long it has been held, and how many readings it has.
  const current = () => {
    if (!taps.length) return null;
    const last = tapsOnServer()[taps.length - 1];
    const readings = samples.filter(s => s.t >= last.t + pollSeconds * 1000).length
      || samples.filter(s => s.t >= last.t).length;
    return { on: last.on, heldMs: Math.max(0, serverNow() - last.t), readings };
  };

  /// One channel's readings over the session (from a little before the first tap), and the taps, both on
  /// the server's clock, for a row's chart.
  const series = (node        ) => {
    const t = tapsOnServer();
    const from = t.length ? t[0].t - 20_000 : serverNow() - 60_000;
    return {
      from, to: serverNow(), taps: t,
      points: samples.filter(s => s.t >= from && s.v[node] != null).map(s => ({ t: s.t, v: s.v[node] })),
    };
  };

  /// Readings per state, for the strip of states under the button.
  const perState = () => levels().map(l => ({ on: l.on, readings: Math.max(0, ...Object.values(l.n)) }));

  return {
    start, stop, tap, undo, reset, levels, current, perState, series, labels, kinds,
    get taps() { return taps.length; },
    get pollSeconds() { return pollSeconds; },
    get failed() { return failed; },
  };
}

// ── search-select.ts ────────────────────────────────────────────
// A picker with a search box at the top of its list, for choices too many to scroll: circuits, meters, nodes.

/// A button showing the current choice; opening it shows a search box and the choices matching what is typed.
function searchSelect(choices          , value        , onPick                     , opts                                           = {})      {
  const wrap = el('div', { class: 'ss' });
  const current = () => choices.find(c => c.value === value) || choices[0];
  const face = el('button', { class: 'ss-btn', type: 'button', title: opts.title || '' },
    el('span', { class: 'ss-face', text: current()?.label || '' }), el('span', { class: 'ss-caret', text: '▾' }));
  face.setAttribute('aria-haspopup', 'listbox');
  face.setAttribute('aria-expanded', 'false');
  wrap.appendChild(face);

  let pop      = null;
  let active = 0;
  let shown           = [];
  const outside = (e     ) => { if (pop && !wrap.contains(e.target)) close(); };
  const close = () => {
    if (!pop) return;
    pop.remove(); pop = null;
    face.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
  };
  const pick = (c        ) => { value = c.value; face.children[0].textContent = c.label; close(); onPick(c.value); };

  const open = () => {
    if (pop) { close(); return; }
    const search = el('input', { type: 'search', class: 'ss-search', placeholder: opts.placeholder || 'Search…' })                    ;
    search.setAttribute('aria-label', opts.placeholder || 'Search');
    const list = el('div', { class: 'ss-list', role: 'listbox' });
    const draw = () => {
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
      shown = choices.filter(c => words.every(w => `${c.label} ${c.hint || ''} ${c.value} ${c.group || ''}`.toLowerCase().includes(w)));
      active = Math.max(0, Math.min(active, shown.length - 1));
      list.innerHTML = '';
      let group                    ;
      shown.forEach((c, i) => {
        if (c.group && c.group !== group) { group = c.group; list.appendChild(el('div', { class: 'ss-group', text: c.group })); }
        const b = el('button', { class: 'ss-opt' + (c.value === value ? ' is-current' : '') + (i === active ? ' is-active' : ''), type: 'button' },
          el('span', { class: 'ss-label', text: c.label }), ...(c.hint ? [el('span', { class: 'ss-hint', text: c.hint })] : []));
        b.setAttribute('role', 'option');
        b.setAttribute('aria-selected', String(c.value === value));
        b.onclick = () => pick(c);
        list.appendChild(b);
      });
      if (!shown.length) list.appendChild(el('div', { class: 'ss-none', text: 'Nothing matches.' }));
    };
    search.oninput = () => { active = 0; draw(); };
    search.onkeydown = (e     ) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(shown.length - 1, active + 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (shown[active]) pick(shown[active]); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation?.(); close(); face.focus?.(); }
    };
    active = Math.max(0, choices.findIndex(c => c.value === value));
    pop = el('div', { class: 'ss-pop' }, search, list);
    wrap.appendChild(pop);
    face.setAttribute('aria-expanded', 'true');
    draw();
    document.addEventListener('pointerdown', outside, true);
    setTimeout(() => search.focus?.(), 0);
  };
  face.onclick = () => open();
  return wrap;
}

// ── location-options.ts ─────────────────────────────────────────
// The circuits in the configuration, as picker options — for anything that says which circuit a node is on (#465).

/// Every breaker in use in every panel as ["panel/number", label]; an unused slot is not a circuit anything is on.
function circuitChoices()                     {
  const panels        = state.data?.EnergyFlow?.Panels || [];
  return panels.flatMap(p => (p.Breakers || []).filter((b     ) => b.State !== 'unused').map((b     ) =>
    [`${p.Id}/${b.Number}`, `${p.Name || p.Id} · ${b.Number}${b.Description ? ' — ' + b.Description : ''}`]                    ));
}

/// A select over some choices with a blank first option, keeping a current value that is not among them.
function choiceSelect(choices                    , value        , blank        )                    {
  const sel = el('select', {})                     ;
  sel.appendChild(el('option', { value: '', text: blank }));
  choices.forEach(([v, t]) => sel.appendChild(el('option', { value: v, text: t })));
  if (value && !choices.some(([v]) => v === value)) sel.appendChild(el('option', { value, text: `${value} (not found)` }));
  sel.value = value || '';
  return sel;
}

// ── entity-extensions.ts ────────────────────────────────────────
// Settings plugins keep on core entities they do not define — a node, a panel, a breaker — rendered from each
// plugin's settings class, as a plugin's own section is. Stored in the entity's Ext, keyed by plugin id.

/// The plugin sections declared for one kind of entity, read off its extension point in the schema.
function extensionsFor(kind        )        {
  const walk = (nodes                   )               => {
    for (const n of nodes || []) {
      if (n.extensionOf === kind) return n.extensions || [];
      const hit = walk(n.properties) ?? (n.valueSchema ? walk([n.valueSchema]) : null);
      if (hit) return hit;
    }
    return null;
  };
  return walk(state.schema) || [];
}

/// A fieldset per plugin with this entity's settings. The entity only gains an Ext entry once something in it
/// is changed, so opening an editor is never an edit. Returns how many plugins have a section.
function renderExtensions(kind        , entity     , container     , path          , onChange             )         {
  const sections = extensionsFor(kind);
  sections.forEach(sec => {
    const target = entity.Ext?.[sec.key] || {};
    const fs = el('fieldset', { class: 'ext-section' });
    fs.dataset.plugin = sec.key;
    fs.appendChild(el('legend', { text: sec.label }));
    renderObjectBody(sec.properties || [], target, fs, [...path, 'Ext', sec.key]);
    // Runs after the control's own handler, which has already written into target.
    const attach = () => { ensure(entity, 'Ext', {})[sec.key] = target; onChange?.(); refreshDirty(); };
    fs.addEventListener('change', attach);
    fs.addEventListener('click', (e     ) => { if (e.target?.tagName === 'BUTTON') attach(); });
    container.appendChild(fs);
  });
  return sections.length;
}

// ── panel-layout.ts ─────────────────────────────────────────────

/// One position a breaker holds: a slot, and which half of it (null for the whole slot).

/// One row of a drawn cell: a breaker, or the free half of a shared slot.

/// One drawn position: the first slot, how many rows it covers, and its breakers in physical order.

const isLeft = (slot        ) => slot % 2 === 1;
const rowOf = (slot        ) => Math.floor((slot + 1) / 2);

/// A 2-pole with a half holds that half of its slot and the opposite half of slot + 2.
function holds(b         )         {
  const half = b.half || null;
  const out         = [{ slot: b.slot, half }];
  if ((b.poles || 1) === 2) out.push({ slot: b.slot + 2, half: half ? 3 - half : null });
  return out;
}

function collides(a         , b         )          {
  if (a === b) return false;
  return holds(a).some(x => holds(b).some(y => x.slot === y.slot && (x.half == null || y.half == null || x.half === y.half)));
}

const order = (h      ) => h.slot * 2 + (h.half === 2 ? 1 : 0);

/// The cells of one column, top to bottom.
function column                   (slots        , breakers     , left         )                {
  const cells                = [];
  const covered = new Set        ();
  const reaches = (b   ) => (b.poles || 1) === 2 && b.slot + 2 <= slots;
  for (let slot = left ? 1 : 2; slot <= slots; slot += 2) {
    if (covered.has(slot)) continue;
    const own = breakers.filter(b => b.slot === slot);
    const whole = own.some(b => reaches(b) && !b.half);
    let last = whole ? slot + 2 : slot;
    if (!whole) while (breakers.some(b => b.slot === last && reaches(b) && b.half)) last += 2;
    const halves = (whole ? own : breakers.filter(b => b.slot >= slot && b.slot <= last && (b.slot - slot) % 2 === 0))
      .sort((a, b) => order(holds(a)[0]) - order(holds(b)[0]));
    for (let s = slot + 2; s <= last; s += 2) covered.add(s);
    const parts                = halves.map(b => ({ slot: b.slot, half: b.half || null, b }));
    for (let s = slot; s <= last; s += 2) {
      const on = halves.flatMap(holds).filter(h => h.slot === s);
      if (!on.length || on.some(h => h.half == null)) continue;
      [1, 2].filter(h => !on.some(x => x.half === h)).forEach(half => parts.push({ slot: s, half }));
    }
    parts.sort((a, b) => order(a) - order(b));
    cells.push({ slot, span: (last - slot) / 2 + 1, halves, parts });
  }
  return cells;
}

// ── pdf.ts ──────────────────────────────────────────────────────
// A small PDF writer for pages of text and rules (#592): the three standard Helvetica faces, so nothing is
// embedded and nothing is downloaded. Coordinates are points from the top left of the page.

/// Helvetica's advance widths for ' ' to '~', in thousandths of the font size.
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/// The characters WinAnsiEncoding places above Latin-1's control range; the rest of Latin-1 maps to itself.
const WIN_ANSI                         = {
  '€': 0x80, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99,
};

const PDF_FACES                          = { regular: 'F1', bold: 'F2', italic: 'F3' };

/// A character as the byte the page writes, or '?' where the encoding has none.
const winAnsi = (c        ) => {
  const code = c.charCodeAt(0);
  if (code < 0x80 || (code >= 0xa0 && code <= 0xff)) return c;
  return WIN_ANSI[c] ? String.fromCharCode(WIN_ANSI[c]) : '?';
};

/// How wide a run of text is set, in points. Bold is a touch wider than the regular face.
function pdfTextWidth(text        , size        , face          = 'regular') {
  let w = 0;
  for (const c of text) { const code = c.charCodeAt(0); w += code >= 32 && code <= 126 ? HELVETICA[code - 32] : 556; }
  return w * size / 1000 * (face === 'bold' ? 1.08 : 1);
}

/// Text broken into lines no wider than `width`. Nothing is cut: paper has no "read more". Lines break at spaces,
/// or after a comma, slash or underscore, and a run with none of those is split where it has to be.
function pdfWrap(text        , width        , size        , face          = 'regular') {
  const fits = (s        ) => pdfTextWidth(s, size, face) <= width;
  // Each piece remembers whether a space came before it, so a break after a comma rejoins without one.
  const pieces                                = [];
  text.trim().split(/\s+/).filter(Boolean).forEach(word =>
    word.split(/(?<=[,/_])/).forEach((t, i) => pieces.push({ t, gap: i === 0 && pieces.length > 0 })));
  const out           = [];
  let line = '';
  for (const { t, gap } of pieces) {
    const next = line ? line + (gap ? ' ' : '') + t : t;
    if (fits(next)) { line = next; continue; }
    if (line) out.push(line);
    line = t;
    while (!fits(line) && line.length > 1) {
      let cut = line.length - 1;
      while (cut > 1 && !fits(line.slice(0, cut))) cut--;
      out.push(line.slice(0, cut));
      line = line.slice(cut);
    }
  }
  if (line) out.push(line);
  return out;
}

/// A page being drawn. Letter by default.
function pdfPage(width = 612, height = 792) {
  const ops           = [];
  const n = (v        ) => (Math.round(v * 100) / 100).toString();
  const esc = (s        ) => [...s].map(winAnsi).join('').replace(/[\\()]/g, m => '\\' + m);
  return {
    width, height, ops,
    /// Text with its baseline at y; `align` says which end of the text x is.
    text(x        , y        , s        , size        , opt                                                                         = {}) {
      const face = opt.face || 'regular';
      const w = pdfTextWidth(s, size, face);
      const at = opt.align === 'right' ? x - w : opt.align === 'center' ? x - w / 2 : x;
      ops.push(`${n(opt.gray ?? 0)} g BT /${PDF_FACES[face]} ${n(size)} Tf ${n(at)} ${n(height - y)} Td (${esc(s)}) Tj ET`);
    },
    rule(x1        , y1        , x2        , y2        , lineWidth = 0.5, gray = 0.6) {
      ops.push(`${n(gray)} G ${n(lineWidth)} w ${n(x1)} ${n(height - y1)} m ${n(x2)} ${n(height - y2)} l S`);
    },
    fill(x        , y        , w        , h        , gray        ) {
      ops.push(`${n(gray)} g ${n(x)} ${n(height - y - h)} ${n(w)} ${n(h)} re f`);
    },
  };
}

/// The pages as a PDF file.
function pdfDocument(pages           , title        )             {
  const objects           = [];
  const add = (body        ) => { objects.push(body); return objects.length; };
  const catalog = add('');
  const tree = add('');
  const fonts = (['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique']         )
    .map(f => add(`<< /Type /Font /Subtype /Type1 /BaseFont /${f} /Encoding /WinAnsiEncoding >>`));
  // The title is shown by the reader rather than drawn, so it is UTF-16 rather than WinAnsi.
  const utf16 = [...title].map(c => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  const info = add(`<< /Title <FEFF${utf16}> /Producer (rPDU2MQTT) >>`);
  const kids = pages.map(p => {
    const stream = p.ops.join('\n');
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    return add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${p.width} ${p.height}] /Contents ${content} 0 R `
      + `/Resources << /Font << /F1 ${fonts[0]} 0 R /F2 ${fonts[1]} 0 R /F3 ${fonts[2]} 0 R >> >> >>`);
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objects[tree - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

  // Every character is one byte, so string offsets are byte offsets.
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => { const at = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

// ── sections/paths.ts ───────────────────────────────────────────
// Integration Paths section + the shared paths-table builders (also used by the overrides preview).

// A click-to-copy monospace table cell (used by the path tables).
function pathCopyCell(text        ) {
  const td = document.createElement('td');
  if (!text) { td.textContent = '—'; td.style.color = 'var(--muted)'; return td; }
  const code = document.createElement('span'); code.textContent = text;
  code.style.fontFamily = 'ui-monospace,Consolas,monospace'; code.style.fontSize = '12px';
  td.appendChild(copyOnClick(code, text)); return td;
}

// Every cell copies — the device, outlet and measurement names are as worth copying as the paths are
// (they're what you type into an override, a filter or a template).
function copyCell(text        ) {
  const td = document.createElement('td');
  if (!text) { td.textContent = '—'; td.style.color = 'var(--muted)'; return td; }
  const span = document.createElement('span'); span.textContent = text;
  td.appendChild(copyOnClick(span, text)); return td;
}

// Build a paths table (Device / Outlet / Measurement / MQTT [/ Prometheus] [/ EmonCMS]).
function pathsTable(rows       , promOn         , emonOn         ) {
  const t = document.createElement('table'); t.className = 'ld';
  const cols = ['Device', 'Outlet / entity', 'Measurement', 'MQTT topic'];
  if (promOn) cols.push('Prometheus'); if (emonOn) cols.push('EmonCMS');
  const head = document.createElement('tr'); cols.forEach(x => { const th = document.createElement('th'); th.textContent = x; head.appendChild(th); });
  const thead = document.createElement('thead'); thead.appendChild(head); t.appendChild(thead);
  const tb = document.createElement('tbody');
  rows.forEach(r => {
    const tr = document.createElement('tr');
    [r.device, r.source, r.type].forEach(c => tr.appendChild(copyCell(c)));
    tr.appendChild(pathCopyCell(r.mqtt));
    if (promOn) tr.appendChild(pathCopyCell(r.prometheus));
    if (emonOn) tr.appendChild(pathCopyCell(r.emoncms));
    tb.appendChild(tr);
  });
  t.appendChild(tb); return t;
}

// Generated integration paths per measurement (MQTT topic, Prometheus metric, EmonCMS key).
function addPathsSection(nav     , sections     ) {
  const link = navLink(nav, "Paths", "⤳");
  const sec = document.createElement('div'); sec.className = 'section'; sections.appendChild(sec);
  const h = document.createElement('h2'); h.textContent = 'Integration Paths'; sec.appendChild(h);
  const d = document.createElement('div'); d.className = 'desc';
  d.textContent = 'The MQTT topic, Prometheus metric, and EmonCMS key generated for each measurement (reflecting your overrides). Click any value — path, device, outlet or measurement — to copy it.';
  sec.appendChild(d);

  const bar = document.createElement('div'); bar.className = 'ld-toolbar';
  const refresh = btn('Refresh');
  const filter = document.createElement('input'); filter.type = 'text'; filter.placeholder = 'Filter (device / outlet / measurement / path)…';
  const count = document.createElement('span'); count.className = 'ld-count';
  bar.appendChild(refresh); bar.appendChild(filter); bar.appendChild(count); sec.appendChild(bar);
  const tableWrap = document.createElement('div'); sec.appendChild(tableWrap);

  let rows        = [], promOn = false, emonOn = false;
  const draw = () => {
    const f = filter.value.trim().toLowerCase();
    const shown = f ? rows.filter(r => (r.device + ' ' + r.source + ' ' + r.type + ' ' + r.mqtt + ' ' + (r.prometheus || '') + ' ' + (r.emoncms || '')).toLowerCase().includes(f)) : rows;
    tableWrap.innerHTML = ''; tableWrap.appendChild(pathsTable(shown, promOn, emonOn));
  };
  const load = async () => {
    const r = await api('/api/paths');
    if (!r.body.ok) { tableWrap.innerHTML = '<div class="desc" style="color:var(--bad)">' + (r.body.message || 'Could not load paths.') + '</div>'; count.textContent = ''; return; }
    rows = r.body.rows || []; promOn = !!r.body.prometheusEnabled; emonOn = !!r.body.emonEnabled;
    count.textContent = rows.length + ' measurements';
    draw();
  };
  refresh.onclick = load; filter.oninput = draw;
  link.onclick = () => { activate(link, sec); load(); };
}

// ── sections/diagnostics.ts ─────────────────────────────────────
// Status / diagnostics: component health, versions, uptime, restart, and (in Kubernetes) logs + events.

function addDiagnosticsSection(nav     , sections     ) {
  const link = navLink(nav, "Diagnostics", "✚");
  const sec = document.createElement('div'); sec.className = 'section'; sections.appendChild(sec);
  const h = document.createElement('h2'); h.textContent = 'Diagnostics'; sec.appendChild(h);
  const d = document.createElement('div'); d.className = 'desc'; d.textContent = 'Runtime status and maintenance actions.'; sec.appendChild(d);

  const bar = document.createElement('div'); bar.className = 'sec-actions';
  const refresh = btn('Refresh');
  bar.appendChild(refresh); sec.appendChild(bar);

  // Restart panel: one button per restartable target. In Kubernetes these roll-restart the matching
  // Deployment(s) (which also pulls the latest image); in a split non-k8s deployment they signal the tier
  // over the bus; otherwise it's just this process. Populated from /api/restart/targets.
  const restartBar = document.createElement('div'); restartBar.className = 'sec-actions'; sec.appendChild(restartBar);
  const loadRestartTargets = async () => {
    restartBar.innerHTML = '';
    const r = await api('/api/restart/targets');
    const method = r.body.method || 'local';
    const targets = r.body.targets || [];
    const verb = method === 'rollout' ? 'Rollout restart' : method === 'signal' ? 'Restart' : 'Restart';
    const label = document.createElement('span'); label.className = 'desc'; label.style.cssText = 'margin:0 6px 0 0;align-self:center;';
    label.textContent = method === 'rollout' ? 'Rollout restart (also updates the image):' : method === 'signal' ? 'Restart a tier:' : 'Restart:';
    restartBar.appendChild(label);
    targets.forEach((t     ) => {
      const b = btn(`${verb} — ${t.label}`, t.id === 'all' ? 'danger' : '');
      b.onclick = async () => {
        if (!confirm(`${verb} ${t.label}? It will disconnect briefly while it restarts.`)) return;
        const rr = await api('/api/restart?target=' + encodeURIComponent(t.id), { method: 'POST' });
        const ok = rr.ok && rr.body.ok;
        toast(rr.body.message || 'Restarting…', ok);
        // Same reasoning as the operator's switch: the stream is about to drop because we asked it to.
        if (ok) expectRestart(`${verb} — ${t.label}`);
      };
      restartBar.appendChild(b);
    });
  };

  // The debug switches are settings, but they are used while reading the state above them, so they are
  // here rather than on a page of their own.
  const debug = el('div', { class: 'diag-debug' });
  sec.appendChild(el('h3', { text: 'Debug', style: { margin: '18px 0 2px', fontSize: '15px' } }));
  sec.appendChild(el('div', { class: 'desc', text: 'Options for troubleshooting.' }));
  sec.appendChild(debug);
  renderSettingsOf('Debug', debug);

  // What the bridge writes to, and the room left where it sits.
  sec.appendChild(el('h3', { text: 'Storage', style: { margin: '18px 0 2px', fontSize: '15px' } }));
  const storage = el('div', { class: 'diag-storage' });
  sec.appendChild(storage);

  const size = (n        ) => n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB`
    : n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB`
      : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`;

  const loadStorage = async () => {
    storage.innerHTML = '';
    let r     ;
    try { r = await api('/api/diagnostics/storage'); } catch { r = null; }
    const entries = r?.body?.ok ? (r.body.entries || []) : [];
    if (!entries.length) {
      storage.appendChild(el('div', { class: 'desc', text: 'Nothing is written to disk by this process.' }));
      return;
    }
    const table = el('table', { class: 'ld' });
    const head = el('tr');
    // Holding, Files, Free and Size are figures: right-aligned so their digits line up.
    const num = [false, false, true, true, false, true, true, true];
    ['What', 'Directory', 'Holding', 'Files', 'Mount', 'Free', 'Size', 'Used']
      .forEach((h, i) => head.appendChild(el('th', { text: h, class: num[i] ? 'num' : '' })));
    // The warning gets a column of its own, so a flagged row does not carry a cell the others lack.
    // The server's verdict, the one the Status card is judged by, so the two cannot disagree.
    const problem                         = { Missing: 'does not exist', ReadOnly: 'read-only', Full: 'full', Low: 'nearly full' };
    const flagged = entries.some((e     ) => problem[e.state]);
    if (flagged) head.appendChild(el('th', { text: 'Status' }));
    table.appendChild(el('thead', {}, head));
    const body = el('tbody');
    entries.forEach((e     ) => {
      const row = el('tr');
      row.dataset.name = e.name;
      const cells = [
        e.name,
        e.path,
        e.exists ? size(e.bytes) : 'not there',
        e.exists ? String(e.files) : '—',
        e.mount || '—',
        e.totalBytes ? size(e.freeBytes) : '—',
        e.totalBytes ? size(e.totalBytes) : '—',
      ];
      cells.forEach((c, i) => row.appendChild(el('td', { text: c, class: num[i] ? 'num' : '' })));
      // How full the mount is, coloured by the server's thresholds: green, amber when nearly full, red when full.
      const used = el('td', { class: 'num' });
      if (e.totalBytes) {
        used.textContent = `${Math.round(100 * (e.totalBytes - e.freeBytes) / e.totalBytes)}%`;
        used.classList.add(e.room === 'Full' ? 'use-full' : e.room === 'Low' ? 'use-low' : 'use-ok');
      } else used.textContent = '—';
      row.appendChild(used);
      // A mount that is missing or read-only stores nothing, and nothing else on this page says so.
      // Nearly full still stores everything, so it is amber; the rest are losing readings now or about to.
      if (problem[e.state]) {
        row.classList.add(e.state === 'Low' ? 'is-low' : 'is-bad');
        row.appendChild(el('td', { class: 'diag-warn', text: problem[e.state] }));
      } else if (flagged) row.appendChild(el('td'));
      body.appendChild(row);
    });
    table.appendChild(body);
    storage.appendChild(table);
  };

  const comp = document.createElement('div'); comp.style.margin = '6px 0 14px'; sec.appendChild(comp);
  const info = document.createElement('table'); info.className = 'ld'; sec.appendChild(info);
  const k8sWrap = document.createElement('div'); sec.appendChild(k8sWrap);

  // A "Components" panel: which roles this node runs, MQTT transport, and whether PDU data is flowing.
  const compLine = (dotClass        , label        ) => {
    const ln = document.createElement('div'); ln.style.cssText = 'display:flex;align-items:center;gap:8px;margin:4px 0;font-size:13px;';
    const dot = document.createElement('span'); dot.className = 'dot' + (dotClass ? ' ' + dotClass : '');
    const t = document.createElement('span'); t.textContent = label;
    ln.appendChild(dot); ln.appendChild(t); return ln;
  };
  const renderComponents = (b     ) => {
    comp.innerHTML = '';
    const head = document.createElement('div'); head.textContent = 'Components'; head.style.cssText = 'font-weight:600;color:var(--accent);margin-bottom:6px;'; comp.appendChild(head);
    const roles = b.roles || [];
    comp.appendChild(compLine('good', 'Roles on this node: ' + (roles.length ? roles.join(', ') : 'all')));
    comp.appendChild(compLine(b.mqttConnected ? 'good' : 'bad', 'MQTT — ' + (b.mqttConnected ? 'connected' : 'disconnected') + ' (' + (b.mqttHost || '?') + ')'));
    const ds = b.dataSources || [];
    if (!ds.length) comp.appendChild(compLine('', 'PDU data — none yet' + (roles.length && !roles.includes('worker') ? ' (waiting on a worker)' : '')));
    else ds.forEach((s     ) => comp.appendChild(compLine(s.stale ? 'bad' : 'good', 'PDU data · ' + s.instance + ' — ' + (s.stale ? 'stale, ' : '') + 'updated ' + s.ageSeconds + 's ago')));
    // Modbus sources (inverters/meters). This is where "everything's green but no solar/battery/grid data"
    // gets diagnosed — a device that isn't answering shows red here instead of only in a log line.
    (b.modbus || []).forEach((m     ) => {
      const label = 'Modbus · ' + (m.name || m.id) + ' (' + (m.host || '?') + ')';
      if (m.stale)
        comp.appendChild(compLine('bad', label + ' — ' + (m.lastOkAgeSeconds == null ? 'no successful read yet' : 'stale, last read ' + m.lastOkAgeSeconds + 's ago') + (m.error ? ' · ' + m.error : '')));
      else
        comp.appendChild(compLine('good', label + ' — reading ' + m.values + ' value(s), ' + (m.lastOkAgeSeconds ?? 0) + 's ago' + (m.error ? ' · ' + m.error : '')));
    });
    // Other role processes seen on the bus (split deployments only).
    (b.processes || []).forEach((p     ) => comp.appendChild(compLine(p.stale ? 'bad' : 'good', 'Process · ' + ((p.roles || []).join('+') || '?') + ' @ ' + (p.host || '?') + ' — ' + (p.stale ? 'last seen ' : 'alive, ') + p.ageSeconds + 's ago')));
  };

  const fmtUptime = (s        ) => { s = Math.floor(s); const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return (d ? d + 'd ' : '') + (h ? h + 'h ' : '') + m + 'm'; };
  // Server timestamps are rendered exactly as the server sent them — never through the browser's Date, which
  // would silently re-express them in the viewer's zone and defeat the point of showing the server's clock.
  const fmtStamp = (s        ) => String(s || '').replace('T', ' ').replace(/(\.\d+)?(Z|[+-]\d\d:\d\d)?$/, '');
  const fmtOffset = (mins        ) => (mins < 0 ? '-' : '+') + String(Math.floor(Math.abs(mins) / 60)).padStart(2, '0') + ':' + String(Math.abs(mins) % 60).padStart(2, '0');
  const row = (k        , v     ) => { const tr = document.createElement('tr'); const a = document.createElement('td'); a.textContent = k; a.style.color = 'var(--muted)'; a.style.width = '220px'; const b = document.createElement('td'); b.textContent = (v == null || v === '') ? '—' : v; tr.appendChild(a); tr.appendChild(b); return tr; };

  const load = async () => {
    const r = await api('/api/diagnostics'); const b = r.body;
    renderComponents(b);
    info.innerHTML = '';
    info.appendChild(row('App version', b.version));
    if (b.image) info.appendChild(row('Container image', b.image));
    if (b.update) {
      // Operator update report (#210). Highlight when a newer release than the deployed one is available.
      const u = b.update;
      let txt        ;
      if (u.available) txt = 'update available → ' + (u.latest || '?') + (u.applied ? ' (auto-updated)' : '') + (u.current ? ' (on ' + u.current + ')' : '');
      else if (u.current) txt = 'up to date (' + u.current + ')';
      else txt = u.message || '—';
      const tr = row('Updates', txt);
      if (u.available && !u.applied) (tr.lastChild               ).style.color = 'var(--warn, #d08700)';
      info.appendChild(tr);
    }
    info.appendChild(row('Uptime', b.uptimeSeconds != null ? fmtUptime(b.uptimeSeconds) : null));
    info.appendChild(row('Started (UTC)', b.startedUtc));
    info.appendChild(row('MQTT', (b.mqttConnected ? 'connected' : 'disconnected') + ' — ' + b.mqttHost));
    info.appendChild(row('Last PDU poll (UTC)', b.lastPollUtc));
    for (const i of b.integrations || []) {
      const s = i.status || {};
      let txt;
      if (s.ok === true) txt = 'ok — last run ' + (s.lastSuccessUtc || '?') + (s.count ? ', ' + s.count + ' items' : '');
      else if (s.ok === false) txt = 'error — ' + (s.lastError || 'unknown');
      else txt = 'enabled — not run yet';
      info.appendChild(row(i.name, txt));
    }
    // The server's clock, and the boundary the daily energy totals are cut on. Neither is visible from a
    // browser — the container's clock is UTC unless someone set TZ, so "Energy Daily" can end at 7pm local
    // and look like the numbers are wrong when it is only the day that ended.
    try {
      const t = (await api('/api/time')).body;
      if (t && t.ok && t.host && t.period) {
        info.appendChild(row('Server time (UTC)', fmtStamp(t.utc)));
        info.appendChild(row('Server time zone', t.host.zone + ' (' + fmtOffset(t.host.offsetMinutes) + ') — ' + fmtStamp(t.host.time)));
        const p = t.period;
        if (!p.tracked) info.appendChild(row('Energy day', 'not tracked (EnergyFlow.Aggregation.TrackPeriods is off)'));
        else {
          const zoneRow = row('Energy day rolls at',
            String(p.startHour).padStart(2, '0') + ':00 ' + p.zone + ' (' + fmtOffset(p.offsetMinutes) + ')'
            + (p.configured ? '' : ' — not configured, using the host zone'));
          // A configured zone this host cannot resolve is silently ignored at runtime; say so here, because
          // the only other trace is one log line at startup.
          if (!p.resolved) {
            (zoneRow.lastChild               ).textContent = '"' + p.configured + '" did not resolve on this host — falling back to ' + p.zone;
            (zoneRow.lastChild               ).style.color = 'var(--bad, #d05a5a)';
          } else if (!p.configured) (zoneRow.lastChild               ).style.color = 'var(--warn, #d08700)';
          info.appendChild(zoneRow);
          info.appendChild(row('Current energy day', p.key + ' — now ' + fmtStamp(p.time) + ' there'));
          info.appendChild(row('Next rollover', fmtStamp(p.nextRolloverLocal) + ' ' + p.zone + ' (in ' + fmtUptime(p.secondsUntilRollover) + ')'));
        }
      }
    } catch { /* an older server has no /api/time; the rest of the page is still useful */ }
    info.appendChild(row('Config source', b.configSource));
    info.appendChild(row('.NET', b.dotnet));
    info.appendChild(row('OS', b.os));
    info.appendChild(row('Kubernetes', b.kubernetes ? (b.ns + ' / ' + (b.pod || '?')) : 'no'));
    k8sWrap.innerHTML = '';
    if (b.kubernetes) buildK8sTools(k8sWrap);
  };
  refresh.onclick = () => { load(); loadStorage(); };
  link.onclick = () => { activate(link, sec); load(); loadStorage(); loadRestartTargets(); };
}

// Kubernetes-only: on-demand pod logs + recent events.
function buildK8sTools(container     ) {
  const tools = document.createElement('div'); tools.className = 'sec-actions';
  const logsBtn = btn('Load logs');
  const evBtn = btn('Load events');
  tools.appendChild(logsBtn); tools.appendChild(evBtn); container.appendChild(tools);
  const out = document.createElement('div'); container.appendChild(out);

  logsBtn.onclick = async () => {
    out.innerHTML = '<div class="desc">Loading logs…</div>';
    const r = await api('/api/diagnostics/logs');
    if (!r.body.ok) { out.innerHTML = '<div class="desc" style="color:var(--bad)">' + (r.body.message || 'Failed.') + '</div>'; return; }
    const ta = document.createElement('textarea'); ta.className = 'yaml'; ta.readOnly = true; ta.value = r.body.logs || '(empty)';
    out.innerHTML = ''; out.appendChild(ta);
  };
  evBtn.onclick = async () => {
    out.innerHTML = '<div class="desc">Loading events…</div>';
    const r = await api('/api/diagnostics/events');
    if (!r.body.ok) { out.innerHTML = '<div class="desc" style="color:var(--bad)">' + (r.body.message || 'Failed.') + '</div>'; return; }
    const t = document.createElement('table'); t.className = 'ld';
    const head = document.createElement('tr'); ['Time', 'Type', 'Reason', 'Message', 'Count'].forEach(x => { const th = document.createElement('th'); th.textContent = x; head.appendChild(th); });
    const thead = document.createElement('thead'); thead.appendChild(head); t.appendChild(thead);
    const tb = document.createElement('tbody');
    (r.body.events || []).forEach((e     ) => { const tr = document.createElement('tr'); [e.time, e.type, e.reason, e.message, e.count].forEach(c => { const td = document.createElement('td'); td.textContent = c == null ? '' : c; tr.appendChild(td); }); tb.appendChild(tr); });
    t.appendChild(tb); out.innerHTML = ''; out.appendChild(t);
    if (!(r.body.events || []).length) out.innerHTML = '<div class="desc">No recent events.</div>';
  };
}

// ── sections/control.ts ─────────────────────────────────────────
// Direct outlet control (on/off/reboot) + group actions + label editing.

function addControlSection(nav     , sections     ) {
  const link = navLink(nav, "PDU Control", "⊙");
  const sec = document.createElement('div'); sec.className = 'section'; sections.appendChild(sec);
  const h = document.createElement('h2'); h.textContent = 'Outlet Control'; sec.appendChild(h);
  const d = document.createElement('div'); d.className = 'desc';
  d.textContent = 'Turn outlets on/off, reboot, reset stats, or rename them on the PDU. Requires write actions enabled (PDU.ActionsEnabled) and PDU credentials.';
  sec.appendChild(d);

  const bar = document.createElement('div'); bar.className = 'ld-toolbar';
  const refresh = btn('Refresh');
  const instSel = instanceSelector(() => load());
  const filter = document.createElement('input'); filter.type = 'text'; filter.placeholder = 'Filter (device / outlet)…';
  bar.appendChild(refresh); bar.appendChild(instSel.wrap); bar.appendChild(filter); sec.appendChild(bar);
  const warn = document.createElement('div'); warn.className = 'desc'; warn.style.color = 'var(--bad)'; warn.style.display = 'none';
  warn.textContent = 'Write actions are disabled (PDU.ActionsEnabled is false). Enable it in the PDU section and restart to control outlets.';
  sec.appendChild(warn);
  const groupsWrap = document.createElement('div'); sec.appendChild(groupsWrap);
  const devicesWrap = document.createElement('div'); sec.appendChild(devicesWrap);
  const tableWrap = document.createElement('div'); sec.appendChild(tableWrap);

  let rows        = [], groups        = [], devices        = [], enabled = false;
  const actGroup = async (g     , action        ) => {
    const verb = action === 'on' ? 'turn ON' : action === 'off' ? 'turn OFF' : 'reboot';
    if (!confirm('Group "' + (g.name || g.key) + '": ' + verb + ' ALL member outlets?')) return;
    toast('Group ' + (g.name || g.key) + ': ' + action + '…', true);
    const r = await api('/api/control/group', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ groupKey: g.key, action, instance: instSel.get() }) });
    toast(r.body.message || (r.ok ? 'Done.' : 'Failed.'), r.ok && r.body.ok);
    setTimeout(load, 1000);
  };
  const setGroupLabel = (g     , value        ) => postLabel({ target: 'group', groupKey: g.key, label: (value || '').trim() }, 'Group ' + (g.name || g.key));
  const drawGroups = () => {
    groupsWrap.innerHTML = '';
    if (!groups.length) return;
    const hh = document.createElement('div'); hh.className = 'desc'; hh.style.marginTop = '4px'; hh.textContent = 'Groups — rename, see member states, and act on all member outlets:'; groupsWrap.appendChild(hh);
    const t = document.createElement('table'); t.className = 'ld';
    const head = document.createElement('tr');
    ['Group', 'Label (on PDU)', 'Members', 'Actions'].forEach(x => { const th = document.createElement('th'); th.textContent = x; head.appendChild(th); });
    const thead = document.createElement('thead'); thead.appendChild(head); t.appendChild(thead);
    const tb = document.createElement('tbody');
    groups.forEach(g => {
      const tr = document.createElement('tr');
      const nameTd = document.createElement('td'); nameTd.textContent = g.name || g.key; tr.appendChild(nameTd);
      // Editable group label (written to the PDU).
      const labTd = document.createElement('td');
      const lin = document.createElement('input'); lin.type = 'text'; lin.value = g.label || ''; lin.style.width = '140px'; lin.disabled = !enabled;
      const setBtn = btn('Set'); setBtn.disabled = !enabled; setBtn.style.marginLeft = '6px';
      setBtn.onclick = () => setGroupLabel(g, lin.value);
      labTd.appendChild(lin); labTd.appendChild(setBtn); tr.appendChild(labTd);
      // Aggregate member state: a dot per member outlet + an "n/m on" summary.
      const memTd = document.createElement('td');
      const members = g.members || [];
      const onCount = members.filter((m     ) => m.state === 'on').length;
      members.forEach((m     ) => {
        const dot = document.createElement('span');
        dot.className = 'dot ' + (m.state === 'on' ? 'good' : m.state === 'off' ? 'bad' : 'muted');
        dot.style.marginRight = '3px'; dot.title = (m.name || ('#' + m.number)) + ': ' + (m.state || '?');
        memTd.appendChild(dot);
      });
      if (members.length) { const c = document.createElement('span'); c.className = 'ld-count'; c.style.marginLeft = '4px'; c.textContent = onCount + '/' + members.length + ' on'; memTd.appendChild(c); }
      else { memTd.textContent = '—'; memTd.style.color = 'var(--muted)'; }
      tr.appendChild(memTd);
      const actTd = document.createElement('td');
      [['All On', 'on'], ['All Off', 'off'], ['Reboot All', 'reboot']].forEach(([lab, a]) => {
        const b = btn(lab, a !== 'on' ? 'danger' : ''); b.disabled = !enabled; b.style.marginRight = '6px'; b.onclick = () => actGroup(g, a); actTd.appendChild(b);
      });
      tr.appendChild(actTd); tb.appendChild(tr);
    });
    t.appendChild(tb); groupsWrap.appendChild(t);
  };
  const act = async (o     , action        ) => {
    if (action === 'off' && !confirm('Turn OFF outlet ' + o.number + ' (' + o.name + ')?')) return;
    if (action === 'reboot' && !confirm('Reboot outlet ' + o.number + ' (' + o.name + ')? Connected equipment will lose power briefly.')) return;
    if (action === 'resetstats' && !confirm('Reset statistics for outlet ' + o.number + ' (' + o.name + ')?')) return;
    toast('Outlet ' + o.number + ': ' + action + '…', true);
    const r = await api('/api/control/outlet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: o.deviceId, index: o.index, action, instance: instSel.get() }) });
    toast(r.body.message || (r.ok ? 'Done.' : 'Failed.'), r.ok && r.body.ok);
    setTimeout(load, 800); // let the PDU apply, then re-read state
  };
  const postLabel = async (payload     , desc        ) => {
    toast(desc + ': set label…', true);
    const r = await api('/api/control/label', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, instance: instSel.get() }) });
    toast(r.body.message || (r.ok ? 'Done.' : 'Failed.'), r.ok && r.body.ok);
    setTimeout(load, 800);
  };
  const setLabel = (o     , value        ) => postLabel({ deviceId: o.deviceId, target: 'outlet', index: o.index, label: (value || '').trim() }, 'Outlet ' + o.number);
  const drawDevices = () => {
    devicesWrap.innerHTML = '';
    if (!devices.length) return;
    const hh = document.createElement('div'); hh.className = 'desc'; hh.style.marginTop = '4px';
    hh.textContent = 'PDUs & circuits — labels are written to the PDU:'; devicesWrap.appendChild(hh);
    const t = document.createElement('table'); t.className = 'ld';
    const head = document.createElement('tr');
    ['Type', 'Name', 'Label (on PDU)'].forEach(x => { const th = document.createElement('th'); th.textContent = x; head.appendChild(th); });
    const thead = document.createElement('thead'); thead.appendChild(head); t.appendChild(thead);
    const tb = document.createElement('tbody');
    const labelRow = (kind        , name        , current        , payload     ) => {
      const tr = document.createElement('tr');
      const td0 = document.createElement('td'); td0.textContent = kind; tr.appendChild(td0);
      const td1 = document.createElement('td'); td1.textContent = name || ''; tr.appendChild(td1);
      const td2 = document.createElement('td');
      const lin = document.createElement('input'); lin.type = 'text'; lin.value = current || ''; lin.style.width = '150px'; lin.disabled = !enabled;
      const setBtn = btn('Set'); setBtn.disabled = !enabled; setBtn.style.marginLeft = '6px';
      setBtn.onclick = () => postLabel(Object.assign({}, payload, { label: (lin.value || '').trim() }), kind + ' ' + (name || ''));
      td2.appendChild(lin); td2.appendChild(setBtn); tr.appendChild(td2);
      tb.appendChild(tr);
    };
    devices.forEach(d => {
      labelRow('PDU', d.name, d.label, { deviceId: d.deviceId, target: 'device' });
      (d.circuits || []).forEach((c     ) => labelRow('Circuit', c.name, c.label, { deviceId: d.deviceId, target: 'entity', entityKey: c.key }));
    });
    t.appendChild(tb); devicesWrap.appendChild(t);
  };
  const draw = () => {
    const f = filter.value.trim().toLowerCase();
    const shown = f ? rows.filter(r => (r.device + ' ' + r.name + ' ' + r.number).toLowerCase().includes(f)) : rows;
    const t = document.createElement('table'); t.className = 'ld';
    const head = document.createElement('tr');
    ['Device', 'Outlet', 'Label (on PDU)', 'State', 'Actions'].forEach(x => { const th = document.createElement('th'); th.textContent = x; head.appendChild(th); });
    const thead = document.createElement('thead'); thead.appendChild(head); t.appendChild(thead);
    const tb = document.createElement('tbody');
    shown.forEach(o => {
      const tr = document.createElement('tr');
      const tdDev = document.createElement('td'); tdDev.textContent = o.device; tr.appendChild(tdDev);
      const tdName = document.createElement('td');
      tdName.appendChild(document.createTextNode('#' + o.number + ' — ' + (o.name || '')));
      if (!o.plugin) {
        const cfg = document.createElement('div'); cfg.className = 'ld-count';
        cfg.textContent = 'delays: on ' + o.onDelay + 's / off ' + o.offDelay + 's / reboot ' + o.rebootDelay + 's · power-on: ' + (o.poaAction || '?');
        tdName.appendChild(cfg);
      }
      tr.appendChild(tdName);
      const tdLabel = document.createElement('td');
      if (o.plugin) { tdLabel.textContent = '—'; tdLabel.style.color = 'var(--muted)'; tr.appendChild(tdLabel); }
      else {
      const lin = document.createElement('input'); lin.type = 'text'; lin.value = o.label || ''; lin.style.width = '150px'; lin.disabled = !enabled;
      const setBtn = btn('Set'); setBtn.disabled = !enabled; setBtn.style.marginLeft = '6px';
      setBtn.onclick = () => setLabel(o, lin.value);
      tdLabel.appendChild(lin); tdLabel.appendChild(setBtn);
      // Reset only shows when a label is actually set; clears it back to the PDU default.
      if ((o.label || '').trim()) {
        const resetBtn = btn('Reset', 'danger'); resetBtn.disabled = !enabled; resetBtn.style.marginLeft = '4px';
        resetBtn.onclick = () => { if (confirm('Clear the label for outlet ' + o.number + '?')) setLabel(o, ''); };
        tdLabel.appendChild(resetBtn);
      }
      tr.appendChild(tdLabel);
      }
      const tdState = document.createElement('td');
      const dot = document.createElement('span'); dot.className = 'dot ' + (o.state === 'on' ? 'good' : 'bad'); tdState.appendChild(dot);
      tdState.appendChild(document.createTextNode(o.state || '?')); tr.appendChild(tdState);
      const tdAct = document.createElement('td');
      const allowed           = o.actions || (enabled ? ['on', 'off', 'reboot', 'resetstats'] : []);
      const offered = o.plugin ? [['On', 'on'], ['Off', 'off'], ['Reboot', 'reboot']].filter(([, a]) => allowed.includes(a)) : [['On', 'on'], ['Off', 'off'], ['Reboot', 'reboot'], ['Reset Stats', 'resetstats']];
      offered.forEach(([lab, a]) => {
        const b = btn(lab, a === 'off' ? 'danger' : ''); b.disabled = !allowed.includes(a); b.style.marginRight = '6px'; b.onclick = () => act(o, a); tdAct.appendChild(b);
      });
      if (o.plugin && !offered.length) { tdAct.textContent = 'Monitor only'; tdAct.style.color = 'var(--muted)'; }
      tr.appendChild(tdAct); tb.appendChild(tr);
    });
    t.appendChild(tb); tableWrap.innerHTML = ''; tableWrap.appendChild(t);
  };
  const load = async () => {
    const r = await api(withInstance('/api/control/outlets', instSel));
    if (!r.body.ok) { tableWrap.innerHTML = '<div class="desc" style="color:var(--bad)">' + (r.body.message || 'Could not load outlets.') + '</div>'; return; }
    rows = r.body.outlets || []; groups = r.body.groups || []; devices = r.body.devices || []; enabled = !!r.body.actionsEnabled;
    warn.style.display = enabled || !rows.some(o => !o.plugin) ? 'none' : 'block'; drawGroups(); drawDevices(); draw();
  };
  refresh.onclick = load; filter.oninput = draw;
  link.onclick = () => { activate(link, sec); load(); };
}

// ── sections/livedata.ts ────────────────────────────────────────
// A read-only view of the current readings being pulled from the PDU(s).

function addLiveDataSection(nav     , sections     ) {
  const link = navLink(nav, "PDU Data", "∿");
  const sec = document.createElement('div'); sec.className = 'section'; sections.appendChild(sec);
  const h = document.createElement('h2'); h.textContent = 'PDU Data'; sec.appendChild(h);
  const d = document.createElement('div'); d.className = 'desc'; d.textContent = 'Current measurements pulled from the PDU(s) on each poll.'; sec.appendChild(d);

  const bar = document.createElement('div'); bar.className = 'ld-toolbar';
  const refresh = btn('Refresh');
  const viewSel = document.createElement('select');
  [['grouped', 'Grouped (by outlet)'], ['flat', 'Flat (one row per reading)']].forEach(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; viewSel.appendChild(o); });
  const filter = document.createElement('input'); filter.type = 'text'; filter.placeholder = 'Filter (device / outlet / measurement)…';
  // Live is the default now that the server pushes (#281): the table simply keeps up with the poller
  // instead of asking you to opt into a 5-second refresh.
  const autoLab = document.createElement('label'); const auto = document.createElement('input');
  auto.type = 'checkbox'; auto.className = 'switch'; auto.checked = true;
  autoLab.appendChild(auto); autoLab.appendChild(document.createTextNode('Live'));
  autoLab.title = 'Follow the readings as they arrive. Turn off to freeze the table while you read it.';
  const count = document.createElement('span'); count.className = 'ld-count';
  const instSel = instanceSelector(() => { syncLive(); load(); });
  bar.appendChild(refresh); bar.appendChild(instSel.wrap); bar.appendChild(viewSel); bar.appendChild(filter); bar.appendChild(autoLab); bar.appendChild(count);
  sec.appendChild(bar);
  const tableWrap = document.createElement('div'); sec.appendChild(tableWrap);
  const groupsWrap = document.createElement('div'); sec.appendChild(groupsWrap);

  let body      = { entities: [], types: [], units: {}, readings: [], groups: [] }, timer      = null;

  // Pivoted: one row per outlet/entity, a column per measurement type, grouped by device.
  const drawGrouped = () => {
    const f = filter.value.trim().toLowerCase();
    const types = body.types || [];
    const ents = (body.entities || []).filter((e     ) => !f || (e.device + ' ' + e.source + ' ' + types.join(' ')).toLowerCase().includes(f));
    const t = document.createElement('table'); t.className = 'ld';
    const head = document.createElement('tr');
    const cols = ['Outlet / entity', 'State', ...types.map((ty        ) => ty + (body.units[ty] ? ' (' + body.units[ty] + ')' : ''))];
    cols.forEach((x        , i        ) => { const th = document.createElement('th'); th.textContent = x; if (i >= 2) th.className = 'num'; head.appendChild(th); });
    const thead = document.createElement('thead'); thead.appendChild(head); t.appendChild(thead);
    const tb = document.createElement('tbody');
    let lastDevice      = null;
    ents.forEach((e     ) => {
      if (e.device !== lastDevice) {
        lastDevice = e.device;
        const dr = document.createElement('tr'); const dtd = document.createElement('td'); dtd.colSpan = cols.length;
        dtd.textContent = e.device; dtd.style.cssText = 'font-weight:600;background:var(--panel);color:var(--accent)';
        dr.appendChild(dtd); tb.appendChild(dr);
      }
      const tr = document.createElement('tr');
      const name = document.createElement('td'); name.textContent = (e.number ? '#' + e.number + ' ' : '') + (e.source || ''); tr.appendChild(name);
      const st = document.createElement('td');
      if (e.kind === 'outlet' && e.state) { const dot = document.createElement('span'); dot.className = 'dot ' + (e.state === 'on' ? 'good' : 'bad'); st.appendChild(dot); st.appendChild(document.createTextNode(e.state)); }
      else { st.textContent = '—'; st.style.color = 'var(--muted)'; }
      tr.appendChild(st);
      types.forEach((ty        ) => { const td = document.createElement('td'); td.className = 'num'; const v = (e.values || {})[ty]; td.textContent = (v == null) ? '' : formatNum(v); tr.appendChild(td); });
      tb.appendChild(tr);
    });
    t.appendChild(tb); tableWrap.innerHTML = ''; tableWrap.appendChild(t);
  };

  const drawFlat = () => {
    const f = filter.value.trim().toLowerCase();
    const rows = (body.readings || []).filter((r     ) => !f || (r.device + ' ' + r.source + ' ' + r.type).toLowerCase().includes(f));
    const t = document.createElement('table'); t.className = 'ld';
    const head = document.createElement('tr');
    ['Device', 'Outlet / entity', 'Measurement', 'Value', 'Units'].forEach(x => { const th = document.createElement('th'); th.textContent = x; head.appendChild(th); });
    const thead = document.createElement('thead'); thead.appendChild(head); t.appendChild(thead);
    const tb = document.createElement('tbody');
    rows.forEach((r     ) => {
      const tr = document.createElement('tr');
      [r.device, r.source, r.type, formatNum(r.value), r.units || ''].forEach((c, i) => { const td = document.createElement('td'); if (i === 3) td.className = 'num'; td.textContent = c; tr.appendChild(td); });
      tb.appendChild(tr);
    });
    t.appendChild(tb); tableWrap.innerHTML = ''; tableWrap.appendChild(t);
  };

  // OneView group rollups — one row per group, a column per measurement type showing the group
  // total (Sum, falling back to Avg), flanked by Min/Max columns for types whose members vary.
  const drawGroupRollups = () => {
    groupsWrap.innerHTML = '';
    const gs = body.groups || [];
    if (!gs.length) return;
    const f = filter.value.trim().toLowerCase();
    const shown = gs.filter((g     ) => !f || (g.name || '').toLowerCase().includes(f));
    if (!shown.length) return;
    // Union of measurement types (+ units) across all groups, for stable columns. A type whose members
    // vary gets Min/Max columns flanking its total (e.g. Min | realPower (W) | Max).
    const types           = []; const units      = {}; const spread      = {};
    gs.forEach((g     ) => (g.measurements || []).forEach((m     ) => {
      if (!types.includes(m.type)) types.push(m.type);
      if (m.units && !units[m.type]) units[m.type] = m.units;
      if (m.min != null && m.max != null) spread[m.type] = true;
    }));
    types.sort();
    // Flatten types into ordered columns.
    const cols        = [];
    types.forEach(ty => {
      if (spread[ty]) cols.push({ ty, kind: 'min', label: 'Min' });
      cols.push({ ty, kind: 'val', label: ty + (units[ty] ? ' (' + units[ty] + ')' : '') });
      if (spread[ty]) cols.push({ ty, kind: 'max', label: 'Max' });
    });
    const t = document.createElement('table'); t.className = 'ld';
    const head = document.createElement('tr');
    ['OneView group', ...cols.map(c => c.label)].forEach((x, i) => { const th = document.createElement('th'); th.textContent = x; if (i >= 1) th.className = 'num'; head.appendChild(th); });
    const thead = document.createElement('thead'); thead.appendChild(head); t.appendChild(thead);
    const tb = document.createElement('tbody');
    shown.forEach((g     ) => {
      const byType      = {}; (g.measurements || []).forEach((m     ) => byType[m.type] = m);
      const tr = document.createElement('tr');
      const gtd = document.createElement('td'); gtd.textContent = g.name; gtd.style.fontWeight = '600'; tr.appendChild(gtd);
      cols.forEach(c => {
        const td = document.createElement('td'); td.className = 'num';
        const m = byType[c.ty];
        if (m) {
          const v = c.kind === 'min' ? m.min : c.kind === 'max' ? m.max : (m.sum != null ? m.sum : m.avg);
          td.textContent = (v == null) ? '' : formatNum(v);
          if (c.kind === 'val' && m.avg != null) td.title = c.ty + ' avg ' + formatNum(m.avg);
        }
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    const hh = document.createElement('div'); hh.className = 'desc'; hh.style.marginTop = '12px'; hh.textContent = 'OneView groups (rollups — group totals, with per-member Min/Max):'; groupsWrap.appendChild(hh);
    t.appendChild(tb); groupsWrap.appendChild(t);
  };
  const draw = () => { (viewSel.value === 'flat' ? drawFlat : drawGrouped)(); drawGroupRollups(); };

  // One place to take a payload, whether it was fetched or pushed.
  const accept = (payload     ) => {
    if (!payload || !payload.ok) {
      tableWrap.innerHTML = '<div class="desc" style="color:var(--bad)">' + ((payload && payload.message) || 'Could not load live data.') + '</div>';
      groupsWrap.innerHTML = ''; count.textContent = '';
      return;
    }
    body = payload;
    count.textContent = (body.entities || []).length + ' outlets/entities · ' + (body.readings || []).length + ' readings · ' + (body.groups || []).length + ' groups';
    draw();
  };
  const load = async () => accept((await api(withInstance('/api/livedata', instSel))).body);

  refresh.onclick = load;
  filter.oninput = draw;
  viewSel.onchange = draw;

  // Pushed while the tab is open and Live is on; the key carries the selected instance, so switching
  // PDUs re-subscribes rather than re-polls.
  const syncLive = liveWhileActive(sec, () => (auto.checked ? 'livedata' + (instSel.get() ? ':' + instSel.get() : '') : ''), accept);
  auto.onchange = () => syncLive();
  // The polling fallback: it only fires when this tab is open, Live is on, and the push stream is not
  // up — so it costs nothing in the normal case but the table still moves without one.
  timer = setInterval(() => {
    if (sec.classList.contains('active') && auto.checked && !realtimeLive()) load();
  }, 5000);
  link.onclick = () => { activate(link, sec); syncLive(); load(); };
}

// ── flow-tree.ts ────────────────────────────────────────────────
// The flow as a tree, for the views that draw it as one: the sunburst and the treemap.
//
// The root is the hub the supply converges on, or with none every root side by side. Each node's children are
// what it feeds ('out') or what feeds it ('in'). A node with two parents carries each one's share.

/// Where the supply converges: the first node reached by the roots carrying nearly all the supply, followed on
/// while it feeds only one node. Its direct feeders are the supply. With no such node the hub is null.
function findHub(nodes       , links       )                                           {
  const ids = new Set(nodes.map(n => n.id));
  const out = new Map                  ();
  links.forEach(l => { if (ids.has(l.source) && ids.has(l.target)) (out.get(l.source) ?? out.set(l.source, []).get(l.source) ).push(l.target); });
  const fed = new Set(links.map(l => l.target));
  const roots = nodes.filter(n => !fed.has(n.id)).map(n => n.id);
  if (!roots.length) return { hub: null, supply: [] };
  const sent = (id        ) => links.filter(l => l.source === id).reduce((s, l) => s + Math.max(0, l.value ?? 0), 0);
  let weight = new Map(roots.map(r => [r, sent(r)]));
  if (![...weight.values()].some(w => w > 0)) weight = new Map(roots.map(r => [r, 1]));
  const all = [...weight.values()].reduce((s, w) => s + w, 0);
  const reached = new Map                ();
  roots.forEach(r => {
    const seen = new Set        ([r]);
    for (let todo = [r]; todo.length;) (out.get(todo.pop() ) || []).forEach(t => { if (!seen.has(t)) { seen.add(t); todo.push(t); } });
    seen.forEach(id => reached.set(id, (reached.get(id) || 0) + weight.get(r) ));
  });
  const common = new Set([...reached].filter(([, w]) => w >= all * 0.95).map(([id]) => id));
  const firsts = [...common].filter(id => !links.some(l => l.target === id && common.has(l.source)));
  if (firsts.length !== 1) return { hub: null, supply: [] };
  let hub = firsts[0];
  const seen = new Set        ([hub]);
  for (let next = out.get(hub) || []; next.length === 1 && !seen.has(next[0]); next = out.get(hub) || []) { hub = next[0]; seen.add(hub); }
  if ((out.get(hub) || []).length === 0) return { hub: null, supply: [] };
  const supply = [...new Set(links.filter(l => l.target === hub && ids.has(l.source)).map(l => l.source))];
  return { hub, supply };
}

/// The top-level branches, largest first, each with its subtree; and the total they add up to.
function flowTree(nodes       , links       , hub               , dir               = 'out')                                                    {
  if (dir === 'in') links = links.map(l => ({ ...l, source: l.target, target: l.source }));
  const byId = new Map(nodes.map(n => [n.id, n]));
  const out = new Map               ();
  links.forEach(l => { if ((l.value ?? 0) > 0) (out.get(l.source) ?? out.set(l.source, []).get(l.source) ).push(l); });
  const fed = new Set(links.map(l => l.target));
  const firsts                                  = hub
    ? (out.get(hub) || []).map(l => ({ id: l.target, value: l.value }))
    : nodes.filter(n => !fed.has(n.id) && (n.value ?? 0) > 0).map(n => ({ id: n.id, value: n.value }));
  firsts.sort((x, y) => y.value - x.value);
  const total = firsts.reduce((s, t) => s + t.value, 0);
  let depth = 0;

  const build = (id        , value        , d        , branch        , parent                 , path             )                  => {
    const n = byId.get(id);
    if (!n || path.has(id) || !(value > 0)) return null;
    const hue = sourceHue(n.kind, dir === 'out') ?? parent?.hue ?? null;
    const t           = { id, label: n.label || id, value, scale: value, depth: d, branch, hue, parent, children: [],
                          key: (parent ? parent.key + '>' : '') + id };
    depth = Math.max(depth, d);
    const share = (n.value ?? 0) > 0 ? Math.min(1, value / n.value) : 1;
    const next = new Set(path).add(id);
    (out.get(id) || [])
      .map(l => ({ id: l.target, v: l.value * share }))
      .sort((a, b) => b.v - a.v)
      .forEach(p => { const c = build(p.id, p.v, d + 1, branch, t, next); if (c) t.children.push(c); });
    const passed = t.children.reduce((s, c) => s + c.value, 0);
    t.scale = Math.max(value, passed);
    return t;
  };

  const top = firsts
    .map((f, i) => build(f.id, f.value, 1, i, null, new Set(hub ? [hub] : [])))
    .filter((t)                => !!t);
  return { top, total, depth };
}

/// Labels from the top of the drawing down to a node, the node itself excluded.
function treePath(t          , rootLabel               )           {
  const path           = [];
  for (let p = t.parent; p; p = p.parent) path.unshift(p.label);
  if (rootLabel) path.unshift(rootLabel);
  return path;
}

/// A colour per top-level branch, lighter with each level down, the same in both views.
const branchHue = (branch        ) => (branch * 57 + 205) % 360;
const treeFill = (t          ) => `hsl(${t.hue ?? branchHue(t.branch)} ${t.hue != null ? 78 : 62}% ${Math.min(76, 44 + t.depth * 7)}%)`;

// ── flow-card.ts ────────────────────────────────────────────────
// The node details card, and the readings it lists.

/// Where the piece under the pointer sits in the drawn tree.

const pct = (part        , whole        ) => {
  if (!(whole > 0)) return '—';
  const p = 100 * part / whole;
  return p >= 10 || p === 0 ? `${Math.round(p)}%` : `${p.toFixed(1)}%`;
};

function flowCardRows(n     , place           , ctx                                                                                 )        {
  const { units } = ctx;
  const fmt = (v        ) => formatMeasure(v, units);
  const byId = new Map(ctx.nodes.map((x     ) => [x.id, x]));
  const rows        = [];
  rows.push(el('div', { class: 'nh-title', text: n.label || n.id }));
  rows.push(el('div', { class: 'nh-sub', text: `${n.kind || 'node'} · ${n.id}` }));
  if (n.description) rows.push(el('div', { class: 'nh-description', text: n.description }));
  rows.push(el('div', { class: 'nh-value' }, fmt(n.value ?? place.value),
    el('span', { class: 'nh-metric', text: ' ' + metricLabel(ctx.metric).toLowerCase() })));
  if (n.value != null && Math.abs(place.value - n.value) > 1e-6)
    rows.push(el('div', { class: 'desc', style: { margin: '2px 0 0' }, text: `${fmt(place.value)} of it through this branch` }));
  if (n.derivation && n.derivation !== 'measured')
    rows.push(el('div', { class: n.derivation === 'inferred' ? 'nh-warn' : 'desc', style: { margin: '2px 0 0' },
      text: n.derivation === 'inferred' ? 'inferred — nothing measures it' : 'summed from what it feeds' }));
  if (n.imbalance != null)
    rows.push(el('div', { class: 'nh-warn', text: `${fmt(Math.abs(n.imbalance))} ${n.imbalance > 0 ? 'more leaves than arrives' : 'short of what it passes on'}` }));
  rows.push(...(ctx.readings || []));

  rows.push(el('div', { class: 'nh-head', text: 'Share' }));
  rows.push(el('div', { class: 'nh-row' }, el('span', { class: 'nh-name', text: 'of the total' }),
    el('span', { class: 'nh-num', text: pct(place.value, place.total) })));
  if (place.parentValue != null && place.path.length)
    rows.push(el('div', { class: 'nh-row' }, el('span', { class: 'nh-name', text: `of ${place.path[place.path.length - 1]}` }),
      el('span', { class: 'nh-num', text: pct(place.value, place.parentValue) })));
  if (place.path.length)
    rows.push(el('div', { class: 'nh-path', text: place.path.join(' › ') }));

  // What it feeds, largest first; the tail folded into a count.
  const out = ctx.links.filter((l     ) => l.source === n.id && (l.value ?? 0) > 0).sort((a     , b     ) => b.value - a.value);
  if (out.length) {
    rows.push(el('div', { class: 'nh-head', text: `Feeds ${out.length}` }));
    out.slice(0, 6).forEach((l     ) => rows.push(el('div', { class: 'nh-row' },
      el('span', { class: 'nh-name', text: byId.get(l.target)?.label || l.target }),
      el('span', { class: 'nh-num', text: fmt(l.value) }))));
    if (out.length > 6) rows.push(el('div', { class: 'desc', style: { margin: '0' }, text: `+ ${out.length - 6} more` }));
    const passed = out.reduce((s        , l     ) => s + l.value, 0);
    const own = (n.value ?? 0) - passed;
    if (n.value != null && own > 0.5)
      rows.push(el('div', { class: 'nh-row' }, el('span', { class: 'nh-name', text: 'not passed on' }),
        el('span', { class: 'nh-num', text: fmt(own) })));
  }

  if ((n.tags || []).length) rows.push(el('div', { class: 'nh-sub', style: { margin: '6px 0 0' }, text: '#' + n.tags.join(' #') }));
  return rows;
}

/// The readings a hover card lists, in this order.
const READINGS                     = [
  ['realpower', 'Power'], ['apparentpower', 'Apparent power'], ['current', 'Current'], ['voltage', 'Voltage'],
  ['powerfactor', 'Power factor'], ['frequency', 'Frequency'], ['energy_d', 'Energy today'], ['energy', 'Energy (lifetime)'],
];
const READINGS_TTL = 10_000;
let readings                                                                  = null;
let readingsPending                          = null;

/// Fetch every node's readings unless a recent copy is held; resolves true when new ones arrived.
function refreshReadings(path        )                   {
  if (readings && readings.path === path && Date.now() - readings.at < READINGS_TTL) return Promise.resolve(false);
  if (readingsPending) return readingsPending;
  readingsPending = api(path).then((r     ) => {
    if (!r?.body?.ok) return false;
    readings = { path, at: Date.now(), byNode: new Map((r.body.nodes || []).map((n     ) => [n.node, n.readings || []])) };
    return true;
  }).catch(() => false).finally(() => { readingsPending = null; });
  return readingsPending;
}

/// One held reading of a node, or null.
function heldReading(id        , metric        )                                          {
  const r = readings?.byNode.get(id)?.find((x     ) => x.metric === metric);
  return r ? { value: r.value, units: r.units || '' } : null;
}

/// A node's readings, without the one the diagram is drawn by.
function readingRows(id        , drawn        )        {
  const held = readings?.byNode.get(id) || [];
  const rows = READINGS
    .map(([metric, label]) => ({ label, r: held.find((x     ) => x.metric === metric) }))
    .filter(x => x.r && x.r.metric !== drawn)
    .map(({ label, r }) => el('div', { class: 'nh-row' },
      el('span', { class: 'nh-name', text: label }),
      el('span', { class: 'nh-num', text: formatMeasure(r.value, r.units || '') })));
  return rows.length ? [el('div', { class: 'nh-head', text: 'Readings' }), ...rows] : [];
}

// ── sunburst.ts ─────────────────────────────────────────────────
// The flow as a sunburst: where the power goes, as rings.
//
// The centre is the hub the supply converges on — an inverter, a main panel — with a thin inner ring for the
// supply mix feeding it (solar against grid against battery). Each ring outward is one level of the
// hierarchy, and each arc's angle is its share of what its parent passes on. The Sankey answers "which way
// does it flow"; this answers "what is using it" at a glance, with the big consumers as the big arcs.

const SIZE = 720, C = SIZE / 2;
const HUB_R = 62, SUPPLY_R0 = 68, SUPPLY_R1 = 80, RING0 = 88;
const SUPPLY_FILL                         = { solar: SOURCE_COLOR.solar, grid: SOURCE_COLOR.grid, battery: SOURCE_COLOR.battery, generator: '#d9730d' };

/// Every arc, laid out: a child's angle is its share of what its parent passes on, measured against the
/// parent's scale, so a node that keeps some for itself leaves a gap at the end of its ring.
function layoutSunburst(nodes       , links       , hub               , dir               = 'out')                                                {
  const { top, total, depth } = flowTree(nodes, links, hub, dir);
  const arcs        = [];
  if (!(total > 0)) return { arcs, depth, total };
  const place = (t          , a0        , a1        ) => {
    if (a1 - a0 < 1e-4) return;
    arcs.push({ id: t.id, label: t.label, value: t.value, depth: t.depth, a0, a1, hue: t.branch, key: t.key, node: t });
    let a = a0;
    t.children.forEach(c => { const span = (a1 - a0) * c.value / t.scale; place(c, a, a + span); a += span; });
  };
  let a = 0;
  top.forEach(t => { const span = 2 * Math.PI * t.value / total; place(t, a, a + span); a += span; });
  return { arcs, depth, total };
}

const pt = (r        , a        ) => [C + r * Math.sin(a), C - r * Math.cos(a)];
const f2 = (n        ) => Math.round(n * 100) / 100;

function arcPath(r0        , r1        , a0        , a1        )         {
  // A full ring cannot be drawn as one arc; stop a hair short.
  const end = a1 - a0 >= 2 * Math.PI - 1e-6 ? a0 + 2 * Math.PI - 1e-4 : a1;
  const large = end - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = pt(r1, a0), [x1, y1] = pt(r1, end), [x2, y2] = pt(r0, end), [x3, y3] = pt(r0, a0);
  return `M${f2(x0)},${f2(y0)} A${r1},${r1} 0 ${large} 1 ${f2(x1)},${f2(y1)} L${f2(x2)},${f2(y2)} `
       + `A${r0},${r0} 0 ${large} 0 ${f2(x3)},${f2(y3)} Z`;
}

const BASE_SIZE = 11.5;
const MIN_SIZE = 8;

/// Light text on dark fills, dark text on light ones.
function labelInk(fill        )         {
  const m = /hsl\((-?[\d.]+)\s+([\d.]+)%\s+([\d.]+)%\)/.exec(fill);
  let r = 0.5, g = 0.5, b = 0.5;
  if (m) {
    const h = +m[1], sat = +m[2] / 100, l = +m[3] / 100, k = (n        ) => (n + h / 30) % 12;
    const a = sat * Math.min(l, 1 - l), ch = (n        ) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    [r, g, b] = [ch(0), ch(8), ch(4)];
  } else if (/^#[\da-f]{6}$/i.test(fill)) {
    [r, g, b] = [1, 3, 5].map(i => parseInt(fill.slice(i, i + 2), 16) / 255);
  }
  const lin = (c        ) => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return lum < 0.18 ? '#ffffff' : '#0b0e13';
}
const clipTo = (text        , n        ) => text.length > n ? text.slice(0, Math.max(3, n - 1)) + '…' : text;

function layoutLabel(label        , span        , mid        , rm        , depth        , size        )           {
  const charW = 0.59 * size, lineH = 1.19 * size;
  const across = Math.floor((depth - 8) / charW);
  const fits = (r        ) => Math.floor((span * r - 8) / charW);
  const along = fits(rm);
  let deg = (mid * 180 / Math.PI) - 90;
  if (deg > 90) deg -= 180;
  const midDeg = mid * 180 / Math.PI;
  const flip = midDeg > 90 && midDeg < 270;
  const out = (a         , lines          ) => ({ along: a, flip, deg, lines, size, lineH, room: a || span * innerR(rm, depth) >= lines.length * lineH + 1 });
  if (label.length <= across || along <= across || depth < lineH + 2) {
    if (label.length > across && span * innerR(rm, depth) >= 2 * lineH + 1) {
      const [a, b] = wrapWords(label, across);
      if (a) return out(false, b ? [a, clipTo(b, across)] : [a]);
    }
    return out(false, [clipTo(label, across)]);
  }
  if (label.length <= along || depth < 2 * lineH + 4) return out(true, [clipTo(label, along)]);
  const inner = fits(rm - lineH / 2);
  const [first, rest] = wrapWords(label, inner);
  if (!first) return out(true, [clipTo(label, along)]);
  return out(true, rest ? [first, clipTo(rest, inner)] : [first]);
}

const innerR = (rm        , depth        ) => rm - depth / 2;

/// The words that fit in `n` characters, and the rest.
function wrapWords(label        , n        )                   {
  const words = label.split(/\s+/);
  let first = '';
  while (words.length && (first ? first + ' ' + words[0] : words[0]).length <= n) first = first ? first + ' ' + words.shift() : words.shift() ;
  return [first, words.join(' ')];
}

/// An arc's label: across the ring, or curved along it (two lines when the ring is deep enough), whichever shows more.
/// The largest size down to the base that shows the whole label (one line, then two), then the same below the base
/// down to MIN_SIZE; else the smallest size that fits the slice, clipped. No lines when the slice is too thin for any size.
/// `flip` marks the lower half, where text along the arc runs the other way to stay upright.
function arcLabel(label        , span        , mid        , rm        , depth        , maxSize = BASE_SIZE)           {
  const whole = label.split(/\s+/).join(' ');
  const tries                             = [[1, maxSize, BASE_SIZE], [2, maxSize, BASE_SIZE], [1, BASE_SIZE - 0.5, MIN_SIZE], [2, BASE_SIZE - 0.5, MIN_SIZE]];
  for (const [lines, hi, lo] of tries) for (let size = hi; size >= lo; size -= 0.5) {
    const l = layoutLabel(label, span, mid, rm, depth, size);
    if (l.room && l.lines.length <= lines && l.lines.join(' ') === whole) return l;
  }
  for (let size = MIN_SIZE; size <= Math.min(maxSize, BASE_SIZE); size += 0.5) {
    const l = layoutLabel(label, span, mid, rm, depth, size);
    if (l.room) return l;
  }
  return { ...layoutLabel(label, span, mid, rm, depth, MIN_SIZE), lines: [] };
}

let labelPaths = 0;

/// A node opens only when there is something beneath it; opening a leaf would draw an empty diagram.
const opens = (links       , id        ) => links.some((l     ) => l.source === id && (l.value ?? 0) > 0);

function drawSunburst(nodes       , links       , opts              )             {
  const { hub, supply } = findHub(nodes, links);
  const dir = hub ? opts.dir || 'out' : 'out';
  const { arcs, depth, total } = layoutSunburst(nodes, links, hub, dir);
  const byId = new Map(nodes.map(n => [n.id, n]));
  const svg = svgEl('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, class: 'sunburst-svg', role: 'img' })       ;
  const defs = svgEl('defs', {});
  svg.appendChild(defs);
  const ringW = Math.max(26, Math.min(70, (C - 8 - RING0) / Math.max(1, depth)));
  const fmt = (v        ) => formatMeasure(v, opts.units);
  const hubNode = hub ? byId.get(hub) : null;
  const rootLabel = hubNode ? (hubNode.label || hub) : null;

  // The hub: what it is and what it carries, or what the pointer is on. Clicking it backs out a level.
  const disc = svgEl('circle', { cx: C, cy: C, r: HUB_R, class: 'sunburst-hub' });
  disc.addEventListener('click', () => opts.onOut());
  disc.appendChild(svgEl('title', {})).textContent = 'Back out a level';
  const name = svgEl('text', { x: C, y: C - 10, class: 'sunburst-hub-name' });
  const val = svgEl('text', { x: C, y: C + 12, class: 'sunburst-hub-value' });
  const share = svgEl('text', { x: C, y: C + 30, class: 'sunburst-hub-share' });
  const clip = (t        ) => t.length > 18 ? t.slice(0, 17) + '…' : t;
  const show = (label        , v        , note        ) => {
    name.textContent = clip(label); val.textContent = fmt(v); share.textContent = note;
  };
  const rest = () => show(rootLabel || 'Total', hubNode?.value ?? total, '');
  rest();

  const drawn                            = [];
  /// Hovering lights the arc, what it came from and what it feeds; the rest of the rings dim.
  const light = (key               ) => drawn.forEach(d => {
    const off = !!key && d.key !== key && !key.startsWith(d.key + '>') && !d.key.startsWith(key + '>');
    if (off) d.p.classList.add('is-dim'); else d.p.classList.remove('is-dim');
  });
  const hover = (p     , id        , key               , place           , note        ) => {
    p.addEventListener('mouseenter', (e     ) => {
      show(byId.get(id)?.label || id, place.value, note);
      light(key);
      if (opts.card) showNodeCard(opts.host, e, opts.card(id, place));
    });
    p.addEventListener('mousemove', (e     ) => moveNodeCard(e));
    p.addEventListener('mouseleave', () => { rest(); light(null); hideNodeCard(); });
  };

  // The supply mix: a thin ring just outside the hub.
  const supplyTotal = supply.reduce((s, id) => s + Math.max(0, byId.get(id)?.value ?? 0), 0);
  if (hub && dir === 'out' && supplyTotal > 0) {
    let a = 0;
    supply.forEach((id, i) => {
      const v = Math.max(0, byId.get(id)?.value ?? 0);
      if (!v) return;
      const span = 2 * Math.PI * v / supplyTotal;
      const kind = byId.get(id)?.kind;
      const p = svgEl('path', { d: arcPath(SUPPLY_R0, SUPPLY_R1, a, a + span), class: 'sunburst-supply', fill: SUPPLY_FILL[kind] || `hsl(${(i * 70 + 40) % 360} 75% 55%)` });
      p.dataset.node = id;
      p.addEventListener('click', (e     ) => { e.stopPropagation?.(); if (opens(links, id)) opts.onOpen(id); });
      hover(p, id, null, { value: v, total: supplyTotal, path: [], parentValue: null }, `${Math.round(100 * v / supplyTotal)}% of supply`);
      svg.appendChild(p);
      a += span;
    });
  }

  arcs.forEach(arc => {
    // Too thin to draw once the gap between arcs comes off: its parent's card lists it.
    const r0 = RING0 + (arc.depth - 1) * ringW, r1 = r0 + ringW - 2;
    if ((arc.a1 - arc.a0 - 0.004) * r0 < 3) return;
    const fill = treeFill(arc.node);
    const p = svgEl('path', { d: arcPath(r0, r1, arc.a0 + 0.002, arc.a1 - 0.002), fill, class: 'sunburst-arc' });
    p.dataset.node = arc.id;
    const leaf = dir === 'in' ? true : !opens(links, arc.id);
    if (leaf) p.classList.add('is-leaf');
    p.addEventListener('click', (e     ) => { e.stopPropagation?.(); if (!leaf) opts.onOpen(arc.id); });
    hover(p, arc.id, arc.key, {
      value: arc.value, total, path: treePath(arc.node, rootLabel),
      parentValue: arc.node.parent ? arc.node.parent.value : (hubNode?.value ?? total),
    }, `${Math.round(100 * arc.value / total)}% of total`);
    svg.appendChild(p);
    drawn.push({ p, key: arc.key });

    const mid = (arc.a0 + arc.a1) / 2, rm = (r0 + r1) / 2;
    const [x, y] = pt(rm, mid);
    const label = arcLabel(arc.label, arc.a1 - arc.a0, mid, rm, r1 - r0, arc.depth === 1 ? 16 : arc.depth === 2 ? 13.5 : BASE_SIZE);
    if (!label.lines.length || label.lines[0].length < 2) return;
    const style = `font-size:${label.size}px;fill:${labelInk(fill)}`;
    if (!label.along) {
      const t = svgEl('text', { x: f2(x), y: f2(y), class: 'sunburst-label', transform: `rotate(${f2(label.deg)} ${f2(x)} ${f2(y)})`, style });
      if (label.lines.length === 1) t.textContent = label.lines[0];
      else label.lines.forEach((line, i) => {
        const ts = svgEl('tspan', { x: f2(x), dy: f2(i ? label.lineH : -label.lineH / 2) });
        ts.textContent = line;
        t.appendChild(ts);
      });
      svg.appendChild(t);
      return;
    }
    // Upper line outward on the top half, inward on the bottom half, where the text runs the other way.
    const n = label.lines.length;
    label.lines.forEach((line, i) => {
      const off = (n - 1) / 2 - i;
      const r = rm + (label.flip ? -off : off) * label.lineH;
      const id = `sb-label-${++labelPaths}`;
      const a1 = arc.a0 + Math.min(arc.a1 - arc.a0, 2 * Math.PI - 0.02);
      const [sx, sy] = pt(r, label.flip ? a1 : arc.a0), [ex, ey] = pt(r, label.flip ? arc.a0 : a1);
      const large = a1 - arc.a0 > Math.PI ? 1 : 0;
      defs.appendChild(svgEl('path', { id, d: `M${f2(sx)},${f2(sy)} A${f2(r)},${f2(r)} 0 ${large} ${label.flip ? 0 : 1} ${f2(ex)},${f2(ey)}`, fill: 'none' }));
      const t = svgEl('text', { class: 'sunburst-label', style });
      const tp = svgEl('textPath', { href: `#${id}`, startOffset: '50%' });
      tp.textContent = line;
      t.appendChild(tp);
      svg.appendChild(t);
    });
  });

  // The hub on top, so the arcs cannot cover it.
  svg.append(disc, name, val, share);
  return svg;
}

// ── treemap.ts ──────────────────────────────────────────────────
// The flow as a treemap: every consumer a box, its area its share.
//
// The outer box is the hub the supply converges on; inside it each branch is a box, and inside each branch
// the boxes it feeds, down to the leaves. A node that keeps some for itself leaves that much of its box
// empty. Where the sunburst shows the hierarchy's shape, this is for comparing: forty loads side by side,
// the big ones big, every label horizontal.

/// Squarified treemap (Bruls, Huizing, van Wijk): lay the items, largest first, in rows along the shorter
/// side, adding to a row while doing so keeps its boxes closer to square.
function squarify   (items                             , r        )                           {
  const out                           = [];
  let rest = items.filter(i => i.area > 0).sort((a, b) => b.area - a.area);
  let { x, y, w, h } = r;
  const worst = (row                    , side        ) => {
    const s = row.reduce((t, i) => t + i.area, 0);
    const mx = Math.max(...row.map(i => i.area)), mn = Math.min(...row.map(i => i.area));
    return Math.max(side * side * mx / (s * s), (s * s) / (side * side * mn));
  };
  while (rest.length && w > 0 && h > 0) {
    const side = Math.min(w, h);
    const row = [rest[0]];
    let i = 1;
    while (i < rest.length && worst([...row, rest[i]], side) <= worst(row, side)) row.push(rest[i++]);
    rest = rest.slice(i);
    const s = row.reduce((t, it) => t + it.area, 0);
    if (w >= h) {
      const cw = Math.min(w, s / h);
      let yy = y;
      row.forEach(it => { const hh = it.area / cw; out.push({ item: it.item, r: { x, y: yy, w: cw, h: hh } }); yy += hh; });
      x += cw; w -= cw;
    } else {
      const rh = Math.min(h, s / w);
      let xx = x;
      row.forEach(it => { const ww = it.area / rh; out.push({ item: it.item, r: { x: xx, y, w: ww, h: rh } }); xx += ww; });
      y += rh; h -= rh;
    }
  }
  return out;
}

const TM_HEAD = 20, TM_PAD = 3;

/// Every box, laid out in a W×H frame: the root, then each node inside its parent's box under its header.
function layoutTreemap(nodes       , links       , W        , H        , dir               = 'out')
                                                                                                                                                   {
  const { hub } = findHub(nodes, links);
  const { top, total } = flowTree(nodes, links, hub, hub ? dir : 'out');
  const cells                                                = [];
  /// What a node keeps rather than passes on: the empty part of its box.
  const rests                                 = [];
  const root         = { x: 0, y: 0, w: W, h: H };
  const inner = (r        )         => ({ x: r.x + TM_PAD, y: r.y + TM_HEAD, w: r.w - 2 * TM_PAD, h: r.h - TM_HEAD - TM_PAD });
  /// A set of siblings in a box, measured against `scale`; what they leave over stays empty.
  const fill = (kids            , scale        , r        ) => {
    if (r.w < 4 || r.h < 4 || !(scale > 0)) return;
    const area = r.w * r.h;
    const passed = kids.reduce((s, k) => s + k.value, 0);
    const items                                            = kids.map(k => ({ area: area * k.value / scale, item: k }));
    if (scale - passed > 1e-9) items.push({ area: area * (scale - passed) / scale, item: null });
    squarify(items, r).forEach(({ item, r: cr }) => {
      if (!item) { if (cr.w >= 3 && cr.h >= 3) rests.push({ r: cr, value: scale - passed }); return; }
      if (cr.w < 3 || cr.h < 3) return;
      // Room for a header and something beneath it: nest. Otherwise the box is drawn whole, a leaf here.
      const nested = item.children.length > 0 && cr.w > 56 && cr.h > TM_HEAD + 22;
      cells.push({ t: item, r: cr, nested });
      if (nested) fill(item.children, item.scale, inner(cr));
    });
  };
  fill(top, total, inner(root));
  return { root, hub, total, cells, rests };
}

function drawTreemap(nodes       , links       , opts                                                   )              {
  const W = Math.max(320, opts.width || 1000);
  // A phone is taller than wide; a desktop pane is wide, and never taller than the screen can show.
  const H = opts.height ?? (W < 640 ? Math.round(W * 1.35) : Math.round(Math.min(W * 0.58, 700)));
  const { root, hub, total, cells, rests } = layoutTreemap(nodes, links, W, H, opts.dir);
  const inward = !!hub && opts.dir === 'in';
  const byId = new Map(nodes.map(n => [n.id, n]));
  const fmt = (v        ) => formatMeasure(v, opts.units);
  const hubNode = hub ? byId.get(hub) : null;
  const rootLabel = hubNode ? (hubNode.label || hub) : null;
  const box = el('div', { class: 'treemap' })               ;
  box.style.aspectRatio = `${W} / ${H}`;
  const at = (c     , r        ) => {
    c.style.left = `${(100 * r.x / W).toFixed(3)}%`; c.style.top = `${(100 * r.y / H).toFixed(3)}%`;
    c.style.width = `${(100 * r.w / W).toFixed(3)}%`; c.style.height = `${(100 * r.h / H).toFixed(3)}%`;
  };

  // The root: the hub, whose header backs out a level.
  const head = el('div', { class: 'treemap-root' },
    el('span', { class: 'treemap-name', text: rootLabel || 'Total' }),
    el('span', { class: 'treemap-val', text: fmt(hubNode?.value ?? total) }));
  head.title = 'Back out a level';
  head.onclick = () => opts.onOut();
  at(head, root);
  box.appendChild(head);

  cells.forEach(({ t, r, nested }) => {
    const leaf = inward || !opens(links, t.id);
    const c = el('div', { class: 'treemap-cell' + (nested ? ' is-nested' : '') + (leaf ? ' is-leaf' : '') });
    c.dataset.node = t.id;
    c.style.background = treeFill(t);
    at(c, r);
    // What fits: a name on one line, the value beneath it when there is height for it.
    if (r.h >= 15 && r.w >= 28) {
      c.appendChild(el('span', { class: 'treemap-name', text: t.label }));
      if (nested || r.h >= 34) c.appendChild(el('span', { class: 'treemap-val', text: fmt(t.value) }));
    }
    c.addEventListener('click', (e     ) => { e.stopPropagation?.(); if (!leaf) opts.onOpen(t.id); });
    const place = { value: t.value, total, path: treePath(t, rootLabel), parentValue: t.parent ? t.parent.value : (hubNode?.value ?? total) };
    c.addEventListener('mouseenter', (e     ) => { if (opts.card) showNodeCard(opts.host, e, opts.card(t.id, place)); });
    c.addEventListener('mousemove', (e     ) => moveNodeCard(e));
    c.addEventListener('mouseleave', () => hideNodeCard());
    box.appendChild(c);
  });
  // Over their parents' boxes, which they sit inside.
  rests.forEach(({ r, value }) => {
    const c = el('div', { class: 'treemap-rest' });
    at(c, r);
    if (r.h >= 15 && r.w >= 60) c.appendChild(el('span', { class: 'treemap-name', text: inward ? 'unaccounted' : 'not passed on' }));
    if (r.h >= 30 && r.w >= 40) c.appendChild(el('span', { class: 'treemap-val', text: fmt(value) }));
    c.title = inward ? `${fmt(value)} not accounted for by its feeders` : `${fmt(value)} not passed on to anything drawn here`;
    box.appendChild(c);
  });
  return box;
}

// ── power-map.ts ────────────────────────────────────────────────
// Power map: which outlet feeds which device.

/// Map direction; auto picks the larger.

/// The most a circuit may carry, in amps.

/// Share of its circuit's rating a cable carries; null when there is none.
function pmLoad(map       , e        , ratings                       )                {
  if (e.series) return null;
  const share = (v               , r          ) => v == null ? null : Math.abs(v) / r.amps;
  const into = ratings.get(e.to), from = ratings.get(e.from);
  if (into) return share(map.nodes.find(n => n.id === e.to)?.value ?? null, into);
  return from && map.nodes.find(n => n.id === e.from)?.kind === 'breaker' ? share(e.value, from) : null;
}
const PM_LOAD                             = [[0.8, 'var(--bad)', '80% and over'], [0.6, 'var(--warn)', '60% to 80%'], [0, 'var(--good)', 'Under 60%']];
function pmLoadTint(share               )         { return share == null ? 'var(--muted)' : PM_LOAD.find(([from]) => share >= from) [1]; }

const pmPlainOutlet = (label        ) => /^outlet[\s_#-]*\d*$/i.test(label.trim());
const pmWorst = (all            )           => {
  if (!all.length) return 'none';
  if (all.includes('bad')) return 'bad';
  if (all.every(s => s === all[0])) return all[0];
  return 'warn';
};

/// Cards and cables for a flow graph. `wiring` adds the links at zero.
function powerMap(graph     , devices       , wiring        = [], metric = 'realpower')        {
  const outlets = new Map             (), pdus = new Map             ();
  (devices || []).forEach((d     ) => {
    pdus.set(d.node, d);
    (d.outlets || []).forEach((o     ) => outlets.set(o.node, { ...o, stale: d.stale }));
  });
  const all = new Map             ((graph.nodes || []).map((n     ) => [n.id, n]));
  const links = (graph.links || []).filter((l     ) => all.has(l.source) && all.has(l.target) && !l.unaccounted);
  const pair = (l     ) => l.source + '\n' + l.target;
  const linked = new Set(links.map(pair));
  wiring.forEach((l     ) => {
    if (all.has(l.source) && all.has(l.target) && !linked.has(pair(l))) links.push({ source: l.source, target: l.target, value: 0, known: true });
  });
  links.sort((a     , b     ) => pair(a) < pair(b) ? -1 : 1);
  const out = new Map               (), into = new Map               ();
  links.forEach((l     ) => {
    out.set(l.source, [...(out.get(l.source) || []), l]);
    into.set(l.target, [...(into.get(l.target) || []), l]);
  });

  const statusOf = (n     )                                      => {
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
  const passes = (n     ) => n.kind === 'outlet' && (into.get(n.id) || []).length === 1
    && (out.get(n.id) || []).length === 1;

  const cards = new Map                (), cardOf = new Map                ();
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
    const down = (x          ) => x === 'off' || x === 'none';
    held.note = merged === 'warn' && down(held.status) !== down(s.status) ? 'One feed down' : held.note || s.note;
    held.status = merged;
  });

  const edges           = [];
  links.forEach((l     ) => {
    const s = all.get(l.source), t = all.get(l.target);
    if (passes(t)) return;
    const via = passes(s) ? s : t.kind === 'outlet' ? t : null;
    const from = passes(s) ? cardOf.get(into.get(s.id) [0].source) : cardOf.get(l.source);
    const to = cardOf.get(l.target);
    if (!from || !to || from === to) return;
    const o = via && outlets.get(via.id);
    edges.push({
      from, to, value: via ? via.value ?? null : l.known === false ? null : l.value,
      outlet: via ? o?.number ?? (Number(/:(\d+)$/.exec(via.id)?.[1] ?? NaN) + 1 || undefined) : undefined,
      outletId: via?.id, status: via ? statusOf(via).status : l.known === false ? 'none' : 'on',
    });
  });

  const order = new Map(wiring.map((l     , i        ) => [pair(l), i]                    ));
  cards.forEach(string => {
    if (string.node?.inputWiring !== 'series') return;
    const panels = edges.filter(e => e.to === string.id && !edges.some(x => x.to === e.from) && edges.filter(x => x.from === e.from).length === 1);
    if (panels.length < 2) return;
    const rank = (e        ) => order.get(e.from + '\n' + e.to) ?? Infinity, name = (e        ) => cards.get(e.from) .label;
    panels.sort((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b)) || name(a).localeCompare(name(b), undefined, { numeric: true }));
    string.series = panels.map(e => e.from);
    // Series inputs share current; their watts add up.
    const amps = /^current/.test(metric), seen           = [];
    const known = panels.map(e => e.value).filter((v)              => v != null);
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
function pmWrap(label        )           {
  const max = Math.floor(PM_TEXT_W / PM_CHAR);
  const cut = (s        ) => s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
  if (label.length <= max) return [label];
  const at = Math.max(label.lastIndexOf(' ', max), label.lastIndexOf('-', max - 1) + 1, label.lastIndexOf('_', max - 1) + 1);
  const head = at > 0 ? label.slice(0, at).trimEnd() : label.slice(0, max);
  return [head, cut(label.slice(head.length).trim())];
}

/// Weighted least-squares positions, in order, with minimum gaps.
function pmSpread(want          , gap          , weight          )           {
  const off           = [];
  want.forEach((_, i) => off.push(i ? off[i - 1] + gap[i] : 0));
  const blocks                                             = [];
  want.forEach((w, i) => {
    blocks.push({ sum: (w - off[i]) * weight[i], mass: weight[i], n: 1 });
    while (blocks.length > 1 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].mass > blocks[blocks.length - 1].sum / blocks[blocks.length - 1].mass) {
      const b = blocks.pop() , a = blocks[blocks.length - 1];
      a.sum += b.sum; a.mass += b.mass; a.n += b.n;
    }
  });
  const at           = [];
  blocks.forEach(b => { for (let i = 0; i < b.n; i++) at.push(b.sum / b.mass + off[at.length]); });
  return at;
}

const PM_GAP = 28, PM_PILL_W = 128, PM_PILL_H = 22, PM_ROWS = 5, PM_HEAD = 24, PM_PAD = 14, PM_SIDE = 64, PM_FRAME = 58, PM_LINK = 12;
const PM_CABLE_MIN = 1.5, PM_CABLE_MAX = 34;

/// Cable width by load; the largest is `widest`.
const pmCable = (v               , widest        ) =>
  v == null || v <= 0 ? 1.2 : Math.max(PM_CABLE_MIN, PM_CABLE_MAX * Math.min(1, v / widest));
const pmRoom = (e        ) => (e.room ?? 2) + 3;
const pmSum = (v          ) => v.reduce((a, b) => a + b, 0);

/// The map split into the parts no cable joins.
function pmParts(map       )          {
  const root = new Map(map.nodes.map(n => [n.id, n.id]));
  const top = (id        )         => { while (root.get(id) !== id) id = root.get(id) ; return id; };
  map.edges.forEach(e => root.set(top(e.from), top(e.to)));
  const parts = new Map               ();
  map.nodes.forEach(n => {
    if (!parts.has(top(n.id))) parts.set(top(n.id), { nodes: [], edges: [] });
    parts.get(top(n.id)) .nodes.push(n);
  });
  map.edges.forEach(e => parts.get(top(e.from)) .edges.push(e));
  return [...parts.values()];
}

const PM_IN = 'port-in', PM_OUT = 'port-out';
const pmIsPort = (n        ) => n.kind === PM_IN || n.kind === PM_OUT;
/// Box `w` by `h` holding a `cw` by `ch` card, offset `c` and `inset`. `pin`/`pout`: cable ends. `slides`: exit can move.

/// Import and battery left of a node, export right. `loads`: nodes fed only by one of them.

/// `across` sizes are turned: `w` is the card's height.
function pmCardSize(n        , edges          , least = n.least || 0, across = false) {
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
function pmGroups(map       , within               )                                         {
  const nodes = map.nodes.filter(n => !pmIsPort(n)), byId = new Map(map.nodes.map(n => [n.id, n]));
  const kids = new Map                  (map.nodes.map(n => [n.id, []])), feeders = new Map                  (map.nodes.map(n => [n.id, []]));
  map.edges.forEach(e => { kids.get(e.from) .push(e.to); feeders.get(e.to) .push(e.from); });
  const grow = (ids             , joins                        ) => {
    for (let size = -1; size !== ids.size;) { size = ids.size; nodes.forEach(n => { if (!ids.has(n.id) && joins(n)) ids.add(n.id); }); }
    return ids;
  };
  const found            = [];
  if (within == null) {
    const all = (ids          , set             ) => ids.length > 0 && ids.every(i => set.has(i));
    const ids              = new Set(nodes.filter(n => n.kind === 'solar').map(n => n.id));
    if (ids.size) grow(ids, n => !PM_WIRING.includes(n.kind) && kids.get(n.id) .length > 0 && (all(kids.get(n.id) , ids) || all(feeders.get(n.id) , ids)));
    if (ids.size > 1 && !nodes.some(n => n.series && n.series.length + 1 === ids.size)) found.push({ id: 'region:solar', title: 'Solar', kind: 'solar', ids });
  }
  /// A node and all that feeds only it.
  const supply = (id        ) => {
    const ids = new Set([id]);
    return grow(ids, f => !PM_SOURCES.includes(f.kind) && kids.get(f.id) .length > 0 && kids.get(f.id) .every(k => ids.has(k)));
  };
  const parallel = nodes.filter(n => n.id !== within && n.node?.inputWiring === 'parallel' && feeders.get(n.id) .length > 1);
  parallel.forEach(n => {
    const ids = supply(n.id);
    found.push({ id: 'region:' + n.id, title: `${feeders.get(n.id) .length} in parallel`, kind: [...ids].some(id => byId.get(id) .kind === 'solar') ? 'solar' : n.kind, ids });
  });
  // A node on one string is kept level with those on several.
  if (parallel.length) nodes.filter(n => feeders.get(n.id) .length === 1 && byId.get(feeders.get(n.id) [0]) .series)
    .forEach(n => found.push({ id: 'supply:' + n.id, title: '', kind: n.kind, ids: supply(n.id), bare: true }));
  nodes.filter(n => n.series).forEach(n => found.push({ id: 'region:' + n.id, title: '', kind: n.kind, ids: new Set([n.id, ...n.series ]), string: n }));
  if (within != null) nodes.filter(n => n.id !== within).forEach(n => {
    const own = feeders.get(n.id) .filter(f => !pmIsPort(byId.get(f) ) && !feeders.get(f) .length && kids.get(f) .length === 1);
    if (own.length > 2) found.push({ id: 'region:' + n.id, title: '', kind: n.kind, ids: new Set([n.id, ...own]) });
  });
  const loads = (root        ) => {
    const ids = new Set([root.id]);
    return grow(ids, n => ![...PM_SOURCES, 'solar', 'inverter'].includes(n.kind) && feeders.get(n.id) .length > 0 && feeders.get(n.id) .every(f => ids.has(f)));
  };
  found.push(...nodes.filter(n => (n.kind === 'panel' || n.kind === 'pdu') && n.id !== within)
    .map(n => ({ id: 'region:' + n.id, title: n.kind === 'panel' ? n.label : '', kind: n.kind, root: n.id, ids: loads(n) }))
    .filter(g => g.ids.size > 2).sort((a, b) => b.ids.size - a.ids.size));

  // Boxed nodes must not feed one another in a circle.
  const loops = (groups           ) => {
    const seat = new Map                ();
    groups.forEach(g => g.ids.forEach(id => seat.set(id, g.id)));
    const next = new Map                     (), state = new Map                ();
    map.edges.forEach(e => {
      const a = seat.get(e.from) || e.from, b = seat.get(e.to) || e.to;
      if (a !== b) next.set(a, (next.get(a) || new Set()).add(b));
    });
    const visit = (id        )          => {
      if (state.get(id)) return state.get(id) === 1;
      state.set(id, 1);
      const round = [...next.get(id) || []].some(visit);
      state.set(id, 2);
      return round;
    };
    return [...next.keys()].some(visit);
  };
  const groups            = [], taken = new Set        ();
  found.forEach(g => {
    if (within != null && !g.string && g.ids.size === nodes.length) return;
    if ([...g.ids].some(id => taken.has(id)) || loops([...groups, g])) return;
    groups.push(g);
    g.ids.forEach(id => taken.add(id));
  });

  const sides           = [];
  if (within == null) nodes.filter(n => PM_SOURCES.includes(n.kind)).forEach(n => {
    const loads = kids.get(n.id) .filter(k => !kids.get(k) .length && feeders.get(k) .length === 1 && !PM_WIRING.includes(byId.get(k) .kind));
    const rest = [...kids.get(n.id) , ...feeders.get(n.id) ], own = rest.some(id => !loads.includes(id)) ? loads : [];
    const ends = new Set(rest.filter(id => !own.includes(id))), [of] = ends;
    if (ends.size !== 1 || PM_SOURCES.includes(byId.get(of) .kind) || (taken.has(of) && !groups.some(g => g.root === of))) return;
    const right = n.kind === 'grid' && !kids.get(n.id) .length, title = n.kind === 'battery' ? 'Battery' : right ? 'Grid export' : 'Grid import';
    let side = sides.find(s => s.of === of && s.title === title);
    if (!side) sides.push(side = { of, kind: n.kind, title, right, ids: [], loads: new Map() });
    side.ids.push(n.id);
    side.loads.set(n.id, own);
  });
  sides.sort((a, b) => b.title.localeCompare(a.title));
  return { groups, sides };
}

/// Joins turns, dropping repeats and points on a straight line.
function pmJoin(...legs              )             {
  const out             = [], same = (a        , b        ) => Math.abs(a - b) < 0.01;
  legs.flat().forEach(p => {
    const b = out[out.length - 1], a = out[out.length - 2];
    if (b && same(b[0], p[0]) && same(b[1], p[1])) return;
    if (a && ((same(a[0], b[0]) && same(b[0], p[0])) || (same(a[1], b[1]) && same(b[1], p[1])))) out.pop();
    out.push(p);
  });
  return out;
}

/// A plan with its two axes swapped.
function pmTurned(p        )         {
  const swap =                                                           (b   )    => ({ ...b, x: b.y, y: b.x, w: b.h, h: b.w });
  return {
    width: p.height, height: p.width, regions: p.regions.map(swap),
    box: new Map([...p.box].map(([id, b]) => [id, swap(b)])),
    routes: new Map([...p.routes].map(([e, r]) => [e, { ...r, x: r.y, y: r.x, turns: r.turns.map(([x, y]) => [y, x]) }])),
  };
}

/// Series inputs in a frame, row by row.
function pmString(string        , panels          , edges          , rows        , across         )         {
  const sizes = panels.map(n => pmCardSize(n, [])), w = Math.max(...sizes.map(s => s.w)), h = Math.max(...sizes.map(s => s.h));
  const cols = Math.ceil(panels.length / rows), dx = w + PM_LINK, dy = h + PM_LINK;
  const box = new Map               (), routes = new Map                 ();
  const width = Math.max((cols - 1) * dx + w + PM_PAD * 2, 250), height = PM_FRAME + (Math.ceil(panels.length / cols) - 1) * dy + h + PM_PAD;
  const most = Math.floor((width - 64) / PM_CHAR), label = string.label;
  box.set(string.id, { x: 0, y: 0, w: width, h: height, lines: [label.length > most ? label.slice(0, most - 1) + '…' : label] });
  panels.forEach((n, i) => {
    const row = Math.floor(i / cols), at = i % cols;
    box.set(n.id, { x: PM_PAD + (row % 2 ? cols - 1 - at : at) * dx, y: PM_FRAME + row * dy, w, h, lines: sizes[i].lines });
  });
  const side = (mine          , far         ) => {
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
    const a = box.get(e.from) , b = box.get(e.to) , x = a.x + w / 2, y = a.y + h / 2;
    const turns = a.y !== b.y ? [[x, a.y + h], [x, b.y]] : b.x > a.x ? [[a.x + w, y], [b.x, y]] : [[a.x, y], [b.x + w, y]];
    routes.set(e, { turns, x, y, row: 0 });
  });
  const plan = { width, height, box, routes, regions: [] };
  return across ? pmTurned(plan) : plan;
}

/// The map laid out left to right.
function pmAcross(map       , rows        )         {
  const { sides } = pmGroups(map, null), turned = new Map                ();
  const edges = map.edges.map(e => {
    if (!sides.some(s => !s.right && s.of === e.from && s.ids.includes(e.to))) return e;
    const back = { ...e, from: e.to, to: e.from };
    turned.set(back, e);
    return back;
  });
  const plan = pmLevel({ nodes: map.nodes, edges }, rows, null, false, 0, true);
  turned.forEach((e, back) => {
    const r = plan.routes.get(back) ;
    plan.routes.delete(back);
    plan.routes.set(e, { ...r, turns: [...r.turns].reverse() });
  });
  return pmTurned(plan);
}

/// Regions laid out separately, then placed as cards.
function pmLevel(map       , rows        , within               , inside = false, head = 0, across = false)         {
  const found = pmGroups(map, within), groups = found.groups, sides = across ? [] : found.sides;
  // Left to right, sources and exports are ordinary regions.
  if (across) found.sides.forEach(s => groups.push({ id: `region:${s.title.toLowerCase().replace(' ', '-')}:${s.of}`, title: s.title, kind: s.kind, ids: new Set([...s.ids, ...[...s.loads.values()].flat()]) }));
  if (!groups.length && !sides.length) return pmFlat(map, rows, new Map(), inside, head, across);
  const byId = new Map(map.nodes.map(n => [n.id, n]));
  const beside = new Set(sides.flatMap(s => [...s.ids, ...[...s.loads.values()].flat()])), aside = (e        ) => beside.has(e.from) || beside.has(e.to);
  const edges = map.edges.filter(e => !aside(e)), sideEdges = (s        ) => map.edges.filter(e => (e.from === s.of && s.ids.includes(e.to)) || (e.to === s.of && s.ids.includes(e.from)));
  const seat = new Map                 ();
  groups.forEach(g => g.ids.forEach(id => seat.set(id, g)));
  const least = (id        ) => Math.max(0, ...[true, false].map(right => pmSum(sides.filter(s => s.of === id && s.right === right).flatMap(sideEdges).map(pmRoom)) + 14));

  const inner = new Map(groups.map(g => {
    const nodes = map.nodes.filter(n => g.ids.has(n.id)).map(n => g.root === n.id ? { ...n, least: least(n.id) } : n), mine           = [];
    const ins = new Map                (), outs = new Map                ();
    edges.forEach((e, i) => {
      const a = g.ids.has(e.from), b = g.ids.has(e.to);
      if (!a && !b) return;
      if (a && b) { mine.push(e); return; }
      const port = { id: `port:${i}`, ids: [], label: '', kind: b ? PM_IN : PM_OUT, value: null, status: 'on'             };
      const leg = b ? { ...e, from: port.id } : { ...e, to: port.id, outlet: undefined };
      nodes.push(port); mine.push(leg);
      (b ? ins : outs).set(e, leg);
    });
    return [g, { plan: g.string ? pmString(g.string, g.string.series .map(id => byId.get(id) ), mine, rows, across) : pmLevel({ nodes, edges: mine }, rows, g.root ?? g.id, true, g.title ? PM_HEAD : 0, across), ins, outs }]         ;
  }));

  const outer        = {
    nodes: [...map.nodes.filter(n => !seat.has(n.id) && !beside.has(n.id)), ...groups.map(g => ({ id: g.id, ids: [], label: g.title || byId.get(g.root )?.label || g.id, kind: g.kind, value: null, status: 'on'             }))],
    edges: [],
  };
  const between = new Map                ();
  edges.forEach(e => {
    const a = seat.get(e.from), b = seat.get(e.to);
    if (a && a === b) return;
    const leg = { ...e, from: a?.id || e.from, to: b?.id || e.to, outlet: b ? undefined : e.outlet };
    outer.edges.push(leg); between.set(e, leg);
  });

  // The boxes on one side of a node, one above the other.
  const wingOf = (of                    , right         ) => {
    const mine = sides.filter(s => s.of === of && s.right === right);
    if (!mine.length) return undefined;
    const cards                                                                                                           = [], frames                                           = [];
    let y = 0;
    mine.forEach((side, k) => {
      const top = y + (k ? 16 : 0);
      y = top + PM_HEAD + PM_PAD;
      const add = (id        , x        , tall        , by         ) => {
        const size = pmCardSize(byId.get(id) , [], tall);
        cards.push({ id, side, x: PM_PAD + x, y, ...size, by });
        y += size.h + 14;
      };
      side.ids.forEach(id => {
        add(id, 0, pmSum(sideEdges(side).filter(e => e.from === id || e.to === id).map(pmRoom)) + 10);
        side.loads.get(id) .forEach(load => add(load, 26, 0, id));
      });
      frames.push({ side, y: top, h: y - top });
    });
    const w = Math.max(...cards.map(c => c.x + c.w)) + PM_PAD, mains = cards.filter(c => !c.by).map(c => c.y + c.h / 2);
    return { cards, frames, w, h: y, middle: pmSum(mains) / mains.length };
  };
  const wings = new Map                                                                                                           ();
  const units = new Map                ();
  const wrap = (id        , of                    , w        , h        , middle        , more                 ) => {
    const left = wingOf(of, false), right = wingOf(of, true), mine = [left, right].filter(b => !!b);
    const l = left ? left.w + PM_SIDE : 0, r = right ? right.w + PM_SIDE : 0;
    const inset = Math.max(0, ...mine.map(b => b .middle - middle));
    units.set(id, { w: l + w + r, h: Math.max(inset + h, ...mine.map(b => inset + middle - b .middle + b .h)), c: (l - r) / 2, cw: w, ch: h, inset, ...more });
    if (mine.length) wings.set(id, { of: of , left, right, middle });
  };
  inner.forEach(({ plan, ins, outs }, g) => {
    const pin = new Map                (), pout = new Map                (), half = plan.width / 2;
    ins.forEach((leg, e) => pin.set(outer.edges.indexOf(between.get(e) ), plan.routes.get(leg) .turns[0][0] - half));
    outs.forEach((leg, e) => pout.set(outer.edges.indexOf(between.get(e) ), plan.routes.get(leg) .turns.slice(-1)[0][0] - half));
    const root = g.root && plan.box.get(g.root);
    wrap(g.id, g.root, plan.width, plan.height, root ? root.y + root.h / 2 : 0, { pin, pout, slides: !!g.string });
  });
  const text = new Map                  ();
  sides.filter(s => !seat.has(s.of)).forEach(s => {
    if (units.has(s.of)) return;
    const size = pmCardSize(byId.get(s.of) , outer.edges, least(s.of));
    text.set(s.of, size.lines);
    wrap(s.of, s.of, size.w, size.h, size.h / 2, {});
  });

  const plan = pmFlat(outer, rows, units, inside, head, across);
  const box = new Map               (), routes = new Map                 (), regions             = [];
  const at = new Map                ();
  const shift = (turns            , b       ) => turns.map(([x, y]) => [x + b.x, y + b.y]);
  plan.box.forEach((b, id) => { if (!inner.has(groups.find(g => g.id === id) )) box.set(id, text.has(id) ? { ...b, lines: text.get(id)  } : b); });
  inner.forEach(({ plan: p }, g) => {
    const b = plan.box.get(g.id) ;
    at.set(g, b);
    if (!g.string && !g.bare) regions.push({ id: g.id, title: g.title, kind: g.kind, x: b.x, y: b.y, w: b.w, h: b.h });
    p.regions.forEach(r => regions.push({ ...r, x: r.x + b.x, y: r.y + b.y }));
    p.box.forEach((c, id) => { if (byId.has(id) && g.ids.has(id)) box.set(id, { ...c, x: c.x + b.x, y: c.y + b.y }); });
  });
  edges.forEach(e => {
    const a = seat.get(e.from), b = seat.get(e.to);
    if (a && a === b) {
      const r = inner.get(a) .plan.routes.get(e) , o = at.get(a) ;
      routes.set(e, { ...r, turns: shift(r.turns, o), x: r.x + o.x, y: r.y + o.y });
      return;
    }
    const mid = plan.routes.get(between.get(e) ) ;
    const first = a && inner.get(a) .plan.routes.get(inner.get(a) .outs.get(e) ) , last = b && inner.get(b) .plan.routes.get(inner.get(b) .ins.get(e) ) ;
    const turns = pmJoin(first && !a .string ? shift(first.turns, at.get(a ) ) : [], mid.turns, last ? shift(last.turns, at.get(b ) ) : []);
    const o = b && at.get(b) ;
    routes.set(e, last ? { ...last, turns, x: last.x + o .x, y: last.y + o .y } : { ...mid, turns });
  });
  wings.forEach(({ of: id, left, right, middle }, unit) => {
    const core = plan.box.get(unit) , of = box.get(id) ;
    [left, right].forEach((wing, k) => {
      if (!wing) return;
      const x = k ? core.x + core.w + PM_SIDE : core.x - PM_SIDE - wing.w, y = core.y + middle - wing.middle, bend = k ? core.x + core.w + PM_SIDE / 2 : core.x - PM_SIDE / 2;
      wing.frames.forEach(({ side, y: top, h }) => regions.push({ id: `region:${side.title.toLowerCase().replace(' ', '-')}:${unit}`, title: side.title, kind: side.kind, x, y: y + top, w: wing.w, h }));
      const linked = (c        ) => map.edges.filter(e => (e.from === c && e.to === id) || (e.to === c && e.from === id));
      let from = of.y + of.h / 2 - pmSum(wing.cards.filter(c => !c.by).flatMap(c => linked(c.id)).map(pmRoom)) / 2;
      wing.cards.forEach(c => {
        const b = { x: x + c.x, y: y + c.y, w: wing.w - c.x - PM_PAD, h: c.h, lines: c.lines };
        box.set(c.id, b);
        if (c.by) {
          const main = box.get(c.by) , down = main.x + 13;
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
function pmLayout(map       , paneW = 0, paneH = 0, direction              = 'down')           {
  if (!map.nodes.length) return { width: 0, height: 0, box: new Map(), routes: [], regions: [] };
  const parts = pmParts(map), scale = (w        , h        ) => paneW && paneH ? Math.min(paneW / w, paneH / h) : 1 / w;

  let best              = null;
  const ways = direction === 'auto' ? [false, true] : [direction === 'across'];
  for (const across of ways) for (let rows = 1; rows <= (paneW && paneH ? PM_ROWS : 1); rows++) {
    const all = parts.map(p => across ? pmAcross(p, rows) : pmLevel(p, rows, null));
    const widest = Math.max(...all.map(l => l.width)), total = all.reduce((sum, l) => sum + l.width, 0);
    for (let k = 0; k <= 12; k++) {
      const wrapAt = widest + (total - widest) * (paneW ? k / 12 : 1) + 1;
      const at                             = [];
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
  const plan = best , box = new Map               (), routeOf = new Map                 (), regions             = [];
  plan.all.forEach((l, i) => {
    const { x, y } = plan.at[i];
    l.box.forEach((b, id) => box.set(id, { ...b, x: b.x + x, y: b.y + y }));
    l.regions.forEach(r => regions.push({ ...r, x: r.x + x, y: r.y + y }));
    l.routes.forEach((r, e) => routeOf.set(e, { ...r, turns: r.turns.map(([a, b]) => [a + x, b + y]), x: r.x + x, y: r.y + y }));
  });
  return { width: plan.width, height: plan.height, box, routes: map.edges.map(e => routeOf.get(e) ), regions };
}

/// One level in layers, top to bottom. `units` have their own size.
function pmFlat(map       , rows        , units                     , inside         , head        , across         )         {
  const between = across ? 14 : PM_GAP, pillW = across ? PM_PILL_H : PM_PILL_W, pillH = across ? PM_PILL_W + 4 : PM_PILL_H, pillUp = across ? PM_PILL_W / 2 + 10 : 17;
  const over = across ? 0 : head, before = across ? head : 0;
  /// A load's place in its block; `dx` is where its cable enters.

  const box = new Map               ();
  if (!map.nodes.length) return { width: 0, height: 0, box, routes: new Map(), regions: [] };
  const kids = new Map                  (), feeders = new Map                  ();
  map.edges.forEach(e => {
    kids.set(e.from, [...(kids.get(e.from) || []), e.to]);
    feeders.set(e.to, [...(feeders.get(e.to) || []), e.from]);
  });

  const byId = new Map(map.nodes.map(n => [n.id, n]));
  const plain = (id        ) => !units.has(id) && !pmIsPort(byId.get(id) );
  const room = map.edges.map(pmRoom);
  const blockOf = new Map                (), blocks = new Map                  ();
  if (rows > 1) kids.forEach((_, from) => {
    const ends = map.edges.map((e, i) => i).filter(i => map.edges[i].from === from && plain(map.edges[i].to) && !kids.has(map.edges[i].to) && feeders.get(map.edges[i].to) .length === 1);
    if (ends.length < 4) return;
    ends.sort((a, b) => (map.edges[a].outlet ?? 0) - (map.edges[b].outlet ?? 0));
    blocks.set('block:' + from, ends);
    ends.forEach(i => blockOf.set(map.edges[i].to, 'block:' + from));
  });
  // The sources of one node stack above it the same way.
  if (rows > 1) feeders.forEach((_, to) => {
    const ends = map.edges.map((e, i) => i).filter(i => map.edges[i].to === to && plain(map.edges[i].from) && !feeders.has(map.edges[i].from) && kids.get(map.edges[i].from) .length === 1);
    if (ends.length < 4) return;
    const name = (i        ) => byId.get(map.edges[i].from) .label;
    ends.sort((a, b) => name(a).localeCompare(name(b), undefined, { numeric: true }));
    blocks.set('above:' + to, ends);
    ends.forEach(i => blockOf.set(map.edges[i].from, 'above:' + to));
  });
  const seat = (id        ) => blockOf.get(id) || id;

  const ins = map.nodes.filter(n => n.kind === PM_IN), outs = map.nodes.filter(n => n.kind === PM_OUT);
  const depth = new Map                (ins.map(n => [n.id, 0]));
  const down = (id        , seen             )         => {
    if (depth.has(id)) return depth.get(id) ;
    if (seen.has(id)) return 0;
    seen.add(id);
    const d = Math.max(ins.length ? 0 : -1, ...(feeders.get(id) || []).map(f => down(f, seen))) + 1;
    seen.delete(id);
    depth.set(id, d);
    return d;
  };
  map.nodes.forEach(n => down(n.id, new Set()));
  // A feeder sits just above the first thing it feeds.
  map.nodes.filter(n => n.kind !== PM_IN).sort((a, b) => depth.get(b.id)  - depth.get(a.id) ).forEach(n => {
    const under = (kids.get(n.id) || []).map(k => depth.get(k) );
    if (under.length) depth.set(n.id, Math.max(depth.get(n.id) , Math.min(...under) - 1));
  });

  const lowest = Math.max(...map.nodes.filter(n => n.kind !== PM_OUT).map(n => depth.get(n.id) ));
  outs.forEach(n => depth.set(n.id, lowest + 1));

  const layers           = Array.from({ length: Math.max(...depth.values()) + 1 }, () => []);
  const slot = new Map              (), lines = new Map                  ();
  const sizeOf = (n        ) => {
    if (pmIsPort(n)) { lines.set(n.id, []); return { w: Math.max(...map.edges.map((e, i) => e.from === n.id || e.to === n.id ? room[i] : 0)), h: 0 }; }
    const { lines: text, ...size } = pmCardSize(n, map.edges, undefined, across);
    lines.set(n.id, text);
    return size;
  };
  // Cables to lower rows use the gutter left of each column.
  const gutters = (ends          , cols        , skip        , from                         ) => {
    const count = Math.ceil(ends.length / cols), used = Array.from({ length: cols }, () => 0), dx = new Map                ();
    ends.map((i, k) => ({ i, col: k % cols, order: from(Math.floor(k / cols)) })).filter(e => e.order !== skip).sort((a, b) => a.order - b.order).forEach(({ i, col }) => {
      dx.set(i, -5 - used[col] - room[i] / 2);
      used[col] += room[i] + 1;
    });
    return { count, dx, gap: Math.max(between, ...used.map(u => u + 10)) };
  };
  const stack = (ends          ) => {
    const cells = new Map              (), sizes = ends.map(i => sizeOf(byId.get(map.edges[i].to) ));
    const w = Math.max(...sizes.map(s => s.w)), cols = Math.ceil(ends.length / rows);
    const { dx, gap } = gutters(ends, cols, 0, row => row), width = cols * (w + gap);
    const lead = ends.some(i => map.edges[i].outlet != null) ? 22 + pillH : 26;
    let y = 0;
    for (let at = 0; at < ends.length; at += cols) {
      const row = at / cols, mine = ends.slice(at, at + cols), h = Math.max(...sizes.slice(at, at + cols).map(s => s.h)), thick = Math.max(...mine.map(i => room[i]));
      if (row) y += lead + thick;
      mine.forEach((i, c) => {
        const x = c * (w + gap) + gap - width / 2;
        cells.set(i, { id: map.edges[i].to, x, y, w, h: sizes[at + c].h, dx: row ? x + dx.get(i)  : x + w / 2, turn: row ? y - lead - thick / 2 + 8 : 0 });
      });
      y += h;
    }
    return { w: width, h: y, cells };
  };
  const stackAbove = (ends          ) => {
    const outs = new Map              (), sizes = ends.map(i => sizeOf(byId.get(map.edges[i].from) ));
    const w = Math.max(...sizes.map(s => s.w)), h = Math.max(...sizes.map(s => s.h)), cols = Math.ceil(ends.length / rows);
    const count = Math.ceil(ends.length / cols), { dx, gap } = gutters(ends, cols, 0, row => count - 1 - row), width = cols * (w + gap);
    const lead = 18 + Math.max(...ends.map(i => room[i]));
    ends.forEach((i, k) => {
      const row = Math.floor(k / cols), up = count - 1 - row, x = (k % cols) * (w + gap) + gap - width / 2, y = row * (h + lead);
      outs.set(i, { id: map.edges[i].from, x, y, w, h, dx: up ? x + dx.get(i)  : x + w / 2, turn: up ? y + h + lead / 2 : 0 });
    });
    return { w: width, h: count * h + (count - 1) * lead, outs };
  };
  const place = (n        ) => {
    const id = seat(n.id), ends = blocks.get(id);
    if (slot.has(id)) return;
    const s       = { id, x: 0, card: true, ...(units.has(id) ? units.get(id)  : !ends ? sizeOf(n) : id.startsWith('above:') ? stackAbove(ends) : stack(ends)) };
    slot.set(id, s);
    layers[depth.get(n.id) ].push(s);
  };
  // Depth first, so what one node feeds starts out side by side.
  const walk = (id        ) => { if (slot.has(seat(id))) return; place(byId.get(id) ); (kids.get(id) || []).forEach(walk); };
  map.nodes.filter(n => !(feeders.get(n.id) || []).length).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })).forEach(n => walk(n.id));
  map.nodes.forEach(n => walk(n.id));

  const segs          = layers.map(() => []);
  const chains = map.edges.map((e, edge) => {
    const chain        = [];
    let at = slot.get(seat(e.from)) ;
    const last = depth.get(e.to) , end = slot.get(seat(e.to)) ;
    for (let d = depth.get(e.from) ; d < last; d++) {
      let to = end;
      if (d + 1 < last) { to = { id: `${edge}:${d}`, w: 10, h: 0, x: 0, card: false }; layers[d + 1].push(to); }
      const seg = { from: at, to, edge, sx: 0, tx: 0, lane: -1 };
      segs[d].push(seg); chain.push(seg);
      at = to;
    }
    return chain;
  });

  const mean = (v          ) => v.reduce((a, b) => a + b, 0) / v.length;
  /// Where a cable meets its slot, from the slot's middle.
  const offOut = (g     ) => (g.from.c || 0) + (g.from.pout?.get(g.edge) ?? 0);
  const offIn = (g     ) => (g.to.c || 0) + (g.to.pin?.get(g.edge) ?? 0);
  const near = (s      , d        , up         ) => up
    ? (segs[d - 1] || []).filter(g => g.to === s).map(g => g.from)
    : segs[d].filter(g => g.from === s).map(g => g.to);
  const crossings = () => segs.reduce((sum, list, d) => {
    const a = new Map(layers[d].map((s, i) => [s, i])), b = new Map((layers[d + 1] || []).map((s, i) => [s, i]));
    let n = 0;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++)
      if ((a.get(list[i].from)  - a.get(list[j].from) ) * (b.get(list[i].to)  - b.get(list[j].to) ) < 0) n++;
    return sum + n;
  }, 0);
  let best = layers.map(l => [...l]), fewest = crossings();
  for (let sweep = 0; sweep < 8 && fewest; sweep++) {
    const up = sweep % 2 === 0;
    for (let k = 1; k < layers.length; k++) {
      const d = up ? k : layers.length - 1 - k;
      const other = new Map(layers[up ? d - 1 : d + 1].map((s, i) => [s, i]));
      const key = new Map(layers[d].map((s, i) => { const n = near(s, d, up); return [s, n.length ? mean(n.map(x => other.get(x) )) : i]; }));
      layers[d].sort((a, b) => key.get(a)  - key.get(b) );
    }
    const now = crossings();
    if (now < fewest) { fewest = now; best = layers.map(l => [...l]); }
  }
  best.forEach((l, d) => { layers[d] = l; });

  const isPort = (s      ) => byId.has(s.id) && pmIsPort(byId.get(s.id) );
  const apart = (a      , b      ) => (a.w + b.w) / 2 + (isPort(a) && isPort(b) ? 3 : between);
  layers.forEach(l => l.forEach((s, i) => { s.x = i ? l[i - 1].x + apart(l[i - 1], s) : s.w / 2; }));
  const settle = (d        , up         ) => {
    const l = layers[d];
    const mine = l.map(s => (up ? segs[d - 1] || [] : segs[d]).filter(g => (up ? g.to : g.from) === s));
    const pull = (g     ) => room[g.edge] ** 2;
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
  const entry = (g     ) => g.to.x + offIn(g) + (g.to.cells?.get(g.edge)?.dx ?? 0);
  const leave = (g     ) => g.from.x + offOut(g) + (g.from.outs?.get(g.edge)?.dx ?? 0);
  const fan = (s      , list       , arriving         ) => {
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

  const routes            = map.edges.map(() => ({ turns: [], x: 0, y: 0, row: 0 }));
  // A block can overhang its layer when nothing is below.
  const held = new Set      ();
  for (;;) {
    const top           = [ins.length ? 0 : inside ? over + PM_PAD : 24], tall = layers.map(l => Math.max(0, ...l.map(s => s.cells && !held.has(s) ? Math.max(...[...s.cells.values()].filter(c => !c.turn).map(c => c.h)) : s.h)));
    const laneY             = [];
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
      const both = (g     , o     ) => (room[g.edge] + room[o.edge]) / 2;
      const spans = (g     , x        , by        ) => x > Math.min(g.sx, g.tx) - by && x < Math.max(g.sx, g.tx) + by;
      /// Cost of `g` above `o`: crossings and overlaps.
      const cost = (g     , o     ) => +spans(o, g.tx, both(g, o)) + +spans(g, o.sx, both(g, o)) + (Math.abs(g.tx - o.sx) < both(g, o) ? 3 : 0);
      const worse = bent.map(g => bent.map(o => g === o ? 0 : cost(o, g) - cost(g, o)));
      const clear = (g     , o     ) => Math.max(g.sx, g.tx) + both(g, o) + 6 < Math.min(o.sx, o.tx) || Math.max(o.sx, o.tx) + both(g, o) + 6 < Math.min(g.sx, g.tx);
      const put        = [], at = new Map(bent.map((g, i) => [g, i])), waiting = bent.map((_, i) => i);
      const owed = bent.map((_, i) => pmSum(worse.map(row => Math.max(0, row[i]))));
      while (waiting.length) {
        // Next: the cable that least needs another above it, longest first.
        const i = waiting.reduce((a, b) => owed[b] < owed[a] ? b : a), g = bent[i];
        waiting.splice(waiting.indexOf(i), 1);
        waiting.forEach(j => { owed[j] -= Math.max(0, worse[i][j]); });
        g.lane = Math.max(0, ...put.filter(o => worse[at.get(o) ][i] || !clear(g, o)).map(o => o.lane + 1));
        put.push(g);
      }
      const lanes = Math.max(0, ...put.map(g => g.lane + 1));

      // Pills above the card they feed, stacked to avoid overlap.
      const ends = list.filter(g => g.to.card && map.edges[g.edge].outlet != null && !g.to.cells?.get(g.edge)?.turn).sort((a, b) => a.tx - b.tx);
      const rowEnd           = [];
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

    const solid = new Map               ();
    layers.forEach((l, d) => l.filter(s => s.card).forEach(s => {
      const cells = s.cells || s.outs;
      if (cells) cells.forEach(c => box.set(c.id, { x: s.x + c.x, y: top[d] + c.y, w: c.w, h: c.h, lines: lines.get(c.id)  }));
      else box.set(s.id, { x: s.x + (s.c || 0) - (s.cw ?? s.w) / 2, y: top[d] + (s.inset || 0), w: s.cw ?? s.w, h: s.ch ?? s.h, lines: lines.get(s.id) || [] });
      solid.set(s.id, { x: s.x - s.w / 2, y: top[d], w: s.w, h: s.h, lines: [] });
    }));
    chains.forEach((chain, i) => {
      if (!chain.length) return;
      const pts             = [];
      chain.forEach((g, k) => {
        const d = depth.get(map.edges[i].from)  + k;
        const y1 = g.from.card ? top[d] + (g.from.inset || 0) + (g.from.ch ?? g.from.h) : top[d];
        pts.push([g.sx, y1]);
        if (g.sx !== g.tx) pts.push([g.sx, laneY[d][g.lane]], [g.tx, laneY[d][g.lane]]);
        pts.push([g.tx, top[d + 1] + (g.to.inset || 0)]);
      });
      const turns = pts.filter((p, k) => !k || k === pts.length - 1 || !(p[0] === pts[k - 1][0] && p[0] === pts[k + 1][0]));
      const exit = chain[0].from.outs?.get(i);
      if (exit) {
        const c = box.get(exit.id) , x = c.x + c.w / 2, y = c.y - exit.y + exit.turn;
        turns.splice(0, 1, [x, c.y + c.h], ...(exit.turn ? [[x, y], [chain[0].sx, y]] : []));
      }
      const end = chain[chain.length - 1], cell = end.to.cells?.get(i);
      const b = box.get(map.edges[i].to) ;
      if (cell?.turn) {
        const y = b.y - cell.y + cell.turn, x = b.x + b.w / 2;
        turns.splice(turns.length - 1, 1, [end.tx, y], [x, y], [x, b.y]);
      }
      routes[i] = { ...routes[i], turns, x: turns[turns.length - 1][0], y: b.y - pillUp - routes[i].row * pillH };
    });
    const hanging = layers.flatMap((l, d) => l.filter(s => s.cells && !held.has(s) && s.h > tall[d]).map(s => ({ s, x0: s.x - s.w / 2, x1: s.x + s.w / 2, y0: top[d] + tall[d], y1: top[d] + s.h + 12 })));
    const blocked = hanging.filter(({ s, x0, x1, y0, y1 }) => {
      const own = new Set([...s.cells .values()].map(c => c.id));
      const hits = (ax        , bx        , ay        , by        ) => Math.max(ax, bx) > x0 && Math.min(ax, bx) < x1 && Math.max(ay, by) > y0 && Math.min(ay, by) < y1;
      return [...solid].some(([id, b]) => id !== s.id && hits(b.x, b.x + b.w, b.y - 40, b.y + b.h))
        || map.edges.some((e, i) => !own.has(e.to) && routes[i].turns.some((p, k, t) => k > 0 && hits(p[0], t[k - 1][0], p[1], t[k - 1][1])));
    });
    if (blocked.length) { blocked.forEach(b => held.add(b.s)); continue; }
    return { width: Math.ceil(width), height: outs.length ? top[layers.length - 1] : Math.ceil(floor), box, routes: new Map(map.edges.map((e, i) => [e, routes[i]])), regions: [] };
  }
}

// ── map-view.ts ─────────────────────────────────────────────────
// Pan and zoom for a drawing placed by a transform, and the dots that run along its lines.

const PM_ZOOM_MIN = 0.1, PM_ZOOM_MAX = 4, PM_EDGE = 80;

/// The view that shows all of a `w` by `h` drawing in the pane, never smaller than `floor`; when it does not fit, `lead` is its left edge.
function pmWhole(w        , h        , paneW        , paneH        , floor = 0, lead = 0, most = 1.25)         {
  if (!w || !h || !paneW || !paneH) return { z: 1, x: 0, y: 0 };
  const z = Math.max(floor, Math.min(most, (paneW - 24) / w, (paneH - 24) / h));
  return { z, x: w * z < paneW ? (paneW - w * z) / 2 : 12 - lead * z, y: h * z < paneH ? (paneH - h * z) / 2 : 12 };
}

/// The view scaled by `factor` with the pane point (px, py) held still.
function pmZoomAt(v        , px        , py        , factor        )         {
  const z = Math.min(PM_ZOOM_MAX, Math.max(PM_ZOOM_MIN, v.z * factor)), k = z / v.z;
  return { z, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
}

/// Wheel and pinch zoom, drag to pan. `draw` gets each new view, `settled` runs when a gesture ends.
function attachMapView(pane     , w        , h        , floor        , lead        , draw                     , settled            , most         ) {
  let view         = { z: 1, x: 0, y: 0 }, goal = view, chosen = false, moving = false;
  let frame = 0, last = 0, quiet      = null;
  const raf = (globalThis       ).requestAnimationFrame;
  const size = () => ({ w: pane.clientWidth || 0, h: pane.clientHeight || 0 });
  const bound = (v        )         => {
    const p = size();
    if (!p.w || !p.h) return v;
    return { z: v.z, x: Math.min(p.w - PM_EDGE, Math.max(PM_EDGE - w * v.z, v.x)), y: Math.min(p.h - PM_EDGE, Math.max(PM_EDGE - h * v.z, v.y)) };
  };
  const step = (now        ) => {
    frame = 0;
    const part = 1 - Math.exp(-Math.min(50, now - last) / 45);
    last = now;
    const mix = (a        , b        ) => a + (b - a) * part;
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
  const go = (v        , glide         ) => {
    goal = bound(v);
    if (!moving) { moving = true; pane.classList.add('is-moving'); }
    if (!raf) { view = goal; draw(view); rest(); return; }
    if (!glide) view = goal;
    if (!frame) { last = performance.now() - 16; frame = raf(step); }
  };
  const jump = (v        ) => { view = goal = bound(v); draw(view); };
  const whole = () => { const p = size(); return pmWhole(w, h, p.w, p.h, chosen ? 0 : floor, lead, most); };
  const local = (e     ) => { const r = pane.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  const onWheel = (e     ) => {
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

  const pts = new Map                  ();
  let start                  = null, dragged = false;
  const onDown = (e     ) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!pts.size) dragged = false;
    pts.set(e.pointerId, local(e));
    start = local(e);
  };
  const onMove = (e     ) => {
    const was = pts.get(e.pointerId);
    if (!was) return;
    const now = local(e);
    if (!dragged && pts.size === 1 && start && Math.hypot(now[0] - start[0], now[1] - start[1]) < 4) return;
    if (!dragged) { dragged = true; try { pane.setPointerCapture?.(e.pointerId); } catch { /* the pointer is already up */ } }
    chosen = true;
    let next = { ...goal };
    if (pts.size === 2) {
      const other = [...pts.entries()].find(([id]) => id !== e.pointerId) [1];
      const before = Math.hypot(was[0] - other[0], was[1] - other[1]), after = Math.hypot(now[0] - other[0], now[1] - other[1]);
      if (before && after) next = pmZoomAt(next, (now[0] + other[0]) / 2, (now[1] + other[1]) / 2, after / before);
      next.x += (now[0] - was[0]) / 2; next.y += (now[1] - was[1]) / 2;
    } else { next.x += now[0] - was[0]; next.y += now[1] - was[1]; }
    pts.set(e.pointerId, now);
    go(next, false);
  };
  const onUp = (e     ) => { if (pts.delete(e.pointerId) && moving) rest(); };
  const onClick = (e     ) => { if (dragged) { dragged = false; e.stopPropagation(); e.preventDefault(); } };
  const onScroll = () => { pane.scrollLeft = 0; pane.scrollTop = 0; };

  const on                       = [['wheel', onWheel, { passive: false }], ['pointerdown', onDown, undefined], ['pointermove', onMove, undefined],
    ['pointerup', onUp, undefined], ['pointercancel', onUp, undefined], ['click', onClick, true], ['scroll', onScroll, undefined]];
  on.forEach(([type, fn, opts]) => pane.addEventListener(type, fn, opts));
  let ro      = null;
  try {
    ro = new (globalThis       ).ResizeObserver(() => jump(chosen ? view : whole()));
    ro.observe(pane);
  } catch { /* no ResizeObserver */ }

  jump(whole());
  return {
    view: () => view,
    chosen: () => chosen,
    busy: () => moving || pts.size > 0,
    fit: () => { go(whole(), true); chosen = false; },
    zoomBy: (factor        ) => { chosen = true; const p = size(); go(pmZoomAt(goal, p.w / 2, p.h / 2, factor), true); },
    /// Take up a view from before a redraw.
    restore: (v        ) => { chosen = true; jump(v); },
    /// Bring a point of the drawing into the pane.
    reveal: (x        , y        ) => {
      const p = size(), px = goal.x + x * goal.z, py = goal.y + y * goal.z;
      if (px > 40 && py > 40 && px < p.w - 40 && py < p.h - 40) return;
      chosen = true;
      go({ z: goal.z, x: p.w / 2 - x * goal.z, y: p.h / 2 - y * goal.z }, true);
    },
    detach: () => {
      on.forEach(([type, fn, opts]) => pane.removeEventListener(type, fn, opts));
      ro?.disconnect();
      clearTimeout(quiet);
      if (frame) (globalThis       ).cancelAnimationFrame?.(frame);
    },
  };
}

/// A line as points with the distance to each, its corners rounded by `r`.
function pmPath(turns            , r        )         {
  const pts             = [turns[0]];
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
const pmDotSpeed = (width        ) => 16 * Math.max(1, Math.round(Math.sqrt(width)));

/// Dots along the lines, on a canvas of their own so the drawing is not repainted.
function pmDots(canvas     , live               , lines                                         , view              ) {
  const g = canvas.getContext?.('2d'), raf = (globalThis       ).requestAnimationFrame;
  let frame = 0, last = 0, colour = '', stopped = false;
  const paint = (now        ) => {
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
  const tick = (now        ) => {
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
    stop: () => { stopped = true; if (frame) (globalThis       ).cancelAnimationFrame?.(frame); },
  };
}

// ── flow-map.ts ─────────────────────────────────────────────────
// Flow map: a card per node, with cables between them.

const PM_STATUS                           = { on: 'On', warn: 'Degraded', bad: 'Alarm', off: 'Off', none: 'No data' };
const PM_ICONS                         = {
  pdu: 'M13 3 6 13h5l-1 8 8-11h-6z',
  outlet: 'M9 3v5M15 3v5M6 8h12v4a6 6 0 0 1-12 0zM12 18v3',
  panel: 'M5 3h14v18H5zM12 3v18M8 8h1M8 12h1M8 16h1M15 8h1M15 12h1M15 16h1',
  breaker: 'M12 3v5M12 16v5M12 16 7 9M10 8h4M10 16h4',
  inverter: 'M3 5h18v14H3zM6 12c2-5 4-5 6 0s4 5 6 0',
  battery: 'M4 8h14v9H4zM18 11h2v3h-2M8 10v5M12 10v5',
  solar: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
  grid: 'M9 3h6l3 18M9 3 6 21M4 8h16M7 13h10M8 8l9 5M16 8l-9 5M7 13l11 8M17 13 6 21',
};

function makeFlowMap(menu     , active               , onStill            ) {
  const pair = (l     ) => l.source + '\n' + l.target;
  let now                     = null, key = '';
  let devices        = [], wiring        = [], devicesAt = 0, devicesFrom = '';
  let map        = { nodes: [], edges: [] };
  let ratings = new Map                  (), foot      = null;
  let drawn = '', find      = null, root      = null, stage      = null, banners      = null, zoom      = null, dots      = null;
  const inside = (r          , b       ) => b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h;
  let solar = new Set        ();
  let boxes                                     = new Map();
  let traced                = null, sought = '', widest = 0;
  /// Cable room, so cards move only when a load outgrows it.
  const rooms = new Map                ();
  /// Nodes and links already drawn, kept at zero.
  const seenNodes = new Map             (), seenLinks = new Map             ();
  const parts = { node: new Map             (), edge: []          };

  const reading = (v               ) => {
    if (v == null) return 'no data';
    const places = Math.abs(v) >= 10 ? 1 : /^(W|VA)$/.test(now .units) ? 10 : 100;
    return formatMeasure(Math.round(v * places) / places, now .units);
  };
  const feedsOf = (id        ) => map.edges.filter(e => e.to === id);
  const fedBy = (id        ) => map.edges.filter(e => e.from === id);
  const nameOf = (id        ) => map.nodes.find(n => n.id === id)?.label || id;

  const percent = (n        ) => {
    const r = now .load && ratings.get(n.id);
    return r && n.value != null && n.status !== 'none' ? `${Math.round(Math.abs(n.value) / r.amps * 100)}%` : '';
  };
  /// Under the name: what the cable's pill does not already say.
  const subOf = (n        )         => {
    const load = percent(n);
    if (load) return `${reading(n.value)} · ${load}`;
    if (n.series) return `${reading(n.value)} · ${n.series.length} in series`;
    if (n.value == null || n.status === 'none') return n.status === 'none' && n.note ? n.note : PM_STATUS.none;
    const feeds = feedsOf(n.id);
    if (n.kind !== 'outlet' || feeds.length !== 1 || feeds[0].outlet == null) return reading(n.value);
    const other = !now .live ? null : heldReading(n.ids[0], now .metric === 'energy_d' ? 'realpower' : 'energy_d');
    if (!other) return PM_STATUS[n.status];
    return formatMeasure(Math.round(other.value * 100) / 100, other.units) + (now .metric === 'energy_d' ? ' now' : ' today');
  };
  const pillOf = (e        ) => `Outlet ${e.outlet} · ${e.status === 'off' ? 'off' : reading(e.value)}`;
  const put = (g     , name        , value        ) => { if (g.getAttribute(name) !== value) g.setAttribute(name, value); };
  const sizeCables = () => {
    const most = Math.max(1e-9, ...map.edges.map(e => e.value ?? 0));
    if (most > widest || most < widest / 2) widest = most;
    const wide = map.edges.map(e => pmCable(e.value, widest)), keys = map.edges.map(e => [e.from, e.to, e.outlet].join('\n'));
    const tight = wide.some((w, i) => w > (rooms.get(keys[i]) ?? 0));
    if (tight) wide.forEach((w, i) => rooms.set(keys[i], Math.max(rooms.get(keys[i]) ?? 0, Math.min(34, Math.max(4, w * 1.6)))));
    map.edges.forEach((e, i) => { e.room = rooms.get(keys[i]); });
    return tight;
  };
  const tintOf = (n                    )         => !n ? KIND_COLOR.load
    : solar.has(n.id) ? SOURCE_COLOR.solar : sourceColor(n.kind, !fedBy(n.id).length) || KIND_COLOR[n.kind] || KIND_COLOR.load;
  /// Cable colour: its source, or the grid or battery it feeds.
  const cableTint = (e        ) => {
    if (now .load) return pmLoadTint(pmLoad(map, e, ratings));
    const [from, to] = [e.from, e.to].map(id => map.nodes.find(n => n.id === id));
    return tintOf(to?.kind === 'grid' || to?.kind === 'battery' ? to : from);
  };
  /// The cable ends at the arrowhead.
  const shape = (p     ) => {
    const t = p.turns              , [x, y] = t[t.length - 1], [a, b] = t[t.length - 2], leg = Math.hypot(x - a, y - b) || 1;
    const ux = (x - a) / leg, uy = (y - b) / leg, long = p.flowing ? Math.min(leg * 0.7, 5 + p.width * 0.4) : 0, half = p.width / 2 + 3;
    put(p.line, 'd', polyline([...t.slice(0, -1), [x - ux * long * 0.9, y - uy * long * 0.9]], 8 + p.width / 2));
    put(p.head, 'd', p.flowing ? `M${[[x, y], [x - ux * long - uy * half, y - uy * long + ux * half], [x - ux * long + uy * half, y - uy * long - ux * half]].map(q => q.map(v => v.toFixed(1)).join(',')).join('L')}Z` : '');
  };

  const trace = (ids                    ) => {
    if (!stage) return;
    stage.classList[ids ? 'add' : 'remove']('pm-focus');
    parts.node.forEach((p, id) => p.g.classList[ids?.has(id) ? 'add' : 'remove']('on-path'));
    parts.edge.forEach((p, i) => {
      if (!p) return;
      const e = map.edges[i], on = ids?.has(e.from) && ids.has(e.to) ? 'add' : 'remove';
      [p.g, p.tag].forEach(g => g?.classList[on]('on-path'));
    });
  };
  const lineage = (id        ) => {
    const seen = new Set([id]);
    const go = (at        , next                         , mine             ) => next(at).forEach(x => { if (!mine.has(x)) { mine.add(x); seen.add(x); go(x, next, mine); } });
    go(id, x => feedsOf(x).map(e => e.from), new Set([id]));
    go(id, x => fedBy(x).map(e => e.to), new Set([id]));
    return seen;
  };
  const refocus = ()           => {
    const q = sought.trim().toLowerCase(), tag = now?.tag?.toLowerCase();
    const having = (test                        ) => map.nodes.filter(test).map(n => n.id);
    const hits = q ? having(n => [n.label, ...n.ids].some(t => t.toLowerCase().includes(q))) : [];
    trace(q ? new Set(hits) : traced && parts.node.has(traced) ? lineage(traced)
      : tag ? new Set(having(n => (n.node?.tags || []).some((t        ) => t.toLowerCase() === tag))) : null);
    return hits;
  };
  const reveal = (id        ) => { const b = boxes.get(id); if (b) zoom?.reveal(b.x + b.w / 2, b.y + b.h / 2); };

  const cardRows = (n        , readings       )        => {
    const model = devices.find((d     ) => d.node === n.id)?.model;
    const row = (name        , value        ) => el('div', { class: 'nh-row' }, el('span', { class: 'nh-name', text: name }), el('span', { class: 'nh-num', text: value }));
    const rows        = [el('div', { class: 'nh-title', text: n.label })];
    rows.push(el('div', { class: 'nh-sub', text: [model || n.kind, n.ids.join(' · ')].join(' · ') }));
    if (n.description) rows.push(el('div', { class: 'nh-description', text: n.description }));
    rows.push(el('div', { class: 'nh-value' + (n.value == null ? ' nh-unknown' : ''), text: reading(n.value) }));
    const load = percent(n), limit = ratings.get(n.id);
    if (load) rows.push(row('Load', `${load} of ${limit .amps} A`),
      ...([['Breaker', limit .breaker], ['Wire', limit .wire]]                             ).filter(([, a]) => a != null).map(([name, a]) => row(name, `${a} A`)));
    if (n.note) rows.push(el('div', { class: 'nh-warn', text: n.note }));
    if (n.ids.length === 1) rows.push(...readings);
    if (n.series) {
      rows.push(el('div', { class: 'nh-head', text: `${n.series.length} in series` }), ...n.series.map(id => row(nameOf(id), reading(map.nodes.find(x => x.id === id)?.value ?? null))));
      return rows;
    }
    const feeds = feedsOf(n.id).filter(e => !e.series);
    if (feeds.length) rows.push(el('div', { class: 'nh-head', text: 'Fed by' }),
      ...feeds.map(e => row(nameOf(e.from) + (e.outlet != null ? ` · outlet ${e.outlet}` : ''), e.status === 'off' ? 'off' : reading(e.value))));
    return rows;
  };

  const say = (g     , text        ) => { if (g.textContent !== text) g.textContent = text; };

  /// Readings and states onto what is already drawn.
  const paint = () => {
    map.nodes.forEach(n => {
      const p = parts.node.get(n.id);
      if (!p) return;
      put(p.g, 'class', `pm-node is-${n.status}` + (p.g.classList.contains('on-path') ? ' on-path' : ''));
      put(p.g, 'style', `--pm-tint:${tintOf(n)}`);
      say(p.sub, subOf(n));
      put(p.g, 'aria-label', `${n.label}, ${[reading(n.value), percent(n)].filter(Boolean).join(', ')}, ${n.note || PM_STATUS[n.status]}`);
    });
    map.edges.forEach((e, i) => {
      const p = parts.edge[i];
      if (!p) return;
      // Links inside a series frame only show order.
      p.width = e.series ? 3 : pmCable(e.value, widest);
      p.flowing = !e.series && e.status !== 'off' && (e.value ?? 0) > 0;
      put(p.g, 'class', `pm-cable is-${e.status}` + (p.g.classList.contains('on-path') ? ' on-path' : ''));
      put(p.line, 'stroke-width', p.width.toFixed(1));
      put(p.g, 'style', `--pm-tint:${cableTint(e)}`);
      shape(p);
      if (!p.text) return;
      const text = pillOf(e), half = text.length * 3.35 + 9;
      say(p.text, text);
      put(p.pill, 'x', (p.x - half).toFixed(1));
      put(p.pill, 'width', (half * 2).toFixed(1));
    });
    dots?.wake();
  };
  const still = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const running = () => !!now?.animate && active() && !!root && !still();

  const legend = () => el('div', { class: 'pm-legend' },
    el('span', { class: 'pm-legend-item' }, el('span', { class: 'pm-key-cable' }), 'Width to scale'),
    ...(now .load ? [...PM_LOAD.map(([, colour, name]) => [name, colour]).reverse(), ['No rating', 'var(--muted)']]
      : [['Solar', SOURCE_COLOR.solar], ['Grid import', SOURCE_COLOR.grid], ['Grid export', SOURCE_COLOR.gridExport], ['Battery', SOURCE_COLOR.battery]])
      .map(([name, colour]) => el('span', { class: 'pm-legend-item' }, el('span', { class: 'pm-key-tint', style: { background: colour } }), name)),
    ...(Object.keys(PM_STATUS)              ).map(s => el('span', { class: 'pm-legend-item' }, el('span', { class: `pm-key is-${s}` }), PM_STATUS[s])));

  /// The card nearest the middle, kept still over a redraw.
  const centre = (v        , pane     , has                         ) => {
    const x = (pane.clientWidth / 2 - v.x) / v.z, y = (pane.clientHeight / 2 - v.y) / v.z;
    let best                = null, least = Infinity;
    boxes.forEach((b, id) => {
      const far = Math.hypot(b.x + b.w / 2 - x, b.y + b.h / 2 - y);
      if (far < least && has(id)) { least = far; best = id; }
    });
    return best                 ;
  };
  const redraw = () => {
    const pane = stage.children[0];
    const old = zoom?.chosen() ? { view: zoom.view()          , boxes, near: centre(zoom.view(), pane, id => map.nodes.some(n => n.id === id)) } : null;
    hideNodeCard();
    zoom?.detach(); dots?.stop();
    zoom = null; dots = null;
    parts.node.clear(); parts.edge = [];
    pane.innerHTML = '';
    const at = pmLayout(map, pane.clientWidth || 0, pane.clientHeight || 0, now .direction);
    boxes = at.box;
    solar = new Set(map.nodes.filter(n => at.regions.some(r => r.kind === 'solar' && inside(r, at.box.get(n.id) ))).map(n => n.id));
    const sheet = (cls        ) => svgEl('svg', { viewBox: `0 0 ${at.width} ${at.height}`, width: at.width, height: at.height, class: 'pm-svg ' + cls });
    const wires = sheet('pm-wires'), svg = sheet('pm-cards'), canvas = el('canvas', { class: 'pm-dots' });
    at.regions.forEach(r => {
      const g = svgEl('g', { class: 'pm-region', 'data-region': r.id, style: `--pm-tint:${r.kind === 'grid' ? 'var(--muted)' : KIND_COLOR[r.kind] || KIND_COLOR.load}` });
      g.append(svgEl('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: 12 }));
      if (r.title) {
        const title = svgEl('text', { class: 'pm-region-name', x: r.x + 14, y: r.y + 23 });
        title.textContent = r.title;
        g.append(title);
      }
      wires.appendChild(g);
    });
    map.edges.forEach((e, i) => {
      const r = at.routes[i];
      if (e.framed) { parts.edge.push(null); return; }
      const g = svgEl('g', { class: 'pm-cable', 'data-from': e.from, 'data-to': e.to });
      const line = svgEl('path', { class: 'pm-line' }), head = svgEl('path', { class: 'pm-head' });
      g.append(line, head);
      wires.appendChild(g);
      parts.edge.push({ g, line, head, turns: r.turns, x: r.x, path: pmPath(r.turns, 8 + (e.room ?? 0) / 2), width: 0, flowing: false });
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
    // Frames go beneath the cards in them.
    [...map.nodes.filter(n => n.series), ...map.nodes.filter(n => !n.series)].forEach(n => {
      const b = at.box.get(n.id) , h = n.series ? 51 : b.h, cy = b.y + h / 2, tx = b.x + 54, top = b.y + (h - 34 - b.lines.length * 17) / 2;
      const g = svgEl('g', { class: 'pm-node', 'data-node': n.id, tabindex: 0, role: 'button' });
      g.append(
        svgEl('rect', { class: 'pm-card' + (n.series ? ' pm-frame' : ''), x: b.x, y: b.y, width: b.w, height: b.h, rx: 9 }),
        svgEl('rect', { class: 'pm-bar', x: b.x + 6, y: b.y + 6, width: 5, height: h - 12, rx: 2.5 }),
        svgEl('rect', { class: 'pm-ring', x: b.x + 17, y: cy - 15, width: 30, height: 30, rx: 8 }),
        svgEl('path', { class: 'pm-icon', d: PM_ICONS[n.kind] || PM_ICONS.outlet, transform: `translate(${b.x + 22.4} ${cy - 9.6}) scale(.8)` }));
      b.lines.forEach((t, i) => {
        const text = svgEl('text', { class: 'pm-name', x: tx, y: top + 20 + i * 17 });
        text.textContent = t;
        g.appendChild(text);
      });
      const sub = svgEl('text', { class: 'pm-sub', x: tx, y: top + 21 + b.lines.length * 17 });
      g.appendChild(sub);
      const current = () => map.nodes.find(x => x.id === n.id) || n;
      const openMenu = (e     ) => { e.preventDefault?.(); e.stopPropagation?.(); hideNodeCard(); now .onMenu(e, current()); };
      g.addEventListener('mouseenter', (e     ) => { if (zoom?.busy()) return; const at = current(); now .onHover(e, at, readings => cardRows(at, readings)); });
      g.addEventListener('mousemove', moveNodeCard);
      g.addEventListener('mouseleave', hideNodeCard);
      g.addEventListener('click', (e     ) => openMenu(e));
      g.addEventListener('contextmenu', (e     ) => openMenu(e));
      g.addEventListener('focus', () => { if (g.matches?.(':focus-visible')) reveal(n.id); });
      g.addEventListener('keydown', (e     ) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const r = g.getBoundingClientRect();
        openMenu({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() });
      });
      svg.appendChild(g);
      parts.node.set(n.id, { g, sub });
    });
    pane.append(wires, canvas, svg);

    const first = Math.min(...[...boxes.values()].map(b => b.y));
    const lead = Math.min(...[...boxes.values()].filter(b => b.y < first + 60).map(b => b.x));
    dots = pmDots(canvas, running, () => parts.edge.filter(p => p?.flowing && (!stage.classList.contains('pm-focus') || p.g.classList.contains('on-path'))), () => zoom.view());
    const show = (v        ) => {
      const t = `translate(${v.x.toFixed(2)}px,${v.y.toFixed(2)}px) scale(${v.z.toFixed(4)})`;
      wires.style.transform = t; svg.style.transform = t;
      if (zoom) dots.follow();
    };
    zoom = attachMapView(pane, at.width, at.height, (pane.clientWidth || 0) < 700 ? 0.6 : 0, lead, v => { if (menu.isOpen()) menu.close(); hideNodeCard(); show(v); }, onStill, now .most);
    if (old) {
      const a = old.near && old.boxes.get(old.near), b = old.near && boxes.get(old.near), z = old.view.z;
      zoom.restore(a && b ? { z, x: old.view.x + (a.x - b.x) * z, y: old.view.y + (a.y - b.y) * z } : old.view);
    }
  };

  const build = (host     ) => {
    const pane = el('div', { class: 'pm-pane' });
    pane.addEventListener('click', () => { menu.close(); traced = null; refocus(); });
    pane.addEventListener('dblclick', () => now?.onOut());
    find = el('input', { type: 'text', class: 'pm-find', placeholder: 'Find…', 'aria-label': 'Find', value: sought });
    find.oninput = () => { sought = String(find.value || ''); const hits = refocus(); if (hits.length && sought) reveal(hits[0]); };
    const zb = (label        , title        , act            ) => { const b = btn(label); b.title = title; b.onclick = act; return b; };
    stage = el('div', { class: 'flow-stage' }, pane, menu.el, el('div', { class: 'flow-zoom pm-zoom' },
      zb('+', 'Zoom in', () => zoom?.zoomBy(1.4)), zb('−', 'Zoom out', () => zoom?.zoomBy(1 / 1.4)), zb('⤢', 'Fit to the page', () => zoom?.fit())));
    banners = el('div');
    foot = el('div');
    root = el('div', { class: 'flow-map' }, banners, stage, el('div', { class: 'pm-foot' }, foot, find));
    host.appendChild(root);
  };

  /// The graph, plus nodes that went quiet.
  const steady = (d             ) => {
    const nodes = new Map             (d.nodes.map(n => [n.id, n])), links = new Map             (d.links.filter(l => !l.unaccounted).map(l => [pair(l), l]));
    const poolNodes = new Map             (d.pool.nodes.map(n => [n.id, n])), poolLinks = new Map             (d.pool.links.filter(l => !l.unaccounted).map(l => [pair(l), l]));
    seenNodes.forEach((n, id) => { if (!nodes.has(id) && (poolNodes.has(id) || id.includes('#'))) nodes.set(id, poolNodes.get(id) || { ...n, value: 0 }); });
    seenLinks.forEach((l, k) => { if (!links.has(k) && nodes.has(l.source) && nodes.has(l.target)) links.set(k, poolLinks.get(k) || { ...l, value: 0, known: true }); });
    nodes.forEach((n, id) => seenNodes.set(id, n));
    links.forEach((l, k) => seenLinks.set(k, l));
    return { nodes: [...nodes.values()], links: [...links.values()] };
  };

  const render = () => {
    const d = now;
    if (!d || !root) return;
    map = powerMap(steady(d), d.live ? devices : [], wiring, d.metric);
    const tight = sizeCables();
    const layout = JSON.stringify([d.direction, map.nodes.map(n => [n.id, n.label, n.kind]), map.edges.map(e => [e.from, e.to, e.outlet])]);
    if (layout !== drawn || tight) { redraw(); drawn = layout; }
    paint();
    refocus();
  };

  const loadDevices = async () => {
    const path = now .devicesPath;
    if (path === devicesFrom && Date.now() - devicesAt < 5000) return;
    if (path !== devicesFrom) { devices = []; wiring = []; ratings = new Map(); }
    devicesAt = Date.now(); devicesFrom = path;
    const r = await api(path);
    if (!r.body?.ok || path !== devicesFrom) return;
    devices = r.body.devices || [];
    wiring = r.body.wiring || [];
    ratings = new Map((r.body.ratings || []).map((x          ) => [x.node, x]));
    if (zoom?.busy() || menu.isOpen()) return;
    render();
  };

  const forget = () => { key = ''; };
  return {
    /// Whether the map is already in the page.
    holds: (host     ) => !!root && host.contains(root),
    draw: (host     , d             ) => {
      if (!root || !host.contains(root)) { drop(); build(host); }
      if (d.key !== key) {
        if (key.split('\n')[0] !== d.key.split('\n')[0]) traced = null;
        key = d.key;
        seenNodes.clear(); seenLinks.clear(); rooms.clear(); widest = 0;
      }
      if (d.load !== now?.load || !foot.children.length) { now = d; foot.innerHTML = ''; foot.appendChild(legend()); }
      now = d;
      banners.innerHTML = '';
      if (d.banner) banners.appendChild(d.banner);
      render();
      loadDevices();
      if (d.live) d.readings(paint);
      return map;
    },
    /// The next draw starts from what the filters leave.
    forget,
    drop: () => drop(),
    fit: () => zoom?.fit(),
    /// The scale a graph would be drawn at.
    scaleFor: (nodes       , links       , d                                           )         => {
      const pane = stage?.children[0], w = pane?.clientWidth || 0, h = pane?.clientHeight || 0;
      if (!w || !h) return 1;
      const trial = powerMap({ nodes, links }, devices, wiring, d.metric), most = Math.max(1e-9, ...trial.edges.map(e => e.value ?? 0));
      trial.edges.forEach(e => { e.room = Math.min(34, Math.max(4, pmCable(e.value, most) * 1.6)); });
      const at = pmLayout(trial, w, h, d.direction);
      return pmWhole(at.width, at.height, w, h, 0, 0, Infinity).z;
    },
    chosen: () => !!zoom?.chosen(),
    scale: () => zoom ? zoom.view().z : 1,
    busy: () => !!zoom?.busy(),
    trace: (id        ) => { traced = traced === id ? null : id; sought = ''; if (find) find.value = ''; refocus(); },
    traced: () => traced,
    stage: () => stage,
  };

  function drop() {
    zoom?.detach(); dots?.stop();
    zoom = null; dots = null; drawn = '';
    boxes = new Map(); parts.node.clear(); parts.edge = [];
    root?.remove();
    root = null; stage = null; banners = null;
  }
}

// ── flow-export.ts ──────────────────────────────────────────────
// The drawing on the Flow page as a standalone SVG or PNG.

const FX_PAD = 16, FX_TITLE = 24, FX_SIDE_MAX = 8192, FX_AREA_MAX = 50e6;
const FX_SHAPES = ['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan'];
/// Properties written onto each shape, with the value that needs no writing.
const FX_LINE                     = [['stroke-width', '1px'], ['stroke-dasharray', 'none'], ['stroke-linecap', 'butt'], ['stroke-linejoin', 'miter'], ['paint-order', 'normal']];
const FX_TEXT                     = [['font-family', ''], ['font-size', ''], ['font-weight', '400'], ['font-style', 'normal'], ['text-anchor', 'start'], ['dominant-baseline', 'auto']];

/// Reads any CSS colour as a hex and an opacity, which every SVG reader takes.
function fxColours() {
  const g = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true }) ;
  const known = new Map                          ();
  return (css        )                   => {
    if (!known.has(css)) {
      g.clearRect(0, 0, 1, 1);
      g.fillStyle = css;
      g.fillRect(0, 0, 1, 1);
      const [r, b, c, a] = g.getImageData(0, 0, 1, 1).data;
      known.set(css, ['#' + [r, b, c].map(v => v.toString(16).padStart(2, '0')).join(''), Math.round(a / 2.55) / 100]);
    }
    return known.get(css) ;
  };
}

/// A copy of an SVG element with its computed style written onto it, or null when it is not shown.
function fxCopy(from     , colour                                   )      {
  const name = String(from.tagName).toLowerCase(), cs = getComputedStyle(from);
  if (cs.display === 'none' || name === 'title' || from.classList?.contains('flow-stream')) return null;
  const to = from.cloneNode(false);
  ['class', 'style', 'tabindex', 'role', 'aria-label', 'pointer-events'].forEach(a => to.removeAttribute(a));
  [...to.attributes].filter((a     ) => a.name.startsWith('data-')).forEach((a     ) => to.removeAttribute(a.name));
  if (cs.opacity !== '1') to.setAttribute('opacity', cs.opacity);
  if (FX_SHAPES.includes(name)) {
    (['fill', 'stroke']         ).forEach(p => {
      const css = cs.getPropertyValue(p);
      to.removeAttribute(p + '-opacity');
      if (css === 'none' || css.startsWith('url(')) { to.setAttribute(p, css); return; }
      const [hex, alpha] = colour(css), shown = alpha * Number(cs.getPropertyValue(p + '-opacity') || 1);
      to.setAttribute(p, hex);
      if (shown < 1) to.setAttribute(p + '-opacity', String(Math.round(shown * 100) / 100));
    });
    [...FX_LINE, ...(name === 'text' || name === 'tspan' ? FX_TEXT : [])].forEach(([p, plain]) => {
      const v = cs.getPropertyValue(p);
      if (v && v !== plain) to.setAttribute(p, v); else to.removeAttribute(p);
    });
  }
  from.childNodes.forEach((c     ) => {
    const copy = c.nodeType === 3 ? c.cloneNode() : c.nodeType === 1 ? fxCopy(c, colour) : null;
    if (copy) to.appendChild(copy);
  });
  return to;
}

/// The treemap's boxes as SVG.
function fxBoxes(box     , colour                                   )        {
  const o = box.getBoundingClientRect(), out        = [], ruler = document.createElement('canvas').getContext('2d') ;
  const paint = (css        ) => { const [hex, alpha] = colour(css); return { fill: hex, 'fill-opacity': alpha }; };
  [box, ...box.querySelectorAll('.treemap-root, .treemap-cell, .treemap-rest')].forEach((c     ) => {
    const r = c.getBoundingClientRect(), cs = getComputedStyle(c), line = parseFloat(cs.borderTopWidth) || 0, [stroke, alpha] = colour(cs.borderTopColor);
    out.push(svgEl('rect', { x: r.left - o.left + line / 2, y: r.top - o.top + line / 2, width: Math.max(0, r.width - line), height: Math.max(0, r.height - line),
      rx: parseFloat(cs.borderTopLeftRadius) || 0, ...paint(cs.backgroundColor),
      ...(line ? { stroke, 'stroke-opacity': alpha, 'stroke-width': line, ...(cs.borderTopStyle === 'dashed' ? { 'stroke-dasharray': '4 3' } : {}) } : {}) }));
    if (c === box) return;
    [...c.children].forEach((s     ) => {
      const b = s.getBoundingClientRect(), st = getComputedStyle(s);
      if (b.top + b.height / 2 > r.bottom || b.left >= r.right) return;
      ruler.font = `${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
      const room = Math.min(b.right, r.right) - b.left + 1;
      let text = s.textContent || '';
      if (ruler.measureText(text).width > room) {
        while (text && ruler.measureText(text + '…').width > room) text = text.slice(0, -1);
        text += '…';
      }
      const t = svgEl('text', { x: b.left - o.left, y: b.top - o.top + b.height / 2, 'dominant-baseline': 'central', ...paint(st.color), opacity: st.opacity,
        'font-family': st.fontFamily, 'font-size': st.fontSize, 'font-weight': st.fontWeight });
      t.textContent = text;
      out.push(t);
    });
  });
  return out;
}

/// What the stage shows, whole, whatever the zoom.
function fxParts(stage     , colour                                   )           {
  const drawings = (host     )                => {
    const title = host.querySelector('.flow-tree-title')?.textContent || '', map = host.querySelector('.treemap');
    if (map) { const r = map.getBoundingClientRect(); return { nodes: fxBoxes(map, colour), w: r.width, h: r.height, title }; }
    const sheets = [...host.querySelectorAll('svg.pm-svg, svg.sankey-svg, svg.sunburst-svg')];
    if (!sheets.length) return null;
    const v = sheets[0].viewBox.baseVal;
    return { w: v.width, h: v.height, title, nodes: sheets.map(s => {
      const sheet = svgEl('svg', { viewBox: s.getAttribute('viewBox'), width: v.width, height: v.height });
      [...s.children].forEach(c => { const copy = fxCopy(c, colour); if (copy) sheet.appendChild(copy); });
      return sheet;
    }) };
  };
  const halves = [...stage.querySelectorAll('.flow-tree-half')];
  return (halves.length ? halves : [stage]).map(drawings).filter((p)              => !!p);
}

function flowPicture(stage     )                                                  {
  const colour = fxColours(), parts = fxParts(stage, colour), body = getComputedStyle(document.body);
  if (!parts.length) return null;
  const top = FX_PAD + (parts.some(p => p.title) ? FX_TITLE : 0);
  const w = Math.ceil(parts.reduce((sum, p) => sum + p.w + FX_PAD, FX_PAD)), h = Math.ceil(top + Math.max(...parts.map(p => p.h)) + FX_PAD);
  const svg = svgEl('svg', { viewBox: `0 0 ${w} ${h}`, width: w, height: h });
  svg.appendChild(svgEl('rect', { width: w, height: h, fill: colour(body.backgroundColor)[0] }));
  let x = FX_PAD;
  parts.forEach(p => {
    if (p.title) {
      const t = svgEl('text', { x, y: FX_PAD + 12, fill: colour(body.color)[0], 'font-family': body.fontFamily, 'font-size': 14, 'font-weight': 600 });
      t.textContent = p.title;
      svg.appendChild(t);
    }
    const g = svgEl('g', { transform: `translate(${x} ${top})` });
    g.append(...p.nodes);
    svg.appendChild(g);
    x += p.w + FX_PAD;
  });
  return { markup: new XMLSerializer().serializeToString(svg), w, h };
}

/// Saves what the stage shows. False when there is nothing to save.
async function exportFlow(stage     , type               , name        )                   {
  const picture = stage?.isConnected ? flowPicture(stage) : null;
  if (!picture) return false;
  const { markup, w, h } = picture;
  if (type === 'svg') { saveFile(markup, `${name}.svg`, 'image/svg+xml'); return true; }
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);
  await img.decode();
  const k = Math.min(2, FX_SIDE_MAX / Math.max(w, h), Math.sqrt(FX_AREA_MAX / (w * h)));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(w * k), height: Math.round(h * k) });
  canvas.getContext('2d') .drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob              = await new Promise(done => canvas.toBlob(done, 'image/png'));
  if (!blob) throw new Error('The browser could not draw the picture.');
  saveFile(blob, `${name}.png`, 'image/png');
  return true;
}

// ── sections/flow.ts ────────────────────────────────────────────
// Flow page.

const FLOW_STRIP_POINTS = 300;
const FLOW_STRIP_COLOURS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)'];

// Migrate an EnergyFlow config in place (idempotent).
function migrateEnergyFlow(flow     ) {
  const links = ensure(flow, 'Links', []);
  const legacy = ensure(flow, 'Parents', {});
  if (Object.keys(legacy).length) {
    Object.entries(legacy).forEach(([child, parent]) => { if (parent && child && !links.some((l     ) => l.From === parent && l.To === child)) links.push({ From: parent, To: child }); });
    Object.keys(legacy).forEach(k => delete legacy[k]);
  }
  ensure(flow, 'Nodes', []).forEach((n     ) => {
    if (n.Mqtt && n.Mqtt.length) { n.Sources = (n.Sources || []).concat(n.Mqtt.map((s     ) => ({ Type: 'mqtt', ...s }))); delete n.Mqtt; }
    if (n.Value != null && (!n.Mode || n.Mode === 'auto')) n.Mode = 'static';
  });
  rewireLegs(flow);
}

async function saveConfig(onSaved            ) {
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

/// Minimum fit scale for the map.
const ADAPTIVE_ZOOM = 0.8;
/// Shares tried in turn, in percent.
const ADAPTIVE_STEPS = [0, 0.25, 0.5, 1, 1.5, 2, 3, 4, 5];
/// Minimum pixels for a name in a treemap box or sunburst arc.
const ADAPTIVE_BOX = 70 * 34, ADAPTIVE_ARC = 14;

function addFlowSection(nav     , sections     , fixed            ) {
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
  const metricSel = el('select', { title: 'Draw the flow by this measurement.' })                     ;
  [['realpower', 'Power (W)'], ['energy_d', 'Energy (kWh)'],
   ['apparentpower', 'Apparent (VA)'], ['current', 'Current (A)']]
    .forEach(([v, t]) => metricSel.appendChild(el('option', { value: v, text: t })));
  const syncCostOptions = () => {
    const was = metricSel.value;
    Array.from(metricSel.children).forEach((o     ) => { if (COST_OF[o.value]) o.remove(); });
    if (!energyPrice()) { metricSel.value = COST_OF[was] || was; return; }
    const energy = Array.from(metricSel.children).find((o     ) => o.value === 'energy_d')       ;
    metricSel.insertBefore(el('option', { value: 'cost_d', text: `Cost (${currency()})` }), energy?.nextSibling || null);
    metricSel.value = was;
  };
  syncCostOptions();
  if (fixed) metricSel.value = energyPrice() ? fixed.metric : COST_OF[fixed.metric] || fixed.metric;
  /// Cost is requested as energy.
  const measured = () => COST_OF[metricSel.value] || metricSel.value;
  const priced = (g     ) => { const price = energyPrice(); return COST_OF[metricSel.value] && price && g?.ok ? priceGraph(g, price) : g; };
  const count = document.createElement('span'); count.className = 'ld-count';
  const animKey = 'rpdu2mqtt.flow.animate';
  const animateFlow = () => fixed ? fixed.animate : localStorage.getItem(animKey) === '1';

  const dayNote = el('span', { class: 'ld-count' })               ;
  dayNote.style.cssText = 'margin-left:8px';
  const showDayNote = async () => {
    dayNote.textContent = '';
    dayNote.removeAttribute('title');
    if (measured() !== 'energy_d') return;
    let p     ;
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
  const modeSel = el('select', { title: 'How the flow is drawn.' })                     ;
  const MODES = [['sankey', 'Sankey'], ['sunburst', 'Sunburst'], ['treemap', 'Treemap'], ['map', 'Map']];
  MODES.forEach(([v, t]) => modeSel.appendChild(el('option', { value: v, text: t })));
  try { const m = localStorage.getItem('rpdu-flow-mode'); modeSel.value = MODES.some(([v]) => v === m) ? m  : 'sankey'; } catch { modeSel.value = 'sankey'; }
  if (fixed) modeSel.value = fixed.mode;
  modeSel.onchange = () => { try { localStorage.setItem('rpdu-flow-mode', modeSel.value); } catch { /* this session only */ } refit = true; redrawBoth(); };
  const viewBtn = btn('View ▾');
  viewBtn.title = 'Hide empty/small/no-data nodes, unmeasured load, animation, routing, groups and tags.';
  const exportBtn = btn('Export ▾');
  exportBtn.title = 'Save the drawing as a picture.';
  const exportSlot = el('span', { class: 'flow-export' }, exportBtn);
  const exportMenu = makeMenu(exportSlot);
  exportSlot.appendChild(exportMenu.el);
  const exportAs = async (type               ) => {
    const at = new Date(), stamp = `${hist.day() || at.toLocaleDateString('en-CA')}-${at.toTimeString().slice(0, 5).replace(':', '')}`;
    try {
      if (!await exportFlow(stage, type, `flow-${modeSel.value}-${metricSel.value}-${stamp}`)) toast('Nothing to export.', false);
    } catch (e     ) { toast(`Export failed: ${e?.message || e}`, false); }
  };
  exportBtn.onclick = (e     ) => exportMenu.open(e, [{ label: 'PNG', run: () => exportAs('png') }, { label: 'SVG', run: () => exportAs('svg') }]);
  bar.append(modeSel, metricSel, drillSlot, instSel.wrap, viewBtn, exportSlot, refresh, count, dayNote);
  head.appendChild(bar);
  const hist = historyControl(() => load(), true);
  const strip = timelineStrip(s => { if (s) pickMoment(s.from); }, undefined, { moment: true });
  strip.el.hidden = true;
  let stripRange                                                      = null;
  const pickMoment = (t        ) => {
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
    const points = ((b?.at || [])            ).map(iso => new Date(iso).getTime());
    if (!b?.ok || points.length < 2) { strip.el.hidden = true; return; }
    const peak = (s     ) => Math.max(0, ...s.values.filter((v     ) => v != null).map((v        ) => Math.abs(v)));
    const lines         = (b.series || []).filter((s     ) => !String(s.node).endsWith('#in'))
      .sort((x     , y     ) => peak(y) - peak(x)).slice(0, FLOW_STRIP_COLOURS.length)
      .map((s     , i        ) => ({ label: s.label || s.node, color: FLOW_STRIP_COLOURS[i], values: s.values }));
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

  const subPage = (label        , icon        , desc        , paths         , group         ) => {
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
  const ed      = edPage.body;
  const settingsPage = subPage('Settings', '⚙',
    'Energy roll-up and export settings.', 'EnergyFlow.*', 'Energy Setup');
  let lastGraph      = null;
  let withheldSources        = [];

  const redrawBoth = () => { flowMap.forget(); if (lastGraph) draw(lastGraph); renderTree(); };

  const renderTree = async () => {
    treePanel.innerHTML = '';
    let r     ; try { r = await api('/api/flow/tree'); } catch { r = { body: { ok: false } }; }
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

    const metricsText = (metrics       ) => (metrics || []).map((m     ) => m.metric + ': ' + formatNum(m.value)).join(', ');
    const byNode      = {}; nodes.forEach((n     ) => { byNode[n.node] = n; });

    const row = (label        , metrics       , opts                                       ) => {
      const tr = document.createElement('tr');
      const c1 = document.createElement('td'); c1.textContent = label;
      if (opts?.indent) c1.style.paddingLeft = '24px';
      if (opts?.head) c1.style.fontWeight = '600';
      const c2 = document.createElement('td'); c2.style.cssText = 'color:var(--muted);font-size:12px;';
      c2.textContent = metricsText(metrics);
      tr.appendChild(c1); tr.appendChild(c2); tb.appendChild(tr);
    };

    const groupMetrics = (g     ) => {
      const sums                         = {};
      (g.Members || []).forEach((m        ) => (byNode[m]?.metrics || []).forEach((mm     ) => { sums[mm.metric] = (sums[mm.metric] || 0) + mm.value; }));
      return Object.entries(sums).map(([metric, value]) => ({ metric, value }));
    };

    const allMembers = new Set        ();
    flowGroups().forEach((g     ) => (g.Members || []).forEach((m        ) => allMembers.add(m)));

    nodes.forEach((n     ) => { if (!allMembers.has(n.node)) row(n.node, n.metrics); });

    flowGroups().forEach((g     ) => {
      row((g.Label || g.Id) + '  (group)', groupMetrics(g), { head: true });
      if (!collapsedGroups.has(g.Id))
        (g.Members || []).forEach((m        ) => { if (byNode[m]) row(byNode[m].node, byNode[m].metrics, { indent: true }); });
    });

    t.appendChild(tb); treePanel.appendChild(t);
  };

  let stage      = null;
  let heldGraph      = null;
  let zoom      = null;
  let treeZooms        = [];
  let drillTo                = fixed?.node || null;
  let refit = false;
  const menu = makeMenu(() => stage, 'ctx-menu', () => {
    const held = heldGraph;
    heldGraph = null;
    if (held) { lastGraph = held; draw(held); }
  });

  const flowMap = makeFlowMap(menu, () => sec.classList.contains('active'), () => { if (heldGraph) drawWhenStill(); });

  const DRILLABLE = ['panel', 'breaker', 'inverter', 'pdu', 'node'];

  /// One node and everything beneath it.
  const drilled = (graph     , id               ) => {
    if (!id || !(graph.nodes || []).some((n     ) => n.id === id)) return graph;
    const kept = new Set        ([id]);
    const stack = [id];
    while (stack.length) {
      const at = stack.pop() ;
      (graph.links || []).forEach((l     ) => {
        if (l.source === at && !kept.has(l.target)) { kept.add(l.target); stack.push(l.target); }
      });
    }
    return {
      ...graph,
      nodes: (graph.nodes || []).filter((n     ) => kept.has(n.id)),
      links: (graph.links || []).filter((l     ) => kept.has(l.source) && kept.has(l.target)),
    };
  };

  /// Nodes that can be drilled into.
  const drillable = (graph     ) => (graph?.nodes || [])
    .filter((n     ) => !String(n.id).includes('#')
      && DRILLABLE.includes(n.kind || 'node')
      && (graph.links || []).some((l     ) => l.source === n.id))
    .sort((a     , b     ) => String(a.label || a.id).localeCompare(String(b.label || b.id)));

  const drill = (id               ) => {
    drillTo = id || null;
    refit = true;
    hideNodeCard();
    redrawBoth();
  };

  let cardFor                = null;
  let breakerLegsNow        = [], drawnUnits = '';
  const legsOf = (id        ) => breakerLegsNow.filter(l => l.breaker === id);
  const withReadings = (id        , rows                            ) => {
    cardFor = id;
    const legs = legsOf(id);
    const perLeg = () => !legs.length ? [] : [el('div', { class: 'nh-head', text: 'Legs' }), ...legs.map(l => el('div', { class: 'nh-row' },
      el('span', { class: 'nh-name', text: l.label }),
      el('span', { class: 'nh-num', text: l.value == null ? '—' : formatMeasure(l.value, drawnUnits) })))];
    const build = (readings       ) => rows([...perLeg(), ...readings]);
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
  let resized      = null;
  if (!fixed) window.addEventListener('resize', () => {
    clearTimeout(resized);
    resized = setTimeout(() => { if (adaptiveHide() && sec.classList.contains('active') && !busyInSection(sec) && !menu.isOpen()) redrawBoth(); }, 300);
  });

  let adaptiveStep = 0, adaptiveAt = 0, adaptiveFor = '', adaptiveRuns = 0;
  const draw = (graph     , grow = 1) => {
    const held = (wrap       ).offsetHeight || 0;
    if (held) wrap.style.minHeight = held + 'px';
    const keptView = zoom?.view?.();
    const keptTreeViews = treeZooms.map(z => z.view?.());
    [zoom, ...treeZooms].forEach(z => { try { if (typeof z === 'function') z(); } catch { /* already gone */ } });
    treeZooms = [];
    const paneW = Math.round(Number((sec       ).clientWidth) || Number((wrap       ).clientWidth) || 0);
    const paneTop = Number((wrap       ).getBoundingClientRect?.()?.top) || 0;
    const paneH = fixed ? Number((sec       ).clientHeight) || 0 : Math.round((Number((globalThis       ).innerHeight) || 0) - Math.max(0, paneTop) - 80);
    const mapped = modeSel.value === 'map';
    if (!mapped) flowMap.drop();
    if (!mapped || !flowMap.holds(wrap)) { wrap.innerHTML = ''; Promise.resolve().then(() => recheckNodeCard(wrap)); }
    ensureGroupState();
    const whole = graph;
    breakerLegsNow = whole.legs || [];
    drawnUnits = whole.units || '';
    if (!fixed && drillTo && !(graph.nodes || []).some((n     ) => n.id === drillTo)) drillTo = null;
    graph = drilled(graph, drillTo);
    const visible = hideHiddenNodes((graph.nodes || []).slice(), (graph.links || []).slice());
    const collapsed = collapseGraph(visible.nodes, visible.links);
    const exploded = explodeExpandedGroups(collapsed.nodes, collapsed.links);
    const expanded = nestExpandedGroups(exploded.nodes, exploded.links);
    const shown = applyUnmeasuredPref(expanded.nodes, expanded.links);
    const zeroed = applyHideEmptyPref(shown.nodes, shown.links);
    const without = (percent        ) => {
      const emptied = applyHideSmallPref(zeroed.nodes, zeroed.links, percent);
      return { emptied, folded: applyHideNoDataPref(emptied.nodes, emptied.links) };
    };
    // Hide more at once; hide less at most once a minute.
    const adaptive = adaptiveHide();
    if (!adaptive) adaptiveFor = '';
    const direction = fixed ? fixed.direction : mapDirection;
    const view = JSON.stringify([direction, paneW, (globalThis       ).innerHeight, modeSel.value, metricSel.value, historyQuery(hist), instSel.get(), drillTo, hideEmpty, hideNoData, showUnmeasured, [...collapsedGroups]]);
    // Keep the user's zoom.
    const ease = adaptive && grow === 1 && !(mapped && flowMap.chosen()) && (view !== adaptiveFor || Date.now() - adaptiveAt > (adaptiveRuns < 4 ? 4_000 : 60_000));
    if (ease && (!mapped || flowMap.stage())) { if (view !== adaptiveFor) adaptiveRuns = 0; adaptiveFor = view; adaptiveAt = Date.now(); adaptiveRuns++; if (!mapped) adaptiveStep = 0; }
    if (ease && mapped && flowMap.stage()) {
      const seen = (step        ) => { const { nodes, links } = without(ADAPTIVE_STEPS[step]).folded; return links.length ? flowMap.scaleFor(nodes, links, { metric: measured(), direction }) : 0; };
      const scales           = [];
      const full = fixed ? 1 : ADAPTIVE_ZOOM;
      for (let k = 0; k < ADAPTIVE_STEPS.length; k++) { scales.push(seen(k)); if (scales[k] >= full * (k < adaptiveStep ? 1.05 : 1)) break; }
      const want = Math.min(full, Math.max(...scales) * 0.9), step = scales.findIndex(z => z >= want);
      if (step !== adaptiveStep || flowMap.scale() < want * 0.93) flowMap.forget();
      adaptiveStep = step;
    }
    const share = ()         => {
      if (!adaptive) return hideSmallPercent;
      const half = paneW >= 900 && (!fixed || fixed.halves === 'both') ? paneW / 2 : paneW, tall = fixed ? paneH : 700;
      if (modeSel.value === 'treemap') return Math.min(5, 100 * ADAPTIVE_BOX / Math.max(1, half * tall));
      if (modeSel.value === 'sunburst') return Math.min(5, 100 * ADAPTIVE_ARC / (Math.PI * Math.max(1, Math.min(half, tall))));
      return ADAPTIVE_STEPS[adaptiveStep];
    };
    const { emptied, folded } = without(share());
    syncPanels();
    const drillSel = el('select', { class: 'flow-drill', title: 'Draw one node and everything beneath it.' })                     ;
    drillSel.appendChild(el('option', { value: '', text: 'The whole diagram' }));
    drillable(whole).forEach((n     ) => drillSel.appendChild(el('option', { value: n.id, text: `${n.label || n.id} and below` })));
    if (drillTo && !drillable(whole).some((n     ) => n.id === drillTo)) {
      const named = (whole.nodes || []).find((n     ) => n.id === drillTo);
      drillSel.appendChild(el('option', { value: drillTo, text: `${named?.label || drillTo} and below` }));
    }
    drillSel.value = drillTo || '';
    drillSel.onchange = () => drill(drillSel.value || null);
    drillSlot.innerHTML = '';
    drillSlot.appendChild(drillSel);
    viewBody.innerHTML = '';
    const viewSection = (title        , body             ) =>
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
        onOpen: (id        ) => drill(id),
        onOut: () => drill(drillTo ? ((whole.links || []).find((l     ) => l.target === drillTo)?.source || null) : null),
        card: (id        , place     ) => withReadings(id, (readings) => flowCardRows(nodes.find((n     ) => n.id === id) || { id }, place,
          { units: graph.units || '', metric: metricSel.value, nodes, links, readings })),
        host: sec,
      };
      const sunburst = modeSel.value === 'sunburst';
      const paneWidth = wrap.clientWidth || sec.clientWidth || 1000;
      const hub = !!findHub(nodes, links).hub, only = hub && fixed && fixed.halves !== 'both' ? fixed.halves : null;
      const pair = hub && !only;
      const side = pair && paneWidth >= 900;
      const half = side ? Math.floor((paneWidth - 6) / 2) : paneWidth;
      const zooms        = [];
      const one = (dir              ) => {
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
        const boxes = suns.map((s     ) => s.getBBox?.()).filter((b     ) => b?.width);
        const w = Math.max(...boxes.map((b     ) => b.width)), h = Math.max(...boxes.map((b     ) => b.height));
        boxes.forEach((b     , i        ) => suns[i].setAttribute('viewBox', `${b.x + b.width / 2 - w / 2} ${b.y + b.height / 2 - h / 2} ${w} ${h}`));
        refit = false;
        wrap.style.minHeight = '';
        return;
      }
      if (!refit) zooms.forEach((z, i) => { if (keptTreeViews[i]) z.setView(keptTreeViews[i]); });
      const zoomAll = (act                  ) => () => zooms.forEach(act);
      const zb = (label        , title        , act            ) => { const b = btn(label); b.title = title; b.onclick = act; return b; };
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
    const incoming      = {}, outgoing      = {};
    nodes.forEach((n     ) => { incoming[n.id] = []; outgoing[n.id] = []; });
    links.forEach((l     ) => { (outgoing[l.source] = outgoing[l.source] || []).push(l); (incoming[l.target] = incoming[l.target] || []).push(l); });
    const byId      = {};
    nodes.forEach((n     ) => { byId[n.id] = n; });
    const known = (id        ) => byId[id] && byId[id].value != null;
    const nodeValue = (id        ) => known(id) ? byId[id].value : 0;
    // A node whose legs differ reads each leg.
    const legLine = (n     ) => {
      const [a, b] = Array.isArray(n?.legs) ? n.legs : [];
      const [x, y] = [formatMeasure(a, units), formatMeasure(b, units)];
      return a > 0 && b > 0 && x !== y ? [`L1 ${x}`, `L2 ${y}`] : null;
    };
    const legReading = (n     ) => legLine(n)?.join(' · ') ?? formatMeasure(nodeValue(n.id), units);

    const nodeHistory = (n     , window         ) => {
      const named = n.label || n.id;
      // A breaker's own tier is edited on its panel.
      const onPanel = String(n.id).startsWith('breaker:') && !(state.data?.EnergyFlow?.Nodes || []).some((x     ) => x.Id === n.id);
      const toPanel = btn('Edit breaker', 'edit-only');
      toPanel.onclick = () => { closeSheet(); (document.querySelector('nav a[data-label="Breaker Panels"]')       )?.click(); };
      openHistorySheet({
        title: named,
        nodes: n.ids || [n.id],
        lineLabel: named,
        labelOf: (id        ) => byId[id]?.label || id,
        metric: measured(),
        empty: 'Nothing is measuring this node, so there is nothing to chart.',
        legs: n.ids?.length > 1 ? [] : legsOf(n.id).map(l => l.id),
        parts: n.ids?.length > 1 ? n.ids : (outgoing[n.id] || []).map((l     ) => l.target),
        partsLabel: n.ids?.length > 1 ? 'Feeds' : 'What it feeds',
        window,
        editNode: !onPanel,
        footer: onPanel ? [toPanel] : [],
      });
    };

    const nodeMenu = (e     , n     , tracing = { label: 'Trace its supply', on: () => !!focusedNode, start: () => focusPath(svg, incoming, n.id), clear: () => clearFocus(svg) }, more        = []) => {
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
          { label: 'Out one level', disabled: !(incoming[drillTo] || []).length, run: () => drill((incoming[drillTo ] || [])[0]?.source || null) },
          { label: 'Show the whole diagram', run: () => drill(null) },
        ] : []),
        { label: 'Clear the trace', disabled: !tracing.on(), run: tracing.clear },
        {
          label: 'Edit this node',
          disabled: state.viewer || !(state.data?.EnergyFlow?.Nodes || []).some((x     ) => x.Id === n.id),
          run: () => {
            editNodeOnNextOpen(n.id);
            (Array.from(document.querySelectorAll('nav a'))         ).find(a => a.dataset.label === 'Nodes')?.click();
          },
        },
      ]);
    };

    if (modeSel.value === 'map') {
      const groupOf = (n     ) => flowGroups().find((g     ) => n.group ? g.Id === n.id : (g.Members || []).includes(n.id) || (g.Id === n.id && (g.Members || []).length));
      const toggle = (g     ) => { toggleGroup(g); redrawBoth(); };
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
          nodeMenu(e, n, { label: 'Trace', on: () => !!flowMap.traced(), start: () => flowMap.trace(n.id), clear: () => flowMap.trace(flowMap.traced() ) },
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
    const colMemo      = {};
    const col = (id        , seen              )         => {
      if (colMemo[id] != null) return colMemo[id];
      seen = seen || new Set();
      if (seen.has(id)) return 0;
      seen.add(id);
      const ins = incoming[id] || [];
      const c = ins.length ? Math.max(...ins.map((l     ) => col(l.source, seen) + 1)) : 0;
      seen.delete(id);
      return colMemo[id] = c;
    };
    nodes.forEach((n     ) => col(n.id));

    nodes.slice().sort((a     , b     ) => colMemo[b.id] - colMemo[a.id]).forEach((n     ) => {
      const outs = outgoing[n.id] || [];
      if (outs.length) colMemo[n.id] = Math.max(0, Math.min(...outs.map((l     ) => colMemo[l.target])) - 1);
    });
    const minCol = Math.min(...nodes.map((n     ) => colMemo[n.id]));
    if (minCol > 0) nodes.forEach((n     ) => { colMemo[n.id] -= minCol; });

    const maxCol = Math.max(0, ...nodes.map((n     ) => colMemo[n.id]));

    const cols        = [];
    nodes.forEach((n     ) => { const c = colMemo[n.id]; (cols[c] = cols[c] || []).push(n); });

    const gap = 6;
    const W = fixed ? Math.max(480, paneW) * grow : Math.max(960, Math.min(paneW ? paneW - 8 : 960, 2400));
    const shownIds = new Set        (nodes.map((n     ) => n.id));
    const outlined = (d     ) => !collapsedGroups.has(d.Id) && !foldedInto(d) && expandMode(d) === 'replace' && !shownIds.has(d.Id) && drawnMembers(d, shownIds).length > 0;
    const levels = (x     , seen             )         => Math.max(0, ...flowGroups()
      .filter((d     ) => d.Parent === x.Id && !seen.has(d.Id) && outlined(d))
      .map((d     ) => 1 + levels(d, new Set([...seen, d.Id]))));
    const outlines = flowGroups().filter(outlined);
    const outlineTop = outlines.length ? 14 + 13 * Math.max(...outlines.map((g     ) => levels(g, new Set([g.Id])))) : 0;
    const padTop = 22 + outlineTop, nodeW = 12, usableH = fixed ? Math.max(240, paneH * grow - 2 * padTop) : Math.max(520, Math.min(paneH || 0, 2400));
    const leftPad = 16, rightGutter = 232;
    const throughput = (id        ) => {
      let inSum = 0, outSum = 0;
      (incoming[id] || []).forEach((l     ) => { if (l.known !== false) inSum += l.value || 0; });
      (outgoing[id] || []).forEach((l     ) => { if (l.known !== false) outSum += l.value || 0; });
      return Math.max(nodeValue(id) || 0, inSum, outSum);
    };

    const maxTotal = Math.max(1, ...cols.map(cn => cn.reduce((s        , n     ) => s + throughput(n.id), 0)));
    const pxPerUnit = usableH / maxTotal;
    const colX = (c        ) => leftPad + (maxCol > 0 ? c * ((W - leftPad - rightGutter - nodeW) / maxCol) : 0);

    const pos      = {};
    const labelRow = 14;

    const labelY = (id        , p     ) => {
      const out = stackTotal(id, 'out');
      return out > 0 ? p.y + stackStart(id) + out / 2 : p.y + p.h / 2;
    };
    // A link's pull on the layout.
    const wFloor = maxTotal / 1000;
    const linkW = (l     ) => Math.max(l.value || 0, wFloor);
    const bary = (id        ) => { let w = 0, s = 0; (incoming[id] || []).forEach((l     ) => { const sp = pos[l.source]; if (sp) { s += (sp.y + sp.h / 2) * linkW(l); w += linkW(l); } }); return w ? s / w : Infinity; };
    const obary = (id        ) => { let w = 0, s = 0; (outgoing[id] || []).forEach((l     ) => { const tp = pos[l.target]; if (tp) { s += (tp.y + tp.h / 2) * linkW(l); w += linkW(l); } }); return w ? s / w : Infinity; };

    // Stack a column in its current order; returns its bottom y.
    const placeColumn = (cn       , c        ) => {
      let y = padTop;
      cn.forEach((n     ) => {
        const h = known(n.id) ? Math.max(2, throughput(n.id) * pxPerUnit) : 3;
        const rowH = Math.max(h, legLine(n) ? labelRow * 2 : labelRow);
        pos[n.id] = { x: colX(c), y: y + (rowH - h) / 2, h, outOff: 0, inOff: 0 };
        y += rowH + gap;
      });
      return y;
    };

    const remainder = (id        ) => (id || '').includes('#unmeasured') ? 1 : 0;

    const cmp = (x        , y        ) => x === y ? 0 : x - y;

    const tieBreak = (a     , b     ) => (remainder(a.id) - remainder(b.id)) || (nodeValue(b.id) - nodeValue(a.id));

    const orderOf = () => cols.map(cn => (cn || []).map((n     ) => n.id).join(',')).join('|');
    for (let sweep = 0; sweep < 4; sweep++) {
      const before = orderOf();
      // Roots stack by size; other columns follow their feeders.
      cols.forEach((cn, c) => {
        if (c === 0) { if (sweep === 0) cn.sort((a     , b     ) => tieBreak(a, b)); }
        else cn.sort((a     , b     ) => cmp(bary(a.id), bary(b.id)) || tieBreak(a, b));
        placeColumn(cn, c);
      });
      for (let c = cols.length - 2; c >= 0; c--) {
        if (!cols[c]) continue;
        cols[c].sort((a     , b     ) => cmp(bary(a.id), bary(b.id)) || cmp(obary(a.id), obary(b.id)) || tieBreak(a, b));
        placeColumn(cols[c], c);
      }
      if (orderOf() === before) break;
    }
    let bottom = padTop;
    cols.forEach((cn, c) => { bottom = Math.max(bottom, placeColumn(cn, c)); });
    const floor = Math.max(padTop + usableH, bottom - gap);

    const ribbonH = (l     ) => (l.known === false || l.value * pxPerUnit < 1.5) ? 1.5 : l.value * pxPerUnit;

    const stackTotal = (id        , side              ) =>
      (((side === 'out' ? outgoing[id] : incoming[id]) || [])         )
        .reduce((sum        , l     ) => sum + ribbonH(l), 0);

    const stackStart = (id        ) => {
      const larger = Math.max(stackTotal(id, 'out'), stackTotal(id, 'in'));
      return Math.max(0, ((pos[id]?.h ?? 0) - larger) / 2);
    };

    const attachments = () => {
      const at = new Map                                   ();
      const outOff                         = {}, inOff                         = {};
      [...links]
        .sort((a     , b     ) =>
          (pos[a.target]?.y ?? 0) - (pos[b.target]?.y ?? 0) ||
          (pos[a.source]?.y ?? 0) - (pos[b.source]?.y ?? 0))
        .forEach((l     ) => {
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

    const rowOf = (id        ) => Math.max(pos[id].h, labelRow);

    const separate = (cn       ) => {
      let y = padTop;
      cn.forEach((n     ) => {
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
        cn.forEach((n     ) => {
          if (pos[n.id].y < top) pos[n.id].y = top;
          top = pos[n.id].y + rowOf(n.id) + gap;
        });
      }
    };

    const relaxColumn = (c        , side              ) => {
      const cn = cols[c];
      if (!cn || !cn.length) return;
      const at = attachments();
      cn.forEach((n     ) => {
        const feeds = ((outgoing[n.id] || [])         ).length > 0;
        const ins = (incoming[n.id] || [])         ;
        const soleFeeder = ins.length === 1;
        if (side === 'out' ? !feeds : feeds && !soleFeeder) return;
        const links = ((side === 'out' ? outgoing[n.id] : incoming[n.id]) || [])
          .map((l     ) => at.get(l)).filter(Boolean);
        if (!links.length) return;
        const theirs = links.map((a     ) => side === 'out' ? a.to : a.from);
        const mine = links.map((a     ) => side === 'out' ? a.from : a.to);
        const head = (xs          ) => Math.min(...xs);
        pos[n.id].y += head(theirs) - head(mine);
      });
      separate(cn);
    };

    for (let pass = 0; pass < 6; pass++) {
      for (let c = cols.length - 2; c >= 0; c--) relaxColumn(c, 'out');
      for (let c = 1; c < cols.length; c++) relaxColumn(c, 'in');
    }
    cols.forEach((cn       ) => { if (cn && cn.length) separate(cn); });
    bottom = Math.max(bottom, ...cols.filter(Boolean).flatMap((cn       ) => cn.map((n     ) => pos[n.id].y + rowOf(n.id))));

    const totalH = Math.ceil(Math.max(padTop + usableH, bottom)) + padTop;
    if (adaptive && grow === 1 && totalH > usableH * 1.1 + 2 * padTop && adaptiveStep < ADAPTIVE_STEPS.length - 1) { adaptiveStep++; draw(whole); return; }
    if (fixed && grow === 1 && paneH > 240 && totalH > paneH * 1.02) { draw(whole, totalH / paneH); return; }
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${totalH}`, width: W, height: totalH, class: 'sankey-svg', style: 'display:block' });
    const colors = ['#49f', '#4f9', '#fa4', '#f49', '#9f4', '#4ff', '#f94', '#a9f'];
    const kindOf                         = {};
    nodes.forEach((n     ) => { kindOf[n.id] = n.kind; });
    const feedsOut = new Set(links.map((l     ) => l.source));
    const tintOf = (id        ) => sourceColor(kindOf[id], !feedsOut.has(id)) || colors[colMemo[id] % colors.length];
    svg.addEventListener('click', () => { menu.close(); clearFocus(svg); });
    svg.addEventListener('dblclick', () => { if (drillTo) drill(null); });
    focusedNode = null;

    svg.addEventListener('contextmenu', (e     ) => {
      e.preventDefault?.();
      menu.open(e, [
        { label: 'The diagram', head: true },
        { label: 'Clear the trace', disabled: !focusedNode, run: () => clearFocus(svg) },
        { label: 'Fit to the page', run: () => (zoom       )?.fit?.() },
        { label: 'Refresh', run: () => load() },
      ]);
    });

    const wires = ribbonStyle !== 'curved';
    const trunkOf = new Map                ();
    if (wires) {
      const bySpan = new Map                     ();
      links.forEach((l     ) => {
        const s2 = pos[l.source], t2 = pos[l.target];
        if (!s2 || !t2) return;
        const key = `${s2.x + nodeW}|${t2.x}`;
        (bySpan.get(key) ?? bySpan.set(key, new Set()).get(key) ).add(l.source);
      });
      for (const [key, srcs] of bySpan) {
        const [left, right] = key.split('|').map(Number);
        const ordered = [...srcs].sort((a, b) => (pos[a]?.y ?? 0) - (pos[b]?.y ?? 0));
        ordered.forEach((src, i) =>
          trunkOf.set(`${src}|${key}`, left + (right - left) * (0.25 + 0.5 * (i + 0.5) / ordered.length)));
      }
    }

    nodes.forEach((n     ) => {
      if (!pos[n.id]) return;
      pos[n.id].outOff = stackStart(n.id);
      pos[n.id].inOff = stackStart(n.id);
    });
    let flowClipSeq = 0;
    links.sort((a     , b     ) =>
      (pos[a.target]?.y ?? 0) - (pos[b.target]?.y ?? 0) ||
      (pos[a.source]?.y ?? 0) - (pos[b.source]?.y ?? 0)
    ).forEach((l     ) => {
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

    const memberGroup                      = {};
    const groupById                      = {};
    flowGroups().forEach((g     ) => { groupById[g.Id] = g; (g.Members || []).forEach((m        ) => { memberGroup[m] = g; }); });

    // Outline around an expanded 'replace' group, with a collapse tab.
    outlines.forEach((g     ) => {
      const ids = drawnMembers(g, shownIds).filter(id => pos[id]);
      if (!ids.length) return;
      const lvl = levels(g, new Set([g.Id])), padX = 3 + 3 * lvl, padY = 3 + 13 * lvl;
      const cols                                                             = {};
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

    const contradicted                                                 = [];
    nodes.forEach((n     ) => {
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
      const explain = (text        ) => {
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
        lines.forEach((line        ) => lab.appendChild(Object.assign(svgEl('tspan', { x, dy: '1.2em', 'font-weight': '400' }), { textContent: line })));
      }
      labGroup.appendChild(lab);
      svg.appendChild(labGroup);

      const card = (readings       ) => {
        const rows        = [];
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

        const side = (title        , ls       , other                    ) => {
          if (!ls.length) return;
          rows.push(el('div', { class: 'nh-head', text: title }));
          ls.forEach((l     ) => rows.push(el('div', { class: 'nh-row' },
            el('span', { class: 'nh-name', text: byId[other(l)]?.label || other(l) }),
            el('span', { class: 'nh-num', text: l.known === false ? '—' : formatMeasure(l.value, units) }))));
        };
        side('Fed by', incoming[n.id] || [], (l     ) => l.source);
        side('Feeds', outgoing[n.id] || [], (l     ) => l.target);

        return rows;
      };
      [rect, lab].forEach((elm     ) => {
        elm.addEventListener('contextmenu', (e     ) => nodeMenu(e, n));
        elm.addEventListener('dblclick', (e     ) => {
          e.preventDefault?.();
          e.stopPropagation?.();
          menu.close();
          if (drillTo === n.id) { drill((incoming[n.id] || [])[0]?.source || null); return; }
          if ((outgoing[n.id] || []).length) drill(n.id);
        });
        elm.addEventListener('mouseenter', (e     ) => showNodeCard(sec, e, withReadings(n.id, card)));
        elm.addEventListener('mousemove', (e     ) => moveNodeCard(e));
        elm.addEventListener('mouseleave', hideNodeCard);
      });

      if (!(n.group || memberGroup[n.id] || groupById[n.id])) {
        [rect, lab].forEach((elm     ) => {
          elm.style.cursor = 'pointer';
          elm.addEventListener('click', (e     ) => nodeMenu(e, n));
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

    const unknownCount = nodes.filter((n     ) => !known(n.id)).length;
    count.textContent = `${nodes.length} node(s) · ${links.length} link(s)`
      + (unknownCount ? ` · ${unknownCount} with no data` : '')
      + (emptied.hidden ? ` · ${emptied.hidden} small hidden` : '')
      + (folded.hidden ? ` · ${folded.hidden} with no data hidden` : '');
    count.title = unknownCount
      ? 'These nodes have no source. Add one, or set a feeder to residual.'
      : '';
    const taggedById = new Map             (nodes.map((n     ) => [n.id, n]));
    const applyTag = (tag               ) => {
      if (tag) focusTag(svg, taggedById, tag); else clearFocus(svg);
      syncPanels();
      const fresh = tagToggles(nodes, svg, applyTag);
      if (fresh && tagRow.parentNode) { tagRow.replaceWith(fresh); tagRow = fresh; }
    };
    let tagRow = tagToggles(nodes, svg, applyTag)       ;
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

    const zoomBtn = (label        , title        , act            ) => {
      const b = btn(label);
      b.title = title;
      b.onclick = act;
      return b;
    };
    stage.appendChild(el('div', { class: 'flow-zoom' },
      zoomBtn('+', 'Zoom in', () => (zoom       ).zoomBy(1.2)),
      zoomBtn('−', 'Zoom out', () => (zoom       ).zoomBy(1 / 1.2)),
      zoomBtn('⤢', 'Fit the diagram to the page', () => (zoom       ).fit())));

    const hints = el('div', { class: 'desc flow-gestures', style: { margin: '4px 2px 0', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } });
    const fitBtn = btn('Fit');
    fitBtn.onclick = () => (zoom       ).fit();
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

    const trackChk = el('input', { type: 'checkbox' })                    ;
    trackChk.checked = agg.TrackPeriods !== false;   // defaults on
    const zoneSel = el('select', { style: { minWidth: '200px' } })                     ;
    const hourSel = el('select')                     ;
    for (let h = 0; h < 24; h++) hourSel.appendChild(el('option', { value: String(h), text: String(h).padStart(2, '0') + ':00' }));
    hourSel.value = String(agg.PeriodStartHour || 0);

    const zoneNode = (state.schema || []).find((n     ) => n.key === 'EnergyFlow')?.properties
      ?.find((n     ) => n.key === 'Aggregation')?.properties?.find((n     ) => n.key === 'PeriodTimeZone');
    const zones           = zoneNode?.enumValues || [''];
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

    const clock = el('div', { class: 'desc' })               ;
    body.appendChild(clock);
    api('/api/time').then((r     ) => {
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

    const inferRow = el('div', { class: 'desc' })               ;
    const inferChk = el('input', { type: 'checkbox' })                    ;
    inferChk.checked = flow.InferFromConservation !== false;   // defaults on
    inferChk.onchange = () => { flow.InferFromConservation = inferChk.checked ? undefined : false; refreshDirty(); };
    inferRow.append(el('label', {}, inferChk,
      ' Show what an unmeasured node must be supplying when it is the only feeder, labelled “inferred”'));
    body.appendChild(inferRow);

    const aggIntegrate = el('div', { class: 'desc' })               ;
    const intChk = el('input', { type: 'checkbox' })                    ;
    intChk.checked = !!agg.Enabled;
    intChk.onchange = () => { agg.Enabled = intChk.checked; refreshDirty(); };
    aggIntegrate.append(el('label', {}, intChk,
      ' Work out kWh for nodes that report only watts'));
    body.appendChild(aggIntegrate);

    body.appendChild(el('h3', { text: 'Circuit alerts', style: { margin: '14px 0 4px' } }));
    const alertCfg = ensure(flow, 'CircuitAlerts', {});
    const alertChk = el('input', { type: 'checkbox' })                    ;
    const alertAt = el('input', { type: 'number', min: '1', max: '200', step: '1', style: { width: '80px' } })                    ;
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
    const nm = (id        )         => (cand.get(id) || {}).label || id;
    const byLabel = (a        , b        ) => (cand.get(a).label || a).localeCompare(cand.get(b).label || b);

    const autoParent = (id        ) => { const m = /^outlet:(.+):\d+$/.exec(id); return m ? 'pdu:' + m[1] : null; };

    // Edges: Links, plus PDU to outlet.
    const customTo = new Set(links.map((l     ) => l.To));
    const edges        = [];
    cand.forEach((c     ) => { const ap = autoParent(c.id); if (ap && cand.has(ap) && !customTo.has(c.id)) edges.push({ from: ap, to: c.id, custom: false }); });
    links.forEach((l     ) => { if (cand.has(l.From) && cand.has(l.To)) edges.push({ from: l.From, to: l.To, custom: true, ref: l }); });

    const incoming      = {}, outgoing      = {};
    cand.forEach((_     , id        ) => { incoming[id] = []; outgoing[id] = []; });
    edges.forEach(e => { outgoing[e.from].push(e); incoming[e.to].push(e); });
    const colMemo      = {};
    const col = (id        , seen              )         => {
      if (colMemo[id] != null) return colMemo[id];
      seen = seen || new Set(); if (seen.has(id)) return 0; seen.add(id);
      const ins = incoming[id] || [];
      const c = ins.length ? Math.max(...ins.map((e     ) => col(e.from, seen) + 1)) : 0;
      seen.delete(id); return colMemo[id] = c;
    };
    [...cand.keys()].forEach(id => col(id));
    const colX      = {};
    [...cand.keys()].sort((a, b) => colMemo[b] - colMemo[a]).forEach(id => {
      const outs = outgoing[id] || [];
      const placed = outs.map((e     ) => colX[e.to]).filter((c     ) => typeof c === 'number');
      colX[id] = placed.length ? Math.max(0, Math.min(...placed) - 1) : colMemo[id];
    });
    const minC = Math.min(...([...cand.keys()].map(id => colX[id])            ));
    if (minC > 0) [...cand.keys()].forEach(id => { colX[id] -= minC; });
    // Whether from→to creates a loop.
    const reaches = (a        , b        ) => { const stack = [a], seen = new Set(); while (stack.length) { const x = stack.pop() ; if (x === b) return true; if (seen.has(x)) continue; seen.add(x); (outgoing[x] || []).forEach((e     ) => stack.push(e.to)); } return false; };

    // Stack each column; order by the feeders' average position.
    const padX = 22, padY = 18, rowGap = 16, step = NW + 96;
    const cols        = [];
    [...cand.keys()].forEach(id => { const c = colX[id]; (cols[c] = cols[c] || []).push(id); });
    const pos      = {};
    const bary = (id        ) => { const ins = incoming[id] || []; if (!ins.length) return 1e9; let s = 0, w = 0; ins.forEach((e     ) => { const p = pos[e.from]; if (p) { s += p.y + NH / 2; w++; } }); return w ? s / w : 1e9; };
    cols.forEach((ids, c) => {
      if (c === 0) ids.sort((a        , b        ) => (cand.get(a).kind === 'pdu' ? 0 : 1) - (cand.get(b).kind === 'pdu' ? 0 : 1) || byLabel(a, b));
      else ids.sort((a        , b        ) => (bary(a) - bary(b)) || byLabel(a, b));
      let y = padY;
      ids.forEach((id        ) => { pos[id] = { x: padX + c * step, y }; y += NH + rowGap; });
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

    const edgeD = (a     , b     ) => { const x1 = a.x + NW, y1 = a.y + NH / 2, x2 = b.x, y2 = b.y + NH / 2, xc = (x1 + x2) / 2; return `M${x1},${y1} C${xc},${y1} ${xc},${y2} ${x2},${y2}`; };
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

    const nodeG      = {};
    [...cand.values()].forEach((c     ) => {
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
        g.addEventListener('dblclick', (e     ) => {
          e.preventDefault();
          const node = customNodes.find((n     ) => n.Id === c.id); if (!node) return;
          const next = window.prompt(`Rename “${node.Label || node.Id}” (ID ${node.Id} is unchanged)`, node.Label || node.Id);
          if (next == null) return; // cancelled
          node.Label = next.trim() || node.Id;
          toast(`Renamed to ${node.Label}. Save the hierarchy to keep it.`, true);
          renderEditor();
        });
      }
      nodeLayer.appendChild(g); nodeG[c.id] = g;
    });

    const toUser = (cx        , cy        ) => {
      try { return new DOMPoint(cx, cy).matrixTransform(svg.getScreenCTM().inverse()); } catch { return { x: cx, y: cy }; }
    };
    let linkFrom      = null, tempLine      = null, hovered      = null;
    // Dragging a node itself, to drop it on whatever should feed it.
    let dragNode      = null, dragFrom      = null, dragging = false, dragLine      = null;
    let panStart      = null, panning = false;
    scroll.style.cursor = 'grab';
    const highlight = (id     ) => {
      if (id === hovered) return;
      if (hovered && nodeG[hovered]) { const rc = nodeG[hovered].querySelector('rect'); rc.setAttribute('stroke', colors[col(hovered) % colors.length]); rc.setAttribute('stroke-width', '2'); }
      hovered = id;
      if (hovered && nodeG[hovered]) { const rc = nodeG[hovered].querySelector('rect'); rc.setAttribute('stroke', '#46c46a'); rc.setAttribute('stroke-width', '3'); }
    };
    const targetUnder = (cx        , cy        , self      ) => { const hit      = document.elementFromPoint(cx, cy); const gn = hit && hit.closest && hit.closest('g[data-id]'); return gn && gn.dataset.id !== (self ?? linkFrom) ? gn.dataset.id : null; };

    const setParent = (child        , parent        ) => {
      if (child === parent) return;
      if (feedsNothing((cand.get(parent) || {}).kind)) {
        toast(`${nm(parent)} is a load, and a load does not feed anything. If it is a circuit that feeds ${nm(child)}, set its kind to Breaker.`, false);
        return;
      }
      if (reaches(child, parent)) { toast(`${nm(parent)} is already downstream of ${nm(child)} — that would be a loop.`, false); return; }
      if (links.some((l     ) => l.From === parent && l.To === child)) { toast(`${nm(parent)} already feeds ${nm(child)}.`, false); return; }

      const existing = links.filter((l     ) => l.To === child);
      if (existing.length && !confirm(
        `${nm(child)} is already fed by ${existing.map((l     ) => nm(l.From)).join(', ')}.\n\n`
        + `Replace that with ${nm(parent)}?\n\n`
        + `To keep both, cancel and drag ${nm(parent)}’s ● onto ${nm(child)} instead.`)) return;
      existing.forEach((l     ) => { const i = links.indexOf(l); if (i >= 0) links.splice(i, 1); });

      const derived = autoParent(child);
      links.push({ From: parent, To: child });
      toast(existing.length ? `${nm(parent)} now feeds ${nm(child)}, in place of ${existing.map((l     ) => nm(l.From)).join(', ')}.`
          : derived && derived !== parent ? `${nm(parent)} now feeds ${nm(child)}, in place of the derived ${nm(derived)} link.`
          : `${nm(parent)} now feeds ${nm(child)}.`, true);
      renderEditor();
    };
    const onDown = (e     ) => {
      const portId = e.target.getAttribute && e.target.getAttribute('data-port');
      const rmId = e.target.getAttribute && e.target.getAttribute('data-rm');
      if (rmId) { const i = customNodes.findIndex((n     ) => n.Id === rmId); if (i >= 0) customNodes.splice(i, 1); for (let j = links.length - 1; j >= 0; j--) if (links[j].From === rmId || links[j].To === rmId) links.splice(j, 1); renderEditor(); return; }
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
    const onMove = (e     ) => {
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
    const onUp = (e     ) => {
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
      if (links.some((l     ) => l.From === src && l.To === tgt)) { toast('That feed already exists.', false); return; }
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
    const [r, w] = await Promise.all([api(path), fixed ? { body: null }        : api('/api/flow/withheld')]);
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

  const openSubPage = async (page     , render            ) => {
    activate(page.link, page.sec);
    if (!lastGraph) await load();
    render();
  };
  treePage.link.onclick = () => openSubPage(treePage, renderTree);
  edPage.link.onclick = () => openSubPage(edPage, renderEditor);
  settingsPage.link.onclick = () => { activate(settingsPage.link, settingsPage.sec); renderSettings(); };

  const syncLive = liveWhileActive(sec,
    () => 'flow:' + (measured() || 'realpower') + (instSel.get() ? '|' + instSel.get() : ''),
    (live     ) => {
      if (hist.day() || !live || !live.ok) return;
      const body = priced(live);
      if (menu.isOpen() || busyInSection(sec)) { heldGraph = body; return; }
      if (zoom?.busy?.()) { heldGraph = body; drawWhenStill(); return; }
      lastGraph = body;
      draw(body);
    });

  let stillTimer      = null;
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

// ── sections/node-editor.ts ─────────────────────────────────────
// Editing one node

// --- Browsing what's out there: MQTT topics, and a Modbus device's registers ----------------------

let pickerSeq = 0;

/// A modal panel over the page.
function overlay(title        , onClose             , opts                                                     = {})                                   {
  const back = el('div', { class: 'sheet-backdrop' });
  const panel = el('div', { class: 'sheet-panel' + (opts.className ? ' ' + opts.className : '') });
  // Header and footer stay put while the body scrolls under them
  const head = el('div', { class: 'sheet-head' });
  const titles = el('div', { class: 'sheet-titles' }, el('h4', { text: title }));
  if (opts.sub) titles.appendChild(el('code', { class: 'sheet-sub', text: opts.sub }));
  head.appendChild(titles);
  const x = el('button', { class: 'sheet-x', type: 'button', text: '✕', title: 'Close (Esc)' })                     ;
  x.setAttribute('aria-label', 'Close');
  head.appendChild(x);
  const body = el('div');
  // Every edit inside a sheet reports itself, once, here.
  body.addEventListener('change', () => refreshDirty());
  panel.append(head, body);
  if (opts.footer) panel.appendChild(el('div', { class: 'sheet-foot sheet-sticky-foot' }, opts.footer));
  back.appendChild(panel);
  document.body.appendChild(back);

  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
  const dismiss = () => { close(); if (onClose) onClose(); };
  const onKey = (e     ) => { if (e.key === 'Escape') dismiss(); };
  x.onclick = dismiss;
  back.onclick = (e     ) => { if (e.target === back) dismiss(); };
  document.addEventListener('keydown', onKey);
  return { body, close };
}

async function fetchTopics(q        , limit = 50, filter         )               {
  const f = filter ? `&filter=${encodeURIComponent(filter)}` : '';
  const r = await api(`/api/mqtt/topics?q=${encodeURIComponent(q || '')}&limit=${limit}${f}`);
  return (r.body && r.body.ok) ? r.body : { topics: [], listening: false, indexed: 0 };
}

async function fetchTopicDetail(topic        )                      {
  if (!topic) return null;
  const r = await api(`/api/mqtt/topic?topic=${encodeURIComponent(topic)}`);
  return (r.body && r.body.ok) ? r.body : null;
}

/// Inline autocomplete for a topic input
function topicSuggester(input     , onExactPick            ) {
  const list = el('datalist', { id: 'topics-' + (++pickerSeq) });
  input.setAttribute('list', list.id);
  let timer      = null;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const body = await fetchTopics(input.value.trim());
      list.innerHTML = '';
      (body.topics || []).forEach((t     ) => list.appendChild(el('option', { value: t.topic })));
      // Picking from the dropdown fires 'input', not 'change', so treat an exact hit as a choice.
      if ((body.topics || []).some((t     ) => t.topic === input.value.trim())) onExactPick();
    }, 250);
  });
  return { list };
}

/// Inline autocomplete for the JSON field, read from the chosen topic's own payload.
function jsonFieldSuggester(input     , topicOf              ) {
  const list = el('datalist', { id: 'fields-' + (++pickerSeq) });
  input.setAttribute('list', list.id);
  const fill = async () => {
    const detail = await fetchTopicDetail(topicOf());
    list.innerHTML = '';
    ((detail && detail.fields) || []).forEach((f     ) => list.appendChild(el('option', { value: f.field })));
  };
  input.addEventListener('focus', fill);
  return list;
}

/// Fill in what the payload tells us about a freshly chosen topic
async function applyTopicHint(src     , topic        , fieldIn     , rerender            ) {
  const detail = await fetchTopicDetail(topic);
  if (!detail) return;

  const notes           = [];
  // Only infer where the user hasn't already decided
  if (detail.metric && (!src.Metric || src.Metric === 'realpower') && detail.metric !== src.Metric) {
    src.Metric = detail.metric; src.Unit = undefined; notes.push(metricLabel(detail.metric));
  }
  if (detail.unit && !src.Unit && detail.unit !== metricMeta(src.Metric || 'realpower')[2]) {
    src.Unit = detail.unit; notes.push(detail.unit);
  }
  if (detail.isJson && !src.JsonField && (detail.fields || []).length === 1) {
    src.JsonField = detail.fields[0].field;
    if (fieldIn) fieldIn.value = src.JsonField;
    notes.push('field ' + src.JsonField);
  }

  const sample = detail.value != null ? `${formatNum(detail.value)}` : (detail.payload || '').slice(0, 40);
  toast(notes.length ? `Read ${sample} — set ${notes.join(', ')}.` : `Last value: ${sample}`, true);
  if (notes.length) rerender();
}

/// The topic browser
function openTopicPicker(current        , onPick                         ) {
  const { body, close } = overlay('Browse broker topics');
  body.appendChild(el('div', { class: 'desc', text: 'Topics received since you opened this window.' }));

  // Which broker filter to subscribe to.
  const filterBar = el('div', { class: 'ld-toolbar' });
  const filterIn = el('input', { type: 'text', value: '#', placeholder: '# (everything)', style: { width: '220px' } })                    ;
  filterIn.title = 'The topic filter to subscribe to while browsing. If the broker denies “#”, narrow it (e.g. solar_assistant/#).';
  const applyFilter = btn('Browse this');
  filterBar.append(el('span', { class: 'desc', style: { margin: '0' }, text: 'Subscribe to:' }), filterIn, applyFilter);
  body.appendChild(filterBar);

  const bar = el('div', { class: 'ld-toolbar' });
  const search = el('input', { type: 'search', value: current || '', placeholder: 'filter the shown topics…', style: { width: '320px' } })                    ;
  const status = el('span', { class: 'desc', style: { margin: '0 0 0 8px' } });
  bar.append(search, status);
  body.appendChild(bar);

  const tbl = el('table', { class: 'ld' });
  const head = el('tr');
  ['Topic', 'Last value', 'Looks like', ''].forEach(h => head.appendChild(el('th', { text: h })));
  tbl.appendChild(el('thead', {}, head));
  const tbody = el('tbody');
  tbl.appendChild(tbody);
  body.appendChild(el('div', { class: 'sheet-scroll' }, tbl));

  const load = async () => {
    const b = await fetchTopics(search.value.trim(), 100, filterIn.value.trim() || '#');
    tbody.innerHTML = '';
    if (b.granted === false) {
      // The broker refused the subscription
      status.style.color = 'var(--bad)';
      status.textContent = `The broker denied the subscription to “${b.filter || filterIn.value.trim()}”. Your MQTT account lacks read permission on it — grant it, or narrow the filter above to a prefix you can read (e.g. solar_assistant/#).`;
      return;
    }
    status.style.color = 'var(--muted)';
    status.textContent = b.listening
      ? `${(b.topics || []).length} shown · ${b.indexed}/${b.capacity} indexed · subscribed to “${b.filter || '#'}”`
      : `waiting for the broker subscription to “${b.filter || filterIn.value.trim()}” to come up…`;
    (b.topics || []).forEach((t     ) => {
      const tr = el('tr');
      tr.appendChild(el('td', {}, el('code', { text: t.topic })));
      tr.appendChild(el('td', { class: 'num', text: t.value != null ? formatNum(t.value) + (t.unit ? ' ' + t.unit : '') : (t.payload || '').slice(0, 48) }));
      tr.appendChild(el('td', { text: t.isJson ? `JSON · ${(t.fields || []).length} field(s)` : (t.metric ? metricLabel(t.metric) : '—') }));
      const use = btn('Use', 'primary');
      use.onclick = () => { onPick(t.topic); close(); };
      tr.appendChild(el('td', {}, use));
      tbody.appendChild(tr);
    });
  };

  let timer      = null;
  search.oninput = () => { clearTimeout(timer); timer = setTimeout(load, 250); };
  applyFilter.onclick = () => load();
  filterIn.onkeydown = (e     ) => { if (e.key === 'Enter') load(); };
  load();
  // Keep the index's lease alive (and the list fresh) for as long as the window is open.
  const poll = setInterval(() => { if (!document.body.contains(tbl)) { clearInterval(poll); return; } load(); }, 5000);
}

let emonFeeds                        = null;
function emonCmsFeeds(force = false)                 {
  if (force || !emonFeeds) {
    // The route wraps a handler's answer as { ok, result }, so the feeds are one level in.
    emonFeeds = api('/api/integrations/emoncms-source/feeds', { method: 'POST' })
      .then(r => (r.body?.result?.feeds || [])         )
      .catch(() => []         );
  }
  return emonFeeds;
}

/// Pick a feed off the server rather than typing a name from another browser tab.
function openEmonCmsPicker(current        , onPick                     ) {
  const { body, close } = overlay('Browse EmonCMS feeds');
  body.appendChild(el('div', { class: 'desc', text: 'Feeds on your EmonCMS server, with their latest value.' }));

  const bar = el('div', { class: 'ld-toolbar' });
  const search = el('input', { type: 'search', value: current || '', placeholder: 'filter by name or tag…', style: { width: '320px' } })                    ;
  const status = el('span', { class: 'desc', style: { margin: '0 0 0 8px' } });
  bar.append(search, status);
  body.appendChild(bar);

  const tbl = el('table', { class: 'ld' });
  const head = el('tr');
  ['Tag', 'Feed', 'Latest', 'Updated', ''].forEach(h => head.appendChild(el('th', { text: h })));
  tbl.appendChild(el('thead', {}, head));
  const tbody = el('tbody');
  tbl.appendChild(tbody);
  body.appendChild(el('div', { class: 'sheet-scroll' }, tbl));

  const draw = (feeds       ) => {
    const q = search.value.trim().toLowerCase();
    const shown = feeds.filter(f => !q || (f.name || '').toLowerCase().includes(q) || (f.tag || '').toLowerCase().includes(q));
    // Names repeated across tags are stored by id.
    const counts = new Map                ();
    feeds.forEach(f => counts.set(f.name, (counts.get(f.name) || 0) + 1));

    status.textContent = `${shown.length} of ${feeds.length} feed(s)`;
    tbody.innerHTML = '';
    shown.slice(0, 300).forEach(f => {
      const tr = el('tr');
      tr.appendChild(el('td', { text: f.tag || '—' }));
      tr.appendChild(el('td', {}, el('code', { text: f.name })));
      tr.appendChild(el('td', { class: 'num', text: f.value != null ? formatNum(f.value) + (f.unit ? ' ' + f.unit : '') : '—' }));
      tr.appendChild(el('td', { class: 'desc', text: f.at ? new Date(f.at).toLocaleString() : 'never' }));
      const use = btn('Use', 'primary');
      if ((counts.get(f.name) || 0) > 1) use.title = `Several feeds are called “${f.name}”, so this stores its ID (${f.id}).`;
      use.onclick = () => { onPick(f); close(); };
      tr.appendChild(el('td', {}, use));
      tbody.appendChild(tr);
    });
    if (!feeds.length)
      tbody.appendChild(el('tr', {}, el('td', { colspan: '5', class: 'desc',
        text: 'No feeds came back. Check that EmonCMS.Url and an API key that can read feeds are set, then use Test on the EmonCMS feeds card.' })));
  };

  emonCmsFeeds().then(draw);
  search.oninput = () => emonCmsFeeds().then(draw);
}

/// The Source and Details cells for an EmonCMS binding
function emonCmsSourceEditor(src     , onChange            )             {
  const feedIn = el('input', { type: 'text', value: src.Feed || '', placeholder: 'feed name or ID', style: { width: '220px' } })                    ;
  feedIn.title = 'The feed to read: its name (e.g. 1_power), tag/name when the name is not unique, or its numeric ID.';
  feedIn.onchange = () => { src.Feed = feedIn.value.trim() || undefined; onChange(); redraw(); };

  const browse = btn('Browse…');
  browse.title = 'List the feeds on the EmonCMS server and pick one.';
  browse.onclick = () => openEmonCmsPicker(feedIn.value.trim(), f => {
    emonCmsFeeds().then(all => {
      const dupes = all.filter(o => o.name === f.name).length > 1;
      feedIn.value = dupes ? String(f.id) : f.name;
      src.Feed = feedIn.value;
      onChange();
      redraw();
    });
  });

  const detail = el('div', { class: 'desc', style: { margin: '0' }, text: '' });
  const redraw = () => {
    const wanted = (src.Feed || '').trim();
    if (!wanted) { detail.textContent = 'No feed chosen — this binding will supply nothing.'; detail.style.color = 'var(--muted)'; return; }
    emonCmsFeeds().then(all => {
      const matches = all.filter(f => String(f.id) === wanted || f.name === wanted || `${f.tag}/${f.name}` === wanted);
      if (!matches.length) {
        detail.style.color = 'var(--bad)';
        detail.textContent = all.length
          ? `No feed on the server is called “${wanted}”.`
          : 'Could not list the server’s feeds, so this name cannot be checked here.';
        return;
      }
      if (matches.length > 1) {
        detail.style.color = 'var(--bad)';
        detail.textContent = `“${wanted}” names ${matches.length} feeds (${matches.map(f => `${f.tag}/${f.name}`).join(', ')}). Use its tag, or its id.`;
        return;
      }
      const f = matches[0];
      detail.style.color = 'var(--muted)';
      detail.textContent = (f.value != null ? `${formatNum(f.value)}${f.unit ? ' ' + f.unit : ''}` : 'no value logged yet')
        + (f.at ? ` · ${new Date(f.at).toLocaleString()}` : '');
    });
  };
  redraw();

  return [el('td', {}, feedIn, ' ', browse), el('td', {}, detail)];
}

/// The Modbus explorer
function openModbusExplorer(src     , onPick            ) {
  const conns        = (state.data?.Modbus?.Connections) || [];
  const conn = conns.find(c => c.Id === src.Connection);
  const { body } = overlay('Modbus explorer' + (conn ? ` · ${conn.Name || conn.Id}` : ''));

  if (!conn) {
    body.appendChild(el('div', { class: 'desc', style: { color: 'var(--bad)' }, text: 'Pick a Modbus connection for this binding first (they are defined in the Modbus section).' }));
    return;
  }

  body.appendChild(el('div', { class: 'desc', text: 'Reads once per click. Click the value that matches what the device shows.' }));

  const bar = el('div', { class: 'ld-toolbar' });
  const startIn = el('input', { type: 'number', value: src.Register ?? 0, title: 'First register', style: { width: '90px' } })                    ;
  const countIn = el('input', { type: 'number', value: 32, title: 'How many', style: { width: '70px' } })                    ;
  const bankSel = el('select', { style: { width: 'auto' } })                     ;
  MODBUS_REGISTER_TYPES.forEach(t => bankSel.appendChild(el('option', { value: t, text: t })));
  bankSel.value = src.RegisterType || 'holding';
  choiceTips(bankSel, 'EnergyFlow', 'Nodes', 'Sources', 'RegisterType');
  const read = btn('Read', 'primary');
  const status = el('span', { class: 'desc', style: { margin: '0 0 0 8px' } });
  bar.append(startIn, countIn, bankSel, read, status);
  body.appendChild(bar);

  const tbl = el('table', { class: 'ld' });
  const head = el('tr');
  ['Register', 'uint16', 'int16', 'uint32', 'float32'].forEach(h => head.appendChild(el('th', { text: h })));
  tbl.appendChild(el('thead', {}, head));
  const tbody = el('tbody');
  tbl.appendChild(tbody);
  body.appendChild(el('div', { class: 'sheet-scroll' }, tbl));

  const pick = (register        , dataType        ) => {
    src.Register = register;
    src.RegisterType = bankSel.value === 'holding' ? undefined : bankSel.value;
    src.DataType = dataType === 'uint16' ? undefined : dataType;
    toast(`Bound register ${register} as ${dataType}.`, true);
    onPick();
  };

  const cell = (row     , key        ) => {
    const td = el('td', { class: 'num' });
    if (row[key] == null) { td.textContent = '—'; td.style.color = 'var(--muted)'; return td; }
    const link = el('span', { text: formatNum(row[key]), style: { cursor: 'pointer', color: 'var(--accent, #4f8cff)' }, title: `Use register ${row.register} as ${key}` });
    link.onclick = () => pick(row.register, key);
    td.appendChild(link);
    return td;
  };

  read.onclick = async () => {
    status.textContent = 'reading…';
    const r = await api('/api/modbus/scan', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        Host: conn.Host, Port: conn.Port, UnitId: conn.UnitId, Framing: conn.Framing, TimeoutMs: conn.TimeoutMs,
        Start: parseInt(startIn.value) || 0, Count: parseInt(countIn.value) || 32, RegisterType: bankSel.value,
      }),
    });
    status.textContent = (r.body && r.body.message) || (r.body?.ok ? '' : 'read failed');
    status.style.color = r.body?.ok ? 'var(--muted)' : 'var(--bad)';
    tbody.innerHTML = '';
    ((r.body && r.body.rows) || []).forEach((row     ) => {
      const tr = el('tr');
      tr.appendChild(el('td', {}, el('code', { text: String(row.register) })));
      tr.append(cell(row, 'uint16'), cell(row, 'int16'), cell(row, 'uint32'), cell(row, 'float32'));
      tbody.appendChild(tr);
    });
  };
  read.onclick(null);
}

/// Every config slot holding a node id, except the legacy Parents map.
function eachNodeRef(data     , visit                                                   ) {
  const flow = data?.EnergyFlow || {};
  const field = (o     , k        ) => { if (o && typeof o[k] === 'string') visit(o[k], v => { o[k] = v; }); };
  const list = (a     ) => { if (Array.isArray(a)) a.forEach((x, i) => { if (typeof x === 'string') visit(x, v => { a[i] = v; }); }); };
  (flow.Links || []).forEach((l     ) => { field(l, 'From'); field(l, 'To'); });
  (flow.Groups || []).forEach((g     ) => list(g.Members));
  BALANCE_ROLES.forEach(([, key]) => list(flow.Balance?.[key]));
  (flow.Panels || []).forEach((p     ) => { field(p, 'Node'); (p.Breakers || []).forEach((b     ) => field(b, 'Node')); });
  (flow.Clamps || []).forEach((c     ) => field(c, 'Channel'));
  (flow.AutoTags || []).forEach((r     ) => field(r, 'Match'));
  const loc = data?.Plugins?.locations || {};
  (loc.Placements || []).forEach((p     ) => field(p, 'Node'));
  (loc.AutoLocations || []).forEach((r     ) => field(r, 'Match'));
  const climate = (c     ) => { if (c) { list(c.Temperature); list(c.Humidity); } };
  (loc.Sites || []).forEach((s     ) => (s.Floors || []).forEach((f     ) => {
    (f.Rooms || []).forEach((r     ) => climate(r.Climate));
    (f.Areas || []).forEach((a     ) => climate(a.Climate));
  }));
}

function countNodeRefs(data     , id        ) {
  let n = 0;
  eachNodeRef(data, v => { if (v === id) n++; });
  const parents = data?.EnergyFlow?.Parents || {};
  return n + Object.entries(parents).filter(([c, p]) => c === id || p === id).length;
}

function renameNodeRefs(data     , from        , to        ) {
  eachNodeRef(data, (v, set) => { if (v === from) set(to); });
  const parents = data?.EnergyFlow?.Parents;
  if (parents) Object.keys(parents).forEach(child => {
    if (parents[child] === from) parents[child] = to;
    if (child === from) { parents[to] = parents[child]; delete parents[child]; }
  });
}

function openRenameDialog(node     , existingIds             , onRenamed                      ) {
  const { body, close } = overlay(`Rename ${node.Label || node.Id}`);
  const refs = countNodeRefs(state.data, node.Id);

  body.appendChild(el('div', { class: 'desc', text: `${refs} reference(s) and the local history move with it.` }));

  const warn = el('div', {
    class: 'desc',
    style: { border: '1px solid var(--bad)', borderRadius: '6px', padding: '8px', margin: '8px 0', color: 'var(--fg)' },
  });
  warn.appendChild(el('b', { text: 'Not moved: Home Assistant, Prometheus, EmonCMS.' }));
  warn.appendChild(el('div', { text: 'The MQTT topic, HA entity, Prometheus series and EmonCMS feed follow the ID. Their history stays under the old ID.' }));
  body.appendChild(warn);

  const row = el('div', { class: 'ld-toolbar' });
  const idIn = el('input', { type: 'text', value: node.Id, style: { width: '260px' } })                    ;
  const apply = btn('Rename', 'primary');
  const err = el('span', { class: 'desc', style: { margin: '0 0 0 8px', color: 'var(--bad)' } });
  row.append(idIn, apply, err);
  body.appendChild(row);

  apply.onclick = () => {
    const next = (idIn.value || '').trim();
    if (!next) { err.textContent = 'An ID is required.'; return; }
    if (next === node.Id) { close(); return; }
    if (existingIds.has(next)) { err.textContent = 'That ID already exists.'; return; }

    const from = node.Id;
    node.Id = next;
    renameNodeRefs(state.data, from, next);
    noteRename(from, next);

    toast(`Renamed ${from} → ${next}; ${refs} reference(s) updated. Save to apply.`, true);
    close();
    onRenamed(next);
  };
  idIn.onkeydown = (e     ) => { if (e.key === 'Enter') apply.onclick(null); };
}

// A labelled field (label above a control) for the node editor's form grid.
function field(labelText        , control             , hint                       ) {
  const f = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } });
  f.appendChild(el('label', { text: labelText, style: { fontSize: '11px', color: 'var(--muted)' } }));
  f.appendChild(control);
  if (hint && typeof hint !== 'string') f.appendChild(hint);
  else if (hint) f.appendChild(el('div', { class: 'desc', text: hint, style: { margin: '0', fontSize: '11px' } }));
  return f;
}

// Per-node editor (#129)
function renderNodeEditor(node     , links       , cand                  , rerender                           ) {
  const meta = kindMeta(node.Kind);
  const allowed = meta[2];
  // No frame and no header of its own
  const box = el('div', { class: 'node-editor' });
  const section = (title        , ...extra       ) => {
    const s = el('section', { class: 'ne-section' });
    s.appendChild(el('div', { class: 'ne-section-head' }, el('h5', { text: title }), ...extra));
    box.appendChild(s);
    return s;
  };

  // --- What it is ---
  const basics = section('Node');
  const grid = el('div', { class: 'node-editor-fields' });

  const labIn = el('input', { type: 'text', value: node.Label || '', placeholder: node.Id });
  labIn.onchange = () => { node.Label = labIn.value.trim() || undefined; };
  grid.appendChild(field('Name', labIn));

  const kindSel = el('select');
  NODE_KINDS.forEach(([v, label]) => kindSel.appendChild(el('option', { value: v, text: label })));
  kindSel.value = node.Kind || 'node';
  kindSel.onchange = () => { node.Kind = kindSel.value === 'node' ? undefined : kindSel.value; rerender(); };
  grid.appendChild(field('Kind', kindSel, choiceLine(kindSel, ['EnergyFlow', 'Nodes', 'Kind'])));

  // What it counts toward is not what it is.
  const flowCfg = ensure(state.data, 'EnergyFlow', {});
  const roleSel = el('select')                     ;
  roleSel.appendChild(el('option', { value: '', text: 'Nothing' }));
  BALANCE_ROLES.forEach(([role, , label]) => roleSel.appendChild(el('option', { value: role, text: label })));
  roleSel.value = balanceRoleOf(flowCfg, node.Id);
  roleSel.onchange = () => setBalanceRole(flowCfg, node.Id, roleSel.value);
  grid.appendChild(field('Counts toward', roleSel, 'Site total it is summed into.'));

  const modeSel = el('select');
  // An untracked slice is asked for on its parent now
  NODE_MODES.filter(([v]) => v !== 'untracked' || node.Mode === 'untracked')
    .forEach(([v, label]) => modeSel.appendChild(el('option', { value: v, text: label })));
  modeSel.value = node.Mode || 'auto';
  modeSel.onchange = () => {
    node.Mode = modeSel.value === 'auto' ? undefined : modeSel.value;
    if (node.Mode !== 'static') node.Value = undefined;  // a fixed value only belongs to a static node
    rerender();  // toggle the Fixed value field
  };
  grid.appendChild(field('Mode', modeSel, choiceLine(modeSel, ['EnergyFlow', 'Nodes', 'Mode'], 'Value with no measurement.')));

  const kindOf = (id        ) => id === node.Id ? node.Kind : cand.get(id)?.kind;
  if (node.Mode !== 'untracked' && links.some(l => l.To === node.Id) && dcSide(kindOf, links).has(node.Id)) {
    const wiringSel = el('select', { 'aria-label': 'Inputs wired in' })                     ;
    INPUT_WIRINGS.forEach(([v, label]) => wiringSel.appendChild(el('option', { value: v, text: label })));
    wiringSel.value = node.InputWiring || ((node.Tags || []).includes('pv-string') ? 'series' : '');
    wiringSel.onchange = () => { node.InputWiring = wiringSel.value || undefined; };
    grid.appendChild(field('Inputs wired in', wiringSel, choiceLine(wiringSel, ['EnergyFlow', 'Nodes', 'InputWiring'], 'How the nodes feeding this one combine.')));
  }

  // The fixed value only makes sense for a static leaf
  if ((node.Mode || 'auto') === 'static') {
    const valIn = el('input', { type: 'number', step: 'any', value: node.Value ?? '', placeholder: '—' });
    valIn.onchange = () => { const v = +valIn.value; node.Value = (valIn.value !== '' && !isNaN(v)) ? v : undefined; };
    grid.appendChild(field('Fixed value', valIn, 'Used unless a binding reports.'));
  }

  // The gauge's ceiling, for the kinds the Energy page draws a dial for.
  if (['solar', 'battery', 'grid', 'load', 'inverter'].includes(node.Kind || 'node')) {
    const maxIn = el('input', { type: 'number', step: 'any', min: '0', value: node.Max ?? '', placeholder: '—' });
    maxIn.onchange = () => { const v = +maxIn.value; node.Max = (maxIn.value !== '' && !isNaN(v) && v > 0) ? v : undefined; };
    grid.appendChild(field('Gauge max (W)', maxIn, 'Energy page gauge full scale. Blank: plain reading.'));
  }

  if ((node.Kind || 'node') === 'battery') {
    const stoIn = el('input', { type: 'number', step: 'any', value: node.StorageKwh ?? '', placeholder: 'kWh' });
    stoIn.onchange = () => { const v = +stoIn.value; node.StorageKwh = (stoIn.value !== '' && !isNaN(v)) ? v : undefined; };
    grid.appendChild(field('Storage (kWh)', stoIn));
  }

  const descIn = el('textarea', { class: 'ne-description', rows: '3', placeholder: 'Optional notes: what it is, where it is.' })                       ;
  descIn.value = node.Description || '';
  descIn.onchange = () => { node.Description = descIn.value.trim() ? descIn.value : undefined; };
  const descField = field('Description', descIn);
  descField.classList.add('ne-full');
  grid.appendChild(descField);
  basics.appendChild(grid);

  // --- Where its readings come from: one card per binding ---
  const sources        = ensure(node, 'Sources', []);
  const addBind = btn('+ Add binding', 'primary');
  addBind.onclick = () => {
    const used = new Set(sources.map((s     ) => s.Metric || 'realpower'));
    const metric = allowed.find((m        ) => !used.has(m)) || allowed[0];
    sources.push({ Type: 'mqtt', Metric: metric, Topic: '' });
    rerender();
  };
  const liveStatus = el('span', { class: 'ne-status' });
  const liveSlot = el('span', { class: 'ne-head-actions' });
  const bindSec = section('Live value bindings', el('span', { class: 'ne-count', text: sources.length ? String(sources.length) : '' }), liveSlot);
  bindSec.appendChild(el('div', { class: 'desc ne-desc', text: 'One binding per metric. MQTT topic, Modbus register or another source. Applies on save, no restart.' }));

  // Battery and grid flow both ways.
  const bidirectional = (node.Kind === 'battery' || node.Kind === 'grid');
  const dirLabels                         = node.Kind === 'battery' ? { out: 'Discharge', in: 'Charge', split: 'Split: + discharge / − charge' }
    : node.Kind === 'grid' ? { out: 'Import', in: 'Export', split: 'Split: + import / − export' }
    : { out: 'Out', in: 'In', split: 'Split: + out / − in' };

  /// A small labelled control inside a binding card.
  const slot = (label        , name        , ...controls       ) => {
    const s = el('div', { class: 'ne-slot' });
    s.dataset.field = name;
    s.appendChild(el('span', { class: 'ne-slot-label', text: label }));
    controls.forEach(c => s.appendChild(c));
    return s;
  };

  const list = el('div', { class: 'ne-bindings' });
  const liveCells                            = [];
  sources.forEach((src     ) => {
    const card = el('div', { class: 'ne-binding' });
    const metric = src.Metric || 'realpower';
    const type = (src.Type || 'mqtt').toLowerCase();

    const head = el('div', { class: 'ne-bind-head' });
    const metricSel = el('select', { class: 'ne-metric', title: 'Metric' });
    const opts = allowed.includes(metric) ? allowed : [metric, ...allowed];
    opts.forEach((m        ) => metricSel.appendChild(el('option', { value: m, text: metricLabel(m) })));
    metricSel.value = metric;
    metricSel.onchange = () => { src.Metric = metricSel.value; src.Unit = undefined; rerender(); };
    const typeSel = el('select', { class: 'ne-type', title: 'Source type' });
    sourceTypes(state.schema).forEach(([v, label]) => typeSel.appendChild(el('option', { value: v, text: label })));
    typeSel.value = src.Type || 'mqtt';
    typeSel.onchange = () => { src.Type = typeSel.value; rerender(); };  // the source fields differ per type
    choiceTips(metricSel, 'EnergyFlow', 'Nodes', 'Sources', 'Metric');
    choiceTips(typeSel, 'EnergyFlow', 'Nodes', 'Sources', 'Type');
    const liveCell = el('span', { class: 'ne-live', text: '…', title: LIVE_HINT });
    liveCells.push({ src, cell: liveCell });
    const rm = el('button', { class: 'ne-remove', type: 'button', text: '✕', title: 'Remove this binding' })                     ;
    rm.setAttribute('aria-label', 'Remove');
    rm.onclick = () => { sources.splice(sources.indexOf(src), 1); rerender(); };
    head.append(metricSel, typeSel, liveCell, rm);
    card.appendChild(head);
    // Said at the point of choosing that this one won't roll up.
    if (!isAdditiveMetric(metric))
      card.appendChild(el('div', { class: 'desc ne-note', text: 'Per-node only — not summed up the tree.',
        title: `${metricLabel(metric)} describes a condition at a point, so it is never added up the tree.` }));

    const bodyRow = el('div', { class: 'ne-bind-body' });
    if (type === 'derived') {
      // Nothing to point at
      const m = metric.toLowerCase();
      const rule = (state.derivations || []).find((d     ) => d.metric === m);
      const bound = (x        ) => sources.some((o     ) => o !== src
        && (o.Type || 'mqtt').toLowerCase() !== 'derived'
        && (o.Metric || 'realpower').toLowerCase() === x);
      const have = (x        , seen              = new Set())          => {
        if (bound(x)) return true;
        if (seen.has(x)) return false;
        seen.add(x);
        const r = (state.derivations || []).find((d     ) => d.metric === x);
        return (r?.from || []).some((f     ) => have(f.a, seen) && have(f.b, seen));
      };
      const reach = (x        ) => have(x, new Set([m]));
      const usable = (rule?.from || []).find((f     ) => reach(f.a) && reach(f.b));
      const what = el('div', { class: 'ne-derived' });
      // No relations from the backend.
      if (!(state.derivations || []).length) {
        what.appendChild(el('span', { class: 'desc', style: { margin: '0' }, text: 'calculated from this node’s other readings' }));
      } else if (!rule) {
        what.appendChild(el('span', { class: 'desc', style: { margin: '0' }, text: `'${metricLabel(m)}' cannot be calculated` }));
        what.appendChild(el('div', { class: 'desc', style: { margin: '2px 0 0', color: 'var(--bad)' },
          text: `These can: ${(state.derivations || []).map((d     ) => d.name).join(', ')}.` }));
      } else if (usable) {
        what.appendChild(el('span', { class: 'desc', style: { margin: '0' }, text: `= ${usable.label}` }));
        if (usable.assumes)
          what.appendChild(el('div', { class: 'desc', style: { margin: '2px 0 0', color: 'var(--warn)' }, text: `assumes ${usable.assumes}` }));
      } else {
        what.appendChild(el('span', { class: 'desc', style: { margin: '0' }, text: `= ${(rule.from[0] || {}).label || ''}` }));
        what.appendChild(el('div', { class: 'desc', style: { margin: '2px 0 0', color: 'var(--bad)' },
          text: 'Needs ' + (rule.from || []).map((f     ) => `${metricLabel(f.a)} and ${metricLabel(f.b)}`).join(', or ') + ' on this node.' }));
      }
      bodyRow.appendChild(slot('Calculated', 'source', what));
    }
    else if (type === 'emoncms' || sourceEditorFor(type) || (type !== 'mqtt' && type !== 'modbus')) {
      // Editors shared with other pages hand back two cells
      const make = type === 'emoncms' ? emonCmsSourceEditor : (sourceEditorFor(type) || genericSourceEditor);
      const [srcCell, detailCell] = make(src, () => refreshDirty());
      bodyRow.append(slot(type === 'emoncms' ? 'Feed' : 'Source', 'source', srcCell), slot('Details', 'details', detailCell));
    }
    else if (type === 'modbus') {
      const connections        = (state.data?.Modbus?.Connections) || [];
      const connSel = el('select');
      connSel.appendChild(el('option', { value: '', text: connections.length ? '— pick a connection —' : 'none — add one in Modbus' }));
      connections.forEach((c     ) => connSel.appendChild(el('option', { value: c.Id, text: c.Name || c.Id })));
      connSel.value = src.Connection || '';
      connSel.onchange = () => { src.Connection = connSel.value || undefined; };
      const regIn = el('input', { type: 'number', value: src.Register ?? 0, class: 'ne-narrow' });
      regIn.onchange = () => { const v = +regIn.value; src.Register = !isNaN(v) ? v : 0; };
      const regTypeSel = el('select');
      MODBUS_REGISTER_TYPES.forEach(t => regTypeSel.appendChild(el('option', { value: t, text: t })));
      regTypeSel.value = src.RegisterType || 'holding';
      regTypeSel.onchange = () => { src.RegisterType = regTypeSel.value === 'holding' ? undefined : regTypeSel.value; };
      const dtSel = el('select');
      MODBUS_DATATYPES.forEach(t => dtSel.appendChild(el('option', { value: t, text: t })));
      dtSel.value = src.DataType || 'uint16';
      const woSel = el('select');
      MODBUS_WORDORDERS.forEach(t => woSel.appendChild(el('option', { value: t, text: t })));
      woSel.value = src.WordOrder || 'big';
      woSel.onchange = () => { src.WordOrder = woSel.value === 'big' ? undefined : woSel.value; };
      // Word order only matters for 32-bit types
      const is32 = () => ['uint32', 'int32', 'float32'].includes(dtSel.value);
      woSel.disabled = !is32();
      dtSel.onchange = () => { src.DataType = dtSel.value === 'uint16' ? undefined : dtSel.value; woSel.disabled = !is32(); };
      choiceTips(regTypeSel, 'EnergyFlow', 'Nodes', 'Sources', 'RegisterType');
      choiceTips(dtSel, 'EnergyFlow', 'Nodes', 'Sources', 'DataType');
      choiceTips(woSel, 'EnergyFlow', 'Nodes', 'Sources', 'WordOrder');
      const explore = btn('Browse…');
      explore.title = 'Read a block of registers from the device and choose one.';
      explore.onclick = () => openModbusExplorer(src, rerender);
      bodyRow.append(slot('Connection', 'source', connSel), slot('Register', 'register', regIn), slot('Bank', 'bank', regTypeSel),
        slot('Type', 'datatype', dtSel), slot('Word order', 'wordorder', woSel), slot(' ', 'browse', explore));
    } else {
      // The topic, with autocomplete off what the broker is actually carrying.
      const topicIn = el('input', { type: 'text', value: src.Topic || '', placeholder: 'solar_assistant/inverter_1/pv_power/state' })                    ;
      const fieldIn = el('input', { type: 'text', value: src.JsonField || '', placeholder: 'optional', class: 'ne-narrow' })                    ;
      const suggest = topicSuggester(topicIn, () => {
        src.Topic = topicIn.value.trim();
        applyTopicHint(src, topicIn.value.trim(), fieldIn, rerender);
      });
      topicIn.onchange = () => { src.Topic = topicIn.value.trim(); applyTopicHint(src, src.Topic, fieldIn, rerender); };
      const browse = btn('Browse');
      browse.title = 'Browse the topics currently on the broker and pick one.';
      browse.onclick = () => openTopicPicker(topicIn.value.trim(), picked => {
        topicIn.value = picked;
        src.Topic = picked;
        applyTopicHint(src, picked, fieldIn, rerender);
      });
      const topicRow = el('div', { class: 'ne-topic' }, topicIn, browse);
      const topicSlot = slot('Topic', 'source', topicRow, suggest.list);
      topicSlot.classList.add('ne-grow');
      fieldIn.onchange = () => { src.JsonField = fieldIn.value.trim() || undefined; };
      bodyRow.append(topicSlot, slot('JSON field', 'details', fieldIn, jsonFieldSuggester(fieldIn, () => src.Topic || '')));
    }
    card.appendChild(bodyRow);

    // How the reading is taken
    const opt = el('div');
    if (bidirectional && DIRECTIONAL_METRICS.includes(metric)) {
      const dirs = SIGNED_METRICS.includes(metric) ? ['out', 'in', 'split'] : ['out', 'in'];
      const dirSel = el('select');
      dirs.forEach(d => dirSel.appendChild(el('option', { value: d, text: dirLabels[d] })));
      dirSel.value = dirs.includes(src.Direction) ? src.Direction : 'out';
      dirSel.title = 'What this source measures: the node supplying or drawing. Split takes one signed value and fans it into both.';
      dirSel.onchange = () => { src.Direction = dirSel.value === 'out' ? undefined : dirSel.value; rerender(); };
      choiceTips(dirSel, 'EnergyFlow', 'Nodes', 'Sources', 'Direction');
      opt.appendChild(slot('Direction', 'direction', dirSel));
    }
    // Does this counter run forever, or does the device reset it every day?
    if (metric === 'energy') {
      const accSel = el('select');
      [['lifetime', 'Lifetime'], ['period', 'Daily']].forEach(([v, t]) => accSel.appendChild(el('option', { value: v, text: t })));
      accSel.value = src.Accumulation === 'period' ? 'period' : 'lifetime';
      accSel.onchange = () => { src.Accumulation = accSel.value === 'lifetime' ? undefined : accSel.value; refreshDirty(); };
      choiceTips(accSel, 'EnergyFlow', 'Nodes', 'Sources', 'Accumulation');
      opt.appendChild(slot('Counter', 'counter', accSel));
    }
    // Input unit → converted to the metric's canonical unit on ingest.
    const [, , canonical, units] = metricMeta(metric);
    if (units.length > 1) {
      const unitSel = el('select');
      units.forEach((u        ) => unitSel.appendChild(el('option', { value: u, text: u || '—' })));
      unitSel.value = src.Unit || canonical;
      unitSel.onchange = () => { src.Unit = unitSel.value === canonical ? undefined : unitSel.value; };
      opt.appendChild(slot('Unit', 'unit', unitSel));
    }
    if (type !== 'derived') {
      // Scale carries the magnitude
      const scaleIn = el('input', { type: 'number', step: 'any', value: Math.abs(src.Scale ?? 1), class: 'ne-narrow' });
      const setScale = (magnitude        , invert         ) => {
        const v = (invert ? -1 : 1) * (isNaN(magnitude) || magnitude === 0 ? 1 : Math.abs(magnitude));
        src.Scale = v === 1 ? undefined : v;
      };
      scaleIn.onchange = () => setScale(+scaleIn.value, (src.Scale ?? 1) < 0);
      opt.appendChild(slot('Scale', 'scale', scaleIn));
      // Sign only means anything where the value has a direction
      if (SIGNED_METRICS.includes(metric)) {
        const inv = el('input', { type: 'checkbox' })                    ;
        inv.checked = (src.Scale ?? 1) < 0;
        inv.onchange = () => setScale(+scaleIn.value, inv.checked);
        const s = slot('Invert', 'invert', el('span', { class: 'ne-check' }, inv, el('span', { text: 'flip sign' })));
        s.title = 'Flip the sign of this reading, for a source that publishes export or discharge the other way round.';
        opt.appendChild(s);
      }
    }
    // On one line with the source where there is room
    [...opt.children].forEach((c     ) => bodyRow.appendChild(c));
    list.appendChild(card);
  });
  if (sources.length) bindSec.appendChild(list);
  else bindSec.appendChild(el('div', { class: 'ne-empty', text: 'No bindings. The node is valued by its mode and what it feeds.' }));
  bindSec.appendChild(el('div', { class: 'ne-add' }, addBind));

  // Live values for every binding.
  if (liveCells.length) {
    const setCell = (cell     , value               , err         , metric         ) => {
      cell.classList.remove('is-good', 'is-bad');
      if (value == null) { cell.textContent = err ? 'err' : '—'; if (err) cell.classList.add('is-bad'); cell.title = err || ('No live value yet. ' + LIVE_HINT); }
      else { const cu = metricMeta(metric)[2]; cell.textContent = formatMeasure(value, cu); cell.classList.add('is-good'); cell.title = LIVE_HINT; }
    };
    // A Modbus device is a shared serial resource
    const refresh = async (probe = false) => {
      let probeMsg = '';
      if (probe) {
        const modbus = liveCells.filter(lc => (lc.src.Type || 'mqtt') === 'modbus');
        const conns        = (state.data?.Modbus?.Connections) || [];
        const byConn = new Map                                   ();
        modbus.forEach(lc => { const id = lc.src.Connection || ''; (byConn.get(id) || byConn.set(id, []).get(id) ).push(lc); });
        for (const [connId, cells] of byConn) {
          const conn = conns.find(c => c.Id === connId);
          if (!conn) { cells.forEach(lc => setCell(lc.cell, null, 'pick a connection')); probeMsg = 'Pick a Modbus connection.'; continue; }
          try {
            const r = await api('/api/modbus/probe', { method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ Host: conn.Host, Port: conn.Port, UnitId: conn.UnitId, Framing: conn.Framing, TimeoutMs: conn.TimeoutMs, Items: cells.map(lc => lc.src) }) });
            if (!r.body.ok) { cells.forEach(lc => setCell(lc.cell, null, 'err')); probeMsg = r.body.message || 'probe failed'; continue; }
            const readings = r.body.readings || [];
            cells.forEach((lc, i) => setCell(lc.cell, readings[i]?.value ?? null, readings[i]?.error, lc.src.Metric));
            const firstErr = readings.find((rd     ) => rd?.error)?.error;
            if (firstErr) probeMsg = (r.body.message || '') + ' — ' + firstErr;
          } catch (e     ) { cells.forEach(lc => setCell(lc.cell, null, 'err')); probeMsg = String(e?.message || e); }
        }
      }
      // Every binding not just device-probed reads the shared live cache the running ingests fill.
      const cached = probe ? liveCells.filter(lc => (lc.src.Type || 'mqtt') !== 'modbus') : liveCells;
      if (cached.length) {
        try {
          const reqs        = [];
          const plan = cached.map(lc => {
            const m = lc.src.Metric || 'realpower';
            if (lc.src.Direction === 'split') { const i0 = reqs.length; reqs.push({ Node: node.Id, Metric: m }, { Node: node.Id, Metric: m + '#in' }); return { lc, split: true, i0 }; }
            const i0 = reqs.length; reqs.push({ Node: node.Id, Metric: sourceMetricKey(lc.src) }); return { lc, split: false, i0 };
          });
          const r = await api('/api/flow/live', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(reqs) });
          const vals = (r.body && r.body.values) || [];
          plan.forEach(p => {
            if (p.split) {
              const o = vals[p.i0]?.value, iv = vals[p.i0 + 1]?.value;
              setCell(p.lc.cell, (o == null && iv == null) ? null : (o || 0) - (iv || 0), undefined, p.lc.src.Metric);
            } else setCell(p.lc.cell, vals[p.i0]?.value ?? null, undefined, p.lc.src.Metric);
          });
        } catch (e     ) { cached.forEach(lc => setCell(lc.cell, null, 'err')); }
      }
      liveStatus.textContent = probeMsg || `live · ${new Date().toLocaleTimeString()}`;
      liveStatus.classList.toggle('is-bad', !!probeMsg);
    };
    const hasModbus = liveCells.some(lc => (lc.src.Type || 'mqtt') === 'modbus');
    const refreshBtn = btn(hasModbus ? 'Test device read' : 'Refresh values', 'small');
    if (hasModbus) refreshBtn.title = 'Connect to the device now and test these bindings. Some gateways allow one client at a time, so this can interrupt normal polling.';
    refreshBtn.onclick = () => refresh(true);
    liveSlot.append(liveStatus, refreshBtn);
    refresh(false);
    // Self-cleaning
    const timer = setInterval(() => { if (!document.body.contains(box)) { clearInterval(timer); return; } refresh(false); }, 2000);
  }

  // --- Feeders & children (wiring) — the parent/child specification, alongside the visual Flow tab. ---
  const wireSec = section('Feeders & children');
  wireSec.appendChild(el('div', { class: 'desc ne-desc', text: 'Same wiring as the Flow tab. A load cannot feed anything.' }));

  const nm = (id        ) => (cand.get(id) || {}).label || id;
  const addLink = (from        , to        ) => {
    if (from === to || links.some(l => l.From === from && l.To === to)) return;
    if (wouldLoop(links, from, to)) { toast('That would create a feeder loop.', false); return; }
    // A panel is fed from one place.
    const already = (cand.get(to) || {}).kind === 'panel' ? links.find(l => l.To === to) : null;
    if (already) { toast(`${nm(to)} is a panel, and a panel is fed from one place — it is already fed by ${nm(already.From)}. Drop that first.`, false); return; }
    links.push({ From: from, To: to });
  };
  const removeLink = (from        , to        ) => { const i = links.findIndex(l => l.From === from && l.To === to); if (i >= 0) links.splice(i, 1); };
  const wireRow = (title        , current          , onAdd                     , onRemove                     , offer                          = () => true) => {
    const row = el('div', { class: 'ne-wire' });
    row.appendChild(el('span', { class: 'ne-wire-label', text: title }));
    const chips = el('div', { class: 'ne-wire-chips' });
    current.forEach(other => {
      const chip = el('span', { class: 'ne-chip' });
      const x = el('button', { class: 'ne-chip-x', type: 'button', text: '✕', title: `Remove ${nm(other)}` });
      x.onclick = () => { onRemove(other); rerender(); };
      chip.append(nm(other), x); chips.appendChild(chip);
    });
    if (!current.length) chips.appendChild(el('span', { class: 'ne-none', text: 'none' }));
    const options = [...cand.keys()].filter(id => id !== node.Id && !current.includes(id) && offer(id)).sort((a, b) => nm(a).localeCompare(nm(b)));
    const search = el('input', { type: 'search', placeholder: 'search…', class: 'ne-wire-search' })                    ;
    const sel = el('select', { class: 'ne-wire-pick' })                     ;
    const matches = () => {
      const f = (search.value || '').trim().toLowerCase();
      return f ? options.filter(id => (id + ' ' + nm(id)).toLowerCase().includes(f)) : options;
    };
    const fill = () => {
      const m = matches();
      sel.innerHTML = '';
      sel.appendChild(el('option', { value: '', text: m.length ? `+ add… (${m.length})` : 'no match' }));
      m.forEach(id => sel.appendChild(el('option', { value: id, text: nm(id) })));
    };
    search.oninput = fill;
    search.onkeydown = (e     ) => {
      if (e.key !== 'Enter') return;
      const m = matches();
      if (m.length === 1) { onAdd(m[0]); rerender(); }
    };
    fill();
    sel.onchange = () => { if (sel.value) { onAdd(sel.value); rerender(); } };
    row.append(chips, el('div', { class: 'ne-wire-add' }, search, sel));
    return row;
  };
  wireSec.appendChild(wireRow('Fed by', links.filter(l => l.To === node.Id).map(l => l.From), o => addLink(o, node.Id), o => removeLink(o, node.Id),
    id => !feedsNothing((cand.get(id) || {}).kind)));
  wireSec.appendChild(wireRow('Feeds', links.filter(l => l.From === node.Id).map(l => l.To), o => addLink(node.Id, o), o => removeLink(node.Id, o)));
  if (!feedsNothing(node.Kind) && node.Mode !== 'untracked' && node.Mode !== 'residual') {
    // Explicit either way once touched
    const untrackedBox = el('input', { type: 'checkbox', checked: node.CreateUntracked ?? untrackedByDefault(node.Kind) })                    ;
    untrackedBox.onchange = () => { node.CreateUntracked = untrackedBox.checked; };
    wireSec.appendChild(field('Create untracked', el('span', { class: 'ne-check' }, untrackedBox,
      el('span', { text: `add "${node.Label || node.Id}: Untracked" beneath it` })),
      'What this node measures beyond its children, as a node of its own. Needs a reading on this node.'));
  }

  // --- Filing: tags, its circuit, and where its EmonCMS feeds go. Folded until something is set. ---
  const more = el('details', { class: 'ne-more' })                      ;
  const filed = [(node.Tags || []).length, node.Circuit, node.EmonCmsTag, node.EmonCmsVirtualTag, node.Hidden].filter(Boolean).length;
  more.open = filed > 0 || nodeEditorFilingOpen;
  more.addEventListener('toggle', () => { nodeEditorFilingOpen = more.open; });
  more.appendChild(el('summary', { class: 'ne-more-summary' },
    el('span', { text: 'Tags, circuit & EmonCMS' }),
    el('span', { class: 'ne-count', text: filed ? `${filed} set` : '' })));
  const moreGrid = el('div', { class: 'node-editor-fields' });

  // Tags (#342).
  const tags = ensure(node, 'Tags', []);
  moreGrid.appendChild(field('Tags', tagInput(tags, {
    placeholder: 'critical, rack-1',
    onChange: () => { if (!tags.length) node.Tags = undefined; rerender(); },
  }), 'Filter, highlight and export by tag. Never changes a reading.'));

  // Which circuit it is plugged into (#465).
  const circSel = choiceSelect(circuitChoices(), node.Circuit || '', '— not known —');
  circSel.onchange = () => { node.Circuit = circSel.value || undefined; };
  moreGrid.appendChild(field('Circuit', circSel, 'Breaker it is on. Counted among its metered devices.'));
  const hiddenBox = el('input', { type: 'checkbox', checked: !!node.Hidden })                    ;
  hiddenBox.onchange = () => { node.Hidden = hiddenBox.checked || undefined; };
  moreGrid.appendChild(field('Hidden', el('span', { class: 'ne-check' }, hiddenBox, el('span', { text: 'hide on the flow diagrams' }))));

  // Where this node's EmonCMS feeds are filed
  const emonTag = el('input', { type: 'text', value: node.EmonCmsTag || '', placeholder: 'EmonCMS default' })                    ;
  emonTag.onchange = () => { node.EmonCmsTag = emonTag.value.trim() || undefined; };
  // Previewed with this node's own id, label and kind
  const nodeVars = { node: node.Id, label: node.Label || node.Id, kind: node.Kind || 'node' };
  const emonTagField = field('EmonCMS tag', emonTag);
  emonTagField.appendChild(templateHelp(emonTag, ['node', 'label', 'kind'], { examples: nodeVars, whenBlank: 'EmonCMS page default' }));
  emonTagField.classList.add('ne-wide');
  moreGrid.appendChild(emonTagField);
  const emonVirtualTag = el('input', { type: 'text', value: node.EmonCmsVirtualTag || '', placeholder: 'EmonCMS default' })                    ;
  emonVirtualTag.onchange = () => { node.EmonCmsVirtualTag = emonVirtualTag.value.trim() || undefined; };
  const emonVirtualField = field('EmonCMS virtual-feed tag', emonVirtualTag);
  emonVirtualField.appendChild(templateHelp(emonVirtualTag, ['node', 'label', 'kind'], { examples: nodeVars, whenBlank: 'EmonCMS page default' }));
  emonVirtualField.classList.add('ne-wide');
  moreGrid.appendChild(emonVirtualField);
  more.appendChild(moreGrid);
  box.appendChild(more);

  // --- Settings plugins keep on this node. Folded until one of them has something set. ---
  if (extensionsFor('node').length) {
    const ext = el('details', { class: 'ne-more ne-ext' })                      ;
    const kept = Object.keys(node.Ext || {}).length;
    ext.open = kept > 0 || nodeEditorPluginsOpen;
    ext.addEventListener('toggle', () => { nodeEditorPluginsOpen = ext.open; });
    ext.appendChild(el('summary', { class: 'ne-more-summary' },
      el('span', { text: 'Plugin settings' }),
      el('span', { class: 'ne-count', text: kept ? `${kept} set` : '' })));
    const at = ((state.data?.EnergyFlow?.Nodes || [])         ).indexOf(node);
    renderExtensions('node', node, ext, ['EnergyFlow', 'Nodes', String(at)]);
    box.appendChild(ext);
  }

  return box;
}

let nodeEditorFilingOpen = false;
/// Likewise for the plugin settings.
let nodeEditorPluginsOpen = false;

// ── sections/nodes.ts ───────────────────────────────────────────
// Nodes page and the group manager.

function flowCandidates(lastGraph     , customNodes       ) {
  const cand = new Map             ();
  const legs = breakerLegs(state.data?.EnergyFlow);
  (lastGraph?.nodes || [])
    .filter((n     ) => !String(n.id || '').includes('#') && !legs.has(String(n.id || '').toLowerCase()))
    .forEach((n     ) => cand.set(n.id, { id: n.id, label: n.label, kind: n.kind }));
  new Set(legs.values()).forEach(b => { if (!cand.has(b.id)) cand.set(b.id, { id: b.id, label: b.label, kind: 'breaker' }); });
  customNodes.filter((n     ) => !legs.has(String(n.Id || '').toLowerCase())).forEach((n     ) => cand.set(n.Id, { id: n.Id, label: n.Label || n.Id, kind: n.Kind || 'node', custom: true }));
  return cand;
}

// Auto-tag rules.
function renderAutoTagRules(flow     , cand                  , rerender            ) {
  const rules = ensure(flow, 'AutoTags', []);
  const box = el('div', { style: { margin: '18px 0' } });
  box.appendChild(el('h3', { text: 'Tags for PDUs and outlets', style: { margin: '4px 0', fontSize: '15px' } }));
  box.appendChild(el('div', { class: 'desc', text: 'Tags for PDUs and outlets. Match by node ID, with * for anything: “outlet:rack_pdu_1:*” is every outlet on that PDU, “pdu:*” is every PDU.' }));

  const ids = [...cand.keys()].filter(id => id.startsWith('pdu:') || id.startsWith('outlet:'));

  const t = el('table', { class: 'ld' });
  const head = el('tr');
  ['Match', 'Tags', 'Matches now', ''].forEach(h => head.appendChild(el('th', { text: h })));
  t.appendChild(el('thead', {}, head));
  const tb = el('tbody');

  rules.forEach((r     , i        ) => {
    const tr = el('tr');
    const matchIn = el('input', { type: 'text', value: r.Match || '', placeholder: 'outlet:rack_pdu_1:*' })                    ;
    matchIn.onchange = () => { r.Match = matchIn.value.trim(); refreshDirty(); rerender(); };
    tr.appendChild(el('td', {}, matchIn));

    const tags = ensure(r, 'Tags', []);
    tr.appendChild(el('td', {}, tagInput(tags, { placeholder: 'rack-1, critical', onChange: rerender })));

    const hits = ids.filter(id => globMatches(r.Match || '', id));
    tr.appendChild(el('td', {}, el('span', {
      class: 'desc', style: { margin: '0', color: hits.length ? '' : 'var(--warn)' },
      text: hits.length ? `${hits.length} node(s)` : 'nothing',
      title: hits.length ? hits.slice(0, 20).join('\n') + (hits.length > 20 ? `\n…and ${hits.length - 20} more` : '')
        : 'No PDU or outlet on the current graph has an ID this matches.',
    })));

    const del = btn('Remove', 'danger');
    del.onclick = () => { rules.splice(i, 1); refreshDirty(); rerender(); };
    tr.appendChild(el('td', {}, del));
    tb.appendChild(tr);
  });
  t.appendChild(tb);
  if (rules.length) box.appendChild(t);

  const add = btn('+ Add tag rule');
  add.onclick = () => { rules.push({ Match: '', Tags: [] }); refreshDirty(); rerender(); };
  box.appendChild(add);
  return box;
}

/// Matches AutoTags.Matches: '*' is the only wildcard.
function globMatches(pattern        , id        )          {
  if (!pattern) return false;
  const rx = '^' + pattern.split('*').map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$';
  return new RegExp(rx, 'i').test(id);
}

// Group manager.
function renderGroupManager(flow     , cand                  , rerender            ) {
  const groups = ensure(flow, 'Groups', []);
  const box = el('div', { style: { margin: '18px 0' } });
  box.appendChild(el('h3', { text: 'Groups', style: { margin: '4px 0', fontSize: '15px' } }));
  box.appendChild(el('div', { class: 'desc', text: 'Nodes shown as one collapsible node on the flow graphs.' }));

  const nm = (id        ) => (cand.get(id) || {}).label || id;

  const addBar = el('div', { class: 'ld-toolbar' });
  const idIn = el('input', { type: 'text', placeholder: 'group ID (e.g. incoming_pv)' })                    ;
  const labIn = el('input', { type: 'text', placeholder: 'label (e.g. Incoming PV)' })                    ;
  const kindSel = el('select', { style: { width: 'auto' } });
  NODE_KINDS.forEach(([v, label]) => kindSel.appendChild(el('option', { value: v, text: label })));
  choiceTips(kindSel, 'EnergyFlow', 'Groups', 'Kind');
  const addBtn = btn('Add group', 'primary');
  addBtn.onclick = () => {
    const id = (idIn.value || '').trim();
    if (!id) { toast('A group ID is required.', false); return; }
    if (groups.some((g     ) => g.Id === id) || cand.has(id)) { toast('That ID already exists.', false); return; }
    const g      = { Id: id, Label: (labIn.value || '').trim() || id, Members: [] };
    if (kindSel.value !== 'node') g.Kind = kindSel.value;
    groups.push(g);
    rerender();
  };
  addBar.append(idIn, labIn, kindSel, addBtn);
  box.appendChild(addBar);

  const anchorRow = el('div', { class: 'ld-toolbar' });
  anchorRow.appendChild(el('span', { class: 'desc', style: { margin: '0' }, text: 'Or turn an existing node into a group:' }));
  const anchorSel = el('select', { style: { width: 'auto' } })                     ;
  anchorSel.appendChild(el('option', { value: '', text: '— pick a node —' }));
  [...cand.keys()].filter(id => !groups.some((g     ) => g.Id === id)).sort((a, b) => nm(a).localeCompare(nm(b)))
    .forEach(id => anchorSel.appendChild(el('option', { value: id, text: nm(id) })));
  anchorSel.onchange = () => {
    const id = anchorSel.value; if (!id) return;
    groups.push({ Id: id, Label: nm(id), Members: [] });
    toast(`“${nm(id)}” is now a group — add its members below.`, true);
    rerender();
  };
  anchorRow.appendChild(anchorSel);
  box.appendChild(anchorRow);

  if (!groups.length) { box.appendChild(el('div', { class: 'desc', text: 'No groups yet — add one above, then pick its members.' })); return box; }

  groups.forEach((g     ) => {
    const card = el('div', { style: { border: '1px solid var(--line)', borderRadius: '6px', padding: '10px', margin: '8px 0', background: 'var(--panel2)' } });
    const head = el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } });
    const labEdit = el('input', { type: 'text', value: g.Label || g.Id, style: { width: '200px' } })                    ;
    labEdit.onchange = () => { g.Label = labEdit.value.trim() || g.Id; };
    const kindEdit = el('select', { style: { width: 'auto' } });
    NODE_KINDS.forEach(([v, label]) => kindEdit.appendChild(el('option', { value: v, text: label })));
    kindEdit.value = g.Kind || 'node';
    choiceTips(kindEdit, 'EnergyFlow', 'Groups', 'Kind');
    kindEdit.onchange = () => { g.Kind = kindEdit.value === 'node' ? undefined : kindEdit.value; };
    const del = btn('Delete', 'danger');
    del.onclick = () => { groups.splice(groups.indexOf(g), 1); groups.forEach((x     ) => { if (x.Parent === g.Id) delete x.Parent; }); toast(`Group ${g.Label || g.Id} deleted.`, true); rerender(); };
    const within = (x     ) => { for (let p      = x, n = 0; p && n < groups.length; p = groups.find((q     ) => q.Id === p.Parent), n++) if (p === g) return true; return false; };
    const parentSel = el('select', { style: { width: 'auto' }, title: 'Group this group is nested in' })                     ;
    parentSel.appendChild(el('option', { value: '', text: 'Not nested' }));
    groups.filter((x     ) => !within(x)).forEach((x     ) => parentSel.appendChild(el('option', { value: x.Id, text: `In ${x.Label || x.Id}` })));
    parentSel.value = g.Parent || '';
    parentSel.onchange = () => { if (parentSel.value) g.Parent = parentSel.value; else delete g.Parent; };
    head.append(el('code', { text: g.Id, style: { color: 'var(--muted)' } }), labEdit, kindEdit, parentSel, del);
    card.appendChild(head);

    const expRow = el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', margin: '8px 0 0' } });
    const expSel = el('select', { style: { width: 'auto' }, title: 'How the group draws when expanded' })                     ;
    [['replace', 'Replace with members'], ['parents', 'Nest members as parents'], ['children', 'Nest members as children']]
      .forEach(([v, t]) => expSel.appendChild(el('option', { value: v, text: t })));
    expSel.value = g.Expand || 'replace';
    choiceTips(expSel, 'EnergyFlow', 'Groups', 'Expand');
    expSel.onchange = () => { if (expSel.value === 'replace') delete g.Expand; else g.Expand = expSel.value; };
    const allBox = el('input', { type: 'checkbox', checked: !!g.ExpandChildren })                    ;
    allBox.onchange = () => { if (allBox.checked) g.ExpandChildren = true; else delete g.ExpandChildren; };
    expRow.append(el('span', { class: 'desc', style: { margin: '0', minWidth: '64px' }, text: 'Expanded' }), expSel,
      el('label', { style: { display: 'inline-flex', gap: '5px', alignItems: 'center' } }, allBox, 'Expand all children'));
    card.appendChild(expRow);

    const memRow = el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', margin: '8px 0 0' } });
    memRow.appendChild(el('span', { class: 'desc', style: { margin: '0', minWidth: '64px' }, text: 'Members' }));
    (g.Members || []).forEach((m        ) => {
      const chip = el('span', { style: { display: 'inline-flex', gap: '5px', alignItems: 'center', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: '10px', padding: '1px 8px', fontSize: '12px' } });
      const x = el('span', { text: '✕', style: { cursor: 'pointer', color: 'var(--bad)' } });
      x.onclick = () => { g.Members.splice(g.Members.indexOf(m), 1); rerender(); };
      chip.append(nm(m), x); memRow.appendChild(chip);
    });
    const sel = el('select', { style: { width: 'auto' } })                     ;
    sel.appendChild(el('option', { value: '', text: '+ add member…' }));
    [...cand.keys()].filter(id => id !== g.Id && !(g.Members || []).includes(id)).sort((a, b) => nm(a).localeCompare(nm(b)))
      .forEach(id => sel.appendChild(el('option', { value: id, text: nm(id) })));
    sel.onchange = () => { if (sel.value) { ensure(g, 'Members', []).push(sel.value); rerender(); } };
    memRow.appendChild(sel);
    card.appendChild(memRow);
    box.appendChild(card);
  });

  return box;
}

let nodeModal                                                      = null;

let editOnOpen                = null;
function editNodeOnNextOpen(id        ) { editOnOpen = id; }

/// `andDeselect` also clears the selected row.
function closeNodeModal(andDeselect = false) {
  const m = nodeModal;
  nodeModal = null;
  if (m) m.close();
  if (andDeselect) nodeModalDone?.();
}
let nodeModalDone                      = null;

function syncNodeModal(node     , links       , cand                  , editing                       , rerender            ) {
  if (!node) { closeNodeModal(); return; }
  nodeModalDone = () => { editing.id = null; rerender(); };
  if (nodeModal && nodeModal.id !== node.Id) closeNodeModal();
  if (!nodeModal) {
    const status = el('span', { class: 'sheet-dirty' });
    const save = el('button', { class: 'primary', type: 'button', text: 'Save' })                     ;
    const done = el('button', { type: 'button', text: 'Done' })                     ;
    save.onclick = () => (document.getElementById('btn-save')       )?.click();
    const unwatch = onDirty((list       ) => {
      const n = list.length;
      status.textContent = n ? `${n} unsaved change${n === 1 ? '' : 's'}` : 'All changes saved';
      status.classList.toggle('is-dirty', n > 0);
      save.disabled = n === 0;
    });
    const o = overlay(`Edit node — ${node.Label || node.Id}`, () => { unwatch(); nodeModal = null; editing.id = null; rerender(); },
      { footer: el('div', { class: 'sheet-foot-row' }, status, save, done), className: 'node-sheet', sub: node.Id });
    done.onclick = () => closeNodeModal(true);
    nodeModal = { id: node.Id, body: o.body, close: () => { unwatch(); o.close(); } };
  }
  nodeModal.body.innerHTML = '';
  nodeModal.body.appendChild(renderNodeEditor(node, links, cand, (close          ) => { if (close) editing.id = null; rerender(); }));
}

/// The node editor on its own, over whatever is open (a breaker's editor, say) rather than on the Nodes page.
function openNodeSheet(id        , graph                                               , onClose             ) {
  const flow = ensure(state.data, 'EnergyFlow', {});
  const customNodes = ensure(flow, 'Nodes', []);
  const node = customNodes.find((n     ) => n.Id === id);
  if (!node) return;
  const links = ensure(flow, 'Links', []);
  const cand = flowCandidates({ nodes: graph }, customNodes);
  const status = el('span', { class: 'sheet-dirty' });
  const save = el('button', { class: 'primary', type: 'button', text: 'Save' })                     ;
  const done = el('button', { type: 'button', text: 'Done' })                     ;
  save.onclick = () => (document.getElementById('btn-save')       )?.click();
  const unwatch = onDirty((list       ) => {
    const n = list.length;
    status.textContent = n ? `${n} unsaved change${n === 1 ? '' : 's'}` : 'All changes saved';
    status.classList.toggle('is-dirty', n > 0);
    save.disabled = n === 0;
  });
  // Escape puts away this sheet only, not the one beneath it as well: caught before the page's own handler.
  const onKey = (e     ) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault?.(); dismiss(); } };
  const finish = () => { unwatch(); window.removeEventListener('keydown', onKey, true); onClose?.(); };
  const o = overlay(`Edit node — ${node.Label || node.Id}`, finish,
    { footer: el('div', { class: 'sheet-foot-row' }, status, save, done), className: 'node-sheet node-sheet-over', sub: node.Id });
  const dismiss = () => { o.close(); finish(); };
  window.addEventListener('keydown', onKey, true);
  done.onclick = dismiss;
  const draw = (close          ) => {
    if (close) { dismiss(); return; }
    o.body.innerHTML = '';
    o.body.appendChild(renderNodeEditor(node, links, cand, draw));
  };
  draw();
}

/// Would adding from -> to close a cycle?
function wouldLoop(links       , from        , to        ) {
  const adj      = {};
  links.forEach(l => (adj[l.From] = adj[l.From] || []).push(l.To));
  const stack = [to]; const seen = new Set        ();
  while (stack.length) {
    const x = stack.pop() ;
    if (x === from) return true;
    if (seen.has(x)) continue;
    seen.add(x);
    (adj[x] || []).forEach((t        ) => stack.push(t));
  }
  return false;
}

// Virtual-node manager.
function renderNodeManager(flow     , customNodes       , links       , cand                  , editing                       , rerender                           , query = '', hideManaged = false) {
  const box = el('div', { style: { margin: '18px 0' } });
  box.appendChild(el('h3', { class: 'nd-h', text: 'Virtual nodes', style: { margin: '4px 0', fontSize: '15px' } }));
  box.appendChild(el('div', { class: 'desc nd-blurb', text: 'The custom nodes you’ve added (panels, breakers, batteries, producers, a “Total”). Click Edit to set the name, kind, how it’s valued, and bind live values from your broker.' }));

  // The node being edited always stays.
  const q = query.trim().toLowerCase();
  const legs = breakerLegs(flow);
  const allNodes = customNodes;
  const all = customNodes.filter((n     ) => !legs.has(String(n.Id || '').toLowerCase()) || n.Id === editing.id);
  const breakers = legBreakers(flow).filter(b => b.derived).map(b => {
    const feeding = allNodes.filter((n     ) => legs.get(String(n.Id || '').toLowerCase())?.breaker === b.breaker);
    return { ...b, Tags: [...new Set        ([...(b.breaker.Tags || []), ...feeding.flatMap((n     ) => n.Tags || [])])] };
  });
  const total = all.length + breakers.length;
  const hit = (n     ) => !q || [n.Id, n.Label, n.Description, n.Kind || 'node', kindMeta(n.Kind)[1], ...(n.Tags || [])]
    .some((v     ) => String(v || '').toLowerCase().includes(q));
  const managed = hideManaged ? all.filter((n     ) => managedBy(n) && n.Id !== editing.id).length : 0;
  customNodes = all.filter((n     ) => n.Id === editing.id || (hit(n) && !(hideManaged && managedBy(n))));
  const shownBreakers = breakers.filter(b => hit({ Id: b.id, Label: b.label, Kind: 'breaker', Tags: b.Tags }));
  if (q || managed) {
    box.appendChild(el('div', { class: 'desc nd-shown', text: `${customNodes.length + shownBreakers.length} of ${total} nodes shown` + (managed ? ` · ${managed} managed hidden` : '') }));
  }

  if (!customNodes.length && !shownBreakers.length) {
    if (q) { box.appendChild(el('div', { class: 'desc', text: `Nothing matches “${query.trim()}”.` })); return box; }
    closeNodeModal();
    box.appendChild(el('div', { class: 'desc', text: 'No virtual nodes yet — add one above.' }));
    return box;
  }

  const tbl = el('table', { class: 'ld' });
  const head = el('tr');
  const cols = ['ID', 'Label', 'Kind', 'Mode', 'Value', 'Max', 'Tags', 'Fed by', 'Bindings', ''];
  cols.forEach(h => {
    const th = el('th', { text: h });
    if (h === 'Tags') th.title = 'Free-form labels for filtering the views. A tag never changes a reading.';
    if (h === 'Fed by') th.title = 'What supplies this node. Change it with Edit, or by dragging on the Flow tab.';
    if (h === 'Max') th.title = 'Top of the node’s gauge on the Energy page, e.g. a solar array’s peak watts. Blank shows the reading without a gauge.';
    if (h === 'Bindings') th.title = 'Where the node’s live values come from. ⚠ = no energy (kWh) source, so it is not on Home Assistant’s Energy Dashboard.';
    head.appendChild(th);
  });
  tbl.appendChild(el('thead', {}, head));
  const body = el('tbody');
  customNodes.forEach((n     ) => {
    const tr = el('tr');
    if (editing.id === n.Id) tr.style.outline = '2px solid var(--accent, #4f8cff)';
    tr.appendChild(el('td', {}, el('code', { text: n.Id, style: { color: 'var(--muted)' } })));
    const labCell = el('td', { text: n.Label || n.Id });
    if (n.Description) {
      labCell.appendChild(el('div', { class: 'desc nd-description', text: n.Description }));
      labCell.title = n.Description;
    }
    tr.appendChild(labCell);
    tr.appendChild(el('td', { text: kindMeta(n.Kind)[1] }));
    tr.appendChild(el('td', { text: n.Mode || 'auto' }));
    tr.appendChild(el('td', { class: 'num', text: n.Value ?? '—' }));
    tr.appendChild(el('td', { class: 'num', text: n.Max ?? '—' }));
    tr.appendChild(el('td', { text: (n.Tags || []).join(', ') || '—' }));

    const incoming = links.filter((l     ) => l.To === n.Id).map((l     ) => l.From);
    // Read-only here; Edit is where the wiring changes.
    const fedByCell = el('td', { text: incoming.map((f        ) => (cand.get(f) || {}).label || f).join(', ') || '—' });
    tr.appendChild(fedByCell);
    // Measured but no kWh source.
    const srcs = [...(n.Sources || []), ...(n.Mqtt || [])];
    const nb = srcs.length;
    const hasEnergy = srcs.some((s     ) => String(s.Metric || 'realpower').toLowerCase() === 'energy');
    const bindCell = el('td', { class: nb ? '' : 'num' });
    bindCell.appendChild(el('span', { text: nb ? String(nb) : '—' }));
    if (nb && !hasEnergy)
      bindCell.appendChild(el('span', {
        text: ' ⚠', style: { color: 'var(--warn)', fontWeight: '700', cursor: 'help' },
        title: 'No energy (kWh) source, so this node is not on Home Assistant’s Energy Dashboard. Edit it and add an Energy source.',
      }));
    tr.appendChild(bindCell);

    const actions = el('td', { style: { whiteSpace: 'nowrap' } });
    const edit = btn(editing.id === n.Id ? 'Editing…' : 'Edit');
    edit.onclick = () => { editing.id = editing.id === n.Id ? null : n.Id; rerender(); };
    const rename = btn('Rename');
    rename.title = 'Change this node’s ID, moving its wiring with it.';
    rename.onclick = () => {
      const taken = new Set        ([...cand.keys(), ...allNodes.map((x     ) => x.Id)]);
      taken.delete(n.Id);
      openRenameDialog(n, taken, id => { if (editing.id === n.Id) editing.id = id; rerender(); });
    };

    const copy = btn('Copy');
    copy.title = 'Copy this node’s settings to a new node. Links are not copied.';
    copy.onclick = () => {
      const taken = (id        ) => allNodes.some((x     ) => x.Id === id);
      let id = `${n.Id}-copy`;
      for (let i = 2; taken(id); i++) id = `${n.Id}-copy-${i}`;
      const clone = JSON.parse(JSON.stringify(n));
      clone.Id = id;
      clone.Label = `${n.Label || n.Id} (copy)`;
      allNodes.splice(allNodes.indexOf(n) + 1, 0, clone);
      editing.id = id;
      toast(`Copied to '${id}' — rename it and set its feeders.`, true);
      rerender();
    };
    const rm = btn('Delete', 'danger');
    rm.onclick = () => {
      allNodes.splice(allNodes.indexOf(n), 1);
      for (let j = links.length - 1; j >= 0; j--) if (links[j].From === n.Id || links[j].To === n.Id) links.splice(j, 1);
      renameInBalance(flow, n.Id, null);
      if (editing.id === n.Id) editing.id = null;
      toast(`${n.Label || n.Id} deleted.`, true);
      rerender();
    };
    actions.append(edit, ' ', rename, ' ', copy, ' ', rm);
    tr.appendChild(actions);
    // Labels for the stacked phone layout.
    Array.from(tr.children).forEach((td     , i        ) => {
      if (cols[i]) td.dataset.label = cols[i];
      if (td.textContent === '—') td.classList.add('nd-empty');
    });
    // No need to show the id twice when the label is the id.
    if ((n.Label || n.Id) === n.Id) tr.children[0].classList.add('nd-same');
    body.appendChild(tr);
  });
  shownBreakers.forEach(b => {
    const fedBy = links.filter((l     ) => l.To === b.id).map((l     ) => l.From);
    if (b.panel.Node && !fedBy.includes(b.panel.Node)) fedBy.unshift(b.panel.Node);
    const open = btn('Edit breaker');
    open.onclick = () => (document.querySelector('nav a[data-label="Breaker Panels"]')       )?.click();
    const tr = el('tr', { class: 'nd-breaker' },
      el('td', {}, el('code', { text: b.id, style: { color: 'var(--muted)' } })),
      el('td', { text: b.label }),
      el('td', { text: kindMeta('breaker')[1] }),
      el('td', { text: '—' }), el('td', { class: 'num', text: '—' }), el('td', { class: 'num', text: '—' }),
      el('td', { text: b.Tags.join(', ') || '—' }),
      el('td', { text: fedBy.map((f        ) => (cand.get(f) || {}).label || f).join(', ') || '—' }),
      el('td', {}, ...b.channels.flatMap((ch, i) => {
        const leg = allNodes.find((n     ) => String(n.Id || '').toLowerCase() === ch.toLowerCase());
        const name = leg ? el('a', { href: '#', text: ch, title: `Edit ${leg.Label || ch}` }) : el('span', { text: ch });
        if (leg) name.onclick = (e     ) => { e.preventDefault?.(); editing.id = leg.Id; rerender(); };
        return i ? [', ', name] : [name];
      })),
      el('td', {}, open));
    Array.from(tr.children).forEach((td     , i        ) => {
      if (cols[i]) td.dataset.label = cols[i];
      if (td.textContent === '—') td.classList.add('nd-empty');
    });
    body.appendChild(tr);
  });
  tbl.appendChild(body);
  box.appendChild(el('div', { class: 'nodes-scroll' }, tbl));

  syncNodeModal(editing.id ? customNodes.find((n     ) => n.Id === editing.id) : null, links, cand, editing, rerender);
  return box;
}

function addNodesSection(nav     , sections     ) {
  const link = navLink(nav, "Nodes", "⬡");
  link.dataset.section = 'EnergyFlow.Nodes,EnergyFlow.Links,EnergyFlow.AutoTags';
  const sec = document.createElement('div'); sec.className = 'section'; sections.appendChild(sec);
  const h = document.createElement('h2'); h.textContent = 'Energy Nodes'; sec.appendChild(h);
  const d = document.createElement('div'); d.className = 'desc nd-intro';
  d.textContent = 'Panels, breakers, batteries, solar and other nodes: what each one is, where its readings come from, and what feeds it.';
  sec.appendChild(d);

  const bar = document.createElement('div'); bar.className = 'ld-toolbar';
  const instSel = instanceSelector(() => load());
  const hunt = el('input', { type: 'search', class: 'nd-hunt', placeholder: 'filter by ID, name, kind or tag…' })                    ;
  hunt.oninput = () => render();
  const count = document.createElement('span'); count.className = 'ld-count';
  let hideManaged = (() => { try { return localStorage.getItem('rpdu-nodes-hide-managed') !== '0'; } catch { return true; } })();
  const managedBox = el('input', { type: 'checkbox', checked: hideManaged })                    ;
  managedBox.onchange = () => {
    hideManaged = managedBox.checked;
    try { localStorage.setItem('rpdu-nodes-hide-managed', hideManaged ? '1' : '0'); } catch { /* this session only */ }
    render();
  };
  const managedLabel = el('label', { class: 'nd-managed', title: 'Nodes an integration creates and maintains, such as solar panels and strings' }, managedBox, ' Hide managed');
  bar.appendChild(instSel.wrap); bar.appendChild(hunt); bar.appendChild(managedLabel); bar.appendChild(count); sec.appendChild(bar);
  const ed      = document.createElement('div'); ed.style.marginTop = '8px'; sec.appendChild(ed);
  let lastGraph      = null;
  const editing                        = { id: null };
  // On a phone the add form folds away so the nodes come first; it stays open on a wider screen.
  let addOpen = (() => { try { return !window.matchMedia?.('(max-width: 560px)').matches; } catch { return true; } })();

  const render = () => {
    const flow = ensure(state.data, 'EnergyFlow', {});
    migrateEnergyFlow(flow);
    const customNodes = ensure(flow, 'Nodes', []);
    const links = ensure(flow, 'Links', []);
    if (editOnOpen) { editing.id = editOnOpen; editOnOpen = null; }
    count.textContent = `${customNodes.length - breakerLegs(flow).size + legBreakers(flow).filter(b => b.derived).length} node(s)`;
    ed.innerHTML = '';

    const addBar = el('div', { class: 'ld-toolbar' });
    const idIn = el('input', { type: 'text', placeholder: 'ID (e.g. gridboss)' });
    const labIn = el('input', { type: 'text', placeholder: 'label (e.g. Grid Boss)' });
    const kindSel = el('select', { style: { width: 'auto' } });
    NODE_KINDS.forEach(([v, label]) => kindSel.appendChild(el('option', { value: v, text: label })));
    choiceTips(kindSel, 'EnergyFlow', 'Nodes', 'Kind');
    const addBtn = btn('Add node', 'primary');
    const importBtn = btn('Import device template');
    const save = btn('Save', 'primary');
    addBtn.onclick = () => {
      const id = (idIn.value || '').trim(); if (!id) { toast('Node ID is required.', false); return; }
      if (customNodes.some((n     ) => n.Id === id) || (lastGraph?.nodes || []).some((n     ) => n.id === id)) { toast('That ID already exists.', false); return; }
      const node      = { Id: id, Label: (labIn.value || '').trim() || id, Mode: 'none' };
      if (kindSel.value !== 'node') node.Kind = kindSel.value;
      customNodes.push(node); editing.id = id; render();
    };
    save.onclick = () => saveConfig(load);
    addBar.append(idIn, labIn, kindSel, addBtn, importBtn, save);
    const addBox      = el('details', { class: 'nd-add' }, el('summary', { class: 'nd-add-summary', text: 'Add or import a node' }), addBar);
    addBox.open = addOpen;
    addBox.addEventListener?.('toggle', () => { addOpen = addBox.open; });
    ed.appendChild(addBox);

    const existingIds = new Set        ([...customNodes.map((n     ) => n.Id), ...((lastGraph?.nodes || []).map((n     ) => n.id))]);
    const impWrap = el('div'); addBox.appendChild(impWrap);
    importBtn.onclick = () => {
      if (impWrap.firstChild) { impWrap.innerHTML = ''; return; }
      impWrap.appendChild(renderImportPanel(flow, existingIds, render));
    };

    const cand = flowCandidates(lastGraph, customNodes);
    const goTo = (label        ) => (document.querySelector(`nav a[data-label="${label}"]`)       )?.click();
    ed.appendChild(el('div', { class: 'desc nd-note', style: { margin: '4px 0 0' } },
      el('span', { text: 'Groups are managed on the ' }),
      el('a', { text: 'Groups page', onclick: () => goTo('Groups') }),
      el('span', { text: ', and tags — including the rules that tag PDUs and outlets — on the ' }),
      el('a', { text: 'Tags page', onclick: () => goTo('Tags') }),
      el('span', { text: '.' })));
    managedLabel.hidden = !customNodes.some((n     ) => managedBy(n));
    ed.appendChild(renderNodeManager(flow, customNodes, links, cand, editing, (close          ) => { if (close) editing.id = null; render(); }, hunt.value, hideManaged));
  };

  const load = async () => {
    const r = await api(withInstance('/api/flow', instSel));
    lastGraph = r.body?.ok ? r.body : null;
    render();
  };
  link.onclick = () => { activate(link, sec); load(); };
  nav.addEventListener('click', (e     ) => { if (nodeModal && !link.contains(e.target)) { editing.id = null; closeNodeModal(); } });
}

// ── sections/groups.ts ──────────────────────────────────────────
// Node groups page.

function addGroupsSection(nav     , sections     ) {
  const link = navLink(nav, 'Groups', '⧉');
  link.dataset.section = 'EnergyFlow.Groups';
  const sec = el('div', { class: 'section' });
  sections.appendChild(sec);
  sec.appendChild(el('h2', { text: 'Node groups' }));

  const instSel = instanceSelector(() => load());
  const save = btn('Save', 'primary');
  const count = el('span', { class: 'ld-count' });
  sec.appendChild(el('div', { class: 'ld-toolbar' }, instSel.wrap, save, count));
  const ed = el('div');
  sec.appendChild(ed);

  let lastGraph      = null;
  const render = () => {
    const flow = ensure(state.data, 'EnergyFlow', {});
    const groups = ensure(flow, 'Groups', []);
    count.textContent = `${groups.length} group(s)`;
    ed.innerHTML = '';
    ed.appendChild(renderGroupManager(flow, flowCandidates(lastGraph, ensure(flow, 'Nodes', [])), render));
  };

  const load = async () => {
    let r     ;
    try { r = await api(withInstance('/api/flow', instSel)); } catch { r = null; }
    lastGraph = r?.body?.ok ? r.body : null;
    render();
  };
  save.onclick = () => saveConfig(load);
  link.onclick = () => { activate(link, sec); load(); };
  return { link, sec };
}

// ── sections/balance.ts ─────────────────────────────────────────
// The Balance: which nodes are the site's solar, grid, battery and home totals. Separate from a node's Kind,
// because what a node is and what it counts toward are different questions — an inverter's reading is the
// house load, and the MPPT strings a PV total is made of are solar without being added to it.

/// The four totals, in the order the energy pages show them. Keys match EnergyFlow.Balance and the
/// `balance` the server puts on every node.
const BALANCE_ROLES                                     = [
  ['solar', 'Solar', 'Solar', 'Sum of listed nodes. Out = production.'],
  ['grid', 'Grid', 'Grid', 'Sum of listed nodes. Out = import, in = export.'],
  ['battery', 'Battery', 'Battery', 'Sum of listed nodes. Out = discharge, in = charge.'],
  ['home', 'Home', 'Home', 'Sum of listed nodes. Empty: solar + grid net + battery net.'],
];

const balanceOf = (flow     ) => ensure(flow, 'Balance', {});
const listOf = (flow     , key        )           => ensure(balanceOf(flow), key, []);

/// Has the configuration named any node? Without it the server totals nodes by kind.
function balanceConfigured(flow     ) {
  const b = flow?.Balance || {};
  return BALANCE_ROLES.some(([, key]) => (b[key] || []).length > 0);
}

/// The total a node is listed under, or '' when none.
function balanceRoleOf(flow     , id        ) {
  const b = flow?.Balance || {};
  const hit = BALANCE_ROLES.find(([, key]) => (b[key] || []).some((x        ) => x.toLowerCase() === id.toLowerCase()));
  return hit ? hit[0] : '';
}

/// Put a node under one total (or none). A node in two totals would be counted in both, so it moves.
function setBalanceRole(flow     , id        , role        ) {
  BALANCE_ROLES.forEach(([r, key]) => {
    const list = listOf(flow, key);
    for (let i = list.length - 1; i >= 0; i--) if (list[i].toLowerCase() === id.toLowerCase()) list.splice(i, 1);
    if (r === role) list.push(id);
  });
  refreshDirty();
}

/// A renamed node keeps its place in the balance; a deleted one leaves it.
function renameInBalance(flow     , from        , to               ) {
  const b = flow?.Balance;
  if (!b) return;
  BALANCE_ROLES.forEach(([, key]) => {
    const list           = b[key] || [];
    for (let i = list.length - 1; i >= 0; i--)
      if (list[i] === from) { if (to) list[i] = to; else list.splice(i, 1); }
  });
}

function addBalanceSection(nav     , sections     ) {
  const link = navLink(nav, 'Balance', '⚖');
  link.dataset.section = 'EnergyFlow.Balance';
  const sec = el('div', { class: 'section' });
  sections.appendChild(sec);
  sec.appendChild(el('h2', { text: 'Energy balance' }));
  sec.appendChild(el('div', { class: 'desc' },
    'Nodes summed into each site total. Used by Energy, Overview, Trends, self-sufficiency and the HA Energy '
    + 'Dashboard. Unlisted nodes are not counted. Stored in EnergyFlow.Balance.'));

  const instSel = instanceSelector(() => load());
  const save = btn('Save', 'primary');
  const status = el('span', { class: 'ld-count' });
  const toolbar = el('div', { class: 'ld-toolbar' }, instSel.wrap, save, status);
  sec.appendChild(toolbar);
  const body = el('div');
  sec.appendChild(body);

  let lastGraph      = null;
  // What gets used, not what supplies or meters a total: an appliance, a PDU or one of its outlets is
  // never the site's solar, grid, battery or home figure, and there are dozens of them. Offered only when
  // asked for, for the setup where one is.
  const END_LOADS = ['load', 'outlet', 'pdu'];
  let everyNode = false;

  const render = () => {
    const flow = ensure(state.data, 'EnergyFlow', {});
    const cand = flowCandidates(lastGraph, ensure(flow, 'Nodes', []));
    const graphNodes        = (lastGraph?.nodes || []).filter((n     ) => !String(n.id || '').includes('#'));
    const valueOf = (id        ) => graphNodes.find(n => n.id.toLowerCase() === id.toLowerCase())?.value;
    const units = lastGraph?.units || 'W';
    const nm = (id        ) => cand.get(id)?.label || id;
    const fmt = (v     ) => typeof v === 'number' ? `${formatNum(Math.round(v))} ${units}` : '—';
    body.innerHTML = '';

    const configured = balanceConfigured(flow);
    status.textContent = configured ? '' : 'not set — totals follow each node’s kind';

    // Until something is named, the pages total by kind. Say what that comes to, and offer it as the start.
    if (!configured) {
      const note = el('div', { class: 'balance-note' });
      note.appendChild(el('div', { text: 'Not set. Totals fall back to node kind (load = Home), excluding nodes held by another node:' }));
      const ul = el('ul');
      BALANCE_ROLES.forEach(([role, , label]) => {
        const ids = graphNodes.filter(n => n.balance === role).map(n => n.id);
        ul.appendChild(el('li', { text: `${label}: ${ids.length ? ids.map(nm).join(', ') : 'nothing'}` }));
      });
      note.appendChild(ul);
      const adopt = btn('Start from these', 'small');
      adopt.title = 'Copy these into the lists. Not saved until Save.';
      adopt.onclick = () => {
        BALANCE_ROLES.forEach(([role]) => graphNodes.filter(n => n.balance === role).forEach(n => setBalanceRole(flow, n.id, role)));
        render();
      };
      note.appendChild(adopt);
      body.appendChild(note);
    }

    const listed = new Map                ();
    BALANCE_ROLES.forEach(([role, key]) => listOf(flow, key).forEach(id => listed.set(id.toLowerCase(), role)));

    BALANCE_ROLES.forEach(([role, key, label, hint]) => {
      const list = listOf(flow, key);
      const card = el('div', { class: 'balance-role' });
      card.dataset.role = role;
      const total = list.reduce((sum               , id) => {
        const v = valueOf(id);
        return typeof v === 'number' ? (sum ?? 0) + v : sum;
      }, null);
      card.appendChild(el('div', { class: 'balance-head' },
        el('h3', { text: label }),
        el('span', { class: 'balance-total', text: list.length ? `${fmt(total)} now` : '' })));
      card.appendChild(el('div', { class: 'desc', text: hint }));

      const chips = el('div', { class: 'balance-chips' });
      list.forEach(id => {
        const missing = !cand.has(id);
        const chip = el('span', { class: 'balance-chip' + (missing ? ' is-missing' : '') });
        chip.dataset.node = id;
        chip.appendChild(el('span', { text: nm(id) }));
        chip.appendChild(el('span', { class: 'balance-val', text: missing ? 'no such node' : fmt(valueOf(id)) }));
        if (missing) chip.title = `No node “${id}” on the flow graph.`;
        const x = el('button', { class: 'balance-x', text: '×', title: `Remove from ${label}` });
        x.onclick = () => { setBalanceRole(flow, id, ''); render(); };
        chip.appendChild(x);
        chips.appendChild(chip);
      });
      if (!list.length) chips.appendChild(el('span', { class: 'desc', style: { margin: '0' }, text: role === 'home' ? 'Empty: derived.' : 'Empty.' }));
      card.appendChild(chips);

      // Add a node. One listed under another total moves here, since it cannot count toward both.
      const pick = el('select', { style: { width: 'auto' } })                     ;
      pick.appendChild(el('option', { value: '', text: `+ add a node to ${label}` }));
      [...cand.keys()]
        .filter(id => listed.get(id.toLowerCase()) !== role)
        .filter(id => everyNode || !END_LOADS.includes(cand.get(id)?.kind || 'node'))
        .sort((a, b) => nm(a).localeCompare(nm(b)))
        .forEach(id => {
          const elsewhere = listed.get(id.toLowerCase());
          pick.appendChild(el('option', { value: id, text: nm(id) + (elsewhere ? ` (moves from ${elsewhere})` : '') }));
        });
      pick.onchange = () => { if (pick.value) { setBalanceRole(flow, pick.value, role); render(); } };
      card.appendChild(pick);
      body.appendChild(card);
    });
  };

  // Beside the lists, not inside each: one switch for every picker on the page.
  const everyToggle = el('label', { class: 'ld-inst', title: 'Pickers exclude kinds load, pdu and outlet unless checked.' });
  const everyBox = el('input', { type: 'checkbox' })                    ;
  everyBox.onchange = () => { everyNode = everyBox.checked; render(); };
  everyToggle.append(everyBox, ' Include loads, PDUs, outlets');
  toolbar.appendChild(everyToggle);

  const load = async () => {
    // The graph names every node that can be listed, the derived ones included, with what each reads now.
    let r     ;
    try { r = await api(withInstance('/api/flow', instSel)); } catch { r = null; }
    lastGraph = r?.body?.ok ? r.body : null;
    render();
  };
  save.onclick = () => saveConfig(load);
  link.onclick = () => { activate(link, sec); load(); };
  return { link, sec };
}

// ── sections/explorer.ts ────────────────────────────────────────
// Explorers on the MQTT and Modbus pages: browse what is out there, tick readings, and create a node from them.

/// A ticked reading: the binding it becomes, what the create dialog calls it, and a JSON topic's fields.

/// The footer both explorers share: how many are ticked, and the button that turns them into a node.
function explorerFooter(picked                            , suggestId              , onClear            , closeExplorer            ) {
  const bar = el('div', { class: 'ld-toolbar', style: { marginTop: '8px' } });
  const create = btn('Create node', 'primary')                     ;
  const clear = btn('Clear selection');
  const count = el('span', { class: 'desc', style: { margin: '0 0 0 8px' } });
  const sync = () => {
    count.textContent = picked.size ? `${picked.size} selected` : 'Tick readings to create a node from them.';
    create.disabled = !picked.size;
  };
  create.onclick = () => { if (picked.size) openCreateNodeDialog([...picked.values()], suggestId(), closeExplorer); };
  clear.onclick = () => { picked.clear(); onClear(); sync(); };
  bar.append(create, clear, count);
  sync();
  return { bar, sync };
}

/// A small copy affordance for the row it sits in: the topic, or what the topic last published.
function copyButton(title        , what        , text              ) {
  const b = el('button', { class: 'copy-btn', text: '⧉', title })                     ;
  b.onclick = async (ev     ) => {
    // The value cell opens the payload when clicked; copying is not that.
    ev?.stopPropagation?.();
    const value = text();
    const ok = await copyText(value);
    toast(ok ? `Copied the ${what}.` : `Could not copy — your browser blocked it. The ${what} is: ${value}`, ok);
  };
  return b;
}

/// The numeric fields of a JSON payload, from either shape the API returns: the topic list gives dotted
/// paths, the single-topic detail gives objects.
function fieldNames(fields     )           {
  return (fields || []).map((f     ) => (typeof f === 'string' ? f : f?.field)).filter(Boolean);
}

/// The payload as it reads: JSON indented, anything else exactly as it was sent.
function prettyPayload(payload        ) {
  try { return JSON.stringify(JSON.parse(payload), null, 2); } catch { return payload; }
}

/// The value at a dotted path inside a parsed payload.
function atPath(obj     , path        ) {
  return path.split('.').reduce((o     , k        ) => (o == null ? o : o[k]), obj);
}

/// A node id from free text: lower case, with anything EmonCMS or MQTT would not take replaced.
function explorerSlug(s        ) {
  return String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/// The create-node dialog, filled in with a binding per ticked reading; the node opens in the Nodes editor.
function openCreateNodeDialog(bindings                 , suggestedId        , closeExplorer            ) {
  const { body, close } = overlay('Create node');
  const flow = ensure(state.data, 'EnergyFlow', {});
  const nodes        = ensure(flow, 'Nodes', []);
  body.appendChild(el('div', { class: 'desc', text: `A node with a binding for each of the ${bindings.length} selected reading(s). It opens in the node editor, and nothing is saved until you press Save there.` }));

  const bar = el('div', { class: 'ld-toolbar' });
  const idIn = el('input', { type: 'text', value: suggestedId, placeholder: 'ID (e.g. gridboss)' })                    ;
  const labIn = el('input', { type: 'text', placeholder: 'label (e.g. Grid Boss)' })                    ;
  const kindSel = el('select', { style: { width: 'auto' } })                     ;
  NODE_KINDS.forEach(([v, label]) => kindSel.appendChild(el('option', { value: v, text: label })));
  bar.append(idIn, labIn, kindSel);
  body.appendChild(bar);

  const sources = bindings.map(b => ({ ...b.source }));
  const tbl = el('table', { class: 'ld' });
  tbl.appendChild(el('thead', {}, el('tr', {}, el('th', { text: 'Reading' }), el('th', { text: 'Metric' }), el('th', { text: 'JSON field' }))));
  const tbody = el('tbody');
  bindings.forEach((b, i) => {
    const src = sources[i];
    const metricSel = el('select', { style: { width: 'auto' } })                     ;
    METRICS.forEach(([key, label]) => metricSel.appendChild(el('option', { value: key, text: label })));
    metricSel.value = src.Metric || 'realpower';
    metricSel.onchange = () => { src.Metric = metricSel.value; src.Unit = undefined; };
    let fieldCell      = el('span', { class: 'desc', text: '—' });
    if (b.fields && b.fields.length > 1) {
      const fieldSel = el('select', { style: { width: 'auto' } })                     ;
      b.fields.forEach(f => fieldSel.appendChild(el('option', { value: f, text: f })));
      fieldSel.value = src.JsonField || b.fields[0];
      src.JsonField = fieldSel.value;
      fieldSel.onchange = () => { src.JsonField = fieldSel.value; };
      fieldCell = fieldSel;
    }
    tbody.appendChild(el('tr', {}, el('td', {}, el('code', { text: b.what })), el('td', {}, metricSel), el('td', {}, fieldCell)));
  });
  tbl.appendChild(tbody);
  body.appendChild(tbl);

  const foot = el('div', { class: 'ld-toolbar', style: { marginTop: '8px' } });
  const create = btn('Create node', 'primary');
  const err = el('span', { class: 'desc', style: { margin: '0 0 0 8px', color: 'var(--bad)' } });
  foot.append(create, err);
  body.appendChild(foot);

  create.onclick = () => {
    const id = (idIn.value || '').trim();
    if (!id) { err.textContent = 'An ID is required.'; return; }
    if (nodes.some((n     ) => n.Id === id)) { err.textContent = 'That ID already exists.'; return; }
    // 'none': the node is valued by the bindings it was created with.
    const node      = { Id: id, Label: (labIn.value || '').trim() || id, Mode: 'none', Sources: sources };
    if (kindSel.value !== 'node') node.Kind = kindSel.value;
    nodes.push(node);
    refreshDirty();
    close();
    closeExplorer();
    editNodeOnNextOpen(id);
    (Array.from(document.querySelectorAll('nav a'))         ).find(a => a.dataset.label === 'Nodes')?.click();
    toast(`Created node ${id} with ${sources.length} binding(s). Press Save to keep it.`, true);
  };
}

/// The topics as a tree of their '/' segments; a segment that is itself a topic carries its reading.

function buildTopicTree(rows       )            {
  const root            = { name: '', path: '', children: new Map() };
  rows.forEach(r => {
    let cur = root;
    const segs = String(r.topic || '').split('/');
    segs.forEach((seg, i) => {
      let next = cur.children.get(seg);
      if (!next) { next = { name: seg, path: segs.slice(0, i + 1).join('/'), children: new Map() }; cur.children.set(seg, next); }
      cur = next;
    });
    cur.row = r;
  });
  return root;
}

/// Every topic at or beneath this branch — what ticking the branch ticks.
function treeTopics(n           , out        = [])        {
  if (n.row) out.push(n.row);
  n.children.forEach(c => treeTopics(c, out));
  return out;
}

/// Every branch path, for expand/collapse all.
function treeBranches(n           , out           = [])           {
  n.children.forEach(c => { if (c.children.size) out.push(c.path); treeBranches(c, out); });
  return out;
}

/// The filters browsed lately, newest first; '#' is always on offer and isn't kept here.
const RECENT_FILTERS_KEY = 'rpdu-mqtt-explorer-filters';
function recentFilters()           {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_FILTERS_KEY) || '[]');
    return Array.isArray(v) ? v.filter((f     ) => typeof f === 'string' && f && f !== '#').slice(0, 6) : [];
  } catch { return []; }
}
function rememberFilter(filter        ) {
  const list = filter === '#' ? recentFilters() : [filter, ...recentFilters().filter(f => f !== filter)].slice(0, 6);
  try { localStorage.setItem(RECENT_FILTERS_KEY, JSON.stringify(list)); localStorage.setItem(RECENT_FILTERS_KEY + '-last', filter); } catch { /* this session only */ }
}
function lastFilter() {
  try { return localStorage.getItem(RECENT_FILTERS_KEY + '-last') || '#'; } catch { return '#'; }
}

/// How long ago, in the fewest words that still say it.
function seenAgo(iso        ) {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (!Number.isFinite(s)) return '';
  return s < 2 ? 'just now' : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`;
}

/// The MQTT explorer in a sheet.
function openMqttExplorer() {
  const { body, close } = overlay('MQTT explorer');
  mountMqttExplorer(body, close, () => true);
}

/// The MQTT explorer as its own page under MQTT. It only polls while the page is showing.
function addMqttExplorerSection(nav     , sections     ) {
  const link = navLink(nav, 'MQTT Explorer', '⌕');
  const sec = document.createElement('div'); sec.className = 'section'; sections.appendChild(sec);
  sec.appendChild(el('h2', { text: 'MQTT Explorer' }));
  let mounted = false;
  link.onclick = () => {
    activate(link, sec);
    if (!mounted) { mounted = true; mountMqttExplorer(sec, () => {}, () => sec.classList.contains('active')); }
  };
  return { link, sec };
}

/// The broker's live topics as a tree that fills in as they arrive; tick the ones to create a node from.
function mountMqttExplorer(body     , close            , showing               ) {
  body.appendChild(el('div', { class: 'desc', text: 'Retained topics show at once, others when they are next sent. Click ⌖ to browse one branch. Tick readings to create a node from them.' }));

  let current = lastFilter();
  const filterBar = el('div', { class: 'ld-toolbar' });
  const filterIn = el('input', { type: 'text', value: current, placeholder: '# (everything)', style: { width: '220px', maxWidth: '100%' } })                    ;
  filterIn.title = 'The topic filter to subscribe to while browsing. If the broker denies “#”, narrow it (e.g. solar_assistant/#).';
  const applyFilter = btn('Browse');
  const chips = el('span', { style: { display: 'inline-flex', gap: '4px', flexWrap: 'wrap' } });
  filterBar.append(el('span', { class: 'desc', style: { margin: '0' }, text: 'Browsing:' }), filterIn, applyFilter, chips);
  body.appendChild(filterBar);

  const bar = el('div', { class: 'ld-toolbar' });
  const search = el('input', { type: 'search', placeholder: 'find a topic…', style: { width: '320px', maxWidth: '100%' } })                    ;
  const expandAll = btn('Expand all');
  const collapseAll = btn('Collapse all');
  const status = el('span', { class: 'desc', style: { margin: '0 0 0 8px' } });
  bar.append(search, expandAll, collapseAll, status);
  body.appendChild(bar);

  // A tree keeps its rows: it is read by its indentation, which a card per topic would lose. A phone shows
  // the topic and its value, and the rest is a tap away in the payload row.
  const tbl = el('table', { class: 'ld ld-nostack explorer-table' });
  const head = el('tr');
  const cols = ['ex-pick', 'ex-name', 'ex-value', 'ex-trend', 'ex-seen', 'ex-count', 'ex-kind'];
  ['', 'Topic', 'Last value', 'Trend', 'Last seen', 'Messages', 'Looks like'].forEach((h, i) => head.appendChild(el('th', { class: cols[i], text: h })));
  tbl.appendChild(el('thead', {}, head));
  const tbody = el('tbody');
  tbl.appendChild(tbody);
  body.appendChild(el('div', { class: 'explorer-scroll' }, tbl));

  const picked = new Map                       ();
  const pick = (t     ) => {
    const fields = fieldNames(t.fields);
    picked.set(t.topic, {
      key: t.topic, what: t.topic, fields,
      source: { Type: 'mqtt', Topic: t.topic, Metric: t.metric || 'realpower', Unit: t.unit || undefined, JsonField: fields.length === 1 ? fields[0] : undefined },
    });
  };
  // The deepest topic prefix every ticked topic shares, as the suggested id.
  const suggestId = () => {
    const parts = [...picked.keys()].map(t => t.split('/'));
    const common           = [];
    for (let i = 0; parts.length && parts.every(p => p.length > i + 1 && p[i] === parts[0][i]); i++) common.push(parts[0][i]);
    return explorerSlug(common[common.length - 1] || '');
  };

  const known = new Map             ();   // every topic seen under the current filter
  let cursor = 0;
  let epoch = '';
  let startedAt = Date.now();
  const opened = new Set        ();    // topics showing their whole payload
  const open = new Set        ();      // branches showing their children

  /// What a topic actually published, under its row: the payload in full, and the fields worth binding.
  const payloadRow = (t     ) => {
    const cell = el('td');
    cell.setAttribute('colspan', '7');
    const bar = el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', margin: '0 0 6px' } });
    bar.append(el('code', { class: 'desc', style: { margin: '0' }, text: t.topic }),
               copyButton(`Copy the topic ${t.topic}`, 'topic', () => t.topic),
               copyButton('Copy the whole payload', 'payload', () => t.payload || String(t.value ?? '')));
    cell.appendChild(bar);
    cell.appendChild(el('pre', { class: 'payload', text: prettyPayload(t.payload || String(t.value ?? '')) }));
    const names = fieldNames(t.fields);
    if (names.length) {
      let parsed      = null;
      try { parsed = JSON.parse(t.payload || ''); } catch { parsed = null; }
      const list = el('div', { class: 'desc', style: { margin: '6px 0 0' } });
      list.appendChild(el('span', { text: 'Numeric fields: ' }));
      names.forEach((f, i) => {
        const v = parsed ? atPath(parsed, f) : undefined;
        // The field's own path, which is what a binding's JSON field asks for.
        const code = el('code', { text: f + (v != null && typeof v !== 'object' ? ` = ${v}` : '') });
        list.append(code, copyButton(`Copy the field path ${f}`, 'field path', () => f));
        if (i < names.length - 1) list.append(', ');
      });
      cell.appendChild(list);
    }
    return el('tr', { class: 'payload-row' }, cell);
  };
  const decided = new Set        ();   // branches the reader has opened or closed themselves
  const byName = (a           , b           ) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

  const drawBranch = (start           , depth        , searching         ) => {
    // A chain of single children is one line: esphome/fridge/sensor/power/state, not five rows of one each.
    const names = [start.name];
    let n = start;
    while (!n.row && n.children.size === 1) { n = [...n.children.values()][0]; names.push(n.name); }
    const label = names.join('/');
    const topics = treeTopics(n);
    const branch = n.children.size > 0;
    // A small branch opens itself, a big one waits to be asked, and either way the reader's choice sticks.
    if (branch && !decided.has(n.path) && topics.length <= 25) open.add(n.path);
    const isOpen = searching || open.has(n.path);

    const box = el('input', { type: 'checkbox', title: branch ? `Tick the ${topics.length} topic(s) under ${n.path}` : n.path })                    ;
    box.checked = topics.length > 0 && topics.every(t => picked.has(t.topic));
    (box       ).indeterminate = !box.checked && topics.some(t => picked.has(t.topic));
    box.onchange = () => {
      topics.forEach(t => box.checked ? pick(t) : picked.delete(t.topic));
      draw();
      footer.sync();
    };

    const name = el('td', { class: 'ex-name', style: { paddingLeft: `${6 + depth * 18}px`, whiteSpace: 'nowrap' } });
    name.style.setProperty?.('--depth', String(depth));
    if (branch) {
      const toggle = el('span', { text: isOpen ? '▾' : '▸', style: { cursor: 'pointer', marginRight: '6px', color: 'var(--muted)' } });
      toggle.onclick = () => { decided.add(n.path); open.has(n.path) ? open.delete(n.path) : open.add(n.path); draw(); };
      name.appendChild(toggle);
    }
    // A topic breaks at its own separators when it has to wrap, not mid-word.
    const code = el('code', {}, ...String(label).split(/(?<=[/_])/).flatMap((part, i) => i ? [el('wbr'), part] : [part]));
    if (branch) {
      code.style.cursor = 'pointer';
      code.onclick = () => { decided.add(n.path); open.has(n.path) ? open.delete(n.path) : open.add(n.path); draw(); };
    }
    name.append(code);
    if (branch) name.append(el('span', { class: 'desc', style: { margin: '0 0 0 6px' }, text: `${topics.length} topic(s)` }));
    // The path, ready to paste into a profile pattern, a subscription or a binding.
    name.append(copyButton(branch ? `Copy the path ${n.path}` : `Copy the topic ${n.path}`,
                           branch ? 'path' : 'topic', () => n.path));
    if (branch && `${n.path}/#` !== current) {
      const focus = el('button', { class: 'copy-btn', text: '⌖', title: `Browse only ${n.path}/#` })                     ;
      focus.onclick = (ev     ) => { ev?.stopPropagation?.(); browse(`${n.path}/#`); };
      name.append(focus);
    }

    const t = n.row;
    const value = el('td', { class: 'num ex-value', text: t ? (t.value != null ? formatNum(t.value) + (t.unit ? ' ' + t.unit : '') : (t.payload || '').slice(0, 48)) : '' });
    // A truncated line of JSON tells you nothing, and there is nowhere else to read it.
    if (t && (t.payload || t.value != null)) {
      value.title = t.payload || '';
      value.style.cursor = 'pointer';
      value.onclick = () => { opened.has(t.topic) ? opened.delete(t.topic) : opened.add(t.topic); draw(); };
      // What it last published, in full — not the 48 characters the cell has room for.
      value.append(' ', copyButton('Copy the last value', 'value', () => t.payload || String(t.value ?? '')));
    }
    const trend = el('td', { class: 'ex-trend', style: { width: '140px' } });
    if (t && Array.isArray(t.trend) && t.trend.length > 1)
      trend.appendChild(sparkline({ values: t.trend, color: '#4f8ff7', units: t.unit || '', width: 132, height: 22, fromZero: false }));
    // A branch reports its freshest topic and the messages under it.
    const newest = topics.reduce((m        , x     ) => (x.seenUtc && x.seenUtc > m ? x.seenUtc : m), '');
    const seen = el('td', { class: 'desc ex-seen', style: { whiteSpace: 'nowrap', margin: '0' }, text: newest ? seenAgo(newest) : '' });
    if (newest) { seen.title = new Date(newest).toLocaleString(); ages.push({ cell: seen, at: newest }); }
    const count = topics.reduce((n        , x     ) => n + (Number(x.messages) || 0), 0);
    tbody.appendChild(el('tr', {},
      el('td', { class: 'ex-pick' }, box),
      name,
      value,
      trend,
      seen,
      el('td', { class: 'num ex-count', text: count ? formatNum(count) : '' }),
      el('td', { class: 'ex-kind', text: t ? (t.isJson ? `JSON · ${fieldNames(t.fields).length} field(s)` : (t.metric ? metricLabel(t.metric) : '—')) : '' })));
    if (t && opened.has(t.topic)) tbody.appendChild(payloadRow(t));

    if (branch && isOpen) [...n.children.values()].sort(byName).forEach(c => drawBranch(c, depth + 1, searching));
  };

  /// The topics on show: everything known, or what matches the search.
  const shown = () => {
    const q = search.value.trim().toLowerCase();
    const all = [...known.values()];
    return q ? all.filter(t => String(t.topic).toLowerCase().includes(q)) : all;
  };
  let ages                              = [];
  const draw = () => {
    tbody.innerHTML = '';
    ages = [];
    const rows = shown();
    const searching = !!search.value.trim();
    if (!rows.length) {
      const cell = el('td', { class: 'desc', text: searching && known.size ? 'No topic matches that.' : 'Nothing yet — topics show up here as they arrive.' });
      cell.setAttribute('colspan', '7');
      tbody.appendChild(el('tr', {}, cell));
      return;
    }
    [...buildTopicTree(rows).children.values()].sort(byName).forEach(c => drawBranch(c, 0, searching));
  };
  const setAll = (opened         ) => {
    treeBranches(buildTopicTree(shown())).forEach(path => { decided.add(path); opened ? open.add(path) : open.delete(path); });
    draw();
  };
  expandAll.onclick = () => setAll(true);
  collapseAll.onclick = () => setAll(false);

  const footer = explorerFooter(picked, suggestId, draw, close);
  body.appendChild(footer.bar);

  const drawChips = () => {
    chips.innerHTML = '';
    ['#', ...recentFilters()].forEach(f => {
      const chip = btn(f === '#' ? 'Everything' : f)                     ;
      chip.title = `Browse ${f}`;
      if (f === current) chip.classList.add('chip-on');
      chip.onclick = () => browse(f);
      chips.appendChild(chip);
    });
  };

  const showStatus = (b     ) => {
    status.style.color = 'var(--muted)';
    if (!b) { status.style.color = 'var(--bad)'; status.textContent = 'Could not reach the topic index.'; return; }
    if (b.granted === false) {
      status.style.color = 'var(--bad)';
      status.textContent = known.size
        ? `The broker denied “${b.filter || current}”, so only the topics this app already subscribes to are shown. Grant this MQTT account read permission on it, or browse a branch (⌖).`
        : `The broker denied the subscription to “${b.filter || current}”. Grant this MQTT account read permission on it, or browse a narrower branch.`;
      return;
    }
    if (!b.listening && !known.size) { status.textContent = `Subscribing to “${current}”…`; return; }
    if (!known.size) { status.textContent = `Subscribed to “${current}” · waiting for the first message…`; return; }
    const full = b.capacity && b.indexed >= b.capacity ? ` · at the ${b.capacity}-topic limit, browse a branch (⌖) to see all of it` : '';
    status.textContent = `${known.size} topic(s) · subscribed to “${current}”${full}`;
  };

  let busy = false;
  const poll = async () => {
    if (busy) return;
    busy = true;
    try {
      const filter = current;
      const r = await api(`/api/mqtt/topics?since=${cursor}&epoch=${encodeURIComponent(epoch)}&filter=${encodeURIComponent(filter)}`);
      if (filter !== current) return;
      const b = (r.body && r.body.ok) ? r.body : null;
      if (!b) { showStatus(null); return; }
      let changed = !!b.reset && known.size > 0;
      if (b.reset) known.clear();
      (b.topics || []).forEach((t     ) => {
        const had = known.get(t.topic);
        if (!had || had.payload !== t.payload || had.value !== t.value || had.messages !== t.messages) changed = true;
        known.set(t.topic, t);
      });
      if (typeof b.cursor === 'number') cursor = b.cursor;
      if (b.epoch != null) epoch = String(b.epoch);
      showStatus(b);
      if (changed || !tbody.children.length) draw();
      else ages.forEach(a => { a.cell.textContent = seenAgo(a.at); });
    } finally { busy = false; }
  };

  const browse = (filter        ) => {
    const next = (filter || '').trim() || '#';
    // Already browsing it: refresh, rather than start over.
    if (next === current && known.size) { poll(); return; }
    current = next;
    filterIn.value = current;
    rememberFilter(current);
    known.clear(); open.clear(); decided.clear(); opened.clear();
    cursor = 0; epoch = ''; startedAt = Date.now();
    status.style.color = 'var(--muted)';
    status.textContent = `Subscribing to “${current}”…`;
    drawChips();
    draw();
    poll();
  };

  search.oninput = () => draw();
  applyFilter.onclick = () => browse(filterIn.value);
  filterIn.onkeydown = (e     ) => { if (e.key === 'Enter') browse(filterIn.value); };
  drawChips();
  poll();
  // Every second while it fills in, then every few; polling also keeps the topic index's lease alive.
  let lastPoll = Date.now();
  const timer = setInterval(() => {
    if (!document.body.contains(tbl)) { clearInterval(timer); return; }
    if (!showing()) { startedAt = Date.now(); return; }
    const delay = !known.size || Date.now() - startedAt < 15000 ? 1000 : 3000;
    if (Date.now() - lastPoll < delay - 100) return;
    lastPoll = Date.now();
    poll();
  }, 1000);
}

/// The Modbus explorer: read a block of registers from a connection and tick the decoded values to create a node from.
function openRegisterExplorer() {
  const conns        = (state.data?.Modbus?.Connections) || [];
  const { body, close } = overlay('Modbus explorer');
  if (!conns.length) {
    body.appendChild(el('div', { class: 'desc', style: { color: 'var(--bad)' }, text: 'There are no Modbus connections. Add one on this page first.' }));
    return;
  }
  body.appendChild(el('div', { class: 'desc', text: 'Reads once per click. Tick the values that match what the device shows, then create a node from them.' }));

  const bar = el('div', { class: 'ld-toolbar' });
  const connSel = el('select', { style: { width: 'auto' } })                     ;
  conns.forEach(c => connSel.appendChild(el('option', { value: c.Id, text: c.Name || c.Id })));
  connSel.value = conns[0].Id;
  const startIn = el('input', { type: 'number', value: 0, title: 'First register', style: { width: '90px' } })                    ;
  const countIn = el('input', { type: 'number', value: 32, title: 'How many', style: { width: '70px' } })                    ;
  const bankSel = el('select', { style: { width: 'auto' } })                     ;
  MODBUS_REGISTER_TYPES.forEach(t => bankSel.appendChild(el('option', { value: t, text: t })));
  bankSel.value = 'holding';
  const read = btn('Read', 'primary');
  const status = el('span', { class: 'desc', style: { margin: '0 0 0 8px' } });
  bar.append(connSel, startIn, countIn, bankSel, read, status);
  body.appendChild(bar);

  const tbl = el('table', { class: 'ld' });
  const head = el('tr');
  ['Register', 'uint16', 'int16', 'uint32', 'float32'].forEach(h => head.appendChild(el('th', { text: h })));
  tbl.appendChild(el('thead', {}, head));
  const tbody = el('tbody');
  tbl.appendChild(tbody);
  body.appendChild(tbl);

  const picked = new Map                       ();
  const conn = () => conns.find(c => c.Id === connSel.value) || conns[0];
  let rows        = [];
  let readFrom = { id: '', bank: 'holding' };

  const cell = (row     , type        ) => {
    const td = el('td', { class: 'num' });
    if (row[type] == null) { td.textContent = '—'; td.style.color = 'var(--muted)'; return td; }
    const key = `${readFrom.id}|${readFrom.bank}|${row.register}|${type}`;
    const box = el('input', { type: 'checkbox', title: `Register ${row.register} as ${type}` })                    ;
    box.checked = picked.has(key);
    const { id, bank } = readFrom;
    box.onchange = () => {
      if (!box.checked) picked.delete(key);
      else picked.set(key, {
        key, what: `${id} ${bank} ${row.register} as ${type} = ${formatNum(row[type])}`,
        source: { Type: 'modbus', Connection: id, Register: row.register, RegisterType: bank === 'holding' ? undefined : bank, DataType: type === 'uint16' ? undefined : type, Metric: 'realpower' },
      });
      footer.sync();
    };
    td.append(box, ' ', formatNum(row[type]));
    return td;
  };
  let ages                              = [];
  const draw = () => {
    tbody.innerHTML = '';
    ages = [];
    rows.forEach((row     ) => {
      const tr = el('tr');
      tr.appendChild(el('td', {}, el('code', { text: String(row.register) })));
      tr.append(cell(row, 'uint16'), cell(row, 'int16'), cell(row, 'uint32'), cell(row, 'float32'));
      tbody.appendChild(tr);
    });
  };
  const footer = explorerFooter(picked, () => explorerSlug(readFrom.id), draw, close);
  body.appendChild(footer.bar);

  read.onclick = async () => {
    const c = conn();
    status.textContent = 'reading…';
    const r = await api('/api/modbus/scan', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        Host: c.Host, Port: c.Port, UnitId: c.UnitId, Framing: c.Framing, TimeoutMs: c.TimeoutMs,
        Start: parseInt(startIn.value) || 0, Count: parseInt(countIn.value) || 32, RegisterType: bankSel.value,
      }),
    });
    status.textContent = (r.body && r.body.message) || (r.body?.ok ? '' : 'read failed');
    status.style.color = r.body?.ok ? 'var(--muted)' : 'var(--bad)';
    readFrom = { id: c.Id, bank: bankSel.value };
    rows = (r.body && r.body.rows) || [];
    draw();
  };
  read.onclick(null       );
}

// ── sections/tags-page.ts ───────────────────────────────────────
// Tags (#424): define them, see what carries them, and see what they decide.
//
// A tag is the only thing in this config that means nothing on its own — it matters because a destination
// filter names it. So the page has to answer both halves at once: what wears this tag, and what does
// wearing it do. Buried at the bottom of the Nodes page it answered neither, and a tag could not exist
// until something already carried it, so a filter could never be set up ahead of the nodes it selects.

function addTagsSection(nav     , sections     ) {
  const link = navLink(nav, 'Tags', '#');
  link.dataset.section = 'EnergyFlow.Tags';
  const sec = el('div', { class: 'section' });
  sections.appendChild(sec);
  // The ids the tag rules can match: PDUs and outlets the bridge derives from what it polls.
  let lastGraph      = null;

  const render = () => {
    sec.innerHTML = '';
    sec.appendChild(el('h2', { text: 'Tags' }));
    sec.appendChild(el('div', {
      class: 'desc',
      text: 'A tag does nothing by itself — it matters because a destination filter names it. Below: every '
          + 'tag, what carries it, and which destinations decide on it. Renaming one here rewrites it on '
          + 'every node, rule and filter at once, which is the only way a rename does not quietly turn a '
          + 'working filter into one that matches nothing.',
    }));

    // --- Define one -----------------------------------------------------------------------------------
    const addBar = el('div', { class: 'ld-toolbar' });
    const name = el('input', { type: 'text', placeholder: 'tag name' })                    ;
    const desc = el('input', { type: 'text', placeholder: 'what it is for (optional)', style: { minWidth: '280px' } })                    ;
    const add = btn('Define tag', 'primary');
    const say = el('span', { class: 'desc', style: { margin: '0' } });
    const commit = () => {
      const n = name.value.trim();
      if (!n) return;
      if (!declareTag(n, desc.value.trim())) { say.textContent = `“${n}” already exists.`; return; }
      name.value = ''; desc.value = ''; say.textContent = '';
      refreshDirty(); render();
    };
    add.onclick = commit;
    name.onkeydown = (ev     ) => { if (ev.key === 'Enter') { ev.preventDefault(); commit(); } };
    desc.onkeydown = (ev     ) => { if (ev.key === 'Enter') { ev.preventDefault(); commit(); } };
    addBar.append(name, desc, add, say);
    sec.appendChild(addBar);
    sec.appendChild(el('div', { class: 'desc', text:
      'A tag defined here exists before anything carries it, so a filter can be set up ahead of the nodes '
      + 'it will select. Typing one straight onto a node still works and still appears below.' }));

    sec.appendChild(el('div', { class: 'desc' },
      el('span', { text: 'Default and per-outlet tags for the PDUs are set on the ' }),
      el('a', { text: 'Vertiv rPDU page', onclick: () => (document.querySelector('nav a[data-label="Vertiv rPDU"]')       )?.click() }),
      el('span', { text: '.' })));

    const tags = knownTags();
    if (!tags.length) {
      sec.appendChild(el('div', { class: 'desc', style: { marginTop: '12px' },
        text: 'No tags yet. Define one above, or add one to a node on the Nodes page.' }));
      return;
    }

    // --- What exists, what carries it, what decides on it ----------------------------------------------
    const t = el('table', { class: 'ld ld-stack' });
    const head = el('tr');
    const columns = ['Tag', 'What it is for', 'Carried by', 'Destinations that decide on it', ''];
    columns.forEach(h =>
      head.appendChild(el('th', { text: h })));
    t.appendChild(el('thead', {}, head));
    const tb = el('tbody');

    const declared = declaredTags().map(d => String(d.Name).trim().toLowerCase());

    tags.forEach(tag => {
      const use = tagUsage(tag);
      const tr = el('tr');

      const nm = el('input', { type: 'text', value: tag })                    ;
      nm.onchange = () => {
        const next = nm.value.trim();
        if (!next || next === tag) { nm.value = tag; return; }
        renameTag(tag, next);
        refreshDirty(); render();
      };
      const nameCell = el('td', {}, nm);
      // A tag nothing declared still works; saying so is how you tell a deliberate vocabulary from a typo
      // that has quietly become part of the config.
      if (!declared.includes(tag.toLowerCase()))
        nameCell.appendChild(el('div', { class: 'desc', style: { margin: '0' }, text: 'not declared — in use only' }));
      tr.appendChild(nameCell);

      const dsc = el('input', { type: 'text', value: tagDescription(tag), placeholder: '—' })                    ;
      dsc.onchange = () => {
        const flow = ensure(state.data, 'EnergyFlow', {});
        const list = ensure(flow, 'Tags', []);
        const found = list.find((x     ) => String(x.Name || '').trim().toLowerCase() === tag.toLowerCase());
        if (found) found.Description = dsc.value.trim();
        else list.push({ Name: tag, Description: dsc.value.trim() });
        refreshDirty(); render();
      };
      tr.appendChild(el('td', {}, dsc));

      // Named, not counted: "3 node(s)/rule(s)" in a tooltip is the answer you have to go looking for.
      const carried = el('td');
      if (!use.holders.length) {
        carried.appendChild(el('span', { class: 'desc', style: { margin: '0' }, text: 'nothing yet' }));
      } else {
        use.holders.slice(0, 6).forEach(h =>
          carried.appendChild(el('div', { class: 'desc', style: { margin: '0' }, text: h })));
        if (use.holders.length > 6)
          carried.appendChild(el('div', { class: 'desc', style: { margin: '0' },
            text: `…and ${use.holders.length - 6} more` }));
      }
      tr.appendChild(carried);

      const decides = el('td');
      if (!use.references.length) {
        decides.appendChild(el('span', { class: 'desc', style: { margin: '0' },
          text: 'none — this tag changes nothing' }));
      } else {
        use.references.forEach(r =>
          decides.appendChild(el('div', { class: 'desc', style: { margin: '0' }, text: r })));
      }
      tr.appendChild(decides);

      const del = btn('Remove', 'danger');
      del.title = 'Take this tag off everything that carries it, out of every filter that names it, and out '
                + 'of the declared list.';
      del.onclick = () => {
        if (use.references.length &&
            !confirm(`“${tag}” is named by ${use.references.join(', ')}.\n\nRemoving it changes what those `
                   + 'destinations send. Continue?')) return;
        removeTag(tag); refreshDirty(); render();
      };
      tr.appendChild(el('td', {}, del));
      // Headings for the stacked layout a phone uses.
      [...tr.children].forEach((td     , i) => { if (columns[i]) td.dataset.label = columns[i]; });
      tb.appendChild(tr);
    });

    t.appendChild(tb);
    sec.appendChild(t);
    sec.appendChild(el('div', { class: 'desc', style: { marginTop: '6px' },
      text: 'Save (main button) to apply. A tag that no destination decides on is doing nothing yet — set '
          + 'it on a destination’s Include or Exclude list to give it an effect.' }));

    // …and the rules that put tags on the nodes with no row of their own.
    const flow = ensure(state.data, 'EnergyFlow', {});
    sec.appendChild(renderAutoTagRules(flow, flowCandidates(lastGraph, ensure(flow, 'Nodes', [])), render));
  };

  const load = async () => {
    let r     ;
    try { r = await api('/api/flow'); } catch { r = null; }
    lastGraph = r?.body?.ok ? r.body : null;
    render();
  };

  link.onclick = () => { render(); activate(link, sec); load(); };
  render();
}

// ── sections/energy-board.ts ────────────────────────────────────

function addEnergyOverviewSection(nav     , sections     ) {
  const link = navLink(nav, "Energy", "⚡");
  const sec = document.createElement('div'); sec.className = 'section'; sections.appendChild(sec);
  const head = el('div', { class: 'energy-head-row' });
  head.appendChild(el('h2', { text: 'Energy' }));
  sec.appendChild(head);

  const bar = el('div', { class: 'sec-actions' });
  const refresh = btn('Refresh');
  const showSel = el('select', { style: { width: 'auto' } })                     ;
  showSel.appendChild(el('option', { value: 'realpower', text: 'Power (W)' }));
  showSel.appendChild(el('option', { value: 'energy_d', text: 'Energy (kWh)' }));
  try { showSel.value = localStorage.getItem('rpdu-energy-show') === 'realpower' ? 'realpower' : 'energy_d'; } catch { showSel.value = 'energy_d'; }
  const instSel = instanceSelector(() => load());
  const status = el('span', { class: 'ld-count' });
  bar.append(showSel, instSel.wrap, refresh, status);
  head.appendChild(bar);
  // The moment shown is the header's
  const hist = historyControl(() => load(), true);
  const histRow = el('div', { class: 'energy-history' }, hist.row);
  histRow.hidden = true;
  sec.appendChild(histRow);
  followRange(sec, r => {
    const span = rangeSpan(r);
    // Only on the way out of live
    const leftLive = !hist.day();
    hist.set(span ? span.day : '', span ? span.days : 1, span ? span.time : '');
    histRow.hidden = !span;
    // A whole day, or a run of them, is a question about energy
    if (span && ((leftLive && !span.time) || span.days > 1)) showSel.value = 'energy_d';
    load();
  });
  showSel.onchange = () => { try { localStorage.setItem('rpdu-energy-show', showSel.value); } catch { /* this session only */ } load(); };

  const board = el('div', { class: 'energy-board' }); sec.appendChild(board);
  const flowWrap = el('div', { class: 'energy-flow' }); board.appendChild(flowWrap);
  const gridEl = el('div', { class: 'energy-grid' }); board.appendChild(gridEl);
  const summaryEl = el('div', { class: 'energy-summary' }); board.appendChild(summaryEl);

  const fmtPower = (w               ) => w == null ? '—'
    : Math.abs(w) >= 1000 ? `${formatNum(Math.round(w / 100) / 10)} kW` : `${formatNum(Math.round(w))} W`;
  const fmtEnergy = (v               , units        ) => v == null ? '—' : formatMeasure(Math.round(v * 10) / 10, units || 'kWh');

  const gaugeArc = (fraction        , over         ) => {
    const R = 26, CX = 30, CY = 30;
    const START = 150, SWEEP = 240;
    const pt = (deg        ) => {
      const r = (deg * Math.PI) / 180;
      return `${(CX + R * Math.cos(r)).toFixed(2)},${(CY + R * Math.sin(r)).toFixed(2)}`;
    };
    const arc = (from        , to        , cls        , extra                         = {}) => svgEl('path', {
      d: `M${pt(from)} A${R},${R} 0 ${to - from > 180 ? 1 : 0} 1 ${pt(to)}`,
      fill: 'none', 'stroke-width': '6', 'stroke-linecap': 'round', class: cls, ...extra,
    });
    const g = svgEl('svg', { viewBox: '0 0 60 60', class: 'gauge', width: '60', height: '60' });
    g.appendChild(arc(START, START + SWEEP, 'gauge-track'));
    if (fraction > 0) g.appendChild(arc(START, START + SWEEP * fraction, over ? 'gauge-fill over' : 'gauge-fill'));
    return g;
  };

  const tile = (cls        , icon        , label        , value        , sub        , subCls = '',
                gauge                                                                  ,
                trend                                                                                          ,
                link                                   ) => {
    const t = el('div', { class: 'energy-tile' + (cls ? ' ' + cls : '') });
    const head = el('div', { class: 'energy-head' });
    head.append(el('span', { class: 'energy-icon', text: icon }), el('span', { class: 'energy-label', text: label }));
    t.append(head, el('div', { class: 'energy-value', text: value }), el('div', { class: 'energy-sub' + (subCls ? ' ' + subCls : ''), text: sub }));
    if (gauge) {
      const wrap = el('div', { class: 'gauge-wrap' });
      wrap.appendChild(gaugeArc(gauge.fraction, gauge.over));
      wrap.appendChild(el('span', {
        class: 'gauge-cap' + (gauge.over ? ' over' : ''),
        text: gauge.over ? `over ${formatNum(gauge.max)} ${gauge.units}` : `of ${formatNum(gauge.max)} ${gauge.units}`,
      }));
      wrap.title = gauge.over
        ? `This reading is past the ${formatNum(gauge.max)} ${gauge.units} maximum set for this node, so the dial `
          + 'shows full. The reading is not wrong — the stated maximum is too low. Change it on the Nodes tab.'
        : `${Math.round(gauge.fraction * 100)}% of the ${formatNum(gauge.max)} ${gauge.units} maximum set for this node.`;
      t.appendChild(wrap);
    }
    if (trend) t.appendChild(sparkline({ values: trend.values, color: trend.color, units: trend.units, at: trend.at }));
    if (link && link.ids.length) openOnClick(t, link.ids, link.label);
    return t;
  };

  const openOnClick = (elm     , ids          , label        ) => {
    elm.classList?.add('is-linked');
    elm.style.cursor = 'pointer';
    if (elm.setAttribute) elm.setAttribute('tabindex', '0');
    const title = `Show ${label} for today on the Node Trends page`;
    if (elm.setAttribute) elm.setAttribute('title', title); else elm.title = title;

    const go = () => {
      requestFocus(ids, 'today=1', label);
      const link = [...document.querySelectorAll('nav a')].find((a     ) => (a.dataset?.label || '') === 'Node Trends');
      if (link) (link       ).click();
    };
    elm.addEventListener('click', go);
    elm.addEventListener('keydown', (e     ) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault?.(); go(); } });
  };

  const trendFor = (ids          , color        , units        ) => {
    if (!ids.length || !trendSeries) return undefined;
    const rows = ids.map(id => trendSeries .byNode.get(id)).filter(Boolean)                       ;
    if (rows.length !== ids.length || !rows.length) return undefined;

    const values = rows[0].map((_, i) =>
      rows.every(r => r[i] != null && Number.isFinite(r[i]          ))
        ? rows.reduce((sum, r) => sum + (r[i]          ), 0)
        : null);
    return values.some(v => v != null) ? { values, color, units, at: trendSeries .at } : undefined;
  };

  const homeTrend = (roles                                                        , units        ) => {
    const values = trendSeries && homeBalanceTrend(trendSeries.byNode, roles);
    return values ? { values, color: 'var(--muted)', units, at: trendSeries .at } : undefined;
  };

  const gaugeFor = (ids          , value               , units        ) => {
    const cfgNodes = (state.data?.EnergyFlow?.Nodes || [])         ;
    const maxes = ids.map(id => cfgNodes.find(n => n.Id === id)?.Max).filter((m     ) => typeof m === 'number' && m > 0);
    if (!maxes.length || value == null) return undefined;
    const max = maxes.reduce((a        , b        ) => a + b, 0);
    const fraction = Math.min(1, Math.max(0, value / max));
    return { fraction, over: value > max, max, units };
  };

  const drawFlow = (arms           ) =>
    drawEnergyFlow(flowWrap, arms, (a, g) => openOnClick(g, a.ids , a.label));

  const whyNoReading = (ids          ) => {
    const nodes = (state.data?.EnergyFlow?.Nodes || []).filter((n     ) => ids.includes(n.Id));
    if (!nodes.length) return 'no reading yet';
    const bound = nodes.flatMap((n     ) => n.Sources || []);
    if (!bound.length)
      return nodes.some((n     ) => n.Value != null) ? 'static value only' : 'no source bound';
    const first = bound[0];
    const what = first.Type === 'modbus'
      ? `${first.Connection || 'modbus'} reg ${first.Register}`
      : (first.Topic || 'its source');
    return bound.length > 1 ? `waiting on ${bound.length} sources` : `waiting on ${what}`;
  };
  const subOrWhy = (value               , ids          , whenKnown        ) => value == null ? whyNoReading(ids) : whenKnown;

  const whyNoSoc = (battIds          , liveInfo                     ) => {
    const cfg = (state.data?.EnergyFlow?.Nodes || []).filter((n     ) => battIds.includes(n.Id));
    if (!cfg.length) return 'no battery node';
    const socSrcs = cfg.flatMap((n     ) => (n.Sources || []).filter((s     ) => s.Metric === 'soc'));
    if (!socSrcs.length) return 'no charge source bound';
    const stale = battIds.map(id => liveInfo[`${id}|soc`]).find((i     ) => i && i.reported != null);
    if (stale) {
      const secs = Math.round(stale.ageSeconds || 0);
      const ago = secs >= 3600 ? `${Math.round(secs / 360) / 10} h` : secs >= 60 ? `${Math.round(secs / 60)} min` : `${secs} s`;
      return `charge ${ago} stale`;
    }
    const first = socSrcs[0];
    const what = first.Type === 'modbus' ? `${first.Connection || 'modbus'} reg ${first.Register}` : (first.Topic || 'its source');
    return `no charge yet from ${what}`;
  };

  const sumRole = (nodes       , role        ) => {
    const ns = nodes.filter(n => n.balance === role && !String(n.id || '').includes('#'));
    let sum = 0, known = false;
    ns.forEach(n => { if (typeof n.value === 'number') { sum += n.value; known = true; } });
    return { present: ns.length > 0, value: known ? sum : null };
  };

  let loading = false;
  const load = async () => {
    if (loading) return;
    loading = true;
    try { await loadBoard(); } finally { loading = false; }
  };

  let trendSeries                                                                               = null;
  let trendMetric = '';
  let trendLoading = false;

  const loadTrend = async (metric        ) => {
    if (metric !== trendMetric) { trendSeries = null; trendMetric = metric; }
    if (hist.at() || hist.span() > 1) { trendSeries = null; return; }
    try {
      const minutes = 180, step = 300;
      const r = await api(withInstance(
        `/api/flow/series?minutes=${minutes}&step=${step}&metric=${encodeURIComponent(metric)}`, instSel));
      const body = r?.body;
      if (!body || !body.ok || !Array.isArray(body.series) || !body.series.length) return;

      const byNode = new Map                           ();
      for (const s of body.series) if (s && s.node) byNode.set(s.node, s.values || []);
      const points = Math.max(...[...byNode.values()].map(v => v.length), 0);
      if (points < 2) return;

      const stepMs = step * 1000, endMs = Date.now();
      const at = (i        ) => new Date(endMs - (points - 1 - i) * stepMs)
        .toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      trendSeries = { byNode, at };
    } catch { /* the board is the point; a missing trend just means no line */ }
  };

  const loadBoard = async () => {
    const held = board.offsetHeight || 0;
    if (held) board.style.minHeight = held + 'px';
    try { await fillBoard(); } finally { board.style.minHeight = ''; }
    // The trend is drawn once it arrives, so the board never waits on it.
    const metric = showSel.value || 'realpower';
    if (trendLoading) return;
    trendLoading = true;
    loadTrend(metric).then(() => { if (trendSeries && !loading) fillBoard(); }).finally(() => { trendLoading = false; });
  };

  const fillBoard = async () => {
    const metric = showSel.value || 'realpower';
    const isEnergy = metric !== 'realpower';
    let r     ;
    const at = hist.at();
    let path = withInstance('/api/flow' + (isEnergy ? '?metric=' + encodeURIComponent(metric) : ''), instSel);
    const past = historyQuery(hist);
    if (past) path += (path.includes('?') ? '&' : '?') + past.slice(1);
    try { r = await api(path); }
    catch (e     ) { r = { body: { ok: false, message: 'Could not reach the bridge: ' + (e?.message || 'the request failed') } }; }
    if (metric !== trendMetric) trendSeries = null;
    const grid = el('div'), summary = el('div');
    const move = (from     , to     ) => { to.innerHTML = ''; [...from.children].forEach((c     ) => to.appendChild(c)); };
    const swap = () => { move(grid, gridEl); move(summary, summaryEl); };
    if (!r.body || !r.body.ok) {
      const transient = !r.status || r.status === 502 || r.status === 503 || r.status === 504;
      if (transient && gridEl.children.length) {
        status.textContent = `bridge not answering (${r.status || 'no response'}) — showing the last reading, retrying`;
        return;
      }
      const why = (r.body && r.body.message)
        || (transient ? `the bridge is not answering (${r.status || 'no response'}) — it may be restarting; retrying`
                      : `the server answered ${r.status ?? '?'} with no explanation`);
      grid.appendChild(el('div', { class: 'desc', style: { color: 'var(--bad)' }, text: 'Could not load energy data — ' + why }));
      flowWrap.innerHTML = '';
      swap();
      status.textContent = ''; return;
    }
    hist.setNote(historyNote(r.body));
    const nodes = (r.body.nodes || []).filter((n     ) => !String(n.id || '').includes('#'));

    const ofRole = (role        ) => nodes.filter((n     ) => n.balance === role).map((n     ) => n.id);
    const battIds = ofRole('battery');
    const gridIds = ofRole('grid');
    const solarIds = ofRole('solar');
    const loadIds = ofRole('home');
    const liveBy                         = {};
    const liveInfo                      = {};

    const historical = !!r.body.historical;
    const inFromGraph                         = {};
    if (historical)
      (r.body.nodes || []).forEach((n     ) => {
        const id = String(n.id || '');
        if (id.endsWith('#in') && typeof n.value === 'number') inFromGraph[id.slice(0, -3) + '|' + metric + '#in'] = n.value;
      });

    const q = historical ? [] : [
      ...[...battIds, ...gridIds].map(id => ({ Node: id, Metric: metric + '#in' })),
      ...battIds.map(id => ({ Node: id, Metric: 'soc' })),
    ];
    if (q.length) {
      try {
        const lr = await api('/api/flow/live', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(q) });
        (lr.body?.values || []).forEach((v     ) => {
          liveInfo[`${v.node}|${v.metric}`] = v;
          if (typeof v.value === 'number') liveBy[`${v.node}|${v.metric}`] = v.value;
        });
      } catch { /* no live cache — these reads just stay absent */ }
    }
    const inBy = historical ? inFromGraph : liveBy;
    const sumIn = (ids          ) => { let s = 0, known = false; ids.forEach(id => { const k = `${id}|${metric}#in`; if (k in inBy) { s += inBy[k]; known = true; } }); return known ? s : null; };
    const socVals = historical ? [] : battIds.map(id => liveBy[`${id}|soc`]).filter((v)              => typeof v === 'number');
    const soc = socVals.length ? Math.round(socVals.reduce((a, b) => a + b, 0) / socVals.length) : null;

    const units = r.body.units || (isEnergy ? 'kWh' : 'W');
    const fmt = (v               ) => isEnergy ? fmtEnergy(v, units) : fmtPower(v);
    const dial = (ids          , v               ) => isEnergy ? undefined : gaugeFor(ids, v, 'W');

    const solar = sumRole(nodes, 'solar');
    const batt = sumRole(nodes, 'battery');   // out = discharge
    const gridK = sumRole(nodes, 'grid');     // out = import
    const load_ = sumRole(nodes, 'home');
    const battIn = sumIn(battIds);            // charge
    const gridIn = sumIn(gridIds);            // export

    const net = (out                                            , inV               ) =>
      out.value == null && inV == null ? null : (out.value || 0) - (inV || 0);
    const battNet = net(batt, battIn);
    const gridNet = net(gridK, gridIn);

    let home                = null, homeSub = '';
    if (load_.present) { home = load_.value; homeSub = home == null ? 'no reading yet' : 'consuming'; }
    else {
      home = homeEnergy({
        ...(solar.present ? { solar: solar.value } : {}),
        ...(batt.present ? { battery: battNet } : {}),
        ...(gridK.present ? { grid: gridNet } : {}),
      });
      if (home != null) homeSub = 'balance of measured sources';
    }

    let eHome                = null, eFromGrid                = null, eGridNet                = null, eUnits = 'kWh';
    let eWindow = 'of lifetime energy';
    if (isEnergy) {
      eHome = home;
      eUnits = units;
      eFromGrid = gridK.value == null ? null : Math.max(0, gridK.value);
      eGridNet = gridK.value == null || gridIn == null ? null : gridNet;
      const day = hist.day();
      eWindow = day ? `of energy on ${new Date(hist.at()).toLocaleDateString()}`
        : metric === 'energy_d' ? 'of today’s energy' : 'of lifetime energy';
    } else try {
      const er = await api(withInstance('/api/flow?metric=energy_d', instSel));
      if (er.body?.ok) {
        const enodes = er.body.nodes || [];
        eUnits = er.body.units || 'kWh';
        eWindow = er.body.metric === 'energy_d' ? 'of today’s energy' : 'of lifetime energy';
        const eSolar = sumRole(enodes, 'solar'), eBatt = sumRole(enodes, 'battery'), eGrid = sumRole(enodes, 'grid'), eLoad = sumRole(enodes, 'home');
        const eInBy                         = {};
        const eq = [...battIds, ...gridIds].map(id => ({ Node: id, Metric: 'energy_d#in' }));
        if (eq.length) {
          try {
            const elr = await api('/api/flow/live', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(eq) });
            (elr.body?.values || []).forEach((v     ) => { if (typeof v.value === 'number') eInBy[`${v.node}|${v.metric}`] = v.value; });
          } catch { /* no live cache — energy#in just stays absent */ }
        }
        const eSumIn = (ids          ) => { let s = 0, known = false; ids.forEach(id => { const k = `${id}|energy_d#in`; if (k in eInBy) { s += eInBy[k]; known = true; } }); return known ? s : null; };
        const eBattNet = net(eBatt, eSumIn(battIds)), eGridBal = net(eGrid, eSumIn(gridIds));
        if (eLoad.present) eHome = eLoad.value;
        else {
          const unknownFeeder = (eSolar.present && eSolar.value == null) || (eBatt.present && eBatt.value == null) || (eGrid.present && eGrid.value == null);
          if (!unknownFeeder && (eSolar.present || eBatt.present || eGrid.present)) eHome = (eSolar.value || 0) + (eBattNet || 0) + (eGridBal || 0);
        }
        if (eGrid.value != null) eFromGrid = Math.max(0, eGrid.value);
        if (eGrid.value != null && eSumIn(gridIds) != null) eGridNet = eGridBal;
      }
    } catch { /* energy graph unavailable — self-sufficiency just won't render */ }

    const arms        = [];
    if (solar.present) arms.push({ key: 'solar', icon: '☀️', label: 'Solar', text: fmt(solar.value), color: KIND_COLOR.solar, flow: solar.value, ids: solarIds });
    if (batt.present || battIds.length) arms.push({ key: 'battery', icon: '🔋', label: 'Battery', text: soc != null ? `${soc}%` : fmt(battNet == null ? null : Math.abs(battNet)), color: KIND_COLOR.battery, flow: battNet, ids: battIds });
    if (gridK.present || gridIds.length) arms.push({ key: 'grid', icon: '⚡', label: 'Grid', text: fmt(gridNet == null ? null : Math.abs(gridNet)), color: KIND_COLOR.grid, flow: gridNet, ids: gridIds });
    if (home != null || load_.present) arms.push({ key: 'home', icon: '🏠', label: 'Home', text: fmt(home), color: 'var(--muted)', flow: home, ids: loadIds });
    if (arms.length) drawFlow(arms); else flowWrap.innerHTML = '';

    if (solar.present)
      grid.appendChild(tile('solar', '☀️', 'Solar', fmt(solar.value),
        subOrWhy(solar.value, solarIds, solar.value  > 1 ? 'producing' : 'idle'), solar.value && solar.value > 1 ? 'supply' : '',
        dial(solarIds, solar.value), trendFor(solarIds, 'var(--warn)', units), { ids: solarIds, label: 'Solar' }));

    if (batt.present || battIds.length) {
      const dir = subOrWhy(battNet, battIds, battNet  > 1 ? 'discharging' : battNet  < -1 ? 'charging' : 'idle');
      const cls = battNet == null ? '' : battNet > 1 ? 'supply' : battNet < -1 ? 'draw' : '';
      const socWhy = soc == null ? whyNoSoc(battIds, liveInfo) : null;
      const t = tile('battery', '🔋', 'Battery', fmt(battNet == null ? null : Math.abs(battNet)), `${soc == null ? socWhy : soc + '%'} · ${dir}`, cls,
        dial(battIds, battNet == null ? null : Math.abs(battNet)), trendFor(battIds, 'var(--good)', units), { ids: battIds, label: 'Battery' });
      if (socWhy) t.title = `No battery percentage: ${socWhy}. Bind or correct the state-of-charge source on the Nodes tab.`;
      if (soc != null) {
        const g = el('div', { class: 'energy-soc-bar', title: `${soc}% state of charge` }, el('span', { style: { width: soc + '%' } }));
        t.appendChild(g);
      }
      grid.appendChild(t);
    }

    if (gridK.present || gridIds.length) {
      const sub = subOrWhy(gridNet, gridIds, gridNet  > 1 ? 'importing' : gridNet  < -1 ? 'exporting' : 'idle');
      const cls = gridNet == null ? '' : gridNet > 1 ? 'draw' : gridNet < -1 ? 'supply' : '';
      const gridShown = gridNet == null ? null : isEnergy ? gridNet : Math.abs(gridNet);
      grid.appendChild(tile('grid', '⚡', 'Grid', fmt(gridShown),
        isEnergy ? `${sub} · net for the day` : sub, cls,
        dial(gridIds, gridNet == null ? null : Math.abs(gridNet)), trendFor(gridIds, 'var(--accent)', units), { ids: gridIds, label: 'Grid' }));
    }

    if (home != null || load_.present)
      grid.appendChild(tile('home', '🏠', 'Home', fmt(home), home == null ? whyNoReading(loadIds) : (homeSub || 'consuming'), '',
        dial(loadIds, home), load_.present ? trendFor(loadIds, 'var(--muted)', units) : homeTrend({ solar: solarIds, battery: battIds, grid: gridIds }, units), { ids: loadIds, label: 'Home' }));

    const ssPct = selfSufficiencyPct(eHome, eFromGrid);
    const ssCovered = coveredEnergy(eHome, eFromGrid);
    if (ssPct != null && ssCovered != null) {
      const covered = ssCovered;
      const pct = Math.round(ssPct);
      const row = el('div', { class: 'energy-selfsuff' });
      row.append(
        el('div', { class: 'energy-ss-label', text: `Self-sufficiency ${pct}%` }),
        el('div', { class: 'energy-ss-bar' }, el('span', { style: { width: pct + '%' } })),
        el('div', { class: 'desc', text: `${fmtEnergy(covered, eUnits)} of ${fmtEnergy(eHome, eUnits)} ${eWindow} covered by solar + battery; ${fmtEnergy(eFromGrid, eUnits)} imported.` }),
      );
      summary.appendChild(row);
    }
    const netPct = netSelfProducedPct(eHome, eGridNet);
    if (netPct != null) {
      const pct = Math.round(netPct);
      const exported = eFromGrid == null || eGridNet == null ? null : eFromGrid - eGridNet;
      summary.appendChild(el('div', { class: 'energy-selfsuff' },
        el('div', { class: 'energy-ss-label', text: `Self-produced (net) ${pct}%` }),
        el('div', { class: 'energy-ss-bar ov-band-' + shareBand(netPct) }, el('span', { style: { width: Math.min(100, pct) + '%' } })),
        el('div', { class: 'desc', text: `${fmtEnergy(eHome  - eGridNet , eUnits)} of ${fmtEnergy(eHome, eUnits)} ${eWindow}, counting ${fmtEnergy(exported, eUnits)} exported against import.` }),
      ));
    }

    if (!grid.children.length)
      grid.appendChild(el('div', { class: 'desc', text: 'Nothing counts toward solar, battery, grid or home yet. Pick the nodes on the Balance page (or set a node’s Kind to solar, battery or grid) and bind a source — it’ll show here.' }));
    swap();
    status.textContent = `updated ${new Date().toLocaleTimeString()}`;
  };

  refresh.onclick = () => load();

  const syncLive = liveWhileActive(sec, () => 'flow:realpower' + (instSel.get() ? '|' + instSel.get() : ''),
    () => { if (!hist.day()) load(); });
  setInterval(() => { if (sec.classList.contains('active') && !realtimeLive() && !hist.day() && !busyInSection(sec)) load(); }, 8000);
  link.onclick = () => { activate(link, sec); syncLive(); load(); };
}

// ── sections/overview.ts ────────────────────────────────────────

/// The pages most visits are for, offered as large buttons at the top of the Overview.
const JUMPS                             = [
  ['Energy', '⚡', 'Totals, and where the power came from'],
  ['Flow', '⇄', 'Follow power from source to circuit'],
  ['PDU Data', '∿', 'Every PDU outlet and reading, right now'],
  ['Trends', '▦', 'Charts over hours, days or months'],
  ['Node Trends', '▥', 'Compare circuits over time'],
  ['Floor Plans', '⌗', 'Power and climate, room by room'],
  ['Breaker Panels', '🗂', 'Your breaker panel'],
];

function addOverviewSection(nav     , sections     ) {
  const link = navLink(nav, 'Overview', '⌂');
  const sec = el('div', { class: 'section' }); sections.appendChild(sec);
  sec.appendChild(el('h2', { text: 'Overview' }));
  sec.appendChild(el('div', {
    class: 'desc',
    text: 'What the system is doing now, what it has done today, and anything that needs attention. '
      + 'Nothing here is estimated: a figure nothing measured is shown as a dash.',
  }));

  const bar = el('div', { class: 'sec-actions' });
  const refresh = btn('Refresh');
  const showSel = el('select', { style: { width: 'auto' } })                     ;
  showSel.appendChild(el('option', { value: 'energy_d', text: 'Energy (kWh)' }));
  showSel.appendChild(el('option', { value: 'realpower', text: 'Power (W)' }));
  try { showSel.value = localStorage.getItem('rpdu-overview-show') === 'realpower' ? 'realpower' : 'energy_d'; } catch { showSel.value = 'energy_d'; }
  const stamp = el('span', { class: 'ld-count' });
  bar.append(showSel, refresh, stamp); sec.appendChild(bar);

  // The period shown
  let range              = currentRange();
  const isLive = () => range.kind === 'live';
  followRange(sec, r => { range = r; load(); });
  const markRange = () => {
    // A past period is a question about energy
    showSel.disabled = !isLive();
    if (!isLive()) showSel.value = 'energy_d';
  };
  const historyOn = () => !!((state.data && state.data.History) || {}).Enabled;

  const alerts = el('div'); sec.appendChild(alerts);

  const jumps = el('div', { class: 'ov-jumps' }); sec.appendChild(jumps);
  const drawJumps = () => {
    jumps.innerHTML = '';
    for (const [label, icon, sub] of JUMPS) {
      const target = ([...document.querySelectorAll('nav a')]         ).find(a => a.dataset?.label === label);
      if (!target) continue;
      const b = el('button', { class: 'ov-jump', type: 'button', title: `Open ${label}` },
        el('span', { class: 'ov-jump-icon', text: icon, 'aria-hidden': 'true' }),
        el('span', { class: 'ov-jump-text' }, el('span', { class: 'ov-jump-label', text: label }), el('span', { class: 'ov-jump-sub', text: sub })));
      b.onclick = () => target.click();
      jumps.appendChild(b);
    }
  };

  const now = el('div', { class: 'ov-now' }); sec.appendChild(now);
  const flowWrap = el('div', { class: 'energy-flow ov-flow' }); now.appendChild(flowWrap);
  const battWrap = el('div', { class: 'ov-batt-side' }); now.appendChild(battWrap);

  const todayHead = el('h3', { text: 'Today so far', class: 'ov-h3' }); sec.appendChild(todayHead);
  const todayRow = el('div', { class: 'ov-tiles' }); sec.appendChild(todayRow);

  const dayHead = el('h3', { text: 'Last 24 hours', class: 'ov-h3' }); sec.appendChild(dayHead);
  const dayRow = el('div', { class: 'ov-tiles' }); sec.appendChild(dayRow);

  const fmtW = (w               ) => w == null ? '—'
    : Math.abs(w) >= 1000 ? `${formatNum(Math.round(w / 100) / 10)} kW` : `${formatNum(Math.round(w))} W`;
  const fmtKwh = (v               ) => v == null ? '—' : formatMeasure(Math.round(v * 10) / 10, 'kWh');

  const idsOfRole = (nodes       , role        ) => nodes.filter(n => n.balance === role && !n.id.includes('#')).map(n => n.id);
  const sumOfRole = (nodes       , role        ) => {
    const vals = nodes.filter(n => n.balance === role && !n.id.includes('#') && typeof n.value === 'number').map(n => n.value);
    return vals.length ? vals.reduce((a        , b        ) => a + b, 0) : null;
  };

  const tile = (kind        , icon        , label        , value               , sub        , ids          ) => {
    const t = el('div', { class: 'ov-tile ov-' + kind });
    t.append(
      el('div', { class: 'ov-tile-head' }, el('span', { class: 'ov-icon', text: icon }), el('span', { text: label })),
      typeof value === 'string' ? el('div', { class: 'ov-value', text: value }) : value,
      el('div', { class: 'ov-sub', text: sub }));
    if (ids.length) {
      t.classList.add('is-link');
      t.title = `Show ${label} through the day`;
      t.onclick = () => {
        requestFocus(ids, 'today=1', label);
        (document.querySelector('nav a[data-label="Node Trends"]')       )?.click();
      };
    }
    return t;
  };

  const drawBattery = (soc               , watts               , why        , volts               ) => {
    battWrap.innerHTML = '';
    const charging = watts != null && watts < -1;
    const idle = watts == null || Math.abs(watts) <= 1;
    const pct = soc == null ? null : Math.max(0, Math.min(100, soc));
    const level = pct == null ? 'unknown' : pct >= 60 ? 'good' : pct >= 25 ? 'warn' : 'bad';

    const card = el('div', { class: 'ov-batt-card' });
    card.appendChild(el('div', { class: 'ov-batt-title', text: 'Battery' }));
    const body = el('div', { class: 'ov-batt-body ov-batt-' + level });
    const shell = el('div', { class: 'ov-batt-shell' });
    const fill = el('div', { class: 'ov-batt-fill' });
    fill.style.height = (pct == null ? 0 : pct) + '%';
    shell.append(fill, el('div', { class: 'ov-batt-cap' }));
    const state = pct == null ? why : idle ? 'idle' : charging ? `charging · ${fmtW(Math.abs(watts ))}` : `discharging · ${fmtW(watts )}`;
    body.append(shell, el('div', { class: 'ov-batt-read' },
      el('div', { class: 'ov-batt-pct', text: pct == null ? '—' : pct + '%' }),
      el('div', { class: 'ov-batt-volts', text: volts == null ? '' : `${formatNum(Math.round(volts * 10) / 10)} V` }),
      el('div', { class: 'ov-sub', text: state })));
    card.appendChild(body);
    battWrap.appendChild(card);
  };

  let withheld        = [];
  /// Which alerts the reader has opened onto their withheld bindings.
  const opened = new Set        ();

  const alertCard = (level        , title        , state        , detail        , id         , onDismiss             ) => {
    const mine = id?.startsWith('circuit:') ? [] : withheld.filter((w     ) => !id || !w.integration || w.integration === id);
    const card = el('div', { class: 'ov-alert ' + level },
      el('span', { class: 'ov-alert-icon', text: level === 'bad' ? '⛔' : '⚠' }));
    if (onDismiss) {
      const x = el('button', { class: 'ov-alert-x', type: 'button', text: '×', title: 'Dismiss' })                     ;
      x.onclick = onDismiss;
      card.appendChild(x);
    }
    const body = el('div', { class: 'ov-alert-body' },
      el('div', { class: 'ov-alert-title', text: `${title} — ${state}` }),
      el('div', { class: 'desc', text: detail || '' }));
    card.appendChild(body);
    if (!mine.length) return card;

    const openKey = id || title;
    const list = el('div', { class: 'ov-alert-detail' });
    list.hidden = !opened.has(openKey);
    mine.forEach((w     ) => {
      const row = el('div', { class: 'ov-withheld' });
      row.appendChild(el('strong', { text: `${w.node}${w.metric ? ' · ' + w.metric : ''}` }));
      if (w.source) row.appendChild(el('code', { text: w.source }));
      row.appendChild(el('div', { class: 'desc', text: w.reason || 'No reason given.' }));
      list.appendChild(row);
    });

    const toggle = el('button', { class: 'ov-alert-more', type: 'button' })                     ;
    const label = () => `${list.hidden ? 'Show' : 'Hide'} ${mine.length} withheld binding${mine.length === 1 ? '' : 's'}`;
    toggle.textContent = label();
    toggle.onclick = () => {
      list.hidden = !list.hidden;
      if (list.hidden) opened.delete(openKey); else opened.add(openKey);
      toggle.textContent = label();
    };
    body.append(toggle, list);
    return card;
  };

  const DISMISS_KEY = 'rpdu-ov-dismissed';
  const dismissed = new Set        ();
  try { (JSON.parse(localStorage.getItem(DISMISS_KEY) || '[]')            ).forEach(k => dismissed.add(k)); } catch { /* none */ }
  const saveDismissed = () => { try { localStorage.setItem(DISMISS_KEY, JSON.stringify([...dismissed])); } catch { /* this view only */ } };

  const drawStatus = (body     ) => {
    const cards = (body && body.cards) || [];
    alerts.innerHTML = '';
    if (!cards.length) return;
    const wrong = cards.filter((c     ) => c.level === 'bad' || c.level === 'warn');
    if (!wrong.length) {
      const ok = cards.filter((c     ) => c.level === 'good').length;
      alerts.appendChild(el('div', { class: 'ov-allgood' },
        el('span', { class: 'dot good' }),
        el('span', { text: `All ${ok} component${ok === 1 ? '' : 's'} healthy` }),
        el('a', { class: 'ov-allgood-link', text: 'Status board', onclick: () => (document.querySelector('nav a[data-label="Status"]')       )?.click() })));
      return;
    }
    wrong.sort((a     , b     ) => (a.level === 'bad' ? 0 : 1) - (b.level === 'bad' ? 0 : 1));

    const keyOf = (c     ) => `${c.id || c.title}|${c.level}|${c.state}`;
    const present = new Set(wrong.map(keyOf));
    dismissed.forEach(k => { if (!present.has(k)) dismissed.delete(k); });
    saveDismissed();
    const shown = wrong.filter((c     ) => !dismissed.has(keyOf(c)));
    const hidden = wrong.length - shown.length;

    const head = el('div', { class: 'ov-alerts-head' });
    const bad = shown.filter((c     ) => c.level === 'bad').length;
    head.appendChild(el('span', { text: shown.length
      ? `${shown.length} alert${shown.length === 1 ? '' : 's'}${bad ? ` · ${bad} failing` : ''}` : 'No alerts shown' }));
    if (hidden) {
      const back = el('button', { class: 'ov-alert-more', type: 'button', text: `Show ${hidden} dismissed` })                     ;
      back.onclick = () => { wrong.forEach((c     ) => dismissed.delete(keyOf(c))); saveDismissed(); drawStatus(body); };
      head.appendChild(back);
    }
    if (shown.length) {
      const all = el('button', { class: 'ov-alert-more', type: 'button', text: 'Dismiss all' })                     ;
      all.onclick = () => { shown.forEach((c     ) => dismissed.add(keyOf(c))); saveDismissed(); drawStatus(body); };
      head.appendChild(all);
    }
    alerts.appendChild(head);
    shown.forEach((c     ) => alerts.appendChild(alertCard(c.level, c.title, c.state, c.detail, c.id,
      () => { dismissed.add(keyOf(c)); saveDismissed(); drawStatus(body); })));
  };

  let lastDay      = null;
  let origin                                                                                = null;
  const sinceLabel = () => {
    if (!origin || origin.carriedOver > 0 || !origin.accumulatingSinceUtc) return 'since the day rolled over';
    const from = new Date(origin.accumulatingSinceUtc);
    return `only since ${from.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} — totals did not carry over`;
  };
  const originNote = () => {
    if (!origin || origin.carriedOver > 0 || !origin.accumulatingSinceUtc) return null;
    const where = origin.store === 'file' ? 'a file inside the container'
      : origin.store === 'cache' ? 'the shared cache' : 'memory';
    return el('div', { class: 'ov-note warn' },
      el('span', { class: 'ov-alert-icon', text: '⚠' }),
      el('div', {},
        el('div', { class: 'ov-alert-title', text: 'Today’s totals restarted with the process' }),
        el('div', { class: 'desc', text:
          `Nothing carried over from ${where}, so the figures below cover only since `
          + `${new Date(origin.accumulatingSinceUtc).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}, `
          + 'not the whole day. Trends reads the history backend and still shows the full day.' })));
  };

  const drawDay = () => {
    dayRow.innerHTML = '';
    const body = lastDay;
    if (!body?.ok || !(body.series || []).length) {
      dayRow.appendChild(el('div', { class: 'desc', text: isLive() ? 'No history for the last 24 hours yet.' : `No history for ${rangePhrase()}.` }));
      return;
    }
    const steps = ((body.series || [])[0]?.values || []).length;
    const sumSeries = (list       ) => !list.length ? [] : Array.from({ length: steps }, (_, i) => {
      let total = 0;
      for (const s of list) { const v = s.values[i]; if (typeof v !== 'number') return null; total += v; }
      return total                 ;
    });
    const ofRole = (role        , returns = false) => (body.series || [])
      .filter((s     ) => s.balance === role && String(s.node).endsWith('#in') === returns);

    const homeValues = () => {
      const metered = ofRole('home');
      if (metered.length) return sumSeries(metered);
      const net = (kind        ) => {
        const out = sumSeries(ofRole(kind)), back = sumSeries(ofRole(kind, true));
        if (!out.length && !back.length) return [];
        return Array.from({ length: steps }, (_, i) => {
          const o = out[i], b = back[i];
          if (o == null && b == null) return null;
          return (o ?? 0) - (b ?? 0);
        });
      };
      const solar = sumSeries(ofRole('solar')), grid = net('grid'), batt = net('battery');
      const parts = [solar, grid, batt].filter(p => p.some(v => v != null));
      if (!parts.length) return [];
      return Array.from({ length: steps }, (_, i) => {
        let total = 0;
        for (const p of parts) { const v = p[i]; if (v == null) return null; total += v; }
        return total                 ;
      });
    };

    const strip = ([kind, label, icon]                          ) => {
      const values = kind === 'home' ? homeValues() : sumSeries(ofRole(kind));
      if (!values.length || !values.some(v => v != null)) return;
      const known = values.filter((v)              => typeof v === 'number');
      // Now for the last 24 hours
      const nowV = isLive()
        ? [...values].reverse().find((v)              => typeof v === 'number') ?? null
        : known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
      const peak = known.length ? Math.max(...known) : null;
      const box = el('div', { class: 'ov-tile ov-strip ov-' + kind });
      box.append(
        el('div', { class: 'ov-tile-head' },
          el('span', { class: 'ov-icon', text: icon }), el('span', { text: label }),
          el('span', { class: 'ov-peak', text: peak == null ? '' : `peak ${fmtW(peak)}` })),
        el('div', { class: 'ov-value', text: fmtW(nowV) }),
        sparkline({
          values, color: kind === 'home' ? 'var(--accent)' : (KIND_COLOR[kind] || 'var(--accent)'), units: body.units || 'W',
          width: 300, height: 72,
          at: (i        ) => !(body.at || [])[i] ? ''
            : (rangeSpan(range)?.days ?? 1) < 2
              ? new Date(body.at[i]).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              : new Date(body.at[i]).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
        }),
        el('div', { class: 'ov-sub', text: !known.length ? 'no readings'
          : `${isLive() ? '' : 'average · '}${known.length} of ${values.length} readings` }));
      dayRow.appendChild(box);
    };
    ([['solar', 'Solar', '☀'], ['grid', 'Grid', '⚡'], ['battery', 'Battery', '🔋'], ['home', 'Home', '⌂']]                              ).forEach(strip);
  };

  const shownLabel = () => rangeLabel(range);
  const rangePhrase = () => range.kind === 'period' ? shownLabel().toLowerCase() : shownLabel();
  /// The shown moment as the instants it runs between, ending no later than now.
  const rangeWindow = () => {
    const { day, days, time } = rangeSpan(range) ;
    const end = new Date(`${day}T${time || '23:59:59'}`);
    const start = new Date(`${day}T00:00:00`);
    start.setDate(start.getDate() - (days - 1));
    const now = new Date();
    return { from: start, to: end > now ? now : end, days };
  };

  const loadDay = async () => {
    try {
      let q = 'minutes=1440&step=900';
      if (!isLive()) {
        const w = rangeWindow();
        // About a hundred points across whatever the period is.
        const step = Math.max(900, Math.round((w.to.getTime() - w.from.getTime()) / 1000 / 96 / 300) * 300);
        q = `from=${encodeURIComponent(w.from.toISOString())}&to=${encodeURIComponent(w.to.toISOString())}&step=${step}`;
      }
      const r = await api(`/api/flow/series?${q}&metric=realpower`);
      lastDay = r.body;
    } catch { lastDay = null; }
    drawDay();
  };

  const drawNow = (power     , energy     , live                        , liveInfo                     ) => {
    const nodes = (power?.nodes || [])         ;
    const solarIds = idsOfRole(nodes, 'solar'), gridIds = idsOfRole(nodes, 'grid'), battIds = idsOfRole(nodes, 'battery');
    const solarW = sumOfRole(nodes, 'solar');
    const gridOut = sumOfRole(nodes, 'grid');
    const gridIn = sumKnown(gridIds.map(id => live[`${id}|realpower#in`]));
    const battOut = sumOfRole(nodes, 'battery');
    const battIn = sumKnown(battIds.map(id => live[`${id}|realpower#in`]));
    const gridNet = gridOut == null && gridIn == null ? null : (gridOut || 0) - (gridIn || 0);
    const battNet = battOut == null && battIn == null ? null : (battOut || 0) - (battIn || 0);
    const loadW = idsOfRole(nodes, 'home').length ? sumOfRole(nodes, 'home') : undefined;
    const homeW = homeEnergy({ solar: solarW, grid: gridNet, battery: battNet, ...(loadW === undefined ? {} : { load: loadW }) });

    const eNodes = (energy?.nodes || [])         ;
    const eInOf = (ids          ) => sumKnown(ids.map(id => {
      const n = eNodes.find((x     ) => x.id === id + '#in');
      return typeof n?.value === 'number' ? n.value : undefined;
    }));
    const eSolar = sumOfRole(eNodes, 'solar');
    const eGridOut = sumOfRole(eNodes, 'grid');
    const eGridIn = eInOf(gridIds);
    const eBattOut = sumOfRole(eNodes, 'battery');
    const eBattIn = eInOf(battIds);
    const eBattNet = eBattOut == null && eBattIn == null ? null : (eBattOut || 0) - (eBattIn || 0);
    const eGridSigned = eGridOut == null && eGridIn == null ? null : (eGridOut || 0) - (eGridIn || 0);
    const eLoad = idsOfRole(eNodes, 'home').length ? sumOfRole(eNodes, 'home') : undefined;
    const eHome = homeEnergy({
      solar: eSolar, battery: eBattNet, grid: eGridSigned,
      ...(eLoad === undefined ? {} : { load: eLoad }),
    });

    const isEnergy = showSel.value !== 'realpower';
    const fmtF = isEnergy ? fmtKwh : fmtW;
    const fSolar = isEnergy ? eSolar : solarW, fGrid = isEnergy ? eGridSigned : gridNet;
    const fBatt = isEnergy ? eBattNet : battNet, fHome = isEnergy ? eHome : homeW;
    const arms            = [];
    if (solarIds.length) arms.push({ key: 'solar', icon: '☀', label: 'Solar', text: fmtF(fSolar), color: KIND_COLOR.solar, flow: fSolar, ids: solarIds });
    if (gridIds.length) arms.push({ key: 'grid', icon: '⚡', label: 'Grid', text: fmtF(fGrid == null ? null : Math.abs(fGrid)), color: KIND_COLOR.grid, flow: fGrid, ids: gridIds });
    if (battIds.length) arms.push({ key: 'battery', icon: '🔋', label: 'Battery', text: fmtF(fBatt == null ? null : Math.abs(fBatt)), color: KIND_COLOR.battery, flow: fBatt, ids: battIds });
    arms.push({ key: 'home', icon: '⌂', label: 'Home', text: fmtF(fHome), color: 'var(--accent)', flow: fHome == null ? null : -fHome });
    drawEnergyFlow(flowWrap, arms, (a, g) => {
      g.style.cursor = 'pointer';
      g.onclick = () => {
        requestFocus(a.ids , 'today=1', a.label);
        (document.querySelector('nav a[data-label="Node Trends"]')       )?.click();
      };
    });

    battWrap.hidden = !isLive();
    const socVals = battIds.map(id => live[`${id}|soc`]).filter((v)              => typeof v === 'number');
    const voltVals = battIds.map(id => live[`${id}|voltage`]).filter((v)              => typeof v === 'number');
    drawBattery(socVals.length ? Math.round(socVals.reduce((a, b) => a + b, 0) / socVals.length) : null,
      battNet, battIds.length ? 'no charge source bound' : 'no battery configured',
      voltVals.length ? voltVals.reduce((a, b) => a + b, 0) / voltVals.length : null);

    todayRow.innerHTML = '';
    if (!eNodes.length) {
      todayRow.appendChild(el('div', { class: 'desc', text: isLive() ? 'No energy totals yet — history is off, or nothing has reported today.'
        : `No energy totals for ${rangePhrase()}.` }));
      return;
    }

    const note = isLive() ? originNote() : null;
    if (note) todayRow.appendChild(note);
    if (solarIds.length) todayRow.appendChild(tile('solar', '☀', 'Solar produced', fmtKwh(eSolar), isLive() ? sinceLabel() : rangePhrase(), solarIds));
    if (gridIds.length) {
      const eGridNet = eGridOut == null || eGridIn == null ? null : eGridOut - eGridIn;
      const cols = el('div', { class: 'ov-cols' },
        el('div', {}, el('div', { class: 'ov-col-label', text: 'Imported' }), el('div', { class: 'ov-value', text: fmtKwh(eGridOut) })),
        el('div', {}, el('div', { class: 'ov-col-label', text: 'Exported' }), el('div', { class: 'ov-value', text: fmtKwh(eGridIn) })));
      todayRow.appendChild(tile('grid', '⚡', 'Grid', cols, eGridNet == null ? 'net needs both import and export'
        : `net ${fmtKwh(Math.abs(eGridNet))} ${eGridNet < 0 ? 'exported' : 'imported'}`, gridIds));
    }
    todayRow.appendChild(tile('home', '⌂', 'Home used', fmtKwh(eHome), eHome == null ? 'no measured sources' : 'everything the house drew', []));
    const pct = selfSufficiencyPct(eHome, eGridOut);
    todayRow.appendChild(tile('self', '◔', 'Self-sufficiency', pct == null ? '—' : `${Math.round(pct)}%`,
      pct == null ? 'needs both home use and grid import' : 'of what the house used came from you', []));
    const netPct = netSelfProducedPct(eHome, eGridOut == null || eGridIn == null ? null : eGridOut - eGridIn);
    const netTile = tile('net', '☀', 'Self-produced (net)', netPct == null ? '—' : `${Math.round(netPct)}%`,
      netPct == null ? 'needs home use, grid import and export' : 'of what the house used, net of export', []);
    if (netPct != null) netTile.querySelector('.ov-value')?.classList.add('ov-band-' + shareBand(netPct));
    todayRow.appendChild(netTile);
  };

  let power      = null, energy      = null;

  const load = async () => {
    // Without a history backend there is only now.
    if (!historyOn()) range = LIVE;
    markRange();
    const past = !isLive();
    todayHead.textContent = past ? shownLabel() : 'Today so far';
    dayHead.textContent = past ? `Power through ${rangePhrase()}` : 'Last 24 hours';
    drawJumps();
    stamp.textContent = 'loading…';
    try {
      let past = '';
      if (!isLive()) {
        const w = rangeWindow();
        past = `&at=${encodeURIComponent(w.to.toISOString())}${w.days > 1 ? '&span=' + w.days : ''}`;
      }
      // Power is only asked for now
      const [p, e] = await Promise.all([api('/api/flow?metric=' + (past ? 'energy_d' : 'realpower') + past), api('/api/flow?metric=energy_d' + past)]);
      try { origin = (await api('/api/time')).body?.period ?? null; } catch { origin = null; }
      power = p.body; energy = e.body;
      const nodes = (power?.nodes || [])         ;
      const battIds = idsOfRole(nodes, 'battery'), gridIds = idsOfRole(nodes, 'grid');
      const q = [
        ...[...battIds, ...gridIds].map(id => ({ Node: id, Metric: 'realpower#in' })),
        ...battIds.map(id => ({ Node: id, Metric: 'soc' })),
        ...battIds.map(id => ({ Node: id, Metric: 'voltage' })),
      ];
      const live                         = {}, liveInfo                      = {};
      if (q.length) {
        try {
          const lr = await api('/api/flow/live', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(q) });
          (lr.body?.values || []).forEach((v     ) => {
            liveInfo[`${v.node}|${v.metric}`] = v;
            if (typeof v.value === 'number') live[`${v.node}|${v.metric}`] = v.value;
          });
        } catch { /* the live cache is not there; those readings stay absent */ }
      }
      drawNow(power, energy, live, liveInfo);
      stamp.textContent = 'updated ' + new Date().toLocaleTimeString();
    } catch (err     ) {
      stamp.textContent = '';
      alerts.appendChild(alertCard('bad', 'Overview', 'could not load', err?.message || 'the request failed'));
    }
    try {
      const w = await api('/api/flow/withheld');
      withheld = (w.body && w.body.ok && w.body.sources) || [];
    } catch { withheld = []; }
    try { drawStatus((await api('/api/status/board')).body); } catch { /* the board has its own page */ }
    await loadDay();
  };

  refresh.onclick = () => load();
  showSel.onchange = () => {
    try { localStorage.setItem('rpdu-overview-show', showSel.value); } catch { /* not remembered */ }
    load();
  };
  liveWhileActive(sec, () => 'flow:realpower', () => { if (isLive()) load(); });
  setInterval(() => { if (sec.classList.contains('active') && !realtimeLive() && isLive()) load(); }, 15000);
  link.onclick = () => { activate(link, sec); load(); };
  return { link, load };
}

// ── sections/mqtt-import.ts ─────────────────────────────────────
// MQTT Import: browse what a broker publishes and turn it into energy-flow nodes.

/// Two selected devices as the legs of one two-pole breaker.
function combineBar(flow     ) {
  const box = el('div', { class: 'ld-toolbar mi-combine' });
  const target = el('select', { style: { width: 'auto' } })                     ;
  const slot = el('select', { style: { width: 'auto' } })                     ;
  const name = el('input', { type: 'text', placeholder: 'what it feeds' })                    ;
  const swap = btn('Swap legs');
  const order = el('span', { class: 'desc', style: { margin: '0' } });
  let devices                                  = [];
  let swapped = false, typed = false;

  target.appendChild(el('option', { value: '', text: 'Separate nodes' }));
  const options                                  = [];
  (flow.Panels || []).forEach((p     ) => {
    (p.Breakers || []).filter((b     ) => Number(b.Poles) === 2 && b.Number && b.State !== 'unused').forEach((b     ) => options.push({ panel: p, breaker: b }));
    options.push({ panel: p });
  });
  options.forEach((o, i) => target.appendChild(el('option', { value: String(i), text: o.breaker
    ? `${o.panel.Name || o.panel.Id} ${o.breaker.Number}${o.breaker.Description ? ` — ${o.breaker.Description}` : ''}`
    : `New breaker in ${o.panel.Name || o.panel.Id}` })));
  const picked = () => (devices.length === 2 && target.value !== '' ? options[Number(target.value)] : null);

  const draw = () => {
    box.hidden = devices.length !== 2 || !options.length;
    const o = picked();
    slot.hidden = name.hidden = !o || !!o.breaker;
    swap.hidden = order.hidden = !o;
    if (!o) return;
    if (!o.breaker) {
      const was = slot.value;
      slot.innerHTML = '';
      const held = (o.panel.Breakers || []).map((b     ) => ({ slot: Number(b.Slot), poles: Number(b.Poles) || 1, half: b.Half ? Number(b.Half) : null }));
      for (let s = 1; s + 2 <= (Number(o.panel.Slots) || 42); s++)
        if (!held.some((h     ) => collides({ slot: s, poles: 2 }, h))) slot.appendChild(el('option', { value: String(s), text: `slots ${s},${s + 2}` }));
      const free = Array.from(slot.children).map((x     ) => x.value);
      slot.value = free.includes(was) ? was : free[0] || '';
      if (!typed) name.value = /^(.*?)[\s_-]*(?:l|leg)?[\s_-]*[12]$/i.exec(devices[0].label)?.[1] || devices[0].label;
    }
    const [a, b] = swapped ? [devices[1], devices[0]] : devices;
    order.textContent = `Leg 1: ${a.label} · Leg 2: ${b.label}`;
  };
  target.onchange = slot.onchange = () => draw();
  name.oninput = () => { typed = true; };
  swap.onclick = () => { swapped = !swapped; draw(); };
  box.append(el('span', { class: 'desc', style: { margin: '0' }, text: 'Import as:' }), target, slot, name, order, swap);
  draw();

  return {
    el: box,
    show: (picks                                 ) => {
      if (picks.map(d => d.id).join() !== devices.map(d => d.id).join()) { swapped = false; typed = false; }
      devices = picks;
      draw();
    },
    chosen: () => !!picked(),
    refusal: () => {
      const o = picked();
      if (!o) return '';
      if (!o.breaker && !slot.value) return 'No two free slots in that panel.';
      return '';
    },
    apply: (channels          ) => {
      const o = picked();
      if (!o || channels.length !== 2) return '';
      let b = o.breaker;
      if (!b) {
        const s = Number(slot.value);
        b = { Slot: s, Number: `${s},${s + 2}`, Poles: 2, Description: name.value.trim(), State: 'identified' };
        ensure(o.panel, 'Breakers', []).push(b);
      }
      (swapped ? [channels[1], channels[0]] : channels).forEach((ch, i) =>
        setLegChannel(ensure(flow, 'Clamps', []), o.panel.Id, b.Number, i + 1, ch, b.Wire || ''));
      return b.Description || b.Number;
    },
  };
}

// The "Import device template" panel: pick a template, set an id prefix + Modbus host/unit.
function renderDiscoverPanel(flow     , rerender            )              {
  const panel = el('div', { class: 'tpl-import' });
  panel.appendChild(el('div', {
    class: 'desc',
    text: 'Readings other integrations publish to this broker — power, energy, current, voltage, frequency. '
        + 'Pick the ones to add as nodes; nothing is created until you do, and nothing is saved until you '
        + 'press Save. Add topic shapes for other publishers under MQTT → ImportProfiles.',
  }));

  const bar = el('div', { class: 'ld-toolbar' });
  // Where to look. Discovery states the unit and device class, so it is the default.
  const srcSel = el('select', { style: { width: 'auto' } })                     ;
  srcSel.appendChild(el('option', { value: 'discovery', text: 'Home Assistant discovery' }));
  // The rest come from the server: built-in profiles plus MQTT.ImportProfiles.
  api('/api/mqtt/profiles').then((r     ) => {
    ((r.body && r.body.profiles) || []).forEach((p     ) =>
      srcSel.appendChild(el('option', { value: p.id, text: p.label + ' topics' })));
  });
  const tagIn = el('input', { type: 'text', value: 'imported', placeholder: 'tag (optional)' })                    ;
  // Where the imported nodes hang, and which way round.
  const dirSel = el('select', { style: { width: 'auto' } })                     ;
  dirSel.appendChild(el('option', { value: 'load', text: 'drawn from' }));
  dirSel.appendChild(el('option', { value: 'source', text: 'feeding' }));
  const feedSel = el('select', { style: { width: 'auto' } })                     ;
  feedSel.appendChild(el('option', { value: '', text: '— not wired —' }));
  (flow.Nodes || []).forEach((n     ) =>
    feedSel.appendChild(el('option', { value: n.Id, text: n.Label || n.Id })));
  const scan = btn('Scan broker', 'primary');
  // The same broker tree as the MQTT page: what a profile does not match is still findable here.
  const browse = btn('Explore topics');
  browse.title = 'Browse every topic on the broker as a tree, and create a node from the ones a profile does not match.';
  browse.onclick = () => openMqttExplorer();
  const addBtn = btn('Add selected', 'primary');
  const copyBtn = btn('Copy this profile to config');
  copyBtn.title = 'Write the selected built-in profile into MQTT.ImportProfiles, where its pattern and '
                + 'metric map can be edited.';
  bar.append(srcSel, scan, browse,
    el('span', { class: 'desc', style: { margin: '0' }, text: 'Wire as:' }), dirSel, feedSel,
    el('span', { class: 'desc', style: { margin: '0' }, text: 'Tag as:' }), tagIn, addBtn, copyBtn);
  const combine = combineBar(flow);
  const note = el('div', { class: 'desc' });
  const list = el('div');
  panel.append(bar, combine.el, note, list);

  // Tagged on import so the per-destination filters can exclude them.
  tagIn.title = 'Applied to every node added here. Use it in a destination’s tag filter to avoid '
              + 'exporting these readings back to where they came from.';

  const picked = new Set        ();
  // Topics already bound anywhere in the config: a reading is "already imported" when its topic is bound.
  const boundTopics = new Set        ();
  (flow.Nodes || []).forEach((n     ) =>
    (n.Sources || []).forEach((src     ) => { if (src.Topic) boundTopics.add(src.Topic); }));

  /// The node a reading belongs to: its device, not its individual measure.
  const nodeIdFor = (r     ) =>
    String(r.device || r.id || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || r.id;

  const devicesOf = (readings       ) => {
    const byId = new Map                ();
    readings.forEach(r => { if (!byId.has(nodeIdFor(r))) byId.set(nodeIdFor(r), r.device || nodeIdFor(r)); });
    return [...byId].map(([id, label]) => ({ id, label }));
  };
  let found        = [];

  // Rows and their unit selectors, so the bulk controls can drive them without a re-render.
  let boxes                                            = [];
  let unitSels                                             = [];
  let accSels                                             = [];

  const render = (readings       ) => {
    list.innerHTML = '';
    boxes = []; unitSels = []; accSels = [];
    if (!readings.length) {
      note.textContent = srcSel.value === 'discovery'
        ? 'No importable entities in the broker’s Home Assistant discovery. Publishers that announce nothing '
          + 'will not appear here — try a topic profile instead.'
        : 'No topics matched this profile’s shape. Check the pattern against what the publisher actually '
          + 'sends, or add one under MQTT → ImportProfiles.';
      return;
    }
    const tbl = el('table', { class: 'ld' });
    const head = el('tr');
    ['', 'Device', 'Reading', 'Metric', 'Unit', 'Counter', 'Topic'].forEach(h => head.appendChild(el('th', { text: h })));
    tbl.appendChild(el('thead', {}, head));
    const body = el('tbody');
    readings.forEach(r => {
      const tr = el('tr');
      const cb = el('input', { type: 'checkbox', class: 'switch' })                    ;
      const already = boundTopics.has(r.topic);
      // Two reasons a row cannot be taken: already modelled, or not bindable from its template.
      cb.disabled = !!r.unsupported || already;
      cb.onchange = () => { cb.checked ? picked.add(r.id) : picked.delete(r.id); syncCount(); };
      if (!cb.disabled) boxes.push({ reading: r, box: cb });
      tr.appendChild(el('td', {}, cb));
      tr.appendChild(el('td', { text: r.device || '—' }));
      tr.appendChild(el('td', { text: r.label }));
      tr.appendChild(el('td', { text: r.metric }));

      // A topic-matched reading carries no unit.
      const unitCell = el('td');
      if (r.unit) {
        unitCell.appendChild(el('span', { text: r.unit }));
      } else {
        const choices           = r.units || [];
        const unitSel = el('select', { style: { width: 'auto' } })                     ;
        unitSel.appendChild(el('option', { value: '', text: '— pick —' }));
        choices.forEach(u => unitSel.appendChild(el('option', { value: u, text: u })));
        // Pre-filled with the metric's canonical unit.
        r.unit = r.unit || r.canonicalUnit || '';
        unitSel.value = r.unit || '';
        unitSel.onchange = () => { r.unit = unitSel.value || undefined; };
        unitCell.appendChild(unitSel);
        unitSels.push({ reading: r, sel: unitSel });
        if (!choices.length) unitCell.appendChild(el('div', { class: 'desc', style: { margin: '0' }, text: 'no units for this metric' }));
      }
      tr.appendChild(unitCell);

      // Whether the counter runs forever or restarts each day. A daily "energy today" reading imported as a
      // lifetime total is read as a meter running backwards every midnight, and the export withholds it from
      // then on — a plug that resets at 0.9 kWh never climbs past its own best day again, so it goes quiet
      // and stays quiet. One sample cannot tell the two apart, so the question is asked rather than guessed.
      const accCell = el('td');
      if (r.metric === 'energy') {
        const accSel = el('select', { style: { width: 'auto' } })                     ;
        accSel.appendChild(el('option', { value: 'lifetime', text: 'lifetime' }));
        accSel.appendChild(el('option', { value: 'period', text: 'resets daily' }));
        r.accumulation = r.accumulation || 'lifetime';
        accSel.value = r.accumulation;
        accSel.onchange = () => { r.accumulation = accSel.value; };
        accCell.appendChild(accSel);
        accSels.push({ reading: r, sel: accSel });
      } else {
        accCell.appendChild(el('span', { class: 'desc', style: { margin: '0' }, text: '—' }));
      }
      tr.appendChild(accCell);

      const topic = el('td');
      topic.appendChild(el('code', { text: r.topic, style: { color: 'var(--muted)' } }));
      if (r.sample != null && r.sample !== '')
        topic.appendChild(el('div', { class: 'desc', style: { margin: '0' }, text: `last value: ${String(r.sample).slice(0, 60)}` }));
      if (r.unsupported) topic.appendChild(el('div', { class: 'nh-warn', text: `Cannot import: ${r.unsupported}.` }));
      else if (already) topic.appendChild(el('div', { class: 'desc', style: { margin: '0' }, text: 'Already bound.' }));
      tr.appendChild(topic);
      body.appendChild(tr);
    });
    tbl.appendChild(body);
    list.appendChild(bulkBar(readings));
    list.appendChild(tbl);
    // Repeated below the table.
    const footer = el('div', { class: 'ld-toolbar', style: { marginTop: '6px' } });
    const addAgain = btn('Add selected', 'primary');
    addAgain.onclick = () => addBtn.onclick ({}       );
    footer.append(addAgain, el('span', { class: 'desc', style: { margin: '0' }, text: 'Adds the ticked rows as nodes. Save writes them to the config.' }));
    list.appendChild(footer);
    syncCount();
  };

  /// Keep both Add buttons showing how many rows are ticked.
  const syncCount = () => {
    combine.show(devicesOf(found.filter(r => picked.has(r.id))));
    const n = picked.size;
    const label = n ? `Add ${n} selected` : 'Add selected';
    [addBtn, ...Array.from(list.querySelectorAll('button'))].forEach((b     ) => {
      if (b && /^Add \d* ?selected$/.test(b.textContent || '')) b.textContent = label;
    });
  };

  /// Select-all, and one unit setter per metric present, so twenty rows are not twenty clicks.
  const bulkBar = (readings       ) => {
    const row = el('div', { class: 'ld-toolbar', style: { flexWrap: 'wrap', gap: '8px', margin: '0 0 6px' } });

    const all = btn('Select all');
    all.onclick = () => {
      const turnOn = boxes.some(b => !b.box.checked);
      boxes.forEach(b => {
        b.box.checked = turnOn;
        turnOn ? picked.add(b.reading.id) : picked.delete(b.reading.id);
      });
      all.textContent = turnOn ? 'Select none' : 'Select all';
      syncCount();
    };
    row.appendChild(all);

    // One setter per metric in the results: the answer is usually the same for every row of a metric.
    const metrics = [...new Set(readings.filter(r => !r.unit || r.units?.length).map(r => r.metric))].sort();
    metrics.forEach(metric => {
      const choices           = (readings.find(r => r.metric === metric) || {}).units || [];
      if (choices.length < 2) return;   // nothing to choose between
      const sel = el('select', { style: { width: 'auto' } })                     ;
      choices.forEach(u => sel.appendChild(el('option', { value: u, text: u })));
      sel.value = (readings.find(r => r.metric === metric) || {}).canonicalUnit || choices[0];
      sel.onchange = () => {
        unitSels.filter(u => u.reading.metric === metric).forEach(u => {
          u.sel.value = sel.value;
          u.reading.unit = sel.value;
        });
      };
      row.append(el('span', { class: 'desc', style: { margin: '0' }, text: `all ${metric}:` }), sel);
    });

    // One setter for every energy row: a houseful of smart plugs is usually all the same kind of counter.
    if (readings.some(r => r.metric === 'energy')) {
      const accAll = el('select', { style: { width: 'auto' } })                     ;
      accAll.appendChild(el('option', { value: 'lifetime', text: 'lifetime' }));
      accAll.appendChild(el('option', { value: 'period', text: 'resets daily' }));
      accAll.onchange = () => accSels.forEach(a => {
        a.sel.value = accAll.value;
        a.reading.accumulation = accAll.value;
      });
      row.append(el('span', { class: 'desc', style: { margin: '0' }, text: 'all energy counters:' }), accAll);
    }

    return row;
  };

  copyBtn.onclick = async () => {
    const id = srcSel.value;
    if (!id || id === 'discovery' || id.startsWith('custom:')) {
      toast('Pick a built-in topic profile first.', false);
      return;
    }
    const r = await api('/api/mqtt/profile?id=' + encodeURIComponent(id));
    if (!r.body || !r.body.ok) { toast((r.body && r.body.message) || 'Could not read that profile.', false); return; }
    const p = r.body.profile;
    const mqtt = ensure(state.data, 'MQTT', {});
    const list = ensure(mqtt, 'ImportProfiles', []);
    if (list.some((x     ) => (x.Name || '').toLowerCase() === (p.label || '').toLowerCase())) {
      toast(`'${p.label}' is already in ImportProfiles.`, false);
      return;
    }
    list.push({ Name: p.label, Filter: p.filter, Pattern: p.pattern, JsonField: p.jsonField || undefined,
                Metrics: p.metrics, Tags: (p.tags || []).length ? [...p.tags] : undefined });
    toast(`Copied '${p.label}' into MQTT → ImportProfiles. Edit it there, then Save.`, true);
    refreshDirty();
  };

  // Tags the chosen profile puts on everything imported through it, beside the one typed above.
  let profileTags           = [];
  scan.onclick = async () => {
    const src = srcSel.value;
    note.textContent = 'Scanning the broker…';
    const r = await api(src === 'discovery'
      ? '/api/mqtt/importable'
      : '/api/mqtt/importable/pattern?profile=' + encodeURIComponent(src));
    if (!r.body || !r.body.ok) { note.textContent = (r.body && r.body.message) || 'Could not scan.'; return; }
    found = r.body.readings || [];
    profileTags = r.body.tags || [];
    note.textContent = `${found.length} reading(s) from ${r.body.scanned} retained topic(s).`
      + (profileTags.length ? ` This profile tags what it imports: ${profileTags.join(', ')}.` : '');
    render(found);
  };

  addBtn.onclick = () => {
    const take = found.filter(r => picked.has(r.id) && !r.unsupported && !boundTopics.has(r.topic));
    if (!take.length) { toast('Nothing selected.', false); return; }
    const refused = combine.refusal();
    if (refused) { toast(refused, false); return; }
    const tag = tagIn.value.trim();
    const nodes = ensure(flow, 'Nodes', []);

    // One node per device, with a source per metric.
    const byDevice = new Map               ();
    take.forEach(r => {
      const key = nodeIdFor(r);
      if (!byDevice.has(key)) byDevice.set(key, []);
      byDevice.get(key) .push(r);
    });

    const channels           = [];
    const measured = new Set        ((flow.Clamps || []).map((c     ) => String(c.Channel || '').toLowerCase()));
    let added = 0, extended = 0;
    byDevice.forEach((readings, deviceId) => {
      let id = deviceId;
      const sources = readings.map(r => ({
        Type: 'mqtt', Topic: r.topic, Metric: r.metric,
        // What the row's Counter column says. 'lifetime' still the default: the daily figure is derived
        // from it, and it is the right answer for most meters.
        Accumulation: r.metric === 'energy' ? (r.accumulation || 'lifetime') : undefined,
        Unit: r.unit || undefined,
        JsonField: r.jsonField || undefined,
      }));
      readings.forEach(r => boundTopics.add(r.topic));

      // A second pass over the same device adds its remaining readings to the node already there.
      const deviceTopics = new Set(found.filter((f     ) => nodeIdFor(f) === id).map((f     ) => f.topic));
      let existing = nodes.find((n     ) => n.Id === id);
      if (existing && !(existing.Sources || []).some((src     ) => deviceTopics.has(src.Topic))) {
        // Same id, different thing. Take the next free id rather than merging or overwriting.
        let free = id, i = 2;
        while (nodes.some((n     ) => n.Id === free)) free = `${id}_${i++}`;
        toast(`A node named '${id}' already exists and is something else — imported as '${free}'.`, false);
        id = free;
        existing = undefined;
      }
      if (existing) {
        ensure(existing, 'Sources', []).push(...sources);
        extended++;
        channels.push(id);
        return;
      }

      const node      = {
        Id: id,
        Label: readings[0].device || id,
        // 'none': an imported node is valued by its own bindings.
        Mode: 'none',
        Sources: sources,
      };
      const tags = [...new Set([...(tag ? [tag] : []), ...profileTags])];
      if (tags.length) node.Tags = tags;
      nodes.push(node);
      channels.push(id);
      added++;
      // A breaker's channel is fed through its breaker.
      if (combine.chosen() || measured.has(id.toLowerCase())) return;
      // One link per node, in the direction chosen.
      if (feedSel.value) {
        ensure(flow, 'Links', []).push(dirSel.value === 'source'
          ? { From: id, To: feedSel.value }
          : { From: feedSel.value, To: id });
      }
    });

    const onto = combine.apply(channels);
    rewireLegs(flow);
    const parts = [added ? `${added} node(s)` : '', extended ? `${extended} extended` : ''].filter(Boolean);
    toast(`Added ${parts.join(', ')} from ${take.length} reading(s)${onto ? `, combined as ${onto}` : ''}. Press Save to write them to the config.`, true);
    picked.clear();
    rerender();
  };

  return panel;
}

/// Its own page under Integrations -> MQTT (#342 follow-on): it reads the broker rather than the PDU.

function addMqttImportSection(nav     , sections     ) {
  const link = navLink(nav, 'MQTT Import', '⇤');
  link.dataset.section = 'MQTT.ImportProfiles,EnergyFlow.Nodes,EnergyFlow.Links';
  const sec = document.createElement('div'); sec.className = 'section'; sections.appendChild(sec);
  sec.appendChild(el('h2', { text: 'MQTT Import' }));
  sec.appendChild(el('div', {
    class: 'desc',
    text: 'Add energy-flow nodes from readings other integrations already publish to this broker — by their '
        + 'Home Assistant discovery where they announce it, or by topic shape where they do not.',
  }));

  const host = el('div');
  sec.appendChild(host);

  const render = () => {
    const flow = ensure(state.data, 'EnergyFlow', {});
    migrateEnergyFlow(flow);
    const nodes = ensure(flow, 'Nodes', []);
    host.innerHTML = '';
    host.appendChild(renderDiscoverPanel(flow, render));
    const bar = el('div', { class: 'ld-toolbar' });
    const save = btn('Save', 'primary');
    save.onclick = () => saveConfig(() => render());
    bar.appendChild(save);
    host.appendChild(bar);
  };

  link.onclick = () => { render(); activate(link, sec); };
  return { link, sec };
}

// ── sections/nodedata.ts ────────────────────────────────────────
// Node Data

// Mirrors FlowUnits.cs
const UNITS                                   = {
  realpower: ['Power', 'W'], apparentpower: ['Apparent power', 'VA'], energy: ['Energy', 'kWh'],
  current: ['Current', 'A'], voltage: ['Voltage', 'V'], frequency: ['Frequency', 'Hz'],
  powerfactor: ['Power factor', ''], soc: ['State of charge', '%'],
  percent: ['Percentage', '%'], temperature: ['Temperature', '°C'],
};
const metricName = (m        ) => (UNITS[m] || [m, ''])[0];
const metricUnit = (m        ) => (m === 'temperature' ? tempUnit() : (UNITS[m] || [m, ''])[1]);
const shownAs = (m        , v        ) => (m === 'temperature' ? toTemp(v) : v);

/// Samples drawn across the timeline.
const STRIP_POINTS = 300;
const STRIP_COLOURS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)'];

const METRICS_OFF_KEY = 'rpdu-nodedata-metrics-off';
const TAG_KEY = 'rpdu-nodedata-tag';
const recall = (k        ) => { try { return localStorage.getItem(k); } catch { return null; } };
const remember = (k        , v        ) => { try { localStorage.setItem(k, v); } catch { /* this session only */ } };

const ago = (s        ) => s < 1 ? 'just now'
  : s < 90 ? Math.round(s) + 's ago'
  : s < 5400 ? Math.round(s / 60) + 'm ago'
  : Math.round(s / 3600) + 'h ago';

function addNodeDataSection(nav     , sections     ) {
  const link = navLink(nav, 'Node Data', '⊞');
  const sec = el('div', { class: 'section' }); sections.appendChild(sec);
  sec.appendChild(el('h2', { text: 'Node Data' }));
  sec.appendChild(el('div', { class: 'desc', text: 'Every live reading by node. A stale row is one whose source has stopped sending.' }));

  const bar = el('div', { class: 'ld-toolbar' });
  const refresh = btn('Refresh');
  const filter = el('input', { type: 'text', placeholder: 'Filter (node / metric / topic)…' });
  const onlyProblems = el('input', { type: 'checkbox', class: 'switch' });
  const problemsLab = el('label', { title: 'Show only rows with no reading, or one that has gone stale.' },
    onlyProblems, ' Problems only');
  const count = el('span', { class: 'ld-count' });
  const tagSel = el('select', { title: 'Show only the nodes carrying this tag.' })                     ;
  bar.append(refresh, filter, tagSel, problemsLab, count);
  sec.appendChild(bar);
  const metricBar = el('div', { class: 'ld-toolbar', style: { flexWrap: 'wrap', gap: '6px' } });
  sec.appendChild(metricBar);
  const strip = timelineStrip(span => { if (span) { at = span.from; load(); } }, undefined, { moment: true });
  sec.appendChild(strip.el);
  const wrap = el('div'); sec.appendChild(wrap);

  // The moment shown, in epoch ms, or null for now.
  let at                = null;
  let range                                                      = null;
  const historyOn = () => !!(state.data?.History || {}).Enabled;
  const past = () => historyOn() && !!range;
  const syncPast = () => {
    strip.el.hidden = !past();
    problemsLab.classList[past() ? 'add' : 'remove']('is-hidden');
  };

  // One row per (node, bound metric), from the configured hierarchy
  const rows = () => {
    const out        = [];
    (state.data?.EnergyFlow?.Nodes || []).forEach((n     ) => {
      if (!n.Id) return;
      const bound = (n.Sources || []).concat((n.Mqtt || []).map((m     ) => ({ Type: 'mqtt', ...m })));
      if (!bound.length) {
        if (n.Value != null) out.push({ node: n, metric: 'realpower', src: null, fixed: n.Value });
        return;
      }
      bound.forEach((s     ) => out.push({ node: n, metric: s.Metric || 'realpower', src: s }));
    });
    return out;
  };

  const describe = (s     ) => !s ? 'fixed value'
    : s.Type === 'modbus' ? `${s.Connection || 'modbus'} · register ${s.Register}`
    : (s.Topic || '') + (s.JsonField ? ` · ${s.JsonField}` : '');

  let metricsOff = new Set        ((() => { try { return JSON.parse(recall(METRICS_OFF_KEY) || '[]'); } catch { return []; } })());
  let tag = recall(TAG_KEY) || '';
  const tagsOf = (n     )           => (n.Tags || []).map((t     ) => String(t).trim()).filter(Boolean);
  const same = (a        , b        ) => a.toLowerCase() === b.toLowerCase();

  const drawTags = () => {
    const tags = [...new Set(rows().flatMap(r => tagsOf(r.node)))].sort((a, b) => a.localeCompare(b));
    tagSel.innerHTML = '';
    tagSel.appendChild(el('option', { value: '', text: 'All tags' }));
    tags.forEach(t => tagSel.appendChild(el('option', { value: t, text: t })));
    tagSel.value = tags.find(t => same(t, tag)) || '';
    tagSel.classList[tags.length ? 'remove' : 'add']('is-hidden');
  };

  const drawMetrics = () => {
    metricBar.innerHTML = '';
    const metrics = [...new Set(rows().map(r => r.metric))].sort((a, b) => metricName(a).localeCompare(metricName(b)));
    if (metrics.length < 2) return;
    metricBar.appendChild(el('span', { class: 'desc', style: { margin: '0' }, text: 'Metrics:' }));
    metrics.forEach(m => {
      const on = !metricsOff.has(m);
      const chip = btn((on ? '● ' : '○ ') + metricName(m));
      if (on) chip.classList.add('chip-on');
      chip.onclick = () => {
        if (on) metricsOff.add(m); else metricsOff.delete(m);
        remember(METRICS_OFF_KEY, JSON.stringify([...metricsOff]));
        draw();
      };
      metricBar.appendChild(chip);
    });
    const allBtn = btn('All');
    allBtn.onclick = () => { metricsOff.clear(); remember(METRICS_OFF_KEY, '[]'); draw(); };
    const none = btn('None');
    none.onclick = () => { metricsOff = new Set(metrics); remember(METRICS_OFF_KEY, JSON.stringify(metrics)); draw(); };
    metricBar.append(allBtn, none);
  };

  let live                      = {};
  const keyOf = (r     ) => `${r.node.Id}|${r.metric}`;

  // Column index and direction
  const sort = { col: -1, desc: false };
  const shownOf = (r     ) => {
    if (r.fixed != null) return r.fixed;
    const v = live[keyOf(r)];
    return v ? (v.reported != null ? v.reported : v.value) : null;
  };
  const SORT_KEYS                      = [
    r => String(r.node.Label || r.node.Id).toLowerCase(),
    r => metricName(r.metric).toLowerCase(),
    r => shownOf(r) ?? -Infinity,
    r => r.fixed != null ? -1 : live[keyOf(r)]?.atUtc == null ? Infinity : live[keyOf(r)].ageSeconds ?? 0,
  ];

  const draw = () => {
    const f = (filter.value || '').trim().toLowerCase();
    drawTags();
    drawMetrics();
    const all = rows();
    let list = all.filter(r => !metricsOff.has(r.metric) && (!tagSel.value || tagsOf(r.node).some(t => same(t, tagSel.value))));
    list = list.filter(r => !f || `${r.node.Label || ''} ${r.node.Id} ${metricName(r.metric)} ${describe(r.src)}`.toLowerCase().includes(f));
    if (onlyProblems.checked && !past()) list = list.filter(r => {
      const v = live[keyOf(r)];
      // A reading with no timestamp is not a problem
      return r.fixed == null && (!v || (v.reported == null && v.value == null) || v.fresh === false);
    });

    if (sort.col >= 0 && !(past() && sort.col === 3)) {
      const key = SORT_KEYS[sort.col];
      list.sort((a, b) => {
        const x = key(a), y = key(b);
        const c = typeof x === 'string' ? x.localeCompare(y) : (x < y ? -1 : x > y ? 1 : 0);
        return sort.desc ? -c : c;
      });
    }

    wrap.innerHTML = '';
    if (!list.length) {
      wrap.appendChild(el('div', { class: 'desc', text: !all.length ? 'No nodes have sources bound yet. Bind one on the Nodes tab.'
        : onlyProblems.checked && !past() ? 'Nothing stale or missing — every bound source is reporting.' : 'No readings match the filters.' }));
      return;
    }

    const t = el('table', { class: 'ld' });
    const head = el('tr');
    // A past moment has no age to show
    (past() ? ['Node', 'Metric', 'Value'] : ['Node', 'Metric', 'Value', 'Updated'])
      .forEach((h, i) => {
        const th = el('th', { class: i === 2 ? 'num sortable' : 'sortable',
          text: h + (sort.col === i ? (sort.desc ? ' ▾' : ' ▴') : ''), title: 'Click to sort by this column.' });
        th.onclick = () => { if (sort.col === i) sort.desc = !sort.desc; else { sort.col = i; sort.desc = i === 2; } draw(); };
        head.appendChild(th);
      });
    t.appendChild(el('thead', {}, head));
    const tb = el('tbody');

    let stale = 0, missing = 0;
    list.forEach(r => {
      const v = live[keyOf(r)];
      const tr = el('tr');
      tr.appendChild(el('td', {}, el('span', { text: r.node.Label || r.node.Id }),
        el('div', { class: 'desc', style: { fontSize: '11px', margin: '0' }, text: r.node.Id })));
      // Where the reading comes from, on hover rather than a column of its own.
      tr.appendChild(el('td', { text: metricName(r.metric), title: describe(r.src) }));

      const shown = r.fixed != null ? null : shownOf(r);
      const val = el('td', { class: 'num' });
      if (r.fixed != null) val.append(el('span', { text: formatMeasure(shownAs(r.metric, r.fixed), metricUnit(r.metric)) }));
      else if (shown != null) val.append(el('span', { text: formatMeasure(shownAs(r.metric, shown), metricUnit(r.metric)) }));
      else { val.append(el('span', { style: { color: 'var(--muted)' }, text: '—' })); missing++; }
      tr.appendChild(val);
      if (past()) { tb.appendChild(tr); return; }

      const upd = el('td');
      if (r.fixed != null) upd.append(el('span', { class: 'desc', text: 'fixed' }));
      // A value with no timestamp is not a source that never reported
      else if (v && v.atUtc == null && shown != null)
        upd.append(el('span', { class: 'desc', title: 'This value is in use, but the source it came from does not record when it arrived, so it cannot be aged.', text: 'no timestamp' }));
      else if (!v || v.atUtc == null) upd.append(el('span', { style: { color: 'var(--muted)' }, text: 'never' }));
      else {
        const fresh = v.fresh !== false;
        if (!fresh) stale++;
        upd.append(el('span', { class: 'dot ' + (fresh ? 'good' : 'bad') }), ' ', ago(v.ageSeconds ?? 0));
        upd.title = new Date(v.atUtc).toLocaleString()
          + (v.staleAfterSeconds ? `\nExpires after ${v.staleAfterSeconds}s without an update.` : '\nNever expires.')
          + (fresh ? '' : '\nStale — this value is no longer used by the flow or the exports.');
      }
      tr.appendChild(upd);
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    wrap.appendChild(t);

    if (past()) {
      count.textContent = `${list.length} reading(s)` + (missing ? ` · ${missing} with no history then` : '');
      count.title = at != null ? `As of ${new Date(at).toLocaleString()}` : '';
      return;
    }
    count.textContent = `${list.length} reading(s)`
      + (stale ? ` · ${stale} stale` : '') + (missing ? ` · ${missing} never reported` : '');
    count.title = stale || missing
      ? 'Stale: the source stopped sending. Never: nothing received yet, so check the topic or register.'
      : '';
  };

  const load = async () => {
    syncPast();
    const when = past() ? at : null;
    if (past() && when == null) { live = {}; draw(); return; }
    const q = rows().filter(r => !r.fixed).map(r => ({ Node: r.node.Id, Metric: r.metric }));
    if (q.length) {
      const path = '/api/flow/live' + (when != null ? '?at=' + encodeURIComponent(new Date(when).toISOString()) : '');
      const r = await api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(q) });
      // A moment picked since this was asked for is already on its way.
      if ((past() ? at : null) !== when) return;
      live = {};
      (r.body?.values || []).forEach((v     ) => { live[`${v.node}|${v.metric}`] = v; });
      if (r.body?.ok === false) count.textContent = r.body.message || '';
    }
    draw();
  };

  /// The timeline
  const loadStrip = async () => {
    const asked = range;
    if (!asked) return;
    const minutes = asked.minutes;
    const step = stepToFit(minutes * 60, STRIP_POINTS);
    const end = Math.min(Date.now(), new Date(`${asked.day}T23:59:59`).getTime());
    const r = await api(`/api/flow/series?from=${encodeURIComponent(new Date(end - minutes * 60_000).toISOString())}`
      + `&to=${encodeURIComponent(new Date(end).toISOString())}&step=${step}&metric=realpower`);
    // The header moved on while this was loading.
    if (range !== asked) return;
    const b = r.body;
    const points = ((b?.at || [])            ).map(iso => new Date(iso).getTime());
    if (!b?.ok || points.length < 2) {
      strip.el.hidden = true;
      at = null;
      wrap.innerHTML = '';
      wrap.appendChild(el('div', { class: 'desc', style: { color: 'var(--bad)' }, text: b?.message || 'No history for that window.' }));
      return;
    }
    const peak = (s     ) => Math.max(0, ...s.values.filter((v     ) => v != null).map((v        ) => Math.abs(v)));
    const lines         = (b.series || []).filter((s     ) => !String(s.node).endsWith('#in'))
      .sort((x     , y     ) => peak(y) - peak(x)).slice(0, STRIP_COLOURS.length)
      .map((s     , i        ) => ({ label: s.label || s.node, color: STRIP_COLOURS[i], values: s.values }));
    strip.el.hidden = false;
    strip.draw({ lines, points, bounds: { from: points[0], to: points[points.length - 1] }, width: 1200 });
    // Opens on the newest reading
    if (at == null || at < points[0] || at > points[points.length - 1]) at = points[points.length - 1];
    strip.set({ from: at, to: at });
    load();
  };

  const refreshAll = () => (past() ? loadStrip() : load());
  refresh.onclick = refreshAll;
  filter.oninput = draw;
  onlyProblems.onchange = draw;
  tagSel.onchange = () => { tag = tagSel.value; remember(TAG_KEY, tag); draw(); };
  // Ages tick even when nothing new arrives
  liveWhileActive(sec, () => 'flow:realpower', () => { if (!past()) load(); });
  setInterval(() => { if (sec.classList.contains('active') && !past() && !realtimeLive()) load(); }, 10000);
  // The header's time
  followRange(sec, r => {
    range = rangeMoment(r);
    at = range ? range.at : null;
    syncPast();
    refreshAll();
  });
  syncPast();
  link.onclick = () => { activate(link, sec); refreshAll(); };
  return link;
}

// ── sections/timeline.ts ────────────────────────────────────────
// The timeline above a trends dashboard: the whole loaded range drawn as lines on a time axis, and a window
// over it that picks the stretch of time the dashboard below shows.

/// A stretch of time, in epoch milliseconds.

/// What the strip draws: the lines, the instant each value belongs to, the range it spans, and its width.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HEIGHT = 72;
/// How close to a window's edge a press grabs that edge, in screen pixels.
const EDGE_PX = 12;
/// The grip drawn on each edge, in screen pixels.
const GRIP_W = 10, GRIP_H = 30;
/// The narrowest window, in screen pixels, so an edge can always be grabbed again.
const NARROWEST_PX = 8;
/// How far a press has to travel before it is a drag rather than a click, in screen pixels.
const SLOP_PX = 3;
/// Room each axis label needs, in pixels.
const LABEL_PX = 80;
/// Axis steps, finest first; the finest that leaves each label its room is used.
const TICK_STEPS = [15 * 60_000, 30 * 60_000, HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY,
  14 * DAY, 30 * DAY, 61 * DAY, 91 * DAY, 182 * DAY, 365 * DAY];
/// Window lengths offered as one click.
const SIZES                     = [[HOUR, '1 h'], [6 * HOUR, '6 h'], [DAY, '1 day'], [7 * DAY, '7 days']];

/// 5400000 -> "1 h 30 min".
function lengthText(ms        ) {
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins} min`;
  const days = Math.floor(mins / 1440), hours = Math.floor((mins % 1440) / 60), rest = mins % 60;
  return [days ? `${days} day${days > 1 ? 's' : ''}` : '', hours ? `${hours} h` : '', rest && !days ? `${rest} min` : '']
    .filter(Boolean).join(' ');
}

/// The start of the local hour, or of the local day for a day or longer.
function snapped(t        , size        ) {
  const d = new Date(t);
  if (size >= DAY) d.setHours(0, 0, 0, 0); else d.setMinutes(0, 0, 0);
  return d.getTime();
}

/// A longer range the page can load when zooming out past the whole of this one.

/// `moment` picks one instant rather than a stretch: the span it reports starts and ends there (#514).
function timelineStrip(onPick                             , widen        , opts                       = {}) {
  const moment = !!opts.moment;
  const box = el('div', { class: 'trend-timeline' });
  const head = el('div', { class: 'trend-timeline-head' });
  const note = el('span', { class: 'desc', style: { margin: '0' } });
  const tools = el('div', { class: 'trend-timeline-tools' });
  head.append(note, tools);
  const axis = el('div', { class: 'trend-timeline-axis' });
  box.append(head);

  let data                      = null;
  let span              = null;
  let svg      = null;
  let shadeL     , shadeR     , frame     , edgeL     , edgeR     , gripL     , gripR     ;
  let earlier      = null, later      = null, zoomOut      = null, whole      = null, toRange      = null;

  const width = () => data?.width || 1200;
  const t0 = () => data .bounds.from;
  const t1 = () => data .bounds.to;
  const xOf = (t        ) => ((t - t0()) / (t1() - t0() || 1)) * width();
  const tOf = (px        ) => t0() + Math.min(1, Math.max(0, px / width())) * (t1() - t0());
  /// Drawing units per screen pixel. The strip stretches to its box, so a pixel is rarely one unit.
  const unit = () => { const r = svg?.getBoundingClientRect?.(); return r && r.width ? width() / r.width : 1; };
  const pxOf = (ev     ) => {
    const r = svg?.getBoundingClientRect?.();
    return r && r.width ? (ev.clientX - r.left) * (width() / r.width) : ev.clientX;
  };

  /// A span held inside the range, or null when none of it is left there.
  const bounded = (s      )              => {
    const from = Math.max(t0(), Math.min(s.from, s.to));
    const to = Math.min(t1(), Math.max(s.from, s.to));
    return to > from ? { from, to } : null;
  };

  /// As `bounded`, and refused when a drag has made it narrower than an edge can be grabbed back from. Only a
  /// drag is held to that: a zoom, or a length picked by button or label, can be narrower than a pointer can
  /// draw on a small screen, and is still the window asked for.
  const inRange = (s      )              => {
    const b = bounded(s);
    return b && b.to - b.from >= ((NARROWEST_PX * unit()) / width()) * (t1() - t0()) ? b : null;
  };

  /// `s` scaled by `factor` about the instant `at`, kept inside the range. Covering all of it is no window.
  const zoomed = (s      , at        , factor        )              => {
    const w = (s.to - s.from) * factor;
    if (w >= t1() - t0()) return null;
    const from = Math.min(Math.max(t0(), at - (at - s.from) * factor), t1() - w);
    return bounded({ from, to: from + w }) ?? s;
  };

  /// `s` moved by `dt`, the same length, stopped at either end of the range.
  const shifted = (s      , dt        )       => {
    const w = s.to - s.from;
    const from = Math.min(Math.max(t0(), s.from + dt), t1() - w);
    return { from, to: from + w };
  };

  const when = (t        ) => {
    const d = new Date(t);
    return t1() - t0() > 36 * HOUR
      ? d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
      : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  /// What a pointer at `px` would do: resize an edge, move the window, or draw a new one.
  const modeAt = (px        )                                       => {
    if (!span || moment) return 'create';
    const xl = xOf(span.from), xr = xOf(span.to), grab = EDGE_PX * unit();
    // Nearest edge first, so a narrow window still offers both.
    const dl = Math.abs(px - xl), dr = Math.abs(px - xr);
    if (Math.min(dl, dr) <= grab) return dl <= dr ? 'left' : 'right';
    return px > xl && px < xr ? 'move' : 'create';
  };
  const CURSOR = { left: 'ew-resize', right: 'ew-resize', move: 'grab', create: 'crosshair' };

  const paint = () => {
    note.textContent = moment
      ? (span ? `Showing ${when(span.from)}. Click or drag along the timeline to move it.` : 'Click or drag along the timeline to pick a moment.')
      : span
      ? `Showing ${when(span.from)} → ${when(span.to)} (${lengthText(span.to - span.from)}). Double-click to zoom in further.`
      : 'The whole range. Double-click or drag across it to zoom in, click a date or time below it, or pick a length.';
    if (zoomOut) zoomOut.disabled = !span && !widen?.can();
    if (earlier) earlier.disabled = !span || span.from <= t0();
    if (later) later.disabled = !span || span.to >= t1();
    if (whole) whole.hidden = !span;
    if (toRange) toRange.hidden = !span;
    if (!svg) return;
    const on = !!span;
    const xl = on ? xOf(span .from) : 0;
    const xr = on ? xOf(span .to) : width();
    const u = unit();
    const set = (e     , attrs                     ) => Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, String(v)));
    const shown = on ? 'visible' : 'hidden';
    const band = on && !moment;
    set(shadeL, { x: 0, width: band ? Math.max(0, xl) : 0 });
    set(shadeR, { x: xr, width: band ? Math.max(0, width() - xr) : 0 });
    set(frame, { x: xl, width: Math.max(0, xr - xl), visibility: band ? 'visible' : 'hidden' });
    // The edges and their grips are sized in screen pixels, so they read the same however far the strip stretches.
    [[edgeL, xl], [edgeR, xr]].forEach(([e, x]) => set(e, { x: x - 1.5 * u, width: 3 * u, visibility: shown }));
    [[gripL, xl], [gripR, xr]].forEach(([g, x]) => set(g, { x: x - (GRIP_W / 2) * u, width: GRIP_W * u, visibility: shown }));
    // One instant is one edge.
    if (moment) [edgeR, gripR].forEach(e => set(e, { visibility: 'hidden' }));
  };

  const settle = () => { paint(); onPick(span); };

  // A press, and what it is doing: drawing a new window, moving the window, or dragging one of its edges.
  let press                                                                                                      = null;
  // Two fingers down is a pinch, which zooms the window about the point between them.
  const fingers = new Map                ();
  let pinch                                                  = null;
  let wheelTimer      = null;

  const wire = (s     ) => {
    // The cursor says what a press would do before it is made.
    s.addEventListener('pointermove', (ev     ) => {
      if (!data || press || pinch) return;
      s.style.cursor = CURSOR[modeAt(pxOf(ev))];
    });

    s.addEventListener('pointerdown', (ev     ) => {
      if (!data) return;
      const px = pxOf(ev);
      fingers.set(ev.pointerId ?? 0, px);
      if (fingers.size === 2 && !moment) {
        const [a, b] = [...fingers.values()];
        pinch = { apart: Math.abs(a - b) || 1, was: span ?? { from: t0(), to: t1() }, at: tOf((a + b) / 2) };
        press = null;
        return;
      }
      const mode = modeAt(px);
      press = { mode, px, was: span ? { ...span } : null, moved: false };
      if (moment) { const t = tOf(px); span = { from: t, to: t }; paint(); }
      s.style.cursor = mode === 'move' ? 'grabbing' : CURSOR[mode];
      ev.preventDefault?.();
    });

    s.addEventListener('wheel', (ev     ) => {
      if (!data || moment) return;
      ev.preventDefault?.();
      const sideways = ev.shiftKey || Math.abs(ev.deltaX || 0) > Math.abs(ev.deltaY || 0);
      if (sideways) {
        if (!span) return;
        const dir = (ev.deltaX || ev.deltaY || 0) > 0 ? 1 : -1;
        span = shifted(span, dir * (span.to - span.from) * 0.15);
      } else if (!span && (ev.deltaY || 0) > 0) {
        // Out past the whole range loads a longer one, once the burst stops.
        if (!widen?.can()) return;
        clearTimeout(wheelTimer);
        wheelTimer = setTimeout(() => widen.go(), 300);
        return;
      } else {
        span = zoomed(span ?? { from: t0(), to: t1() }, tOf(pxOf(ev)), (ev.deltaY || 0) < 0 ? 0.7 : 1 / 0.7);
      }
      paint();
      // A scroll arrives as a burst of events; the dashboard follows once it stops.
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => onPick(span), 300);
    }, { passive: false });

    // Double-click zooms in about the pointer, as a map does. Outside the window it zooms into that part of the
    // whole range instead, so any section is two clicks away.
    s.addEventListener('dblclick', (ev     ) => {
      if (!data || moment) return;
      const at = tOf(pxOf(ev));
      const base = span && at >= span.from && at <= span.to ? span : { from: t0(), to: t1() };
      span = zoomed(base, at, 1 / 3);
      settle();
    });
  };

  window.addEventListener('pointermove', (ev     ) => {
    if (!data) return;
    const id = ev.pointerId ?? 0;
    if (pinch && fingers.has(id)) {
      fingers.set(id, pxOf(ev));
      const [a, b] = [...fingers.values()];
      // Fingers moving apart ask for a narrower window: more detail, as a pinch-zoom does everywhere else.
      span = zoomed(pinch.was, pinch.at, pinch.apart / (Math.abs(a - b) || 1));
      paint();
      return;
    }
    if (!press) return;
    const px = pxOf(ev);
    if (!press.moved && Math.abs(px - press.px) <= SLOP_PX * unit()) return;
    press.moved = true;
    if (moment) { const t = tOf(px); span = { from: t, to: t }; paint(); return; }
    const dt = tOf(px) - tOf(press.px);
    const was = press.was;
    if (press.mode === 'create') span = inRange({ from: tOf(press.px), to: tOf(px) });
    else if (press.mode === 'move' && was) span = shifted(was, dt);
    else if (press.mode === 'left' && was) span = inRange({ from: Math.min(was.from + dt, was.to), to: was.to }) ?? span;
    else if (press.mode === 'right' && was) span = inRange({ from: was.from, to: Math.max(was.to + dt, was.from) }) ?? span;
    paint();
  });

  window.addEventListener('pointerup', (ev     ) => {
    fingers.delete(ev.pointerId ?? 0);
    if (pinch) {
      if (fingers.size < 2) { pinch = null; settle(); }
      return;
    }
    if (!press) return;
    const moved = press.moved;
    press = null;
    if (svg) svg.style.cursor = 'crosshair';
    // A press that never moved is a click, and a click picks nothing — except the moment it lands on.
    if (moved || moment) settle();
  });

  /// The axis under the lines: labels at a step that leaves each its room, each one a period that can be picked.
  const drawAxis = () => {
    axis.innerHTML = '';
    const range = t1() - t0();
    const long = range > 366 * DAY;
    const step = TICK_STEPS.find(s => range / s <= width() / (long ? LABEL_PX * 1.5 : LABEL_PX)) ?? TICK_STEPS[TICK_STEPS.length - 1];
    let t = step >= DAY ? snapped(t0(), DAY) : snapped(t0(), HOUR);
    while (t < t0()) t += Math.min(step, DAY);
    // A step of days counts from a midnight; a step of hours from the start of an hour.
    if (step < DAY) while ((t - snapped(t, DAY)) % step !== 0 && t < t1()) t += 15 * 60_000;
    for (; t <= t1(); t += step) {
      const pct = ((t - t0()) / range) * 100;
      if (pct < 2 || pct > 98) continue;
      const d = new Date(t);
      const midnight = d.getHours() === 0 && d.getMinutes() === 0;
      const label = el('button', {
        class: 'trend-timeline-tick' + (midnight ? ' major' : ''),
        text: midnight || step >= DAY
          ? d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(long ? { year: 'numeric' } : {}) })
          : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
      label.style.left = `${pct}%`;
      // A date is its day; a time is the stretch up to the next label.
      const length = midnight || step >= DAY ? DAY : step;
      label.title = `Show ${lengthText(length)} from ${d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
      const from = t;
      label.onclick = () => {
        if (moment) { span = { from, to: from }; settle(); return; }
        const s = bounded({ from, to: from + length }); if (s) { span = s; settle(); }
      };
      axis.appendChild(label);
      if (midnight && svg) svg.appendChild(svgTag('line', {
        class: 'trend-timeline-gridline', x1: xOf(t), x2: xOf(t), y1: 0, y2: HEIGHT, 'vector-effect': 'non-scaling-stroke',
      }));
    }
  };

  /// A window of `size`, starting on an hour or midnight: about the current window's middle, or ending at the newest.
  const sized = (size        )              => {
    if (size >= t1() - t0()) return null;
    const middle = span ? (span.from + span.to) / 2 : t1() - size / 2;
    const from = Math.min(Math.max(snapped(middle - size / 2, size), t0()), t1() - size);
    return { from, to: from + size };
  };

  const drawTools = () => {
    tools.innerHTML = '';
    if (moment) return drawMomentTools();
    earlier = btn('◀');
    earlier.title = 'Move the window back by its own length';
    earlier.onclick = () => { if (span) { span = shifted(span, -(span.to - span.from)); settle(); } };
    later = btn('▶');
    later.title = 'Move the window forward by its own length';
    later.onclick = () => { if (span) { span = shifted(span, span.to - span.from); settle(); } };
    const zoomIn = btn('+');
    zoomIn.title = 'Zoom in: half the length, about the middle';
    zoomIn.onclick = () => {
      const base = span ?? { from: t0(), to: t1() };
      span = zoomed(base, (base.from + base.to) / 2, 0.5);
      settle();
    };
    zoomOut = btn('−');
    zoomOut.title = 'Zoom out: twice the length, about the middle. At the whole range, loads the next longer range.';
    zoomOut.onclick = () => {
      if (span) { span = zoomed(span, (span.from + span.to) / 2, 2); settle(); }
      else widen?.go();
    };
    tools.append(zoomIn, zoomOut, earlier, later);
    SIZES.filter(([size]) => size < t1() - t0()).forEach(([size, text]) => {
      const b = btn(text);
      b.title = `Show ${lengthText(size)}` + (size >= DAY ? ', from midnight' : ', from the start of an hour');
      b.onclick = () => { const s = sized(size); if (s) { span = s; settle(); } };
      tools.appendChild(b);
    });
    if (widen?.zoomTo) {
      toRange = btn('Zoom to selection');
      toRange.title = 'Make the picked window the time range, so the timeline and the dashboard both cover just that stretch.';
      toRange.onclick = () => { if (span) widen.zoomTo (span); };
      tools.appendChild(toRange);
    }
    whole = btn('Show the whole range');
    whole.onclick = () => { span = null; settle(); };
    tools.appendChild(whole);
  };

  /// A moment steps from one reading to the next.
  const drawMomentTools = () => {
    const stepTo = (dir        ) => {
      if (!span || !data) return;
      const at = span.from;
      const pts = data.points.filter(p => p != null);
      const t = dir < 0 ? [...pts].reverse().find(p => p < at - 1) : pts.find(p => p > at + 1);
      if (t != null) { span = { from: t, to: t }; settle(); }
    };
    earlier = btn('◀');
    earlier.title = 'The reading before';
    earlier.onclick = () => stepTo(-1);
    later = btn('▶');
    later.title = 'The reading after';
    later.onclick = () => stepTo(1);
    tools.append(earlier, later);
    zoomOut = whole = toRange = null;
  };

  const draw = (d              ) => {
    data = d;
    // A window from before is kept as far as it still falls inside the range, however narrow it is.
    if (span) span = moment
      ? { from: Math.min(t1(), Math.max(t0(), span.from)), to: Math.min(t1(), Math.max(t0(), span.from)) }
      : bounded(span);
    if (svg) svg.remove();
    axis.remove();
    svg = svgTag('svg', {
      class: 'trend-timeline-svg', width: width(), height: HEIGHT, viewBox: `0 0 ${width()} ${HEIGHT}`,
      preserveAspectRatio: 'none',
    });
    svg.style.cursor = 'crosshair';
    const known = d.lines.flatMap(l => l.values).filter((v)              => v != null && Number.isFinite(v));
    const lo = known.length ? Math.min(0, ...known) : 0;
    const hi = known.length ? Math.max(0, ...known) : 1;
    const y = (v        ) => HEIGHT - 4 - ((v - lo) / (hi - lo || 1)) * (HEIGHT - 8);
    d.lines.forEach(line => {
      // A missing reading breaks the line rather than being drawn as a zero.
      let run           = [];
      const flush = () => {
        if (run.length > 1) svg.appendChild(svgTag('polyline', {
          class: 'trend-timeline-line', points: run.join(' '), fill: 'none', stroke: line.color,
          'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke',
        }));
        run = [];
      };
      line.values.forEach((v, i) => {
        if (v == null || !Number.isFinite(v) || d.points[i] == null) { flush(); return; }
        run.push(`${xOf(d.points[i]).toFixed(1)},${y(v).toFixed(1)}`);
      });
      flush();
    });
    box.appendChild(svg);
    box.appendChild(axis);
    drawAxis();
    shadeL = svgTag('rect', { class: 'trend-timeline-shade', y: 0, height: HEIGHT });
    shadeR = svgTag('rect', { class: 'trend-timeline-shade', y: 0, height: HEIGHT });
    frame = svgTag('rect', { class: 'trend-timeline-window', y: 1, height: HEIGHT - 2 });
    edgeL = svgTag('rect', { class: 'trend-timeline-edge', y: 0, height: HEIGHT });
    edgeR = svgTag('rect', { class: 'trend-timeline-edge', y: 0, height: HEIGHT });
    gripL = svgTag('rect', { class: 'trend-timeline-grip', y: (HEIGHT - GRIP_H) / 2, height: GRIP_H, rx: 3 });
    gripR = svgTag('rect', { class: 'trend-timeline-grip', y: (HEIGHT - GRIP_H) / 2, height: GRIP_H, rx: 3 });
    svg.append(shadeL, shadeR, frame, edgeL, edgeR, gripL, gripR);
    wire(svg);
    drawTools();
    paint();
  };

  return {
    el: box,
    draw,
    span: () => span,
    clear: () => { span = null; paint(); },
    /// Place the window (or the moment) without reporting it as picked.
    set: (s             ) => { span = s; paint(); },
  };
}

// ── sections/trends-shared.ts ───────────────────────────────────
// Shared by Trends and Node Trends.

/// day -> Daily.
const PERIOD_WORD                         = { day: 'Daily', week: 'Weekly', month: 'Monthly', year: 'Yearly' };

/// A window: query, name, metric and approximate length.

const RANGES          = [
  { value: 'today=1', text: 'today so far', wants: 'power', seconds: 86_400 },
  { value: 'today=1&back=1', text: 'yesterday', wants: 'power', seconds: 86_400 },
  { value: 'minutes=60', text: 'last hour', wants: 'power', seconds: 3_600 },
  { value: 'minutes=180', text: 'last 3 hours', wants: 'power', seconds: 10_800 },
  { value: 'minutes=360', text: 'last 6 hours', wants: 'power', seconds: 21_600 },
  { value: 'minutes=720', text: 'last 12 hours', wants: 'power', seconds: 43_200 },
  { value: 'minutes=1440', text: 'last 24 hours', wants: 'power', seconds: 86_400 },
  { value: 'days=7', text: 'last 7 days', wants: 'energy', seconds: 7 * 86_400 },
  { value: 'days=14', text: 'last 14 days', wants: 'energy', seconds: 14 * 86_400 },
  { value: 'days=30', text: 'last 30 days', wants: 'energy', seconds: 30 * 86_400 },
  { value: 'days=90', text: 'last 90 days', wants: 'energy', seconds: 90 * 86_400 },
  { value: 'days=365', text: 'last 12 months', wants: 'energy', seconds: 365 * 86_400 },
  { value: 'days=1826', text: 'last 5 years', wants: 'energy', seconds: 1826 * 86_400 },
];

/// Recent windows.
const RECENT                     = [['minutes=60', 'Last hour'], ['minutes=360', 'Last 6 hours'], ['minutes=1440', 'Last 24 hours']];

/// Auto picks the step to fit the chart.
const INTERVALS                     = [
  ['auto', 'auto'], ['60', '1 min'], ['300', '5 min'], ['900', '15 min'], ['1800', '30 min'],
  ['3600', '1 hour'], ['10800', '3 hours'], ['21600', '6 hours'], ['43200', '12 hours'], ['day', 'per day'], ['week', 'per week'],
  ['month', 'per month'], ['year', 'per year'],
];

/// The steps a fitted interval snaps to.
const NICE_STEPS = [60, 300, 900, 1800, 3600, 10_800, 21_600, 43_200, 86_400];

/// The narrowest a sampled bar is drawn.
const MIN_BAR_PX = 6;

const LABELS                         = {
  realpower: 'power', apparentpower: 'apparent power', current: 'current', voltage: 'voltage',
  frequency: 'frequency', energy: 'energy', cost: 'cost', powerfactor: 'power factor', soc: 'state of charge',
  percent: 'percent', temperature: 'temperature', current_l1: 'current, leg 1', current_l2: 'current, leg 2',
};
const RATES = ['W', 'VA', 'A', 'V', 'Hz'];
/// A reading, not a running total.
const isRate = (m        ) => (m.epoch ? m.epoch === 'instant' : RATES.includes(m.units));

/// The smallest step that fits `seconds` into `points` samples.
function stepToFit(seconds        , points        ) {
  const raw = seconds / Math.max(1, points);
  return NICE_STEPS.find(s => s >= raw) ?? NICE_STEPS[NICE_STEPS.length - 1];
}

/// 3600 -> "1 hour".
function durationText(seconds        ) {
  const named = INTERVALS.find(([v]) => Number(v) === seconds);
  if (named) return named[1];
  return seconds >= 3600 ? `${Math.round(seconds / 3600)} hours` : `${Math.round(seconds / 60)} min`;
}

/// The return lanes: battery charge and grid export.
const isReturn = (s     ) => String(s.node || '').endsWith('#in');

/// Return lanes are negative.
const signed = (s     )                    =>
  isReturn(s) ? s.values.map((v     ) => (v == null ? null : -Math.abs(v))) : s.values;

function trendsPage(nav     , sections     , spec            ) {
  const link = navLink(nav, spec.label, spec.icon);
  const sec = el('div', { class: 'section trends-page' }); sections.appendChild(sec);
  sec.appendChild(el('h2', { text: spec.label }));
  // What was charted, set from the response.
  const desc = el('div', { class: 'desc' });
  sec.appendChild(desc);

  const bar = el('div', { class: 'ld-toolbar trend-bar' });
  const refresh = btn('Refresh');
  const instSel = instanceSelector(() => load());
  const status = el('span', { class: 'ld-count' });
  const charts = el('div', { class: 'trend-charts' });
  let body      = null;
  // The loaded range and the selected part. `body` is the one shown.
  let whole      = null;
  let picked              = null;
  const strip = spec.timeline
    ? timelineStrip(span => { picked = span; if (span) loadPicked(); else { body = whole; draw(); } }, {
      // Zooming out past the header's window would leave it.
      can: () => !fromHeader && (!!spanOfRange(rangeSel.value) || !!wider()),
      go: () => { const r = wider(); if (r) useRange(r); },
      zoomTo: (s) => useRange(customRange(s)),
    })
    : null;
  const unpick = () => { picked = null; strip?.clear(); };

  // Windows up to now. Past days are picked in the header.
  const rangeSel = el('select', { title: 'How far back to chart.' })                     ;
  RANGES.filter(r => !r.value.includes('back=')).forEach(r => rangeSel.appendChild(el('option', { value: r.value, text: r.text })));
  rangeSel.value = 'days=30';
  // Hidden while the header shows the past.
  const rangeLab = el('label', { class: 'ld-inst' }, 'Show ', rangeSel);
  // Windows the period buttons add, which RANGES does not list.
  const added = new Map               ();
  const rangeOf = ()        => RANGES.find(r => r.value === rangeSel.value) || added.get(rangeSel.value)
    || { value: rangeSel.value, text: rangeSel.value, wants: 'power', seconds: 86_400 };
  /// Whole days a custom range covers, 0 for any other range.
  const customDays = () => { const sp = spanOfRange(rangeSel.value); return sp ? Math.ceil((sp.to - sp.from) / 86_400_000) : 0; };
  const multiDay = () => rangeSel.value.startsWith('days=') || customDays() >= 2;
  /// The two ends of a zoomed range, or null.
  const spanOfRange = (value        )              => {
    const m = /^from=([^&]+)&to=([^&]+)$/.exec(value);
    if (!m) return null;
    const from = Date.parse(decodeURIComponent(m[1])), to = Date.parse(decodeURIComponent(m[2]));
    return Number.isFinite(from) && Number.isFinite(to) && to > from ? { from, to } : null;
  };
  /// A zoomed range, listed in the dropdown.
  const customRange = (s      )        => {
    const value = `from=${encodeURIComponent(new Date(s.from).toISOString())}&to=${encodeURIComponent(new Date(s.to).toISOString())}`;
    const at = (t        ) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const range        = { value, text: `${at(s.from)} → ${at(s.to)}`, wants: rate() ? 'power' : 'energy', seconds: Math.round((s.to - s.from) / 1000) };
    if (!added.has(value)) { added.set(value, range); rangeSel.appendChild(el('option', { value, text: range.text })); }
    return range;
  };
  // Only the zoomed-to range being shown stays listed.
  const useRange = (r       ) => {
    rangeSel.value = r.value;
    Array.from(rangeSel.children).forEach((o     ) => {
      if (o.value !== r.value && spanOfRange(o.value)) { added.delete(o.value); o.remove(); }
    });
    rangeSel.onchange ({}       );
  };
  // The next longer range; a zoomed range doubles about its middle.
  const wider = ()                    => {
    const custom = spanOfRange(rangeSel.value);
    if (!custom) return RANGES.find(r => /^(minutes|days)=/.test(r.value) && r.seconds > rangeOf().seconds);
    const w = 2 * (custom.to - custom.from);
    const longest = RANGES[RANGES.length - 1];
    if (w >= longest.seconds * 1000) return longest;
    const to = Math.min(Date.now(), (custom.from + custom.to) / 2 + w / 2);
    return customRange({ from: to - w, to });
  };

  const intervalSel = el('select', { title: 'Sample spacing. Auto fits the chart width.' })                     ;
  INTERVALS.forEach(([v, t]) => intervalSel.appendChild(el('option', { value: v, text: t })));
  intervalSel.value = 'auto';
  const daily = (choice        ) => ['day', 'week', 'month', 'year'].includes(choice);
  /// The period days are summed by, or ''. Single days cover up to a year.
  const per = () => {
    const choice = intervalSel.value, days = rangeOf().seconds / 86_400;
    if (daily(choice) && choice !== 'day') return choice;
    if (choice === 'day') return days > 366 ? 'week' : '';
    return days > 732 ? 'month' : days > 120 ? 'week' : '';
  };
  // Daily and longer steps need several days.
  const syncIntervals = () => {
    Array.from(intervalSel.children).filter((o     ) => daily(o.value)).forEach((o     ) => { o.disabled = !multiDay(); });
    if (!multiDay() && daily(intervalSel.value)) intervalSel.value = 'auto';
  };
  intervalSel.onchange = () => load();

  const fitTo = () => charts.clientWidth || 1200;
  const maxPoints = () => Math.max(24, Math.floor((fitTo() - 64) / MIN_BAR_PX));
  // The chosen step and the step used; null is per day.
  const plan = ()                                                => {
    const choice = intervalSel.value;
    if (daily(choice) || (choice === 'auto' && rangeSel.value.startsWith('days='))) return { asked: null, used: null };
    const fit = stepToFit(rangeOf().seconds, maxPoints());
    if (choice === 'auto') return { asked: null, used: fit };
    const asked = Number(choice);
    return { asked, used: Math.max(asked, fit) };
  };

  let METRICS           = [
    { metric: 'realpower', units: 'W', epoch: 'instant' },
    { metric: 'energy', units: 'kWh', epoch: 'lifetime' },
  ];
  const metricSel = el('select', { title: 'Measurement to chart.' })                     ;
  let metricChosen = false;
  const unitsOf = (m        ) => (chartable().find(x => x.metric === m) || { units: '' }).units;
  const epochOf = (m        ) => (chartable().find(x => x.metric === m) || {}).epoch || '';
  const rate = () => { const m = chartable().find(x => x.metric === metricSel.value); return !!m && isRate(m); };
  /// Whether values of several nodes can be summed.
  const adds = () => !extreme() && chartable().find(m => m.metric === metricSel.value)?.additive !== false;
  const powerMetric = () => measured().find(m => m.units === 'W') || measured().find(isRate);
  const stat = statSelect(() => {
    // Energy is a total; other statistics use power.
    const power = powerMetric();
    if (!rate() && stat.sel.value !== 'total' && power) { metricSel.value = power.metric; metricChosen = true; }
    syncStack(); load();
  });
  const totalOpt = el('option', { value: 'total', text: 'total' });
  stat.sel.insertBefore(totalOpt, stat.sel.firstChild);
  const statLab = el('label', { class: 'ld-inst' }, 'use ', stat.sel);
  let hasStats = true;
  /// Energy and cost are always totals.
  const statNow = () => (rate() && hasStats && stat.sel.value !== 'total' ? stat.sel.value : 'last');
  const extreme = () => isExtreme(statNow());
  const syncStat = () => {
    const power = powerMetric();
    statLab.hidden = !hasStats || !power;
    totalOpt.hidden = totalOpt.disabled = rate();
    const of = rate() || !power ? '' : ` ${LABELS[power.metric] || power.metric}`;
    Array.from(stat.sel.children).forEach((o     ) => { if (o !== totalOpt) o.textContent = statName(o.value) + of; });
    if (!rate()) stat.sel.value = 'total';
    else if (stat.sel.value === 'total') stat.sel.value = 'last';
  };
  const statQuery = () => (statNow() === 'last' ? '' : `&stat=${statNow()}`) + (spec.range && rate() ? '&range=1' : '');
  /// Record what the response supports. True when a new request is needed.
  const readStats = (b     ) => {
    if (rate() && b?.stats === false && !b.ok) { hasStats = false; syncStat(); return true; }
    if (b?.ok && rate()) { hasStats = b.stats !== false; syncStat(); }
    return false;
  };
  const metricName = () => (statNow() === 'last' ? '' : `${statName(statNow())} `) + (LABELS[metricSel.value] || metricSel.value);
  const cost = () => metricSel.value === 'cost';
  // Power and energy only.
  const measured = () => METRICS.filter(m => m.metric !== 'cost' && (m.epoch || '') !== 'period');
  const energyFor = (_range        ) => measured().find(m => !isRate(m));
  // Cost needs a price.
  const chartable = ()           => {
    const energy = energyFor(''), price = energyPrice();
    return energy && price ? [...measured(), { metric: 'cost', units: currency(), epoch: energy.epoch }] : measured();
  };
  // Cost is requested as energy.
  const asked = (perDay = false) => {
    const metric = cost() ? (energyFor('')?.metric || 'energy') : metricSel.value;
    return perDay && epochOf(metric) === 'lifetime' ? `${metric}_d` : metric;
  };
  const priced = (b     ) => {
    tempSeries(b);
    const price = energyPrice(); if (cost() && b?.ok && price) toCost(b, price); };
  const impliedMetric = () => {
    const found = rangeOf().wants === 'power' ? chartable().find(isRate) : energyFor(rangeSel.value);
    return (found || chartable()[0]).metric;
  };
  const fillMetrics = () => {
    metricSel.innerHTML = '';
    chartable().forEach(m => metricSel.appendChild(el('option', { value: m.metric, text: (LABELS[m.metric] || m.metric) + (m.units ? ` (${m.units === '°C' ? tempUnit() : m.units})` : '') })));
    if (!metricChosen) metricSel.value = impliedMetric();
  };
  metricSel.onchange = () => { metricChosen = true; load(); };

  const chartSel = el('select', { title: 'Draw the series as bars, lines or filled areas.' })                     ;
  [['bar', 'bars'], ['line', 'lines'], ['area', 'areas']].forEach(([v, t]) => chartSel.appendChild(el('option', { value: v, text: t })));
  // Both dashboards open as stacked areas.
  chartSel.value = 'area';
  const stackBox = el('input')                    ;
  stackBox.type = 'checkbox';
  stackBox.checked = true;
  stackBox.title = 'Stack the series.';
  const logBox = el('input')                    ;
  logBox.type = 'checkbox';
  logBox.title = 'Use a logarithmic scale.';
  // Lines and log scales are never stacked.
  const syncStack = () => { stackBox.disabled = chartSel.value === 'line' || logBox.checked || !adds(); };
  logBox.onchange = () => { syncStack(); draw(); };
  chartSel.onchange = () => { syncStack(); draw(); };
  stackBox.onchange = () => draw();

  // The header's time sets the window.
  let fromHeader = false;
  // Options for the header's window, removed when live.
  const headerOpts = new Set        ();
  const headerOption = (value        , text        ) => {
    if (Array.from(rangeSel.children).some((o     ) => o.value === value)) return;
    rangeSel.appendChild(el('option', { value, text }));
    headerOpts.add(value);
  };
  followRange(sec, r => {
    const span = rangeSpan(r);
    rangeLab.hidden = !!span;
    if (!span) {
      if (!fromHeader) return;
      fromHeader = false;
      Array.from(rangeSel.children).forEach((o     ) => { if (headerOpts.has(o.value)) { added.delete(o.value); o.remove(); } });
      headerOpts.clear();
      rangeSel.value = 'days=30';
      rangeSel.onchange ({}       );
      return;
    }
    fromHeader = true;
    const { day, days } = span;
    const today = new Date().toLocaleDateString('en-CA');
    const yesterday = periodWindow('yesterday').day;
    const end = encodeURIComponent(new Date(`${day}T23:59:59`).toISOString());
    let range        ;
    let text        ;
    if (days < 2) {
      range = day === today ? 'today=1' : day === yesterday ? 'today=1&back=1' : '';
      if (!range) {
        useRange(customRange({ from: new Date(`${day}T00:00:00`).getTime(), to: new Date(`${day}T23:59:59`).getTime() }));
        return;
      }
      text = range === 'today=1' ? '' : 'yesterday';
    } else {
      range = day === today ? `days=${days}` : `days=${days}&at=${end}`;
      text = day === today ? `last ${days} days` : `${days} days to ${day}`;
    }
    if (text && !RANGES.some(x => x.value === range) && !added.has(range))
      added.set(range, { value: range, text, wants: 'energy', seconds: days * 86_400 });
    if (text) headerOption(range, text);
    rangeSel.value = range;
    unpick();
    syncIntervals();
    if (days >= 2) { const energy = energyFor(range); if (energy) { metricSel.value = energy.metric; metricChosen = true; } }
    else if (!metricChosen) metricSel.value = impliedMetric();
    load();
  });
  rangeSel.onchange = () => {
    unpick(); syncIntervals(); if (!metricChosen) metricSel.value = impliedMetric(); load(); };

  // Counter readings to per-bar differences. A fall is a reset, unless it recovers or is under 10%.
  const toDeltas = (b     ) => {
    let resets = 0;
    (b.series || []).forEach((s     ) => {
      const raw = s.values                     ;
      s.reset = raw.map(() => false);
      // Highest later reading before the next gap.
      const ahead           = raw.map(() => -Infinity);
      for (let i = raw.length - 2; i >= 0; i--)
        ahead[i] = raw[i + 1] == null ? -Infinity : Math.max(raw[i + 1] , ahead[i + 1]);
      let mark                = null;
      s.values = raw.map((v, i) => {
        if (v == null) return null;
        if (i === 0 || raw[i - 1] == null || mark == null) { mark = v; return null; }
        if (v >= mark) { const d = v - mark; mark = v; return d; }
        if (v >= mark * 0.9) { if (ahead[i] < mark) mark = v; return 0; }
        // A single low reading is not a reset.
        if ((raw[i + 1] ?? -Infinity) >= mark) return 0;
        s.reset[i] = true;
        resets++;
        mark = v;
        return v;
      });
    });
    b.deltas = true;
    b.resets = resets;
  };

  const perDay = () => !!body?.days;
  const period = ()         => body?.per || 'day';
  const summable = () => (perDay() || !!body?.deltas) && !rate();
  const running = () => !rangeSel.value.includes('back=') && !rangeSel.value.includes('at=');
  const leadHeight = () => Math.max(240, Math.min(Math.round((window.innerHeight || 900) * 0.34), 420));

  // Days use the server's period key; samples use local time.
  const days = ()           => {
    if (body?.days) return body.days;
    const at           = body?.at || [];
    const long = at.length > 1 && new Date(at[at.length - 1]).getTime() - new Date(at[0]).getTime() > 36 * 3_600_000;
    return at.map(iso => long
      ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
      : new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  };

  // Where a sampled window fell, in the reader's own clock.
  const windowNote = (at                      ) => {
    if (perDay() || !at?.length) return '';
    const from = new Date(at[0]), to = new Date(at[at.length - 1]);
    const clock = (d      ) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return ` · ${from.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${clock(from)} → ${clock(to)}`;
  };

  const describe = () => {
    if (perDay()) { desc.textContent = `${PERIOD_WORD[period()]} ${rate() ? (statNow() === 'last' ? 'latest ' : '') + metricName() : `${metricName()} totals`}.`; return; }
    const every = body?.stepSeconds ? `every ${durationText(body.stepSeconds)}` : 'sampled';
    desc.textContent = `${metricName().charAt(0).toUpperCase()}${metricName().slice(1)}${body?.deltas ? ' change' : ''}, ${every}.`;
  };

  const section = (title        , note        , made                            , legend        ) => {
    const box = el('div', { style: { margin: '18px 0 4px' } });
    box.appendChild(el('h3', { text: title, style: { margin: '4px 0', fontSize: '15px' } }));
    if (note) box.appendChild(el('div', { class: 'desc', text: note }));
    const scroll = el('div', { style: { overflowX: 'auto', paddingBottom: '4px' } });
    scroll.appendChild(made.svg);
    box.appendChild(scroll);
    if (legend.length) {
      const row = el('div', { class: 'ld-toolbar', style: { flexWrap: 'wrap', gap: '10px' } });
      legend.forEach(l => row.appendChild(el('span', { class: 'desc', style: { margin: '0' } },
        el('span', { class: 'trend-swatch', style: { background: l.color } }), l.label)));
      box.appendChild(row);
    }
    charts.appendChild(box);
    // Open at the newest bars while filling, else at the start.
    if (running()) scroll.scrollLeft = scroll.scrollWidth;
    return made.gaps;
  };

  const statusLine = (gaps        ) => {
    // A picked stretch is fitted by its own length, not the range's.
    const p = picked ? { asked: null, used: null } : plan();
    const widened = p.asked != null && p.used != null && p.used > p.asked
      ? ` · interval widened from ${durationText(p.asked)} to ${durationText(p.used)} to fit the chart` : '';
    const capped = body?.requestedStepSeconds && body?.stepSeconds > body.requestedStepSeconds
      ? ` · sampled every ${durationText(body.stepSeconds)}, the finest this window allows` : '';
    return `${days().length} ${perDay() ? `${period()}(s)` : 'sample(s)'} from ${body.source}`
      + windowNote(body.at)
      + (gaps ? ` · ${gaps} with no reading` : '')
      + (body.resets ? ` · ${body.resets} counted from a counter reset` : '')
      + (body.partial ? ` · ${body.partial} still in progress` : '')
      + widened + capped;
  };

  const showRange = (value        ) => {
    const clean = value.replace(/&step=\d+/g, '');
    // The header's window while it shows the past.
    if (fromHeader || !Array.from(rangeSel.children).some((o     ) => o.value === clean)) return;
    rangeSel.value = clean;
    unpick();
    syncIntervals();
    if (!metricChosen) metricSel.value = impliedMetric();
  };

  /// Times of the loaded values. A day's total is at the end of its day.
  const placed = (b     )                                            => {
    const ends = ((b?.at || [])            ).map(iso => new Date(iso).getTime());
    if (!ends.length) return null;
    if (b.from) {
      const starts = (b.from            ).map(iso => new Date(iso).getTime());
      return { points: ends.map((t, i) => (t + starts[i]) / 2), bounds: { from: starts[0], to: ends[ends.length - 1] } };
    }
    if (b.days) return { points: ends.map(t => t - 43_200_000), bounds: { from: ends[0] - 86_400_000, to: ends[ends.length - 1] } };
    return ends.length > 1 ? { points: ends, bounds: { from: ends[0], to: ends[ends.length - 1] } } : null;
  };

  const drawStrip = () => {
    if (!strip) return;
    const where = whole?.ok ? placed(whole) : null;
    strip.el.hidden = !where;
    if (where) strip.draw({ lines: spec.timeline (page, whole), points: where.points, bounds: where.bounds, width: fitTo() });
  };

  const draw = () => { hideCard(); charts.innerHTML = ''; describe(); summarise(); spec.render(page); drawStrip(); };

  /// The selected part, sampled to fill the chart.
  const loadPicked = async () => {
    const span = picked;
    if (!span) return;
    status.textContent = 'loading…';
    const seconds = Math.max(60, (span.to - span.from) / 1000);
    const fit = stepToFit(seconds, maxPoints());
    const choice = intervalSel.value;
    const step = choice === 'auto' || daily(choice) ? fit : Math.max(Number(choice), fit);
    const query = `from=${encodeURIComponent(new Date(span.from).toISOString())}`
      + `&to=${encodeURIComponent(new Date(span.to).toISOString())}`
      + `&step=${step}&metric=${encodeURIComponent(asked())}` + statQuery();
    let r     ;
    try { r = await api(withInstance('/api/flow/series?' + query, instSel)); }
    catch (e     ) { r = { body: { ok: false, message: 'Could not reach the bridge: ' + (e?.message || 'the request failed') } }; }
    // Superseded by a newer pick.
    if (picked !== span) return;
    const b = r.body;
    if (readStats(b)) { loadPicked(); return; }
    const epoch = epochOf(metricSel.value);
    if (b?.ok && (epoch === 'lifetime' || epoch === 'period')) toDeltas(b);
    priced(b);
    body = b?.ok ? b : whole;
    draw();
    if (!b?.ok) status.textContent = b?.message || 'Could not load that stretch of time.';
  };

  function summarise() {
    const pick = (s                   ) => s.selectedOptions?.[0]?.text || s.value;
    opts.textContent = `${pick(rangeSel)} · ${pick(metricSel)} ${bar.classList.contains('opts-open') ? '▴' : '▾'}`;
    opts.title = 'Chart options';
  }
  const load = async ()                => {
    syncStat(); syncStack();
    status.textContent = 'loading…';
    const p = plan();
    const counterEpoch = epochOf(metricSel.value);
    // Per day over a custom range: the days ending on its last one.
    const span = spanOfRange(rangeSel.value);
    const range = p.used == null && span ? `days=${customDays()}&at=${encodeURIComponent(new Date(span.to).toISOString())}` : rangeSel.value;
    const query = range + (p.used != null ? `&step=${p.used}` : per() ? `&per=${per()}` : '') + '&metric=' + encodeURIComponent(asked(p.used == null)) + statQuery();
    let r     ;
    try { r = await api(withInstance('/api/flow/series?' + query, instSel)); }
    catch (e     ) { r = { body: { ok: false, message: 'Could not reach the bridge: ' + (e?.message || 'the request failed') } }; }
    if (readStats(r.body)) return load();
    body = r.body;
    if (body?.ok && !body.days && (counterEpoch === 'lifetime' || counterEpoch === 'period')) toDeltas(body);
    priced(body);
    if (!body?.ok) {
      whole = null;
      draw();
      status.textContent = '';
      charts.appendChild(el('div', { class: 'desc', style: { color: 'var(--bad)' }, text: body?.message || 'Could not load the series.' }));
      return;
    }
    whole = body;
    spec.loaded?.(page);
    if (picked) { await loadPicked(); return; }
    draw();
  };

  const page             = {
    sec, charts, status, body: () => body, load, draw, days, perDay, period, summable, rate, metricName, cost, extreme, adds,
    addsAsEnergy: () => rate() && !perDay() && !extreme() && body?.units === 'W' && Number(body?.stepSeconds) > 0,
    stacked: () => stackBox.checked && chartSel.value !== 'line' && !logBox.checked && adds(),
    log: () => logBox.checked,
    kind: () => chartSel.value                           , fitTo, leadHeight, section, statusLine, showRange,
  };

  // Phones put the options behind one button.
  const opts = btn('');
  opts.classList.add('trend-opts');
  opts.onclick = () => { bar.classList.toggle('opts-open'); summarise(); };
  refresh.classList.add('trend-refresh');
  bar.append(opts, refresh,
    rangeLab,
    el('label', { class: 'ld-inst' }, 'every ', intervalSel),
    el('label', { class: 'ld-inst' }, 'of ', metricSel),
    statLab,
    el('label', { class: 'ld-inst' }, 'as ', chartSel),
    ...(spec.stackable ? [el('label', { class: 'ld-inst' }, stackBox, ' stacked')] : []),
    el('label', { class: 'ld-inst' }, logBox, ' log scale'),
    ...(spec.controls?.(page) || []),
    instSel.wrap, status);
  sec.appendChild(bar);
  if (strip) sec.appendChild(strip.el);
  (spec.above?.(page) || []).forEach(x => sec.appendChild(x));
  sec.appendChild(charts);
  (spec.below?.(page) || []).forEach(x => sec.appendChild(x));
  fillMetrics();
  syncIntervals();
  syncStack();

  refresh.onclick = () => load();
  let metricsAsked = false;
  const loadMetrics = async () => {
    if (metricsAsked) return;
    metricsAsked = true;
    try {
      const r      = await api('/api/flow/metrics');
      if (r?.body?.ok && r.body.metrics?.length) { METRICS = r.body.metrics; fillMetrics(); }
    } catch { /* the page still works with the metrics it was seeded with */ }
  };

  link.onclick = () => { activate(link, sec); loadMetrics(); if (!spec.activated?.(page) && !body) load(); };
  // Apply a click from another page when shown.
  window.addEventListener('rpdu:activate', () => { if (sec.classList.contains('active')) spec.activated?.(page); });
  return { link, sec, page };
}

// ── sections/trends.ts ──────────────────────────────────────────

/// Amps at different voltages are not additive.
const apart = (p            ) => !p.adds() || p.body()?.units === 'A';
const ROLE_COLOR                         = { grid: KIND_COLOR.grid, solar: KIND_COLOR.solar, battery: KIND_COLOR.battery, home: KIND_COLOR.load };

const SPARE = ['var(--series-1)', 'var(--series-3)', 'var(--series-5)', 'var(--series-6)', 'var(--series-7)', 'var(--series-2)'];

/// One line per grid, solar, battery and home node.
function byNode(all       )         {
  const used = new Set        ();
  let spare = 0;
  return all.filter((s     ) => ROLE_COLOR[s.balance]).map((s     ) => {
    let color = ROLE_COLOR[s.balance];
    if (used.has(color)) color = SPARE[spare++ % SPARE.length];
    used.add(color);
    return { label: s.label || s.node, color, values: signed(s) };
  });
}

function addTrendsSection(nav     , sections     ) {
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
      const all        = whole?.series || [];
      const n = all[0]?.values?.length || 0;
      const lines         = [];
      ([['grid', 'Grid', KIND_COLOR.grid], ['solar', 'Solar', KIND_COLOR.solar], ['home', 'Home', KIND_COLOR.load]]         ).forEach(([role, label, color]) => {
        const list = all.filter((s     ) => s.balance === role && !isReturn(s));
        if (list.length) lines.push({ label, color, values: Array.from({ length: n }, (_, d) => sumKnown(list.map((s     ) => signed(s)[d]))) });
      });
      return lines;
    },
    render: (p) => {
      const body = p.body();
      summaryBox.innerHTML = '';
      if (!body?.ok) return;

      const days = p.days();
      const units = body.units ?? 'kWh';
      const partial                = body.partial || null;
      const all        = body.series || [];
      const sumOf = (list       ) => days.map((_, d) => sumKnown(list.map((s     ) => signed(s)[d])));
      const ofKind = (role        , want                      ) =>
        all.filter((s     ) => s.balance === role && (!want || want(s)));
      const byKind = (role        ) => {
        const members = ofKind(role);
        return members.length ? sumOf(members) : null;
      };
      let drawn = 0;

      // Values that are not additive are drawn per node.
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
      const step = Number(body.stepSeconds) || 0;
      const each = p.summable() ? 1 : p.addsAsEnergy() ? step / 3_600_000 : 0;
      if (each) {
        const total = (role        , back         ) => each * Math.abs(sumKnown(sumOf(ofKind(role, (s     ) => isReturn(s) === back))) || 0);
        const pies = ([
          ['Sources', [['Solar', KIND_COLOR.solar, total('solar', false)], ['Battery out', KIND_COLOR.battery, total('battery', false)],
            ['Grid import', KIND_COLOR.grid, total('grid', false)]]],
          ['Uses', [['Home', KIND_COLOR.load, total('home', false)], ['Battery in', '#2f8f52', total('battery', true)],
            ['Grid export', '#6fb0e0', total('grid', true)]]],
        ]                                          )
          .map(([title, slices]) => ({ title, slices: slices.filter(([, , v]) => v > 0).map(([label, color, value]) => ({ label, color, value })) }))
          .filter(x => x.slices.length > 1);
        if (pies.length) p.charts.appendChild(el('div', { class: 'trend-pies' }, ...pies.map(x =>
          el('div', { class: 'trend-pie' }, el('h3', { text: x.title }), pieChart({ slices: x.slices, units: p.summable() ? units : 'kWh' })))));
      }

      // --- Grid ------------------------------------------------------------------------------------
      const gridSupply = ofKind('grid', (s     ) => !isReturn(s));
      const gridReturn = ofKind('grid', (s     ) => isReturn(s));
      const gridIn = byKind('grid');
      if (gridSupply.length) {
        const exports_ = gridReturn.length ? sumOf(gridReturn) : null;
        const gridLines         = [{ label: 'Import', color: KIND_COLOR.grid, values: sumOf(gridSupply) }];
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
        const homeOn = (d        ) => homeEnergy({
          ...(solar ? { solar: solar[d] } : {}),
          ...(batt ? { battery: batt[d] } : {}),
          ...(gridIn ? { grid: gridIn[d] } : {}),
          ...(load ? { load: load[d] } : {}),
        });
        const back = gridReturn.length ? sumOf(gridReturn) : null;
        const ns = days.map((_, d) => imported?.[d] != null && back?.[d] != null
          ? netSelfProducedPct(homeOn(d), imported[d]  + back[d] ) : null);
        const ss = days.map((_, d) => gridIn && imported ? selfSufficiencyPct(homeOn(d), imported[d]) : null);
        const shareLines         = [];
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

      // --- Energy sources ----------------------------------------------------------------------
      const supplyLines         = [];
      ([['solar', 'Solar'], ['battery', 'Battery out'], ['grid', 'Grid import']]                      )
        .forEach(([k, label]) => {
          const v = sumOf(ofKind(k, (s     ) => !isReturn(s)));
          if (v.some(x => x != null)) supplyLines.push({ label, color: KIND_COLOR[k], values: v });
        });
      ([['battery', 'Battery in', '#2f8f52'], ['grid', 'Grid export', '#6fb0e0']]                              )
        .forEach(([k, label, colour]) => {
          const list = ofKind(k, (s     ) => isReturn(s));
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

      // --- Table -------------------------------------------------------------------------------
      tableBox.innerHTML = '';
      const positive = (list       ) => sumOf(list).map(v => (v == null ? null : Math.abs(v)));
      const resetOn = (list       ) => days.map((_, d) => list.some((x     ) => x.reset?.[d]));
      const resets                            = {
        Solar: resetOn(ofKind('solar')),
        'Battery charged': resetOn(ofKind('battery', (x     ) => isReturn(x))),
        'Battery discharged': resetOn(ofKind('battery', (x     ) => !isReturn(x))),
        'Grid used': resetOn(ofKind('grid', (x     ) => !isReturn(x))),
        'Grid exported': resetOn(ofKind('grid', (x     ) => isReturn(x))),
      };
      resets['Net grid'] = days.map((_, d) => resets['Grid used'][d] || resets['Grid exported'][d]);
      resets.Load = days.map((_, d) => Object.entries(resets).some(([k, on]) => k !== 'Load' && on[d]));
      const gridBack = ofKind('grid', (x     ) => isReturn(x));
      const used = sumOf(ofKind('grid', (x     ) => !isReturn(x))), sent = positive(gridBack);
      const netGrid = days.map((_, d) => used[d] == null ? null
        : !gridBack.length ? used[d]
          : sent[d] == null ? null : used[d]  - sent[d] );
      const columns                                       = [
        ['Load', null], ['Solar', byKind('solar')],
        ['Battery charged', positive(ofKind('battery', (x     ) => isReturn(x)))],
        ['Battery discharged', sumOf(ofKind('battery', (x     ) => !isReturn(x)))],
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
      const shown = columns.filter(([, v]) => v && v.some(x => x != null))                                 ;
      if (p.summable() && shown.length) {
        const col = (name        ) => shown.find(([label]) => label === name)?.[1] || null;
        const fig = (v               ) => v == null ? '—' : formatMeasure(Math.round(v * (p.cost() ? 100 : 10)) / (p.cost() ? 100 : 10), units);
        const share = (of                          , by                          , f                                            ) => {
          if (!of || !by) return null;
          const both = days.map((_, d) => d).filter(d => of[d] != null && by[d] != null);
          return both.length ? f(both.reduce((a, d) => a + of[d] , 0), both.reduce((a, d) => a + by[d] , 0)) : null;
        };
        const tile = (label        , value        , sub        , cls        , title        ) =>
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
        const num = (v               ) => (v == null ? '—' : Math.round(v * scale) / scale === 0 ? '0' : (Math.round(v * scale) / scale).toLocaleString('en-US'));
        const table = el('table', { class: 'trend-table' });
        const why                         = {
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
          const known = values.filter((v)              => v != null);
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

      const gaps = days.filter((_, d) => !all.some((s     ) => s.values[d] != null)).length;
      p.status.textContent = p.statusLine(gaps);
    },
  });
  return { link, sec };
}

// ── sections/node-trends.ts ─────────────────────────────────────
// Node Trends.

/// Nodes drawn in their own colour
const OWN_COLOURS = 7;
/// The categorical order, defined in styles.css for each theme.
const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)',
  'var(--series-5)', 'var(--series-6)', 'var(--series-7)', 'var(--series-8)'];
const OTHER_COLOUR = 'var(--faint)';
/// Ranked rows before the rest fold into one.
const RANKED = 10;

function addNodeTrendsSection(nav     , sections     ) {
  const off = new Set        ();
  const sort = { col: 1, desc: true };
  let filter = '';
  let overlayId = '';
  let pending                                                                         = null;
  let page            ;
  let colours = new Map                ();

  const tagRow = el('div', { class: 'nt-chips' });
  const search = el('input', { class: 'trend-search' })                    ;
  search.type = 'search';
  search.placeholder = 'Filter nodes';
  search.title = 'Show only the nodes whose name, ID or tags contain this text.';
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
  const outside = (e     ) => { if (!nodesBar.contains(e.target)) setOpen(false); };
  const setOpen = (on         ) => {
    if (on === !pop.hidden) return;
    pop.hidden = !on;
    faceBtn.setAttribute('aria-expanded', String(on));
    if (on) document.addEventListener('pointerdown', outside, true);
    else document.removeEventListener('pointerdown', outside, true);
  };
  faceBtn.onclick = () => setOpen(pop.hidden);
  pop.onkeydown = (e     ) => { if (e.key === 'Escape') { e.preventDefault(); setOpen(false); faceBtn.focus?.(); } };
  const table = el('div');
  const overlaySel = el('select', { title: 'Draw one more series as a line over the chart, on the same axis.' })                     ;

  const all = ()        => page.body()?.series || [];
  const shown = () => all().filter((s     ) => !off.has(s.node));
  /// The selected nodes no other selected node already counts.
  const topTier = (list       ) => {
    const ids = new Set(list.map((s     ) => s.node));
    return list.filter((s     ) => !(s.counted || []).some((h        ) => ids.has(h)));
  };
  const holderOf = (s     ) => {
    const h = (s.counted || []).find((id        ) => !off.has(id));
    return h ? all().find((x     ) => x.node === h) : null;
  };
  const matches = (s     ) => !filter
    || [s.label, s.node, ...(s.tags || [])].some(t => String(t || '').toLowerCase().includes(filter));

  const kindOf = (s     )         => s.kind || 'node';
  const KINDS_KEY = 'rpdu-node-trends-kinds';
  /// Default kinds, first present wins.
  const DEFAULT_KINDS = ['breaker', 'load', 'outlet', 'panel', 'pdu'];

  const resetSelection = (useSaved = true) => {
    off.clear();
    const kinds = new Set(all().map(kindOf));
    let saved           = [];
    if (useSaved) {
      try { saved = JSON.parse(localStorage.getItem(KINDS_KEY) || '[]').filter((k        ) => kinds.has(k)); }
      catch { saved = []; }
    }
    const one = DEFAULT_KINDS.find(k => kinds.has(k));
    const preferred = ['solar', 'battery', 'grid', 'load'].filter(k => kinds.has(k));
    const pick = saved.length ? saved : one ? [one] : preferred.length >= 2 ? preferred : [];
    if (pick.length) all().forEach((s     ) => { if (!pick.includes(kindOf(s))) off.add(s.node); });
  };

  const saveKinds = () => {
    const kinds = [...new Set(all().map(kindOf))];
    const on = kinds.filter(k => all().filter((s     ) => kindOf(s) === k).every((s     ) => !off.has(s.node)));
    try { localStorage.setItem(KINDS_KEY, JSON.stringify(on)); } catch { /* private mode: this session only */ }
  };

  const KIND_ORDER = ['grid', 'solar', 'battery', 'inverter', 'panel', 'breaker', 'pdu', 'outlet', 'load', 'node', 'unmeasured'];
  const kindName = (k        ) => k === 'pdu' ? 'PDU' : k === 'outlet' ? 'Outlet' : k === 'unmeasured' ? 'Unmeasured'
    : kindMeta(k)[0] === k ? kindMeta(k)[1] : k;

  const kindsOnPage = () => [...new Set(all().map(kindOf))]
    .sort((a, b) => ((KIND_ORDER.indexOf(a) + 1 || 99) - (KIND_ORDER.indexOf(b) + 1 || 99)) || a.localeCompare(b));

  const drawKinds = () => {
    kindRow.innerHTML = '';
    const kinds = kindsOnPage();
    kindBlock.hidden = kinds.length < 2;
    if (kinds.length < 2) return;
    kinds.forEach(kind => {
      const members = all().filter((s     ) => kindOf(s) === kind);
      const allOn = members.every((s     ) => !off.has(s.node));
      const chip = btn(`${allOn ? '● ' : '○ '}${kindName(kind)} (${members.length})`);
      if (allOn) chip.classList.add('chip-on');
      chip.title = `${allOn ? 'Take' : 'Add'} the ${members.length} ${kindName(kind).toLowerCase()} node(s) ${allOn ? 'off' : 'to'} the chart.`;
      chip.onclick = () => {
        members.forEach((s     ) => allOn ? off.add(s.node) : off.delete(s.node));
        saveKinds();
        page.draw();
      };
      kindRow.appendChild(chip);
    });
  };

  const weight = (s     ) => (s.values                     ).reduce((a        , v) => a + Math.abs(v ?? 0), 0);

  const assignColours = (selected       ) => {
    const own = selected.length > OWN_COLOURS + 1
      ? [...selected].sort((a, b) => weight(b) - weight(a)).slice(0, OWN_COLOURS)
      : selected;
    const taken = new Set        ();
    colours = new Map();
    [...own].sort((a, b) => all().indexOf(a) - all().indexOf(b)).forEach((s     ) => {
      let slot = all().indexOf(s) % SERIES.length;
      while (taken.has(slot)) slot = (slot + 1) % SERIES.length;
      taken.add(slot);
      colours.set(s.node, SERIES[slot]);
    });
    return { own, rest: selected.filter((s     ) => !colours.has(s.node)) };
  };

  const drawTags = () => {
    tagRow.innerHTML = '';
    const tags = new Set        ();
    all().forEach((s     ) => (s.tags || []).forEach((t        ) => tags.add(t)));
    tagBlock.hidden = !tags.size;
    if (!tags.size) return;
    [...tags].sort().forEach(tag => {
      const members = all().filter((s     ) => (s.tags || []).includes(tag));
      const allOn = members.every((s     ) => !off.has(s.node));
      const chip = btn((allOn ? '● ' : '○ ') + tag);
      if (allOn) chip.classList.add('chip-on');
      chip.title = `${allOn ? 'Take' : 'Add'} the ${members.length} node(s) tagged "${tag}" ${allOn ? 'off' : 'to'} the chart. Tags combine, as kinds do.`;
      chip.onclick = () => {
        members.forEach((s     ) => allOn ? off.add(s.node) : off.delete(s.node));
        page.draw();
      };
      tagRow.appendChild(chip);
    });
  };

  const drawPicker = () => {
    picker.innerHTML = '';
    const visible = all().filter(matches);
    all().forEach((s     , i        ) => {
      if (!matches(s)) return;
      const on = !off.has(s.node);
      const chip = btn((on ? '● ' : '○ ') + (s.label || s.node), 'nt-node');
      chip.title = (on ? 'On the chart — click to take it off' : 'Off the chart — click to add it')
        + ((s.tags || []).length ? `\ntags: ${(s.tags || []).join(', ')}` : '');
      if (on) {
        chip.classList.add('chip-on');
        const holder = holderOf(s);
        if (holder) chip.title += `\ncounted in ${holder.label || holder.node}`;
        else if (colours.has(s.node)) chip.style.borderColor = colours.get(s.node) ;
        else chip.title += '\ndrawn as part of Other';
      }
      chip.onclick = () => { if (on) off.add(s.node); else off.delete(s.node); page.draw(); };
      picker.appendChild(chip);
    });
    if (filter && !visible.length) picker.appendChild(el('span', { class: 'desc', style: { margin: '0' }, text: `no node matches "${filter}"` }));
    const allBtn = btn('All');
    allBtn.title = filter ? 'Chart every node matching the filter.' : 'Chart every node.';
    allBtn.onclick = () => { visible.forEach((s     ) => off.delete(s.node)); page.draw(); };
    const none = btn('None');
    none.title = 'Take every node off the chart, then add kinds, tags or nodes back.';
    none.onclick = () => { all().forEach((s     ) => off.add(s.node)); page.draw(); };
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
    const kinds = kindsOnPage().filter(k => charted.some((s     ) => kindOf(s) === k));
    const whole = kinds.every(k => all().filter((s     ) => kindOf(s) === k).every((s     ) => !off.has(s.node)));
    if (whole && kinds.length <= 2) return `${kinds.map(kindName).join(' + ')} · ${count}`;
    return count;
  };
  search.oninput = () => { filter = search.value.trim().toLowerCase(); drawPicker(); };

  const fillOverlay = () => {
    overlaySel.innerHTML = '';
    overlaySel.appendChild(el('option', { value: '', text: 'nothing' }));
    all().forEach((s     ) => overlaySel.appendChild(el('option', { value: s.node, text: s.label || s.node })));
    if (!all().some((s     ) => s.node === overlayId)) overlayId = '';
    overlaySel.value = overlayId;
  };
  overlaySel.onchange = () => { overlayId = overlaySel.value; page.draw(); };

  const byNodeTitle = (p            ) => p.perDay()
    ? `${PERIOD_WORD[p.period()]} ${p.metricName()} by node`
    : `${p.metricName().charAt(0).toUpperCase()}${p.metricName().slice(1)} by node`;

  const moment = (iso        ) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  const drawTable = (p            , series       , days          , units        , partial               ) => {
    const step = Number(p.body().stepSeconds) || 0;
    const inUnits = units ? ` (${units})` : '';
    const rows = series.map((s     ) => {
      const vals = s.values
        .map((v     , d        ) => [v, days[d]]                           )
        .filter(([v]     ) => v != null);
      const sum = vals.reduce((a        , [v]     ) => a + v, 0);
      const best = vals.reduce((a     , b     ) => (b[0] > (a?.[0] ?? -Infinity) ? b : a), null       );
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
    const whole = rows.some((r     ) => r.latest != null);
    const figure = (head        , of                           , sub                     ) => ({ head: `${head}${inUnits}`, num: true,
      text: (r     ) => of(r) == null ? '—' : formatAmount(of(r) ), sub, sort: (r     ) => of(r) ?? -Infinity });

    const cols           = [
      { head: 'Node', num: false, text: r => r.label, sort: r => r.label.toLowerCase() },
      { head: p.summable() ? `Total${inUnits}` : `Peak${inUnits}`, num: true,
        text: r => r.headline == null ? '—' : formatAmount(r.headline),
        sort: r => r.headline ?? -Infinity,
        sub: whole ? r => r.peakAt : undefined,
        title: !p.summable() ? 'The highest reading in the window. These are not added up: a sum of them would be a quantity of nothing.'
          : 'Summed over the days that reported' + (partial ? `, including ${partial} as far as it has got.` : '.') },
      ...(whole ? [figure('Low', r => r.low, r => r.lowAt), figure('Average', r => r.mean), figure('p90', r => r.p90), figure('Latest', r => r.latest)] : []),
      ...(units === 'W' && rows.some((r     ) => r.kwh != null) ? [{ head: 'Energy (kWh, est.)', num: true,
        text: (r     ) => r.kwh == null ? '—' : formatAmount(r.kwh, 3),
        sort: (r     ) => r.kwh ?? -Infinity,
        title: whole ? 'The average over the time that has readings.' : `Each sample held for its ${step}s step and added up. An estimate covering only the samples that exist.` }] : []),
      ...(whole ? [] : [{ head: `Mean per ${perDay ? p.period() : 'sample'}${inUnits}`, num: true,
        text: (r     ) => r.mean == null ? '—' : formatAmount(r.mean), sort: (r     ) => r.mean ?? -Infinity,
        title: !perDay || !partial ? undefined
          : `Over the days that reported. ${partial} is one of them and is only part-way through, so the mean reads low until it ends.` }]),
      { head: `${!perDay ? 'Samples' : { day: 'Days', week: 'Weeks', month: 'Months', year: 'Years' }[p.period()]} with data`, num: true,
        text: r => `${r.covered} of ${days.length}`, sort: r => r.covered,
        cls: rows.every((r     ) => r.covered === days.length) ? 'col-full' : '' },
      p.summable() ? { head: `Peak${inUnits}`, num: true,
        text: r => r.peakValue == null ? '—' : formatAmount(r.peakValue),
        sub: r => r.peakAt ? r.peakAt + (r.peakAt === partial ? ' · so far' : '') : '',
        sort: r => r.peakValue ?? -Infinity,
        title: perDay ? `The highest ${p.period()} in the window, and which it was.` : 'The highest reading in the window, and when it was.' }
        : { head: 'Peak at', num: false, text: r => r.peakAt || '—', sort: r => r.peakAt },
    ].filter(c => !whole || c.head !== 'Peak at')            ;

    if (sort.col >= cols.length) sort.col = 0;
    const key = cols[sort.col].sort;
    rows.sort((a     , b     ) => {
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
    rows.forEach((r     ) => {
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

  const drawInsights = (p            , series       , days          , units        , partial               ) => {
    const body = p.body();
    const step = Number(body.stepSeconds) || 0;
    const width = p.fitTo();
    const color = (s     ) => colours.get(s.node) || OTHER_COLOUR;
    const readings = (s     ) => (s.values                     )
      .map((v, d) => [v, d]                           ).filter(([v]) => v != null)                      ;
    const own = topTier(series).filter((s     ) => !isReturn(s));
    const estimated = p.addsAsEnergy();
    const amount = (s     ) => {
      const sum = readings(s).reduce((a, [v]) => a + v, 0);
      return p.summable() ? sum : estimated ? (sum * step) / 3_600_000 : null;
    };

    const ranked = own.map((s     ) => ({ s, value: amount(s) })).filter(x => x.value != null && x.value > 0)
      .sort((a, b) => (b.value          ) - (a.value          ));
    if (ranked.length >= 2) {
      p.section('Total energy by node',
        `Each selected node's total energy over the window${estimated ? ', estimated from its power readings' : ''}, and its share of the selected nodes' total.`,
        rankChart({ items: ranked.map(x => ({ label: x.s.label || x.s.node, value: x.value          , color: color(x.s) })),
          units: estimated ? 'kWh' : units, share: true, fitTo: width, fold: RANKED }), []);
    }

    const at           = body.at || [];
    if (!p.perDay() && !p.extreme() && at.length && new Set(at.map(iso => new Date(iso).getHours())).size >= 2) {
      const hourOf = at.map(iso => new Date(iso).getHours());
      const perHour = body.deltas && step > 0 ? 3600 / step : 1;
      const lines         = (ranked.length ? ranked.map(x => x.s) : own).slice(0, 5).map((s     ) => ({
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
      const floor = series.filter((s     ) => !isReturn(s)).map((s     ) => {
        const v = readings(s).map(([x]) => x).sort((a, b) => a - b);
        if (v.length < 12) return null;
        const value = v[Math.floor(v.length * 0.05)];
        return value > 0 ? { label: s.label || s.node, value, color: color(s), note: `${v.length} samples` } : null;
      }).filter(Boolean)                                                                   ;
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
      const selected = topTier((whole?.series || []).filter((s     ) => !off.has(s.node)));
      const lines         = selected.filter((s     ) => colours.has(s.node))
        .map((s     ) => ({ label: s.label || s.node, color: colours.get(s.node) , values: signed(s) }));
      const rest = selected.filter((s     ) => !colours.has(s.node));
      if (rest.length && p.adds()) {
        const n = rest[0].values.length;
        lines.push({ label: 'Other', color: OTHER_COLOUR, values: Array.from({ length: n }, (_, d) => sumKnown(rest.map((s     ) => signed(s)[d]))) });
      }
      return lines;
    },
    above: () => [nodesBar],
    below: () => [table],
    loaded: () => {
      if (pending) {
        off.clear();
        const wanted = new Set(pending.nodes.flatMap(id => [id, id + '#in']));
        all().forEach((s     ) => { if (!wanted.has(s.node)) off.add(s.node); });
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
      const partial                = body.partial || null;
      const over = overlayId ? all().find((s     ) => s.node === overlayId) : null;
      const overlay                   = over
        ? { label: over.label || over.node, color: 'var(--accent)', values: signed(over) } : undefined;

      if (!series.length) {
        const box = el('div', { style: { margin: '18px 0 4px' } });
        box.appendChild(el('h3', { text: byNodeTitle(p), style: { margin: '4px 0', fontSize: '15px' } }));
        box.appendChild(el('div', { class: 'desc', text: 'No nodes selected — pick one above, or press Reset. The whole-system charts are on the Trends page.' }));
        p.charts.appendChild(box);
        p.status.textContent = p.statusLine(0);
        return;
      }

      const lines         = fold.own.map((s     ) => ({ label: s.label || s.node, color: colours.get(s.node) , values: signed(s) }));
      if (fold.rest.length && p.adds())
        lines.push({ label: `Other (${fold.rest.length} nodes)`, color: OTHER_COLOUR,
          values: days.map((_, d) => sumKnown(fold.rest.map((s     ) => signed(s)[d]))) });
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

// ── sections/circuit-finder.ts ──────────────────────────────────
// Circuit Finder (#471, #494): find a load's circuit by switching the load, not the breaker. Switch it, tap;
// switch it back, tap. The server records every channel the whole time, so a tap is only a timestamp — there
// is nothing to wait for — and each state is every reading taken while it was held.
// Built for a phone held in one hand at the panel: one big button, one list, no tables.

/// Circuits: the breakers. A panel, the grid and an inverter step with the load as well, being upstream of
/// it; a PDU outlet or a metered appliance is what is plugged in, not the circuit it is on. All of them are
/// one tick away under "Show every channel".
const CIRCUIT_KINDS = ['breaker'];

const clock = (ms        ) => {
  const s = Math.floor(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function addCircuitFinderSection(nav     , sections     ) {
  const link = navLink(nav, 'Circuit Finder', '🔌');
  const sec = el('div', { class: 'section' });
  sections.appendChild(sec);
  sec.appendChild(el('h2', { text: 'Circuit Finder' }));
  sec.appendChild(el('div', { class: 'desc' },
    'Switch the load, tap. Switch it back, tap. Every channel is recorded the whole time; the one that rises '
    + 'and falls with the load is its circuit. Hold each state for a couple of readings.'));

  const instSel = instanceSelector(() => { session.reset(); });
  const session = circuitSession({
    url: () => withInstance('/api/circuit-finder/samples', instSel),
    alive: () => sec.classList.contains('active'),
    onChange: () => render(),
  });

  // The main control, and under it what the state now open has collected.
  const tap = el('button', { class: 'cf-tap', type: 'button' })                     ;
  const held = el('div', { class: 'cf-held' });
  const strip = el('div', { class: 'cf-strip' });
  const undo = btn('Undo tap');
  const startOver = btn('Start over');
  sec.appendChild(el('div', { class: 'cf-actions' }, tap, held, strip, el('div', { class: 'cf-minor' }, undo, startOver)));
  const verdict = el('div', { class: 'cf-verdict' });
  sec.appendChild(verdict);
  const list = el('div', { class: 'cf-list' });
  sec.appendChild(list);

  // Settings nobody needs to reach mid-session, below the results.
  const draw = el('input', { type: 'number', min: '0', step: '10', placeholder: 'e.g. 1500' })                    ;
  draw.style.maxWidth = '9em';
  draw.title = 'Roughly what the load draws, if you know it. Leave blank for an unknown load.';
  draw.onchange = () => render();
  const everything = el('input', { type: 'checkbox' })                    ;
  everything.title = 'Also offer PDU outlets, loads, panels, the grid and other nodes — not only breakers.';
  everything.onchange = () => render();
  const rate = el('div', { class: 'desc cf-rate' });
  sec.appendChild(el('div', { class: 'cf-settings' },
    el('label', { class: 'ld-inst' }, 'Load draws about ', draw, ' W'),
    el('label', { class: 'ld-inst' }, everything, ' Show every channel, not just breakers'),
    instSel.wrap, rate));

  tap.onclick = () => { session.tap(); render(); };
  undo.onclick = () => session.undo();
  startOver.onclick = () => session.reset();

  const offered = (id        ) => everything.checked || CIRCUIT_KINDS.includes(session.kinds[id] || 'node');
  const wattsWanted = () => { const v = Number(draw.value); return Number.isFinite(v) && v > 0 ? v : null; };

  const render = () => {
    const poll = session.pollSeconds;
    const now = session.current();
    // Each tap names the state the load is already in, so the button asks for the next one.
    const next = now?.on ? 'OFF' : 'ON';
    tap.textContent = now ? `Switched it ${next}? Tap` : 'Switch the load OFF, then tap';
    tap.title = 'Switch the load first, then tap. Nothing to wait for: the channels are recorded the whole time.';
    undo.hidden = !session.taps;
    startOver.hidden = !session.taps;
    rate.textContent = `The PDU reports every ${poll} s, so a state needs about ${poll * 2} s for two readings.`;

    // What the open state has so far, in place of a countdown.
    if (now) {
      const enough = now.readings >= 2;
      held.className = 'cf-held' + (enough ? ' is-ready' : '');
      held.textContent = `Load ${now.on ? 'ON' : 'OFF'} · held ${clock(now.heldMs)} · ${now.readings} reading${now.readings === 1 ? '' : 's'}`
        + (enough ? '' : ' — hold a little longer');
    } else { held.className = 'cf-held'; held.textContent = ''; }
    strip.innerHTML = '';
    session.perState().forEach((s, i) => {
      const chip = el('span', { class: 'cf-state' + (s.on ? ' is-on' : '') + (s.readings < 2 ? ' is-thin' : '') + (i === session.taps - 1 ? ' is-open' : ''),
        text: `${s.on ? 'ON' : 'OFF'} ${s.readings}` });
      chip.title = `${s.on ? 'On' : 'Off'}: ${s.readings} reading${s.readings === 1 ? '' : 's'}${s.readings < 2 ? ' — too few to judge' : ''}`;
      strip.appendChild(chip);
    });

    const found = analyse(session.levels(), { watts: wattsWanted(), labels: session.labels, offered });
    verdict.className = 'cf-verdict' + (found.done ? ' is-found' : '');
    verdict.textContent = session.failed ? `Readings unavailable: ${session.failed}`
      : session.taps ? found.verdict : 'Switch the load OFF, then tap to start.';

    list.innerHTML = '';
    const lv = session.levels();
    const open = lv.length >= 2 ? lv[lv.length - 1] : null, prev = lv.length >= 2 ? lv[lv.length - 2] : null;
    const w = (x        ) => `${x >= 0 ? '+' : '−'}${Math.abs(Math.round(x)).toLocaleString('en-US')} W`;
    found.candidates.slice(0, 8).forEach(c => {
      const hit = found.found.some(f => f.node === c.node);
      // Since the last tap, as it comes in: this is where a channel that is moving shows first.
      const now = open && prev && open.mean[c.node] != null && prev.mean[c.node] != null ? open.mean[c.node] - prev.mean[c.node] : null;
      const meta = [w(c.step), c.noise != null ? `${Math.round(c.clarity)}× noise` : null, `followed ${c.matched} of ${found.toggles}`]
        .filter(Boolean).join(' · ');
      // The point of finding a circuit is usually to name it, so each row opens that node's editor.
      const row = el('button', { class: 'cf-row' + (hit ? (found.done ? ' is-found' : ' is-lead') : ''), type: 'button' },
        el('span', { class: 'cf-name', text: c.label }),
        el('span', { class: 'cf-meta', text: meta }),
        now != null ? el('span', { class: 'cf-now', text: `now ${w(now)}`, title: 'Change since the last tap, so far' }) : '',
        spark(c.node),
        el('span', { class: 'cf-edit', text: 'Edit ›' }));
      row.dataset.node = c.node;
      row.title = `Open ${c.label} in the node editor, to name it or set what feeds it.`;
      row.onclick = () => {
        editNodeOnNextOpen(c.node);
        (Array.from(document.querySelectorAll('nav a'))         ).find(a => a.dataset.label === 'Nodes')?.click();
      };
      list.appendChild(row);
    });
  };

  /// One channel over the session: its readings as a line, the ON states shaded, a tick at every tap. A
  /// channel that moves with the load reads as steps lined up with the shading, whatever the numbers say.
  const spark = (node        ) => {
    const s = session.series(node);
    const W = 300, H = 34, span = Math.max(1, s.to - s.from);
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'cf-spark' })       ;
    const x = (t        ) => Math.round(((t - s.from) / span) * W * 10) / 10;
    s.taps.forEach((t, i) => {
      const end = i + 1 < s.taps.length ? s.taps[i + 1].t : s.to;
      if (t.on) svg.appendChild(svgEl('rect', { x: x(t.t), y: 0, width: Math.max(0, x(end) - x(t.t)), height: H, class: 'cf-spark-on' }));
      svg.appendChild(svgEl('line', { x1: x(t.t), x2: x(t.t), y1: 0, y2: H, class: 'cf-spark-tap' }));
    });
    if (s.points.length > 1) {
      const vs = s.points.map(p => p.v);
      const lo = Math.min(...vs), hi = Math.max(...vs), pad = Math.max(1, (hi - lo) * 0.12);
      const y = (v        ) => Math.round((H - 2 - ((v - lo + pad) / (hi - lo + 2 * pad)) * (H - 4)) * 10) / 10;
      // Held level between readings: a reading stands until the next one.
      let d = `M${x(s.points[0].t)},${y(s.points[0].v)}`;
      for (let i = 1; i < s.points.length; i++) d += ` H${x(s.points[i].t)} V${y(s.points[i].v)}`;
      d += ` H${W}`;
      svg.appendChild(svgEl('path', { d, class: 'cf-spark-line' }));
    }
    return svg;
  };

  // The readings run from the moment the page is open, so the first state already has some.
  link.onclick = () => { activate(link, sec); session.start(); render(); };
  // The held time ticks between fetches.
  setInterval(() => { if (sec.classList.contains('active') && session.taps) render(); }, 1000);
  render();
  return { link, sec };
}

// ── sections/panel-schedule.ts ──────────────────────────────────

/// A breaker as the API reports it, with its chain and power resolved.

/// What a finding is about, in the words the page uses.
const CHECK_TITLES                         = {
  'channel-shared': 'One channel, two breakers',
  'channel-unmapped': 'A channel nobody mapped',
  'unused-live': 'An unused breaker drawing power',
  'half-clamped': 'Half a double-pole breaker',
  'over-rating': 'Over the breaker\u2019s rating',
  'channel-is-a-tier': 'Measured by a breaker, not a channel',
  'panel-multi-fed': 'A panel fed from two places',
  'circuit-multi-fed': 'A circuit fed from two places',
};

/// Why a breaker's power is not shown.
const GAPS                         = {
  noclamp: 'Nothing is measuring this breaker yet — pick the node its circuit is on. A double-pole needs both legs, unless one CT measures the whole circuit.',
  nochannel: 'Its clamp is not plugged into a monitor channel yet.',
  noreading: 'Its channel has no current reading.',
};

const PANEL_CIRCUIT_KINDS = ['breaker', 'outlet', 'load', 'node', 'panel'];
const PANEL_STRIP_POINTS = 300;
const PANEL_STRIP_COLOURS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)'];

function addPanelScheduleSection(nav     , sections     ) {
  const link = navLink(nav, 'Breaker Panels', '🗂');
  link.dataset.was = 'panel-schedule';
  link.dataset.section = 'EnergyFlow.Panels,EnergyFlow.Clamps,EnergyFlow.Links';
  const sec = el('div', { class: 'section ps' });
  sections.appendChild(sec);
  sec.appendChild(el('h2', { text: 'Breaker Panels' }));
  sec.appendChild(el('div', { class: 'desc ps-intro' },
    'Each panel as its own directory: the slots laid out as they are in the panel, odd down the left and even '
    + 'down the right, with what each breaker feeds and the power of the node measuring it. A breaker with '
    + 'nothing mapped to it reads no data rather than zero. Tap a breaker to edit it, or an empty slot to fill it in.'));

  const panelSel = el('select', { title: 'Which panel to show.' })                     ;
  const refresh = btn('Refresh');
  const addPanel = btn('Add panel');
  const importBtn = btn('Import…');
  const traceStart = btn('Trace…');
  traceStart.title = 'Identify an unknown breaker: take a baseline, switch it off, and see which channel went dark.';
  const printBtn = btn('Print…');
  printBtn.title = 'Print this directory for the inside of the panel door.';
  const exportBtn = btn('Export…');
  exportBtn.title = 'Save this directory as a PDF for the panel door, or as text the Import reads back.';
  importBtn.title = 'Import breakers from a list you already have. You see a preview first.';
  const unitSel = el('select', { class: 'ps-unit' })                     ;
  [['W', 'watts'], ['A', 'amps']].forEach(([v, t]) => unitSel.appendChild(el('option', { value: v, text: t })));
  unitSel.title = 'Show what each breaker is drawing in watts, or in amps against its rating.';
  unitSel.onchange = () => render();
  const status = el('span', { class: 'ld-count' });
  sec.appendChild(el('div', { class: 'ld-toolbar ps-toolbar', style: { flexWrap: 'wrap', gap: '8px' } },
    el('div', { class: 'ps-pick' }, el('label', { class: 'ld-inst' }, 'Panel ', panelSel), el('label', { class: 'ld-inst' }, 'Show ', unitSel)),
    el('div', { class: 'ps-actions' }, refresh, addPanel, importBtn, traceStart, printBtn, exportBtn), status));
  [addPanel, importBtn, traceStart].forEach(b => b.classList.add('edit-only'));
  const strip = timelineStrip(span => { if (span) { at = span.from; load(); } }, undefined, { moment: true });
  strip.el.hidden = true;
  sec.appendChild(strip.el);
  let at                = null;
  let range                                                      = null;
  const atQuery = () => at == null ? '' : `?at=${encodeURIComponent(new Date(at).toISOString())}`;

  const nameIn = el('input', { type: 'text', placeholder: 'Main Panel' })                    ;
  const slotsIn = el('input', { type: 'number', min: '2', max: '200', step: '2', class: 'ps-slots' })                    ;
  slotsIn.title = 'How many breaker positions the panel has, counting both columns. A 42-space panel has 42.';
  const nodeSel = el('select', { class: 'ps-panel-node' })                     ;
  nodeSel.title = 'The node that measures the power coming into this panel.';
  const feeders = el('span', { class: 'ps-feeders' });
  const feedAdd = el('select', { class: 'ps-feed-add' })                     ;
  feedAdd.title = 'Add a node that feeds this panel.';
  const settings = el('div', { class: 'ld-toolbar', style: { flexWrap: 'wrap', gap: '8px' } },
    el('label', { class: 'ld-inst' }, 'Name ', nameIn),
    el('label', { class: 'ld-inst' }, 'Slots ', slotsIn),
    el('label', { class: 'ld-inst' }, 'This panel is ', nodeSel),
    el('label', { class: 'ld-inst' }, 'Fed by ', feeders, feedAdd));
  const panelExt = el('div', { class: 'ps-ext' });
  const settingsBox = el('details', { class: 'ps-settings' }, el('summary', { text: 'Panel settings' }), settings, panelExt);
  settingsBox.open = !(window.matchMedia?.('(max-width: 560px)').matches);
  const incoming = el('div', { class: 'desc ps-incoming' });
  sec.appendChild(incoming);

  const checks = el('div', { class: 'ps-checks' });
  sec.appendChild(checks);

  const grid = el('div', { class: 'ps-grid' });
  sec.appendChild(el('div', { class: 'ps-panel' }, el('div', { class: 'ps-bus' }), grid));
  sec.appendChild(settingsBox);

  traceStart.onclick = () => {
    const p = shown();
    if (!p) { toast('Add a panel first.', false); return; }
    trace(p, null);
  };
  printBtn.onclick = () => {
    const p = shown();
    if (!p) { toast('Add a panel first.', false); return; }
    const url = URL.createObjectURL(new Blob([directoryPdf(p, slotsOf(p))], { type: 'application/pdf' }));
    const frame      = el('iframe', { class: 'ps-print-frame', title: 'Panel directory' });
    frame.onload = () => {
      try { frame.contentWindow.focus(); frame.contentWindow.print(); }
      catch { window.open(url, '_blank'); }
      setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 60000);
    };
    frame.src = url;
    document.body.appendChild(frame);
  };

  let panels          = [];
  let findings            = [];
  let nodes                                                = [];

  const flowIn = () => ensure(state.data, 'EnergyFlow', {});
  const placementsIn = ()        => state.data?.Plugins?.locations?.Placements || [];
  const panelsIn = ()        => ensure(flowIn(), 'Panels', []);
  const clampsIn = ()        => ensure(flowIn(), 'Clamps', []);
  const linksIn = ()        => ensure(flowIn(), 'Links', []);
  const shown = () => panels.find(p => p.id === panelSel.value) || panels[0];
  const labelOf = (id        ) => nodes.find(n => n.id === id)?.label || id;
  /// What feeds a node today, according to the flow links.
  const parentsOf = (node        ) => linksIn().filter((l     ) => l.To === node).map((l     ) => String(l.From));
  /// The config entry behind the drawn panel.
  const configPanel = (id        ) => panelsIn().find((p     ) => p.Id === id);

  /// Every node, and the leg channels that feed a breaker instead of being one.
  const channelsOf = (flow     )        => [...(flow.nodes || []), ...(flow.legs || [])];

  const load = async () => {
    status.textContent = 'loading…';
    let r     ;
    const holding = { EnergyFlow: { Panels: panelsIn(), Clamps: clampsIn() } };
    try {
      r = panelsIn().length
        ? await api('/api/panels/resolve' + atQuery(), { method: 'POST', body: JSON.stringify(holding) })
        : await api('/api/panels' + atQuery());
    }
    catch (e     ) { r = { body: { ok: false, message: e?.message || 'the request failed' } }; }
    if (!r.body?.ok) { status.textContent = r.body?.message || 'Could not read the panels.'; panels = []; render(); return; }
    panels = r.body.panels || [];
    findings = r.body.findings || [];
    const keep = panelSel.value;
    panelSel.innerHTML = '';
    panels.forEach(p => panelSel.appendChild(el('option', { value: p.id, text: p.name || p.id })));
    if (panels.some(p => p.id === keep)) panelSel.value = keep;
    status.textContent = '';
    try {
      const f      = await api('/api/flow');
      if (f?.body?.ok) nodes = channelsOf(f.body)
        .filter((n     ) => n.id && !String(n.id).includes('#'))
        .map((n     ) => ({ id: n.id, label: n.label || n.id, kind: n.kind || 'node' }));
    } catch { /* the page still draws without the picker's choices */ }
    render();
  };
  panelSel.onchange = () => render();

  addPanel.onclick = () => {
    const id = (prompt('An ID for the panel, e.g. main_panel') || '').trim();
    if (!id) return;
    panelsIn().push({ Id: id, Name: id, Slots: 42, Breakers: [] });
    refreshDirty();
    toast(`Added panel ${id}. Press Save to keep it.`, true);
    load();
  };

  nameIn.onchange = () => {
    const p = configPanel(panelSel.value);
    if (!p) return;
    p.Name = nameIn.value.trim() || p.Id;
    refreshDirty();
    render();
  };
  nodeSel.onchange = () => {
    const p = configPanel(panelSel.value);
    if (!p) return;
    p.Node = nodeSel.value;
    refreshDirty();
    load();
  };
  feedAdd.onchange = () => {
    const p = configPanel(panelSel.value);
    if (!p?.Node || !feedAdd.value) return;
    if (!parentsOf(p.Node).includes(feedAdd.value)) linksIn().push({ From: feedAdd.value, To: p.Node });
    feedAdd.value = '';
    refreshDirty();
    render();
  };
  slotsIn.onchange = () => {
    const p = configPanel(panelSel.value);
    if (!p) return;
    const want = Math.max(2, Math.min(200, Number(slotsIn.value) || 42));
    p.Slots = want % 2 ? want + 1 : want;
    slotsIn.value = String(p.Slots);
    refreshDirty();
    render();
  };

  /// The config breaker this drawn one came from.
  const configBreaker = (panelId        , b         ) => {
    const p = configPanel(panelId);
    if (!p) return null;
    return ensure(p, 'Breakers', []).find((x     ) => x.Slot === b.slot && (x.Number || '') === b.number) || null;
  };

  /// The clamp recording which node measures one leg of a breaker, if anything does.
  const clampFor = (panelId        , number        , leg        ) =>
    clampsIn().find((c     ) => c.Panel === panelId && c.Breaker === number && (c.Leg || 1) === leg) || null;

  /// Point a leg at a node, or at nothing.
  const mapLeg = (panelId        , number        , leg        , channel        , wire        , whole = false) =>
    setLegChannel(clampsIn(), panelId, number, leg, channel, wire, whole);

  /// Which breaker a node is already measuring.
  const takenBy = (channel        , panelId        , number        , leg        ) => {
    const other = clampsIn().find((c     ) => c.Channel === channel
      && !(c.Panel === panelId && c.Breaker === number && (c.Leg || 1) === leg));
    return other ? `${other.Panel}/${other.Breaker}` : '';
  };

  /// Power below this, in watts, is noise.
  const TRACE_FLOOR = 5;

  /// Every node that could be the channel measuring a circuit: not a panel, and not a synthetic tier.
  const traceCandidates = () => nodes.filter(n => PANEL_CIRCUIT_KINDS.includes(n.kind)
    && !panelsIn().some((p     ) => p.Node === n.id || p.Id === n.id)
    && !n.id.startsWith('breaker:'));

  /// Every node's current reading, for a trace.
  const readAll = async ()                                         => {
    const out                                = {};
    try {
      const f      = await api('/api/flow');
      if (f?.body?.ok) channelsOf(f.body).forEach((n     ) => { out[n.id] = typeof n.value === 'number' ? n.value : null; });
    } catch { /* nothing read is nothing to compare */ }
    return out;
  };

  /// Identify a breaker by switching it off (#456).
  const trace = (panel       , start                ) => {
    const live = panel.breakers.filter(b => b.state !== 'unused');
    const pick = el('select', { class: 'ps-trace-pick' })                     ;
    live.forEach(b => pick.appendChild(el('option', {
      value: `${b.slot}|${b.number}`,
      text: `${b.number} — ${b.description || 'not identified'}${b.legs.some(l => l.channel) ? ' (already mapped)' : ''}`,
    })));
    const chosen = start || live.find(b => !b.legs.some(l => l.channel)) || live[0];
    if (chosen) pick.value = `${chosen.slot}|${chosen.number}`;
    const breakerNow = () => live.find(b => `${b.slot}|${b.number}` === pick.value) || chosen;

    const step = el('div', { class: 'desc ps-trace-step' });
    const result = el('div', { class: 'ps-trace-out' });
    const take = btn('Take the baseline', 'primary');
    const again = btn('Read again');
    again.hidden = true;
    let before                                       = null;
    let watching      = null;

    const stop = () => { if (watching) { clearInterval(watching); watching = null; } };

    const compare = async () => {
      if (!before) return;
      const b = breakerNow();
      const after = await readAll();
      const cand = traceCandidates();
      const was = (id        ) => before [id];
      const drawing = cand.filter(n => typeof was(n.id) === 'number' && (was(n.id)          ) > TRACE_FLOOR);
      const dropped = drawing.filter(n => typeof after[n.id] === 'number'
        && (after[n.id]          ) <= Math.max(TRACE_FLOOR, (was(n.id)          ) * 0.15));
      result.innerHTML = '';
      if (!drawing.length) {
        result.appendChild(el('div', { class: 'ps-trace-note is-warn' },
          'Nothing was drawing when the baseline was taken, so a breaker going off changes nothing that can be read. '
          + 'Switch something on the circuit on — a lamp, a heater, the appliance itself — then take the baseline again.'));
        return;
      }
      if (!dropped.length) {
        result.appendChild(el('div', { class: 'ps-trace-note is-warn' },
          `${drawing.length} channel(s) are drawing power and none of them went dark. Either the breaker is still on, or `
          + 'nothing measures what it feeds — a circuit with no CT on it cannot be traced this way.'));
        return;
      }
      result.appendChild(el('div', { class: 'desc', text: dropped.length === 1
        ? 'One channel went dark while the breaker was off:'
        : `${dropped.length} channels went dark while the breaker was off — a 240 V circuit drops both its legs at once:` }));
      dropped.forEach((n, i) => {
        const row = el('div', { class: 'ps-trace-hit' });
        row.dataset.node = n.id;
        row.appendChild(el('span', { class: 'ps-trace-name', text: `${n.label} (${n.id})` }));
        row.appendChild(el('span', { class: 'ps-trace-fall',
          text: `${Math.round(was(n.id)          ).toLocaleString('en-US')} W → ${Math.round(after[n.id]          ).toLocaleString('en-US')} W` }));
        const held = takenBy(n.id, panel.id, b.number, 1);
        if (held) row.appendChild(el('span', { class: 'ps-trace-held', text: `already measuring ${held}` }));
        const map = (leg        ) => {
          const cfg = configBreaker(panel.id, b);
          mapLeg(panel.id, b.number, leg, n.id, cfg?.Wire || '');
          if (cfg) cfg.State = 'identified';
          refreshDirty();
          stop();
          closeSheet();
          toast(`${b.number} is measured by ${n.label}. Press Save to keep it.`, true);
          load();
        };
        if (b.poles === 2) {
          const one = btn('It is leg 1'), two = btn('It is leg 2');
          one.onclick = () => map(1);
          two.onclick = () => map(2);
          row.append(one, two);
        } else {
          const it = btn('This is it', 'primary');
          it.onclick = () => map(1);
          row.appendChild(it);
        }
        if (i === 0 && b.poles === 2 && dropped.length === 2) {
          const both = btn('Both legs are this breaker', 'primary');
          both.onclick = () => {
            const cfg = configBreaker(panel.id, b);
            dropped.slice(0, 2).forEach((d, leg) => mapLeg(panel.id, b.number, leg + 1, d.id, cfg?.Wire || ''));
            if (cfg) cfg.State = 'identified';
            refreshDirty();
            stop();
            closeSheet();
            toast(`${b.number} is measured by ${dropped[0].id} and ${dropped[1].id}. Press Save to keep it.`, true);
            load();
          };
          result.appendChild(both);
        }
        result.appendChild(row);
      });
    };

    take.onclick = async () => {
      before = await readAll();
      const drawing = traceCandidates().filter(n => typeof before [n.id] === 'number' && (before [n.id]          ) > TRACE_FLOOR).length;
      step.textContent = `Baseline taken: ${drawing} of ${traceCandidates().length} channels are drawing power. `
        + `Now switch ${breakerNow()?.number || 'the breaker'} off. The reading is checked every few seconds — or press Read again.`;
      again.hidden = false;
      take.textContent = 'Take the baseline again';
      result.innerHTML = '';
      stop();
      watching = setInterval(() => compare(), 4000);
    };
    again.onclick = () => compare();
    pick.onchange = () => { result.innerHTML = ''; };
    step.textContent = 'Take a baseline of what every channel is drawing, then switch the breaker off.';

    openSheet({
      title: 'Trace a breaker',
      wide: true,
      onClose: stop,
      body: el('div', { class: 'ps-trace' },
        el('div', { class: 'desc' }, 'Switching a breaker off and reading which channel went dark identifies it without guessing. '
          + 'The circuit has to be drawing something for the drop to be visible.'),
        el('label', { class: 'ld-inst' }, 'Breaker ', pick),
        step, result),
      footer: [take, again],
    });
  };

  const edit = (panel       , b                , slot        , presetHalf         ) => {
    if (state.viewer) { if (b) history(panel, b); return; }
    const entry = b ? configBreaker(panel.id, b) : null;
    const wasNumber = b?.number || '';
    const field = (label        , input     , hint         ) =>
      el('div', { class: 'ps-field' }, el('label', { class: 'ps-label', text: label }), input,
        ...(hint ? [el('div', { class: 'desc', style: { margin: '2px 0 0' }, text: hint })] : []));
    const text = (value        , placeholder = '') => {
      const i = el('input', { type: 'text', placeholder })                    ;
      i.value = value;
      return i;
    };
    const number = text(b?.number || String(slot), 'as written, e.g. B06 or 26.1');
    const description = text(b?.description || '', 'what it feeds');
    const wire = text(b?.wire || '', 'e.g. W11');
    const gauge = text(b?.gauge || '', 'e.g. 12 AWG THWN');
    const conductor = el('select', {})                     ;
    [['', 'not stated'], ['copper', 'copper'], ['aluminium', 'aluminium']].forEach(([v, t]) => conductor.appendChild(el('option', { value: v, text: t })));
    conductor.value = b?.conductor || '';
    choiceTips(conductor, 'EnergyFlow', 'Panels', 'Breakers', 'Conductor');
    const amps = el('input', { type: 'number', min: '1', placeholder: 'e.g. 20' })                    ;
    amps.value = b?.amps == null ? '' : String(b.amps);
    const poles = el('select', {})                     ;
    [['1', 'single pole'], ['2', 'double pole']].forEach(([v, t]) => poles.appendChild(el('option', { value: v, text: t })));
    poles.value = String(b?.poles || 1);
    const half = el('select', {})                     ;
    [['', 'the whole slot'], ['1', 'tandem, upper half'], ['2', 'tandem, lower half']].forEach(([v, t]) => half.appendChild(el('option', { value: v, text: t })));
    half.value = String(b?.half || presetHalf || '');
    const tags           = [...(entry?.Tags || [])];
    const stateSel = el('select', {})                     ;
    [['identified', 'Identified'], ['unknown', 'Not identified yet'], ['unused', 'Unused slot']]
      .forEach(([v, t]) => stateSel.appendChild(el('option', { value: v, text: t })));
    stateSel.value = b?.state || 'unknown';
    choiceTips(stateSel, 'EnergyFlow', 'Panels', 'Breakers', 'State');

    const wholeBox = el('input', { type: 'checkbox', class: 'ps-whole' })                    ;
    wholeBox.checked = !!clampFor(panel.id, wasNumber, 1)?.Whole;
    const pickers                      = [];
    const pickerRows = el('div', { class: 'ps-legs' });
    const hunt = el('input', { type: 'search', class: 'ps-hunt', placeholder: 'filter channels by name or ID…' })                    ;
    const huntCount = el('span', { class: 'desc', style: { margin: '0 0 0 8px' } });
    const above = new Set        ();
    panelsIn().forEach((p     ) => { if (p.Id) above.add(p.Id); if (p.Node) above.add(p.Node); });
    const walkUp = (id        ) => { if (!id || above.has(id)) return; above.add(id); parentsOf(id).forEach(walkUp); };
    walkUp(configPanel(panel.id)?.Node || panel.node || '');
    const candidates = () => nodes.filter(n => PANEL_CIRCUIT_KINDS.includes(n.kind) && !n.id.startsWith('breaker:') && !above.has(n.id));
    const matching = (chosen        ) => {
      const q = hunt.value.trim().toLowerCase();
      const list = candidates();
      if (chosen && !list.some(n => n.id === chosen))
        list.push(nodes.find(n => n.id === chosen) || { id: chosen, label: `${chosen} — nothing reads it`, kind: 'node' });
      return list.filter(n => !q || n.id.toLowerCase().includes(q) || (n.label || '').toLowerCase().includes(q) || n.id === chosen);
    };
    const drawPickers = () => {
      pickerRows.innerHTML = '';
      pickers.length = 0;
      const doublePole = Number(poles.value) === 2;
      if (doublePole)
        pickerRows.appendChild(el('div', { class: 'ps-field' },
          el('label', { class: 'ld-inst' }, wholeBox, ' One CT measures the whole circuit, not one leg')));
      pickerRows.appendChild(el('div', { class: 'ps-field' }, el('label', { class: 'ld-inst' }, hunt, huntCount)));
      const legs = doublePole && !wholeBox.checked ? [1, 2] : [1];
      legs.forEach(leg => {
        const chosen = clampFor(panel.id, wasNumber, leg)?.Channel || '';
        const sel = el('select', { class: 'ps-node' })                     ;
        const fill = (keep        ) => {
          sel.innerHTML = '';
          sel.appendChild(el('option', { value: '', text: '— nothing measuring it —' }));
          const shown = matching(keep);
          shown.forEach(n => {
            const taken = takenBy(n.id, panel.id, wasNumber || number.value, leg);
            sel.appendChild(el('option', { value: n.id, text: `${n.label} (${n.id})${taken ? ` — already on ${taken}` : ''}` }));
          });
          sel.value = keep;
          huntCount.textContent = `${shown.length} of ${candidates().length} channels`;
        };
        const toNode = btn('Edit node');
        const configNode = () => (state.data?.EnergyFlow?.Nodes || []).find((x     ) => x.Id === sel.value);
        const syncToNode = () => {
          toNode.hidden = !configNode();
          toNode.title = toNode.hidden ? '' : `Edit ${sel.value} without leaving this breaker.`;
        };
        toNode.onclick = () => {
          const id = sel.value;
          openNodeSheet(id, nodes, () => {
            const n = nodes.find(x => x.id === id);
            const c = (state.data?.EnergyFlow?.Nodes || []).find((x     ) => x.Id === id);
            if (n && c) n.label = c.Label || id;
            pickers.forEach(p => (p       )._fill(p.value));
          });
        };
        const fillAndSync = (keep        ) => { fill(keep); syncToNode(); };
        sel.onchange = syncToNode;
        fillAndSync(chosen);
        (sel       )._fill = fillAndSync;
        pickers.push(sel);
        pickerRows.appendChild(field(legs.length > 1 ? `Measured by (leg ${leg})` : 'Measured by', el('div', { class: 'ps-node-row' }, sel, toNode),
          legs.length > 1 ? 'Both legs need a node before this breaker reports its power.' : ''));
      });
      hunt.oninput = () => pickers.forEach(p => (p       )._fill(p.value));
    };
    poles.onchange = () => drawPickers();
    wholeBox.onchange = () => drawPickers();
    drawPickers();

    const onIt = placementsIn().filter(p => wasNumber && p.Circuit === `${panel.id}/${wasNumber}`);
    const placedField = !integrationIds.has('locations') ? null : field('Placed on it', onIt.length
      ? el('ul', { class: 'ps-placed' }, ...onIt.map(p => el('li', { text: `${p.Label || p.Kind}${p.Room ? ' — ' + p.Room : ''}` })))
      : el('div', { class: 'desc', text: 'Nothing on the floor plans is linked to this circuit.' }));

    const extDraft      = { Ext: entry?.Ext ? JSON.parse(JSON.stringify(entry.Ext)) : undefined };
    const extBox = el('div', { class: 'ps-ext' });
    if (extensionsFor('breaker').length) renderExtensions('breaker', extDraft, extBox, []);

    const save = btn('Apply', 'primary');
    save.onclick = () => {
      const asSlotted = (x     ) => ({ slot: Number(x.Slot), poles: Number(x.Poles) || 1, half: x.Half ? Number(x.Half) : null });
      const next = { slot, poles: Number(poles.value) || 1, half: half.value ? Number(half.value) : null };
      const clash = (configPanel(panel.id)?.Breakers || []).find((x     ) => x !== entry && collides(next, asSlotted(x))
        && !(entry && collides(asSlotted(entry), asSlotted(x))));
      if (clash) { toast(`That position is already taken by ${clash.Number || clash.Slot}.`, false); return; }
      const target = entry || { Slot: slot };
      if (extDraft.Ext) target.Ext = extDraft.Ext;
      const newNumber = number.value.trim() || String(slot);
      target.Slot = slot;
      target.Number = newNumber;
      target.Description = description.value.trim();
      target.Wire = wire.value.trim();
      target.Gauge = gauge.value.trim();
      target.Conductor = conductor.value;
      target.Amps = amps.value ? Number(amps.value) : null;
      target.Poles = Number(poles.value) || 1;
      target.Half = half.value ? Number(half.value) : null;
      target.State = stateSel.value;
      target.Tags = tags.length ? [...tags] : undefined;
      if (!entry) {
        const p = configPanel(panel.id);
        if (p) ensure(p, 'Breakers', []).push(target);
      }
      if (wasNumber && wasNumber !== newNumber) {
        clampsIn().filter((c     ) => c.Panel === panel.id && c.Breaker === wasNumber).forEach((c     ) => { c.Breaker = newNumber; });
        const was = `${panel.id}/${wasNumber}`, now = `${panel.id}/${newNumber}`;
        [...placementsIn(), ...((flowIn().Nodes || [])         )].forEach((x     ) => { if (x.Circuit === was) x.Circuit = now; });
      }
      const whole = target.Poles === 2 && wholeBox.checked;
      pickers.forEach((sel, i) => mapLeg(panel.id, newNumber, i + 1, sel.value, target.Wire, whole && i === 0));
      if (whole || target.Poles === 1) mapLeg(panel.id, newNumber, 2, '', '');
      rewireLegs(flowIn());
      refreshDirty();
      closeSheet();
      toast('Breaker updated. Press Save to keep it.', true);
      load();
    };
    const traceBtn = btn('Trace it…');
    traceBtn.title = 'Identify this breaker by switching it off and reading which channel went dark.';
    traceBtn.onclick = () => { if (b) trace(panel, b); };
    traceBtn.hidden = !b;

    const remove = btn('Remove', 'danger');
    remove.hidden = !entry;
    remove.onclick = () => {
      const p = configPanel(panel.id);
      const list = p ? ensure(p, 'Breakers', []) : [];
      const at = list.indexOf(entry);
      if (at >= 0) list.splice(at, 1);
      refreshDirty();
      closeSheet();
      toast('Breaker removed. Press Save to keep it.', true);
      load();
    };

    const section = (title        , ...children       ) =>
      el('section', { class: 'ps-sec' }, el('h4', { class: 'ps-sec-title', text: title }), el('div', { class: 'ps-sec-grid' }, ...children.filter(Boolean)));
    const wide = (f             ) => { f.classList.add('ps-wide'); return f; };
    const full = (s             ) => { s.classList.add('ps-sec-full'); return s; };
    const wiring = (s             ) => { s.classList.add('ps-sec-wiring'); return s; };
    const hasExt = extensionsFor('breaker').length > 0;
    openSheet({
      title: `Slot ${slot}${b ? ` — ${b.number}` : ''}`,
      class: 'ps-sheet',
      body: el('div', { class: 'ps-editor' },
        section('Breaker', field('Breaker number', number), field('State', stateSel), wide(field('What it feeds', description)), wide(field('Tags', tagInput(tags, { placeholder: 'e.g. HVAC' })))),
        section('Size', field('Rating (A)', amps), field('Poles', poles, 'Double pole spans the next slot down.'),
          field('Tandem', half, 'Two half-height breakers sharing one slot.')),
        wiring(section('Wiring', field('Wire label', wire), field('Wire gauge', gauge), field('Conductor', conductor))),
        full(section('Metering', wide(pickerRows))),
        ...(placedField || b?.node ? [full(section('Linked to', placedField && wide(placedField),
        ...(b?.node ? [wide(field('On the energy flow', el('div', {
          class: 'desc',
          style: { margin: '0' },
          text: (b.legs.some(l => l.channel === b.node)
            ? `It is the channel measuring it, ${b.node} — beneath ${panel.name || panel.id}. The circuit and the channel are one node, not two.`
            : `${b.derived ? 'This breaker is a tier of its own, ' : 'It is '}${b.node} — beneath ${panel.name || panel.id}, valued from `
              + `${b.legs.map(l => l.channel).filter(Boolean).join(' + ') || 'nothing measuring it yet'}.`)
            + ' It reaches Home Assistant, EmonCMS and Prometheus like any other node.',
        })))] : [])))] : []),
        hasExt ? full(section('More', wide(extBox))) : null),
      footer: [save, traceBtn, remove],
    });
  };

  /// What this breaker has been drawing: the channels measuring it, summed the way its power is.
  const history = (panel       , b         ) => {
    const toEditor = btn('Edit breaker', 'edit-only');
    toEditor.onclick = () => edit(panel, b, b.slot);
    const channels = b.legs.map(l => l.channel).filter(Boolean)            ;
    openHistorySheet({
      title: `${b.number}${b.description ? ' — ' + b.description : ''}${b.amps ? ` (${b.amps} A)` : ''}`,
      nodes: channels.length > 1 && b.node ? [b.node] : channels,
      legs: channels.length > 1 ? channels : [],
      editNode: !(channels.length > 1 && b.derived),
      lineLabel: `${b.number}${b.description ? ' — ' + b.description : ''}`,
      labelOf,
      empty: GAPS[b.gap] || 'Nothing is measuring this breaker, so there is nothing to chart.',
      footer: [toEditor],
    });
  };

  const powerText = (b         ) => unitSel.value === 'A'
    ? (b.current == null ? 'no data' : `${b.current.toFixed(1)} A`)
    : (b.power == null ? 'no data' : `${Math.round(b.power).toLocaleString('en-US')} W`);

  const loadOf = (b         ) => (b.current == null || !b.amps ? null : b.current / b.amps);
  const loadClass = (b         ) => {
    const load = loadOf(b);
    return load == null ? '' : load >= 0.8 ? ' is-over' : load >= 0.6 ? ' is-busy' : ' is-easy';
  };

  const saysMore = (number        , slotLabel        ) => {
    const digits = (s        ) => (s.match(/\d+/g) || []).join(',');
    return !!number && digits(number) !== digits(slotLabel);
  };

  const drawChecks = (drawn              ) => {
    checks.innerHTML = '';
    const mine = findings.filter(f => !f.breakers.length || f.breakers.some(b => b.split('/')[0] === drawn?.id));
    if (!mine.length) return;
    checks.appendChild(el('h3', { class: 'ps-checks-head', text: `${mine.length} thing${mine.length > 1 ? 's' : ''} to look at` }));
    mine.forEach(f => {
      const row = el('div', { class: 'ps-check is-' + f.severity }, el('span', { class: 'ps-check-kind', text: CHECK_TITLES[f.kind] || f.kind }), el('span', { class: 'ps-check-msg', text: f.message }));
      f.breakers.forEach(ref => {
        const [panelId, number] = [ref.slice(0, ref.indexOf('/')), ref.slice(ref.indexOf('/') + 1)];
        const b = panels.find(p => p.id === panelId)?.breakers.find(x => x.number === number);
        if (!b) return;
        const go = btn(number);
        go.title = `Open breaker ${number}`;
        go.onclick = () => { if (panelSel.value !== panelId) { panelSel.value = panelId; render(); } edit(panels.find(p => p.id === panelId) , b, b.slot); };
        row.appendChild(go);
      });
      checks.appendChild(row);
    });
  };

  /// Import a pasted directory into the panel (#455).
  const importSheet = () => {
    const panel = shown();
    if (!panel) { toast('Add a panel first.', false); return; }
    const body = el('div', { class: 'ps-import' });
    const text = el('textarea', { class: 'ps-paste', rows: '10', spellcheck: 'false',
      placeholder: 'B06,W11,N30,1,5: Lights, Garage, Kitchen\nB07: Bathroom????\n1,3,N31,1,1,N31,2,10: Dryer\nB26.1: W21: Servers' })                       ;
    const file = el('input', { type: 'file', accept: '.csv,.txt,text/plain,text/csv', class: 'ps-file' })                    ;
    file.onchange = async () => { const picked = file.files?.[0]; if (picked) { text.value = await picked.text(); read(); } };
    const pick = btn('Open a file…');
    pick.onclick = () => file.click();
    const out = el('div', { class: 'ps-rows' });
    const summary = el('div', { class: 'desc' });
    let rows        = [];

    const read = async () => {
      out.innerHTML = '';
      summary.textContent = 'Reading…';
      let r     ;
      try { r = await api('/api/panels/import', { method: 'POST', body: JSON.stringify({ text: text.value, panel: panel.id, config: { EnergyFlow: flowIn() } }) }); }
      catch (e     ) { r = { body: { ok: false, message: e?.message } }; }
      if (!r.body?.ok) { summary.textContent = r.body?.message || 'Could not read it.'; return; }
      rows = r.body.rows || [];
      const raw = text.value.replace(/\r\n?/g, '\n').split('\n');
      let at = -1;
      rows.forEach((x     ) => {
        at = raw.findIndex((l, i) => i > at && l.trim().length > 0 && !l.trim().startsWith('#') && !l.trim().startsWith('//'));
        x.at = at;
      });
      const ok = rows.filter((x     ) => !x.note);
      summary.textContent = rows.length
        ? `${ok.length} of ${rows.length} line(s) read: ${ok.filter((x     ) => x.effect === 'add').length} new, `
          + `${ok.filter((x     ) => x.effect === 'update').length} updated, ${ok.filter((x     ) => x.effect === 'clash').length} clashing with a slot already taken. `
          + 'Nothing is written until you apply it, and nothing is kept until you press Save.'
        : 'Nothing to read yet.';
      rows.forEach((x     ) => {
        const row = el('div', { class: 'ps-row is-' + (x.note ? 'bad' : x.effect) });
        if (x.note) {
          const fix = el('input', { class: 'ps-row-fix', value: x.line, spellcheck: 'false' })                    ;
          fix.onchange = () => {
            const lines = text.value.replace(/\r\n?/g, '\n').split('\n');
            if (x.at >= 0 && x.at < lines.length) { lines[x.at] = fix.value; text.value = lines.join('\n'); read(); }
          };
          row.appendChild(fix);
          row.appendChild(el('span', { class: 'ps-row-note', text: x.note }));
        }
        else {
          row.appendChild(el('span', { class: 'ps-row-line', text: x.line }));
          const bits = [x.number, x.poles === 2 ? 'double-pole' : x.half ? `tandem half ${x.half}` : '', x.wire, x.amps ? `${x.amps} A` : '',
            x.channel ? (x.channelKnown ? x.channel : `${x.channel} — no node with that ID`) : '',
            x.channel2 ? (x.channel2Known ? x.channel2 : `${x.channel2} — no node with that ID`) : '',
            x.description || (x.state === 'unused' ? 'unused' : 'not identified')];
          row.appendChild(el('span', { class: 'ps-row-read' + ((x.channel && !x.channelKnown) || (x.channel2 && !x.channel2Known) ? ' is-warn' : ''), text: bits.filter(Boolean).join(' · ') }));
          row.appendChild(el('span', { class: 'ps-row-effect', text: x.effect === 'add' ? 'new' : x.effect === 'update' ? 'updates it' : 'slot taken' }));
        }
        out.appendChild(row);
      });
    };
    text.oninput = () => { clearTimeout((text       )._t); (text       )._t = setTimeout(read, 250); };

    const apply = btn('Apply to the panel', 'primary');
    apply.onclick = () => {
      const cfg = configPanel(panel.id);
      if (!cfg) return;
      const list = ensure(cfg, 'Breakers', []);
      let added = 0, updated = 0, clashes = 0, mapped = 0;
      rows.filter((x     ) => !x.note).forEach((x     ) => {
        if (x.effect === 'clash') { clashes++; return; }
        let target = list.find((b     ) => String(b.Number || '').toLowerCase() === String(x.number).toLowerCase());
        if (target) updated++; else { target = { Slot: x.slot }; list.push(target); added++; }
        Object.assign(target, {
          Slot: x.slot, Number: x.number, Poles: x.poles, Half: x.half ?? null, Wire: x.wire || target.Wire || '',
          Description: x.description, State: x.state,
        });
        if (x.amps) target.Amps = x.amps;
        const legs = [x.channelKnown ? x.channel : '', x.channel2Known ? x.channel2 : ''];
        legs.forEach((ch, i) => { if (ch) mapLeg(panel.id, x.number, i + 1, ch, x.wire || ''); });
        if (legs.some(Boolean)) mapped++;
      });
      refreshDirty();
      closeSheet();
      toast(`${added} breaker(s) added, ${updated} updated${mapped ? `, ${mapped} mapped to a channel` : ''}`
        + `${clashes ? `, ${clashes} left alone because their slot is taken` : ''}. Press Save to keep it.`, true);
      load();
    };
    body.append(el('div', { class: 'desc', text: 'One breaker per line: number, wire label, monitor channel and what it feeds, in any order. A double-pole breaker has two channels. “????” means unknown, “Unused” an empty slot.' }),
      text, el('div', { class: 'ld-toolbar', style: { gap: '8px' } }, pick, file), summary, out);
    openSheet({ title: `Import into ${panel.name || panel.id}`, body, wide: true, footer: [apply] });
  };
  importBtn.onclick = () => importSheet();

  const printWords = (b         ) =>
    b.state === 'unused' ? 'Unused'
      : b.state === 'unknown' ? (b.description ? `${b.description} ????` : 'Unknown')
        : b.description || 'Unknown';

  const printedOn = () => new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  const slotsOf = (p       ) => Number(configPanel(p.id)?.Slots) || p.slots;

  const halfIn = (b         , slot        ) => !b.half ? 0 : b.slot === slot ? b.half : 3 - b.half;

  /// One slot as printed: a paragraph per breaker.
  const paperSlot = (p       , slot        , slots        ) => {
    const on = p.breakers.filter(b => b.slot === slot || (b.poles === 2 && b.slot + 2 === slot));
    const own = on.filter(b => b.slot === slot);
    const above = on.filter(b => b.slot !== slot);
    return {
      span: own.length === 1 && own[0].poles === 2 && !own[0].half && on.length === 1 && slot + 2 <= slots,
      below: own.length === 0 && above.length === 1 && !above[0].half,
      words: on.length ? [...on].sort((a, b) => halfIn(a, slot) - halfIn(b, slot))
        .map(b => b.slot === slot ? printWords(b) : `${b.number || b.slot} (2-pole)`) : ['Empty'],
      wire: own.map(b => b.wire).filter(Boolean),
      amps: own.map(b => b.amps ? String(b.amps) : '').filter(Boolean),
      gap: !on.length || own.some(b => b.state === 'unknown' || (b.state !== 'unused' && !b.description)),
    };
  };

  const directoryPdf = (p       , slots        ) => {
    const margin = 36, titleH = 30, headH = 16, pad = 4, bus = 16;
    const left = margin, right = 612 - margin, room = 792 - 2 * margin - titleH - headH;
    const rows = Math.ceil(slots / 2);
    const cells = Array.from({ length: slots }, (_, i) => paperSlot(p, i + 1, slots));
    const cell = (slot        ) => cells[slot - 1];
    const continued = (slot        ) => slot > 2 && cell(slot - 2).span && cell(slot).below;

    const lay = (size        ) => {
      const lead = size * 1.2;
      const wireW = Math.min(110, Math.max(36, ...cells.flatMap(c => c.wire).map(w => pdfTextWidth(w, size) + 2 * pad)));
      const ampsW = pdfTextWidth('100', size) + 2 * pad, numW = pdfTextWidth('100', size, 'bold') + 2 * pad;
      const descW = (right - left - bus) / 2 - wireW - ampsW - numW;
      const widths = [numW, ampsW, wireW, descW, descW, wireW, ampsW, numW];
      const wrap = (paras          , w        , face                       = 'regular') => paras.flatMap(t => pdfWrap(t, w - 2 * pad, size, face));
      const text = cells.map(c => ({ desc: wrap(c.words, descW, c.gap ? 'italic' : 'regular'), wire: wrap(c.wire, wireW), amps: wrap(c.amps, ampsW) }));
      const need = (slot        ) => { const t = text[slot - 1]; return Math.max(t.desc.length, t.wire.length, t.amps.length, 1) * lead + 2 * pad; };
      const heights = Array.from({ length: rows }, (_, r) => Math.max(lead + 2 * pad,
        ...[2 * r + 1, 2 * r + 2].filter(s => s <= slots && !cell(s).span && !continued(s)).map(need)));
      cells.forEach((c, i) => {
        if (!c.span) return;
        const r = Math.floor(i / 2), short = need(i + 1) - heights[r] - heights[r + 1];
        if (short > 0) { heights[r] += short / 2; heights[r + 1] += short / 2; }
      });
      return { size, lead, widths, text, heights, total: heights.reduce((a, h) => a + h, 0) };
    };
    let L = lay(7);
    for (let size = 11; size > 7; size -= 0.5) { const t = lay(size); if (t.total <= room) { L = t; break; } }
    if (L.total < room) { const extra = Math.min((room - L.total) / rows, 3 * L.lead); L.heights = L.heights.map(h => h + extra); }
    const { size, lead, widths, text, heights } = L;
    const xs = widths.reduce((a, w, i) => [...a, a[a.length - 1] + w + (i === 3 ? bus : 0)], [left]);
    const midL = xs[4] - bus;

    const pagesOf             = [[]];
    let used = 0;
    for (let r = 0; r < rows; r++) {
      const joined = [2 * r + 1, 2 * r + 2].some(s => s <= slots && cell(s).span);
      const take = joined ? heights[r] + heights[r + 1] : heights[r];
      if (used + take > room + 0.01 && pagesOf[pagesOf.length - 1].length) { pagesOf.push([]); used = 0; }
      pagesOf[pagesOf.length - 1].push(r);
      used += heights[r];
      if (joined) { pagesOf[pagesOf.length - 1].push(++r); used += heights[r]; }
    }

    const when = printedOn();
    const block = (page         , lines          , x        , w        , y        , h        , opt      = {}) => {
      const first = y + (h - lines.length * lead) / 2 + lead * 0.78;
      lines.forEach((l, i) => page.text(opt.center ? x + w / 2 : x + pad, first + i * lead, l, size, { ...opt, align: opt.center ? 'center' : 'left' }));
    };
    const pages = pagesOf.map((list, pg) => {
      const page = pdfPage();
      page.text(left, margin + 14, p.name || p.id, 14, { face: 'bold' });
      page.text(right, margin + 14, `${slots} slots · ${when}` + (pagesOf.length > 1 ? ` · page ${pg + 1} of ${pagesOf.length}` : ''), 9, { gray: 0.33, align: 'right' });
      const head = margin + titleH;
      page.fill(left, head, midL - left, headH, 0.93);
      page.fill(xs[4], head, right - xs[4], headH, 0.93);
      ['#', 'A', 'Wire', 'Circuit', 'Circuit', 'Wire', 'A', '#'].forEach((h, i) => page.text(xs[i] + widths[i] / 2, head + 11, h.toUpperCase(), 7, { face: 'bold', align: 'center' }));
      const ys           = [];
      let y = head + headH;
      list.forEach(r => { ys.push(y); y += heights[r]; });
      const bottom = y;
      list.forEach((r, k) => {
        [0, 1].forEach(side => {
          const slot = 2 * r + 1 + side;
          if (slot > slots) return;
          const [desc, wire, amps, num] = side === 0 ? [3, 2, 1, 0] : [4, 5, 6, 7];
          page.fill(xs[num], ys[k], widths[num], heights[r], 0.95);
          block(page, [String(slot)], xs[num], widths[num], ys[k], heights[r], { face: 'bold', center: true });
          if (continued(slot)) return;
          const h = cell(slot).span ? heights[r] + heights[r + 1] : heights[r];
          const t = text[slot - 1];
          block(page, t.amps, xs[amps], widths[amps], ys[k], h, { center: true });
          block(page, t.wire, xs[wire], widths[wire], ys[k], h, { center: true });
          block(page, t.desc, xs[desc], widths[desc], ys[k], h, cell(slot).gap ? { face: 'italic', gray: 0.33 } : {});
        });
      });
      list.forEach((r, k) => {
        if (k === 0) return;
        const y0 = ys[k];
        const spanL = cell(2 * r - 1)?.span, spanR = 2 * r <= slots && cell(2 * r).span;
        page.rule(left, y0, spanL ? xs[1] : midL, y0);
        page.rule(spanR ? xs[7] : xs[4], y0, right, y0);
      });
      [...xs, midL].forEach((x, i) => page.rule(x, head, x, bottom, i === 0 || i === 8 ? 0.75 : 0.5));
      [head, head + headH, bottom].forEach(y0 => { page.rule(left, y0, midL, y0, 0.75); page.rule(xs[4], y0, right, y0, 0.75); });
      return page;
    });
    return pdfDocument(pages, `${p.name || p.id} — panel directory`);
  };

  /// A breaker as a directory line Import reads (#455).
  const directoryLine = (b         ) => {
    const num = /^(?:[Bb])?(\d{1,3})(?:\.(\d))?(?:\s*[,/]\s*(?:[Bb])?(\d{1,3})(?:\.(\d))?)?$/.exec(b.number.trim());
    const other = b.half ? 3 - b.half : 0;
    const fits = !!num && Number(num[1]) === b.slot
      && (b.half ? Number(num[2]) === b.half : !num[2])
      && (b.poles === 2
        ? Math.abs(Number(num[3]) - b.slot) === 2 && (b.half ? Number(num[4]) === other : !num[4])
        : !num[3] && !num[4]);
    const number = fits ? b.number.trim()
      : b.poles === 2 ? (b.half ? `${b.slot}.${b.half},${b.slot + 2}.${other}` : `${b.slot},${b.slot + 2}`)
        : b.half ? `${b.slot}.${b.half}` : String(b.slot);
    const written = (id                           ) => {
      const ch = /^([a-z][a-z0-9]{0,15})_(\d{1,3})(?:_(\d{1,3}))?$/i.exec(id || '');
      return ch && !/^w\d/i.test(ch[1]) ? [ch[1].toUpperCase(), ch[2], ch[3]].filter(Boolean).join(',') : '';
    };
    const channel = [written(b.legs?.[0]?.channel), written(b.legs?.[0]?.channel) && written(b.legs?.[1]?.channel)].filter(Boolean).join(',');
    const labels = [number, /^[Ww]\d{1,3}[A-Za-z]?$/.test(b.wire) ? b.wire : '', b.amps ? `${b.amps}A` : '', channel];
    const words = (b.description || '').replace(/\s+/g, ' ').trim();
    const feeds = b.state === 'unused' ? 'Unused' : b.state === 'unknown' || !words ? `${words} ????`.trim() : words;
    return `${labels.filter(Boolean).join(',')}: ${feeds}`;
  };
  const directoryText = (p       , slots        ) => [
    `# ${p.name || p.id}: ${slots} slots, exported ${new Date().toISOString().slice(0, 10)}`,
    '# Breaker, wire, rating, channel: what it feeds. ???? marks one nobody has identified. Import reads this back.',
    ...[...p.breakers].sort((a, b) => a.slot - b.slot || (a.half || 0) - (b.half || 0)).map(directoryLine),
  ].join('\n') + '\n';

  const exportSheet = () => {
    const p = shown();
    if (!p) { toast('Add a panel first.', false); return; }
    const slots = slotsOf(p);
    const stem = (slug(p.name || p.id) || 'panel') + '-directory';
    const pdf = btn('PDF', 'primary');
    pdf.onclick = () => { saveFile(directoryPdf(p, slots), `${stem}.pdf`, 'application/pdf'); closeSheet(); };
    const text = btn('Directory text');
    text.onclick = () => { saveFile(directoryText(p, slots), `${stem}.txt`, 'text/plain'); closeSheet(); };
    openSheet({
      title: `Export ${p.name || p.id}`,
      body: el('div', { class: 'desc', text: 'PDF prints a directory for the panel door. Directory text can be read back with Import….' }),
      footer: [text, pdf],
    });
  };
  exportBtn.onclick = () => exportSheet();

  const render = () => {
    grid.innerHTML = '';
    const drawn = shown();
    const cfg = drawn ? configPanel(drawn.id) : null;
    settings.hidden = !drawn;
    if (!drawn) {
      grid.appendChild(el('div', { class: 'desc', text: 'No panels yet. Add one to start a directory, then fill in its slots.' }));
      return;
    }
    const slots = Number(cfg?.Slots) || drawn.slots;
    const rows = Math.ceil(slots / 2);
    nameIn.value = cfg?.Name ?? drawn.name;
    panelExt.innerHTML = '';
    if (cfg) renderExtensions('panel', cfg, panelExt, ['EnergyFlow', 'Panels', String(panelsIn().indexOf(cfg))]);
    slotsIn.value = String(slots);

    const panelNode = cfg?.Node ?? drawn.node ?? '';
    nodeSel.innerHTML = '';
    nodeSel.appendChild(el('option', { value: '', text: '— not mapped —' }));
    const claimed = new Set(panelsIn().filter((p     ) => p.Id !== drawn.id).map((p     ) => p.Node).filter(Boolean));
    const panelChoices = nodes.filter(n => n.kind === 'panel' && !claimed.has(n.id));
    if (panelNode && !panelChoices.some(n => n.id === panelNode))
      panelChoices.push(nodes.find(n => n.id === panelNode) || { id: panelNode, label: panelNode, kind: 'node' });
    panelChoices.forEach(n => nodeSel.appendChild(el('option', {
      value: n.id, text: `${n.label} (${n.id})${n.kind === 'panel' ? '' : ' — not a panel'}`,
    })));
    nodeSel.value = panelNode;
    feeders.innerHTML = '';
    const fedBy = panelNode ? parentsOf(panelNode) : [];
    fedBy.forEach(from => {
      const chip = el('span', { class: 'ps-chip' }, el('span', { text: labelOf(from) }));
      const drop = el('button', { class: 'ps-chip-x', text: '×', title: `${labelOf(from)} no longer feeds this panel` });
      drop.onclick = () => {
        const links = linksIn();
        for (let i = links.length - 1; i >= 0; i--) if (links[i].To === panelNode && links[i].From === from) links.splice(i, 1);
        refreshDirty();
        render();
      };
      chip.appendChild(drop);
      feeders.appendChild(chip);
    });
    if (!fedBy.length) feeders.appendChild(el('span', { class: 'desc', style: { margin: '0' }, text: panelNode ? 'nothing yet' : 'pick the panel’s node first' }));
    feedAdd.innerHTML = '';
    feedAdd.appendChild(el('option', { value: '', text: '+ add a feeder' }));
    nodes.filter(n => n.id !== panelNode && !fedBy.includes(n.id))
      .forEach(n => feedAdd.appendChild(el('option', { value: n.id, text: `${n.label} (${n.id})` })));
    feedAdd.hidden = !panelNode || fedBy.length > 0;
    feedAdd.disabled = !panelNode;

    const volts = drawn.volts == null ? '' : ` at ${drawn.volts.toFixed(1)} V`;
    incoming.textContent = !panelNode
      ? 'No node is mapped to this panel, so there is no incoming power to draw. Pick one under Panel settings.'
      : drawn.incoming == null
        ? `Incoming: no data${volts ? `, though ${labelOf(panelNode)} reports${volts}` : ` — ${labelOf(panelNode)} has no current reading`}.`
        : `Incoming: ${Math.round(drawn.incoming).toLocaleString('en-US')} W${volts} through ${labelOf(panelNode)}.`;
    drawChecks(drawn);
    grid.style.gridTemplateRows = `repeat(${rows}, minmax(var(--ps-row), auto))`;

    [true, false].forEach(left => {
      column(slots, drawn.breakers, left).forEach(cell => {
        const place = `${rowOf(cell.slot)} / span ${cell.span}`;
        const box = el('div', {
          class: 'ps-cell ' + (left ? 'is-left' : 'is-right') + (cell.span > 1 && cell.halves.length === 1 ? ' is-double' : '')
            + (cell.halves.length ? '' : ' is-empty'),
          style: { gridColumn: left ? '2' : '3', gridRow: place },
        });
        box.dataset.slot = String(cell.slot);
        const covers = Array.from({ length: cell.span }, (_, i) => cell.slot + 2 * i);
        const lastSlot = covers[covers.length - 1];
        const stamped = el('div', {
          class: 'ps-nums',
          style: { gridColumn: left ? '1' : '4', gridRow: place },
        }, ...covers.map(n => el('span', { text: String(n) })));
        stamped.setAttribute('aria-hidden', 'true');
        grid.appendChild(stamped);
        if (!cell.halves.length) {
          const blank = el('span', { class: 'ps-breaker is-empty' }, el('span', { class: 'ps-pole is-empty' }));
          blank.setAttribute('aria-hidden', 'true');
          const add = el('button', { class: 'ps-open is-empty' }, blank, el('span', { class: 'ps-desc', text: 'empty' }));
          add.title = `Slot ${cell.slot} — nothing recorded. Tap to add a breaker.`;
          add.onclick = () => edit(drawn, null, cell.slot);
          box.appendChild(add);
        } else {
          cell.parts.forEach(part => {
            const b = part.b;
            if (!b) {
              const vacant = el('span', { class: 'ps-breaker is-empty' }, el('span', { class: 'ps-pole is-empty' }));
              vacant.setAttribute('aria-hidden', 'true');
              const which = part.half === 1 ? 'upper' : 'lower';
              const other = el('button', { class: 'ps-open is-empty' }, vacant,
                el('span', { class: 'ps-desc', text: cell.span > 1 ? `${part.slot}: empty ${which} half` : `empty ${which} half` }));
              other.title = `Slot ${part.slot}, ${which} half: empty. Tap to fill it in.`;
              other.onclick = () => edit(drawn, null, part.slot, part.half || undefined);
              box.appendChild(other);
              return;
            }
            const poles = b.poles === 2 && b.slot + 2 <= lastSlot ? 2 : 1;
            const handle = el('span', { class: 'ps-breaker is-' + b.state });
            for (let i = 0; i < poles; i++)
              handle.appendChild(el('span', { class: 'ps-pole is-' + b.state },
                el('span', { class: 'ps-throw', text: b.amps ? String(b.amps) : '' })));
            if (poles === 2) handle.appendChild(el('span', { class: 'ps-tie' }));
            handle.setAttribute('aria-hidden', 'true');
            const open = el('button', { class: 'ps-open' },
              handle,
              ...(saysMore(b.number, poles === 2 ? `${b.slot}+${b.slot + 2}` : String(b.slot)) ? [el('span', { class: 'ps-num', text: b.number })] : []),
              el('span', { class: 'ps-desc', text: b.state === 'unused' ? 'Unused' : b.description || 'Not identified' }),
              ...(b.state === 'unknown' ? [el('span', { class: 'ps-mark', text: '????', title: 'Nobody has identified this circuit yet.' })] : []),
              el('span', { class: 'ps-meta', text: [b.wire, b.amps ? `${b.amps} A` : '', b.gauge].filter(Boolean).join(' · ') }));
            open.title = 'Edit this breaker — what it feeds, its wire, rating, and the node measuring it.';
            open.onclick = () => edit(drawn, b, b.slot);
            const shown = unitSel.value === 'A' ? b.current : b.power;
            const reading = el('button', { class: 'ps-power' + (shown == null ? ' is-nodata' : loadClass(b)), text: powerText(b) });
            const load = loadOf(b);
            reading.title = shown == null
              ? (GAPS[b.gap] || 'No reading for this breaker.')
              : (load == null ? '' : `${b.current .toFixed(1)} A of ${b.amps} A — ${Math.round(load * 100)}% of the breaker. `)
                + `Measured by ${b.legs.map(l => l.channel).filter(Boolean).join(' + ')}. Tap for what it has been drawing.`;
            reading.onclick = () => history(drawn, b);
            box.appendChild(el('div', { class: 'ps-half is-' + b.state }, open, reading));
          });
        }
        grid.appendChild(box);
      });
    });
  };

  const loadStrip = async () => {
    const asked = range;
    if (!asked) return;
    const step = stepToFit(asked.minutes * 60, PANEL_STRIP_POINTS);
    const end = Math.min(Date.now(), new Date(`${asked.day}T23:59:59`).getTime());
    const r = await api(`/api/flow/series?from=${encodeURIComponent(new Date(end - asked.minutes * 60_000).toISOString())}`
      + `&to=${encodeURIComponent(new Date(end).toISOString())}&step=${step}&metric=realpower`);
    if (range !== asked) return;
    const b = r.body;
    const points = ((b?.at || [])            ).map(iso => new Date(iso).getTime());
    if (!b?.ok || points.length < 2) { strip.el.hidden = true; load(); return; }
    const panelNodes = new Set(panels.map(p => p.node).filter(Boolean));
    const peak = (s     ) => Math.max(0, ...s.values.filter((v     ) => v != null).map((v        ) => Math.abs(v)));
    const series = (b.series || []).filter((s     ) => !String(s.node).endsWith('#in'));
    const mains = series.filter((s     ) => panelNodes.has(s.node));
    const lines         = (mains.length ? mains : series)
      .sort((x     , y     ) => peak(y) - peak(x)).slice(0, PANEL_STRIP_COLOURS.length)
      .map((s     , i        ) => ({ label: s.label || s.node, color: PANEL_STRIP_COLOURS[i], values: s.values }));
    strip.el.hidden = false;
    strip.draw({ lines, points, bounds: { from: points[0], to: points[points.length - 1] }, width: 1200 });
    if (at == null || at < points[0] || at > points[points.length - 1]) at = points[points.length - 1];
    strip.set({ from: at, to: at });
    load();
  };
  const refreshAll = () => (range ? loadStrip() : load());
  refresh.onclick = refreshAll;
  followRange(sec, r => {
    range = rangeMoment(r);
    at = range ? range.at : null;
    if (!range) strip.el.hidden = true;
    refreshAll();
  });

  link.onclick = () => { activate(link, sec); refreshAll(); };
  setInterval(() => { if (sec.classList.contains('active') && at == null) load(); }, 10000);
  return { link, sec };
}

// ── sections/export.ts ──────────────────────────────────────────
// A synthetic section that exports the current form state as config.yaml or an RpduConfig manifest — and
// takes one back (#214), merged into what's on screen or replacing it whole.

function addExportSection(nav     , sections     ) {
  const link = navLink(nav, "Export", "⇵");
  const sec = document.createElement('div'); sec.className = 'section'; sections.appendChild(sec);
  const h = document.createElement('h2'); h.textContent = 'Export'; sec.appendChild(h);
  const d = document.createElement('div'); d.className = 'desc';
  d.textContent = 'Render the current (possibly unsaved) config for copy/paste into a ConfigMap, an RpduConfig custom resource, or source control.';
  sec.appendChild(d);

  const bar = document.createElement('div'); bar.className = 'sec-actions';
  const fmt = document.createElement('select');
  [['yaml', 'config.yaml'], ['manifest', 'RpduConfig (Kubernetes)']].forEach(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; fmt.appendChild(o); });
  const copy = btn('Copy');
  const refresh = btn('Refresh');
  bar.appendChild(fmt); bar.appendChild(copy); bar.appendChild(refresh); sec.appendChild(bar);

  const ta = document.createElement('textarea'); ta.className = 'yaml'; ta.readOnly = true; ta.spellcheck = false; sec.appendChild(ta);

  const fill = async () => {
    const endpoint = fmt.value === 'manifest' ? '/api/config/manifest' : '/api/config/yaml';
    const r = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(exportData()) });
    ta.value = r.ok ? await r.text() : 'Unable to render.';
  };
  copy.onclick = async () => { ta.select(); const ok = await copyText(ta.value); toast(ok ? 'Copied to clipboard.' : 'Could not copy — your browser blocked it (the text is selected, so Ctrl+C works).', ok); };
  refresh.onclick = fill;
  fmt.onchange = fill;

  sec.appendChild(buildImport());

  link.onclick = () => { activate(link, sec); fill(); };
}

// The other direction: paste a config (or a section of one) from somewhere else and apply it here.
function buildImport() {
  const wrap = el('div', { style: { marginTop: '22px' } });
  wrap.appendChild(el('h3', { text: 'Import', style: { margin: '4px 0', fontSize: '15px' } }));
  wrap.appendChild(el('div', {
    class: 'desc',
    text: 'Paste a config.yaml or an RpduConfig manifest, whole or in part. It loads into the form for you to review and save.',
  }));

  const bar = el('div', { class: 'sec-actions' });
  const mode = el('select')                     ;
  [
    ['merge', 'Merge — apply only what the paste mentions'],
    ['replace', 'Replace — the paste becomes the whole config'],
  ].forEach(([v, t]) => mode.appendChild(el('option', { value: v, text: t })));
  const apply = btn('Import', 'primary');
  const status = el('span', { class: 'desc', style: { margin: '0 0 0 8px' } });
  bar.append(mode, apply, status);
  wrap.appendChild(bar);

  const input = el('textarea', { class: 'yaml', spellcheck: false, placeholder: 'Paste config.yaml or an RpduConfig manifest here…' })                       ;
  wrap.appendChild(input);

  // Replace throws away everything the paste doesn't mention, which is worth saying before it happens.
  const note = el('div', { class: 'desc' });
  const describe = () => {
    note.textContent = mode.value === 'replace'
      ? 'Replace: any section the paste doesn’t mention goes back to its default — including PDUs, overrides and nodes you have here but not there.'
      : 'Merge: only settings in the paste change. Lists (nodes, links, labels) are replaced whole.';
  };
  mode.onchange = describe;
  describe();
  wrap.appendChild(note);

  apply.onclick = async () => {
    const yaml = input.value.trim();
    if (!yaml) { toast('Paste a configuration first.', false); return; }

    status.textContent = 'importing…';
    const r = await api('/api/config/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ Yaml: yaml, Mode: mode.value, Current: JSON.stringify(exportData()) }),
    });

    if (!r.body?.ok) {
      status.textContent = '';
      toast(r.body?.message || 'Import failed.', false);
      return;
    }

    // Load it into the form; the user reviews and saves like any other edit.
    state.data = r.body.config;
    build();
    const sections = (r.body.sections || []).join(', ');
    (r.body.notes || []).forEach((n        ) => toast(n, true));
    status.textContent = `applied ${sections || 'nothing'}`;
    toast(`Imported ${sections}. Review the tabs, then Save.`, true);
  };

  return wrap;
}

// ── sections/ha-energy.ts ───────────────────────────────────────
// Home Assistant Energy Mapping (#128): the EnergyDashboard settings + manual sync/clear actions.

function addHaEnergySection(nav     , sections     ) {
  const link = navLink(nav, "HA Energy Mapping", "▮");
  const sec = document.createElement('div'); sec.className = 'section'; sections.appendChild(sec);
  const h = document.createElement('h2'); h.textContent = 'Home Assistant Energy Mapping'; sec.appendChild(h);
  const d = document.createElement('div'); d.className = 'desc';
  d.textContent = 'Map the energy-flow hierarchy into Home Assistant’s Energy Dashboard (individual devices + their upstream device). Each tier is published to HA as an Energy sensor by the flow export, so enable “Export tiers to MQTT” (Energy Flow → Settings) and HA discovery for the full Grid → Panel → Circuit → PDU → outlet chain to appear. Settings persist with the main Save button; the buttons act immediately using the values below.';
  sec.appendChild(d);

  // The URL and token are Home Assistant's own, shared with everything else that talks to its API.
  const conn = ensure(state.data, 'HomeAssistant', {});
  const ha = ensure(conn, 'EnergyDashboard', {});

  const field = (label        , key        , type = 'text', placeholder = '', holder      = ha) => {
    const f = el('div', { class: 'field' });
    f.appendChild(el('label', { text: label }));
    const inp      = el('input', { type, placeholder });
    if (holder[key] != null) inp.value = holder[key];
    inp.onchange = () => { holder[key] = inp.value === '' ? null : inp.value; };
    f.appendChild(inp);
    return { f, inp };
  };
  const url = field('Home Assistant URL', 'Url', 'text', 'http://homeassistant.local:8123', conn);
  const token = field('Long-lived access token', 'Token', 'password', '', conn);
  const etype = field('Energy measurement type', 'EnergyMeasurementType', 'text', 'energy');

  const chkF = el('div', { class: 'field' });
  const chk      = el('input', { type: 'checkbox' }); chk.checked = !!ha.Enabled;
  chk.onchange = () => { ha.Enabled = chk.checked; };
  chkF.appendChild(el('label', { style: { fontWeight: '600' } }, chk, ' Enable periodic sync'));
  chkF.appendChild(el('div', { class: 'desc', text: 'Re-push the hierarchy automatically every few polls while enabled.' }));

  const grid = el('div', { class: 'grid' });
  grid.append(url.f, token.f, etype.f, chkF);
  sec.appendChild(grid);

  // What the export filter leaves out. Sync pushes what the MQTT export publishes, so a node the filter
  // drops never becomes an HA sensor and cannot be mapped — which on this page looked like the sync
  // quietly missing things, with nothing here even naming the filter.
  const filterBox = el('div', { style: { margin: '14px 0' } });
  const drawFilter = () => {
    filterBox.innerHTML = '';
    const flow = (state.data && state.data.EnergyFlow) || {};
    const f = flow.MqttExportTags || {};
    const inc           = f.Include || [];
    const exc           = f.Exclude || [];
    const nodes        = flow.Nodes || [];

    // Edited here rather than linked away to: this is the page where the consequence is visible, and the
    // filter has no home of its own — it is a field on the Configuration page among a hundred others.
    const editor = () => {
      const box = el('div', { style: { margin: '6px 0' } });
      const f2 = ensure(ensure(state.data, 'EnergyFlow', {}), 'MqttExportTags', {});
      const excArr = ensure(f2, 'Exclude', []);
      const row = el('div', { class: 'field' });
      row.appendChild(el('label', { text: 'Never export nodes tagged' }));
      row.appendChild(tagInput(excArr, { strict: true, onChange: drawFilter }));
      box.appendChild(row);
      box.appendChild(el('div', { class: 'desc', text:
        'Governs the whole MQTT export, which is how Home Assistant is fed — a node dropped here publishes '
        + 'no sensor at all. Prometheus and EmonCMS keep their own lists, so a node kept out of Home '
        + 'Assistant still reaches them. Save to apply.' }));
      if (!knownTags().length)
        box.appendChild(el('div', { class: 'desc', text: 'No tags defined yet — tag a node on the Nodes page first.' }));
      return box;
    };

    if (!inc.length && !exc.length) {
      filterBox.appendChild(el('h3', { text: 'What the export filter leaves out', style: { margin: '4px 0', fontSize: '15px' } }));
      filterBox.appendChild(el('div', { class: 'desc', text: 'Every node is exported — no tag filter is set.' }));
      filterBox.appendChild(editor());
      return;
    }

    // An untagged node fails a populated include list; a node carrying an excluded tag is always out.
    const tagsOf = (n     )           => n.Tags || [];
    const dropped = nodes.filter(n => {
      const t = tagsOf(n).map((x        ) => String(x).trim().toLowerCase());
      if (exc.some(e => t.includes(String(e).trim().toLowerCase()))) return true;
      return inc.length > 0 && !inc.some(i => t.includes(String(i).trim().toLowerCase()));
    });

    filterBox.appendChild(el('h3', { text: 'What the export filter leaves out', style: { margin: '4px 0', fontSize: '15px' } }));
    const line = el('div', { class: 'desc' });
    if (inc.length) line.appendChild(el('span', { text: `Only nodes tagged ${inc.join(', ')} are exported. ` }));
    if (exc.length) line.appendChild(el('span', { text: `Nodes tagged ${exc.join(', ')} are never exported.` }));
    filterBox.appendChild(line);
    filterBox.appendChild(editor());

    if (!dropped.length) {
      filterBox.appendChild(el('div', { class: 'desc', text: 'No configured node is currently excluded.' }));
    } else {
      filterBox.appendChild(el('div', { class: 'ov-note warn', style: { marginTop: '8px' } },
        el('span', { class: 'ov-alert-icon', text: '⚠' }),
        el('div', {},
          el('div', { class: 'ov-alert-title', text: `${dropped.length} node${dropped.length === 1 ? '' : 's'} will not reach Home Assistant` }),
          el('div', { class: 'desc', text: 'They publish no MQTT sensor, so Sync cannot map them and any entity they '
                                         + 'already created in Home Assistant is retired.' }),
          el('div', { style: { marginTop: '6px' } },
            ...dropped.map((n     ) => el('div', { class: 'desc', style: { margin: '1px 0' },
              text: `${n.Label || n.Id}  (${n.Id})${(n.Tags || []).length ? '  · ' + (n.Tags || []).join(', ') : '  · untagged'}` }))))));
    }

    // Derived PDU/outlet nodes carry no Tags of their own; their tags come from rules.
    const rules        = flow.AutoTags || [];
    if (rules.length)
      filterBox.appendChild(el('div', { class: 'desc', style: { marginTop: '6px' },
        text: `${rules.length} auto-tag rule${rules.length === 1 ? '' : 's'} also tag PDUs and outlets, so the filter `
            + 'applies to them too — they are not listed here because they come from what the bridge polls.' }));
  };
  drawFilter();
  sec.appendChild(filterBox);

  const bar = el('div', { class: 'sec-actions' });
  const syncBtn = btn('Sync now', 'primary');
  const clearBtn = btn('Clear energy dashboard', 'danger');
  bar.append(syncBtn, clearBtn); sec.appendChild(bar);
  sec.appendChild(el('div', { class: 'desc', text: 'Also Save (main button) so the periodic sync uses these settings.' }));

  syncBtn.onclick = async () => {
    toast('Syncing to Home Assistant…', true);
    const r = await api('/api/ha-energy/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: url.inp.value.trim(), token: token.inp.value, energyMeasurementType: etype.inp.value.trim() }) });
    toast(r.body.message || (r.ok ? 'Done.' : 'Failed.'), r.ok && r.body.ok);
  };
  clearBtn.onclick = async () => {
    if (!confirm('Clear ALL devices from Home Assistant’s Energy Dashboard?\n\nThis removes every entry in the dashboard’s device list — including any you added manually. You can re-add the hierarchy with “Sync now”.')) return;
    toast('Clearing the Energy Dashboard…', true);
    const r = await api('/api/ha-energy/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: url.inp.value.trim(), token: token.inp.value }) });
    toast(r.body.message || (r.ok ? 'Done.' : 'Failed.'), r.ok && r.body.ok);
  };
  link.onclick = () => activate(link, sec);
}

// ── sections/ha-cleanup.ts ──────────────────────────────────────
// The two Home Assistant cleanups that "Clear discovery" cannot do, rendered on the Home Assistant page
// beside the discovery buttons they belong with.
//
// Both list what they found — names and identifiers — before anything happens. A bare confirm() with a count
// is not enough here: deleting registry entries out of someone's Home Assistant is not undoable from this
// side, and the identifiers are what let you recognise a device from an older naming scheme as genuinely
// dead rather than merely unfamiliar.

function addDiscoveryCleanup(sec     ) {
  // ---- Retained configs for tiers this build would no longer publish ----
  sec.appendChild(el('h3', { text: 'Orphaned discovery configs', style: { margin: '20px 0 4px' } }));
  sec.appendChild(el('div', { class: 'desc' },
    'Discovery messages are retained, so a config outlives what it described — an outlet that gained its own '
    + 'native energy sensor, a renamed node, a deleted tier. This finds configs published under this project’s '
    + 'own prefix that the current setup would no longer publish, and retracts them. Live devices are left '
    + 'alone, and nothing belonging to another integration is ever listed or touched.'));

  const orphanOut = el('div', { class: 'desc' })               ;
  const orphanFind = btn('Find orphaned configs');
  const orphanClear = btn('Clear them', 'danger');
  orphanClear.disabled = true;
  sec.appendChild(el('div', { class: 'sec-actions' }, orphanFind, orphanClear));
  sec.appendChild(orphanOut);

  const showOrphans = (topics          ) => {
    orphanOut.innerHTML = '';
    orphanClear.disabled = !topics.length;
    if (!topics.length) { orphanOut.textContent = 'Nothing orphaned — every retained discovery config still matches something that exists.'; return; }
    orphanOut.appendChild(el('div', { text: `${topics.length} orphaned config(s) would be cleared:` }));
    const list = el('ul', { style: { margin: '4px 0 0 18px' } });
    topics.forEach(t => list.appendChild(el('li', { text: t, style: { fontFamily: 'var(--mono)', fontSize: '11px' } })));
    orphanOut.appendChild(list);
  };

  orphanFind.onclick = async () => {
    orphanOut.textContent = 'Looking…';
    const r = await api('/api/ha/orphans');
    if (!r.body?.ok) { orphanOut.textContent = 'Could not check: ' + (r.body?.message || 'unknown error'); return; }
    showOrphans(r.body.topics || []);
  };
  orphanClear.onclick = async () => {
    orphanClear.disabled = true;
    const r = await api('/api/ha/orphans/clear', { method: 'POST' });
    if (!r.body?.ok) { toast('Could not clear: ' + (r.body?.message || 'unknown error'), false); return; }
    toast(`Cleared ${r.body.cleared} orphaned config(s).`, true);
    showOrphans([]);
  };

  // ---- Devices Home Assistant still lists whose config is already gone ----
  sec.appendChild(el('h3', { text: 'Stale Home Assistant device registrations', style: { margin: '20px 0 4px' } }));
  sec.appendChild(el('div', { class: 'desc' },
    'Home Assistant keeps a device even after its discovery message is gone, so devices from earlier versions '
    + '— an outlet named under an older scheme, a tier since removed — linger in the UI with no way to clear '
    + 'them over MQTT: there is no config left to retract. This lists ones belonging to this project that have '
    + 'no entities left at all, and deletes them through Home Assistant’s own API. A device that still has '
    + 'entities is live and is never listed; nothing from another integration is either.'));

  const devOut = el('div', { class: 'desc' })               ;
  const devFind = btn('Find stale devices');
  const devDelete = btn('Delete them', 'danger');
  devDelete.disabled = true;
  sec.appendChild(el('div', { class: 'sec-actions' }, devFind, devDelete));
  sec.appendChild(devOut);

  let lastDevices        = [];
  const showDevices = (devices       ) => {
    lastDevices = devices;
    devOut.innerHTML = '';
    devDelete.disabled = !devices.length;
    if (!devices.length) { devOut.textContent = 'Nothing stale — every device of ours in Home Assistant still has live entities.'; return; }
    devOut.appendChild(el('div', { text: `${devices.length} stale device(s) would be deleted from Home Assistant:` }));
    const list = el('ul', { style: { margin: '4px 0 0 18px' } });
    devices.forEach((d     ) => list.appendChild(el('li', {},
      el('span', { text: d.name || '(unnamed)' }),
      el('span', { style: { color: 'var(--faint)', fontFamily: 'var(--mono)', fontSize: '11px' }, text: '  ' + (d.identifiers || []).join(', ') }))));
    devOut.appendChild(list);
  };

  devFind.onclick = async () => {
    devOut.textContent = 'Asking Home Assistant…';
    const r = await api('/api/ha/devices/stale');
    if (!r.body?.ok) { devOut.textContent = 'Could not check: ' + (r.body?.message || 'unknown error'); return; }
    showDevices(r.body.devices || []);
  };
  devDelete.onclick = async () => {
    if (!confirm('Delete these devices from Home Assistant? They have no entities left, and anything still live '
      + 'is never listed — discovery re-creates a device if it comes back.')) return;

    // Deleted in batches so the count is the truth rather than an animation. Each device is a WebSocket
    // round trip to Home Assistant, so thirty-odd of them takes long enough that a spinner with nothing
    // behind it is indistinguishable from a hang.
    const ids = lastDevices.map((d     ) => d.id).filter(Boolean);
    const total = ids.length;
    devDelete.disabled = true;
    devFind.disabled = true;
    devOut.innerHTML = '';
    const label = el('div', { text: `Deleting 0 of ${total}…` });
    const bar = el('div', { class: 'progress' }, el('span', { style: { width: '0%' } }));
    devOut.appendChild(label); devOut.appendChild(bar);

    let done = 0, removed = 0, failed = '';
    for (let i = 0; i < ids.length; i += 5) {
      const batch = ids.slice(i, i + 5);
      const r = await api('/api/ha/devices/stale/delete', { method: 'POST', body: JSON.stringify({ ids: batch }) });
      if (!r.body?.ok) { failed = r.body?.message || 'unknown error'; break; }
      removed += r.body.deleted || 0;
      done += batch.length;
      label.textContent = `Deleting ${done} of ${total}…`;
      (bar.firstChild               ).style.width = Math.round((done / total) * 100) + '%';
    }

    devFind.disabled = false;
    if (failed) { toast('Stopped after ' + removed + ': ' + failed, false); devOut.textContent = `Deleted ${removed} of ${total} before failing: ${failed}`; return; }
    toast(`Deleted ${removed} stale device(s) from Home Assistant.`, true);
    showDevices([]);
  };
}

// ── sections/home.ts ────────────────────────────────────────────
// Landing/status page (#186): a red / amber / green board for the bridge and everything it talks to.
// The verdicts come from the Status board via /api/status — this file only renders them. Deciding
// what "stale" or "waiting" means lives with the component that knows, not in the browser.

function addHomeSection(nav     , sections     ) {
  const link = navLink(nav, "Status", "◈");
  const sec = document.createElement('div'); sec.className = 'section'; sections.appendChild(sec);
  sec.appendChild(el('h2', { text: 'Status' }));
  sec.appendChild(el('div', { class: 'desc', text: 'Where your readings come from, the broker, and where they are sent. Green = healthy, amber = degraded or waiting, red = broken, grey = not configured.' }));

  const bar = el('div', { class: 'sec-actions' });
  const refresh = btn('Refresh');
  bar.appendChild(refresh); sec.appendChild(bar);
  const grid = el('div', { class: 'status-grid' }); sec.appendChild(grid);

  // The dot/badge class per level; 'off' has no class (grey is the default).
  const dotClass      = { good: 'good', warn: 'warn', bad: 'bad', off: '' };

  const card = (cls        , title        , stateText        , detail                ) => {
    const c = el('div', { class: 'status-card' });
    const head = el('div', { class: 'status-head' });
    head.appendChild(el('span', { class: 'dot' + (cls ? ' ' + cls : '') }));
    head.appendChild(el('b', { text: title }));
    head.appendChild(el('span', { class: 'status-state' + (cls ? ' ' + cls : ''), text: stateText }));
    c.appendChild(head);
    c.appendChild(el('div', { class: 'desc', text: detail || '' }));
    return c;
  };

  const ago = (s        ) => s < 90 ? s + 's ago' : Math.round(s / 60) + 'm ago';
  const uptime = (s        ) => { s = Math.floor(s || 0); const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return 'up ' + (d ? d + 'd ' : '') + (h ? h + 'h ' : '') + m + 'm'; };

  // A card's detail is the static part plus, where the board asked for it, the aged instant it carries.
  const detailOf = (c     ) => {
    const parts           = [];
    if (c.detail) parts.push(c.detail);
    if (c.eventUtc && c.age && c.age !== 'none') {
      const secs = Math.max(0, (Date.now() - new Date(c.eventUtc).getTime()) / 1000);
      parts.push(c.age === 'uptime' ? uptime(secs) : ago(Math.round(secs)));
    }
    return parts.join(' ');
  };

  // What each card said last time, so a card whose verdict actually moved can be flashed. Without it a
  // pushed update is indistinguishable from no update at all.
  const lastState = new Map                ();

  const render = (body     ) => {
    const cards = (body && body.cards) || [];
    grid.innerHTML = '';

    if (!cards.length) {
      grid.appendChild(card('warn', 'Status', 'Waiting', 'No component has reported yet'));
      lastState.clear();
      return;
    }
    cards.forEach((c     ) => {
      const node = card(dotClass[c.level] ?? '', c.title, c.state, detailOf(c));
      const sig = c.level + '/' + c.state;
      if (lastState.has(c.id) && lastState.get(c.id) !== sig) node.classList.add('flash');
      lastState.set(c.id, sig);
      grid.appendChild(node);
    });
  };

  const load = async () => render((await api('/api/status/board')).body);

  refresh.onclick = () => load();
  // The board is pushed from the server (#281) while this tab is on screen. The timer stays as the
  // fallback for when the stream isn't up — it does nothing while it is.
  liveWhileActive(sec, () => 'board', render);
  setInterval(() => { if (sec.classList.contains('active') && !realtimeLive() && !busyInSection(sec)) load(); }, 10000);
  link.onclick = () => { activate(link, sec); load(); };
  return { link, load };
}

// ── sections/plugins.ts ─────────────────────────────────────────
// System › Plugins: a switch per plugin found. Off means it is not loaded at the next start.

function addPluginsSection(nav     , sections     ) {
  const link = navLink(nav, 'Plugins', '⧉');
  link.dataset.section = 'DisabledPlugins';
  const sec = el('div', { class: 'section' }); sections.appendChild(sec);
  sec.appendChild(el('h2', { text: 'Plugins' }));
  const text = el('input', { type: 'text', placeholder: 'Filter plugins…', 'aria-label': 'Filter plugins' })                    ;
  const kinds = new Set        ();
  let wanted = '';
  const count = el('span', { class: 'ld-count' });
  const kindBar = el('div', { class: 'ld-toolbar', role: 'group', 'aria-label': 'Kind' });
  for (const [key, name] of KINDS) {
    const box = el('input', { type: 'checkbox', value: key })                    ;
    box.onchange = () => { if (box.checked) kinds.add(key); else kinds.delete(key); render(); };
    kindBar.appendChild(el('label', {}, box, name));
  }
  const stateBar = el('div', { class: 'ld-toolbar', role: 'radiogroup', 'aria-label': 'State' });
  for (const name of ['', 'Loaded', 'Not loaded', 'Failed']) {
    const radio = el('input', { type: 'radio', name: 'plugin-state', value: name })                    ;
    radio.checked = name === wanted;
    radio.onchange = () => { wanted = name; render(); };
    stateBar.appendChild(el('label', {}, radio, name || 'All'));
  }
  sec.append(el('div', { class: 'ld-toolbar' }, text, count), kindBar, stateBar);
  const list = el('div'); sec.appendChild(list);

  // Off-by-default plugins load only when listed in EnabledPlugins.
  const listOf = (p     ) => p.defaultOff ? 'EnabledPlugins' : 'DisabledPlugins';
  const listed = (p     ) => (state.data[listOf(p)] || []).some((k        ) => k.toLowerCase() === p.key.toLowerCase());
  const isOff = (p     ) => p.defaultOff ? !listed(p) : listed(p);
  const setOff = (p     , off         ) => {
    const name = listOf(p);
    const keep = (state.data[name] || []).filter((k        ) => k.toLowerCase() !== p.key.toLowerCase());
    state.data[name] = off !== !!p.defaultOff ? [...keep, p.key] : keep;
    refreshDirty();
  };

  let plugins        = [];
  const matches = (p     ) => {
    const f = text.value.trim().toLowerCase();
    return (!f || `${p.name} ${p.key} ${p.description || ''}`.toLowerCase().includes(f))
      && (!kinds.size || KINDS.some(([key, , caps]) => kinds.has(key) && caps.some(c => (p.capabilities || []).includes(c))))
      && (!wanted || stateOf(p) === wanted);
  };

  const render = () => {
    list.innerHTML = '';
    const shown = plugins.filter(matches);
    count.textContent = `${shown.length} of ${plugins.length}`;
    if (!plugins.length) { list.appendChild(el('div', { class: 'desc', text: 'No plugins found.' })); return; }
    if (!shown.length) { list.appendChild(el('div', { class: 'desc', text: 'No matching plugins.' })); return; }
    for (const p of shown) {
      const input      = el('input', { type: 'checkbox', class: 'switch' });
      input.checked = !isOff(p);
      const label = el('span', { class: 'switch-state', text: input.checked ? 'On' : 'Off' });
      input.onchange = () => { setOff(p, !input.checked); label.textContent = input.checked ? 'On' : 'Off'; };
      const meta = [p.version, p.bundled ? 'Bundled' : 'External', stateOf(p) === 'Failed' ? 'Failed: ' + p.error : stateOf(p)]
        .filter(Boolean).join(' · ');
      const f = el('div', { class: 'field' }, el('label', { text: p.name }));
      if (p.description) f.appendChild(el('div', { class: 'desc', text: p.description }));
      const provides = capabilityText(p.capabilities);
      if (provides) f.appendChild(el('div', { class: 'desc', text: 'Provides: ' + provides }));
      f.append(el('div', { class: 'desc', text: meta }), el('label', { class: 'switch-wrap' }, input, label));
      f.dataset.path = listOf(p) + '.' + p.key;
      list.appendChild(f);
    }
  };

  text.oninput = render;

  link.onclick = async () => {
    activate(link, sec);
    try { const r = await api('/api/plugins'); plugins = Array.isArray(r.body) ? r.body : []; }
    catch { plugins = []; }
    render();
  };
}

const stateOf = (p     )         => p.disabled ? 'Not loaded' : p.error ? 'Failed' : 'Loaded';

// Key, label, and the capabilities that count as it.
const KINDS                               = [
  ['source', 'Sources', ['device', 'values']], ['destination', 'Destinations', ['destination']], ['history', 'History', ['history']],
  ['control', 'Outlet control', ['control']], ['pages', 'GUI pages', ['pages']],
];

// The capabilities worth naming, most important first.
const CAPABILITIES                     = [
  ['device', 'PDU source'], ['values', 'Node value source'], ['destination', 'Destination'], ['history', 'History provider'],
  ['control', 'Outlet control'], ['pages', 'GUI pages'],
];

function capabilityText(caps           = [])         {
  return CAPABILITIES.filter(([key]) => caps.includes(key)).map(([, text]) => text).join(', ');
}

// ── sections/features.ts ────────────────────────────────────────
// Which setting turns each capability on, and how to reach a section's page.
//
// The switches themselves are not edited in the GUI: a feature is turned on in the configuration file, or
// in the deployment's values, where the service, volume or port it needs is declared beside it. The server
// marks the one setting that turns each capability on ([FeatureToggle]) so a page can say where its switch
// is, and so the nav can hide a page for something that is off.
function featureToggle(node     )             {
  if (node?.type !== 'object') return null;
  return (node.properties || []).find((p     ) => p.isFeatureToggle) || null;
}

/// Jump to a feature's own settings page. Nav links carry the schema key they edit, so this finds the page
/// without a second table of where things live.
function jumpToSection(key        ) {
  const links        = Array.from(document.querySelectorAll('nav a'));
  const link = links.find(a => a.dataset && a.dataset.section === key);
  if (link) link.click();
}

// ── sections/pdu-tags.ts ────────────────────────────────────────
// PDU tags: default tags for every PDU and outlet, and each one's own, kept as the EnergyFlow tag rules.

/// A tag box for the rule whose pattern is exactly `match`; the rule exists only while it carries a tag.
function ruleTags(match        ) {
  const rules = () => ensure(ensure(state.data, 'EnergyFlow', {}), 'AutoTags', []);
  const find = () => rules().find((x     ) => String(x.Match || '').trim().toLowerCase() === match.toLowerCase());
  const arr           = [...(find()?.Tags || [])];
  return tagInput(arr, {
    placeholder: 'add tag',
    onChange: () => {
      const list = rules();
      const rule = find();
      if (!arr.length) { if (rule) list.splice(list.indexOf(rule), 1); }
      else if (rule) rule.Tags = [...arr];
      else list.push({ Match: match, Tags: [...arr] });
      refreshDirty();
    },
  });
}

/// The tags panel for the PDU page, and the load that reads the discovered PDUs and outlets into it.
function renderPduTags()                                                 {
  const box = el('div', { class: 'pdu-tags', style: { margin: '18px 0' } });
  let devices               = null;

  const row = (name        , id        , indent = false) => el('tr', {},
    el('td', { text: name, style: indent ? { paddingLeft: '22px' } : {} }), el('td', { class: 'desc', text: id }), el('td', {}, ruleTags(id)));

  const draw = () => {
    box.innerHTML = '';
    box.appendChild(el('h3', { text: 'Tags', style: { margin: '4px 0', fontSize: '15px' } }));
    box.appendChild(el('div', { class: 'desc', text:
      'Tags for what the PDUs report. Every PDU and every outlet can carry default tags, and each one its own '
      + 'on top of them. Patterns covering part of a PDU are on the Nodes page, and every tag is listed on the '
      + 'Tags page. Circuits are not nodes in the energy flow, so they cannot carry tags yet.' }));

    const defaults = el('table', { class: 'ld' });
    defaults.appendChild(el('thead', {}, el('tr', {}, el('th', { text: 'Applies to' }), el('th', { text: 'Default tags' }))));
    const dbody = el('tbody');
    ([['All PDUs', 'pdu:*'], ['All outlets', 'outlet:*']]                      ).forEach(([name, match]) =>
      dbody.appendChild(el('tr', {}, el('td', { text: name }), el('td', {}, ruleTags(match)))));
    defaults.appendChild(dbody);
    box.appendChild(defaults);

    if (!devices?.length) {
      box.appendChild(el('div', { class: 'desc', style: { marginTop: '8px' },
        text: 'No PDU or outlet has been reported yet, so there is nothing to tag individually.' }));
      return;
    }
    const items = el('table', { class: 'ld', style: { marginTop: '10px' } });
    items.appendChild(el('thead', {}, el('tr', {}, el('th', { text: 'PDU or outlet' }), el('th', { text: 'ID' }), el('th', { text: 'Its own tags' }))));
    const ibody = el('tbody');
    devices.forEach((d     ) => {
      ibody.appendChild(row(d.label || d.id, d.id));
      (d.outlets || []).forEach((o     ) => ibody.appendChild(row(o.label || o.id, o.id, true)));
    });
    items.appendChild(ibody);
    box.appendChild(items);
  };

  const load = async () => {
    try {
      const r      = await api('/api/tag-nodes');
      devices = r?.body?.ok ? r.body.devices : null;
    } catch { devices = null; }
    draw();
  };

  draw();
  return { el: box, load };
}

// ── plugin-pages.ts ─────────────────────────────────────────────
// Plugin-provided GUI pages, mounted on first open.

let pluginPages               = [];
/** Ids of the integrations running in this process. */
let integrationIds = new Set        ();

async function loadPluginPages() {
  try {
    const r = await api('/api/integrations');
    integrationIds = new Set((r.body?.integrations || []).map((i     ) => i.id));
    pluginPages = (r.body?.integrations || []).flatMap((i     ) =>
      (i.pages || []).map((p     ) => ({ ...p, integration: i.id })));
    setManagedRules((r.body?.integrations || []).flatMap((i     ) => (i.managedNodes || []).map((m     ) => ({ ...m, integration: i.id }))));
  } catch { pluginPages = []; }
}

/// A page's mount function, with its styles loaded.
async function fetchPluginPage(integration        , id        )                                            {
  const base = `/api/integrations/${encodeURIComponent(integration)}/pages/${encodeURIComponent(id)}`;
  const [js, css] = await Promise.all([fetch(base + '.js', { cache: 'no-cache' }).then(r => r.ok ? r.text() : Promise.reject(new Error('HTTP ' + r.status))),
    fetch(base + '.css', { cache: 'no-cache' }).then(r => r.ok ? r.text() : '')]);
  if (css) (document.head ?? document.body).appendChild(el('style', { text: css }));
  return new Function(js)();
}

const pluginPageHost = () => ({ api, btn, el, ensure, toast, state, refreshDirty, saveConfig, openHistorySheet, busyInSection, timelineStrip, stepToFit,
  openSheet, closeSheet, svgEl, formatMeasure, sparkline, analyse, circuitSession, searchSelect, choiceLine, choiceHelp, schemaAt, makeMenu, saveFile, tagInput, busyButton,
  pdf: { document: pdfDocument, page: pdfPage, textWidth: pdfTextWidth, wrap: pdfWrap },
  followRange, rangeMoment, goLive: () => setRange(LIVE),
  pages: () => pluginPages,
  temp: { unit: tempUnit, to: toTemp, from: fromTemp, fmt: fmtTemp } });

function pluginPageTool(p            ) {
  return (nav     , sections     ) => {
    const link = navLink(nav, p.title, p.icon || '•');
    if (p.configSection) link.dataset.section = p.configSection;
    const sec = el('div', { class: 'section' });
    sections.appendChild(sec);
    let page      = null;
    const mount = async () => {
      if (page) return;
      try {
        page = (await fetchPluginPage(p.integration, p.id))(sec, pluginPageHost()) || {};
      } catch (e     ) {
        sec.textContent = '';
        sec.append(el('h2', { text: p.title }), el('div', { class: 'desc', text: `${p.title} could not be loaded: ${e?.message || e}` }));
      }
    };
    link.onclick = async () => {
      activate(link, sec);
      const first = !page;
      await mount();
      // A page mounted late still gets the header's time.
      if (first) try { window.dispatchEvent?.(new CustomEvent('rpdu:activate')); } catch { /* no CustomEvent */ }
      page?.show?.();
    };
    return { link, sec };
  };
}

// ── full-page.ts ────────────────────────────────────────────────
// Full-screen plugin pages.

/// "{integration}/{page}" when this address is a plugin page.
const fullPageId = ()         => (document.querySelector?.('meta[name="full-page"]')       )?.content || '';

/// Flow with fixed settings.
function flowView(into     , fixed           ) {
  const page = addFlowSection(el('nav'), el('div'), fixed);
  page.sec.classList.add('flow-fixed');
  into.appendChild(page.sec);
  return page;
}

/// Another plugin's page with `fixed` settings.
async function pluginView(into     , integration        , id        , fixed                        ) {
  const mount = await fetchPluginPage(integration, id);
  const sec = el('div', { class: 'section active' });
  into.appendChild(sec);
  const page = mount(sec, { ...pluginPageHost(), fixed, followRange: undefined, timelineStrip: undefined });
  page?.show?.();
  return page;
}

async function startFullPage(address        ) {
  const [integration, id] = address.split('/');
  state.viewer = true;
  state.data = {};
  document.documentElement.classList.add('viewer');
  document.body.innerHTML = '';
  const root = el('div', { class: 'full-page-root' });
  document.body.appendChild(root);
  try {
    (await fetchPluginPage(integration, id))(root, { ...pluginPageHost(), subscribeLive, realtimeLive, onRealtimeState, SOURCE_COLOR, formatNum,
      energy: { homeEnergy, selfSufficiencyPct, netSelfProducedPct, shareBand, sumKnown }, flowView, pluginView });
  } catch (e     ) { root.textContent = `This page could not be loaded: ${e?.message || e}`; }
}

// ── config-form.ts ──────────────────────────────────────────────
// Schema-driven config form, nav, and build().

async function fetchChoices(path        )                              {
  try {
    const r      = await api(path);
    const b = r?.body;
    const list = Array.isArray(b) ? b : Array.isArray(b?.result) ? b.result : (b?.choices || b?.result?.choices || []);
    return list.map((c     ) => Array.isArray(c) ? [String(c[0]), String(c[1] ?? c[0])] : [String(c), String(c)]);
  } catch { return []; }
}

/// A searchable picker whose choices load later.
function choicePicker(current              , set                     )      {
  const wrap      = el('div', { class: 'choice-pick' });
  let disabled = false;
  const draw = (choices                    ) => {
    const cur = current();
    const list = [{ value: '', label: '(none)' }, ...choices.map(([value, label]) => ({ value, label }))];
    if (cur && !choices.some(([v]) => v === cur)) list.push({ value: cur, label: cur + ' — not recognised' });
    const pick = searchSelect(list, cur, set);
    pick.querySelector('.ss-btn').disabled = disabled;
    wrap.innerHTML = '';
    wrap.appendChild(pick);
  };
  wrap.addEventListener('change', (e       ) => { if (e.target !== wrap) e.stopPropagation(); });
  wrap.fill = draw;
  Object.defineProperty(wrap, 'disabled', { get: () => disabled, set: (d         ) => { disabled = d; const b = wrap.querySelector('.ss-btn'); if (b) b.disabled = d; } });
  draw([]);
  return wrap;
}

/// A dropdown whose last choice, Other, opens a text box.
function customChoice(node     , obj     )      {
  const OTHER = '__other';
  const labels = node.enumLabels || {};
  const known           = node.enumValues || [];
  const value = String(obj[node.key] ?? node.default ?? '');
  const select      = el('select', {}, ...known.map(v => el('option', { value: v, text: labels[v] ?? v, title: choiceHelp(node, v) })), el('option', { value: OTHER, text: 'Other…' }));
  const text      = el('input', { type: 'text', placeholder: node.default ?? '' });
  select.value = known.includes(value) ? value : OTHER;
  text.value = known.includes(value) ? '' : value;
  const save = () => {
    show(text, select.value === OTHER);
    obj[node.key] = (select.value === OTHER ? text.value.trim() : select.value) || undefined;
    refreshDirty();
  };
  select.onchange = () => { save(); if (select.value === OTHER) text.focus(); };
  text.oninput = text.onchange = save;
  show(text, select.value === OTHER);
  const wrap      = el('div', { class: 'custom-choice' }, select, text);
  Object.defineProperty(wrap, 'value', { get: () => select.value });
  return wrap;
}

function scalarInput(node     , obj     )      {
  const touched = () => refreshDirty();
  let el     ;
  if (node.type === 'bool') {
    el = document.createElement('input'); el.type = 'checkbox'; el.className = 'switch'; el.checked = !!(obj[node.key] ?? node.default);
    el.onchange = () => { obj[node.key] = el.checked; touched(); };
  } else if (node.choicesFrom) {
    el = choicePicker(() => obj[node.key] == null ? '' : String(obj[node.key]),
      v => { obj[node.key] = v === '' ? undefined : v; touched(); });
    fetchChoices(node.choicesFrom).then(el.fill);
  } else if (node.type === 'enum' && node.customValue) {
    el = customChoice(node, obj);
  } else if (node.type === 'enum') {
    el = document.createElement('select');
    // A blank choice means unset; leave the field out.
    const choices           = (node.enumValues || []).slice();
    // Keep an unrecognised saved value on the list.
    const current = obj[node.key];
    if (current != null && current !== '' && !choices.includes(String(current))) choices.push(String(current));
    choices.forEach((v        ) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = v === '' ? (node.default ? `(default: ${node.enumLabels?.[node.default] ?? node.default})` : '(default)') : (node.enumLabels?.[v] ?? v) + ((node.enumValues || []).includes(v) ? '' : ' — not recognised');
      o.title = choiceHelp(node, v);
      el.appendChild(o);
    });
    if (obj[node.key] != null) el.value = obj[node.key];
    el.onchange = () => { obj[node.key] = el.value === '' ? undefined : el.value; touched(); };
  } else if (node.type === 'int' || node.type === 'double') {
    el = document.createElement('input'); el.type = 'number'; if (node.type === 'double') el.step = 'any';
    if (node.min != null) el.min = node.min; if (node.max != null) el.max = node.max;
    if (obj[node.key] != null) el.value = obj[node.key];
    else if (node.default != null) el.value = node.default;
    if (node.default != null) el.placeholder = node.default;
    // Validated while typing; empty resets to the default.
    el.oninput = el.onchange = () => {
      obj[node.key] = el.value !== '' ? Number(el.value) : node.default != null ? undefined : null;
      touched();
    };
  } else {
    el = document.createElement('input'); el.type = node.type === 'password' ? 'password' : 'text';
    if (obj[node.key] != null) el.value = obj[node.key];
    el.onchange = () => { obj[node.key] = el.value === '' ? null : el.value; touched(); };
  }
  // Read-only settings (schema notEditableReason).
  if (node.notEditableReason) {
    el.disabled = true;
    el.title = node.notEditableReason;
  }
  return el;
}

function switchWrap(input     ) {
  const label = el('span', { class: 'switch-state', text: input.checked ? 'On' : 'Off' });
  const wrap = el('label', { class: 'switch-wrap' }, input, label);
  const sync = () => label.textContent = input.checked ? 'On' : 'Off';
  const prior = input.onchange;
  input.onchange = (e     ) => { prior?.(e); sync(); };
  return wrap;
}

// Render an object's properties. `path` is its place in the config.
function renderObjectBody(properties       , target     , container     , path           = []) {
  const isComplex = (c     ) => c.type === 'object' || c.type === 'list' || c.type === 'dictionary';
  properties = (properties || []).filter(c => !c.hidden);
  const scalars = properties.filter(c => !isComplex(c));
  const complex = properties.filter(isComplex);
  const fields = new Map             ();

  // Grouped settings share a box, in order of appearance.
  const into = (list       , host     ) => {
    const grid = document.createElement('div'); grid.className = 'grid';
    list.forEach(child => {
      renderNode(child, target, grid, path);
      fields.set(child.key, grid.children[grid.children.length - 1]);
    });
    host.appendChild(grid);
  };

  const loose = scalars.filter(c => !c.group);
  if (loose.length) into(loose, container);

  const groups           = [];
  scalars.forEach(c => { if (c.group && !groups.includes(c.group)) groups.push(c.group); });
  groups.forEach(name => {
    const box = document.createElement('fieldset'); box.className = 'setting-group';
    const legend = document.createElement('legend'); legend.textContent = name; box.appendChild(legend);
    into(scalars.filter(c => c.group === name), box);
    container.appendChild(box);
  });

  complex.forEach(child => {
    renderNode(child, target, container, path);
    fields.set(child.key, container.children[container.children.length - 1]);
  });
  wireVisibility(properties, target, fields);
}

// Shown only for given values of another setting (schema visibleWhen).
function wireVisibility(props       , target     , fields                  ) {
  props.filter(p => p.visibleWhen).forEach(p => {
    const field = fields.get(p.key);
    if (!field) return;
    // Unset means the deciding setting is at its default.
    const decider = props.find((x     ) => x.key === p.visibleWhen.key);
    const sync = () => {
      const cur = target[p.visibleWhen.key] ?? decider?.default ?? '';
      show(field, p.visibleWhen.values.includes(String(cur)));
    };
    sync();
    visibilitySyncs.push(sync);
  });
}

// Re-checks for every conditional field; rebuilt with the form.
let visibilitySyncs                 = [];
let visibilityOff      = null;
const runVisibilitySyncs = () => visibilitySyncs.forEach(s => s());

// Update hidden nav entries on page change.
window.addEventListener?.('rpdu:activate', runVisibilitySyncs);

function show(elm     , on         ) { elm.classList[on ? 'remove' : 'add']('is-hidden'); }

/// "PreferEmonCms" to "Prefer EmonCMS".
function humanise(value        ) {
  return value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\bEmon\s*Cms\b/gi, 'EmonCMS')
    .replace(/^./, c => c.toUpperCase());
}

/// A radio group with a tooltip per choice.
function radioGroup(node     , obj     ) {
  const wrap = document.createElement('div');
  wrap.className = 'radio-group';
  const name = `r${Math.random().toString(36).slice(2)}`;
  const current = () => String(obj[node.key] ?? node.default ?? (node.enumValues || [])[0] ?? '');
  (node.enumValues || []).forEach((v        , i        ) => {
    const why = (node.enumDescriptions || [])[i] || '';
    const lab = document.createElement('label');
    lab.className = 'radio';
    const input = document.createElement('input');
    input.type = 'radio'; input.name = name; input.value = v;
    input.checked = current() === v;
    input.onchange = () => { if (input.checked) { obj[node.key] = v; refreshDirty(); runVisibilitySyncs(); } };
    const text = document.createElement('span'); text.textContent = node.enumLabels?.[v] ?? humanise(v);
    lab.appendChild(input); lab.appendChild(text);
    // Info mark carrying the choice's explanation.
    if (why) {
      const hint = document.createElement('span');
      hint.className = 'hint'; hint.textContent = 'ⓘ'; hint.title = why;
      lab.appendChild(hint);
    }
    wrap.appendChild(lab);
  });
  return wrap;
}

/// Render one schema section's settings into another page.
function renderSettingsOf(key        , container     ) {
  const node = (state.schema || []).find((n     ) => n.key === key);
  if (!node?.properties) return;
  renderObjectBody(node.properties, ensure(state.data, key, {}), container, [key]);
}

function renderNode(node     , obj     , container     , path           = []) {
  const here = [...path, node.key];
  if (node.type === 'object') {
    const target = ensure(obj, node.key, {});
    const fs = document.createElement('fieldset');
    const lg = document.createElement('legend'); lg.textContent = node.label; fs.appendChild(lg);
    if (node.description) { const d = document.createElement('div'); d.className = 'desc'; d.textContent = node.description; fs.appendChild(d); }
    const body = node.resettable ? document.createElement('div') : fs;
    renderObjectBody(node.properties, target, body, here);
    if (node.resettable) {
      fs.appendChild(body);
      const reset = btn('Reset to defaults');
      reset.onclick = () => {
        for (const p of node.properties || []) if (p.default !== undefined && p.default !== null) target[p.key] = p.default;
        body.innerHTML = '';
        renderObjectBody(node.properties, target, body, here);
        refreshDirty();
      };
      fs.appendChild(reset);
    }
    container.appendChild(fs);
  } else if (node.type === 'dictionary') {
    container.appendChild(renderMap(node, ensure(obj, node.key, {}), here));
  } else if (node.type === 'list') {
    container.appendChild(renderList(node, ensure(obj, node.key, []), here));
  } else {
    const f = document.createElement('div'); f.className = 'field';
    f.dataset.key = node.key;
    // Config path of this control, for devtools and checks.
    f.dataset.path = here.join('.');
    // Blank label: the control is already named.
    if (node.label !== '') { const lab = document.createElement('label'); lab.textContent = node.label; f.appendChild(lab); }
    if (node.description) { const d = document.createElement('div'); d.className = 'desc'; d.textContent = node.description; f.appendChild(d); }
    const input = node.radio ? radioGroup(node, obj) : scalarInput(node, obj);
    f.appendChild(node.type === 'bool' ? switchWrap(input) : node.type === 'password' ? revealWrap(input) : input);
    if (node.type === 'enum' && !node.radio && node.enumDescriptions?.some(Boolean)) {
      const help = document.createElement('div'); help.className = 'desc choice-help';
      const show = () => { help.textContent = choiceHelp(node, input.value); };
      input.addEventListener('change', show);
      show();
      f.appendChild(help);
    }
    if (node.notEditableReason) {
      const why = document.createElement('div');
      why.className = 'desc field-locked';
      why.textContent = node.notEditableReason;
      f.appendChild(why);
    }
    if (node.templateVars && node.templateVars.length) f.appendChild(templateVarChips(node.templateVars, input, obj, node));
    // A password's value must never reach the change-review list.
    registerField(here, f, node.type === 'password');
    container.appendChild(f);
  }
}

// A template field's placeholders, example and preview.
function templateVarChips(vars          , input     , _obj     , node     ) {
  return templateHelp(input, vars, { blankTemplate: typeof node.default === 'string' ? node.default : undefined });
}

/// The schema without the field shown as the heading.
function withoutKey(valueSchema     , key        ) {
  if (!valueSchema || valueSchema.type !== 'object' || !valueSchema.properties) return valueSchema;
  return Object.assign({}, valueSchema, { properties: valueSchema.properties.filter((p     ) => p.key !== key) });
}

/// A measurement type's display name.
const TYPE_LABELS                         = {
  realpower: 'Power', apparentpower: 'Apparent power', energy: 'Energy', energy_d: 'Energy Daily',
  current: 'Current', voltage: 'Voltage', frequency: 'Frequency', powerfactor: 'Power factor',
};
function labelFor(value        ) { return TYPE_LABELS[value] || value; }

// Render a dictionary or list element.
/// Returns the node the control is bound to.
function renderValue(valueSchema     , holder     , keyName     , container     , path          , inline = false) {
  const node = Object.assign({}, valueSchema, { key: keyName, label: inline ? '' : 'value' });
  if (node.type === 'object') {
    const target = ensure(holder, keyName, {});
    // A dictionary or list entry's fields.
    renderObjectBody(node.properties, target, container, path);
  } else {
    renderNode(node, holder, container, path.slice(0, -1));
  }
  return node;
}

function renderMap(node     , mapObj     , path          ) {
  const fs = document.createElement('fieldset');
  const lg = document.createElement('legend'); lg.textContent = node.label; fs.appendChild(lg);
  if (node.description) { const d = document.createElement('div'); d.className = 'desc'; d.textContent = node.description; fs.appendChild(d); }
  if (node.mapExample) {
    const ex = document.createElement('div'); ex.className = 'desc map-example'; ex.textContent = node.mapExample;
    fs.appendChild(ex);
  }
  const entries = document.createElement('div'); fs.appendChild(entries);

  // Scalar maps render rows; object maps render cards.
  const inline = !node.valueSchema || node.valueSchema.type !== 'object';

  const drawEntry = (key        ) => {
    const wrap = document.createElement('div'); wrap.className = 'map-entry' + (inline ? ' inline' : '');
    const keyIn = document.createElement('input'); keyIn.className = 'key'; keyIn.type = 'text'; keyIn.value = key;
    const del = btn('Remove', 'danger');
    del.onclick = () => { delete mapObj[key]; entries.removeChild(wrap); refreshDirty(); };
    if (mapObj[key] == null) mapObj[key] = (node.valueSchema && node.valueSchema.type === 'object') ? {} : '';

    let bound     ;
    if (inline) {
      wrap.appendChild(keyIn);
      bound = renderValue(node.valueSchema, mapObj, key, wrap, [...path, key], true);
      wrap.appendChild(del);
    } else {
      const head = document.createElement('div'); head.className = 'head';
      head.appendChild(keyIn); head.appendChild(del); wrap.appendChild(head);
      bound = renderValue(node.valueSchema, mapObj, key, wrap, [...path, key]);
    }
    // Rebind the control to the renamed key.
    keyIn.onchange = () => {
      if (!keyIn.value || keyIn.value === key) return;
      mapObj[keyIn.value] = mapObj[key];
      delete mapObj[key];
      key = keyIn.value;
      if (bound) bound.key = key;
      refreshDirty();
    };
    entries.appendChild(wrap);
  };

  // Column headings for key/value rows.
  if (inline) {
    const head = document.createElement('div'); head.className = 'map-head';
    const k = document.createElement('span'); k.textContent = node.keyLabel || 'Key';
    const v = document.createElement('span'); v.textContent = node.valueLabel || 'Value';
    head.appendChild(k); head.appendChild(v);
    entries.appendChild(head);
  }

  Object.keys(mapObj).forEach(drawEntry);
  const add = btn('+ Add');
  add.onclick = () => { let k = 'new'; let i = 1; while (mapObj[k] !== undefined) k = 'new' + (i++); mapObj[k] = node.valueSchema.type === 'object' ? {} : ''; drawEntry(k); refreshDirty(); };
  fs.appendChild(add);
  return fs;
}

function renderList(node     , arr       , path          ) {
  const fs = document.createElement('fieldset');
  const lg = document.createElement('legend'); lg.textContent = node.label; fs.appendChild(lg);

  if (node.choicesFrom) {
    if (node.description) { const d = document.createElement('div'); d.className = 'desc'; d.textContent = node.description; fs.appendChild(d); }
    const search = el('input', { type: 'search', placeholder: 'Search…', class: 'choice-search' })                    ;
    fs.appendChild(search);
    const boxes = el('div', { class: 'choice-boxes' });
    let loaded                     = [];
    search.oninput = () => draw(loaded);
    search.addEventListener('change', e => e.stopPropagation());
    const draw = (choices                    ) => {
      loaded = choices;
      boxes.innerHTML = '';
      const q = search.value.trim().toLowerCase();
      const list = choices.filter(([v, l]) => !q || arr.includes(v) || (v + ' ' + l).toLowerCase().includes(q));
      arr.filter(v => !list.some(([c]) => c === v)).forEach(v => list.push([v, v + ' — not recognised']));
      list.forEach(([v, label]) => {
        const cb = el('input', { type: 'checkbox' })                    ;
        cb.checked = arr.includes(v);
        cb.onchange = () => {
          const at = arr.indexOf(v);
          if (cb.checked && at < 0) arr.push(v); else if (!cb.checked && at >= 0) arr.splice(at, 1);
          refreshDirty();
        };
        boxes.appendChild(el('label', { class: 'choice-box' }, cb, ' ' + label));
      });
    };
    draw([]);
    fetchChoices(node.choicesFrom).then(draw);
    fs.appendChild(boxes);
    registerField([...path], fs       , false);
    return fs;
  }

  // Tag lists are picked from defined tags, not typed.
  if (node.tagChoices) {
    if (node.description) { const d = document.createElement('div'); d.className = 'desc'; d.textContent = node.description; fs.appendChild(d); }
    const picker = tagInput(arr, { strict: true });
    fs.appendChild(picker);
    registerField([...path], fs       , false);
    return fs;
  }

  const entries = document.createElement('div'); fs.appendChild(entries);
  // Single values are one row each.
  const plain = !!node.valueSchema && node.valueSchema.type !== 'object';
  if (plain) {
    fs.classList.add('plain-list');
    if (node.description) fs.insertBefore(el('div', { class: 'desc', text: node.description }), entries);
  }
  // A fixed list, titled by fixedListKey: no Add or Remove.
  const fixedKey                     = node.fixedListKey;
  const draw = (idx        ) => {
    const wrap = document.createElement('div'); wrap.className = plain ? 'list-row' : 'list-entry';
    if (plain) {
      renderValue(node.valueSchema, arr, idx, wrap, [...path, String(idx)], true);
      wrap.querySelector('input, select')?.setAttribute('aria-label', `${node.label} ${idx + 1}`);
      const del = btn('Remove', 'danger');
      del.onclick = () => { arr.splice(idx, 1); rebuild(); refreshDirty(); };
      wrap.appendChild(del);
      entries.appendChild(wrap);
      return;
    }
    if (fixedKey) {
      const head = document.createElement('div'); head.className = 'head';
      const name = document.createElement('strong');
      name.textContent = labelFor(String((arr[idx] || {})[fixedKey] ?? ''));
      head.appendChild(name); wrap.appendChild(head);
    } else {
      const del = btn('Remove', 'danger');
      del.onclick = () => { arr.splice(idx, 1); rebuild(); refreshDirty(); };
      wrap.appendChild(del);
      // A plugin list entry can be tested before saving.
      if (path[0] === 'Plugins' && path.length === 3) {
        const [, pid, listKey] = path;
        const test = btn('Test');
        test.style.display = 'none';
        test.onclick = () => {
          const item = arr[idx] || {};
          busyButton(test, () => testPluginSettings(pid, { ...(state.data.Plugins?.[pid] || {}), [listKey]: [item] }, item.Name || item.Id || item.Host || 'entry'));
        };
        testsUnsaved(pid).then(yes => { if (yes) test.style.display = ''; });
        wrap.appendChild(test);
      }
    }
    renderValue(fixedKey ? withoutKey(node.valueSchema, fixedKey) : node.valueSchema, arr, idx, wrap, [...path, String(idx)]);
    entries.appendChild(wrap);
  };
  const rebuild = () => { entries.innerHTML = ''; arr.forEach((_, i) => draw(i)); };
  rebuild();
  if (!fixedKey) {
    const add = btn('+ Add');
    add.onclick = () => { arr.push(node.valueSchema.type === 'object' ? {} : ''); rebuild(); refreshDirty(); if (plain) entries.lastElementChild?.querySelector             ('input, select')?.focus(); };
    fs.appendChild(add);
  }
  return fs;
}

// Nav groups. Ungrouped sections go to System.
/// `after`: section(s) a tool follows. `pdu`: needs the Vertiv plugin. `page`: a plugin page's place.

/** Anchors for the PDU tabs, in order of preference. */
const PDU_BLOCK = ['Overrides', 'Pdus'];
const NAV_GROUPS                                        = [
  { title: 'Dashboards', items: [{ tool: addEnergyOverviewSection }, { tool: addFlowSection }, { tool: addLiveDataSection, pdu: true }, { tool: addTrendsSection }, { tool: addNodeTrendsSection }, { tool: addPanelScheduleSection }, { page: 'locations' }, { page: 'floor-plans' }, { page: 'solar-array' }] },
  { title: 'Tools', items: [{ tool: addCircuitFinderSection }, { tool: addNodeDataSection }] },
  // Flow's Hierarchy and Settings pages join this group (see FLOW_SETUP_GROUP).
  { title: 'Energy Setup', items: [{ tool: addNodesSection }, { tool: addGroupsSection, child: true }, { tool: addBalanceSection, child: true }, { tool: addTagsSection }] },
  // Sources: the PDU tabs are children of the Vertiv rPDU page.
  { title: 'Sources', items: [{ tool: addControlSection, child: true, after: PDU_BLOCK, pdu: true }, { tool: addPathsSection, child: true, after: PDU_BLOCK, pdu: true }] },
  { title: 'Integrations', items: [{ tool: addMqttExplorerSection, child: true, after: 'MQTT' }, { tool: addMqttImportSection, child: true, after: 'MQTT' }] },
  { title: 'Destinations', items: [{ tool: addHaEnergySection, child: true, after: 'HomeAssistant' }] },
  { title: 'System', items: [{ tool: addHomeSection }, { tool: addPluginsSection }, { tool: addExportSection }, { tool: addDiagnosticsSection }] },
];
/** Old plugin group titles and where they moved. */
const NAV_GROUP_ALIASES                         = { 'Energy Flow': 'Energy Setup' };

// Display-label fixes, keyed by schema section key.
const LABEL_OVERRIDES                         = { Pdus: 'Vertiv rPDU', Api: 'API', Gui: 'GUI', Modbus: 'Modbus TCP', HomeAssistant: 'Home Assistant' };

// Icon per page; a bullet otherwise.
const NAV_ICONS                         = {
  'Vertiv rPDU': '▤', 'Overrides': '✎', 'MQTT': '⇅', 'Modbus TCP': '⧉', 'EmonCMS': '▦',
  'Home Assistant': '⌂', 'Prometheus': '◎', 'GUI': '▭', 'API': '⚙',
  'Authentication': '⚿', 'Health': '♥', 'Logging': '☰', 'Debug': '⚑', 'Operator': '⎈',
};
function navIcon(label        ) { return NAV_ICONS[label] || '•'; }

// A collapsible nav group; returns the link container.
function navGroup(nav     , title        ) {
  const wrap = el('div', { class: 'nav-group-wrap' });
  const header = el('div', { class: 'nav-group', text: title });
  const items = el('div', { class: 'nav-group-items' });
  header.onclick = () => wrap.classList.toggle('collapsed');
  wrap.append(header, items); nav.appendChild(wrap);
  return items;
}

// A credential field with a show/hide button, hidden by default.
function revealWrap(input     ) {
  const wrap = el('div', { class: 'reveal-wrap' });
  const eye = btn('Show');
  eye.type = 'button';
  eye.className = 'small reveal-btn';
  eye.title = 'Show this value';
  eye.onclick = () => {
    const hidden = input.type === 'password';
    input.type = hidden ? 'text' : 'password';
    eye.textContent = hidden ? 'Hide' : 'Show';
    eye.title = hidden ? 'Hide this value' : 'Show this value';
  };
  wrap.append(input, eye);
  return wrap;
}

// The History page's extras, each placed in its settings' box.
function historyBox(sec     , name        ) {
  const found = [...sec.querySelectorAll('fieldset.setting-group')].find((f     ) => f.querySelector('legend')?.textContent === name);
  if (found) return found;
  const box = el('fieldset', { class: 'setting-group' }, el('legend', { text: name }));
  sec.appendChild(box);
  return box;
}

// Link to the EmonCMS export page.
function wireHistoryProvider(sec     ) {
  const wrap = el('div', { class: 'desc feature-pointer' });
  wrap.appendChild(el('span', { text: 'EmonCMS history reads the feeds the EmonCMS export writes. Its server, API key and feed names are configured on the EmonCMS page. ' }));
  const go = btn('EmonCMS');
  go.onclick = () => jumpToSection('EmonCMS');
  wrap.appendChild(go);
  historyBox(sec, 'Reading').appendChild(wrap);

  const sync = () => show(wrap, (state.data.History || {}).Provider === 'emoncms');
  sync();
  visibilitySyncs.push(sync);

  // Show the resolved path when LocalPath is empty.
  const where = el('div', { class: 'history-facts' });
  historyBox(sec, 'Local storage').appendChild(where);
  api('/api/history/store').then((r     ) => {
    const b = r?.body;
    if (!b?.ok) { where.hidden = true; return; }
    const box = [...sec.querySelectorAll('.field')].find((f     ) => f.dataset?.key === 'LocalPath')?.querySelector('input');
    if (box) box.placeholder = b.path;
    const size = b.bytes > 1024 * 1024 ? `${(b.bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(b.bytes / 1024)} KB`;
    where.append(
      fact(b.recording ? 'Writing to' : 'Not writing; stored in', b.path, b.fromEnvironment ? 'from RPDU2MQTT_HISTORY_DIRECTORY' : ''),
      fact('Oldest reading', b.oldest ? when(b.oldest) : 'none yet'),
      fact('Series', String(b.series)),
      fact('Size', size));
  }).catch(() => { where.hidden = true; });

  historyBox(sec, 'Retention').appendChild(historyStoredPanel(sec));
  // Shown in the table instead.
  const emptied = historyBox(sec, 'Summaries');
  emptied.remove();
  historyBox(sec, 'Copy history').appendChild(historyCopyPanel());
}

function fact(label        , value        , note = '') {
  return el('div', { class: 'history-fact' }, el('span', { class: 'desc', text: label }), el('strong', { text: value }),
    note ? el('span', { class: 'desc', text: note }) : null);
}

function when(iso        ) {
  return new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function every(seconds        ) {
  return seconds >= 86400 ? 'a day' : seconds >= 3600 ? 'an hour' : seconds >= 60 ? 'a minute' : `${seconds}s`;
}

function duration(ms        ) {
  const m = Math.round(ms / 60000);
  return m < 1 ? 'under a minute' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

const SUMMARY_HOLDS = 'min, max, avg, last, p90, energy total';
/// The stored sets: contents, settings and what clearing does.
const STORED_SETS = [
  { name: 'raw', label: 'Raw', holds: 'every reading', keep: 'LocalRawKeepDays', summary: false,
    lost: 'Peaks shorter than a minute that are not in a finished day yet are lost. Minute and longer figures stay.' },
  { name: 'minute', label: 'Minute', holds: 'last reading', keep: 'LocalMinuteKeepDays', summary: false,
    lost: 'Rebuild brings back only the days still held as raw readings. Hourly and longer figures stay.' },
  { name: 'hour', label: 'Hour', holds: 'last reading', keep: 'LocalHourKeepDays', on: 'LocalHourReadings', summary: false,
    off: 'Hourly readings are deleted once this is saved and the bridge restarts. Detail older than the minute readings is lost.',
    lost: 'Rebuild brings back only the days still held as minute readings. Daily and longer figures stay.' },
  { name: 'day', label: 'Day', holds: SUMMARY_HOLDS, keep: 'LocalDayKeepDays', on: 'LocalDaySummaries', summary: true,
    off: 'Daily figures are deleted once this is saved and the bridge restarts. Days older than the readings still kept are lost, and long ranges load more slowly.',
    lost: 'Days are worked out again from the readings still kept. Older days, and short peaks whose raw readings are gone, are lost.' },
  { name: 'week', label: 'Week', holds: SUMMARY_HOLDS, keep: 'LocalWeekKeepDays', on: 'LocalWeekSummaries', summary: true },
  { name: 'month', label: 'Month', holds: SUMMARY_HOLDS, keep: 'LocalMonthKeepDays', on: 'LocalMonthSummaries', summary: true, next: (d      ) => new Date(d.getFullYear(), d.getMonth() + 1, 1) },
  { name: 'year', label: 'Year', holds: SUMMARY_HOLDS, keep: 'LocalYearKeepDays', on: 'LocalYearSummaries', summary: true, next: (d      ) => new Date(d.getFullYear() + 1, 0, 1) },
];

/// Day statistics have their own files.
function storedRow(tiers       , name        ) {
  const t = tiers.find(x => x.name === name), extra = name === 'day' && tiers.find(x => x.name === 'daystats');
  return !t || !extra ? t : {
    ...t, series: Math.max(t.series, extra.series), files: t.files + extra.files, records: t.records + extra.records, bytes: t.bytes + extra.bytes,
    oldest: !t.oldest || (extra.oldest && extra.oldest < t.oldest) ? extra.oldest : t.oldest,
  };
}

const byteText = (n        ) => n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`;

/// When an empty month or year row gets its first record, or a dash.
function firstSaved(next                   , tiers       ) {
  const oldest = tiers.map(t => t.oldest).filter(Boolean).sort()[0];
  if (!oldest || next(new Date(oldest)) <= new Date()) return '—';
  return `First saved ${next(new Date()).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}`;
}

/// A row per stored set.
function historyStoredPanel(sec     ) {
  const wrap = el('div', { class: 'history-stored' });
  const facts = el('div', { class: 'history-facts' });
  const note = el('div', { class: 'desc', text: 'Reading the store…' });
  const off = el('div', { class: 'ov-alert warn', text: 'Only available when Use Local Recording is on.' });
  const local = () => (state.data.History || {}).LocalEnabled !== false;
  const go = btn('Rebuild all summaries');
  go.title = 'Works out the day, week, month and year figures again from the readings still kept.';
  const fields = [...sec.querySelectorAll('.field')];
  let recording = false;
  const ask = async (action        , set        ) => {
    const r      = await api(`/api/history/${action}?set=${set}`, { method: 'POST' });
    toast(r?.body?.message || 'Could not start.', !!r?.body?.ok);
    refresh();
  };

  const rows = STORED_SETS.map(set => {
    const cells = Array.from({ length: 5 }, (_, i) => el('td', { class: i < 4 ? 'num' : '' }));
    // Fields moved from the form.
    const place = (key         ) => {
      const cell = el('td'), field      = key && fields.find((f     ) => f.dataset?.key === key);
      if (field) { cell.title = field.querySelector('.desc')?.textContent || ''; cell.appendChild(field); }
      return { cell, input: field?.querySelector('input') };
    };
    const on = place(set.on), keep = place(set.keep);
    keep.input?.setAttribute?.('aria-label', `${set.label} retention (days)`);
    on.input?.setAttribute?.('aria-label', `Store ${set.label.toLowerCase()} ${set.summary ? 'summaries' : 'readings'}`);
    if (on.input) on.input.className = '';
    if (!set.on) {
      const always = el('input', { type: 'checkbox', title: 'Always on. Longer resolutions are built from this one.' })                    ;
      always.checked = always.disabled = true;
      on.cell.appendChild(always);
    }
    const locked = [on.input, keep.input].map(i => !!i?.disabled);
    const sync = () => {
      if (on.input) on.input.disabled = locked[0] || !local();
      // Out-of-range fields stay editable.
      const wrong = !!keep.input && keep.input.value !== '' && Number(keep.input.value) < Number(keep.input.min);
      if (keep.input) keep.input.disabled = locked[1] || (!wrong && (!local() || on.input?.checked === false));
    };
    if (on.input) {
      const prior = on.input.onchange;
      on.input.onchange = (e     ) => {
        if (set.off && !on.input.checked && !confirm(`Stop storing ${set.name === 'hour' ? 'hourly readings' : 'daily summaries'}?\n\n${set.off}`)) on.input.checked = true;
        prior?.(e);
        sync();
      };
    }
    const rebuild = btn('Rebuild'), clear = btn('Clear', 'danger');
    if (set.name === 'raw') rebuild.title = 'Nothing finer is kept to rebuild raw readings from.';
    rebuild.onclick = () => ask('rebuild', set.name);
    let held      = null;
    clear.onclick = () => {
      const every      = { hour: 'hourly', day: 'daily', week: 'weekly', month: 'monthly', year: 'yearly' };
      const what = `${every[set.name] || set.name} ${set.summary ? 'summaries' : 'readings'}`;
      const lost = set.lost || (on.input?.checked !== false
        ? 'They are worked out again from the days still kept. To keep them deleted, turn them off and save instead.' : 'They stay deleted while this is off.');
      if (!confirm(`Delete ALL ${what}?\n\n${held.records.toLocaleString()} records of ${held.series.toLocaleString()} series (${byteText(held.bytes)}) will be deleted.\n\n${lost}`)) return;
      if (set.lost && !confirm(`Are you sure?\n\nThe ${what} are deleted from disk. This cannot be undone.`)) return;
      ask('clear', set.name);
    };
    const row = el('tr', {}, el('td', {}, el('strong', { text: set.label }), el('div', { class: 'desc', text: set.holds })), on.cell, keep.cell, ...cells,
      el('td', { class: 'history-actions' }, rebuild, clear));
    return {
      row,
      sync,
      fill(tiers       , asked          ) {
        held = storedRow(tiers, set.name);
        const busy = asked.includes(`clear.${set.name}`) ? 'Clearing…' : asked.includes(`rebuild.${set.name}`) ? 'Rebuilding…' : '';
        const texts = !held ? ['', '', '', '', ''] : [held.series.toLocaleString(), held.files ? held.files.toLocaleString() : held.records ? 'shared' : '0',
          held.records.toLocaleString(), byteText(held.bytes), busy || (held.oldest ? (set.summary && set.name !== 'day' ? String(held.oldest).slice(0, 10) : when(held.oldest)) : set.next && held.keepDays ? firstSaved(set.next, tiers) : '—')];
        cells.forEach((c, i) => { c.textContent = texts[i]; });
        cells[4].title = set.next ? `The current ${set.name} is added up live, and saved once it ends.` : '';
        rebuild.disabled = !recording || !local() || !!busy || set.name === 'raw' || (held && !held.keepDays);
        clear.disabled = !recording || !local() || !!busy || !held?.records;
      },
    };
  });
  const head = el('tr', {}, ...['Resolution', 'Store', 'Keep (days)', 'Series', 'Files', 'Records', 'Size', 'Oldest', ''].map((h, i) =>
    el('th', { class: i > 2 && i < 7 ? 'num' : '', text: h, title: h === 'Records' ? 'Raw to Day count every slot, gaps included.' : '' })));
  wrap.append(off, facts, el('div', { style: { overflowX: 'auto' } }, el('table', { class: 'ld' }, el('thead', {}, head), el('tbody', {}, ...rows.map(r => r.row)))),
    note, el('div', { class: 'ld-toolbar' }, go));
  let last                    = [[], []];
  const draw = () => {
    rows.forEach(r => { r.sync(); r.fill(...last); });
    go.disabled = !recording || !local() || last[1].includes('rebuild.summaries');
    show(off, !local());
    wrap.classList.toggle('off', !local());
  };
  draw();
  visibilitySyncs.push(draw);

  let timer      = null;
  const refresh = async () => {
    clearTimeout(timer);
    let b     ;
    try { b = (await api('/api/history/stats'))?.body; } catch { b = null; }
    note.hidden = !!b?.ok && !!b.tiers;
    if (!b?.ok || !b.tiers) { note.textContent = b?.message || 'Could not read the store.'; return; }
    recording = !!b.recording;
    const asked           = b.asked || [];
    const energyDone = b.energyThrough && b.energyThrough >= b.yesterday;
    const pending = recording && (asked.length || b.upToDate < b.series || !energyDone);
    facts.innerHTML = '';
    facts.append(
      fact('Status', !recording ? 'Not recording' : asked.some(a => a.startsWith('clear.')) ? 'Clearing' : asked.length ? 'Rebuilding' : pending ? 'Backfilling' : 'Up to date'),
      fact('Readings', `${b.upToDate.toLocaleString()} of ${b.series.toLocaleString()} series`, 'filled up to yesterday'),
      fact('Energy totals', b.energyThrough ? `through ${b.energyThrough}` : 'not worked out yet'));
    last = [b.tiers, asked];
    draw();
    if (pending && wrap.isConnected) timer = setTimeout(refresh, asked.length ? 5_000 : 30_000);
  };
  go.onclick = () => ask('rebuild', 'summaries');
  refresh();
  return wrap;
}

// Copy history between backends; fills gaps only.
function historyCopyPanel() {
  const wrap = el('div');
  const from = el('select')                     ;
  const to = el('select')                     ;
  const days = el('input', { type: 'number', min: '0', step: '1', placeholder: 'all (ten years)' })                    ;
  const conflicts = el('select')                     ;
  const keep = el('option', { value: 'keep', text: 'Fill gaps only — keep what the destination has' });
  const replace = el('option', { value: 'replace', text: 'Replace with the source\'s reading' });
  conflicts.append(keep, replace);
  const conflictNote = el('div', { class: 'desc' });
  conflictNote.hidden = true;
  let backends        = [];
  // Replace is offered only where supported.
  const syncConflicts = () => {
    const why = backends.find((x     ) => x.id === to.value)?.replace;
    replace.disabled = !!why;
    if (why) conflicts.value = 'keep';
    conflictNote.textContent = why ? `Replacing is not available for ${to.value}: ${why}.` : '';
    conflictNote.hidden = !why;
  };
  to.onchange = syncConflicts;
  conflicts.onchange = syncConflicts;
  const go = btn('Copy history', 'primary');
  const field = (label        , control     , note = '') =>
    el('div', { class: 'field' }, el('label', { text: label }), note ? el('div', { class: 'desc', text: note }) : null, control);
  wrap.append(
    el('div', { class: 'grid' },
      field('From', from),
      field('To', to, 'Only local and EmonCMS can be written.'),
      field('Days back', days, 'Empty is ten years.'),
      el('div', { class: 'field' }, el('label', { text: 'When both have a reading' }), conflictNote, conflicts)),
    el('div', { class: 'ld-toolbar' }, go));

  // Progress of the running copy.
  const pill = el('span', { class: 'pill' });
  const route = el('strong');
  const bar = el('span', { style: { width: '0%' } });
  const facts = el('div', { class: 'history-facts' });
  const note = el('div', { class: 'desc' });
  const status = el('div', { class: 'history-copy-status' }, el('div', { class: 'history-copy-head' }, pill, route), el('div', { class: 'progress' }, bar), facts, note);
  wrap.appendChild(status);

  let timer      = null;
  const render = (s     ) => {
    if (!s) return;
    const started = s.started ? new Date(s.started).getTime() : 0;
    const ended = s.finished ? new Date(s.finished).getTime() : Date.now();
    const done = s.readsDone || 0, total = s.reads || 0;
    const stopped = !s.running && typeof s.message === 'string' && s.message.startsWith('Copy stopped');
    status.hidden = !started;
    pill.className = 'pill ' + (s.running ? 'warn' : stopped || s.readsFailed ? 'bad' : 'good');
    pill.textContent = s.running ? 'Running' : stopped ? 'Stopped' : 'Finished';
    route.textContent = s.from ? `${s.from} → ${s.to}, ${s.conflicts === 'replace' ? 'replacing' : 'filling gaps'}` : '';
    const pct = total ? Math.min(100, (done / total) * 100) : 0;
    bar.style.width = `${s.running ? pct : total ? pct : 0}%`;
    facts.replaceChildren(
      fact('Progress', total ? `${pct.toFixed(1)}%` : 'starting', total ? `${done.toLocaleString()} of ${total.toLocaleString()} reads` : ''),
      s.running && s.window ? fact('Reading now', `${when(s.window.from)} → ${when(s.window.to)}`, `every ${every(s.window.intervalSeconds)}`) : null,
      fact('Copied back to', s.oldestCopied ? when(s.oldestCopied) : 'nothing yet', s.newestCopied ? `newest ${when(s.newestCopied)}` : ''),
      fact('Readings copied', (s.readingsCopied || 0).toLocaleString()),
      fact('Written', (s.slotsWritten || 0).toLocaleString()),
      fact('Already complete', s.seriesChecked ? `${(100 * (s.seriesComplete || 0) / s.seriesChecked).toFixed(0)}%` : '—',
        `${(s.seriesComplete || 0).toLocaleString()} of ${(s.seriesChecked || 0).toLocaleString()}`),
      fact('Incomplete reads', (s.readsFailed || 0).toLocaleString(), s.feedsFailed ? `${s.feedsFailed.toLocaleString()} feed reads failed after 3 tries; run it again to fill them` : ''),
      fact(s.running ? 'Elapsed' : 'Took', started ? duration(ended - started) : '—'),
      s.running && done > 0 && total > done ? fact('Remaining', `about ${duration((ended - started) / done * (total - done))}`) : null);
    note.textContent = s.running ? '' : s.message || '';
    go.disabled = !!s.running;
    clearTimeout(timer);
    if (s.running && wrap.isConnected) timer = setTimeout(refresh, 3000);
  };
  const refresh = () => api('/api/history/copy').then((r     ) => {
    const b = r?.body;
    if (!b?.ok) { wrap.replaceChildren(el('div', { class: 'desc', text: b?.message || 'History copying is not available.' })); return; }
    if (!from.options.length) {
      backends = b.backends || [];
      for (const x of b.backends || []) {
        from.append(el('option', { value: x.id, text: x.id + (x.read ? ` (${x.read})` : ''), disabled: !!x.read }));
        to.append(el('option', { value: x.id, text: x.id + (x.write ? ' (read only)' : ''), disabled: !!x.write, title: x.write || '' }));
      }
      // Default: the first readable backend into local.
      const readable = (b.backends || []).find((x     ) => !x.read && x.id !== 'local');
      if (readable) from.value = readable.id;
      if ((b.backends || []).some((x     ) => x.id === 'local' && !x.write)) to.value = 'local';
      syncConflicts();
    }
    render(b.status);
  }).catch(() => { status.hidden = true; });

  go.onclick = async () => {
    if (conflicts.value === 'replace'
      && !confirm(`Replace readings in ${to.value} with ${from.value}'s wherever both have one? What ${to.value} held there is overwritten.`)) return;
    const q = `from=${encodeURIComponent(from.value)}&to=${encodeURIComponent(to.value)}&days=${encodeURIComponent(days.value || '0')}&conflicts=${conflicts.value}`;
    const r      = await api(`/api/history/copy?${q}`, { method: 'POST' });
    toast(r?.body?.message || 'Copy failed.', !!r?.body?.ok);
    refresh();
  };
  status.hidden = true;
  refresh();
  return wrap;
}

// Disabled features are hidden from the nav.
function hideWhileOff(link     , sectionKey        , feature     ) {
  const sync = () => {
    const cur = (state.data[sectionKey] || {})[feature.key];
    const on = cur == null ? !!feature.default : !!cur;
    // Never hide the active page.
    show(link, on || link.classList.contains('active'));
  };
  sync();
  visibilitySyncs.push(sync);
}

/// A section's settings that have their own page, listed under it.
function renderSettingPage(page        , props       , target     , path          , nav     , sections     ) {
  const link = navLink(nav, page, navIcon(page));
  link.classList.add('nav-child');
  link.dataset.section = props.map(p => [...path, p.key].join('.')).join(',');
  const sec = el('div', { class: 'section' }, el('h2', { text: page }));
  sections.appendChild(sec);
  const body = el('div', { class: 'setting-page' });
  sec.appendChild(body);
  renderObjectBody(props, target, body, path);
  link.onclick = () => activate(link, sec);
}

// Render one config section; returns the nav link.
function renderConfigSection(node     , nav     , sections     ) {
  const label = LABEL_OVERRIDES[node.key] || node.label;
  const link = navLink(nav, label, navIcon(label));
  // Section this page edits, for the pending-edit count.
  link.dataset.section = node.key;
  const sec = document.createElement('div'); sec.className = 'section'; sections.appendChild(sec);
  const h = document.createElement('h2'); h.textContent = label; sec.appendChild(h);
  if (node.description) { const d = document.createElement('div'); d.className = 'desc'; d.textContent = node.description; sec.appendChild(d); }
  const acts = sectionActions(node);
  if (acts) sec.appendChild(acts);
  if (node.key === 'Overrides') {
    // Live-data-driven editor instead of the dictionary form.
    const tools = document.createElement('div'); tools.className = 'sec-actions';
    const refresh = btn('Refresh live data');
    const preview = btn('Preview generated paths (with unsaved edits)');
    tools.appendChild(refresh); tools.appendChild(preview);
    const pathsBox = document.createElement('div');
    const container      = document.createElement('div');
    refresh.onclick = () => renderOverrides(container);
    preview.onclick = () => previewOverridePaths(pathsBox);
    sec.appendChild(tools); sec.appendChild(pathsBox); sec.appendChild(container);
    link.onclick = () => { activate(link, sec); if (!container.dataset.loaded) renderOverrides(container); };
  } else {
    if (node.type === 'object') {
      ensure(state.data, node.key, {});
      let props = node.properties;
      // The on/off switch is on the Features page.
      const feature = featureToggle(node);
      if (feature) {
        props = (props || []).filter((p     ) => p !== feature);
        hideWhileOff(link, node.key, feature);
      }
      // Plugin settings live under Plugins/<id>.
      const target = node.isPlugin
        ? ensure(ensure(state.data, 'Plugins', {}), node.key, {})
        : state.data[node.key];
      const path = node.isPlugin ? ['Plugins', node.key] : [node.key];
      const pages = [...new Set        ((props || []).map((p     ) => p.page).filter(Boolean))];
      if (pages.length) link.dataset.section = node.key + '.*';
      renderObjectBody((props || []).filter((p     ) => !p.page), target, sec, path);
      pages.forEach(page => renderSettingPage(page, props.filter((p     ) => p.page === page), target, path, nav, sections));
    }
    else renderNode(node, state.data, sec, []);
    if (node.isPlugin) integrationActionBar(node.key).then(bar => { if (bar) sec.appendChild(bar); });
    if (node.key === 'HomeAssistant') addDiscoveryCleanup(sec);
    if (node.key === 'History') wireHistoryProvider(sec);
    if (node.key === 'EmonCMS') wireEmonCmsTransport(sec);
    else if (node.key === 'Api') wireApiDocs(sec);
    else if (node.key === 'Operator') { wireOperatorCheck(sec); wireOperatorSwitch(sec); }
    link.onclick = () => activate(link, sec);
  }
  if (node.key === 'Pdus') {
    const tags = renderPduTags();
    sec.appendChild(tags.el);
    const open = link.onclick;
    link.onclick = (ev     ) => { open?.call(link, ev); tags.load(); };
  }
  return link;
}

function build() {
  const nav      = document.getElementById('nav'); const sections      = document.getElementById('sections');
  nav.innerHTML = ''; sections.innerHTML = '';
  clearFieldRegistry();
  visibilitySyncs = [];

  const byKey = new Map(state.schema.map((n     ) => [n.key, n]));
  // Sections with no page of their own.
  const HIDDEN = new Set(['EnergyFlow', 'Plugins', 'Health', 'Debug', 'PlanStorage', 'Api', 'Cache', 'DisabledPlugins', 'EnabledPlugins']);
  // The PDU pages need the Vertiv plugin.
  const noPdu = !integrationIds.has('vertiv');
  if (noPdu) PDU_BLOCK.forEach(k => HIDDEN.add(k));
  // The EmonCMS page needs the EmonCMS plugin.
  if (!integrationIds.has('emoncms')) HIDDEN.add('EmonCMS');
  // Skip plugins whose own pages edit their settings.
  pluginPages.forEach(p => { if ((p.configSection || '').split(',').includes(`Plugins.${p.integration}`)) HIDDEN.add(p.integration); });
  // Sections go to their group (System if none); tools follow.
  const navGroups = NAV_GROUPS.map(g => ({ title: g.title, items: []              }));
  const groupFor = (title        ) => navGroups.find(g => g.title === title) ?? navGroups.find(g => g.title === 'System') ;

  state.schema.forEach((n     ) => {
    if (HIDDEN.has(n.key) || state.viewer) return;
    groupFor(n.group || 'System').items.push({ schema: n.key, child: n.key === 'Overrides' });
  });
  const placed = new Set            ();
  const navItems = NAV_GROUPS.map(g => g.items.filter(it => !(noPdu && 'pdu' in it && it.pdu)).flatMap(it => {
    if (!('page' in it)) return [it];
    const p = pluginPages.find(pp => pp.id === it.page && !placed.has(pp));
    if (!p) return [];
    placed.add(p);
    return [{ tool: pluginPageTool(p) }];
  }));
  // A plugin page follows its plugin's settings.
  pluginPages.filter(p => !placed.has(p)).forEach(p => {
    const gi = NAV_GROUPS.findIndex(g => g.title === (NAV_GROUP_ALIASES[p.group] ?? p.group));
    const own = gi >= 0 && navGroups[gi].items.some(x => 'schema' in x && x.schema === p.integration);
    (navItems[gi] ?? navItems[navItems.length - 1]).push(own ? { tool: pluginPageTool(p), child: true, after: p.integration } : { tool: pluginPageTool(p) });
  });
  navItems.forEach((list, i) => list.forEach(it => {
    // Place a tool after its first anchor, or at the end.
    const items = navGroups[i].items;
    const after = 'after' in it && it.after ? ([]            ).concat(it.after) : [];
    let at = -1;
    for (const key of after) { at = items.findIndex(x => 'schema' in x && x.schema === key); if (at >= 0) break; }
    if (at < 0) { items.push(it); return; }
    while (at + 1 < items.length && 'tool' in items[at + 1] && (items[at + 1]       ).after === it.after) at++;
    items.splice(at + 1, 0, it);
  }));

  // The landing page, first so it is the default tab.
  const overview = addOverviewSection(nav, sections);
  const first      = overview.link;

  const containers = new Map             ();
  for (const g of navGroups) {
    if (state.viewer && g.title !== 'Dashboards') continue;
    // Drop items whose schema section is absent.
    const items = g.items.filter(it => 'tool' in it || byKey.get((it       ).schema));
    if (!items.length) continue;
    const container = navGroup(nav, g.title);
    containers.set(g.title, container);
    for (const it of items) {
      if ('schema' in it) {
        const l = renderConfigSection(byKey.get(it.schema), container, sections);
        if (it.child && l) l.classList.add('nav-child');
      } else {
        const before = container.children.length;
        it.tool(container, sections);
        if (it.child && container.children[before]) container.children[before].classList.add('nav-child');
      }
    }
  }

  // A page can be listed in another group.
  ([...nav.querySelectorAll('a')]         ).forEach((a     ) => {
    const home = a.dataset?.navGroup && containers.get(a.dataset.navGroup);
    if (home) { a.classList.remove('nav-child'); home.appendChild(a); }
    else if (state.viewer && a.dataset?.navGroup) a.remove();
  });

  // Open the tab named in the URL hash, else the first.
  const wanted = decodeURIComponent((location.hash || '').slice(1));
  const target = wanted ? ([...nav.querySelectorAll('a')]         ).find(a => navMatches(a, wanted)) : null;
  (target || first)?.click();

  // One subscription re-runs every conditional field's check.
  visibilityOff?.();
  visibilityOff = onDirty(runVisibilitySyncs);

  wireNavBadges(nav);
}

// Each config page's nav entry shows its unsaved-edit count.
let navBadgesOff      = null;
function wireNavBadges(nav     ) {
  navBadgesOff?.();
  const links = ([...nav.querySelectorAll('a')]         ).filter(a => a.dataset?.section);
  const claimed = links.flatMap(a => String(a.dataset.section).split(',').map((s        ) => s.trim()));
  navBadgesOff = onDirty(() => links.forEach(a => {
    const n = changeCountFor(a.dataset.section, claimed);
    const existing = a.querySelector('.nav-badge');
    if (!n) { existing?.remove(); return; }
    if (existing) existing.textContent = String(n);
    else a.appendChild(el('span', { class: 'nav-badge', text: String(n), title: n + ' unsaved change(s) on this page' }));
  }));
}

// Hide EmonCMS fields that do not apply to the Transport.
function wireEmonCmsTransport(sec     ) {
  const fields = [...sec.querySelectorAll('.field')]         ;
  const field = (label        ) => fields.find(f => f.querySelector('label')?.textContent === label);
  const transportSel = field('Transport')?.querySelector('select');
  if (!transportSel) return;
  const mqttOnly = ['MqttBaseTopic', 'MqttTopicTemplate'].map(field).filter(Boolean);
  // Url and ApiKey: HTTP and feed setup. Path: HTTP only.
  const urlKey = ['Url', 'ApiKey'].map(field).filter(Boolean);
  const pathField = field('Path');
  const feedsAuto = field('AutoConfigure')?.querySelector('input[type=checkbox]');
  const apply = () => {
    const t = transportSel.value; // 'Http' | 'Mqtt'
    urlKey.forEach((f     ) => f.style.display = (t === 'Http' || feedsAuto?.checked) ? '' : 'none');
    if (pathField) pathField.style.display = t === 'Http' ? '' : 'none';
    mqttOnly.forEach((f     ) => f.style.display = t === 'Mqtt' ? '' : 'none');
  };
  transportSel.addEventListener('change', apply);
  feedsAuto?.addEventListener('change', apply);
  apply();
}

// OpenAPI and Scalar URLs, from this hostname and the API port.
function wireApiDocs(sec     ) {
  const fields = [...sec.querySelectorAll('.field')]         ;
  const field = (label        ) => fields.find(f => f.querySelector('label')?.textContent === label);
  const enabled = field('Enabled')?.querySelector('input[type=checkbox]');
  const portIn = field('Port')?.querySelector('input');
  if (!portIn) return;

  const box = document.createElement('fieldset');
  const lg = document.createElement('legend'); lg.textContent = 'Documentation'; box.appendChild(lg);
  const desc = document.createElement('div'); desc.className = 'desc'; box.appendChild(desc);
  const list = document.createElement('div');
  list.style.cssText = 'display:flex;flex-direction:column;gap:4px;';
  box.appendChild(list);

  const LINKS = [
    ['Interactive docs (Scalar)', '/scalar/v1'],
    ['OpenAPI document', '/openapi/v1.json'],
    ['API root', '/api/v1'],
  ];

  const apply = () => {
    const on = enabled ? enabled.checked : true;
    const port = portIn.value || '8082';
    const base = `${location.protocol}//${location.hostname}:${port}`;
    desc.textContent = on
      ? 'The API is served on its own port — these links work once that port is reachable from your browser.'
      : 'The API is disabled. Enable it above, save, and restart; these links will work once it is listening.';
    list.innerHTML = '';
    for (const [label, path] of LINKS) {
      const row = document.createElement('div');
      const a = document.createElement('a');
      a.href = base + path; a.textContent = base + path;
      a.target = '_blank'; a.rel = 'noopener';
      a.style.cssText = 'font:12px ui-monospace,Consolas,monospace;';
      // Left clickable when the API is off; the row states why.
      if (!on) {
        a.style.opacity = '0.55';
        a.title = 'The API is disabled, so nothing is listening on this port yet — enable it above, save, and restart.';
        row.appendChild(document.createTextNode(label + ': '));
        row.appendChild(a);
        row.appendChild(el('span', { class: 'desc', style: { margin: '0 0 0 6px' }, text: '· API disabled' }));
      } else {
        row.appendChild(document.createTextNode(label + ': '));
        row.appendChild(a);
      }
      list.appendChild(row);
    }
  };

  portIn.addEventListener('input', apply);
  enabled?.addEventListener('change', apply);
  apply();
  sec.appendChild(box);
}

// Operator page: an on-demand, read-only update check.
function wireOperatorCheck(sec     ) {
  const box = document.createElement('fieldset');
  const lg = document.createElement('legend'); lg.textContent = 'Update check'; box.appendChild(lg);
  box.appendChild(el('div', { class: 'desc', text: 'Look for a newer version now, within the limit set by Policy. Does not install anything.' }));
  const row = el('div', { class: 'sec-actions' });
  const check = btn('Check now', 'primary');
  const result = el('div', { class: 'desc', style: { margin: '4px 0 0', fontSize: '13px' } });
  row.append(check); box.append(row, result);
  sec.appendChild(box);

  const show = (u     ) => {
    // Colour by severity; `available` is for older reports.
    const msg = u?.message || (u?.available ? 'Update available.' : 'Up to date.');
    const sev = u?.severity ?? (u?.available ? 'UpdateAvailable' : 'Ok');
    if (sev === 'UpdateAvailable') { result.style.color = 'var(--warn, #fa4)'; result.textContent = '↑ ' + msg; }
    else if (sev === 'Ok') { result.style.color = 'var(--good)'; result.textContent = '✓ ' + msg; }
    else { result.style.color = 'var(--muted)'; result.textContent = msg; }   // Info / Error
    if (u?.checkedAt) result.textContent += ` · checked ${new Date(u.checkedAt).toLocaleTimeString()}`;
  };

  check.onclick = async () => {
    check.disabled = true;
    result.style.color = 'var(--muted)'; result.textContent = 'Checking the registry…';
    const r = await api('/api/operator/check', { method: 'POST' });
    check.disabled = false;
    if (!r.body?.ok) { result.style.color = 'var(--bad)'; result.textContent = r.body?.message || 'Check failed.'; return; }
    show(r.body.update);
  };
}

// Operator page: a channel/version switcher.
function wireOperatorSwitch(sec     ) {
  const box = document.createElement('fieldset');
  const lg = document.createElement('legend'); lg.textContent = 'Deployed version'; box.appendChild(lg);
  const desc = el('div', { class: 'desc' }); box.appendChild(desc);
  const row = el('div', { class: 'sec-actions' });
  const sel = document.createElement('select'); sel.style.width = 'auto';
  const switchBtn = btn('Switch', 'primary');
  const forceBtn = btn('Force update');
  forceBtn.title = 'Download the current tag again and restart. For tags like edge or dev that are updated in place.';
  const status = el('div', { class: 'desc' });
  row.append(sel, switchBtn, forceBtn); box.append(row, status);
  sec.appendChild(box);

  forceBtn.onclick = async () => {
    if (!confirm('Force a re-pull of the currently-deployed tag and roll the Deployment now?')) return;
    forceBtn.disabled = true;
    const res = await api('/api/operator/redeploy', { method: 'POST' });
    forceBtn.disabled = false;
    const forcedOk = res.ok && res.body?.ok;
    toast(res.body?.message || (res.ok ? 'Force update requested.' : 'Force update failed.'), forcedOk);
    if (forcedOk) {
      status.textContent = res.body.message;
      expectRestart('Re-pulling the deployed image');
      toast('Updating — the bridge is restarting. This page reconnects on its own.', true);
    }
  };

  const CHANNEL_LABEL                         = {
    stable: 'stable — newest release', latest: 'latest — newest release', edge: 'edge — main branch (bleeding edge)',
    dev: 'dev — work-in-progress builds', unstable: 'unstable — work-in-progress builds',
  };

  api('/api/operator/tags').then(r => {
    const b = r.body || {};
    if (!b.ok) { desc.textContent = b.message || 'Version switching is unavailable.'; sel.style.display = 'none'; switchBtn.style.display = 'none'; forceBtn.style.display = 'none'; return; }
    desc.innerHTML = `Roll the Deployment to a different image tag. Currently deployed: <b>${b.current || '—'}</b>. Switching restarts the workload (a normal rolling update).`;
    const group = (label        , tags          , fmt                       ) => {
      if (!tags || !tags.length) return;
      const og = document.createElement('optgroup'); og.label = label;
      tags.forEach(t => { const o = document.createElement('option'); o.value = t; o.textContent = fmt(t); if (t === b.current) o.selected = true; og.appendChild(o); });
      sel.appendChild(og);
    };
    group('Channels', b.channels || [], (t        ) => CHANNEL_LABEL[t] || t);
    group('Versions', b.versions || [], (t        ) => t);
    if (!sel.options.length) { desc.textContent += ' No tags found in the registry.'; switchBtn.disabled = true; }

    switchBtn.onclick = async () => {
      const tag = sel.value; if (!tag) return;
      if (tag === b.current) { toast('That tag is already deployed.', false); return; }
      if (!confirm(`Switch the deployment to "${tag}"? This rolls the workload (all tiers) to that image.`)) return;
      switchBtn.disabled = true;
      const res = await api('/api/operator/set-tag?tag=' + encodeURIComponent(tag), { method: 'POST' });
      switchBtn.disabled = false;
      const switchedOk = res.ok && res.body?.ok;
      toast(res.body?.message || (res.ok ? 'Switch requested.' : 'Switch failed.'), switchedOk);
      if (switchedOk) {
        status.textContent = res.body.message;
        expectRestart(`Switching to ${tag}`);
        toast(`Updating to ${tag} — the bridge is restarting. This page reconnects on its own.`, true);
      }
    };
  }).catch(() => { desc.textContent = 'Could not load available versions.'; sel.style.display = 'none'; switchBtn.style.display = 'none'; forceBtn.style.display = 'none'; });
}

// A link to the configured system, when a URL is set.
function externalLink(label        , href                     , hint        ) {
  const a      = el('a', { class: 'ext-link', target: '_blank', rel: 'noopener', title: hint }, label + ' ↗');
  const sync = () => {
    const u = href();
    if (u) { a.href = u; a.title = hint + '\n' + u; a.classList.remove('is-hidden'); }
    else a.classList.add('is-hidden');
  };
  sync();
  // activate() fires on each tab switch, picking up URL edits.
  window.addEventListener?.('rpdu:activate', sync);
  return a;
}

// A configured URL, trimmed, only if it looks like one.
function cfgUrl(...path          )                {
  let o      = state.data;
  for (const p of path) { if (o == null) return null; o = o[p]; }
  const s = typeof o === 'string' ? o.trim() : '';
  return /^https?:\/\/.+/i.test(s) ? s.replace(/\/+$/, '') : null;
}

// Section-specific action buttons.
function sectionActions(node     ) {
  const bar = document.createElement('div'); bar.className = 'sec-actions';

  // The last action's result, shown on the page.
  const result = el('div', { class: 'desc test-result' });

  const add = (label        , fn     , cls         ) => {
    const b = btn(label, cls);
    b.onclick = () => busyButton(b, async () => {
      result.textContent = '';
      result.className = 'desc test-result';
      try {
        const out      = await fn();
        if (out && typeof out.message === 'string') {
          result.textContent = (out.ok ? '✓ ' : '✗ ') + out.message;
          result.classList.add(out.ok ? 'test-ok' : 'test-bad');
        }
        return out ?? null;
      } catch (e     ) {
        result.textContent = '✗ ' + (e?.message || e);
        result.classList.add('test-bad');
        return false;
      }
    });
    bar.appendChild(b);
  };

  if (node.key === 'MQTT') { add('Test MQTT connection', testMqtt); add('Explore topics', async () => openMqttExplorer()); }
  else if (node.key === 'History') add('Test history backend', testHistory);
  else if (node.key === 'PDU') add('Test PDU connection', testPdu);
  else if (node.key === 'Modbus') { add('Test connections', testModbus); add('Explore registers', async () => openRegisterExplorer()); }
  else if (node.key === 'EmonCMS') {
    add('Test EmonCMS connection', testEmonCms); add('Show feed plan', showEmonCmsPlan); add('Provision feeds now', provisionEmonCmsFeeds);
    add('Delete old inputs', cleanupEmonCmsInputs); add('Delete old feeds', cleanupEmonCmsFeeds, 'danger'); add('Delete all feeds', deleteEmonCmsFeeds, 'danger');
    bar.appendChild(externalLink('Open EmonCMS', () => cfgUrl('EmonCMS', 'Url'), 'Open the EmonCMS server this bridge feeds'));
  } else if (node.key === 'HomeAssistant') {
    if ((state.data.HomeAssistant || {}).DiscoveryEnabled !== false) {
      add('Republish discovery', rediscoverHa);
      add('Clear discovery', clearHa, 'danger');
      // The two cleanups "Clear discovery" cannot do.
    }
    bar.appendChild(externalLink('Open Home Assistant', () => cfgUrl('HomeAssistant', 'Url'), 'Open Home Assistant'));
  } else if (node.key === 'Prometheus') {
    // Our own exporter's /metrics, on this page's hostname.
    bar.appendChild(externalLink('Open /metrics', () => {
      const p = state.data?.Prometheus || {};
      return p.Exporter === false ? null : `${location.protocol}//${location.hostname}:${p.Port || 9184}/metrics`;
    }, 'The metrics this bridge exposes for Prometheus to scrape'));
  } else if (node.key === 'Pdus') {
    // One link per configured PDU's web UI.
    Object.entries(state.data?.Pdus || {}).forEach(([id, pdu]     ) => {
      bar.appendChild(externalLink(`Open ${id}`, () => {
        const c = pdu?.Connection || {};
        const host = (c.Host || '').trim();
        if (!host) return null;
        const scheme = c.Scheme || 'http';
        const port = c.Port && c.Port !== 80 && c.Port !== 443 ? ':' + c.Port : '';
        return `${scheme}://${host}${port}`;
      }, `Open the ${id} PDU's own web interface`));
    });
    if (!bar.children.length) return null;
  } else return null;

  return el('div', {}, bar, result);
}

// ── actions.ts ──────────────────────────────────────────────────
// Section-level connection tests + Home Assistant discovery actions (wired from sectionActions()).

// Test every configured Modbus TCP connection by opening a throwaway connection to each.
async function testModbus() {
  const conns = (state.data?.Modbus?.Connections) || [];
  if (!conns.length) { toast('No Modbus connections configured — add one first.', false); return; }
  toast(`Testing ${conns.length} Modbus connection(s)…`, true);
  for (const c of conns) {
    if (!c.Host) { toast(`${c.Name || c.Id || 'connection'}: no host set.`, false); continue; }
    const r = await api('/api/modbus/probe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ Host: c.Host, Port: c.Port, UnitId: c.UnitId }) });
    toast(`${c.Name || c.Id}: ${r.body.message || (r.body.ok ? 'OK' : 'failed')}`, r.body.ok);
  }
}

/// Run a connection test and always end with a verdict.
///
/// Each of these used to end at `toast(r.body.message, r.body.ok)`. An answer carrying no message toasted
/// an empty toast, and a fetch that threw — the bridge restarting, a proxy dropping the request — never
/// reached the toast at all: the page kept the optimistic "Testing…" and nothing else, which reads as a
/// test that is still running rather than one that failed.

/// Unwraps either shape: a bespoke endpoint's {ok,message} or the generic route's {ok,result:{ok,detail}}.
function testOutcome(body     )                                   {
  const inner = body?.result;
  if (inner && typeof inner === 'object')
    return { ok: inner.ok !== false, message: inner.detail ?? inner.message ?? (inner.ok !== false ? 'OK' : 'Failed') };
  return { ok: body?.ok !== false, message: body?.message ?? '' };
}

async function runTest(what        , path        )                      {
  let out            ;
  try {
    const r = await api(path, { method: 'POST' });
    const outcome = testOutcome(r.body);
    out = {
      ok: outcome.ok && !!(r.body && r.body.ok),
      message: outcome.message
        || (r.ok ? `${what}: the test answered without saying anything.` : `${what}: the bridge answered ${r.status}.`),
    };
  } catch (e     ) {
    out = { ok: false, message: `${what}: could not reach the bridge (${e?.message || e}).` };
  }
  toast(out.message, out.ok);
  return out;
}

async function testMqtt() { const r = await runTest('MQTT', '/api/integrations/mqtt/probe'); refreshStatus(); return r; }
async function testPdu() { return runTest('PDU', '/api/integrations/vertiv/probe'); }
async function testEmonCms() { const r = await runTest('EmonCMS', '/api/integrations/emoncms/probe'); refreshStatus(); return r; }
async function testHistory() { const r = await runTest('History', '/api/test/history'); refreshStatus(); return r; }
async function provisionEmonCmsFeeds() { await runIntegrationAction('emoncms', { name: 'publish', title: 'Provision EmonCMS feeds', description: '', effect: 'write' }); }
async function deleteEmonCmsFeeds() {
  if (!confirm('⚠️ DELETE ALL EmonCMS feeds created by rPDU2MQTT?\n\n'
    + 'This PERMANENTLY deletes every feed under rPDU2MQTT’s tag/node — and ALL of their stored history in EmonCMS.\n\n'
    + 'It CANNOT be undone. Any EmonCMS dashboards, graphs, apps or virtual feeds that use these feeds will break.\n\n'
    + 'Only continue if you intend to wipe and rebuild them.')) return;
  if (!confirm('Are you absolutely sure?\n\nThis is your last chance to cancel before every rPDU2MQTT feed and its data are destroyed.')) return;
  const typed = prompt('Final confirmation — type  DELETE  (all caps) to permanently delete all rPDU2MQTT feeds:');
  if (typed !== 'DELETE') { toast('Cancelled — nothing was deleted.', false); return; }
  toast('Deleting EmonCMS feeds…', true);
  const r = await api('/api/integrations/emoncms/delete-all-feeds', { method: 'POST' });
  const inner = (r.body || {}).result || {};
  toast(inner.message ?? r.body?.message ?? 'Done.', r.body?.ok !== false);
}
/// List what EmonCMS still holds that this bridge no longer sends or provisions, name it, and delete it on confirmation.
async function cleanupEmonCms(kind                    ) {
  const r = await api('/api/integrations/emoncms/stale', { method: 'POST' });
  const found = r.body?.result || {};
  if (r.body?.ok === false || found.ok === false) {
    const message = found.message || r.body?.message || 'Could not list old inputs and feeds.';
    toast(message, false);
    return { ok: false, message };
  }
  const names           = found[kind] || [];
  if (!names.length) return { ok: true, message: `No old ${kind} to delete.` };
  const listed = names.slice(0, 15).join('\n') + (names.length > 15 ? `\n…and ${names.length - 15} more` : '');
  const consequence = kind === 'feeds'
    ? 'Deleting a feed deletes its stored history in EmonCMS. It cannot be undone.'
    : 'No feed data is lost: an input only receives readings.';
  if (!confirm(`Delete ${names.length} ${kind} that rPDU2MQTT no longer ${kind === 'inputs' ? 'sends' : 'provisions'}?\n\n${listed}\n\n${consequence}`)) return;
  const d = await api(`/api/integrations/emoncms/sweep-${kind}`, { method: 'POST' });
  const done = d.body?.result || {};
  return { ok: d.body?.ok !== false && done.ok !== false, message: done.message || d.body?.message || 'Done.' };
}
const cleanupEmonCmsInputs = () => cleanupEmonCms('inputs');
const cleanupEmonCmsFeeds = () => cleanupEmonCms('feeds');
async function rediscoverHa() { toast('Requesting discovery…', true); const r = await api('/api/discovery/rediscover', { method: 'POST' }); toast(r.body.message, r.body.ok); }
async function clearHa() {
  if (!confirm('Clear ALL Home Assistant discovery messages published by rPDU2MQTT — including any left over '
    + 'from earlier versions or configurations? Every entity disappears from Home Assistant until discovery '
    + 'runs again. Nothing belonging to another integration is touched.')) return;
  const r = await api('/api/discovery/clear', { method: 'POST' });
  toast(r.body.message, r.body.ok);
}

// --- Integration actions, rendered from what each integration says it can do -----------------------------
// Nothing here names an integration. The server derives the action list from the capabilities each one
// declares, so a plugin dropped into plugins/ gets its buttons with no TypeScript written for it — which is
// the whole point of the plugin contracts. The hand-wired per-destination functions above are what this
// replaces; they stay until every built-in is converted.

/// Run one action and report what came back.
let integrationsCache                        = null;
function integrationList()                 {
  integrationsCache ??= api('/api/integrations').then(r => (r.body?.ok ? r.body.integrations || [] : [])).catch(() => []);
  return integrationsCache;
}

/// Whether this plugin's Test runs on the unsaved form.
async function testsUnsaved(id        )                   {
  return (await integrationList()).some((i     ) => i.id === id && (i.capabilities || []).includes('tests-unsaved'));
}

/// Test a plugin against the given (unsaved) settings section.
async function testPluginSettings(id        , settings     , what        ) {
  toast(`Testing ${what}…`, true);
  let out            ;
  try {
    const r = await api(`/api/integrations/${encodeURIComponent(id)}/probe`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings }),
    });
    const o = testOutcome(r.body);
    out = { ok: o.ok && !!r.body?.ok, message: o.message || `${what}: no answer.` };
  } catch (e     ) {
    out = { ok: false, message: `${what}: could not reach the bridge (${e?.message || e}).` };
  }
  toast(out.message, out.ok);
  return out;
}

async function runIntegrationAction(id        , action     ) {
  // Anything that removes something at the far end is confirmed, and named, before it happens.
  if (action.effect === 'destructive'
    && !confirm(`${action.title}\n\n${action.description}\n\nThis cannot be undone. Continue?`)) return null;

  if (action.name === 'probe' && await testsUnsaved(id))
    return testPluginSettings(id, state.data?.Plugins?.[id] || {}, action.title);

  toast(`${action.title}…`, true);
  const r = await api(`/api/integrations/${encodeURIComponent(id)}/${encodeURIComponent(action.name)}`, { method: 'POST' });
  const body      = r.body || {};
  // An action returns whatever it likes; show a message if it gave one, otherwise say it finished.
  const result = body.result ?? {};
  const message = body.message ?? result.message ?? result.detail
    ?? (body.ok ? `${action.title} finished.` : `${action.title} failed.`);
  const ok = body.ok !== false && result.ok !== false;
  toast(message, ok);
  return { ok, message, body };
}

/// The buttons for one integration, or null when it has none to offer.
async function integrationActionBar(id        )               {
  const r = await api('/api/integrations');
  if (!r.body?.ok) return null;
  const found = (r.body.integrations || []).find((i     ) => i.id === id);
  if (!found || !(found.actions || []).length) return null;

  const bar = el('div', { class: 'ld-toolbar' });
  found.actions.forEach((a     ) => {
    const b = btn(a.title, a.effect === 'destructive' ? 'danger' : a.effect === 'write' ? 'primary' : undefined);
    b.title = a.description;
    b.onclick = () => busyButton(b, () => runIntegrationAction(id, a));
    bar.appendChild(b);
  });
  return bar;
}

async function showEmonCmsPlan() {
  const r = await api('/api/integrations/emoncms/plan', { method: 'POST' });
  const result = r.body?.result || {};
  const inputs        = result.inputs || [];
  const list = el('div', { class: 'emon-plan' });
  const filter = el('input', { type: 'search', placeholder: 'Filter inputs or feeds', class: 'emon-plan-filter' })                    ;
  const render = () => {
    list.innerHTML = '';
    const q = filter.value.trim().toLowerCase();
    const shown = inputs.filter(i => !q || i.input.toLowerCase().includes(q) || i.steps.some((s     ) => s.target.toLowerCase().includes(q)));
    for (const i of shown) {
      const row = el('div', { class: 'emon-plan-row' }, el('span', { class: 'emon-plan-input', text: i.input }));
      for (const s of i.steps) {
        const calc = s.process !== 'Log to feed';
        row.append(el('span', { class: 'emon-plan-arrow', text: '→' }),
          el('span', { class: 'emon-plan-step' + (calc ? ' calc' : ''), text: s.process + (s.input ? ' ' + s.target : '') }));
        if (!s.input) row.append(el('span', { class: 'emon-plan-arrow', text: '→' }), el('span', { class: 'emon-plan-feed', text: s.target }));
      }
      list.appendChild(row);
    }
    if (!shown.length) list.appendChild(el('div', { class: 'desc', text: result.message || (q ? 'Nothing matches.' : 'Nothing to provision yet.') }));
  };
  filter.oninput = render;
  render();
  const body = el('div', {},
    el('div', { class: 'desc', text: `${inputs.length} input(s), ${result.feeds ?? 0} feed(s). Highlighted steps are calculated by EmonCMS; switch them under Feeds → Calculations.` }),
    filter, list);
  openSheet({ title: 'EmonCMS feed plan', body, wide: true });
}

// ── main.ts ─────────────────────────────────────────────────────
// Shell bootstrap: app bar, live indicator, theme, palette and save bar.

// Back/forward and hash edits: open the matching tab if it isn't already active.
window.addEventListener('hashchange', () => {
  const wanted = decodeURIComponent((location.hash || '').slice(1));
  if (!wanted) return;
  const link = ([...document.querySelectorAll('nav a')]         ).find(a => navMatches(a, wanted));
  if (link && !link.classList.contains('active')) link.click();
});

async function load() {
  const status = (await api('/api/status')).body;
  // Signed out on a trusted network: dashboards only.
  state.viewer = status?.readOnly === true;
  state.schema = (await api('/api/schema')).body;
  state.data = (await api('/api/config')).body;
  // Older backends lack this endpoint.
  try { state.derivations = ((await api('/api/flow/derivations')).body || {}).metrics || []; }
  catch { state.derivations = []; }
  await loadPluginPages();
  build();
  refreshRangeBar();
  setBaseline();
  renderStatus(status);
}

// --- App-bar status --------------------------------------------------------------------------------

// Last operator report time, so "check now" can tell when a fresh result lands.
let lastCheckedAt                = null;
let configWritable = true;
// null means no report seen yet, distinct from "".
let lastApplied                = null;
let lastAppliedAt                = null;

/// True when the operator has rolled the deployment since the last report; never on the first report.
function appliedTagChanged(applied                           , appliedAt                )          {
  const at = appliedAt || '';
  if (at !== '') {
    const rolled = lastAppliedAt !== null && at !== lastAppliedAt;
    lastAppliedAt = at;
    if (applied) lastApplied = applied;
    return rolled;
  }

  const now = applied || '';
  // A report without a tag is not a tag change.
  if (now === '') return false;
  const changed = lastApplied !== null && now !== lastApplied;
  lastApplied = now;
  return changed;
}

// Header update chip from the operator's report; hidden when none is reporting.
function renderUpdate(u     ) {
  const upd      = document.getElementById('st-update');
  if (!upd) return;
  if (!u) { upd.classList.add('is-hidden'); lastCheckedAt = null; return; }
  lastCheckedAt = u.checkedAt || null;
  // An operator-applied update is treated like a manual switch.
  if (appliedTagChanged(u.applied, u.appliedAt)) {
    expectRestart(`Auto-updating to ${u.applied}`);
    toast(`Update applied — rolling to ${u.applied}. The bridge is restarting.`, true);
  }
  upd.classList.remove('is-hidden', 'busy');
  // A roll in the last few minutes, or an update the user started here, is still under way.
  const rolling = u.applied && u.appliedAt && Date.now() - Date.parse(u.appliedAt) < 10 * 60_000;
  if (rolling || updateRestart()) showUpdating(upd, rolling ? `Auto-updating to ${u.applied}` : updateRestart());
  else if (u.available) {
    upd.className = 'pill pill-btn warn';
    upd.textContent = '↑ ' + (u.latest || 'Update');
    upd.title = 'Update available: ' + (u.latest || '?') + (u.current ? ' (on ' + u.current + ')' : '')
      + (u.applied ? ' — auto-updated' : '') + '\nClick to check now';
  } else if (u.current) {
    upd.className = 'pill pill-btn good';
    upd.textContent = '✓ ' + u.current;
    upd.title = 'Up to date' + (u.checkedAt ? ' (checked ' + new Date(u.checkedAt).toLocaleString() + ')' : '') + '\nClick to check now';
  } else {
    upd.className = 'pill pill-btn';
    upd.textContent = 'Check updates';
    upd.title = (u.message || '') + '\nClick to check now';
  }
}

/// The expected restart, when it is an update; "Applying saved settings" restarts the same build.
const updateRestart = () => { const why = expectedRestart(); return why && /updat|switch|pull/i.test(why) ? why : null; };

/// While a new build rolls out, the chip says so instead of offering the update again.
function showUpdating(upd     , why               ) {
  upd.className = 'pill pill-btn warn';
  upd.textContent = '⟳ Updating';
  upd.title = (why || 'Updating') + '. The bridge restarts on the new build; this page reconnects on its own.';
}

/// Badge for settings saved but not yet running; clicking it restarts.
function renderRestartPending(r     ) {
  const pill      = document.getElementById('st-restart');
  if (!pill) return;
  const settings           = (r && r.settings) || [];
  if (!r || !r.required || !settings.length) { pill.classList.add('is-hidden'); return; }
  pill.classList.remove('is-hidden');
  pill.textContent = 'Restart required';
  pill.title = `${settings.length} saved setting(s) are not what this process is running:\n`
    + settings.slice(0, 12).map(s => '· ' + s).join('\n')
    + (settings.length > 12 ? `\n· …and ${settings.length - 12} more` : '')
    + '\nClick to restart the bridge and apply them.';
  pill.onclick = () => restartNow(settings);
}

async function restartNow(settings          ) {
  const what = settings.length === 1 ? settings[0] : `${settings.length} settings`;
  if (!confirm(`Restart the bridge now to apply ${what}?\n\nPolling and MQTT publishing stop for a few seconds. This page reconnects on its own.`)) return;
  expectRestart('Applying saved settings');
  const r = await api('/api/restart', { method: 'POST' });
  toast(r.body?.message || (r.ok ? 'Restarting…' : 'Could not restart.'), !!(r.body?.ok ?? r.ok));
}

// --- Coming back from a restart ----------------------------------------------------------------------

let bootVersion                = null;
let returnWatch      = null;
let watchingForReturn = false;
/// The process that last answered /api/status.
let lastInstance                = null;

// --- The restart overlay -------------------------------------------------------------------------------
let restartBox      = null;
let restartFrom                = null;
let restartTimer      = null;
let restartParts                                                    = null;

function showRestartOverlay(why        ) {
  restartFrom = lastInstance;
  const started = Date.now();
  if (!restartBox) {
    restartBox = el('div', { class: 'restart-overlay', role: 'alertdialog', 'aria-live': 'polite' });
    const box = el('div', { class: 'restart-box' });
    const title = el('div', { class: 'restart-title' });
    const elapsed = el('div', { class: 'restart-elapsed' });
    const dismiss = el('button', { class: 'ghost restart-dismiss', text: 'Dismiss' });
    dismiss.onclick = () => hideRestartOverlay();
    box.append(el('div', { class: 'restart-spinner' }), title,
      el('div', { class: 'restart-line', text: 'Waiting for the bridge to come back.' }), elapsed, dismiss);
    restartBox.appendChild(box);
    document.body.appendChild(restartBox);
    restartParts = { title, elapsed, dismiss };
  }
  const parts = restartParts ;
  parts.title.textContent = why;
  const tick = () => {
    const secs = Math.round((Date.now() - started) / 1000);
    parts.elapsed.textContent = secs < 90 ? `${secs} s` : `${secs} s — taking longer than expected`;
    parts.dismiss.hidden = secs < 30;
  };
  tick();
  clearInterval(restartTimer);
  restartTimer = setInterval(tick, 1000);
}

function hideRestartOverlay() {
  clearInterval(restartTimer);
  restartTimer = null;
  restartFrom = null;
  restartBox?.remove();
  restartBox = null;
  restartParts = null;
}

/// Poll until the bridge answers again.
function watchForReturn() {
  // A flag, not the timer id: timer ids are only reliably truthy in a browser.
  if (watchingForReturn) return;
  watchingForReturn = true;
  const poll = async () => {
    let body      = null;
    try { const r      = await api('/api/status'); body = r && r.ok ? r.body : null; } catch { body = null; }
    if (!body || !body.version) return;
    // During a rolling update the old instance still answers; wait for a different one.
    if (restartFrom && body.instance && body.instance === restartFrom) return;
    clearInterval(returnWatch);
    returnWatch = null;
    watchingForReturn = false;
    cameBack(body);
  };
  returnWatch = setInterval(poll, 2500);
  setTimeout(poll, 1000);
}

/// Reload on a different build; otherwise refresh the page.
function cameBack(body     ) {
  restartFinished();
  hideRestartOverlay();
  renderStatus(body);

  const now = body.version || '';
  if (bootVersion && now && now !== bootVersion) {
    // Do not reload over unsaved changes.
    if (isDirty()) {
      toast(`The bridge is back on v${now}, but this page is still the old build. Save or discard your `
          + 'changes, then reload to catch up.', true);
      return;
    }
    toast(`Updated to v${now} — reloading this page.`, true);
    setTimeout(() => location.reload(), 600);
    return;
  }

  toast('The bridge is back.', true);
  try { window.dispatchEvent?.(new CustomEvent('rpdu:activate')); } catch { }
}

// Paint the app bar from a /api/status body.
function renderStatus(body     ) {
  if (!body) return;
  const set = (id        , fn                  ) => { const e = document.getElementById(id); if (e) fn(e); };

  // The build this page was loaded against.
  if (!bootVersion && body.version) bootVersion = body.version;
  if (body.instance) lastInstance = body.instance;
  set('st-version', e => { e.textContent = 'v' + (body.version || '?'); e.title = body.configSource ? 'Config source: ' + body.configSource : ''; });
  set('st-mqtt', e => {
    e.className = 'pill ' + (body.mqttConnected ? 'good' : 'bad');
    e.title = (body.mqttConnected ? 'Connected to ' : 'Not connected to ') + (body.mqttHost || 'the broker');
  });
  set('st-mqtt-dot', e => e.className = 'dot ' + (body.mqttConnected ? 'good' : 'bad'));
  renderUpdate(body.update);

  renderRestartPending(body.restart);

  if (typeof body.readOnly === 'boolean') state.viewer = body.readOnly;
  document.documentElement.classList.toggle('viewer', state.viewer);
  set('st-login', e => e.classList[state.viewer ? 'remove' : 'add']('is-hidden'));

  // A read-only config source cannot be saved.
  configWritable = body.configWritable !== false && !state.viewer;
  set('st-readonly', e => {
    e.classList[configWritable ? 'add' : 'remove']('is-hidden');
    e.title = state.viewer ? 'Read-only view. Sign in to make changes.' : 'The configuration source is read-only, so changes cannot be saved from here.';
  });
  renderSaveBar();

  // Absent (older server) means show it.
  set('project-link', e => e.classList[body.showProjectLink === false ? 'add' : 'remove']('is-hidden'));

  if (body.auth === 'oidc' && !state.viewer) {
    set('st-logout', e => e.classList.remove('is-hidden'));
    if (body.user) set('st-user', e => e.textContent = body.user);
  }
}

async function refreshStatus() {
  renderStatus((await api('/api/status')).body);
}

function initLiveIndicator() {
  const pill      = document.getElementById('st-live');
  const LOOK                      = {
    live: ['pill good', 'Live', 'Live updates are streaming from the bridge.'],
    connecting: ['pill warn', 'Connecting', 'Opening the live update stream…'],
    down: ['pill bad', 'Offline', 'The live update stream dropped — retrying. Pages fall back to manual refresh.'],
    idle: ['pill', 'Idle', 'Nothing on this page needs live updates.'],
  };
  onExpectRestart(() => {
    showRestartOverlay(expectedRestart() || 'Restarting');
    watchForReturn();
    const upd      = document.getElementById('st-update');
    if (upd && !upd.classList.contains('is-hidden') && updateRestart()) showUpdating(upd, updateRestart());
  });
  onRealtimeState(s => {
    if (s === 'down') watchForReturn();
    if (!pill) return;
    // An expected restart shows "Updating" instead of "Offline".
    const why = expectedRestart();
    if (s === 'live') restartFinished();
    const restarting = why && s !== 'live';
    const [cls, text, title] = restarting
      ? ['pill warn', 'Updating', `${why} — the bridge is restarting, so live updates have paused. This page reconnects on its own.`]
      : (LOOK[s] || LOOK.idle);
    pill.className = cls;
    pill.title = title;
    pill.innerHTML = '';
    const dot = restarting ? ' warn' : s === 'live' ? ' good' : s === 'down' ? ' bad' : s === 'connecting' ? ' warn' : '';
    pill.append(el('span', { class: 'dot' + dot }), text);
  });
  subscribeLive('status', renderStatus);
}

// Ask the operator to run a registry check, then poll for the result.
async function checkUpdatesNow() {
  const upd      = document.getElementById('st-update');
  if (upd.classList.contains('busy')) return;
  const priorCheckedAt = lastCheckedAt;
  upd.classList.add('busy'); upd.textContent = '⏳ Checking…'; upd.title = 'Checking for updates…';

  const r = await api('/api/operator/check', { method: 'POST' });
  if (!r.ok || !r.body?.ok) { toast(r.body?.message || 'Update check failed.', false); await refreshStatus(); return; }

  // The operator updates its status asynchronously; poll for a newer checkedAt.
  const started = Date.now();
  while (Date.now() - started < 12000) {
    await new Promise(res => setTimeout(res, 1500));
    const s = (await api('/api/status')).body;
    if (s.update && s.update.checkedAt && s.update.checkedAt !== priorCheckedAt) {
      renderUpdate(s.update);
      toast(s.update.available ? ('Update available: ' + (s.update.latest || '?')) : 'Up to date.', true);
      return;
    }
  }
  await refreshStatus();
  toast('Requested a check — no response yet. Is the operator role running?', false);
}

// --- Save bar --------------------------------------------------------------------------------------

let saving = false;

/// Reserve the save bar's height at the page foot so content can scroll past it.
function reserveForSaveBar() {
  const bar      = document.getElementById('savebar');
  const h = bar && !bar.classList.contains('is-hidden') ? Math.ceil(bar.offsetHeight || 0) : 0;
  document.documentElement?.style?.setProperty?.('--savebar-h', h + 'px');
}
try { window.addEventListener('resize', () => reserveForSaveBar()); } catch { }

function renderSaveBar() {
  const bar      = document.getElementById('savebar');
  const count      = document.getElementById('save-count');
  const save      = document.getElementById('btn-save');
  const note      = document.getElementById('ro-note');
  if (!bar) return;

  const n = changes().length;
  bar.classList[n ? 'remove' : 'add']('is-hidden');
  const wrong = invalidText();
  if (count) count.textContent = wrong || (n === 1 ? '1 unsaved change' : n + ' unsaved changes');
  bar.classList[wrong ? 'add' : 'remove']('invalid');
  reserveForSaveBar();
  if (note) note.classList[configWritable ? 'add' : 'remove']('is-hidden');
  if (save) {
    save.disabled = saving || !configWritable || !!wrong;
    save.title = wrong ? `Fix this first. ${wrong}.` : configWritable ? 'Write these changes to the configuration source' : 'The configuration source is read-only and cannot be saved.';
  }
}

async function saveConfigChanges() {
  if (saving || !isDirty() || !configWritable) return;
  if (invalidSettings().length) { toast(`${invalidText()}.`, false); return; }
  const save      = document.getElementById('btn-save');
  const payload = exportData();
  saving = true; renderSaveBar();
  if (save) save.textContent = 'Saving…';

  const r = await api(configSaveUrl(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  saving = false;
  if (save) { save.innerHTML = ''; save.append('Save', el('kbd', { text: 'Ctrl' }), el('kbd', { text: 'S' })); }

  const ok = r.ok && r.body.ok;
  // Re-baseline only on success.
  if (ok) setBaseline(payload);
  else renderSaveBar();
  toast(r.body.message || (ok ? 'Saved.' : 'Save failed.'), ok);

  if (ok && r.body.restartRequired) {
    const settings           = r.body.restartSettings || [];
    renderRestartPending({ required: true, settings });
    restartNow(settings);
  }
}

// Review sheet: one row per changed setting, old -> new.
function reviewChanges() {
  const list = changes();
  const body = el('div');
  if (!list.length) body.appendChild(el('div', { class: 'cmd-empty', text: 'Nothing has been changed.' }));

  const groups = new Map               ();
  list.forEach(c => {
    const g = c.path[0] || 'Config';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g) .push(c);
  });

  groups.forEach((rows, g) => {
    const box = el('div', { class: 'diff-group' }, el('h4', { text: g }));
    rows.forEach(c => box.appendChild(el('div', { class: 'diff-row' },
      el('div', { class: 'diff-path', text: (c.label || c.path).join(' › ') }),
      el('span', { class: 'diff-val diff-old', text: formatValue(c.from, c.secret) }),
      el('span', { class: 'diff-arrow', text: '→' }),
      el('span', { class: 'diff-val diff-new', text: formatValue(c.to, c.secret) }))));
    body.appendChild(box);
  });

  const discard = el('button', { class: 'danger', text: 'Discard all', onclick: () => { closeSheet(); discardAll(); } });
  const saveBtn = el('button', { class: 'primary', text: 'Save', onclick: () => { closeSheet(); saveConfigChanges(); } });
  openSheet({ title: list.length === 1 ? '1 unsaved change' : list.length + ' unsaved changes', body, wide: true, footer: list.length ? [discard, saveBtn] : null });
}

function discardAll() {
  if (!isDirty()) return;
  if (!confirm(`Discard ${changes().length} unsaved change(s) and go back to the saved configuration?`)) return;
  discardChanges();
  build();
  refreshDirty();
  toast('Changes discarded.', true);
}

// --- Wiring ----------------------------------------------------------------------------------------

function initShell() {
  initStackTables();
  const on = (id        , fn     ) => { const e      = document.getElementById(id); if (e) e.onclick = fn; };
  on('st-update', checkUpdatesNow);
  on('btn-save', saveConfigChanges);
  on('btn-review', reviewChanges);
  on('btn-discard', discardAll);
  on('btn-reload', () => {
    if (isDirty() && !confirm(`Reload from the server and lose ${changes().length} unsaved change(s)?`)) return;
    load();
  });

  // Narrow screens: the sidebar is a drawer; a nav click closes it.
  const closeNav = () => document.body.classList.remove('nav-open');
  const toggleNav = () => document.body.classList.contains('nav-open') ? closeNav() : openNav();
  on('nav-toggle', toggleNav);
  initPhoneNav(toggleNav);
  on('nav-scrim', closeNav);
  document.getElementById('nav')?.addEventListener('click', (e     ) => { if (e.target?.closest?.('a')) closeNav(); });

  window.addEventListener('keydown', (e     ) => {
    if (e.key === 'Escape' && sheetIsOpen()) { e.preventDefault(); closeSheet(); return; }
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) { e.preventDefault(); saveConfigChanges(); }
  });

  window.addEventListener('beforeunload', (e     ) => {
    if (!isDirty()) return;
    e.preventDefault();
    e.returnValue = '';
  });

  onDirty(renderSaveBar);

  // Bespoke editors mutate the document directly, so re-diff after any interaction.
  let dirtyTick      = null;
  const scheduleDirty = () => { clearTimeout(dirtyTick); dirtyTick = setTimeout(refreshDirty, 120); };
  const sections = document.getElementById('sections');
  ['change', 'input', 'click'].forEach(ev => sections?.addEventListener(ev, scheduleDirty, true));

  initTheme();
  initPalette();
  initLiveIndicator();
  document.getElementById('st-range')?.appendChild(rangeBar());
}

if (fullPageId()) startFullPage(fullPageId());
else { initShell(); load(); }
