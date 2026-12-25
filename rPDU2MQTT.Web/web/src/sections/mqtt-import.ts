// MQTT Import: browse what a broker publishes and turn it into energy-flow nodes.
import { api, btn, el, ensure, activate, navLink, toast } from '../helpers.js';
import { state } from '../state.js';
import { refreshDirty } from '../dirty.js';
import { migrateEnergyFlow, saveConfig } from './flow.js';
import { loadNodeTemplates, instantiateTemplate } from '../node-templates.js';
import { openMqttExplorer } from './explorer.js';
import { rewireLegs, setLegChannel } from '../breaker-legs.js';
import { collides } from '../panel-layout.js';

/// Two selected devices as the legs of one two-pole breaker.
function combineBar(flow: any) {
  const box = el('div', { class: 'ld-toolbar mi-combine' });
  const target = el('select', { style: { width: 'auto' } }) as HTMLSelectElement;
  const slot = el('select', { style: { width: 'auto' } }) as HTMLSelectElement;
  const name = el('input', { type: 'text', placeholder: 'what it feeds' }) as HTMLInputElement;
  const swap = btn('Swap legs');
  const order = el('span', { class: 'desc', style: { margin: '0' } });
  let devices: { id: string, label: string }[] = [];
  let swapped = false, typed = false;

  target.appendChild(el('option', { value: '', text: 'Separate nodes' }));
  const options: { panel: any, breaker?: any }[] = [];
  (flow.Panels || []).forEach((p: any) => {
    (p.Breakers || []).filter((b: any) => Number(b.Poles) === 2 && b.Number && b.State !== 'unused').forEach((b: any) => options.push({ panel: p, breaker: b }));
    options.push({ panel: p });
  });
  options.forEach((o, i) => target.appendChild(el('option', { value: String(i), text: o.breaker
    ? `${o.panel.Name || o.panel.Id} ${o.breaker.Number}${o.breaker.Description ? ` — ${o.breaker.Description}` : ''}`
    : `New breaker in ${o.panel.Name || o.panel.Id}` })));
  const picked = () => (devices.length === 2 && target.value !== '' ? options[Number(target.value)] : null);

  const draw = () => {
    box.hidden = devices.length !== 2 || !options.length;
    const o = picked();
    slot.hidden = name.hidden = !o || !!o.breaker;
    swap.hidden = order.hidden = !o;
    if (!o) return;
    if (!o.breaker) {
      const was = slot.value;
      slot.innerHTML = '';
      const held = (o.panel.Breakers || []).map((b: any) => ({ slot: Number(b.Slot), poles: Number(b.Poles) || 1, half: b.Half ? Number(b.Half) : null }));
      for (let s = 1; s + 2 <= (Number(o.panel.Slots) || 42); s++)
        if (!held.some((h: any) => collides({ slot: s, poles: 2 }, h))) slot.appendChild(el('option', { value: String(s), text: `slots ${s},${s + 2}` }));
      const free = Array.from(slot.children).map((x: any) => x.value);
      slot.value = free.includes(was) ? was : free[0] || '';
      if (!typed) name.value = /^(.*?)[\s_-]*(?:l|leg)?[\s_-]*[12]$/i.exec(devices[0].label)?.[1] || devices[0].label;
    }
    const [a, b] = swapped ? [devices[1], devices[0]] : devices;
    order.textContent = `Leg 1: ${a.label} · Leg 2: ${b.label}`;
  };
  target.onchange = slot.onchange = () => draw();
  name.oninput = () => { typed = true; };
  swap.onclick = () => { swapped = !swapped; draw(); };
  box.append(el('span', { class: 'desc', style: { margin: '0' }, text: 'Import as:' }), target, slot, name, order, swap);
  draw();

  return {
    el: box,
    show: (picks: { id: string, label: string }[]) => {
      if (picks.map(d => d.id).join() !== devices.map(d => d.id).join()) { swapped = false; typed = false; }
      devices = picks;
      draw();
    },
    chosen: () => !!picked(),
    refusal: () => {
      const o = picked();
      if (!o) return '';
      if (!o.breaker && !slot.value) return 'No two free slots in that panel.';
      return '';
    },
    apply: (channels: string[]) => {
      const o = picked();
      if (!o || channels.length !== 2) return '';
      let b = o.breaker;
      if (!b) {
        const s = Number(slot.value);
        b = { Slot: s, Number: `${s},${s + 2}`, Poles: 2, Description: name.value.trim(), State: 'identified' };
        ensure(o.panel, 'Breakers', []).push(b);
      }
      (swapped ? [channels[1], channels[0]] : channels).forEach((ch, i) =>
        setLegChannel(ensure(flow, 'Clamps', []), o.panel.Id, b.Number, i + 1, ch, b.Wire || ''));
      return b.Description || b.Number;
    },
  };
}

// The "Import device template" panel: pick a template, set an id prefix + Modbus host/unit.
function renderDiscoverPanel(flow: any, rerender: () => void): HTMLElement {
  const panel = el('div', { class: 'tpl-import' });
  panel.appendChild(el('div', {
    class: 'desc',
    text: 'Readings other integrations publish to this broker — power, energy, current, voltage, frequency. '
        + 'Pick the ones to add as nodes; nothing is created until you do, and nothing is saved until you '
        + 'press Save. Add topic shapes for other publishers under MQTT → ImportProfiles.',
  }));

  const bar = el('div', { class: 'ld-toolbar' });
  // Where to look. Discovery states the unit and device class, so it is the default.
  const srcSel = el('select', { style: { width: 'auto' } }) as HTMLSelectElement;
  srcSel.appendChild(el('option', { value: 'discovery', text: 'Home Assistant discovery' }));
  // The rest come from the server: built-in profiles plus MQTT.ImportProfiles.
  api('/api/mqtt/profiles').then((r: any) => {
    ((r.body && r.body.profiles) || []).forEach((p: any) =>
      srcSel.appendChild(el('option', { value: p.id, text: p.label + ' topics' })));
  });
  const tagIn = el('input', { type: 'text', value: 'imported', placeholder: 'tag (optional)' }) as HTMLInputElement;
  // Where the imported nodes hang, and which way round.
  const dirSel = el('select', { style: { width: 'auto' } }) as HTMLSelectElement;
  dirSel.appendChild(el('option', { value: 'load', text: 'drawn from' }));
  dirSel.appendChild(el('option', { value: 'source', text: 'feeding' }));
  const feedSel = el('select', { style: { width: 'auto' } }) as HTMLSelectElement;
  feedSel.appendChild(el('option', { value: '', text: '— not wired —' }));
  (flow.Nodes || []).forEach((n: any) =>
    feedSel.appendChild(el('option', { value: n.Id, text: n.Label || n.Id })));
  const scan = btn('Scan broker', 'primary');
  // The same broker tree as the MQTT page: what a profile does not match is still findable here.
  const browse = btn('Explore topics');
  browse.title = 'Browse every topic on the broker as a tree, and create a node from the ones a profile does not match.';
  browse.onclick = () => openMqttExplorer();
  const addBtn = btn('Add selected', 'primary');
  const copyBtn = btn('Copy this profile to config');
  copyBtn.title = 'Write the selected built-in profile into MQTT.ImportProfiles, where its pattern and '
                + 'metric map can be edited.';
  bar.append(srcSel, scan, browse,
    el('span', { class: 'desc', style: { margin: '0' }, text: 'Wire as:' }), dirSel, feedSel,
    el('span', { class: 'desc', style: { margin: '0' }, text: 'Tag as:' }), tagIn, addBtn, copyBtn);
  const combine = combineBar(flow);
  const note = el('div', { class: 'desc' });
  const list = el('div');
  panel.append(bar, combine.el, note, list);

  // Tagged on import so the per-destination filters can exclude them.
  tagIn.title = 'Applied to every node added here. Use it in a destination’s tag filter to avoid '
              + 'exporting these readings back to where they came from.';

  const picked = new Set<string>();
  // Topics already bound anywhere in the config: a reading is "already imported" when its topic is bound.
  const boundTopics = new Set<string>();
  (flow.Nodes || []).forEach((n: any) =>
    (n.Sources || []).forEach((src: any) => { if (src.Topic) boundTopics.add(src.Topic); }));

  /// The node a reading belongs to: its device, not its individual measure.
  const nodeIdFor = (r: any) =>
    String(r.device || r.id || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || r.id;

  const devicesOf = (readings: any[]) => {
    const byId = new Map<string, string>();
    readings.forEach(r => { if (!byId.has(nodeIdFor(r))) byId.set(nodeIdFor(r), r.device || nodeIdFor(r)); });
    return [...byId].map(([id, label]) => ({ id, label }));
  };
  let found: any[] = [];

  // Rows and their unit selectors, so the bulk controls can drive them without a re-render.
  let boxes: { reading: any, box: HTMLInputElement }[] = [];
  let unitSels: { reading: any, sel: HTMLSelectElement }[] = [];
  let accSels: { reading: any, sel: HTMLSelectElement }[] = [];

  const render = (readings: any[]) => {
    list.innerHTML = '';
    boxes = []; unitSels = []; accSels = [];
    if (!readings.length) {
      note.textContent = srcSel.value === 'discovery'
        ? 'No importable entities in the broker’s Home Assistant discovery. Publishers that announce nothing '
          + 'will not appear here — try a topic profile instead.'
        : 'No topics matched this profile’s shape. Check the pattern against what the publisher actually '
          + 'sends, or add one under MQTT → ImportProfiles.';
      return;
    }
    const tbl = el('table', { class: 'ld' });
    const head = el('tr');
    ['', 'Device', 'Reading', 'Metric', 'Unit', 'Counter', 'Topic'].forEach(h => head.appendChild(el('th', { text: h })));
    tbl.appendChild(el('thead', {}, head));
    const body = el('tbody');
    readings.forEach(r => {
      const tr = el('tr');
      const cb = el('input', { type: 'checkbox', class: 'switch' }) as HTMLInputElement;
      const already = boundTopics.has(r.topic);
      // Two reasons a row cannot be taken: already modelled, or not bindable from its template.
      cb.disabled = !!r.unsupported || already;
      cb.onchange = () => { cb.checked ? picked.add(r.id) : picked.delete(r.id); syncCount(); };
      if (!cb.disabled) boxes.push({ reading: r, box: cb });
      tr.appendChild(el('td', {}, cb));
      tr.appendChild(el('td', { text: r.device || '—' }));
      tr.appendChild(el('td', { text: r.label }));
      tr.appendChild(el('td', { text: r.metric }));

      // A topic-matched reading carries no unit.
      const unitCell = el('td');
      if (r.unit) {
        unitCell.appendChild(el('span', { text: r.unit }));
      } else {
        const choices: string[] = r.units || [];
        const unitSel = el('select', { style: { width: 'auto' } }) as HTMLSelectElement;
        unitSel.appendChild(el('option', { value: '', text: '— pick —' }));
        choices.forEach(u => unitSel.appendChild(el('option', { value: u, text: u })));
        // Pre-filled with the metric's canonical unit.
        r.unit = r.unit || r.canonicalUnit || '';
        unitSel.value = r.unit || '';
        unitSel.onchange = () => { r.unit = unitSel.value || undefined; };
        unitCell.appendChild(unitSel);
        unitSels.push({ reading: r, sel: unitSel });
        if (!choices.length) unitCell.appendChild(el('div', { class: 'desc', style: { margin: '0' }, text: 'no units for this metric' }));
      }
      tr.appendChild(unitCell);

      // Whether the counter runs forever or restarts each day. A daily "energy today" reading imported as a
      // lifetime total is read as a meter running backwards every midnight, and the export withholds it from
      // then on — a plug that resets at 0.9 kWh never climbs past its own best day again, so it goes quiet
      // and stays quiet. One sample cannot tell the two apart, so the question is asked rather than guessed.
      const accCell = el('td');
      if (r.metric === 'energy') {
        const accSel = el('select', { style: { width: 'auto' } }) as HTMLSelectElement;
        accSel.appendChild(el('option', { value: 'lifetime', text: 'lifetime' }));
        accSel.appendChild(el('option', { value: 'period', text: 'resets daily' }));
        r.accumulation = r.accumulation || 'lifetime';
        accSel.value = r.accumulation;
        accSel.onchange = () => { r.accumulation = accSel.value; };
        accCell.appendChild(accSel);
        accSels.push({ reading: r, sel: accSel });
      } else {
        accCell.appendChild(el('span', { class: 'desc', style: { margin: '0' }, text: '—' }));
      }
      tr.appendChild(accCell);

      const topic = el('td');
      topic.appendChild(el('code', { text: r.topic, style: { color: 'var(--muted)' } }));
      if (r.sample != null && r.sample !== '')
        topic.appendChild(el('div', { class: 'desc', style: { margin: '0' }, text: `last value: ${String(r.sample).slice(0, 60)}` }));
      if (r.unsupported) topic.appendChild(el('div', { class: 'nh-warn', text: `Cannot import: ${r.unsupported}.` }));
      else if (already) topic.appendChild(el('div', { class: 'desc', style: { margin: '0' }, text: 'Already bound.' }));
      tr.appendChild(topic);
      body.appendChild(tr);
    });
    tbl.appendChild(body);
    list.appendChild(bulkBar(readings));
    list.appendChild(tbl);
    // Repeated below the table.
    const footer = el('div', { class: 'ld-toolbar', style: { marginTop: '6px' } });
    const addAgain = btn('Add selected', 'primary');
    addAgain.onclick = () => addBtn.onclick!({} as any);
    footer.append(addAgain, el('span', { class: 'desc', style: { margin: '0' }, text: 'Adds the ticked rows as nodes. Save writes them to the config.' }));
    list.appendChild(footer);
    syncCount();
  };

  /// Keep both Add buttons showing how many rows are ticked.
  const syncCount = () => {
    combine.show(devicesOf(found.filter(r => picked.has(r.id))));
    const n = picked.size;
    const label = n ? `Add ${n} selected` : 'Add selected';
    [addBtn, ...Array.from(list.querySelectorAll('button'))].forEach((b: any) => {
      if (b && /^Add \d* ?selected$/.test(b.textContent || '')) b.textContent = label;
    });
  };

  /// Select-all, and one unit setter per metric present, so twenty rows are not twenty clicks.
  const bulkBar = (readings: any[]) => {
    const row = el('div', { class: 'ld-toolbar', style: { flexWrap: 'wrap', gap: '8px', margin: '0 0 6px' } });

    const all = btn('Select all');
    all.onclick = () => {
      const turnOn = boxes.some(b => !b.box.checked);
      boxes.forEach(b => {
        b.box.checked = turnOn;
        turnOn ? picked.add(b.reading.id) : picked.delete(b.reading.id);
      });
      all.textContent = turnOn ? 'Select none' : 'Select all';
      syncCount();
    };
    row.appendChild(all);

    // One setter per metric in the results: the answer is usually the same for every row of a metric.
    const metrics = [...new Set(readings.filter(r => !r.unit || r.units?.length).map(r => r.metric))].sort();
    metrics.forEach(metric => {
      const choices: string[] = (readings.find(r => r.metric === metric) || {}).units || [];
      if (choices.length < 2) return;   // nothing to choose between
      const sel = el('select', { style: { width: 'auto' } }) as HTMLSelectElement;
      choices.forEach(u => sel.appendChild(el('option', { value: u, text: u })));
      sel.value = (readings.find(r => r.metric === metric) || {}).canonicalUnit || choices[0];
      sel.onchange = () => {
        unitSels.filter(u => u.reading.metric === metric).forEach(u => {
          u.sel.value = sel.value;
          u.reading.unit = sel.value;
        });
      };
      row.append(el('span', { class: 'desc', style: { margin: '0' }, text: `all ${metric}:` }), sel);
    });

    // One setter for every energy row: a houseful of smart plugs is usually all the same kind of counter.
    if (readings.some(r => r.metric === 'energy')) {
      const accAll = el('select', { style: { width: 'auto' } }) as HTMLSelectElement;
      accAll.appendChild(el('option', { value: 'lifetime', text: 'lifetime' }));
      accAll.appendChild(el('option', { value: 'period', text: 'resets daily' }));
      accAll.onchange = () => accSels.forEach(a => {
        a.sel.value = accAll.value;
        a.reading.accumulation = accAll.value;
      });
      row.append(el('span', { class: 'desc', style: { margin: '0' }, text: 'all energy counters:' }), accAll);
    }

    return row;
  };

  copyBtn.onclick = async () => {
    const id = srcSel.value;
    if (!id || id === 'discovery' || id.startsWith('custom:')) {
      toast('Pick a built-in topic profile first.', false);
      return;
    }
    const r = await api('/api/mqtt/profile?id=' + encodeURIComponent(id));
    if (!r.body || !r.body.ok) { toast((r.body && r.body.message) || 'Could not read that profile.', false); return; }
    const p = r.body.profile;
    const mqtt = ensure(state.data, 'MQTT', {});
    const list = ensure(mqtt, 'ImportProfiles', []);
    if (list.some((x: any) => (x.Name || '').toLowerCase() === (p.label || '').toLowerCase())) {
      toast(`'${p.label}' is already in ImportProfiles.`, false);
      return;
    }
    list.push({ Name: p.label, Filter: p.filter, Pattern: p.pattern, JsonField: p.jsonField || undefined,
                Metrics: p.metrics, Tags: (p.tags || []).length ? [...p.tags] : undefined });
    toast(`Copied '${p.label}' into MQTT → ImportProfiles. Edit it there, then Save.`, true);
    refreshDirty();
  };

  // Tags the chosen profile puts on everything imported through it, beside the one typed above.
  let profileTags: string[] = [];
  scan.onclick = async () => {
    const src = srcSel.value;
    note.textContent = 'Scanning the broker…';
    const r = await api(src === 'discovery'
      ? '/api/mqtt/importable'
      : '/api/mqtt/importable/pattern?profile=' + encodeURIComponent(src));
    if (!r.body || !r.body.ok) { note.textContent = (r.body && r.body.message) || 'Could not scan.'; return; }
    found = r.body.readings || [];
    profileTags = r.body.tags || [];
    note.textContent = `${found.length} reading(s) from ${r.body.scanned} retained topic(s).`
      + (profileTags.length ? ` This profile tags what it imports: ${profileTags.join(', ')}.` : '');
    render(found);
  };

  addBtn.onclick = () => {
    const take = found.filter(r => picked.has(r.id) && !r.unsupported && !boundTopics.has(r.topic));
    if (!take.length) { toast('Nothing selected.', false); return; }
    const refused = combine.refusal();
    if (refused) { toast(refused, false); return; }
    const tag = tagIn.value.trim();
    const nodes = ensure(flow, 'Nodes', []);

    // One node per device, with a source per metric.
    const byDevice = new Map<string, any[]>();
    take.forEach(r => {
      const key = nodeIdFor(r);
      if (!byDevice.has(key)) byDevice.set(key, []);
      byDevice.get(key)!.push(r);
    });

    const channels: string[] = [];
    const measured = new Set<string>((flow.Clamps || []).map((c: any) => String(c.Channel || '').toLowerCase()));
    let added = 0, extended = 0;
    byDevice.forEach((readings, deviceId) => {
      let id = deviceId;
      const sources = readings.map(r => ({
        Type: 'mqtt', Topic: r.topic, Metric: r.metric,
        // What the row's Counter column says. 'lifetime' still the default: the daily figure is derived
        // from it, and it is the right answer for most meters.
        Accumulation: r.metric === 'energy' ? (r.accumulation || 'lifetime') : undefined,
        Unit: r.unit || undefined,
        JsonField: r.jsonField || undefined,
      }));
      readings.forEach(r => boundTopics.add(r.topic));

      // A second pass over the same device adds its remaining readings to the node already there.
      const deviceTopics = new Set(found.filter((f: any) => nodeIdFor(f) === id).map((f: any) => f.topic));
      let existing = nodes.find((n: any) => n.Id === id);
      if (existing && !(existing.Sources || []).some((src: any) => deviceTopics.has(src.Topic))) {
        // Same id, different thing. Take the next free id rather than merging or overwriting.
        let free = id, i = 2;
        while (nodes.some((n: any) => n.Id === free)) free = `${id}_${i++}`;
        toast(`A node named '${id}' already exists and is something else — imported as '${free}'.`, false);
        id = free;
        existing = undefined;
      }
      if (existing) {
        ensure(existing, 'Sources', []).push(...sources);
        extended++;
        channels.push(id);
        return;
      }

      const node: any = {
        Id: id,
        Label: readings[0].device || id,
        // 'none': an imported node is valued by its own bindings.
        Mode: 'none',
        Sources: sources,
      };
      const tags = [...new Set([...(tag ? [tag] : []), ...profileTags])];
      if (tags.length) node.Tags = tags;
      nodes.push(node);
      channels.push(id);
      added++;
      // A breaker's channel is fed through its breaker.
      if (combine.chosen() || measured.has(id.toLowerCase())) return;
      // One link per node, in the direction chosen.
      if (feedSel.value) {
        ensure(flow, 'Links', []).push(dirSel.value === 'source'
          ? { From: id, To: feedSel.value }
          : { From: feedSel.value, To: id });
      }
    });

    const onto = combine.apply(channels);
    rewireLegs(flow);
    const parts = [added ? `${added} node(s)` : '', extended ? `${extended} extended` : ''].filter(Boolean);
    toast(`Added ${parts.join(', ')} from ${take.length} reading(s)${onto ? `, combined as ${onto}` : ''}. Press Save to write them to the config.`, true);
    picked.clear();
    rerender();
  };

  return panel;
}

/// Its own page under Integrations -> MQTT (#342 follow-on): it reads the broker rather than the PDU.

export function addMqttImportSection(nav: any, sections: any) {
  const link = navLink(nav, 'MQTT Import', '⇤');
  link.dataset.section = 'MQTT.ImportProfiles,EnergyFlow.Nodes,EnergyFlow.Links';
  const sec = document.createElement('div'); sec.className = 'section'; sections.appendChild(sec);
  sec.appendChild(el('h2', { text: 'MQTT Import' }));
  sec.appendChild(el('div', {
    class: 'desc',
    text: 'Add energy-flow nodes from readings other integrations already publish to this broker — by their '
        + 'Home Assistant discovery where they announce it, or by topic shape where they do not.',
  }));

  const host = el('div');
  sec.appendChild(host);

  const render = () => {
    const flow = ensure(state.data, 'EnergyFlow', {});
    migrateEnergyFlow(flow);
    const nodes = ensure(flow, 'Nodes', []);
    host.innerHTML = '';
    host.appendChild(renderDiscoverPanel(flow, render));
    const bar = el('div', { class: 'ld-toolbar' });
    const save = btn('Save', 'primary');
    save.onclick = () => saveConfig(() => render());
    bar.appendChild(save);
    host.appendChild(bar);
  };

  link.onclick = () => { render(); activate(link, sec); };
  return { link, sec };
}
