// Tag vocabulary, chip editor, and rename/remove across every holder and filter.
import { el, btn } from './helpers.js';
import { state } from './state.js';
import { refreshDirty } from './dirty.js';

/// Where a tag can be defined: a node, a breaker, or an auto-tag rule.
function tagHolders(): { list: () => string[] | undefined, set: (v: string[]) => void, what: string, name: string }[] {
  const flow = (state.data || {}).EnergyFlow || {};
  const out: any[] = [];
  (flow.Nodes || []).forEach((n: any) => out.push({
    list: () => n.Tags, set: (v: string[]) => { n.Tags = v.length ? v : undefined; },
    what: 'node', name: n.Label || n.Id || '(unnamed)',
  }));
  (flow.Panels || []).forEach((p: any) => (p.Breakers || []).forEach((b: any) => out.push({
    list: () => b.Tags, set: (v: string[]) => { b.Tags = v.length ? v : undefined; },
    what: 'breaker', name: `${p.Name || p.Id} ${b.Number || b.Slot}${b.Description ? ' — ' + b.Description : ''}`,
  })));
  (flow.AutoTags || []).forEach((r: any) => out.push({
    list: () => r.Tags, set: (v: string[]) => { r.Tags = v; },
    what: 'rule', name: r.Match || '(empty match)',
  }));
  return out;
}

/// Per-destination tag filters.
function tagReferences(): { list: () => string[] | undefined, set: (v: string[]) => void, where: string }[] {
  const d = state.data || {};
  const filters: [any, string][] = [
    [(d.Prometheus || {}).NodeTags, 'Prometheus'],
    [(d.EmonCMS || {}).NodeTags, 'EmonCMS'],
    [(d.EnergyFlow || {}).MqttExportTags, 'MQTT export'],
    [((d.HomeAssistant || {}).EnergyDashboard || {}).NodeTags, 'HA Energy Dashboard'],
  ];
  const out: any[] = [];
  filters.forEach(([f, where]) => {
    if (!f) return;
    out.push({ list: () => f.Include, set: (v: string[]) => { f.Include = v; }, where: where + ' include' });
    out.push({ list: () => f.Exclude, set: (v: string[]) => { f.Exclude = v; }, where: where + ' exclude' });
  });
  return out;
}

/// Declared tags, used or not.
export function declaredTags(): { Name: string, Description?: string }[] {
  const flow = (state.data || {}).EnergyFlow || {};
  return (flow.Tags || []).filter((t: any) => t && String(t.Name || '').trim());
}

/// A declared tag's description.
export function tagDescription(tag: string): string {
  const d = declaredTags().find(x => String(x.Name).trim().toLowerCase() === tag.trim().toLowerCase());
  return (d && d.Description) || '';
}

/// Declare a tag. False when it already exists.
export function declareTag(name: string, description = ''): boolean {
  const n = (name || '').trim();
  if (!n) return false;
  const flow = (state.data || {}).EnergyFlow || ((state.data || {}).EnergyFlow = {});
  const list = flow.Tags || (flow.Tags = []);
  if (list.some((t: any) => String(t.Name || '').trim().toLowerCase() === n.toLowerCase())) return false;
  list.push({ Name: n, Description: description });
  return true;
}

/// Undeclare a tag without removing it from holders.
export function undeclareTag(name: string) {
  const flow = (state.data || {}).EnergyFlow || {};
  if (!flow.Tags) return;
  flow.Tags = flow.Tags.filter((t: any) => String(t.Name || '').trim().toLowerCase() !== name.trim().toLowerCase());
}

/// Every tag the document defines, in a stable order.
export function knownTags(): string[] {
  const seen = new Map<string, string>();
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
export function tagUsage(tag: string): { holders: string[], references: string[] } {
  const same = (t: string) => t.trim().toLowerCase() === tag.trim().toLowerCase();
  return {
    holders: tagHolders().filter(h => (h.list() || []).some(same)).map(h => `${h.what}: ${h.name}`),
    references: tagReferences().filter(r => (r.list() || []).some(same)).map(r => r.where),
  };
}

/// Rename a tag everywhere.
export function renameTag(from: string, to: string) {
  declaredTags().forEach((d: any) => {
    if (String(d.Name).trim().toLowerCase() === from.trim().toLowerCase()) d.Name = to.trim();
  });
  const same = (t: string) => t.trim().toLowerCase() === from.trim().toLowerCase();
  const swap = (v: string[] | undefined) => {
    if (!v) return undefined;
    const out: string[] = [];
    v.forEach(t => { const next = same(t) ? to.trim() : t; if (next && !out.some(x => x.toLowerCase() === next.toLowerCase())) out.push(next); });
    return out;
  };
  [...tagHolders(), ...tagReferences()].forEach((h: any) => {
    const current = h.list();
    if (!current || !current.some(same)) return;
    h.set(swap(current) || []);
  });
}

/// Remove a tag from everything that carries or names it.
export function removeTag(tag: string) {
  undeclareTag(tag);
  const same = (t: string) => t.trim().toLowerCase() === tag.trim().toLowerCase();
  [...tagHolders(), ...tagReferences()].forEach((h: any) => {
    const current = h.list();
    if (!current || !current.some(same)) return;
    h.set(current.filter((t: string) => !same(t)));
  });
}

// Shared <datalist> for free-entry tag boxes.
const DATALIST_ID = 'rpdu-known-tags';
export function syncTagDatalist() {
  let dl: any = document.getElementById(DATALIST_ID);
  if (!dl) {
    dl = el('datalist', { id: DATALIST_ID });
    document.body.appendChild(dl);
  }
  dl.innerHTML = '';
  knownTags().forEach(t => dl.appendChild(el('option', { value: t })));
  return dl;
}

export interface TagInputOptions {
  /// Only offer existing tags.
  strict?: boolean;
  /// Called after every edit.
  onChange?: () => void;
  placeholder?: string;
}

/// Chip editor for a tag list. Edits `arr` in place.
export function tagInput(arr: string[], opts: TagInputOptions = {}): HTMLElement {
  const wrap = el('div', { class: 'tag-input' });
  const changed = () => { syncTagDatalist(); refreshDirty(); opts.onChange?.(); draw(); };

  const add = (raw: string) => {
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
      const sel = el('select', { class: 'tag-pick' }) as HTMLSelectElement;
      sel.appendChild(el('option', { value: '', text: '+ add tag…' }));
      known.forEach(k => sel.appendChild(el('option', { value: k, text: k })));
      sel.onchange = () => { if (sel.value) add(sel.value); };
      wrap.appendChild(sel);
      return;
    }

    syncTagDatalist();
    if (known.length) {
      const pick = el('select', { class: 'tag-pick' }) as HTMLSelectElement;
      pick.appendChild(el('option', { value: '', text: `existing (${known.length})…` }));
      known.forEach(k => pick.appendChild(el('option', { value: k, text: k })));
      pick.onchange = () => { if (pick.value) add(pick.value); };
      wrap.appendChild(pick);
    }
    const input = el('input', {
      type: 'text', class: 'tag-new', placeholder: opts.placeholder || 'add tag…', list: DATALIST_ID,
    }) as HTMLInputElement;
    input.onkeydown = (ev: any) => {
      if (ev.key !== 'Enter' && ev.key !== ',' && ev.key !== 'Tab') return;
      if (ev.key === 'Tab' && !input.value.trim()) return;   // let Tab move on when there's nothing to commit
      ev.preventDefault();
      if (add(input.value)) input.value = '';
      // Restore focus after redraw.
      (wrap.querySelector('.tag-new') as HTMLInputElement)?.focus();
    };
    // Commit on blur.
    input.onblur = () => { if (input.value.trim()) { add(input.value); input.value = ''; } };
    wrap.appendChild(input);
  };

  draw();
  return wrap;
}
