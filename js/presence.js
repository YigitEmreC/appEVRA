// Who is home: a phone on the home Wi-Fi means its person is home, until the phone leaves
// the Wi-Fi (10 minutes without it, as a sleeping iPhone drops off now and then).
//
// No app on the phones is needed: Home Assistant's network scanner (nmap_tracker) looks for
// them on the home network every few minutes (backends/live.js setUpPresence). Each phone
// is given to a person (Home Assistant's person.*), which is "home" or "away"; automations
// use those (views/automation-editor.js: "Biri eve gelince / evden çıkınca", "Evde kim var").
//
//   people()                  [{ id, name, home, since, phones }] from the person.* states
//   presenceCard(cleanup)     Settings › "Evde kim var": switch it on, give phones to people

import { store } from './store.js';
import { h, toast, relTime } from './util.js';
import { icon } from './icons.js';
import { card } from './components.js';

/** The people Home Assistant knows, with whether they are home. */
export function people() {
  return [...store.states.values()]
    .filter((s) => s.entity_id.startsWith('person.'))
    .map((s) => ({
      id: s.entity_id,
      pid: s.attributes?.id || null, // the person's id in Home Assistant's person list
      name: s.attributes?.friendly_name || s.entity_id.slice(7),
      home: s.state === 'home',
      known: s.state === 'home' || s.state === 'not_home' || (s.state !== 'unknown' && s.state !== 'unavailable'),
      since: s.last_changed,
      phones: (s.attributes?.device_trackers || []).length,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

/** "Evde: Ayşe, Can" / "Evde kimse yok", or null when nobody's phone is set up. */
export function whoIsHomeText() {
  const list = people().filter((p) => p.phones);
  if (!list.length) return null;
  const home = list.filter((p) => p.home);
  return home.length ? `Evde: ${home.map((p) => p.name).join(', ')}` : 'Evde kimse yok';
}

const NEW = 20 * 60 * 1000; // seen for the first time in the last 20 minutes

export function presenceCard(cleanup) {
  const b = () => store.backend;
  const body = h('div', { class: 'presence-body' }, h('p', { class: 'muted small' }, 'Yükleniyor…'));
  const intro = h('p', { class: 'muted small' },
    'Telefonunuz ev Wi-Fi’ına bağlanınca evde, Wi-Fi’dan çıkınca (yaklaşık 10 dakika sonra) dışarıda sayılırsınız. Telefona ek uygulama gerekmez. Otomasyonlarda “Biri eve gelince” ve “Evde kim var” olarak kullanılır.');
  let alive = true;
  cleanup.push(() => { alive = false; });

  async function draw() {
    if (!b() || b().mode !== 'live') {
      body.replaceChildren(h('p', { class: 'muted small' }, 'Örnek evde telefon taraması yok; gerçek evinize bağlanınca açılır.'));
      return;
    }
    if (store.status.state !== 'connected') {
      body.replaceChildren(h('p', { class: 'muted small' }, 'Uygulama Ana Sisteme bağlanınca görünür.'));
      return;
    }
    let entry;
    try { entry = await b().presenceEntry(); } catch (e) { body.replaceChildren(h('p', { class: 'muted small' }, `Okunamadı: ${e.message}`)); return; }
    if (!alive) return;
    if (!entry) { offerSetup(); return; }
    let data;
    try { data = await b().presenceCandidates(); } catch (e) {
      body.replaceChildren(h('p', { class: 'muted small' }, `Telefon listesi okunamadı (yönetici hesabı gerekir): ${e.message}`));
      return;
    }
    if (!alive) return;
    drawPeople(data);
  }

  function offerSetup() {
    const btn = h('button', { class: 'btn primary', type: 'button' }, icon('wifi', 16), 'Evdeki telefonları bulmayı aç');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Açılıyor…';
      try {
        await b().setUpPresence();
        toast('Açıldı. Telefonlar birkaç dakika içinde listede görünür.');
        setTimeout(draw, 4000);
      } catch (e) {
        toast(`Açılamadı: ${e.message}`, 'error');
        btn.disabled = false;
        btn.replaceChildren(icon('wifi', 16), 'Evdeki telefonları bulmayı aç');
      }
    });
    body.replaceChildren(
      h('p', { class: 'muted small' }, 'Ana Sistem, ev ağına bağlı telefonları birkaç dakikada bir kontrol eder. Bilgi evde kalır; Evra’ya gönderilmez.'),
      h('div', { class: 'btn-row' }, btn));
  }

  function drawPeople({ trackers, people: persons }) {
    const owner = new Map();
    for (const p of persons) for (const t of p.device_trackers || []) owner.set(t, p);
    const live = people();
    const stateOf = (personId) => live.find((x) => x.pid === personId) || live.find((x) => x.name === persons.find((p) => p.id === personId)?.name);

    // The people with their phones.
    const rows = persons.filter((p) => (p.device_trackers || []).length).map((p) => {
      const st = stateOf(p.id);
      const phones = (p.device_trackers || []).map((t) => {
        const tr = trackers.find((x) => x.entity_id === t);
        const remove = h('button', { class: 'icon-btn', type: 'button', title: 'Bu telefonu kaldır', 'aria-label': 'Bu telefonu kaldır' }, icon('close', 14));
        remove.addEventListener('click', async () => {
          if (!confirm('Bu telefon artık bu kişiye ait sayılmasın mı?')) return;
          try { await b().unassignPhone(t); draw(); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); }
        });
        return h('span', { class: 'presence-phone' }, icon('smartphone', 13), tr?.name || tr?.mac || t, remove);
      });
      return h('div', { class: 'presence-person' },
        h('span', { class: `presence-dot${st?.home ? ' home' : ''}`, 'aria-hidden': 'true' }),
        h('div', { class: 'presence-who' },
          h('strong', null, p.name),
          h('small', { class: 'muted' }, st ? (st.home ? `evde · ${relTime(st.since)}` : `dışarıda · ${relTime(st.since)}`) : 'bekleniyor…')),
        h('div', { class: 'presence-phones' }, phones));
    });

    // The phones on the network nobody has claimed yet.
    const free = trackers.filter((t) => !owner.has(t.entity_id));
    const list = h('div', { class: 'presence-free' }, free.length ? free.slice(0, 40).map((t) => freeRow(t, persons)) : h('p', { class: 'muted small' }, 'Henüz cihaz görünmedi. Telefonunuzun Wi-Fi’ı açık olsun; tarama birkaç dakika sürer.'));
    const rescan = h('button', { class: 'btn small ghost', type: 'button' }, icon('refresh', 14), 'Yeniden tara');
    rescan.addEventListener('click', async () => {
      rescan.disabled = true;
      try { await b().rescanPresence(); toast('Tarama başladı; bir dakika sonra liste yenilenir.'); setTimeout(draw, 60000); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); }
      setTimeout(() => { rescan.disabled = false; }, 5000);
    });

    body.replaceChildren(
      rows.length ? h('div', { class: 'presence-people' }, rows) : h('p', { class: 'muted small' }, 'Henüz kimsenin telefonu eklenmedi. Aşağıdan telefonunuzu bulup adınızı verin.'),
      h('h3', { class: 'presence-sub' }, 'Ağda görülen cihazlar'),
      h('p', { class: 'muted small' }, 'Telefonunuzu bulmak için: telefonun Wi-Fi’ını kapatıp açın, sonra “Yeniden tara”ya basın; listenin en üstünde “yeni” olarak görünür. Adında çoğu zaman “iPhone” ya da telefonun modeli yazar.'),
      list,
      h('div', { class: 'btn-row' }, rescan),
      h('p', { class: 'muted small' }, 'iPhone’da Ayarlar → Wi-Fi → ev ağınız (i) → “Özel Wi-Fi Adresi” “Sabit” olmalı; “Dönüşümlü” seçiliyse telefon her gün başka bir cihaz gibi görünür. Android’de ev ağının ayarında “Cihaz MAC’i” ya da “Rastgele MAC” yerine sabit adres seçin.'));
  }

  function freeRow(t, persons) {
    const isNew = t.created && Date.now() - t.created < NEW;
    const sel = h('select', { class: 'select', 'aria-label': `${t.name || t.mac}: kimin?` },
      h('option', { value: '' }, 'Kimin telefonu?'),
      persons.map((p) => h('option', { value: p.id }, p.name)),
      h('option', { value: '__new' }, 'Yeni kişi…'));
    sel.addEventListener('change', async () => {
      if (!sel.value) return;
      let person;
      if (sel.value === '__new') {
        const name = (prompt('Kişinin adı (örnek: Ayşe)') || '').trim();
        if (!name) { sel.value = ''; return; }
        person = { name };
      } else person = { id: sel.value };
      sel.disabled = true;
      try {
        await b().assignPhone(t.entity_id, person);
        toast('Eklendi. Birkaç dakika içinde evde ya da dışarıda olarak görünür.');
        draw();
      } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); sel.disabled = false; sel.value = ''; }
    });
    return h('div', { class: 'presence-free-row' },
      icon(/iphone|android|galaxy|pixel|redmi|xiaomi|huawei|oppo|samsung|phone/i.test(t.name) ? 'smartphone' : 'devices', 16),
      h('div', { class: 'presence-who' }, h('strong', null, t.name || 'Adsız cihaz', isNew ? h('span', { class: 'presence-new' }, 'yeni') : null), h('small', { class: 'muted' }, t.mac)),
      sel);
  }

  // Draws now and again whenever the connection changes (onStatus calls it straight away).
  let lastState = null;
  const off = store.onStatus((st) => { if (alive && st.state !== lastState) { lastState = st.state; draw(); } });
  if (typeof off === 'function') cleanup.push(off);
  return card({ title: 'Evde kim var', iconName: 'home', className: 'presence-card' }, intro, body);
}
