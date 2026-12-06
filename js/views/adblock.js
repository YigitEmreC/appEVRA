// Settings › Ev › Reklam engelleyici: blocks ads and trackers for every device at home (phones,
// TV, computers), with AdGuard Home on the Pi (backends/live.js adblockStatus / setUpAdblock).
// One switch turns it on and off; the modem must send the home's DNS to the Pi, which this card
// explains with the Pi's address.

import { store } from '../store.js';
import { h, toast } from '../util.js';
import { icon } from '../icons.js';
import { card, toggle } from '../components.js';
import { loadData, saveData, cachedData } from '../appdata.js';
import { websiteOrigin } from '../account.js';

// Sites the ad blocker leaves alone. AdGuard Home can only subscribe to lists by address, so the
// list is an address on the Evra website with the sites in it (webEVRA lib/adblock-allow.js),
// added and removed with Home Assistant's AdGuard actions. Kept with the home (js/appdata.js).
const ALLOW_KEY = 'adblockAllow';
// AdGuard's safe search (YouTube restricted mode, filtered Google/Bing): off unless the home turns it on.
// Set once when the key is missing, so a home that had it on by accident gets it off.
const SAFE_KEY = 'adblockSafeSearch';
const cleanSite = (v) => String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
const isSite = (v) => /^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/.test(v);
async function applyAllow(sites) {
  const cur = cachedData(ALLOW_KEY) || (await loadData(ALLOW_KEY)) || {};
  const call = (svc, data) => store.backend.callService('adguard', svc, data);
  if (cur.url) { try { await call('remove_url', { url: cur.url }); } catch { /* already gone */ } }
  // Always there (also with no allowed sites): it also keeps phones from going round the Pi's DNS.
  const url = `${websiteOrigin() || 'https://evrasmarthome.com'}/api/adblock-allow?s=${encodeURIComponent(sites.join(','))}`;
  await call('add_url', { name: 'Evra', url });
  try { await call('refresh', { force: true }); } catch { /* AdGuard refreshes it by itself */ }
  await saveData(ALLOW_KEY, { sites, url, v: 2 });
}

export function adblockCard(cleanup) {
  const body = h('div', { class: 'adblock-body' }, h('p', { class: 'muted small' }, 'Yükleniyor…'));
  const b = () => store.backend;
  let alive = true;
  let stopWatch = () => {};
  cleanup.push(() => { alive = false; stopWatch(); });

  async function draw() {
    if (!b() || b().mode !== 'live') { body.replaceChildren(h('p', { class: 'muted small' }, 'Örnek evde çalışmaz; gerçek evinize bağlanınca açılır.')); return; }
    if (store.status.state !== 'connected') { body.replaceChildren(h('p', { class: 'muted small' }, 'Uygulama Ana Sisteme bağlanınca görünür.')); return; }
    let st;
    try { st = await b().adblockStatus(); } catch (e) { body.replaceChildren(h('p', { class: 'muted small' }, `Okunamadı (yönetici hesabı gerekir): ${e.message}`)); return; }
    if (!alive) return;
    if (!st.supervisor) { body.replaceChildren(h('p', { class: 'muted small' }, 'Bu yalnızca Ana Sistemde (Home Assistant OS) çalışır.')); return; }
    if (!st.entry || !st.protection) { offerSetup(st); return; }
    drawOn(st);
  }

  function offerSetup(st) {
    const btn = h('button', { class: 'btn primary', type: 'button' }, icon('shield', 16), st.installed ? 'Reklam engelleyiciyi bağla' : 'Reklam engelleyiciyi kur');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Kuruluyor… (birkaç dakika sürebilir)';
      try { await b().setUpAdblock(); toast('Reklam engelleyici kuruldu'); draw(); } catch (e) {
        toast(`Kurulamadı: ${e.message}`, 'error');
        btn.disabled = false;
        btn.replaceChildren(icon('shield', 16), 'Tekrar dene');
      }
    });
    body.replaceChildren(
      h('p', { class: 'muted small' }, 'Ana Sisteme AdGuard Home kurulur. Evdeki bütün cihazlarda (telefon, televizyon, bilgisayar) reklamlar ve takip kodları açılmadan engellenir; uygulama kurmaya gerek kalmaz.'),
      h('div', { class: 'btn-row' }, btn));
  }

  function drawOn(st) {
    const sw = toggle('Reklam engelleyici', async (on) => {
      try { await store.call('switch', on ? 'turn_on' : 'turn_off', st.protection); toast(on ? 'Reklamlar engelleniyor' : 'Reklam engelleyici kapalı'); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); }
    });
    const stats = h('p', { class: 'muted small adblock-stats' });
    const noQueries = h('p', { class: 'hint warn adblock-hint', hidden: true }, icon('alert', 14),
      'Henüz hiçbir cihaz Ana Sisteme sormuyor: reklamlar engellenmiyor. Aşağıdaki "Evdeki cihazlarda çalışması için" adımlarını yapın.');

    // ---- allowed sites ----
    const allowList = h('div', { class: 'adblock-allow-list' });
    const allowInput = h('input', { class: 'input', type: 'text', inputmode: 'url', placeholder: 'ornek.com', 'aria-label': 'İzin verilecek site', autocomplete: 'off', spellcheck: 'false' });
    const allowAdd = h('button', { class: 'btn small', type: 'submit' }, icon('plus', 14), 'Ekle');
    let sites = [...(cachedData(ALLOW_KEY)?.sites || [])];
    const paintAllow = () => allowList.replaceChildren(...(sites.length ? sites.map((site) => h('span', { class: 'presence-phone' }, site,
      h('button', { class: 'icon-btn', type: 'button', title: 'Kaldır', 'aria-label': `${site}: kaldır`, onclick: () => saveSites(sites.filter((x) => x !== site)) }, icon('close', 14))))
      : [h('span', { class: 'muted small' }, 'Henüz yok.')]));
    async function saveSites(next) {
      allowAdd.disabled = true;
      try { await applyAllow(next); sites = next; paintAllow(); toast(next.length ? 'İzin verilen siteler güncellendi (1–2 dakika içinde geçerli)' : 'Bütün sitelerde yine engelleniyor'); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); }
      allowAdd.disabled = false;
    }
    const allowForm = h('form', { class: 'adblock-allow-form' }, allowInput, allowAdd);
    allowForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const site = cleanSite(allowInput.value);
      if (!isSite(site)) { toast('ornek.com gibi bir site adı yazın', 'error'); return; }
      if (sites.includes(site)) { allowInput.value = ''; return; }
      allowInput.value = '';
      saveSites([...sites, site]);
    });
    loadData(ALLOW_KEY).then((v) => {
      if (v?.sites) { sites = [...v.sites]; paintAllow(); }
      // Homes set up before the list carried the no-settings rules get it once, by themselves.
      if (!v || v.v !== 2) applyAllow(v?.sites || []).catch(() => { /* tried again next time */ });
    }).catch(() => {});
    paintAllow();
    const safe = st.safeSearch && store.get(st.safeSearch) ? toggle('Güvenli arama', async (on) => {
      await store.call('switch', on ? 'turn_on' : 'turn_off', st.safeSearch); // shows its own error, the switch flips back
      saveData(SAFE_KEY, { on }).catch(() => {});
      toast(on ? 'Güvenli arama açık: YouTube kısıtlı modda' : 'Güvenli arama kapalı');
    }) : null;
    if (safe) {
      loadData(SAFE_KEY).then((v) => {
        if (v) return;
        return store.call('switch', 'turn_off', st.safeSearch).then(() => saveData(SAFE_KEY, { on: false }));
      }).catch(() => { /* tried again next time */ });
    }
    stopWatch();
    stopWatch = store.watch([st.protection, st.blocked, st.ratio, st.queries, st.safeSearch].filter(Boolean), () => {
      const on = store.get(st.protection)?.state === 'on';
      sw.set(on, false);
      safe?.set(store.get(st.safeSearch)?.state === 'on', false);
      const val = (id) => { const s = id && store.get(id); const n = s ? parseFloat(s.state) : NaN; return Number.isFinite(n) ? n : null; };
      const blocked = val(st.blocked), ratio = val(st.ratio), queries = val(st.queries);
      stats.textContent = [
        blocked != null ? `Bugün ${Math.round(blocked).toLocaleString('tr-TR')} istek engellendi` : null,
        ratio != null ? `(%${ratio.toLocaleString('tr-TR', { maximumFractionDigits: 1 })})` : null,
        queries != null ? `· toplam ${Math.round(queries).toLocaleString('tr-TR')} istek` : null,
      ].filter(Boolean).join(' ');
      // No questions at all yet: the home's devices don't ask the Pi, the modem still needs the DNS setting.
      noQueries.hidden = !(queries === 0 && on);
    });
    body.replaceChildren(
      h('div', { class: 'setting-row' }, h('div', { class: 'setting-text' }, h('strong', null, 'Reklamları ve takipçileri engelle'),
        h('small', null, 'Bir site düzgün açılmazsa kısa süre kapatıp deneyin.')), sw),
      stats,
      noQueries,
      safe ? h('div', { class: 'setting-row' }, h('div', { class: 'setting-text' }, h('strong', null, 'Güvenli arama'),
        h('small', null, 'Açıkken evdeki bütün cihazlarda YouTube kısıtlı modda açılır, Google ve Bing’de yetişkin içerik gizlenir. Çocuklu evler için; varsayılan kapalı.')), safe) : null,
      h('div', { class: 'adblock-allow' },
        h('strong', null, 'İzin verilen siteler'),
        h('small', { class: 'muted' }, 'Bu sitelerde reklam engelleyici çalışmaz (örneğin reklamsız açılmayan bir haber sitesi ya da bir banka). Alt adresler de dahildir.'),
        allowList, allowForm),
      h('details', { class: 'adblock-help' },
        h('summary', null, 'Evdeki cihazlarda çalışması için (bir kez)'),
        h('ol', null,
          h('li', null, 'Modemin yönetim sayfasını açın (çoğunlukla 192.168.1.1).'),
          h('li', null, 'DHCP ya da LAN ayarlarında "DNS sunucusu" alanına Ana Sistemin adresini yazın: ', h('strong', null, st.ip || 'Ana Sistemin adresi')),
          h('li', null, 'Kaydedin; telefonlar ve televizyon Wi-Fi’a yeniden bağlanınca reklamlar gider.')),
        h('p', { class: 'muted small' }, 'Modeme erişiminiz yoksa Destek sekmesinden bize yazın; kurulumda biz yaparız. Ana Sistem kapalıyken internetin çalışmaya devam etmesi için modemde ikinci DNS olarak 1.1.1.1 yazabilirsiniz.')));
  }

  draw();
  let last = null;
  const off = store.onStatus((s) => { if (alive && s.state !== last) { last = s.state; draw(); } });
  cleanup.push(off);
  return card({ title: 'Reklam engelleyici', iconName: 'shield', className: 'adblock-card' }, body);
}
