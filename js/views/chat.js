// The Evra assistant: a chat that answers questions about the home.
//
// The app never holds the Gemini key. It talks to the assistant on the Evra website
// (https://evrasmarthome.com/api/assistant, webEVRA functions/api/assistant.js), which
// checks the Evra membership (Premium) and the monthly question limit itself.
// With each question the app sends only what's needed: a filtered list of the home's
// devices, rooms, states and automations (no locks, cameras, alarms or people, and
// never the Home Assistant sign-in). The member's name, e-mail, address and phone are
// never sent. The assistant never connects to the home and never changes anything: it
// sends back prepared changes, shown here as cards, and the app carries out the ones
// the person approves (assistant-actions.js), then tells the assistant the result.
// Members without the assistant get the locked screen and nothing is sent anywhere.
//
// Developer mode adds, for now: talking to EvrAI out loud in real time (js/evrai-live.js; simple
// changes then run at once, the rest still come as cards), EvrAI's personalities (js/personas.js),
// and the (i) panel of habit suggestions (js/habits.js), from the buttons at the top right.

import { HOME } from '../config.js';
import { store } from '../store.js';
import { h, loadSettings, saveSettings, toast, isDev } from '../util.js';
import { icon } from '../icons.js';
import { PRODUCTS, PAIRING_LABEL } from '../catalog.js';
import { SCENES, CATEGORIES } from '../scenes.js';
import { loadRemotes, remoteName } from '../remote-list.js';
import { remoteEntityHints } from '../remote-entities.js';
import { people } from '../presence.js';
import { keyInfo } from '../ir.js';
import { runProposal, openInEditor } from '../assistant-actions.js';
import { canSpeak, speak, stopSpeaking, speakingId, guessLang, canListen, listen } from '../speech.js';
import { member, accountToken, canUseAssistant, onAccount, refreshMember, plansUrl } from '../account.js';
import { accountPanel } from './account-ui.js';
import { openLegal, AI_CONSENT_VERSION } from '../legal.js';
import { mascot } from '../mascot.js';
import { pauseWake, resumeWake, takeWake } from '../wake.js';
import { getLang } from '../i18n.js';
import { createMascot } from '../mascot-puppet.js';
import { canTalkLive, startLive } from '../evrai-live.js';
import { activePersona, personaForServer, onPersonas, loadPersonas, assistantName } from '../personas.js';
import { openHabits, openPersonas, countHabits } from './evrai-panels.js';

const CHAT_KEY = 'evra.chat';
const MAX_KEPT = 60; // messages kept for this browser tab
// Evra speaks Turkish first (it answers in English when written to in English).
const SUGGESTIONS = [
  'Evde şu an neler oluyor?',
  'Açık pencere var mı?',
  'LED\'i %40 sıcak beyaz yap',
  'Her gece yarısı ışıkları kapat',
  'Yeni bir cihaz eklemek istiyorum',
  'Bebek odası için ne önerirsin?',
];

const newSession = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

// The conversation kept in this tab belongs to the member who had it.
function loadChat() {
  const owner = member()?.id || null;
  try {
    const c = JSON.parse(sessionStorage.getItem(CHAT_KEY) || 'null');
    if (c && c.session && Array.isArray(c.messages) && c.owner === owner) return c;
  } catch { /* nothing kept */ }
  return { session: newSession(), messages: [], owner };
}

// Requests to the assistant carry the Evra sign-in; the server checks it every time.
const authHeaders = () => ({ 'Content-Type': 'application/json', ...(accountToken() ? { Authorization: `Bearer ${accountToken()}` } : {}) });
function saveChat(c) {
  try { sessionStorage.setItem(CHAT_KEY, JSON.stringify({ ...c, messages: c.messages.slice(-MAX_KEPT) })); } catch { /* not kept */ }
}

// What the assistant should know about this home's own setup.
function hints() {
  const out = remoteEntityHints();
  if (HOME.tv?.tracker) out[HOME.tv.tracker] = 'Whether the TV is on. The TV is worked by infrared and can\'t report back, so the app keeps track of it; this can be wrong after someone used the physical remote.';
  if (HOME.heater?.tracker) out[HOME.heater.tracker] = 'Whether the electric heater is on. Tracked by the app like the TV, so it can be wrong after using the heater\'s own remote.';
  return out;
}

// What the app knows about itself that the assistant needs to prepare changes.
function appInfo() {
  const power = {};
  if (HOME.tv?.tracker) power[HOME.tv.tracker] = 'tv';
  if (HOME.heater?.tracker) power[HOME.heater.tracker] = 'heater';
  return {
    hints: hints(),
    power,
    // Only whether a phone tells the home who is in (for 'someone home' in automations); never who.
    presence_ready: people().some((p) => p.phones > 0),
    catalog: PRODUCTS.filter((p) => p.pairing !== 'none').map((p) => ({ id: p.id, name: p.name, model: p.model, pairing: p.pairing, how: PAIRING_LABEL[p.pairing] })),
    // With what each scene sets, so EvrAI can change a scene (it may not change lock, camera or siren).
    scenes: SCENES.map((s) => ({ id: s.id, name: s.name, text: s.text, settings: Object.fromEntries(CATEGORIES.filter((c) => s[c.key] != null).map((c) => [c.key, s[c.key]])) })),
  };
}

async function automationConfigs() {
  const out = {};
  await Promise.all(store.all('automation').map(async (s) => {
    const id = s.attributes?.id;
    if (id) { try { const cfg = await store.backend.fetchAutomationConfig(id); if (cfg) out[id] = cfg; } catch { /* skip */ } }
  }));
  return out;
}

// What the assistant may see of the home. Locks, cameras, alarms, people and phone
// locations never leave the app; of each state only the details below are sent.
const SHARED_DOMAINS = new Set(['light', 'switch', 'sensor', 'binary_sensor', 'fan', 'climate', 'cover', 'valve', 'siren',
  'media_player', 'automation', 'update', 'input_boolean', 'weather', 'sun', 'button', 'event', 'vacuum', 'remote']);
const SHARED_ATTRS = ['friendly_name', 'id', 'device_class', 'unit_of_measurement', 'battery_level', 'brightness', 'color_mode',
  'color_temp_kelvin', 'hs_color', 'effect', 'effect_list', 'temperature', 'current_temperature', 'hvac_action', 'humidity',
  'current_position', 'last_triggered', 'next_rising', 'next_setting', 'wind_speed', 'pressure', 'installed_version',
  'latest_version', 'release_summary', 'in_progress', 'title', 'supported_color_modes', 'min_temp', 'max_temp'];
const shared = (id) => SHARED_DOMAINS.has(String(id).split('.')[0]);
function sharedState(s) {
  const attributes = {};
  for (const k of SHARED_ATTRS) if (s.attributes?.[k] != null) attributes[k] = s.attributes[k];
  return { entity_id: s.entity_id, state: s.state, attributes, last_changed: s.last_changed };
}

// The home as the assistant sees it, the same for a real home and the demo home.
export async function homeContext() {
  if (!store.backend) throw new Error('Ev henüz bağlanmadı. Biraz sonra tekrar deneyin.');
  return {
    mode: store.backend.mode === 'live' ? 'live' : 'demo',
    ...appInfo(),
    // Remotes added in Kumandalar (built-in ones are button.* entities already); names only, codes stay here.
    remotes: (await loadRemotes().catch(() => [])).filter((r) => r.kind === 'codes' && r.buttons?.length)
      .map((r) => ({ id: r.id, name: remoteName(r), type: r.type, keys: r.buttons.map((b) => ({ k: b.k, label: b.l || keyInfo(b.k)?.label || b.k })) })),
    snapshot: {
      automations: await automationConfigs(),
      states: [...store.states.values()].filter((s) => shared(s.entity_id)).map(sharedState),
      areas: [...store.areas.values()].map(({ area_id, name }) => ({ area_id, name })),
      devices: [...store.devices.values()].map(({ id, name, name_by_user, area_id, model, manufacturer, entry_type }) => ({ id, name, name_by_user, area_id, model, manufacturer, entry_type })),
      entities: [...store.entities.values()].filter((e) => shared(e.entity_id))
        .map(({ entity_id, device_id, area_id, hidden_by, disabled_by, entity_category }) => ({ entity_id, device_id, area_id, hidden_by, disabled_by, entity_category })),
    },
  };
}

// ---- turning a reply into paragraphs and lists (no HTML from the model) ----

function inline(text) {
  return text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((part) => (part.startsWith('**') && part.endsWith('**') && part.length > 4
    ? h('strong', null, part.slice(2, -2))
    : document.createTextNode(part.replace(/(^|\s)\*(\S)/g, '$1$2').replace(/(\S)\*(\s|$)/g, '$1$2'))));
}

function richText(text) {
  const frag = document.createDocumentFragment();
  const item = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/;
  let list = null;
  let para = null;
  for (const line of String(text).split('\n')) {
    const m = item.exec(line);
    if (!line.trim()) { list = null; para = null; continue; }
    if (m) {
      para = null;
      if (!list || (list.tagName === 'OL') !== Boolean(m[1])) { list = h(m[1] ? 'ol' : 'ul'); frag.append(list); }
      list.append(h('li', null, inline(m[2])));
    } else {
      list = null;
      if (para) para.append(h('br')); else { para = h('p'); frag.append(para); }
      para.append(...inline(line.trim()));
    }
  }
  return frag;
}

// ---- the screen ----

// Signed out, or a membership without the assistant: say why, and how to get it.
// Nothing is sent to the assistant from here.
function lockedView(root, cleanup) {
  const u = member();
  root.append(h('section', { class: 'chat chat-locked', 'aria-label': 'EvrAI' },
    h('header', { class: 'chat-head' },
      h('span', { class: 'chat-avatar', 'aria-hidden': 'true' }, mascot(46, { locked: Boolean(member()) })),
      h('div', { class: 'chat-titles' }, h('h2', null, 'EvrAI'),
        h('p', { class: 'chat-status' }, icon('lock', 14), u ? 'Premium planla gelir' : 'Evra üyeleri için'))),
    u
      ? h('div', { class: 'card chat-plans' },
        h('h3', null, 'EvrAI Premium planda'),
        h('p', null, 'Plan bütün ev için geçerlidir: evdeki bir kişinin Premium aboneliği, eve bağlı herkese asistanı açar. Evinizi sohbetle yönetin:'),
        h('ul', null,
          h('li', null, 'Evde neler olduğunu sorun: açık pencereler, sıcaklık, pil durumları'),
          h('li', null, '"Salonun ışığını %40 yap" deyin; değişiklik bir kart olarak hazırlanır, siz onaylarsınız'),
          h('li', null, 'Otomasyonları ve yeni cihaz eşleştirmeyi adım adım birlikte yapın')),
        h('div', { class: 'btn-row' },
          h('a', { class: 'btn primary', href: plansUrl(), target: '_blank', rel: 'noopener' }, icon('sparkle', 16), 'Planları gör'),
          h('a', { class: 'btn ghost', href: '#/settings' }, icon('person', 16), 'Hesabınız')),
        h('p', { class: 'muted small' }, 'Premium\'a geçtiyseniz uygulamayı yenileyin; asistan hemen açılır.'))
      : h('div', { class: 'card' },
        h('p', null, 'Evra\'yı kullanmak için Evra hesabınızla giriş yapın.'),
        accountPanel(cleanup))));
}

// #/chat?ask=… (from a product page's questions) puts that question in the box, ready to send.
export function renderChat(root, cleanup, ctx) {
  let ask = ctx?.query?.get('ask') || '';
  if (ask) history.replaceState(null, '', '#/chat');
  const local = [];
  cleanup.push(() => local.splice(0).forEach((fn) => { try { fn(); } catch { /* ignore */ } }));
  let shown = null;
  const consented = () => (loadSettings().aiConsent?.version || 0) >= AI_CONSENT_VERSION;
  const draw = () => {
    const key = `${member()?.id || ''}:${canUseAssistant()}:${consented()}`;
    if (key === shown) return;
    shown = key;
    local.splice(0).forEach((fn) => { try { fn(); } catch { /* ignore */ } });
    root.replaceChildren();
    if (!canUseAssistant()) lockedView(root, local);
    else if (!consented()) consentView(root, draw);
    else { chatView(root, local, ask); ask = ''; }
  };
  cleanup.push(onAccount(draw));
  draw();
  refreshMember();
}

// Before the first question: the assistant sends questions and device states to
// Google (abroad), which needs the member's explicit consent (KVKK m.9). Nothing is
// sent until they accept; the rest of the app works either way. Taken back in Settings.
function consentView(root, redraw) {
  const accept = h('button', { class: 'btn primary', type: 'button' }, icon('check', 16), 'Okudum, onaylıyorum');
  accept.addEventListener('click', () => {
    saveSettings({ aiConsent: { version: AI_CONSENT_VERSION, at: new Date().toISOString() } });
    redraw();
  });
  root.append(h('section', { class: 'chat chat-locked chat-consent', 'aria-label': 'EvrAI onayı' },
    h('header', { class: 'chat-head' },
      h('span', { class: 'chat-avatar', 'aria-hidden': 'true' }, mascot(46)),
      h('div', { class: 'chat-titles' }, h('h2', null, 'EvrAI'),
        h('p', { class: 'chat-status' }, icon('lock', 14), 'Kullanmadan önce onayınız gerekiyor'))),
    h('div', { class: 'card' },
      h('h3', null, 'EvrAI\'ı kullanmadan önce'),
      h('p', null, 'Asistan, yanıtlarını Google\'ın Gemini yapay zekâsıyla hazırlar. Bunun için sorularınız ve cihazlarınızın adları, odaları ve durumları yurt dışındaki sunuculara aktarılır. Adınız, e-postanız, adresiniz, telefonunuz, kamera görüntüleri, kilitler, şifreler ve ödeme bilgileri gönderilmez; konuşmalar en fazla 30 dakika saklanır, sonra silinir.'),
      h('p', { class: 'muted small' }, 'Onay vermezseniz asistan kapalı kalır; uygulamanın diğer bütün özellikleri çalışır. Onayınızı Ayarlar → Gizlilik ve koşullar bölümünden geri alabilirsiniz.'),
      h('div', { class: 'btn-row' }, accept,
        h('button', { class: 'btn ghost', type: 'button', onclick: () => openLegal('yapayzeka') }, 'Metnin tamamını oku')))));
}

function chatView(root, cleanup, prefill = '') {
  const base = loadSettings().assistantUrl.replace(/\/+$/, '');
  const chat = loadChat();
  let busy = false;
  let alive = true;
  cleanup.push(() => { alive = false; });
  // Evra's mascot hangs out by the message box: next to it on wide screens, peeking over it on phones.
  const puppet = createMascot();
  cleanup.push(() => puppet.destroy());
  let typingTimer = 0;
  cleanup.push(() => clearTimeout(typingTimer));

  const status = h('p', { class: 'chat-status', role: 'status' }, h('span', { class: 'status-dot connecting' }), 'EvrAI\'ya bağlanılıyor…');
  const newChat = h('button', { class: 'btn ghost small', type: 'button' }, icon('refresh', 14), 'Yeni sohbet');
  // Read aloud: new replies are spoken as they arrive (each reply also has its own Listen button).
  const voiceBtn = canSpeak() ? h('button', { class: 'btn ghost small voice-btn', type: 'button' }) : null;
  const paintVoice = () => {
    const on = loadSettings().speakReplies;
    voiceBtn.setAttribute('aria-pressed', String(on));
    voiceBtn.title = on ? 'Yeni yanıtlar sesli okunuyor' : 'Yeni yanıtları sesli oku';
    voiceBtn.replaceChildren(icon(on ? 'volume' : 'mute', 14), 'Sesli oku');
  };
  if (voiceBtn) {
    paintVoice();
    voiceBtn.addEventListener('click', () => {
      const on = !loadSettings().speakReplies;
      saveSettings({ speakReplies: on });
      if (!on) stopSpeaking();
      paintVoice();
    });
  }
  cleanup.push(stopSpeaking); // leaving the tab stops the voice
  // Developer mode: talk out loud, EvrAI's personality, and the (i) habit suggestions.
  const liveBtn = canTalkLive() ? h('button', { class: `btn ghost small${canListen() ? ' dev-only' : ''} live-btn`, type: 'button', 'aria-pressed': 'false' }, icon('waves', 14), 'Canlı konuş') : null;
  const personaBtn = h('button', { class: 'btn ghost small persona-btn', type: 'button', 'aria-haspopup': 'dialog' });
  const paintPersona = (pr = activePersona()) => {
    personaBtn.replaceChildren(icon('face', 14), pr.name);
    personaBtn.title = `EvrAI'nın kişiliği: ${pr.name}. Değiştirmek için dokunun.`;
    personaBtn.setAttribute('aria-label', `EvrAI'nın kişiliği: ${pr.name}`);
  };
  paintPersona();
  const habitBadge = h('span', { class: 'habit-badge', hidden: true, 'aria-hidden': 'true' });
  const infoBtn = h('button', { class: 'icon-btn dev-only habit-btn', type: 'button', 'aria-haspopup': 'dialog', 'aria-label': 'Alışkanlık önerileri', title: 'Alışkanlık önerileri' },
    icon('info', 18), habitBadge);
  const paintHabits = (n) => {
    habitBadge.hidden = !n;
    habitBadge.textContent = n > 9 ? '9+' : String(n || '');
    infoBtn.setAttribute('aria-label', n ? `Alışkanlık önerileri, ${n} yeni` : 'Alışkanlık önerileri');
  };
  const head = h('header', { class: 'chat-head' },
    h('span', { class: 'chat-avatar', 'aria-hidden': 'true' }, mascot(46)),
    h('div', { class: 'chat-titles' }, h('h2', null, assistantName()), status),
    h('div', { class: 'chat-head-actions' }, ...[liveBtn, personaBtn, voiceBtn, newChat].filter(Boolean)),
    infoBtn); // pinned to the top right corner

  const intro = h('div', { class: 'msg assistant intro' },
    h('div', { class: 'msg-body' }, h('p', null, 'Merhaba, ben EvrAI! Eviniz hakkında her şeyi sorabilir ya da neyi değiştirmek istediğinizi söyleyebilirsiniz: cihazlar, sahneler, otomasyonlar, odalar, yeni cihaz eşleştirme, Evra ürünleri.'),
      h('p', { class: 'muted small' }, 'Her değişikliği bir kart olarak hazırlarım; siz Onayla\'ya basmadan hiçbir şey olmaz.')));
  const log = h('div', { class: 'chat-log', role: 'log', 'aria-live': 'polite', 'aria-relevant': 'additions', 'aria-label': 'EvrAI ile sohbet', tabindex: '0' });
  const suggest = h('div', { class: 'chat-suggest', role: 'group', 'aria-label': 'Önerilen sorular' },
    SUGGESTIONS.map((q) => h('button', { type: 'button', class: 'room-chip small', onclick: () => ask(q) }, q)));

  const input = h('textarea', {
    id: 'chat-input', class: 'chat-input', rows: 1, maxlength: 1500, placeholder: `${assistantName()} adlı asistana sorun…`,
    'aria-describedby': 'chat-note', enterkeyhint: 'send', autocomplete: 'off',
  });
  const send = h('button', { class: 'btn primary chat-send', type: 'submit' }, icon('send', 18), h('span', { class: 'sr-only' }, 'Gönder'));
  // Ask by voice: tap, speak, and the question goes by itself; the reply is read aloud.
  const mic = canListen() ? h('button', { class: 'btn ghost chat-mic', type: 'button', 'aria-pressed': 'false', title: 'Sesle sorun' },
    icon('mic', 18), h('span', { class: 'sr-only' }, 'Sesle sorun')) : null;
  const form = h('form', { class: 'chat-form' },
    h('label', { for: 'chat-input', class: 'sr-only' }, 'EvrAI\'ya mesaj'), input, mic, send);
  const note = h('p', { id: 'chat-note', class: 'chat-note muted small' },
    'Yanıt için sorunuz ve cihazlarınızın adları, odaları ve durumları Google Gemini\'ye gönderilir.',
    mic ? ' Sesle sorduğunuzda sesiniz tarayıcınızın ses tanıma hizmetinde yazıya çevrilir; Evra ses kaydı almaz.' : '');

  // ---- changes the assistant prepared: nothing happens until Approve ----
  const KIND_ICON = { control: 'power', press: 'remote', scene: 'scenes', automation: 'robot', room: 'rooms', device: 'devices', update: 'refresh', setting: 'gear' };
  function proposalCard(p, m) {
    const result = h('p', { class: 'proposal-result', role: 'status', tabindex: '-1' });
    const buttons = h('div', { class: 'proposal-actions' });
    const card = h('div', { class: `proposal${p.danger ? ' danger' : ''}`, role: 'group', 'aria-label': `Hazırlanan değişiklik: ${p.title}` },
      h('div', { class: 'proposal-head' }, h('span', { class: 'proposal-icon', 'aria-hidden': 'true' }, icon(KIND_ICON[p.kind] || 'sparkle', 16)), h('strong', null, p.title)),
      p.details?.length ? h('ul', { class: 'proposal-details' }, p.details.map((d) => h('li', null, d))) : null,
      buttons, result);
    // A card from the voice conversation tells that conversation (while it's still going).
    const report = (status, detail) => (p.live
      ? Promise.resolve(p.live === live?.id ? live.ctrl?.outcome(p.id, status, detail) : null)
      : fetch(`${base}/outcome`, {
        method: 'POST', headers: authHeaders(),
        body: JSON.stringify({ session: chat.session, proposal: p.id, status, detail }),
      }).catch(() => {}));
    const finish = (status, text) => {
      p.status = status;
      p.result = text;
      saveChat(chat);
      draw();
      result.focus();
    };
    function draw() {
      card.dataset.status = p.status || 'pending';
      if (!p.status || p.status === 'pending') {
        const approve = h('button', { class: `btn small ${p.danger ? 'danger' : 'primary'}`, type: 'button' }, icon('check', 14), 'Onayla', h('span', { class: 'sr-only' }, `: ${p.title}`));
        const cancel = h('button', { class: 'btn small ghost', type: 'button' }, 'İptal', h('span', { class: 'sr-only' }, `: ${p.title}`));
        const review = p.editable ? h('button', { class: 'btn small ghost', type: 'button' }, icon('edit', 14), 'Düzenleyicide incele') : null;
        approve.addEventListener('click', async () => {
          buttons.querySelectorAll('button').forEach((x) => { x.disabled = true; });
          result.textContent = 'Yapılıyor…';
          puppet.set('thinking');
          const r = await runProposal(p);
          if (!r.ok) p.tries = (p.tries || 0) + 1;
          report(r.ok ? 'done' : 'failed', r.detail);
          finish(r.ok ? 'done' : 'failed', r.detail);
          puppet.set(r.ok ? 'happy' : 'sad', r.ok ? 1300 : 2400);
          puppet.say(r.ok ? 'Tamamdır!' : 'Olmadı, bir bakalım…', 2200);
        });
        cancel.addEventListener('click', () => { report('cancelled', ''); finish('cancelled', 'İptal edildi'); });
        review?.addEventListener('click', () => {
          report('done', 'Otomasyon düzenleyicide açıldı; kişi orada kontrol edip kaydedecek (henüz kaydedilmedi)');
          p.status = 'review'; p.result = 'Düzenleyicide açıldı'; saveChat(chat);
          openInEditor(p);
        });
        buttons.replaceChildren(...[approve, cancel, review].filter(Boolean));
        result.textContent = '';
      } else {
        buttons.replaceChildren();
        const ico = { done: 'check', review: 'check', failed: 'alert', retried: 'refresh', running: 'refresh' }[p.status] || 'close';
        result.replaceChildren(icon(ico, 14), ` ${p.status === 'failed' ? 'Olmadı: ' : ''}${p.result || ''}`);
        if (p.status === 'failed') buttons.replaceChildren(...failedButtons());
      }
    }
    // A change that failed: first "Yeniden dene" (once more as it is, and if that fails EvrAI
    // prepares it again, free of charge: our mistake mustn't use up the month's questions).
    // After two failures: the support team, with what went wrong already written in.
    function failedButtons() {
      if ((p.tries || 1) >= 2) {
        const help = h('button', { class: 'btn small primary', type: 'button' }, icon('sos', 14), 'Destek ekibine yaz');
        help.addEventListener('click', () => {
          try { sessionStorage.setItem('evra.supportDraft', `EvrAI şu değişikliği iki kez yapamadı: ${p.title}
Hata: ${p.result || 'bilinmiyor'}`); } catch { /* storage blocked */ }
          location.hash = '#/support';
        });
        return [h('p', { class: 'muted small proposal-note' }, 'İki denemede de olmadı. Destek ekibimiz bakar; bu denemeler soru hakkınızdan düşülmedi.'), help];
      }
      const retry = h('button', { class: 'btn small primary', type: 'button' }, icon('refresh', 14), 'Yeniden dene');
      retry.addEventListener('click', async () => {
        if (busy) { toast('EvrAI şu an başka bir yanıt hazırlıyor, bir saniye.', 'error'); return; }
        retry.disabled = true;
        result.textContent = 'Yeniden deneniyor…';
        puppet.set('thinking');
        const r = await runProposal(p);
        if (r.ok) {
          report('done', r.detail);
          finish('done', r.detail);
          puppet.set('happy', 1300);
          return;
        }
        await report('failed', r.detail);
        p.result = r.detail;
        if (p.live) { p.tries = (p.tries || 1) + 1; finish('failed', r.detail); puppet.set('sad', 2000); return; }
        finish('retried', 'EvrAI hatayı düzeltip yeniden hazırlıyor (soru hakkınızdan düşmez)');
        ask('Onayladığım değişiklik bir hata yüzünden olmadı (hata sonuçlarda). Aynı değişikliği hatayı düzelterek yeniden hazırla; başka bir şey ekleme.', true, false, { repair: p.id, tries: p.tries || 1 });
      });
      return [retry];
    }

    draw();
    card.redraw = draw;
    return card;
  }

  // ---- reading replies aloud ----
  const speakers = new WeakMap(); // message -> its Listen button's painter
  // The reply, then the prepared changes, in the reply's language.
  const spokenText = (m) => {
    const n = m.proposals?.length || 0;
    if (!n) return m.text;
    const titles = m.proposals.map((p) => p.title).join('; ');
    return guessLang(m.text || '') === 'tr-TR'
      ? `${m.text}\n${n === 1 ? 'Hazırlanan değişiklik' : 'Hazırlanan değişiklikler'}: ${titles}. Onaylamak için aşağıya bakın.`
      : `${m.text}\n${n === 1 ? 'Prepared change' : 'Prepared changes'}: ${titles}. Approve below to go ahead.`;
  };
  const speakMessage = (m) => speak(spokenText(m), {
    id: m,
    onstart: () => { speakers.get(m)?.(true); puppet.set('talking'); },
    onend: () => { speakers.get(m)?.(false); if (puppet.state === 'talking') puppet.set('idle'); },
  });
  function listenButton(m) {
    const btn = h('button', { class: 'btn small ghost msg-listen', type: 'button' });
    const paint = (on) => {
      btn.setAttribute('aria-pressed', String(on));
      btn.replaceChildren(icon(on ? 'stop' : 'volume', 14), on ? 'Durdur' : 'Dinle', h('span', { class: 'sr-only' }, on ? ' okumayı' : ' (bu yanıtı)'));
    };
    paint(speakingId() === m);
    speakers.set(m, paint);
    btn.addEventListener('click', () => { if (speakingId() === m) stopSpeaking(); else speakMessage(m); });
    return h('div', { class: 'msg-tools' }, btn);
  }

  function bubble(m) {
    const el = h('div', { class: `msg ${m.role}${m.error ? ' error' : ''}` },
      h('span', { class: 'sr-only' }, m.role === 'user' ? 'Siz: ' : `${assistantName()}: `),
      h('div', { class: 'msg-body' }, m.role === 'assistant' && !m.error ? richText(m.text) : h('p', null, m.text)),
      m.proposals?.length ? h('div', { class: 'proposals' }, m.proposals.map((p) => proposalCard(p, m))) : null,
      m.role === 'assistant' && !m.error && canSpeak() ? listenButton(m) : null);
    if (m.error && m.retry) {
      el.append(h('button', {
        class: 'btn small', type: 'button',
        onclick: () => { chat.messages.splice(chat.messages.indexOf(m), 1); el.remove(); saveChat(chat); ask(m.retry, true); },
      }, icon('refresh', 14), 'Tekrar dene'));
    }
    return el;
  }

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const reveal = (el) => requestAnimationFrame(() => el.scrollIntoView({ block: 'end', behavior: reduceMotion ? 'auto' : 'smooth' }));
  function add(m) {
    chat.messages.push(m);
    saveChat(chat);
    const el = bubble(m);
    log.append(el);
    suggest.hidden = true;
    reveal(el);
  }
  function drawAll() {
    log.replaceChildren(intro, ...chat.messages.map(bubble));
    suggest.hidden = chat.messages.length > 0;
  }

  async function ask(text, isRetry = false, byVoice = false, repair = null) {
    text = String(text || '').trim();
    if (!text || busy) return;
    if (live) { if (live.ctrl && !live.ctrl.ended) { live.ctrl.text(text); add({ role: 'user', text }); } return; } // typed while talking: EvrAI reads it
    if (!isRetry) add({ role: 'user', text });
    stopSpeaking();
    busy = true;
    send.disabled = true;
    log.setAttribute('aria-busy', 'true');
    const thinking = h('div', { class: 'msg assistant thinking' },
      h('span', { class: 'dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
      h('span', { class: 'sr-only' }, 'EvrAI düşünüyor…'));
    log.append(thinking);
    reveal(thinking);
    puppet.set('thinking');
    puppet.say(byVoice ? 'Hmm, bir bakayım…' : 'Hmm, düşünüyorum…', 0);
    try {
      const home = await homeContext();
      const res = await fetch(`${base}/chat`, {
        method: 'POST', headers: authHeaders(),
        body: JSON.stringify({
          session: chat.session, message: text, home, lang: getLang(),
          ...(repair ? { repair: repair.repair } : {}),
          // Developer mode: EvrAI's chosen personality; for everyone: the name the household gave it.
          persona: personaForServer(),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        // Signed out or access switched off: refresh the account, which locks the tab if needed.
        if (j.code === 'signin' || j.code === 'no_access') refreshMember();
        throw new Error(j.error || `Evra bir hatayla yanıt verdi (${res.status}).`);
      }
      if (j.usage) showUsage(j.usage);
      if (alive) {
        // A repaired change remembers how many times it already failed.
        const reply = { role: 'assistant', text: j.reply, proposals: (j.proposals || []).map((p) => ({ ...p, status: 'pending', ...(repair ? { tries: repair.tries } : {}) })) };
        add(reply);
        puppet.say(reply.proposals.length ? 'Hazırladım; onayınızı bekliyorum.' : '', 3200);
        if (loadSettings().speakReplies || byVoice) speakMessage(reply); // asked by voice: answered by voice
        else puppet.set('talking', Math.min(4500, Math.max(1300, (reply.text || '').length * 28)));
      }
    } catch (e) {
      const message = e instanceof TypeError
        ? 'EvrAI\'ya ulaşılamıyor. İnternet bağlantınızı kontrol edip tekrar deneyin.'
        : e.message;
      if (alive) {
        add({ role: 'assistant', text: message, error: true, retry: text });
        puppet.set('sad', 2600);
        puppet.say('Hay aksi, olmadı…', 2600);
      }
    } finally {
      thinking.remove();
      log.removeAttribute('aria-busy');
      busy = false;
      send.disabled = false;
    }
  }

  // ---- listening ----
  let hearing = null;
  const paintMic = (on) => {
    mic.setAttribute('aria-pressed', String(on));
    mic.classList.toggle('listening', on);
    mic.title = on ? 'Dinliyorum… bitirmek için dokunun' : 'Sesle sorun';
    input.placeholder = on ? 'Dinliyorum…' : `${assistantName()} adlı asistana sorun…`;
    if (on) { puppet.set('listening'); puppet.say('Dinliyorum…', 0); } else if (puppet.state === 'listening') { puppet.set('idle'); puppet.say(''); }
  };
  mic?.addEventListener('click', async () => {
    if (hearing) { hearing.stop(); return; }
    if (busy) return;
    const before = input.value;
    pauseWake(); // "Hey EvrAI" steps aside while this mic listens
    hearing = listen({ onText: (t) => { input.value = t; grow(); } });
    paintMic(true);
    try {
      const text = await hearing.done;
      if (text && alive) { input.value = ''; grow(); ask(text, false, true); } else if (alive) input.value = before;
    } catch (err) {
      if (alive) { input.value = before; toast(err.message, 'error'); }
    } finally {
      hearing = null;
      resumeWake();
      if (alive) paintMic(false);
    }
  });
  cleanup.push(() => hearing?.cancel());
  // "Hey <name>" heard (js/wake.js): talk out loud when voice is on, else listen for one question.
  const onWake = () => {
    if (!takeWake() || hearing || busy || live) return;
    if (liveBtn && (isDev() || !canListen())) startTalking(); else mic?.click();
  };
  window.addEventListener('evrai-wake', onWake);
  cleanup.push(() => window.removeEventListener('evrai-wake', onWake));
  setTimeout(() => { if (alive) onWake(); }, 450); // woken on another screen

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value;
    if (!text.trim() || busy) return;
    input.value = '';
    grow();
    ask(text);
    input.focus();
  });
  // Enter sends, Shift+Enter starts a new line.
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });
  const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 160)}px`; };
  input.addEventListener('input', grow);
  // While the person types, the mascot watches the box.
  input.addEventListener('input', () => {
    if (busy) return;
    puppet.lookAt(...(section.classList.contains('has-peek') ? [-0.5, 1] : [-1, 0.55]));
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => puppet.lookAt(null), 1400);
  });

  newChat.addEventListener('click', () => {
    if (live) endLive(live.id);
    fetch(`${base}/reset`, { method: 'POST', headers: authHeaders(), body: JSON.stringify({ session: chat.session }) }).catch(() => {});
    stopSpeaking();
    chat.session = newSession();
    chat.messages = [];
    saveChat(chat);
    drawAll();
    input.focus();
    puppet.set('wave', 1600);
    puppet.say('Temiz bir sayfa açtık!', 2200);
  });

  // ---- talking out loud (developer mode) ----
  // live is { id, ctrl } while a voice conversation runs. What's said appears in the conversation
  // as it's spoken; changes EvrAI prepares come as cards, and the simple ones run at once.
  let live = null;
  let liveSeq = 0;
  // The Worker tells Gemini these run at once (webEVRA functions/api/assistant-live.js); keep both lists the same.
  const AUTO_RUN = new Set(['control', 'press', 'remote_key', 'scene']);
  const LIVE_WORDS = {
    connecting: 'Bağlanıyor…', listening: 'Dinliyorum, konuşabilirsiniz',
    speaking: 'EvrAI konuşuyor (sözünü kesebilirsiniz)', working: 'Yapıyorum…', ended: 'Sesli sohbet bitti',
  };
  const LIVE_MOOD = { connecting: 'thinking', listening: 'listening', speaking: 'talking', working: 'thinking' };
  const liveState = h('strong', { class: 'live-state' }, LIVE_WORDS.connecting);
  const liveCaption = h('p', { class: 'live-caption small', 'aria-hidden': 'true' });
  const livePersona = h('span', { class: 'live-persona muted small' });
  const liveOrb = h('span', { class: 'live-orb', 'aria-hidden': 'true' }, icon('waves', 22));
  const liveMute = h('button', { class: 'btn ghost small', type: 'button', 'aria-pressed': 'false' });
  const liveEnd = h('button', { class: 'btn small danger', type: 'button' }, icon('stop', 14), 'Bitir');
  const livePanel = h('div', { class: 'live-panel', role: 'group', 'aria-label': 'EvrAI ile sesli sohbet', hidden: true },
    liveOrb,
    h('div', { class: 'live-text' }, h('span', { role: 'status' }, liveState), liveCaption, livePersona),
    h('div', { class: 'live-actions' }, liveMute, liveEnd),
    h('p', { class: 'live-note muted small' }, 'Sesiniz Evra üzerinden Google Gemini\'ye canlı iletilir, kaydedilmez. Işık, düğme ve sahne gibi basit değişiklikler hemen yapılır; diğerleri onayınızı bekler.'));
  const paintMute = (on) => {
    liveMute.setAttribute('aria-pressed', String(on));
    liveMute.replaceChildren(icon(on ? 'mute' : 'mic', 14), on ? 'Mikrofonu aç' : 'Sessize al');
  };
  paintMute(false);
  let levelFrame = 0, levelNow = 0;
  const paintLevel = () => { levelFrame = 0; liveOrb.style.setProperty('--level', levelNow.toFixed(3)); };
  cleanup.push(() => cancelAnimationFrame(levelFrame));

  // The turn being spoken: the person's words and EvrAI's, each a message that grows.
  let turn = { user: null, bot: null };
  function liveBubble(role, before = null) {
    const m = role === 'user' ? { role, text: '', voice: true } : { role, text: '', voice: true, proposals: [] };
    const p = h('p');
    const props = h('div', { class: 'proposals' });
    const el = h('div', { class: `msg ${role} voice` },
      h('span', { class: 'sr-only' }, role === 'user' ? 'Siz (sesli): ' : `${assistantName()} (sesli): `),
      h('div', { class: 'msg-body' }, p), role === 'assistant' ? props : null);
    // The person's words go before EvrAI's, also when their transcript comes in a moment later.
    const at = before ? chat.messages.indexOf(before.m) : -1;
    if (at >= 0) { chat.messages.splice(at, 0, m); before.el.before(el); } else { chat.messages.push(m); log.append(el); }
    suggest.hidden = true;
    reveal(el);
    return { m, el, p, props };
  }
  const growText = (t, piece) => { t.m.text += piece; t.p.textContent = t.m.text.trim(); };
  function endTurn() {
    for (const t of [turn.user, turn.bot]) {
      if (!t || t.m.text.trim() || t.m.proposals?.length) continue;
      const i = chat.messages.indexOf(t.m);
      if (i >= 0) chat.messages.splice(i, 1);
      t.el.remove();
    }
    if (turn.user || turn.bot) saveChat(chat);
    turn = { user: null, bot: null };
  }

  function onLive(id, name, data) {
    if (live?.id !== id) return;
    switch (name) {
      case 'status':
        liveState.textContent = LIVE_WORDS[data] || '';
        livePanel.dataset.state = data;
        if (LIVE_MOOD[data]) puppet.set(LIVE_MOOD[data]);
        break;
      case 'ready':
        showUsage({ used: data.used, limit: data.limit, unit: 'dk sesli' });
        puppet.say('Sizi dinliyorum!', 2000);
        break;
      case 'usage': showUsage({ ...data, unit: 'dk sesli' }); break;
      case 'level':
        levelNow = data;
        if (!levelFrame) levelFrame = requestAnimationFrame(paintLevel);
        break;
      case 'heard':
        if (!turn.user) turn.user = liveBubble('user', turn.bot);
        growText(turn.user, data);
        liveCaption.textContent = turn.user.m.text.trim().slice(-160);
        break;
      case 'said':
        if (!turn.bot) turn.bot = liveBubble('assistant');
        growText(turn.bot, data);
        liveCaption.textContent = turn.bot.m.text.trim().slice(-160);
        break;
      case 'interrupted':
      case 'turn':
        endTurn();
        break;
      case 'ended':
        endLive(id, data.error, data.reason);
        break;
      default:
    }
  }

  // A change EvrAI prepared while talking: simple ones run now, the rest wait for Approve.
  async function liveChange(id, p) {
    if (live?.id !== id) return { status: 'failed', detail: 'Sohbet bitti.' };
    if (!turn.bot) turn.bot = liveBubble('assistant');
    const prop = { ...p, live: id, status: 'pending' };
    turn.bot.m.proposals.push(prop);
    const card = proposalCard(prop, turn.bot.m);
    turn.bot.props.append(card);
    reveal(card);
    if (!AUTO_RUN.has(prop.action?.type) || prop.danger) { saveChat(chat); return { status: 'card' }; }
    prop.status = 'running';
    prop.result = 'Yapılıyor…';
    card.redraw();
    const r = await runProposal(prop);
    prop.status = r.ok ? 'done' : 'failed';
    prop.result = r.detail;
    if (!r.ok) prop.tries = 1;
    card.redraw();
    saveChat(chat);
    puppet.set(r.ok ? 'happy' : 'sad', 1200);
    return { status: r.ok ? 'done' : 'failed', detail: r.detail };
  }

  // States that change while talking go to EvrAI, so it knows the light it just switched is on.
  let unwatch = [];
  function watchStates(id) {
    const pending = new Map();
    let timer = 0, armed = false;
    const flush = () => { timer = 0; if (live?.id === id) live.ctrl?.states([...pending.values()]); pending.clear(); };
    unwatch = [...store.states.keys()].filter(shared).map((eid) => store.watch(eid, (st) => {
      if (!armed || !st) return; // watch() also calls at once; only changes count
      pending.set(eid, sharedState(st));
      if (!timer) timer = setTimeout(flush, 600);
    }));
    armed = true;
    unwatch.push(() => clearTimeout(timer));
  }
  const stopWatching = () => unwatch.splice(0).forEach((fn) => fn());

  // While talking the message box stays: what's typed there goes into the conversation.
  function showLive(on) {
    livePanel.hidden = !on;
    note.hidden = on; // the voice panel has its own note
    section.classList.toggle('live-on', on);
    if (mic) mic.hidden = on;
    input.placeholder = on ? 'Yazabilirsiniz; sesli sohbet sürüyor…' : `${assistantName()} adlı asistana sorun…`;
    if (liveBtn) {
      liveBtn.setAttribute('aria-pressed', String(on));
      liveBtn.replaceChildren(icon(on ? 'stop' : 'waves', 14), on ? 'Konuşmayı bitir' : 'Canlı konuş');
    }
    if (on) { liveCaption.textContent = ''; paintMute(false); livePanel.dataset.state = 'connecting'; liveState.textContent = LIVE_WORDS.connecting; }
  }

  async function startTalking() {
    if (live || busy) return;
    const id = ++liveSeq;
    live = { id, ctrl: null };
    stopSpeaking();
    hearing?.cancel();
    pauseWake(); // "Hey EvrAI" steps aside while EvrAI listens
    showLive(true);
    const pr = activePersona();
    livePersona.textContent = `Kişilik: ${pr.name}`;
    let home;
    try { home = await homeContext(); } catch (e) { endLive(id, e.message, 'error'); return; }
    if (!alive || live?.id !== id) return;
    const ctrl = await startLive({
      base, token: accountToken(), home, persona: personaForServer(pr), lang: getLang(),
      onChange: (p) => liveChange(id, p), on: (n, d) => onLive(id, n, d),
    });
    if (!ctrl) return; // it already ended, and said why
    if (!alive || live?.id !== id) { ctrl.stop(); return; }
    live.ctrl = ctrl;
    watchStates(id);
  }

  function endLive(id, error = '', reason = '') {
    if (live?.id !== id) return;
    const ctrl = live.ctrl;
    live = null;
    ctrl?.stop();
    stopWatching();
    endTurn();
    showLive(false);
    resumeWake();
    if (!alive) return;
    puppet.set('idle');
    puppet.say(error ? '' : 'Görüşmek üzere!', 1800);
    if (error) toast(error, ['idle', 'time'].includes(reason) ? 'info' : 'error');
  }

  liveBtn?.addEventListener('click', () => { if (live) { if (live.ctrl) live.ctrl.stop(); else endLive(live.id); } else startTalking(); });
  liveEnd.addEventListener('click', () => { if (live?.ctrl) live.ctrl.stop(); else if (live) endLive(live.id); });
  liveMute.addEventListener('click', () => { if (!live?.ctrl) return; live.ctrl.mute(!live.ctrl.muted); paintMute(live.ctrl.muted); });
  cleanup.push(() => { if (live) { live.ctrl?.stop(); live = null; stopWatching(); resumeWake(); } });
  // Developer mode switched off while talking: the conversation ends.
  const onPrefs = () => { if (!isDev() && canListen() && live) endLive(live.id); };
  window.addEventListener('evra-prefs', onPrefs);
  cleanup.push(() => window.removeEventListener('evra-prefs', onPrefs));

  // ---- personality (everyone) and habit suggestions (developer mode) ----
  personaBtn.addEventListener('click', () => openPersonas({ onChange: paintPersona }));
  cleanup.push(onPersonas(() => paintPersona()));
  loadPersonas().then(() => { if (alive) paintPersona(); }).catch(() => {});
  infoBtn.addEventListener('click', () => openHabits({ onCount: paintHabits }));
  let counted = false;
  const countLater = (ms) => {
    if (counted || !isDev()) return;
    counted = true;
    const t = setTimeout(() => countHabits().then((n) => { if (alive) paintHabits(n); }).catch(() => {}), ms);
    cleanup.push(() => clearTimeout(t));
  };
  countLater(1500);
  // Developer mode switched on with the tab open: count then.
  const onDevOn = () => countLater(300);
  window.addEventListener('evra-prefs', onDevOn);
  cleanup.push(() => window.removeEventListener('evra-prefs', onDevOn));

  // Connects only now, when the assistant's tab is open (and only for members with the assistant).
  const where = () => (store.backend?.mode === 'live' ? 'Evinizden yanıtlar' : 'Örnek evden yanıtlar');
  const ready = (usage) => [h('span', { class: 'status-dot connected' }), `Hazır · ${where()}`,
    usage && usage.limit ? h('span', { class: 'chat-usage muted' }, `· bu ay ${usage.used}/${usage.limit} ${usage.unit || 'soru'}`) : null].filter(Boolean);
  function showUsage(usage) { if (alive) status.replaceChildren(...ready(usage)); }
  async function checkHealth() {
    try {
      const res = await fetch(`${base}/health`, { headers: authHeaders(), signal: AbortSignal.timeout(6000) });
      const j = await res.json();
      if (!alive) return;
      if (j.access === false) { refreshMember(); return; } // the plan changed: the tab locks itself
      if (j.key) showUsage(j.access ? { used: j.used, limit: j.limit } : null);
      else status.replaceChildren(h('span', { class: 'status-dot error' }), 'Asistan henüz kurulmadı');
    } catch {
      if (!alive) return;
      status.replaceChildren(h('span', { class: 'status-dot error' }), 'Evra\'ya ulaşılamıyor. İnternet bağlantınızı kontrol edin.');
    }
  }

  const section = h('section', { class: 'chat', 'aria-label': 'EvrAI' }, head, log, suggest, h('div', { class: 'chat-dock' }, puppet.el, livePanel, form, note));
  root.append(section);
  // Whole body when there's room beside the conversation, else peeking over the message box.
  const fit = () => {
    const peek = window.innerWidth - section.getBoundingClientRect().right < 236;
    puppet.mode(peek ? 'peek' : 'stand');
    section.classList.toggle('has-peek', peek);
  };
  window.addEventListener('resize', fit);
  cleanup.push(() => window.removeEventListener('resize', fit));
  fit();
  requestAnimationFrame(fit);
  setTimeout(() => {
    if (!alive || busy) return;
    puppet.set('wave', 2000);
    puppet.say(chat.messages.length ? 'Tekrar hoş geldiniz!' : 'Merhaba! Ben EvrAI. Ne yapalım?', 3200);
  }, 450);
  drawAll();
  checkHealth();
  if (chat.messages.length) reveal(log.lastElementChild);
  if (prefill) {
    input.value = prefill.slice(0, 1500);
    grow();
    requestAnimationFrame(() => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); });
  }
}
