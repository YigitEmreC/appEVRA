import { HOME } from '../config.js';
import { store } from '../store.js';
import { h, num, numVal, isAvailable, loadSettings, saveSettings, setPrefs, toast, effectiveTheme, homeSource, liteWanted } from '../util.js';
import { getCustom } from '../custom.js';
import { icon } from '../icons.js';
import { card, toggle } from '../components.js';
import { signOut } from '../backends/live.js';
import { accountPanel } from './account-ui.js';
import { openLegal } from '../legal.js';
import { locationCard } from './location-ui.js';
import { backupCard } from '../home-care.js';
import { updatesCard, systemCard, piTempCard, zigbeeCard } from './system.js';
import { awayCard } from '../away-sim.js';
import { wakeAvailable, wakeMode, wakeProblem } from '../wake.js';
import { getLang, setLang } from '../i18n.js';
import { accountsUrl, useAccountsServer, WEBSITE_ACCOUNTS, LOCAL_ACCOUNTS, member, memberHome, canUseAssistant } from '../account.js';
import { presenceCard } from '../presence.js';
import { adblockCard } from './adblock.js';
import { canKeepAwake } from '../screen.js';
import { PANEL_FEATURES, panelOn, setPanel, quickPicker } from '../panel.js';
import { batteryDevices } from '../device-health.js';
import { deviceName, areaName } from '../store.js';
import { themeCards } from './customize.js';
import { assistantName, setAssistantName, loadPersonas, onPersonas } from '../personas.js';

export function renderSettings(root, cleanup, { reconnect, query }) {
  const settings = loadSettings();

  // ---- connection -------------------------------------------------------
  const statusLine = h('p', { class: 'status-line' });
  cleanup.push(store.onStatus((s) => {
    const label = { connected: 'Bağlı', connecting: 'Bağlanıyor…', reconnecting: 'Yeniden bağlanıyor…', error: 'Sorun', idle: 'Bağlı değil' }[s.state] || s.state;
    statusLine.replaceChildren(...[h('span', { class: `status-dot ${s.state}` }), `${s.mode === 'demo' ? 'Örnek ev' : 'Canlı'} · ${label}`, s.message ? h('span', { class: 'muted' }, ` — ${s.message}`) : null].filter(Boolean));
  }));

  let mode = settings.mode;
  const modeTabs = h('div', { class: 'segmented', role: 'tablist' });
  const urlInput = h('input', { class: 'input', type: 'url', value: settings.hassUrl, 'aria-label': 'Merkez (Home Assistant) adresi', placeholder: 'http://homeassistant.local:8123' });
  const urlField = h('label', { class: 'field' }, h('span', null, 'Merkez (Home Assistant) adresi'), urlInput);
  const liveHelp = h('p', { class: 'muted small' }, 'Bağlan, Home Assistant\'ın kendi giriş sayfasını açar. Şifreniz yalnızca Home Assistant\'a gider; uygulama bu cihazda bir oturum anahtarı saklar.');
  // Where the home's address comes from by itself: the Evra add-on on the Pi, or the Evra account.
  const home = memberHome();
  const source = homeSource();
  const homeNote = source === 'account'
    ? h('p', { class: 'hint' }, icon('home', 16), `Evra hesabınız sizi ${home?.name ? `"${home.name}" evine` : 'evinize'} kendiliğinden bağlar.`)
    : source === 'site'
      ? h('p', { class: 'hint' }, icon('home', 16), 'Bu Evra evinizin merkezinden açıldı, bu yüzden ona doğrudan bağlanır.')
      : (member() && settings.mode === 'demo'
        ? h('p', { class: 'hint' }, icon('home', 16), 'Evra hesabınız henüz bir eve bağlı değil, bu yüzden örnek ev gösteriliyor. Eviniz kurulunca Evra hesabınızı ona bağlar.')
        : null);
  const drawMode = () => {
    modeTabs.replaceChildren(...[['demo', 'Örnek ev'], ['live', 'Canlı']].map(([id, label]) => h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(mode === id), class: mode === id ? 'active' : '',
      onclick: () => { mode = id; drawMode(); },
    }, label)));
    urlField.hidden = mode !== 'live';
    liveHelp.hidden = mode !== 'live';
  };
  drawMode();

  const connectBtn = h('button', { class: 'btn primary', type: 'button' }, 'Bağlan');
  connectBtn.addEventListener('click', () => {
    let url = urlInput.value.trim().replace(/\/+$/, '');
    if (mode === 'live' && !/^https?:\/\//.test(url)) { toast('The address must start with http:// or https://', 'error'); return; }
    saveSettings({ mode, hassUrl: url || settings.hassUrl });
    reconnect();
  });
  const signOutBtn = h('button', { class: 'btn ghost', type: 'button' }, 'Çıkış yap');
  signOutBtn.addEventListener('click', () => { signOut(); toast('Home Assistant oturumu kapatıldı'); if (loadSettings().mode === 'live') reconnect(); });

  // ---- demo controls ----------------------------------------------------
  const demoCard = card({ title: 'Örnek ev araçları', iconName: 'sparkle', className: 'dev-only' },
    h('p', { class: 'muted small' }, 'Uygulamayı ve taklit edilen otomasyonları denemek için odada bir şeyler olmuş gibi yapın.'),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', type: 'button', onclick: () => store.backend?.simulate?.toggleWindow() }, icon('window', 16), 'Pencereyi aç / kapat'),
      h('button', { class: 'btn', type: 'button', onclick: () => store.backend?.simulate?.walkIn() }, icon('person', 16), 'Biri içeri girsin'),
      h('button', { class: 'btn', type: 'button', onclick: () => store.backend?.simulate?.nudgeTemperature(-0.5) }, icon('minus', 16), '0.5°'),
      h('button', { class: 'btn', type: 'button', onclick: () => store.backend?.simulate?.nudgeTemperature(0.5) }, icon('plus', 16), '0.5°'),
      h('button', { class: 'btn', type: 'button', onclick: () => { store.backend?.simulate?.updateAvailable(); toast('Yeni bir Home Assistant güncellemesi var'); } }, icon('refresh', 16), 'Güncelleme varmış gibi yap')),
    h('p', { class: 'muted small' }, 'Örnek evde değiştirdiğiniz cihazlar, odalar ve otomasyonlar bu cihazda saklanır.'),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn danger', type: 'button', onclick: () => {
        if (!confirm('Örnek ev sıfırlansın mı? Cihazlar, odalar ve otomasyonlar ilk haline döner.')) return;
        store.backend?.resetDemo?.();
        reconnect();
        toast('Örnek ev ilk haline döndü');
      } }, icon('refresh', 16), 'Örnek evi sıfırla')));
  cleanup.push(store.onStatus((s) => { demoCard.hidden = s.mode !== 'demo'; }));

  // ---- preferences -------------------------------------------------------
  const themeTabs = h('div', { class: 'segmented theme-tabs', role: 'radiogroup', 'aria-label': 'Görünüm' });
  // Language: set once here, kept on this device (i18n.js). Turkish is the default.
  // The names stay in their own language, whatever language is chosen.
  const langTabs = h('div', { class: 'segmented lang-tabs', role: 'radiogroup', 'aria-label': 'Dil / Language / اللغة', 'data-no-i18n': '' });
  const drawLang = () => {
    const cur = getLang();
    langTabs.replaceChildren(...[['tr', 'Türkçe'], ['en', 'English'], ['ar', 'العربية']].map(([id, label]) => h('button', {
      type: 'button', role: 'radio', lang: id, 'aria-checked': String(cur === id), class: cur === id ? 'active' : '',
      onclick: () => { if (getLang() !== id) setLang(id); },
    }, label)));
  };
  drawLang();
  window.addEventListener('evra-lang', drawLang);
  cleanup.push(() => window.removeEventListener('evra-lang', drawLang));
  const devSwitch = toggle('Geliştirici modu', (on) => { setPrefs({ devMode: on }); toast(on ? 'Geliştirici modu açık' : 'Geliştirici modu kapalı'); });
  // Light mode for slow devices (util.js applyLite) and the "Hey EvrAI" wake word (js/wake.js).
  const liteTabs = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Panel modu' });
  const wakeSwitch = wakeAvailable() ? toggle('Hey EvrAI', (on) => {
    setPrefs({ wakeWord: on });
    toast(on ? '"Hey EvrAI" açık: bu cihaz dinliyor' : '"Hey EvrAI" kapalı');
  }) : null;
  const drawPrefs = () => {
    const { theme, devMode } = loadSettings();
    themeTabs.replaceChildren(...[['light', 'Açık', 'sun'], ['dark', 'Koyu', 'moon'], ['auto', 'Otomatik', 'auto']].map(([id, label, ic]) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(theme === id), class: theme === id ? 'active' : '',
      title: id === 'auto' ? 'Bu cihazın açık/koyu ayarını izle' : `Her zaman ${label.toLocaleLowerCase('tr-TR')} tema`,
      onclick: () => setPrefs({ theme: id }),
    }, icon(ic, 16), label)));
    devSwitch.set(devMode);
    const { lite, wakeWord } = loadSettings();
    liteTabs.replaceChildren(...[['auto', 'Otomatik'], ['on', 'Açık'], ['off', 'Kapalı']].map(([id, label]) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(lite === id), class: lite === id ? 'active' : '',
      onclick: () => setPrefs({ lite: id }),
    }, label)));
    wakeSwitch?.set(wakeWord, !canUseAssistant());
  };
  drawPrefs();
  window.addEventListener('evra-prefs', drawPrefs);
  cleanup.push(() => window.removeEventListener('evra-prefs', drawPrefs));
  // Household tariff: a cheaper price up to a monthly limit, a higher one above it (js/util.js).
  const priceField = (key, label, value, step) => {
    const inp = h('input', { class: 'input', type: 'number', min: 0, step, value, 'aria-label': label });
    inp.addEventListener('change', () => {
      const v = parseFloat(String(inp.value).replace(',', '.'));
      if (Number.isFinite(v) && v >= 0) { saveSettings({ [key]: v }); toast('Kaydedildi'); } else toast('3,24 gibi bir sayı girin', 'error');
    });
    return h('label', { class: 'field' }, h('span', null, label), inp);
  };
  const price = h('div', { class: 'price-fields' },
    priceField('priceLow', `Elektrik: aylık ${settings.priceLimit} kWh'a kadar (₺/kWh)`, settings.priceLow, 0.01),
    priceField('priceHigh', `Elektrik: aylık ${settings.priceLimit} kWh üstü (₺/kWh)`, settings.priceHigh, 0.01),
    priceField('priceLimit', 'Kademe sınırı (kWh/ay)', settings.priceLimit, 1),
    h('small', { class: 'muted' }, 'Konut tarifesi: ayın ilk kısmı düşük, sınırın üstü yüksek fiyatla hesaplanır. Enerji ekranındaki aylık tutar buna göre.'));

  // ---- batteries -----------------------------------------------------------
  const batteryList = h('ul', { class: 'battery-list' });
  // Every battery device in the home (js/device-health.js batteryDevices), the emptiest first.
  let stopBatteries = () => {};
  let batterySig = null;
  const drawBatteries = () => {
    const list = batteryDevices().sort((a, b) => (b.low - a.low) || ((a.pct ?? 101) - (b.pct ?? 101)));
    batteryList.replaceChildren(...(list.length ? list.map((x) => {
      const s = x.entity && store.get(x.entity);
      const gone = s && !isAvailable(s);
      const text = gone ? 'ulaşılamıyor' : x.silent ? 'bildirmiyor' : x.pct == null ? (x.low ? 'zayıf' : 'iyi') : x.word ? (x.low ? 'zayıf' : x.pct >= 100 ? 'dolu' : 'orta') : `${x.pct}%`;
      return h('li', null, icon('battery', 18),
        h('a', { href: `#/devices/${encodeURIComponent(x.d.id)}` }, deviceName(x.d), areaName(x.d.area_id) ? h('small', { class: 'muted' }, ` · ${areaName(x.d.area_id)}`) : null),
        h('strong', { class: x.low ? 'low' : '' }, text));
    }) : [h('li', { class: 'muted small' }, 'Evde pilli cihaz yok.')]));
  };
  const watchBatteries = () => {
    const ids = batteryDevices().map((x) => x.entity).filter(Boolean);
    const sig = ids.join(',');
    if (sig === batterySig) { drawBatteries(); return; }
    batterySig = sig;
    stopBatteries();
    stopBatteries = ids.length ? store.watch(ids, drawBatteries) : (drawBatteries(), () => {});
  };
  cleanup.push(store.onRegistry(watchBatteries));
  cleanup.push(() => stopBatteries());

  // ---- more preferences: start page, keep the screen on ------------------------------------
  const startSel = h('select', { class: 'select', 'aria-label': 'Açılış sayfası' },
    [['home', 'Ana sayfa'], ['devices', 'Cihazlar'], ['scenes', 'Sahneler'], ['automations', 'Otomasyonlar'], ['energy', 'Enerji'], ['remotes', 'Kumandalar'], ['chat', 'EvrAI']]
      .map(([v, l]) => h('option', { value: v, selected: (settings.startPage || 'home') === v }, l)));
  startSel.addEventListener('change', () => { setPrefs({ startPage: startSel.value }); toast('Uygulama bundan sonra bu sayfayla açılır'); });
  const awakeSwitch = canKeepAwake() ? toggle('Ekranı açık tut', (on) => { setPrefs({ keepAwake: on }); toast(on ? 'Evra açıkken ekran kapanmaz' : 'Ekran kendi ayarına göre kapanır'); }) : null;
  awakeSwitch?.set(settings.keepAwake === true);

  // ---- the page, in four tabs -------------------------------------------------------------
  // Genel: how the app looks and behaves on this device. Ev: the home's people, places and
  // extras. Ana Sistem: the Pi (connection, updates, restart, temperature, backups). Hesap:
  // the Evra account, support and the legal texts.
  const TABS = [['general', 'Genel', 'gear'], ['home', 'Ev', 'home'], ['system', 'Ana Sistem', 'cpu'], ['account', 'Hesap', 'person']];
  const tab = TABS.some(([id]) => id === query?.get('tab')) ? query.get('tab') : 'general';
  const tabBar = h('div', { class: 'segmented settings-tabs', role: 'tablist', 'aria-label': 'Ayar bölümleri' },
    TABS.map(([id, label, ic]) => h('a', { role: 'tab', href: `#/settings?tab=${id}`, 'aria-selected': String(tab === id), class: tab === id ? 'active' : '' }, icon(ic, 16), label)));

  const sections = {
    general: () => [
      card({ title: 'Görünüm', iconName: 'palette' },
        settingRow('Dil', 'Uygulamanın dili. Bu cihazda saklanır; varsayılan Türkçe.', langTabs),
        settingRow('Açık / koyu', 'Otomatik, bu cihazın açık/koyu ayarını izler.', themeTabs),
        settingRow('Panel modu', `Duvar paneli ve yavaş cihazlar için: geçiş animasyonları, bulanıklık, gölgeler ve hareketli arka plan kapanır; renkler ve tema aynı kalır. Otomatik: duvar panelinde kendiliğinden açılır; bu cihazda şu an ${liteWanted() ? 'açık' : 'kapalı'}.`, liteTabs)),
      lookCard(),
      evraiCard(cleanup),
      card({ title: 'Bu cihaz', iconName: 'tablet' },
        settingRow('Açılış sayfası', 'Uygulama açılınca ilk görünen sayfa.', startSel),
        awakeSwitch ? settingRow('Ekranı açık tut', 'Duvar ekranı için: Evra açıkken ekran kararmaz. Telefonda pili daha çabuk bitirir.', awakeSwitch) : null,
        wakeSwitch ? settingRow(wakeMode() === 'home' ? 'Uyandırma kelimesiyle konuş' : `"Hey ${assistantName()}" ile uyandır`, (wakeMode() === 'home' ? `Elleriniz doluyken uyandırma kelimesini söyleyin, sonra konuşun: sesli sohbet açılır. Bu cihazda ses evdeki Ana Sistem’de (openWakeWord) dinlenir, buluta gitmez; kelime Home Assistant’ın sesli asistanında seçilir (ör. "Hey Jarvis").${wakeProblem() ? ` ${wakeProblem()}` : ''}` : `Elleriniz doluyken: "Hey ${assistantName()}" deyin, sonra sorunuzu sorun. Açıkken bu cihaz ortamı dinler ve ses, tarayıcının ses tanıma hizmetine (Google) gider; yalnızca duvar paneli gibi sabit cihazlarda açın. Uygulama arka plandayken dinlemez.`), wakeSwitch)
          : settingRow(`"Hey ${assistantName()}" ile uyandır`, 'Bu cihazda çalışmaz: tarayıcısında ses tanıma yok (duvar panelindeki Fully Kiosk ya da http:// adresi gibi). Telefonda veya bilgisayarda Chrome ya da Edge ile https adresinden kullanılabilir.', null),
        h('a', { class: 'setting-link', href: '#/notifications' }, icon('bell', 18), h('span', null, 'Bildirimler'), icon('right', 16))),
      card({ title: 'Duvar paneli', iconName: 'tablet' },
        h('p', { class: 'muted small' }, 'Bu cihaz için. Duvar panelinde hepsi açık gelir, telefonda kapalı; istediğinizi açıp kapatın.'),
        ...PANEL_FEATURES.map(([key, title, hint]) => {
          const sw = toggle(title, (on) => setPanel(key, on));
          sw.set(panelOn(key));
          return settingRow(title, hint, sw);
        }),
        settingRow('Bekleme ekranında hızlı işlemler', 'Bekleme ekranında bunlara dokununca ekran açılmaz, yalnızca o işlem yapılır. En çok 4 tane seçin.', null),
        quickPicker()),
    ],
    home: () => [
      h('div', { class: 'shortcut-row' },
        h('a', { class: 'shortcut', href: '#/setup' }, icon('sparkle', 20), h('span', null, 'Kurulum sihirbazı'), icon('right', 16)),
        h('a', { class: 'shortcut', href: '#/devices?tab=rooms' }, icon('rooms', 20), h('span', null, 'Odalar'), icon('right', 16)),
        h('a', { class: 'shortcut', href: '#/energy' }, icon('chart', 20), h('span', null, 'Enerji ve iklim'), icon('right', 16)),
        h('a', { class: 'shortcut', href: '#/remotes' }, icon('remote', 20), h('span', null, 'Kumandalar'), icon('right', 16)),
        h('a', { class: 'shortcut', href: '#/history' }, icon('clock', 20), h('span', null, 'Olay geçmişi'), icon('right', 16))),
      presenceCard(cleanup),
      awayCard(cleanup),
      adblockCard(cleanup),
      locationCard(cleanup),
      card({ title: 'Elektrik tarifesi', iconName: 'bolt' }, price),
      card({ title: 'Sensör pilleri', iconName: 'battery' }, batteryList),
      demoCard,
    ],
    system: () => [
      card({ title: 'Bağlantı', iconName: 'home' }, statusLine, homeNote, modeTabs, urlField, liveHelp, h('div', { class: 'btn-row' }, connectBtn, signOutBtn)),
      updatesCard(cleanup),
      systemCard(),
      zigbeeCard(cleanup),
      piTempCard(cleanup),
      backupCard(),
    ],
    account: () => [
      card({ title: 'Evra hesabı', iconName: 'person', className: 'account-card' }, accountPanel(cleanup), accountsServerField()),
      h('a', { class: 'shortcut', href: '#/support' }, icon('sos', 20), h('span', null, 'Destek'), icon('right', 16)),
      legalCard(),
      card({ title: 'Gelişmiş', iconName: 'gear' },
        settingRow('Geliştirici modu', 'Teknik ayrıntıları gösterir: varlık listeleri, model ve yazılım numaraları, JSON düzenleme ve örnek ev araçları.', devSwitch)),
      h('p', { class: 'muted small about' }, 'Evra · Home Assistant üzerinde çalışır', h('span', { class: 'dev-only' }, ' · ürün listesi js/catalog.js içinde')),
    ],
  };
  root.append(tabBar, ...sections[tab]().filter(Boolean));
}

// Gizlilik ve koşullar: the legal texts (js/legal.js) and the assistant consent,
// which can be taken back here (KVKK: consent can be withdrawn at any time).
function legalCard() {
  const consentLine = h('p', { class: 'muted small' });
  const withdraw = h('button', { class: 'btn ghost small', type: 'button' }, 'Onayı geri al');
  const paint = () => {
    const c = loadSettings().aiConsent;
    consentLine.textContent = c
      ? `Yapay zekâ asistanı için açık rıza verildi (${new Date(c.at).toLocaleDateString('tr-TR')}).`
      : 'Yapay zekâ asistanı için açık rıza verilmedi; asistan ilk açıldığında sorulur.';
    withdraw.hidden = !c;
  };
  withdraw.addEventListener('click', () => {
    saveSettings({ aiConsent: null });
    paint();
    toast('Onay geri alındı. Asistan, tekrar onay verene kadar kullanılamaz.');
  });
  paint();
  const open = (id, label) => h('button', { class: 'btn ghost small', type: 'button', onclick: () => openLegal(id) }, icon('external', 14), label);
  return card({ title: 'Gizlilik ve koşullar', iconName: 'lock' },
    h('div', { class: 'btn-row' },
      open('gizlilik', 'Gizlilik ve KVKK'), open('kosullar', 'Kullanım koşulları'), open('yapayzeka', 'Yapay zekâ onayı')),
    h('div', { class: 'btn-row' }, consentLine, withdraw));
}

// Developer mode: where Evra accounts live. The local service on this computer,
// or the Evra website, whose members are in Cloudflare D1.
function accountsServerField() {
  const input = h('input', { class: 'input', id: 'accounts-url', type: 'url', value: accountsUrl(), placeholder: WEBSITE_ACCOUNTS, spellcheck: 'false' });
  const save = h('button', { class: 'btn small', type: 'submit' }, 'Bu adresi kullan');
  const pick = (url, label) => h('button', { class: 'btn small ghost', type: 'button', onclick: () => { input.value = url; form.requestSubmit(); } }, label);
  const form = h('form', { class: 'stack dev-only accounts-server' },
    h('div', { class: 'field' }, h('label', { for: 'accounts-url' }, 'Evra hesapları adresi'), input,
      h('small', { class: 'muted' }, `Evra web sitesi (üye hesapları, Cloudflare D1): ${WEBSITE_ACCOUNTS}. Web sitesi olmadan çalışmak için bu bilgisayardaki yedek: ${LOCAL_ACCOUNTS}. Asistanın ACCOUNTS_URL ayarı aynı olmalı. Değiştirmek buradaki oturumu kapatır.`)),
    h('div', { class: 'btn-row' }, save, pick(WEBSITE_ACCOUNTS, 'Evra web sitesi'), pick(LOCAL_ACCOUNTS, 'Bu bilgisayar')));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const url = input.value.trim();
    if (!/^https?:\/\/[^\s]+$/.test(url)) { toast('http:// ya da https:// ile başlayan bir adres girin', 'error'); return; }
    if (url.replace(/\/+$/, '') === accountsUrl()) { toast('Bu adres zaten kullanılıyor'); return; }
    useAccountsServer(url);
    toast('Evra hesapları adresi kaydedildi. Yeniden giriş yapın.');
  });
  return form;
}

// ---- notifications on this device (js/push.js) ---------------------------------------

// Settings → Genel → EvrAI: the name the household gives its assistant (js/personas.js). It's
// shown in the EvrAI tab, used by "Hey <name>" (js/wake.js) and EvrAI calls itself by it.
function evraiCard(cleanup) {
  if (!canUseAssistant()) return null;
  const input = h('input', { class: 'input', type: 'text', maxlength: 20, id: 'evrai-name', placeholder: 'EvrAI', autocomplete: 'off' });
  const save = h('button', { class: 'btn primary small', type: 'submit' }, icon('check', 16), 'Kaydet');
  const reset = h('button', { class: 'btn ghost small', type: 'button' }, 'EvrAI\'ye dön');
  const fill = () => { if (document.activeElement !== input) input.value = assistantName() === 'EvrAI' ? '' : assistantName(); reset.hidden = assistantName() === 'EvrAI'; };
  const saveName = async (name) => {
    save.disabled = true;
    try {
      await setAssistantName(name);
      toast(`Asistanınızın adı artık "${assistantName()}". "Hey ${assistantName()}" diyebilirsiniz.`);
    } catch (e) { toast(`Kaydedilemedi: ${e.message}`, 'error'); }
    save.disabled = false;
    fill();
  };
  const form = h('form', { class: 'evrai-name-form' },
    h('label', { for: 'evrai-name' }, 'Asistanın adı'),
    h('div', { class: 'evrai-name-row' }, input, save, reset));
  form.addEventListener('submit', (e) => { e.preventDefault(); saveName(input.value); });
  reset.addEventListener('click', () => saveName(''));
  fill();
  cleanup.push(onPersonas(fill));
  loadPersonas().then(fill).catch(() => {});
  return card({ title: 'EvrAI', iconName: 'sparkle' },
    h('p', { class: 'muted small' }, 'Asistanınıza istediğiniz adı verin (ör. Jarvis, Ada). Sohbet ekranında bu ad yazar, asistan kendini bu adla tanıtır; "Hey" ile uyandırma açıksa adıyla da çalışır (ör. "Hey Jarvis"). Bütün ev için geçerlidir.'),
    form);
}

function settingRow(title, hint, control) {
  return h('div', { class: 'setting-row' },
    h('div', { class: 'setting-text' }, h('strong', null, title), hint ? h('small', null, hint) : null),
    control);
}

// ---- look and layout ----------------------------------------------------------------

// Themes to tap straight from Settings, and the ways into the Customize panel.
function lookCard() {
  const c = getCustom();
  const dark = effectiveTheme() === 'dark';
  const open = (tab) => window.dispatchEvent(new CustomEvent('evra-customize', { detail: { tab } }));
  const themes = h('div', { class: 'look-themes', role: 'group', 'aria-label': 'Tema' }, themeCards(c, dark));
  return card({ title: 'Tema ve yerleşim', iconName: 'sparkle' },
    h('p', { class: 'muted small' }, 'Kullanmak için bir temaya dokunun. Hareketli temaların arkasında Evra web sitesindeki gibi efektler var. Sağ üstteki palet düğmesi bunların hepsini her ekrandan açar.'),
    themes,
    h('div', { class: 'look-actions' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => { location.hash = '#/home'; setTimeout(() => window.dispatchEvent(new CustomEvent('evra-move')), 50); } }, icon('move', 16), 'Ana sayfada yer değiştir'),
      h('button', { class: 'btn', type: 'button', onclick: () => open('theme') }, icon('sparkle', 16), 'Temalar ve efektler'),
      h('button', { class: 'btn', type: 'button', onclick: () => open('buttons') }, icon('toggle', 16), 'Düğmeler'),
      h('button', { class: 'btn', type: 'button', onclick: () => open('layout') }, icon('devices', 16), 'Yerleşim ve gizlenenler')));
}
