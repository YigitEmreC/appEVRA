// The "Deprem modu" card in Bildirimler: switching earthquake mode on, choosing when it tells and
// when it acts, what it does, the household's assembly point, and a test. Logic: js/quake.js.

import { store } from '../store.js';
import { h, toast, dec, isDev } from '../util.js';
import { icon } from '../icons.js';
import { card, toggle } from '../components.js';
import {
  LEVELS, levelName, quakeSettings, loadQuakeSettings, quakeTargets, quakeOn, saveQuake, testQuake, watchStatus,
  WATCH_ENTITY, ASSEMBLY_LOOKUP, QUAKE_EVENT,
} from '../quake.js';

const when = (iso) => (iso ? new Date(iso).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }) : '—');

// What each kind of device does, for the checkboxes and the test's warning.
const KINDS = [
  { key: 'water', label: (n) => (n > 1 ? `${n} su vanası kapansın` : 'Su vanası kapansın'), none: 'Evde su vanası yok', iconName: 'valve' },
  { key: 'gas', label: (n) => (n > 1 ? `${n} gaz vanası kapansın` : 'Gaz vanası kapansın'), none: 'Evde akıllı gaz vanası yok', iconName: 'valve' },
  { key: 'lights', label: (n) => `${n} ışık tam parlaklıkta yansın`, none: 'Evde akıllı ışık yok', iconName: 'bulb' },
  { key: 'covers', label: (n) => `${n} perde ve panjur açılsın`, none: 'Evde perde ya da panjur motoru yok', iconName: 'blind' },
  { key: 'siren', label: () => 'Siren 1 dakika çalsın (evdekileri uyandırır)', none: 'Evde siren yok', iconName: 'siren' },
];

export function quakeCard(cleanup) {
  let s = quakeSettings();
  let on = false;
  let busy = false;

  const status = h('p', { class: 'quake-status small', role: 'status' });
  const last = h('p', { class: 'muted small quake-last' });

  const notifySel = h('select', { class: 'select', id: 'quake-notify' },
    h('option', { value: '0' }, 'Haber verme'),
    ...LEVELS.filter((l) => l.level <= 5).map((l) => h('option', { value: String(l.level) }, `${l.name} ve üstü: ${l.hint.toLocaleLowerCase('tr-TR')}`)));
  const actSel = h('select', { class: 'select', id: 'quake-act' },
    h('option', { value: '0' }, 'Önlem alma, yalnızca haber ver'),
    ...LEVELS.filter((l) => l.level >= 5).map((l) => h('option', { value: String(l.level) }, `${l.name} ve üstü: ${l.hint.toLocaleLowerCase('tr-TR')}`)));

  const boxes = {};
  const useList = h('div', { class: 'quake-use' });
  const assembly = h('input', { class: 'input', type: 'text', id: 'quake-assembly', maxlength: 160, placeholder: 'Örn. Atatürk Parkı, Bağdat Cd. girişi' });

  const saveBtn = h('button', { class: 'btn small primary', type: 'button' }, icon('check', 14), 'Kaydet');
  const testBtn = h('button', { class: 'btn small', type: 'button' }, icon('play', 14), 'Dene');
  // Demo only: a made-up strong quake, through the same event the add-on fires.
  const demoBtn = h('button', { class: 'btn small ghost dev-only', type: 'button' }, icon('quake', 14), 'Örnek evde deprem canlandır');

  const sw = toggle('Deprem modu', async (value) => {
    if (busy) throw new Error('busy');
    busy = true;
    try {
      s = await saveQuake(read(), value);
      on = value;
      toast(value ? 'Deprem modu açıldı' : 'Deprem modu kapatıldı');
    } catch (e) {
      toast(`Deprem modu: ${e.message}`, 'error');
      throw e; // the switch flips back
    } finally {
      busy = false;
      paint();
    }
  });

  function read() {
    const use = {};
    // A kind the home doesn't have keeps its choice (on by default), for the day such a device is added.
    for (const k of KINDS) use[k.key] = boxes[k.key] && !boxes[k.key].disabled ? boxes[k.key].checked : s.use[k.key];
    return { ...s, notify: Number(notifySel.value), act: Number(actSel.value), use, assembly: assembly.value };
  }

  function fill() {
    notifySel.value = String(s.notify);
    actSel.value = String(s.act);
    assembly.value = s.assembly || '';
    const t = quakeTargets();
    useList.replaceChildren(...KINDS.map((k) => {
      const n = t[k.key].length;
      const box = h('input', { type: 'checkbox', checked: n > 0 && Boolean(s.use[k.key]), disabled: n === 0, onchange: dirty });
      boxes[k.key] = box;
      return h('label', { class: `check-field${n ? '' : ' muted'}` }, box, icon(k.iconName, 16), h('span', null, n ? k.label(n) : k.none));
    }));
  }

  function dirty() { saveBtn.disabled = false; }
  for (const el of [notifySel, actSel]) el.addEventListener('change', dirty);
  assembly.addEventListener('input', dirty);

  function paint() {
    const live = store.backend?.mode === 'live';
    const w = watchStatus();
    if (w.state === 'ok') {
      status.replaceChildren(h('span', { class: 'status-dot connected' }),
        ` Depremler izleniyor · ${w.sources.join(', ') || 'AFAD'} · son kontrol ${clock(w.lastCheck)}`);
    } else if (w.state === 'error') {
      status.replaceChildren(h('span', { class: 'status-dot error' }),
        ` İzleme şu an deprem listelerine ulaşamıyor (son deneme ${clock(w.lastCheck)}). İnternet bağlantısını kontrol edin.`);
    } else {
      status.replaceChildren(h('span', { class: 'status-dot' }),
        live ? ' Depremleri evinizdeki Evra eklentisi izler (0.2.0 ve sonrası); bu evde henüz çalışmıyor. Home Assistant → Ayarlar → Eklentiler\'den Evra\'yı güncelleyin.'
          : ' Deprem izleme bu evde çalışmıyor.');
    }
    const q = w.lastQuake;
    last.textContent = q ? `Son hissedilen deprem: büyüklük ${dec(q.magnitude, 1)} · ${q.distance_km} km · ${q.place} · ${when(q.time)} (${levelName(q.intensity)})` : '';
    last.hidden = !q;
    sw.set(on, !store.backend || busy);
    saveBtn.hidden = !on;
    testBtn.hidden = !on || !(Number(actSel.value) > 0);
    demoBtn.hidden = live;
  }

  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try { s = await saveQuake(read(), on); toast('Deprem modu kaydedildi'); } catch (e) { saveBtn.disabled = false; toast(`Kaydedilemedi: ${e.message}`, 'error'); }
    paint();
  });

  testBtn.addEventListener('click', async () => {
    const t = quakeTargets();
    const u = read().use;
    const what = KINDS.filter((k) => k.key !== 'siren' && u[k.key] && t[k.key].length).map((k) => k.label(t[k.key].length).replace(/ (kapansın|yansın|açılsın)$/, (m) => ({ ' kapansın': ' kapanır', ' yansın': ' yanar', ' açılsın': ' açılır' })[m]));
    const ok = window.confirm(`Deneme, güçlü bir depremde olacakları şimdi gerçekten yapar${what.length ? `: ${what.join(', ')}` : ''}; telefonlara "Deprem modu denemesi" bildirimi gider. Siren çalmaz.${what.length ? ' Sonra bunları kendiniz eski hâline getirin.' : ''} Devam edilsin mi?`);
    if (!ok) return;
    testBtn.disabled = true;
    try {
      if (!saveBtn.disabled) s = await saveQuake(read(), true); // try what's on the screen
      await testQuake();
      toast('Deneme gönderildi: ev birkaç saniye içinde tepki vermeli');
    } catch (e) {
      toast(`Deneme gönderilemedi: ${e.message}${/admin|unauthorized|yetki/i.test(e.message) ? ' (Home Assistant yönetici hesabı gerekir)' : ''}`, 'error');
    }
    testBtn.disabled = false;
  });

  demoBtn.addEventListener('click', async () => {
    try {
      const level = Math.max(Number(actSel.value) || 6, 6);
      await store.backend.fireEvent(QUAKE_EVENT, {
        id: `demo-${Date.now()}`, source: 'AFAD', magnitude: 5.9, depth_km: 9.8, distance_km: 24, intensity: level, revised: false,
        place: 'Marmara Denizi, Silivri (İstanbul)', time: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
        title: levelName(level) === 'Güçlü' ? 'Güçlü deprem' : 'Çok güçlü deprem',
        message: `Büyüklük 5,9 · 24 km uzakta · Marmara Denizi, Silivri (İstanbul) · ${clock(new Date().toISOString())}`,
      });
      toast('Örnek evde deprem canlandırıldı');
    } catch (e) { toast(`Canlandırılamadı: ${e.message}`, 'error'); }
  });

  cleanup?.push(store.watch(WATCH_ENTITY, () => paint()));
  cleanup?.push(store.onRegistry(() => { if (saveBtn.disabled) fill(); }));

  fill();
  saveBtn.disabled = true;
  paint();
  (async () => {
    s = await loadQuakeSettings();
    fill();
    saveBtn.disabled = true;
    on = await quakeOn();
    paint();
  })();

  return card({ title: 'Deprem modu', iconName: 'quake', className: 'quake-card' },
    h('div', { class: 'setting-row' },
      h('div', { class: 'setting-text' }, h('strong', null, 'Deprem modu'),
        h('small', null, 'Evinizin yakınında hissedilen bir depremden sonra ev kendini güvenli hâle getirir: vanaları kapatır, ışıkları yakar, size haber verir. Uygulama kapalıyken de çalışır.')),
      sw),
    status, last,
    h('p', { class: 'quake-note small' }, icon('alert', 14),
      ' Evra depremi önceden haber vermez: AFAD ya da Kandilli depremi duyurduğunda (genellikle 1–5 dakika içinde) harekete geçer. Sarsıntı sırasında çök, kapan, tutun.'),
    h('div', { class: 'field' }, h('label', { for: 'quake-notify' }, 'Haber versin'), notifySel),
    h('div', { class: 'field' }, h('label', { for: 'quake-act' }, 'Önlem alsın'), actSel),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Önlem alırken'), useList),
    h('div', { class: 'field' },
      h('label', { for: 'quake-assembly' }, 'Toplanma alanınız'), assembly,
      h('small', { class: 'muted' }, 'Bildirime eklenir. Bilmiyorsanız ',
        h('a', { href: ASSEMBLY_LOOKUP, target: '_blank', rel: 'noopener' }, 'e-Devlet\'ten öğrenin'), '.')),
    h('p', { class: 'muted small' }, isDev()
      ? 'Şiddet, depremin büyüklüğü, uzaklığı ve derinliğinden kabaca tahmin edilir (Bakun & Wentworth 1997); zemin bunu çok değiştirir. Olay: evra_earthquake (intensity), sensor.evra_quake_watch.'
      : 'Şiddet, depremin büyüklüğü, uzaklığı ve derinliğinden kabaca tahmin edilir; binanın zemini bunu çok değiştirebilir.'),
    h('div', { class: 'btn-row' }, saveBtn, testBtn, demoBtn));
}
