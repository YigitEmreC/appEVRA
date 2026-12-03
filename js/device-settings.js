// The device's own settings on its page (Cihazlar → a device): what Home Assistant marks as
// "config" (status LED, power-on behaviour, child lock, calibration, auto-off…) as switches,
// lists and sliders with Turkish names, and its "diagnostic" readings under "Teknik bilgiler".
// Cameras have their own, fuller version (views/cameras.js controlsCard); the rows look the same.

import { store, deviceEntities, deviceName } from './store.js';
import { h, toast, isAvailable } from './util.js';
import { icon } from './icons.js';
import { toggle } from './components.js';

const domainOf = (id) => id.split('.')[0];
const textOf = (id) => {
  const e = store.entities.get(id);
  return `${id} ${e?.original_name || ''} ${e?.translation_key || ''}`.toLowerCase().replace(/[\s-]+/g, '_');
};

// Turkish names for settings smart plugs, bulbs, sensors, thermostats and switches commonly have;
// anything else keeps Home Assistant's name.
const LABELS = [
  [/power_?on|restore|power_?outage|startup_?(on_?off|behavior)|relay_?status/, 'Elektrik gelince'],
  [/child_?lock|keypad_?lock|physical_?control/, 'Çocuk kilidi (tuşlar kilitli)'],
  [/backlight/, 'Arka ışık'],
  [/(^|_)led(_|$)|indicator|status_?light/, 'Durum ışığı'],
  [/temp\w*_?(offset|calibration)|(offset|calibration)\w*_?temp/, 'Sıcaklık düzeltmesi'],
  [/humid\w*_?(offset|calibration)|(offset|calibration)\w*_?humid/, 'Nem düzeltmesi'],
  [/calibrat/, 'Kalibre et'],
  [/auto_?off|countdown|(^|_)timer/, 'Kendiliğinden kapanma'],
  [/occupancy_?timeout|motion_?timeout|clear_?(delay|time)|cooldown/, 'Hareket bitince bekleme'],
  [/sensitivity/, 'Algılama hassasiyeti'],
  [/transition/, 'Yumuşak açılıp kapanma süresi'],
  [/start_?up_?(brightness|current_?level)/, 'Açılış parlaklığı'],
  [/start_?up_?color/, 'Açılış rengi'],
  [/min_?(brightness|level)/, 'En düşük parlaklık'],
  [/max_?(brightness|level)/, 'En yüksek parlaklık'],
  [/window_?(detection|open)/, 'Açık pencere algılama'],
  [/frost|anti_?freez/, 'Donma koruması'],
  [/boost/, 'Hızlı ısıtma'],
  [/(^|_)eco(_|$)/, 'Eko modu'],
  [/overload|over_?current|max_?power|power_?limit/, 'Aşırı yük koruması'],
  [/overheat|over_?temp/, 'Aşırı ısınma koruması'],
  [/do_?not_?disturb|dnd/, 'Rahatsız etme'],
  [/(^|_)volume/, 'Ses'],
  [/buzzer|beep|sound/, 'Bip sesi'],
  [/reverse|invert|direction/, 'Yönü ters çevir'],
  [/identify/, 'Kendini göster (yanıp söner)'],
  [/reboot|restart/, 'Yeniden başlat'],
  [/signal|rssi|linkquality|wifi/, 'Sinyal'],
  [/battery/, 'Pil'],
  [/voltage/, 'Gerilim'],
  [/firmware|version/, 'Yazılım'],
  [/(^|_)ip(_|$)|ip_?address/, 'IP adresi'],
  [/uptime/, 'Açık kaldığı süre'],
  [/last_?seen/, 'Son görülme'],
];
const OPTIONS = {
  on: 'Açık', off: 'Kapalı', auto: 'Otomatik', toggle: 'Tersine çevir', previous: 'Önceki durumu', restore: 'Önceki durumu',
  last_state: 'Önceki durumu', memory: 'Önceki durumu', power_on: 'Açık', power_off: 'Kapalı', low: 'Düşük', medium: 'Orta',
  normal: 'Normal', high: 'Yüksek', day: 'Gündüz', night: 'Gece', unlock: 'Kilitsiz', lock: 'Kilitli', relay: 'Röle durumu', pos: 'Röle durumu', none: 'Yok',
};
const UNITS = { min: 'dk', s: 'sn', h: 'sa', d: 'gün' };
const SKIP = new Set(['update', 'event', 'image', 'camera', 'media_player', 'scene', 'automation', 'script']);

function labelFor(id, d) {
  const hit = LABELS.find(([re]) => re.test(textOf(id)));
  if (hit) return hit[1];
  const name = store.get(id)?.attributes?.friendly_name || store.entities.get(id)?.original_name || id;
  const own = deviceName(d);
  return name.startsWith(own) ? name.slice(own.length).trim() || name : name;
}

// Battery Zigbee devices (temperature sensors, door sensors…) sleep: they wake for a moment to send a
// reading and can't hear anything in between, so a setting sent while one sleeps gets "device did not
// respond" even though its readings keep arriving.
const sleepy = (devId) => (store.devices.get(devId)?.identifiers || []).some((i) => i[0] === 'zha')
  && deviceEntities(devId).some((e) => store.get(e.entity_id)?.attributes?.device_class === 'battery');
const NO_ANSWER = /did not respond|yanıt vermedi|timed? ?out|delivery/i;
const waiting = new Map(); // entity id -> stop retrying

// The same wait kept in Home Assistant, so it holds after the app is closed: a one-shot automation
// sends the setting when the sensor next reports, then switches itself off. Switched-off ones are
// deleted the next time the app connects (tidyWakeAutomations; Home Assistant can't delete itself).
const wakeId = (id) => `evra_wake_${id.replace(/\W/g, '_')}`;
function saveWake(id, devId, dom, service, data) {
  const watch = deviceEntities(devId).map((e) => e.entity_id).filter((e) => e !== id && store.get(e));
  if (!watch.length) return Promise.resolve();
  return store.backend.saveAutomation(wakeId(id), {
    alias: `Evra: uyuyan sensöre ayar (${store.get(id)?.attributes?.friendly_name || id})`,
    description: 'Evra uygulaması ekledi: sensör uyanınca ayarı gönderir ve kendini kapatır.',
    mode: 'single', max_exceeded: 'silent',
    triggers: [{ trigger: 'state', entity_id: watch }],
    conditions: [],
    actions: [
      { action: `${dom}.${service}`, target: { entity_id: id }, data },
      { action: 'automation.turn_off', target: { entity_id: '{{ this.entity_id }}' } },
    ],
  });
}
const dropWake = (id) => store.backend?.deleteAutomation?.(wakeId(id)).catch(() => {});
export async function tidyWakeAutomations() {
  for (const a of store.all('automation')) {
    const cid = a.attributes?.id;
    if (a.state === 'off' && cid?.startsWith('evra_wake_')) await store.backend.deleteAutomation(cid).catch(() => {});
  }
}

// While the app is open it also tries itself: each time the device wakes (a new reading arrives) and
// every 2 minutes, for up to an hour; after that the automation above keeps waiting.
function retryWhenAwake(id, devId, call, back, kept) {
  waiting.get(id)?.();
  let busy = false;
  const attempt = async () => {
    if (busy) return;
    busy = true;
    try { await call(15000); stop(); dropWake(id); toast('Ayar sensöre gönderildi'); } catch { busy = false; }
  };
  let first = true;
  const off = store.watch(deviceEntities(devId).map((e) => e.entity_id), () => { if (first) first = false; else attempt(); });
  const tick = setInterval(attempt, 120000);
  const giveUp = setTimeout(() => {
    stop();
    if (kept) return;
    back?.(store.get(id));
    toast('Sensör bir saattir ayarı almadı. Düğmesine bir kez basıp hemen ardından yeniden deneyin.', 'error');
  }, 3600e3);
  function stop() { off(); clearInterval(tick); clearTimeout(giveUp); waiting.delete(id); }
  waiting.set(id, stop);
}

// Some devices (Tapo cameras, cloud ones) answer only after they've applied a setting and read
// everything back, which can take longer than Home Assistant's usual 15 s: wait up to a minute, and on
// a failure show what the device really has.
export async function setting(id, dom, service, data, back) {
  const call = (ms) => store.backend.callService(dom, service, data, { entity_id: id }, ms);
  try {
    waiting.get(id)?.(); // a newer choice replaces one still waiting for the device to wake
    await call(60000);
    if (store.all('automation').some((a) => a.attributes?.id === wakeId(id))) dropWake(id); // an older wait is done
  } catch (e) {
    const devId = store.entities.get(id)?.device_id;
    if (NO_ANSWER.test(e.message) && sleepy(devId)) {
      const kept = await saveWake(id, devId, dom, service, data).then(() => true, () => false);
      retryWhenAwake(id, devId, call, back, kept);
      toast('Sensör pille çalışıyor ve şu an uykuda; ayar uyandığında gönderilecek. Hemen olsun isterseniz sensörün düğmesine bir kez basın.');
      return 'queued';
    }
    toast(/yanıt vermedi/.test(e.message) ? 'Cihaz bir dakikadır yanıt vermiyor; açık ve bağlı mı?' : `Ayar değişmedi: ${e.message}`, 'error');
    back?.(store.get(id));
    throw e;
  }
}

/** One setting as a row: switch, list, slider + number box, or (anything else) its reading. Also used by
 * views/cameras.js, which handles its own special cases (siren, turning steps, buttons) first. */
export function controlRow(id, label, cleanup) {
  const dom = domainOf(id);
  const row = (ctrl) => h('div', { class: 'cam-row' }, h('span', { class: 'cam-row-label' }, label), ctrl);
  if (dom === 'switch' || dom === 'light' || dom === 'input_boolean') {
    const sw = toggle(label, (on) => setting(id, dom, on ? 'turn_on' : 'turn_off', {}));
    cleanup.push(store.watch(id, (s) => sw.set(s?.state === 'on', !s || s.state === 'unavailable')));
    return row(sw);
  }
  if (dom === 'select') {
    const sel = h('select', { class: 'select', 'aria-label': label });
    let opts = '';
    sel.addEventListener('change', () => setting(id, 'select', 'select_option', { option: sel.value }, (s) => { sel.value = s?.state; }).catch(() => {}));
    cleanup.push(store.watch(id, (s) => {
      const list = s?.attributes?.options || [];
      if (list.join('|') !== opts) { opts = list.join('|'); sel.replaceChildren(...list.map((o) => h('option', { value: o }, OPTIONS[String(o).toLowerCase()] || o))); }
      sel.value = s?.state;
      sel.disabled = !isAvailable(s);
    }));
    return row(sel);
  }
  if (dom === 'number') {
    // Limits and unit come with the state, which can arrive after the page is drawn.
    let min = 0; let max = 100; let step = 1;
    const range = h('input', { type: 'range', 'aria-label': label });
    const box = h('input', { type: 'number', class: 'cam-num-input', inputmode: 'decimal', 'aria-label': `${label} (sayı)` });
    const unitEl = h('span', { class: 'cam-num' });
    const commit = (raw) => {
      let v = Number(String(raw).replace(',', '.'));
      if (!Number.isFinite(v)) return;
      v = Math.min(max, Math.max(min, Math.round(v / step) * step));
      range.value = box.value = v;
      setting(id, 'number', 'set_value', { value: v }, (s) => { range.value = s?.state; box.value = s?.state ?? ''; }).catch(() => {});
    };
    range.addEventListener('input', () => { box.value = range.value; });
    range.addEventListener('change', () => commit(range.value));
    box.addEventListener('change', () => commit(box.value));
    cleanup.push(store.watch(id, (s) => {
      const a = s?.attributes || {};
      min = Number(a.min ?? 0); max = Number(a.max ?? 100); step = Number(a.step ?? 1) || 1;
      for (const el of [range, box]) Object.assign(el, { min, max, step });
      unitEl.textContent = UNITS[a.unit_of_measurement] ?? a.unit_of_measurement ?? '';
      if (document.activeElement === range || document.activeElement === box) return;
      range.value = s?.state;
      box.value = s?.state ?? '';
      range.disabled = box.disabled = !isAvailable(s);
    }));
    return row(h('span', { class: 'cam-range' }, range, box, unitEl));
  }
  // Readings (sensor, binary_sensor, text…): the value only.
  const val = h('strong', { class: 'cam-num' }, '–');
  cleanup.push(store.watch(id, (s) => {
    const unit = UNITS[s?.attributes?.unit_of_measurement] ?? s?.attributes?.unit_of_measurement;
    val.textContent = !s || s.state === 'unavailable' || s.state === 'unknown' ? '–' : `${OPTIONS[s.state] || s.state}${unit ? ' ' + unit : ''}`;
  }));
  return row(val);
}

function deviceRow(id, d, cleanup) {
  const label = labelFor(id, d);
  if (domainOf(id) !== 'button') return controlRow(id, label, cleanup);
  const restart = /reboot|restart/.test(textOf(id));
  const b = h('button', { type: 'button', class: 'btn small' }, restart ? 'Çalıştır' : 'Bas');
  b.addEventListener('click', () => {
    if (restart && !confirm(`${deviceName(d)} yeniden başlasın mı? Birkaç saniye çalışmaz.`)) return;
    setting(id, 'button', 'press', {}).then((r) => { if (r !== 'queued') toast(`${label}: tamam`); }).catch(() => {});
  });
  return h('div', { class: 'cam-row' }, h('span', { class: 'cam-row-label' }, label), b);
}

/** The rows for the device page's Ayarlar card, or null when the device has no settings of its own. */
export function deviceSettings(d, cleanup) {
  const ents = deviceEntities(d.id).filter((e) => !SKIP.has(domainOf(e.entity_id)) && !e.hidden_by);
  const config = ents.filter((e) => e.entity_category === 'config');
  const tech = ents.filter((e) => e.entity_category === 'diagnostic');
  // deviceEntities leaves out switched-off entities, so these come from the registry itself.
  const off = [...store.entities.values()].filter((e) => e.device_id === d.id && e.entity_category === 'config' && e.disabled_by === 'integration');
  if (!config.length && !tech.length && !off.length) return null;
  const order = (e) => ({ switch: 0, select: 1, number: 2, button: 3 }[domainOf(e.entity_id)] ?? 4);
  const rows = (list) => [...list].sort((a, b) => order(a) - order(b)).map((e) => deviceRow(e.entity_id, d, cleanup));

  let more = null;
  if (off.length && store.backend?.mode === 'live' && store.backend.enableEntities) {
    more = h('button', { type: 'button', class: 'btn small' }, icon('plus', 16), `${off.length} ayar daha göster`);
    more.addEventListener('click', async () => {
      more.disabled = true;
      try {
        const n = await store.backend.enableEntities(off.map((e) => e.entity_id));
        toast(n ? `${n} ayar açıldı; birkaç saniye içinde listede görünür` : 'Açılacak ayar kalmadı');
      } catch (e) { toast(`Açılamadı (yönetici girişi gerekir): ${e.message}`, 'error'); more.disabled = false; }
    });
  }
  return [
    config.length ? h('div', { class: 'cam-rows' }, rows(config)) : null,
    more ? h('div', { class: 'cam-more' }, more, h('small', { class: 'muted' }, 'Home Assistant’ın başta kapalı tuttuğu ayarlar.')) : null,
    tech.length ? h('details', { class: 'cam-tech' }, h('summary', null, 'Teknik bilgiler'), h('div', { class: 'cam-rows' }, rows(tech))) : null,
  ];
}
