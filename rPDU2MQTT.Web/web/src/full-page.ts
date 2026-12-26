// A plugin's page on its own, in place of the shell.
import { el, formatNum } from './helpers.js';
import { state } from './state.js';
import { subscribeLive, realtimeLive, onRealtimeState } from './realtime.js';
import { SOURCE_COLOR } from './charts.js';
import { homeEnergy, selfSufficiencyPct, netSelfProducedPct, shareBand, sumKnown } from './energy.js';
import { addFlowSection, type FixedFlow } from './sections/flow.js';
import { fetchPluginPage, pluginPageHost } from './plugin-pages.js';

/// "{integration}/{page}" when the server opened this address as a plugin's page.
export const fullPageId = (): string => (document.querySelector?.('meta[name="full-page"]') as any)?.content || '';

/// Flow with its settings fixed, filling `into`.
function flowView(into: any, fixed: FixedFlow) {
  const page = addFlowSection(el('nav'), el('div'), fixed);
  page.sec.classList.add('flow-fixed');
  into.appendChild(page.sec);
  return page;
}

/// Another plugin's page filling `into`, with `fixed` in place of what this browser remembers.
async function pluginView(into: any, integration: string, id: string, fixed: Record<string, string>) {
  const mount = await fetchPluginPage(integration, id);
  const sec = el('div', { class: 'section active' });
  into.appendChild(sec);
  const page = mount(sec, { ...pluginPageHost(), fixed, followRange: undefined, timelineStrip: undefined });
  page?.show?.();
  return page;
}

export async function startFullPage(address: string) {
  const [integration, id] = address.split('/');
  state.viewer = true;
  state.data = {};
  document.documentElement.classList.add('viewer');
  document.body.innerHTML = '';
  const root = el('div', { class: 'full-page-root' });
  document.body.appendChild(root);
  try {
    (await fetchPluginPage(integration, id))(root, { ...pluginPageHost(), subscribeLive, realtimeLive, onRealtimeState, SOURCE_COLOR, formatNum,
      energy: { homeEnergy, selfSufficiencyPct, netSelfProducedPct, shareBand, sumKnown }, flowView, pluginView });
  } catch (e: any) { root.textContent = `This page could not be loaded: ${e?.message || e}`; }
}
