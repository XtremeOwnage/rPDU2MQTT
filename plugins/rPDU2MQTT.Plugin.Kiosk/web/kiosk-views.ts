// Kiosk settings page.
let api: any, btn: any, el: any, ensure: any, toast: any, state: any, refreshDirty: any, saveConfig: any, searchSelect: any, schemaAt: any, choiceHelp: any, pages: () => any[] = () => [];

export const KV_TYPES: [string, string][] = [
  ['overview', 'Overview'], ['sankey', 'Sankey'], ['sunburst', 'Sunburst'], ['treemap', 'Treemap'], ['map', 'Map'],
  ['solar', 'Solar Array'], ['floor-plan', 'Floor Plan'],
];
const KV_METRICS: [string, string][] = [['realpower', 'Power'], ['energy_d', 'Energy today'], ['cost_d', 'Cost today'], ['apparentpower', 'Apparent power'], ['current', 'Current']];
const KV_SMALL: [string, string][] = [['0', 'Off'], ['adaptive', 'Adaptive'], ['0.5', '0.5%'], ['1', '1%'], ['2', '2%'], ['5', '5%']];
const KV_ROUTING: [string, string][] = [['curved', 'Curved'], ['ortho', 'Wiring'], ['ortho-round', 'Wiring, rounded']];
const KV_DIRECTIONS: [string, string][] = [['auto', 'Auto'], ['down', 'Vertical'], ['across', 'Horizontal']];
const KV_ITEMS: [string, string][] = [['outlets', 'Outlets and switches'], ['lights', 'Lights and fans'], ['appliances', 'Appliances and devices'], ['power', 'Panels and power'], ['network', 'Network']];
const KV_READINGS: [string, string][] = [['power', 'Power'], ['vin', 'Volts'], ['iin', 'Amps'], ['temp', 'Temperature'], ['dev', 'Deviation'], ['rated', '% of rated']];
const KV_PERIODS: [string, string][] = [['now', 'Power now'], ['today', 'Today'], ['week', 'This week'], ['circuits', 'Circuits']];
const KV_THEMES: [string, string][] = [['', 'System'], ['dark', 'Dark'], ['light', 'Light']];
/// The plugin page a type of view draws.
const KV_NEEDS: Record<string, [string, string]> = { solar: ['tigo', 'Tigo TAP'], 'floor-plan': ['locations', 'Locations'] };

export const kvSlug = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/// `base` as a unique address.
export function kvFreeId(views: any[], base: string, own?: any): string {
  const stem = kvSlug(base) || 'view';
  const taken = new Set(views.filter(v => v !== own).map(v => String(v.Id).toLowerCase()));
  let id = stem, n = 2;
  while (taken.has(id)) id = `${stem}-${n++}`;
  return id;
}

export const kvUrl = (v: any) => `${location.origin}/kiosk/${encodeURIComponent(v.Id)}`;
const kvTypeName = (t: string) => KV_TYPES.find(([k]) => k === t)?.[1] || t;

export default function mount(sec: any, host: any) {
  ({ api, btn, el, ensure, toast, state, refreshDirty, saveConfig, searchSelect, schemaAt, choiceHelp } = host);
  pages = host.pages || pages;
  let builtIn: any[] = [];
  let open: any = null;
  let adding = false;
  let failed = '';

  const settings = () => ensure(ensure(state.data, 'Plugins', {}), 'kiosk', {});
  const views = (): any[] => state.data?.Plugins?.kiosk?.Views || builtIn;
  /// Copies the built-in views into the configuration on first edit.
  const edit = (change: () => void) => {
    if (!state.data?.Plugins?.kiosk?.Views) settings().Views = builtIn;
    change();
    refreshDirty();
    render();
  };

  const save = btn('Save', 'primary edit-only');
  save.onclick = () => saveConfig(() => render());
  const add = btn('Add view', 'edit-only');
  add.onclick = () => { adding = !adding; render(); };
  const types = el('div', { class: 'kv-types' });
  const list = el('div', { class: 'kv-list' });
  sec.append(el('div', { class: 'kv-head' }, el('h2', { text: 'Kiosk' }), add, save), types, list);

  const setting = (key: string) => schemaAt?.('kiosk', 'Views', key);
  const mark = (help?: string) => help ? el('span', { class: 'hint', text: ' ⓘ', title: help }) : null;
  const field = (label: string, key: string, ...body: any[]) => el('div', { class: 'kv-field' },
    el('div', { class: 'kv-label', text: label }, mark(setting(key)?.description)), el('div', { class: 'kv-control' }, ...body));
  const check = (label: string, on: boolean, set: (on: boolean) => void, help = '') => {
    const box = el('input', { type: 'checkbox' });
    box.checked = on;
    box.onchange = () => edit(() => set(box.checked));
    return el('label', { class: 'kv-check' }, box, ' ' + label, mark(help));
  };
  let group = 0;
  const radios = (choices: [string, string][], value: string, set: (v: string) => void, key = '') => {
    const node = key ? setting(key) : null;
    const name = `kv-${group++}`;
    return choices.map(([v, label]) => {
      const r = el('input', { type: 'radio', name });
      r.value = v;
      r.checked = v === value;
      r.onchange = () => edit(() => set(v));
      return el('label', { class: 'kv-check' }, r, ' ' + label, mark(node && v ? choiceHelp(node, v) : ''));
    });
  };
  const text = (value: string, set: (v: string) => void) => {
    const input = el('input', { type: 'text' });
    input.value = value;
    input.onchange = () => edit(() => set(input.value.trim()));
    return input;
  };

  const textSize = (v: any) => {
    const size = el('input', { type: 'number', min: '50', max: '300', step: '10' });
    size.value = String(v.TextSize || 100);
    size.onchange = () => edit(() => { v.TextSize = Math.min(300, Math.max(50, Number(size.value) || 100)); });
    return field('Text size', 'TextSize', size, el('span', { text: '%' }));
  };

  const flowFields = (v: any): any[] => {
    const nodes: any[] = (state.data?.EnergyFlow?.Nodes || []).filter((n: any) => n?.Id);
    const feeds = new Set((state.data?.EnergyFlow?.Links || []).map((l: any) => l.From));
    const choices = [{ value: '', label: 'Everything' }, ...nodes.filter(n => feeds.has(n.Id) || n.Id === v.Node).map(n => ({ value: n.Id, label: n.Label || n.Id, hint: n.Id }))];
    const groups: any[] = (state.data?.EnergyFlow?.Groups || []).filter((g: any) => g?.Id);
    const expand: string[] = v.Expand || [];
    // One of the two always stays on.
    const half = (key: string, other: string) => check(key, v[key] !== false, on => { v[key] = on; if (!on) v[other] = true; }, setting(key)?.description);
    const priced = Number(state.data?.Gui?.EnergyPrice) > 0;
    return [
      field('Measurement', 'Metric', ...radios(KV_METRICS.filter(([k]) => k !== 'cost_d' || priced || v.Metric === k), v.Metric || 'realpower', m => { v.Metric = m; }, 'Metric')),
      field('Start at', 'Node', searchSelect(choices, v.Node || '', (id: string) => edit(() => { v.Node = id || null; }))),
      field('Show', '', ...(v.Type === 'sunburst' || v.Type === 'treemap' ? [half('Sources', 'Destinations'), half('Destinations', 'Sources')] : []), check('Unmeasured load', v.Unmeasured !== false, on => { v.Unmeasured = on; }, setting('Unmeasured')?.description),
        ...(v.Type === 'sankey' || v.Type === 'map' ? [check('Moving flow', v.Animate !== false, on => { v.Animate = on; }, setting('Animate')?.description)] : [])),
      field('Hide', '', check('Empty', v.HideEmpty !== false, on => { v.HideEmpty = on; }, setting('HideEmpty')?.description), check('No data', !!v.HideNoData, on => { v.HideNoData = on; }, setting('HideNoData')?.description)),
      field('Hide under', 'HideSmall', ...radios(KV_SMALL, v.HideAdaptive ? 'adaptive' : String(Number(v.HideSmall) || 0), p => { v.HideAdaptive = p === 'adaptive'; v.HideSmall = Number(p) || 0; })),
      v.Type === 'sankey' ? field('Routing', 'Routing', ...radios(KV_ROUTING, v.Routing || 'curved', r => { v.Routing = r; }, 'Routing')) : null,
      v.Type === 'map' ? field('Direction', 'Direction', ...radios(KV_DIRECTIONS, v.Direction || 'auto', d => { v.Direction = d; }, 'Direction')) : null,
      groups.length ? field('Expanded groups', 'Expand', check('All', !!v.ExpandAll, on => { v.ExpandAll = on; }, setting('ExpandAll')?.description), ...(v.ExpandAll ? [] : groups.map(g => check(g.Label || g.Id, expand.includes(g.Id),
        on => { v.Expand = on ? [...expand, g.Id] : expand.filter(x => x !== g.Id); })))) : null,
      textSize(v),
    ];
  };

  const floorFields = (v: any): any[] => {
    const hide: string[] = v.HideItems || [];
    const floors: [string, string][] = (state.data?.Plugins?.locations?.Sites || [])
      .flatMap((s: any) => (s.Floors || []).map((f: any) => [f.Id, f.Name || f.Id]));
    return [
      floors.length ? field('Floor', 'Floor', ...radios(floors, floors.some(([id]) => id === v.Floor) ? v.Floor : floors[0][0], f => { v.Floor = f; })) : null,
      field('Shade by', 'Period', ...radios(KV_PERIODS, v.Period || 'now', p => { v.Period = p; }, 'Period')),
      field('Show', '', check('Wiring', !!v.Wiring, on => { v.Wiring = on; }, setting('Wiring')?.description), check('Sizes', !!v.Sizes, on => { v.Sizes = on; }, setting('Sizes')?.description), check('Outdoor areas', v.Outdoor !== false, on => { v.Outdoor = on; }, setting('Outdoor')?.description)),
      field('Items', '', ...KV_ITEMS.map(([k, label]) => check(label, !hide.includes(k), on => { v.HideItems = on ? hide.filter(x => x !== k) : [...hide, k]; }, choiceHelp?.(setting('HideItems')?.valueSchema, k)))),
      textSize(v),
    ];
  };

  const fields = (v: any) => {
    const all = views();
    const remove = btn('Remove', 'danger');
    remove.onclick = () => { open = null; edit(() => { all.splice(all.indexOf(v), 1); }); };
    const move = (by: number) => {
      const b = btn(by < 0 ? 'Move up' : 'Move down');
      const at = all.indexOf(v), to = at + by;
      b.disabled = to < 0 || to >= all.length;
      b.onclick = () => edit(() => { all.splice(at, 1); all.splice(to, 0, v); });
      return b;
    };
    return el('div', { class: 'kv-fields edit-only' },
      field('Name', 'Name', text(v.Name || '', name => { v.Name = name || kvTypeName(v.Type); })),
      field('Address', 'Id', el('span', { class: 'kv-prefix', text: '/kiosk/' }), text(v.Id, id => { v.Id = kvFreeId(all, id, v); })),
      field('Access', '', check('Require sign-in', v.RequireSignIn !== false, on => { v.RequireSignIn = on; }, setting('RequireSignIn')?.description)),
      field('Theme', 'Theme', ...radios(KV_THEMES, v.Theme || '', t => { v.Theme = t || null; }, 'Theme')),
      field('Header', 'Header', check('Title, alerts and clock', v.Header !== false, on => { v.Header = on; })),
      ...(['sankey', 'sunburst', 'treemap', 'map'].includes(v.Type) ? flowFields(v) : []),
      v.Type === 'solar' ? field('Reading', 'Reading', ...radios(KV_READINGS, v.Reading || 'power', r => { v.Reading = r; }, 'Reading')) : null,
      ...(v.Type === 'floor-plan' ? floorFields(v) : []),
      el('div', { class: 'kv-actions' }, move(-1), move(1), remove));
  };

  const row = (v: any) => {
    const url = kvUrl(v);
    const on = el('input', { type: 'checkbox', title: 'Enabled' });
    on.checked = v.Enabled !== false;
    on.disabled = state.viewer;
    on.onchange = () => edit(() => { v.Enabled = on.checked; });
    const copy = btn('Copy');
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(url); toast('Copied.', true); }
      catch { getSelection()?.selectAllChildren(link); toast('Press Ctrl+C to copy the selected address.', true); }
    };
    const link = el('a', { class: 'kv-url', href: url, target: '_blank', rel: 'noopener', text: url });
    const settingsBtn = btn('Settings', 'edit-only' + (open === v ? ' primary' : ''));
    settingsBtn.onclick = () => { open = open === v ? null : v; render(); };
    const need = KV_NEEDS[v.Type];
    const missing = need && !pages().some((p: any) => p.integration === need[0]);
    const card = el('section', { class: 'kv-view' + (v.Enabled === false ? ' is-off' : '') },
      el('div', { class: 'kv-row' },
        el('label', { class: 'kv-name' }, on, el('strong', { text: v.Name || kvTypeName(v.Type) }), el('span', { class: 'kv-type', text: kvTypeName(v.Type) })),
        link,
        v.RequireSignIn === false ? el('span', { class: 'pill warn', text: 'No sign-in' }) : null,
        missing ? el('span', { class: 'pill bad', text: `${need[1]} plugin is off` }) : null,
        copy, settingsBtn),
      open === v ? fields(v) : null);
    card.dataset.view = v.Id;
    return card;
  };

  const render = () => {
    types.innerHTML = '';
    types.hidden = !adding;
    add.classList.toggle('primary', adding);
    if (adding) KV_TYPES.forEach(([type, name]) => {
      const b = btn(name);
      b.title = choiceHelp?.(setting('Type'), type) || '';
      b.onclick = () => {
        adding = false;
        edit(() => {
          open = { Id: kvFreeId(views(), name), Name: name, Type: type, Enabled: true, RequireSignIn: true, Header: true, TextSize: 140 };
          views().push(open);
        });
      };
      types.appendChild(b);
    });
    list.innerHTML = '';
    if (failed) list.appendChild(el('div', { class: 'desc', text: failed }));
    views().forEach(v => list.appendChild(row(v)));
  };

  const load = async () => {
    const r: any = await api('/api/integrations/kiosk/views');
    failed = r.body?.result?.ok ? '' : r.body?.message || 'The views could not be read.';
    if (!failed) builtIn = r.body.result.views;
    render();
  };
  return { show: load };
}
