// The drawing on the Flow page as a standalone SVG or PNG.
import { saveFile, svgEl } from './helpers.js';

const FX_PAD = 16, FX_TITLE = 24, FX_SIDE_MAX = 8192, FX_AREA_MAX = 50e6;
const FX_SHAPES = ['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan'];
/// Properties written onto each shape, with the value that needs no writing.
const FX_LINE: [string, string][] = [['stroke-width', '1px'], ['stroke-dasharray', 'none'], ['stroke-linecap', 'butt'], ['stroke-linejoin', 'miter'], ['paint-order', 'normal']];
const FX_TEXT: [string, string][] = [['font-family', ''], ['font-size', ''], ['font-weight', '400'], ['font-style', 'normal'], ['text-anchor', 'start'], ['dominant-baseline', 'auto']];

type FxPart = { nodes: any[]; w: number; h: number; title: string };

/// Reads any CSS colour as a hex and an opacity, which every SVG reader takes.
function fxColours() {
  const g = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!;
  const known = new Map<string, [string, number]>();
  return (css: string): [string, number] => {
    if (!known.has(css)) {
      g.clearRect(0, 0, 1, 1);
      g.fillStyle = css;
      g.fillRect(0, 0, 1, 1);
      const [r, b, c, a] = g.getImageData(0, 0, 1, 1).data;
      known.set(css, ['#' + [r, b, c].map(v => v.toString(16).padStart(2, '0')).join(''), Math.round(a / 2.55) / 100]);
    }
    return known.get(css)!;
  };
}

/// A copy of an SVG element with its computed style written onto it, or null when it is not shown.
function fxCopy(from: any, colour: (css: string) => [string, number]): any {
  const name = String(from.tagName).toLowerCase(), cs = getComputedStyle(from);
  if (cs.display === 'none' || name === 'title' || from.classList?.contains('flow-stream')) return null;
  const to = from.cloneNode(false);
  ['class', 'style', 'tabindex', 'role', 'aria-label', 'pointer-events'].forEach(a => to.removeAttribute(a));
  [...to.attributes].filter((a: any) => a.name.startsWith('data-')).forEach((a: any) => to.removeAttribute(a.name));
  if (cs.opacity !== '1') to.setAttribute('opacity', cs.opacity);
  if (FX_SHAPES.includes(name)) {
    (['fill', 'stroke'] as const).forEach(p => {
      const css = cs.getPropertyValue(p);
      to.removeAttribute(p + '-opacity');
      if (css === 'none' || css.startsWith('url(')) { to.setAttribute(p, css); return; }
      const [hex, alpha] = colour(css), shown = alpha * Number(cs.getPropertyValue(p + '-opacity') || 1);
      to.setAttribute(p, hex);
      if (shown < 1) to.setAttribute(p + '-opacity', String(Math.round(shown * 100) / 100));
    });
    [...FX_LINE, ...(name === 'text' || name === 'tspan' ? FX_TEXT : [])].forEach(([p, plain]) => {
      const v = cs.getPropertyValue(p);
      if (v && v !== plain) to.setAttribute(p, v); else to.removeAttribute(p);
    });
  }
  from.childNodes.forEach((c: any) => {
    const copy = c.nodeType === 3 ? c.cloneNode() : c.nodeType === 1 ? fxCopy(c, colour) : null;
    if (copy) to.appendChild(copy);
  });
  return to;
}

/// The treemap's boxes as SVG.
function fxBoxes(box: any, colour: (css: string) => [string, number]): any[] {
  const o = box.getBoundingClientRect(), out: any[] = [], ruler = document.createElement('canvas').getContext('2d')!;
  const paint = (css: string) => { const [hex, alpha] = colour(css); return { fill: hex, 'fill-opacity': alpha }; };
  [box, ...box.querySelectorAll('.treemap-root, .treemap-cell, .treemap-rest')].forEach((c: any) => {
    const r = c.getBoundingClientRect(), cs = getComputedStyle(c), line = parseFloat(cs.borderTopWidth) || 0, [stroke, alpha] = colour(cs.borderTopColor);
    out.push(svgEl('rect', { x: r.left - o.left + line / 2, y: r.top - o.top + line / 2, width: Math.max(0, r.width - line), height: Math.max(0, r.height - line),
      rx: parseFloat(cs.borderTopLeftRadius) || 0, ...paint(cs.backgroundColor),
      ...(line ? { stroke, 'stroke-opacity': alpha, 'stroke-width': line, ...(cs.borderTopStyle === 'dashed' ? { 'stroke-dasharray': '4 3' } : {}) } : {}) }));
    if (c === box) return;
    [...c.children].forEach((s: any) => {
      const b = s.getBoundingClientRect(), st = getComputedStyle(s);
      if (b.top + b.height / 2 > r.bottom || b.left >= r.right) return;
      ruler.font = `${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
      const room = Math.min(b.right, r.right) - b.left + 1;
      let text = s.textContent || '';
      if (ruler.measureText(text).width > room) {
        while (text && ruler.measureText(text + '…').width > room) text = text.slice(0, -1);
        text += '…';
      }
      const t = svgEl('text', { x: b.left - o.left, y: b.top - o.top + b.height / 2, 'dominant-baseline': 'central', ...paint(st.color), opacity: st.opacity,
        'font-family': st.fontFamily, 'font-size': st.fontSize, 'font-weight': st.fontWeight });
      t.textContent = text;
      out.push(t);
    });
  });
  return out;
}

/// What the stage shows, whole, whatever the zoom.
function fxParts(stage: any, colour: (css: string) => [string, number]): FxPart[] {
  const drawings = (host: any): FxPart | null => {
    const title = host.querySelector('.flow-tree-title')?.textContent || '', map = host.querySelector('.treemap');
    if (map) { const r = map.getBoundingClientRect(); return { nodes: fxBoxes(map, colour), w: r.width, h: r.height, title }; }
    const sheets = [...host.querySelectorAll('svg.pm-svg, svg.sankey-svg, svg.sunburst-svg')];
    if (!sheets.length) return null;
    const v = sheets[0].viewBox.baseVal;
    return { w: v.width, h: v.height, title, nodes: sheets.map(s => {
      const sheet = svgEl('svg', { viewBox: s.getAttribute('viewBox'), width: v.width, height: v.height });
      [...s.children].forEach(c => { const copy = fxCopy(c, colour); if (copy) sheet.appendChild(copy); });
      return sheet;
    }) };
  };
  const halves = [...stage.querySelectorAll('.flow-tree-half')];
  return (halves.length ? halves : [stage]).map(drawings).filter((p): p is FxPart => !!p);
}

export function flowPicture(stage: any): { markup: string; w: number; h: number } | null {
  const colour = fxColours(), parts = fxParts(stage, colour), body = getComputedStyle(document.body);
  if (!parts.length) return null;
  const top = FX_PAD + (parts.some(p => p.title) ? FX_TITLE : 0);
  const w = Math.ceil(parts.reduce((sum, p) => sum + p.w + FX_PAD, FX_PAD)), h = Math.ceil(top + Math.max(...parts.map(p => p.h)) + FX_PAD);
  const svg = svgEl('svg', { viewBox: `0 0 ${w} ${h}`, width: w, height: h });
  svg.appendChild(svgEl('rect', { width: w, height: h, fill: colour(body.backgroundColor)[0] }));
  let x = FX_PAD;
  parts.forEach(p => {
    if (p.title) {
      const t = svgEl('text', { x, y: FX_PAD + 12, fill: colour(body.color)[0], 'font-family': body.fontFamily, 'font-size': 14, 'font-weight': 600 });
      t.textContent = p.title;
      svg.appendChild(t);
    }
    const g = svgEl('g', { transform: `translate(${x} ${top})` });
    g.append(...p.nodes);
    svg.appendChild(g);
    x += p.w + FX_PAD;
  });
  return { markup: new XMLSerializer().serializeToString(svg), w, h };
}

/// Saves what the stage shows. False when there is nothing to save.
export async function exportFlow(stage: any, type: 'svg' | 'png', name: string): Promise<boolean> {
  const picture = stage?.isConnected ? flowPicture(stage) : null;
  if (!picture) return false;
  const { markup, w, h } = picture;
  if (type === 'svg') { saveFile(markup, `${name}.svg`, 'image/svg+xml'); return true; }
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);
  await img.decode();
  const k = Math.min(2, FX_SIDE_MAX / Math.max(w, h), Math.sqrt(FX_AREA_MAX / (w * h)));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(w * k), height: Math.round(h * k) });
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob: Blob | null = await new Promise(done => canvas.toBlob(done, 'image/png'));
  if (!blob) throw new Error('The browser could not draw the picture.');
  saveFile(blob, `${name}.png`, 'image/png');
  return true;
}
