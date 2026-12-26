// Carries out a change the Evra assistant prepared, once the person approved it,
// and checks it really happened. The assistant server never changes anything:
// it only describes the change; this file does it through the app's own backend
// (demo or live), exactly as the screens would.

import { HOME } from './config.js';
import { store, ensurePower, deviceName } from './store.js';
import { sleep, setPrefs } from './util.js';
import { SCENES, runScene, saveScene, describeScene } from './scenes.js';
import { evraNotifyConfig } from './notify-links.js';
import { remotes, loadRemotes, remoteName } from './remote-list.js';
import { irModules, sendCode, buttonCode, keyInfo, keyAction } from './ir.js';

const TEMPLATE_KEY = 'evra.template';

// Waits until test() is true (or gives up), for changes that arrive a moment later.
async function until(test, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (test()) return true;
    await sleep(200);
  }
  return test();
}

const stateOf = (id) => store.get(id)?.state;
// Card results are in Turkish, like Evra (they're also sent back to Evra as what happened).
const STATE_TR = { on: 'açık', off: 'kapalı', open: 'açık', closed: 'kapalı', heat: 'ısıtıyor', unavailable: 'ulaşılamıyor' };
const nameOf = (id) => store.get(id)?.attributes?.friendly_name || id;

async function control(steps) {
  const lines = [];
  let failed = 0;
  let lastIr = false;
  for (const s of steps) {
    try {
      if (s.power) {
        // The TV / heater: a toggle-style infrared code, sent only if the tracker says it's in the other state.
        if (lastIr) await sleep(600);
        const pressed = await ensurePower(s.power, s.on);
        lastIr = true;
        const ok = await until(() => (stateOf(HOME[s.power].tracker) === 'on') === s.on, 3000);
        lines.push(`${s.power === 'tv' ? 'TV' : 'Isıtıcı'} ${s.on ? 'açık' : 'kapalı'}${pressed ? '' : ' (zaten öyleydi)'}${ok ? '' : ' (doğrulanamadı)'}`);
        if (!ok) failed++;
        continue;
      }
      lastIr = false;
      await store.call(s.domain, s.service, s.entity_id, s.data || {});
      const want = { turn_on: 'on', turn_off: 'off', open_cover: 'open', close_cover: 'closed', open_valve: 'open', close_valve: 'closed' }[s.service];
      let ok = true;
      // A curtain takes many seconds (an RF one ~20 s): moving the right way already counts.
      const moving = { open: 'opening', closed: 'closing' }[want];
      if (want) ok = await until(() => [want, s.domain === 'cover' ? moving : null].includes(stateOf(s.entity_id)), s.domain === 'cover' ? 5000 : 3000);
      if (s.service === 'set_temperature') ok = await until(() => Number(store.get(s.entity_id)?.attributes?.temperature) === Number(s.data.temperature));
      if (s.service === 'set_cover_position') ok = await until(() => store.get(s.entity_id)?.attributes?.current_position === s.data.position || ['opening', 'closing'].includes(stateOf(s.entity_id)), 5000);
      const now = stateOf(s.entity_id);
      const word = now === 'opening' ? 'açılıyor' : now === 'closing' ? 'kapanıyor' : `şimdi: ${STATE_TR[now] || now}`;
      lines.push(`${nameOf(s.entity_id)} ${ok ? word : 'değişikliği doğrulamadı'}`);
      if (!ok) failed++;
    } catch (e) {
      failed++;
      lines.push(`${nameOf(s.entity_id)}: ${e.message}`);
    }
  }
  return { ok: failed === 0, detail: lines.join('; ') };
}

// The assistant may never touch these, whatever a card says. The server already refuses
// them (webEVRA lib/assistant/home.js BLOCKED_DOMAINS); this is the second lock, in case a
// card was tampered with on the way.
const NEVER = /\b(lock|camera|alarm_control_panel|person|device_tracker|shell_command|rest_command|python_script|hassio|pyscript|command_line|recorder|system_log)\.[a-z0-9_]+/;
const touchesBlocked = (a) => NEVER.test(JSON.stringify(a || {}));

// Second lock for automation conditions (the server fixes them first, webEVRA lib/assistant/home.js
// fixConditions): Home Assistant refuses a condition without a type, so empty ones are dropped and
// an obvious type ("after"/"before" → time) is filled in.
function tidyConditions(cfg) {
  if (!cfg || typeof cfg !== 'object') return cfg;
  const key = 'conditions' in cfg ? 'conditions' : 'condition' in cfg ? 'condition' : null;
  if (!key) return cfg;
  const list = [].concat(cfg[key]).filter((c) => c != null && c !== '' && !(typeof c === 'object' && !Object.keys(c).length));
  const fixed = list.map((c) => {
    if (typeof c !== 'object' || c.condition) return c;
    if (c.after || c.before || c.weekday) return { condition: 'time', ...c };
    if (c.value_template) return { condition: 'template', ...c };
    if (c.entity_id && (c.above != null || c.below != null)) return { condition: 'numeric_state', ...c };
    if (c.entity_id && c.state != null) return { condition: 'state', ...c };
    return c;
  });
  const out = { ...cfg };
  delete out[key];
  if (fixed.length) out.conditions = fixed;
  return out;
}

// EvrAI writes a saved remote's key as {action: "evra.remote_key", data: {remote, key}};
// here it becomes the real remote.send_command (the codes never leave the app). Throws when it can't.
async function expandRemoteKeys(cfg) {
  if (!JSON.stringify(cfg || {}).includes('"evra.remote_key"')) return cfg;
  await loadRemotes().catch(() => {});
  const swap = (n) => {
    if (Array.isArray(n)) return n.map(swap);
    if (!n || typeof n !== 'object') return n;
    if (n.action !== 'evra.remote_key') return Object.fromEntries(Object.entries(n).map(([k, v]) => [k, swap(v)]));
    const r = remotes().find((x) => x.id === n.data?.remote);
    const act = r && keyAction(r, n.data?.key);
    if (!r) throw new Error('Otomasyondaki kumanda artık yok.');
    if (!act) throw new Error(`${remoteName(r)} kumandasının bu tuşu otomasyonda kullanılamıyor (IR modülü seçili değil ya da ESPHome modülü).`);
    return { ...act, ...(n.continue_on_error ? { continue_on_error: true } : {}) };
  };
  return swap(cfg);
}

// Runs one approved proposal. Returns { ok, detail } in plain words.
export async function runProposal(p) {
  const a = p.action || {};
  const b = store.backend;
  if (!b) return { ok: false, detail: 'Uygulama bağlı değil.' };
  if (touchesBlocked(a)) return { ok: false, detail: 'Kilitler, kameralar ve alarmlar asistanla değiştirilemez; bunu uygulamadan kendiniz yapın.' };
  try {
    switch (a.type) {
      case 'control':
        return await control(a.steps || []);
      case 'press': {
        for (let i = 0; i < (a.times || 1); i++) {
          await store.press(a.entity_id);
          if (i < a.times - 1) await sleep(400);
        }
        return { ok: true, detail: `${nameOf(a.entity_id)} basıldı${a.times > 1 ? ` (${a.times} kez)` : ''}` };
      }
      case 'remote_key': {
        await loadRemotes().catch(() => {});
        const r = remotes().find((x) => x.id === a.remote);
        const k = r?.buttons?.find((x) => x.k === a.key);
        if (!k) return { ok: false, detail: 'Bu kumanda tuşu artık yok.' };
        const m = (await irModules()).find((x) => x.id === r.module);
        if (!m) return { ok: false, detail: `${remoteName(r)} için IR modülü bulunamadı; Kumandalar'dan modülü seçin.` };
        const n = a.times || 1;
        for (let i = 0; i < n; i++) {
          if (i) await sleep(400);
          await sendCode(m, buttonCode(k));
        }
        return { ok: true, detail: `${remoteName(r)}: ${k.l || keyInfo(k.k)?.label || k.k} basıldı${n > 1 ? ` (${n} kez)` : ''}` };
      }
      case 'scene': {
        const scene = SCENES.find((s) => s.id === a.scene);
        if (!scene) return { ok: false, detail: 'Bu sahne artık yok.' };
        const r = await runScene(scene, a.rooms || 'all');
        if (!r.steps) return { ok: false, detail: 'Bu odalarda sahnenin değiştireceği bir şey yok.' };
        return { ok: !r.failed, detail: r.failed ? `${r.steps} değişiklikten ${r.failed} tanesi olmadı` : `${scene.name} başladı (${r.steps} değişiklik)` };
      }
      case 'scene_save': {
        // A new scene, or a change to one: only the kinds the card lists change (null takes one out).
        const old = a.scene_id ? SCENES.find((s) => s.id === a.scene_id) : null;
        if (a.scene_id && !old) return { ok: false, detail: 'Bu sahne artık yok.' };
        if (['lock', 'camera', 'siren'].some((k) => k in (a.patch || {}))) return { ok: false, detail: 'Kilit, kamera ve siren ayarları sahne düzenleyicisinden yapılır.' };
        const scene = { ...(old ? JSON.parse(JSON.stringify(old)) : { id: `custom-${Date.now().toString(36)}`, icon: 'sparkle', tone: 'var(--p-sky)' }) };
        for (const [k, v] of Object.entries(a.patch || {})) { if (v === null) delete scene[k]; else scene[k] = v; }
        if (a.name) scene.name = a.name;
        scene.text = a.text || describeScene(scene);
        await saveScene(scene);
        const ok = SCENES.some((s) => s.id === scene.id && s.name === scene.name);
        return { ok, detail: ok ? `'${scene.name}' sahnesi ${old ? 'değişti' : 'oluşturuldu'}` : 'Sahne kaydedilemedi' };
      }
      case 'automation_save': {
        const id = a.automation_id || String(Date.now());
        const cfg = await expandRemoteKeys(a.config);
        // "Tell the phones" goes through Evra's notifications, not the Home Assistant app.
        await b.saveAutomation(id, tidyConditions(evraNotifyConfig(cfg) || cfg));
        const saved = await b.fetchAutomationConfig(id);
        const ok = saved && saved.alias === a.config.alias;
        return { ok: !!ok, detail: ok ? `'${a.config.alias}' otomasyonu kaydedildi ve açık` : 'Kaydedildi ama geri okunamadı' };
      }
      case 'automation_delete': {
        await b.deleteAutomation(a.automation_id);
        const gone = !(await b.fetchAutomationConfig(a.automation_id));
        return { ok: gone, detail: gone ? 'Otomasyon silindi' : 'Hâlâ duruyor' };
      }
      case 'automation_state': {
        await store.call('automation', a.service, a.entity_id, a.service === 'trigger' ? { skip_condition: true } : {});
        if (a.service === 'trigger') return { ok: true, detail: 'Çalıştırıldı' };
        const want = a.service === 'turn_on' ? 'on' : 'off';
        const ok = await until(() => stateOf(a.entity_id) === want);
        return { ok, detail: ok ? `Otomasyon ${want === 'on' ? 'açıldı' : 'kapatıldı'}` : 'Otomasyon doğrulamadı' };
      }
      case 'room_create': {
        const area = await b.createArea(a.name);
        await until(() => store.areas.has(area.area_id));
        return { ok: true, detail: `'${a.name}' odası oluşturuldu` };
      }
      case 'room_rename': {
        await b.renameArea(a.area_id, a.name);
        const ok = await until(() => store.areas.get(a.area_id)?.name === a.name);
        return { ok, detail: ok ? `Yeni adı '${a.name}'` : 'Yeni ad görünmedi' };
      }
      case 'room_delete': {
        await b.deleteArea(a.area_id);
        const ok = await until(() => !store.areas.has(a.area_id));
        return { ok, detail: ok ? 'Oda silindi' : 'Oda hâlâ duruyor' };
      }
      case 'device_update': {
        await b.updateDevice(a.device_id, a.patch);
        const ok = await until(() => {
          const d = store.devices.get(a.device_id);
          return d && Object.entries(a.patch).every(([k, v]) => (d[k] ?? null) === (v ?? null));
        });
        const d = store.devices.get(a.device_id);
        return { ok, detail: ok ? ('name_by_user' in a.patch ? `Yeni adı '${deviceName(d)}'` : `Şimdi: ${store.areas.get(d?.area_id)?.name || 'odasız'}`) : 'Değişiklik görünmedi' };
      }
      case 'device_remove': {
        const d = store.devices.get(a.device_id);
        if (!d) return { ok: false, detail: 'Bu cihaz zaten yok.' };
        const r = await b.removeDevice(a.device_id, d);
        const ok = await until(() => !store.devices.has(a.device_id) || Boolean(store.devices.get(a.device_id)?.disabled_by), 8000);
        return { ok, detail: ok ? `${deviceName(d)} kaldırıldı${r?.hidden ? ' (ulaşılamadığı için gizlendi; yeniden kullanmak için tekrar eşleştirilmeli)' : ''}` : 'Hâlâ listede' };
      }
      case 'device_add':
        location.hash = `#/devices/add/${encodeURIComponent(a.product)}`;
        return { ok: true, detail: 'Cihaz ekle sayfası açıldı; eşleştirme orada tamamlanır (henüz bir şey eklenmedi)' };
      case 'update_install': {
        await store.call('update', 'install', a.entity_id);
        const ok = await until(() => store.get(a.entity_id)?.attributes?.in_progress || stateOf(a.entity_id) === 'off', 8000);
        return { ok, detail: ok ? (stateOf(a.entity_id) === 'off' ? 'Güncelleme kuruldu' : 'Güncelleme kuruluyor') : 'Güncelleme başlamadı' };
      }
      case 'setting':
        setPrefs(a.patch);
        return { ok: true, detail: 'Ayar değişti' };
      default:
        return { ok: false, detail: `Uygulama '${a.type}' işlemini bilmiyor.` };
    }
  } catch (e) {
    return { ok: false, detail: e.message || String(e) };
  }
}

// "Review in editor": opens the automation editor filled in with the proposal.
export async function openInEditor(p) {
  const a = p.action || {};
  const cfg = await expandRemoteKeys(a.config).catch(() => a.config);
  try { sessionStorage.setItem(TEMPLATE_KEY, JSON.stringify(cfg)); } catch { /* storage blocked */ }
  location.hash = a.automation_id ? `#/automations/edit/${encodeURIComponent(a.automation_id)}?template=assistant` : '#/automations/new?template=assistant';
}

export function takeTemplate() {
  try {
    const t = JSON.parse(sessionStorage.getItem(TEMPLATE_KEY) || 'null');
    sessionStorage.removeItem(TEMPLATE_KEY);
    return t;
  } catch { return null; }
}
