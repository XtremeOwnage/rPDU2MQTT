// GUI smoke test: runs app.js on a stub DOM and builds every page. Regenerate schema.fixture.json when config sections change.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom, query } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
// _README is the fixture's note, not part of the schema.
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8'))
  .filter(n => n.key !== '_README');

// A custom flow node bound to an MQTT source (#205).
const config = {
  EnergyFlow: {
    Nodes: [
      // A legacy MQTT binding (migrates to Sources) and Modbus bindings.
      { Id: 'solar', Label: 'Solar',
        Mqtt: [{ Topic: 'solar_assistant/inverter_1/pv_power/state', Metric: 'realpower' }],
        Sources: [{ Type: 'modbus', Connection: 'inv1', Register: 100, Metric: 'energy', DataType: 'float32' },
                  { Type: 'modbus', Connection: 'inv1', Register: 104, Metric: 'undated', DataType: 'float32' }] },
      { Id: 'panel', Label: 'Panel', Value: 100 },
    ],
    Links: [{ From: 'solar', To: 'panel' }],
    MqttExport: true,
  },
  Modbus: { Connections: [{ Id: 'inv1', Name: 'Inverter', Host: '10.0.0.5', Port: 502, UnitId: 1 }] },
};
// Three deep, so a whole supply chain differs from a direct feeder.
const flowGraph = {
  ok: true,
  nodes: [
    { id: 'mppt', label: 'MPPT', kind: 'node', value: 750 },
    { id: 'solar', label: 'Solar', kind: 'node', value: 750 },
    { id: 'panel', label: 'Panel', kind: 'node', value: 750 },
  ],
  links: [
    { source: 'mppt', target: 'solar', value: 750 },
    { source: 'solar', target: 'panel', value: 750 },
  ],
  metric: 'realpower', units: 'W',
};

// Fresh, expired and undated readings.
const liveValues = { ok: true, values: [
  { node: 'solar', metric: 'realpower', value: 4237, reported: 4237, atUtc: new Date().toISOString(), ageSeconds: 3, fresh: true, staleAfterSeconds: 120 },
  { node: 'solar', metric: 'energy', value: null, reported: 91.5, atUtc: new Date(Date.now() - 7200e3).toISOString(), ageSeconds: 7200, fresh: false, staleAfterSeconds: 120 },
  { node: 'solar', metric: 'undated', value: 1234, reported: null, atUtc: null, ageSeconds: null, fresh: null, staleAfterSeconds: null },
] };

// Two settings saved but not running.
const status = {
  ok: true, version: 'test', configWritable: true,
  restart: { required: true, settings: ['MQTT.Connection.Host', 'Gui.Port'] },
};

const bodies = (url) =>
  url.includes('/api/status') ? status :
  url.includes('/api/flow/live') ? liveValues :
  url.includes('/api/schema') ? schema :
  url.includes('/api/instances') ? { ok: true, instances: [] } :
  url.includes('/api/integrations') ? { ok: true, integrations: [{ id: 'vertiv', name: 'Vertiv rPDU', pages: [] }, { id: 'emoncms', name: 'EmonCMS', pages: [] }] } :
  url.includes('/api/plugins') ? [{ key: 'vertiv', name: 'Vertiv rPDU', bundled: true, disabled: false, integrations: ['vertiv'] }] :
  url.includes('/api/config') ? config :
  url.includes('/api/flow') ? flowGraph :
  { ok: true };

// DOM and browser globals are in domstub.mjs.
const { sandbox, getEl, storage } = makeDom({ bodies });


vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'app.js' });
// Let load()'s fetches resolve.
await new Promise(r => setTimeout(r, 50));

// --- Assertions ---
const fail = (m) => { console.error('smoke FAILED: ' + m); process.exit(1); };
const navLinksNow = () => query(getEl('nav'), 'a', true);

const nav = getEl('nav');
// dataset.label is the page name without its icon.
const navLinks = query(nav, 'a', true);
const linkText = navLinks.map(a => a.dataset.label || a.textContent);
const groups = query(nav, '.nav-group', true).map(g => g.textContent);

if (!linkText.length) fail('no nav links were rendered');
for (const g of ['Dashboards', 'Tools', 'Energy Setup', 'Sources', 'Integrations', 'Destinations', 'System'])
  if (!groups.includes(g)) fail(`nav group "${g}" missing (got: ${groups.join(', ')})`);
if (groups.indexOf('Dashboards') !== 0) fail(`the data pages are not the first group (got: ${groups.join(', ')})`);

// Pages and their groups.
const groupOf = (label) => query(nav, '.nav-group-wrap', true).find(w => query(w, 'a', true).some(a => a.dataset.label === label));
const groupTitle = (label) => query(groupOf(label) || nav, '.nav-group', false)?.textContent;
for (const [label, want] of [['Energy', 'Dashboards'], ['Flow', 'Dashboards'], ['Roll-up', 'Dashboards'], ['Trends', 'Dashboards'], ['Node Trends', 'Dashboards'],
  ['Nodes', 'Energy Setup'], ['Tags', 'Energy Setup'], ['Hierarchy', 'Energy Setup'], ['Energy Settings', 'System']])
  if (groupTitle(label) !== want) fail(`${label} is listed under ${groupTitle(label)}, not ${want}`);

// Energy Settings: above Status, and still opened by #settings.
const systemPages = query(groupOf('Energy Settings'), 'a', true);
const energySettings = systemPages.find(a => a.dataset.label === 'Energy Settings');
if (systemPages[systemPages.indexOf(energySettings) + 1]?.dataset.label !== 'Status')
  fail(`Energy Settings is not listed just above Status (got: ${systemPages.map(a => a.dataset.label).join(', ')})`);
if (energySettings.classList.contains('nav-child')) fail('Energy Settings is indented under another page');
if (energySettings.dataset.was !== 'settings') fail('the old #settings address no longer opens Energy Settings');
if (linkText.includes('Settings')) fail('the old Settings page is still listed');

// Every visible schema section has a nav link. Logging is in no NAV_GROUPS list and goes to System.
for (const key of ['MQTT', 'Vertiv', 'EmonCMS', 'HomeAssistant', 'Prometheus', 'Logging'])
  if (!linkText.some(t => t.replace(/\s/g, '').toLowerCase().includes(key.toLowerCase())))
    fail(`schema section "${key}" has no nav link (got: ${linkText.join(', ')})`);

// EnergyFlow has its own pages.
if (linkText.includes('EnergyFlow')) fail('EnergyFlow should be hidden from the config nav');

if (!query(getEl('sections'), '.section', true).length) fail('no sections were rendered');

// The Overview's page buttons.
const jumps = query(getEl('sections'), '.ov-jump', true).map(b => b.textContent);
for (const want of ['Energy', 'Flow', 'Trends'])
  if (!jumps.some(t => t.includes(want))) fail(`the Overview has no button for ${want} (got: ${jumps.join(', ')})`);

// The header shows settings waiting for a restart.
const restartPill = getEl('st-restart');
if (restartPill.classList.contains('is-hidden'))
  fail('the header says nothing about settings that were saved but are not running');
if (!restartPill.textContent.includes('Restart required'))
  fail(`the restart badge does not say what it is: "${restartPill.textContent}"`);
if (!(restartPill.title || '').includes('MQTT.Connection.Host'))
  fail('the restart badge does not name the settings waiting on it');

// --- Change tracking, theme, palette ---

// No edits yet: no save bar.
if (!getEl('savebar').classList.contains('is-hidden'))
  fail('the save bar is showing before anything was edited');

// An edit marks the field, opens the bar and adds a nav badge.
const mqttLink = navLinks.find(a => a.dataset.label === 'MQTT');
if (!mqttLink) fail('no MQTT tab');
mqttLink.click();
const mqttSec = query(getEl('sections'), '.section', true).find(s => s.classList.contains('active'));
if (!mqttSec) fail('clicking the MQTT tab activated no section');
// The stub sets `type` as a property.
const textInput = (f) => query(f, 'input', true).find(i => i.type === 'text');
const hostField = query(mqttSec, '.field', true).find(textInput);
if (!hostField) fail('the MQTT page rendered no text field to edit');
const hostInput = textInput(hostField);
hostInput.value = 'broker.example.test';
hostInput.onchange();

if (!hostField.classList.contains('dirty')) fail('an edited field was not marked as changed');
if (getEl('savebar').classList.contains('is-hidden')) fail('the save bar stayed hidden after an edit');
if (getEl('save-count').textContent !== '1 unsaved change')
  fail(`the save bar miscounted: "${getEl('save-count').textContent}"`);
if (!query(mqttLink, '.nav-badge', false)) fail('the edited page got no nav badge');

// Editing back to the loaded value is not a change.
hostInput.value = '';
hostInput.onchange();
if (!getEl('savebar').classList.contains('is-hidden'))
  fail('reverting an edit left the save bar showing');
if (hostField.classList.contains('dirty')) fail('reverting an edit left the field marked as changed');

// Ctrl+K lists every page.
getEl('cmd-open').click();
const cmdItems = query(getEl('overlay'), '.cmd-item', true);
if (cmdItems.length !== navLinks.length)
  fail(`the palette listed ${cmdItems.length} pages but the nav has ${navLinks.length}`);

// The theme button cycles system, dark, light and is remembered.
getEl('st-theme').click();
if (storage.get('rpdu-theme') !== 'dark') fail(`the theme button did not switch to dark (got ${storage.get('rpdu-theme')})`);
if (sandbox.document.documentElement.getAttribute('data-theme') !== 'dark') fail('the dark theme was not applied to <html>');

// Pages build on first click (#129).
const flowLink = navLinks.find(a => a.dataset.label === 'Flow');
if (!flowLink) fail('no Flow tab');
flowLink.click();
await new Promise(r => setTimeout(r, 50));
const activeSec = () => query(getEl('sections'), '.section', true).find(s => s.classList.contains('active'));
if (!query(activeSec(), 'rect', true).some(r => r.attrs['data-node']))
  fail('the Flow tab did not render the diagram');

// Roll-up, Hierarchy and Energy Settings open without going through the diagram first.
for (const [label, marker, paths] of [['Roll-up', 'Rolled-up values', undefined], ['Hierarchy', 'make that one its only feeder', 'EnergyFlow.Links,EnergyFlow.Parents'], ['Energy Settings', 'Track daily totals', 'EnergyFlow.*']]) {
  const l = navLinksNow().find(a => a.dataset.label === label);
  if (!l) fail(`no ${label} page`);
  if (l.dataset.section !== paths) fail(`the ${label} page counts ${l.dataset.section}, not ${paths}`);
  l.click();
  await new Promise(r => setTimeout(r, 50));
  if (!activeSec().textContent.includes(marker)) fail(`the ${label} page rendered nothing ("${marker}" missing)`);
}

// No date control while History is off.
const energyLink = navLinksNow().find(a => a.dataset.label === 'Energy');
if (!energyLink) fail('no Energy tab');
energyLink.click();
await new Promise(r => setTimeout(r, 100));
const histBars = query(getEl('sections'), 'div', true).filter(d => (d.className || '').includes('history-bar'));
if (!histBars.length) fail('no history control was built at all');
if (!histBars.every(b => (b.className || '').includes('is-hidden')))
  fail('a date picker is offered while the History feature is off');

// Roll-up has no diagram switches.
const rollupLink = navLinksNow().find(a => a.dataset.label === 'Roll-up');
rollupLink.click();
await new Promise(r => setTimeout(r, 50));
for (const sw of ['Animate flow', 'Unmeasured load'])
  if (activeSec().textContent.includes(sw)) fail(`the roll-up table offers "${sw}", which does nothing there`);

// One control per setting.
const everyLabel = () => query(getEl('sections'), 'label', true).map(l => l.textContent);
for (const setting of ['Export tiers to MQTT', 'Track daily totals', 'Infer from a single supply path', 'Derive kWh from power']) {
  const on = everyLabel().filter(t => t.includes(setting)).length;
  if (on !== 1) fail(`"${setting}" has ${on} controls; it belongs in exactly one place`);
}
for (const setting of ['Infer from a single supply path', 'Derive kWh from power'])
  if (!query(getEl('sections'), 'label', true).find(l => l.textContent.includes(setting)).attrs.title)
    fail(`"${setting}" has no help text`);

flowLink.click();
await new Promise(r => setTimeout(r, 50));

// The node editor: migrated MQTT topic, Modbus connection picker, feeders and children.
const nodesLink = navLinks.find(a => a.dataset.label === 'Nodes');
if (!nodesLink) fail('no Nodes tab');
nodesLink.click();
await new Promise(r => setTimeout(r, 50));

const sectionsText = query(getEl('sections'), '.section', true).map(s => s.textContent).join(' ');
if (!sectionsText.includes('Virtual nodes')) fail('the Nodes tab did not render the virtual-node manager');

const editBtn = query(getEl('sections'), 'button', true).find(b => b.textContent === 'Edit');
if (!editBtn) fail('the virtual-node manager rendered no Edit button');
editBtn.click();
await new Promise(r => setTimeout(r, 20));

// The editor is a modal on <body> (#292).
const editor = query(sandbox.document.body, '.node-editor', false);
if (!editor) fail('opening a node did not open the editor modal');
if (query(getEl('sections'), '.node-editor', false)) fail('the node editor rendered inline under the table again');
const editorText = editor.textContent;
if (!editorText.includes('Live value bindings')) fail('opening a node did not render its bindings editor');
if (!editorText.includes('Feeders & children')) fail('the node editor did not render the feeders/children wiring');
if (!query(editor, 'input', true).some(i => i.value === 'solar_assistant/inverter_1/pv_power/state'))
  fail('the node editor did not surface the migrated MQTT binding as an editable topic');
// The Modbus row lists the configured connection.
if (!editorText.includes('Inverter')) fail('the Modbus binding row did not list the configured connection');

// Escape closes it and leaves nothing on <body>.
sandbox.document.dispatch('keydown', { key: 'Escape' });
await new Promise(r => setTimeout(r, 20));
if (query(sandbox.document.body, '.node-editor', false)) fail('Escape did not close the node editor modal');

// --- Wiring in the node editor ---
nodesLink.click();
await new Promise(r => setTimeout(r, 50));

const nodeRow = (id) => query(getEl('sections'), 'tr', true).find(r => query(r, 'code')?.textContent === id);
const solarRow = nodeRow('solar');
if (!solarRow) fail('no row for the solar node in the virtual-node table');
if (query(solarRow, 'select', true).length) fail('the node table rewires a node without opening Edit');
const panelRow = nodeRow('panel');
const fedByCell = query(panelRow, 'td', true).find(td => td.dataset.label === 'Fed by');
if (!/solar/i.test(fedByCell?.textContent || ''))
  fail(`the table shows the wrong direction: panel reads as fed by "${fedByCell?.textContent}"`);

// Solar feeds panel, so panel feeding solar would loop.
query(solarRow, 'button', true).find(b => b.textContent === 'Edit')?.click();
await new Promise(r => setTimeout(r, 20));
const solarEditor = query(sandbox.document.body, '.node-editor', false);
if (!solarEditor) fail('Edit did not open the node editor for solar');
const fedByWire = query(solarEditor, '.ne-wire', true).find(w => query(w, '.ne-wire-label')?.textContent === 'Fed by');
const fedBySel = fedByWire && query(fedByWire, 'select', true)[0];
if (!fedBySel) fail('the node editor offers no way to set what feeds a node without dragging');
const feedOpts = (fedBySel.children || []).map(o => o.value || (o.attrs && o.attrs.value));
if (!feedOpts.includes('panel')) fail(`the Fed by picker does not offer the other nodes: ${feedOpts.join(', ')}`);
fedBySel.value = 'panel';
fedBySel.onchange({});
await new Promise(r => setTimeout(r, 20));
const looped = (config.EnergyFlow.Links || []).some(l => l.From === 'panel' && l.To === 'solar');
if (looped) fail('the Fed by picker accepted a wiring that closes a feeder loop');
sandbox.document.dispatch('keydown', { key: 'Escape' });
await new Promise(r => setTimeout(r, 20));

// --- Flow hover card ---
flowLink.click();
await new Promise(r => setTimeout(r, 50));
const nodeRect = query(getEl("sections"), "rect", true).find(r => r.attrs["data-node"] === "solar" && r._on.mouseenter);
if (!nodeRect) fail("no Sankey node exposes a hover handler");
nodeRect.dispatch("mouseenter", { clientX: 100, clientY: 100 });

const cardEl = query(getEl("body") === undefined ? sandbox.document.body : sandbox.document.body, ".node-card", false);
if (!cardEl) fail("hovering a node rendered no card");
const cardText = cardEl.textContent;
for (const want of ["Solar", "solar"])
  if (!cardText.includes(want)) fail(`the hover card is missing "${want}" (got: ${cardText})`);
if (!cardEl.classList.contains("show")) fail("the hover card was built but never shown");
nodeRect.dispatch("mouseleave", {});
if (cardEl.classList.contains("show")) fail("the hover card stayed up after the pointer left");

// --- Focus a supply path ---
const sankeyNodes = query(getEl('sections'), 'rect', true).filter(r => r.attrs['data-node']);
if (!sankeyNodes.length) fail('no Sankey node carries a data-node tag for focusing');
const panelRect = sankeyNodes.find(r => r.attrs['data-node'] === 'panel');
if (!panelRect) fail('the fixture graph did not render its "panel" node');

const trace = () => {
  panelRect.dispatch('click', { stopPropagation() {} });
  const entry = query(getEl('sections'), '.ctx-menu-item', true).find(x => x.textContent === 'Trace its supply');
  if (!entry) fail('a click on a node did not offer to trace its supply');
  entry.onclick();
};
trace();
const focusSvg = query(getEl('sections'), 'svg', true).find(x => x.classList.contains('flow-focus'));
if (!focusSvg) fail('clicking a node did not focus its supply path');
// solar feeds panel: both are on the path.
const lit = query(focusSvg, 'rect', true).filter(r => r.classList.contains('on-path')).map(r => r.attrs['data-node']);
for (const want of ['panel', 'solar', 'mppt'])
  if (!lit.includes(want)) fail(`focusing "panel" left "${want}" off the path (lit: ${lit.join(', ')})`);
if (!query(focusSvg, 'path', true).some(p => p.classList.contains('on-path')))
  fail('the ribbon feeding the focused node was not lit');

trace();
if (focusSvg.classList.contains('flow-focus')) fail('tracing the focused node again did not restore the view');
// --- Node Data: expired readings are listed and marked ---
const dataLink = navLinksNow().find(a => a.dataset.label === 'Node Data');
if (!dataLink) fail('no Node Data tab');
dataLink.click();
await new Promise(r => setTimeout(r, 50));
const dataSec = query(getEl('sections'), '.section', true).find(x => x.classList.contains('active'));
if (!dataSec) fail('clicking Node Data activated no section');
const dataText = dataSec.textContent;
// The source is on the metric cell's hover (#514).
if (!query(dataSec, 'td', true).some(td => String(td.title || td.attrs?.title || '').includes('solar_assistant/inverter_1/pv_power/state')))
  fail('the Node Data page did not name the bound MQTT source');
if (query(dataSec, 'th', true).some(th => th.textContent === 'Source')) fail('the Node Data page still has a Source column');
const dots = query(dataSec, '.dot', true);
if (!dots.some(d => d.classList.contains('bad'))) fail('a stale reading was not flagged on the Node Data page');
if (!dots.some(d => d.classList.contains('good'))) fail('a fresh reading was not marked fresh on the Node Data page');

// An undated value is still shown.
if (!dataText.includes('1,234')) fail('a reading with no timestamp was not shown at all');
if (!dataText.includes('no timestamp')) fail('a reading with no timestamp is reported as never having arrived');

// --- Bundler: multi-line imports are removed ---
const bundle = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
for (const stray of [/^\s*import\s/m, /^\s*\}\s*from\s/m, /^\s*from\s+['"]/m])
  if (stray.test(bundle))
    fail(`the bundle still contains an import statement (${stray}) — a multi-line import was only half removed`);

// --- Stylesheet: a checkbox size rule must not match .switch ---
const sheet = await readFile(new URL('../wwwroot/styles.css', import.meta.url), 'utf8');
for (const m of sheet.matchAll(/(^|\})([^{}]*input\[type=checkbox\][^{}]*)\{([^}]*)\}/g)) {
  const selector = m[2].trim(), body = m[3];
  if (!/(^|;)\s*(width|height)\s*:/.test(body)) continue;          // not a sizing rule
  if (selector.includes('.switch') && !selector.includes(':not(.switch)')) continue;  // the switch's own
  if (!selector.includes(':not(.switch)'))
    fail(`"${selector}" sizes checkboxes without excluding .switch — it outranks the switch rules and `
       + 'collapses every toggle. Add :not(.switch), or raise the switch selector above it.');
}

// The Energy Dashboard's token is on the Home Assistant page.
{
  const haLink = query(getEl('nav'), 'a', true).find(a => a.dataset.label === 'Home Assistant');
  if (!haLink) fail('no Home Assistant page');
  haLink.click();
  await new Promise(r => setTimeout(r, 120));
  const ha = query(getEl('sections'), '.section', true).find(s => s.classList.contains('active'));
  const labels = query(ha, 'div', true).concat(query(ha, 'label', true)).map(e => (e.textContent || '').trim());
  for (const want of ['Token', 'URL']) {
    if (!labels.includes(want)) fail(`the Energy Dashboard's ${want} is not on the Home Assistant page`);
  }

  // Masked, with a Show button.
  const tokenField = query(ha, 'div', true).find(d => (d.dataset?.path || '').endsWith('HomeAssistant.Token'));
  if (!tokenField) fail('the token field has no path to identify it');
  const box = query(tokenField, 'input', true)[0];
  if (box?.type !== 'password') fail(`the Home Assistant token renders as ${box?.type} — it is a credential`);
  const eye = query(tokenField, 'button', true).find(b => /Show|Hide/.test(b.textContent || ''));
  if (!eye) fail('a masked credential has no way to be read back');
  eye.onclick({});
  if (box.type !== 'text') fail('the reveal button does not reveal');
  eye.onclick({});
  if (box.type !== 'password') fail('the reveal button does not hide again');
}

// HA Energy Mapping sits under Home Assistant.
{
  const links = query(getEl('nav'), 'a', true).map(a => a.dataset.label);
  const mapping = links.indexOf('HA Energy Mapping');
  if (mapping < 1) fail('HA Energy Mapping is not in the nav');
  if (links[mapping - 1] !== 'Home Assistant')
    fail(`HA Energy Mapping is nested under ${links[mapping - 1]}, not Home Assistant`);
}

console.log(`smoke: build() rendered ${linkText.length} nav links across ${groups.length} groups; `
  + `Flow + Nodes editors OK; change tracking, palette (${cmdItems.length} pages) and theme OK`);
