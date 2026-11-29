// Scenes: one tap sets a mood across the chosen rooms.
//
// A scene says, per kind of device (CATEGORIES below), what should happen: lights (brightness,
// white or colour, effect, fade), the TV and heater (through the IR remote), radiator valves and
// thermostats, the boiler relay, curtains and blinds (open, closed or a position), the door lock,
// cameras (privacy on or watching), the siren (silenced), the main water valve, irrigation, smart
// plugs, the robot vacuum, air purifier, fan, kettle and pet feeder. Anything left out is left
// alone. On top of that, single devices can follow their own setting or be left out
// (scene.devices: { [deviceId]: { mode: 'skip' } | { mode: 'set', value } }).
// Only devices in the scene's rooms are touched (chosen on the Scenes screen or in the editor).
//
// The person can add, edit and delete scenes (views/scene-editor.js). Until they change
// something, SCENES is the built-in list; after that it's their list, saved with js/appdata.js
// (key "scenes": { v: 1, list, removed }). Built-in scenes added in a later version still show
// up for people with their own list, unless they deleted that one. SCENES is updated in place,
// so modules that imported it see the current list.

import { HOME } from './config.js';
import { store, userDevices, deviceEntities, deviceName, ensurePower } from './store.js';
import { productForDevice, productById } from './catalog.js';
import { sleep, loadSettings, saveSettings } from './util.js';
import { loadData, saveData, cachedData, onData } from './appdata.js';
import { notifyNow } from './notify-links.js';

export const WARM = 2700;
export const NEUTRAL = 4000;
export const COOL = 5000;

// ---- the kinds of device a scene can set -----------------------------------------------
// products: the Evra products of that kind (to say what's missing in a home).
export const CATEGORIES = [
  { key: 'light', name: 'Işıklar', icon: 'bulb', products: ['bulb', 'led-strip', 'wall-switch'] },
  { key: 'tv', name: 'TV', icon: 'tv', products: ['ir-remote'] },
  { key: 'heater', name: 'Isıtıcı', icon: 'heater', products: ['ir-remote'] },
  { key: 'climate', name: 'Isıtma', icon: 'thermostat', products: ['trv', 'thermostat'] },
  { key: 'boiler', name: 'Kombi', icon: 'flame', products: ['boiler-relay'] },
  { key: 'cover', name: 'Perdeler', icon: 'blind', products: ['curtain', 'blind-chain', 'blind-tube', 'shutter'] },
  { key: 'lock', name: 'Kapı kilidi', icon: 'lock', products: ['lock'] },
  { key: 'camera', name: 'Kameralar', icon: 'camera', products: ['camera-indoor', 'camera-outdoor'] },
  { key: 'siren', name: 'Siren', icon: 'siren', products: ['siren'] },
  { key: 'valve', name: 'Ana su vanası', icon: 'valve', products: ['water-valve'] },
  { key: 'irrigation', name: 'Sulama', icon: 'sprout', products: ['irrigation'] },
  { key: 'plug', name: 'Akıllı prizler', icon: 'plug', products: ['plug', 'zigbee-plug'] },
  { key: 'vacuum', name: 'Robot süpürge', icon: 'vacuum', products: ['robot-vacuum'] },
  { key: 'purifier', name: 'Hava temizleyici', icon: 'air', products: ['air-purifier'] },
  { key: 'fan', name: 'Vantilatör', icon: 'fan', products: ['smart-fan'] },
  { key: 'kettle', name: 'Su ısıtıcı', icon: 'kettle', products: ['smart-kettle'] },
  { key: 'feeder', name: 'Mama makinesi', icon: 'paw', products: ['pet-feeder'] },
];
export const categoryByKey = (k) => CATEGORIES.find((c) => c.key === k) || null;

// Values per kind:
//   light: { pct, kelvin | hs | effect: [names] + hs fallback, fade: seconds } or 'off'
//   tv / heater / boiler / plug / kettle: true (on) or false (off)   (kettle: only true)
//   climate: target °C or 'off'; cover: 'open' | 'close' | 0–100 (% open); lock: true
//   camera: 'private' (privacy mode on) | 'watch'; siren: 'off'; valve / irrigation: 'open' | 'close'
//   vacuum: 'clean' | 'dock'; purifier: 'auto' | 'sleep' | 'max' | 'off'; fan: false or a speed in %
//   feeder: 'feed' (one portion)
const DEFAULT_SCENES = [
  { id: 'morning', name: 'Sabah', icon: 'sunrise', tone: 'var(--p-splash)', text: 'Parlak, soğuk ışık, perdeler açık, oda ısınıyor, su ısıtıcı çalışıyor ve iç kameralar gizlilik modunda.',
    light: { pct: 80, kelvin: COOL, fade: 10 }, heater: true, climate: 21, cover: 'open', kettle: true, purifier: 'auto', camera: 'private', valve: 'open' },
  { id: 'afternoon', name: 'Öğleden sonra', icon: 'sun', tone: 'var(--p-stlouis-2)', text: 'Gün ışığı gibi nötr ışık, perdeler açık, ısıtma 20°.',
    light: { pct: 70, kelvin: NEUTRAL }, climate: 20, cover: 'open' },
  { id: 'night', name: 'Akşam', icon: 'moon', tone: 'var(--p-denim)', text: 'Akşam için loş, sıcak ışık ve perdeler kapalı.',
    light: { pct: 35, kelvin: WARM, fade: 5 }, climate: 20, cover: 'close' },
  { id: 'sleep', name: 'Uyku', icon: 'bed', tone: 'var(--p-sky)', text: 'Işıklar yavaşça söner; TV ve ısıtıcı kapalı, perdeler kapalı, ısıtma 17°, kapı kilitli, kameralar nöbette, hava temizleyici uyku modunda ve süpürge istasyonunda.',
    light: 'off', tv: false, heater: false, climate: 17, cover: 'close', lock: true, camera: 'watch', purifier: 'sleep', fan: false, vacuum: 'dock' },
  { id: 'eco', name: 'Eko', icon: 'leaf', tone: 'var(--p-seawash)', text: 'Enerji tasarrufu: ışıklar, TV, ısıtıcı ve vantilatör kapalı, ısıtma 18°.',
    light: 'off', tv: false, heater: false, climate: 18, fan: false },
  { id: 'party', name: 'Parti', icon: 'party', tone: 'var(--p-gentle)', text: 'Işıklar tam parlaklıkta, hareketli gökkuşağı efektiyle; iç kameralar gizlilik modunda.',
    light: { pct: 100, effect: ['Rainbow', 'Candy Cane'], hs: [320, 85] }, camera: 'private' },
  { id: 'movie', name: 'Film', icon: 'film', tone: 'var(--p-denim)', text: 'TV açık, ışıklar yavaşça yumuşak mora iner, perdeler kapalı; temizlik yapan süpürge istasyonuna döner, hava temizleyici sessiz.',
    light: { pct: 15, hs: [265, 90], fade: 5 }, tv: true, cover: 'close', vacuum: 'dock', purifier: 'sleep', camera: 'private' },
  { id: 'entertainment', name: 'Eğlence', icon: 'gamepad', tone: 'var(--p-splash)', text: 'Oyun ve diziler için TV açık, serin mavi ışık.',
    light: { pct: 50, hs: [215, 80] }, tv: true },
  { id: 'music', name: 'Müzik', icon: 'music', tone: 'var(--p-mint)', text: 'Müzik dinlerken yavaş, renkli bir ışık gösterisi.',
    light: { pct: 60, effect: ['Aurora', 'Ocean'], hs: [185, 70] } },
  { id: 'dinner', name: 'Akşam yemeği', icon: 'dinner', tone: '#E9BE7C', text: 'Sıcak ve yeterince parlak ışık, TV kapalı, oda 21°; temizlik yapan süpürge istasyonuna döner.',
    light: { pct: 60, kelvin: WARM, fade: 3 }, tv: false, climate: 21, vacuum: 'dock' },
  { id: 'home', name: 'Eve geliş', icon: 'home', tone: 'var(--p-mint)', text: 'Hoş geldiniz: sıcak ışık, ısıtma 21°, iç kameralar gizlilik modunda, su vanası açık.',
    light: { pct: 70, kelvin: WARM, fade: 3 }, climate: 21, camera: 'private', valve: 'open', siren: 'off' },
  { id: 'away', name: 'Dışarıda', icon: 'door', tone: 'var(--p-stlouis)', text: 'Evden çıkarken: ışıklar, TV, ısıtıcı ve vantilatör kapalı, ısıtma 17°, kapı kilitli, kameralar nöbette ve robot süpürge temizliğe başlar.',
    light: 'off', tv: false, heater: false, climate: 17, lock: true, camera: 'watch', fan: false, vacuum: 'clean' },
  { id: 'vacation', name: 'Tatil', icon: 'suitcase', tone: 'var(--p-sky)', text: 'Uzun süre evde yokken: her şey kapalı, ısıtma 16° (donma olmasın), kapı kilitli, kameralar nöbette ve ana su vanası kapalı.',
    light: 'off', tv: false, heater: false, climate: 16, cover: 'close', lock: true, camera: 'watch', valve: 'close', purifier: 'off', fan: false },
  { id: 'cleaning', name: 'Temizlik', icon: 'vacuum', tone: 'var(--p-seawash)', text: 'Robot süpürge temizliğe başlar, perdeler açılır ve hava temizleyici tam hızda çalışır.',
    vacuum: 'clean', cover: 'open', purifier: 'max' },
];

// ---- the person's scenes -------------------------------------------------------------

const clone = (x) => JSON.parse(JSON.stringify(x));
export const SCENES = DEFAULT_SCENES.map(clone);
let removed = [];
const useList = (value) => {
  let list = DEFAULT_SCENES;
  removed = Array.isArray(value?.removed) ? value.removed : [];
  if (Array.isArray(value?.list)) {
    list = value.list.filter((s) => s && s.id && s.name);
    // Built-in scenes that came after the person made their own list.
    for (const d of DEFAULT_SCENES) if (!list.some((s) => s.id === d.id) && !removed.includes(d.id) && !value.known?.includes(d.id)) list.push(d);
  }
  SCENES.splice(0, SCENES.length, ...list.map(clone));
};
useList(cachedData('scenes'));
onData('scenes', useList);

export const isDefaultScene = (id) => DEFAULT_SCENES.some((s) => s.id === id);
export const defaultScene = (id) => clone(DEFAULT_SCENES.find((s) => s.id === id) || null);
export const scenesCustomised = () => Array.isArray(cachedData('scenes')?.list);

/** The saved list from the backend (the built-in one until the person changes something). */
export async function loadScenes() {
  useList(await loadData('scenes'));
  return SCENES;
}
async function store_(list) { await saveData('scenes', { v: 1, list: list.map(clone), removed }); }
/** Adds a new scene or replaces the one with the same id. */
export async function saveScene(scene) {
  const list = SCENES.map(clone);
  const i = list.findIndex((s) => s.id === scene.id);
  if (i >= 0) list[i] = clone(scene); else list.push(clone(scene));
  await store_(list);
}
export async function deleteScene(id) {
  if (isDefaultScene(id) && !removed.includes(id)) removed = [...removed, id];
  await store_(SCENES.filter((s) => s.id !== id));
}
/** Back to the built-in scenes (the person's own ones go). */
export async function resetScenes() { await saveData('scenes', null); }

// ---- words -------------------------------------------------------------------------------

const whiteName = (k) => ((k || WARM) <= 3000 ? 'sıcak beyaz' : (k || WARM) >= 5000 ? 'soğuk beyaz' : 'nötr beyaz');

/** A few words for one kind's value: "%70 sıcak beyaz", "açık", "21°". */
export function valueWords(key, v) {
  if (v == null) return '';
  switch (key) {
    case 'light': {
      if (v === 'off') return 'kapalı';
      const colour = HOME.colorPresets.find((p) => p.data.hs_color && v.hs && p.data.hs_color[0] === v.hs[0])?.name.toLocaleLowerCase('tr-TR');
      const what = v.effect?.length ? `${v.effect[0]} efekti` : v.hs ? (colour || 'renkli') : whiteName(v.kelvin);
      return `%${v.pct ?? 70} ${what}`;
    }
    case 'climate': return v === 'off' ? 'kapalı' : `${v}°`;
    case 'cover': return v === 'open' ? 'açık' : v === 'close' ? 'kapalı' : `%${v} açık`;
    case 'lock': return 'kilitli';
    case 'camera': return v === 'private' ? 'gizlilik modunda' : 'nöbette';
    case 'siren': return 'susturulur';
    case 'valve': case 'irrigation': return v === 'open' ? 'açık' : 'kapalı';
    case 'vacuum': return v === 'clean' ? 'temizliğe başlar' : 'istasyona döner';
    case 'purifier': return { auto: 'otomatik', sleep: 'uyku modu', max: 'tam hız', off: 'kapalı' }[v];
    case 'fan': return v === false ? 'kapalı' : `%${v}`;
    case 'kettle': return 'çalışır';
    case 'feeder': return 'mama verir';
    default: return v === true ? 'açık' : v === false ? 'kapalı' : String(v);
  }
}

// A sentence for a scene from its settings, when the person didn't write one.
export function describeScene(s) {
  const parts = [];
  for (const c of CATEGORIES) {
    const v = s[c.key];
    if (v == null) continue;
    parts.push(`${c.name.toLocaleLowerCase('tr-TR')} ${valueWords(c.key, v)}`);
  }
  const own = Object.values(s.devices || {}).filter((o) => o?.mode === 'set').length;
  if (own) parts.push(`${own} cihaz kendi ayarıyla`);
  if (!parts.length) return 'Henüz bir şey ayarlanmadı.';
  const text = parts.join(', ');
  return `${text.charAt(0).toLocaleUpperCase('tr-TR')}${text.slice(1)}.`;
}

// ---- which rooms each scene uses (kept on this device) -----------------------------

// 'all', or a list of room (area) IDs.
export function sceneRooms(sceneId) {
  return loadSettings().sceneRooms?.[sceneId] || 'all';
}
export function setSceneRooms(sceneId, rooms) {
  const all = { ...(loadSettings().sceneRooms || {}) };
  all[sceneId] = rooms;
  saveSettings({ sceneRooms: all });
}

// ---- which kind each device is ------------------------------------------------------

const dom = (id) => id.split('.')[0];
const colourModes = ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'];

/** The kind (CATEGORIES key) of one entity of a device, or null. */
export function categoryOf(entityId, productId) {
  const d0 = dom(entityId);
  const p = productId || '';
  if (d0 === 'light') return 'light';
  if (d0 === 'climate') return 'climate';
  if (d0 === 'cover') return 'cover';
  if (d0 === 'lock') return 'lock';
  if (d0 === 'vacuum') return 'vacuum';
  if (d0 === 'siren') return 'siren';
  if (d0 === 'valve') return p === 'irrigation' ? 'irrigation' : 'valve';
  if (d0 === 'fan') return p === 'air-purifier' ? 'purifier' : 'fan';
  if (d0 === 'switch') {
    if (p.startsWith('camera')) return /privacy|gizlilik/.test(entityId) ? 'camera' : null;
    return { 'smart-kettle': 'kettle', 'wall-switch': 'light', 'boiler-relay': 'boiler', 'water-valve': 'valve', irrigation: 'irrigation', plug: 'plug', 'zigbee-plug': 'plug', 'energy-meter': 'plug' }[p] || null;
  }
  if (d0 === 'button' && p === 'pet-feeder' && /feed|food|mama/.test(entityId)) return 'feeder';
  return null;
}

// The entities of a device a scene can set: the main ones, plus a camera's privacy switch.
function sceneEntities(d) {
  const p = productForDevice(d)?.id;
  return deviceEntities(d.id)
    .filter((e) => !e.hidden_by && store.get(e.entity_id))
    .filter((e) => !e.entity_category || (p?.startsWith('camera') && /privacy|gizlilik/.test(e.entity_id)))
    .map((e) => ({ id: e.entity_id, cat: categoryOf(e.entity_id, p) }))
    .filter((e) => e.cat);
}

const isIrKit = (d) => {
  const all = deviceEntities(d.id).map((e) => e.entity_id);
  return all.includes(HOME.tv?.buttons?.power) || all.includes(HOME.heater?.buttons?.power);
};

/** The devices a scene can set, with their kinds: [{ device, kinds: [keys] }]. */
export function sceneDevices(rooms = 'all') {
  const inRooms = (d) => rooms === 'all' || rooms.includes(d.area_id);
  const out = [];
  for (const d of userDevices().filter(inRooms)) {
    const kinds = new Set(sceneEntities(d).map((e) => e.cat));
    if (isIrKit(d)) {
      if (store.get(HOME.tv?.buttons?.power)) kinds.add('tv');
      if (store.get(HOME.heater?.buttons?.power)) kinds.add('heater');
    }
    if (kinds.size) out.push({ device: d, kinds: [...kinds] });
  }
  return out;
}

/** The kinds of device this home has. */
export function homeCategories() {
  const has = new Set();
  for (const { kinds } of sceneDevices('all')) kinds.forEach((k) => has.add(k));
  return has;
}

/** The kinds a scene sets that this home doesn't have yet: [{ key, name, icon, products: [product] }]. */
export function missingFor(scene, has = homeCategories()) {
  return CATEGORIES.filter((c) => scene[c.key] != null && !has.has(c.key))
    .map((c) => ({ ...c, products: c.products.map(productById).filter(Boolean) }));
}

// ---- what a scene would do -----------------------------------------------------

function lightStep(entity, want) {
  const a = store.get(entity)?.attributes || {};
  const modes = a.supported_color_modes || [];
  if (dom(entity) === 'switch') return want === 'off' ? { service: 'turn_off', data: {}, text: 'kapalı', domain: 'switch' } : { service: 'turn_on', data: {}, text: 'açık', domain: 'switch' };
  const fade = want !== 'off' && want?.fade ? { transition: want.fade } : {};
  if (want === 'off') return { data: {}, service: 'turn_off', text: 'kapalı' };
  const data = { ...fade };
  const words = [];
  const dimmable = modes.length && !modes.every((m) => m === 'onoff');
  if (dimmable) { data.brightness_pct = want.pct ?? 70; words.push(`%${want.pct ?? 70}`); }
  const effect = want.effect?.find((e) => (a.effect_list || []).includes(e));
  if (effect) { data.effect = effect; words.push(`${effect} efekti`); }
  else if (want.hs && modes.some((m) => colourModes.includes(m))) { data.hs_color = want.hs; words.push('renkli'); }
  else if (dimmable && (modes.includes('color_temp') || modes.some((m) => colourModes.includes(m)))) {
    const k = want.kelvin || WARM;
    data.color_temp_kelvin = k;
    words.push(whiteName(k));
  }
  return { data, service: 'turn_on', text: words.length ? words.join(', ') : 'açık' };
}

// The air purifier's own modes, when it has them; otherwise a fan speed does the job.
function purifierStep(id, want) {
  const presets = store.get(id)?.attributes?.preset_modes || [];
  const preset = (name, pct) => (presets.includes(name)
    ? { data: { preset_mode: name }, service: 'set_preset_mode' }
    : { data: { percentage: pct }, service: 'turn_on' });
  if (want === 'off') return { service: 'turn_off', data: {}, text: 'kapalı' };
  if (want === 'sleep') return { ...preset('Sleep', 20), text: 'uyku modu' };
  if (want === 'max') return { service: 'turn_on', data: { percentage: 100 }, text: 'tam hız' };
  return { ...preset('Auto', 50), text: 'otomatik' };
}

const call = (domain, service, id, data = {}) => () => store.call(domain, service, id, data);
const ICON = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.icon]));

// One entity's step for its kind and the wanted value, or null when there's nothing to do.
function entityStep(id, cat, want, name) {
  const d0 = dom(id);
  const step = (text, run) => ({ icon: ICON[cat] || 'sparkle', device: name, text, run });
  const onOff = (on, onText = 'açık', offText = 'kapalı') => step(on ? onText : offText, call(d0, on ? 'turn_on' : 'turn_off', id));
  switch (cat) {
    case 'light': { const s = lightStep(id, want); return step(s.text, call(s.domain || 'light', s.service, id, s.data)); }
    case 'climate':
      return want === 'off' ? step('kapalı', call('climate', 'turn_off', id)) : step(`${want}°`, call('climate', 'set_temperature', id, { temperature: want }));
    case 'cover': {
      if (typeof want === 'number') {
        const canPosition = ((store.get(id)?.attributes?.supported_features || 0) & 4) === 4;
        if (canPosition) return step(`%${want} açık`, call('cover', 'set_cover_position', id, { position: want }));
        return want >= 50 ? step('açık', call('cover', 'open_cover', id)) : step('kapalı', call('cover', 'close_cover', id));
      }
      return step(want === 'open' ? 'açık' : 'kapalı', call('cover', want === 'open' ? 'open_cover' : 'close_cover', id));
    }
    case 'lock': return want ? step('kilitli', call('lock', 'lock', id)) : null;
    case 'camera': return step(want === 'private' ? 'gizlilik modunda' : 'nöbette', call('switch', want === 'private' ? 'turn_on' : 'turn_off', id));
    case 'siren': return want === 'off' && store.get(id)?.state === 'on' ? step('susturulur', call('siren', 'turn_off', id)) : null;
    case 'valve': case 'irrigation': {
      const open = want === 'open';
      if (d0 === 'valve') return step(open ? 'açık' : 'kapalı', call('valve', open ? 'open_valve' : 'close_valve', id));
      return onOff(open);
    }
    case 'vacuum': {
      const st = store.get(id)?.state;
      if (want === 'clean' && st !== 'cleaning') return step('temizliğe başlar', call('vacuum', 'start', id));
      if (want === 'dock' && ['cleaning', 'paused', 'idle', 'returning'].includes(st)) return step('istasyona döner', call('vacuum', 'return_to_base', id));
      return null;
    }
    case 'purifier': { const s = purifierStep(id, want); return step(s.text, call('fan', s.service, id, s.data)); }
    case 'fan': return want === false ? step('kapalı', call('fan', 'turn_off', id)) : step(`%${want}`, call('fan', 'turn_on', id, { percentage: want }));
    case 'kettle': return want ? step('çalışır', call('switch', 'turn_on', id)) : null;
    case 'feeder': return want === 'feed' ? step('mama verir', call('button', 'press', id)) : null;
    case 'boiler': case 'plug': return onOff(Boolean(want));
    default: return null;
  }
}

// The steps a scene takes in the chosen rooms: [{ icon, device, text, run }].
export function planScene(scene, rooms = sceneRooms(scene.id)) {
  const steps = [];
  for (const { device: d } of sceneDevices(rooms)) {
    const own = scene.devices?.[d.id];
    if (own?.mode === 'skip') continue;
    const want = (cat) => (own?.mode === 'set' && own.kind === cat ? own.value : scene[cat]);
    const name = deviceName(d);
    // The IR kit set up for this home: TV and heater. (Its buttons are often hidden in
    // Home Assistant, since the app shows them as remotes.)
    if (isIrKit(d)) {
      const tv = want('tv'), heater = want('heater');
      if (tv != null && store.get(HOME.tv.buttons.power)) steps.push({ icon: 'tv', device: 'TV', text: tv ? 'açık' : 'kapalı', run: () => ensurePower('tv', tv), ir: true });
      if (heater != null && store.get(HOME.heater.buttons.power)) steps.push({ icon: 'heater', device: 'Isıtıcı', text: heater ? 'açık' : 'kapalı', run: () => ensurePower('heater', heater), ir: true });
    }
    for (const { id, cat } of sceneEntities(d)) {
      const v = want(cat);
      if (v == null) continue;
      const s = entityStep(id, cat, v, name);
      if (s) steps.push(s);
    }
  }
  return steps;
}

// Runs a scene. IR codes need a short gap between them or the receiver misses one.
export async function runScene(scene, rooms = sceneRooms(scene.id)) {
  const steps = planScene(scene, rooms);
  let lastIr = false;
  let failed = 0;
  for (const step of steps) {
    if (step.ir && lastIr) await sleep(600);
    try { await step.run(); } catch { failed++; }
    lastIr = !!step.ir;
  }
  saveSettings({ lastScene: { id: scene.id, at: Date.now() } });
  // A scene with its notification on (Bildirimler, or the scene editor) tells everyone.
  if (scene.notify?.on) notifyNow(scene.name, scene.notify.message || `${scene.name} sahnesi açıldı`);
  return { steps: steps.length, failed };
}
