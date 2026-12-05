// Curtains on one window as one device: a Home Assistant cover group (Settings › Helpers ›
// Group › Cover group). The group moves them all at once (Aç, Kapat, Durdur, %); each curtain
// stays a device of its own, with its own page, settings and troubleshooting. Home shows the
// group's tile in place of theirs (store.js tileDevices). Needs an admin account.

import { store } from './store.js';
import { waitFor } from './rf-cover.js';

/** Makes the group from cover entity ids; returns its entity id (cover.…). */
export async function createCoverGroup(name, entities, areaId) {
  const b = store.backend;
  let flow = await b.flowStart('group');
  if (flow.type === 'menu') {
    if (!(flow.menu_options || []).includes('cover')) { b.flowAbort(flow.flow_id); throw new Error('Home Assistant perde grubunu kuramıyor; güncelleyin'); }
    flow = await b.flowSubmit(flow.flow_id, { next_step_id: 'cover' });
  }
  // Only the fields the form asks for: Home Assistant answers 400 to any other.
  const fields = { name, entities, hide_members: false };
  const names = new Set((flow.data_schema || []).map((f) => f.name));
  const data = names.size ? Object.fromEntries(Object.entries(fields).filter(([k]) => names.has(k))) : fields;
  const done = await b.flowSubmit(flow.flow_id, data);
  if (done.type !== 'create_entry') {
    b.flowAbort(flow.flow_id);
    throw new Error(Object.values(done.errors || {}).join(', ') || 'Home Assistant grubu oluşturmadı');
  }
  const entry = done.result?.entry_id || done.result;
  const entity = await waitFor(() => [...store.entities.values()].find((e) => e.config_entry_id === entry)?.entity_id);
  if (!entity) throw new Error('Grup oluşturuldu ama görünmedi; sayfayı yenileyin');
  if (areaId) await b.updateEntity(entity, { area_id: areaId }).catch(() => {});
  return entity;
}

/** Undoes the group; the curtains stay as they are. */
export async function removeCoverGroup(d) {
  for (const id of d.config_entries || []) await store.backend.deleteEntry(id);
}
