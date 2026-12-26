// Every saved remote as real Home Assistant entities, the way RF curtains are (rf-cover.js), so
// automations, scenes, the automation editor and EvrAI use its keys like any other device:
//   switch "<remote>"        – power: Aç / Kapat if both are learned, else the Güç key; the state is
//                              assumed (infrared can't report back), like the built-in TV tracker;
//   button "<remote> <key>"  – one per key (Aç / Kapat are the switch).
// Template helpers (Home Assistant › Settings › Helpers › Template), made by an admin's app when the
// remotes change and on connecting. What was made is kept in appdata 'remote-entities':
//   { [remote id]: { [item id]: { entry, entity, sig } } }; an item whose fields changed is made again
//   (same name, so the same entity id and automations keep working), a key or remote gone is removed.
// shortcut: ESPHome IR modules have no remote.* entity (keyAction gives null), so their remotes get
// none; renaming a remote renames nothing that was made (its entity ids stay).

import { store } from './store.js';
import { keyAction, keyInfo } from './ir.js';
import { remotes, remoteName, onRemotes } from './remote-list.js';
import { saveData, cachedData } from './appdata.js';
import { waitFor } from './rf-cover.js';

const KEY = 'remote-entities';
const label = (b) => b.l || keyInfo(b.k)?.label || b.k;
const itemId = (b) => (b.k === 'x' ? `x:${label(b)}` : b.k);
// One key's Home Assistant action (extras share k 'x', so the button itself is passed).
const act = (r, b) => keyAction({ ...r, buttons: [b] }, b.k);

/** What remote r should have in Home Assistant: { [item id]: { type, fields } }. */
export function planRemote(r) {
  if (r.kind !== 'codes' || !r.module || !Array.isArray(r.buttons)) return {};
  const keys = r.buttons.map((b) => [b, act(r, b)]).filter(([, a]) => a);
  const by = Object.fromEntries(keys.map(([b, a]) => [b.k, a]));
  const name = remoteName(r);
  const out = {};
  const on = by.power_on || by.power, off = by.power_off || by.power;
  if (on && off) out.power = { type: 'switch', fields: { name, turn_on: [on], turn_off: [off] } };
  for (const [b, a] of keys) {
    if (out.power && ['power_on', 'power_off'].includes(b.k)) continue;
    out[`key:${itemId(b)}`] = { type: 'button', fields: { name: `${name} ${label(b)}`, press: [a] } };
  }
  return out;
}

async function makeHelper(type, fields) {
  const b = store.backend;
  let flow = await b.flowStart('template');
  if (flow.type === 'menu') {
    if (!(flow.menu_options || []).includes(type)) { b.flowAbort(flow.flow_id); throw new Error('Home Assistant güncellenmeli'); }
    flow = await b.flowSubmit(flow.flow_id, { next_step_id: type });
  }
  const done = await b.flowSubmit(flow.flow_id, fields);
  if (done.type !== 'create_entry') {
    b.flowAbort(flow.flow_id);
    throw new Error(Object.values(done.errors || {}).join(', ') || `Home Assistant ${fields.name} oluşturmadı`);
  }
  const entry = done.result?.entry_id || done.result;
  const entity = await waitFor(() => [...store.entities.values()].find((e) => e.config_entry_id === entry)?.entity_id, 10000);
  return { entry, entity: entity || null };
}

async function isAdmin() {
  try { return !!(await store.backend?.currentUser?.())?.is_admin; } catch { return false; }
}

/** Brings Home Assistant in line with the saved remotes. Returns how many helpers changed. */
export async function syncRemoteEntities() {
  const b = store.backend;
  if (b?.mode !== 'live' || !b.flowStart || !await isAdmin()) return 0;
  // Read straight from Home Assistant: a failed read must stop here, not look like "no remotes"
  // (that would delete everything made).
  const made = { ...((await b.getAppData(KEY)) || {}) };
  const raw = await b.getAppData('remotes');
  const list = Array.isArray(raw?.list) ? raw.list : [];
  let changed = 0;
  const save = () => saveData(KEY, made).catch(() => {});
  for (const id of Object.keys(made)) {
    if (list.some((r) => r.id === id)) continue;
    for (const it of Object.values(made[id])) { await b.deleteEntry(it.entry).catch(() => {}); changed++; }
    delete made[id];
    await save();
  }
  for (const r of list) {
    const want = planRemote(r);
    const have = { ...(made[r.id] || {}) };
    const area = store.devices.get(r.module)?.area_id || null;
    let touched = false;
    for (const [iid, it] of Object.entries(have)) {
      const keep = want[iid] && JSON.stringify(want[iid]) === it.sig && store.entities.has(it.entity);
      if (keep) continue;
      await b.deleteEntry(it.entry).catch(() => {});
      delete have[iid];
      touched = true; changed++;
    }
    for (const [iid, w] of Object.entries(want)) {
      if (have[iid]) continue;
      try {
        const { entry, entity } = await makeHelper(w.type, w.fields);
        if (entity && area) await b.updateEntity(entity, { area_id: area }).catch(() => {});
        have[iid] = { entry, entity, sig: JSON.stringify(w) };
        touched = true; changed++;
      } catch (e) {
        console.warn('Evra: kumanda tuşu Home Assistant\'a eklenemedi', w.fields.name, e);
        if (/güncellenmeli/.test(e.message)) return changed;
      }
    }
    if (!touched) continue;
    if (Object.keys(have).length) made[r.id] = have; else delete made[r.id];
    await save();
  }
  return changed;
}

/** The power switches made for the saved remotes: [{ entity, name }]. */
export function remotePowerSwitches() {
  const made = cachedData(KEY) || {};
  return remotes().map((r) => ({ entity: made[r.id]?.power?.entity, name: remoteName(r) })).filter((x) => x.entity);
}

/** For EvrAI: what each made entity is. */
export function remoteEntityHints() {
  const out = {};
  const made = cachedData(KEY) || {};
  for (const r of remotes()) {
    for (const [iid, it] of Object.entries(made[r.id] || {})) {
      if (!it.entity) continue;
      out[it.entity] = iid === 'power'
        ? `Power of the ${remoteName(r)} (${r.type || 'device'}), sent by infrared from the app's saved remote. On/off is assumed (infrared can't report back) and can be wrong after someone used the device's own remote; then press its Güç button once.`
        : `A key of the ${remoteName(r)} remote (infrared), pressed with button.press.`;
    }
  }
  return out;
}

let running = null, again = false, timer = 0;
function schedule(ms = 3000) {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    if (running) { again = true; return; }
    running = syncRemoteEntities().catch((e) => console.warn('Evra: kumanda eşitlemesi', e));
    await running;
    running = null;
    if (again) { again = false; schedule(500); }
  }, ms);
}

let started = false;
export function initRemoteEntities() {
  if (started) return;
  started = true;
  onRemotes(() => schedule());
  store.onStatus((s) => { if (s.state === 'connected' && s.mode === 'live') schedule(15000); });
}
