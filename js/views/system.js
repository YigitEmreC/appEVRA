// Settings › Güncellemeler and Sistem: Home Assistant's own "Updates" page and its restart
// menu, inside Evra.
//
// Updates: every update.* entity Home Assistant has (Home Assistant itself, the operating
// system, the Supervisor, add-ons, device firmware). Each one shows its versions, release
// notes, progress, and can be installed (with a backup first where it supports one) or
// skipped. "Check for updates" asks the Supervisor to look again.
// System: quick reload, restart Home Assistant (also in safe mode), restart or shut down the
// Pi, check the configuration, and what the Pi runs (versions, disk).
// All of it needs an admin account in Home Assistant; for others it says so.

import { store } from '../store.js';
import { h, toast } from '../util.js';
import { icon } from '../icons.js';
import { card, lineChart } from '../components.js';

// update.* supported_features (Home Assistant's UpdateEntityFeature)
const F_INSTALL = 1, F_PROGRESS = 4, F_BACKUP = 8, F_NOTES = 16;
const has = (s, f) => ((s?.attributes?.supported_features || 0) & f) === f;

// Home Assistant, its OS and the Supervisor first, then add-ons, then devices.
function rank(s) {
  const id = s.entity_id;
  if (/home_assistant_core/.test(id)) return 0;
  if (/home_assistant_operating_system/.test(id)) return 1;
  if (/home_assistant_supervisor/.test(id)) return 2;
  return store.entities.get(id)?.platform === 'hassio' ? 3 : 4;
}
const titleOf = (s) => s.attributes?.title || s.attributes?.friendly_name || s.entity_id;
const inProgress = (s) => s.attributes?.in_progress === true || typeof s.attributes?.in_progress === 'number';
const percent = (s) => (typeof s.attributes?.update_percentage === 'number' ? s.attributes.update_percentage
  : typeof s.attributes?.in_progress === 'number' ? s.attributes.in_progress : null);

let isAdminCache = null;
async function isHaAdmin() {
  if (isAdminCache != null) return isAdminCache;
  try { isAdminCache = (await store.backend?.currentUser?.())?.is_admin ?? (store.backend?.mode !== 'live'); } catch { isAdminCache = false; }
  return isAdminCache;
}

const NEED_ADMIN = 'Bunun için Evra uygulaması Home Assistant’a yönetici hesabıyla bağlı olmalı (Ayarlar → Bağlantı).';

// ---- updates ----

export function updatesCard(cleanup) {
  const list = h('div', { class: 'upd-list' });
  const summary = h('p', { class: 'muted small' }, 'Yükleniyor…');
  const backupBox = h('input', { type: 'checkbox', checked: true });
  const checkBtn = h('button', { class: 'btn small', type: 'button' }, icon('refresh', 15), 'Güncellemeleri kontrol et');
  const notes = new Map(); // entity_id -> open release notes element (kept across redraws)
  let watching = () => {};
  let watchedKey = '';
  const openParts = new Set(); // which lists are open, kept across redraws

  checkBtn.addEventListener('click', async () => {
    if (!confirm('Home Assistant yeni güncellemeleri arasın mı?')) return;
    checkBtn.disabled = true;
    try {
      await store.backend?.refreshUpdates?.(store.all('update').map((s) => s.entity_id));
      toast('Güncellemeler kontrol ediliyor; bulunanlar birazdan burada görünür');
    } catch (e) { toast(`Kontrol edilemedi: ${e.message}`, 'error'); }
    setTimeout(() => { checkBtn.disabled = false; }, 4000);
  });

  const install = async (s, btn) => {
    if (!confirm(`${titleOf(s)} ${s.attributes.latest_version || ''} sürümüne güncellensin mi?${rank(s) <= 2 ? ' Home Assistant güncelleme sırasında birkaç dakika ulaşılamaz olur; Evra kendisi yeniden bağlanır.' : ''}`)) return;
    btn.disabled = true;
    const data = has(s, F_BACKUP) && backupBox.checked ? { backup: true } : {};
    const id = s.entity_id, name = titleOf(s), target = s.attributes.latest_version;
    toast(`${name} güncelleniyor…`);
    try {
      // Home Assistant answers only when the update is done: wait up to 30 minutes.
      await store.backend.callService('update', 'install', data, { entity_id: id }, 30 * 60 * 1000);
      watchUpdate(id, name, target, true);
    } catch (e) {
      // A lost connection or a late answer isn't a failure: Home Assistant restarts while it updates
      // itself, and long updates outlast the answer. The update's own state says how it went.
      if (/bağlı değil|bağlantı koptu|yanıt vermedi|closed|lost|timeout/i.test(e.message)) watchUpdate(id, name, target, false);
      else { toast(`${name} güncellenemedi: ${e.message}`, 'error'); btn.disabled = false; }
    }
  };
  // Says how an update ended, from the update entity itself (after Home Assistant is back).
  function watchUpdate(id, name, target, answered) {
    const started = Date.now();
    let quietSince = null;
    const check = () => {
      const st = store.get(id);
      const done = st && (st.state === 'off' || (target && st.attributes?.installed_version === target));
      if (done) { toast(`${name} güncellendi${target ? ` (${target})` : ''}`); return; }
      const connected = store.status.state === 'connected';
      const running = st && inProgress(st);
      // Back, not updating any more, and still old for 2 minutes: it really didn't work.
      if (connected && st && !running) { quietSince ??= Date.now(); } else quietSince = null;
      if (quietSince && Date.now() - quietSince > (answered ? 15000 : 120000)) {
        toast(`${name} güncellenemedi. Ayarlar → Ana Sistem → Güncellemeler’den tekrar deneyin; olmazsa Destek’ten yazın.`, 'error');
        return;
      }
      if (Date.now() - started < 45 * 60 * 1000) setTimeout(check, 5000);
    };
    setTimeout(check, answered ? 1500 : 10000);
  }
  const skip = async (s) => {
    if (!confirm(`${titleOf(s)} ${s.attributes.latest_version || ''} sürümü atlansın mı? Bir sonraki sürüm çıkınca yine görünür.`)) return;
    try { await store.backend.callService('update', 'skip', {}, { entity_id: s.entity_id }); toast(`${titleOf(s)} ${s.attributes.latest_version} atlandı`); } catch (e) { toast(`Atlanamadı: ${e.message}`, 'error'); }
  };
  const unskip = async (s) => {
    if (!confirm(`${titleOf(s)} için atlama geri alınsın mı?`)) return;
    try { await store.backend.callService('update', 'clear_skipped', {}, { entity_id: s.entity_id }); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); }
  };
  const notesFor = (s) => {
    const body = h('div', { class: 'upd-notes-body' }, 'Yükleniyor…');
    const d = h('details', { class: 'upd-notes' }, h('summary', null, 'Sürüm notları'), body);
    let loaded = false;
    d.addEventListener('toggle', async () => {
      if (!d.open || loaded) return;
      loaded = true;
      let text = '';
      if (has(s, F_NOTES)) { try { text = await store.backend.releaseNotes(s.entity_id); } catch { text = ''; } }
      if (!text && s.attributes.release_summary) text = s.attributes.release_summary;
      body.replaceChildren(
        text ? h('pre', { class: 'upd-notes-text' }, String(text).slice(0, 4000)) : h('p', { class: 'muted small' }, 'Bu güncelleme için not yok.'),
        s.attributes.release_url ? h('a', { class: 'link small', href: s.attributes.release_url, target: '_blank', rel: 'noopener' }, 'Bütün notlar', icon('external', 13)) : null);
    });
    return d;
  };

  const row = (s) => {
    const busy = inProgress(s);
    const pct = percent(s);
    const installBtn = h('button', { class: 'btn small primary', type: 'button', disabled: busy || !has(s, F_INSTALL) }, busy ? 'Güncelleniyor…' : 'Güncelle');
    installBtn.addEventListener('click', () => install(s, installBtn));
    const skipBtn = h('button', { class: 'btn small ghost', type: 'button', hidden: busy }, 'Atla');
    skipBtn.addEventListener('click', () => skip(s));
    if (!notes.has(s.entity_id)) notes.set(s.entity_id, notesFor(s));
    return h('div', { class: 'upd-item' },
      h('div', { class: 'upd-head' },
        h('div', { class: 'upd-name' }, h('strong', null, titleOf(s)),
          h('small', { class: 'muted' }, `${s.attributes.installed_version || '?'} → ${s.attributes.latest_version || '?'}`)),
        h('div', { class: 'btn-row' }, installBtn, has(s, F_INSTALL) ? skipBtn : null)),
      busy ? h('div', { class: 'upd-progress' }, h('span', { style: `width:${pct ?? 30}%`, class: pct == null ? 'indeterminate' : '' })) : null,
      !has(s, F_INSTALL) ? h('p', { class: 'muted small' }, 'Bu güncelleme buradan kurulamıyor; cihazın kendi uygulamasından yapılır.') : null,
      notes.get(s.entity_id));
  };

  const keepOpen = (key, el) => {
    el.open = openParts.has(key);
    el.addEventListener('toggle', () => { if (el.open) openParts.add(key); else openParts.delete(key); });
    return el;
  };

  const draw = () => {
    const all = store.all('update').sort((a, b) => rank(a) - rank(b) || titleOf(a).localeCompare(titleOf(b), 'tr'));
    const avail = all.filter((s) => s.state === 'on' || inProgress(s));
    const skipped = all.filter((s) => s.state === 'off' && s.attributes?.skipped_version);
    const current = all.filter((s) => s.state === 'off' && !s.attributes?.skipped_version);
    summary.textContent = !all.length ? 'Home Assistant henüz güncelleme bilgisi vermedi.'
      : avail.length ? `${avail.length} güncelleme var.` : 'Her şey güncel.';
    list.replaceChildren(
      ...avail.map(row),
      skipped.length ? keepOpen('skipped', h('details', { class: 'upd-more' }, h('summary', null, `Atlanan güncellemeler (${skipped.length})`),
        ...skipped.map((s) => {
          const b = h('button', { class: 'btn small ghost', type: 'button' }, 'Geri al');
          b.addEventListener('click', () => unskip(s));
          return h('div', { class: 'upd-line' }, h('span', null, `${titleOf(s)} ${s.attributes.skipped_version}`), b);
        }))) : null,
      current.length ? keepOpen('current', h('details', { class: 'upd-more' }, h('summary', null, `Güncel olanlar (${current.length})`),
        ...current.map((s) => h('div', { class: 'upd-line' }, h('span', null, titleOf(s)), h('small', { class: 'muted' }, s.attributes.installed_version || ''))))) : null);
    // Follow these entities (progress, a new version); a new update entity shows on the next check.
    // Only redraw when the set of update entities changes; store.watch calls its function
    // right away, so the first call is skipped (it used to redraw again and again, closing
    // whatever was open).
    const ids = all.map((s) => s.entity_id);
    const key = ids.join(',');
    if (key !== watchedKey) {
      watching();
      watchedKey = key;
      let first = true;
      watching = ids.length ? store.watch(ids, () => { if (first) { first = false; return; } redrawSoon(); }) : () => {};
    }
  };
  let pending = false;
  const redrawSoon = () => { if (pending) return; pending = true; setTimeout(() => { pending = false; draw(); }, 300); };
  const timer = setInterval(draw, 30000);
  cleanup.push(() => { clearInterval(timer); watching(); });

  const body = h('div', { class: 'upd-body' });
  isHaAdmin().then((ok) => {
    if (!ok) { body.replaceChildren(h('p', { class: 'muted small' }, NEED_ADMIN)); return; }
    draw();
    body.replaceChildren(summary,
      h('label', { class: 'check-field' }, backupBox, h('span', null, 'Güncellemeden önce yedek al (destekleyen güncellemelerde)')),
      list, h('div', { class: 'btn-row' }, checkBtn));
  });
  return card({ title: 'Güncellemeler', iconName: 'refresh', className: 'updates-card' }, body);
}

// ---- system ----

export function systemCard() {
  const info = h('div', { class: 'sys-info muted small' });
  const result = h('p', { class: 'muted small', hidden: true, role: 'status' });
  const b = () => store.backend;
  const say = (text) => { result.hidden = false; result.textContent = text; };
  const away = 'Evra bağlantıyı kaybedecek ve Home Assistant açılınca kendisi yeniden bağlanacak (1–3 dakika).';

  // Every button asks first, so nothing happens from a stray tap; shutting the Pi down asks twice.
  const action = (label, iconName, hint, run, { danger = false, ask = null, askAgain = null } = {}) => {
    const btn = h('button', { class: `btn small${danger ? ' danger' : ''}`, type: 'button' }, icon(iconName, 15), SHORT[label] || label);
    btn.addEventListener('click', async () => {
      if (!confirm(ask || `${label}?`)) return;
      if (askAgain && !confirm(askAgain)) return;
      btn.disabled = true;
      try { await run(); } catch (e) {
        // Restarting drops the connection on purpose.
        if (/bağlı değil|yanıt vermedi|closed|lost/i.test(e.message)) say(away);
        else toast(`${label}: ${e.message}`, 'error');
      }
      setTimeout(() => { btn.disabled = false; }, 5000);
    });
    return h('div', { class: 'sys-row' }, h('div', { class: 'setting-text' }, h('strong', null, label), h('small', null, hint)), btn);
  };

  // The buttons say it short; the title next to them says it in full.
  const SHORT = {
    'Yapılandırmayı kontrol et': 'Kontrol et', 'Hızlı yeniden yükle': 'Yeniden yükle',
    'Home Assistant’ı yeniden başlat': 'Yeniden başlat', 'Güvenli modda yeniden başlat': 'Güvenli mod',
    'Pi’yi yeniden başlat': 'Yeniden başlat', 'Pi’yi kapat': 'Kapat',
  };
  const rows = [
    action('Yapılandırmayı kontrol et', 'check', 'Yeniden başlatmadan önce Home Assistant ayarlarında hata var mı bakar.', async () => {
      say('Kontrol ediliyor…');
      const r = await b().checkConfig();
      say(r?.result === 'valid' ? 'Yapılandırma geçerli; güvenle yeniden başlatabilirsiniz.' : `Yapılandırmada hata var: ${String(r?.errors || r?.result || '').slice(0, 400)}`);
    }, { ask: 'Home Assistant ayarları kontrol edilsin mi? Hiçbir şey değişmez.' }),
    action('Hızlı yeniden yükle', 'refresh', 'Otomasyonları, sahneleri ve YAML ayarlarını yeniden yükler; Home Assistant kapanmaz.', async () => {
      await b().callService('homeassistant', 'reload_all', {}, {});
      say('Ayarlar yeniden yüklendi.');
    }, { ask: 'Otomasyonlar, sahneler ve YAML ayarları yeniden yüklensin mi? Çalışmakta olan otomasyonlar baştan başlar.' }),
    action('Home Assistant’ı yeniden başlat', 'power', 'Takılan bir entegrasyon ya da yeni bir ayar için. Pi kapanmaz.', async () => {
      say(away);
      await b().callService('homeassistant', 'restart', {}, {});
    }, { ask: 'Home Assistant yeniden başlatılsın mı? 1–3 dakika kontrol edilemez.' }),
    action('Güvenli modda yeniden başlat', 'shield', 'Bir eklenti ya da özel entegrasyon sorun çıkarıyorsa: Home Assistant yalnızca kendi parçalarıyla açılır.', async () => {
      say(away);
      await b().callService('homeassistant', 'restart', { safe_mode: true }, {});
    }, { ask: 'Home Assistant güvenli modda yeniden başlatılsın mı? Özel entegrasyonlar bir sonraki normal yeniden başlatmaya kadar çalışmaz.' }),
    action('Pi’yi yeniden başlat', 'power', 'Bütün sistemi (Pi’yi) kapatıp açar. Takılmalarda ve sistem güncellemelerinden sonra.', async () => {
      say(away);
      await b().callService('hassio', 'host_reboot', {}, {});
    }, { danger: true, ask: 'Pi yeniden başlatılsın mı? Ev 2–5 dakika kontrol edilemez; otomasyonlar o sırada çalışmaz.' }),
    action('Pi’yi kapat', 'power', 'Pi tamamen kapanır. Yeniden açmak için fişini çekip takmak gerekir; uzaktan açılamaz.', async () => {
      say('Pi kapanıyor. Yeniden açmak için fişini çekip geri takın.');
      await b().callService('hassio', 'host_shutdown', {}, {});
    }, { danger: true, ask: 'Pi KAPATILSIN mı? Uzaktan geri açılamaz; biri fişini çekip takana kadar ev çevrimdışı kalır.', askAgain: 'Emin misiniz? Pi kapanacak ve evde biri fişini çekip takana kadar hiçbir şey çalışmayacak.' }),
  ];

  const body = h('div', { class: 'sys-body' });
  isHaAdmin().then(async (ok) => {
    if (!ok) { body.replaceChildren(h('p', { class: 'muted small' }, NEED_ADMIN)); return; }
    body.replaceChildren(info, ...rows, result);
    try {
      const s = await b().systemInfo?.();
      if (!s) return;
      const gb = (n) => (typeof n === 'number' ? `${n.toFixed(1)} GB` : '?');
      const parts = [
        s.core && `Home Assistant ${s.core}`,
        s.os && `İşletim sistemi ${s.os}`,
        s.board && `Cihaz: ${s.board}`,
        s.disk_total && `Disk: ${gb(s.disk_used)} / ${gb(s.disk_total)} dolu${s.disk_total && s.disk_used / s.disk_total > 0.85 ? ' (doluluk yüksek)' : ''}`,
      ].filter(Boolean);
      info.textContent = parts.join(' · ');
    } catch { /* no Supervisor (not Home Assistant OS): only the buttons */ }
  });
  return card({ title: 'Sistem', iconName: 'cpu' }, body);
}

// ---- the Pi's temperature, as a chart ----

const TEMP_RANGES = [{ label: '6 saat', hours: 6 }, { label: '24 saat', hours: 24 }, { label: '7 gün', hours: 168 }];

// What a Raspberry Pi's processor temperature means for it (it slows itself down from 80–85 °C).
function tempVerdict(t) {
  if (t == null) return { cls: '', text: 'Okunamadı' };
  if (t < 60) return { cls: 'ok', text: 'Normal' };
  if (t < 75) return { cls: 'ok', text: 'Ilık, sorun yok' };
  if (t < 80) return { cls: 'warn', text: 'Sıcak: kutunun hava almasına bakın' };
  return { cls: 'bad', text: 'Çok sıcak: Ana Sistem kendini yavaşlatır, havalandırmayı kontrol edin' };
}

// Made-up but believable history for the demo home: warmer in the day, cooler at night.
function demoTempRows(start, end) {
  const rows = [];
  for (let t = Date.parse(start); t <= Date.parse(end); t += 10 * 60 * 1000) {
    const hour = new Date(t).getHours() + new Date(t).getMinutes() / 60;
    const v = 47 + 4 * Math.sin(((hour - 9) / 24) * 2 * Math.PI) + Math.sin(t / 7e5) * 1.2;
    rows.push([new Date(t).toISOString(), v.toFixed(1)]);
  }
  return rows;
}

// The sensor reports every minute, a tenth of a degree up and down: averaged into buckets
// (5 min for 6 hours, 15 min for a day, 1 hour for a week) the chart shows the real trend.
function smooth(rows, hours) {
  const size = (hours <= 6 ? 5 : hours <= 24 ? 15 : 60) * 60 * 1000;
  const buckets = new Map();
  for (const [t, v] of rows) {
    const n = parseFloat(v);
    if (!Number.isFinite(n)) continue;
    const k = Math.floor(Date.parse(t) / size) * size;
    const b = buckets.get(k) || { sum: 0, n: 0 };
    b.sum += n; b.n += 1;
    buckets.set(k, b);
  }
  return [...buckets].sort((a, b) => a[0] - b[0]).map(([k, b]) => [new Date(k).toISOString(), (b.sum / b.n).toFixed(2)]);
}

export function piTempCard(cleanup) {
  const now = h('strong', { class: 'pi-temp-now' }, '–');
  const verdict = h('span', { class: 'pi-temp-verdict' });
  const head = h('div', { class: 'pi-temp-head' }, now, verdict);
  const tabs = h('div', { class: 'segmented', role: 'tablist' });
  const body = h('div', { class: 'pi-temp-chart' }, h('p', { class: 'muted small' }, 'Yükleniyor…'));
  let range = TEMP_RANGES[1];
  let sensor = null;
  let alive = true;
  let stopWatch = () => {};
  const b = () => store.backend;
  const demo = () => b()?.mode !== 'live';

  const showNow = (v) => {
    const t = Number.isFinite(parseFloat(v)) ? parseFloat(v) : null;
    now.textContent = t == null ? '–' : `${t.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} °C`;
    const r = tempVerdict(t);
    verdict.className = `pi-temp-verdict ${r.cls}`;
    verdict.textContent = r.text;
  };

  async function draw() {
    const end = new Date().toISOString();
    const start = new Date(Date.now() - range.hours * 3600 * 1000).toISOString();
    let rows;
    try {
      rows = demo() ? demoTempRows(start, end) : (await b().fetchHistory([sensor], start, end))[sensor] || [];
    } catch (e) {
      if (alive) body.replaceChildren(h('p', { class: 'muted small' }, `Geçmiş yüklenemedi: ${e.message}`));
      return;
    }
    if (!alive) return;
    if (demo()) showNow(rows.at(-1)?.[1]);
    body.replaceChildren(lineChart({ series: [{ rows: smooth(rows, range.hours), cls: 'c-temp' }], start, end, unit: '°C', band: { min: 30, max: 70 }, height: 150 }));
  }

  const drawTabs = () => tabs.replaceChildren(...TEMP_RANGES.map((r) => h('button', {
    type: 'button', role: 'tab', 'aria-selected': String(r === range), class: r === range ? 'active' : '',
    onclick: () => { range = r; drawTabs(); draw(); },
  }, r.label)));
  drawTabs();

  // No sensor yet: one button adds System Monitor and switches the temperature on.
  function offerSetup() {
    const btn = h('button', { class: 'btn small', type: 'button' }, icon('thermometer', 15), 'Sıcaklık ölçümünü aç');
    btn.addEventListener('click', async () => {
      if (!(await isHaAdmin())) { toast(NEED_ADMIN, 'error'); return; }
      btn.disabled = true;
      btn.textContent = 'Açılıyor…';
      try {
        sensor = await b().piTempSensor(true);
        toast('Sıcaklık ölçümü açıldı. İlk değerler birkaç dakika içinde gelir.');
        start();
      } catch (e) {
        toast(`Açılamadı: ${e.message}`, 'error');
        btn.disabled = false;
        btn.textContent = 'Sıcaklık ölçümünü aç';
      }
    });
    head.hidden = true;
    body.replaceChildren(
      h('p', { class: 'muted small' }, 'Ana Sistemin işlemci sıcaklığı henüz ölçülmüyor. Home Assistant içindeki Sistem İzleyici ile açılır; veriler evde kalır.'),
      h('div', { class: 'btn-row' }, btn));
  }

  function start() {
    head.hidden = false;
    stopWatch();
    stopWatch = store.watch([sensor], (s) => showNow(s?.state));
    draw();
  }

  (async () => {
    if (demo()) { draw(); return; }
    if (store.status.state !== 'connected') {
      body.replaceChildren(h('p', { class: 'muted small' }, 'Sıcaklık, uygulama Ana Sisteme bağlanınca görünür.'));
      return;
    }
    try { sensor = await b()?.piTempSensor?.(false); } catch { sensor = null; }
    if (!alive) return;
    if (sensor) start(); else offerSetup();
  })();

  // The chart moves on by itself every 5 minutes.
  const timer = setInterval(() => { if (sensor || demo()) draw(); }, 5 * 60 * 1000);
  cleanup.push(() => { alive = false; clearInterval(timer); stopWatch(); });

  return card({ title: 'Ana Sistem sıcaklığı', iconName: 'thermometer', extra: tabs },
    head,
    body,
    h('p', { class: 'muted small' }, 'Raspberry Pi işlemcisi. 70 °C altı normaldir; 80 °C üstünde kendini yavaşlatır.'));
}

// ---- Zigbee signal, room by room (for the installer) ----
// Each Zigbee device's link quality (LQI, 0–255) as the hub last heard it, grouped by room, worst
// first. A room with weak devices gets the fix: a mains-powered Zigbee device (a plug) between it
// and the hub carries the signal. Needs an admin account (zha/devices).
const SIGNAL = (lqi) => (lqi == null ? ['', 'Bilinmiyor'] : lqi < 60 ? ['bad', 'Zayıf'] : lqi < 120 ? ['mid', 'Orta'] : ['good', 'İyi']);

export function zigbeeCard(cleanup) {
  const body = h('div', { class: 'zigbee-rooms' });
  const btn = h('button', { class: 'btn small', type: 'button' }, icon('refresh', 14), 'Sinyali ölç');
  let alive = true;
  cleanup.push(() => { alive = false; });
  async function load() {
    const b = store.backend;
    if (!b?.zhaDevices || store.status.state !== 'connected') { body.replaceChildren(h('p', { class: 'muted small' }, 'Uygulama Ana Sisteme bağlanınca görünür.')); return; }
    btn.disabled = true;
    body.replaceChildren(h('p', { class: 'muted small' }, 'Ölçülüyor…'));
    let list;
    try { list = await b.zhaDevices(); } catch (e) {
      btn.disabled = false;
      if (alive) body.replaceChildren(h('p', { class: 'muted small' }, `Okunamadı (yönetici hesabı gerekir): ${e.message}`));
      return;
    }
    btn.disabled = false;
    if (!alive) return;
    const devs = (list || []).filter((z) => z.device_type !== 'Coordinator' && store.devices.has(z.device_reg_id)).map((z) => {
      const d = store.devices.get(z.device_reg_id);
      return { name: d.name_by_user || d.name || z.name, room: store.areas.get(d.area_id)?.name || 'Odası yok', lqi: Number.isFinite(z.lqi) ? z.lqi : null, mains: z.power_source === 'Mains' };
    });
    if (!devs.length) { body.replaceChildren(h('p', { class: 'muted small' }, 'Evde Zigbee cihaz yok.')); return; }
    const rooms = new Map();
    for (const x of devs) rooms.set(x.room, [...(rooms.get(x.room) || []), x]);
    const worst = (xs) => Math.min(...xs.map((x) => x.lqi ?? 999));
    body.replaceChildren(...[...rooms.entries()].sort((a, b) => worst(a[1]) - worst(b[1])).map(([room, xs]) => {
      const weak = xs.some((x) => x.lqi != null && x.lqi < 60);
      return h('div', { class: 'zigbee-room' },
        h('strong', null, room),
        ...xs.sort((a, b) => (a.lqi ?? 999) - (b.lqi ?? 999)).map((x) => {
          const [cls, word] = SIGNAL(x.lqi);
          return h('div', { class: 'zigbee-dev' }, h('span', null, x.name, x.mains ? h('small', { class: 'muted' }, ' · ağı taşır') : null),
            h('b', { class: cls }, x.lqi != null ? `${word} (${x.lqi})` : word));
        }),
        weak ? h('p', { class: 'hint warn' }, icon('alert', 14), 'Bu odada sinyal zayıf: odaya ya da merkezle arasına elektrikle çalışan bir Zigbee cihaz (örneğin Zigbee priz) koyun; ağı taşır, kopmalar biter.') : null);
    }));
  }
  btn.addEventListener('click', load);
  let last = null;
  cleanup.push(store.onStatus((s) => { if (s.state !== last) { last = s.state; if (s.state === 'connected') load(); } }));
  return card({ title: 'Zigbee sinyali', iconName: 'wifi', extra: btn },
    h('p', { class: 'muted small' }, 'Her cihazın merkeze sinyali, oda oda; en zayıf oda en üstte. Pilli sensörler uyurken "Bilinmiyor" görünebilir.'),
    body);
}
