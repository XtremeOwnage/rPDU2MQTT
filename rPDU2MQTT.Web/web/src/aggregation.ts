import { el } from './helpers.js';

/// How a stretch of readings becomes one value.
export type Stat = 'last' | 'avg' | 'min' | 'max' | 'p90';

export const STATS: [Stat, string][] = [['last', 'latest'], ['avg', 'average'], ['min', 'min'], ['max', 'max'], ['p90', 'p90']];

/// Those of several nodes cannot be added up: they happen at different times.
export const isExtreme = (stat: string) => stat === 'min' || stat === 'max' || stat === 'p90';

export const statName = (stat: string) => STATS.find(([v]) => v === stat)?.[1] || stat;

export function statSelect(changed: () => void) {
  const sel = el('select', { class: 'stat-select', title: 'Which reading of each interval to chart.' }) as HTMLSelectElement;
  STATS.forEach(([v, t]) => sel.appendChild(el('option', { value: v, text: t })));
  sel.value = 'last';
  sel.onchange = changed;
  return {
    sel,
    /// Offers min, max and p90, or puts the choice back to latest. True when the choice changed.
    allowExtremes: (on: boolean) => {
      Array.from(sel.children).forEach((o: any) => { o.disabled = !on && isExtreme(o.value); });
      if (on || !isExtreme(sel.value)) return false;
      sel.value = 'last';
      return true;
    },
  };
}
