let api: any, el: any, btn: any, busyButton: any;

export const show3 = (v: any) => v == null ? '–' : String(Math.round(v * 1000) / 1000);

export default function mount(sec: any, host: any) {
  ({ api, el, btn, busyButton } = host);

  const status = el('div', { class: 'desc' });
  const body = el('div', { class: 'eg4' });
  const refresh = btn('Refresh');
  const filter = el('input', { type: 'search', class: 'eg4-filter', placeholder: 'Filter fields' });
  sec.append(el('h2', { text: 'EG4 Inverter' }), el('div', { class: 'eg4-bar' }, refresh, filter, status), body);

  let timer: any = null;
  let last: any[] = [];

  const matches = (f: any) => {
    const q = (filter.value || '').trim().toLowerCase();
    return !q || [f.name, f.label, f.metric].some((x: any) => (x || '').toLowerCase().includes(q));
  };

  const card = (d: any) => {
    const box = el('div', { class: 'eg4-card' + (d.ok ? '' : ' is-bad') },
      el('div', { class: 'eg4-head' }, el('strong', { text: d.device + (d.model === 'GridBOSS' ? ' (GridBOSS)' : '') + (d.serial ? ' · ' + d.serial : '') }), el('span', { class: 'desc', text: d.ok ? 'read ' + new Date().toLocaleTimeString() + (d.clock ? ' · inverter clock ' + d.clock : '') : '' })));
    if (!d.ok) {
      const retry = btn('Retry');
      retry.onclick = () => busyButton(retry, load);
      box.appendChild(el('div', { class: 'eg4-error' }, el('span', { text: (d.message || 'Not read.') + ' ' }), retry));
      return box;
    }

    const table = el('table', { class: 'ld eg4-fields' });
    table.appendChild(el('thead', {}, el('tr', {}, ...['Field', 'Label', 'Metric', 'Value', 'Unit', 'Resets daily'].map(t => el('th', { text: t })))));
    const tb = el('tbody');
    (d.fields || []).filter(matches).forEach((f: any) => tb.appendChild(el('tr', {},
      el('td', {}, el('code', { text: f.name })),
      el('td', { text: f.label }),
      el('td', { text: f.metric }),
      el('td', { class: 'num', text: show3(f.value) }),
      el('td', { text: f.unit || '' }),
      el('td', { text: f.period ? 'yes' : '' }))));
    table.appendChild(tb);
    box.appendChild(table);

    const regs = d.registers || {};
    const keys = Object.keys(regs).map(Number).sort((a, b) => a - b);
    if (keys.length) {
      const raw = el('table', { class: 'ld eg4-regs' });
      raw.appendChild(el('thead', {}, el('tr', {}, ...['Register', 'Unsigned', 'Signed', 'Hex'].map(t => el('th', { text: t })))));
      const rb = el('tbody');
      keys.forEach(k => {
        const v = regs[k];
        rb.appendChild(el('tr', {},
          el('td', { class: 'num', text: String(k) }),
          el('td', { class: 'num', text: String(v) }),
          el('td', { class: 'num', text: String(v > 32767 ? v - 65536 : v) }),
          el('td', {}, el('code', { text: '0x' + v.toString(16).padStart(4, '0') }))));
      });
      raw.appendChild(rb);
      box.appendChild(el('details', { class: 'eg4-raw' }, el('summary', { text: `Raw input registers (${keys.length})` }), raw));
    }
    return box;
  };

  const draw = () => {
    const open = new Set([...body.querySelectorAll('details[open]')].map((x: any) => x.dataset.device));
    body.innerHTML = '';
    last.forEach(d => {
      const c = card(d);
      const det = c.querySelector('details');
      if (det) { det.dataset.device = d.device; if (open.has(d.device)) det.open = true; }
      body.appendChild(c);
    });
  };

  const load = async () => {
    const r = await api('/api/integrations/eg4/fields');
    const res = r.body?.result;
    if (!r.body?.ok || !res) { status.textContent = r.body?.message || 'Could not read the inverters.'; return false; }
    status.textContent = res.message || '';
    last = res.devices || [];
    draw();
    return true;
  };

  filter.oninput = draw;
  refresh.onclick = () => busyButton(refresh, load);

  const show = async () => {
    await load();
    clearInterval(timer);
    timer = setInterval(() => { if (sec.offsetParent !== null && !document.hidden) load(); else clearInterval(timer); }, 10000);
  };
  return { show };
}
