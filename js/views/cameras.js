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

const KEY = 'cameras';
const DIR = '/media/evra-kamera';
const MEDIA = 'media-source://media_source/local/evra-kamera';
const STAMP = "{{ now().strftime('%Y-%m-%d_%H-%M-%S') }}";
const DEFAULTS = { clipSecs: 30, retainDays: 14 };
const settings = () => ({ ...DEFAULTS, ...(cachedData(KEY) || {}) });

const live = () => store.backend?.mode === 'live';
const domainOf = (id) => id.split('.')[0];
const textOf = (id) => {
  const e = store.entities.get(id);
  const s = store.get(id);
  return `${id} ${e?.original_name || ''} ${e?.translation_key || ''} ${s?.attributes?.friendly_name || ''}`.toLowerCase().replace(/[\s-]+/g, '_');
};

// ---- which cameras, and what each one can do ----------------------------------------------------

// One entry per camera device. Some integrations give a camera two streams (HD and SD): the small
// one is watched (less work for the Pi), the big one recorded.
export function cameraList() {
  const byDevice = new Map();
  for (const s of store.all('camera')) {
    const e = store.entities.get(s.entity_id);
    if (e?.disabled_by || e?.hidden_by) continue;
    const key = e?.device_id || s.entity_id;
    if (!byDevice.has(key)) byDevice.set(key, []);
    byDevice.get(key).push(s.entity_id);
  }
  return [...byDevice.entries()].map(([key, ids]) => {
    const device = store.devices.get(key) || null;
    const pref = (re) => ids.find((i) => re.test(textOf(i))) || ids[0];
    const view = pref(/(^|_)(sd|sub|low|minor)(_|$)/);
    const record = pref(/(^|_)(hd|main|high)(_|$)/);
    const others = device ? [...store.entities.values()].filter((e) => e.device_id === device.id && !e.disabled_by && !ids.includes(e.entity_id)).map((e) => e.entity_id) : [];
    const name = device ? deviceName(device) : store.get(view)?.attributes?.friendly_name || view;
    const area = areaName(entityArea(view));
    return { key, slug: view.split('.')[1], device, ids, view, record, others, name, area, ...parts(others) };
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
  return { ptz, preset, privacy, motion };
}

// Turkish names for the controls Tapo cameras have; anything else keeps its own name.
const LABELS = [
  [/privacy/, 'Gizlilik modu (görüntü ve kayıt durur)'],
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
  let drawn = '';

  const draw = () => {
    const cams = cameraList();
    const sig = cams.map((c) => `${c.key}:${c.ids.join()}:${c.others.length}`).join('|') + `|${picked}`;
    if (sig === drawn) return;
    drawn = sig;
    for (const fn of inner.splice(0)) { try { fn(); } catch { /* ignore */ } }
    if (!cams.length) { wrap.replaceChildren(emptyCard()); return; }
    const cam = cams.find((c) => c.ids.includes(picked) || c.key === picked) || cams[0];
    const chips = cams.length > 1 ? h('div', { class: 'cam-chips', role: 'tablist' }, cams.map((c) => {
      const b = h('button', { type: 'button', class: `chip${c === cam ? ' active' : ''}`, role: 'tab', 'aria-selected': String(c === cam) }, icon('camera', 16), c.area ? `${c.name} · ${c.area}` : c.name);
      b.addEventListener('click', () => { picked = c.view; history.replaceState(null, '', `#/cameras/${c.view}`); draw(); });
      return b;
    })) : null;
    wrap.replaceChildren(...[chips, liveCard(cam, inner), controlsCard(cam, inner), recordCard(cam, inner), clipsCard(cam, inner)].filter(Boolean));
  };
  const inner = [];
  cleanup.push(() => { for (const fn of inner.splice(0)) { try { fn(); } catch { /* ignore */ } } });
  cleanup.push(store.onRegistry(draw));
  // A camera that appears after connecting (states come after the registry).
  const t = setInterval(draw, 3000);
  cleanup.push(() => clearInterval(t));
  loadData(KEY).catch(() => {});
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

function liveCard(cam, cleanup) {
  const img = h('img', { class: 'cam-img', alt: `${cam.name} canlı görüntü` });
  const note = h('div', { class: 'cam-note', hidden: true });
  const stamp = h('span', { class: 'cam-stamp' });
  const fullBtn = h('button', { type: 'button', class: 'cam-over-btn', title: 'Tam ekran', 'aria-label': 'Tam ekran' }, icon('expand', 18));
  const frame = h('div', { class: 'cam-frame' }, img, note, stamp, fullBtn);
  fullBtn.addEventListener('click', () => {
    if (document.fullscreenElement) { document.exitFullscreen?.(); return; }
    if (frame.requestFullscreen) frame.requestFullscreen().catch(() => frame.classList.toggle('cam-full'));
    else frame.classList.toggle('cam-full'); // iPhone: no element full screen
  });

  // The live picture: Home Assistant's MJPEG stream in an <img> (works in every browser, no player).
  // If the stream fails it falls back to a still picture every 2 seconds. It stops while the app is in
  // the background, so the Pi doesn't keep converting video nobody watches.
  let mode = 'stream';
  let still = null;
  let retry = null;
  const url = (path) => {
    const tok = store.get(cam.view)?.attributes?.access_token;
    return tok ? `${store.backend.hassUrl}/api/${path}/${cam.view}?token=${tok}` : null;
  };
  const stop = () => { clearInterval(still); still = null; clearTimeout(retry); img.removeAttribute('src'); };
  const start = () => {
    stop();
    const s = store.get(cam.view);
    const privacy = cam.privacy && store.get(cam.privacy)?.state === 'on';
    const why = !live() ? 'Örnek ev: Ana Sistem’e bağlanınca burada canlı görüntü olur.'
      : !s || !isAvailable(s) ? 'Kameraya ulaşılamıyor. Kameranın fişini ve Wi-Fi’ını kontrol edin.'
        : privacy ? 'Gizlilik modu açık: kamera görüntü almıyor ve kaydetmiyor.'
          : document.hidden ? '' : null;
    note.hidden = !why;
    note.textContent = why || '';
    frame.classList.toggle('off', !!why);
    if (why !== null) return;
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
    retry = setTimeout(() => { mode = 'stream'; start(); }, 15000);
  });
  const vis = () => start();
  document.addEventListener('visibilitychange', vis);
  cleanup.push(() => { document.removeEventListener('visibilitychange', vis); stop(); });
  const clock = setInterval(() => { stamp.textContent = new Date().toLocaleTimeString('tr-TR'); }, 1000);
  cleanup.push(() => clearInterval(clock));
  let lastKey = '';
  cleanup.push(store.watch([cam.view, cam.privacy].filter(Boolean), () => {
    const s = store.get(cam.view);
    const k = `${s?.state}|${cam.privacy ? store.get(cam.privacy)?.state : ''}|${!!s?.attributes?.access_token}`;
    if (k !== lastKey) { lastKey = k; mode = 'stream'; start(); }
  }));

  // Turning the camera: the pad, and the positions saved in the Tapo app.
  const press = (id) => store.press(id).catch(() => {});
  const dirBtn = (dir, ic, label) => {
    const id = cam.ptz[dir];
    const b = h('button', { type: 'button', class: `ir-btn round cam-${dir}`, 'aria-label': label, title: label, disabled: !id }, icon(ic, 22));
    if (id) b.addEventListener('click', () => press(id));
    return b;
  };
  const hasPtz = Object.keys(cam.ptz).length > 0;
  const pad = hasPtz ? h('div', { class: 'cam-pad' },
    dirBtn('up', 'up', 'Yukarı'), dirBtn('left', 'left', 'Sola'), h('span', { class: 'cam-pad-mid' }, icon('camera', 18)), dirBtn('right', 'right', 'Sağa'), dirBtn('down', 'down', 'Aşağı')) : null;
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
    try {
      await store.backend.callService('camera', 'snapshot', { filename: `${DIR}/${cam.slug}/foto_${STAMP}.jpg` }, { entity_id: cam.view });
      toast('Fotoğraf Ana Sistem’e kaydedildi');
      window.dispatchEvent(new CustomEvent('evra-cam-clips'));
    } catch (e) { toast(`Fotoğraf kaydedilemedi: ${e.message}`, 'error'); } finally { photoBtn.disabled = false; }
  });
  const recBtn = h('button', { type: 'button', class: 'btn small' }, h('span', { class: 'cam-rec-dot' }), `${settings().clipSecs} sn kaydet`);
  recBtn.addEventListener('click', async () => {
    if (!live()) { toast('Örnek evde kayıt yapılmaz'); return; }
    const secs = settings().clipSecs;
    recBtn.disabled = true;
    try {
      await recordNow(cam, secs);
      toast(`Kaydediliyor: ${secs} saniye. Bitince “Kayıtlar”da görünür.`);
      setTimeout(() => window.dispatchEvent(new CustomEvent('evra-cam-clips')), (secs + 8) * 1000);
    } catch (e) { toast(`Kayıt başlamadı: ${e.message}`, 'error'); } finally { setTimeout(() => { recBtn.disabled = false; }, secs * 1000); }
  });
  let privSw = null;
  if (cam.privacy) {
    privSw = toggle('Gizlilik modu', (on) => store.call('switch', on ? 'turn_on' : 'turn_off', cam.privacy));
    cleanup.push(store.watch(cam.privacy, (s) => privSw.set(s?.state === 'on', !isAvailable(s))));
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

  return card({ title: cam.area ? `${cam.name} · ${cam.area}` : cam.name, iconName: 'camera', className: 'cam-card' },
    frame,
    h('div', { class: 'cam-under' },
      pad,
      h('div', { class: 'cam-actions' },
        presetSel,
        h('div', { class: 'cam-btns' }, photoBtn, recBtn),
        privSw ? h('label', { class: 'mini-toggle' }, privSw, h('span', null, 'Gizlilik modu')) : null,
        motionLine,
        !hasPtz && live() ? h('p', { class: 'muted small' }, 'Bu kameranın döndürme düğmeleri Home Assistant’ta görünmüyor (sabit kamera ya da entegrasyon vermiyor).') : null)));
}

function recordNow(cam, secs) {
  return store.backend.callService('camera', 'record', { filename: `${DIR}/${cam.slug}/${STAMP}.mp4`, duration: secs }, { entity_id: cam.record });
}

// ---- the camera's own settings ---------------------------------------------------------------------------

const SKIP_DOMAINS = new Set(['update', 'event', 'image', 'media_player', 'camera']);
function controlsCard(cam, cleanup) {
  const used = new Set([...Object.values(cam.ptz), cam.preset, cam.privacy, ...cam.motion].filter(Boolean));
  const ids = cam.others.filter((i) => !used.has(i) && !SKIP_DOMAINS.has(domainOf(i)) && store.get(i));
  const main = ids.filter((i) => store.entities.get(i)?.entity_category !== 'diagnostic');
  const tech = ids.filter((i) => store.entities.get(i)?.entity_category === 'diagnostic');
  if (!main.length && !tech.length) return null;
  const order = (i) => ({ switch: 0, select: 1, siren: 2, light: 2, number: 3, binary_sensor: 4, sensor: 5, button: 6 }[domainOf(i)] ?? 7);
  const rows = (list) => list.sort((a, b) => order(a) - order(b)).map((i) => controlRow(i, cam, cleanup)).filter(Boolean);
  return card({ title: 'Kamera ayarları', iconName: 'gear', className: 'cam-settings' },
    h('div', { class: 'cam-rows' }, rows(main)),
    tech.length ? h('details', { class: 'cam-tech' }, h('summary', null, 'Teknik bilgiler'), h('div', { class: 'cam-rows' }, rows(tech))) : null);
}

function controlRow(id, cam, cleanup) {
  const dom = domainOf(id);
  const label = labelFor(id, cam);
  const row = (ctrl) => h('div', { class: 'cam-row' }, h('span', { class: 'cam-row-label' }, label), ctrl);
  if (dom === 'switch' || dom === 'siren' || dom === 'light') {
    const sw = toggle(label, (on) => {
      if (on && dom === 'siren' && !confirm('Alarm şimdi çalsın mı? Çok yüksek seslidir.')) return Promise.reject(new Error('vazgeçildi'));
      return store.call(dom, on ? 'turn_on' : 'turn_off', id);
    });
    cleanup.push(store.watch(id, (s) => sw.set(s?.state === 'on', !isAvailable(s))));
    return row(sw);
  }
  if (dom === 'select') {
    const sel = h('select', { 'aria-label': label });
    let opts = '';
    sel.addEventListener('change', () => store.call('select', 'select_option', id, { option: sel.value }).catch(() => {}));
    cleanup.push(store.watch(id, (s) => {
      const list = s?.attributes?.options || [];
      if (list.join('|') !== opts) { opts = list.join('|'); sel.replaceChildren(...list.map((o) => h('option', { value: o }, OPTIONS[String(o).toLowerCase()] || o))); }
      sel.value = s?.state;
      sel.disabled = !isAvailable(s);
    }));
    return row(sel);
  }
  if (dom === 'number') {
    const s0 = store.get(id)?.attributes || {};
    const input = h('input', { type: 'range', min: s0.min ?? 0, max: s0.max ?? 100, step: s0.step ?? 1, 'aria-label': label });
    const out = h('output', { class: 'cam-num' });
    input.addEventListener('input', () => { out.textContent = `${input.value}${s0.unit_of_measurement ? ` ${s0.unit_of_measurement}` : ''}`; });
    input.addEventListener('change', () => store.call('number', 'set_value', id, { value: Number(input.value) }).catch(() => {}));
    cleanup.push(store.watch(id, (s) => {
      if (document.activeElement === input) return;
      input.value = s?.state;
      out.textContent = `${s?.state ?? '–'}${s?.attributes?.unit_of_measurement ? ` ${s.attributes.unit_of_measurement}` : ''}`;
      input.disabled = !isAvailable(s);
    }));
    return row(h('span', { class: 'cam-range' }, input, out));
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
    conditions: cam.privacy ? [{ condition: 'state', entity_id: cam.privacy, state: 'off' }] : [],
    actions: [
      { action: 'camera.record', target: { entity_id: cam.record }, data: { filename: `${DIR}/${cam.slug}/${STAMP}.mp4`, duration: secs } },
      { delay: { seconds: secs } },
    ],
  });
}

function recordCard(cam, cleanup) {
  const hint = h('p', { class: 'muted small' });
  const sw = toggle('Hareket olunca Ana Sistem’e kaydet', async (on) => {
    if (!live()) { toast('Örnek evde kayıt yapılmaz'); throw new Error('demo'); }
    if (!cam.motion.length) { toast('Bu kameranın hareket sensörü yok: Kamera ayarlarında “Hareket algılama”yı açın.', 'error'); throw new Error('no motion'); }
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
      h('div', { class: 'cam-row' }, h('span', { class: 'cam-row-label' }, 'Kayıt uzunluğu'), secsSel),
      h('div', { class: 'cam-row' }, h('span', { class: 'cam-row-label' }, 'Kayıtları tut'), daysSel)),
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
  const list = h('div', { class: 'cam-clips' });
  const crumbs = h('div', { class: 'cam-crumbs' });
  const more = h('button', { type: 'button', class: 'btn small ghost', hidden: true }, 'Daha fazla göster');
  const frigateBtn = h('button', { type: 'button', class: 'btn small ghost', hidden: true }, icon('film', 16), 'Frigate');
  const refreshBtn = h('button', { type: 'button', class: 'icon-btn', title: 'Yenile', 'aria-label': 'Yenile' }, icon('refresh', 16));
  const mine = `${MEDIA}/${cam.slug}`;
  const back = h('button', { type: 'button', class: 'btn small ghost', hidden: true }, icon('camera', 16), 'Bu kameranın kayıtları');
  let path = [{ id: mine, title: 'Evra kayıtları' }];
  let shown = 30;

  const load = async () => {
    const b = store.backend;
    if (!live() || !b?.browseMedia) { list.replaceChildren(h('p', { class: 'muted small' }, 'Örnek evde kayıt yok. Ana Sistem’e bağlanınca kameranın kayıtları burada listelenir.')); return; }
    const here = path[path.length - 1];
    back.hidden = here.id === mine;
    crumbs.replaceChildren(...path.map((p, i) => {
      const a = h('button', { type: 'button', class: 'link-btn' }, p.title);
      a.addEventListener('click', () => { path = path.slice(0, i + 1); shown = 30; load(); });
      return i ? [' › ', a] : a;
    }).flat());
    list.replaceChildren(h('p', { class: 'muted small' }, 'Yükleniyor…'));
    let res;
    try { res = await b.browseMedia(here.id); } catch {
      list.replaceChildren(h('p', { class: 'muted small' }, here.id === mine ? 'Henüz kayıt yok. “Fotoğraf çek”, “kaydet” ya da hareket kaydıyla ilk kayıt burada görünür.' : 'Bu klasör açılamadı.'));
      more.hidden = true;
      return;
    }
    const kids = [...(res?.children || [])];
    if (here.id.startsWith(MEDIA)) kids.sort((a, c) => (fileTime(c.title) || 0) - (fileTime(a.title) || 0));
    if (!kids.length) { list.replaceChildren(h('p', { class: 'muted small' }, 'Bu klasör boş.')); more.hidden = true; return; }
    list.replaceChildren(...kids.slice(0, shown).map((k) => clipRow(k)));
    more.hidden = kids.length <= shown;
  };
  const clipRow = (k) => {
    const t = fileTime(k.title);
    const when = t ? new Date(t).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : k.title;
    const isPhoto = /\.jpe?g$|\.png$/i.test(k.title) || k.media_class === 'image';
    const open = h('button', { type: 'button', class: 'cam-clip-open' },
      k.thumbnail && !k.thumbnail.startsWith('/') ? h('img', { src: k.thumbnail, alt: '', loading: 'lazy' }) : h('span', { class: 'cam-clip-ic' }, icon(k.can_expand ? 'folder' : isPhoto ? 'camera' : 'play', 18)),
      h('span', null, h('strong', null, when), h('small', { class: 'muted' }, k.can_expand ? 'Klasör' : isPhoto ? 'Fotoğraf' : 'Video')));
    open.addEventListener('click', () => {
      if (k.can_expand) { path = [...path, { id: k.media_content_id, title: k.title }]; shown = 30; load(); return; }
      play(k, when);
    });
    const del = k.media_content_id.startsWith('media-source://media_source/local/') && k.can_play
      ? h('button', { type: 'button', class: 'icon-btn', title: 'Sil', 'aria-label': `${when} sil` }, icon('trash', 16)) : null;
    del?.addEventListener('click', async () => {
      if (!confirm(`${when} kaydı silinsin mi?`)) return;
      try { await store.backend.removeMedia(k.media_content_id); load(); } catch (e) { toast(`Silinemedi: ${e.message}`, 'error'); }
    });
    return h('div', { class: 'cam-clip' }, open, del);
  };
  more.addEventListener('click', () => { shown += 30; load(); });
  refreshBtn.addEventListener('click', load);
  frigateBtn.addEventListener('click', () => { path = [{ id: 'media-source://frigate', title: 'Frigate' }]; shown = 30; load(); });
  const onNew = () => { if (path.length === 1 && path[0].id === mine) load(); };
  window.addEventListener('evra-cam-clips', onNew);
  cleanup.push(() => window.removeEventListener('evra-cam-clips', onNew));
  // Frigate (if installed) shows up among the media sources.
  if (live() && store.backend.browseMedia) {
    store.backend.browseMedia('media-source://').then((r) => {
      if ((r?.children || []).some((c) => /frigate/.test(c.media_content_id))) frigateBtn.hidden = false;
    }).catch(() => {});
  }
  back.addEventListener('click', () => { path = [{ id: mine, title: 'Evra kayıtları' }]; shown = 30; load(); });
  load();
  return card({ title: 'Kayıtlar', iconName: 'film', className: 'cam-clips-card', extra: refreshBtn },
    h('div', { class: 'cam-clip-tools' }, back, frigateBtn), crumbs, list, more);
}

async function play(item, when) {
  let src;
  try { src = await store.backend.resolveMedia(item.media_content_id); } catch (e) { toast(`Açılamadı: ${e.message}`, 'error'); return; }
  const isImg = /^image\//.test(src.mime_type || '') || /\.jpe?g|\.png/i.test(src.url);
  const media = isImg ? h('img', { src: src.url, alt: when }) : h('video', { src: src.url, controls: true, autoplay: true, playsinline: true });
  const close = h('button', { type: 'button', class: 'icon-btn cam-player-x', 'aria-label': 'Kapat', title: 'Kapat' }, icon('close', 20));
  const save = h('a', { class: 'btn small', href: src.url, download: item.title, target: '_blank', rel: 'noopener' }, icon('download', 16), 'İndir');
  const box = h('div', { class: 'cam-player', role: 'dialog', 'aria-label': when },
    h('div', { class: 'cam-player-box' }, h('div', { class: 'cam-player-head' }, h('strong', null, when), save, close), media));
  const shut = () => { media.pause?.(); media.removeAttribute('src'); box.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') shut(); };
  close.addEventListener('click', shut);
  box.addEventListener('click', (e) => { if (e.target === box) shut(); });
  document.addEventListener('keydown', esc);
  document.body.append(box);
  close.focus();
}
