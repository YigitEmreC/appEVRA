// "Evde varmış gibi göster" (Settings › Ev): while nobody is home, the home looks lived in.
// In the evening the lights go on and off at random times and are all off by around midnight;
// the curtains open in the morning and close at sunset. One Home Assistant automation
// (evra_away_sim), so it runs on the Pi with the app closed and the phones away.
// "Nobody home" is Home Assistant's people (js/presence.js, phones on the home Wi-Fi); a home
// without them counts as empty, so the switch alone decides.

import { store, tileDevices, deviceEntities } from './store.js';
import { h, toast } from './util.js';
import { card, toggle } from './components.js';
import { LIGHTS } from './device-rules.js';

export const SIM_ID = 'evra_away_sim';
const exists = () => store.all('automation').some((a) => a.attributes?.id === SIM_ID);

/** The lights and curtains it moves: every light, and every curtain or curtain group (not a group's members twice). */
export function simTargets() {
  const ids = tileDevices().flatMap((d) => deviceEntities(d.id).filter((e) => !e.entity_category && !e.hidden_by).map((e) => e.entity_id));
  return {
    lights: [...new Set(ids.filter(LIGHTS))].sort(),
    covers: [...new Set(ids.filter((id) => id.startsWith('cover.')))].sort(),
  };
}

export function simConfig({ lights, covers }) {
  const on = (id) => ({ condition: 'trigger', id });
  const wait = (max) => ({ delay: { minutes: `{{ range(0, ${max}) | random }}` } });
  const coverStep = (svc) => (covers.length ? [{ action: `cover.${svc}`, target: { entity_id: covers }, continue_on_error: true }] : []);
  const lightSteps = (steps) => (lights.length ? steps : []);
  return {
    alias: 'Evra · Evde varmış gibi',
    description: 'Evra uygulaması kurdu (Ayarlar → Ev → Evde varmış gibi göster). Evde kimse yokken ışıkları ve perdeleri evde biri varmış gibi oynatır.',
    mode: 'parallel', max: 5,
    variables: { lights, covers },
    triggers: [
      { trigger: 'time_pattern', minutes: '/20', id: 'tick' },
      { trigger: 'sun', event: 'sunrise', offset: '00:30:00', id: 'morning' },
      { trigger: 'sun', event: 'sunset', id: 'evening' },
      { trigger: 'time', at: '23:30:00', id: 'night' },
    ],
    conditions: [{ condition: 'template', value_template: "{{ states.person | selectattr('state', 'eq', 'home') | list | count == 0 }}" }],
    actions: [{ choose: [
      { conditions: [on('morning')], sequence: [wait(40), ...coverStep('open_cover')] },
      { conditions: [on('evening')], sequence: [...coverStep('close_cover'), ...lightSteps([wait(20), { action: 'homeassistant.turn_on', target: { entity_id: '{{ lights | random }}' } }])] },
      { conditions: [on('night')], sequence: lightSteps([wait(45), { action: 'homeassistant.turn_off', target: { entity_id: lights }, continue_on_error: true }]) },
      // Every 20 minutes between sunset and 23:30, one time in three: a random light flips.
      { conditions: [on('tick'), { condition: 'sun', after: 'sunset' }, { condition: 'time', before: '23:30:00' }, { condition: 'template', value_template: '{{ range(3) | random == 0 }}' }],
        sequence: lightSteps([{ action: 'homeassistant.toggle', target: { entity_id: '{{ lights | random }}' } }]) },
    ] }],
  };
}

export function awayCard(cleanup) {
  const b = () => store.backend;
  const line = h('p', { class: 'muted small' });
  const sw = toggle('Evde varmış gibi göster', async (next) => {
    const t = simTargets();
    if (next && !t.lights.length && !t.covers.length) { toast('Evde ışık ya da perde yok', 'error'); throw new Error('empty'); }
    if (next) await b().saveAutomation(SIM_ID, simConfig(t)); else await b().deleteAutomation(SIM_ID);
    toast(next ? 'Evde kimse yokken ev dolu görünecek' : 'Evde varmış gibi göster: kapalı');
  });
  const paint = () => {
    const t = simTargets();
    sw.set(exists(), !b()?.saveAutomation || store.status.state !== 'connected');
    line.textContent = `${t.lights.length} ışık, ${t.covers.length} perde kullanılır.`;
  };
  let checked = false;
  cleanup.push(store.onStates(paint));
  cleanup.push(store.onRegistry(() => {
    paint();
    // Lights or curtains added since it was switched on: the automation gets them too (once per visit).
    if (checked || !exists() || store.status.state !== 'connected') return;
    checked = true;
    const t = simTargets();
    b()?.fetchAutomationConfig?.(SIM_ID).then((cfg) => {
      const v = cfg?.variables || {};
      if (JSON.stringify([v.lights, v.covers]) !== JSON.stringify([t.lights, t.covers])) return b().saveAutomation(SIM_ID, simConfig(t));
    }).catch(() => {});
  }));
  cleanup.push(store.onStatus(paint));
  return card({ title: 'Tatil: evde varmış gibi', iconName: 'suitcase' },
    h('div', { class: 'setting-row' },
      h('div', { class: 'setting-text' }, h('strong', null, 'Evde varmış gibi göster'),
        h('small', null, 'Evde kimse yokken akşam ışıklar gelişigüzel saatlerde yanıp söner ve gece yarısına doğru hepsi kapanır; perdeler sabah açılır, akşam kapanır. Biri eve gelince durur; açık kaldıkça evde kimsenin olmadığı her akşam çalışır, tatil dönüşü kapatabilirsiniz.')),
      sw),
    line);
}
