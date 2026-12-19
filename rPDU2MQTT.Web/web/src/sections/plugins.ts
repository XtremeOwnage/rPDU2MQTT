// System › Plugins: a switch per plugin found. Off means it is not loaded at the next start.
import { api, el, activate, navLink } from '../helpers.js';
import { state } from '../state.js';
import { refreshDirty } from '../dirty.js';

export function addPluginsSection(nav: any, sections: any) {
  const link = navLink(nav, 'Plugins', '⧉');
  link.dataset.section = 'DisabledPlugins';
  const sec = el('div', { class: 'section' }); sections.appendChild(sec);
  sec.appendChild(el('h2', { text: 'Plugins' }));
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

  const render = (plugins: any[]) => {
    list.innerHTML = '';
    if (!plugins.length) { list.appendChild(el('div', { class: 'desc', text: 'No plugins found.' })); return; }
    for (const p of plugins) {
      const input: any = el('input', { type: 'checkbox', class: 'switch' });
      input.checked = !isOff(p);
      const label = el('span', { class: 'switch-state', text: input.checked ? 'On' : 'Off' });
      input.onchange = () => { setOff(p, !input.checked); label.textContent = input.checked ? 'On' : 'Off'; };
      const meta = [p.version, p.bundled ? 'Bundled' : 'External', p.disabled ? 'Not loaded' : p.error ? 'Failed: ' + p.error : 'Loaded']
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

  link.onclick = async () => {
    activate(link, sec);
    try { const r = await api('/api/plugins'); render(Array.isArray(r.body) ? r.body : []); }
    catch { render([]); }
  };
}

// The capabilities worth naming, most important first; the rest (configuration publishing, actions, discovery) are left out.
const CAPABILITIES: [string, string][] = [
  ['device', 'PDU source'], ['values', 'Node value source'], ['destination', 'Destination'], ['history', 'History provider'],
  ['control', 'Outlet control'], ['pages', 'GUI pages'],
];

function capabilityText(caps: string[] = []): string {
  return CAPABILITIES.filter(([key]) => caps.includes(key)).map(([, text]) => text).join(', ');
}
