// The home's health report for Evra's admin panel (evrasmarthome.com/evra-panel.html).
//
// While the app is open in a customer's home (the wall panel is, all the time), it sends a
// short summary to the website every 10 minutes, and soon after a device drops off or comes
// back: each device's connection, battery and Zigbee signal, the Pi's temperature, disk and
// versions. The website keeps the latest one and notes every drop-off, so the Evra team sees
// problems (and weak Zigbee spots) before the customer calls. Server side: webEVRA
// lib/home-reports.js.
// Only for a signed-in member whose account is linked to a home, and only when connected to
// the real home (never the demo). No camera images, locations or sensor history are sent.

import { store, userDevices, deviceName, deviceEntities, areaName } from './store.js';
import { member, memberHome, sendHomeReport } from './account.js';
import { productForDevice } from './catalog.js';
import { isOffline, offlineSince, kindOfLink, powerOf } from './device-health.js';

const EVERY = 10 * 60 * 1000;
const SOON = 20 * 1000;
let timer = null;
let soon = null;
let lastOffline = '';
let sending = false;
let cache = { at: 0, zha: null, channel: null, info: null, temp: null }; // the slower questions, every 30 min

function batteryOf(d) {
  for (const e of deviceEntities(d.id)) {
    const s = store.get(e.entity_id);
    if (!s) continue;
    if (s.attributes?.device_class === 'battery' && s.entity_id.startsWith('sensor.')) {
      const v = parseFloat(s.state);
      if (Number.isFinite(v)) return Math.round(v);
    }
    if (typeof s.attributes?.battery_level === 'number') return Math.round(s.attributes.battery_level);
  }
  return null;
}

async function slowParts(b) {
  if (Date.now() - cache.at < 30 * 60 * 1000) return cache;
  const safe = (p) => Promise.resolve().then(p).catch(() => null);
  const [zha, channel, info, tempId] = await Promise.all([
    safe(() => b.zhaDevices?.()), safe(() => b.zigbeeChannel?.()), safe(() => b.systemInfo?.()), safe(() => b.piTempSensor?.(false)),
  ]);
  cache = { at: Date.now(), zha, channel, info, tempId };
  return cache;
}

async function buildReport() {
  const b = store.backend;
  const slow = await slowParts(b);
  const zhaBy = new Map((slow.zha || []).map((z) => [z.device_reg_id, z]));
  // Phones and tablets (the Home Assistant app on them) aren't home devices: their battery and
  // connection come and go with the person, so they stay out of the report.
  const isPhone = (d) => (d.identifiers || []).some((i) => i[0] === 'mobile_app');
  const devices = userDevices().filter((d) => !isPhone(d)).map((d) => {
    const p = productForDevice(d);
    const z = zhaBy.get(d.id);
    const since = offlineSince(d);
    return {
      id: d.id,
      name: deviceName(d),
      room: areaName(d.area_id),
      model: p?.model || d.model || null,
      maker: d.manufacturer || null,
      product: p?.id || null,
      link: kindOfLink(d, p),
      power: powerOf(d, p),
      online: !isOffline(d),
      since: since ? Date.parse(since) : null,
      battery: batteryOf(d),
      lqi: z?.lqi ?? null,
      rssi: z?.rssi ?? null,
      seen: z?.last_seen ? Date.parse(z.last_seen) : null,
      router: z ? z.device_type === 'Router' : false,
    };
  });
  const temp = slow.tempId ? parseFloat(store.get(slow.tempId)?.state) : NaN;
  const states = [...store.states.values()];
  return {
    devices,
    pi: { temp: Number.isFinite(temp) ? temp : null, ...(slow.info || {}) },
    zigbee: slow.channel != null ? { channel: slow.channel } : null,
    updates: states.filter((s) => s.entity_id.startsWith('update.') && s.state === 'on').length,
    automations: states.filter((s) => s.entity_id.startsWith('automation.')).length,
    client: window.matchMedia?.('(display-mode: standalone)').matches ? 'app' : 'browser',
  };
}

async function send() {
  if (sending) return;
  if (!member() || !memberHome() || store.backend?.mode !== 'live' || store.status.state !== 'connected') return;
  sending = true;
  try { await sendHomeReport(await buildReport()); } catch { /* the next one will try again */ } finally { sending = false; }
}

// A device dropped off or came back: report it soon (after a short wait, so a flicker isn't news).
function watchChanges() {
  const now = userDevices().filter(isOffline).map((d) => d.id).sort().join();
  if (now === lastOffline) return;
  lastOffline = now;
  clearTimeout(soon);
  soon = setTimeout(send, SOON);
}

export function startHomeReports() {
  store.onStatus((s) => {
    if (s.state !== 'connected') return;
    if (!timer) timer = setInterval(send, EVERY);
    clearTimeout(soon);
    soon = setTimeout(send, 60 * 1000); // a minute after connecting, once the states have settled
  });
  setInterval(watchChanges, 15 * 1000);
}
