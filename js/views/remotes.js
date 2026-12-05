import { HOME } from '../config.js';
import { store, ensurePower, setTracker, sortedAreas } from '../store.js';
import { h, isOn, isAvailable, clamp, loadSettings, saveSettings, toast } from '../util.js';
import { icon } from '../icons.js';
import { card, toggle, irButton } from '../components.js';
import { irModules, sendCode, buttonCode, remoteType, keyInfo, forgetServices, canSendButton } from '../ir.js';
import { whenConnected } from '../appdata.js';
import {
  remotes, loadRemotes, onRemotes, saveRemote, deleteRemote, builtinAvailable, builtinModule, remoteName,
  missingBuiltins, restoreBuiltins,
} from '../remote-list.js';
import { coverKeys, createCover, updateCover, removeCover, setCount } from '../rf-cover.js';
import { renderRemoteNew } from './remote-new.js';
import { renderRemoteKeys } from './remote-keys.js';

// The Remotes screen: every remote of the home (each sending through its own IR module),
// notices when there's no IR module or its firmware can't send database codes yet,
// adding remotes from the IR code database or the person's own remote (#/remotes/new),
// teaching and fixing a remote's keys (#/remotes/keys/<id>) and removing remotes.
export function renderRemotes(root, cleanup, ctx = {}) {
  if (ctx.params?.[0] === 'new') return renderRemoteNew(root, cleanup);
  if (ctx.params?.[0] === 'keys' && ctx.params[1]) return renderRemoteKeys(root, cleanup, ctx.params[1]);
  const local = [];
  cleanup.push(() => local.splice(0).forEach((fn) => fn()));
  let modules = null;
  let sig = '';
  const draw = () => {
    if (!modules) return;
    local.splice(0).forEach((fn) => fn());
    root.replaceChildren(...screen(modules, local));
  };
  const refresh = async () => {
    forgetServices();
    modules = await irModules();
    draw();
  };
  root.append(h('p', { class: 'muted pad' }, 'Kumandalar yükleniyor…'));
  whenConnected().then(() => Promise.all([loadRemotes(), irModules()])).then(([, m]) => { modules = m; draw(); });
  cleanup.push(onRemotes(() => draw()));
  // A module added, removed or renamed changes what can be sent where.
  cleanup.push(store.onRegistry(() => {
    const next = [...store.devices.values()].map((d) => `${d.id}:${d.name_by_user}:${d.area_id}`).join('|');
    if (next !== sig) { const first = !sig; sig = next; if (!first && modules) refresh(); }
  }));
}

function notice(iconName, title, text, action) {
  return h('div', { class: 'notice-card' },
    h('span', { class: 'notice-icon' }, icon(iconName, 22)),
    h('div', null, h('strong', null, title), h('p', { class: 'muted small' }, text), action || null));
}

function screen(modules, cleanup) {
  const list = remotes().filter(builtinAvailable);
  const out = [];
  if (!modules.length) {
    out.push(notice('remote', 'IR modülü ekleyin',
      'Kumandalar sinyali bir IR modülünden (Klima ve TV Kumandası) gönderir. Her odaya bir modül koyabilirsiniz; her kumanda kendi modülünü kullanır, böylece sinyal doğru cihaza gider.',
      h('a', { class: 'btn primary small', href: '#/devices/add/ir-remote' }, icon('plus', 14), 'IR modülü ekle')));
  } else if (!modules.some((m) => m.canSend || m.canLearn)) {
    out.push(notice('alert', 'IR modülünün yazılımı güncellenmeli',
      'Kod veritabanından kumanda eklemek için IR modülünde Evra\'nın "her kodu gönder" eylemi (send_raw) olmalı. ESPHome\'da modülün ayarlarına ekleyip yeniden yükleyin (ayrıntılar ir-module-esphome.yaml dosyasında). Mevcut TV ve ısıtıcı kumandaları çalışmaya devam eder.'));
  }
  out.push(h('div', { class: 'toolbar' },
    h('p', { class: 'muted intro' }, 'Her kumanda kendi IR modülünden gönderir. Yeni bir cihaz için kod veritabanından kumanda ekleyin ya da tuşlarını kendi kumandanızdan öğretin.'),
    h('a', { class: 'btn primary', href: '#/remotes/new' }, icon('plus', 16), 'Kumanda ekle')));

  if (list.length) out.push(slider(list, modules, cleanup));
  else {
    const missing = missingBuiltins();
    out.push(h('div', { class: 'empty' }, icon('remote', 28), h('p', null, 'Henüz kumanda yok.'),
      h('div', { class: 'btn-row' },
        h('a', { class: 'btn primary', href: '#/remotes/new' }, icon('plus', 16), 'Kumanda ekle'),
        missing.length ? h('button', { class: 'btn ghost', type: 'button', onclick: () => restoreBuiltins().catch((e) => toast(`Olmadı: ${e.message}`, 'error')) }, icon('refresh', 16), 'TV ve ısıtıcı kumandalarını geri getir') : null)));
  }
  if (modules.length) out.push(modulesCard(modules, list));
  return out;
}

function modulesCard(modules, list) {
  const uses = (m) => list.filter((r) => (r.kind === 'builtin' ? builtinModule(r) : r.module) === m.id).length;
  return card({ title: 'IR modülleri', iconName: 'remote' },
    h('p', { class: 'muted small' }, 'Her modül yalnızca kendi kumandalarının sinyalini gönderir. Adını ve odasını Cihazlar ekranından değiştirebilirsiniz.'),
    h('div', { class: 'list' }, modules.map((m) => h('a', { class: 'list-row', href: `#/devices/${encodeURIComponent(m.id)}` },
      h('span', { class: 'row-icon' }, icon('remote', 20)),
      h('span', { class: 'row-text' }, h('strong', null, m.name), h('small', null, [m.room || 'Odasız', `${m.label}${m.rf ? ' · IR + RF' : ''}`, `${uses(m)} kumanda`].join(' · '))),
      h('span', { class: `pill ${m.canSend ? 'ok' : 'warn'}` }, m.canSend ? 'Her kodu gönderir' : m.canLearn ? 'Öğretilen tuşlar' : 'Yazılım güncellenmeli'),
      icon('right', 16)))));
}

// One remote at a time: swipe sideways, or use the tabs and arrows above.
function slider(list, modules, cleanup) {
  const items = list.map((r) => ({
    id: r.id,
    name: remoteName(r),
    iconName: r.kind === 'builtin' ? (r.builtin === 'tv' ? 'tv' : 'heater') : remoteType(r.type).icon,
    el: h('div', { class: 'remote-stack' },
      r.kind === 'builtin' ? (r.builtin === 'tv' ? tvRemote(cleanup) : heaterRemote(cleanup)) : codeRemote(r, modules),
      manage(r, modules)),
  }));
  const last = items.length - 1;
  let index = Math.max(0, items.findIndex((r) => r.id === loadSettings().remote));

  const slides = items.map((r) => h('div', { class: 'remote-slide', id: `remote-${r.id}`, role: 'tabpanel', 'aria-label': `${r.name} kumandası` }, r.el));
  const track = h('div', { class: 'remote-track' }, slides);
  const tabs = items.map((r, i) => h('button', {
    type: 'button', role: 'tab', 'aria-controls': `remote-${r.id}`, onclick: () => go(i),
  }, icon(r.iconName, 16), r.name));
  const tabBar = h('div', { class: 'segmented remote-tabs', role: 'tablist', 'aria-label': 'Kumandalar' }, tabs);
  const prev = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Önceki kumanda', title: 'Önceki kumanda', onclick: () => go(index - 1) }, icon('left', 20));
  const next = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Sonraki kumanda', title: 'Sonraki kumanda', onclick: () => go(index + 1) }, icon('right', 20));
  tabBar.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    go(index + (e.key === 'ArrowRight' ? 1 : -1));
    tabs[index].focus();
  });

  // The track takes the height of the remote on show, so a short remote doesn't
  // leave a tall one's height of empty space below it.
  const fitHeight = () => { if (slides[index]) track.style.height = `${slides[index].offsetHeight}px`; };

  function mark(i) {
    index = i;
    tabs.forEach((t, k) => {
      t.classList.toggle('active', k === i);
      t.setAttribute('aria-selected', String(k === i));
      t.tabIndex = k === i ? 0 : -1;
    });
    // Keys on the remote that's off screen can't be reached with Tab.
    slides.forEach((s, k) => { s.inert = k !== i; });
    prev.disabled = i === 0;
    next.disabled = i === last;
    fitHeight();
    saveSettings({ remote: items[i].id });
  }

  function go(i, smooth = true) {
    i = clamp(i, 0, last);
    track.scrollTo({ left: i * track.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
    mark(i);
  }

  // Swiping: when the scroll settles on another remote, select it.
  let settle;
  track.addEventListener('scroll', () => {
    clearTimeout(settle);
    settle = setTimeout(() => {
      const i = clamp(Math.round(track.scrollLeft / Math.max(1, track.clientWidth)), 0, last);
      if (i !== index) mark(i);
    }, 90);
  }, { passive: true });

  // Keep the shown remote lined up when the window changes width.
  let lastWidth = 0;
  const ro = new ResizeObserver(() => {
    fitHeight();
    if (track.clientWidth !== lastWidth) { lastWidth = track.clientWidth; track.scrollLeft = index * track.clientWidth; }
  });
  slides.forEach((s) => ro.observe(s));
  ro.observe(track);
  cleanup.push(() => { ro.disconnect(); clearTimeout(settle); });

  const el = h('div', { class: 'remote-slider' },
    h('div', { class: 'remote-nav' }, items.length > 1 ? prev : null, tabBar, items.length > 1 ? next : null),
    track);
  requestAnimationFrame(() => { mark(index); go(index, false); });
  return el;
}

// Renaming a remote, moving it to another IR module, or removing it.
function manage(r, modules) {
  const box = h('details', { class: 'remote-manage' }, h('summary', null, icon('edit', 14), 'Kumandayı düzenle'));
  const remove = h('button', { class: 'btn small danger', type: 'button' }, icon('trash', 14), 'Kumandayı kaldır');
  remove.addEventListener('click', async () => {
    if (!confirm(`${remoteName(r)} kumandası kaldırılsın mı?${r.kind === 'builtin' ? ' Tuşları IR modülünde kalır; bu ekrandan geri getirebilirsiniz.' : ''}`)) return;
    try { await deleteRemote(r.id); toast(`${remoteName(r)} kaldırıldı`); } catch (e) { toast(`Kaldırılamadı: ${e.message}`, 'error'); }
  });
  if (r.kind === 'builtin') {
    const m = modules.find((x) => x.id === builtinModule(r));
    box.append(h('p', { class: 'muted small' }, `Bu kumandanın tuşları ${m ? m.name : 'IR modülü'} modülüne öğretildi ve oradan gönderilir.`), h('div', { class: 'btn-row' }, remove));
    return box;
  }
  const name = h('input', { class: 'input', value: r.name, maxlength: 30, 'aria-label': 'Kumanda adı' });
  const mod = h('select', { class: 'select', 'aria-label': 'IR modülü' },
    modules.map((m) => h('option', { value: m.id, selected: m.id === r.module }, `${m.name}${m.room ? ` (${m.room})` : ''}${m.canSend ? '' : m.canLearn ? ' · yalnızca öğretilen tuşlar' : ' · yazılım güncellenmeli'}`)),
    modules.some((m) => m.id === r.module) ? null : h('option', { value: r.module || '', selected: true }, 'Bulunamayan modül'));
  const save = h('button', { class: 'btn small primary', type: 'button' }, icon('check', 14), 'Kaydet');
  save.addEventListener('click', async () => {
    const n = name.value.trim();
    if (!n) { toast('Kumandaya bir ad verin', 'error'); return; }
    try { await saveRemote({ ...r, name: n, module: mod.value }); toast('Kumanda kaydedildi'); } catch (e) { toast(`Kaydedilemedi: ${e.message}`, 'error'); }
  });
  const learned = r.buttons.filter((b) => b.learned).length;
  box.append(
    h('a', { class: 'btn small', href: `#/remotes/keys/${encodeURIComponent(r.id)}` }, icon('remote', 14), 'Tuşları öğret ve düzelt'),
    h('label', { class: 'field' }, h('span', null, 'Ad'), name),
    h('label', { class: 'field' }, h('span', null, 'Hangi IR modülünden gönderilsin'), mod),
    h('p', { class: 'muted small' }, r.custom ? `Tuşlar kendi kumandanızdan öğretildi (${r.buttons.length} tuş).`
      : `Kodlar: ${r.brand}, IR kod veritabanı (${r.set})${learned ? `; ${learned} tuş kendi kumandanızdan öğretildi` : ''}.`),
    h('div', { class: 'btn-row' }, save, h('span', { class: 'sep' }), remove),
    coverBox(r, modules));
  return box;
}

// An RF remote of a curtain motor as a real curtain (js/rf-cover.js): made in Home Assistant,
// listed in Devices and its room, its position counted from the measured travel time.
// Also on the curtain's own device page (devices.js).
export function coverBox(r, modules) {
  if (r.type !== 'rf' || store.backend?.mode !== 'live') return null;
  const keys = coverKeys(r);
  const linked = r.cover && store.entities.has(r.cover.entity) ? r.cover : null;
  const m = modules.find((x) => x.id === r.module);
  const keyOf = (...ks) => ks.map((k) => r.buttons.find((b) => b.k === k)).find(Boolean);
  // Measuring opens it: with "reverse" that's the remote's Kapat key.
  const openKey = () => (reverse.checked ? keyOf('power_off', 'down') : keyOf('power_on', 'up'));
  let didMeasure = false;
  // Text, not a number field: a Turkish keyboard types "12,5", which a number field throws away.
  const travel = h('input', { class: 'input', type: 'text', inputmode: 'decimal', value: r.cover?.travel ? String(r.cover.travel).replace('.', ',') : '', placeholder: 'ör. 18', 'aria-label': 'Tam açılma süresi (saniye)' });
  const measured = h('span', { class: 'muted small', role: 'status' });
  const measure = h('button', { class: 'btn small', type: 'button', disabled: !keys || !m }, icon('clock', 14), 'Ölç');
  let started = 0;
  measure.addEventListener('click', async () => {
    if (!started) {
      const key = openKey();
      try { await sendCode(m, buttonCode(key)); } catch { return; }
      started = Date.now();
      measured.textContent = 'Perde açılıyor…';
      setTimeout(() => sendCode(m, buttonCode(key)).catch(() => {}), 400); // twice, like the curtain itself (rf-cover.js)
      measure.replaceChildren(icon('check', 14), 'Tam açıldı');
      return;
    }
    const secs = Math.round((Date.now() - started) / 100) / 10;
    travel.value = String(secs).replace('.', ',');
    measured.textContent = `Ölçülen: ${travel.value} sn. Kaydetmeyi unutmayın.`;
    started = 0;
    didMeasure = true;
    measure.replaceChildren(icon('clock', 14), 'Yeniden ölç');
  });
  const seconds = () => {
    const v = Number(String(travel.value).trim().replace(',', '.'));
    if (v >= 3 && v <= 180) return v;
    toast('Tam açılma süresini 3–180 saniye arası girin ya da ölçün', 'error');
    return null;
  };
  const run = async (btn, fn) => {
    btn.disabled = true;
    try { await fn(); } catch (e) { toast(e?.message || String(e), 'error'); }
    btn.disabled = false;
  };
  const timeField = h('label', { class: 'field' }, h('span', null, 'Tam açılma süresi (saniye)'), h('div', { class: 'rf-cover-time' }, travel, measure), measured);
  const how = h('p', { class: 'muted small' }, 'Ölçmek için perde tam kapalıyken "Ölç"e basın; perde açılır. Tam açılınca "Tam açıldı"ya basın.');
  // A software limit: Evra stops it at the ends too, for a motor that runs too far (rf-cover.js soft).
  const soft = h('input', { type: 'checkbox', checked: !!r.cover?.soft });
  // The motor's own end points live in the motor (set over Bluetooth); Evra only sends the remote's keys.
  const limits = h('details', { class: 'rf-test' }, h('summary', null, 'Motorun uç noktalarını ayarlama (Smart Life uygulaması)'),
    h('p', { class: 'muted small' }, "Perdenin tam açık ve tam kapalı yerini motor kendisi bilir; Evra ve kumanda yalnızca Aç, Kapat ve Durdur gönderir, motor kendi ucunda durur. Uçlar motora Evra'dan yazılamaz, telefondan Smart Life uygulamasıyla (Bluetooth) bir kez ayarlanır:"),
    h('ol', { class: 'muted small steps' },
      h('li', null, "Telefonun Bluetooth'unu açın, perdenin yanında (birkaç metre içinde) Smart Life uygulamasını açın. Perde listede yoksa: sağ üstteki + → Cihaz ekle; uygulama yakındaki perdeyi Bluetooth'la kendisi bulur, ekleyin."),
      h('li', null, "Perdeye dokunun → sağ üstteki kalem ya da ⋯ (Ayarlar) → limit ayarı. Uygulamanın sürümüne göre adı \"Limit ayarı\", \"Sınır\", \"Strok\" ya da \"Kalibrasyon\" olabilir."),
      h('li', null, "Perdeyi uygulamadaki oklarla tam açık olmasını istediğiniz yere götürün → açık ucu kaydedin."),
      h('li', null, "Perdeyi tam kapalı olmasını istediğiniz yere götürün → kapalı ucu kaydedin. Aynı rayda iki perde varsa ortada birbirine değmeden 2–3 cm kalsın."),
      h('li', null, "Kendi kumandasıyla tam açıp kapatın: perde yeni uçlarda kendiliğinden durmalı."),
      h('li', null, "Evra'da: \"Uçlarda da Evra durdursun\"u kapatın, tam açılma süresini yeniden ölçün, Ayarları kaydet ve perdeye bir kez Kapat'a basın (yüzde sıfırlanır).")),
    h('p', { class: 'muted small' }, "Uygulamada motorun yönünü değiştirdiyseniz Aç ile Kapat yer değiştirir: Evra'da \"Yönü ters çevir\"i buna göre ayarlayın."));
  const softField = h('label', { class: 'check-row' }, soft, h('span', null, h('strong', null, 'Uçlarda da Evra durdursun'),
    h('small', { class: 'muted' }, " Perde fazla gidiyorsa (ör. aynı raydaki diğer perdeyi itiyorsa) açın ve süreyi, perdenin durmasını istediğiniz noktaya kadar ölçün. Açıkken tam açma ve kapamada da süre dolunca Durdur gider; perde zaten uçtayken Aç/Kapat bir şey yapmaz. Yüzde kayarsa \"Konumu düzelt\"i kullanın. Asıl çözüm motorun uç noktalarını Smart Life uygulamasından ayarlamaktır (aşağıda anlatılıyor).")));
  // Some motors take a second press as a new command (rf-cover.js single): every key once then.
  const single = h('input', { type: 'checkbox', checked: !!r.cover?.single });
  const singleField = h('label', { class: 'check-row' }, single, h('span', null, h('strong', null, 'Her tuşu bir kez gönder'),
    h('small', { class: 'muted' }, " Evra normalde her tuşu iki kez gönderir (motor tek basışı kaçırmasın diye). Perde ikinci basışta duruyorsa ya da dururken Durdur'a basınca kendiliğinden hareket ediyorsa açın. Aşağıdaki sinyal testi bunu sizin için bulur.")));
  const test = signalTest(m, openKey, () => keyOf('stop'), (yes) => { single.checked = yes; });
  const closeKey = () => (reverse.checked ? keyOf('power_on', 'up') : keyOf('power_off', 'down'));
  const jog = jogBox(m, openKey, closeKey, () => keyOf('stop'), () => single.checked);
  // The motor runs the other way round (its Aç closes it): Aç and Kapat swap.
  const reverse = h('input', { type: 'checkbox', checked: !!r.cover?.reverse });
  const reverseField = h('label', { class: 'check-row' }, reverse, h('span', null, h('strong', null, 'Yönü ters çevir'),
    h('small', { class: 'muted' }, " Aç'a basınca perde kapanıyorsa açın: Aç ile Kapat yer değiştirir; konum çubuğu da kendiliğinden çevrilir.")));
  // Everyday: measure, move, fix the position. The rest is folded away.
  const more = h('details', { class: 'rf-more' }, h('summary', null, 'Gelişmiş ayarlar ve sorun giderme'),
    reverseField, softField, singleField, test, limits);
  const box = h('div', { class: 'rf-cover' }, h('strong', null, icon('curtain', 16), ' Perde olarak kullan'));
  if (linked) {
    const save = h('button', { class: 'btn small primary', type: 'button' }, icon('check', 14), 'Ayarları kaydet');
    save.addEventListener('click', () => run(save, async () => {
      const v = seconds();
      if (v === null) return;
      await saveRemote({ ...r, cover: await updateCover(r, v, soft.checked, reverse.checked, single.checked) });
      // Measuring left it fully open, behind Evra's back: an Aç (it's at its limit already) sets the count to 100.
      if (didMeasure) { didMeasure = false; store.call('cover', 'open_cover', linked.entity).catch(() => {}); }
      toast('Perde ayarları kaydedildi');
    }));
    const drop = h('button', { class: 'btn small danger', type: 'button' }, icon('trash', 14), 'Perdeyi kaldır');
    drop.addEventListener('click', () => run(drop, async () => {
      if (!confirm("Perde Cihazlar'dan kaldırılsın mı? Kumanda ve tuşları kalır.")) return;
      await removeCover(r);
      await saveRemote({ ...r, cover: null });
      toast('Perde kaldırıldı');
    }));
    // The count is off (moved by hand, a missed signal): say where it really is, nothing moves.
    const fix = (p, label) => {
      const b = h('button', { class: 'btn small', type: 'button' }, label);
      b.addEventListener('click', () => run(b, async () => { await setCount(linked.helper, p); toast(`Evra artık perdeyi %${p} biliyor`); }));
      return b;
    };
    const fixRow = h('div', { class: 'field' }, h('span', null, 'Konumu düzelt'),
      h('p', { class: 'muted small' }, "Evra'daki yüzde perdenin gerçek yerini göstermiyorsa: perdeyi kendi kumandasıyla bir uca götürün, sonra buradan söyleyin. Perde hareket etmez."),
      h('div', { class: 'btn-row' }, fix(0, 'Perde şu an tam kapalı'), fix(100, 'Perde şu an tam açık')));
    box.append(h('p', { class: 'muted small' }, `Bu kumanda Cihazlar'da "${store.get(linked.entity)?.attributes?.friendly_name || remoteName(r)}" perdesi olarak görünür: Aç, Durdur, Kapat ve yüzde ayarı. Konum süreden hesaplanır; perdeyi elle ya da kendi kumandasıyla oynatırsanız bir sonraki tam açılış ya da kapanışta düzelir.`),
      timeField, how, jog, fixRow, more, h('div', { class: 'btn-row' }, save, h('span', { class: 'sep' }), drop));
    return box;
  }
  const deviceArea = store.devices.get(r.module)?.area_id || '';
  const room = h('select', { class: 'select', 'aria-label': 'Perdenin odası' },
    h('option', { value: '' }, 'Odasız'),
    sortedAreas().map((a) => h('option', { value: a.area_id, selected: a.area_id === deviceArea }, a.name)));
  const make = h('button', { class: 'btn small primary', type: 'button', disabled: !keys }, icon('curtain', 14), 'Perdeyi oluştur');
  make.addEventListener('click', () => run(make, async () => {
    const v = seconds();
    if (v === null) return;
    const cover = await createCover(r, { name: remoteName(r), travel: v, areaId: room.value || null, soft: soft.checked, reverse: reverse.checked, single: single.checked });
    await saveRemote({ ...r, cover });
    toast("Perde oluşturuldu ve kapanıyor; Cihazlar'da görünüyor");
  }));
  box.append(
    h('p', { class: 'muted small' }, "Perde motorunun kumandasıysa: Cihazlar'da ve odasında gerçek bir perde gibi görünür (Aç, Durdur, Kapat ve yüzde ayarı); sahnelerde, otomasyonlarda ve EvrAI'de kullanılır. Konum, tam açılma süresinden hesaplanır."),
    keys ? null : h('p', { class: 'hint warn' }, icon('alert', 16), 'Önce "Tuşları öğret ve düzelt"ten Aç, Kapat ve Durdur tuşlarını öğretin.'),
    timeField, how, jog,
    h('label', { class: 'field' }, h('span', null, 'Oda'), room),
    more,
    h('div', { class: 'btn-row' }, make));
  return box;
}

// Move the curtain from Evra, a little or until Durdur, to line it up (before measuring, or
// before "Konumu düzelt"). Sends the remote's keys straight away: Evra's count doesn't change.
function jogBox(m, openKey, closeKey, stopKey, once) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const step = h('select', { class: 'select', 'aria-label': 'Ne kadar gitsin' },
    h('option', { value: '500' }, 'Biraz (0,5 sn)'), h('option', { value: '2000' }, 'Orta (2 sn)'), h('option', { value: '0' }, "Durdur'a basana kadar"));
  const say = h('span', { class: 'muted small', role: 'status' });
  // Like the curtain itself (rf-cover.js): twice, or once for a motor that takes a second press as a new command.
  const press = async (key) => {
    for (let i = 0; i < (once() ? 1 : 2); i++) {
      if (i) await wait(400);
      await sendCode(m, buttonCode(key));
    }
  };
  const ready = () => {
    if (m && openKey() && closeKey() && stopKey()) return true;
    toast('Önce Aç, Kapat ve Durdur tuşlarını öğretin', 'error');
    return false;
  };
  let busy = false;
  const move = (keyFn, label) => async () => {
    if (busy || !ready()) return;
    busy = true;
    const ms = Number(step.value);
    say.textContent = label;
    try {
      const t0 = Date.now();
      await press(keyFn());
      if (ms) {
        await wait(Math.max(0, ms - (Date.now() - t0)));
        await press(stopKey());
        say.textContent = '';
      } else say.textContent = `${label} Durdur'a basın.`;
    } catch (e) { say.textContent = ''; toast(`Gönderilemedi: ${e?.message || e}`, 'error'); }
    busy = false;
  };
  const stop = async () => {
    if (!ready()) return;
    try { await press(stopKey()); say.textContent = ''; } catch (e) { toast(`Gönderilemedi: ${e?.message || e}`, 'error'); }
  };
  const b = (iconName, label, fn) => {
    const el = h('button', { class: 'btn small', type: 'button' }, icon(iconName, 14), label);
    el.addEventListener('click', fn);
    return el;
  };
  return h('div', { class: 'field' }, h('span', null, 'Perdeyi oynat'),
    h('p', { class: 'muted small' }, "Perdeyi buradan istediğiniz yere getirin: ölçmeden önce tam kapalıya, ya da \"Konumu düzelt\"ten önce bir uca. Bu düğmeler Evra'daki yüzdeyi değiştirmez. Motor kendi uç noktasının ötesine gitmez; uçları değiştirmek için \"Gelişmiş ayarlar\" → \"Motorun uç noktaları\"."),
    h('div', { class: 'btn-row jog-row' },
      b('down', 'Kapat yönüne', move(closeKey, 'Kapanıyor…')),
      b('stop', 'Durdur', stop),
      b('up', 'Aç yönüne', move(openKey, 'Açılıyor…')),
      step),
    say);
}

// Two questions that tell how the motor takes a repeated press (rf-cover.js single):
// a second Aç while opening, and a Durdur while it stands. onResult(true) = send every key once.
function signalTest(m, openKey, stopKey, onResult) {
  const say = h('p', { class: 'muted small', role: 'status' });
  const acts = h('div', { class: 'btn-row' });
  const box = h('details', { class: 'rf-test' }, h('summary', null, 'Sinyal testi (perde bazen hiç, bazen tek, bazen ikisi birden çalışıyorsa)'), say, acts);
  const btn = (label, fn, cls = 'btn small') => {
    const b = h('button', { class: cls, type: 'button' }, label);
    b.addEventListener('click', fn);
    return b;
  };
  const fire = async (key, times, gap) => {
    for (let i = 0; i < times; i++) {
      if (i) await new Promise((r) => setTimeout(r, gap));
      await sendCode(m, buttonCode(key));
    }
  };
  let toggles = false;
  const step = (text, ...buttons) => { say.textContent = text; acts.replaceChildren(...buttons); };
  const result = (once) => {
    onResult(once);
    step(once
      ? 'Bu motor ikinci basışı yeni bir komut sayıyor; "Her tuşu bir kez gönder" işaretlendi. Şimdi "Ayarları kaydet"e basın. Perde yine de bazen tepki vermiyorsa IR + RF modülünü perdeye yaklaştırın ve Aç, Kapat, Durdur tuşlarını yeniden öğretin.'
      : 'Bu motor çift basışta sorun çıkarmıyor; her tuş iki kez gitmeye devam etsin. Perde yine de bazen tepki vermiyorsa sinyal zayıftır: IR + RF modülünü perdeye yaklaştırın (araya kalın duvar girmesin) ve tuşları yeniden öğretin.',
      btn('Testi yeniden yap', start));
  };
  const second = () => step("2. Şimdi Durdur gidecek, 3 saniye sonra bir kez daha. Perdeyi izleyin.",
    btn('Durdur\'u gönder', async () => {
      if (!m || !stopKey()) { toast('Durdur tuşu öğretilmemiş', 'error'); return; }
      acts.replaceChildren();
      try { await fire(stopKey(), 2, 3000); } catch { return; }
      step('İkinci Durdur\'dan sonra perde ne yaptı?',
        btn('Durduğu yerde kaldı', () => result(toggles)),
        btn('Yeniden hareket etti', () => result(true)));
    }, 'btn small primary'));
  function start() {
    toggles = false;
    step("1. Perde kapalı ya da yarı açıkken başlayın. Evra Aç tuşunu 0,4 saniye arayla iki kez gönderecek; perdeyi izleyin.",
      btn('Aç\'ı iki kez gönder', async () => {
        if (!m || !openKey()) { toast('Aç tuşu öğretilmemiş', 'error'); return; }
        acts.replaceChildren();
        try { await fire(openKey(), 2, 400); } catch { return; }
        step('Perde ne yaptı?',
          btn('Açılmaya devam ediyor', () => second()),
          btn('Başladı ama hemen durdu', () => { toggles = true; second(); }),
          btn('Hiç kıpırdamadı', () => step('Sinyal motora ulaşmıyor. IR + RF modülünü perdeye yaklaştırın (araya kalın duvar girmesin), motorun elektriğini kontrol edin, Aç tuşunu kumandayı modüle 10–30 cm yaklaştırıp yeniden öğretin; sonra testi yeniden yapın.', btn('Testi yeniden yap', start))));
      }, 'btn small primary'));
  }
  start();
  return box;
}

// A remote from the code database: the usual keys in their usual places, the rest below.
function codeRemote(r, modules) {
  const m = modules.find((x) => x.id === r.module);
  const byKey = new Map(r.buttons.filter((b) => b.k !== 'x').map((b) => [b.k, b]));
  const extras = r.buttons.filter((b) => b.k === 'x');
  const why = !m ? 'Bu kumandanın IR modülü bulunamadı; "Kumandayı düzenle"den başka bir modül seçin.'
    : r.buttons.every((b) => !canSendButton(m, b)) && r.buttons.length
      ? (m.via === 'esphome' && !m.service ? `${m.name} modülünün yazılımı güncellenmeli; şimdilik bu kumanda gönderemez.`
        : `Bu kumandanın tuşları ${m.name} ile gönderilemiyor; "Tuşları öğret ve düzelt"ten yeniden öğretin.`)
      : r.buttons.some((b) => !canSendButton(m, b)) ? `Bazı tuşlar ${m.name} ile gönderilemiyor (soluk olanlar); onları yeniden öğretin.` : null;
  const key = (k, cls = 'key', opts = {}) => {
    const b = typeof k === 'string' ? byKey.get(k) : k;
    if (!b) return null;
    if (b.k === 'power') cls += ' danger';
    const info = keyInfo(b.k);
    const label = b.l || info?.label || b.k;
    const el = h('button', { class: `ir-btn ${cls}`, type: 'button', 'aria-label': label, title: label, disabled: !canSendButton(m, b) },
      opts.icon !== false && info?.icon ? icon(info.icon, opts.size || 22) : h('span', { class: 'ir-text' }, opts.text || label));
    el.addEventListener('click', async () => {
      el.classList.add('sending');
      try { await sendCode(m, buttonCode(b)); el.classList.add('pulse'); setTimeout(() => el.classList.remove('pulse'), 800); } catch { /* toast already shown */ }
      setTimeout(() => el.classList.remove('sending'), 250);
    });
    return el;
  };
  const row = (keys, cls) => {
    const kids = keys.map((k) => key(k)).filter(Boolean);
    return kids.length ? h('div', { class: `remote-row fill ${cls || ''}` }, kids) : null;
  };
  const has = (...ks) => ks.some((k) => byKey.has(k));
  const digits = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8', 'd9'];
  const t = remoteType(r.type);
  const vol = has('vol_up', 'vol_down');
  return card({ title: remoteName(r), iconName: t.icon, className: 'remote code-remote',
    extra: h('span', { class: 'remote-module' }, icon('remote', 14), m ? m.name : 'Modül yok') },
  why ? h('p', { class: 'hint warn' }, icon('alert', 16), why) : null,
  r.buttons.length ? null : h('div', { class: 'empty small' }, icon('remote', 24), h('p', null, 'Bu kumandanın henüz tuşu yok.'),
    h('a', { class: 'btn primary small', href: `#/remotes/keys/${encodeURIComponent(r.id)}` }, icon('remote', 14), 'Tuşları kumandanızdan öğretin')),
  row(['power', 'input', vol ? null : 'mute', 'netflix', 'youtube'].filter((k) => byKey.has(k))),
  row(['power_on', 'power_off'].filter((k) => byKey.has(k)), 'two'),
  row(['back', 'home', 'menu', 'exit', 'info', 'guide'].filter((k) => byKey.has(k))),
  has('up', 'down', 'left', 'right', 'ok') ? h('div', { class: 'dpad' },
    key('up', 'dp up', { size: 28 }), key('left', 'dp left', { size: 28 }), key('ok', 'dp ok', { text: 'OK' }),
    key('right', 'dp right', { size: 28 }), key('down', 'dp down', { size: 28 })) : null,
  // Volume | mute | channel, like a real remote; an empty cell keeps the middle centred.
  has('vol_up', 'vol_down', 'ch_up', 'ch_down') ? h('div', { class: 'rockers' },
    vol ? h('div', { class: 'rocker' }, key('vol_up', 'rk'), h('span', { class: 'rocker-label' }, 'SES'), key('vol_down', 'rk')) : h('span'),
    (vol && key('mute', 'key mute')) || h('span'),
    has('ch_up', 'ch_down') ? h('div', { class: 'rocker' }, key('ch_up', 'rk'), h('span', { class: 'rocker-label' }, 'KNL'), key('ch_down', 'rk')) : h('span')) : null,
  has('temp_up', 'temp_down') ? h('div', { class: 'temp-keys' },
    key('temp_down', 'key big cool', { size: 30 }), h('span', { class: 'temp-keys-label' }, 'Sıcaklık'), key('temp_up', 'key big warm', { size: 30 })) : null,
  row(['mode', 'fan_speed', 'swing', 'timer', 'sleep'].filter((k) => byKey.has(k))),
  row(['rewind', 'play', 'pause', 'stop', 'forward'].filter((k) => byKey.has(k))),
  row(['prev', 'record', 'next'].filter((k) => byKey.has(k))),
  has('red', 'green', 'yellow', 'blue') ? h('div', { class: 'remote-row four colour-keys' },
    ['red', 'green', 'yellow', 'blue'].map((c) => key(c, `key colour ${c}`, { icon: false, text: ' ' }))) : null,
  digits.some((d) => byKey.has(d)) ? h('div', { class: 'numpad' },
    digits.map((d) => key(d, 'key digit', { icon: false })), key('d0', 'key digit zero', { icon: false })) : null,
  extras.length ? h('details', { class: 'remote-extras' },
    h('summary', null, `Diğer tuşlar (${extras.length})`),
    h('div', { class: 'extra-keys' }, extras.map((b) => key(b, 'key small-text', { icon: false })))) : null);
}

function powerHeader(device, cleanup) {
  const cfg = HOME[device];
  const sw = toggle(`${cfg.name} aç ya da kapat`, (on) => ensurePower(device, on));
  const label = h('span', { class: 'remote-state' }, '–');
  const fix = h('button', { class: 'link small', type: 'button' }, 'Düzelt');
  fix.addEventListener('click', () => setTracker(device, store.get(cfg.tracker)?.state !== 'on'));
  cleanup.push(store.watch(cfg.tracker, (t) => {
    sw.set(isOn(t), !isAvailable(t));
    label.textContent = !isAvailable(t) ? 'Bilinmiyor' : isOn(t) ? 'Açık' : 'Kapalı';
    fix.title = isOn(t) ? 'Bir şey göndermeden kapalı olarak işaretle' : 'Bir şey göndermeden açık olarak işaretle';
  }));
  return h('div', { class: 'remote-head' }, label, fix, sw);
}

function tvRemote(cleanup) {
  const b = HOME.tv.buttons;
  const ir = (id, opts) => irButton(id, opts, cleanup);
  return card({ title: 'TV kumandası', iconName: 'tv', extra: powerHeader('tv', cleanup), className: 'remote tv-remote' },
    h('div', { class: 'remote-row three' },
      ir(b.power, { label: 'Güç', iconName: 'power', className: 'key danger' }),
      ir(b.input, { label: 'Kaynak', iconName: 'input', className: 'key' }),
      ir(b.netflix, { label: 'Netflix', iconName: 'netflix', className: 'key netflix' })),
    h('div', { class: 'remote-row three' },
      ir(b.hdmi1, { label: 'HDMI 1', text: 'HDMI 1', className: 'key small-text' }),
      ir(b.hdmi2, { label: 'HDMI 2', text: 'HDMI 2', className: 'key small-text' }),
      ir(b.hdmi3, { label: 'HDMI 3', text: 'HDMI 3', className: 'key small-text' })),
    h('div', { class: 'remote-row two' },
      ir(b.back, { label: 'Geri', iconName: 'back', className: 'key' }),
      ir(b.home, { label: 'Ana menü', iconName: 'home', className: 'key' })),
    h('div', { class: 'dpad' },
      ir(b.up, { label: 'Yukarı', iconName: 'up', className: 'dp up', size: 28 }),
      ir(b.left, { label: 'Sol', iconName: 'left', className: 'dp left', size: 28 }),
      ir(b.ok, { label: 'OK', text: 'OK', className: 'dp ok' }),
      ir(b.right, { label: 'Sağ', iconName: 'right', className: 'dp right', size: 28 }),
      ir(b.down, { label: 'Aşağı', iconName: 'down', className: 'dp down', size: 28 })),
    h('div', { class: 'remote-row two' },
      ir(b.settings, { label: 'Ayarlar', iconName: 'gear', className: 'key' }),
      ir(b.exit, { label: 'Çıkış', iconName: 'close', className: 'key' })),
    h('div', { class: 'rockers' },
      h('div', { class: 'rocker' },
        ir(b.volumeUp, { label: 'Sesi aç', iconName: 'plus', className: 'rk' }),
        h('span', { class: 'rocker-label' }, 'SES'),
        ir(b.volumeDown, { label: 'Sesi kıs', iconName: 'minus', className: 'rk' })),
      ir(b.mute, { label: 'Mute', iconName: 'mute', className: 'key mute' }),
      h('div', { class: 'rocker' },
        ir(b.channelUp, { label: 'Sonraki kanal', iconName: 'up', className: 'rk' }),
        h('span', { class: 'rocker-label' }, 'KNL'),
        ir(b.channelDown, { label: 'Önceki kanal', iconName: 'down', className: 'rk' }))),
    h('div', { class: 'remote-row five' },
      ir(b.rewind, { label: 'Geri sar', iconName: 'rewind', className: 'key' }),
      ir(b.play, { label: 'Oynat', iconName: 'play', className: 'key' }),
      ir(b.pause, { label: 'Duraklat', iconName: 'pause', className: 'key' }),
      ir(b.stop, { label: 'Durdur', iconName: 'stop', className: 'key' }),
      ir(b.forward, { label: 'İleri sar', iconName: 'forward', className: 'key' })),
    h('div', { class: 'numpad' },
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ir(b.digits[n], { label: String(n), text: String(n), className: 'key digit' })),
      ir(b.digits[0], { label: '0', text: '0', className: 'key digit zero' })));
}

function heaterRemote(cleanup) {
  const b = HOME.heater.buttons;
  const ir = (id, opts) => irButton(id, opts, cleanup);
  return card({ title: 'Isıtıcı kumandası', iconName: 'heater', extra: powerHeader('heater', cleanup), className: 'remote heater-remote' },
    h('div', { class: 'remote-row three' },
      ir(b.power, { label: 'Güç', iconName: 'power', className: 'key danger' }),
      ir(b.lock, { label: 'Kilit', iconName: 'lock', className: 'key' }),
      ir(b.toggle, { label: 'Aç/kapat', iconName: 'toggle', className: 'key' })),
    h('div', { class: 'temp-keys' },
      ir(b.tempDown, { label: 'Sıcaklığı düşür', iconName: 'minus', className: 'key big cool', size: 30 }),
      h('span', { class: 'temp-keys-label' }, 'Sıcaklık'),
      ir(b.tempUp, { label: 'Sıcaklığı artır', iconName: 'plus', className: 'key big warm', size: 30 })),
    h('div', { class: 'remote-row three' },
      ir(b.eco, { label: 'ECO modu', iconName: 'leaf', text: 'ECO', className: 'key labelled' }),
      ir(b.performance, { label: 'Performans modu', iconName: 'flame', text: 'Boost', className: 'key labelled' }),
      ir(b.sleep, { label: 'Uyku modu', iconName: 'moon', text: 'Uyku', className: 'key labelled' })),
    h('p', { class: 'card-foot muted dev-only' }, 'Güç kodu, yukarıdaki anahtarla yalnızca takip edilen durum ısıtıcının diğer konumda olduğunu söylediğinde gönderilir. Kırmızı tuş kodu her zaman gönderir.'));
}
