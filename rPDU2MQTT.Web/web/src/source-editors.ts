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
import { el, btn, api, formatNum } from './helpers.js';
import { state } from './state.js';

/// Renders the Source and Details cells for one binding. Returns the two cells, in order.
export type SourceEditor = (src: any, onChange: () => void) => [any, any];

const editors = new Map<string, SourceEditor>();

/// Register a bespoke editor for a source type. Built-ins call this; a future plugin editor would too.
export function registerSourceEditor(type: string, editor: SourceEditor) {
  editors.set(type.toLowerCase(), editor);
}

/// The editor for a type, or null when it should use the generic one.
export function sourceEditorFor(type: string | undefined): SourceEditor | null {
  return editors.get((type || 'mqtt').toLowerCase()) || null;
}

/// The generic editor: the binding's own Settings, as editable rows.
///
/// Deliberately shows what is there rather than guessing what should be — the server knows a plugin's
/// source type exists but nothing describes its fields, and inventing a form for fields nobody declared
/// would be worse than an honest key/value list.
export function genericSourceEditor(src: any, onChange: () => void): [any, any] {
  if (!src.Settings) src.Settings = {};

  const rows = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } });

  const draw = () => {
    rows.innerHTML = '';
    Object.keys(src.Settings).forEach(key => {
      const row = el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } });
      const k = el('input', { type: 'text', value: key, style: { width: '110px' } }) as HTMLInputElement;
      const v = el('input', { type: 'text', value: String(src.Settings[key] ?? ''), style: { width: '150px' } }) as HTMLInputElement;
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

let iotaWattSeriesCache: Promise<any[]> | null = null;

/// Every configured IoTaWatt's series with its current value, fetched once per page load.
function iotaWattSeries(force = false): Promise<any[]> {
  if (force || !iotaWattSeriesCache) {
    iotaWattSeriesCache = api('/api/integrations/iotawatt/series', { method: 'POST' })
      .then(r => (r.body?.result?.devices || []) as any[])
      .catch(() => [] as any[]);
  }
  return iotaWattSeriesCache;
}

/// Device (only when more than one is configured) and series, as dropdowns filled from the device.
function iotaWattSourceEditor(src: any, onChange: () => void): [any, any] {
  if (!src.Settings) src.Settings = {};
  const devices: any[] = ((state.data?.Plugins?.iotawatt?.Devices) || []).filter((d: any) => d && d.Id && d.Enabled !== false);

  const deviceSel = el('select', { style: { width: 'auto' } }) as HTMLSelectElement;
  devices.forEach(d => deviceSel.appendChild(el('option', { value: d.Id, text: d.Name || d.Id })));
  if (src.Settings.Device) deviceSel.value = src.Settings.Device;
  deviceSel.style.display = devices.length > 1 ? '' : 'none';

  const seriesSel = el('select', { style: { width: 'auto', minWidth: '160px' } }) as HTMLSelectElement;
  const detail = el('div', { class: 'desc', style: { margin: '0' }, text: '' });
  const refresh = btn('↻');
  refresh.title = 'Read the series list from the IoTaWatt again.';

  const device = () => devices.length > 1 ? deviceSel.value : (devices[0]?.Id || '');

  const draw = (force = false) => {
    seriesSel.innerHTML = '';
    seriesSel.appendChild(el('option', { value: '', text: 'loading…' }));
    iotaWattSeries(force).then(all => {
      const d = all.find(x => x.device === device()) || (devices.length <= 1 ? all[0] : null);
      const list: any[] = d?.series || [];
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

let eg4FieldsCache: Promise<any[]> | null = null;

function eg4Fields(force = false): Promise<any[]> {
  if (force || !eg4FieldsCache) {
    eg4FieldsCache = api('/api/integrations/eg4/fields', { method: 'POST' })
      .then(r => (r.body?.result?.devices || []) as any[])
      .catch(() => [] as any[]);
  }
  return eg4FieldsCache;
}

/// Inverter (only when more than one is configured) and the fields that fit the binding's metric.
function eg4SourceEditor(src: any, onChange: () => void): [any, any] {
  if (!src.Settings) src.Settings = {};
  const inverters: any[] = ((state.data?.Plugins?.eg4?.Inverters) || []).filter((d: any) => d && d.Id && d.Enabled !== false);

  const deviceSel = el('select', { style: { width: 'auto' } }) as HTMLSelectElement;
  inverters.forEach(d => deviceSel.appendChild(el('option', { value: d.Id, text: d.Id })));
  if (src.Settings.Device) deviceSel.value = src.Settings.Device;
  deviceSel.style.display = inverters.length > 1 ? '' : 'none';

  const fieldSel = el('select', { style: { width: 'auto', minWidth: '180px' } }) as HTMLSelectElement;
  const detail = el('div', { class: 'desc', style: { margin: '0' }, text: '' });
  const refresh = btn('↻');
  refresh.title = 'Read the inverter again.';

  const device = () => inverters.length > 1 ? deviceSel.value : (inverters[0]?.Id || '');
  const fits = (f: any) => f.metric === (src.Metric || 'realpower')
    && (f.metric !== 'energy' || f.period === (src.Accumulation === 'period'));

  const draw = (force = false) => {
    eg4Fields(force).then(all => {
      const d = all.find(x => x.device === device()) || (inverters.length <= 1 ? all[0] : null);
      const list: any[] = d?.fields || [];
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
