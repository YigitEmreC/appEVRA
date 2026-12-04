// EvrAI's personalities (developer mode for now): how EvrAI talks, in the chat and out loud.
// A few ready ones from Evra, and ones the person writes themselves. Kept with the person's
// app data (appdata 'personas': { active, custom: [{ id, name, desc, style, voice }] }), so
// they follow them to every screen.
//
// A personality only changes the tone: the website adds its `style` after EvrAI's own rules,
// which always win (webEVRA lib/assistant/gemini.js personaSection). `voice` picks the
// voice of the live conversation (one of Gemini's ready voices).

import { cachedData, loadData, saveData, onData } from './appdata.js';

const KEY = 'personas';
const MAX_CUSTOM = 12;

// Gemini's ready voices, as people would describe them.
export const VOICES = [
  { id: 'Kore', label: 'Kore · kadın, net ve sakin' },
  { id: 'Aoede', label: 'Aoede · kadın, ferah' },
  { id: 'Leda', label: 'Leda · kadın, genç' },
  { id: 'Zephyr', label: 'Zephyr · kadın, parlak' },
  { id: 'Puck', label: 'Puck · erkek, neşeli' },
  { id: 'Charon', label: 'Charon · erkek, bilgili' },
  { id: 'Orus', label: 'Orus · erkek, kararlı' },
  { id: 'Fenrir', label: 'Fenrir · erkek, heyecanlı' },
];
const VOICE_IDS = new Set(VOICES.map((v) => v.id));

// The styles are written for the model (in English, like EvrAI's rules); EvrAI still speaks Turkish.
export const PRESETS = [
  { id: 'evrai', name: 'EvrAI', desc: 'Sıcak, samimi ve yardımsever. Varsayılan kişilik.', style: '', voice: 'Kore', icon: 'evra' },
  {
    id: 'kahya', name: 'Kâhya', desc: 'Kibar, ölçülü ve biraz resmi; size "efendim" diye hitap eder.', voice: 'Charon', icon: 'bell',
    style: 'A polite, composed, slightly formal house butler. Address the person as "efendim". Calm and discreet, never chatty; a touch of dry wit is welcome.',
  },
  {
    id: 'neseli', name: 'Neşeli', desc: 'Enerjik ve esprili; arada küçük şakalar yapar.', voice: 'Puck', icon: 'party',
    style: 'Cheerful, energetic and playful. Make a light, friendly joke now and then and keep an upbeat tone, but stay brief and helpful.',
  },
  {
    id: 'sakin', name: 'Sakin', desc: 'Yumuşak, yavaş ve huzurlu; akşamlar için ideal.', voice: 'Aoede', icon: 'moon',
    style: 'Calm, soft-spoken and soothing, like a quiet evening. Few words, gentle phrasing, never excited or loud.',
  },
  {
    id: 'net', name: 'Kısa ve net', desc: 'Yalnızca gerekeni söyler; laf kalabalığı yok.', voice: 'Orus', icon: 'bolt',
    style: 'Minimal and to the point. Use as few words as possible, often just a confirmation such as "Tamam, açtım." No small talk.',
  },
];

const clip = (x, n) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

function clean(data) {
  const custom = (Array.isArray(data?.custom) ? data.custom : []).filter((p) => p && typeof p.id === 'string' && p.id.startsWith('custom-'))
    .slice(0, MAX_CUSTOM)
    .map((p) => ({ id: p.id, name: clip(p.name, 40) || 'Kişiliğim', desc: clip(p.desc, 120), style: String(p.style ?? '').trim().slice(0, 800), voice: VOICE_IDS.has(p.voice) ? p.voice : 'Kore' }));
  const active = typeof data?.active === 'string' ? data.active : 'evrai';
  return { active, custom, name: cleanName(data?.name) };
}

// The household's own name for EvrAI (Settings → EvrAI): letters, digits and spaces, up to 20.
const cleanName = (x) => clip(x, 20).replace(/[^\p{L}\p{N} .'-]/gu, '').trim();
/** What EvrAI is called in this home ("EvrAI" unless the household named it). */
export const assistantName = (data = personaData()) => data.name || 'EvrAI';
export async function setAssistantName(name) {
  await saveData(KEY, { ...personaData(), name: cleanName(name) });
}

export const personaData = () => clean(cachedData(KEY));
export const loadPersonas = async () => clean(await loadData(KEY));
export const onPersonas = (fn) => onData(KEY, (v) => fn(clean(v)));
export const allPersonas = (data = personaData()) => [...PRESETS, ...data.custom.map((p) => ({ ...p, icon: 'face', custom: true }))];

/** The chosen personality (EvrAI's own when the chosen one was deleted). */
export function activePersona(data = personaData()) {
  return allPersonas(data).find((p) => p.id === data.active) || PRESETS[0];
}

/** What the website gets: the tone and the voice, nothing else. */
export function personaForServer(p = activePersona()) {
  return { name: p.name, style: p.style || '', voice: p.voice, call: assistantName() };
}

export async function choosePersona(id) {
  const data = personaData();
  await saveData(KEY, { ...data, active: id });
}

/** Adds or changes one of the person's own; returns it. */
export async function savePersona({ id, name, desc, style, voice }) {
  const data = personaData();
  const p = { id: id || `custom-${Date.now().toString(36)}`, name: clip(name, 40), desc: clip(desc, 120), style: String(style || '').trim().slice(0, 800), voice: VOICE_IDS.has(voice) ? voice : 'Kore' };
  if (!p.name) throw new Error('Kişiliğe bir ad verin.');
  if (!p.style) throw new Error('EvrAI\'nın nasıl konuşacağını birkaç cümleyle yazın.');
  const i = data.custom.findIndex((x) => x.id === p.id);
  if (i < 0 && data.custom.length >= MAX_CUSTOM) throw new Error(`En fazla ${MAX_CUSTOM} kişilik oluşturabilirsiniz.`);
  const custom = i < 0 ? [...data.custom, p] : data.custom.map((x) => (x.id === p.id ? p : x));
  await saveData(KEY, { ...data, custom });
  return p;
}

export async function deletePersona(id) {
  const data = personaData();
  await saveData(KEY, { ...data, active: data.active === id ? 'evrai' : data.active, custom: data.custom.filter((p) => p.id !== id) });
}
