// Kameralar: the home's cameras, run fully from Evra (Tapo C210 and any other camera Home Assistant knows):
//   - live view (one camera streams at a time, to spare the Pi), full screen, photo;
//   - turning the camera (pan/tilt buttons and saved positions);
//   - the camera's own settings (privacy, motion/person detection, night vision, status light, alarm…),
//     found by what its entities are called, so it works with Home Assistant's TP-Link integration and
//     with the "Tapo: Cameras Control" integration alike;
//   - recording on the Pi's SSD: a motion clip (camera.record from an automation Evra makes), photos,
//     clips kept for a chosen number of days (old ones deleted by startCameraHousekeeping);
//   - the saved clips and photos to watch, download and delete (and Frigate's, if it's installed).
// Files live in /media/evra-kamera/<camera>/ on the Pi, shown through Home Assistant's media sources.

import { store, deviceName, entityArea, areaName } from '../store.js';
import { h, toast, relTime, isAvailable } from '../util.js';
import { icon } from '../icons.js';
import { card, toggle } from '../components.js';
import { loadData, saveData, cachedData } from '../appdata.js';
import { camNotifyOn, setCamNotify, detections, trackingSwitch, AWAY_TEMPLATE, HOME_TEMPLATE, presenceNow, upgradePresence } from '../camera-notify.js';
import { motionConnect, hiddenCamerasCard, nightConnect } from './camera-notify-ui.js';
import { controlRow as settingRow, setting } from '../device-settings.js';

const KEY = 'cameras';
const DIR = '/media/evra-kamera';
const MEDIA = 'media-source://media_source/local/evra-kamera';
const STAMP = "{{ now().strftime('%Y-%m-%d_%H-%M-%S') }}";
const DEFAULTS = { clipSecs: 30, retainDays: 14 };
const settings = () => ({ ...DEFAULTS, ...(cachedData(KEY) || {}) });

const live = () => store.backend?.mode === 'live';
// A switch can be used unless it's unavailable; "unknown" means Home Assistant can't read it back
// (ONVIF's switches only send), not that it doesn't work.
const canSwitch = (s) => !!s && s.state !== 'unavailable';
const domainOf = (id) => id.split('.')[0];
const textOf = (id) => {
  const e = store.entities.get(id);
  const s = store.get(id);
  return `${id} ${e?.original_name || ''} ${e?.translation_key || ''} ${s?.attributes?.friendly_name || ''}`.toLowerCase().replace(/[\s-]+/g, '_');
};

// ---- which cameras, and what each one can do ----------------------------------------------------

// One entry per camera device. Some integrations give a camera two streams (HD and SD): the small
// one is watched (less work for the Pi), the big one recorded.
// Devices that are the same camera seen by another integration: ONVIF (added for the motion events
// TP-Link doesn't pass on) shares the camera's network (MAC) address, or was linked when Evra added it.
// MAC addresses compared without separators or case (integrations write them differently).
const macsOf = (d) => (d?.connections || []).filter((c) => c[0] === 'mac').map((c) => String(c[1]).toLowerCase().replace(/[^0-9a-f]/g, '')).filter(Boolean);
function twinDevices(device, slug) {
  if (!device) return [];
  const macs = macsOf(device);
  const all = cachedData('camLinks') || {};
  const links = [all[slug], all[`${slug}:tapo`]].filter(Boolean);
  return [...store.devices.values()].filter((d) => d.id !== device.id
    && (macsOf(d).some((m) => macs.includes(m)) || (d.config_entries || []).some((id) => links.includes(id))));
}
// The camera's own picture comes from its main integration; an ONVIF copy of it is left out
// (otherwise the same camera would show twice, and its recordings folder could change).
const RANK = { onvif: 2, tapo_control: 1 };
const rankOf = (e) => RANK[e?.platform] || 0;
function extraCopy(entityId) {
  const e = store.entities.get(entityId);
  if (!rankOf(e)) return false;
  const dev = store.devices.get(e.device_id);
  const near = new Set([e.device_id, ...[...store.devices.values()].filter((d) => macsOf(d).some((m) => macsOf(dev).includes(m))).map((d) => d.id)]);
  const linked = Object.values(cachedData('camLinks') || {}).includes(e.config_entry_id);
  return store.all('camera').some((st) => {
    const o = store.entities.get(st.entity_id);
    return o && o.entity_id !== entityId && !o.disabled_by && rankOf(o) < rankOf(e) && (near.has(o.device_id) || linked);
  });
}

// Cameras taken out of Evra's lists (appdata 'camHidden': [slug, …]): an extra copy of a camera,
// or one the household doesn't want to see. Home Assistant keeps them.
export const isCamHidden = (cam) => (cachedData('camHidden') || []).includes(cam.slug);
export async function setCamHidden(cam, on) {
  const now = new Set(cachedData('camHidden') || []);
  if (on) now.add(cam.slug); else now.delete(cam.slug);
  await saveData('camHidden', [...now]);
}
/** The cameras shown in Evra (cameraList without the hidden ones). */
export const visibleCameras = () => cameraList().filter((c) => !isCamHidden(c));

export function cameraList() {
  const byDevice = new Map();
  for (const s of store.all('camera')) {
    const e = store.entities.get(s.entity_id);
    if (e?.disabled_by || e?.hidden_by) continue;
    if (extraCopy(s.entity_id)) continue;
    const key = e?.device_id || s.entity_id;
    if (!byDevice.has(key)) byDevice.set(key, []);
    byDevice.get(key).push(s.entity_id);
  }
  return [...byDevice.entries()].map(([key, ids]) => {
    const device = store.devices.get(key) || null;
    const pref = (re) => ids.find((i) => re.test(textOf(i))) || ids[0];
    const view = pref(/(^|_)(sd|sub|low|minor)(_|$)/);
    const record = pref(/(^|_)(hd|main|high)(_|$)/);
    // The recordings folder: from the camera's first entity in name order, so it stays the same.
    const slug = [...ids].sort()[0].split('.')[1];
    const devIds = device ? new Set([device.id, ...twinDevices(device, slug).map((d) => d.id)]) : new Set();
    const mineAll = device ? [...store.entities.values()].filter((e) => devIds.has(e.device_id) && !ids.includes(e.entity_id) && !e.entity_id.startsWith('camera.')) : [];
    const others = mineAll.filter((e) => !e.disabled_by && !(e.platform === 'onvif' && /_(wiper|autofocus)$/.test(String(e.unique_id || e.entity_id)))).map((e) => e.entity_id);
    // Settings Home Assistant keeps switched off until asked (they can be switched on from Evra).
    const disabled = mineAll.filter((e) => e.disabled_by === 'integration').map((e) => e.entity_id);
    const name = device ? deviceName(device) : store.get(view)?.attributes?.friendly_name || view;
    const area = areaName(entityArea(view));
    // The same camera's ONVIF picture (its main stream), hidden in the lists but used for smooth
    // recordings (see smoothRecording).
    const link = (cachedData('camLinks') || {})[slug];
    const onvifCams = [...store.entities.values()].filter((e) => e.platform === 'onvif' && e.entity_id.startsWith('camera.') && !e.disabled_by
      && (devIds.has(e.device_id) || (link && e.config_entry_id === link)));
    const onvif = onvifCams.find((e) => !/(^|_)(minor|sub|sd|low)(_|$)/.test(textOf(e.entity_id))) || onvifCams[0] || null;
    return { key, slug, device, ids, view, record, others, disabled, name, area, onvifCam: onvif?.entity_id || null, onvifEntry: onvif?.config_entry_id || null, ...parts(others) };
  }).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

const DIRS = {
  up: /tilt_?up|move_?up|(^|_)up$/,
  down: /tilt_?down|move_?down|(^|_)down$/,
  left: /pan_?left|move_?left|(^|_)left$/,
  right: /pan_?right|move_?right|(^|_)right$/,
};
function parts(ids) {
  const ptz = {};
  for (const id of ids.filter((i) => domainOf(i) === 'button' && !/volume/.test(i))) {
    const t = textOf(id);
    for (const [dir, re] of Object.entries(DIRS)) if (!ptz[dir] && re.test(t)) ptz[dir] = id;
  }
  const preset = ids.find((i) => domainOf(i) === 'select' && /preset/.test(textOf(i))) || null;
  const privacy = ids.find((i) => domainOf(i) === 'switch' && /privacy/.test(textOf(i))) || null;
  const motion = ids.filter((i) => domainOf(i) === 'binary_sensor' && (/motion|person|occupancy/.test(textOf(i)) || ['motion', 'occupancy'].includes(store.get(i)?.attributes?.device_class)));
  // The camera's main switch (TP-Link's "state": on = the camera works, off = lens closed). It has no
  // name of its own in Home Assistant, so it shows as the device's name.
  const power = ids.find((i) => domainOf(i) === 'switch' && (store.entities.get(i)?.translation_key === 'state' || (!store.entities.get(i)?.original_name && !/privacy/.test(textOf(i))))) || null;
  return { ptz, preset, privacy, motion, power };
}

// Turkish names for the controls Tapo cameras have; anything else keeps its own name.
const LABELS = [
  [/privacy/, 'Gizlilik modu (görüntü ve kayıt durur)'],
  [/signal|rssi|wifi/, 'Wi-Fi sinyali'],
  [/person/, 'İnsan algılama'],
  [/pet/, 'Evcil hayvan algılama'],
  [/vehicle/, 'Araç algılama'],
  [/baby|cry/, 'Bebek ağlaması algılama'],
  [/tamper/, 'Kurcalama algılama'],
  [/line_?cross/, 'Çizgi geçme algılama'],
  [/intrusion/, 'Alan ihlali algılama'],
  [/glass/, 'Cam kırılması algılama'],
  [/sensitivity/, 'Algılama hassasiyeti'],
  [/motion/, 'Hareket algılama'],
  [/auto_?track|tracking/, 'Hareketi takip et (kendisi döner)'],
  [/ir_?lamp/, 'Gece görüşü (kızılötesi, siyah-beyaz)'],
  [/night|infrared/, 'Gece görüşü'],
  [/flip|rotat/, 'Görüntüyü ters çevir (tavana takılıysa)'],
  [/lens|distortion/, 'Lens düzeltme'],
  [/(^|_)led(_|$)|indicator|status_light/, 'Durum ışığı'],
  [/notif/, 'Tapo uygulaması bildirimleri'],
  [/microphone|(^|_)mic(_|$)/, 'Mikrofon'],
  [/speaker|volume/, 'Hoparlör sesi'],
  [/siren|alarm/, 'Alarm (siren)'],
  [/format/, 'Hafıza kartını sil (biçimlendir)'],
  [/record|sd_card|storage|hdd/, 'Hafıza kartına kayıt'],
  [/pan_?step|pan.*degree/, 'Sağa/sola dönme adımı'],
  [/tilt_?step|tilt.*degree/, 'Yukarı/aşağı dönme adımı'],
  [/calibrat/, 'Döndürmeyi ayarla (kalibre et)'],
  [/reboot|restart/, 'Kamerayı yeniden başlat'],
];
const OPTIONS = { auto: 'Otomatik', on: 'Açık', off: 'Kapalı', low: 'Düşük', medium: 'Orta', normal: 'Normal', high: 'Yüksek', day: 'Gündüz', night: 'Gece' };
function labelFor(id, cam) {
  const t = textOf(id);
  const hit = LABELS.find(([re]) => re.test(t));
  if (hit) return hit[1];
  const name = store.get(id)?.attributes?.friendly_name || store.entities.get(id)?.original_name || id;
  return name.startsWith(cam.name) ? name.slice(cam.name.length).trim() || name : name;
}

// ---- the screen -------------------------------------------------------------------------------------

export function renderCameras(main, cleanup, { params }) {
  const wrap = h('div', { class: 'cam-view' });
  main.append(wrap);
  let picked = params?.[0] || null;
  if (!picked) { try { picked = localStorage.getItem('evra.camPicked'); } catch { /* none */ } }
  let drawn = '';

  const draw = () => {
    const cams = visibleCameras();
    const sig = cams.map((c) => `${c.key}:${c.ids.join()}:${c.others.length}`).join('|') + `|${picked}|${(cachedData('camHidden') || []).join()}`;
    if (sig === drawn) return;
    drawn = sig;
    for (const fn of inner.splice(0)) { try { fn(); } catch { /* ignore */ } }
    const hiddenCard = hiddenCamerasCard(() => { drawn = ''; draw(); });
    if (!cams.length) { wrap.replaceChildren(...[emptyCard(), hiddenCard].filter(Boolean)); return; }
    const cam = cams.find((c) => c.ids.includes(picked) || c.key === picked) || cams[0];
    const pick = (c) => {
      picked = c.view;
      try { localStorage.setItem('evra.camPicked', c.view); } catch { /* not kept */ }
      history.replaceState(null, '', `#/cameras/${c.view}`);
      draw();
    };
    const strip = cams.length > 1 ? camStrip(cams, cam, pick, inner) : null;
    wrap.replaceChildren(...[strip, liveCard(cam, inner), controlsCard(cam, inner, () => { drawn = ''; draw(); }), recordCard(cam, inner), clipsCard(cam, inner), hiddenCard].filter(Boolean));
  };
  const inner = [];
  cleanup.push(() => { for (const fn of inner.splice(0)) { try { fn(); } catch { /* ignore */ } } });
  cleanup.push(store.onRegistry(draw));
  // Drawn as soon as the states arrive (opening the app straight on Kameralar), not at the next tick.
  cleanup.push(store.onStates(draw));
  // A camera that appears after connecting (states come after the registry).
  const t = setInterval(draw, 3000);
  cleanup.push(() => clearInterval(t));
  loadData(KEY).catch(() => {});
  // Automations from older versions: "nobody home" written again with the better test (once,
  // after Home Assistant's automations have arrived).
  const up = setTimeout(() => { if (store.all('automation').length) upgradePresence(cameraList(), rewriteAway).catch(() => {}); }, 8000);
  cleanup.push(() => clearTimeout(up));
}

// The other cameras as small pictures: a still every minute, only while they're on the screen and
// the app is in front (each still asks the camera for a picture, so the Pi does little). The chosen
// camera is the only one streaming. A red dot when a camera sees motion.
function camStrip(cams, cam, pick, cleanup) {
  const tiles = cams.map((c, i) => {
    const pic = h('img', { alt: '', decoding: 'async' });
    const kept = lastFrame(c);
    if (kept) pic.src = kept;
    const dot = h('span', { class: 'cam-thumb-dot', hidden: true });
    const off = h('span', { class: 'cam-thumb-off', hidden: true });
    const b = h('button', { type: 'button', class: `cam-thumb${c === cam ? ' active' : ''}`, 'aria-pressed': String(c === cam), title: `${c.name}${c.area ? ` · ${c.area}` : ''} (${i + 1})` },
      h('span', { class: 'cam-thumb-pic' }, pic, off, dot, c === cam ? h('span', { class: 'cam-thumb-live' }, 'CANLI') : null),
      h('span', { class: 'cam-thumb-name' }, c.area || c.name));
    if (c !== cam) b.addEventListener('click', () => pick(c));
    let seen = false;
    const refresh = () => {
      if (!seen || document.hidden || !live()) return;
      const s = store.get(c.view);
      // Not while that camera records: one more connection to it can break the recording.
      if ([c.view, c.record, c.onvifCam].some((id) => id && store.get(id)?.state === 'recording') && pic.getAttribute('src')) return;
      const privacy = c.privacy && store.get(c.privacy)?.state === 'on';
      off.hidden = isAvailable(s) && !privacy;
      off.textContent = privacy ? 'Gizlilik' : 'Ulaşılamıyor';
      const tok = s?.attributes?.access_token;
      if (tok && off.hidden) pic.src = `${store.backend.hassUrl}/api/camera_proxy/${c.view}?token=${tok}&t=${Date.now()}`;
    };
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen && !pic.getAttribute('src')) setTimeout(refresh, 4000); });
      io.observe(b);
      cleanup.push(() => io.disconnect());
    } else seen = true;
    const t = setInterval(refresh, 60000);
    cleanup.push(() => clearInterval(t));
    if (c.motion.length) cleanup.push(store.watch(c.motion, (...ss) => { dot.hidden = !ss.some((x) => x?.state === 'on'); }));
    // After the live picture has started (asking the cameras for stills at the same time slows it
    // down), one after another; with a kept picture there's no hurry at all.
    const first = setTimeout(refresh, (kept ? 15000 : 4000) + i * 1500);
    cleanup.push(() => clearTimeout(first));
    return b;
  });
  // Number keys 1–9 switch cameras (wall panels with a keyboard, computers).
  const onKey = (e) => {
    if (e.target.closest?.('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
    const n = Number(e.key);
    if (n >= 1 && n <= cams.length && cams[n - 1] !== cam) pick(cams[n - 1]);
  };
  document.addEventListener('keydown', onKey);
  cleanup.push(() => document.removeEventListener('keydown', onKey));
  return h('div', { class: 'cam-strip', role: 'toolbar', 'aria-label': 'Kameralar' }, tiles);
}

function emptyCard() {
  return card({ title: 'Henüz kamera yok', iconName: 'camera' },
    h('p', { class: 'muted' }, 'Kamera Home Assistant’a eklenince burada canlı görüntüsü, döndürme düğmeleri, tüm ayarları ve Ana Sistem’e kaydedilen kayıtlarıyla görünür.'),
    h('ol', { class: 'cam-steps' },
      h('li', null, 'Kamerayı Tapo uygulamasıyla kurun ve ev Wi-Fi’ına bağlayın.'),
      h('li', null, 'Tapo uygulaması → kamera → ⚙ → Gelişmiş Ayarlar → Kamera Hesabı: bir kullanıcı adı ve şifre oluşturun (canlı görüntü ve kayıt için gerekir).'),
      h('li', null, 'Home Assistant kamerayı kendisi bulur (Ayarlar → Cihazlar ve Hizmetler → “Bulunan”: TP-Link). Ekle’ye basın; önce TP-Link hesabınızın e-postası ve şifresi, sonra Kamera Hesabı’nın kullanıcı adı ve şifresi istenir.'),
      h('li', null, 'Kameraya bir oda seçin. Birkaç saniye içinde burada görünür.')),
    h('a', { class: 'btn small', href: '#/devices/add' }, icon('plus', 16), 'Cihaz ekle'));
}

// ---- live view ----------------------------------------------------------------------------------------

// What a camera can stream and how to connect (asked together, kept 10 minutes): over the tunnel each
// question is a round trip, and they don't change while the page is open.
const rtcCache = new Map();
function rtcInfo(id) {
  const hit = rtcCache.get(id);
  if (hit && Date.now() - hit.at < 600e3) return hit.p;
  const b = store.backend;
  const p = Promise.all([b.cameraCapabilities(id).catch(() => null), b.webrtcConfig(id).catch(() => null)])
    .then(([caps, cfg]) => { if (!caps) rtcCache.delete(id); return { caps, cfg }; });
  rtcCache.set(id, { at: Date.now(), p });
  return p;
}

// The last picture seen of each camera, kept on this device (a small JPEG made from the video on the
// screen; the Pi does nothing for it). Shown at once while the live picture connects, and in the
// small pictures until their own still comes.
const frameKey = (cam) => `evra.camFrame.${cam.slug}`;
export const lastFrame = (cam) => { try { return localStorage.getItem(frameKey(cam)); } catch { return null; } };
function keepFrame(cam, video) {
  if (!video.videoWidth || video.readyState < 2) return;
  try {
    const w = Math.min(480, video.videoWidth);
    const c = document.createElement('canvas');
    c.width = w; c.height = Math.round((video.videoHeight / video.videoWidth) * w);
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
    localStorage.setItem(frameKey(cam), c.toDataURL('image/jpeg', 0.6));
  } catch { /* full, or the picture can't be read: no picture kept */ }
}

function liveCard(cam, cleanup) {
  const img = h('img', { class: 'cam-img', alt: `${cam.name} canlı görüntü` });
  const video = h('video', { class: 'cam-img cam-video', autoplay: true, muted: true, playsinline: true, hidden: true });
  video.muted = true;
  video.addEventListener('playing', () => frame.classList.remove('loading'));
  // The last picture of this camera while the live one connects; a new one is kept a moment after it
  // starts, every minute while it plays, and when it stops.
  const poster = h('img', { class: 'cam-poster', alt: '', 'aria-hidden': 'true' });
  const saved = lastFrame(cam);
  if (saved) poster.src = saved;
  let frameTimer = null;
  video.addEventListener('playing', () => {
    clearInterval(frameTimer);
    setTimeout(() => keepFrame(cam, video), 1500);
    frameTimer = setInterval(() => { if (!document.hidden) keepFrame(cam, video); }, 60000);
  });
  cleanup.push(() => clearInterval(frameTimer));
  const note = h('div', { class: 'cam-note', hidden: true });
  const stamp = h('span', { class: 'cam-stamp' });
  const fullBtn = h('button', { type: 'button', class: 'cam-glass cam-full-btn', title: 'Tam ekran', 'aria-label': 'Tam ekran' }, icon('expand', 18));
  // HD or SD, when the camera gives both streams (kept on this device). HD looks better; SD is lighter.
  const twoStreams = cam.record !== cam.view;
  // Light mode (wall panels, old phones) starts on SD: decoding the HD stream is what made the panel stutter.
  let quality = document.documentElement.hasAttribute('data-lite') ? 'sd' : 'hd';
  try { const q = localStorage.getItem('evra.camQuality'); if (q === 'sd' || q === 'hd') quality = q; } catch { /* default */ }
  const streamId = () => (twoStreams && quality === 'hd' ? cam.record : cam.view);
  const qBtn = twoStreams ? h('button', { type: 'button', class: 'cam-glass cam-q', title: 'Görüntü kalitesi', 'aria-label': 'Görüntü kalitesi' }) : null;
  const paintQ = () => { if (qBtn) qBtn.textContent = quality === 'hd' ? 'HD' : 'SD'; };
  paintQ();
  qBtn?.addEventListener('click', () => {
    quality = quality === 'hd' ? 'sd' : 'hd';
    try { localStorage.setItem('evra.camQuality', quality); } catch { /* not kept */ }
    paintQ(); mode = 'webrtc'; start();
  });
  const liveBadge = h('span', { class: 'cam-live-badge' }, h('span', { class: 'cam-live-dot' }), 'CANLI');
  const recBadge = h('span', { class: 'cam-rec-badge', hidden: true });
  const top = h('div', { class: 'cam-bar cam-bar-top' }, liveBadge, recBadge, h('span', { class: 'cam-bar-name' }, cam.area || cam.name), qBtn);
  const soundBtn = h('button', { type: 'button', class: 'cam-glass cam-full-btn cam-sound', title: 'Ses', 'aria-label': 'Sesi aç', hidden: true }, icon('speaker', 18));
  soundBtn.addEventListener('click', () => {
    video.muted = !video.muted;
    soundBtn.classList.toggle('on', !video.muted);
    soundBtn.setAttribute('aria-label', video.muted ? 'Sesi aç' : 'Sesi kapat');
    if (!video.muted) video.play().catch(() => {});
  });
  const bottom = h('div', { class: 'cam-bar cam-bar-bottom' }, stamp, h('span', { class: 'cam-bar-tools' }, soundBtn, fullBtn));
  const frame = h('div', { class: 'cam-frame loading', tabindex: '0', 'aria-label': `${cam.name} canlı görüntü. Ok tuşlarıyla döndürülür.` }, poster, video, img, note, top, bottom);
  img.addEventListener('load', () => frame.classList.remove('loading'));
  const applyLook = () => { const v = viewPrefs(cam); frame.classList.toggle('rot180', !!v.rot); frame.classList.toggle('fill', !!v.fill); };
  applyLook();
  window.addEventListener('evra-cam-look', applyLook);
  cleanup.push(() => window.removeEventListener('evra-cam-look', applyLook));
  fullBtn.addEventListener('click', () => {
    if (document.fullscreenElement) { document.exitFullscreen?.(); return; }
    if (frame.requestFullscreen) frame.requestFullscreen().catch(() => frame.classList.toggle('cam-full'));
    else frame.classList.toggle('cam-full'); // iPhone: no element full screen
  });

  // The live picture. First choice: WebRTC through Home Assistant's built-in go2rtc (2024.11+): the
  // camera's own video, smooth and sharp, nothing converted on the Pi, and it shares the camera's one
  // connection with recording (two separate connections made the C210 send broken, green frames).
  // If WebRTC can't connect (older Home Assistant, or a network that blocks it), Home Assistant's MJPEG
  // stream in an <img>; if that fails too, a still picture every 2 seconds. Everything stops while the
  // app is in the background, so the Pi doesn't work for nobody.
  let mode = 'webrtc';
  let still = null;
  let retry = null;
  let run = 0;
  let pc = null;
  let sub = null;
  let rtcTimer = null;
  const url = (path) => {
    const id = streamId();
    const tok = store.get(id)?.attributes?.access_token;
    return tok ? `${store.backend.hassUrl}/api/${path}/${id}?token=${tok}` : null;
  };
  const stopRtc = () => {
    clearTimeout(rtcTimer);
    clearInterval(frameTimer);
    if (video.srcObject && !video.hidden) { keepFrame(cam, video); const f = lastFrame(cam); if (f) poster.src = f; }
    sub?.close(); sub = null;
    if (pc) { try { pc.close(); } catch { /* closed */ } pc = null; }
    video.srcObject = null;
    video.hidden = true;
    soundBtn.hidden = true;
  };
  const stop = () => { run++; stopRtc(); clearInterval(still); still = null; clearTimeout(retry); img.removeAttribute('src'); };
  const asInit = (c) => (typeof c === 'string' ? { candidate: c, sdpMLineIndex: 0 } : c);
  async function startRtc(id) {
    const b = store.backend;
    if (!window.RTCPeerConnection || !b.webrtcOffer) throw new Error('no webrtc');
    const { caps, cfg } = await rtcInfo(id);
    if (!caps?.frontend_stream_types?.includes('web_rtc')) throw new Error('no webrtc');
    const conn = new RTCPeerConnection(cfg?.configuration || {});
    pc = conn;
    if (cfg?.dataChannel) conn.createDataChannel(cfg.dataChannel);
    conn.addTransceiver('video', { direction: 'recvonly' });
    conn.addTransceiver('audio', { direction: 'recvonly' });
    const stream = new MediaStream();
    conn.ontrack = (e) => { stream.addTrack(e.track); video.srcObject = stream; };
    let session = null;
    const early = [];
    conn.onicecandidate = (e) => {
      if (!e.candidate) return;
      const c = { candidate: e.candidate.candidate, sdpMid: e.candidate.sdpMid, sdpMLineIndex: e.candidate.sdpMLineIndex };
      if (session) b.webrtcCandidate(id, session, c).catch(() => {}); else early.push(c);
    };
    const offer = await conn.createOffer();
    await conn.setLocalDescription(offer);
    await new Promise((resolve, reject) => {
      let done = false;
      const fail = (m) => { if (!done) { done = true; reject(new Error(m)); } else if (pc === conn) { mode = 'stream'; start(); } };
      sub = b.webrtcOffer(id, offer.sdp, (ev) => {
        if (pc !== conn || !ev) return;
        if (ev.type === 'session') {
          session = ev.session_id;
          for (const c of early.splice(0)) b.webrtcCandidate(id, session, c).catch(() => {});
        } else if (ev.type === 'answer') {
          conn.setRemoteDescription({ type: 'answer', sdp: ev.answer }).catch((e) => fail(e.message));
        } else if (ev.type === 'candidate' && ev.candidate) {
          conn.addIceCandidate(asInit(ev.candidate)).catch(() => {});
        } else if (ev.type === 'error') fail(ev.message || 'webrtc');
      });
      sub.ready.catch((e) => fail(e.message));
      // Lost later (Wi-Fi, the Pi restarting): carry on with MJPEG.
      conn.onconnectionstatechange = () => { if (['failed', 'closed'].includes(conn.connectionState)) fail('bağlantı'); };
      video.onplaying = () => { if (!done) { done = true; clearTimeout(rtcTimer); resolve(); } };
      rtcTimer = setTimeout(() => fail('zaman aşımı'), 12000);
    });
  }
  const start = async () => {
    stop();
    const me = run;
    const s = store.get(cam.view);
    const privacy = (cam.privacy && store.get(cam.privacy)?.state === 'on') || (cam.power && store.get(cam.power)?.state === 'off');
    const why = !live() ? 'Örnek ev: Ana Sistem’e bağlanınca burada canlı görüntü olur.'
      : !s || !isAvailable(s) ? 'Kameraya ulaşılamıyor. Kameranın fişini ve Wi-Fi’ını kontrol edin.'
        : privacy ? 'Kamera kapalı (gizlilik): görüntü almıyor ve kaydetmiyor.'
          : document.hidden ? '' : null;
    note.hidden = !why;
    note.textContent = why || '';
    frame.classList.toggle('off', !!why);
    liveBadge.hidden = !!why;
    if (why !== null) return;
    frame.classList.add('loading');
    if (mode === 'webrtc') {
      img.hidden = true;
      try {
        await startRtc(streamId());
        if (me !== run) return;
        video.hidden = false;
        soundBtn.hidden = !video.srcObject?.getAudioTracks().length;
        frame.dataset.via = 'webrtc';
        return;
      } catch {
        if (me !== run) return;
        stopRtc();
        mode = 'stream';
      }
    }
    img.hidden = false;
    frame.dataset.via = mode;
    if (mode === 'stream') {
      const u = url('camera_proxy_stream');
      if (u) img.src = u;
    } else {
      const tick = () => { const u = url('camera_proxy'); if (u) img.src = `${u}&t=${Date.now()}`; };
      tick();
      still = setInterval(tick, 2000);
    }
  };
  img.addEventListener('error', () => {
    if (!img.getAttribute('src')) return;
    if (mode === 'stream') { mode = 'still'; start(); return; }
    clearTimeout(retry);
    retry = setTimeout(() => { mode = 'webrtc'; start(); }, 15000);
  });
  const vis = () => { mode = 'webrtc'; start(); };
  document.addEventListener('visibilitychange', vis);
  cleanup.push(() => { document.removeEventListener('visibilitychange', vis); stop(); });
  const clock = setInterval(() => { stamp.textContent = new Date().toLocaleTimeString('tr-TR'); }, 1000);
  cleanup.push(() => clearInterval(clock));
  // Only a real change restarts the picture (a camera's state also flips while it records, and its
  // access token renews every few minutes: neither should cut the picture).
  let lastKey = '';
  cleanup.push(store.watch([cam.view, cam.record, cam.privacy, cam.power].filter(Boolean), () => {
    const s = store.get(cam.view);
    const k = `${isAvailable(s)}|${cam.privacy ? store.get(cam.privacy)?.state : ''}|${cam.power ? store.get(cam.power)?.state : ''}|${!!s?.attributes?.access_token}`;
    if (k !== lastKey) { lastKey = k; mode = 'webrtc'; start(); }
  }));

  // A photo: the frame on the screen (WebRTC), saved next to the recordings; otherwise the camera's
  // own snapshot (which can take a while: the camera is asked for a new picture).
  const fileStamp = () => {
    const d = new Date();
    const z = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}-${z(d.getMinutes())}-${z(d.getSeconds())}`;
  };
  const grabFrame = () => new Promise((resolve) => {
    if (video.hidden || !video.videoWidth) { resolve(null); return; }
    const c = document.createElement('canvas');
    c.width = video.videoWidth;
    c.height = video.videoHeight;
    try { c.getContext('2d').drawImage(video, 0, 0); c.toBlob(resolve, 'image/jpeg', 0.92); } catch { resolve(null); }
  });
  let recTimer = null;
  const showRecording = (secs) => {
    clearInterval(recTimer);
    const end = Date.now() + secs * 1000;
    recBadge.hidden = false;
    const tick = () => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      recBadge.textContent = `● KAYIT ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      if (!left) { clearInterval(recTimer); recBadge.hidden = true; }
    };
    tick();
    recTimer = setInterval(tick, 1000);
  };
  cleanup.push(() => clearInterval(recTimer));

  // Turning the camera: arrows on the picture (hold to keep turning, or the arrow keys), and the
  // positions saved in the Tapo app. Tapo's "pan left/right" turn the lens the other way round from
  // how the picture moves, so the left arrow presses "pan right" and the other way round: the picture
  // goes where the arrow points.
  const SEND = { up: 'up', down: 'down', left: 'right', right: 'left' };
  const press = (dir) => { const id = cam.ptz[SEND[dir]]; if (id) store.press(id).catch(() => {}); };
  const arrows = [];
  const dirBtn = (dir, label) => {
    const id = cam.ptz[SEND[dir]];
    const b = h('button', { type: 'button', class: `cam-glass cam-arrow cam-${dir}`, 'aria-label': label, title: label, hidden: !id }, icon(dir, 26));
    let hold = null;
    const stopHold = () => { clearInterval(hold); hold = null; b.classList.remove('held'); };
    b.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault();
      b.setPointerCapture?.(e.pointerId);
      b.classList.add('held');
      press(dir);
      clearInterval(hold);
      hold = setInterval(() => press(dir), 700);
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, stopHold);
    b.addEventListener('click', (e) => { if (e.detail === 0) press(dir); }); // keyboard
    cleanup.push(stopHold);
    arrows.push(b);
    return b;
  };
  const hasPtz = Object.keys(cam.ptz).length > 0;
  if (hasPtz) frame.append(dirBtn('up', 'Yukarı'), dirBtn('down', 'Aşağı'), dirBtn('left', 'Sola'), dirBtn('right', 'Sağa'));
  frame.classList.toggle('has-ptz', hasPtz);
  frame.addEventListener('keydown', (e) => {
    const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.key];
    if (!dir || !hasPtz || e.target !== frame) return;
    e.preventDefault();
    press(dir);
  });
  let presetSel = null;
  if (cam.preset) {
    presetSel = h('select', { 'aria-label': 'Kayıtlı konuma git' });
    presetSel.addEventListener('change', () => { if (presetSel.value) store.call('select', 'select_option', cam.preset, { option: presetSel.value }).catch(() => {}); });
    cleanup.push(store.watch(cam.preset, (s) => {
      const opts = s?.attributes?.options || [];
      presetSel.replaceChildren(h('option', { value: '' }, 'Kayıtlı konuma git…'), ...opts.map((o) => h('option', { value: o }, o)));
      presetSel.value = '';
    }));
  }

  // Photo to the SSD, a clip now, a picture to this device.
  const photoBtn = h('button', { type: 'button', class: 'btn small' }, icon('camera', 16), 'Fotoğraf çek');
  photoBtn.addEventListener('click', async () => {
    if (!live()) { toast('Örnek evde fotoğraf kaydedilmez'); return; }
    photoBtn.disabled = true;
    frame.classList.add('flash');
    setTimeout(() => frame.classList.remove('flash'), 300);
    // The picture: the frame on the screen (WebRTC), or the camera's still from Home Assistant. It is
    // uploaded next to the recordings (the folder is made first if this camera has none yet); if the
    // upload isn't allowed, the camera's own snapshot action writes it. Then the folder is read back:
    // "saved" is only said when the file is really there (Home Assistant's snapshot action fails silently).
    const b = store.backend;
    const folder = `${MEDIA}/${cam.slug}`;
    const name = `foto_${fileStamp()}.jpg`;
    const countPhotos = async () => ((await b.browseMedia(folder).catch(() => null))?.children || []).filter((k) => /^foto_/.test(k.title)).length;
    try {
      const before = await countPhotos();
      let blob = await grabFrame();
      if (!blob) blob = await b.cameraImage(cam.view).catch(() => null);
      let how = '';
      if (blob) {
        try { await b.uploadMedia(folder, blob, name); how = 'upload'; } catch (e) {
          // No folder yet: the camera's snapshot action makes it.
          how = /40[13]/.test(e.message) ? 'noadmin' : '';
        }
      }
      if (how !== 'upload') await b.callService('camera', 'snapshot', { filename: `${DIR}/${cam.slug}/foto_${STAMP}.jpg` }, { entity_id: cam.view }, 60000);
      let after = before;
      for (let i = 0; i < 4 && after <= before; i++) { await new Promise((r) => setTimeout(r, 1200)); after = await countPhotos(); }
      if (after > before) {
        toast('Fotoğraf Ana Sistem’e kaydedildi');
        window.dispatchEvent(new CustomEvent('evra-cam-clips'));
      } else {
        toast(how === 'noadmin'
          ? 'Fotoğraf kaydedilemedi: Ana Sistem’e yazmak için yönetici hesabıyla giriş gerekir.'
          : 'Fotoğraf Ana Sistem’e yazılamadı. Home Assistant günlüğünde “camera.snapshot” satırına bakın; kameranın canlı görüntüsü geliyor mu kontrol edin.', 'error');
      }
    } catch (e) { toast(`Fotoğraf kaydedilemedi: ${e.message}`, 'error'); } finally { photoBtn.disabled = false; }
  });
  const recBtn = h('button', { type: 'button', class: 'btn small' }, h('span', { class: 'cam-rec-dot' }), `${settings().clipSecs} sn kaydet`);
  recBtn.addEventListener('click', async () => {
    if (!live()) { toast('Örnek evde kayıt yapılmaz'); return; }
    const secs = settings().clipSecs;
    recBtn.disabled = true;
    setTimeout(() => { recBtn.disabled = false; }, secs * 1000);
    // Home Assistant answers only once the camera's stream has started, which can take longer than
    // its usual answer time: a late answer isn't a failure, so only a real error is shown.
    showRecording(secs);
    toast(`Kaydediliyor: ${secs} saniye. Bitince “Kayıtlar”da görünür.`);
    setTimeout(() => window.dispatchEvent(new CustomEvent('evra-cam-clips')), (secs + 10) * 1000);
    try {
      await recordNow(cam, secs);
    } catch (e) {
      if (/yanıt vermedi|bağlantı koptu/.test(e.message)) return;
      clearInterval(recTimer); recBadge.hidden = true;
      toast(`Kayıt başlamadı: ${e.message}`, 'error');
    }
  });
  let privSw = null;
  if (cam.privacy) {
    privSw = toggle('Gizlilik modu', (on) => store.call('switch', on ? 'turn_on' : 'turn_off', cam.privacy));
    cleanup.push(store.watch(cam.privacy, (s) => privSw.set(s?.state === 'on', !isAvailable(s))));
  }
  let powerSw = null;
  if (cam.power) {
    powerSw = toggle('Kamera açık', (on) => store.call('switch', on ? 'turn_on' : 'turn_off', cam.power));
    cleanup.push(store.watch(cam.power, (s) => powerSw.set(s?.state === 'on', !isAvailable(s))));
  }
  // Gece görüşü: in the dark the camera switches to infrared and the picture turns black and white.
  // A select (auto / on / off) or a switch (ONVIF's "IR lamp": on = infrared, black and white).
  const night = nightControl(cam);
  let nightCtl = null;
  if (night?.kind === 'select') {
    const sel = h('select', { 'aria-label': 'Gece görüşü', class: 'cam-night-sel' });
    let opts = '';
    sel.addEventListener('change', () => setting(night.id, 'select', 'select_option', { option: sel.value }, (st) => { sel.value = st?.state; }).catch(() => {}));
    cleanup.push(store.watch(night.id, (st) => {
      const list = st?.attributes?.options || [];
      if (list.join('|') !== opts) { opts = list.join('|'); sel.replaceChildren(...list.map((o) => h('option', { value: o }, NIGHT_OPTIONS[String(o).toLowerCase()] || OPTIONS[String(o).toLowerCase()] || o))); }
      sel.value = st?.state;
      sel.disabled = !isAvailable(st);
    }));
    nightCtl = h('label', { class: 'mini-toggle cam-night' }, h('span', null, 'Gece görüşü'), sel);
  } else if (night?.kind === 'switch') {
    const seg = h('div', { class: 'segmented cam-night-seg', role: 'radiogroup', 'aria-label': 'Gece görüşü' });
    const opts = [['off', 'Renkli'], ['on', 'Siyah-beyaz (gece)']];
    for (const [v, label] of opts) {
      const b = h('button', { type: 'button', role: 'radio', 'data-v': v }, label);
      b.addEventListener('click', async () => {
        try {
          await store.call('switch', v === 'on' ? 'turn_on' : 'turn_off', night.id);
          for (const x of seg.children) x.classList.toggle('active', x === b);
          toast(v === 'on' ? 'Gece görüşü açıldı (siyah-beyaz)' : 'Renkli görüntüye geçildi');
        } catch { /* store.call said why */ }
      });
      seg.append(b);
    }
    cleanup.push(store.watch(night.id, (st) => {
      for (const x of seg.children) {
        x.classList.toggle('active', st?.state === x.dataset.v);
        x.disabled = !canSwitch(st);
      }
    }));
    nightCtl = h('div', { class: 'cam-night' }, h('span', { class: 'small' }, 'Gece görüşü'), seg);
  }
  const bwHelp = h('details', { class: 'cam-track-help', open: !nightCtl && live() ? undefined : undefined }, h('summary', null, nightCtl ? 'Görüntü siyah-beyaz mı?' : 'Gece görüşü / görüntü siyah-beyaz mı?'),
    h('p', { class: 'muted small' }, 'Ortam karanlıkken kamera kızılötesine geçer ve görüntü siyah-beyaz olur; bu normaldir (C210’un renkli gece ışığı yoktur). Gündüz de siyah-beyazsa gece görüşü “Açık”ta kalmıştır:'),
    h('ol', { class: 'cam-steps small' },
      nightCtl ? h('li', null, 'Yukarıdaki “Gece görüşü”nü ', h('strong', null, night.kind === 'select' ? 'Otomatik' : 'Renkli'), ' yapın.') : null,
      h('li', null, 'Ya da Tapo uygulaması → kamera → ⚙ Ayarlar → Gece görüşü → ', h('strong', null, 'Otomatik'), '.'),
      h('li', null, 'Odayı aydınlatın ya da kamerayı pencereye doğrudan bakmayacak yere çevirin (camdaki yansıma kızılötesini bozar).')),
    night?.kind === 'switch' ? h('p', { class: 'muted small' }, '“Renkli” seçiliyken karanlıkta görüntü kararır; “Siyah-beyaz” kızılötesiyle karanlıkta da görür. Kendi kendine geçmesi (Otomatik) için aşağıdan Tapo eklentisini bağlayın ya da Tapo uygulamasında Gece görüşü → Otomatik yapın.') : null,
    night?.kind !== 'select' && /tp-?link|tapo/i.test(`${cam.device?.manufacturer || ''} ${cam.device?.model || ''}`) ? nightConnect(cam) : null);

  // Hareket takibi: the camera turns by itself to follow what moves (its own setting).
  const track = trackingSwitch(cam);
  let trackSw = null;
  if (track.on) {
    trackSw = toggle('Hareket takibi', (on) => store.call('switch', on ? 'turn_on' : 'turn_off', track.on));
    cleanup.push(store.watch(track.on, (s) => trackSw.set(s?.state === 'on', !isAvailable(s))));
  }
  let trackNote = null;
  if (!track.on && track.hidden && live()) {
    const b = h('button', { type: 'button', class: 'btn ghost small' }, 'Hareket takibini göster');
    b.addEventListener('click', async () => {
      b.disabled = true;
      try { await store.backend.enableEntities([track.hidden]); toast('Hareket takibi birkaç saniye içinde burada görünür'); setTimeout(() => window.dispatchEvent(new HashChangeEvent('hashchange')), 6000); } catch (e) { toast(`Açılamadı (yönetici girişi gerekir): ${e.message}`, 'error'); b.disabled = false; }
    });
    trackNote = b;
  } else if (!track.on && hasPtz) {
    trackNote = h('details', { class: 'cam-track-help' }, h('summary', null, 'Hareket takibi'),
      h('p', { class: 'muted small' }, 'Home Assistant bu kameranın hareket takibi ayarını göstermiyor. Kameranın kendi ayarıdır; Tapo uygulaması → kamera → ⚙ Ayarlar → “Hareket takibi” (Motion Tracking) → açık. Açıkken kamera hareket eden şeyi kendisi döner izler; Evra’daki oklar yine çalışır. Not: takip sırasında kamera başka yere bakabilir, kayıt ve bildirimler etkilenmez.'));
  }
  const motionLine = h('p', { class: 'muted small cam-motion' });
  if (cam.motion.length) {
    cleanup.push(store.watch(cam.motion, (...ss) => {
      const on = ss.some((s) => s?.state === 'on');
      const last = ss.filter(Boolean).map((s) => s.last_changed).sort().pop();
      motionLine.textContent = on ? 'Şu an hareket var' : last ? `Son hareket: ${relTime(last)}` : '';
      frame.classList.toggle('moving', on);
    }));
  }

  const tzBox = h('div', { class: 'hint warn cam-tz', hidden: true });
  if (live() && store.backend.haConfig) {
    const mine = Intl.DateTimeFormat().resolvedOptions().timeZone;
    store.backend.haConfig().then((c) => {
      if (!c?.time_zone || !mine || c.time_zone === mine) return;
      const fix = h('button', { type: 'button', class: 'btn small' }, `${mine} yap`);
      fix.addEventListener('click', async () => {
        try { await store.backend.setTimeZone(mine); tzBox.hidden = true; toast('Ana Sistem’in saat dilimi düzeltildi'); } catch (e) { toast(`Değiştirilemedi (yönetici girişi gerekir): ${e.message}`, 'error'); }
      });
      tzBox.replaceChildren(h('span', null, `Ana Sistem’in saat dilimi ${c.time_zone}, bu cihazınki ${mine}. Kayıtların saati, otomasyonlar ve gün doğumu/batımı yanlış saate göre çalışır.`), fix);
      tzBox.hidden = false;
    }).catch(() => {});
  }
  return card({ title: cam.area ? `${cam.name} · ${cam.area}` : cam.name, iconName: 'camera', className: 'cam-card' },
    tzBox,
    frame,
    h('div', { class: 'cam-under' },
      h('div', { class: 'cam-actions' },
        presetSel,
        h('div', { class: 'cam-btns' }, photoBtn, recBtn),
        powerSw || privSw || trackSw ? h('div', { class: 'cam-btns' },
          powerSw ? h('label', { class: 'mini-toggle' }, powerSw, h('span', null, 'Kamera açık')) : null,
          privSw ? h('label', { class: 'mini-toggle' }, privSw, h('span', null, 'Gizlilik modu')) : null,
          trackSw ? h('label', { class: 'mini-toggle' }, trackSw, h('span', null, 'Hareket takibi')) : null,
          nightCtl) : nightCtl ? h('div', { class: 'cam-btns' }, nightCtl) : null,
        trackNote,
        bwHelp,
        motionLine,
        !hasPtz && live() ? h('p', { class: 'muted small' }, 'Bu kameranın döndürme düğmeleri Home Assistant’ta görünmüyor (sabit kamera ya da entegrasyon vermiyor).') : null)));
}

function recordNow(cam, secs) {
  return store.backend.callService('camera', 'record', { filename: `${DIR}/${cam.slug}/${STAMP}.mp4`, duration: secs }, { entity_id: recSource(cam) }, (secs + 60) * 1000);
}

// ---- the camera's own settings ---------------------------------------------------------------------------

const SKIP_DOMAINS = new Set(['update', 'event', 'image', 'media_player', 'camera']);
function controlsCard(cam, cleanup, onHidden) {
  const used = new Set([...Object.values(cam.ptz), cam.preset, cam.privacy, cam.power, trackingSwitch(cam).on, nightControl(cam)?.id, ...cam.motion].filter(Boolean));
  const ids = cam.others.filter((i) => !used.has(i) && !SKIP_DOMAINS.has(domainOf(i)) && store.get(i));
  const main = ids.filter((i) => store.entities.get(i)?.entity_category !== 'diagnostic');
  const tech = ids.filter((i) => store.entities.get(i)?.entity_category === 'diagnostic');

  const order = (i) => ({ switch: 0, select: 1, siren: 2, light: 2, number: 3, binary_sensor: 4, sensor: 5, button: 6 }[domainOf(i)] ?? 7);
  const rows = (list) => list.sort((a, b) => order(a) - order(b)).map((i) => controlRow(i, cam, cleanup)).filter(Boolean);
  // Settings Home Assistant hasn't switched on (each integration keeps some off at first).
  let more = null;
  if (cam.disabled.length && live()) {
    more = h('button', { type: 'button', class: 'btn small' }, icon('plus', 16), `${cam.disabled.length} ayar daha göster`);
    more.addEventListener('click', async () => {
      more.disabled = true;
      try {
        const n = await store.backend.enableEntities(cam.disabled);
        toast(n ? `${n} ayar açıldı; birkaç saniye içinde listede görünür` : 'Açılacak ayar kalmadı');
      } catch (e) { toast(`Açılamadı (yönetici girişi gerekir): ${e.message}`, 'error'); more.disabled = false; }
    });
  }

  // How the picture shows on this device (kept here, the camera isn't changed).
  const look = viewPrefs(cam);
  const lookRow = (label, key) => {
    const sw = toggle(label, (on) => { setViewPrefs(cam, { [key]: on }); });
    sw.set(!!look[key]);
    return h('div', { class: 'cam-row' }, h('span', { class: 'cam-row-label' }, label), sw);
  };

  return card({ title: 'Kamera ayarları', iconName: 'gear', className: 'cam-settings' },
    main.length ? h('div', { class: 'cam-rows' }, rows(main)) : h('p', { class: 'muted small' }, 'Bu kamera Home Assistant’ta ayar vermiyor.'),
    more ? h('div', { class: 'cam-more' }, more, h('small', { class: 'muted' }, 'Home Assistant’ın başta kapalı tuttuğu ayarlar (ör. hassasiyet, ses, gece görüşü).')) : null,
    h('h3', { class: 'cam-sub' }, 'Otomatik'),
    h('div', { class: 'cam-rows' }, autoRows(cam, cleanup)),
    h('h3', { class: 'cam-sub' }, 'Bu ekranda görünüm'),
    h('div', { class: 'cam-rows' },
      lookRow('Görüntüyü 180° çevir (yalnızca bu cihazda)', 'rot'),
      lookRow('Görüntüyü çerçeveye doldur (kenarlar kırpılır)', 'fill')),
    tech.length ? h('details', { class: 'cam-tech' }, h('summary', null, 'Teknik bilgiler'), h('div', { class: 'cam-rows' }, rows(tech))) : null,
    hideButton(cam, onHidden));
}

const NIGHT_OPTIONS = { auto: 'Otomatik', on: 'Açık (siyah-beyaz)', off: 'Kapalı (renkli)', day: 'Kapalı (renkli)', night: 'Açık (siyah-beyaz)', ir: 'Açık (siyah-beyaz)', color: 'Renkli', full_color: 'Renkli', infrared: 'Açık (siyah-beyaz)' };
function nightControl(cam) {
  const re = /night|infrared|ir_?lamp|ir_?cut|day_?night|ir_?mode/;
  const sels = cam.others.filter((id) => id.startsWith('select.') && re.test(textOf(id)));
  const sel = sels.find((id) => /switching|day_?night/.test(textOf(id))) || sels[0];
  if (sel) return { kind: 'select', id: sel };
  const sw = cam.others.find((id) => id.startsWith('switch.') && re.test(textOf(id)));
  return sw ? { kind: 'switch', id: sw } : null;
}

// Takes the camera out of Evra's lists (Home Assistant keeps it); "Çıkarılan kameralar" brings it back.
function hideButton(cam, onHidden) {
  const b = h('button', { class: 'btn ghost small cam-hide', type: 'button' }, icon('close', 16), 'Bu kamerayı Evra’dan çıkar');
  b.addEventListener('click', async () => {
    if (!confirm(`${cam.name} Kameralar sayfasından ve bildirim listesinden çıkarılsın mı? Bildirimleri kapanır; Home Assistant’tan silinmez. Sayfanın altındaki “Çıkarılan kameralar”dan geri eklenir.`)) return;
    b.disabled = true;
    try {
      if (camNotifyOn(cam)) await setCamNotify(cam, false).catch(() => {});
      await setCamHidden(cam, true);
      toast(`${cam.name} çıkarıldı`);
      try { localStorage.removeItem('evra.camPicked'); } catch { /* none */ }
      history.replaceState(null, '', '#/cameras');
      onHidden?.();
    } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); b.disabled = false; }
  });
  return h('div', { class: 'btn-row cam-hide-row' }, b);
}

function viewPrefs(cam) {
  try { return JSON.parse(localStorage.getItem(`evra.camLook.${cam.slug}`) || '{}') || {}; } catch { return {}; }
}
function setViewPrefs(cam, patch) {
  try { localStorage.setItem(`evra.camLook.${cam.slug}`, JSON.stringify({ ...viewPrefs(cam), ...patch })); } catch { /* not kept */ }
  window.dispatchEvent(new CustomEvent('evra-cam-look'));
}

// Evde biri varken kamera kapalı (gizlilik), herkes çıkınca açık. "Herkes çıktı" = telefonu olan
// kimse evde değil (camera-notify.js AWAY_TEMPLATE); "biri geldi" = biri evde. On every Home
// Assistant start it's checked again, so a change missed while the Pi was off still counts.
const awayId = (cam) => `evra_cam_away_${cam.slug}`;
// The camera's lights: its status light (LED) and, with Tapo Control, the night vision mode
// (auto/on/off: off = no infrared glow). Each camera has its own choice (appdata cameras.homeOff).
function camLights(cam) {
  // TP-Link keeps the LED switch disabled at first: it's found there too and switched on when needed.
  const isLed = (id) => domainOf(id) === 'switch' && /(^|_)led(_|$)|indicator|status_light/.test(textOf(id));
  const led = cam.others.find(isLed) || cam.disabled.find(isLed) || null;
  const night = nightControl(cam);
  let nightSel = null;
  if (night?.kind === 'select') {
    const opts = store.get(night.id)?.attributes?.options || [];
    const off = opts.find((o) => /^(off|kapal)/i.test(String(o)));
    const auto = opts.find((o) => /auto|otomatik/i.test(String(o)));
    if (off) nightSel = { id: night.id, off, auto: auto || null };
  }
  return { led, nightSel };
}
const homeOffPrefs = (cam) => ({ lights: true, ...((settings().homeOff || {})[cam.slug] || {}) });
async function setHomeOffPrefs(cam, patch) {
  const all = { ...(settings().homeOff || {}) };
  all[cam.slug] = { ...homeOffPrefs(cam), ...patch };
  await saveData(KEY, { ...settings(), homeOff: all });
}
// The lights back to normal: status light on, night vision automatic if it was switched off.
const lightsOnSteps = (led, nightSel) => [
  led ? { action: 'switch.turn_on', target: { entity_id: led }, continue_on_error: true } : null,
  nightSel?.auto ? { if: [{ condition: 'state', entity_id: nightSel.id, state: nightSel.off }], then: [{ action: 'select.select_option', target: { entity_id: nightSel.id }, data: { option: nightSel.auto }, continue_on_error: true }] } : null,
].filter(Boolean);
// Same, right now from the app (the lights setting or the whole feature switched off while someone's home).
async function restoreNow(cam, { camera = false, lights = homeOffPrefs(cam).lights } = {}) {
  const call = (d, s, data, id) => store.backend.callService(d, s, data, { entity_id: id }).catch(() => {});
  if (camera) await (cam.privacy ? call('switch', 'turn_off', {}, cam.privacy) : call('switch', 'turn_on', {}, cam.power));
  if (!lights) return; // Evra never switched them off: left as they are
  const { led, nightSel } = camLights(cam);
  if (led && !cam.disabled.includes(led)) await call('switch', 'turn_on', {}, led);
  if (nightSel?.auto && store.get(nightSel.id)?.state === nightSel.off) await call('select', 'select_option', { option: nightSel.auto }, nightSel.id);
}
function awayConfig(cam) {
  const camOn = cam.privacy ? { action: 'switch.turn_off', target: { entity_id: cam.privacy } } : { action: 'switch.turn_on', target: { entity_id: cam.power } };
  const camOff = cam.privacy ? { action: 'switch.turn_on', target: { entity_id: cam.privacy } } : { action: 'switch.turn_off', target: { entity_id: cam.power } };
  const { led, nightSel } = homeOffPrefs(cam).lights ? camLights(cam) : {};
  const lightIds = [led, nightSel?.id].filter(Boolean);
  // Someone home: the lights off, then the camera.
  const homeSeq = [
    led ? { action: 'switch.turn_off', target: { entity_id: led }, continue_on_error: true } : null,
    nightSel ? { action: 'select.select_option', target: { entity_id: nightSel.id }, data: { option: nightSel.off }, continue_on_error: true } : null,
    camOff,
  ].filter(Boolean);
  // Nobody home: the camera on, the status light on, night vision back to automatic. Set directly,
  // not from a remembered scene: a scene taken after a restart (or while already home) held "off".
  const awaySeq = [camOn, ...lightsOnSteps(led, nightSel)];
  return {
    alias: `Evra · ${cam.name}: biri evdeyken kapalı`,
    description: 'Evra Kameralar: biri evdeyken kamerayı kapatır (gizlilik' + (lightIds.length ? ', ışıklarıyla' : '') + '), herkes çıkınca açar. Evra uygulamasından kamera kamera ayarlanır.',
    mode: 'restart',
    triggers: [
      { trigger: 'template', value_template: AWAY_TEMPLATE, id: 'away' },
      { trigger: 'template', value_template: HOME_TEMPLATE, id: 'home' },
      { trigger: 'homeassistant', event: 'start', id: 'start' },
      // The camera was unreachable when someone came or went (power cut, Wi-Fi): set it once it's back.
      { trigger: 'state', entity_id: cam.privacy || cam.power, from: ['unavailable', 'unknown'], id: 'back' },
    ],
    actions: [{ choose: [
      { conditions: [{ condition: 'template', value_template: HOME_TEMPLATE }], sequence: homeSeq },
      { conditions: [{ condition: 'template', value_template: AWAY_TEMPLATE }], sequence: awaySeq },
    ] }],
  };
}
// The LED switch Home Assistant keeps disabled is switched on first (then it can be turned off).
async function ensureLights(cam) {
  const { led } = camLights(cam);
  if (homeOffPrefs(cam).lights && led && cam.disabled.includes(led)) {
    try { await store.backend.enableEntities([led]); } catch {
      toast('Durum ışığı anahtarı açılamadı: bunun için yönetici hesabıyla giriş gerekir', 'error');
      return;
    }
    await new Promise((r) => setTimeout(r, 8000)); // the integration reloads
  }
}
// Applies it now (switching it on while someone's home shouldn't wait for the next coming and going).
async function runAwayNow(cam) {
  await ensureLights(cam);
  for (let i = 0; i < 6; i += 1) {
    const a = store.all('automation').find((s) => s.attributes?.id === awayId(cam));
    if (a) { await store.backend.callService('automation', 'trigger', { skip_condition: true }, { entity_id: a.entity_id }).catch(() => {}); return; }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
// Rewrites this camera's "away" automation if it's on (older versions used zone.home, then a
// light scene that could keep the status light off). Nobody home now: the lights come back at once.
const rewriteAway = async (cam) => {
  if (!(cam.privacy || cam.power) || !store.all('automation').some((a) => a.attributes?.id === awayId(cam))) return;
  await store.backend.saveAutomation(awayId(cam), awayConfig(cam));
  const p = presenceNow();
  if (p.tracked && !p.home.length && homeOffPrefs(cam).lights) await restoreNow(cam);
};
// "Şu an evde: …" so it's plain why the camera is on or off.
function presenceLine() {
  const p = presenceNow();
  if (!p.tracked) return 'Dikkat: kimsenin telefonu “Evde kim var”a bağlı değil, Evra evin boş olduğunu bilemez (Ayarlar → Ev).';
  return p.home.length ? `Şu an evde: ${p.home.join(', ')}.` : 'Şu an evde kimse yok görünüyor.';
}

// Things the home does by itself with this camera: Home Assistant automations Evra makes and removes.
function autoRows(cam, cleanup) {
  const rows = [];
  const autoToggle = (id, label, hint, config, afterOn, afterOff) => {
    const has = () => store.all('automation').some((a) => a.attributes?.id === id);
    const sw = toggle(label, async (on) => {
      if (!live()) { toast('Örnek evde otomasyon kurulmaz'); throw new Error('demo'); }
      try {
        if (on) { await store.backend.saveAutomation(id, config()); afterOn?.(); }
        else { await store.backend.deleteAutomation(id); afterOff?.(); }
        toast(on ? `${label}: açıldı` : `${label}: kapatıldı`);
      } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); throw e; }
    });
    sw.set(has(), !live());
    const t = setInterval(() => { if (document.activeElement !== sw) sw.set(has(), !live()); }, 5000);
    cleanup.push(() => clearInterval(t));
    rows.push(h('div', { class: 'cam-row' }, h('span', { class: 'cam-row-label' }, label, h('small', { class: 'muted cam-row-hint' }, hint)), sw));
  };
  if (detections(cam).length) {
    // Made from the detailed settings in Bildirimler → Kameralar (js/camera-notify.js).
    const label = 'Algılayınca bildirim gönder';
    const nsw = toggle(label, async (on) => {
      if (!live()) { toast('Örnek evde otomasyon kurulmaz'); throw new Error('demo'); }
      try { await setCamNotify(cam, on); toast(on ? `${label}: açıldı` : `${label}: kapatıldı`); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); throw e; }
    });
    nsw.set(camNotifyOn(cam), !live());
    const t = setInterval(() => { if (document.activeElement !== nsw) nsw.set(camNotifyOn(cam), !live()); }, 5000);
    cleanup.push(() => clearInterval(t));
    rows.push(h('div', { class: 'cam-row' }, h('span', { class: 'cam-row-label' }, label,
      h('small', { class: 'muted cam-row-hint' }, 'Ne zaman, neler, ne sıklıkla: ', h('a', { href: '#/notifications/cameras' }, 'Bildirimler → Kameralar'))), nsw));
  }
  if (cam.privacy || cam.power) {
    // Each camera its own: e.g. the living room one off while someone's home, the door one always on.
    const onAway = () => store.all('automation').some((a) => a.attributes?.id === awayId(cam));
    autoToggle(awayId(cam), 'Biri evdeyken bu kamerayı kapat', ['Herkes çıkınca kendiliğinden açılır; “Evde kim var”a göre (Ayarlar → Ev). Evdeyken görüntü ve kayıt alınmaz.', ' ', presenceLine()], () => awayConfig(cam), () => runAwayNow(cam), () => restoreNow(cam, { camera: true }));
    const { led, nightSel } = camLights(cam);
    if (led || nightSel) {
      const what = [led ? 'durum ışığı' : null, nightSel ? 'gece görüşü (kızılötesi)' : null].filter(Boolean).join(' ve ');
      const lsw = toggle('Işıkları da kapat', async (on) => {
        if (!live()) { toast('Örnek evde otomasyon kurulmaz'); throw new Error('demo'); }
        try {
          await setHomeOffPrefs(cam, { lights: on });
          if (onAway()) {
            await store.backend.saveAutomation(awayId(cam), awayConfig(cam));
            if (on) runAwayNow(cam); else restoreNow(cam, { lights: true }); // off: the lights it had switched off come back now
          }
          toast(on ? 'Evdeyken ışıklar da kapanır' : 'Evdeyken ışıklara dokunulmaz');
        } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); throw e; }
      });
      lsw.set(homeOffPrefs(cam).lights, !live());
      loadData(KEY).then(() => lsw.set(homeOffPrefs(cam).lights, !live())).catch(() => {});
      rows.push(h('div', { class: 'cam-row cam-row-sub' }, h('span', { class: 'cam-row-label' }, 'Işıkları da kapat',
        h('small', { class: 'muted cam-row-hint' }, `Kamera kapalıyken şunlar da söner: ${what}. Herkes çıkınca yeniden yanar.`)), lsw));
    }
  }
  if (!detections(cam).length) rows.unshift(h('p', { class: 'muted small' }, 'Hareket olayları bağlı değil, bu yüzden hareketle bildirim ve kayıt kurulamıyor. Aşağıdaki Kayıt kartında “Hareket algılamayı bağla” ile bir kez bağlayın.'));
  return rows;
}

function controlRow(id, cam, cleanup) {
  const dom = domainOf(id);
  const label = labelFor(id, cam);
  const row = (ctrl) => h('div', { class: 'cam-row' }, h('span', { class: 'cam-row-label' }, label), ctrl);
  if (dom === 'siren') {
    const sw = toggle(label, (on) => {
      if (on && !confirm('Alarm şimdi çalsın mı? Çok yüksek seslidir.')) return Promise.reject(new Error('vazgeçildi'));
      return store.call(dom, on ? 'turn_on' : 'turn_off', id);
    });
    cleanup.push(store.watch(id, (s) => sw.set(s?.state === 'on', !canSwitch(s))));
    return row(sw);
  }
  const turning = dom === 'number' && /pan|tilt/.test(textOf(id));
  if (['switch', 'light', 'select'].includes(dom) || (dom === 'number' && !turning)) return settingRow(id, label, cleanup);
  if (turning) {
    // A turning step of hundreds of degrees sends the camera spinning with one press: the slider
    // stops at 90° (the box still takes the camera's own limit).
    const a = store.get(id)?.attributes || {};
    const min = Number(a.min ?? 0);
    const max = Number(a.max ?? 100);
    const step = Number(a.step ?? 1) || 1;
    const range = h('input', { type: 'range', min, max: Math.min(max, 90), step, 'aria-label': label });
    const box = h('input', { type: 'number', min, max, step, class: 'cam-num-input', inputmode: 'decimal', 'aria-label': `${label} (sayı)` });
    const commit = (raw) => {
      let v = Number(String(raw).replace(',', '.'));
      if (!Number.isFinite(v)) return;
      v = Math.min(max, Math.max(min, Math.round(v / step) * step));
      range.value = v;
      box.value = v;
      store.call('number', 'set_value', id, { value: v }).catch(() => {});
    };
    range.addEventListener('input', () => { box.value = range.value; });
    range.addEventListener('change', () => commit(range.value));
    box.addEventListener('change', () => commit(box.value));
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') box.blur(); });
    cleanup.push(store.watch(id, (s) => {
      if (document.activeElement === range || document.activeElement === box) return;
      range.value = s?.state;
      box.value = s?.state ?? '';
      range.disabled = box.disabled = !isAvailable(s);
    }));
    // Quick choices, and a warning when the step is so big one press spins the camera.
    const warn = h('small', { class: 'cam-warn', hidden: true }, 'Çok büyük: tek basışta kamera çok döner. 15–30° önerilir.');
    const quick = [5, 15, 30, 45].filter((v) => v >= min && v <= max).map((v) => {
      const b = h('button', { type: 'button', class: 'chip cam-step' }, `${v}°`);
      b.addEventListener('click', () => commit(v));
      return b;
    });
    cleanup.push(store.watch(id, (s) => { warn.hidden = !(Number(s?.state) > 90); }));
    return h('div', { class: 'cam-row cam-row-num' },
      h('span', { class: 'cam-row-label' }, label, warn),
      h('span', { class: 'cam-range' }, ...quick, range, box, h('span', { class: 'cam-num' }, a.unit_of_measurement || '°')));
  }
  if (dom === 'button') {
    const risky = /format|reboot|restart/.test(textOf(id));
    const b = h('button', { type: 'button', class: `btn small${/format/.test(textOf(id)) ? ' danger' : ''}` }, risky ? 'Çalıştır' : 'Bas');
    b.addEventListener('click', () => {
      if (/format/.test(textOf(id)) && !confirm('Kameranın hafıza kartındaki bütün kayıtlar silinsin mi? Geri alınamaz.')) return;
      if (/reboot|restart/.test(textOf(id)) && !confirm('Kamera yeniden başlasın mı? Bir dakika kadar görüntü olmaz.')) return;
      store.press(id).then(() => toast(`${label}: tamam`)).catch(() => {});
    });
    return row(b);
  }
  if (dom === 'binary_sensor' || dom === 'sensor') {
    const val = h('span', { class: 'cam-val' });
    cleanup.push(store.watch(id, (s) => {
      if (!s || !isAvailable(s)) { val.textContent = '–'; return; }
      if (dom === 'binary_sensor') val.textContent = s.state === 'on' ? `Var · ${relTime(s.last_changed)}` : `Yok · ${relTime(s.last_changed)}`;
      else val.textContent = `${s.state}${s.attributes?.unit_of_measurement ? ` ${s.attributes.unit_of_measurement}` : ''}`;
    }));
    return row(val);
  }
  return null;
}

// ---- recording on the SSD --------------------------------------------------------------------------------

const recId = (cam) => `evra_cam_rec_${cam.slug}`;

// Smooth recordings. Tapo cameras send video times that jump (Wi-Fi hiccups, the camera's own clock),
// so a recording stutters, and a lost piece shows as a green smear until the next full frame. Home
// Assistant's TP-Link camera can't be told otherwise; its ONVIF picture of the same camera can:
// "use the Pi's clock for the video times" (use_wallclock_as_timestamps) and TCP (nothing lost on
// the way). Evra sets those once and records from the ONVIF main stream. Nothing is converted, so
// the Pi does no more work than before.
const recFixed = (cam) => !!settings().recFix?.[cam.slug];
function recSource(cam) {
  if (recFixed(cam) && cam.onvifCam && isAvailable(store.get(cam.onvifCam))) return cam.onvifCam;
  return cam.record;
}
async function smoothRecording(cam) {
  const b = store.backend;
  if (!cam.onvifEntry) throw new Error('ONVIF bağlı değil');
  // The answer to the options form, keeping everything else as it is.
  const answer = (schema) => {
    const out = {};
    for (const f of schema || []) {
      if (f.type === 'expandable' && Array.isArray(f.schema)) out[f.name] = answer(f.schema);
      else if (f.name === 'rtsp_transport') out[f.name] = 'tcp';
      else if (f.name === 'use_wallclock_as_timestamps') out[f.name] = true;
      else if (f.default !== undefined) out[f.name] = f.default;
    }
    return out;
  };
  let step = await b.optionsFlowStart(cam.onvifEntry);
  const flowId = step.flow_id;
  try {
    for (let i = 0; i < 4 && step.type === 'form'; i += 1) {
      if (i > 0 && step.errors && Object.keys(step.errors).length) break;
      step = await b.optionsFlowSubmit(flowId, answer(step.data_schema));
    }
  } catch (e) { b.optionsFlowAbort(flowId); throw e; }
  if (step.type !== 'create_entry') {
    if (step.type === 'form') b.optionsFlowAbort(flowId);
    throw new Error(Object.values(step.errors || {})[0] || step.reason || 'ayar kaydedilemedi');
  }
  // ONVIF reads these when it starts: start it again (only ONVIF; the camera's picture comes back in seconds).
  await b.reloadEntry(cam.onvifEntry).catch(() => {});
  await saveData(KEY, { ...settings(), recFix: { ...(settings().recFix || {}), [cam.slug]: true } });
  if (recAutomation(cam)) await setMotionRecording(cam, true, settings().clipSecs);
}
function smoothRow(cam) {
  const msg = h('p', { class: 'small cn-msg', hidden: true });
  if (recFixed(cam) && cam.onvifCam) {
    return h('p', { class: 'small cn-msg ok' }, 'Akıcı kayıt açık: kayıtlar ONVIF ana görüntüsünden, Ana Sistem’in saatiyle alınıyor (takılma ve yeşil kare olmaz).');
  }
  if (!cam.onvifEntry) {
    return h('p', { class: 'muted small' }, 'Kayıtlar takılıyor ya da arada yeşil oluyorsa: önce aşağıdaki “Hareket algılamayı bağla” (ONVIF) ile bağlayın; sonra burada “Kayıtları akıcı yap” çıkar.');
  }
  const btn = h('button', { class: 'btn primary small', type: 'button' }, 'Kayıtları akıcı yap');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    msg.hidden = false; msg.className = 'small cn-msg'; msg.textContent = 'Ayarlanıyor…';
    try {
      await smoothRecording(cam);
      msg.className = 'small cn-msg ok';
      msg.textContent = 'Tamam. Bundan sonraki kayıtlar akıcı olur (eski kayıtlar değişmez).';
      toast(`${cam.name}: kayıtlar akıcı`);
    } catch (e) {
      msg.className = 'small cn-msg bad';
      msg.textContent = `Olmadı: ${e.message}`;
      btn.disabled = false;
    }
  });
  return h('div', { class: 'cam-smooth' },
    h('p', { class: 'small' }, 'Kayıtlar takılıyor ya da arada yeşil kareler mi var? Tek dokunuşla düzeltilir: Ana Sistem kaydı kameranın ONVIF görüntüsünden, kendi saatiyle ve kayıpsız (TCP) alır. Görüntü dönüştürülmez; Ana Sistem’i yormaz.'),
    btn, msg);
}
const recAutomation = (cam) => store.all('automation').find((s) => s.attributes?.id === recId(cam)) || null;

async function setMotionRecording(cam, on, secs) {
  if (!on) { await store.backend.deleteAutomation(recId(cam)); return; }
  // A photo first: it makes the camera's folder and shows the Pi may write there.
  await store.backend.callService('camera', 'snapshot', { filename: `${DIR}/${cam.slug}/foto_${STAMP}.jpg` }, { entity_id: cam.view });
  await store.backend.saveAutomation(recId(cam), {
    alias: `Evra · ${cam.name}: hareket olunca kaydet`,
    description: 'Evra Kameralar: hareket görülünce kamerayı Ana Sistem’in diskine kaydeder (/media/evra-kamera). Evra uygulamasından açılıp kapatılır.',
    mode: 'single',
    triggers: [{ trigger: 'state', entity_id: cam.motion, to: 'on' }],
    conditions: [
      cam.privacy ? { condition: 'state', entity_id: cam.privacy, state: 'off' } : null,
      settings().recAway ? { condition: 'template', value_template: AWAY_TEMPLATE } : null,
    ].filter(Boolean),
    actions: [
      { action: 'camera.record', target: { entity_id: recSource(cam) }, data: { filename: `${DIR}/${cam.slug}/${STAMP}.mp4`, duration: secs } },
      { delay: { seconds: secs } },
    ],
  });
}

function recordCard(cam, cleanup) {
  const hint = h('p', { class: 'muted small' });
  const sw = toggle('Hareket olunca Ana Sistem’e kaydet', async (on) => {
    if (!live()) { toast('Örnek evde kayıt yapılmaz'); throw new Error('demo'); }
    if (!cam.motion.length) { toast('Önce aşağıdan “Hareket algılamayı bağla” ile kameranın hareket olaylarını bağlayın.', 'error'); throw new Error('no motion'); }
    try {
      await setMotionRecording(cam, on, settings().clipSecs);
      toast(on ? 'Hareket kaydı açıldı' : 'Hareket kaydı kapatıldı');
    } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); throw e; }
  });
  cleanup.push(store.watch(store.all('automation').map((s) => s.entity_id), () => sw.set(!!recAutomation(cam), !live())));

  const secsSel = h('select', { 'aria-label': 'Kayıt uzunluğu' }, [15, 30, 60, 120].map((n) => h('option', { value: n }, `${n} saniye`)));
  const daysSel = h('select', { 'aria-label': 'Kayıtları ne kadar tut' }, [[3, '3 gün'], [7, '1 hafta'], [14, '2 hafta'], [30, '1 ay'], [0, 'Silme (disk dolabilir)']].map(([v, t]) => h('option', { value: v }, t)));
  const paint = () => { const s = settings(); secsSel.value = String(s.clipSecs); daysSel.value = String(s.retainDays); };
  paint();
  loadData(KEY).then(paint).catch(() => {});
  secsSel.addEventListener('change', async () => {
    const clipSecs = Number(secsSel.value);
    await saveData(KEY, { ...settings(), clipSecs });
    // The automation carries the length: write it again.
    if (recAutomation(cam)) setMotionRecording(cam, true, clipSecs).catch((e) => toast(`Olmadı: ${e.message}`, 'error'));
  });
  daysSel.addEventListener('change', async () => {
    await saveData(KEY, { ...settings(), retainDays: Number(daysSel.value) });
    pruneCameraClips().catch(() => {});
  });
  // Only while nobody is home (as "Evde kim var" sees it).
  const awaySw = toggle('Yalnızca evde kimse yokken kaydet', async (on) => {
    if (on && !presenceNow().tracked) { toast('Önce Ayarlar → Ev → “Evde kim var”da telefonları bağlayın; yoksa Evra evin boş olduğunu bilemez.', 'error'); throw new Error('no phones'); }
    await saveData(KEY, { ...settings(), recAway: on });
    if (recAutomation(cam)) await setMotionRecording(cam, true, settings().clipSecs).catch((e) => toast(`Olmadı: ${e.message}`, 'error'));
  });
  awaySw.set(!!settings().recAway, !live());
  loadData(KEY).then(() => awaySw.set(!!settings().recAway, !live())).catch(() => {});

  const disk = h('p', { class: 'muted small' });
  if (live() && store.backend.systemInfo) {
    store.backend.systemInfo().then((i) => {
      if (i?.disk_total) disk.textContent = `Ana Sistem diski: ${Math.round(i.disk_used)} / ${Math.round(i.disk_total)} GB dolu. ${settings().clipSecs} saniyelik bir kayıt yaklaşık ${Math.max(2, Math.round(settings().clipSecs * 0.25))} MB.`;
    }).catch(() => {});
  }
  hint.textContent = 'Kayıtlar evde, Ana Sistem’in SSD’sinde durur; buluta gitmez. Kameraya bir microSD kart da takarsanız Tapo kendi kopyasını da tutar: biri bozulursa öteki kalır.';

  return card({ title: 'Kayıt (Ana Sistem’in SSD’si)', iconName: 'film', className: 'cam-record' },
    h('div', { class: 'cam-rows' },
      h('div', { class: 'cam-row' }, h('span', { class: 'cam-row-label' }, 'Hareket olunca kaydet'), sw),
      h('div', { class: 'cam-row' }, h('span', { class: 'cam-row-label' }, 'Yalnızca evde kimse yokken', h('small', { class: 'muted cam-row-hint' }, presenceLine())), awaySw),
      h('div', { class: 'cam-row' }, h('span', { class: 'cam-row-label' }, 'Kayıt uzunluğu'), secsSel),
      h('div', { class: 'cam-row' }, h('span', { class: 'cam-row-label' }, 'Kayıtları tut'), daysSel)),
    smoothRow(cam),
    live() && (!cam.motion.length || (!cam.onvifEntry && /tp-?link|tapo/i.test(`${cam.device?.manufacturer || ''} ${cam.device?.model || ''}`))) ? motionConnect(cam) : null,
    disk, hint,
    h('details', { class: 'cam-tech' }, h('summary', null, '7/24 kayıt ve yapay zekâ ile insan algılama'),
      h('p', { class: 'muted small' }, 'Kesintisiz kayıt için Ana Sistem’e Frigate eklentisi kurulur: görüntüyü sürekli SSD’ye yazar, eski kayıtları kendisi siler, insan/araç/hayvanı ayırt eder. Frigate kuruluysa kayıtları aşağıda “Frigate” düğmesiyle açılır. Kurulumu KURULUM.md’de “Kamera” bölümünde.')));
}

// Deletes clips and photos older than the chosen number of days. Runs from every open Evra (wall
// panels keep it going); file names carry the time they were made.
export async function pruneCameraClips() {
  const b = store.backend;
  if (b?.mode !== 'live' || !b.browseMedia) return;
  const data = (await loadData(KEY).catch(() => null)) || {};
  const days = data.retainDays ?? DEFAULTS.retainDays;
  if (!days) return;
  const cutoff = Date.now() - days * 864e5;
  let root;
  try { root = await b.browseMedia(MEDIA); } catch { return; } // nothing recorded yet
  for (const dir of root?.children || []) {
    if (!dir.can_expand) continue;
    const list = await b.browseMedia(dir.media_content_id).catch(() => null);
    for (const f of list?.children || []) {
      const t = fileTime(f.title);
      if (t && t < cutoff) await b.removeMedia(f.media_content_id).catch(() => {});
    }
  }
}
let housekeeping = null;
export function startCameraHousekeeping() {
  if (housekeeping) return;
  let first = true;
  store.onStatus((s) => {
    if (!first || s.state !== 'connected' || s.mode !== 'live') return;
    first = false;
    setTimeout(() => { if (store.all('camera').length) pruneCameraClips().catch(() => {}); }, 60000);
  });
  housekeeping = setInterval(() => { if (store.all('camera').length) pruneCameraClips().catch(() => {}); }, 6 * 3600e3);
}

function fileTime(name) {
  const m = /(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/.exec(name || '');
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : null;
}

// ---- the saved clips and photos ---------------------------------------------------------------------------

function clipsCard(cam, cleanup) {
  const roll = h('div', { class: 'cam-roll' });
  const crumbs = h('div', { class: 'cam-crumbs' });
  const more = h('button', { type: 'button', class: 'btn small ghost', hidden: true }, 'Daha fazla göster');
  const frigateBtn = h('button', { type: 'button', class: 'btn small ghost', hidden: true }, icon('film', 16), 'Frigate');
  const refreshBtn = h('button', { type: 'button', class: 'icon-btn', title: 'Yenile', 'aria-label': 'Yenile' }, icon('refresh', 16));
  const mine = `${MEDIA}/${cam.slug}`;
  const back = h('button', { type: 'button', class: 'btn small ghost', hidden: true }, icon('camera', 16), 'Bu kameranın kayıtları');
  const selectBtn = h('button', { type: 'button', class: 'btn small', hidden: true }, icon('check', 16), 'Seç');
  const allBtn = h('button', { type: 'button', class: 'btn small ghost', hidden: true }, 'Tümünü seç');
  const delSel = h('button', { type: 'button', class: 'btn small danger', hidden: true }, icon('trash', 16), 'Sil');
  const delAll = h('button', { type: 'button', class: 'btn small ghost danger-text', hidden: true }, icon('trash', 16), 'Tüm kayıtları sil');
  const home = () => [{ id: MEDIA, title: 'Evra kayıtları' }, { id: mine, title: cam.area ? `${cam.name} · ${cam.area}` : cam.name }];
  let path = home();
  let shown = 60;
  let kids = [];
  let selecting = false;
  const picked = new Set();
  // Photos load their picture only when they scroll into view, so a long roll stays smooth on a wall panel.
  let seen = null;
  const watchPhoto = (img, k) => {
    if (!('IntersectionObserver' in window)) { fillPhoto(img, k); return; }
    seen ||= new IntersectionObserver((entries) => entries.forEach((e) => {
      if (!e.isIntersecting) return;
      seen.unobserve(e.target);
      fillPhoto(e.target, e.target._clip);
    }), { rootMargin: '200px' });
    img._clip = k;
    seen.observe(img);
  };
  const fillPhoto = (img, k) => store.backend.resolveMedia(k.media_content_id).then((r) => { img.src = r.url; }).catch(() => {});
  cleanup.push(() => seen?.disconnect());

  const deletable = (k) => k.media_content_id.startsWith('media-source://media_source/local/') && k.can_play;
  const isPhoto = (k) => /\.jpe?g$|\.png$/i.test(k.title) || k.media_class === 'image';
  const whenOf = (k) => {
    const t = fileTime(k.title);
    return t ? new Date(t).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : k.title;
  };
  const dayOf = (t) => {
    if (!t) return 'Diğer';
    const d = new Date(t), today = new Date();
    const days = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / 864e5);
    return days === 0 ? 'Bugün' : days === 1 ? 'Dün' : d.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' });
  };

  const paintBar = () => {
    const anyDel = kids.some(deletable);
    selectBtn.hidden = !anyDel;
    selectBtn.replaceChildren(icon(selecting ? 'close' : 'check', 16), selecting ? 'Bitti' : 'Seç');
    allBtn.hidden = !selecting;
    allBtn.textContent = picked.size && picked.size === kids.filter(deletable).length ? 'Seçimi kaldır' : 'Tümünü seç';
    delSel.hidden = !selecting;
    delSel.disabled = !picked.size;
    delSel.replaceChildren(icon('trash', 16), `Sil (${picked.size})`);
    delAll.hidden = selecting || !anyDel;
    roll.classList.toggle('selecting', selecting);
  };

  const load = async () => {
    const b = store.backend;
    picked.clear();
    if (!live() || !b?.browseMedia) { kids = []; paintBar(); roll.replaceChildren(h('p', { class: 'muted small' }, 'Örnek evde kayıt yok. Ana Sistem’e bağlanınca kameranın kayıtları burada listelenir.')); return; }
    const here = path[path.length - 1];
    back.hidden = here.id === mine || (path.length === 1 && here.id === MEDIA);
    crumbs.replaceChildren(...path.map((p, i) => {
      const a = h('button', { type: 'button', class: 'link-btn' }, p.title);
      a.addEventListener('click', () => { path = path.slice(0, i + 1); shown = 60; selecting = false; load(); });
      return i ? [' › ', a] : a;
    }).flat());
    roll.replaceChildren(h('p', { class: 'muted small' }, 'Yükleniyor…'));
    let res;
    try { res = await b.browseMedia(here.id); } catch { res = null; }
    kids = [...(res?.children || [])];
    if (here.id.startsWith(MEDIA)) kids.sort((a, c) => (fileTime(c.title) || 0) - (fileTime(a.title) || 0));
    paintBar();
    if (!kids.length) {
      more.hidden = true;
      const where = h('p', { class: 'muted small' }, `Ana Sistem’deki klasör: ${here.id.startsWith(MEDIA) ? here.id.replace('media-source://media_source/local', '/media') : here.id}`);
      if (here.id !== mine) { roll.replaceChildren(h('p', { class: 'muted small' }, res ? 'Bu klasör boş.' : 'Bu klasör açılamadı.'), where); return; }
      // This camera has nothing yet: show what other folders have (another camera, an older name).
      const others = ((await b.browseMedia(MEDIA).catch(() => null))?.children || []).filter((k) => k.can_expand && k.media_content_id !== mine);
      roll.replaceChildren(h('p', { class: 'muted small' }, 'Bu kameranın henüz kaydı yok. “Fotoğraf çek”, “kaydet” ya da hareket kaydıyla ilk kayıt burada görünür.'), where,
        ...(others.length ? [h('p', { class: 'muted small' }, 'Diğer kayıt klasörleri:'), h('div', { class: 'cam-roll-grid' }, others.map((k) => tile(k)))] : []));
      return;
    }
    draw();
  };

  // The roll: newest first, grouped by day.
  const draw = () => {
    seen?.disconnect();
    const groups = new Map();
    for (const k of kids.slice(0, shown)) {
      const day = k.can_expand ? 'Klasörler' : dayOf(fileTime(k.title));
      if (!groups.has(day)) groups.set(day, []);
      groups.get(day).push(k);
    }
    roll.replaceChildren(...[...groups].map(([day, list]) => h('section', { class: 'cam-roll-day' },
      h('h4', null, day, h('span', { class: 'muted' }, ` · ${list.length}`)),
      h('div', { class: 'cam-roll-grid' }, list.map((k) => tile(k))))));
    more.hidden = kids.length <= shown;
  };

  const tile = (k) => {
    const t = fileTime(k.title);
    const photo = isPhoto(k);
    const thumb = k.thumbnail && !k.thumbnail.startsWith('/') ? h('img', { src: k.thumbnail, alt: '', loading: 'lazy', decoding: 'async' }) : null;
    let pic = thumb;
    if (!pic && photo && deletable(k)) { pic = h('img', { alt: '', decoding: 'async' }); watchPhoto(pic, k); }
    const time = t ? new Date(t).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }) : k.title;
    const btn = h('button', { type: 'button', class: `cam-tile${picked.has(k.media_content_id) ? ' picked' : ''}`, 'aria-label': `${k.can_expand ? 'Klasör' : photo ? 'Fotoğraf' : 'Video'} ${k.can_expand ? k.title : whenOf(k)}` },
      h('span', { class: 'cam-tile-pic' }, icon(k.can_expand ? 'folder' : photo ? 'camera' : 'film', 26), pic), // the icon shows until the picture arrives
      !k.can_expand && !photo ? h('span', { class: 'cam-tile-badge' }, icon('play', 12)) : null,
      h('span', { class: 'cam-tile-time' }, k.can_expand ? k.title : time),
      deletable(k) ? h('span', { class: 'cam-tile-check', 'aria-hidden': 'true' }, icon('check', 14)) : null);
    if (deletable(k)) btn.setAttribute('aria-pressed', String(picked.has(k.media_content_id)));
    btn.addEventListener('click', () => {
      if (k.can_expand) { path = [...path, { id: k.media_content_id, title: k.title }]; shown = 60; selecting = false; load(); return; }
      if (selecting) {
        if (!deletable(k)) return;
        const on = !picked.has(k.media_content_id);
        if (on) picked.add(k.media_content_id); else picked.delete(k.media_content_id);
        btn.classList.toggle('picked', on);
        btn.setAttribute('aria-pressed', String(on));
        paintBar();
        return;
      }
      const items = kids.filter((x) => !x.can_expand);
      play(items, items.indexOf(k), { whenOf, onDelete: load });
    });
    return btn;
  };

  const removeMany = async (ids, label) => {
    if (!ids.length || !confirm(`${label} silinsin mi? Bu geri alınamaz.`)) return;
    const btns = [delSel, delAll, selectBtn, allBtn];
    btns.forEach((x) => { x.disabled = true; });
    let failed = 0;
    for (let i = 0; i < ids.length; i++) {
      delSel.lastChild.textContent = `Siliniyor ${i + 1}/${ids.length}`;
      try { await store.backend.removeMedia(ids[i]); } catch { failed++; }
    }
    btns.forEach((x) => { x.disabled = false; });
    toast(failed ? `${ids.length - failed} kayıt silindi, ${failed} kayıt silinemedi.` : `${ids.length} kayıt silindi.`, failed ? 'error' : undefined);
    selecting = false;
    load();
  };

  selectBtn.addEventListener('click', () => { selecting = !selecting; picked.clear(); draw(); paintBar(); });
  allBtn.addEventListener('click', () => {
    const all = kids.filter(deletable).map((k) => k.media_content_id);
    if (picked.size === all.length) picked.clear(); else all.forEach((id) => picked.add(id));
    if (shown < kids.length && picked.size) shown = kids.length; // show everything that is selected
    draw(); paintBar();
  });
  delSel.addEventListener('click', () => removeMany([...picked], `${picked.size} kayıt`));
  delAll.addEventListener('click', () => {
    const all = kids.filter(deletable).map((k) => k.media_content_id);
    removeMany(all, `Bu klasördeki ${all.length} kaydın hepsi`);
  });
  more.addEventListener('click', () => { shown += 60; draw(); });
  refreshBtn.addEventListener('click', load);
  frigateBtn.addEventListener('click', () => { path = [{ id: 'media-source://frigate', title: 'Frigate' }]; shown = 60; selecting = false; load(); });
  const onNew = () => { if (path[path.length - 1].id === mine && !selecting) load(); };
  window.addEventListener('evra-cam-clips', onNew);
  cleanup.push(() => window.removeEventListener('evra-cam-clips', onNew));
  // Frigate (if installed) shows up among the media sources.
  if (live() && store.backend.browseMedia) {
    store.backend.browseMedia('media-source://').then((r) => {
      if ((r?.children || []).some((c) => /frigate/.test(c.media_content_id))) frigateBtn.hidden = false;
    }).catch(() => {});
  }
  back.addEventListener('click', () => { path = home(); shown = 60; selecting = false; load(); });
  load();
  return card({ title: 'Kamera makarası', iconName: 'film', className: 'cam-clips-card', extra: refreshBtn },
    h('div', { class: 'cam-clip-tools' }, back, frigateBtn, selectBtn, allBtn, delSel, delAll), crumbs, roll, more);
}

// The player: one clip or photo at a time, with the previous/next ones a swipe or an arrow key away.
async function play(items, index, { whenOf, onDelete }) {
  let i = index;
  const title = h('strong');
  const stage = h('div', { class: 'cam-player-stage' });
  const close = h('button', { type: 'button', class: 'icon-btn cam-player-x', 'aria-label': 'Kapat', title: 'Kapat' }, icon('close', 20));
  const save = h('a', { class: 'btn small', target: '_blank', rel: 'noopener' }, icon('download', 16), 'İndir');
  const del = h('button', { type: 'button', class: 'btn small ghost danger-text' }, icon('trash', 16), 'Sil');
  const prev = h('button', { type: 'button', class: 'icon-btn cam-player-nav prev', 'aria-label': 'Önceki (daha yeni)', title: 'Önceki' }, icon('left', 22));
  const next = h('button', { type: 'button', class: 'icon-btn cam-player-nav next', 'aria-label': 'Sonraki (daha eski)', title: 'Sonraki' }, icon('right', 22));
  const count = h('span', { class: 'muted small' });
  const box = h('div', { class: 'cam-player', role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'cam-player-box' }, h('div', { class: 'cam-player-head' }, title, count, save, del, close), h('div', { class: 'cam-player-body' }, prev, stage, next)));
  let deleted = false;
  const show = async () => {
    const item = items[i];
    const when = whenOf(item);
    title.textContent = when;
    box.setAttribute('aria-label', when);
    count.textContent = `${i + 1} / ${items.length}`;
    prev.disabled = i <= 0;
    next.disabled = i >= items.length - 1;
    del.hidden = !item.media_content_id.startsWith('media-source://media_source/local/');
    stage.querySelector('video')?.pause();
    stage.replaceChildren(h('p', { class: 'muted small' }, 'Yükleniyor…'));
    let src;
    try { src = await store.backend.resolveMedia(item.media_content_id); } catch (e) { stage.replaceChildren(h('p', { class: 'muted small' }, `Açılamadı: ${e.message}`)); return; }
    if (items[i] !== item) return; // moved on meanwhile
    const isImg = /^image\//.test(src.mime_type || '') || /\.jpe?g|\.png/i.test(src.url);
    stage.replaceChildren(isImg ? h('img', { src: src.url, alt: when }) : h('video', { src: src.url, controls: true, autoplay: true, playsinline: true }));
    save.href = src.url;
    save.download = item.title;
  };
  const go = (d) => { const j = i + d; if (j < 0 || j >= items.length) return; i = j; show(); };
  const shut = () => {
    const v = stage.querySelector('video');
    if (v) { v.pause(); v.removeAttribute('src'); }
    box.remove();
    document.removeEventListener('keydown', keys);
    if (deleted) onDelete?.();
  };
  const keys = (e) => {
    if (e.key === 'Escape') shut();
    else if (e.key === 'ArrowLeft') go(-1);
    else if (e.key === 'ArrowRight') go(1);
  };
  let x0 = null;
  stage.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0;
    x0 = null;
    if (Math.abs(dx) > 50) go(dx > 0 ? -1 : 1);
  });
  prev.addEventListener('click', () => go(-1));
  next.addEventListener('click', () => go(1));
  del.addEventListener('click', async () => {
    const item = items[i];
    if (!confirm(`${whenOf(item)} kaydı silinsin mi?`)) return;
    try { await store.backend.removeMedia(item.media_content_id); } catch (e) { toast(`Silinemedi: ${e.message}`, 'error'); return; }
    deleted = true;
    items.splice(i, 1);
    if (!items.length) { shut(); return; }
    i = Math.min(i, items.length - 1);
    show();
  });
  close.addEventListener('click', shut);
  box.addEventListener('click', (e) => { if (e.target === box) shut(); });
  document.addEventListener('keydown', keys);
  document.body.append(box);
  close.focus();
  show();
}
