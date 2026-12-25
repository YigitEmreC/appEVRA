// Live backend: talks to Home Assistant over its WebSocket API, the same API
// Home Assistant's own website uses. Sign-in uses Home Assistant's normal
// login page, so no password or long-lived token is stored in the app.

const TOKENS_KEY = 'smarthome.auth';
const OAUTH_STATE_KEY = 'smarthome.oauthState';

const clientId = () => location.origin + '/';
const redirectUri = () => location.origin + location.pathname;

function readJson(storage, key) {
  try { return JSON.parse(storage.getItem(key) || 'null'); } catch { return null; }
}
function writeJson(storage, key, value) {
  try { storage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ }
}


// The home network to scan, from Home Assistant's own network settings: 192.168.1.0/24.
// Very large networks are narrowed to the 256 addresses around the Pi, so a scan stays quick.
function homeSubnet(net) {
  const adapters = net?.adapters || [];
  const a = adapters.find((x) => x.default && x.ipv4?.length) || adapters.find((x) => x.enabled && x.ipv4?.length);
  const v4 = a?.ipv4?.[0];
  if (!v4?.address) return null;
  const prefix = Math.max(24, Number(v4.network_prefix) || 24);
  const n = v4.address.split('.').reduce((acc, x) => (acc << 8) + Number(x), 0) >>> 0;
  const mask = prefix === 32 ? 0xffffffff : (0xffffffff << (32 - prefix)) >>> 0;
  const base = (n & mask) >>> 0;
  return `${[24, 16, 8, 0].map((sh) => (base >>> sh) & 255).join('.')}/${prefix}`;
}

export function signOut() {
  try { localStorage.removeItem(TOKENS_KEY); } catch { /* storage blocked */ }
}

async function tokenRequest(hassUrl, params) {
  const res = await fetch(hassUrl + '/auth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  if (!res.ok) throw new Error(`giriş reddedildi (${res.status})`);
  return res.json();
}

// Is Home Assistant really there and willing to sign this app in? Asked before
// leaving the app for its login page, so nobody lands on an error page instead
// (a Cloudflare "tunnel error" when the house's Pi is off or not set up yet, or a
// browser "can't reach this page"):
//   'ok'           Home Assistant answered the sign-in endpoint and allows this app
//                  (an unknown request type, so nothing happens there)
//   'not-ready'    something answers, but not Home Assistant allowing this app: the
//                  tunnel has no running Pi behind it, or cors_allowed_origins lacks this app
//   'unreachable'  nothing answers at all (wrong address, no internet, hub off at home)
export async function reachable(hassUrl) {
  const attempt = async (opts) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try { return await fetch(hassUrl + '/auth/token', { ...opts, cache: 'no-store', signal: ctrl.signal }); } finally { clearTimeout(timer); }
  };
  try {
    const res = await attempt({ method: 'POST', body: new URLSearchParams({ grant_type: 'evra_reachability_check' }) });
    if (res.status < 500) return 'ok';
  } catch { /* unreadable: see below */ }
  try {
    await attempt({ method: 'GET', mode: 'no-cors' });
    return 'not-ready';
  } catch {
    return 'unreachable';
  }
}

// Returns a valid access token, refreshing it or sending the user to Home
// Assistant's login page when needed.
export async function getAccessToken(hassUrl, { interactive = true } = {}) {
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  if (code) {
    const returnedState = url.searchParams.get('state');
    url.searchParams.delete('code');
    url.searchParams.delete('state');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
    let expected = null;
    try { expected = sessionStorage.getItem(OAUTH_STATE_KEY); } catch { /* storage blocked */ }
    if (expected && expected === returnedState) {
      const t = await tokenRequest(hassUrl, { grant_type: 'authorization_code', code, client_id: clientId() });
      const tokens = { hassUrl, access_token: t.access_token, refresh_token: t.refresh_token, expires: Date.now() + t.expires_in * 1000 };
      writeJson(localStorage, TOKENS_KEY, tokens);
      return tokens.access_token;
    }
  }

  const saved = readJson(localStorage, TOKENS_KEY);
  if (saved && saved.hassUrl === hassUrl) {
    if (Date.now() < saved.expires - 60000) return saved.access_token;
    try {
      const t = await tokenRequest(hassUrl, { grant_type: 'refresh_token', refresh_token: saved.refresh_token, client_id: clientId() });
      const tokens = { ...saved, access_token: t.access_token, expires: Date.now() + t.expires_in * 1000 };
      writeJson(localStorage, TOKENS_KEY, tokens);
      return tokens.access_token;
    } catch (e) {
      if (/refused \(4\d\d\)/.test(e.message)) signOut();
      else throw e;
    }
  }

  if (!interactive) throw new Error('giriş yapılmadı');
  // Only leave the app for the login page if Home Assistant answers. Otherwise the
  // browser lands on a "can't reach this page" error and every reload does it again.
  // Evra keeps trying (open() schedules another attempt), so it connects by itself
  // once the house answers.
  const there = await reachable(hassUrl);
  if (there === 'unreachable') {
    throw new Error(`${hassUrl} adresine ulaşılamıyor. İnternet bağlantısını ve Ayarlar → Bağlantı'daki adresi kontrol edin.`);
  }
  if (there === 'not-ready') {
    throw new Error(`evinizin merkezi henüz yanıt vermiyor (${new URL(hassUrl).host}). Pi kapalı ya da hâlâ kuruluyor olabilir, ya da Home Assistant bu uygulamaya henüz izin vermiyor (cors_allowed_origins). Evra denemeye devam ediyor.`);
  }
  const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
  try { sessionStorage.setItem(OAUTH_STATE_KEY, state); } catch { /* storage blocked */ }
  const auth = new URL(hassUrl + '/auth/authorize');
  auth.searchParams.set('response_type', 'code');
  auth.searchParams.set('client_id', clientId());
  auth.searchParams.set('redirect_uri', redirectUri());
  auth.searchParams.set('state', state);
  location.assign(auth.toString());
  return new Promise(() => {});
}

export function createLiveBackend(hassUrl) {
  let ws = null;
  let nextId = 1;
  const pending = new Map();
  // Subscriptions other than the states' (a camera's WebRTC answer and candidates): id -> handler.
  const subHandlers = new Map();
  function subscribe(msg, onEvent) {
    const id = nextId;
    subHandlers.set(id, onEvent);
    const ready = send(msg).catch((e) => { subHandlers.delete(id); throw e; });
    return { ready, close: () => { if (subHandlers.delete(id)) send({ type: 'unsubscribe_events', subscription: id }).catch(() => {}); } };
  }
  let emit = () => {};
  let setStatus = () => {};
  let retry = 0;
  let retryTimer = null;
  let pingTimer = null;
  let closedByUs = false;
  let token = null;
  let registryTimer = null;
  let entitiesSub = null;          // the subscribe_entities subscription's id
  const entityCache = new Map();   // entity_id -> its full state, for applying the diffs

  // subscribe_entities messages: {a: added or replaced (whole, compressed), c: changed
  // (diffs: "+" new or changed fields, "-" removed attributes), r: removed entity ids}.
  // Compressed keys: s state, a attributes, c context, lc last changed, lu last updated
  // (times in seconds; lu is left out when it equals lc).
  const iso = (sec) => new Date(sec * 1000).toISOString();
  function fromCompressed(entityId, x) {
    const lc = iso(x.lc);
    return { entity_id: entityId, state: x.s, attributes: x.a || {}, last_changed: lc, last_updated: x.lu ? iso(x.lu) : lc, context: typeof x.c === 'string' ? { id: x.c } : x.c || null };
  }
  function applyCompressed(ev) {
    if (!ev) return;
    const first = entityCache.size === 0;
    if (ev.a) for (const [id, x] of Object.entries(ev.a)) entityCache.set(id, fromCompressed(id, x));
    if (first && ev.a) {
      emit({ type: 'all', states: [...entityCache.values()] });
    } else if (ev.a) {
      for (const id of Object.keys(ev.a)) emit({ type: 'update', entity_id: id, state: entityCache.get(id) });
    }
    if (ev.c) {
      for (const [id, diff] of Object.entries(ev.c)) {
        const old = entityCache.get(id);
        if (!old) continue;
        const next = { ...old, attributes: { ...old.attributes } };
        const add = diff['+'];
        if (add) {
          if ('s' in add) next.state = add.s;
          if (add.a) Object.assign(next.attributes, add.a);
          if (add.c) next.context = typeof add.c === 'string' ? { id: add.c } : add.c;
          if (add.lc) { next.last_changed = iso(add.lc); next.last_updated = next.last_changed; }
          if (add.lu) next.last_updated = iso(add.lu);
        }
        for (const key of diff['-']?.a || []) delete next.attributes[key];
        entityCache.set(id, next);
        emit({ type: 'update', entity_id: id, state: next });
      }
    }
    for (const id of ev.r || []) {
      entityCache.delete(id);
      emit({ type: 'update', entity_id: id, state: null });
    }
  }

  async function loadRegistries() {
    const [devices, areas, entities, floors] = await Promise.all([
      send({ type: 'config/device_registry/list' }),
      send({ type: 'config/area_registry/list' }),
      send({ type: 'config/entity_registry/list' }),
      // Floors (Home Assistant 2024.4+); older ones have none, which means one floor.
      send({ type: 'config/floor_registry/list' }).catch(() => []),
    ]);
    emit({ type: 'registry', devices, areas, entities, floors });
  }

  // REST calls carry the access token themselves. It lasts 30 minutes, while the websocket
  // stays signed in from when it connected, so a token taken at connect time is refused
  // (401) later on. Each call takes a current one, and a refused call is retried once with
  // a freshly refreshed token.
  async function authedFetch(url, opts = {}) {
    const go = async () => {
      try { token = await getAccessToken(hassUrl, { interactive: false }); } catch { /* the old one, then */ }
      return fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` } });
    };
    let res = await go();
    if (res.status === 401) {
      const saved = readJson(localStorage, TOKENS_KEY);
      if (saved && saved.hassUrl === hassUrl) writeJson(localStorage, TOKENS_KEY, { ...saved, expires: 0 });
      res = await go();
    }
    return res;
  }

  // Sets up Home Assistant's "HTML5 Push Notifications" integration through its own setup
  // form, the way a person would in Settings › Devices & services › Add integration. Its form
  // asks for a contact e-mail (sent to the push services with each message: Evra support's,
  // not the person's) and a VAPID private key, which is made here: a new P-256 key, its
  // private part as base64url. Needs an admin account in Home Assistant.
  async function setUpHtml5() {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
    const { d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
    let flow;
    try {
      flow = await rest('POST', 'config/config_entries/flow', { handler: 'html5', show_advanced_options: false });
    } catch (e) {
      if (/401|403|unauthori|admin/i.test(e.message)) throw new Error('bildirim hizmetini kurmak için Home Assistant yönetici hesabıyla bağlanın');
      throw new Error(`Home Assistant bildirim hizmetini kuramadı (${e.message}). Home Assistant güncellenmeli ya da Evra desteğine yazın`);
    }
    if (flow?.type === 'abort') return; // already there
    const data = {};
    for (const f of flow?.data_schema || []) {
      if (/mail/i.test(f.name)) data[f.name] = 'info@evrasmarthome.com';
      else if (/prv|priv|key/i.test(f.name)) data[f.name] = d;
    }
    if (!Object.keys(data).length) Object.assign(data, { vapid_email: 'info@evrasmarthome.com', vapid_prv_key: d });
    const done = await rest('POST', `config/config_entries/flow/${flow.flow_id}`, data);
    if (done?.type === 'form') {
      try { await rest('DELETE', `config/config_entries/flow/${flow.flow_id}`); } catch { /* it times out */ }
      throw new Error(`Home Assistant bildirim hizmetini kuramadı (${Object.values(done.errors || {}).join(', ') || 'form'})`);
    }
  }

  async function rest(method, path, body) {
    const res = await authedFetch(`${hassUrl}/api/${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      let msg = `${res.status}`;
      const raw = await res.text().catch(() => '');
      try { const j = JSON.parse(raw); msg = j.message || j.error || msg; } catch { if (raw.trim()) msg = `${res.status}: ${raw.trim().slice(0, 300)}`; }
      throw new Error(msg);
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  function send(msg, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      if (!ws || ws.readyState !== WebSocket.OPEN) { reject(new Error('bağlı değil')); return; }
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ ...msg, id }));
      setTimeout(() => {
        if (pending.has(id)) { pending.delete(id); reject(new Error('Home Assistant yanıt vermedi')); }
      }, timeoutMs);
    });
  }

  function schedule() {
    clearTimeout(retryTimer);
    const delay = Math.min(30000, 1000 * 2 ** retry);
    retry += 1;
    retryTimer = setTimeout(open, delay);
  }

  function startPing() {
    clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      send({ type: 'ping' }, 10000).catch(() => { try { ws.close(); } catch { /* already closed */ } });
    }, 30000);
  }

  async function open() {
    setStatus({ mode: 'live', state: retry ? 'reconnecting' : 'connecting', message: hassUrl });
    try {
      token = await getAccessToken(hassUrl);
    } catch (e) {
      setStatus({ mode: 'live', state: 'error', message: `Giriş yapılamadı: ${e.message}` });
      schedule();
      return;
    }
    try {
      ws = new WebSocket(hassUrl.replace(/^http/, 'ws') + '/api/websocket');
    } catch (e) {
      setStatus({ mode: 'live', state: 'error', message: `Geçersiz adres: ${e.message}` });
      return;
    }

    ws.onmessage = async (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.type === 'auth_required') {
        ws.send(JSON.stringify({ type: 'auth', access_token: token }));
      } else if (m.type === 'auth_invalid') {
        signOut();
        setStatus({ mode: 'live', state: 'error', message: 'Home Assistant girişi reddetti. Giriş yapmak için yeniden bağlanın.' });
        closedByUs = true;
        ws.close();
      } else if (m.type === 'auth_ok') {
        retry = 0;
        setStatus({ mode: 'live', state: 'connecting', message: 'Durumlar yükleniyor' });
        try {
          // States: subscribe_entities, the compressed stream Home Assistant's own frontend
          // uses. The first message has every state, later ones only what changed, so the
          // Pi, the network and the phone do much less than with state_changed events
          // (which repeat the whole old and new state every time). Older Home Assistant
          // without it: the full states and state_changed events, as before.
          entityCache.clear();
          entitiesSub = nextId;
          try {
            await send({ type: 'subscribe_entities' });
          } catch {
            entitiesSub = null;
            const all = await send({ type: 'get_states' });
            emit({ type: 'all', states: all });
            await send({ type: 'subscribe_events', event_type: 'state_changed' });
          }
          await loadRegistries();
          for (const ev of ['device_registry_updated', 'area_registry_updated', 'entity_registry_updated', 'floor_registry_updated']) {
            await send({ type: 'subscribe_events', event_type: ev });
          }
          setStatus({ mode: 'live', state: 'connected', message: `Home Assistant ${m.ha_version}` });
          startPing();
        } catch (e) {
          setStatus({ mode: 'live', state: 'error', message: e.message });
          ws.close();
        }
      } else if (m.type === 'event' && entitiesSub !== null && m.id === entitiesSub) {
        applyCompressed(m.event);
      } else if (m.type === 'event' && subHandlers.has(m.id)) {
        try { subHandlers.get(m.id)(m.event); } catch { /* the screen's problem */ }
      } else if (m.type === 'event' && m.event && m.event.event_type === 'state_changed') {
        const d = m.event.data;
        emit({ type: 'update', entity_id: d.entity_id, state: d.new_state });
      } else if (m.type === 'event' && m.event && /_registry_updated$/.test(m.event.event_type)) {
        clearTimeout(registryTimer);
        registryTimer = setTimeout(() => loadRegistries().catch(() => {}), 400);
      } else if (m.type === 'result' || m.type === 'pong') {
        const p = pending.get(m.id);
        if (!p) return;
        pending.delete(m.id);
        if (m.type === 'pong' || m.success) p.resolve(m.result);
        else p.reject(new Error((m.error && m.error.message) || 'istek başarısız'));
      }
    };

    ws.onclose = () => {
      clearInterval(pingTimer);
      for (const p of pending.values()) p.reject(new Error('bağlantı koptu'));
      pending.clear();
      for (const fn of subHandlers.values()) { try { fn({ type: 'error', message: 'bağlantı koptu' }); } catch { /* ignore */ } }
      subHandlers.clear();
      if (closedByUs) return;
      setStatus({ mode: 'live', state: 'reconnecting', message: 'Bağlantı koptu, yeniden deneniyor' });
      schedule();
    };
  }

  function onVisible() {
    if (document.visibilityState === 'visible' && !closedByUs && (!ws || ws.readyState === WebSocket.CLOSED)) {
      retry = 0;
      open();
    }
  }

  return {
    mode: 'live',
    hassUrl,
    connect(onMessage, onStatus) {
      emit = onMessage;
      setStatus = onStatus;
      closedByUs = false;
      document.addEventListener('visibilitychange', onVisible);
      open();
    },
    disconnect() {
      closedByUs = true;
      clearTimeout(retryTimer);
      clearInterval(pingTimer);
      document.removeEventListener('visibilitychange', onVisible);
      if (ws) ws.close();
    },
    // timeout: for actions that answer only when done (an update can take many minutes).
    callService(domain, service, data = {}, target, timeout) {
      const msg = { type: 'call_service', domain, service, service_data: data };
      if (target) msg.target = target;
      // 30 s by default: Zigbee/Z-Wave devices on a busy mesh can take longer than the 15 s other messages get.
      return send(msg, timeout || 30000);
    },
    async fetchHistory(ids, startIso, endIso) {
      const res = await send({
        type: 'history/history_during_period',
        start_time: startIso, end_time: endIso, entity_ids: ids,
        minimal_response: true, no_attributes: true,
      }, 30000);
      const out = {};
      for (const id of ids) {
        out[id] = (res[id] || []).map((r) => [new Date((r.lu ?? r.lc) * 1000).toISOString(), r.s]);
      }
      return out;
    },
    // How much an energy sensor counted in this day / month (Home Assistant's long-term statistics),
    // in kWh; null when it has none. One question per sensor, at the same time.
    async energyUse(ids, period, offset = 0) {
      const out = {};
      await Promise.all(ids.map(async (id) => {
        try {
          const r = await send({ type: 'recorder/statistic_during_period', statistic_id: id, calendar: offset ? { period, offset } : { period }, types: ['change'], units: { energy: 'kWh' } }, 20000);
          out[id] = Number.isFinite(r?.change) ? r.change : null;
        } catch { out[id] = null; }
      }));
      return out;
    },
    // The home's events (doors, locks, alarms…) from Home Assistant's logbook. Home Assistant keeps
    // them 10 days and deletes older ones itself; Evra stores nothing.
    async fetchLogbook(ids, startIso, endIso) {
      return (await send({ type: 'logbook/get_events', start_time: startIso, end_time: endIso, entity_ids: ids }, 30000)) || [];
    },
    async fetchAutomationConfig(configId) {
      const res = await authedFetch(`${hassUrl}/api/config/automation/config/${encodeURIComponent(configId)}`);
      if (res.status === 404) return null; // there's no such automation
      if (!res.ok) throw new Error(`Home Assistant ${res.status} ile yanıt verdi`);
      return res.json();
    },
    automationEditorUrl(configId) {
      return `${hassUrl}/config/automation/edit/${encodeURIComponent(configId)}`;
    },

    // ---- automations ----
    saveAutomation(configId, config) {
      return rest('POST', `config/automation/config/${encodeURIComponent(configId)}`, config);
    },
    deleteAutomation(configId) {
      return rest('DELETE', `config/automation/config/${encodeURIComponent(configId)}`);
    },
    // Scripts, helpers (input_text…), whole connections and entities (js/rf-cover.js).
    saveScript(configId, config) {
      return rest('POST', `config/script/config/${encodeURIComponent(configId)}`, config);
    },
    createHelper(domain, data) { return send({ type: `${domain}/create`, ...data }); },
    deleteHelper(domain, id) { return send({ type: `${domain}/delete`, [`${domain}_id`]: id }); },
    deleteEntry(entryId) { return rest('DELETE', `config/config_entries/entry/${entryId}`); },
    updateEntity(entityId, patch) { return send({ type: 'config/entity_registry/update', entity_id: entityId, ...patch }); },

    // ---- rooms ----
    createArea(name) { return send({ type: 'config/area_registry/create', name }); },
    renameArea(areaId, name) { return send({ type: 'config/area_registry/update', area_id: areaId, name }); },
    deleteArea(areaId) { return send({ type: 'config/area_registry/delete', area_id: areaId }); },
    // ---- floors (a room's floor_id; rooms without one are on the ground floor) ----
    createFloor(name, level) { return send({ type: 'config/floor_registry/create', name, level }); },
    deleteFloor(floorId) { return send({ type: 'config/floor_registry/delete', floor_id: floorId }); },
    setAreaFloor(areaId, floorId) { return send({ type: 'config/area_registry/update', area_id: areaId, floor_id: floorId || null }); },

    // ---- backups (Home Assistant 2025.1+: Settings > System > Backups) ----
    backupInfo() { return send({ type: 'backup/info' }); },
    backupConfig() { return send({ type: 'backup/config/info' }); },
    backupAgents() { return send({ type: 'backup/agents/info' }); },
    backupConfigure(patch) { return send({ type: 'backup/config/update', ...patch }); },
    backupNow() { return send({ type: 'backup/generate_with_automatic_settings' }, 30000); },

    // ---- devices ----
    updateDevice(deviceId, patch) {
      // A device-less entity Evra shows as a device (store.js virtual devices): its entity changes instead.
      if (deviceId.startsWith('v:')) {
        const { name_by_user: name, ...rest } = patch;
        return send({ type: 'config/entity_registry/update', entity_id: deviceId.slice(2), ...rest, ...(name !== undefined ? { name } : {}) });
      }
      return send({ type: 'config/device_registry/update', device_id: deviceId, ...patch });
    },
    // Reconnecting a device that dropped off (js/device-health.js). Its own connection (config
    // entry) is reloaded, so Home Assistant looks for it again: a Wi-Fi bulb after the router
    // restarted, an ESPHome module, a Shelly. A Zigbee device is asked to report in instead;
    // reloading Zigbee itself would restart every Zigbee device in the home.
    async reconnectDevice(device, ids = []) {
      const update = () => (ids.length ? send({ type: 'call_service', domain: 'homeassistant', service: 'update_entity', target: { entity_id: ids } }, 20000).catch(() => {}) : null);
      const zha = (device?.identifiers || []).find((i) => i[0] === 'zha');
      if (zha) {
        try { await send({ type: 'zha/devices/reconfigure', ieee: zha[1] }, 30000); } catch { /* a sleeping battery device answers when woken */ }
        await update();
        return { how: 'zigbee' };
      }
      // TP-Link / Tapo: first look for it on the network, the way opening the Tapo app does
      // (a bulb the router "forgot" at night answers and is reachable again). Home Assistant's
      // own TP-Link setup does this search when it's started without an address; the setup
      // is closed again right away, nothing is added.
      if ((device?.identifiers || []).some((i) => i[0] === 'tplink')) {
        let flowId = null;
        try {
          const flow = await rest('POST', 'config/config_entries/flow', { handler: 'tplink', show_advanced_options: false });
          flowId = flow?.flow_id || null;
          if (flowId && flow.step_id === 'user') await rest('POST', `config/config_entries/flow/${flowId}`, { host: '' });
        } catch { /* only the reload then */ }
        if (flowId) { try { await rest('DELETE', `config/config_entries/flow/${flowId}`); } catch { /* it times out by itself */ } }
      }
      let reloaded = false;
      for (const entryId of device?.config_entries || []) {
        try { await rest('POST', `config/config_entries/entry/${entryId}/reload`); reloaded = true; } catch { /* the service below */ }
      }
      if (!reloaded) {
        try { await send({ type: 'call_service', domain: 'homeassistant', service: 'reload_config_entry', target: { device_id: device.id } }, 60000); reloaded = true; } catch { /* only a refresh then */ }
      }
      await update();
      return { how: reloaded ? 'reloaded' : 'refreshed' };
    },
    async refreshDevice(device, ids = []) {
      if (ids.length) await send({ type: 'call_service', domain: 'homeassistant', service: 'update_entity', target: { entity_id: ids } }, 20000);
    },
    // How Home Assistant's connections for this device are doing (loaded, setup_retry …).
    async connectionInfo(device) {
      const want = new Set(device?.config_entries || []);
      if (!want.size) return [];
      const all = await send({ type: 'config_entries/get' });
      return (all || []).filter((e) => want.has(e.entry_id)).map((e) => ({ domain: e.domain, title: e.title, state: e.state, reason: e.reason || '' }));
    },
    // Evra's own data (the person's scenes and remotes), kept in Home Assistant for this
    // user, so it's the same on every screen they sign in on (js/appdata.js).
    async getAppData(key) { const r = await send({ type: 'frontend/get_user_data', key: `evra_${key}` }); return r?.value ?? null; },
    setAppData(key, value) { return send({ type: 'frontend/set_user_data', key: `evra_${key}`, value }); },
    // Home Assistant's actions, to find IR modules that can send any code (esphome.<module>_send_raw).
    listServices() { return send({ type: 'get_services' }); },
    // One kind of Home Assistant event (such as an IR module's esphome.ir_received) while a
    // screen needs it, through subscribe() above. Resolves to a function that stops it.
    // Custom events need an admin account.
    async subscribeEvents(eventType, fn) {
      const sub = subscribe({ type: 'subscribe_events', event_type: eventType }, (ev) => { if (ev?.type !== 'error') fn(ev); });
      try {
        await sub.ready;
      } catch (e) {
        throw new Error(/unauthor/i.test(e.message) ? 'Bunun için Home Assistant yönetici hesabıyla giriş yapılmalı' : e.message);
      }
      return sub.close;
    },
    // Fires a Home Assistant event (earthquake mode's test, js/quake.js). Needs an admin account.
    async fireEvent(eventType, data = {}) {
      try {
        return await send({ type: 'fire_event', event_type: eventType, event_data: data });
      } catch (e) {
        throw new Error(/unauthor/i.test(e.message) ? 'Bunun için Home Assistant yönetici hesabıyla giriş yapılmalı' : e.message);
      }
    },
    // The hub's home location, which its own weather and sunrise/sunset follow (needs an admin login).
    haConfig() { return send({ type: 'get_config' }); },
    setTimeZone(tz) { return send({ type: 'config/core/update', time_zone: tz }); },
    setHomeLocation(latitude, longitude) { return send({ type: 'config/core/update', latitude: Number(latitude), longitude: Number(longitude) }); },
    // Removing always succeeds while Home Assistant is connected, also for a device that
    // is offline, never finished pairing or can't be reached ("Failed to fetch"):
    //   1. Zigbee: the hub forgets it (it asks the device to leave; an unreachable device
    //      is forgotten anyway, which can take a while, so this waits for the registry);
    //   2. otherwise each integration drops it, or its own connection (config entry) is
    //      deleted when it's the only device on it (TP-Link, ESPHome, Shelly, cameras);
    //   3. if it's still there (a shared account such as Smart Life, or Home Assistant
    //      refused), it's switched off in the registry: hidden everywhere in Evra and
    //      dead until it's paired again.
    // Returns { hidden: true } in case 3.
    async removeDevice(deviceId, device) {
      // A virtual device (an RF curtain, js/rf-cover.js) is its own template connection.
      // shortcut: its input_text helper stays behind (harmless); removing it from the remote's settings deletes both.
      if (deviceId.startsWith('v:')) {
        for (const entryId of device?.config_entries || []) await rest('DELETE', `config/config_entries/entry/${entryId}`);
        return {};
      }
      const list = () => send({ type: 'config/device_registry/list' });
      const gone = async (waitMs = 0) => {
        const until = Date.now() + waitMs;
        for (;;) {
          try { if (!(await list()).some((d) => d.id === deviceId)) return true; } catch { /* asked again below */ }
          if (Date.now() >= until) return false;
          await new Promise((r) => setTimeout(r, 2000));
        }
      };
      const zha = (device?.identifiers || []).find((i) => i[0] === 'zha');
      if (zha) {
        try { await send({ type: 'call_service', domain: 'zha', service: 'remove', service_data: { ieee: zha[1] } }, 60000); } catch { /* checked below */ }
        if (await gone(30000)) return {};
      }
      // Newer Home Assistant (2026.11+) removes a device in one command; the per-connection
      // command below is deprecated there (removed in 2027.9) but still the only one before.
      try {
        await send({ type: 'config/device_registry/remove', device_id: deviceId });
        if (await gone(3000)) return {};
      } catch { /* an older Home Assistant, or the integration refused: the old way below */ }
      for (const entryId of device?.config_entries || []) {
        try {
          await send({ type: 'config/device_registry/remove_config_entry', device_id: deviceId, config_entry_id: entryId });
          continue;
        } catch { /* the integration can't remove single devices */ }
        // Deleting the whole connection is fine when this is its only device, never when
        // it's shared (a Tuya or Smart Life account would take every other device with it).
        let others = 1;
        try { others = (await list()).filter((d) => d.id !== deviceId && (d.config_entries || []).includes(entryId)).length; } catch { /* keep it */ }
        if (others) continue;
        for (let attempt = 0; attempt < 2; attempt++) {
          try { await rest('DELETE', `config/config_entries/entry/${entryId}`); break; } catch { /* once more, then step 3 */ }
        }
      }
      if (await gone(3000)) return {};
      await send({ type: 'config/device_registry/update', device_id: deviceId, disabled_by: 'user' });
      return { hidden: true };
    },

    // ---- notifications on this device (js/push.js) ----
    // Home Assistant's "HTML5 Push Notifications" integration. Its public key
    // signs the browser's push subscription; registering makes a notify entity.
    // Not set up yet: Evra sets it up by itself (setUpHtml5 below), then asks again.
    async pushKey() {
      const ask = () => send({ type: 'notify/html5/appkey' });
      try {
        return await ask();
      } catch (e) {
        if (!/unknown command/i.test(e.message)) throw e;
      }
      await setUpHtml5();
      // The integration needs a moment to start before it answers.
      for (let i = 0; i < 10; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        try { return await ask(); } catch (e) { if (!/unknown command/i.test(e.message)) throw e; }
      }
      throw new Error('Home Assistant bildirim hizmetini kurdu ama henüz başlatmadı; bir dakika sonra tekrar deneyin');
    },
    pushRegister(subscription, name) {
      const browser = /firefox/i.test(navigator.userAgent) ? 'firefox' : 'chrome'; // the only two Home Assistant accepts
      return rest('POST', 'notify.html5', { subscription, browser, name });
    },
    pushUnregister(subscription) { return rest('DELETE', 'notify.html5', { subscription }); },
    // ---- Settings › Güncellemeler and Sistem (js/views/system.js) ----
    currentUser() { return send({ type: 'auth/current_user' }); },
    releaseNotes(entityId) { return send({ type: 'update/release_notes', entity_id: entityId }, 30000); },
    checkConfig() { return rest('POST', 'config/core/check_config'); },
    // Asks the Supervisor to look for new versions (Home Assistant OS), and each update entity.
    async refreshUpdates(ids = []) {
      let asked = false;
      try { await send({ type: 'supervisor/api', endpoint: '/refresh_updates', method: 'post' }, 60000); asked = true; } catch { /* not Home Assistant OS */ }
      if (ids.length) {
        try { await send({ type: 'call_service', domain: 'homeassistant', service: 'update_entity', target: { entity_id: ids } }, 60000); asked = true; } catch { /* the Supervisor one is enough */ }
      }
      if (!asked) throw new Error('Home Assistant kontrol edemedi');
    },
    // Versions and disk from the Supervisor (Home Assistant OS); null elsewhere.
    async systemInfo() {
      const api = (endpoint) => send({ type: 'supervisor/api', endpoint, method: 'get' }).catch(() => null);
      const [core, os, host] = await Promise.all([api('/core/info'), api('/os/info'), api('/host/info')]);
      if (!core && !os && !host) return null;
      return { core: core?.version, os: os?.version, board: os?.board, disk_total: host?.disk_total, disk_used: host?.disk_used };
    },
    // The Pi's processor temperature sensor (System Monitor integration). With setup=true it adds the
    // integration and switches the sensor on when needed (needs an admin login). Returns the entity id or null.
    async piTempSensor(setup = false) {
      const isTemp = (e) => e.platform === 'systemmonitor' && /processor_temperature|cpu_temp/i.test(`${e.unique_id} ${e.entity_id}`);
      const list = async () => (await send({ type: 'config/entity_registry/list' })) || [];
      let e = (await list()).find(isTemp);
      if (e && !e.disabled_by) return e.entity_id;
      if (!setup) return null;
      if (!e) {
        const flow = await rest('POST', 'config/config_entries/flow', { handler: 'systemmonitor', show_advanced_options: false });
        // A form with nothing to fill in; "already_configured" means it was there already.
        if (flow.type === 'form') await rest('POST', `config/config_entries/flow/${flow.flow_id}`, {});
        for (let i = 0; i < 10 && !e; i++) {
          await new Promise((r) => setTimeout(r, 1000));
          e = (await list()).find(isTemp);
        }
        if (!e) throw new Error('Bu cihaz işlemci sıcaklığını bildirmiyor');
        if (!e.disabled_by) return e.entity_id;
      }
      await send({ type: 'config/entity_registry/update', entity_id: e.entity_id, disabled_by: null });
      if (e.config_entry_id) {
        try { await rest('POST', `config/config_entries/entry/${e.config_entry_id}/reload`); } catch { /* Home Assistant reloads it by itself in 30 s */ }
      }
      return e.entity_id;
    },
    // ---- ad blocking for the whole home: AdGuard Home on the Pi (js/views/adblock.js) ----
    // The add-on (Home Assistant Community Add-ons, slug a0d7b954_adguard) answers the home's DNS;
    // Home Assistant's AdGuard integration gives the on/off switch and the counts.
    async adblockStatus() {
      const api = (endpoint) => send({ type: 'supervisor/api', endpoint, method: 'get' }, 20000);
      let addon = null, supervisor = true;
      try { addon = await api('/addons/a0d7b954_adguard/info'); } catch (e) {
        if (/not.*found|unknown|404/i.test(e.message)) addon = null; else supervisor = false;
      }
      const all = await send({ type: 'config_entries/get' });
      const entry = (all || []).find((x) => x.domain === 'adguard') || null;
      const reg = entry ? (await send({ type: 'config/entity_registry/list' })).filter((x) => x.platform === 'adguard') : [];
      const find = (re, d) => reg.find((x) => x.entity_id.startsWith(`${d}.`) && re.test(`${x.unique_id} ${x.entity_id}`))?.entity_id || null;
      const net = await send({ type: 'network' }).catch(() => null);
      const a = (net?.adapters || []).find((x) => x.default && x.ipv4?.length) || (net?.adapters || []).find((x) => x.ipv4?.length);
      return {
        supervisor,
        installed: Boolean(addon && addon.version),
        running: addon?.state === 'started',
        entry: Boolean(entry),
        protection: find(/protection/, 'switch'),
        safeSearch: find(/safe_?search/, 'switch'),
        blocked: find(/blocked(?!_ratio|_percentage)|ads_blocked/, 'sensor'),
        ratio: find(/ratio|percentage/, 'sensor'),
        queries: find(/dns_queries(?!_blocked)/, 'sensor'),
        ip: a?.ipv4?.[0]?.address || null,
      };
    },
    async setUpAdblock() {
      const post = (endpoint, timeout = 600000) => send({ type: 'supervisor/api', endpoint, method: 'post' }, timeout);
      let st = await this.adblockStatus();
      if (!st.supervisor) throw new Error('Bu yalnızca Ana Sistemde (Home Assistant OS) çalışır');
      if (!st.installed) await post('/store/addons/a0d7b954_adguard/install');
      if (!st.running) {
        await post('/addons/a0d7b954_adguard/start', 120000);
      }
      // Home Assistant finds the add-on by itself and asks to add the integration: say yes.
      for (let i = 0; i < 20 && !(await this.adblockStatus()).entry; i++) {
        const flows = await send({ type: 'config_entries/flow/progress' }).catch(() => []);
        const f = (flows || []).find((x) => x.handler === 'adguard');
        if (f) { try { await rest('POST', `config/config_entries/flow/${f.flow_id}`, {}); } catch { /* next round */ } }
        await new Promise((r) => setTimeout(r, 3000));
      }
      st = await this.adblockStatus();
      if (!st.entry) throw new Error('AdGuard çalışıyor ama Home Assistant ona henüz bağlanmadı; Ayarlar → Cihazlar ve hizmetler’de "Keşfedildi" altındaki AdGuard’ı onaylayın');
      return st;
    },

    // ---- who is home: phones on the home Wi-Fi (js/presence.js) ----
    // Home Assistant's network scanner (nmap_tracker) looks for the phones on the home network
    // every few minutes; a phone on the Wi-Fi is "home", gone for 10 minutes is "away". Each
    // phone belongs to a person (Home Assistant's person.*), which automations use.
    async presenceEntry() {
      const all = await send({ type: 'config_entries/get' });
      return (all || []).find((e) => e.domain === 'nmap_tracker') || null;
    },
    async setUpPresence() {
      // A form's fields with their defaults, and ours on top (only the fields the form has).
      const fill = (schema, mine) => Object.fromEntries((schema || []).flatMap((f) => (
        f.name in mine ? [[f.name, mine[f.name]]] : 'default' in f ? [[f.name, f.default]] : [])));
      let entry = await this.presenceEntry();
      if (!entry) {
        const hosts = homeSubnet(await send({ type: 'network' }).catch(() => null));
        if (!hosts) throw new Error('Ev ağının adresi bulunamadı');
        const flow = await rest('POST', 'config/config_entries/flow', { handler: 'nmap_tracker', show_advanced_options: false });
        if (flow.type === 'abort') throw new Error(`Home Assistant: ${flow.reason}`);
        const done = await rest('POST', `config/config_entries/flow/${flow.flow_id}`, fill(flow.data_schema, { hosts }));
        if (done.type !== 'create_entry') {
          try { await rest('DELETE', `config/config_entries/flow/${flow.flow_id}`); } catch { /* it times out */ }
          throw new Error(done.errors ? Object.values(done.errors).join(', ') : 'ağ tarayıcısı kurulamadı');
        }
        entry = await this.presenceEntry();
      }
      // Away only after 20 minutes without the phone: a sleeping iPhone drops off the Wi-Fi now and then.
      try { await this.setPresenceAwayDelay(1200); } catch { /* shown and changeable in the card */ }
      return entry;
    },
    // How long a phone must be gone before its person counts as away (the scanner's "consider_home").
    // Read from, and written through, the scanner's own options form, whatever shape the field has.
    async presenceAwayDelay() {
      const entry = await this.presenceEntry();
      if (!entry) return null;
      const o = await rest('POST', 'config/config_entries/options/flow', { handler: entry.entry_id });
      try { await rest('DELETE', `config/config_entries/options/flow/${o.flow_id}`); } catch { /* times out */ }
      const f = (o.data_schema || []).find((x) => x.name === 'consider_home');
      const v = f?.default ?? f?.description?.suggested_value;
      if (v == null) return null;
      if (typeof v === 'number') return v;
      if (typeof v === 'object') return (v.hours || 0) * 3600 + (v.minutes || 0) * 60 + (v.seconds || 0);
      return null;
    },
    async setPresenceAwayDelay(seconds) {
      const entry = await this.presenceEntry();
      if (!entry) throw new Error('Telefon taraması kurulu değil');
      const o = await rest('POST', 'config/config_entries/options/flow', { handler: entry.entry_id });
      if (o.type !== 'form') throw new Error('Home Assistant ayar formunu açmadı');
      const data = {};
      for (const f of o.data_schema || []) {
        if (f.name === 'consider_home') {
          // A plain number of seconds, or a duration ({ hours, minutes, seconds }).
          const isDuration = f.type === 'positive_time_period_dict' || f.selector?.duration || typeof f.default === 'object';
          data[f.name] = isDuration ? { hours: Math.floor(seconds / 3600), minutes: Math.floor((seconds % 3600) / 60), seconds: seconds % 60 } : seconds;
        } else if ('default' in f) data[f.name] = f.default;
        else if (f.description?.suggested_value != null) data[f.name] = f.description.suggested_value;
      }
      if (!('consider_home' in data)) {
        try { await rest('DELETE', `config/config_entries/options/flow/${o.flow_id}`); } catch { /* times out */ }
        throw new Error('Bu Home Assistant sürümünde bu ayar yok');
      }
      const done = await rest('POST', `config/config_entries/options/flow/${o.flow_id}`, data);
      if (done.type !== 'create_entry') throw new Error(done.errors ? Object.values(done.errors).join(', ') : 'kaydedilemedi');
    },

    // The devices the scanner has seen, newest first, and the people.
    // The devices the scanner has seen, with what we know of them: the maker of the network card
    // (Apple, Samsung…), whether the address is a phone's private one, and whether another integration
    // already knows it (a smart-home device). Whether it's on the Wi-Fi now comes from its state (js/presence.js).
    async presenceCandidates() {
      const [reg, devs, people] = await Promise.all([
        send({ type: 'config/entity_registry/list' }), send({ type: 'config/device_registry/list' }), send({ type: 'person/list' })]);
      const devById = new Map((devs || []).map((d) => [d.id, d]));
      // MAC addresses of devices other integrations already know (a Tapo bulb, a camera…).
      const known = new Set();
      for (const d of devs || []) {
        const fromScanner = (reg || []).some((e) => e.device_id === d.id && e.platform === 'nmap_tracker');
        if (fromScanner) continue;
        for (const [kind, value] of d.connections || []) if (kind === 'mac') known.add(String(value).toLowerCase());
      }
      const trackers = (reg || []).filter((e) => e.platform === 'nmap_tracker' && e.entity_id.startsWith('device_tracker.'))
        .map((e) => {
          const d = devById.get(e.device_id) || {};
          const mac = String(e.unique_id || (d.connections || []).find(([k]) => k === 'mac')?.[1] || '').toLowerCase();
          const host = e.original_name && e.original_name.toLowerCase() !== mac ? e.original_name : '';
          return {
            entity_id: e.entity_id, mac, disabled: Boolean(e.disabled_by),
            name: e.name || d.name_by_user || host || '',
            maker: d.manufacturer && !/unknown/i.test(d.manufacturer) ? d.manufacturer : '',
            // A locally administered address (2nd hex digit 2, 6, A or E): a phone's private Wi-Fi address.
            private: /^[0-9a-f][26ae]:/.test(mac),
            created: e.created_at ? e.created_at * 1000 : null,
            smart: known.has(mac),
          };
        });
      // Phones with the Home Assistant app: their own device tracker, named after the phone.
      const apps = (reg || []).filter((e) => e.platform === 'mobile_app' && e.entity_id.startsWith('device_tracker.') && !e.disabled_by)
        .map((e) => {
          const d = devById.get(e.device_id) || {};
          return { entity_id: e.entity_id, name: d.name_by_user || d.name || e.original_name || e.entity_id.slice(15), model: [d.manufacturer, d.model].filter(Boolean).join(' ') };
        });
      return { trackers, apps, people: people?.storage || [] };
    },
    // Switches the scanner's devices on (Home Assistant adds them switched off), so the list can
    // show which ones are on the Wi-Fi right now. Phones and unknown devices only.
    async presenceShowAll(ids) {
      const reg = await send({ type: 'config/entity_registry/list' });
      let changed = 0;
      for (const id of ids.slice(0, 60)) {
        const e = reg.find((x) => x.entity_id === id);
        if (e?.disabled_by === 'integration') { await send({ type: 'config/entity_registry/update', entity_id: id, disabled_by: null }); changed++; }
      }
      if (changed) {
        const entry = await this.presenceEntry();
        if (entry) { try { await rest('POST', `config/config_entries/entry/${entry.entry_id}/reload`); } catch { /* reloads by itself */ } }
      }
      return changed;
    },
    // Gives a phone to a person ({ id } of an existing one, or { name } for a new one).
    async assignPhone(trackerId, person) {
      const e = (await send({ type: 'config/entity_registry/list' })).find((x) => x.entity_id === trackerId);
      if (e?.disabled_by) await send({ type: 'config/entity_registry/update', entity_id: trackerId, disabled_by: null });
      const { storage = [] } = await send({ type: 'person/list' });
      for (const p of storage) {
        if (p.id !== person.id && (p.device_trackers || []).includes(trackerId)) {
          await send({ type: 'person/update', person_id: p.id, device_trackers: p.device_trackers.filter((t) => t !== trackerId) });
        }
      }
      const mine = storage.find((p) => p.id === person.id);
      if (mine) await send({ type: 'person/update', person_id: mine.id, device_trackers: [...new Set([...(mine.device_trackers || []), trackerId])] });
      else await send({ type: 'person/create', name: String(person.name || '').trim() || 'Kişi', device_trackers: [trackerId] });
      // A switched-on scanner entity comes alive when the scanner reloads.
      const entry = await this.presenceEntry();
      if (entry && e?.disabled_by) { try { await rest('POST', `config/config_entries/entry/${entry.entry_id}/reload`); } catch { /* reloads by itself */ } }
    },
    // Removes a Home Assistant app phone (its mobile_app connection) from Home Assistant.
    async removeAppPhone(trackerId) {
      await this.unassignPhone(trackerId).catch(() => {});
      const reg = await send({ type: 'config/entity_registry/list' });
      const e = reg.find((x) => x.entity_id === trackerId);
      if (!e?.device_id) throw new Error('telefon bulunamadı');
      const dev = (await send({ type: 'config/device_registry/list' })).find((d) => d.id === e.device_id);
      const all = await send({ type: 'config_entries/get' });
      const entries = (dev?.config_entries || []).filter((id) => (all || []).some((x) => x.entry_id === id && x.domain === 'mobile_app'));
      if (!entries.length) throw new Error('bu telefonun Home Assistant uygulaması bağlantısı bulunamadı');
      for (const id of entries) await rest('DELETE', `config/config_entries/entry/${id}`);
    },
    async unassignPhone(trackerId) {
      const { storage = [] } = await send({ type: 'person/list' });
      for (const p of storage) {
        if ((p.device_trackers || []).includes(trackerId)) {
          await send({ type: 'person/update', person_id: p.id, device_trackers: p.device_trackers.filter((t) => t !== trackerId) });
        }
      }
    },
    async rescanPresence() {
      const entry = await this.presenceEntry();
      if (entry) await rest('POST', `config/config_entries/entry/${entry.entry_id}/reload`);
    },
    // Zigbee (ZHA): every device's signal (lqi, rssi), last seen and whether it carries the network.
    // ---- cameras' live picture over WebRTC (Home Assistant 2024.11+, its built-in go2rtc) ----
    cameraCapabilities(entityId) { return send({ type: 'camera/capabilities', entity_id: entityId }); },
    webrtcConfig(entityId) { return send({ type: 'camera/webrtc/get_client_config', entity_id: entityId }); },
    // "Hey <name>" heard by Home Assistant's wake word engine (openWakeWord on the Pi), for devices
    // whose browser has no speech recognition (wall panels): an Assist pipeline run that stops after
    // the wake word stage. send(pcm) takes 16 kHz 16-bit mono chunks; result resolves to
    // { woken } or { error, code }. Audio goes as binary messages: the run's handler id, then the PCM.
    wakeWordRun() {
      let handler = null;
      const early = [];
      let done;
      const result = new Promise((r) => { done = r; });
      const bin = (pcm) => {
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        const b = new Uint8Array(pcm.byteLength + 1);
        b[0] = handler;
        b.set(new Uint8Array(pcm), 1);
        ws.send(b);
      };
      const sub = subscribe({ type: 'assist_pipeline/run', start_stage: 'wake_word', end_stage: 'wake_word', input: { sample_rate: 16000, timeout: 3600 } }, (ev) => {
        if (ev?.type === 'run-start') {
          handler = ev.data?.runner_data?.stt_binary_handler_id ?? null;
          if (handler !== null) early.splice(0).forEach(bin);
        } else if (ev?.type === 'wake_word-end') {
          const out = ev.data?.wake_word_output;
          done({ woken: Boolean(out && Object.keys(out).length) });
        } else if (ev?.type === 'error') {
          done({ error: ev.data?.message || ev.data?.code || 'hata', code: ev.data?.code || '' });
        } else if (ev?.type === 'run-end') {
          done({ woken: false });
        }
      });
      sub.ready.catch((e) => done({ error: e.message, code: 'request' }));
      return {
        result,
        send(pcm) { if (handler === null) { if (early.length < 30) early.push(pcm); } else bin(pcm); },
        end() {
          if (handler !== null && ws?.readyState === WebSocket.OPEN) ws.send(new Uint8Array([handler])); // empty audio = the end
          sub.close();
          done({ woken: false });
        },
      };
    },
    // A to-do list's items (the shopping list on the wall panel, js/panel.js): [{ uid, summary, status }].
    todoItems(entityId) { return send({ type: 'todo/item/list', entity_id: entityId }).then((r) => r?.items || []); },
    webrtcOffer(entityId, offer, onEvent) { return subscribe({ type: 'camera/webrtc/offer', entity_id: entityId, offer }, onEvent); },
    webrtcCandidate(entityId, sessionId, candidate) { return send({ type: 'camera/webrtc/candidate', entity_id: entityId, session_id: sessionId, candidate }); },
    // Switches on entities an integration keeps off at first, then reloads their integrations.
    async enableEntities(ids) {
      const reg = await send({ type: 'config/entity_registry/list' });
      const entries = new Set();
      let changed = 0;
      for (const id of ids.slice(0, 60)) {
        const e = reg.find((x) => x.entity_id === id);
        if (e?.disabled_by === 'integration') {
          await send({ type: 'config/entity_registry/update', entity_id: id, disabled_by: null });
          if (e.config_entry_id) entries.add(e.config_entry_id);
          changed++;
        }
      }
      for (const entry of entries) { try { await rest('POST', `config/config_entries/entry/${entry}/reload`); } catch { /* reloads by itself */ } }
      return changed;
    },
    // A camera's current still picture (JPEG), through Home Assistant.
    async cameraImage(entityId) {
      const res = await authedFetch(`${hassUrl}/api/camera_proxy/${entityId}`);
      if (!res.ok) throw new Error(`${res.status}`);
      return res.blob();
    },
    // A photo taken in the app, saved next to the recordings (needs an admin login).
    async uploadMedia(folderId, blob, name) {
      const fd = new FormData();
      fd.append('media_content_id', folderId);
      fd.append('file', blob, name);
      const res = await authedFetch(`${hassUrl}/api/media_source/local_source/upload`, { method: 'POST', body: fd });
      if (!res.ok) {
        let msg = `${res.status}`;
        try { const j = await res.json(); msg = j.message || msg; } catch { /* not JSON */ }
        throw new Error(msg);
      }
      return res.json();
    },
    // ---- cameras' saved clips and photos (views/cameras.js): Home Assistant's media sources ----
    browseMedia(id) { return send({ type: 'media_source/browse_media', media_content_id: id }, 20000); },
    async resolveMedia(id) {
      const r = await send({ type: 'media_source/resolve_media', media_content_id: id, expires: 3600 });
      return { ...r, url: /^https?:/.test(r.url) ? r.url : hassUrl + r.url };
    },
    removeMedia(id) { return send({ type: 'media_source/local_source/remove', media_content_id: id }); },
    async zhaDevices() { return (await send({ type: 'zha/devices' }, 20000)) || []; },
    async zigbeeChannel() {
      const r = await send({ type: 'zha/network/settings' }, 10000);
      return r?.settings?.network_info?.channel ?? null;
    },
    // Home Assistant's log (Settings › System › Logs): errors and warnings, newest first.
    async systemLog() { return (await send({ type: 'system_log/list' })) || []; },
    // A phone registered just now gets its notify entity when the integration (re)loads.
    async reloadPush() {
      const all = await send({ type: 'config_entries/get' });
      for (const e of (all || []).filter((x) => x.domain === 'html5')) {
        try { await rest('POST', `config/config_entries/entry/${e.entry_id}/reload`); } catch {
          await send({ type: 'call_service', domain: 'homeassistant', service: 'reload_config_entry', service_data: { entry_id: e.entry_id } }, 30000);
        }
      }
    },

    // ---- pairing ----
    permitJoin(seconds) {
      return send({ type: 'call_service', domain: 'zha', service: 'permit', service_data: { duration: seconds } });
    },
    stopJoin() {
      return send({ type: 'call_service', domain: 'zha', service: 'permit', service_data: { duration: 0 } }).catch(() => {});
    },
    flowStart(handler) {
      return rest('POST', 'config/config_entries/flow', { handler, show_advanced_options: false });
    },
    flowSubmit(flowId, data) {
      return rest('POST', `config/config_entries/flow/${flowId}`, data);
    },
    flowAbort(flowId) {
      return rest('DELETE', `config/config_entries/flow/${flowId}`).catch(() => {});
    },
    // An integration's options ("Configure"), and reloading it so new options apply.
    optionsFlowStart(entryId) {
      return rest('POST', 'config/config_entries/options/flow', { handler: entryId, show_advanced_options: true });
    },
    optionsFlowSubmit(flowId, data) {
      return rest('POST', `config/config_entries/options/flow/${flowId}`, data);
    },
    optionsFlowAbort(flowId) {
      return rest('DELETE', `config/config_entries/options/flow/${flowId}`).catch(() => {});
    },
    reloadEntry(entryId) {
      return rest('POST', `config/config_entries/entry/${entryId}/reload`);
    },
    // Where a setup stands now: after a progress step, a sign-in in another tab,
    // or to continue one Home Assistant started itself.
    flowGet(flowId) {
      return rest('GET', `config/config_entries/flow/${flowId}`);
    },
    // Setups waiting because Home Assistant found a device on the network by itself.
    async flowProgress(handler) {
      const all = await send({ type: 'config_entries/flow/progress' });
      return (all || []).filter((f) => f.handler === handler);
    },
    // HACS, the community store (when it's installed): its list of integrations, and
    // downloading one (Home Assistant then needs a restart to load it). Admin only.
    hacsRepos() { return send({ type: 'hacs/repositories/list' }, 30000); },
    hacsDownload(id, version) { return send({ type: 'hacs/repository/download', repository: String(id), ...(version ? { version } : {}) }, 120000); },
    restartHomeAssistant() { return send({ type: 'call_service', domain: 'homeassistant', service: 'restart', service_data: {} }, 10000).catch(() => {}); },
    // The integration's own texts for its setup: step titles and descriptions, field
    // names and help, errors and stop reasons (keys like component.<domain>.config.…).
    async flowTranslations(domain) {
      const r = await send({ type: 'frontend/get_translations', language: 'tr', category: 'config', integration: [domain] });
      return r?.resources || {};
    },
    matterCommission(code) {
      return send({ type: 'matter/commission', code }, 120000);
    },
    integrationUrl(domain) {
      return `${hassUrl}/config/integrations/dashboard/add?domain=${encodeURIComponent(domain)}`;
    },
  };
}
