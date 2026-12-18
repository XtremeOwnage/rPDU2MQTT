// Section-level connection tests + Home Assistant discovery actions (wired from sectionActions()).
import { api, toast, el, btn, busyButton, openSheet } from './helpers.js';
import { state } from './state.js';
import { refreshStatus } from './main.js';

// Test every configured Modbus TCP connection by opening a throwaway connection to each.
export async function testModbus() {
  const conns = (state.data?.Modbus?.Connections) || [];
  if (!conns.length) { toast('No Modbus connections configured — add one first.', false); return; }
  toast(`Testing ${conns.length} Modbus connection(s)…`, true);
  for (const c of conns) {
    if (!c.Host) { toast(`${c.Name || c.Id || 'connection'}: no host set.`, false); continue; }
    const r = await api('/api/modbus/probe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ Host: c.Host, Port: c.Port, UnitId: c.UnitId }) });
    toast(`${c.Name || c.Id}: ${r.body.message || (r.body.ok ? 'OK' : 'failed')}`, r.body.ok);
  }
}

/// Run a connection test and always end with a verdict.
///
/// Each of these used to end at `toast(r.body.message, r.body.ok)`. An answer carrying no message toasted
/// an empty toast, and a fetch that threw — the bridge restarting, a proxy dropping the request — never
/// reached the toast at all: the page kept the optimistic "Testing…" and nothing else, which reads as a
/// test that is still running rather than one that failed.
export type TestResult = { ok: boolean; message: string };

/// Unwraps either shape: a bespoke endpoint's {ok,message} or the generic route's {ok,result:{ok,detail}}.
function testOutcome(body: any): { ok: boolean, message: string } {
  const inner = body?.result;
  if (inner && typeof inner === 'object')
    return { ok: inner.ok !== false, message: inner.detail ?? inner.message ?? (inner.ok !== false ? 'OK' : 'Failed') };
  return { ok: body?.ok !== false, message: body?.message ?? '' };
}

async function runTest(what: string, path: string): Promise<TestResult> {
  let out: TestResult;
  try {
    const r = await api(path, { method: 'POST' });
    const outcome = testOutcome(r.body);
    out = {
      ok: outcome.ok && !!(r.body && r.body.ok),
      message: outcome.message
        || (r.ok ? `${what}: the test answered without saying anything.` : `${what}: the bridge answered ${r.status}.`),
    };
  } catch (e: any) {
    out = { ok: false, message: `${what}: could not reach the bridge (${e?.message || e}).` };
  }
  toast(out.message, out.ok);
  return out;
}

export async function testMqtt() { const r = await runTest('MQTT', '/api/integrations/mqtt/probe'); refreshStatus(); return r; }
export async function testPdu() { return runTest('PDU', '/api/integrations/vertiv/probe'); }
export async function testEmonCms() { const r = await runTest('EmonCMS', '/api/integrations/emoncms/probe'); refreshStatus(); return r; }
export async function testHistory() { const r = await runTest('History', '/api/test/history'); refreshStatus(); return r; }
export async function provisionEmonCmsFeeds() { await runIntegrationAction('emoncms', { name: 'publish', title: 'Provision EmonCMS feeds', description: '', effect: 'write' }); }
export async function deleteEmonCmsFeeds() {
  if (!confirm('⚠️ DELETE ALL EmonCMS feeds created by rPDU2MQTT?\n\n'
    + 'This PERMANENTLY deletes every feed under rPDU2MQTT’s tag/node — and ALL of their stored history in EmonCMS.\n\n'
    + 'It CANNOT be undone. Any EmonCMS dashboards, graphs, apps or virtual feeds that use these feeds will break.\n\n'
    + 'Only continue if you intend to wipe and rebuild them.')) return;
  if (!confirm('Are you absolutely sure?\n\nThis is your last chance to cancel before every rPDU2MQTT feed and its data are destroyed.')) return;
  const typed = prompt('Final confirmation — type  DELETE  (all caps) to permanently delete all rPDU2MQTT feeds:');
  if (typed !== 'DELETE') { toast('Cancelled — nothing was deleted.', false); return; }
  toast('Deleting EmonCMS feeds…', true);
  const r = await api('/api/integrations/emoncms/delete-all-feeds', { method: 'POST' });
  const inner = (r.body || {}).result || {};
  toast(inner.message ?? r.body?.message ?? 'Done.', r.body?.ok !== false);
}
/// List what EmonCMS still holds that this bridge no longer sends or provisions, name it, and delete it on confirmation.
async function cleanupEmonCms(kind: 'inputs' | 'feeds') {
  const r = await api('/api/integrations/emoncms/stale', { method: 'POST' });
  const found = r.body?.result || {};
  if (r.body?.ok === false || found.ok === false) {
    const message = found.message || r.body?.message || 'Could not list old inputs and feeds.';
    toast(message, false);
    return { ok: false, message };
  }
  const names: string[] = found[kind] || [];
  if (!names.length) return { ok: true, message: `No old ${kind} to delete.` };
  const listed = names.slice(0, 15).join('\n') + (names.length > 15 ? `\n…and ${names.length - 15} more` : '');
  const consequence = kind === 'feeds'
    ? 'Deleting a feed deletes its stored history in EmonCMS. It cannot be undone.'
    : 'No feed data is lost: an input only receives readings.';
  if (!confirm(`Delete ${names.length} ${kind} that rPDU2MQTT no longer ${kind === 'inputs' ? 'sends' : 'provisions'}?\n\n${listed}\n\n${consequence}`)) return;
  const d = await api(`/api/integrations/emoncms/sweep-${kind}`, { method: 'POST' });
  const done = d.body?.result || {};
  return { ok: d.body?.ok !== false && done.ok !== false, message: done.message || d.body?.message || 'Done.' };
}
export const cleanupEmonCmsInputs = () => cleanupEmonCms('inputs');
export const cleanupEmonCmsFeeds = () => cleanupEmonCms('feeds');
export async function rediscoverHa() { toast('Requesting discovery…', true); const r = await api('/api/discovery/rediscover', { method: 'POST' }); toast(r.body.message, r.body.ok); }
export async function clearHa() {
  if (!confirm('Clear ALL Home Assistant discovery messages published by rPDU2MQTT — including any left over '
    + 'from earlier versions or configurations? Every entity disappears from Home Assistant until discovery '
    + 'runs again. Nothing belonging to another integration is touched.')) return;
  const r = await api('/api/discovery/clear', { method: 'POST' });
  toast(r.body.message, r.body.ok);
}

// --- Integration actions, rendered from what each integration says it can do -----------------------------
// Nothing here names an integration. The server derives the action list from the capabilities each one
// declares, so a plugin dropped into plugins/ gets its buttons with no TypeScript written for it — which is
// the whole point of the plugin contracts. The hand-wired per-destination functions above are what this
// replaces; they stay until every built-in is converted.

/// Run one action and report what came back.
let integrationsCache: Promise<any[]> | null = null;
function integrationList(): Promise<any[]> {
  integrationsCache ??= api('/api/integrations').then(r => (r.body?.ok ? r.body.integrations || [] : [])).catch(() => []);
  return integrationsCache;
}

/// Whether this plugin's Test runs on the unsaved form.
export async function testsUnsaved(id: string): Promise<boolean> {
  return (await integrationList()).some((i: any) => i.id === id && (i.capabilities || []).includes('tests-unsaved'));
}

/// Whether this plugin reports devices of its own.
export async function suppliesDevices(id: string): Promise<boolean> {
  return id !== 'vertiv' && (await integrationList()).some((i: any) => i.id === id && (i.capabilities || []).includes('device'));
}

/// Test a plugin against the given (unsaved) settings section.
export async function testPluginSettings(id: string, settings: any, what: string) {
  toast(`Testing ${what}…`, true);
  let out: TestResult;
  try {
    const r = await api(`/api/integrations/${encodeURIComponent(id)}/probe`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings }),
    });
    const o = testOutcome(r.body);
    out = { ok: o.ok && !!r.body?.ok, message: o.message || `${what}: no answer.` };
  } catch (e: any) {
    out = { ok: false, message: `${what}: could not reach the bridge (${e?.message || e}).` };
  }
  toast(out.message, out.ok);
  return out;
}

export async function runIntegrationAction(id: string, action: any) {
  // Anything that removes something at the far end is confirmed, and named, before it happens.
  if (action.effect === 'destructive'
    && !confirm(`${action.title}\n\n${action.description}\n\nThis cannot be undone. Continue?`)) return null;

  if (action.name === 'probe' && await testsUnsaved(id))
    return testPluginSettings(id, state.data?.Plugins?.[id] || {}, action.title);

  toast(`${action.title}…`, true);
  const r = await api(`/api/integrations/${encodeURIComponent(id)}/${encodeURIComponent(action.name)}`, { method: 'POST' });
  const body: any = r.body || {};
  // An action returns whatever it likes; show a message if it gave one, otherwise say it finished.
  const result = body.result ?? {};
  const message = body.message ?? result.message ?? result.detail
    ?? (body.ok ? `${action.title} finished.` : `${action.title} failed.`);
  const ok = body.ok !== false && result.ok !== false;
  toast(message, ok);
  return { ok, message, body };
}

/// The buttons for one integration, or null when it has none to offer.
export async function integrationActionBar(id: string): Promise<any> {
  const r = await api('/api/integrations');
  if (!r.body?.ok) return null;
  const found = (r.body.integrations || []).find((i: any) => i.id === id);
  if (!found || !(found.actions || []).length) return null;

  const bar = el('div', { class: 'ld-toolbar' });
  found.actions.forEach((a: any) => {
    const b = btn(a.title, a.effect === 'destructive' ? 'danger' : a.effect === 'write' ? 'primary' : undefined);
    b.title = a.description;
    b.onclick = () => busyButton(b, () => runIntegrationAction(id, a));
    bar.appendChild(b);
  });
  return bar;
}

export async function showEmonCmsPlan() {
  const r = await api('/api/integrations/emoncms/plan', { method: 'POST' });
  const result = r.body?.result || {};
  const inputs: any[] = result.inputs || [];
  const list = el('div', { class: 'emon-plan' });
  const filter = el('input', { type: 'search', placeholder: 'Filter inputs or feeds', class: 'emon-plan-filter' }) as HTMLInputElement;
  const render = () => {
    list.innerHTML = '';
    const q = filter.value.trim().toLowerCase();
    const shown = inputs.filter(i => !q || i.input.toLowerCase().includes(q) || i.steps.some((s: any) => s.target.toLowerCase().includes(q)));
    for (const i of shown) {
      const row = el('div', { class: 'emon-plan-row' }, el('span', { class: 'emon-plan-input', text: i.input }));
      for (const s of i.steps) {
        const calc = s.process !== 'Log to feed';
        row.append(el('span', { class: 'emon-plan-arrow', text: '→' }),
          el('span', { class: 'emon-plan-step' + (calc ? ' calc' : ''), text: s.process + (s.input ? ' ' + s.target : '') }));
        if (!s.input) row.append(el('span', { class: 'emon-plan-arrow', text: '→' }), el('span', { class: 'emon-plan-feed', text: s.target }));
      }
      list.appendChild(row);
    }
    if (!shown.length) list.appendChild(el('div', { class: 'desc', text: result.message || (q ? 'Nothing matches.' : 'Nothing to provision yet.') }));
  };
  filter.oninput = render;
  render();
  const body = el('div', {},
    el('div', { class: 'desc', text: `${inputs.length} input(s), ${result.feeds ?? 0} feed(s). Highlighted steps are calculated by EmonCMS; switch them under Feeds → Calculations.` }),
    filter, list);
  openSheet({ title: 'EmonCMS feed plan', body, wide: true });
}
