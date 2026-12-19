// Kasa Devices page: each plug or strip with its outlets, live readings, names, switching, placement and tags.
let api: any, btn: any, el: any, ensure: any, toast: any, state: any, refreshDirty: any, searchSelect: any, tagInput: any, busyButton: any;

const same = (a?: string, b?: string) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();

/// The settings entry the plugin reports as `id`: its Id, or its host when the Id is blank.
export function configOf(devices: any[], id: string, host: string): any {
  return devices.find(x => same(x.Id, id)) || devices.find(x => !(x.Id || '').trim() && same(x.Host, host)) || null;
}

/// Sets outlet `number`'s location in `device.Outlets`; a blank location drops the entry.
export function setOutletLocation(device: any, number: number, location: string) {
  const list: any[] = device.Outlets = device.Outlets || [];
  const at = list.findIndex(o => Number(o.Outlet) === number);
  if (!location) { if (at >= 0) list.splice(at, 1); return; }
  if (at >= 0) list[at].Location = location; else list.push({ Outlet: number, Location: location });
}

export const watts = (v: any) => v == null ? '–' : `${Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)} W`;
const fixed = (v: any, d: number, u: string) => v == null ? '–' : `${v.toFixed(d)} ${u}`;

export default function mount(sec: any, host: any) {
  ({ api, btn, el, ensure, toast, state, refreshDirty, searchSelect, tagInput, busyButton } = host);

  const body = el('div', { class: 'kasa' });
  const status = el('div', { class: 'desc' });
  const every = el('div', { class: 'kasa-place' });
  sec.append(el('h2', { text: 'Kasa Devices' }), every, status, body);

  let places: [string, string][] = [];
  let nodes: [string, string][] = [];
  let timer: any = null;

  const settings = () => ensure(ensure(state.data, 'Plugins', {}), 'kasa', {});
  const settingsDevices = (): any[] => ensure(settings(), 'Devices', []);

  /// Plugins.kasa.DeviceTags or OutletTags.
  const pluginTags = (key: string) => {
    const arr: string[] = [...(settings()[key] || [])];
    return tagInput(arr, { placeholder: 'add tag', onChange: () => { settings()[key] = [...arr]; refreshDirty(); } });
  };
  const drawEvery = () => {
    every.innerHTML = '';
    every.append(el('label', {}, el('span', { text: 'All Kasa devices' }), pluginTags('DeviceTags')),
      el('label', {}, el('span', { text: 'All Kasa outlets' }), pluginTags('OutletTags')));
  };

  const picker = (choices: [string, string][], value: string, set: (v: string) => void, title: string) =>
    searchSelect([{ value: '', label: '(none)' }, ...choices.map(([v, l]) => ({ value: v, label: l.trim() }))], value || '', set, { title });

  const ruleTags = (match: string) => {
    const rules = () => ensure(ensure(state.data, 'EnergyFlow', {}), 'AutoTags', []);
    const find = () => rules().find((x: any) => same(x.Match, match));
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
  };

  /// A name box that writes to the device on Enter or when it loses focus.
  const nameBox = (d: any, outlet: number | null, current: string) => {
    const input = el('input', { type: 'text', class: 'kasa-name', value: current, maxlength: 31 });
    input.value = current;
    let saved = current;
    const commit = async () => {
      const alias = input.value.trim();
      if (!alias || alias === saved) { input.value = saved; return; }
      input.disabled = true;
      try {
        const r = await api(`/api/integrations/kasa/rename`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device: d.id, outlet: outlet ?? '', alias }) });
        if (r.body?.ok) { saved = input.value = r.body.result; toast(`Renamed to ${saved}.`, true); }
        else { input.value = saved; toast(r.body?.message || 'Rename failed.'); }
      } finally { input.disabled = false; }
    };
    input.onkeydown = (e: any) => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { input.value = saved; input.blur(); } };
    input.onblur = commit;
    return input;
  };

  const switchBtn = (d: any, o: any) => {
    if (!d.actions) return el('span', { class: o.on ? 'kasa-on' : 'kasa-off', text: o.on ? 'On' : 'Off' });
    const b = btn(o.on ? 'On' : 'Off', o.on ? 'kasa-on' : 'kasa-off');
    b.title = o.on ? 'Turn off' : 'Turn on';
    b.onclick = () => busyButton(b, async () => {
      const r = await api(`/api/integrations/kasa/switch`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device: d.id, outlet: o.index, action: o.on ? 'off' : 'on' }) });
      if (!r.body?.ok) { toast(r.body?.message || 'Switch failed.'); return false; }
      o.on = r.body.result === 'on';
      b.textContent = o.on ? 'On' : 'Off';
      b.classList.toggle('kasa-on', o.on); b.classList.toggle('kasa-off', !o.on);
      b.title = o.on ? 'Turn off' : 'Turn on';
      return true;
    });
    return b;
  };

  const card = (d: any) => {
    const cfg = configOf(settingsDevices(), d.id, d.host);
    const total = d.outlets.every((o: any) => o.watts != null) && d.metered ? d.outlets.reduce((s: number, o: any) => s + o.watts, 0) : null;
    const head = el('div', { class: 'kasa-head' },
      d.alias != null ? nameBox(d, null, d.alias) : el('strong', { text: d.id }),
      el('span', { class: 'desc', text: [d.model, d.firmware, d.host, d.transport].filter(Boolean).join(' · ') }),
      total != null ? el('span', { class: 'kasa-total', text: watts(total) }) : null);
    const box = el('div', { class: 'kasa-card' + (d.error ? ' is-bad' : '') }, head);
    if (d.error) box.appendChild(el('div', { class: 'kasa-error', text: d.error }));
    else if (!d.enabled) box.appendChild(el('div', { class: 'desc', text: 'Disabled' }));
    else if (!d.readAt) box.appendChild(el('div', { class: 'desc', text: 'Not read yet' }));

    if (cfg) {
      const place = el('div', { class: 'kasa-place' },
        el('label', {}, el('span', { text: 'Upstream' }), picker(nodes, cfg.Upstream, v => { if (v) cfg.Upstream = v; else delete cfg.Upstream; refreshDirty(); }, 'Upstream')),
        el('label', {}, el('span', { text: 'Location' }), picker(places, cfg.Location, v => { if (v) cfg.Location = v; else delete cfg.Location; refreshDirty(); }, 'Location')),
        el('label', {}, el('span', { text: 'Tags' }), ruleTags(d.node)),
        d.outlets.length > 1 ? el('label', {}, el('span', { text: 'Its outlets' }), ruleTags(d.node.replace(/^pdu:/, 'outlet:') + ':*')) : null);
      box.appendChild(place);
    }

    if (d.outlets.length) {
      const table = el('table', { class: 'ld kasa-outlets' });
      table.appendChild(el('thead', {}, el('tr', {}, ...['#', 'Name', 'State', 'Power', 'Current', 'Voltage', 'Energy', 'Location', 'Tags'].map(t => el('th', { text: t })))));
      const tb = el('tbody');
      d.outlets.forEach((o: any) => {
        const n = o.index + 1;
        const loc = cfg ? picker(places, o.location || '', v => { setOutletLocation(cfg, n, v); refreshDirty(); }, `Outlet ${n} location`)
          : el('span', { text: o.location || '' });
        tb.appendChild(el('tr', {},
          el('td', { text: String(n) }),
          el('td', {}, d.outlets.length > 1 ? nameBox(d, o.index, o.alias) : el('span', { text: o.alias })),
          el('td', {}, switchBtn(d, o)),
          el('td', { class: 'num', text: watts(o.watts) }),
          el('td', { class: 'num', text: fixed(o.amps, 2, 'A') }),
          el('td', { class: 'num', text: fixed(o.volts, 1, 'V') }),
          el('td', { class: 'num', text: fixed(o.kwh, 2, 'kWh') }),
          el('td', {}, loc),
          el('td', {}, ruleTags(o.node))));
      });
      table.appendChild(tb);
      box.appendChild(table);
    }
    return box;
  };

  let editing = false;
  const load = async () => {
    if (editing) return;
    const r = await api('/api/integrations/kasa/devices');
    if (!r.body?.ok) { status.textContent = r.body?.message || 'Could not read the devices.'; return; }
    const list: any[] = r.body.result || [];
    status.textContent = list.length ? '' : 'No device is configured.';
    body.innerHTML = '';
    list.forEach(d => body.appendChild(card(d)));
  };

  // No redraw while a name box or picker is in use.
  sec.addEventListener?.('focusin', () => { editing = true; });
  sec.addEventListener?.('focusout', () => { editing = false; });

  const show = async () => {
    const [p, n] = await Promise.all([api('/api/integrations/locations/places').catch(() => null), api('/api/flow/node-choices').catch(() => null)]);
    places = Array.isArray(p?.body?.result) ? p.body.result : [];
    nodes = Array.isArray(n?.body) ? n.body : Array.isArray(n?.body?.result) ? n.body.result : [];
    drawEvery();
    await load();
    clearInterval(timer);
    timer = setInterval(() => { if (sec.offsetParent !== null && !document.hidden) load(); else clearInterval(timer); }, 10000);
  };
  return { show };
}
