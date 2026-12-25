// "Hey EvrAI": hands-free asking, mainly for the wall panel. When it's on (Settings,
// per device), the app listens in the background with the browser's speech recognition;
// on "Hey EvrAI" (or "Hey Evra") it opens the EvrAI tab and starts listening for the
// question, which goes as if the mic button was pressed.
//
// Honest limits: browsers have no on-device wake word, so while this is on the speech
// service of the browser (Google in Chrome and Edge) hears the room continuously; it's
// off by default, explained where it's switched on, and stops while the app is hidden.
// Needs a secure page (https), a browser with speech recognition, the mic permission,
// and a home with EvrAI.
//
// Wall panels (Fully Kiosk's Android WebView) have no speech recognition. There the panel's mic
// streams to Home Assistant instead, whose wake word engine (openWakeWord add-on on the Pi)
// listens: the sound stays in the home. Home Assistant's own wake word applies there (chosen in
// its voice assistant, e.g. "Hey Jarvis"); on it, the chat opens and starts the live conversation.
// Only sound above a quiet level is sent (with a second before it), so a silent room sends nothing.

import { loadSettings } from './util.js';
import { canListen } from './speech.js';
import { canUseAssistant } from './account.js';
import { assistantName } from './personas.js';
import { store } from './store.js';
import { toast } from './util.js';

const Recognition = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition || null) : null;
const WAKE = /\bhey\s*,?\s*(evr\s*a\s*i|evrai|evra|ev\s*ra|ebra|evre|evray|evrey|everay)\b/i;
const fold = (s) => s.toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
const HEY = /^(hey|hay|hei|hej|ey|ay|he)$/;
/** Edit distance, so "Hey Carvis" still wakes "Jarvis" (Turkish recognition spells foreign names its way). */
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
/** "Hey EvrAI" always; "Hey <name>" too when the household named EvrAI (Settings → EvrAI). */
export function woken(text, name = assistantName()) {
  if (WAKE.test(text)) return true;
  const want = fold(name).replace(/[^a-z0-9]+/g, '');
  if (want.length < 3 || want === 'evrai') return false;
  const words = fold(text).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  const span = fold(name).split(/\s+/).filter(Boolean).length;
  const close = (s) => distance(s, want) <= (want.length >= 6 ? 2 : want.length >= 4 ? 1 : 0);
  return words.some((w, i) => (HEY.test(w) && close(words.slice(i + 1, i + 1 + span).join('')))
    || (w.startsWith('hey') && w.length > 3 && close(w.slice(3))));
}

let rec = null;
let paused = false;   // the chat's own mic is listening
let wanted = false;
let restartTimer = null;
let failures = 0;

const shouldRun = () => wanted && !paused && document.visibilityState === 'visible' && (canListen() || homeWake()) && canUseAssistant();

function stop() {
  clearTimeout(restartTimer);
  const r = rec;
  rec = null;
  if (r) { r.onend = null; try { r.abort(); } catch { /* already stopped */ } }
  homeRun?.stop();
  homeRun = null;
}

// ---- through Home Assistant (wall panels) ----
const browserWake = () => Boolean(Recognition) && canListen();
const micApi = () => typeof window !== 'undefined' && Boolean(window.isSecureContext && window.AudioWorkletNode && navigator.mediaDevices?.getUserMedia);
const homeWake = () => !browserWake() && micApi() && store.backend?.mode === 'live' && typeof store.backend.wakeWordRun === 'function';
const QUIET = 0.02;   // microphone level below which nothing is sent
let homeRun = null;
let homeProblem = '';
/** Why the wake word can't listen through Home Assistant right now ('' when it can), for Settings. */
export const wakeProblem = () => homeProblem;

const SETUP = 'Home Assistant\'ta uyandırma kelimesi kurulu değil: openWakeWord eklentisini kurun ve sesli asistanda bir uyandırma kelimesi seçin (KURULUM 8.9).';
function problem(r) {
  const c = r.code || '';
  if (/wake-engine-missing|wake-provider-missing|pipeline-not-found|wake_word/.test(c) || /wake/i.test(r.error || '')) return SETUP;
  return `Uyandırma kelimesi dinlenemiyor: ${r.error}`;
}

async function startHome() {
  if (homeRun || !shouldRun()) return;
  const run = { stopped: false, pipe: null, stop() {} };
  homeRun = run;
  let ctx = null, stream = null, node = null;
  run.stop = () => {
    run.stopped = true;
    run.pipe?.end();
    node?.disconnect();
    stream?.getTracks().forEach((t) => t.stop());
    ctx?.close().catch(() => {});
  };
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    if (run.stopped) { run.stop(); return; }
    ctx = new AudioContext();
    await ctx.audioWorklet.addModule(new URL('./live-mic-worklet.js', import.meta.url));
    if (run.stopped) { run.stop(); return; }
    node = new AudioWorkletNode(ctx, 'evra-mic', { processorOptions: { rate: 16000 } });
    ctx.createMediaStreamSource(stream).connect(node);
  } catch (e) {
    run.stop();
    if (homeRun === run) homeRun = null;
    homeProblem = e?.name === 'NotAllowedError' ? 'Mikrofon izni yok: Fully Kiosk\'ta mikrofonu açın (KURULUM 8.5).' : `Mikrofon açılamadı: ${e?.message || e}`;
    if (e?.name === 'NotAllowedError') wanted = false;
    return;
  }
  // A second of sound kept back, sent when someone starts talking; then everything until 2 s of quiet.
  const before = [];
  let quietFor = Infinity;
  node.port.onmessage = (e) => {
    const { pcm, level } = e.data;
    quietFor = level >= QUIET ? 0 : quietFor + 1;
    if (quietFor <= 20 && run.pipe) {
      for (const c of before.splice(0)) run.pipe.send(c);
      run.pipe.send(pcm);
    } else {
      before.push(pcm);
      if (before.length > 10) before.shift();
    }
  };
  let fails = 0;
  while (!run.stopped) {
    run.pipe = store.backend.wakeWordRun();
    const r = await run.pipe.result;
    run.pipe.end();
    run.pipe = null;
    if (run.stopped) break;
    if (r.woken) { homeProblem = ''; heard(); return; }
    if (r.error && r.code !== 'wake-word-timeout') {
      const why = problem(r);
      if (why !== homeProblem && fails === 0) toast(why, 'error');
      homeProblem = why;
      fails++;
      await new Promise((res) => setTimeout(res, Math.min(120000, 3000 * 2 ** Math.min(fails, 6))));
    } else {
      homeProblem = '';
      fails = 0;
      await new Promise((res) => setTimeout(res, 300)); // a run that ends at once must not spin
    }
  }
}

function start() {
  if (rec || homeRun || !shouldRun()) return;
  if (!browserWake()) { if (homeWake()) startHome(); return; }
  const r = new Recognition();
  r.lang = 'tr-TR';
  r.continuous = true;
  r.interimResults = true;
  r.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (woken(e.results[i][0]?.transcript || '')) { heard(); return; }
    }
  };
  r.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { wanted = false; }
    failures++;
  };
  // Browsers end continuous recognition now and then: start again, slower after errors.
  r.onend = () => {
    rec = null;
    if (shouldRun()) restartTimer = setTimeout(start, Math.min(30000, 400 * 2 ** Math.min(failures, 6)));
  };
  try { r.start(); rec = r; failures = Math.max(0, failures - 1); } catch { restartTimer = setTimeout(start, 3000); }
}

let wokenAt = 0;
/** True once per wake, for 8 s: the chat screen may still be loading when the word is heard. */
export function takeWake() { const ok = Date.now() - wokenAt < 8000; wokenAt = 0; return ok; }

function heard() {
  stop();
  wokenAt = Date.now();
  if (location.hash !== '#/chat') location.hash = '#/chat';
  // The chat screen starts talking (views/chat.js listens for this, or calls takeWake when it opens).
  setTimeout(() => window.dispatchEvent(new CustomEvent('evrai-wake')), 450);
  // If the chat didn't take it (busy, closed), listen again.
  setTimeout(() => { if (!paused) start(); }, 10000);
}

/** While the chat's own mic listens, the wake word steps aside (two can't listen at once). */
export function pauseWake() { paused = true; stop(); }
export function resumeWake() { paused = false; setTimeout(start, 600); }

/** Starts or stops by the setting; call on startup and when the setting or account changes. */
export function syncWake() {
  wanted = (browserWake() || micApi()) && loadSettings().wakeWord === true;
  if (shouldRun()) start(); else stop();
}

export const wakeAvailable = () => browserWake() || micApi();
/** 'browser' (its speech service listens) or 'home' (Home Assistant's wake word engine does). */
export const wakeMode = () => (browserWake() ? 'browser' : 'home');

if (typeof document !== 'undefined') document.addEventListener('visibilitychange', syncWake);
// Through Home Assistant it can only start once the app is connected to it.
store.onStatus?.((s) => { if (s.state === 'connected') syncWake(); });
