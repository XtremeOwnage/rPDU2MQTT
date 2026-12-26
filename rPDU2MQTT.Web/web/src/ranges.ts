// Settings outside the range their schema allows.

export type RangeError = { path: string[]; label: string; message: string };

const NO_LIMIT = 2_147_483_647;

/// What is wrong with a number setting's value, or '' when nothing is.
export function rangeMessage(node: any, value: any): string {
  if ((node.type !== 'int' && node.type !== 'double') || value === null || value === undefined || value === '') return '';
  const n = Number(value);
  if (!Number.isFinite(n)) return 'Must be a number';
  if (node.type === 'int' && !Number.isInteger(n)) return 'Must be a whole number';
  if (node.min != null && n < node.min) return `Must be at least ${Number(node.min).toLocaleString()}`;
  if (node.max != null && node.max < NO_LIMIT && n > node.max) return `Must be ${Number(node.max).toLocaleString()} or less`;
  return '';
}

/// Every setting in the document that is out of range.
export function rangeErrors(schema: any[], data: any): RangeError[] {
  const found: RangeError[] = [];
  const walk = (node: any, value: any, path: string[], label: string) => {
    if (value === null || value === undefined) return;
    if (node.type === 'object') (node.properties || []).forEach((p: any) => walk(p, value[p.key], [...path, p.key], p.label || p.key));
    else if ((node.type === 'list' || node.type === 'dictionary') && node.valueSchema && typeof value === 'object')
      Object.keys(value).forEach(k => walk(node.valueSchema, value[k], [...path, k], node.valueSchema.label || label));
    else {
      const message = rangeMessage(node, value);
      if (message) found.push({ path, label, message });
    }
  };
  (schema || []).forEach(n => n.isPlugin ? walk(n, data?.Plugins?.[n.key], ['Plugins', n.key], n.label) : walk(n, data?.[n.key], [n.key], n.label));
  return found;
}
