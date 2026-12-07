// "Zamanla" on a device's page: simple times without the automation editor — "every weekday at
// 07:00, open", "every day at 23:30, off". All of a device's times are one Home Assistant
// automation (evra_dev_sched_<device>, hidden from the Automations list like the smart settings),
// so they run with the app closed. The times ride along in its variables (evra_params) to show again.

import { store, deviceEntities } from './store.js';
import { h, toast } from './util.js';
import { icon } from './icons.js';
import { card } from './components.js';
import { RULE_PREFIX } from './device-rules.js';

const DAYS = [['mon', 'Pzt'], ['tue', 'Sal'], ['wed', 'Çar'], ['thu', 'Per'], ['fri', 'Cum'], ['sat', 'Cmt'], ['sun', 'Paz']];
const ALL = DAYS.map((d) => d[0]);
const WEEKDAYS = ALL.slice(0, 5);
const WEEKEND = ALL.slice(5);
const domainOf = (id) => id.split('.')[0];
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

// What the device can be told, by its main entity: [on action, off action, on word, off word].
const ACTIONS = {
  cover: ['cover.open_cover', 'cover.close_cover', 'Aç', 'Kapat'],
  climate: ['climate.turn_on', 'climate.turn_off', 'Aç', 'Kapat'],
  lock: ['lock.lock', 'lock.unlock', 'Kilitle', 'Kilidi aç'],
  valve: ['valve.open_valve', 'valve.close_valve', 'Aç', 'Kapat'],
  light: ['homeassistant.turn_on', 'homeassistant.turn_off', 'Aç', 'Kapat'],
  switch: ['homeassistant.turn_on', 'homeassistant.turn_off', 'Aç', 'Kapat'],
  fan: ['homeassistant.turn_on', 'homeassistant.turn_off', 'Aç', 'Kapat'],
  media_player: ['media_player.turn_on', 'media_player.turn_off', 'Aç', 'Kapat'],
  humidifier: ['homeassistant.turn_on', 'homeassistant.turn_off', 'Aç', 'Kapat'],
};
const ORDER = Object.keys(ACTIONS);

/** The entity a schedule drives on this device, or null when it has nothing to switch. */
export function scheduleTarget(d) {
  if (d.group) return store.get(d.id.slice(2)) ? d.id.slice(2) : null;
  const ids = deviceEntities(d.id).filter((e) => !e.entity_category && !e.hidden_by).map((e) => e.entity_id);
  for (const dom of ORDER) { const id = ids.find((x) => domainOf(x) === dom); if (id) return id; }
  return null;
}

export const daysText = (days) => (same(days, ALL) ? 'Her gün' : same(days, WEEKDAYS) ? 'Hafta içi' : same(days, WEEKEND) ? 'Hafta sonu'
  : DAYS.filter((d) => days.includes(d[0])).map((d) => d[1]).join(', '));

export function scheduleConfig(name, target, entries) {
  const [onA, offA] = ACTIONS[domainOf(target)];
  return {
    alias: `Evra · ${name}: zamanlama`,
    description: 'Evra uygulaması cihazın sayfasından kurdu (Zamanla). Değiştirmek için oradan açın.',
    mode: 'queued', max_exceeded: 'silent',
    variables: { evra_params: { entries } },
    triggers: entries.map((e, i) => ({ trigger: 'time', at: `${e.time}:00`, id: `t${i}` })),
    conditions: [],
    actions: [{ choose: entries.map((e, i) => ({
      conditions: [{ condition: 'trigger', id: `t${i}` }, { condition: 'time', weekday: e.days }],
      sequence: [{ action: e.on ? onA : offA, target: { entity_id: target }, continue_on_error: true }],
    })) }],
  };
}

/** The "Zamanla" card for a device page, or null when the device has nothing to switch. */
export function scheduleCard(d, name) {
  const b = store.backend;
  const target = scheduleTarget(d);
  if (!target || !b?.saveAutomation) return null;
  const [, , onWord, offWord] = ACTIONS[domainOf(target)];
  const id = `${RULE_PREFIX}sched_${d.id.replace(/\W/g, '_').toLowerCase()}`;
  let entries = [];
  const list = h('div', { class: 'sched-list' });

  const save = async (next) => {
    if (next.length) await b.saveAutomation(id, scheduleConfig(name, target, next));
    else if (store.all('automation').some((a) => a.attributes?.id === id)) await b.deleteAutomation(id);
    entries = next;
    paint();
  };
  const paint = () => list.replaceChildren(...(entries.length ? entries.map((e, i) => h('div', { class: 'sched-row' },
    h('strong', { class: 'sched-time' }, e.time),
    h('span', null, daysText(e.days)),
    h('span', { class: `sched-act${e.on ? ' on' : ''}` }, e.on ? onWord : offWord),
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': `${e.time} zamanlamasını sil`, title: 'Sil',
      onclick: () => save(entries.filter((_, j) => j !== i)).then(() => toast('Silindi')).catch((err) => toast(`Olmadı: ${err.message}`, 'error')) }, icon('trash', 16))))
    : [h('p', { class: 'muted small' }, 'Henüz zamanlama yok.')]));

  // The new time: when, which days, what.
  let days = [...ALL];
  let on = true;
  const time = h('input', { class: 'input sched-input', type: 'time', value: '07:00', 'aria-label': 'Saat' });
  const dayRow = h('div', { class: 'sched-days', role: 'group', 'aria-label': 'Günler' });
  const presets = h('div', { class: 'sched-presets' });
  const drawDays = () => {
    dayRow.replaceChildren(...DAYS.map(([k, label]) => h('button', {
      type: 'button', class: `day-chip${days.includes(k) ? ' active' : ''}`, 'aria-pressed': String(days.includes(k)),
      onclick: () => { days = days.includes(k) ? days.filter((x) => x !== k) : ALL.filter((x) => x === k || days.includes(x)); drawDays(); },
    }, label)));
    presets.replaceChildren(...[['Her gün', ALL], ['Hafta içi', WEEKDAYS], ['Hafta sonu', WEEKEND]].map(([label, set]) => h('button', {
      type: 'button', class: `link small${same(days, set) ? ' active' : ''}`, onclick: () => { days = [...set]; drawDays(); },
    }, label)));
  };
  const what = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Ne yapılsın' });
  const drawWhat = () => what.replaceChildren(...[[true, onWord], [false, offWord]].map(([v, label]) => h('button', {
    type: 'button', role: 'radio', 'aria-checked': String(on === v), class: on === v ? 'active' : '', onclick: () => { on = v; drawWhat(); },
  }, label)));
  drawDays();
  drawWhat();
  const add = h('button', { class: 'btn primary', type: 'button' }, icon('plus', 16), 'Ekle');
  add.addEventListener('click', async () => {
    if (!time.value) { toast('Bir saat seçin', 'error'); return; }
    if (!days.length) { toast('En az bir gün seçin', 'error'); return; }
    add.disabled = true;
    const next = [...entries, { time: time.value.slice(0, 5), days: [...days], on }].sort((a, c) => a.time.localeCompare(c.time));
    try { await save(next); toast(`${time.value} · ${daysText(days)} · ${on ? onWord : offWord}: kaydedildi`); } catch (err) { toast(`Kaydedilemedi: ${err.message}`, 'error'); }
    add.disabled = false;
  });

  if (store.all('automation').some((a) => a.attributes?.id === id)) {
    b.fetchAutomationConfig?.(id).then((cfg) => { entries = cfg?.variables?.evra_params?.entries || []; paint(); }).catch(() => {});
  }
  paint();
  return card({ title: 'Zamanla', iconName: 'clock' },
    h('p', { class: 'muted small' }, 'Belirlediğiniz saatlerde kendiliğinden çalışır; uygulama kapalıyken de.'),
    list,
    h('details', { class: 'sched-new' },
      h('summary', null, icon('plus', 14), 'Yeni zamanlama'),
      h('div', { class: 'sched-form' },
        h('label', { class: 'sched-field' }, h('span', null, 'Saat'), time),
        h('div', { class: 'sched-field' }, h('span', null, 'Günler'), dayRow, presets),
        h('div', { class: 'sched-field' }, h('span', null, 'Ne yapsın'), what),
        add)));
}
