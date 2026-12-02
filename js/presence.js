// Who is home, for automations ("Biri eve gelince", "Evde kim var") and the line on Home.
//
// The reliable way is the Home Assistant app on each phone: it runs in the background, tells the
// Pi when the phone arrives home or leaves (even while the phone sleeps), and it's the person's
// own signed-in phone, so there's nothing to guess. Its phone shows up here by itself; one tap
// gives it to a person (Home Assistant's person.*).
// As an extra, the Pi can also look for phones on the home Wi-Fi (nmap_tracker,
// backends/live.js setUpPresence); a person with both counts as home when either says so.
//
//   people()                  [{ id, name, home, since, phones }] from the person.* states
//   presenceCard(cleanup)     Settings › "Evde kim var"

import { store } from './store.js';
import { h, toast, relTime, sleep, loadSettings } from './util.js';
import { memberHome } from './account.js';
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

// Distance in metres between two points (haversine).
function metres(a, b) {
  const R = 6371000, rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const distanceText = (m) => (m >= 10000 ? `${Math.round(m / 1000).toLocaleString('tr-TR')} km` : m >= 1000 ? `${(m / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} km` : `${Math.round(m)} m`);

/** Where each app phone is compared with the home's saved place: [{ phone, entity_id, distance, lat, lon, accuracy }]. */
export function phoneDistances(apps) {
  const z = store.get('zone.home')?.attributes;
  if (!z || !Number.isFinite(z.latitude) || !Number.isFinite(z.longitude)) return [];
  const home = { lat: z.latitude, lon: z.longitude };
  return apps.map((t) => {
    const st = store.get(t.entity_id);
    const lat = Number(st?.attributes?.latitude), lon = Number(st?.attributes?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return { phone: t.name, entity_id: t.entity_id, distance: metres(home, { lat, lon }), lat, lon, accuracy: Number(st.attributes.gps_accuracy) || null };
  }).filter(Boolean);
}

/**
 * The home's saved place looks wrong: no phone is anywhere near it (one far away could just be
 * travelling, so it's only a problem when none is close). Returns the phones with their
 * distances so the person picks the one that's at home now, or null.
 */
export function homeZoneProblem(apps) {
  const list = phoneDistances(apps);
  if (!list.length) return null;
  if (list.some((x) => x.distance <= 2000)) return null;
  if (!list.some((x) => x.distance > 20000)) return null;
  return list.sort((x, y) => x.distance - y.distance);
}

/** "Evde: Ayşe, Can" / "Evde kimse yok", or null when nobody's phone is set up. */
export function whoIsHomeText() {
  const list = people().filter((p) => p.phones);
  if (!list.length) return null;
  const home = list.filter((p) => p.home);
  return home.length ? `Evde: ${home.map((p) => p.name).join(', ')}` : 'Evde kimse yok';
}

const NEW = 20 * 60 * 1000; // seen for the first time in the last 20 minutes

// The guide for adding a phone with the Home Assistant app; it watches for the new phone and
// gives it to a person as soon as it appears.
export function addPhoneGuide({ backend, persons, onDone }) {
  let alive = true;
  const homeUrl = memberHome()?.url || loadSettings().hassUrl || '';
  const status = h('p', { class: 'pv-wait' }, h('span', { class: 'dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), 'Telefon bekleniyor…');
  const found = h('div', { class: 'pv-found' });
  const close = () => { alive = false; overlay.remove(); onDone?.(); };
  const copy = h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(homeUrl); toast('Adres kopyalandı'); } catch { toast(homeUrl); } } }, icon('copy', 14), 'Kopyala');
  const overlay = h('div', { class: 'pe-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Telefon ekle' },
    h('div', { class: 'pe-sheet pv-sheet' },
      h('header', { class: 'pe-head' }, h('h2', null, 'Telefon ekle'), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Kapat', onclick: close }, icon('close', 18))),
      h('div', { class: 'pv-body' },
        h('ol', { class: 'pv-steps' },
          h('li', null, 'Telefona ', h('strong', null, 'Home Assistant'), ' uygulamasını kurun: ',
            h('a', { href: 'https://apps.apple.com/app/home-assistant/id1099568401', target: '_blank', rel: 'noopener' }, 'iPhone (App Store)'), ' · ',
            h('a', { href: 'https://play.google.com/store/apps/details?id=io.homeassistant.companion.android', target: '_blank', rel: 'noopener' }, 'Android (Google Play)'), '.'),
          h('li', null, 'Uygulamayı açın; ev bulunamazsa “Adresi elle gir”e dokunup şu adresi yazın:',
            homeUrl ? h('div', { class: 'pv-url' }, h('code', null, homeUrl), copy) : null),
          h('li', null, 'Evra’ya girerken kullandığınız Home Assistant kullanıcı adı ve şifresiyle giriş yapın.'),
          h('li', null, 'Konum izni sorulunca ', h('strong', null, '“Her zaman izin ver”'), ' seçin (iPhone: önce “Uygulamayı kullanırken”, sonra Ayarlar → Home Assistant → Konum → “Her Zaman”). Bildirim iznine “İzin verme” diyebilirsiniz; bildirimler Evra’dan gelir.')),
        status, found,
        h('div', { class: 'btn-row' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Kapat')))));
  document.body.append(overlay);

  // Watch for a phone that wasn't there when the guide opened.
  (async () => {
    let before = null;
    while (alive) {
      try {
        const { apps } = await backend.presenceCandidates();
        if (!before) before = new Set(apps.map((x) => x.entity_id));
        const fresh = apps.filter((x) => !before.has(x.entity_id));
        if (fresh.length && alive) {
          status.replaceChildren(icon('check', 18), 'Telefon bağlandı.');
          status.className = 'pv-ok';
          found.replaceChildren(...fresh.map((t) => {
            const sel = h('select', { class: 'select', 'aria-label': `${t.name}: kimin?` },
              h('option', { value: '' }, 'Kimin telefonu?'), persons.map((pp) => h('option', { value: pp.id }, pp.name)), h('option', { value: '__new' }, 'Yeni kişi…'));
            sel.addEventListener('change', async () => {
              if (!sel.value) return;
              let person;
              if (sel.value === '__new') { const name = (prompt('Kişinin adı (örnek: Ayşe)') || '').trim(); if (!name) { sel.value = ''; return; } person = { name }; } else person = { id: sel.value };
              sel.disabled = true;
              try { await backend.assignPhone(t.entity_id, person); toast('Eklendi. Bu telefon evden çıkınca ve eve gelince Evra bilir.'); close(); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); sel.disabled = false; sel.value = ''; }
            });
            return h('div', { class: 'presence-free-row' }, icon('smartphone', 16), h('div', { class: 'presence-who' }, h('strong', null, t.name), h('small', { class: 'muted' }, t.model || '')), sel);
          }));
          return;
        }
      } catch { /* keep trying */ }
      await sleep(5000);
    }
  })();
}

export function presenceCard(cleanup) {
  const b = () => store.backend;
  const body = h('div', { class: 'presence-body' }, h('p', { class: 'muted small' }, 'Yükleniyor…'));
  const intro = h('p', { class: 'muted small' },
    'Her kişinin telefonu eve gelince “evde”, evden çıkınca “dışarıda” olur. Otomasyonlarda “Biri eve gelince” ve “Evde kim var” olarak kullanılır. En güvenilir yol telefona Home Assistant uygulamasını kurmaktır: arka planda çalışır, telefon uyurken de bilir.');
  let alive = true;
  cleanup.push(() => { alive = false; });

  async function draw() {
    if (!b() || b().mode !== 'live') {
      body.replaceChildren(h('p', { class: 'muted small' }, 'Örnek evde çalışmaz; gerçek evinize bağlanınca açılır.'));
      return;
    }
    if (store.status.state !== 'connected') {
      body.replaceChildren(h('p', { class: 'muted small' }, 'Uygulama Ana Sisteme bağlanınca görünür.'));
      return;
    }
    let data, entry;
    try { [data, entry] = await Promise.all([b().presenceCandidates(), b().presenceEntry()]); } catch (e) {
      body.replaceChildren(h('p', { class: 'muted small' }, `Telefon listesi okunamadı (yönetici hesabı gerekir): ${e.message}`));
      return;
    }
    if (!alive) return;
    drawPeople({ ...data, scanner: Boolean(entry) });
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
    return h('div', null,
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
  // Kept across redraws (the card redraws itself every few seconds).
  let wifiOpen = null;
  const openDiag = new Set();

  // What each of a person's phones says right now, and so why they count as home or away.
  function diagnose(p, trackers, apps) {
    const z = store.get('zone.home')?.attributes;
    const lines = (p.device_trackers || []).map((t) => {
      const st = store.get(t);
      const tr = trackers.find((x) => x.entity_id === t);
      const app = apps.find((x) => x.entity_id === t);
      const name = tr ? `${labelOf(tr)} (Wi-Fi)` : app?.name || t;
      const when = st ? relTime(st.last_updated || st.last_changed) : null;
      let say, ok = false;
      if (!st || st.state === 'unavailable') {
        say = tr ? 'Home Assistant bu cihazı henüz taramadı ya da cihaz kapalı. Birkaç dakika bekleyin; değişmezse “Yeniden tara”.' : 'Home Assistant’ta görünmüyor; telefon silinmiş olabilir.';
      } else if (tr) {
        const seen = st.attributes?.last_time_reachable;
        if (st.state === 'home') { ok = true; say = `Wi-Fi’da görülüyor${st.attributes?.ip ? ` (${st.attributes.ip})` : ''}.`; }
        else say = `Ana Sistem bu telefonu ${seen ? relTime(seen) : when} beri ev ağında görmüyor. Telefon Wi-Fi’dayken de böyleyse telefonun “özel Wi-Fi adresi” değişmiştir: iPhone → Ayarlar → Wi-Fi → ev ağı (i) → Özel Wi-Fi Adresi → Kapalı (ya da Sabit), sonra listeden telefonu yeniden seçin.`;
      } else {
        const lat = Number(st.attributes?.latitude), lon = Number(st.attributes?.longitude);
        if (st.state === 'home') { ok = true; say = 'Uygulama “evde” diyor.'; }
        else if (!Number.isFinite(lat)) say = 'Uygulama konum göndermiyor (izin “Her zaman” ve “Hassas konum” değil). Konumsuz uygulama evde olduğunuzu bilemez; Wi-Fi ile de ekleyin.';
        else if (z && Number.isFinite(z.latitude)) {
          const d = metres({ lat: z.latitude, lon: z.longitude }, { lat, lon });
          say = `Uygulamaya göre evden ${distanceText(d)} uzakta (ev bölgesi ${Math.round(z.radius || 100)} m${st.attributes?.gps_accuracy ? `, konum hassasiyeti ±${Math.round(st.attributes.gps_accuracy)} m` : ''}).`;
        } else say = 'Uygulama “dışarıda” diyor.';
      }
      return h('li', { class: ok ? 'ok' : '' }, h('strong', null, name), ` · ${st?.state || '–'}${when ? ` · ${when}` : ''}`, h('br'), h('span', null, say));
    });
    const box = h('details', { class: 'presence-diag' },
      h('summary', null, 'Neden evde / dışarıda?'),
      h('ul', null, lines),
      h('p', { class: 'muted small' }, 'Kişi, telefonlarından biri “evde” deyince evde sayılır. Uygulama konum gönderiyorsa onun yeri, Wi-Fi’dan eklenen telefon ağda görülüyorsa Wi-Fi yeterlidir.'));
    if (openDiag.has(p.id)) box.open = true;
    box.addEventListener('toggle', () => { if (box.open) openDiag.add(p.id); else openDiag.delete(p.id); });
    return box;
  }

  function drawPeople({ trackers, apps = [], people: persons, scanner }) {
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
      const viaApp = (p.device_trackers || []).some((t) => apps.some((x) => x.entity_id === t) || !trackers.some((x) => x.entity_id === t));
      const phones = (p.device_trackers || []).map((t) => {
        const tr = trackers.find((x) => x.entity_id === t);
        const app = apps.find((x) => x.entity_id === t);
        // The Home Assistant app on a phone, or a phone found on the Wi-Fi.
        const label = tr ? `${labelOf(tr)} (Wi-Fi)` : app?.name || store.get(t)?.attributes?.friendly_name || t.replace(/^device_tracker\./, '');
        const remove = h('button', { class: 'icon-btn', type: 'button', title: 'Bu telefonu kaldır', 'aria-label': 'Bu telefonu kaldır' }, icon('close', 14));
        remove.addEventListener('click', async () => {
          if (app) {
            const choice = prompt(`“${label}” için ne yapılsın?\n1 = Yalnızca bu kişiden ayır\n2 = Telefonu Home Assistant’tan tamamen sil (yeniden bağlamak için)`, '1');
            if (choice === '2') { removeAppPhone(app); return; }
            if (choice !== '1') return;
          } else if (!confirm('Bu telefon artık bu kişiye ait sayılmasın mı?')) return;
          try { await b().unassignPhone(t); draw(); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); }
        });
        // The app's phone that never sent a place: location access isn't "Always".
        const st = store.get(t);
        const noGps = !tr && st && !Number.isFinite(Number(st.attributes?.latitude));
        return h('span', { class: `presence-phone${tr ? '' : ' verified'}${noGps ? ' nogps' : ''}`, title: noGps ? 'Bu telefon konum göndermiyor' : '' }, icon(tr ? 'wifi' : 'smartphone', 13), label, noGps ? icon('alert', 13) : null, remove);
      });
      return h('div', { class: 'presence-person' },
        h('span', { class: `presence-dot${st?.home ? ' home' : ''}`, 'aria-hidden': 'true' }),
        h('div', { class: 'presence-who' },
          h('strong', null, p.name),
          h('small', { class: 'muted' }, st ? (st.home ? `evde · ${relTime(st.since)}` : `dışarıda · ${relTime(st.since)}`) : 'bekleniyor…'),
          viaApp ? null : h('small', { class: 'presence-hint' }, 'Yalnızca Wi-Fi ile izleniyor: telefon uyurken “dışarıda” görünebilir. Telefonuna Home Assistant uygulamasını kurun.'),
          (p.device_trackers || []).some((t) => apps.some((x) => x.entity_id === t) && !Number.isFinite(Number(store.get(t)?.attributes?.latitude)))
            ? h('small', { class: 'presence-hint' }, 'Telefon konum göndermiyor: Home Assistant uygulamasında konum izni “Her zaman” ve “Hassas konum” açık olmalı (iPhone: Ayarlar → Home Assistant → Konum). Sonra uygulamayı açıp aşağı çekerek yenileyin.')
            : null),
        h('div', { class: 'presence-phones' }, phones),
        diagnose(p, trackers, apps));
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

    // Phones with the Home Assistant app that nobody has yet.
    const freeApps = apps.filter((t) => !owner.has(t.entity_id));
    const addBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => addPhoneGuide({ backend: b(), persons, onDone: draw }) }, icon('plus', 16), 'Telefon ekle');
    const wifi = h('details', { class: 'presence-more presence-wifi', open: wifiOpen ?? (trackers.some((t) => owner.has(t.entity_id)) || !apps.length) },
      h('summary', null, 'Ek yöntem: Wi-Fi taraması (isteğe bağlı)'),
      h('p', { class: 'muted small' }, 'Uygulama kurulmayan telefonlar için: Ana Sistem ev ağını tarar. Telefonlar uyurken ağdan düşebildiği için tek başına uygulama kadar güvenilir değildir; uygulamayla birlikte kullanınca kişi, ikisinden biri “evde” dedikçe evde sayılır.'),
      ...(scanner ? [
        awayDelayRow(),
        h('div', { class: 'presence-free' }, phones.length ? phones.slice(0, 30).map((t) => freeRow(t, persons)) : h('p', { class: 'muted small' }, 'Henüz telefon görünmedi. Telefonunuzun Wi-Fi’ı açık olsun; tarama birkaç dakika sürer.')),
        others.length ? h('details', { class: 'presence-more' }, h('summary', null, `Diğer cihazlar (${others.length})`), h('div', { class: 'presence-free' }, others.slice(0, 40).map((t) => freeRow(t, persons)))) : null,
        smart.length ? h('p', { class: 'muted small' }, `${smart.length} akıllı ev cihazı (ampul, priz, kamera…) listede gösterilmiyor.`) : null,
        h('div', { class: 'btn-row' }, rescan),
        h('p', { class: 'muted small' }, 'iPhone’da Ayarlar → Wi-Fi → ev ağınız (i) → “Özel Wi-Fi Adresi” “Sabit” olmalı; “Dönüşümlü” seçiliyse telefon her gün başka bir cihaz gibi görünür.'),
      ] : [offerSetup()]).filter(Boolean));

    // The home's saved place far away from the phones: they can never be "home".
    const zone = homeZoneProblem(apps);
    let zoneBox = null;
    if (zone) {
      // One button per phone, with how far it is: only the one that's at home right now should be used
      // (another may be travelling).
      const pick = zone.map((x) => {
        const btn = h('button', { class: 'btn small', type: 'button' }, icon('pin', 14), `${x.phone} şu an evde`, h('small', null, ` · ${distanceText(x.distance)} uzakta`));
        btn.addEventListener('click', async () => {
          if (!confirm(`“${x.phone}” şu an evde mi? Evin konumu bu telefonun şu anki yeri olarak kaydedilecek. Hava durumu, gün doğumu/batımı ve “evde” bilgisi buna göre çalışır.`)) return;
          btn.disabled = true;
          try { await b().setHomeLocation(x.lat, x.lon); toast('Evin konumu güncellendi. Telefonlar bir iki dakika içinde “evde” görünür.'); setTimeout(draw, 3000); }
          catch (e) { toast(`Olmadı (yönetici hesabı gerekir): ${e.message}`, 'error'); btn.disabled = false; }
        });
        return btn;
      });
      zoneBox = h('div', { class: 'hint warn presence-zone' }, icon('alert', 16), h('div', null,
        h('strong', null, 'Hiçbir telefon evin kayıtlı konumunun yakınında değil'),
        h('p', null, 'Evin Home Assistant’taki konumu yanlış olabilir (örneğin Ana Sistem başka bir evde kurulduysa). Konum yanlışsa telefonlar Wi-Fi’da bile “dışarıda” görünür. En doğrusu: Ayarlar → Ev → Konum’da adresinizi arayıp seçin. Ya da şu an evde olan telefonu seçin (yurt dışındaki bir telefonu seçmeyin):'),
        h('div', { class: 'btn-row' }, pick)));
    }

    wifi.addEventListener('toggle', () => { wifiOpen = wifi.open; });
    body.replaceChildren(...[
      zoneBox,
      rows.length ? h('div', { class: 'presence-people' }, rows) : h('p', { class: 'muted small' }, 'Henüz kimsenin telefonu eklenmedi.'),
      freeApps.length ? h('h3', { class: 'presence-sub' }, 'Home Assistant uygulaması kurulu telefonlar') : null,
      freeApps.length ? h('div', { class: 'presence-free' }, freeApps.map((t) => appRow(t, persons))) : null,
      h('div', { class: 'btn-row' }, addBtn),
      wifi,
    ].filter(Boolean));
  }

  // Removes a phone with the Home Assistant app from Home Assistant, so it can be connected again
  // (in the app: sign out of the server, then add it again).
  async function removeAppPhone(t) {
    if (!confirm(`“${t.name}” Home Assistant’tan silinsin mi?\n\nYeniden bağlamak için telefonda Home Assistant uygulaması → Ayarlar → Companion App → sunucu → “Sunucuyu sil/Çıkış yap”, sonra uygulamayı açıp yeniden giriş yapın.`)) return;
    try { await b().removeAppPhone(t.entity_id); toast(`${t.name} silindi`); draw(); }
    catch (e) { toast(`Silinemedi (yönetici hesabı gerekir): ${e.message}`, 'error'); }
  }

  // A phone with the Home Assistant app: its own name, and who it belongs to.
  function appRow(t, persons) {
    const sel = h('select', { class: 'select', 'aria-label': `${t.name}: kimin?` },
      h('option', { value: '' }, 'Kimin telefonu?'), persons.map((pp) => h('option', { value: pp.id }, pp.name)), h('option', { value: '__new' }, 'Yeni kişi…'));
    sel.addEventListener('change', async () => {
      if (!sel.value) return;
      let person;
      if (sel.value === '__new') { const name = (prompt('Kişinin adı (örnek: Ayşe)') || '').trim(); if (!name) { sel.value = ''; return; } person = { name }; } else person = { id: sel.value };
      sel.disabled = true;
      try { await b().assignPhone(t.entity_id, person); toast('Eklendi'); draw(); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); sel.disabled = false; sel.value = ''; }
    });
    const st = store.get(t.entity_id);
    const del = h('button', { class: 'icon-btn danger', type: 'button', title: 'Telefonu sil', 'aria-label': `${t.name}: telefonu sil` }, icon('trash', 16));
    del.addEventListener('click', () => removeAppPhone(t));
    return h('div', { class: 'presence-free-row' }, icon('smartphone', 16),
      h('div', { class: 'presence-who' }, h('strong', null, t.name,
        st?.state === 'home' ? h('span', { class: 'presence-new' }, 'evde') : null),
        h('small', { class: 'muted' }, t.model || 'Home Assistant uygulaması')),
      sel, del);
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
        toast('Eklendi. Birkaç dakika içinde evde ya da dışarıda olarak görünür.');
        draw();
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
  const tick = setInterval(() => {
    if (!alive || document.hidden) return;
    if (body.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return;
    if (document.querySelector('.pe-overlay')) return;
    draw();
  }, 15000);
  cleanup.push(() => clearInterval(tick));
  let lastState = null;
  const off = store.onStatus((st) => { if (alive && st.state !== lastState) { lastState = st.state; draw(); } });
  if (typeof off === 'function') cleanup.push(off);
  return card({ title: 'Evde kim var', iconName: 'home', className: 'presence-card' }, intro, body);
}
