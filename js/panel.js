// Wall panel extras (Settings › Genel › Duvar paneli), each one switched on or off per device.
// On a wall panel (Fully Kiosk's WebView) they're on unless switched off; elsewhere off unless on.
//   idle   – after 2 minutes untouched: a big clock, the date and the weather, until touched;
//            its quick buttons (chosen in Settings, panel.quick) run without leaving it.
//   night  – after sunset: the dark theme and a dimmer screen, until sunrise.
//   alarm  – smoke, gas, CO or a leak: the whole screen turns red and the speaker beeps until "Sesi kapat".
//   leave  – "Evden çıkıyorum": what's still on (lights, plugs, TV, AC) and open, off in one tap.
//   timer  – kitchen timers that ring on the panel.
//   shop   – Home Assistant's own shopping list (todo.shopping_list), the same one the phone sees.
// All of it uses only the panel's screen and speaker and what every Home Assistant has.

import { store, userDevices, deviceEntities, deviceName, areaName } from './store.js';
import { h, toast, loadSettings, setPrefs, clockText, zoneOpt, setHomeZone } from './util.js';
import { icon } from './icons.js';
import { outsideNow, onWeather } from './weather.js';
import { inWebView } from './speech.js';
import { productForDevice } from './catalog.js';
import { SCENES, runScene } from './scenes.js';
import { remotePowerSwitches } from './remote-entities.js';

export const PANEL_FEATURES = [
  ['idle', 'Bekleme ekranı', '2 dakika dokunulmayınca büyük saat, tarih, hava durumu ve hızlı işlem düğmeleri görünür; başka yere dokununca geri döner.'],
  ['night', 'Gece görünümü', 'Güneş batınca ekran koyu ve kısık olur, doğunca eski hâline döner.'],
  ['alarm', 'Tam ekran alarm', 'Duman, gaz, karbonmonoksit ya da su kaçağında ekran kırmızı olur ve hoparlör öter.'],
  ['leave', '"Evden çıkıyorum" düğmesi', 'Açık kalan ışık, priz, TV ve klimayı gösterir; tek dokunuşla kapatır.'],
  ['timer', 'Mutfak sayacı', 'Süre dolunca panel öter. Ana sayfada düğmesi çıkar.'],
  ['shop', 'Alışveriş listesi', 'Home Assistant\'ın alışveriş listesi; telefonda da aynı liste görünür.'],
];
export const panelOn = (key) => loadSettings().panel?.[key] ?? inWebView();
export function setPanel(key, on) { setPrefs({ panel: { ...loadSettings().panel, [key]: on } }); }

const IDLE_MS = 2 * 60 * 1000;
const ALARM = { smoke: 'Duman algılandı', gas: 'Gaz algılandı', carbon_monoxide: 'Karbonmonoksit algılandı', moisture: 'Su kaçağı algılandı' };
const TIP = {
  smoke: 'Yangın varsa evden çıkın ve 112\'yi arayın.',
  gas: 'Ateş yakmayın, elektrik düğmelerine dokunmayın, pencereleri açın ve 187\'yi arayın.',
  carbon_monoxide: 'Pencereleri açın, evden çıkın ve 112\'yi arayın.',
  moisture: 'Ana su vananız varsa kapatın.',
};
const OPENING = ['door', 'window', 'opening', 'garage_door'];
const connected = () => store.status.state === 'connected';
const pad = (n) => String(n).padStart(2, '0');

// ---- sound: browsers allow it only after a first touch, so the audio is unlocked then ----
let audio = null;
function unlockAudio() {
  try { audio = audio || new AudioContext(); audio.resume(); } catch { /* no Web Audio */ }
}
/** Beeps every second until the returned function is called. */
function beepLoop(freq) {
  const beep = () => {
    if (!audio) return;
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.6, audio.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.45);
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + 0.5);
  };
  beep();
  const t = setInterval(beep, 1000);
  return () => clearInterval(t);
}

// ---- a full-screen message (alarm, timer done) ----
let bigShown = null;
function bigAlert({ tone, title, lines, okText, freq, onOk }) {
  bigShown?.close(false);
  hideIdle();
  const stopSound = beepLoop(freq);
  const close = (ok = true) => { stopSound(); el.remove(); if (bigShown?.el === el) bigShown = null; if (ok) onOk?.(); };
  const el = h('div', { class: `big-alert ${tone}`, role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
    icon(tone === 'danger' ? 'alert' : 'clock', 64),
    h('h2', null, title),
    lines.map((l) => h('p', null, l)),
    h('button', { class: 'btn big-alert-ok', type: 'button', onclick: () => close() }, okText));
  document.body.append(el);
  bigShown = { el, close };
  return bigShown;
}

// ---- 3: alarm ----
const acked = new Set();
let alarmShown = '';
function checkAlarm() {
  const active = [...store.states.values()].filter((s) => s.entity_id.startsWith('binary_sensor.') && s.state === 'on' && ALARM[s.attributes?.device_class]);
  const ids = new Set(active.map((s) => s.entity_id));
  for (const id of [...acked]) if (!ids.has(id)) acked.delete(id); // went quiet: rings again next time
  const fresh = active.filter((s) => !acked.has(s.entity_id));
  const key = fresh.map((s) => s.entity_id).join();
  if (!panelOn('alarm') || !fresh.length) {
    if (alarmShown && bigShown?.el.classList.contains('danger')) bigShown.close(false);
    alarmShown = '';
    return;
  }
  if (key === alarmShown) return;
  alarmShown = key;
  const lines = fresh.map((s) => {
    const e = store.entities.get(s.entity_id);
    const d = e && store.devices.get(e.device_id);
    const where = areaName(e?.area_id || d?.area_id);
    return `${ALARM[s.attributes.device_class]}: ${d ? deviceName(d) : s.attributes.friendly_name || s.entity_id}${where ? ` (${where})` : ''}. ${TIP[s.attributes.device_class]}`;
  });
  bigAlert({ tone: 'danger', title: 'ALARM', lines, okText: 'Sesi kapat', freq: 1400,
    onOk: () => { for (const s of fresh) acked.add(s.entity_id); alarmShown = ''; } });
}

// ---- 1: idle screen ----
let lastTouch = Date.now();
let idleEl = null;
let idleTimer = null;
function insideTemp() {
  const vals = [];
  for (const d of userDevices()) for (const e of deviceEntities(d.id)) {
    const s = store.get(e.entity_id);
    if (!e.entity_category && e.entity_id.startsWith('sensor.') && s?.attributes?.device_class === 'temperature' && Number.isFinite(Number(s.state))) vals.push(Number(s.state));
  }
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}
function drawIdle() {
  if (!idleEl) return;
  const now = new Date();
  const out = outsideNow();
  const inside = insideTemp();
  const [hh, mm] = clockText(now).split(':');
  const part = (o) => now.toLocaleDateString('tr-TR', { ...o, ...zoneOpt() });
  const timer = [...timers].sort((x, y) => x.end - y.end)[0];
  const glass = (cls, ...kids) => h('div', { class: `idle-w ${cls}` }, ...kids);
  // The whole stage drifts a little each time, so nothing burns into the screen.
  const drift = `translate(${Math.round(Math.random() * 30 - 15)}px, ${Math.round(Math.random() * 30 - 15)}px)`;
  idleEl.replaceChildren(h('div', { class: 'idle-stage', style: { transform: drift } },
    h('div', { class: 'idle-big', role: 'timer', 'aria-label': clockText(now) }, h('span', null, hh), h('i', null, ':'), h('span', null, mm)),
    h('div', { class: 'idle-widgets' },
      glass('idle-day', h('small', null, part({ weekday: 'long' })), h('strong', null, part({ day: 'numeric' })), h('span', null, part({ month: 'long' }))),
      out ? glass('idle-wx',
        h('div', { class: 'idle-wx-top' }, icon(out.icon || 'cloud', 28), h('strong', null, `${Math.round(out.temperature)}°`)),
        h('span', null, out.text || 'Dışarı'),
        inside != null ? h('small', null, icon('home', 14), `İçeri ${inside.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}°`) : null)
        : inside != null ? glass('idle-wx',
          h('div', { class: 'idle-wx-top' }, icon('home', 28), h('strong', null, `${Math.round(inside)}°`)), h('span', null, 'İçeride')) : null,
      timer ? glass('idle-tm', icon('clock', 26), h('strong', null, timeLeft(timer)), h('small', null, timer.label)) : null)),
    quickRow());
  idleEl.classList.toggle('has-quick', !!idleEl.querySelector('.idle-quick'));
}
// A theme without a moving background gets this one on the idle screen.
const IDLE_SKY = { sky: 'glow aurora stars mountains', vars: { '--m1': '#2dffb0', '--m2': '#7c5cff', '--m3': '#22d3ee', '--sky-op': '0.75' } };
let lentSky = false;
function idleSky(on) {
  const root = document.documentElement;
  root.classList.toggle('idle-on', on);
  if (on && !root.hasAttribute('data-sky')) {
    root.setAttribute('data-sky', IDLE_SKY.sky);
    root.setAttribute('data-sky-tone', 'dark');
    for (const [k, v] of Object.entries(IDLE_SKY.vars)) root.style.setProperty(k, v);
    lentSky = true;
  } else if (!on && lentSky) {
    root.removeAttribute('data-sky');
    root.removeAttribute('data-sky-tone');
    for (const k of Object.keys(IDLE_SKY.vars)) root.style.removeProperty(k);
    lentSky = false;
  }
}
function showIdle() {
  if (idleEl) return;
  idleSky(true);
  idleEl = h('div', { class: 'idle-screen', role: 'button', 'aria-label': 'Ekrana dönmek için dokunun' });
  idleEl.addEventListener('pointerdown', (e) => { if (e.target.closest('.idle-quick')) return; e.preventDefault(); hideIdle(); });
  document.body.append(idleEl);
  drawIdle();
  idleTimer = setInterval(drawIdle, 20000);
}
function hideIdle() {
  lastTouch = Date.now();
  clearInterval(idleTimer);
  if (idleEl) idleSky(false);
  idleEl?.remove();
  idleEl = null;
}
function checkIdle() {
  if (idleEl || !panelOn('idle') || !connected() || bigShown || document.hidden) return;
  if (Date.now() - lastTouch < IDLE_MS) return;
  if (/^#\/(chat|cameras)/.test(location.hash)) return; // talking to EvrAI, or watching a camera
  if (document.querySelector('.pe-overlay, .cam-player, .legal-overlay, .search-overlay')) return;
  showIdle();
}

// ---- 2: night look ----
function isNight() {
  const sun = store.get('sun.sun');
  if (sun) return sun.state === 'below_horizon';
  const hr = new Date().getHours();
  return hr >= 21 || hr < 7;
}
function checkNight() {
  const want = panelOn('night') && isNight();
  const root = document.documentElement;
  if (want === root.hasAttribute('data-night')) return;
  root.toggleAttribute('data-night', want);
  window.dispatchEvent(new CustomEvent('evra-prefs', { detail: loadSettings() })); // the theme follows
}

// ---- 5: timers (kept on this device, so a reload doesn't lose them) ----
const TIMERS_KEY = 'evra.timers';
let timers = (() => { try { return JSON.parse(localStorage.getItem(TIMERS_KEY) || '[]').filter((t) => t.end > Date.now() - 60000); } catch { return []; } })();
const timerSubs = new Set();
const saveTimers = () => { try { localStorage.setItem(TIMERS_KEY, JSON.stringify(timers)); } catch { /* not kept */ } timerSubs.forEach((fn) => fn()); };
export const timeLeft = (t) => { const s = Math.max(0, Math.ceil((t.end - Date.now()) / 1000)); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
function nextTimerText() { const t = [...timers].sort((a, b) => a.end - b.end)[0]; return t ? `${t.label} · ${timeLeft(t)}` : ''; }
function addTimer(min) { timers.push({ id: Date.now(), end: Date.now() + min * 60000, label: `${min} dakika` }); saveTimers(); }
function cancelTimer(id) { timers = timers.filter((t) => t.id !== id); saveTimers(); }
function checkTimers() {
  const done = timers.filter((t) => t.end <= Date.now());
  if (done.length) {
    timers = timers.filter((t) => t.end > Date.now());
    saveTimers();
    if (!bigShown?.el.classList.contains('danger')) {
      const shown = bigAlert({ tone: 'timer', title: 'Süre doldu', lines: done.map((t) => `${t.label} bitti.`), okText: 'Tamam', freq: 880 });
      setTimeout(() => { if (bigShown === shown) shown.close(); }, 2 * 60 * 1000); // stops ringing by itself after 2 minutes
    }
  }
  if (timers.length) timerSubs.forEach((fn) => fn());
}

// ---- sheets ----
function sheet(title, body) {
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const close = () => { overlay.remove(); document.removeEventListener('keydown', esc); overlay.dispatchEvent(new Event('closed')); };
  const overlay = h('div', { class: 'pe-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'pe-sheet pv-sheet panel-sheet' },
      h('header', { class: 'pe-head' }, h('h2', null, title), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Kapat', onclick: () => close() }, icon('close', 18))),
      h('div', { class: 'pv-body' }, body)));
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.addEventListener('keydown', esc);
  document.body.append(overlay);
  return { overlay, close };
}

// Real lights and relays the catalog knows; an unknown switch may run a fridge or the modem.
const isLight = (d, id) => id.startsWith('light.') || (id.startsWith('switch.') && ['light', 'relay'].includes(productForDevice(d)?.kind));

// 4: what's still on or open
function leaveItems() {
  const out = [];
  for (const d of userDevices()) for (const e of deviceEntities(d.id)) {
    const id = e.entity_id, s = store.get(id);
    if (e.entity_category || !s) continue;
    const dom = id.split('.')[0], dc = s.attributes?.device_class;
    const room = areaName(e.area_id || d.area_id);
    const name = `${s.attributes?.friendly_name || deviceName(d)}${room ? ` · ${room}` : ''}`;
    const knownLight = isLight(d, id);
    if (knownLight && s.state === 'on') out.push({ id, name, kind: 'light', pick: true });
    else if (dom === 'switch' && s.state === 'on') out.push({ id, name, kind: 'plug', pick: false });
    else if (dom === 'media_player' && ['on', 'playing', 'paused', 'idle'].includes(s.state)) out.push({ id, name, kind: 'tv', pick: true });
    else if (dom === 'climate' && !['off', 'unavailable', 'unknown'].includes(s.state)) out.push({ id, name, kind: 'climate', pick: false });
    else if (dom === 'lock' && s.state === 'unlocked') out.push({ id, name, kind: 'lock', pick: true });
    else if (dom === 'binary_sensor' && OPENING.includes(dc) && s.state === 'on') out.push({ id, name, kind: 'open' });
  }
  return out;
}
const KIND = { light: ['bulb', 'Işık'], plug: ['plug', 'Priz / röle'], tv: ['tv', 'TV / medya'], climate: ['air', 'Klima / ısıtma'], lock: ['lock', 'Kilit (kilitlenir)'], open: ['window', 'Açık (elle kapatın)'] };

function openLeave() {
  const items = leaveItems();
  const boxes = [];
  const rows = items.map((it) => {
    const [ic, what] = KIND[it.kind];
    if (it.kind === 'open') return h('div', { class: 'leave-row open' }, icon(ic, 20), h('span', null, h('strong', null, it.name), h('small', null, what)));
    const cb = h('input', { type: 'checkbox' });
    cb.checked = it.pick;
    boxes.push([cb, it]);
    return h('label', { class: 'leave-row' }, cb, icon(ic, 20), h('span', null, h('strong', null, it.name), h('small', null, what)));
  });
  const go = h('button', { class: 'btn primary', type: 'button' }, 'Seçilenleri kapat');
  const s = sheet('Evden çıkıyorum', [
    items.length ? h('p', { class: 'muted small' }, 'Prizler ve klima işaretsiz gelir (buzdolabı, modem ya da ısıtma kapanmasın). İstediklerinizi işaretleyin.') : h('p', null, 'Her şey kapalı, kapılar ve pencereler kapalı. İyi yolculuklar!'),
    h('div', { class: 'leave-list' }, rows),
    boxes.length ? h('div', { class: 'btn-row' }, go) : null,
  ]);
  go.addEventListener('click', async () => {
    const picked = boxes.filter(([cb]) => cb.checked).map(([, it]) => it);
    const off = picked.filter((it) => it.kind !== 'lock').map((it) => it.id);
    const locks = picked.filter((it) => it.kind === 'lock').map((it) => it.id);
    go.disabled = true;
    try {
      if (off.length) await store.call('homeassistant', 'turn_off', { entity_id: off });
      if (locks.length) await store.call('lock', 'lock', { entity_id: locks });
      toast(picked.length ? 'Kapatıldı. İyi yolculuklar!' : 'İyi yolculuklar!');
      s.close();
    } catch { go.disabled = false; /* toast shown */ }
  });
}

function openTimers() {
  const list = h('div', { class: 'timer-list' });
  const draw = () => list.replaceChildren(...timers.map((t) => h('div', { class: 'timer-row' },
    h('strong', null, timeLeft(t)), h('span', null, t.label),
    h('button', { class: 'btn ghost small', type: 'button', onclick: () => cancelTimer(t.id) }, 'İptal'))));
  const custom = h('input', { class: 'input', type: 'number', min: '1', max: '600', inputmode: 'numeric', placeholder: 'Dakika', 'aria-label': 'Dakika' });
  const addCustom = () => { const m = Math.round(Number(custom.value)); if (m >= 1 && m <= 600) { addTimer(m); custom.value = ''; } else toast('1 ile 600 dakika arasında bir süre yazın', 'error'); };
  custom.addEventListener('keydown', (e) => { if (e.key === 'Enter') addCustom(); });
  const s = sheet('Mutfak sayacı', [
    h('div', { class: 'timer-presets' }, [1, 3, 5, 10, 15, 20, 30, 45, 60].map((m) => h('button', { class: 'btn', type: 'button', onclick: () => addTimer(m) }, `${m} dk`))),
    h('div', { class: 'timer-custom' }, custom, h('button', { class: 'btn', type: 'button', onclick: addCustom }, 'Başlat')),
    list,
  ]);
  timerSubs.add(draw);
  draw();
  s.overlay.addEventListener('closed', () => timerSubs.delete(draw));
}

// 6: the shopping list
export function shopEntity() {
  if (store.get('todo.shopping_list')) return 'todo.shopping_list';
  return [...store.states.keys()].find((id) => id.startsWith('todo.')) || null;
}
function openShop() {
  const ent = shopEntity();
  const list = h('div', { class: 'shop-list' }, h('p', { class: 'muted' }, 'Yükleniyor…'));
  let items = [];
  const load = async () => {
    try { items = await store.backend.todoItems(ent); } catch (e) { list.replaceChildren(h('p', { class: 'muted' }, `Liste okunamadı: ${e.message}`)); return; }
    draw();
  };
  const draw = () => {
    const open = items.filter((i) => i.status !== 'completed');
    const done = items.filter((i) => i.status === 'completed');
    list.replaceChildren(
      open.length ? null : h('p', { class: 'muted' }, 'Liste boş.'),
      ...open.map((i) => h('button', { class: 'shop-row', type: 'button', onclick: () => store.call('todo', 'update_item', ent, { item: i.uid, status: 'completed' }).then(load) }, h('span', { class: 'shop-box' }), i.summary)),
      done.length ? h('div', { class: 'shop-done' },
        h('div', { class: 'section-row' }, h('small', { class: 'muted' }, `Alınanlar (${done.length})`),
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => store.call('todo', 'remove_completed_items', ent).then(load) }, 'Temizle')),
        done.map((i) => h('button', { class: 'shop-row done', type: 'button', onclick: () => store.call('todo', 'update_item', ent, { item: i.uid, status: 'needs_action' }).then(load) }, h('span', { class: 'shop-box' }, icon('check', 14)), i.summary))) : null);
  };
  const input = h('input', { class: 'input', type: 'text', maxlength: '120', placeholder: 'Ne alınacak? (ör. süt)', 'aria-label': 'Eklenecek' });
  const add = async () => {
    const item = input.value.trim();
    if (!item) return;
    input.value = '';
    try { await store.call('todo', 'add_item', ent, { item }); } catch { input.value = item; return; }
    load();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  const s = sheet('Alışveriş listesi', [h('div', { class: 'timer-custom' }, input, h('button', { class: 'btn primary', type: 'button', onclick: add }, 'Ekle')), list]);
  const stop = store.watch([ent], load); // changed on the phone: the count (its state) changes too
  s.overlay.addEventListener('closed', stop);
  load();
}

function roomLights() {
  const by = new Map();
  for (const d of userDevices()) for (const e of deviceEntities(d.id)) {
    const area = e.area_id || d.area_id;
    if (!area || e.entity_category || !isLight(d, e.entity_id)) continue;
    if (!by.has(area)) by.set(area, []);
    by.get(area).push(e.entity_id);
  }
  return [...store.areas.values()].filter((a) => by.has(a.area_id)).sort((a, b) => a.name.localeCompare(b.name, 'tr')).map((a) => ({ a, ids: by.get(a.area_id) }));
}

// ---- idle quick buttons: all lights off, a room's lights, a scene ----
const QUICK_MAX = 4;
const toggleLights = (ids) => store.call('homeassistant', ids.some((id) => store.get(id)?.state === 'on') ? 'turn_off' : 'turn_on', { entity_id: ids });
export function quickChoices() {
  const rooms = roomLights();
  const all = rooms.flatMap((r) => r.ids);
  return [
    ...(all.length ? [{ id: 'alloff', icon: 'power', name: 'Tüm ışıkları kapat', run: () => store.call('homeassistant', 'turn_off', { entity_id: all }) }] : []),
    ...rooms.map(({ a, ids }) => ({ id: `room:${a.area_id}`, icon: 'bulb', name: `${a.name} ışıkları`, ids, run: () => toggleLights(ids) })),
    ...SCENES.map((s) => ({ id: `scene:${s.id}`, icon: s.icon || 'sparkle', name: s.name, run: () => runScene(s, 'all') })),
  ];
}
/** The chosen ones (until something is chosen: the first four). */
export function quickPicked() {
  const all = quickChoices();
  const want = loadSettings().panel?.quick;
  return Array.isArray(want) ? want.map((id) => all.find((c) => c.id === id)).filter(Boolean) : all.slice(0, QUICK_MAX);
}
/** Settings: tap to add or take out (at most four). */
export function quickPicker() {
  const wrap = h('div', { class: 'quick-pick', role: 'group', 'aria-label': 'Bekleme ekranı hızlı işlemleri' });
  const draw = () => {
    const picked = quickPicked().map((q) => q.id);
    const choices = quickChoices();
    wrap.replaceChildren(...(choices.length ? choices.map((q) => {
      const on = picked.includes(q.id);
      return h('button', { class: `chip${on ? ' accent' : ''}`, type: 'button', 'aria-pressed': String(on), disabled: !on && picked.length >= QUICK_MAX,
        onclick: () => { setPanel('quick', on ? picked.filter((x) => x !== q.id) : [...picked, q.id]); draw(); } }, icon(q.icon, 14), q.name);
    }) : [h('span', { class: 'muted small' }, 'Ev bağlanınca odalar ve sahneler burada görünür.')]));
  };
  draw();
  return wrap;
}
function quickRow() {
  const picks = quickPicked();
  if (!picks.length) return null;
  return h('div', { class: 'idle-quick' }, picks.map((q) => {
    const b = h('button', { class: `idle-q${q.ids?.some((id) => store.get(id)?.state === 'on') ? ' on' : ''}`, type: 'button' }, icon(q.icon, 26), h('span', null, q.name));
    b.addEventListener('click', async () => {
      b.classList.add('sending');
      try { await q.run(); b.classList.add('done'); } catch { /* toast shown */ }
      setTimeout(drawIdle, 900);
    });
    return b;
  }));
}

// ---- panel Home: a grid of square tiles (clock, climate, weather, rooms, remotes, scenes, panel tools) ----
const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs) => { const el = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };
function analogClock() {
  const face = svg('svg', { viewBox: '0 0 100 100', class: 'pt-clock-face', 'aria-hidden': 'true' });
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6, big = i % 3 === 0;
    face.append(svg('line', { x1: 50 + Math.sin(a) * (big ? 37 : 40), y1: 50 - Math.cos(a) * (big ? 37 : 40), x2: 50 + Math.sin(a) * 44, y2: 50 - Math.cos(a) * 44, class: big ? 'tick big' : 'tick' }));
  }
  const hour = svg('line', { x1: 50, y1: 50, x2: 50, y2: 27, class: 'hand hour' });
  const min = svg('line', { x1: 50, y1: 50, x2: 50, y2: 15, class: 'hand min' });
  face.append(hour, min, svg('circle', { cx: 50, cy: 50, r: 3.2, class: 'hub' }));
  const date = h('small');
  const paint = () => {
    const [hh, mm] = clockText().split(':').map(Number);
    min.setAttribute('transform', `rotate(${mm * 6} 50 50)`);
    hour.setAttribute('transform', `rotate(${(hh % 12) * 30 + mm / 2} 50 50)`);
    date.textContent = new Date().toLocaleDateString('tr-TR', { weekday: 'short', day: 'numeric', month: 'short', ...zoneOpt() });
  };
  paint();
  return { el: h('div', { class: 'pt pt-clock', role: 'img', 'aria-label': 'Saat' }, face, date), paint };
}

/** The first thermostat (or radiator valve) of the home, else the rooms' average temperature. */
function climateTile() {
  const id = userDevices().flatMap((d) => deviceEntities(d.id)).map((e) => e.entity_id).find((e) => e.startsWith('climate.') && store.get(e)?.state !== 'unavailable');
  const big = h('strong', { class: 'pt-big' });
  const sub = h('small');
  const target = h('span', { class: 'pt-target' });
  const step = (d) => h('button', { class: 'pt-step', type: 'button', 'aria-label': d > 0 ? 'Hedefi artır' : 'Hedefi azalt', onclick: (e) => {
    e.stopPropagation();
    const t = Number(store.get(id)?.attributes?.temperature);
    if (Number.isFinite(t)) store.call('climate', 'set_temperature', id, { temperature: Math.round((t + d) * 2) / 2 }).catch(() => {});
  } }, icon(d > 0 ? 'up' : 'down', 22));
  const el = h('div', { class: 'pt pt-wide pt-climate' },
    h('div', { class: 'pt-row pt-head' }, h('span', { class: 'pt-text' }, h('b', null, 'İç sıcaklık'), sub), id ? h('span', { class: 'pt-steps' }, step(-0.5), step(0.5)) : null),
    h('div', { class: 'pt-row' }, big, target));
  const paint = () => {
    const a = id && store.get(id)?.attributes;
    const now = Number.isFinite(Number(a?.current_temperature)) ? Number(a.current_temperature) : insideTemp();
    big.textContent = now == null ? '–' : `${Math.round(now)}°`;
    sub.textContent = id ? `${deviceName(store.devices.get(store.entities.get(id)?.device_id)) || 'Termostat'}` : 'Odaların ortalaması';
    target.textContent = a?.temperature != null ? `Hedef ${a.temperature}°` : '';
  };
  return { el, paint, ids: id ? [id] : [] };
}

function weatherTile() {
  const el = h('div', { class: 'pt pt-weather' });
  const paint = () => {
    const w = outsideNow();
    el.replaceChildren(h('span', { class: 'pt-ico' }, icon(w?.icon || 'cloud', 20)), h('strong', { class: 'pt-mid' }, w ? `${Math.round(w.temperature)}°` : '–'), h('span', { class: 'pt-text' }, h('b', null, 'Dışarı'), h('small', null, w?.text || '')));
  };
  return { el, paint };
}

/** A tile that switches something; on = tinted. */
function toggleTile({ ic, title, ids, isOn, run, subOn, subOff, warm = false }) {
  const sub = h('small');
  const el = h('button', { class: `pt pt-tap${warm ? ' warm' : ''}`, type: 'button' }, h('span', { class: 'pt-ico' }, icon(ic, 20)), h('span', { class: 'pt-text' }, h('b', null, title), sub));
  let on = false;
  const paint = () => {
    on = isOn();
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', String(on));
    sub.textContent = on ? subOn() : subOff;
  };
  el.addEventListener('click', () => run(on).catch(() => { /* toast shown */ }));
  return { el, paint, ids };
}

/** A tile that does something once (a scene, a panel tool, a link). */
function actionTile(ic, title, subText, onclick, href) {
  const sub = h('small', null, subText);
  const kids = [h('span', { class: 'pt-ico' }, icon(ic, 20)), h('span', { class: 'pt-text' }, h('b', null, title), sub)];
  const el = href ? h('a', { class: 'pt pt-tap', href }, kids) : h('button', { class: 'pt pt-tap', type: 'button' }, kids);
  if (onclick) el.addEventListener('click', async () => {
    el.classList.add('busy');
    try { await onclick(); el.classList.add('done'); setTimeout(() => el.classList.remove('done'), 900); } catch { /* toast shown */ }
    el.classList.remove('busy');
  });
  return { el, sub };
}

/** Panel Home: everything that matters as big square tiles; details stay in Cihazlar. */
export function panelTiles(cleanup) {
  const grid = h('div', { class: 'panel-tiles' });
  let stop = () => {};
  const clock = analogClock();
  const weather = weatherTile();
  const tick = setInterval(() => { clock.paint(); weather.paint(); }, 20000);
  cleanup.push(() => clearInterval(tick), onWeather(() => weather.paint()));
  const build = () => {
    stop();
    const climate = climateTile();
    const live = [climate];
    for (const { a, ids } of roomLights()) {
      live.push(toggleTile({ ic: 'bulb', warm: true, title: a.name, ids, isOn: () => ids.some((id) => store.get(id)?.state === 'on'),
        run: (on) => store.call('homeassistant', on ? 'turn_off' : 'turn_on', { entity_id: ids }),
        subOn: () => `${ids.filter((id) => store.get(id)?.state === 'on').length} ışık açık`, subOff: 'Kapalı' }));
    }
    for (const { entity, name } of remotePowerSwitches()) {
      if (!store.get(entity)) continue;
      live.push(toggleTile({ ic: 'tv', title: name, ids: [entity], isOn: () => store.get(entity)?.state === 'on',
        run: (on) => store.call('switch', on ? 'turn_off' : 'turn_on', entity), subOn: () => 'Açık', subOff: 'Kapalı' }));
    }
    const scenes = quickPicked().filter((q) => q.id.startsWith('scene:')).map((q) => actionTile(q.icon, q.name, 'Sahne', q.run));
    const shop = panelOn('shop') && shopEntity() && typeof store.backend?.todoItems === 'function';
    const timer = panelOn('timer') ? actionTile('clock', 'Sayaç', nextTimerText() || 'Süre kur', openTimers) : null;
    const tools = [
      panelOn('leave') ? actionTile('door', 'Evden çıkıyorum', 'Açık kalanlar', openLeave) : null,
      timer,
      shop ? actionTile('check', 'Alışveriş', `${store.get(shopEntity())?.state ?? 0} ürün`, openShop) : null,
      actionTile('devices', 'Tüm cihazlar', 'Ayrıntılar', null, '#/devices'),
    ].filter(Boolean);
    grid.replaceChildren(climate.el, clock.el, weather.el, ...live.slice(1).map((t) => t.el), ...scenes.map((t) => t.el), ...tools.map((t) => t.el));
    weather.paint();
    const drawTimer = () => { if (timer) timer.sub.textContent = nextTimerText() || 'Süre kur'; };
    timerSubs.add(drawTimer);
    const offs = live.map((t) => (t.ids.length ? store.watch(t.ids, t.paint) : (t.paint(), () => {})));
    stop = () => { offs.forEach((off) => off()); timerSubs.delete(drawTimer); };
  };
  cleanup.push(store.onRegistry(build), () => stop());
  return grid;
}

let started = false;
export function initPanel() {
  if (started) return;
  started = true;
  for (const ev of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(ev, () => { lastTouch = Date.now(); }, { passive: true, capture: true });
  document.addEventListener('pointerdown', unlockAudio, { passive: true });
  window.addEventListener('hashchange', hideIdle);
  window.addEventListener('evrai-wake', hideIdle);
  setInterval(() => { if (connected()) checkAlarm(); checkTimers(); }, 1000);
  setInterval(checkIdle, 5000);
  setInterval(checkNight, 60000);
  window.addEventListener('evra-prefs', () => { checkNight(); checkAlarm(); if (!panelOn('idle')) hideIdle(); });
  store.onStatus((s) => {
    if (s.state !== 'connected') return;
    checkNight();
    store.backend?.haConfig?.().then((c) => setHomeZone(c?.time_zone)).catch(() => { /* the device's own zone stays */ });
  });
}
