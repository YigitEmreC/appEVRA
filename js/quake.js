// Earthquake mode (Bildirimler → Deprem modu): what the home does after a quake felt there.
//
// Who notices the quake: the Evra add-on on the Pi (evra/rootfs/usr/local/bin/evra-quake). It
// reads AFAD and Kandilli, estimates how strongly each quake was felt at the home and fires the
// Home Assistant event `evra_earthquake` with `intensity` (a whole number, Modified Mercalli) and a
// ready Turkish `title` and `message`. It also keeps `sensor.evra_quake_watch` ("ok"/"error").
//
// What the home does: two Home Assistant automations written here, so they work with the app closed:
//   evra_quake_notify   a felt quake (intensity from `notify` up to below `act`): a notification.
//   evra_quake_actions  a strong one (intensity `act` and up): the water/gas valves close, lights go
//                       to full, blinds open, the phones are told (with the assembly point), a
//                       siren sounds for a minute if chosen. Also runs for `evra_earthquake_test`
//                       (the card's "Dene" button), without the siren.
// Each trigger matches one intensity exactly (event_data), so no templates are needed to pick the
// level (the demo and the test hub can't evaluate templates); only the notification's text uses
// `{{ trigger.event.data.* }}`, which they fill in.
//
// It reacts after a quake: AFAD publishes a quake one to five minutes after it happened. Never call
// it an early warning anywhere in the app.
// Settings are js/appdata.js key `quake`; the automations are rebuilt from them when devices or the
// phones change (refreshQuake, with the smart alerts).

import { store } from './store.js';
import { loadData, saveData, cachedData } from './appdata.js';
import { notifyActions } from './notify-links.js';
import { productForDevice } from './catalog.js';

export const QUAKE_EVENT = 'evra_earthquake';
export const QUAKE_TEST_EVENT = 'evra_earthquake_test';
export const WATCH_ENTITY = 'sensor.evra_quake_watch';
export const NOTIFY_ID = 'evra_quake_notify';
export const ACTIONS_ID = 'evra_quake_actions';
export const ASSEMBLY_LOOKUP = 'https://www.turkiye.gov.tr/afet-ve-acil-durum-yonetimi-acil-toplanma-alani-sorgulama';
const MAX_LEVEL = 12;
const SIREN_SECONDS = 60;

/** Intensity levels the person can pick, with what they feel like. */
export const LEVELS = [
  { level: 3, name: 'Hafif', hint: 'İçeride, durgun olanlar hisseder' },
  { level: 4, name: 'Hissedilir', hint: 'İçeride çoğu kişi hisseder, camlar tıkırdar' },
  { level: 5, name: 'Orta', hint: 'Neredeyse herkes hisseder, uyuyanlar uyanır' },
  { level: 6, name: 'Güçlü', hint: 'Herkes hisseder, eşyalar devrilebilir' },
  { level: 7, name: 'Çok güçlü', hint: 'Zayıf binalarda hasar başlar' },
];
export const levelName = (n) => LEVELS.find((l) => l.level === Math.min(n, 7))?.name || String(n);

export const DEFAULTS = Object.freeze({
  v: 1,
  notify: 4,        // 0 = no notification for felt quakes
  act: 6,
  use: { water: true, gas: true, lights: true, covers: true, siren: false },
  assembly: '',     // the household's assembly point, in their words
});

export function quakeSettings() {
  const s = cachedData('quake');
  return { ...DEFAULTS, ...(s || {}), use: { ...DEFAULTS.use, ...(s?.use || {}) } };
}
export async function loadQuakeSettings() {
  const s = await loadData('quake').catch(() => null);
  return { ...DEFAULTS, ...(s || {}), use: { ...DEFAULTS.use, ...(s?.use || {}) } };
}

// ---- the devices it acts on ----

const visible = (id) => {
  const e = store.entities.get(id);
  return !e || (!e.entity_category && !e.disabled_by && !e.hidden_by);
};
const productOf = (id) => {
  const e = store.entities.get(id);
  const d = e?.device_id && store.devices.get(e.device_id);
  return d ? productForDevice(d)?.id : null;
};
const ids = (list) => list.map((s) => s.entity_id).filter(visible);

/** What earthquake mode can act on in this home, by kind. */
export function quakeTargets() {
  const valves = store.all('valve');
  return {
    // The main water valve: Evra's water valve, or any water valve that isn't the garden's.
    water: ids([
      ...valves.filter((s) => productOf(s.entity_id) === 'water-valve' || (s.attributes?.device_class === 'water' && productOf(s.entity_id) !== 'irrigation')),
      ...store.all('switch').filter((s) => productOf(s.entity_id) === 'water-valve'), // some valves show up as a switch: off = closed
    ]),
    gas: ids(valves.filter((s) => s.attributes?.device_class === 'gas')),
    lights: ids(store.all('light')),
    // Blinds, shutters and curtains; never garage doors or gates (they'd open the house).
    covers: ids(store.all('cover').filter((s) => !['garage', 'gate', 'door'].includes(s.attributes?.device_class))),
    siren: ids(store.all('siren')),
  };
}

/** The sentence for what was done, in the notification ("Su vanası kapandı, ışıklar yandı."). */
function doneText(t, use) {
  const parts = [];
  if (use.water && t.water.length) parts.push('su vanası kapandı');
  if (use.gas && t.gas.length) parts.push('gaz vanası kapandı');
  if (use.lights && t.lights.length) parts.push('ışıklar tam parlaklıkta yandı');
  if (use.covers && t.covers.length) parts.push('perdeler ve panjurlar açıldı');
  if (!parts.length) return '';
  const s = parts.join(', ');
  return s[0].toUpperCase() + s.slice(1) + '.';
}

// The person's own words go into Home Assistant's text: no template braces.
const plain = (text) => String(text || '').replace(/[{}%]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);

function levelTriggers(from, to, id) {
  const out = [];
  for (let i = Math.max(1, from); i <= Math.min(MAX_LEVEL, to); i++) out.push({ trigger: 'event', event_type: QUAKE_EVENT, event_data: { intensity: i }, id });
  return out;
}

/** The two automations for these settings: { [id]: config | null } (null = not wanted). */
export function quakeConfigs(s = quakeSettings()) {
  const t = quakeTargets();
  const use = s.use || DEFAULTS.use;
  const act = Number(s.act) || 0;
  const notify = Number(s.notify) || 0;
  const description = 'Evra uygulaması kurdu (Bildirimler → Deprem modu). Depremi Evra eklentisi bildirir.';
  const title = '{{ trigger.event.data.title }}';
  const assembly = plain(s.assembly);

  const steps = [];
  const step = (action, target, data) => steps.push({ action, target: { entity_id: target }, ...(data ? { data } : {}), continue_on_error: true });
  // Safety first: valves, then light to see by, then the way out.
  if (use.water && t.water.length) {
    const valves = t.water.filter((id) => id.startsWith('valve.'));
    const switches = t.water.filter((id) => id.startsWith('switch.'));
    if (valves.length) step('valve.close_valve', valves);
    if (switches.length) step('switch.turn_off', switches);
  }
  if (use.gas && t.gas.length) step('valve.close_valve', t.gas);
  if (use.lights && t.lights.length) step('light.turn_on', t.lights, { brightness_pct: 100 });
  if (use.covers && t.covers.length) step('cover.open_cover', t.covers);
  const done = doneText(t, use);
  const message = ['{{ trigger.event.data.message }}.', done, assembly ? `Toplanma alanınız: ${assembly}.` : '', 'Sarsıntı sürerse: çök, kapan, tutun.']
    .filter(Boolean).join(' ');
  steps.push(...notifyActions(title, message));
  if (use.siren && t.siren.length) {
    steps.push({
      choose: [{
        conditions: [{ condition: 'trigger', id: 'quake' }], // not for the card's test
        sequence: [
          { action: 'siren.turn_on', target: { entity_id: t.siren }, continue_on_error: true },
          { delay: { seconds: SIREN_SECONDS } },
          { action: 'siren.turn_off', target: { entity_id: t.siren }, continue_on_error: true },
        ],
      }],
    });
  }

  const actions = act ? {
    // Queued, not single: a stronger report of the same quake (or the test) during the siren's minute
    // still runs after it; not restart, which would cut the siren off before its turn_off.
    alias: 'Evra deprem modu: güçlü sarsıntıda önlemler', description, mode: 'queued', max: 3,
    triggers: [...levelTriggers(act, MAX_LEVEL, 'quake'), { trigger: 'event', event_type: QUAKE_TEST_EVENT, id: 'test' }],
    actions: steps,
  } : null;
  const upTo = act ? act - 1 : MAX_LEVEL;
  const notice = notify && notify <= upTo ? {
    alias: 'Evra deprem modu: hissedilen deprem bildirimi', description, mode: 'queued', max: 5,
    triggers: levelTriggers(notify, upTo, 'felt'),
    actions: notifyActions(title, '{{ trigger.event.data.message }}.'),
  } : null;
  return { [ACTIONS_ID]: actions, [NOTIFY_ID]: notice };
}

/** Is earthquake mode on (one of its automations exists)? */
export async function quakeOn() {
  const b = store.backend;
  if (!b) return false;
  for (const id of [ACTIONS_ID, NOTIFY_ID]) {
    try { if (await b.fetchAutomationConfig(id)) return true; } catch { /* not there */ }
  }
  return false;
}

/** Saves the settings and switches earthquake mode on (with them) or off. */
export async function saveQuake(settings, on) {
  const b = store.backend;
  if (!b) throw new Error('Uygulama eve bağlı değil');
  const s = { ...DEFAULTS, ...settings, use: { ...DEFAULTS.use, ...(settings.use || {}) }, assembly: plain(settings.assembly) };
  await saveData('quake', s);
  const configs = on ? quakeConfigs(s) : { [ACTIONS_ID]: null, [NOTIFY_ID]: null };
  if (on && !configs[ACTIONS_ID] && !configs[NOTIFY_ID]) throw new Error('Bildirim de önlem de kapalı: deprem modunun yapacağı bir şey yok');
  for (const [id, cfg] of Object.entries(configs)) {
    if (cfg) await b.saveAutomation(id, cfg);
    else if (await b.fetchAutomationConfig(id).catch(() => null)) await b.deleteAutomation(id);
  }
  return s;
}

/** Rebuilds the automations while earthquake mode is on (new lights, a phone that just signed up). Quietly. */
export async function refreshQuake() {
  const b = store.backend;
  if (!b || b.mode !== 'live') return;
  try {
    if (!(await quakeOn())) return;
    await saveQuake(await loadQuakeSettings(), true);
  } catch { /* the next visit */ }
}

/** Runs the strong-quake actions once, for real, as a test (no siren). */
export async function testQuake() {
  const b = store.backend;
  if (!b?.fireEvent) throw new Error('Bu bağlantı deneme olayı gönderemiyor');
  const s = quakeSettings();
  await b.fireEvent(QUAKE_TEST_EVENT, {
    test: true, intensity: s.act || 6, title: 'Deprem modu denemesi',
    message: 'Bu bir deneme, gerçek bir deprem yok', source: 'Evra', magnitude: 0, distance_km: 0,
    time: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  });
}

/** The watch on the Pi, as the app can see it: { state: 'ok'|'error'|'missing', sources, lastCheck, lastQuake, error }. */
export function watchStatus() {
  const s = store.get(WATCH_ENTITY);
  if (!s) return { state: 'missing' };
  const a = s.attributes || {};
  return { state: s.state === 'ok' ? 'ok' : 'error', sources: a.sources || [], lastCheck: a.last_check, lastQuake: a.last_quake || null, error: a.error || null };
}
