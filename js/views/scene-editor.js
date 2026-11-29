// Scene editor: #/scenes/new and #/scenes/edit/<id>.
//
//   • What it does: one row per kind of device (js/scenes.js CATEGORIES), with the details
//     each needs (light brightness, colour, fade; temperature; curtain position; fan speed…).
//     Kinds this home doesn't have yet are listed apart, with a link to add one; they can be
//     set already and start working when the device arrives.
//   • Where: the rooms it runs in (kept on this device, like the chips on the Scenes screen).
//   • Device by device: each device in those rooms follows the scene, is left alone, or has
//     its own setting (scene.devices).
// planScene() turns it all into the changes shown under "Önizleme".

import { store, areaName, sortedAreas, deviceName } from '../store.js';
import { h, toast } from '../util.js';
import { icon } from '../icons.js';
import { card, toggle } from '../components.js';
import {
  SCENES, WARM, NEUTRAL, COOL, CATEGORIES, planScene, saveScene, deleteScene, isDefaultScene, defaultScene,
  describeScene, loadScenes, sceneRooms, setSceneRooms, sceneDevices, homeCategories, valueWords,
} from '../scenes.js';
import { HOME } from '../config.js';

const ICONS = ['sunrise', 'sun', 'moon', 'bed', 'leaf', 'party', 'film', 'gamepad', 'music', 'dinner', 'door', 'suitcase', 'vacuum', 'tv', 'heater', 'bulb', 'flame', 'home', 'sparkle'];
const TONES = ['var(--p-splash)', 'var(--p-stlouis-2)', 'var(--p-denim)', 'var(--p-sky)', 'var(--p-seawash)', 'var(--p-gentle)', 'var(--p-mint)', 'var(--p-stlouis)', '#E9BE7C'];
const WHITES = [['warm', 'Sıcak beyaz', WARM], ['neutral', 'Nötr beyaz', NEUTRAL], ['cool', 'Soğuk beyaz', COOL]];
const FADES = [[0, 'Hemen'], [3, '3 saniyede'], [10, '10 saniyede'], [30, '30 saniyede'], [60, '1 dakikada'], [300, '5 dakikada']];

// The choices for one kind. { v } is a fixed value; { match, make } a value with a detail (a number, a light).
function choices(key) {
  const num = (fallback) => ({ match: (c) => typeof c === 'number', make: (c) => (typeof c === 'number' ? c : fallback) });
  switch (key) {
    case 'light': return [{ v: 'off', l: 'Kapat' }, { l: 'Aç', match: (c) => c != null && c !== 'off', make: (c) => (c && c !== 'off' ? c : { pct: 70, kelvin: WARM }) }];
    case 'tv': case 'heater': case 'boiler': case 'plug': return [{ v: true, l: 'Aç' }, { v: false, l: 'Kapat' }];
    case 'climate': return [{ v: 'off', l: 'Kapat' }, { l: 'Sıcaklık', ...num(21) }];
    case 'cover': return [{ v: 'open', l: 'Aç' }, { v: 'close', l: 'Kapat' }, { l: 'Yarım / yüzde', ...num(50) }];
    case 'lock': return [{ v: true, l: 'Kilitle' }];
    case 'camera': return [{ v: 'private', l: 'Gizlilik modu' }, { v: 'watch', l: 'Nöbette' }];
    case 'siren': return [{ v: 'off', l: 'Sustur' }];
    case 'valve': case 'irrigation': return [{ v: 'open', l: 'Aç' }, { v: 'close', l: 'Kapat' }];
    case 'vacuum': return [{ v: 'clean', l: 'Temizliğe başla' }, { v: 'dock', l: 'İstasyona gönder' }];
    case 'purifier': return [{ v: 'auto', l: 'Otomatik' }, { v: 'sleep', l: 'Uyku' }, { v: 'max', l: 'Tam hız' }, { v: 'off', l: 'Kapat' }];
    case 'fan': return [{ v: false, l: 'Kapat' }, { l: 'Aç', ...num(60) }];
    case 'kettle': return [{ v: true, l: 'Çalıştır' }];
    case 'feeder': return [{ v: 'feed', l: 'Mama ver' }];
    default: return [];
  }
}
const firstValue = (key) => { const o = choices(key)[0]; return o.make ? o.make(null) : o.v; };
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// The details under a choice: brightness, colour and fade for lights; a number for the rest.
function detailsFor(key, cur, set, changed) {
  if (key === 'light' && cur && cur !== 'off') {
    const l = cur;
    const bright = h('input', { type: 'range', min: 1, max: 100, value: l.pct ?? 70, 'aria-label': 'Parlaklık' });
    const brightText = h('span', { class: 'muted small' }, `%${l.pct ?? 70}`);
    bright.addEventListener('input', () => { l.pct = Number(bright.value); brightText.textContent = `%${l.pct}`; changed(); });
    const colours = [...WHITES.map(([id, name, k]) => ({ id, name, data: { kelvin: k } })),
      ...HOME.colorPresets.filter((p) => p.data.hs_color).map((p) => ({ id: p.name, name: p.name, data: { hs: p.data.hs_color } }))];
    const current = l.hs ? colours.find((c) => c.data.hs && c.data.hs[0] === l.hs[0])?.id : WHITES.find(([, , k]) => k === (l.kelvin || WARM))?.[0];
    const colour = h('select', { class: 'select', 'aria-label': 'Işık rengi' }, colours.map((c) => h('option', { value: c.id, selected: c.id === current }, c.name)));
    colour.addEventListener('change', () => { const c = colours.find((x) => x.id === colour.value); delete l.hs; delete l.kelvin; Object.assign(l, c.data); changed(); });
    const fade = h('select', { class: 'select', 'aria-label': 'Geçiş' }, FADES.map(([s, name]) => h('option', { value: s, selected: (l.fade || 0) === s }, name)));
    fade.addEventListener('change', () => { const s = Number(fade.value); if (s) l.fade = s; else delete l.fade; changed(); });
    if (l.effect) l._effect = l.effect;
    const effect = l._effect?.length
      ? h('label', { class: 'check-field' }, h('input', { type: 'checkbox', checked: Boolean(l.effect), onchange: (e) => { if (e.target.checked) l.effect = l._effect; else delete l.effect; changed(); } }),
        h('span', null, `Destekleyen ışıklarda "${l._effect[0]}" efekti`))
      : null;
    return [h('div', { class: 'inline-fields' }, h('span', { class: 'muted small' }, 'Parlaklık'), bright, brightText),
      h('div', { class: 'inline-fields' }, h('span', { class: 'muted small' }, 'Renk'), colour, h('span', { class: 'muted small' }, 'Geçiş'), fade),
      effect].filter(Boolean);
  }
  const range = (min, max, step, unit, label, fallback) => {
    const input = h('input', { type: 'range', min, max, step, value: cur ?? fallback, 'aria-label': label });
    const text = h('span', { class: 'muted small' }, unit === '%' ? `%${cur ?? fallback}` : `${cur ?? fallback}${unit}`);
    input.addEventListener('input', () => { const n = Number(input.value); set(n); text.textContent = unit === '%' ? `%${n}` : `${n}${unit}`; changed(); });
    return [h('div', { class: 'inline-fields' }, h('span', { class: 'muted small' }, label), input, text)];
  };
  if (key === 'climate' && typeof cur === 'number') return range(5, 30, 0.5, '°C', 'Hedef', 21);
  if (key === 'cover' && typeof cur === 'number') return range(0, 100, 5, '%', 'Açıklık', 50);
  if (key === 'fan' && typeof cur === 'number') return range(10, 100, 10, '%', 'Hız', 60);
  return [];
}

// A choice for one kind, with its details. none: offers "Dokunma" (leave alone).
function valueEditor(key, get, set, changed, { none = true, label } = {}) {
  const opts = [...(none ? [{ v: null, l: 'Dokunma' }] : []), ...choices(key)];
  const box = h('div', { class: 'segmented small', role: 'radiogroup', 'aria-label': label || key });
  const extra = h('div', { class: 'scene-row-extra' });
  const paint = () => {
    const cur = get();
    box.replaceChildren(...opts.map((o) => {
      const on = o.match ? o.match(cur) : same(o.v, cur);
      return h('button', { type: 'button', role: 'radio', 'aria-checked': String(on), class: on ? 'active' : '',
        onclick: () => { set(o.make ? o.make(get()) : o.v); paint(); changed(); } }, o.l);
    }));
    extra.replaceChildren(...detailsFor(key, get(), set, changed));
  };
  paint();
  return h('div', { class: 'scene-value' }, box, extra);
}

export function renderSceneEditor(root, cleanup, sceneId) {
  const existing = sceneId ? SCENES.find((s) => s.id === sceneId) : null;
  if (sceneId && !existing) {
    root.append(h('a', { class: 'back-link', href: '#/scenes' }, icon('left', 16), 'Sahneler'),
      h('div', { class: 'empty' }, h('p', null, 'Bu sahne bulunamadı.')));
    loadScenes().then((list) => { if (list.some((s) => s.id === sceneId)) location.reload(); });
    return;
  }
  const draft = existing ? JSON.parse(JSON.stringify(existing))
    : { id: `custom-${Date.now().toString(36)}`, name: '', icon: 'sparkle', tone: 'var(--p-sky)', text: '', light: { pct: 70, kelvin: WARM } };
  draft.devices = draft.devices || {};
  let rooms = existing ? sceneRooms(existing.id) : 'all';
  // A description we wrote automatically gets rewritten as settings change.
  let autoText = !draft.text || draft.text === describeScene(draft);
  const has = homeCategories();

  const preview = h('div', { class: 'scene-preview' });
  const where = () => (rooms === 'all' ? 'bütün ev' : rooms.map(areaName).filter(Boolean).join(', '));
  const previewTitle = h('span');
  const paintPreview = () => {
    const steps = planScene(draft, rooms);
    previewTitle.textContent = `Önizleme (${where()})`;
    preview.replaceChildren(
      h('p', { class: 'scene-text' }, draft.text && !autoText ? draft.text : describeScene(draft)),
      steps.length
        ? h('ul', { class: 'scene-steps-list' }, steps.map((s) => h('li', null, icon(s.icon, 16), h('span', null, s.device), h('strong', null, s.text))))
        : h('p', { class: 'muted small' }, 'Bu ayarlar seçilen odalarda şu an bir şeyi değiştirmiyor.'));
  };
  const changed = () => { if (autoText) textInput.placeholder = describeScene(draft); paintPreview(); paintDevices(); };

  // ---- name, icon, colour, description ----
  const nameInput = h('input', { class: 'input', value: draft.name, maxlength: 30, placeholder: 'Örneğin: Kitap okuma', 'aria-label': 'Sahne adı' });
  nameInput.addEventListener('input', () => { draft.name = nameInput.value; });
  const textInput = h('textarea', { class: 'input', rows: 2, maxlength: 240, placeholder: describeScene(draft), 'aria-label': 'Açıklama' });
  textInput.value = autoText ? '' : draft.text;
  textInput.addEventListener('input', () => { autoText = !textInput.value.trim(); draft.text = textInput.value.trim(); paintPreview(); });
  const iconRow = h('div', { class: 'pick-grid', role: 'radiogroup', 'aria-label': 'Simge' });
  const paintIcons = () => iconRow.replaceChildren(...ICONS.map((n) => h('button', {
    type: 'button', class: `pick-icon${draft.icon === n ? ' active' : ''}`, role: 'radio', 'aria-checked': String(draft.icon === n), 'aria-label': n,
    onclick: () => { draft.icon = n; paintIcons(); },
  }, icon(n, 20))));
  paintIcons();
  const toneRow = h('div', { class: 'pick-grid', role: 'radiogroup', 'aria-label': 'Renk' });
  const paintTones = () => toneRow.replaceChildren(...TONES.map((t, i) => h('button', {
    type: 'button', class: `pick-tone${draft.tone === t ? ' active' : ''}`, role: 'radio', 'aria-checked': String(draft.tone === t),
    'aria-label': `Renk ${i + 1}`, style: { '--tone': t }, onclick: () => { draft.tone = t; paintTones(); },
  })));
  paintTones();

  // ---- what it does: one row per kind ----
  const kindRow = (c) => {
    const missing = !has.has(c.key);
    return h('div', { class: `scene-row${missing ? ' missing' : ''}` },
      h('span', { class: 'scene-row-label' }, icon(c.icon, 16), c.name,
        missing ? h('a', { class: 'scene-missing-tag', href: `#/devices/add/${encodeURIComponent(c.products[0])}` }, 'evde yok · ekle') : null),
      valueEditor(c.key, () => draft[c.key] ?? null, (v) => { if (v == null) delete draft[c.key]; else draft[c.key] = v; }, changed, { label: c.name }));
  };
  const present = CATEGORIES.filter((c) => has.has(c.key) || (draft[c.key] != null && c.key !== 'tv' && c.key !== 'heater'));
  const absent = CATEGORIES.filter((c) => !present.includes(c));
  const kindsCard = card({ title: 'Ne yapsın', iconName: 'sparkle' },
    h('p', { class: 'muted small' }, 'Her cihaz türü için seçin; "Dokunma" seçilenler değişmez. Tek tek cihazlar için aşağıdaki "Cihaz cihaz" bölümüne bakın.'),
    h('div', { class: 'scene-rows' }, present.map(kindRow)),
    absent.length ? h('details', { class: 'scene-absent' },
      h('summary', null, `Evde olmayan cihazlar (${absent.length})`),
      h('p', { class: 'muted small' }, 'Bu cihazlar evinize eklendiğinde sahne onları da ayarlar. Şimdiden seçebilirsiniz.'),
      h('div', { class: 'scene-rows' }, absent.map(kindRow))) : null);

  // ---- where: rooms ----
  const roomBox = h('div', { class: 'scene-rooms', role: 'group', 'aria-label': 'Odalar' });
  const paintRooms = () => {
    const chip = (label, on, onclick) => h('button', { class: `room-chip small${on ? ' active' : ''}`, type: 'button', 'aria-pressed': String(on), onclick }, label);
    roomBox.replaceChildren(chip('Tüm odalar', rooms === 'all', () => { rooms = 'all'; paintRooms(); changed(); }),
      ...sortedAreas().map((a) => {
        const on = rooms !== 'all' && rooms.includes(a.area_id);
        return chip(a.name, on, () => {
          let next = rooms === 'all' ? [a.area_id] : on ? rooms.filter((x) => x !== a.area_id) : [...rooms, a.area_id];
          if (!next.length) next = 'all';
          rooms = next;
          paintRooms();
          changed();
        });
      }));
  };
  paintRooms();

  // ---- device by device ----
  const devBox = h('div', { class: 'scene-devs' });
  function paintDevices() {
    const list = sceneDevices(rooms);
    if (!list.length) { devBox.replaceChildren(h('p', { class: 'muted small' }, 'Seçilen odalarda sahnenin ayarlayabileceği cihaz yok.')); return; }
    const groups = new Map();
    for (const item of list) {
      const room = areaName(item.device.area_id) || 'Odasız';
      if (!groups.has(room)) groups.set(room, []);
      groups.get(room).push(item);
    }
    devBox.replaceChildren(...[...groups].map(([room, items]) => h('div', { class: 'scene-dev-group' },
      h('h4', null, room),
      items.map(({ device: d, kinds }) => {
        const own = draft.devices[d.id];
        const primary = kinds.find((k) => k !== 'tv' && k !== 'heater');
        const follows = kinds.map((k) => (draft[k] != null ? valueWords(k, draft[k]) : null)).filter(Boolean).join(', ') || 'değişmez';
        const sel = h('select', { class: 'select', 'aria-label': `${deviceName(d)} sahnede ne yapsın` },
          h('option', { value: 'follow', selected: !own }, `Sahnedeki gibi (${follows})`),
          h('option', { value: 'skip', selected: own?.mode === 'skip' }, 'Dokunma'),
          primary ? h('option', { value: 'set', selected: own?.mode === 'set' }, 'Kendi ayarı') : null);
        sel.addEventListener('change', () => {
          if (sel.value === 'follow') delete draft.devices[d.id];
          else if (sel.value === 'skip') draft.devices[d.id] = { mode: 'skip' };
          else draft.devices[d.id] = { mode: 'set', kind: primary, value: draft[primary] != null ? JSON.parse(JSON.stringify(draft[primary])) : firstValue(primary) };
          changed();
        });
        const cat = CATEGORIES.find((c) => c.key === (primary || kinds[0]));
        return h('div', { class: `scene-dev${own?.mode === 'skip' ? ' skipped' : ''}` },
          h('div', { class: 'scene-dev-head' }, icon(cat?.icon || 'devices', 16), h('strong', null, deviceName(d)), sel),
          own?.mode === 'set' ? valueEditor(own.kind, () => own.value, (v) => { own.value = v; }, () => paintPreview(), { none: false, label: deviceName(d) }) : null);
      }))));
  }

  // ---- notification when the scene runs (js/notify-links.js) ----
  const notifyMsg = h('input', { class: 'input', type: 'text', maxlength: 160, value: draft.notify?.message || '', placeholder: 'Örneğin: Sinema modu açıldı', 'aria-label': 'Bildirim metni' });
  notifyMsg.addEventListener('input', () => { if (draft.notify) draft.notify.message = notifyMsg.value; });
  const notifyField = h('label', { class: 'field', hidden: !draft.notify?.on }, h('span', null, 'Bildirim metni'), notifyMsg);
  const notifySwitch = toggle('Sahne açılınca bildirim gönder', (on) => {
    draft.notify = on ? { on: true, message: notifyMsg.value } : undefined;
    notifyField.hidden = !on;
    notifySwitch.set(on, false);
  });
  notifySwitch.set(Boolean(draft.notify?.on), false);

  // ---- saving ----
  const save = h('button', { class: 'btn primary', type: 'button' }, icon('check', 16), 'Kaydet');
  save.addEventListener('click', async () => {
    const name = draft.name.trim();
    if (!name) { toast('Sahneye bir ad verin', 'error'); nameInput.focus(); return; }
    if (SCENES.some((s) => s.id !== draft.id && s.name.toLocaleLowerCase('tr-TR') === name.toLocaleLowerCase('tr-TR'))) { toast('Bu adda bir sahne zaten var', 'error'); return; }
    const out = JSON.parse(JSON.stringify({ ...draft, name }));
    if (out.notify?.on && !String(out.notify.message || '').trim()) out.notify = { on: true, message: `${name} sahnesi açıldı` };
    if (out.light && out.light !== 'off') delete out.light._effect;
    for (const o of Object.values(out.devices)) if (o?.value && typeof o.value === 'object') delete o.value._effect;
    if (!Object.keys(out.devices).length) delete out.devices;
    out.text = autoText ? describeScene(out) : draft.text;
    if (out.text === 'Henüz bir şey ayarlanmadı.') { toast('En az bir ayar seçin', 'error'); return; }
    save.disabled = true;
    try {
      await saveScene(out);
      setSceneRooms(out.id, rooms);
      toast(existing ? `${name} kaydedildi` : `${name} eklendi`);
      location.hash = '#/scenes';
    } catch (e) { toast(`Kaydedilemedi: ${e.message}`, 'error'); save.disabled = false; }
  });
  const remove = existing ? h('button', { class: 'btn danger', type: 'button' }, icon('trash', 16), 'Sil') : null;
  remove?.addEventListener('click', async () => {
    if (!confirm(`"${existing.name}" sahnesi silinsin mi?${isDefaultScene(existing.id) ? ' Hazır sahneleri Sahneler ekranının altından geri getirebilirsiniz.' : ''}`)) return;
    try { await deleteScene(existing.id); toast(`${existing.name} silindi`); location.hash = '#/scenes'; } catch (e) { toast(`Silinemedi: ${e.message}`, 'error'); }
  });
  const restore = existing && isDefaultScene(existing.id) ? h('button', { class: 'btn ghost', type: 'button' }, icon('refresh', 16), 'Hazır haline döndür') : null;
  restore?.addEventListener('click', async () => {
    try { await saveScene(defaultScene(existing.id)); toast(`${existing.name} hazır haline döndü`); location.hash = '#/scenes'; } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); }
  });

  root.append(
    h('a', { class: 'back-link', href: '#/scenes' }, icon('left', 16), 'Sahneler'),
    h('div', { class: 'editor scene-editor' },
      card({ title: 'Sahne', iconName: draft.icon },
        h('label', { class: 'field' }, h('span', null, 'Ad'), nameInput),
        h('div', { class: 'field' }, h('span', null, 'Simge'), iconRow),
        h('div', { class: 'field' }, h('span', null, 'Renk'), toneRow),
        h('label', { class: 'field' }, h('span', null, 'Açıklama (isteğe bağlı)'), textInput)),
      kindsCard,
      card({ title: 'Nerede', iconName: 'rooms' },
        h('p', { class: 'muted small' }, 'Sahne yalnızca seçilen odalardaki cihazları değiştirir. "Tüm odalar" odası olmayan cihazları da kapsar.'),
        roomBox),
      card({ title: 'Cihaz cihaz', iconName: 'devices' },
        h('p', { class: 'muted small' }, 'Her cihaz sahnenin ayarını izler. İsterseniz birini dışarıda bırakın ya da ona kendi ayarını verin (örneğin yatak odası lambası %10, salon %70).'),
        devBox),
      card({ title: 'Bildirim', iconName: 'bell' },
        h('div', { class: 'setting-row' }, h('div', { class: 'setting-text' }, h('strong', null, 'Sahne açılınca bildirim gönder'),
          h('small', null, 'Bildirimleri açık telefonlara gider. Telefonda bildirimleri Bildirimler sekmesinden açın.')), notifySwitch),
        notifyField),
      h('section', { class: 'card' }, h('header', { class: 'card-head' }, h('span', { class: 'card-icon' }, icon('eye', 20)), h('h2', null, previewTitle)), preview)),
    h('div', { class: 'editor-bar' }, save, restore, h('span', { class: 'sep' }), remove));
  paintPreview();
  paintDevices();
  cleanup.push(store.onRegistry(() => paintDevices()));
}
