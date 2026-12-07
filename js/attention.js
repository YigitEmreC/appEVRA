// "Şimdi dikkat" at the top of Home: the few things that want a look right now, each with its
// one-tap fix — an alarm going off, devices that dropped off, a door or window left open, a lock
// left open, lights on while nobody is home, batteries running out, devices without a room.
// Nothing to say: nothing shows. A line can be put away (×) until it changes.

import { store, userDevices, deviceEntities, deviceName, areaName } from './store.js';
import { h, toast } from './util.js';
import { icon } from './icons.js';
import { offlineDevices, reconnectAll, batteryDevices } from './device-health.js';
import { LIGHTS } from './device-rules.js';

const OPENING = ['door', 'window', 'opening', 'garage_door'];
const ALARM = { smoke: 'Duman', gas: 'Gaz', carbon_monoxide: 'Karbonmonoksit', moisture: 'Su kaçağı' };
const OPEN_MIN = 15; // a door or window counts as "left open" after this many minutes
const dismissed = new Set(JSON.parse(sessionStorage.getItem('evraAttentionHidden') || '[]'));
const keepHidden = () => sessionStorage.setItem('evraAttentionHidden', JSON.stringify([...dismissed]));

function mine() {
  const out = [];
  for (const d of userDevices()) for (const e of deviceEntities(d.id)) if (!e.entity_category) out.push({ d, id: e.entity_id, s: store.get(e.entity_id) });
  return out.filter((x) => x.s);
}
const since = (s) => Date.now() - Date.parse(s.last_changed || '');
const openFor = (s) => { const m = Math.round(since(s) / 60000); return m < 60 ? `${m} dakikadır açık` : `${Math.round(m / 60)} saattir açık`; };
const room = (d) => (areaName(d.area_id) ? ` (${areaName(d.area_id)})` : '');
const devLink = (d) => `#/devices/${encodeURIComponent(d.id)}`;

/** What wants attention now: [{ key, level: 'bad'|'warn'|'info', icon, text, sub, action }]. */
export function attentionItems() {
  const items = [];
  const all = mine();
  const cls = (x) => x.s.attributes?.device_class;
  for (const x of all.filter((x) => x.id.startsWith('binary_sensor.') && ALARM[cls(x)] && x.s.state === 'on')) {
    items.push({ key: `alarm:${x.id}`, level: 'bad', icon: cls(x) === 'moisture' ? 'droplet' : 'smoke', text: `${ALARM[cls(x)]}: ${deviceName(x.d)}${room(x.d)}`, sub: 'Hemen kontrol edin.', href: devLink(x.d) });
  }
  const off = offlineDevices();
  if (off.length) {
    items.push({ key: `off:${off.map((d) => d.id).join(',')}`, level: 'warn', icon: 'wifi',
      text: off.length === 1 ? `${deviceName(off[0])} ulaşılamıyor` : `${off.length} cihaz ulaşılamıyor`,
      sub: off.length === 1 ? null : off.slice(0, 3).map(deviceName).join(', ') + (off.length > 3 ? ` +${off.length - 3}` : ''),
      action: ['Yeniden bağla', async () => { const back = await reconnectAll(off); toast(back === off.length ? 'Hepsi geri geldi' : `${back}/${off.length} cihaz geri geldi`, back ? undefined : 'error'); }] });
  }
  for (const x of all.filter((x) => x.id.startsWith('binary_sensor.') && OPENING.includes(cls(x)) && x.s.state === 'on' && since(x.s) > OPEN_MIN * 60000)) {
    items.push({ key: `open:${x.id}`, level: 'info', icon: cls(x) === 'window' ? 'window' : 'door', text: `${deviceName(x.d)} açık${room(x.d)}`, sub: openFor(x.s), href: devLink(x.d) });
  }
  for (const x of all.filter((x) => x.id.startsWith('lock.') && x.s.state === 'unlocked' && since(x.s) > OPEN_MIN * 60000)) {
    items.push({ key: `lock:${x.id}`, level: 'warn', icon: 'lock', text: `${deviceName(x.d)} kilitli değil`, sub: null,
      action: ['Kilitle', () => store.call('lock', 'lock', x.id).then(() => toast('Kilitlendi'))] });
  }
  // Nobody home (people known, all away) but lights on.
  const people = store.all('person');
  if (people.length && people.every((p) => p.state !== 'home')) {
    const lit = all.filter((x) => LIGHTS(x.id) && x.s.state === 'on').map((x) => x.id);
    if (lit.length) {
      items.push({ key: `lit:${lit.join(',')}`, level: 'warn', icon: 'bulb', text: `Evde kimse yok, ${lit.length} ışık açık`, sub: null,
        action: ['Hepsini kapat', () => store.call('homeassistant', 'turn_off', lit).then(() => toast('Işıklar kapandı'))] });
    }
  }
  const low = batteryDevices().filter((x) => x.low);
  if (low.length) {
    items.push({ key: `bat:${low.map((x) => x.d.id).join(',')}`, level: 'info', icon: 'battery',
      text: low.length === 1 ? `${deviceName(low[0].d)}: pil bitiyor` : `${low.length} cihazın pili bitiyor`,
      sub: low.length === 1 ? 'Pilini değiştirin.' : low.slice(0, 3).map((x) => deviceName(x.d)).join(', '), href: low.length === 1 ? devLink(low[0].d) : '#/settings?tab=home' });
  }
  const roomless = userDevices().filter((d) => !d.area_id);
  if (roomless.length >= 2) {
    items.push({ key: `rooms:${roomless.length}`, level: 'info', icon: 'rooms', text: `${roomless.length} cihazın odası yok`, sub: 'Kurulum sihirbazıyla birkaç dakikada yerleştirin.', href: '#/setup' });
  }
  return items;
}

export function attentionCard(cleanup) {
  const box = h('div', { class: 'attention-slot' });
  let sig = null;
  let busy = false;
  const draw = () => {
    if (busy || document.hidden) return;
    const items = store.status.state === 'connected' ? attentionItems().filter((i) => !dismissed.has(i.key)) : [];
    const next = items.map((i) => i.key + i.text + (i.sub || '')).join('|');
    if (next === sig) return;
    sig = next;
    if (!items.length) { box.replaceChildren(); return; }
    box.replaceChildren(h('section', { class: 'attention', 'aria-label': 'Şimdi dikkat' },
      h('h2', { class: 'attention-title' }, icon('bell', 16), 'Şimdi dikkat'),
      ...items.map((i) => {
        const act = i.action ? h('button', { class: 'btn small primary', type: 'button' }, i.action[0]) : null;
        act?.addEventListener('click', async () => {
          busy = true; act.disabled = true;
          try { await i.action[1](); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); }
          busy = false; sig = null; draw();
        });
        const body = [h('span', { class: 'att-icon' }, icon(i.icon, 18)), h('span', { class: 'att-text' }, h('strong', null, i.text), i.sub ? h('small', null, i.sub) : null)];
        const hide = h('button', { class: 'icon-btn att-hide', type: 'button', 'aria-label': 'Şimdilik gizle', title: 'Şimdilik gizle',
          onclick: () => { dismissed.add(i.key); keepHidden(); sig = null; draw(); } }, icon('close', 14));
        return h('div', { class: `att-row ${i.level}` },
          i.href ? h('a', { class: 'att-main', href: i.href }, ...body, icon('right', 16)) : h('div', { class: 'att-main' }, ...body),
          act, hide);
      })));
  };
  draw();
  const tick = setInterval(draw, 5000);
  cleanup.push(() => clearInterval(tick), store.onStatus(() => { sig = null; draw(); }));
  return box;
}
