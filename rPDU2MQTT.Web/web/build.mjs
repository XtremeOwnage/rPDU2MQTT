// GUI build: strip TS types, concatenate modules into wwwroot/app.js, minify styles.css.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = join(here, 'src');
const outDir = join(here, '..', 'wwwroot');

// The entry module (main.ts) goes last; it runs load() at the top level.
const MODULES = [
  'state.ts',
  'helpers.ts',
  'temp-units.ts',
  'theme.ts',
  'realtime.ts',
  'ranges.ts',
  'dirty.ts',
  'tags.ts',
  'template-field.ts',
  'choices.ts',
  'flow-vocabulary.ts',
  'source-editors.ts',
  'energy.ts',
  'cost.ts',
  'history-control.ts',
  'charts.ts',
  'managed-nodes.ts',
  'breaker-legs.ts',
  'context-menu.ts',
  'aggregation.ts',
  'history-sheet.ts',
  'energy-diagram.ts',
  'flow-banners.ts',
  'flow-focus.ts',
  'ribbons.ts',
  'flow-view.ts',
  'node-templates.ts',
  'palette.ts',
  'stack-tables.ts',
  'phone-nav.ts',
  'overrides.ts',
  'circuit-finder.ts',
  'circuit-session.ts',
  'search-select.ts',
  'location-options.ts',
  'entity-extensions.ts',
  'panel-layout.ts',
  'pdf.ts',
  'sections/paths.ts',
  'sections/diagnostics.ts',
  'sections/control.ts',
  'sections/livedata.ts',
  'flow-tree.ts',
  'flow-card.ts',
  'sunburst.ts',
  'treemap.ts',
  'power-map.ts',
  'map-view.ts',
  'flow-map.ts',
  'flow-export.ts',
  'sections/flow.ts',
  'sections/node-editor.ts',
  'sections/nodes.ts',
  'sections/groups.ts',
  'sections/balance.ts',
  'sections/explorer.ts',
  'sections/tags-page.ts',
  'sections/energy-board.ts',
  'sections/overview.ts',
  'sections/mqtt-import.ts',
  'sections/nodedata.ts',
  'sections/timeline.ts',
  'sections/trends-shared.ts',
  'sections/trends.ts',
  'sections/node-trends.ts',
  'sections/circuit-finder.ts',
  'sections/panel-schedule.ts',
  'sections/export.ts',
  'sections/ha-energy.ts',
  'sections/ha-cleanup.ts',
  'sections/home.ts',
  'sections/plugins.ts',
  'sections/features.ts',
  'sections/pdu-tags.ts',
  'plugin-pages.ts',
  'full-page.ts',
  'config-form.ts',
  'actions.ts',
  'main.ts',
];

{
  const seen = new Set();
  const twice = MODULES.filter(m => seen.size === seen.add(m).size);
  if (twice.length) throw new Error("MODULES lists " + twice.join(", ") + " more than once; each module is concatenated once.");
}

function debundle(js) {
  const out = [];
  let inImport = false;
  for (const line of js.split('\n')) {
    if (inImport) {                                  // …still inside a multi-line import
      if (/\bfrom\s*['"]/.test(line) || /^\s*['"]/.test(line)) inImport = false;
      continue;
    }
    if (/^\s*import\b/.test(line)) {
      // One-liners end on the same line; anything else continues until the `from '...'`.
      if (!/\bfrom\s*['"]/.test(line) && !/;\s*$/.test(line)) inImport = true;
      continue;
    }
    out.push(line.replace(/^(\s*)export\s+(?=(const|let|var|function|async|class|type|interface)\b)/, '$1'));
  }
  return out.join('\n');
}

// Whitespace-only tidy; line contents are untouched.
function tidyJs(js) {
  return js.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

// Strip comments and collapse whitespace.
function minifyCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}:;,>])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim() + '\n';
}

async function buildJs() {
  const parts = [];
  for (const rel of MODULES) {
    const ts = await readFile(join(srcDir, rel), 'utf8');
    const js = stripTypeScriptTypes(ts, { mode: 'strip' });
    parts.push(`// ── ${rel} ${'─'.repeat(Math.max(0, 60 - rel.length))}\n${debundle(js)}`);
  }
  await writeFile(join(outDir, 'app.js'), tidyJs(parts.join('\n\n')));
}

async function buildCss() {
  const css = await readFile(join(here, 'styles.css'), 'utf8');
  await writeFile(join(outDir, 'styles.css'), minifyCss(css));
}

await mkdir(outDir, { recursive: true });
await Promise.all([buildJs(), buildCss()]);
console.log('GUI build: wrote wwwroot/app.js + styles.css');
