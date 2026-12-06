// Olay geçmişi: what happened at home that matters — doors and windows, locks, alarms (smoke,
// gas, water), the panic button, the siren, the water valve, curtains, plugs, heating and
// cooling, the robot vacuum, people coming and going. Not lights, motion or temperatures, so it
// stays short. Read from Home Assistant's logbook (backends/live.js
// fetchLogbook); Home Assistant deletes entries older than 10 days by itself, Evra keeps nothing.

import { store, userDevices, deviceEntities, deviceName, areaName } from '../store.js';
import { LIGHTS } from '../device-rules.js';
import { h } from '../util.js';
import { icon } from '../icons.js';
import { card } from '../components.js';

const DAYS = [{ n: 1, label: 'Bugün' }, { n: 3, label: '3 gün' }, { n: 7, label: '7 gün' }];
const OPENING = ['door', 'window', 'opening', 'garage_door'];
const ALARM = ['smoke', 'gas', 'carbon_monoxide', 'moisture', 'safety', 'tamper'];
const SAFETY_AUTO = 'evra_alert_safety'; // js/home-care.js: also fires on a panic button press (zha_event)
const dc = (id) => store.get(id)?.attributes?.device_class;
const domainOf = (id) => id.split('.')[0];

// What an event says, and whether it's an alarm. null: not worth a line.
function words(id, state) {
  const d = domainOf(id);
  if (d === 'binary_sensor') {
    const c = dc(id);
    if (OPENING.includes(c)) return state === 'on' ? ['açıldı', 'door'] : state === 'off' ? ['kapandı', 'door'] : null;
    if (c === 'moisture') return state === 'on' ? ['su algıladı', 'droplet', true] : state === 'off' ? ['kurudu', 'droplet'] : null;
    if (ALARM.includes(c)) return state === 'on' ? ['alarm verdi', 'alert', true] : state === 'off' ? ['normale döndü', 'check'] : null;
    return null;
  }
  if (d === 'automation') return ['acil durum uyarısı gönderdi', 'sos', true];
  if (d === 'event') return state && state !== 'unavailable' && state !== 'unknown' ? ['basıldı', 'sos', true] : null;
  if (d === 'cover') return state === 'open' ? ['açıldı', 'curtain'] : state === 'closed' ? ['kapandı', 'curtain'] : null;
  if (d === 'switch') return state === 'on' ? ['açıldı', 'plug'] : state === 'off' ? ['kapandı', 'plug'] : null;
  if (d === 'vacuum') return state === 'cleaning' ? ['temizliğe başladı', 'vacuum'] : state === 'docked' ? ['istasyonuna döndü', 'vacuum'] : null;
  if (d === 'climate') {
    if (state === 'off') return ['kapandı', 'thermostat'];
    return { heat: ['ısıtmaya başladı', 'flame'], cool: ['soğutmaya başladı', 'snow'] }[state] || (state === 'unavailable' || state === 'unknown' ? null : ['açıldı', 'thermostat']);
  }
  if (d === 'lock') return { locked: ['kilitlendi', 'lock'], unlocked: ['kilidi açıldı', 'lock'], jammed: ['sıkıştı', 'alert', true], open: ['açıldı', 'lock'] }[state] || null;
  if (d === 'siren') return state === 'on' ? ['çaldı', 'siren', true] : state === 'off' ? ['sustu', 'siren'] : null;
  if (d === 'valve') return state === 'open' ? ['açıldı', 'valve'] : state === 'closed' ? ['kapandı', 'valve'] : null;
  if (d === 'person') return state === 'home' ? ['eve geldi', 'home'] : state === 'not_home' ? ['evden çıktı', 'door'] : null;
  if (d === 'alarm_control_panel') {
    if (state === 'triggered') return ['tetiklendi', 'alert', true];
    if (state === 'disarmed') return ['devre dışı bırakıldı', 'shield'];
    return state.startsWith('armed') ? ['kuruldu', 'shield'] : null;
  }
  return null;
}

/** The entities worth keeping an eye on, with the device they belong to. */
function watched() {
  const out = [];
  for (const d of userDevices()) {
    for (const e of deviceEntities(d.id)) {
      const id = e.entity_id;
      const dom = domainOf(id);
      if (e.entity_category) continue;
      const keep = (dom === 'binary_sensor' && [...OPENING, ...ALARM].includes(dc(id)))
        || ['lock', 'siren', 'valve', 'alarm_control_panel', 'cover', 'climate', 'vacuum', 'event'].includes(dom)
        || (dom === 'switch' && !LIGHTS(id)); // plugs and relays; lights stay out
      if (keep) out.push({ id, d });
    }
  }
  for (const p of store.all('person')) out.push({ id: p.entity_id, d: null });
  const safety = store.all('automation').find((a) => a.attributes?.id === SAFETY_AUTO);
  if (safety) out.push({ id: safety.entity_id, d: null });
  return out;
}

export function renderHistory(root, cleanup) {
  let days = DAYS[0];
  let only = '';
  let alive = true;
  cleanup.push(() => { alive = false; });
  const tabs = h('div', { class: 'segmented', role: 'tablist' });
  const pick = h('select', { class: 'input', 'aria-label': 'Cihaz' });
  const list = h('div', { class: 'history-list' });
  const drawTabs = () => tabs.replaceChildren(...DAYS.map((x) => h('button', {
    type: 'button', role: 'tab', 'aria-selected': String(x === days), class: x === days ? 'active' : '',
    onclick: () => { days = x; drawTabs(); load(); },
  }, x.label)));
  drawTabs();
  pick.addEventListener('change', () => { only = pick.value; load(); });

  async function load() {
    const b = store.backend;
    if (!b?.fetchLogbook) { list.replaceChildren(h('p', { class: 'muted small' }, 'Olay geçmişi gerçek evinize bağlanınca görünür.')); return; }
    if (store.status.state !== 'connected') { list.replaceChildren(h('p', { class: 'muted small' }, 'Uygulama Ana Sisteme bağlanınca görünür.')); return; }
    const all = watched();
    const names = new Map(all.map((w) => [w.id, w.d ? deviceName(w.d) : (store.get(w.id)?.attributes?.friendly_name || w.id)]));
    const devs = [...new Map(all.filter((w) => w.d).map((w) => [w.d.id, w.d])).values()];
    pick.replaceChildren(h('option', { value: '' }, 'Bütün cihazlar'), ...devs.map((d) => h('option', { value: d.id, selected: d.id === only }, deviceName(d))));
    const ids = all.filter((w) => !only || w.d?.id === only).map((w) => w.id);
    if (!ids.length) { list.replaceChildren(h('p', { class: 'muted small' }, 'Evde izlenecek cihaz yok.')); return; }
    list.replaceChildren(h('p', { class: 'muted small' }, 'Yükleniyor…'));
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (days.n - 1));
    let events;
    try {
      events = await b.fetchLogbook(ids, start.toISOString(), new Date().toISOString());
    } catch (e) {
      if (alive) list.replaceChildren(h('p', { class: 'muted small' }, `Okunamadı: ${e.message}`));
      return;
    }
    if (!alive) return;
    const rows = (events || []).map((ev) => {
      const auto = ev.entity_id?.startsWith('automation.');
      const w = ev.entity_id && (ev.state != null || auto) ? words(ev.entity_id, ev.state) : null;
      return w ? { at: new Date(ev.when * 1000), id: ev.entity_id, w } : null;
    }).filter(Boolean).sort((a, b) => b.at - a.at).slice(0, 300);
    if (!rows.length) { list.replaceChildren(h('p', { class: 'muted small' }, 'Bu aralıkta bir şey olmadı.')); return; }
    const out = [];
    let day = '';
    for (const r of rows) {
      const label = r.at.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' });
      if (label !== day) { day = label; out.push(h('h3', { class: 'history-day' }, label)); }
      const room = areaName(store.entities.get(r.id)?.area_id || store.devices.get(store.entities.get(r.id)?.device_id)?.area_id);
      out.push(h('div', { class: `history-row${r.w[2] ? ' alarm' : ''}` },
        h('time', null, r.at.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })),
        h('span', { class: 'hi' }, icon(r.w[1], 16)),
        h('span', null, h('strong', null, names.get(r.id) || r.id), ` ${r.w[0]}`, room ? h('small', { class: 'muted' }, ` · ${room}`) : null)));
    }
    list.replaceChildren(...out);
  }

  let last = null;
  cleanup.push(store.onStatus((s) => { if (s.state !== last) { last = s.state; load(); } }));
  root.append(
    h('p', { class: 'muted intro' }, 'Kapılar, pencereler, kilit, alarmlar, acil düğmesi, perdeler, prizler, ısıtma ve eve gelip gidenler. Işıklar, hareket ve sensör ölçümleri yazılmaz. Son 10 gün tutulur, eskileri kendiliğinden silinir.'),
    card({ title: 'Ne oldu?', iconName: 'clock', extra: h('div', { class: 'history-tools' }, tabs) }, h('div', { class: 'history-tools' }, pick), list));
}
