// Plugin-provided GUI pages, mounted on first open.
import { activate, api, btn, busyButton, closeSheet, el, ensure, formatMeasure, navLink, openSheet, saveFile, svgEl, toast } from './helpers.js';
import { state } from './state.js';
import { refreshDirty } from './dirty.js';
import { saveConfig } from './sections/flow.js';
import { followRange, rangeMoment, setRange, LIVE } from './history-control.js';
import { openHistorySheet } from './history-sheet.js';
import { busyInSection } from './realtime.js';
import { timelineStrip } from './sections/timeline.js';
import { stepToFit } from './sections/trends-shared.js';
import { tempUnit, toTemp, fromTemp, fmtTemp } from './temp-units.js';
import { setManagedRules } from './managed-nodes.js';
import { sparkline } from './charts.js';
import { analyse } from './circuit-finder.js';
import { circuitSession } from './circuit-session.js';
import { searchSelect } from './search-select.js';
import { makeMenu } from './context-menu.js';
import { tagInput } from './tags.js';
import { pdfDocument, pdfPage, pdfTextWidth, pdfWrap } from './pdf.js';

export type PluginPage = { integration: string; id: string; title: string; group: string; icon?: string; configSection?: string };

export let pluginPages: PluginPage[] = [];
/** Ids of the integrations running in this process. */
export let integrationIds = new Set<string>();

export async function loadPluginPages() {
  try {
    const r = await api('/api/integrations');
    integrationIds = new Set((r.body?.integrations || []).map((i: any) => i.id));
    pluginPages = (r.body?.integrations || []).flatMap((i: any) =>
      (i.pages || []).map((p: any) => ({ ...p, integration: i.id })));
    setManagedRules((r.body?.integrations || []).flatMap((i: any) => (i.managedNodes || []).map((m: any) => ({ ...m, integration: i.id }))));
  } catch { pluginPages = []; }
}

/// A page's mount function, its styles already in the document.
export async function fetchPluginPage(integration: string, id: string): Promise<(section: any, host: any) => any> {
  const base = `/api/integrations/${encodeURIComponent(integration)}/pages/${encodeURIComponent(id)}`;
  const [js, css] = await Promise.all([fetch(base + '.js', { cache: 'no-cache' }).then(r => r.ok ? r.text() : Promise.reject(new Error('HTTP ' + r.status))),
    fetch(base + '.css', { cache: 'no-cache' }).then(r => r.ok ? r.text() : '')]);
  if (css) (document.head ?? document.body).appendChild(el('style', { text: css }));
  return new Function(js)();
}

export const pluginPageHost = () => ({ api, btn, el, ensure, toast, state, refreshDirty, saveConfig, openHistorySheet, busyInSection, timelineStrip, stepToFit,
  openSheet, closeSheet, svgEl, formatMeasure, sparkline, analyse, circuitSession, searchSelect, makeMenu, saveFile, tagInput, busyButton,
  pdf: { document: pdfDocument, page: pdfPage, textWidth: pdfTextWidth, wrap: pdfWrap },
  followRange, rangeMoment, goLive: () => setRange(LIVE),
  pages: () => pluginPages,
  temp: { unit: tempUnit, to: toTemp, from: fromTemp, fmt: fmtTemp } });

export function pluginPageTool(p: PluginPage) {
  return (nav: any, sections: any) => {
    const link = navLink(nav, p.title, p.icon || '•');
    if (p.configSection) link.dataset.section = p.configSection;
    const sec = el('div', { class: 'section' });
    sections.appendChild(sec);
    let page: any = null;
    const mount = async () => {
      if (page) return;
      try {
        page = (await fetchPluginPage(p.integration, p.id))(sec, pluginPageHost()) || {};
      } catch (e: any) {
        sec.textContent = '';
        sec.append(el('h2', { text: p.title }), el('div', { class: 'desc', text: `${p.title} could not be loaded: ${e?.message || e}` }));
      }
    };
    link.onclick = async () => {
      activate(link, sec);
      const first = !page;
      await mount();
      // A page mounted just now missed the activation: let it pick up the header's time, and drop the
      // "live only" banner if it follows that time.
      if (first) try { window.dispatchEvent?.(new CustomEvent('rpdu:activate')); } catch { /* no CustomEvent */ }
      page?.show?.();
    };
    return { link, sec };
  };
}
