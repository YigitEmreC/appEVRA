// EvrAI's evening summary (Premium): every evening EvrAI writes the home's day in its own words
// and it goes to the household's phones like the other smart alerts.
//
// The switch is a Home Assistant automation (Bildirimler → Akıllı uyarılar → "EvrAI akşam özeti",
// js/home-care.js) that only fires an event at 21:30, so it's shared by every screen of the home.
// When it has fired today, an open Evra screen (usually the wall panel) sends the home's states and
// a few counts of the day (doors opened, lowest/highest temperatures) to the Evra server, which asks
// Gemini and hands back the text once per home per day (webEVRA functions/api/assistant.js /summary).
// The person who switches it on agrees to this in the app (same consent as EvrAI's chat).
// If no Evra screen is open that evening, no summary is sent.

import { store } from './store.js';
import { loadSettings } from './util.js';
import { accountToken, canUseAssistant } from './account.js';
import { notifyNow } from './notify-links.js';
import { getLang } from './i18n.js';

export const SUMMARY_ID = 'evra_alert_ai_summary';
const DONE = 'evra.aiSummaryDay';
const LATE = 3 * 3600 * 1000; // a screen that opens up to 3 hours after 21:30 still sends it
const OPENINGS = ['door', 'window', 'opening', 'garage_door'];
const localDay = (d = new Date()) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
let busy = false, nextTry = 0;

/** The day's counts the summary can mention: openings per door/window and min/max per thermometer. */
async function dayCounts() {
  const b = store.backend;
  if (!b?.fetchHistory) return {};
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const opens = store.all('binary_sensor').filter((s) => OPENINGS.includes(s.attributes?.device_class)).map((s) => s.entity_id).slice(0, 20);
  const temps = store.all('sensor').filter((s) => s.attributes?.device_class === 'temperature').map((s) => s.entity_id).slice(0, 10);
  if (!opens.length && !temps.length) return {};
  let hist = {};
  try { hist = await b.fetchHistory([...opens, ...temps], start.toISOString(), new Date().toISOString()); } catch { return {}; }
  const openings = opens.map((id) => {
    const rows = hist[id] || [];
    let count = 0, last = null;
    rows.forEach(([t, s], i) => { if (s === 'on' && (i === 0 ? false : rows[i - 1][1] !== 'on')) { count++; last = t; } });
    return { entity_id: id, count, last };
  }).filter((o) => o.count);
  const temperatures = temps.map((id) => {
    const vals = (hist[id] || []).map(([, s]) => parseFloat(s)).filter(Number.isFinite);
    return vals.length ? { entity_id: id, min: Math.min(...vals), max: Math.max(...vals) } : null;
  }).filter(Boolean);
  return { openings, temps: temperatures };
}

async function check() {
  if (busy || Date.now() < nextTry || !store.backend || !canUseAssistant() || !accountToken()) return;
  const auto = store.all('automation').find((s) => s.attributes?.id === SUMMARY_ID);
  const fired = Date.parse(auto?.attributes?.last_triggered || '');
  if (!auto || auto.state !== 'on' || !Number.isFinite(fired)) return;
  if (localDay(new Date(fired)) !== localDay() || Date.now() - fired > LATE) return;
  try { if (localStorage.getItem(DONE) === localDay()) return; } catch { return; }
  busy = true;
  try {
    const { homeContext } = await import('./views/chat.js');
    const base = loadSettings().assistantUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}/summary`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accountToken()}` },
      body: JSON.stringify({ home: await homeContext(), day: await dayCounts(), lang: getLang() }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.text) await notifyNow('EvrAI · günün özeti', data.text);
    if (res.ok || (res.status !== 503 && res.status < 500)) localStorage.setItem(DONE, localDay()); // sent, sent elsewhere, or not allowed: done for today
    else nextTry = Date.now() + 15 * 60 * 1000; // Gemini busy: again in 15 minutes
  } catch {
    nextTry = Date.now() + 5 * 60 * 1000;
  } finally {
    busy = false;
  }
}

export function startAiSummary() {
  setInterval(check, 60 * 1000);
}
