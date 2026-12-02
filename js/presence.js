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
import { h, toast, relTime, sleep } from './util.js';
import { loadData, saveData, cachedData } from './appdata.js';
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

// Phones confirmed as someone's (Wi-Fi off: gone; Wi-Fi on: back). Kept with the home.
const VERIFIED = 'presenceVerified';
const verifiedAt = (trackerId) => cachedData(VERIFIED)?.[trackerId] || null;
async function markVerified(trackerId) {
  const cur = cachedData(VERIFIED) || (await loadData(VERIFIED)) || {};
  await saveData(VERIFIED, { ...cur, [trackerId]: Date.now() });
}

// A fresh scan (the scanner reloads and forgets the past), then that device's answer:
// 'home' | 'not_home' | null when no answer came in time.
async function freshScan(backend, trackerId, timeout = 110000) {
  const started = Date.now();
  await backend.rescanPresence();
  const end = started + timeout;
  await sleep(12000);
  while (Date.now() < end) {
    const st = store.get(trackerId);
    if (st && (st.state === 'home' || st.state === 'not_home') && Date.parse(st.last_changed) >= started - 2000) return st.state;
    await sleep(4000);
  }
  const st = store.get(trackerId);
  return st && (st.state === 'home' || st.state === 'not_home') ? st.state : null;
}

/** "Is this phone really mine?": Wi-Fi off, it must disappear; Wi-Fi on, it must come back. */
export function verifyPhone({ backend, trackerId, label, person, onDone }) {
  const text = h('div', { class: 'pv-text' });
  const buttons = h('div', { class: 'btn-row' });
  const close = () => { alive = false; overlay.remove(); onDone?.(); };
  let alive = true;
  const step = (lines, btns) => { text.replaceChildren(...lines.map((l) => (typeof l === 'string' ? h('p', null, l) : l))); buttons.replaceChildren(...btns); };
  const btn = (label2, cls, fn) => h('button', { class: `btn ${cls}`, type: 'button', onclick: fn }, label2);
  const waiting = (line) => step([h('p', { class: 'pv-wait' }, h('span', { class: 'dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), line), 'Bu yaklaşık 1 dakika sürer; bu pencere açık kalsın.'], [btn('Vazgeç', 'ghost', close)]);

  const start = () => step([
    `“${label}” cihazının ${person ? `${person} kişisinin` : 'sizin'} telefonu olduğunu doğrulayalım.`,
    h('ol', null,
      h('li', null, 'Bu telefonda Wi-Fi’ı kapatın (Denetim Merkezi’nden değil, Ayarlar → Wi-Fi’dan kapatın). Mobil veri açık kalsın.'),
      h('li', null, 'Sonra aşağıdaki düğmeye basın.')),
  ], [btn('Wi-Fi’ı kapattım', 'primary', off), btn('Vazgeç', 'ghost', close)]);

  async function off() {
    waiting('Ev ağı taranıyor…');
    let r;
    try { r = await freshScan(backend, trackerId); } catch (e) { if (alive) step([`Tarama başlatılamadı: ${e.message}`], [btn('Kapat', 'ghost', close)]); return; }
    if (!alive) return;
    if (r === 'home') {
      step(['Bu cihaz hâlâ ağda görünüyor, yani Wi-Fi’ı kapattığınız telefon bu değil.', 'Listeden başka bir cihazı deneyin. (Wi-Fi’ı Denetim Merkezi’nden kapattıysanız telefon ağda kalır; Ayarlar’dan kapatıp tekrar deneyin.)'],
        [btn('Tekrar dene', 'primary', start), btn('Kapat', 'ghost', close)]);
      return;
    }
    if (r !== 'not_home') { step(['Tarama sonucu gelmedi. Biraz sonra tekrar deneyin.'], [btn('Tekrar dene', 'primary', start), btn('Kapat', 'ghost', close)]); return; }
    step(['Telefon ağdan kayboldu.', 'Şimdi Wi-Fi’ı tekrar açın, telefon ev ağına bağlanınca aşağıdaki düğmeye basın.'], [btn('Wi-Fi’ı açtım', 'primary', on), btn('Vazgeç', 'ghost', close)]);
  }
  async function on() {
    waiting('Telefon ağda aranıyor…');
    let r;
    try { r = await freshScan(backend, trackerId); } catch (e) { if (alive) step([`Tarama başlatılamadı: ${e.message}`], [btn('Kapat', 'ghost', close)]); return; }
    if (!alive) return;
    if (r === 'home') {
      try { await markVerified(trackerId); } catch { /* the check itself worked */ }
      step([h('p', { class: 'pv-ok' }, icon('check', 18), 'Doğrulandı: bu telefon sizin.'), 'Artık evde ya da dışarıda olduğunuz bu telefonla izlenir.'], [btn('Tamam', 'primary', close)]);
    } else {
      step(['Telefon ağda henüz görünmedi. Wi-Fi’a bağlandığından emin olup tekrar deneyin.'], [btn('Tekrar dene', 'primary', on), btn('Kapat', 'ghost', close)]);
    }
  }

  const overlay = h('div', { class: 'pe-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Telefonu doğrula' },
    h('div', { class: 'pe-sheet pv-sheet' },
      h('header', { class: 'pe-head' }, h('h2', null, 'Telefonu doğrula'),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Kapat', onclick: close }, icon('close', 18))),
      h('div', { class: 'pv-body' }, text, buttons)));
  document.body.append(overlay);
  start();
}

export function presenceCard(cleanup) {
  const b = () => store.backend;
  const body = h('div', { class: 'presence-body' }, h('p', { class: 'muted small' }, 'Yükleniyor…'));
  const intro = h('p', { class: 'muted small' },
    'Telefonunuz ev Wi-Fi’ına bağlanınca evde, Wi-Fi’dan çıkınca (aşağıda seçtiğiniz süre kadar sonra) dışarıda sayılırsınız. Telefona ek uygulama gerekmez. Otomasyonlarda “Biri eve gelince” ve “Evde kim var” olarak kullanılır.');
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
    await loadData(VERIFIED).catch(() => null); // which phones were confirmed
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

  // Phones: a private (random) Wi-Fi address, a phone maker, or a phone-like name.
  const PHONE_MAKER = /apple|samsung|xiaomi|huawei|oppo|vivo|oneplus|google|motorola|realme|honor|nothing|tecno|infinix|sony mobile|lg electronics/i;
  const PHONE_NAME = /iphone|ipad|android|galaxy|pixel|redmi|xiaomi|huawei|oppo|samsung|phone|telefon/i;
  const phoneLike = (t) => t.private || PHONE_MAKER.test(t.maker) || PHONE_NAME.test(t.name);
  const labelOf = (t) => t.name || (t.maker ? `${t.maker.replace(/,? (inc|ltd|co|corp|corporation|limited)\.?$/i, '')} cihazı` : t.private ? 'Özel adresli cihaz' : 'Adsız cihaz');
  // On the Wi-Fi now, from the scanner's own entity (once it's switched on).
  const liveOf = (t) => {
    const st = store.get(t.entity_id);
    return st ? { home: st.state === 'home', ip: st.attributes?.ip || null } : null;
  };
  let shownAll = false;

  function drawPeople({ trackers, people: persons }) {
    // Home Assistant adds the scanner's devices switched off; switched on, they say whether
    // they're on the Wi-Fi right now. Once per visit, phones and unknown devices only.
    const hidden = trackers.filter((t) => t.disabled && !t.smart).map((t) => t.entity_id);
    if (hidden.length && !shownAll) {
      shownAll = true;
      b().presenceShowAll(hidden).then((n) => { if (n && alive) setTimeout(draw, 20000); }).catch(() => {});
    }
    const owner = new Map();
    for (const p of persons) for (const t of p.device_trackers || []) owner.set(t, p);
    const live = people();
    const stateOf = (personId) => live.find((x) => x.pid === personId) || live.find((x) => x.name === persons.find((p) => p.id === personId)?.name);

    // The people with their phones.
    const rows = persons.filter((p) => (p.device_trackers || []).length).map((p) => {
      const st = stateOf(p.id);
      const viaWifi = (p.device_trackers || []).some((t) => trackers.some((x) => x.entity_id === t));
      const phones = (p.device_trackers || []).map((t) => {
        const tr = trackers.find((x) => x.entity_id === t);
        // Not from the Wi-Fi scan: the Home Assistant app on a phone (its location).
        const label = tr ? labelOf(tr) : `${store.get(t)?.attributes?.friendly_name || t.replace(/^device_tracker\./, '')} (Home Assistant uygulaması)`;
        const remove = h('button', { class: 'icon-btn', type: 'button', title: 'Bu telefonu kaldır', 'aria-label': 'Bu telefonu kaldır' }, icon('close', 14));
        remove.addEventListener('click', async () => {
          if (!confirm('Bu telefon artık bu kişiye ait sayılmasın mı?')) return;
          try { await b().unassignPhone(t); draw(); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); }
        });
        const ok = tr && verifiedAt(t);
        const check = tr && !ok ? h('button', { class: 'btn small ghost pv-btn', type: 'button', onclick: () => verifyPhone({ backend: b(), trackerId: t, label, person: p.name, onDone: draw }) }, 'Doğrula') : null;
        return h('span', { class: `presence-phone${ok ? ' verified' : ''}` }, icon(tr ? 'wifi' : 'smartphone', 13), label,
          ok ? h('span', { class: 'presence-new' }, '✓ doğrulandı') : null, check, remove);
      });
      return h('div', { class: 'presence-person' },
        h('span', { class: `presence-dot${st?.home ? ' home' : ''}`, 'aria-hidden': 'true' }),
        h('div', { class: 'presence-who' },
          h('strong', null, p.name),
          h('small', { class: 'muted' }, st ? (st.home ? `evde · ${relTime(st.since)}` : `dışarıda · ${relTime(st.since)}`) : 'bekleniyor…'),
          viaWifi ? null : h('small', { class: 'presence-hint' }, 'Wi-Fi’dan görülmüyor: aşağıdan telefonunu bu kişiye ver.')),
        h('div', { class: 'presence-phones' }, phones));
    });

    // The devices nobody has claimed yet: phones first, those on the Wi-Fi now at the top.
    const free = trackers.filter((t) => !owner.has(t.entity_id));
    const rank = (t) => (phoneLike(t) ? 0 : 2) + (liveOf(t)?.home ? 0 : 1);
    const sorted = [...free].sort((a, c) => rank(a) - rank(c) || (c.created || 0) - (a.created || 0));
    const phones = sorted.filter((t) => phoneLike(t) && !t.smart);
    const others = sorted.filter((t) => !phoneLike(t) && !t.smart);
    const smart = sorted.filter((t) => t.smart);
    const rescan = h('button', { class: 'btn small ghost', type: 'button' }, icon('refresh', 14), 'Yeniden tara');
    rescan.addEventListener('click', async () => {
      rescan.disabled = true;
      try { await b().rescanPresence(); toast('Tarama başladı; bir dakika sonra liste yenilenir.'); setTimeout(draw, 60000); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); }
      setTimeout(() => { rescan.disabled = false; }, 5000);
    });

    body.replaceChildren(...[
      rows.length ? h('div', { class: 'presence-people' }, rows) : h('p', { class: 'muted small' }, 'Henüz kimsenin telefonu eklenmedi. Aşağıdan telefonunuzu bulup adınızı verin.'),
      awayDelayRow(),
      h('h3', { class: 'presence-sub' }, 'Telefon olabilecek cihazlar'),
      h('p', { class: 'muted small' }, 'Telefonunuz evin Wi-Fi’ına bağlıyken listede “şu an Wi-Fi’da” yazar. iPhone’lar çoğu zaman “Apple cihazı” ya da “Özel adresli cihaz” olarak görünür. Emin değilseniz telefonun Wi-Fi’ını kapatıp “Yeniden tara”ya basın: kaybolan sizinkidir.'),
      h('div', { class: 'presence-free' }, phones.length ? phones.slice(0, 30).map((t) => freeRow(t, persons)) : h('p', { class: 'muted small' }, 'Henüz telefon görünmedi. Telefonunuzun Wi-Fi’ı açık olsun; tarama birkaç dakika sürer.')),
      others.length ? h('details', { class: 'presence-more' }, h('summary', null, `Diğer cihazlar (${others.length})`), h('div', { class: 'presence-free' }, others.slice(0, 40).map((t) => freeRow(t, persons)))) : null,
      smart.length ? h('p', { class: 'muted small' }, `${smart.length} akıllı ev cihazı (ampul, priz, kamera…) listede gösterilmiyor.`) : null,
      h('div', { class: 'btn-row' }, rescan),
      h('p', { class: 'muted small' }, 'iPhone’da Ayarlar → Wi-Fi → ev ağınız (i) → “Özel Wi-Fi Adresi” “Sabit” olmalı; “Dönüşümlü” seçiliyse telefon her gün başka bir cihaz gibi görünür. Android’de ev ağının ayarında “Cihaz MAC’i” ya da “Rastgele MAC” yerine sabit adres seçin.'),
    ].filter(Boolean));
  }

  // How long a phone must be gone before its person counts as away. A sleeping iPhone stops
  // answering for a few minutes now and then, so short times give false "left home"s.
  function awayDelayRow() {
    const CHOICES = [[300, '5 dakika'], [600, '10 dakika'], [1200, '20 dakika (önerilen)'], [1800, '30 dakika'], [3600, '1 saat']];
    const sel = h('select', { class: 'select', 'aria-label': 'Dışarıda sayılma süresi', disabled: true }, h('option', null, 'Okunuyor…'));
    b().presenceAwayDelay().then((cur) => {
      const list = cur != null && !CHOICES.some(([v]) => v === cur) ? [[cur, `${Math.round(cur / 60)} dakika`], ...CHOICES] : CHOICES;
      sel.replaceChildren(...list.map(([v, l]) => h('option', { value: v, selected: v === cur }, l)));
      sel.disabled = false;
      if (cur != null && cur < 600) warn.hidden = false;
    }).catch(() => { sel.replaceChildren(h('option', null, 'Okunamadı')); });
    sel.addEventListener('change', async () => {
      sel.disabled = true;
      try { await b().setPresenceAwayDelay(Number(sel.value)); toast('Kaydedildi'); warn.hidden = Number(sel.value) >= 600; } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); }
      sel.disabled = false;
    });
    const warn = h('p', { class: 'presence-hint', hidden: true }, 'Bu süre kısa: telefon uyurken ağdan düşünce evdeyken "dışarıda" görünebilirsiniz. 20 dakika önerilir.');
    return h('div', { class: 'presence-delay' },
      h('div', { class: 'setting-row' },
        h('div', { class: 'setting-text' }, h('strong', null, 'Dışarıda sayılma süresi'),
          h('small', null, 'Telefon bu kadar süre ağda görünmezse kişi dışarıda sayılır. Telefonlar uyurken Wi-Fi’ı bir süre kapatabildiği için çok kısa olmasın.')),
        sel),
      warn);
  }

  function freeRow(t, persons) {
    const isNew = t.created && Date.now() - t.created < NEW;
    const now = liveOf(t);
    const sel = h('select', { class: 'select', 'aria-label': `${labelOf(t)}: kimin?` },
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
        toast('Eklendi. Şimdi bu telefonun gerçekten doğru telefon olduğunu doğrulayalım.');
        const who = person.name || persons.find((x) => x.id === person.id)?.name;
        verifyPhone({ backend: b(), trackerId: t.entity_id, label: labelOf(t), person: who, onDone: draw });
      } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); sel.disabled = false; sel.value = ''; }
    });
    const details = [t.private ? 'özel adres (çoğu zaman telefon)' : null, now?.ip, t.mac].filter(Boolean).join(' · ');
    return h('div', { class: 'presence-free-row' },
      icon(phoneLike(t) ? 'smartphone' : 'devices', 16),
      h('div', { class: 'presence-who' },
        h('strong', null, labelOf(t),
          now?.home ? h('span', { class: 'presence-new' }, 'şu an Wi-Fi’da') : null,
          isNew ? h('span', { class: 'presence-new' }, 'yeni') : null),
        h('small', { class: 'muted' }, details)),
      sel);
  }

  // Draws now and again whenever the connection changes (onStatus calls it straight away).
  let lastState = null;
  const off = store.onStatus((st) => { if (alive && st.state !== lastState) { lastState = st.state; draw(); } });
  if (typeof off === 'function') cleanup.push(off);
  return card({ title: 'Evde kim var', iconName: 'home', className: 'presence-card' }, intro, body);
}
