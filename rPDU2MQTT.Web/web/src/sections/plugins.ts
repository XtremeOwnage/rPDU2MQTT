// System › Plugins: a switch per plugin found. Off means it is not loaded at the next start.
import { api, el, activate, navLink } from '../helpers.js';
import { state } from '../state.js';
import { refreshDirty } from '../dirty.js';

export function addPluginsSection(nav: any, sections: any) {
  const link = navLink(nav, 'Plugins', '⧉');
  link.dataset.section = 'DisabledPlugins';
  const sec = el('div', { class: 'section' }); sections.appendChild(sec);
  sec.appendChild(el('h2', { text: 'Plugins' }));
  const text = el('input', { type: 'text', placeholder: 'Filter plugins…', 'aria-label': 'Filter plugins' }) as HTMLInputElement;
  const kinds = new Set<string>();
  let wanted = '';
  const count = el('span', { class: 'ld-count' });
  const kindBar = el('div', { class: 'ld-toolbar', role: 'group', 'aria-label': 'Kind' });
  for (const [key, name] of KINDS) {
    const box = el('input', { type: 'checkbox', value: key }) as HTMLInputElement;
    box.onchange = () => { if (box.checked) kinds.add(key); else kinds.delete(key); render(); };
    kindBar.appendChild(el('label', {}, box, name));
  }
  const stateBar = el('div', { class: 'ld-toolbar', role: 'radiogroup', 'aria-label': 'State' });
  for (const name of ['', 'Loaded', 'Not loaded', 'Failed']) {
    const radio = el('input', { type: 'radio', name: 'plugin-state', value: name }) as HTMLInputElement;
    radio.checked = name === wanted;
    radio.onchange = () => { wanted = name; render(); };
    stateBar.appendChild(el('label', {}, radio, name || 'All'));
  }
  sec.append(el('div', { class: 'ld-toolbar' }, text, count), kindBar, stateBar);
  const list = el('div'); sec.appendChild(list);

  // Off-by-default plugins load only when listed in EnabledPlugins.
  const listOf = (p: any) => p.defaultOff ? 'EnabledPlugins' : 'DisabledPlugins';
  const listed = (p: any) => (state.data[listOf(p)] || []).some((k: string) => k.toLowerCase() === p.key.toLowerCase());
  const isOff = (p: any) => p.defaultOff ? !listed(p) : listed(p);
  const setOff = (p: any, off: boolean) => {
    const name = listOf(p);
    const keep = (state.data[name] || []).filter((k: string) => k.toLowerCase() !== p.key.toLowerCase());
    state.data[name] = off !== !!p.defaultOff ? [...keep, p.key] : keep;
    refreshDirty();
  };

  let plugins: any[] = [];
  const matches = (p: any) => {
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
      const input: any = el('input', { type: 'checkbox', class: 'switch' });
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

const stateOf = (p: any): string => p.disabled ? 'Not loaded' : p.error ? 'Failed' : 'Loaded';

// Key, label, and the capabilities that count as it.
const KINDS: [string, string, string[]][] = [
  ['source', 'Sources', ['device', 'values']], ['destination', 'Destinations', ['destination']], ['history', 'History', ['history']],
  ['control', 'Outlet control', ['control']], ['pages', 'GUI pages', ['pages']],
];

// The capabilities worth naming, most important first.
const CAPABILITIES: [string, string][] = [
  ['device', 'PDU source'], ['values', 'Node value source'], ['destination', 'Destination'], ['history', 'History provider'],
  ['control', 'Outlet control'], ['pages', 'GUI pages'],
];

function capabilityText(caps: string[] = []): string {
  return CAPABILITIES.filter(([key]) => caps.includes(key)).map(([, text]) => text).join(', ');
}
