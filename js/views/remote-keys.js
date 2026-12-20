// A remote's keys (#/remotes/keys/<id>): try each key, teach it again from the person's
// own remote when the database's code doesn't work, delete it, or add keys the database
// didn't have. A custom remote ("Kendi kumandamı öğret") starts empty and gets every key here.
//
// Teaching, on Evra's own ESPHome module: the app listens for the module hearing a code
// (esphome.ir_received, see js/ir.js listenForCodes), shows what came in, lets the person
// try it on the device, then saves it into the remote. It stops listening as soon as a code
// arrives, so the module hearing its own test send can't overwrite it.
// On a ready-made blaster (Novato/Tuya, Broadlink): remote.learn_command (learnOnBlaster)
// waits for the press and keeps the code in Home Assistant under evra_<remote id> + the
// key; the remote then stores { stored } and sends it back by name. RF remotes learn RF.

import { store } from '../store.js';
import { h, toast, fold } from '../util.js';
import { icon } from '../icons.js';
import { card } from '../components.js';
import { whenConnected } from '../appdata.js';
import {
  irModules, sendCode, buttonCode, keyInfo, keysForType, keyOrder, remoteType, decodeLearned, codeSummary,
  listenForCodes, pretendPress, canSendButton, learnOnBlaster,
} from '../ir.js';
import { remotes, loadRemotes, updateRemote, remoteName, onRemotes } from '../remote-list.js';

const WAIT_SECONDS = 25;
const BLASTER_SECONDS = 30;
// The same key: a standard key by its name, an extra ('x') one by its label.
const sameKey = (a, b) => (b.k === 'x' ? a.k === 'x' && a.l === b.l : a.k === b.k);
// The command name a learned key is kept under on a blaster: the key's id, or x_<label> for an extra.
const commandFor = (k, l) => (k !== 'x' ? k : `x_${fold(l).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'tus'}`);

export function renderRemoteKeys(root, cleanup, id) {
  let alive = true;
  let modules = [];
  let learning = null; // { k, l, stop, timer, left, max, pulses, decoded, stored, error }
  let ticking = null;  // while waiting: { L, bar, text } — the countdown updates in place, so focus stays put
  const remote = () => remotes().find((r) => r.id === id) || null;
  const moduleOf = (r) => modules.find((m) => m.id === r?.module) || null;

  const head = h('div', { class: 'stack' });
  const panel = h('div', { class: 'learn-panel', hidden: true, role: 'region', 'aria-live': 'polite', 'aria-label': 'Tuş öğretme' });
  const lists = h('div', { class: 'stack' });
  root.append(h('a', { class: 'back-link', href: '#/remotes' }, icon('left', 16), 'Kumandalar'),
    h('div', { class: 'editor remote-keys' }, head, panel, lists));
  lists.append(h('p', { class: 'muted' }, 'Yükleniyor…'));

  function stopListening() {
    if (!learning) return;
    clearInterval(learning.timer);
    learning.timer = null;
    try { learning.stop?.(); } catch { /* already stopped */ }
    learning.stop = null;
  }
  cleanup.push(() => { alive = false; stopListening(); });

  // ---- the page ----
  function draw() {
    const r = remote();
    if (!r) {
      head.replaceChildren(h('div', { class: 'empty' }, icon('remote', 28), h('p', null, 'Bu kumanda bulunamadı.'),
        h('a', { class: 'btn', href: '#/remotes' }, 'Kumandalara dön')));
      lists.replaceChildren();
      return;
    }
    if (r.kind === 'builtin') {
      head.replaceChildren(h('p', { class: 'muted' }, 'Bu kumandanın tuşları IR modülünün kendi ayarlarında; buradan değiştirilemez.'));
      lists.replaceChildren();
      return;
    }
    const m = moduleOf(r);
    const t = remoteType(r.type);
    head.replaceChildren(card({ title: remoteName(r), iconName: t.icon, className: 'learn-head',
      extra: h('span', { class: 'remote-module' }, icon('remote', 14), m ? m.name : 'Modül yok') },
    h('p', { class: 'muted small' }, r.custom
      ? 'Bu kumandanın bütün tuşlarını kendi kumandanızdan öğretiyorsunuz.'
      : `Kodlar IR kod veritabanından geldi${r.brand ? ` (${r.brand})` : ''}. Çalışmayan bir tuşu kendi kumandanızdan yeniden öğretebilir, eksik tuşları ekleyebilirsiniz.`),
    h('ol', { class: 'learn-steps' },
      h('li', null, t.rf
        ? `"Öğret"e basın, sonra RF kumandanızı ${m ? m.name : 'IR modülü'} modülünün 10–30 cm yakınında tutun.`
        : `"Öğret"e basın, sonra kumandanızı ${m ? m.name : 'IR modülü'} modülüne 10–30 cm yakından doğrultun.`),
      h('li', null, 'Tuşa bir kez, kısa basın. Gelen kodu "Dene" ile cihazınızda deneyin, çalışıyorsa kaydedin.')),
    !m ? h('p', { class: 'hint warn' }, icon('alert', 16), 'Bu kumandanın IR modülü bulunamadı; Kumandalar ekranında "Kumandayı düzenle"den bir modül seçin.')
      : t.rf && !m.rf ? h('p', { class: 'hint warn' }, icon('alert', 16), `${m.name} RF (433 MHz) öğrenemiyor; RF kumandalar için IR + RF bir modül seçin (ör. Tuya S01RF).`)
      : m.via === 'esphome' && !m.service ? h('p', { class: 'hint warn' }, icon('alert', 16), `${m.name} modülünün yazılımı güncellenmeli; öğrenilen kodları gönderemez.`)
      : m.via === 'remote' ? h('p', { class: 'muted small' }, icon('remote', 14), ` Öğrettiğiniz tuşlar ${m.label} ile ${m.name} üzerinde saklanır; kumandayı başka bir modüle taşırsanız yeniden öğretmeniz gerekir.`) : null));

    const buttons = [...r.buttons].sort((a, b) => (a.k === 'x') - (b.k === 'x') || keyOrder(a.k) - keyOrder(b.k) || String(a.l).localeCompare(String(b.l), 'tr'));
    const have = new Set(r.buttons.filter((b) => b.k !== 'x').map((b) => b.k));
    const missing = keysForType(r.type).filter((k) => !have.has(k));
    const label = (b) => b.l || keyInfo(b.k)?.label || b.k;

    const row = (b) => {
      const info = keyInfo(b.k);
      const tryBtn = h('button', { class: 'btn small', type: 'button', disabled: !canSendButton(m, b) }, icon('send', 14), 'Dene', h('span', { class: 'sr-only' }, `: ${label(b)}`));
      tryBtn.addEventListener('click', () => send(m, b, tryBtn));
      return h('div', { class: 'list-row static key-row' },
        h('span', { class: 'row-icon' }, info?.icon ? icon(info.icon, 18) : h('span', { class: 'key-glyph' }, label(b).slice(0, 2))),
        h('span', { class: 'row-text' }, h('strong', null, label(b)), h('small', null, codeSummary(b))),
        h('span', { class: 'key-actions' }, tryBtn,
          h('button', { class: 'btn small ghost', type: 'button', onclick: () => learn(b.k, label(b)) }, icon('remote', 14), 'Öğret', h('span', { class: 'sr-only' }, `: ${label(b)}`)),
          h('button', { class: 'btn small ghost icon-only', type: 'button', title: `${label(b)} tuşunu sil`, 'aria-label': `${label(b)} tuşunu sil`, onclick: () => removeKey(b) }, icon('trash', 14))));
    };
    const newName = h('input', { class: 'input', maxlength: 24, placeholder: 'Örn. Altyazı, Mod 2, Parlaklık +', 'aria-label': 'Yeni tuşun adı' });
    const addNew = h('button', { class: 'btn small primary', type: 'button' }, icon('remote', 14), 'Öğret');
    const startNew = () => {
      const n = newName.value.trim();
      if (!n) { toast('Tuşa bir ad verin', 'error'); newName.focus(); return; }
      const std = keysForType('tv').concat(keysForType('ac'), keysForType('media')).find((k) => keyInfo(k)?.label.toLocaleLowerCase('tr-TR') === n.toLocaleLowerCase('tr-TR'));
      learn(std || 'x', std ? keyInfo(std).label : n);
      newName.value = '';
    };
    addNew.addEventListener('click', startNew);
    newName.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); startNew(); } });

    lists.replaceChildren(
      card({ title: `Kumandadaki tuşlar (${buttons.length})`, iconName: 'remote' },
        buttons.length ? h('div', { class: 'list' }, buttons.map(row))
          : h('p', { class: 'muted small' }, 'Henüz tuş yok. Aşağıdan bir tuş seçip kumandanızdan öğretin; Güç ile başlamak iyi bir fikir.')),
      missing.length ? card({ title: 'Eksik tuşlar', iconName: 'plus' },
        h('p', { class: 'muted small' }, `${t.name} kumandalarında genelde olan, bu kumandada henüz olmayan tuşlar.`),
        h('div', { class: 'chips learn-chips' }, missing.map((k) => h('button', { type: 'button', class: 'room-chip small', onclick: () => learn(k, keyInfo(k).label) },
          keyInfo(k).icon ? icon(keyInfo(k).icon, 14) : null, keyInfo(k).label)))) : null,
      card({ title: 'Başka bir tuş', iconName: 'edit' },
        h('p', { class: 'muted small' }, 'Kumandanızdaki herhangi bir tuşu kendi adıyla ekleyin; "Diğer tuşlar" altında görünür.'),
        h('div', { class: 'input-row' }, newName, addNew)));
  }

  async function saveButton(L, button, save) {
    if (!remote()) return;
    save.disabled = true;
    try {
      await updateRemote(id, (cur) => {
        const buttons = [...cur.buttons];
        const at = buttons.findIndex((b) => sameKey(b, L));
        if (at >= 0) buttons[at] = button; else buttons.push(button);
        return { buttons };
      });
      toast(`${L.l} öğretildi`);
      learning = null;
      paintPanel();
    } catch (e) { toast(`Kaydedilemedi: ${e.message}`, 'error'); save.disabled = false; }
  }

  async function send(m, b, btn) {
    btn?.classList.add('sending');
    try { await sendCode(m, buttonCode(b)); toast(`${b.l || keyInfo(b.k)?.label || 'Tuş'} gönderildi`); } catch { /* toast already shown */ }
    btn?.classList.remove('sending');
  }

  async function removeKey(b) {
    const r = remote();
    if (!r) return;
    const name = b.l || keyInfo(b.k)?.label || b.k;
    if (!confirm(`${name} tuşu bu kumandadan silinsin mi?`)) return;
    // By its key, not its place in the list: the list may have changed since the page was drawn.
    try { await updateRemote(id, (cur) => ({ buttons: cur.buttons.filter((x) => !sameKey(x, b)) })); toast(`${name} silindi`); } catch (e) { toast(`Silinemedi: ${e.message}`, 'error'); }
  }

  // ---- teaching one key ----
  async function learn(k, l) {
    const r = remote();
    const m = moduleOf(r);
    stopListening();
    learning = { k, l, left: WAIT_SECONDS, pulses: null, decoded: null, error: null };
    paintPanel();
    panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    if (!m) { learning.error = 'Bu kumandanın IR modülü yok.'; paintPanel(); return; }
    const mine = learning;
    if (m.via === 'remote') { learnBlaster(r, m, mine); return; }
    try {
      mine.stop = await listenForCodes(m, (pulses) => {
        if (learning !== mine || mine.pulses) return;
        mine.pulses = pulses;
        mine.decoded = decodeLearned(pulses);
        stopListening();
        paintPanel();
      });
    } catch (e) {
      if (learning !== mine) return;
      mine.error = `Dinlenemedi: ${e.message}`;
      paintPanel();
      return;
    }
    if (learning !== mine || !alive) { try { mine.stop?.(); } catch { /* */ } return; }
    mine.timer = setInterval(() => {
      if (learning !== mine) return;
      mine.left -= 1;
      if (mine.left <= 0) {
        stopListening();
        mine.error = 'Kod gelmedi. Kumandayı modüle daha yakından doğrultup tekrar deneyin. Hiç gelmiyorsa modülün yazılımında Evra\'nın "kod öğrenme" bölümü olmayabilir (ir-module-esphome.yaml).';
      }
      paintTick();
    }, 1000);
  }

  // A ready-made blaster learns by itself (remote.learn_command); Home Assistant keeps the code.
  function learnBlaster(r, m, mine) {
    const rf = !!remoteType(r.type).rf;
    if (rf && !m.rf) { mine.error = `${m.name} RF öğrenemiyor.`; paintPanel(); return; }
    const stored = { module: m.id, device: `evra_${r.id}`, command: commandFor(mine.k, mine.l), rf };
    mine.left = BLASTER_SECONDS;
    mine.max = BLASTER_SECONDS;
    mine.timer = setInterval(() => { if (learning !== mine) return; mine.left = Math.max(0, mine.left - 1); paintTick(); }, 1000);
    paintPanel();
    learnOnBlaster(m, { device: stored.device, command: stored.command, rf, timeout: BLASTER_SECONDS })
      .then(() => { if (learning !== mine) return; stopListening(); mine.stored = stored; paintPanel(); })
      .catch((e) => {
        if (learning !== mine) return;
        stopListening();
        mine.error = /timed out|zaman|received|alınamadı|yanıt vermedi/i.test(e.message)
          ? `Kod gelmedi. ${rf ? 'RF kumandayı modülün yakınında tutup' : 'Kumandayı modüle doğrultup'} tuşa kısa basın, sonra tekrar deneyin.`
          : `Öğrenilemedi: ${e.message}`;
        paintPanel();
      });
  }

  // One second less on the countdown: only the bar and the number change.
  function paintTick() {
    const L = learning;
    if (!ticking || ticking.L !== L || L.pulses || L.stored || L.error) { paintPanel(); return; }
    ticking.bar.style.width = `${(L.left / (L.max || WAIT_SECONDS)) * 100}%`;
    ticking.text.textContent = `Dinleniyor… ${L.left} sn`;
  }

  function paintPanel() {
    ticking = null;
    if (!learning) { panel.hidden = true; panel.replaceChildren(); return; }
    const L = learning;
    const r = remote();
    const m = moduleOf(r);
    panel.hidden = false;
    const close = h('button', { class: 'btn small ghost', type: 'button', onclick: () => { stopListening(); learning = null; paintPanel(); } }, 'Vazgeç');
    const title = h('h3', null, `${L.l} tuşunu öğretin`);
    if (L.stored) {
      const button = { k: L.k, l: L.l, learned: true, stored: L.stored };
      const tryBtn = h('button', { class: 'btn', type: 'button' }, icon('send', 16), 'Dene');
      tryBtn.addEventListener('click', () => send(m, button, tryBtn));
      const save = h('button', { class: 'btn primary', type: 'button' }, icon('check', 16), 'Kaydet');
      save.addEventListener('click', () => saveButton(L, button, save));
      panel.replaceChildren(h('div', { class: 'learn-status ok' }, icon('check', 22), h('div', null, title,
        h('p', null, `Tuş öğrenildi; ${m?.label || 'IR modülü'} kodu ${m?.name || ''} üzerinde sakladı.`),
        h('p', { class: 'muted small' }, '"Dene"ye basıp cihazınızın tepki verdiğini görün; vermezse "Tekrar öğret" ile yeniden okutun.'))),
      h('div', { class: 'btn-row' }, tryBtn, save,
        h('button', { class: 'btn ghost', type: 'button', onclick: () => learn(L.k, L.l) }, icon('refresh', 16), 'Tekrar öğret'), h('span', { class: 'sep' }), close));
      return;
    }
    if (L.pulses) {
      const code = L.decoded.code;
      const button = { k: L.k, l: L.l, ...code, learned: true };
      const tryBtn = h('button', { class: 'btn', type: 'button', disabled: !canSendButton(m, button) }, icon('send', 16), 'Dene');
      tryBtn.addEventListener('click', () => send(m, button, tryBtn));
      const save = h('button', { class: 'btn primary', type: 'button' }, icon('check', 16), 'Kaydet');
      save.addEventListener('click', () => saveButton(L, button, save));
      panel.replaceChildren(h('div', { class: 'learn-status ok' }, icon('check', 22), h('div', null, title,
        h('p', null, 'Kod alındı: ', h('strong', null, L.decoded.summary)),
        h('p', { class: 'muted small' }, '"Dene"ye basıp cihazınızın tepki verdiğini görün; vermezse "Tekrar dinle" ile yeniden okutun.'))),
      h('div', { class: 'btn-row' }, tryBtn, save,
        h('button', { class: 'btn ghost', type: 'button', onclick: () => learn(L.k, L.l) }, icon('refresh', 16), 'Tekrar dinle'), h('span', { class: 'sep' }), close));
      return;
    }
    if (L.error) {
      panel.replaceChildren(h('div', { class: 'learn-status warn' }, icon('alert', 22), h('div', null, title, h('p', null, L.error))),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', type: 'button', onclick: () => learn(L.k, L.l) }, icon('refresh', 16), 'Tekrar dene'), close));
      return;
    }
    const demo = store.backend?.mode === 'demo' && m ? h('button', { class: 'btn small', type: 'button', onclick: () => store.backend.simulate.irReceive(m.id, pretendPress()) },
      icon('sparkle', 14), 'Tuşa basılmış gibi yap (örnek ev)') : null;
    const bar = h('span', { style: `width:${(L.left / (L.max || WAIT_SECONDS)) * 100}%` });
    // Not in the live region: a screen reader would read every second.
    const text = h('p', { class: 'muted small', 'aria-live': 'off' }, `Dinleniyor… ${L.left} sn`);
    panel.replaceChildren(h('div', { class: 'learn-status' }, h('span', { class: 'learn-pulse', 'aria-hidden': 'true' }, icon('remote', 22)), h('div', null, title,
      h('p', null, `${remoteType(r?.type).rf ? 'RF kumandanızı' : 'Kumandanızı'} ${m ? m.name : 'IR modülü'} modülüne ${remoteType(r?.type).rf ? 'yaklaştırıp' : 'doğrultup'} `, h('strong', null, L.l), ' tuşuna bir kez basın.'),
      h('div', { class: 'learn-bar', 'aria-hidden': 'true' }, bar),
      text)),
    h('div', { class: 'btn-row' }, demo, close));
    ticking = { L, bar, text };
  }

  cleanup.push(onRemotes(() => { if (alive) draw(); }));
  whenConnected().then(() => Promise.all([loadRemotes(), irModules()])).then(([, mods]) => {
    if (!alive) return;
    modules = mods;
    draw();
  });
}
