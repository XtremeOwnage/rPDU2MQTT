// A binding valued from an EG4 inverter: the field is picked from a dropdown filled from the inverter,
// limited to fields that fit the binding's metric and counter.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom, query } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8'))
  .filter(n => n.key !== '_README');
const fail = (m) => { console.error('eg4 check FAILED: ' + m); process.exit(1); };

// The server appends a plugin's type to the binding Type choices, with its own label.
const typeNode = (function find(nodes) {
  for (const n of nodes || []) {
    if (n.key === 'Type' && Array.isArray(n.enumValues)) return n;
    const d = find(n.properties || (n.valueSchema ? [n.valueSchema] : []));
    if (d) return d;
  }
  return null;
})(schema.find(n => n.key === 'EnergyFlow')?.properties);
if (!typeNode) fail('no binding Type in the schema fixture');
typeNode.enumValues = [...typeNode.enumValues, 'eg4'];
typeNode.enumLabels = { eg4: 'EG4 / LuxPower inverter' };

const field = (name, label, metric, unit, value, period = false) => ({ name, label, metric, unit, value, period });
const devices = [
  { device: 'flexboss', ok: true, fields: [
    field('pv1_power', 'PV1 power', 'realpower', 'W', 2140),
    field('battery_power', 'Battery power', 'realpower', 'W', -850),
    field('battery_voltage', 'Battery voltage', 'voltage', 'V', 53.2),
    field('pv_energy_today', 'PV energy today', 'energy', 'kWh', 18.4, true),
    field('pv_energy_total', 'PV energy total', 'energy', 'kWh', 4120.7),
  ] },
  { device: 'second', ok: true, fields: [field('pv2_power', 'PV2 power', 'realpower', 'W', 99)] },
];

let fieldRequests = 0;

const openEditor = async (sources, configured) => {
  fieldRequests = 0;
  const config = {
    History: { Enabled: false },
    Plugins: { eg4: { Enabled: true, Inverters: configured } },
    EnergyFlow: { Nodes: [{ Id: 'main_panel', Label: 'Main panel', Kind: 'panel', Sources: sources }], Links: [] },
  };
  const { sandbox, getEl } = makeDom({
    bodies: (url) => {
      if (url.includes('/api/integrations/eg4/fields')) { fieldRequests++; return { ok: true, result: { ok: true, devices } }; }
      return url.includes('/api/schema') ? schema
        : url.includes('/api/config') ? config
        : url.includes('/api/instances') ? { ok: true, instances: [] }
        : url.includes('/api/flow/derivations') ? { ok: true, metrics: [] }
        : { ok: true };
    },
  });
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'app.js' });
  await new Promise(r => setTimeout(r, 60));

  const link = query(getEl('nav'), 'a', true).find(a => a.dataset.label === 'Nodes');
  if (!link) fail('no Nodes page');
  link.click();
  await new Promise(r => setTimeout(r, 200));

  const sec = query(getEl('sections'), '.section', true).find(s => s.classList.contains('active'));
  const edit = query(sec, 'button', true).find(b => b.textContent === 'Edit');
  if (!edit) fail('no node to edit');
  edit.click();
  await new Promise(r => setTimeout(r, 250));
  return sandbox;
};

const binding = (settings, metric = 'realpower', extra = {}) => ({ Type: 'eg4', Metric: metric, Settings: settings, ...extra });
const rows = (sandbox) => query(sandbox.document.body, '.ne-binding', true);
const fieldSelect = (sandbox, i = 0) => query(rows(sandbox)[i], 'select', true)
  .find(s => query(s, 'option', true).some(o => o.textContent === '— pick a field —'));
const values = (sel) => query(sel, 'option', true).map(o => o.value).filter(Boolean);

{
  const sandbox = await openEditor([binding({ Field: 'pv1_power' })], [{ Id: 'flexboss', Host: '10.0.0.5' }]);
  const sel = fieldSelect(sandbox);
  if (!sel) fail('the field is not offered as a dropdown');
  if (sel.value !== 'pv1_power') fail(`the bound field is not selected: ${sel.value}`);
  const v = values(sel);
  if (!v.includes('battery_power') || v.includes('battery_voltage') || v.includes('pv_energy_today'))
    fail(`fields that do not fit realpower are offered, or fitting ones are missing: ${v}`);
  if (!query(sel, 'option', true).some(o => /2,?140/.test(o.textContent || ''))) fail('fields are not listed with their value');
  const deviceSel = query(rows(sandbox)[0], 'select', true).find(s => query(s, 'option', true).some(o => o.value === 'flexboss'));
  if (deviceSel && deviceSel.style.display !== 'none') fail('an inverter picker is shown with only one inverter');

  sel.value = 'battery_power';
  sel.onchange();
  await new Promise(r => setTimeout(r, 30));
}

{
  const sandbox = await openEditor([binding({ Field: 'pv_energy_today' }, 'energy', { Accumulation: 'period' }),
    binding({ Field: 'pv_energy_total' }, 'energy')], [{ Id: 'flexboss', Host: '10.0.0.5' }]);
  if (values(fieldSelect(sandbox, 0)).join() !== 'pv_energy_today') fail('a period binding offers lifetime counters');
  if (values(fieldSelect(sandbox, 1)).join() !== 'pv_energy_total') fail('a lifetime binding offers daily counters');
  if (fieldRequests !== 1) fail(`two bindings read the inverter ${fieldRequests} times, expected 1`);
}

{
  const sandbox = await openEditor([binding({ Field: 'pv2_power', Device: 'second' })],
    [{ Id: 'flexboss', Host: 'a' }, { Id: 'second', Host: 'b' }]);
  const sel = fieldSelect(sandbox);
  if (!sel || sel.value !== 'pv2_power') fail('the second inverter\'s field is not selected');
  if (values(sel).includes('pv1_power')) fail('another inverter\'s fields are offered');
}

console.log('eg4: the node editor picks an inverter field from a dropdown filtered to the binding\'s metric and counter');
