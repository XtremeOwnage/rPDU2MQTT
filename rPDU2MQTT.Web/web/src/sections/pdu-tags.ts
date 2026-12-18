// PDU tags: default tags for every PDU and outlet, and each one's own, kept as the EnergyFlow tag rules.
import { api, el, ensure } from '../helpers.js';
import { state } from '../state.js';
import { refreshDirty } from '../dirty.js';
import { tagInput } from '../tags.js';

/// A tag box for the rule whose pattern is exactly `match`; the rule exists only while it carries a tag.
function ruleTags(match: string) {
  const rules = () => ensure(ensure(state.data, 'EnergyFlow', {}), 'AutoTags', []);
  const find = () => rules().find((x: any) => String(x.Match || '').trim().toLowerCase() === match.toLowerCase());
  const arr: string[] = [...(find()?.Tags || [])];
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

/// The tags panel for a device source: the PDUs when `source` is blank, else that plugin's devices.
export function renderPduTags(source = ''): { el: HTMLElement; load: () => Promise<void> } {
  const box = el('div', { class: 'pdu-tags', style: { margin: '18px 0' } });
  let devices: any[] | null = null;

  const row = (name: string, id: string, indent = false) => el('tr', {},
    el('td', { text: name, style: indent ? { paddingLeft: '22px' } : {} }), el('td', { class: 'desc', text: id }), el('td', {}, ruleTags(id)));

  const draw = () => {
    box.innerHTML = '';
    box.appendChild(el('h3', { text: 'Tags', style: { margin: '4px 0', fontSize: '15px' } }));
    box.appendChild(el('div', { class: 'desc', text: source
      ? 'Tags for each device, the default for its outlets, and each outlet\'s own.'
      : 'Tags for what the PDUs report. Every PDU and every outlet can carry default tags, and each one its own '
        + 'on top of them. Patterns covering part of a PDU are on the Nodes page, and every tag is listed on the '
        + 'Tags page. Circuits are not nodes in the energy flow, so they cannot carry tags yet.' }));

    if (!source) {
      const defaults = el('table', { class: 'ld' });
      defaults.appendChild(el('thead', {}, el('tr', {}, el('th', { text: 'Applies to' }), el('th', { text: 'Default tags' }))));
      const dbody = el('tbody');
      ([['All PDUs', 'pdu:*'], ['All outlets', 'outlet:*']] as [string, string][]).forEach(([name, match]) =>
        dbody.appendChild(el('tr', {}, el('td', { text: name }), el('td', {}, ruleTags(match)))));
      defaults.appendChild(dbody);
      box.appendChild(defaults);
    }

    if (!devices?.length) {
      box.appendChild(el('div', { class: 'desc', style: { marginTop: '8px' },
        text: source ? 'No device has been read yet.' : 'No PDU or outlet has been reported yet, so there is nothing to tag individually.' }));
      return;
    }
    const items = el('table', { class: 'ld', style: { marginTop: '10px' } });
    items.appendChild(el('thead', {}, el('tr', {}, el('th', { text: source ? 'Device or outlet' : 'PDU or outlet' }), el('th', { text: 'Id' }), el('th', { text: 'Its own tags' }))));
    const ibody = el('tbody');
    devices.forEach((d: any) => {
      ibody.appendChild(row(d.label || d.id, d.id));
      const outlets: any[] = d.outlets || [];
      if (source && outlets.length > 1) ibody.appendChild(row('All its outlets', d.id.replace(/^pdu:/, 'outlet:') + ':*', true));
      outlets.forEach((o: any) => ibody.appendChild(row(o.label || o.id, o.id, true)));
    });
    items.appendChild(ibody);
    box.appendChild(items);
  };

  const load = async () => {
    try {
      const r: any = await api('/api/tag-nodes' + (source ? `?source=${encodeURIComponent(source)}` : ''));
      devices = r?.body?.ok ? r.body.devices : null;
    } catch { devices = null; }
    draw();
  };

  draw();
  return { el: box, load };
}
