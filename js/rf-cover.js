// An RF (433 MHz) remote as a real curtain in Home Assistant, so Evra shows it like a motorised
// curtain (Devices, rooms, scenes, automations, EvrAI) instead of a key pad.
//
// RF motors don't say where they are, so the position is counted from time: the full travel
// time is measured once, and a move from 40 % to 70 % sends "open", waits 30 % of it and sends
// "stop". The ends (0 and 100) rely on the motor's own limits and re-sync the count.
//
// What it makes in Home Assistant (needs an admin account and Home Assistant 2025.8+):
//   - script.evra_rf_cover: one shared script, run in parallel, that sends the keys and keeps
//     the count; rewritten on every setup so a newer Evra brings its fixes;
//   - an input_text helper per curtain holding 'evra {"p": position, "d": direction (1, -1, 0),
//     "t": when the move started (ms), "g": where it's going}' (the 'evra ' prefix keeps
//     Home Assistant from turning the JSON into a dict, which input_text would refuse);
//   - a template cover (Settings › Helpers › Template) whose actions call the script.
// Evra lists that cover as a device of its own (store.js virtual devices).
// shortcut: moving it by hand or with its own remote isn't seen; the next full open or close
// puts the count right again. A door sensor at the curtain's end would make it exact.

import { store } from './store.js';
import { keyAction } from './ir.js';

const SCRIPT = 'evra_rf_cover';
const SEND = 'evra_rf_send';
const EMPTY = "{'p': 0, 's': 0, 'd': 0, 't': 0, 'g': 0}";

/** The learned keys that make a curtain: open, close and stop (null when one is missing). Aç / Kapat first. */
export function coverKeys(r) {
  const pick = (...ks) => ks.map((k) => keyAction(r, k)).find(Boolean) || null;
  const keys = { open: pick('power_on', 'up'), close: pick('power_off', 'down'), stop: pick('stop') };
  return keys.open && keys.close && keys.stop ? keys : null;
}

// Every key goes through script.evra_rf_send, one at a time (queued): one IR/RF module sends
// one signal at a time, so two curtains told to move together (an automation, a scene) lost
// the second one's signal (field note: only the left curtain opened).
// Every key goes twice, 0.4 s apart: these motors miss a single press now and then (their own
// remote too). Some motors take the second press as a new one, though: a second Aç while opening
// stops it, a Durdur while standing goes to a saved spot. For those, "single" sends every key once
// (the curtain settings' signal test finds out which kind it is).
const call = (key, times) => ({ action: `script.${SEND}`, data: { blaster: '{{ blaster }}', key: `{{ ${key} }}`, times } });
const press = (key) => call(key, 1);
const send = (key) => [call(key, '{{ 1 if single | default(false) else 2 }}')];
export const SEND_CONFIG = {
  alias: 'Evra RF gönder',
  description: 'Evra: RF/IR modülüne tuşları sırayla gönderir (aynı anda iki sinyal karışmasın). Evra her kurulumda yeniden yazar.',
  mode: 'queued',
  max: 50,
  sequence: [
    { repeat: { count: '{{ times | int(1) }}', sequence: [
      // A module that doesn't answer once (Wi-Fi hiccup) must not end the curtain's script half way:
      // it would stay "opening" for ever and its stop would never go.
      { action: 'remote.send_command', target: { entity_id: '{{ blaster }}' }, data: '{{ key }}', continue_on_error: true },
      { delay: { milliseconds: 400 } },
    ] } },
  ],
};
// How long one call to it takes (the 0.4 s after each press).
const SEND_MS = 400;
// p: where it is (shown), s: where this move started, d: direction, t: when it started (ms, also
// the move's token), g: its goal.
const write = (p, s, d, g) => ({ action: 'input_text.set_value', target: { entity_id: '{{ helper }}' },
  data: { value: `evra {{ {'p': ${p}, 's': ${s}, 'd': ${d}, 't': now_ms, 'g': ${g}} | to_json }}` } });
const NOW = '((as_timestamp(now()) * 1000) | int)';
const mine = { condition: 'template', value_template: "{% set s = states(helper) %}{{ s.startswith('evra {') and (s[5:] | from_json).t == now_ms }}" };
// Stop: twice as above, and once more 1.2 s later. Field note: a motor sometimes took the two quick
// presses as one and kept going, until a later press. The late one goes only if no newer move took
// over meanwhile (it would stop that one), so the count must be written before (mine stays true).
// window: a window / door sensor; while it is open ('on') the curtain doesn't move (Durdur still goes).
const windowOpen = { condition: 'template', value_template: "{% set w = window | default('') %}{{ w != '' and is_state(w, 'on') }}" };
const windowShut = { condition: 'template', value_template: "{% set w = window | default('') %}{{ w == '' or not is_state(w, 'on') }}" };
const stopNow = [...send('stop_key'), { delay: { milliseconds: 1200 } },
  { if: [{ condition: 'template', value_template: '{{ not (single | default(false)) }}' }, mine], then: [press('stop_key')] }];

// Variables: to (0–100 or 'stop'), helper, travel (s), blaster, open_key, close_key, stop_key,
// soft: stop at the ends too (a software limit, for a motor whose own limit is wrong, e.g. it runs
// into the other curtain on a shared rail); then the ends no longer re-sync the count.
export const SCRIPT_CONFIG = {
  alias: 'Evra RF perde',
  description: 'Evra: kumandalı (RF) perdeyi süreyle konumlandırır. Evra her kurulumda yeniden yazar.',
  mode: 'parallel',
  max: 50,
  sequence: [
    { variables: {
      m: `{% set s = states(helper) %}{% if s.startswith('evra {') %}{{ s[5:] | from_json }}{% else %}{{ ${EMPTY} }}{% endif %}`,
      now_ms: `{{ ${NOW} }}`,
    } },
    // Where it is now: where the last move started, plus the time since, towards its goal.
    { variables: {
      cur: '{% set d = m.d | int(0) %}{% set p = (m.s if d != 0 and m.s is defined else m.p) | float(0) %}{% if d != 0 %}'
        + '{% set p = p + d * (now_ms - m.t | int(0)) / 1000 / (travel | float(20)) * 100 %}'
        + '{% set p = ([p, m.g | float(p)] | min) if d > 0 else ([p, m.g | float(p)] | max) %}{% endif %}'
        + '{{ ([0, [100, p] | min] | max) | round(0) | int }}',
    } },
    { if: [{ condition: 'template', value_template: "{{ to == 'stop' }}" }],
      then: [write('cur', 'cur', 0, 'cur'), ...stopNow, { stop: 'stopped' }] },
    windowShut,
    { variables: { goal: '{{ [0, [100, to | int(0)] | min] | max }}' } },
    // At an end already: send it anyway, the motor stops at its limit and the count is right again.
    // Not with soft: Evra stops it there itself, so each press crept a second further (field note:
    // Kapat on a closed curtain pushed it further left every time, and the count never saw it).
    { variables: { dir: '{% set hard = not (soft | default(false)) %}{% if goal > cur %}1{% elif goal < cur %}-1{% elif goal == 100 and hard %}1{% elif goal == 0 and hard %}-1{% else %}0{% endif %}' } },
    { condition: 'template', value_template: '{{ dir != 0 }}' },
    { variables: { dur_ms: '{{ ((goal - cur) | abs / 100 * (travel | float(20)) * 1000 + (1000 if goal in [0, 100] and not (soft | default(false)) else 0)) | int }}' } },
    write('cur', 'cur', 'dir', 'goal'),
    ...send('open_key if dir == 1 else close_key'),
    { variables: { go_ms: `{{ ${NOW} - (1 if single | default(false) else 2) * ${SEND_MS} }}` } },
    // Every second the shown position follows the curtain, so the app moves with it.
    { repeat: {
      while: [{ condition: 'template', value_template: `{{ ${NOW} - go_ms < dur_ms - 1000 }}` }],
      sequence: [
        { delay: { milliseconds: 1000 } },
        mine,
        { variables: { step: `{% set p = cur + dir * (${NOW} - go_ms) / 1000 / (travel | float(20)) * 100 %}{{ (([p, goal] | min) if dir > 0 else ([p, goal] | max)) | round(0) | int }}` } },
        // The window opened while it moves: it stops where it is.
        { if: [windowOpen], then: [write('step', 'step', 0, 'step'), ...stopNow, { stop: 'window open' }] },
        write('step', 'cur', 'dir', 'goal'),
      ],
    } },
    { delay: { milliseconds: `{{ [0, dur_ms - (${NOW} - go_ms)] | max }}` } },
    // A newer move or a stop took over meanwhile: it owns the count now.
    mine,
    write('goal', 'goal', 0, 'goal'),
    { if: [{ condition: 'template', value_template: '{{ goal not in [0, 100] or (soft | default(false)) }}' }], then: stopNow },
  ],
};

/** The template cover's fields (Home Assistant's template helper form, cover step). */
// reverse: the motor runs the other way (its Aç key closes), so Aç and Kapat swap.
export function coverFields(helper, travel, keys, soft = false, reverse = false, single = false, window = '') {
  if (reverse) keys = { ...keys, open: keys.close, close: keys.open };
  const read = `{% set s = states('${helper}') %}{% set m = (s[5:] | from_json) if s.startswith('evra {') else ${EMPTY} %}`;
  const run = (to) => [{ action: 'script.turn_on', target: { entity_id: `script.${SCRIPT}` }, data: { variables: {
    to, helper, travel, soft: !!soft, single: !!single, window: window || '', blaster: keys.open.target.entity_id, open_key: keys.open.data, close_key: keys.close.data, stop_key: keys.stop.data,
  } } }];
  return {
    device_class: 'curtain',
    state: `${read}{{ 'opening' if m.d > 0 else 'closing' if m.d < 0 else 'open' if m.p > 0 else 'closed' }}`,
    position: `${read}{{ m.p }}`,
    open_cover: run(100),
    close_cover: run(0),
    stop_cover: run('stop'),
    set_cover_position: run('{{ position }}'),
  };
}

export async function waitFor(test, ms = 15000) {
  for (const until = Date.now() + ms; Date.now() < until; await new Promise((r) => setTimeout(r, 500))) {
    const v = test();
    if (v) return v;
  }
  return null;
}

/** Sends one of the curtain's keys ('open', 'close', 'stop') now, through the same queue as the
 *  curtain itself (script.evra_rf_send), `times` times. Returns once it is queued ("Perdeyi oynat"). */
export async function sendKey(r, key, times) {
  const keys = coverKeys(r);
  if (!keys) throw new Error('Önce Aç, Kapat ve Durdur tuşlarını öğretin');
  if (!store.get(`script.${SEND}`)) {
    await store.backend.saveScript(SEND, SEND_CONFIG);
    if (!await waitFor(() => store.get(`script.${SEND}`))) throw new Error('Home Assistant gönderim betiğini kurmadı');
  }
  const k = keys[key];
  await store.call('script', 'turn_on', `script.${SEND}`, { variables: { blaster: k.target.entity_id, key: k.data, times } });
}

/**
 * Makes the curtain for remote r: { name, travel (s), areaId }. Returns r.cover to save:
 * { entity, entry, helper, travel }. Closes the curtain at the end so the count starts right.
 */
export async function createCover(r, { name, travel, areaId, soft = false, reverse = false, single = false }) {
  const keys = coverKeys(r);
  if (!keys) throw new Error('Önce Aç, Kapat ve Durdur tuşlarını öğretin');
  const b = store.backend;
  await b.saveScript(SEND, SEND_CONFIG);
  await b.saveScript(SCRIPT, SCRIPT_CONFIG);
  const item = await b.createHelper('input_text', { name: `Evra perde ${name}`, min: 0, max: 255, mode: 'text', icon: 'mdi:curtains' });
  const helper = `input_text.${item.id}`;
  let flow = await b.flowStart('template');
  if (flow.type === 'menu') {
    if (!(flow.menu_options || []).includes('cover')) { b.flowAbort(flow.flow_id); throw new Error('Home Assistant güncellenmeli (2025.8 ya da sonrası)'); }
    flow = await b.flowSubmit(flow.flow_id, { next_step_id: 'cover' });
  }
  const done = await b.flowSubmit(flow.flow_id, { name, ...coverFields(helper, travel, keys, soft, reverse, single) });
  if (done.type !== 'create_entry') {
    b.flowAbort(flow.flow_id);
    await b.deleteHelper('input_text', item.id).catch(() => {});
    throw new Error(Object.values(done.errors || {}).join(', ') || 'Home Assistant perdeyi oluşturmadı');
  }
  const entry = done.result?.entry_id || done.result;
  const entity = await waitFor(() => [...store.entities.values()].find((e) => e.config_entry_id === entry)?.entity_id);
  if (!entity) throw new Error('Perde oluşturuldu ama görünmedi; sayfayı yenileyin');
  if (areaId) await b.updateEntity(entity, { area_id: areaId }).catch(() => {});
  await waitFor(() => store.get(helper));
  await store.call('cover', 'close_cover', entity);
  return { entity, entry, helper, travel, soft, reverse, single };
}

/** New settings (travel time, soft, reverse, single, window) or newly taught keys: rewrites the cover's actions. */
export async function updateCover(r, travel, soft = false, reverse = false, single = false, window = r.cover?.window || '') {
  const keys = coverKeys(r);
  if (!keys) throw new Error('Aç, Kapat ve Durdur tuşları öğretilmiş olmalı');
  const b = store.backend;
  await b.saveScript(SEND, SEND_CONFIG);
  await b.saveScript(SCRIPT, SCRIPT_CONFIG);
  const flow = await b.optionsFlowStart(r.cover.entry);
  // The options form has fewer fields than the first setup (no device_class): Home Assistant
  // answers 400 "extra keys not allowed" to any other, so send only what the form asks for.
  const fields = coverFields(r.cover.helper, travel, keys, soft, reverse, single, window);
  const names = new Set((flow.data_schema || []).map((f) => f.name));
  const data = names.size ? Object.fromEntries(Object.entries(fields).filter(([k]) => names.has(k))) : fields;
  let done;
  try { done = await b.optionsFlowSubmit(flow.flow_id, data); } catch (e) { b.optionsFlowAbort(flow.flow_id); throw new Error(`Home Assistant ayarları kaydetmedi: ${e.message}`); }
  if (done.type !== 'create_entry') { b.optionsFlowAbort(flow.flow_id); throw new Error(`Home Assistant ayarları kaydetmedi${done.errors ? `: ${Object.values(done.errors).join(', ')}` : ''}`); }
  // Direction swapped: the count was kept the other way round, so 30 % is 70 % now. Flip it, so the
  // slider shows where the curtain really is without a full close first.
  if (!!r.cover.reverse !== !!reverse) {
    const s = store.get(r.cover.helper)?.state || '';
    let p = 0;
    try { p = Number(JSON.parse(s.slice(5)).p) || 0; } catch { /* no count yet: 0 */ }
    await setCount(r.cover.helper, 100 - Math.min(100, Math.max(0, p)));
  }
  return { ...r.cover, travel, soft, reverse, single, window };
}

/** Tells Evra where the curtain really is (0 closed, 100 open), without moving it. */
export function setCount(helper, p) {
  const q = Math.round(p);
  return store.call('input_text', 'set_value', helper, { value: `evra ${JSON.stringify({ p: q, s: q, d: 0, t: 0, g: q })}` });
}

/** Removes the curtain from Home Assistant (the remote and its keys stay). */
export async function removeCover(r) {
  const b = store.backend;
  await b.deleteEntry(r.cover.entry);
  await b.deleteHelper('input_text', r.cover.helper.replace(/^input_text\./, '')).catch(() => {});
}
