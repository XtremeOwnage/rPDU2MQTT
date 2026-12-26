// Unsaved-change tracking.

import { state } from './state.js';
import { exportData } from './overrides.js';
import { rangeErrors, type RangeError } from './ranges.js';

let dirtyBaseline: any = {};
let dirtyChanges: any[] = [];
let outOfRange: RangeError[] = [];
const dirtyWatchers = new Set<(changes: any[]) => void>();
// path.join('.') -> the .field element, so an edited setting can be marked where it lives.
const dirtyFields = new Map<string, any>();
// Paths whose values must never be shown in the review list.
const dirtySecrets = new Set<string>();

let renames: [string, string][] = [];

export function pathKey(path: string[]) { return path.join('.'); }

// Node renames since the last save, chained so a→b then b→c is a→c.
export function noteRename(from: string, to: string) {
  const prior = renames.find(r => r[1] === from);
  if (prior) prior[1] = to; else renames.push([from, to]);
  renames = renames.filter(([a, b]) => a !== b);
}

// The save URL, carrying pending renames so the server moves their history.
export function configSaveUrl() {
  return renames.length ? `/api/config?renames=${encodeURIComponent(JSON.stringify(renames))}` : '/api/config';
}

// Take the current document as "saved" — on load, and again after a successful save.
export function setBaseline(data?: any) {
  dirtyBaseline = JSON.parse(JSON.stringify(data ?? exportData()));
  renames = [];
  refreshDirty();
}

// Register a rendered scalar field so it can be marked when its value differs from the baseline.
export function registerField(path: string[], fieldEl: any, secret?: boolean) {
  dirtyFields.set(pathKey(path), fieldEl);
  if (secret) dirtySecrets.add(pathKey(path));
}
export function clearFieldRegistry() { dirtyFields.clear(); dirtySecrets.clear(); }

export function changes() { return dirtyChanges; }
export const invalidSettings = () => outOfRange;
/// "Yearly retention (days): must be at least 731", with how many more there are.
export function invalidText() {
  const [first, ...more] = outOfRange;
  return first ? `${first.label}: ${first.message.toLowerCase()}${more.length ? ` (and ${more.length} more)` : ''}` : '';
}
export function isDirty() { return dirtyChanges.length > 0; }

export function onDirty(fn: (changes: any[]) => void) {
  dirtyWatchers.add(fn);
  fn(dirtyChanges);
  return () => dirtyWatchers.delete(fn);
}

// Recompute the diff and tell everyone. Called after any edit, and after load/save/discard.
export function refreshDirty() {
  const now = exportData();
  dirtyChanges = diffConfig(dirtyBaseline, now);
  outOfRange = rangeErrors(state.schema, now);
  const wrong = new Map(outOfRange.map(e => [pathKey(e.path), e.message]));

  const changed = new Set(dirtyChanges.map(c => pathKey(c.path)));
  dirtyFields.forEach((fieldEl, key) => {
    // A container's field is marked when anything under it changed, so a nested edit isn't invisible.
    const hit = changed.has(key) || [...changed].some(c => c.startsWith(key + '.'));
    if (fieldEl.classList) fieldEl.classList[hit ? 'add' : 'remove']('dirty');
    markInvalid(fieldEl, wrong.get(key) || '');
  });

  dirtyWatchers.forEach(fn => { try { fn(dirtyChanges); } catch { /* one bad watcher must not block the rest */ } });
}

// The message under a field that is out of range.
function markInvalid(fieldEl: any, message: string) {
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

// Throw the edits away and go back to the last saved document. The caller rebuilds the form from it.
export function discardChanges() {
  state.data = JSON.parse(JSON.stringify(dirtyBaseline));
  renames = [];
  return state.data;
}

// Pending edits under a nav entry's paths ("EnergyFlow.Groups,EnergyFlow.Nodes").
export function changeCountFor(spec: string, claimed: string[] = []) {
  const under = (path: string[], p: string) => p.split('.').every((k, i) => path[i] === k);
  const prefixes = spec.split(',').map(s => s.trim()).filter(Boolean);
  const owners = claimed.filter(q => !q.endsWith('.*'));
  return dirtyChanges.filter(c => prefixes.some(p => p.endsWith('.*')
    ? under(c.path, p.slice(0, -2)) && !owners.some(q => under(c.path, q))
    : under(c.path, p))).length;
}

// --- Diff ------------------------------------------------------------------------------------------

function isPlainObject(v: any) { return v != null && typeof v === 'object' && !Array.isArray(v); }

// Empty is empty however it's spelled.
function prune(v: any): any {
  if (v === null || v === undefined || v === '') return undefined;
  if (Array.isArray(v)) {
    const arr = v.map(prune).filter(x => x !== undefined);
    return arr.length ? arr : undefined;
  }
  if (isPlainObject(v)) {
    const out: any = {};
    for (const k of Object.keys(v)) { const p = prune(v[k]); if (p !== undefined) out[k] = p; }
    return Object.keys(out).length ? out : undefined;
  }
  return v;
}

function same(a: any, b: any) { return JSON.stringify(a ?? null) === JSON.stringify(b ?? null); }

export function diffConfig(before: any, after: any) {
  const out: any[] = [];
  walk(prune(before), prune(after), [], [], out);
  return out;
}

/// What names an entry of a list of objects, for the review sheet: "Types › energy_d" rather than "Types › 2".
function entryName(entry: any, index: number) {
  for (const k of ['Type', 'Id', 'Name', 'Key']) if (entry && typeof entry[k] === 'string' && entry[k]) return entry[k];
  return `#${index + 1}`;
}

// `path` matches the form's field registry (list entries by index); `label` is how the review sheet names it.
function walk(a: any, b: any, path: string[], label: string[], out: any[]) {
  if (same(a, b)) return;

  // Recurse while both sides are object-shaped (or absent).
  const objectish = (v: any) => v === undefined || isPlainObject(v);
  if ((isPlainObject(a) || isPlainObject(b)) && objectish(a) && objectish(b)) {
    const keys = [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])];
    for (const k of keys) walk((a || {})[k], (b || {})[k], [...path, k], [...label, k], out);
    return;
  }

  // Same length on both sides: an entry was edited in place, so report that entry's setting, not the list.
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && [...a, ...b].every(isPlainObject)) {
    a.forEach((_: any, i: number) => walk(a[i], b[i], [...path, String(i)], [...label, entryName(b[i], i)], out));
    return;
  }

  out.push({ path, label, key: pathKey(path), from: a, to: b, secret: dirtySecrets.has(pathKey(path)) });
}

// --- Display ---------------------------------------------------------------------------------------

// One change's value, as a short readable string. Secrets never show their contents.
export function formatValue(v: any, secret?: boolean) {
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
