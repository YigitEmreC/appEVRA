// Search (the magnifier at the top, or Ctrl+K / "/"): one box for devices, rooms, scenes, the
// person's automations and the app's pages and settings. Typing "salon" finds the room and its
// devices; "pil" finds the battery list. Letters are matched without Turkish accents (fold).

import { store, userDevices, sortedAreas, deviceName, areaName } from './store.js';
import { h, fold } from './util.js';
import { icon } from './icons.js';
import { kindIcon } from './devices/cards.js';
import { SCENES } from './scenes.js';
import { RULE_PREFIX } from './device-rules.js';

// Pages and settings, with the words people would type for them.
const PAGES = [
  ['Ana sayfa', '#/home', 'home', ''],
  ['Cihazlar', '#/devices', 'devices', 'cihaz liste'],
  ['Odalar', '#/devices?tab=rooms', 'rooms', 'oda kat'],
  ['Sahneler', '#/scenes', 'scenes', 'sahne ortam'],
  ['Otomasyonlar', '#/automations', 'robot', 'otomasyon kural'],
  ['Enerji ve iklim', '#/energy', 'bolt', 'elektrik fatura kwh tüketim sıcaklık nem'],
  ['Olay geçmişi', '#/history', 'clock', 'geçmiş kayıt kim açtı kapı'],
  ['Kameralar', '#/cameras', 'camera', 'kamera görüntü'],
  ['Kumandalar', '#/remotes', 'remote', 'kumanda tv klima ir'],
  ['Bildirimler', '#/notifications', 'bell', 'bildirim uyarı'],
  ['Destek', '#/support', 'support', 'yardım arıza destek'],
  ['Kurulum sihirbazı', '#/setup', 'sparkle', 'kurulum yeni ev oda ekle başla'],
  ['Ayarlar · Genel', '#/settings', 'gear', 'ayar tema dil'],
  ['Ayarlar · Ev: piller, tatil, reklam engelleyici', '#/settings?tab=home', 'battery', 'pil batarya tatil reklam engel güvenli arama evde kim'],
  ['Ayarlar · Sistem: Zigbee, yedek, güncelleme', '#/settings?tab=system', 'wifi', 'zigbee sinyal yedek güncelleme sistem'],
];

function results(q) {
  const f = fold(q.trim());
  if (!f) return PAGES.slice(0, 6).map(([label, href, ic]) => ({ label, href, ic, kind: 'Sayfa' }));
  const hit = (...texts) => texts.some((t) => fold(t).includes(f));
  const out = [];
  for (const d of userDevices()) {
    const room = areaName(d.area_id) || '';
    if (hit(deviceName(d), room, d.model || '')) out.push({ label: deviceName(d), sub: room, href: `#/devices/${encodeURIComponent(d.id)}`, ic: kindIcon(d), kind: 'Cihaz', rank: fold(deviceName(d)).startsWith(f) ? 0 : 2 });
  }
  for (const a of sortedAreas()) if (hit(a.name)) out.push({ label: a.name, href: `#/devices/room/${encodeURIComponent(a.area_id)}`, ic: 'rooms', kind: 'Oda', rank: 0 });
  for (const s of SCENES) if (hit(s.name)) out.push({ label: s.name, href: `#/scenes?run=${encodeURIComponent(s.id)}`, ic: 'scenes', kind: 'Sahne · başlat', rank: 1 });
  for (const a of store.all('automation')) {
    const id = a.attributes?.id;
    const name = a.attributes?.friendly_name || '';
    if (id && !String(id).startsWith(RULE_PREFIX) && hit(name)) out.push({ label: name, href: `#/automations/edit/${encodeURIComponent(id)}`, ic: 'robot', kind: 'Otomasyon', rank: 3 });
  }
  for (const [label, href, ic, words] of PAGES) if (hit(label, words)) out.push({ label, href, ic, kind: 'Sayfa', rank: 1 });
  return out.sort((a, b) => a.rank - b.rank).slice(0, 30);
}

let open = null;
export function openSearch() {
  if (open) { open.querySelector('input').focus(); return; }
  const back = document.activeElement;
  const input = h('input', { class: 'search-input', type: 'text', enterkeyhint: 'go', placeholder: 'Cihaz, oda, sahne ya da ayar arayın', 'aria-label': 'Ara', autocomplete: 'off', role: 'combobox', 'aria-controls': 'search-list', 'aria-expanded': 'true' });
  const list = h('ul', { class: 'search-list', id: 'search-list', role: 'listbox' });
  let items = [];
  let at = 0;
  const close = () => { open?.remove(); open = null; document.removeEventListener('keydown', onKey, true); back?.focus?.(); };
  const go = (r) => { close(); location.hash = r.href; };
  const paint = () => {
    list.replaceChildren(...(items.length ? items.map((r, i) => {
      const li = h('li', { id: `search-${i}`, role: 'option', class: `search-item${i === at ? ' active' : ''}`, 'aria-selected': String(i === at) },
        h('span', { class: 'search-icon' }, icon(r.ic, 18)),
        h('span', { class: 'search-text' }, h('strong', null, r.label), r.sub ? h('small', null, r.sub) : null),
        h('small', { class: 'search-kind' }, r.kind));
      li.addEventListener('click', () => go(r));
      li.addEventListener('mousemove', () => { if (at !== i) { at = i; paint(); } });
      return li;
    }) : [h('li', { class: 'search-empty muted' }, 'Bulunamadı. Başka bir kelime deneyin.')]));
    input.setAttribute('aria-activedescendant', items.length ? `search-${at}` : '');
    list.children[at]?.scrollIntoView?.({ block: 'nearest' });
  };
  const update = () => { items = results(input.value); at = 0; paint(); };
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); at = (at + 1) % items.length; paint(); }
    else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); at = (at - 1 + items.length) % items.length; paint(); }
    else if (e.key === 'Enter' && items[at]) { e.preventDefault(); go(items[at]); }
  }
  input.addEventListener('input', update);
  document.addEventListener('keydown', onKey, true);
  open = h('div', { class: 'search-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Ara' },
    h('div', { class: 'search-box' },
      h('div', { class: 'search-field' }, icon('search', 18), input,
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Kapat', onclick: close }, icon('close', 16))),
      list));
  open.addEventListener('click', (e) => { if (e.target === open) close(); });
  document.body.append(open);
  update();
  input.focus();
}

/** Ctrl+K (⌘K) anywhere, or "/" when not typing, opens the search. */
export function searchKeys() {
  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable;
    if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); openSearch(); }
  });
}
