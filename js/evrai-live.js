// EvrAI's live voice conversation (developer mode for now): talk to EvrAI out loud, interrupt
// it, and have it act on the home while it talks.
//
// The microphone streams to the Evra website (webEVRA functions/api/assistant-live.js, a
// WebSocket next to the chat's /api/assistant), which holds the Gemini key and relays to
// Gemini's Live API. EvrAI's voice comes back as audio and is played here. Like the chat, the
// app sends the filtered home (homeContext() in views/chat.js: no locks, cameras, alarms or
// people) and the member's Evra sign-in, never the Home Assistant sign-in.
// Changes EvrAI prepares come here: the caller's onChange() runs the simple ones at once and
// shows the rest as approval cards, and says what happened.
//
// startLive() returns { stop, mute, text, outcome, states, muted }. Events go to on(name, data):
//   status   'connecting' | 'listening' | 'speaking' | 'working' | 'ended'
//   ready    { voice, model, max_seconds, used, limit }
//   level    0..1, the microphone's loudness (about ten times a second)
//   heard    a piece of what the person said (pieces add up until 'turn')
//   said     a piece of what EvrAI said
//   turn     EvrAI finished its turn
//   interrupted   the person spoke over EvrAI (its voice stops at once)
//   cancel   { call }  EvrAI dropped a change it had asked for
//   usage    { used, limit }
//   ended    { reason, error }

const PIECE = 256 * 1024;       // characters of home JSON per message (the website takes under 1 MiB a message)
const IDLE_END = 90_000;        // ms of silence on both sides before the conversation ends by itself
const SPEECH_LEVEL = 0.08;      // microphone level that counts as someone speaking

export const canTalkLive = () => Boolean(window.WebSocket && window.AudioWorkletNode && navigator.mediaDevices?.getUserMedia);

/** The voice address next to the chat's: https://…/api/assistant → wss://…/api/assistant/live. */
export function liveUrl(base) {
  const u = new URL(`${String(base).replace(/\/+$/, '')}/live`);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  return u.href;
}

function pcmFrom(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Int16Array(bytes.buffer, 0, bytes.length >> 1);
}

const ENDED = {
  stopped: '', idle: 'Bir süredir konuşulmadığı için sesli sohbet kapandı.',
  time: 'Sesli sohbet en fazla 5 dakika sürer. Devam etmek için yeniden başlatın.',
  limit: 'Bu ayki sesli sohbet dakikaları doldu. Yazarak sormaya devam edebilirsiniz; ayın ilk günü yenilenir.',
  gemini: 'EvrAI\'nın sesi kesildi. Yeniden başlatmayı deneyin.',
  closed: 'Bağlantı kapandı.',
};

export async function startLive({ base, token, home, persona, lang, onChange, on = () => {} }) {
  let ws = null, ctx = null, stream = null, mic = null;
  let ready = false, ended = false, muted = false;
  let playAt = 0;
  const playing = new Set();
  let lastActivity = Date.now();
  let idleTimer = 0;
  let speakingState = false;

  const emit = (name, data) => { try { on(name, data); } catch (e) { console.warn('[evrai-live]', e); } };
  const send = (msg) => { if (ws?.readyState === 1) ws.send(typeof msg === 'string' || msg instanceof ArrayBuffer ? msg : JSON.stringify(msg)); };

  function finish(reason, error = null) {
    if (ended) return;
    ended = true;
    clearInterval(idleTimer);
    hush();
    try { mic?.port.close(); mic?.disconnect(); } catch { /* gone */ }
    stream?.getTracks().forEach((t) => t.stop());
    if (ws && ws.readyState <= 1) { try { send({ type: 'stop' }); ws.close(1000); } catch { /* gone */ } }
    ctx?.close().catch(() => {});
    emit('status', 'ended');
    emit('ended', { reason, error: error ?? ENDED[reason] ?? 'Sesli sohbet kapandı.' });
  }

  // ---- EvrAI's voice ----
  function hush() {
    for (const s of playing) { try { s.stop(); } catch { /* already stopped */ } }
    playing.clear();
    playAt = 0;
  }
  function play(b64, mime) {
    if (!ctx || ended) return;
    const pcm = pcmFrom(b64);
    if (!pcm.length) return;
    const rate = Number(/rate=(\d+)/.exec(mime || '')?.[1]) || 24000;
    const buf = ctx.createBuffer(1, pcm.length, rate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const at = Math.max(ctx.currentTime + 0.04, playAt);
    src.start(at);
    playAt = at + buf.duration;
    playing.add(src);
    src.onended = () => {
      playing.delete(src);
      if (!playing.size && !ended) { speakingState = false; emit('status', 'listening'); }
    };
    if (!speakingState) { speakingState = true; emit('status', 'speaking'); }
    lastActivity = Date.now();
  }

  // ---- messages from the website ----
  function onServerContent(sc) {
    if (sc.interrupted) { hush(); speakingState = false; emit('interrupted'); emit('status', 'listening'); }
    for (const part of sc.modelTurn?.parts || []) {
      if (part.inlineData?.data && /^audio\//.test(part.inlineData.mimeType || 'audio/pcm')) play(part.inlineData.data, part.inlineData.mimeType);
    }
    if (sc.inputTranscription?.text) { emit('heard', sc.inputTranscription.text); lastActivity = Date.now(); }
    if (sc.outputTranscription?.text) emit('said', sc.outputTranscription.text);
    if (sc.turnComplete) emit('turn');
  }

  async function onChangeMessage(msg) {
    emit('status', 'working');
    let r;
    try { r = await onChange(msg.proposal); } catch (e) { r = { status: 'failed', detail: e.message || String(e) }; }
    send({ type: 'result', call: msg.call, status: r?.status || 'card', detail: r?.detail || '' });
    if (!ended) emit('status', playing.size ? 'speaking' : 'listening');
  }

  function onMessage(e) {
    if (typeof e.data !== 'string') return;
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.serverContent) { onServerContent(msg.serverContent); return; }
    switch (msg.type) {
      case 'ready':
        ready = true;
        emit('ready', msg);
        emit('status', 'listening');
        break;
      case 'change': onChangeMessage(msg); break;
      case 'cancel': emit('cancel', { call: msg.call }); break;
      case 'usage': emit('usage', { used: msg.used, limit: msg.limit }); break;
      case 'end': finish(msg.reason, msg.error); break;
      default:
    }
  }

  // ---- start: microphone first (the browser asks for permission), then the connection ----
  emit('status', 'connecting');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  } catch (e) {
    const denied = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
    finish('mic', denied ? 'Mikrofon izni verilmedi. Tarayıcının adres çubuğundaki izinlerden açabilirsiniz.' : 'Mikrofon açılamadı.');
    return null;
  }
  ctx = new AudioContext();
  try {
    await ctx.audioWorklet.addModule(new URL('./live-mic-worklet.js', import.meta.url));
  } catch {
    finish('mic', 'Bu tarayıcı sesli sohbeti desteklemiyor.');
    return null;
  }
  mic = new AudioWorkletNode(ctx, 'evra-mic', { processorOptions: { rate: 16000 } });
  const silent = ctx.createGain();
  silent.gain.value = 0; // the microphone node must be pulled by the graph, but isn't heard
  ctx.createMediaStreamSource(stream).connect(mic).connect(silent).connect(ctx.destination);
  mic.port.onmessage = (e) => {
    const { pcm, level } = e.data;
    if (ended) return;
    emit('level', muted ? 0 : level);
    if (level > SPEECH_LEVEL && !muted) lastActivity = Date.now();
    if (ready && !muted) send(pcm);
  };
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});

  try {
    ws = new WebSocket(liveUrl(base));
  } catch {
    finish('error', 'EvrAI\'ya bağlanılamadı.');
    return null;
  }
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => {
    const text = JSON.stringify(home);
    const n = Math.max(1, Math.ceil(text.length / PIECE));
    for (let i = 0; i < n; i++) send({ type: 'home', i, n, data: text.slice(i * PIECE, (i + 1) * PIECE) });
    send({ type: 'start', token, persona, lang });
  };
  ws.onmessage = onMessage;
  ws.onerror = () => {};
  ws.onclose = (e) => { if (!ended) finish(ready ? 'closed' : 'error', ready ? null : `EvrAI'ya bağlanılamadı${e.code && e.code !== 1006 ? ` (${e.code})` : ''}. İnternet bağlantınızı kontrol edin.`); };

  idleTimer = setInterval(() => {
    if (ready && !playing.size && Date.now() - lastActivity > IDLE_END) finish('idle');
  }, 5000);

  return {
    stop: () => finish('stopped'),
    get muted() { return muted; },
    mute(on) {
      muted = Boolean(on);
      if (muted && ready) send({ type: 'pause' }); // ends Gemini's current audio, so it answers what it heard
    },
    text(t) { const s = String(t || '').trim(); if (s && ready) { send({ type: 'text', text: s.slice(0, 1500) }); lastActivity = Date.now(); } },
    outcome(proposal, status, detail) { send({ type: 'outcome', proposal, status, detail: String(detail || '').slice(0, 300) }); },
    states(list) { if (ready && list.length) send({ type: 'states', states: list }); },
    get ended() { return ended; },
  };
}
