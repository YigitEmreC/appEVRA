// Energy: the whole home's use, added up from every plug (or module) that measures power, and
// which devices use the most. No meter at the fuse box needed. Today's and this month's kWh come
// from the plug's own "today" / "this month" sensors when it has them (Tapo), otherwise from Home
// Assistant's statistics of its energy counter (backends/live.js energyUse).
// Below: the total power over time, and the room climate charts when the home has those sensors.

import { HOME } from '../config.js';
import { store, userDevices, deviceEntities, deviceName, areaName } from '../store.js';
import { h, numVal, dec, monthCost } from '../util.js';
import { icon } from '../icons.js';
import { card, lineChart, timeline, toggle } from '../components.js';
import { reportOn, setReportOn } from '../energy-report.js';

const RANGES = [
  { id: '6h', label: '6 h', hours: 6 },
  { id: '24h', label: '24 h', hours: 24 },
  { id: '7d', label: '7 gün', hours: 168 },
];

const dc = (id) => store.get(id)?.attributes?.device_class;
const TODAY = /today|daily|bugun|gunluk/i;
const MONTH = /month|monthly|aylik|bu_ay/i;

/** The home's devices that measure power, with their energy sensors. */
export function meters() {
  return userDevices().map((d) => {
    const ids = deviceEntities(d.id).map((e) => e.entity_id).filter((id) => id.startsWith('sensor.'));
    const power = ids.find((id) => dc(id) === 'power');
    if (!power) return null;
    const energy = ids.filter((id) => dc(id) === 'energy');
    return {
      d, power,
      today: energy.find((id) => TODAY.test(id)) || null,
      month: energy.find((id) => MONTH.test(id)) || null,
      // The running counter, for the statistics (a "today" one also works: it only goes up within the day).
      total: energy.find((id) => !TODAY.test(id) && !MONTH.test(id) && !/week|year|yil|hafta/i.test(id)) || energy.find((id) => TODAY.test(id)) || null,
    };
  }).filter(Boolean);
}

// Adds step series (each [iso, state]) into one: at every change, the sum of everyone's last value.
function sumSeries(data, ids) {
  const ev = ids.flatMap((id) => (data[id] || []).map(([t, s]) => [t, id, parseFloat(s)]))
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const cur = {};
  return ev.map(([t, id, v]) => {
    cur[id] = Number.isFinite(v) ? v : 0;
    return [t, String(Object.values(cur).reduce((a, b) => a + b, 0))];
  });
}

export function renderEnergy(root, cleanup) {
  const tile = (label, iconName, tone) => {
    const value = h('div', { class: 'tile-value' }, '–');
    return { el: h('div', { class: 'tile', style: { '--tone': tone } }, h('div', { class: 'tile-label' }, h('span', { class: 'tile-icon' }, icon(iconName, 16)), label), value), value };
  };
  const now = tile('Şu an kullanım', 'bolt', '#9ED5FD');
  const today = tile('Bugün', 'sun', '#9AAFDD');
  const month = tile('Bu ay', 'chart', '#B3C6EA');
  const cost = tile('Aylık tutar (tahmini)', 'plug', '#B3C6B3');
  const note = h('p', { class: 'muted small' });
  const list = h('div', { class: 'energy-list' });
  const body = h('div', { class: 'energy-charts' });

  let ms = [];
  let use = { today: {}, month: {} }; // device id -> kWh
  let alive = true;
  cleanup.push(() => { alive = false; });

  const kwh = (m, period) => {
    const own = m[period] && numVal(store.get(m[period]));
    return own ?? use[period][m.d.id] ?? null;
  };
  const sum = (vals) => (vals.some((v) => v != null) ? vals.reduce((a, v) => a + (v || 0), 0) : null);

  function paint() {
    const watts = ms.map((m) => numVal(store.get(m.power)));
    const w = sum(watts);
    now.value.replaceChildren(w != null ? dec(w, 0) : '–', h('small', null, ' W'));
    const t = sum(ms.map((m) => kwh(m, 'today')));
    const mo = sum(ms.map((m) => kwh(m, 'month')));
    today.value.replaceChildren(t != null ? dec(t, 2) : '–', h('small', null, ' kWh'));
    month.value.replaceChildren(mo != null ? dec(mo, 2) : '–', h('small', null, ' kWh'));
    cost.value.textContent = mo != null ? `${dec(monthCost(mo), 2)} ₺` : '–';
    note.textContent = ms.length
      ? `${ms.length} ölçen cihazın toplamı. Ölçmeyen cihazlar (fırın, kombi, priz takılı olmayanlar) burada görünmez.`
      : '';
    // The biggest users first: this month's kWh, or the power now when there's no count yet.
    const rows = ms.map((m, i) => ({ m, w: watts[i], mo: kwh(m, 'month') }))
      .sort((a, b) => (b.mo ?? -1) - (a.mo ?? -1) || (b.w ?? 0) - (a.w ?? 0));
    const top = Math.max(...rows.map((r) => r.mo ?? 0), 0.001);
    list.replaceChildren(...(rows.length ? rows.map((r) => h('a', { class: 'energy-row', href: `#/devices/${encodeURIComponent(r.m.d.id)}` },
      h('strong', null, deviceName(r.m.d)),
      h('span', null, r.w != null ? `${dec(r.w, 0)} W` : '–'),
      h('span', { class: 'muted small' }, [areaName(r.m.d.area_id), r.mo != null ? `bu ay ${dec(r.mo, 2)} kWh` : null].filter(Boolean).join(' · ')),
      h('span', { class: 'energy-bar' }, h('i', { style: { width: `${Math.round(((r.mo ?? 0) / top) * 100)}%` } }))))
      : [h('p', { class: 'muted small' }, 'Evde güç ölçen priz yok. Enerji ölçen akıllı priz takılan cihazların tüketimi burada toplanır. ', h('a', { href: '#/devices/add' }, 'Cihaz ekle'))]));
  }

  async function loadUse() {
    const b = store.backend;
    if (!b?.energyUse || store.status.state !== 'connected') return;
    const need = (period) => ms.filter((m) => !m[period] && m.total);
    const [t, mo] = await Promise.all([
      b.energyUse(need('today').map((m) => m.total), 'day'),
      b.energyUse(need('month').map((m) => m.total), 'month'),
    ]).catch(() => [{}, {}]);
    if (!alive) return;
    use = {
      today: Object.fromEntries(need('today').map((m) => [m.d.id, t[m.total] ?? null])),
      month: Object.fromEntries(need('month').map((m) => [m.d.id, mo[m.total] ?? null])),
    };
    paint();
  }

  let stopWatch = () => {};
  let sig = '';
  const setUp = () => {
    const next = meters();
    const nextSig = next.map((m) => m.power).join(',');
    if (nextSig === sig) return;
    sig = nextSig;
    ms = next;
    stopWatch();
    const ids = ms.flatMap((m) => [m.power, m.today, m.month]).filter(Boolean);
    stopWatch = ids.length ? store.watch(ids, paint) : () => {};
    paint();
    loadUse();
    load();
  };
  cleanup.push(() => stopWatch());
  const tick = setInterval(loadUse, 5 * 60 * 1000);
  cleanup.push(() => clearInterval(tick));

  let range = RANGES[1];
  const tabs = h('div', { class: 'segmented', role: 'tablist' });
  const refresh = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Geçmişi yenile', title: 'Geçmişi yenile' }, icon('refresh', 18));
  refresh.addEventListener('click', () => { load(); loadUse(); });

  const drawTabs = () => tabs.replaceChildren(...RANGES.map((r) => h('button', {
    type: 'button', role: 'tab', 'aria-selected': String(r === range), class: r === range ? 'active' : '',
    onclick: () => { range = r; drawTabs(); load(); },
  }, r.label)));
  drawTabs();

  async function load() {
    if (!store.backend || store.status.state !== 'connected') {
      body.replaceChildren(h('p', { class: 'muted pad' }, 'Geçmiş, uygulama bağlanınca görünür.'));
      return;
    }
    body.replaceChildren(h('p', { class: 'muted pad' }, 'Geçmiş yükleniyor…'));
    const end = new Date().toISOString();
    const start = new Date(Date.now() - range.hours * 3600 * 1000).toISOString();
    const c = HOME.climate;
    // The room climate charts only where this home has those sensors.
    const has = (id) => !!store.get(id);
    const climate = [c.temperature, c.humidity, HOME.presence.occupancy, HOME.window.contact].filter(has);
    const powers = ms.map((m) => m.power);
    let data;
    try {
      data = await store.backend.fetchHistory([...powers, ...climate], start, end);
    } catch (e) {
      if (alive) body.replaceChildren(h('p', { class: 'muted pad' }, `Geçmiş yüklenemedi: ${e.message}`));
      return;
    }
    if (!alive) return;
    const band = { min: numVal(store.get(c.comfortTempMin)) ?? 19, max: numVal(store.get(c.comfortTempMax)) ?? 27 };
    body.replaceChildren(...[
      powers.length ? card({ title: 'Toplam güç', iconName: 'bolt' },
        lineChart({ series: [{ rows: sumSeries(data, powers), cls: 'c-power' }], start, end, unit: 'W', digits: 0 })) : null,
      has(c.temperature) ? card({ title: 'Sıcaklık', iconName: 'thermometer', extra: h('span', { class: 'legend' }, h('i', { class: 'band-swatch' }), 'rahat aralık') },
        lineChart({ series: [{ rows: data[c.temperature], cls: 'c-temp' }], start, end, unit: '°C', band })) : null,
      has(c.humidity) ? card({ title: 'Nem', iconName: 'droplet' },
        lineChart({ series: [{ rows: data[c.humidity], cls: 'c-hum' }], start, end, unit: '%', digits: 0, height: 130 })) : null,
      has(HOME.presence.occupancy) || has(HOME.window.contact) ? card({ title: 'Hareketlilik', iconName: 'person' },
        timeline({ start, end, lanes: [
          has(HOME.presence.occupancy) ? { label: 'Varlık', rows: data[HOME.presence.occupancy], cls: 'tl-presence' } : null,
          has(HOME.window.contact) ? { label: 'Pencere açık', rows: data[HOME.window.contact], cls: 'tl-window' } : null,
        ].filter(Boolean) })) : null,
    ].filter(Boolean));
    if (!body.children.length) body.replaceChildren(h('p', { class: 'muted pad' }, 'Grafik için güç ölçen priz gerekir.'));
  }

  cleanup.push(store.onRegistry(setUp));
  let lastState = null;
  cleanup.push(store.onStatus((s) => {
    if (s.state === lastState) return;
    lastState = s.state;
    load();
    loadUse();
  }));

  root.append(
    h('div', { class: 'tiles' }, now.el, today.el, month.el, cost.el),
    note,
    card({ title: 'En çok harcayanlar', iconName: 'plug' }, list),
    h('div', { class: 'toolbar' }, tabs, refresh),
    body,
    reportRow(),
  );
}

// The monthly report's switch (js/energy-report.js).
function reportRow() {
  const sw = toggle('Aylık enerji raporu', (on) => setReportOn(on));
  sw.set(true, true);
  reportOn().then((on) => sw.set(on)).catch(() => sw.set(true));
  return card({ title: 'Aylık rapor', iconName: 'bell' },
    h('div', { class: 'setting-row' },
      h('div', { class: 'setting-text' }, h('strong', null, 'Her ayın başında bildirim'),
        h('small', null, 'Geçen ayın toplam tüketimi, yaklaşık tutarı ve en çok harcayan cihaz telefonlara gelir.')),
      sw));
}
