import { el } from './helpers.js';
import { state } from './state.js';

/// The help for one choice; blank means the default.
export function choiceHelp(node: any, v: string): string {
  const help = (x: any) => node?.enumDescriptions?.[(node.enumValues || []).indexOf(x)] || '';
  return help(v) || (v === '' && node?.default ? help(String(node.default)) : '');
}

/// The schema of a setting, by its path. Lists and maps are stepped into.
export function schemaAt(...path: string[]): any {
  let nodes: any[] = state.schema || [], found: any = null;
  for (const key of path) {
    found = nodes.find((n: any) => n.key === key);
    if (!found) return null;
    nodes = found.properties || found.valueSchema?.properties || [];
  }
  return found;
}

/// Puts each choice's help on its option, and the chosen one's on the dropdown.
export function choiceTips(sel: any, ...path: string[]) {
  const node = schemaAt(...path);
  Array.from(sel.children || []).forEach((o: any) => { o.title = choiceHelp(node, o.value) || o.title || ''; });
  const base = sel.title || '';
  const show = () => { sel.title = choiceHelp(node, sel.value) || base; };
  sel.addEventListener('change', show);
  show();
  return sel;
}

/// The chosen option's help, as a line under the dropdown.
export function choiceLine(sel: any, path: string[], fallback = '') {
  choiceTips(sel, ...path);
  const node = schemaAt(...path);
  const line = el('div', { class: 'desc choice-help' });
  const show = () => { line.textContent = choiceHelp(node, sel.value) || fallback; };
  sel.addEventListener('change', show);
  show();
  return line;
}
