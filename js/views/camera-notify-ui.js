// Bildirimler → Kameralar: each camera's notifications in detail (js/camera-notify.js does the work),
// and how to switch off the Tapo app's own notifications so they don't come twice.

import { store } from '../store.js';
import { h, toast } from '../util.js';
import { icon } from '../icons.js';
import { card, toggle } from '../components.js';
import { cameraList, visibleCameras, isCamHidden, setCamHidden } from './cameras.js';
import {
  detections, camNotifySettings, saveCamNotifySettings, loadCamNotify, camNotifyOn, setCamNotify, testCamNotify,
  richPush, WHEN, COOLDOWNS, DAYS, connectOnvif, motionSetting,
  tapoControlState, downloadTapoControl, connectTapoControl, cameraLogin, rememberCameraLogin, presenceNow,
} from '../camera-notify.js';

const live = () => store.backend?.mode === 'live';

// Under "Evde kimse yokken": who Evra thinks is home right now, so a wrong guess is easy to see.
function awayNote() {
  const p = presenceNow();
  if (!p.tracked) {
    return h('p', { class: 'small cn-msg bad' }, 'Kimsenin telefonu “Evde kim var”a bağlı değil; Evra evin boş olduğunu bilemez ve bu seçenekte bildirim göndermez. ',
      h('a', { href: '#/settings' }, 'Ayarlar → Ev → Evde kim var'), '.');
  }
  return h('p', { class: 'muted small' },
    p.home.length ? `Şu an evde: ${p.home.join(', ')} (bildirim gelmez).` : 'Şu an evde kimse yok görünüyor (bildirim gelir).',
    p.untracked.length ? ` Telefonu bağlı olmayanlar sayılmaz: ${p.untracked.join(', ')}.` : '',
    ' Evdeyken “yok” görünüyorsanız: Ayarlar → Ev → Evde kim var.');
}

// After a new integration is added, its sensors arrive with the registry update: draw the page again then.
function redrawSoon() {
  let done = false;
  const go = () => { if (done) return; done = true; off?.(); window.dispatchEvent(new HashChangeEvent('hashchange')); };
  let t = 0;
  const off = store.onRegistry?.(() => { clearTimeout(t); t = setTimeout(go, 2500); });
  setTimeout(go, 12000);
}

/**
 * "Hareket algılamayı bağla": for a camera whose integration passes on no motion event (Tapo through
 * TP-Link). Asks the camera's IP and its camera account, then adds ONVIF for it (js/camera-notify.js).
 * Also used on Kameralar (recording card).
 */
export function motionConnect(cam) {
  const setting = motionSetting(cam);
  const settingOn = setting && store.get(setting)?.state === 'on';
  const field = (label, attrs) => {
    const inp = h('input', { class: 'input', ...attrs });
    return [h('label', { class: 'field' }, h('span', null, label), inp), inp];
  };
  const known = cameraLogin(cam);
  const [hostF, host] = field('Kameranın IP adresi', { type: 'text', inputmode: 'decimal', placeholder: '192.168.1.50', autocomplete: 'off', value: known.host || '' });
  const [userF, user] = field('Kamera hesabı kullanıcı adı', { type: 'text', autocomplete: 'off', autocapitalize: 'off', value: known.username || '' });
  const [passF, pass] = field('Kamera hesabı şifresi', { type: 'password', autocomplete: 'new-password' });
  const [portF, port] = field('Port', { type: 'number', value: '2020', placeholder: '2020', min: 1, max: 65535 });
  port.value = '2020';
  portF.classList.add('cn-port');
  const btn = h('button', { class: 'btn primary small', type: 'submit' }, icon('plus', 16), 'Hareket algılamayı bağla');
  const msg = h('p', { class: 'small cn-msg', role: 'status', hidden: true });
  const form = h('form', { class: 'cn-onvif' },
    h('div', { class: 'cn-onvif-grid' }, hostF, portF, userF, passF), btn, msg);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!/^[\w.-]+$/.test(host.value.trim())) { host.focus(); toast('Kameranın IP adresini yazın', 'error'); return; }
    if (!port.value) port.value = '2020';
    if (/@/.test(user.value) && !confirm('Kullanıcı adı bir e-posta gibi görünüyor. Burada Tapo hesabınız değil, Tapo uygulamasında kameranın “Kamera hesabı”nda belirlediğiniz kullanıcı adı gerekir. Yine de denensin mi?')) { user.focus(); return; }
    if (!user.value.trim() || !pass.value) { (user.value.trim() ? pass : user).focus(); toast('Kamera hesabının kullanıcı adını ve şifresini yazın', 'error'); return; }
    btn.disabled = true;
    msg.hidden = false; msg.className = 'small cn-msg'; msg.textContent = 'Kameraya bağlanılıyor… (20 saniye kadar sürebilir)';
    try {
      await connectOnvif(cam, { host: host.value.trim(), port: port.value, username: user.value.trim(), password: pass.value });
      rememberCameraLogin(cam, host.value.trim(), user.value.trim());
      pass.value = '';
      msg.className = 'small cn-msg ok';
      msg.textContent = 'Bağlandı. Hareket sensörleri birkaç saniye içinde burada görünür.';
      toast(`${cam.name}: hareket algılama bağlandı`);
      redrawSoon();
    } catch (err) {
      msg.className = 'small cn-msg bad';
      msg.textContent = `Bağlanamadı: ${err.message}`;
    } finally { btn.disabled = false; }
  });
  return h('div', { class: 'cn-connect' },
    h('p', { class: 'small' }, settingOn
      ? 'Kameranın “Hareket algılama” ayarı açık, ama Home Assistant’ın TP-Link bağlantısı hareket olayını Evra’ya iletmiyor. Kamera bunu ONVIF ile de bildiriyor; bir kez bağlayın:'
      : 'Home Assistant bu kameradan hareket olayı almıyor. Kamera bunu ONVIF ile bildirebilir; bir kez bağlayın:'),
    h('ol', { class: 'cam-steps small' },
      h('li', null, 'Tapo uygulaması → kamera → ⚙ Ayarlar → Gelişmiş ayarlar → “Kamera hesabı”: kullanıcı adı ve şifre belirleyin (Tapo hesabınız değil; kameraya Home Assistant’ta eklerken kullandığınızla aynı olabilir).'),
      h('li', null, 'IP adresi: Tapo uygulaması → kamera → ⚙ → Cihaz bilgisi (ya da modemin bağlı cihazlar listesi). Modemde bu IP’yi sabitleyin.'),
      h('li', null, 'Aşağıya girip “Hareket algılamayı bağla”ya basın. Bilgiler yalnızca evinizin Ana Sistemi’ne kaydedilir.')),
    form,
    live() ? null : h('p', { class: 'muted small' }, 'Örnek evde bağlantı kurulmaz.'),
    setting && !settingOn ? h('p', { class: 'muted small' }, 'Not: kameranın “Hareket algılama” ayarı kapalı; Kameralar → Kamera ayarları’ndan açın.') : null);
}

function select(label, options, value, onChange) {
  const el = h('select', { class: 'select', 'aria-label': label },
    ...options.map(([v, t]) => h('option', { value: String(v) }, t)));
  el.value = String(value);
  el.addEventListener('change', () => onChange(el.value));
  return el;
}

function chip(label, on, onChange) {
  const b = h('button', { type: 'button', class: `cn-chip${on ? ' on' : ''}`, 'aria-pressed': String(on) }, label);
  b.addEventListener('click', () => {
    const now = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(now));
    b.classList.toggle('on', now);
    onChange(now);
  });
  return b;
}

function cameraCard(cam, cleanup, rich, onHidden) {
  const dets = detections(cam);
  let s = camNotifySettings(cam);
  const status = h('small', { class: 'muted' });
  const body = h('div', { class: 'cn-body' });

  // Settings are saved at once; while notifications are on, the automation is rewritten a moment later.
  let timer = 0;
  const change = async (patch) => {
    s = { ...s, ...patch };
    try { s = await saveCamNotifySettings(cam, patch); } catch (e) { toast(`Kaydedilemedi: ${e.message}`, 'error'); return; }
    draw();
    if (!camNotifyOn(cam)) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try { await setCamNotify(cam, true); toast(`${cam.name}: bildirim ayarları kaydedildi`); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); }
    }, 900);
  };
  cleanup.push(() => clearTimeout(timer));

  const master = toggle(`${cam.name} bildirimleri`, async (on) => {
    try {
      await setCamNotify(cam, on);
      toast(on ? `${cam.name}: bildirimler açıldı` : `${cam.name}: bildirimler kapatıldı`);
    } catch (e) { toast(e.message === 'demo' ? 'Örnek evde otomasyon kurulmaz' : `Olmadı: ${e.message}`, 'error'); throw e; }
    setTimeout(drawStatus, 1500);
  });
  const drawStatus = () => {
    const on = camNotifyOn(cam);
    master.set(on, !live() || !dets.length);
    status.textContent = !dets.length ? 'Önce hareket algılamayı bağlayın'
      : on ? 'Açık: Evra kapalıyken de gelir' : 'Kapalı';
  };
  drawStatus();
  const t = setInterval(() => { if (document.activeElement !== master) drawStatus(); }, 5000);
  cleanup.push(() => clearInterval(t));

  const row = (label, hint, ctrl) => h('div', { class: 'cam-row' },
    h('span', { class: 'cam-row-label' }, label, hint ? h('small', { class: 'muted cam-row-hint' }, hint) : null), ctrl);

  // A one-line summary under the camera's name, so the card can stay closed.
  const summary = () => {
    if (!dets.length) return '';
    const what = dets.filter((d) => s.kinds.includes(d.id)).map((d) => d.kind).join(', ');
    const when = s.when === 'always' ? 'her zaman' : s.when === 'away' ? 'evde kimse yokken'
      : `${s.from}–${s.to}${s.when === 'away_hours' ? ' ve evde kimse yokken' : ''}`;
    const often = (COOLDOWNS.find(([v]) => v === s.cooldown) || [0, ''])[1].toLocaleLowerCase('tr-TR');
    return `${what} · ${when} · en fazla ${often}`;
  };
  const sumLine = h('small', { class: 'cn-summary' });

  function draw() {
    sumLine.textContent = summary();
    if (!dets.length) {
      body.replaceChildren(motionConnect(cam));
      return;
    }
    const kinds = h('div', { class: 'cn-chips' }, ...dets.map((d) => chip(d.kind, s.kinds.includes(d.id), (on) => {
      const next = on ? [...new Set([...s.kinds, d.id])] : s.kinds.filter((k) => k !== d.id);
      if (!next.length) { toast('En az bir algılama türü seçili kalmalı', 'error'); draw(); return; }
      change({ kinds: next });
    })));

    // When: three plain choices; "Belirli saatlerde" opens the hours and days.
    const hoursOn = s.when === 'hours' || s.when === 'away_hours';
    const pickWhen = (k) => {
      if (k === 'night') return change({ when: s.when === 'away_hours' ? 'away_hours' : 'hours', from: '22:00', to: '07:00' });
      return change({ when: k === 'hours' ? (s.when === 'away_hours' ? 'away_hours' : 'hours') : k });
    };
    const whenSeg = h('div', { class: 'segmented cn-when', role: 'radiogroup', 'aria-label': 'Ne zaman' },
      ...[['always', 'Her zaman'], ['away', 'Evde kimse yokken'], ['night', 'Gece'], ['hours', 'Belirli saatlerde']].map(([k, label]) => {
        const active = k === 'always' ? s.when === 'always' : k === 'away' ? s.when === 'away'
          : k === 'night' ? hoursOn && s.from === '22:00' && s.to === '07:00'
            : hoursOn && !(s.from === '22:00' && s.to === '07:00');
        const b = h('button', { type: 'button', class: active ? 'active' : '', role: 'radio', 'aria-checked': String(active) }, label);
        b.addEventListener('click', () => pickWhen(k));
        return b;
      }));
    const time = (key) => {
      const el = h('input', { class: 'input cn-time', type: 'time', value: s[key], 'aria-label': key === 'from' ? 'Başlangıç' : 'Bitiş' });
      el.addEventListener('change', () => { if (/^\d\d:\d\d$/.test(el.value)) change({ [key]: el.value }); });
      return el;
    };
    const days = h('div', { class: 'cn-chips' }, ...DAYS.map(([d, label]) => chip(label, s.days.includes(d), (on) => {
      const next = on ? DAYS.map(([x]) => x).filter((x) => x === d || s.days.includes(x)) : s.days.filter((x) => x !== d);
      if (!next.length) { toast('En az bir gün seçili kalmalı', 'error'); draw(); return; }
      change({ days: next });
    })));
    const awayToo = toggle('Evde kimse yokken her saatte', (on) => change({ when: on ? 'away_hours' : 'hours' }));
    awayToo.set(s.when === 'away_hours');

    const sw = (key, label) => {
      const el = toggle(label, (on) => change({ [key]: on }));
      el.set(!!s[key], key === 'picture' && !rich);
      return el;
    };
    const msg = h('input', { class: 'input', type: 'text', maxlength: 160, value: s.message, placeholder: `${cam.area ? `${cam.area}: ` : ''}İnsan algılandı.`, 'aria-label': 'Bildirim metni' });
    msg.addEventListener('change', () => change({ message: msg.value.trim() }));

    const more = h('details', { class: 'cn-more', open: moreOpen || undefined },
      h('summary', null, 'Daha fazla ayar'),
      h('div', { class: 'cam-rows' },
        row('En sık', 'Aynı kameradan bu süre dolmadan yeni bildirim gelmez.', select('En sık', COOLDOWNS, s.cooldown, (v) => change({ cooldown: Number(v) }))),
        row('Bildirimde canlı fotoğraf', rich ? 'Bildirime o anın görüntüsü eklenir (evin https adresiyle).' : 'Home Assistant’ın bu sürümü bildirime fotoğraf ekleyemiyor; güncelleyince açılır.', sw('picture', 'Bildirimde fotoğraf')),
        row('O anın fotoğrafını Kayıtlar’a kaydet', 'Kameralar → Kayıtlar’da “olay_…” adıyla saklanır.', sw('savePhoto', 'Fotoğrafı kaydet')),
        row('Önemli', 'Bildirim kapatılana kadar ekranda kalır.', sw('important', 'Önemli bildirim'))),
      h('label', { class: 'field' }, h('span', null, 'Bildirim metni (boş bırakılırsa algılanan şey yazılır)'), msg));
    more.addEventListener('toggle', () => { moreOpen = more.open; });

    body.replaceChildren(...[
      h('div', { class: 'cn-block' }, h('strong', null, 'Neler bildirilsin'), kinds),
      h('div', { class: 'cn-block' }, h('strong', null, 'Ne zaman'), whenSeg, /away/.test(s.when) ? awayNote() : null),
      hoursOn ? h('div', { class: 'cn-block cn-hours-box' },
        h('div', { class: 'cn-hours' }, time('from'), h('span', null, '–'), time('to')),
        days,
        h('div', { class: 'cam-row' }, h('span', { class: 'cam-row-label' }, 'Evde kimse yokken her saatte', h('small', { class: 'muted cam-row-hint' }, 'Ev boşken bu saatlerin dışında da bildirim gelir.')), awayToo)) : null,
      more,
    ].filter(Boolean));
  }
  let moreOpen = false;
  draw();

  const testBtn = h('button', { class: 'btn small', type: 'button' }, icon('bell', 16), 'Deneme gönder');
  testBtn.addEventListener('click', async () => {
    testBtn.disabled = true;
    try { await testCamNotify(cam); toast('Deneme bildirimi gönderildi'); } catch (e) { toast(`Gönderilemedi: ${e.message}`, 'error'); } finally { testBtn.disabled = false; }
  });
  // Take a camera out of the list (an extra copy, or one nobody wants notifications from).
  const hideBtn = h('button', { class: 'btn ghost small cn-hide', type: 'button' }, icon('close', 16), 'Listeden çıkar');
  hideBtn.addEventListener('click', async () => {
    if (!confirm(`${cam.name} bildirim listesinden ve Kameralar sayfasından çıkarılsın mı? Bildirimleri kapanır. Altta “Çıkarılan kameralar”dan geri ekleyebilirsiniz.`)) return;
    hideBtn.disabled = true;
    try {
      if (camNotifyOn(cam)) await setCamNotify(cam, false).catch(() => {});
      await setCamHidden(cam, true);
      toast(`${cam.name} listeden çıkarıldı`);
      onHidden?.();
    } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); hideBtn.disabled = false; }
  });

  return card({ title: cam.name, iconName: 'camera', className: 'cn-card', extra: master },
    h('p', { class: 'cn-status' }, cam.area ? h('span', null, `${cam.area} · `) : null, status),
    sumLine,
    body,
    h('div', { class: 'btn-row' }, dets.length ? testBtn : null, h('a', { class: 'btn ghost small', href: `#/cameras/${encodeURIComponent(cam.view)}` }, icon('camera', 16), 'Kameraya git'), hideBtn));
}

/**
 * "Gece görüşünü Evra'dan ayarla": gets "Tapo: Cameras Control" (through HACS) and adds the camera to it,
 * step by step, so night vision (and the camera's other settings) can be set in Evra.
 */
export function nightConnect(cam) {
  const box = h('div', { class: 'cn-connect cam-night-connect' });
  const say = (text, cls = '') => h('p', { class: `small cn-msg ${cls}` }, text);
  const restartBtn = () => {
    const b = h('button', { class: 'btn small', type: 'button' }, 'Home Assistant’ı yeniden başlat');
    b.addEventListener('click', async () => {
      if (!confirm('Home Assistant yeniden başlasın mı? 1–2 dakika evdeki otomasyonlar ve uygulama bağlantısı durur.')) return;
      b.disabled = true;
      await store.backend.restartHomeAssistant();
      box.replaceChildren(say('Yeniden başlıyor… Evra bağlantıyı kendisi kurar; 2 dakika sonra bu sayfayı yenileyin.'));
    });
    return b;
  };
  const draw = async () => {
    box.replaceChildren(say('Kontrol ediliyor…'));
    const state = live() ? await tapoControlState() : 'demo';
    const intro = h('p', { class: 'small' }, 'Home Assistant’ın TP-Link bağlantısı gece görüşü ayarını vermiyor. “Tapo: Cameras Control” eklentisiyle Evra’dan ayarlanır (Otomatik / Açık / Kapalı); kameranın diğer ayarları da gelir.');
    if (state === 'demo') { box.replaceChildren(intro, say('Örnek evde bağlantı kurulmaz.')); return; }
    if (state === 'nohacs') {
      box.replaceChildren(intro,
        h('ol', { class: 'cam-steps small' },
          h('li', null, 'Home Assistant’ta HACS (topluluk mağazası) yok. Kurulumu bir kez yapılır: KURULUM.md → 7f “Gece görüşü”.'),
          h('li', null, 'HACS kurulunca bu sayfaya dönün; Evra gerisini kendisi yapar.')),
        (() => { const b = h('button', { class: 'btn small', type: 'button' }, 'Tekrar kontrol et'); b.addEventListener('click', draw); return b; })());
      return;
    }
    if (state === 'download') {
      const b = h('button', { class: 'btn primary small', type: 'button' }, icon('download', 16), 'Tapo eklentisini indir');
      b.addEventListener('click', async () => {
        b.disabled = true; b.textContent = 'İndiriliyor…';
        try { await downloadTapoControl(); draw(); } catch (e) { toast(`İndirilemedi: ${e.message}`, 'error'); b.disabled = false; b.textContent = 'Tapo eklentisini indir'; }
      });
      box.replaceChildren(intro, h('p', { class: 'muted small' }, '1. adım: HACS’tan indirilir (yönetici hesabı gerekir). Sonra Home Assistant bir kez yeniden başlar.'), b);
      return;
    }
    if (state === 'restart') {
      box.replaceChildren(intro, say('İndirildi. Yüklenmesi için Home Assistant bir kez yeniden başlamalı.', 'ok'), restartBtn());
      return;
    }
    // ready: add the camera
    const known = cameraLogin(cam);
    const field = (label, attrs) => {
      const inp = h('input', { class: 'input', ...attrs });
      return [h('label', { class: 'field' }, h('span', null, label), inp), inp];
    };
    const [hostF, host] = field('Kameranın IP adresi', { type: 'text', inputmode: 'decimal', placeholder: '192.168.1.50', autocomplete: 'off', value: known.host || '' });
    const [userF, user] = field('Kamera hesabı kullanıcı adı', { type: 'text', autocomplete: 'off', autocapitalize: 'off', value: known.username || '' });
    const [passF, pass] = field('Kamera hesabı şifresi', { type: 'password', autocomplete: 'new-password' });
    const [mailF, mail] = field('Tapo hesabı e-postası', { type: 'email', autocomplete: 'off' });
    const [cloudF, cloud] = field('Tapo hesabı şifresi', { type: 'password', autocomplete: 'new-password' });
    const btn = h('button', { class: 'btn primary small', type: 'submit' }, icon('plus', 16), 'Gece görüşünü bağla');
    const msg = h('p', { class: 'small cn-msg', role: 'status', hidden: true });
    const form = h('form', { class: 'cn-onvif' },
      h('div', { class: 'cn-onvif-grid cn-grid-1' }, hostF, userF, passF),
      h('details', { class: 'cn-more' }, h('summary', null, 'Kamera Tapo hesabını da isterse'),
        h('p', { class: 'muted small' }, 'Bazı kameralar (yeni yazılımlı) kamera hesabının yanında Tapo hesabınızın e-postasını ve şifresini de ister. Bunlar yalnızca evinizin Ana Sistemi’ne kaydedilir.'),
        h('div', { class: 'cn-onvif-grid cn-grid-1' }, mailF, cloudF)),
      btn, msg);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!host.value.trim()) { host.focus(); toast('Kameranın IP adresini yazın', 'error'); return; }
      if (!user.value.trim() || !pass.value) { (user.value.trim() ? pass : user).focus(); toast('Kamera hesabının kullanıcı adını ve şifresini yazın', 'error'); return; }
      btn.disabled = true;
      msg.hidden = false; msg.className = 'small cn-msg'; msg.textContent = 'Kameraya bağlanılıyor… (30 saniye kadar sürebilir)';
      try {
        await connectTapoControl(cam, { host: host.value.trim(), username: user.value.trim(), password: pass.value, email: mail.value.trim(), cloudPassword: cloud.value });
        rememberCameraLogin(cam, host.value.trim(), user.value.trim());
        pass.value = ''; cloud.value = '';
        msg.className = 'small cn-msg ok';
        msg.textContent = 'Bağlandı. Gece görüşü birkaç saniye içinde canlı görüntünün altında görünür.';
        toast(`${cam.name}: gece görüşü bağlandı`);
        redrawSoon();
      } catch (err) {
        msg.className = 'small cn-msg bad';
        msg.textContent = `Bağlanamadı: ${err.message}`;
      } finally { btn.disabled = false; }
    });
    box.replaceChildren(intro, form);
  };
  draw();
  return box;
}

/** "Çıkarılan kameralar": the ones taken out of the list, each with "Geri ekle". Null when none. */
export function hiddenCamerasCard(onChange) {
  const gone = cameraList().filter((c) => isCamHidden(c));
  if (!gone.length) return null;
  return card({ title: 'Çıkarılan kameralar', iconName: 'camera', className: 'cn-hidden' },
    h('p', { class: 'muted small' }, 'Bu kameralar Evra’da gösterilmiyor ve bildirim göndermiyor. Home Assistant’tan silinmediler.'),
    h('div', { class: 'cam-rows' }, ...gone.map((c) => {
      const b = h('button', { class: 'btn small', type: 'button' }, icon('plus', 16), 'Geri ekle');
      b.addEventListener('click', async () => {
        b.disabled = true;
        try { await setCamHidden(c, false); toast(`${c.name} geri eklendi`); onChange?.(); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); b.disabled = false; }
      });
      return h('div', { class: 'cam-row' }, h('span', { class: 'cam-row-label' }, c.name, c.area ? h('small', { class: 'muted cam-row-hint' }, c.area) : null), b);
    })));
}

// The Tapo app keeps sending its own notifications to the phones that have it; only the Tapo app can stop them.
function tapoCard() {
  const steps = [
    'Telefonda Tapo uygulamasını açın ve kameraya dokunun.',
    'Sağ üstteki ⚙ (Ayarlar) düğmesine dokunun.',
    '“Bildirimler” (Notifications) satırını kapatın. Bazı sürümlerde: Algılama → her türün altındaki “Bildirim” anahtarı.',
    'Her kamera için ve Tapo uygulaması yüklü her telefonda tekrarlayın.',
  ];
  return card({ title: 'Tapo bildirimlerini kapatın', iconName: 'bell' },
    h('p', { class: 'muted small' }, 'Kamera bildirimlerini Evra gönderiyor. Tapo uygulaması da kendi bildirimlerini gönderirse her olay iki kez gelir. Tapo’nunkileri yalnızca Tapo uygulaması kapatabilir:'),
    h('ol', { class: 'cam-steps' }, ...steps.map((x) => h('li', null, x))),
    h('p', { class: 'cn-warn small' }, icon('alert', 16), h('span', null, h('strong', null, 'Algılamayı kapatmayın: '), 'Tapo’da “Hareket algılama”, “İnsan algılama” gibi ayarlar açık kalmalı; Evra’nın bildirimleri bunlardan gelir. Yalnızca “Bildirimler” kapanır.')),
    h('p', { class: 'muted small' }, 'Tapo uygulamasını hiç kullanmayacaksanız: telefon Ayarlar → Bildirimler → Tapo (iPhone) ya da Ayarlar → Uygulamalar → Tapo → Bildirimler (Android) → kapalı.'));
}

export function renderCameraNotify(root, cleanup) {
  const list = h('div', { class: 'cn-list' });
  // Each drawing keeps its own timers; drawing again stops the old ones.
  let mine = [];
  const stop = () => { for (const f of mine.splice(0)) f(); };
  cleanup.push(stop);
  const draw = async () => {
    const rich = await richPush();
    stop();
    const cams = visibleCameras();
    const hidden = hiddenCamerasCard(draw);
    if (!cams.length) {
      list.replaceChildren(...[card({ title: 'Kamera bildirimleri', iconName: 'camera' },
        h('p', { class: 'muted small' }, store.backend ? 'Evde henüz kamera yok. Kamerayı Home Assistant’a ekleyince burada görünür (KURULUM 7f).' : 'Evinize bağlanınca kameralarınız burada görünür.')), hidden].filter(Boolean));
      return;
    }
    list.replaceChildren(...[...cams.map((c) => cameraCard(c, mine, rich, draw)), hidden].filter(Boolean));
  };
  root.append(list, tapoCard());
  // At once from the copy on this device, again once the saved settings are in.
  draw();
  loadCamNotify().then(draw).catch(() => {});
}
