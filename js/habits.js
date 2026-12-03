// Habit suggestions for EvrAI's (i) panel (developer mode for now).
//
// Looks at the last two weeks of switching in the home (lights, switches, blinds, fans) and
// finds what happens at about the same time on most days: say the living-room light going on
// around 18:00 and off around 02:00. Each habit becomes a suggested automation, which the
// person approves (saved as a normal automation, the same way EvrAI's cards save one) or
// declines (remembered in appdata 'habits', and not suggested again).
// Everything here runs in the app; nothing is sent anywhere.
// (Home Assistant keeps 10 days of history by default, so a real home may show fewer days.)

import { store } from './store.js';
import { cachedData, loadData, saveData } from './appdata.js';
import { HOME } from './config.js';

const KEY = 'habits';
const DAYS = 14;             // days of history looked at
const WINDOW = 30;           // minutes either side of a habit's time
const MIN_DAYS = 5;          // a habit happened on at least this many days...
const MIN_SHARE = 0.5;       // ...and on at least half of the days looked at
const DOMAINS = new Set(['light', 'switch', 'cover', 'fan']);
const MAX_ENTITIES = 60;
const DAY_MS = 86_400_000;
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
const WEEKEND = ['sat', 'sun'];

const ON = { light: ['on'], switch: ['on'], fan: ['on'], cover: ['open', 'opening'] };
const OFF = { light: ['off'], switch: ['off'], fan: ['off'], cover: ['closed', 'closing'] };
const SERVICE = {
  on: (dom) => `${dom}.turn_on`, off: (dom) => `${dom}.turn_off`,
  open: () => 'cover.open_cover', close: () => 'cover.close_cover',
};
const VERB = { on: 'açılsın', off: 'kapansın', open: 'açılsın', close: 'kapansın' };
const DONE = { on: 'açılmış', off: 'kapanmış', open: 'açılmış', close: 'kapanmış' };
const WHEN = { daily: 'Her gün', weekdays: 'Hafta içi her gün', weekend: 'Hafta sonları' };

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (m) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
const circ = (a, b) => { const d = Math.abs(a - b) % 1440; return Math.min(d, 1440 - d); };
const signed = (from, to) => ((to - from + 2160) % 1440) - 720; // -720..720 minutes from `from` to `to`
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const isWeekend = (d) => d.getDay() === 0 || d.getDay() === 6;

/** What the person declined or approved before ({ declined: [keys], approved: [keys] }). */
function memory(v = cachedData(KEY)) {
  return { declined: Array.isArray(v?.declined) ? v.declined : [], approved: Array.isArray(v?.approved) ? v.approved : [] };
}

async function remember(list, key) {
  const m = memory(await loadData(KEY));
  if (!m[list].includes(key)) m[list] = [...m[list], key].slice(-200);
  await saveData(KEY, m);
}
export const declineHabit = (h) => remember('declined', h.key);
export const approvedHabit = (h) => remember('approved', h.key);

/** Things people switch themselves (not settings, hidden ones, or the app's own trackers). */
function candidates() {
  const trackers = new Set([HOME.tv?.tracker, HOME.heater?.tracker].filter(Boolean));
  return [...store.states.values()].map((s) => s.entity_id).filter((id) => {
    if (!DOMAINS.has(id.split('.')[0]) || trackers.has(id)) return false;
    const e = store.entities.get(id);
    return !(e && (e.hidden_by || e.disabled_by || e.entity_category));
  }).slice(0, MAX_ENTITIES);
}

/** Switchings of one entity: [{ action, t, m (minute of the day), day, weekend }]. */
function switchings(id, rows) {
  const dom = id.split('.')[0];
  const out = [];
  let prev = null;
  for (const [iso, state] of rows) {
    const kind = ON[dom].includes(state) ? 'up' : OFF[dom].includes(state) ? 'down' : null;
    // Only real switchings: not the first row, not coming back from "unavailable".
    if (kind && prev && prev !== kind) {
      const d = new Date(iso);
      const action = dom === 'cover' ? (kind === 'up' ? 'open' : 'close') : (kind === 'up' ? 'on' : 'off');
      out.push({ action, t: d.getTime(), m: d.getHours() * 60 + d.getMinutes(), day: dayKey(d), weekend: isWeekend(d) });
    }
    prev = kind;
  }
  return out;
}

/** The days looked at, from the first history row on (at most DAYS). */
function daysSeen(firstT, now) {
  const out = [];
  for (let t = now - (DAYS - 1) * DAY_MS; t <= now; t += DAY_MS) {
    if (t + DAY_MS < firstT) continue;
    const d = new Date(t);
    out.push({ day: dayKey(d), weekend: isWeekend(d) });
  }
  return out;
}

/** The best group of events within ±WINDOW minutes of one another, one per day. */
function bestGroup(events) {
  let best = null;
  for (const e of events) {
    const near = events.filter((x) => circ(x.m, e.m) <= WINDOW);
    // one event per day: the one nearest this centre
    const perDay = new Map();
    for (const x of near) if (!perDay.has(x.day) || circ(x.m, e.m) < circ(perDay.get(x.day).m, e.m)) perDay.set(x.day, x);
    const picked = [...perDay.values()];
    const spread = picked.reduce((a, x) => a + circ(x.m, e.m), 0) / picked.length;
    if (!best || picked.length > best.picked.length || (picked.length === best.picked.length && spread < best.spread)) best = { centre: e.m, picked, near, spread };
  }
  return best;
}

/** Daily, weekdays or weekend, or null when it isn't regular enough. */
function regularity(picked, days) {
  const wk = picked.filter((x) => !x.weekend).length, we = picked.length - wk;
  const allWk = days.filter((d) => !d.weekend).length, allWe = days.length - allWk;
  if (we === 0 && wk >= MIN_DAYS && wk >= 0.6 * allWk && allWe >= 2) return 'weekdays';
  if (wk === 0 && we >= 3 && we >= 0.75 * allWe && allWk >= 4) return 'weekend';
  if (picked.length >= Math.max(MIN_DAYS, Math.ceil(MIN_SHARE * days.length))) return 'daily';
  return null;
}

/** The middle time of a group, rounded to five minutes (works across midnight). */
function middle(picked, centre) {
  const offs = picked.map((x) => signed(centre, x.m)).sort((a, b) => a - b);
  const mid = offs.length % 2 ? offs[(offs.length - 1) / 2] : (offs[offs.length / 2 - 1] + offs[offs.length / 2]) / 2;
  const m = Math.round((centre + mid + 1440) / 5) * 5;
  return { time: m % 1440, from: (centre + offs[0] + 1440) % 1440, to: (centre + offs[offs.length - 1] + 1440) % 1440 };
}

/**
 * A scheduled automation that already switches this entity this way near that time (or at
 * sunset/sunrise): then the "habit" is probably that automation. Ones that react to motion,
 * windows and so on don't count; they don't happen at a set time.
 */
function covered(configs, id, service, minute) {
  return configs.some((cfg) => {
    const text = JSON.stringify(cfg.actions ?? cfg.action ?? []);
    if (!text.includes(`"${id}"`) || !text.includes(service.split('.')[1])) return false;
    return [].concat(cfg.triggers ?? cfg.trigger ?? []).some((t) => {
      const kind = t?.trigger || t?.platform;
      if (kind === 'sun') return true;
      if (kind !== 'time') return false;
      return [].concat(t.at).some((at) => {
        const m = /^(\d{1,2}):(\d{2})/.exec(String(at));
        return m && circ(Number(m[1]) * 60 + Number(m[2]), minute) <= 60;
      });
    });
  });
}

async function automationConfigs() {
  const out = [];
  await Promise.all(store.all('automation').map(async (s) => {
    const id = s.attributes?.id;
    if (!id) return;
    try { const cfg = await store.backend.fetchAutomationConfig(id); if (cfg) out.push(cfg); } catch { /* skip it */ }
  }));
  return out;
}

const nameOf = (id) => store.get(id)?.attributes?.friendly_name || id;
function roomOf(id) {
  const e = store.entities.get(id);
  const area = e?.area_id || store.devices.get(e?.device_id)?.area_id;
  return area ? store.areas.get(area)?.name || null : null;
}

function suggestion(id, g, when, days) {
  const dom = id.split('.')[0];
  const action = g.picked[0].action;
  const service = SERVICE[action](dom);
  const { time, from, to } = middle(g.picked, g.centre);
  const name = nameOf(id);
  const seen = when === 'weekdays' ? days.filter((d) => !d.weekend).length : when === 'weekend' ? days.filter((d) => d.weekend).length : days.length;
  const span = from === to ? `${hhmm(from)} civarında` : `${hhmm(from)} ile ${hhmm(to)} arasında`;
  const label = { weekdays: 'hafta içi günün', weekend: 'hafta sonu günün', daily: 'günün' }[when];
  const config = {
    alias: `${name} ${WHEN[when].toLocaleLowerCase('tr-TR')} ${hhmm(time)} ${VERB[action]}`,
    description: `EvrAI'ın alışkanlık önerisi: son ${seen} ${label} ${g.picked.length} gününde ${span} ${DONE[action]}.`,
    mode: 'single',
    triggers: [{ trigger: 'time', at: `${hhmm(time)}:00` }],
    conditions: when === 'daily' ? [] : [{ condition: 'time', weekday: when === 'weekdays' ? WEEKDAYS : WEEKEND }],
    actions: [{ action: service, target: { entity_id: id } }],
  };
  return {
    // Kept when declined: the same habit within the same half hour isn't suggested again.
    key: `${id}|${action}|${when}|${Math.round(time / 30) % 48}`,
    entity_id: id, name, room: roomOf(id), action, when, time: hhmm(time), minute: time,
    days: g.picked.length, of: seen,
    title: `${name} ${VERB[action]}`,
    schedule: `${WHEN[when]} · ${hhmm(time)}`,
    why: `Son ${seen} ${label} ${g.picked.length} gününde ${span} ${DONE[action]}.`,
    config,
  };
}

/**
 * Looks for habits now. Returns { habits: [...], days } (newest first by how regular they are).
 * Throws when the home isn't connected or its history can't be read.
 */
export async function findHabits(now = Date.now()) {
  if (!store.backend?.fetchHistory) throw new Error('Ev henüz bağlanmadı.');
  const ids = candidates();
  if (!ids.length) return { habits: [], days: 0 };
  const start = new Date(now - DAYS * DAY_MS).toISOString();
  const [history, configs] = await Promise.all([store.backend.fetchHistory(ids, start, new Date(now).toISOString()), automationConfigs()]);
  const mem = memory(await loadData(KEY));
  const skip = new Set([...mem.declined, ...mem.approved]);
  const habits = [];
  let longest = 0;
  for (const id of ids) {
    const rows = (history[id] || []).filter((r) => Array.isArray(r) && r[0]);
    if (rows.length < MIN_DAYS * 2) continue;
    const days = daysSeen(Date.parse(rows[0][0]), now);
    longest = Math.max(longest, days.length);
    const events = switchings(id, rows);
    for (const action of new Set(events.map((e) => e.action))) {
      let left = events.filter((e) => e.action === action);
      // Up to two habits per entity and action (say on at 07:00 and again at 18:00).
      for (let k = 0; k < 2 && left.length >= 3; k++) {
        const g = bestGroup(left);
        if (!g) break;
        left = left.filter((e) => !g.near.includes(e));
        const when = regularity(g.picked, days);
        if (!when) continue;
        const s = suggestion(id, g, when, days);
        if (skip.has(s.key) || covered(configs, id, SERVICE[action](id.split('.')[0]), s.minute)) continue;
        habits.push({ ...s, score: g.picked.length / Math.max(1, s.of) - g.spread / 600 });
      }
    }
  }
  habits.sort((a, b) => b.score - a.score);
  return { habits, days: longest };
}
