// Monthly energy report: early in a new month, one notification to the phones with last month's
// use, its rough cost and the biggest user — "Kasım: 182 kWh, yaklaşık 590 ₺. En çok: Klima (64 kWh)."
// From the power-measuring plugs' statistics (Home Assistant keeps them), so it needs no panel meter.
// Whichever Evra screen is open first in the month sends it; appdata "energyReport" { on, last: 'YYYY-MM' }
// remembers the month so the others (and reloads) don't send it again. On unless turned off (Energy page).

import { store, deviceName } from './store.js';
import { dec, monthCost } from './util.js';
import { loadData, saveData, whenConnected } from './appdata.js';
import { notifyNow } from './notify-links.js';
import { meters } from './views/energy.js';

const KEY = 'energyReport';
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
let running = false;

/** The report's words for the meters' kWh: { title, text } or null when nothing was used. */
export function reportText(monthIndex, rows) {
  const used = rows.filter((r) => r.kwh > 0.05).sort((a, b) => b.kwh - a.kwh);
  const total = used.reduce((s, r) => s + r.kwh, 0);
  if (!used.length) return null;
  const top = used[0];
  return {
    title: 'Aylık enerji raporu',
    text: `${MONTHS[monthIndex]}: ${dec(total, 0)} kWh, yaklaşık ${dec(monthCost(total), 0)} ₺. En çok: ${top.name} (${dec(top.kwh, top.kwh < 10 ? 1 : 0)} kWh).`
      + ' Ayrıntılar: Enerji sayfası. Prizlere bağlı cihazlar kadarı.',
  };
}

async function check() {
  const b = store.backend;
  if (running || b?.mode !== 'live' || !b.energyUse || store.status.state !== 'connected') return;
  running = true;
  try {
    const now = new Date();
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const want = monthKey(prev);
    const saved = (await loadData(KEY)) || {};
    if (saved.on === false || saved.last === want) return;
    const list = meters().map((m) => ({ name: deviceName(m.d), id: m.total || m.month || m.today })).filter((m) => m.id);
    // Marked first: two screens open at once should not both send it.
    await saveData(KEY, { ...saved, last: want });
    if (!list.length) return;
    const use = await b.energyUse(list.map((m) => m.id), 'month', -1);
    const msg = reportText(prev.getMonth(), list.map((m) => ({ name: m.name, kwh: use[m.id] || 0 })));
    if (msg) await notifyNow(msg.title, msg.text);
  } catch { /* next hour */ } finally { running = false; }
}

export function startEnergyReport() {
  whenConnected().then(check).catch(() => {});
  setInterval(check, 60 * 60 * 1000);
}

export async function reportOn() { return (await loadData(KEY))?.on !== false; }
export async function setReportOn(on) { await saveData(KEY, { ...((await loadData(KEY)) || {}), on }); }
