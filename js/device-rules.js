// Evra's own settings for a device, on its page ("Akıllı ayarlar"): what we can add on top of the
// device itself, product by product — switch off by itself, stay on, power and "finished" alerts,
// a door left open, a light on motion, temperature / humidity / CO₂ limits, heating off while a
// window is open, a leak closing the water valve, a lock that locks itself.
// Each is one Home Assistant automation (evra_dev_<rule>_<device>), so it works with the app
// closed; its settings ride along in the automation's variables (evra_params) to show them again.
// They stay out of the Automations list (views/automations.js): they belong to the device.

import { store, deviceEntities, deviceName, entityArea, areaName, userDevices, isUserDevice } from './store.js';
import { h, toast } from './util.js';
import { toggle } from './components.js';
import { icon } from './icons.js';
import { notifyActions } from './notify-links.js';
import { kindOf } from './devices/cards.js';

export const RULE_PREFIX = 'evra_dev_';
const domainOf = (id) => id.split('.')[0];
const dc = (id) => store.get(id)?.attributes?.device_class;
const main = (e) => !e.entity_category && !e.hidden_by;

// The entities a rule works with, found on the device.
function parts(d) {
  const ents = deviceEntities(d.id).filter(main).map((e) => e.entity_id);
  const find = (test) => ents.find(test) || null;
  const onOff = find((id) => ['switch', 'light', 'fan', 'siren', 'valve'].includes(domainOf(id)));
  return {
    name: deviceName(d),
    onOff,
    onState: onOff && domainOf(onOff) === 'valve' ? 'open' : 'on',
    power: find((id) => domainOf(id) === 'sensor' && dc(id) === 'power'),
    temp: find((id) => domainOf(id) === 'sensor' && dc(id) === 'temperature'),
    hum: find((id) => domainOf(id) === 'sensor' && dc(id) === 'humidity'),
    co2: find((id) => domainOf(id) === 'sensor' && dc(id) === 'carbon_dioxide'),
    contact: find((id) => domainOf(id) === 'binary_sensor' && ['door', 'window', 'opening', 'garage_door'].includes(dc(id))),
    motion: find((id) => domainOf(id) === 'binary_sensor' && ['motion', 'occupancy', 'presence'].includes(dc(id))),
    alarm: find((id) => domainOf(id) === 'binary_sensor' && ['smoke', 'gas', 'carbon_monoxide', 'moisture'].includes(dc(id))),
    leak: find((id) => domainOf(id) === 'binary_sensor' && dc(id) === 'moisture'),
    lock: find((id) => domainOf(id) === 'lock'),
    climate: find((id) => domainOf(id) === 'climate'),
  };
}

const off = (p) => (domainOf(p.onOff) === 'valve'
  ? { action: 'valve.close_valve', target: { entity_id: p.onOff } }
  : { action: 'homeassistant.turn_off', target: { entity_id: p.onOff } });
const mins = (m) => ({ minutes: Number(m) || 1 });
const nameOf = (id) => store.get(id)?.attributes?.friendly_name || id;

// Only the home's real devices: not Home Assistant's services (AdGuard, backups, the Pi…), nor
// hidden, disabled or settings entities. An entity without a device (a YAML light) counts.
const homeEntity = (id) => {
  const e = store.entities.get(id);
  if (!e) return true;
  if (e.entity_category || e.hidden_by || e.disabled_by) return false;
  return !e.device_id || isUserDevice(store.devices.get(e.device_id));
};
// Pickers' choices: the home's lights, valves and window sensors, the device's own room first.
const choices = (test, d) => [...store.states.values()].filter((s) => test(s.entity_id) && homeEntity(s.entity_id))
  .map((s) => ({ id: s.entity_id, name: nameOf(s.entity_id), room: areaName(entityArea(s.entity_id)) || '' }))
  .sort((a, b) => (entityArea(b.id) === d.area_id) - (entityArea(a.id) === d.area_id) || a.name.localeCompare(b.name, 'tr'));
// Lights, and the switches of wall switches and relays (not a plug's: a kettle isn't a light).
export const LIGHTS = (id) => {
  if (!homeEntity(id)) return false;
  if (domainOf(id) === 'light') return true;
  const e = store.entities.get(id);
  const dev = e && domainOf(id) === 'switch' && store.devices.get(e.device_id);
  return !!dev && ['light', 'relay'].includes(kindOf(dev));
};
const VALVES = (id) => domainOf(id) === 'valve' && homeEntity(id);
const WINDOWS = (id) => domainOf(id) === 'binary_sensor' && ['window', 'door', 'opening'].includes(dc(id));

// Default minutes before switching off, by what the device is.
const AUTO_OFF = { siren: 3, valve: 30, kettle: 15 };

const RULES = [
  {
    id: 'auto_off', title: 'Kendiliğinden kapansın', hint: 'Açık kaldığında belirlediğiniz süre sonra kendiliğinden kapanır (unutulan ütü, ısıtıcı, sulama).',
    when: (p) => !!p.onOff, conflicts: ['keep_on'],
    fields: (p, kind) => [{ key: 'minutes', type: 'number', label: 'Kaç dakika sonra', unit: 'dk', min: 1, max: 1440, def: AUTO_OFF[kind] || 60 }],
    build: (p, v) => ({ triggers: [{ trigger: 'state', entity_id: p.onOff, to: p.onState, for: mins(v.minutes) }], actions: [off(p)] }),
  },
  {
    id: 'keep_on', title: 'Hep açık kalsın', hint: 'Buzdolabı, modem gibi kapanmaması gereken cihazlar: biri kapatırsa 5 saniye sonra yeniden açılır.',
    when: (p, kind) => !!p.onOff && ['plug', 'relay'].includes(kind), conflicts: ['auto_off'], fields: () => [],
    build: (p) => ({ triggers: [{ trigger: 'state', entity_id: p.onOff, to: 'off', for: { seconds: 5 } }], actions: [{ action: 'homeassistant.turn_on', target: { entity_id: p.onOff } }] }),
  },
  {
    id: 'power_high', title: 'Çok güç çekerse haber ver', hint: 'Bir dakikadan uzun belirlediğiniz gücün üstüne çıkarsa telefonlara bildirim gelir.',
    when: (p) => !!p.power,
    fields: () => [{ key: 'watts', type: 'number', label: 'Güç sınırı', unit: 'W', min: 10, max: 4000, def: 2000 }],
    build: (p, v) => ({ triggers: [{ trigger: 'numeric_state', entity_id: p.power, above: Number(v.watts), for: { minutes: 1 } }],
      actions: notifyActions(`${p.name} çok güç çekiyor`, `Şu an {{ states('${p.power}') }} W çekiyor (sınır ${v.watts} W).`) }),
  },
  {
    id: 'cycle_done', title: 'İşi bitince haber ver', hint: 'Çamaşır ya da bulaşık makinesi, kurutucu: çalışıp durunca "bitti" bildirimi gelir.',
    when: (p, kind) => !!p.power && kind === 'plug',
    fields: () => [{ key: 'watts', type: 'number', label: 'Çalışırken en az', unit: 'W', min: 5, max: 2000, def: 50 }],
    build: (p, v) => ({ mode: 'single',
      triggers: [{ trigger: 'numeric_state', entity_id: p.power, above: Number(v.watts), for: { minutes: 3 } }],
      actions: [{ wait_for_trigger: [{ trigger: 'numeric_state', entity_id: p.power, below: 5, for: { minutes: 3 } }], timeout: { hours: 8 }, continue_on_timeout: false },
        ...notifyActions(`${p.name}: iş bitti`, 'Makine durdu, alabilirsiniz.')] }),
  },
  {
    id: 'open_too_long', title: 'Açık kalırsa haber ver', hint: 'Belirlediğiniz süreden uzun açık kalırsa telefonlara bildirim gelir.',
    when: (p) => !!p.contact,
    fields: () => [{ key: 'minutes', type: 'number', label: 'Kaç dakika açık kalırsa', unit: 'dk', min: 1, max: 720, def: 10 }],
    build: (p, v) => ({ triggers: [{ trigger: 'state', entity_id: p.contact, to: 'on', for: mins(v.minutes) }],
      actions: notifyActions(`${p.name} açık kaldı`, `${v.minutes} dakikadır açık.`) }),
  },
  {
    id: 'opened', title: 'Açılınca haber ver', hint: 'Her açılışta telefonlara bildirim gelir; isterseniz yalnızca gece.',
    when: (p) => !!p.contact,
    fields: () => [{ key: 'night', type: 'check', label: 'Yalnızca gece (23:00–07:00)', def: true }],
    build: (p, v) => ({ triggers: [{ trigger: 'state', entity_id: p.contact, from: 'off', to: 'on' }],
      conditions: v.night ? [{ condition: 'time', after: '23:00:00', before: '07:00:00' }] : [],
      actions: notifyActions(`${p.name} açıldı`, '{{ now().strftime("%H:%M") }} itibarıyla açık.') }),
  },
  {
    id: 'motion_light', solo: true, title: 'Hareket olunca ışık yansın', hint: 'Hareket görünce seçtiğiniz ışıklar yanar, hareket bitince belirlediğiniz süre sonra söner.',
    when: (p) => !!p.motion,
    fields: (p, kind, d) => [
      { key: 'lights', type: 'pick', label: 'Yanacak ışıklar', options: () => choices(LIGHTS, d), def: [] },
      { key: 'minutes', type: 'number', label: 'Hareket bitince kaç dakika sonra sönsün', unit: 'dk', min: 1, max: 120, def: 3 },
      { key: 'dark', type: 'check', label: 'Yalnızca hava kararınca', def: true },
    ],
    ready: (v) => (v.lights || []).length > 0,
    build: (p, v) => ({ mode: 'restart',
      triggers: [{ trigger: 'state', entity_id: p.motion, to: 'on' }],
      conditions: v.dark ? [{ condition: 'state', entity_id: 'sun.sun', state: 'below_horizon' }] : [],
      actions: [{ action: 'homeassistant.turn_on', target: { entity_id: v.lights } },
        { wait_for_trigger: [{ trigger: 'state', entity_id: p.motion, to: 'off', for: mins(v.minutes) }] },
        { action: 'homeassistant.turn_off', target: { entity_id: v.lights } }] }),
  },
  {
    id: 'temp_limits', title: 'Sıcaklık sınırı', hint: 'On dakikadan uzun alt sınırın altında ya da üst sınırın üstünde kalırsa haber verir (bebek odası, sera, kiler).',
    when: (p) => !!p.temp,
    fields: () => [
      { key: 'low', type: 'number', label: 'Alt sınır', unit: '°C', min: -20, max: 40, step: 0.5, def: 16 },
      { key: 'high', type: 'number', label: 'Üst sınır', unit: '°C', min: 0, max: 60, step: 0.5, def: 28 },
    ],
    build: (p, v) => ({
      triggers: [{ trigger: 'numeric_state', entity_id: p.temp, below: Number(v.low), for: { minutes: 10 }, id: 'low' },
        { trigger: 'numeric_state', entity_id: p.temp, above: Number(v.high), for: { minutes: 10 }, id: 'high' }],
      actions: notifyActions(`${p.name}: sıcaklık {{ 'düşük' if trigger.id == 'low' else 'yüksek' }}`, `Şu an {{ states('${p.temp}') }} °C.`) }),
  },
  {
    id: 'humidity_high', title: 'Nem yükselirse haber ver', hint: 'Banyo, kiler, yatak odası: on beş dakikadan uzun sınırın üstünde kalırsa havalandırmanız için haber verir.',
    when: (p) => !!p.hum,
    fields: () => [{ key: 'percent', type: 'number', label: 'Nem sınırı', unit: '%', min: 30, max: 95, def: 70 }],
    build: (p, v) => ({ triggers: [{ trigger: 'numeric_state', entity_id: p.hum, above: Number(v.percent), for: { minutes: 15 } }],
      actions: notifyActions(`${p.name}: nem yüksek`, `Nem %{{ states('${p.hum}') }}. Havalandırın; küf riskini azaltır.`) }),
  },
  {
    id: 'co2_high', title: 'Hava ağırlaşınca haber ver', hint: 'Karbondioksit on dakikadan uzun sınırın üstünde kalırsa pencere açmanızı söyler.',
    when: (p) => !!p.co2,
    fields: () => [{ key: 'ppm', type: 'number', label: 'CO₂ sınırı', unit: 'ppm', min: 600, max: 3000, step: 50, def: 1200 }],
    build: (p, v) => ({ triggers: [{ trigger: 'numeric_state', entity_id: p.co2, above: Number(v.ppm), for: { minutes: 10 } }],
      actions: notifyActions(`${p.name}: hava ağırlaştı`, `CO₂ {{ states('${p.co2}') }} ppm. Biraz pencere açın.`) }),
  },
  {
    id: 'alarm_notify', title: 'Algılayınca herkese haber ver', hint: 'Evde kimse olmasa da bütün telefonlara hemen bildirim gider.',
    when: (p) => !!p.alarm, fields: () => [],
    build: (p) => ({ triggers: [{ trigger: 'state', entity_id: p.alarm, from: 'off', to: 'on' }],
      actions: notifyActions(`⚠ ${p.name}`, `${p.name} alarm veriyor. Hemen kontrol edin.`) }),
  },
  {
    id: 'leak_valve', title: 'Su kaçağında vanayı kapat', hint: 'Su algılanınca seçtiğiniz ana vana kendiliğinden kapanır ve haber verir.',
    when: (p) => !!p.leak && [...store.states.keys()].some(VALVES),
    fields: (p, kind, d) => [{ key: 'valves', type: 'pick', label: 'Kapanacak vana', options: () => choices(VALVES, d), def: [] }],
    ready: (v) => (v.valves || []).length > 0,
    build: (p, v) => ({ triggers: [{ trigger: 'state', entity_id: p.leak, from: 'off', to: 'on' }],
      actions: [{ action: 'valve.close_valve', target: { entity_id: v.valves }, continue_on_error: true },
        ...notifyActions(`💧 ${p.name}: su kaçağı`, 'Ana vana kapatıldı. Kaçağı kontrol edin.')] }),
  },
  {
    id: 'climate_window', solo: true, title: 'Pencere açılınca kapansın', hint: 'Isıtma ya da klima: seçtiğiniz pencere bir dakikadan uzun açık kalırsa kapanır, pencere kapanınca eski ayarına döner.',
    when: (p) => !!p.climate,
    fields: (p, kind, d) => [{ key: 'windows', type: 'pick', label: 'Pencere sensörü', options: () => choices(WINDOWS, d), def: [] }],
    ready: (v) => (v.windows || []).length > 0,
    build: (p, v, slug) => ({ mode: 'queued',
      triggers: [{ trigger: 'state', entity_id: v.windows, to: 'on', for: { minutes: 1 }, id: 'open' },
        { trigger: 'state', entity_id: v.windows, to: 'off', for: { minutes: 1 }, id: 'shut' }],
      actions: [{ choose: [
        { conditions: [{ condition: 'trigger', id: 'open' }, { condition: 'template', value_template: `{{ not is_state('${p.climate}', 'off') }}` }],
          sequence: [{ action: 'scene.create', data: { scene_id: `evra_snap_${slug}`, snapshot_entities: [p.climate] } },
            { action: 'climate.turn_off', target: { entity_id: p.climate }, continue_on_error: true }] },
        { conditions: [{ condition: 'trigger', id: 'shut' }, { condition: 'template', value_template: `{% set w = ${JSON.stringify(v.windows)} %}{{ w | select('is_state', 'on') | list | count == 0 }}` }],
          sequence: [{ action: 'scene.turn_on', target: { entity_id: `scene.evra_snap_${slug}` }, continue_on_error: true }] },
      ] }] }),
  },
  {
    id: 'auto_lock', title: 'Açık kalırsa kendiliğinden kilitlensin', hint: 'Kilit belirlediğiniz süreden uzun açık kalırsa kendiliğinden kilitlenir.',
    when: (p) => !!p.lock,
    fields: () => [{ key: 'minutes', type: 'number', label: 'Kaç dakika sonra', unit: 'dk', min: 1, max: 120, def: 5 }],
    build: (p, v) => ({ triggers: [{ trigger: 'state', entity_id: p.lock, to: 'unlocked', for: mins(v.minutes) }],
      actions: [{ action: 'lock.lock', target: { entity_id: p.lock } }] }),
  },
];

const slugOf = (d) => d.id.replace(/\W/g, '_').toLowerCase();
const ruleId = (rule, d) => `${RULE_PREFIX}${rule.id}_${slugOf(d)}`;
const exists = (id) => store.all('automation').some((a) => a.attributes?.id === id);
const defaults = (fields) => Object.fromEntries(fields.map((f) => [f.key, f.def]));

/** The automation for one rule (exported for the self-check). */
export function ruleConfig(rule, d, kind, values) {
  const p = parts(d);
  const v = { ...defaults(rule.fields(p, kind, d)), ...values };
  const built = rule.build(p, v, slugOf(d));
  return {
    alias: `Evra · ${p.name}: ${rule.title}`,
    description: 'Evra uygulaması cihazın sayfasından kurdu (Akıllı ayarlar). Değiştirmek için oradan açın.',
    mode: built.mode || 'single', max_exceeded: 'silent',
    variables: { evra_params: v },
    triggers: built.triggers, conditions: built.conditions || [], actions: built.actions,
  };
}

/** The rules that fit a device of this kind. */
export function rulesFor(d, kind) {
  const p = parts(d);
  return RULES.filter((r) => r.when(p, kind));
}

/** The "Akıllı ayarlar" rows for a device page, or null when nothing fits. */
export function deviceRules(d, kind) {
  const b = store.backend;
  if (!b?.saveAutomation) return null;
  const list = rulesFor(d, kind);
  if (!list.length) return null;
  const p = parts(d);
  const rows = new Map();
  const save = async (rule, values, on) => {
    const id = ruleId(rule, d);
    if (!on) { if (exists(id)) await b.deleteAutomation(id); return; }
    if (rule.ready && !rule.ready(values)) { toast('Önce seçimi yapın', 'error'); throw new Error('not ready'); }
    for (const other of rule.conflicts || []) {
      const r = rows.get(other);
      if (r?.on()) { await b.deleteAutomation(ruleId(r.rule, d)).catch(() => {}); r.set(false); }
    }
    await b.saveAutomation(id, ruleConfig(rule, d, kind, values));
  };

  const out = list.map((rule) => {
    const fields = rule.fields(p, kind, d);
    const values = defaults(fields);
    let on = exists(ruleId(rule, d));
    const body = h('div', { class: 'rule-fields', hidden: !on });
    const sw = toggle(rule.title, async (next) => {
      try {
        await save(rule, values, next);
        on = next; body.hidden = !on;
        toast(next ? `${rule.title}: açık` : `${rule.title}: kapalı`);
      } catch (e) {
        if (e.message !== 'not ready') toast(`Kaydedilemedi: ${e.message}`, 'error');
        if (next && rule.ready && !rule.ready(values)) { body.hidden = false; }
        throw e;
      }
    });
    sw.set(on);
    // Changing a value of a rule that's on saves it at once.
    const changed = () => { if (on) save(rule, values, true).then(() => toast('Kaydedildi')).catch((e) => toast(`Kaydedilemedi: ${e.message}`, 'error')); };
    const inputs = fields.map((f) => fieldEl(f, values, changed));
    body.append(...inputs.map((x) => x.el));
    // The same setting, with these values, on every other device of this kind that can take it.
    const others = rule.solo ? [] : userDevices().filter((x) => x.id !== d.id && kindOf(x) === kind && rule.when(parts(x), kind));
    if (others.length) {
      const bulk = h('button', { class: 'btn small ghost rule-bulk', type: 'button' }, icon('copy', 14), `Aynı türdeki ${others.length} cihaza da uygula`);
      bulk.addEventListener('click', async () => {
        if (!confirm(`"${rule.title}" bu ayarlarla şu cihazlara da uygulansın mı?\n\n${others.map(deviceName).join(', ')}`)) return;
        bulk.disabled = true;
        let ok = 0;
        for (const x of others) {
          try {
            for (const c of rule.conflicts || []) {
              const cid = `${RULE_PREFIX}${c}_${slugOf(x)}`;
              if (exists(cid)) await b.deleteAutomation(cid);
            }
            await b.saveAutomation(ruleId(rule, x), ruleConfig(rule, x, kind, values));
            ok++;
          } catch { /* the next one */ }
        }
        bulk.disabled = false;
        toast(ok === others.length ? `${ok} cihaza uygulandı` : `${ok}/${others.length} cihaza uygulandı`, ok === others.length ? undefined : 'error');
      });
      body.append(bulk);
    }
    if (on) b.fetchAutomationConfig?.(ruleId(rule, d)).then((cfg) => {
      const saved = cfg?.variables?.evra_params;
      if (!saved) return;
      Object.assign(values, saved);
      inputs.forEach((x) => x.load());
    }).catch(() => {});
    rows.set(rule.id, { rule, on: () => on, set: (v) => { on = v; sw.set(v); body.hidden = !v; } });
    return h('div', { class: 'rule' },
      h('div', { class: 'rule-head' }, h('div', { class: 'rule-text' }, h('strong', null, rule.title), h('small', { class: 'muted' }, rule.hint)), sw),
      body);
  });
  return out;
}

// One setting of a rule: a number with its unit, a tick, or a list of things to tick.
function fieldEl(f, values, changed) {
  if (f.type === 'check') {
    const box = h('input', { type: 'checkbox', checked: !!values[f.key] });
    box.addEventListener('change', () => { values[f.key] = box.checked; changed(); });
    return { el: h('label', { class: 'check-row' }, box, h('span', null, f.label)), load: () => { box.checked = !!values[f.key]; } };
  }
  if (f.type === 'pick') {
    const wrap = h('div', { class: 'rule-pick' });
    const draw = () => {
      const opts = f.options();
      const picked = new Set(values[f.key] || []);
      wrap.replaceChildren(opts.length ? h('div', { class: 'group-pick' }, opts.map((o) => {
        const box = h('input', { type: 'checkbox', checked: picked.has(o.id) });
        box.addEventListener('change', () => {
          if (box.checked) picked.add(o.id); else picked.delete(o.id);
          values[f.key] = [...picked];
          changed();
        });
        return h('label', { class: 'check-row' }, box, h('span', null, o.name, o.room ? h('small', { class: "muted" }, ` · ${o.room}`) : null));
      })) : h('p', { class: 'muted small' }, "Evra'da seçilecek cihaz yok."));
    };
    draw();
    return { el: h('div', { class: 'field' }, h('span', null, f.label), wrap), load: draw };
  }
  const input = h('input', { class: 'input rule-num', type: 'number', inputmode: 'decimal', min: f.min, max: f.max, step: f.step || 1, value: values[f.key], 'aria-label': f.label });
  input.addEventListener('change', () => {
    const v = Number(String(input.value).replace(',', '.'));
    if (!Number.isFinite(v)) { input.value = values[f.key]; return; }
    values[f.key] = Math.min(f.max, Math.max(f.min, v));
    input.value = values[f.key];
    changed();
  });
  return { el: h('label', { class: 'rule-num-row' }, h('span', { class: 'rule-num-label' }, f.label), h('span', { class: 'rule-num-box' }, input, h('span', { class: 'muted' }, f.unit))),
    load: () => { input.value = values[f.key]; } };
}

// ---- for the setup wizard (views/setup.js): the settings worth switching on in every home ----
// A door left open, alarms to everyone, the water valve on a leak, a lock that locks itself,
// stuffy air, and a kettle or siren that switches off by itself.
const RECOMMEND = {
  open_too_long: () => true,
  alarm_notify: () => true,
  leak_valve: () => true,
  auto_lock: () => true,
  co2_high: () => true,
  auto_off: (kind) => kind === 'kettle' || kind === 'siren',
};

/** The recommended settings for a device that aren't on yet: [{ rule, values }]. */
export function recommendedRules(d, kind) {
  return rulesFor(d, kind).filter((r) => RECOMMEND[r.id]?.(kind) && !exists(ruleId(r, d))).map((r) => {
    const values = defaults(r.fields(parts(d), kind, d));
    if (r.id === 'leak_valve') values.valves = [...store.states.keys()].filter(VALVES);
    return { rule: r, values };
  });
}

/** Switches one setting on for a device, with these values. */
export async function applyRule(rule, d, kind, values) {
  const b = store.backend;
  for (const c of rule.conflicts || []) {
    const cid = `${RULE_PREFIX}${c}_${slugOf(d)}`;
    if (exists(cid)) await b.deleteAutomation(cid);
  }
  await b.saveAutomation(ruleId(rule, d), ruleConfig(rule, d, kind, values));
}
