// Camera notifications, set in detail per camera (Bildirimler → Kameralar, and the switch on Kameralar).
//
// Each camera with notifications on has one Home Assistant automation, evra_cam_notify_<slug>, made from
// the settings saved here (appdata 'camNotify': { <slug>: settings }), so it runs with the app closed:
//   - what: the camera's detection sensors (motion, person, pet, vehicle, baby crying, …) the person picked;
//   - when: always, only while nobody is home ("Evde kim var"), only at set hours and days, or either;
//   - how often: at most once every N minutes (mode single + a wait at the end);
//   - how: title/message (default "<oda>: İnsan algılandı"), a live picture in the notification,
//     the moment's photo saved to the camera's Kayıtlar folder, "important" (stays on screen),
//     and a tap opens the camera in Evra.
// The picture and the tap need HTML5's own html5.send_message (newer Home Assistant); without it
// the plain notify.send_message is used (text only).
// The Tapo app's own notifications are switched off in the Tapo app (see tapoCard); Evra can't do it.

import { store } from './store.js';
import { cachedData, loadData, saveData } from './appdata.js';
import { pushEntities } from './push.js';
import { notifyActions } from './notify-links.js';

const KEY = 'camNotify';
const DIR = '/media/evra-kamera';
const STAMP = "{{ now().strftime('%Y-%m-%d_%H-%M-%S') }}";

export const notifyId = (cam) => `evra_cam_notify_${cam.slug}`;
const live = () => store.backend?.mode === 'live';

// What each detection sensor is called in a notification.
const KINDS = [
  [/person|human|people/, 'İnsan'],
  [/pet|animal|dog|cat/, 'Evcil hayvan'],
  [/vehicle|car/, 'Araç'],
  [/baby|cry/, 'Bebek ağlaması'],
  [/tamper/, 'Kurcalama'],
  [/glass/, 'Cam kırılması'],
  [/line_?cross/, 'Çizgi geçme'],
  [/intrusion|area/, 'Alana giriş'],
  [/sound|audio|noise/, 'Ses'],
  [/doorbell|ring/, 'Zil'],
  [/motion|occupancy|presence/, 'Hareket'],
];
const textOf = (id) => {
  const e = store.entities.get(id);
  const s = store.get(id);
  return `${id} ${e?.original_name || ''} ${e?.translation_key || ''} ${s?.attributes?.friendly_name || ''} ${s?.attributes?.device_class || ''}`.toLowerCase().replace(/[\s-]+/g, '_');
};

/** The camera's detection sensors: [{ id, kind }] (kind = the Turkish word). */
export function detections(cam) {
  const out = [];
  for (const id of cam.others) {
    if (!id.startsWith('binary_sensor.')) continue;
    const t = textOf(id);
    if (/connect|problem|update|battery|cloud/.test(t)) continue;
    const hit = KINDS.find(([re]) => re.test(t));
    if (hit) out.push({ id, kind: hit[1] });
  }
  // Two sensors with the same word: add a number so they can be told apart.
  const seen = {};
  for (const d of out) { seen[d.kind] = (seen[d.kind] || 0) + 1; if (seen[d.kind] > 1) d.kind = `${d.kind} ${seen[d.kind]}`; }
  return out;
}

export const WHEN = [
  ['always', 'Her zaman'],
  ['away', 'Evde kimse yokken'],
  ['hours', 'Belirli saatlerde'],
  ['away_hours', 'Evde kimse yokken ya da belirli saatlerde'],
];
export const COOLDOWNS = [[0.5, '30 saniyede bir'], [1, 'Dakikada bir'], [2, '2 dakikada bir'], [5, '5 dakikada bir'], [10, '10 dakikada bir'], [15, '15 dakikada bir'], [30, 'Yarım saatte bir'], [60, 'Saatte bir']];
export const DAYS = [['mon', 'Pzt'], ['tue', 'Sal'], ['wed', 'Çar'], ['thu', 'Per'], ['fri', 'Cum'], ['sat', 'Cmt'], ['sun', 'Paz']];

const DEFAULTS = { kinds: null, when: 'always', from: '22:00', to: '07:00', days: DAYS.map(([d]) => d), cooldown: 2, picture: true, savePhoto: false, important: false, message: '' };

/** The saved settings for one camera (kinds null = every detection sensor). */
export function camNotifySettings(cam) {
  const all = cachedData(KEY) || {};
  const s = { ...DEFAULTS, ...(all[cam.slug] || {}) };
  const ids = detections(cam).map((d) => d.id);
  s.kinds = Array.isArray(s.kinds) ? s.kinds.filter((k) => ids.includes(k)) : ids;
  return s;
}
export const loadCamNotify = () => loadData(KEY);
export async function saveCamNotifySettings(cam, patch) {
  const all = { ...(cachedData(KEY) || {}) };
  all[cam.slug] = { ...camNotifySettings(cam), ...patch };
  await saveData(KEY, all);
  return all[cam.slug];
}

export const camNotifyOn = (cam) => store.all('automation').some((a) => a.attributes?.id === notifyId(cam));

// Whether Home Assistant has HTML5's own send (pictures, tag, tap target). Asked once per connection.
let richAsked = null;
let richBackend = null;
export async function richPush() {
  if (!live()) return false;
  if (richBackend !== store.backend) { richBackend = store.backend; richAsked = null; }
  if (!richAsked) {
    richAsked = store.backend.listServices?.().then((s) => Boolean(s?.html5?.send_message)).catch(() => false) || Promise.resolve(false);
  }
  return richAsked;
}

// The address phones load the notification picture from: Home Assistant's outside (https) address.
async function publicBase() {
  const own = String(store.backend?.hassUrl || '');
  if (own.startsWith('https://')) return own.replace(/\/$/, '');
  try {
    const c = await store.backend.haConfig();
    const ext = String(c?.external_url || '');
    if (ext.startsWith('https://')) return ext.replace(/\/$/, '');
  } catch { /* none */ }
  return '';
}

const camLink = (cam) => `./#/cameras/${encodeURIComponent(cam.view)}`;
const areaPart = (cam) => (cam.area ? `${cam.area}: ` : '');

/** The notification actions (also used by the test button with fixed text). */
async function sendActions(cam, s, title, message) {
  const phones = pushEntities();
  if (phones.length && await richPush()) {
    const base = s.picture ? await publicBase() : '';
    const data = {
      title,
      message,
      tag: `evra-cam-${cam.slug}`,
      renotify: true,
      data: { url: camLink(cam) },
    };
    if (base) data.image = `${base}{{ state_attr('${cam.view}', 'entity_picture') }}`;
    if (s.important) { data.require_interaction = true; data.urgency = 'high'; }
    return [{ action: 'html5.send_message', target: { entity_id: phones }, data, continue_on_error: true }];
  }
  return notifyActions(title, message);
}

// "Nobody home", as Evra's "Evde kim var" sees it: only the people with a phone count (a person
// without one is "unknown" forever, which zone.home counted as away: the home looked empty while
// someone was in it). Empty means: someone has a phone, and none of them is home. With nobody's
// phone set up it's never "empty" (the page says so).
const TRACKED = "states.person | selectattr('attributes.device_trackers', 'defined') | selectattr('attributes.device_trackers') | list";
export const AWAY_TEMPLATE = `{% set p = ${TRACKED} %}{{ p | count > 0 and p | selectattr('state', 'eq', 'home') | list | count == 0 }}`;
export const HOME_TEMPLATE = "{{ states.person | selectattr('state', 'eq', 'home') | list | count > 0 }}";

/** Who Evra thinks is home now: { tracked: n people with a phone, home: [names], untracked: [names] }. */
export function presenceNow() {
  const ps = [...store.states.values()].filter((s) => s.entity_id.startsWith('person.'));
  const name = (s) => s.attributes?.friendly_name || s.entity_id.slice(7);
  const tracked = ps.filter((s) => (s.attributes?.device_trackers || []).length);
  return { tracked: tracked.length, home: ps.filter((s) => s.state === 'home').map(name), untracked: ps.filter((s) => !(s.attributes?.device_trackers || []).length).map(name) };
}

/** Automations saved by older versions (zone.home, then a light scene) are written again once. */
export async function upgradePresence(cams, rewriteAway) {
  if (!live()) return;
  try { if (localStorage.getItem('evra.camPresence3')) return; } catch { /* do it */ }
  await loadCamNotify().catch(() => {});
  for (const cam of cams) {
    if (camNotifyOn(cam) && /away/.test(camNotifySettings(cam).when)) await setCamNotify(cam, true).catch(() => {});
    await rewriteAway?.(cam).catch(() => {});
  }
  try { localStorage.setItem('evra.camPresence3', '1'); } catch { /* next time again */ }
}

function whenConditions(s) {
  const away = { condition: 'template', value_template: AWAY_TEMPLATE };
  const hours = { condition: 'time', after: `${s.from}:00`, before: `${s.to}:00` };
  const days = s.days.length && s.days.length < 7 ? { condition: 'time', weekday: s.days } : null;
  const hoursAll = days ? { condition: 'and', conditions: [hours, days] } : hours;
  if (s.when === 'away') return [away];
  if (s.when === 'hours') return [hoursAll];
  if (s.when === 'away_hours') return [{ condition: 'or', conditions: [away, hoursAll] }];
  return days ? [days] : [];
}

/** The Home Assistant automation for this camera's notifications. */
export async function camNotifyConfig(cam) {
  const s = camNotifySettings(cam);
  const dets = detections(cam).filter((d) => s.kinds.includes(d.id));
  const off = [
    cam.privacy ? { condition: 'state', entity_id: cam.privacy, state: 'off' } : null,
    cam.power ? { condition: 'state', entity_id: cam.power, state: 'on' } : null,
  ].filter(Boolean);
  const message = s.message.trim() || `${areaPart(cam)}{{ trigger.id }} algılandı.`;
  const actions = [];
  if (s.savePhoto) {
    actions.push({ action: 'camera.snapshot', target: { entity_id: cam.record || cam.view }, data: { filename: `${DIR}/${cam.slug}/olay_${STAMP}.jpg` }, continue_on_error: true });
  }
  actions.push(...await sendActions(cam, s, cam.name, message));
  actions.push({ delay: { seconds: Math.round(s.cooldown * 60) } });
  return {
    alias: `Evra · ${cam.name}: bildirim`,
    description: 'Evra Kameralar: seçilen algılamalarda bildirim gönderir. Evra uygulamasında Bildirimler → Kameralar’dan ayarlanır.',
    mode: 'single',
    max_exceeded: 'silent',
    triggers: dets.map((d) => ({ trigger: 'state', entity_id: d.id, from: 'off', to: 'on', id: d.kind })),
    conditions: [...off, ...whenConditions(s)],
    actions,
  };
}

/** Switches this camera's notifications on (or saves new settings while on) / off. */
export async function setCamNotify(cam, on) {
  if (!live()) throw new Error('Örnek evde otomasyon kurulmaz');
  if (!on) return store.backend.deleteAutomation(notifyId(cam));
  const cfg = await camNotifyConfig(cam);
  if (!cfg.triggers.length) throw new Error('En az bir algılama türü seçin');
  return store.backend.saveAutomation(notifyId(cam), cfg);
}

/** A test notification now, the way the real one looks. */
export async function testCamNotify(cam) {
  const s = camNotifySettings(cam);
  const kind = detections(cam).find((d) => s.kinds.includes(d.id))?.kind || 'Hareket';
  const message = (s.message.trim() || `${areaPart(cam)}${kind} algılandı.`) + ' (deneme)';
  if (!live()) {
    const { showHere } = await import('./push.js');
    return showHere(cam.name, message);
  }
  const acts = await sendActions(cam, s, cam.name, message);
  for (const a of acts) {
    const [domain, service] = a.action.split('.');
    const data = { ...a.data };
    // The template in the picture address is filled in here (a service call doesn't render templates).
    if (data.image) {
      const pic = store.get(cam.view)?.attributes?.entity_picture;
      data.image = pic ? data.image.replace(/\{\{.*\}\}/, pic) : undefined;
      if (!data.image) delete data.image;
    }
    await store.call(domain, service, a.target || {}, data);
  }
  return true;
}

// ---- motion events through ONVIF ----
// Home Assistant's TP-Link integration has the camera's "Motion detection" switch but passes on no
// motion event, so there is nothing to start a notification or a recording. The camera tells the
// same thing over ONVIF (Tapo: port 2020, the "Camera account" made in the Tapo app), so Evra adds
// Home Assistant's ONVIF integration for it. Its device shares the camera's network address, so its
// motion sensors join the camera (cameraList); the entry is also remembered per camera (camLinks).

const ONVIF_ERRORS = {
  auth_failed: 'Kullanıcı adı ya da şifre yanlış. Tapo uygulamasındaki “Kamera hesabı”nın bilgilerini girin (Tapo hesabınızın değil).',
  no_onvif_service: 'Bu adreste ONVIF yanıt vermiyor. IP adresini ve portu (Tapo: 2020) kontrol edin.',
  onvif_error: 'Kamera yanıt vermedi. Kamera açık ve aynı ağda mı?',
  cannot_connect: 'Kameraya bağlanılamadı. IP adresini kontrol edin.',
  no_h264: 'Kamera H.264 görüntü vermiyor; ONVIF eklenemedi.',
  no_mac: 'Kamera ağ adresini (MAC) bildirmedi; ONVIF eklenemedi.',
};

/** Adds Home Assistant's ONVIF integration for this camera. Resolves to the new entry id (or null if it was there already). */
export async function connectOnvif(cam, { host, port = 2020, username, password }) {
  if (!live()) throw new Error('Örnek evde bağlantı kurulmaz');
  const b = store.backend;
  const values = { auto: false, host, port: Number(port) || 2020, username, password, name: cam.name };
  // The answer for one form, from the fields it asks for (Home Assistant versions differ:
  // some ask a name, some start with a menu or a list of cameras found on the network).
  const answer = (step) => {
    const out = {};
    for (const f of step.data_schema || []) {
      const opts = (f.options || []).map((o) => (Array.isArray(o) ? o[0] : o?.value ?? o));
      if (opts.length && f.name === 'host') {
        // A list of found cameras: this camera's address if it's there, else "set up by hand".
        out.host = opts.find((o) => String(o).includes(host)) ?? opts.find((o) => /manual/i.test(String(o))) ?? opts[opts.length - 1];
      } else if (f.name in values) out[f.name] = values[f.name];
      else if (f.required && f.default !== undefined) out[f.name] = f.default;
    }
    return out;
  };
  let step = await b.flowStart('onvif');
  const flowId = step.flow_id;
  try {
    for (let i = 0; i < 6; i += 1) {
      if (step.type === 'menu') {
        const opts = Array.isArray(step.menu_options) ? step.menu_options : Object.keys(step.menu_options || {});
        const pick = opts.find((o) => /configure|manual/.test(o)) || opts[0];
        step = await b.flowSubmit(flowId, { next_step_id: pick });
        continue;
      }
      if (step.type !== 'form') break;
      if (i > 0 && step.errors && Object.keys(step.errors).length) break;
      step = await b.flowSubmit(flowId, answer(step));
    }
    if (step.type === 'create_entry') {
      const entryId = step.result?.entry_id || (typeof step.result === 'string' ? step.result : null);
      if (entryId) {
        const links = { ...(cachedData('camLinks') || {}), [cam.slug]: entryId };
        await saveData('camLinks', links).catch(() => {});
      }
      return entryId;
    }
    if (step.type === 'abort') {
      if (step.reason === 'already_configured') return null;
      throw new Error(ONVIF_ERRORS[step.reason] || step.reason);
    }
    const err = Object.values(step.errors || {})[0];
    throw new Error(ONVIF_ERRORS[err] || err || `beklenmeyen adım (${step.step_id || step.type})`);
  } catch (e) {
    if (step?.type === 'form' || step?.type === 'menu') b.flowAbort(flowId);
    throw e;
  }
}

/** The camera's "Motion detection" setting (switch), if it has one. */
export function motionSetting(cam) {
  return cam.others.find((id) => id.startsWith('switch.') && /motion_?detection|motion$/.test(id) && !/track/.test(id)) || null;
}

/** The camera's own motion tracking switch ("Hareket takibi"), on or among the ones Home Assistant keeps off. */
export function trackingSwitch(cam) {
  const re = /auto_?track|motion_?track|tracking|target_?track/;
  return { on: cam.others.find((id) => id.startsWith('switch.') && re.test(id)) || null, hidden: cam.disabled.find((id) => id.startsWith('switch.') && re.test(id)) || null };
}

// ---- the camera's own settings through "Tapo: Cameras Control" ----
// Home Assistant's TP-Link integration has no night vision setting. The community integration
// "Tapo: Cameras Control" (HACS, domain tapo_control) has it ("Night Vision Switching": auto/on/off),
// and the camera's other settings and motion too. Its device has the camera's MAC address, so its
// entities join the same camera in Evra (cameraList); its own camera picture is left out.

export const TAPO_REPO = 'JurajNyiri/HomeAssistant-Tapo-Control';

const TAPO_ERRORS = {
  invalid_auth: 'Kullanıcı adı ya da şifre yanlış. Tapo uygulamasındaki “Kamera hesabı”nın bilgilerini girin.',
  invalid_auth_cloud: 'Tapo hesabının şifresi yanlış.',
  connection_failed: 'Kameraya ulaşılamadı. IP adresini kontrol edin; kamera açık ve aynı ağda mı?',
  ports_closed: 'Kameranın bağlantı noktaları kapalı. Kamerayı yeniden başlatıp tekrar deneyin.',
  not_tapo_device: 'Bu adreste bir Tapo kamera yanıt vermiyor. IP adresini kontrol edin.',
  skip_rtsp_not_checked: 'Kamera hesabının kullanıcı adı ve şifresi gerekiyor.',
  temporary_suspension: 'Tapo çok fazla hatalı deneme yüzünden hesabı geçici olarak durdurdu. 30 dakika sonra deneyin.',
  already_configured: '',
  unknown: 'Kamera beklenmeyen bir hata verdi. Kamerayı yeniden başlatıp tekrar deneyin.',
};

/** Where Tapo Control stands: 'ready' (can be set up), 'nohacs', 'download' (in HACS, not downloaded) or 'restart' (downloaded, needs a restart). */
export async function tapoControlState() {
  if (!live()) return 'nohacs';
  const b = store.backend;
  const services = await b.listServices().catch(() => ({}));
  if (services?.tapo_control) return 'ready';
  try {
    const repos = await b.hacsRepos();
    const r = (repos || []).find((x) => String(x.full_name || '').toLowerCase() === TAPO_REPO.toLowerCase());
    if (r?.installed) return 'restart';
    return 'download';
  } catch {
    return 'nohacs';
  }
}

/** Downloads Tapo Control through HACS (Home Assistant must restart afterwards). */
export async function downloadTapoControl() {
  const b = store.backend;
  const repos = await b.hacsRepos();
  const r = (repos || []).find((x) => String(x.full_name || '').toLowerCase() === TAPO_REPO.toLowerCase());
  if (!r) throw new Error('HACS listesinde “Tapo: Cameras Control” bulunamadı');
  await b.hacsDownload(r.id);
}

/** Adds the camera to Tapo Control. Resolves to the entry id (null if it was there already). */
export async function connectTapoControl(cam, { host, username, password, cloudPassword = '', email = '' }) {
  if (!live()) throw new Error('Örnek evde bağlantı kurulmaz');
  const b = store.backend;
  let step;
  try {
    step = await b.flowStart('tapo_control');
  } catch (e) {
    if (/handler|404|not found/i.test(e.message)) throw new Error('“Tapo: Cameras Control” henüz kurulu değil ya da Home Assistant yeniden başlatılmadı.');
    throw e;
  }
  const flowId = step.flow_id;
  const answers = {
    ip: { ip_address: host, control_port: 443 },
    auth: { username, password, skip_rtsp: false },
    auth_optional_cloud: cloudPassword ? { cloud_password: cloudPassword } : {},
    auth_cloud_password: { cloud_password: cloudPassword },
    auth_klap: { email, password: cloudPassword },
    other_options: { enable_motion_sensor: true, enable_webhooks: true, enable_time_sync: true, enable_sound_detection: false },
  };
  // Send only the fields the form has (the integration's versions differ).
  const pick = (st) => {
    const want = answers[st.step_id] || {};
    const names = (st.data_schema || []).map((f) => f.name);
    const out = {};
    for (const [k, v] of Object.entries(want)) if (!names.length || names.includes(k)) out[k] = v;
    return out;
  };
  const seen = {};
  try {
    for (let i = 0; i < 8 && step.type === 'form'; i += 1) {
      const errs = Object.values(step.errors || {});
      if (errs.length && seen[step.step_id]) {
        const err = String(errs[0]);
        throw new Error(TAPO_ERRORS[err] ?? (/suspension/i.test(err) ? TAPO_ERRORS.temporary_suspension : err));
      }
      seen[step.step_id] = true;
      if (step.step_id === 'auth_cloud_password' && !cloudPassword) throw new Error('Bu kamera Tapo hesabınızın şifresini de istiyor: “Tapo hesabı şifresi” kutusunu doldurun.');
      if (step.step_id === 'auth_klap' && (!email || !cloudPassword)) throw new Error('Bu kamera Tapo hesabınızın e-postasını ve şifresini istiyor: o kutuları doldurun.');
      step = await b.flowSubmit(flowId, pick(step));
    }
    if (step.type === 'create_entry') {
      const entryId = step.result?.entry_id || (typeof step.result === 'string' ? step.result : null);
      if (entryId) await saveData('camLinks', { ...(cachedData('camLinks') || {}), [`${cam.slug}:tapo`]: entryId }).catch(() => {});
      return entryId;
    }
    if (step.type === 'abort') {
      if (step.reason === 'already_configured') return null;
      throw new Error(TAPO_ERRORS[step.reason] || step.reason);
    }
    throw new Error(`beklenmeyen adım (${step.step_id || step.type})`);
  } catch (e) {
    if (step?.type === 'form') b.flowAbort(flowId);
    throw e;
  }
}

/** The camera's IP and camera account name typed before (in this browser), to fill the forms again. */
export function cameraLogin(cam) {
  try { return JSON.parse(localStorage.getItem(`evra.camLogin.${cam.slug}`) || '{}') || {}; } catch { return {}; }
}
export function rememberCameraLogin(cam, host, username) {
  try { localStorage.setItem(`evra.camLogin.${cam.slug}`, JSON.stringify({ host, username })); } catch { /* not kept */ }
}
