// Kurulum sihirbazı (#/setup): a new home ready in a few minutes, in four steps —
//   1. Odalar: the home's rooms (tap the usual ones, or type one)
//   2. Cihazlar: each device's name and room, saved as soon as it changes
//   3. Önerilen ayarlar: the smart settings worth having (js/device-rules.js recommendedRules), ticked
//   4. Hazır
// Reached from Settings › Ev and from Home's "Şimdi dikkat" when devices have no room.
// Renaming and rooms need an admin account in Home Assistant; the error says so.

import { store, userDevices, deviceName, sortedAreas } from '../store.js';
import { h, toast } from '../util.js';
import { icon } from '../icons.js';
import { card } from '../components.js';
import { kindOf, kindIcon } from '../devices/cards.js';
import { recommendedRules, applyRule } from '../device-rules.js';

const USUAL = ['Salon', 'Mutfak', 'Yatak odası', 'Çocuk odası', 'Banyo', 'Antre', 'Çalışma odası', 'Balkon', 'Misafir odası', 'Tuvalet'];
const STEPS = ['Odalar', 'Cihazlar', 'Önerilen ayarlar', 'Hazır'];
const why = (e) => (/unauthor|admin/i.test(e.message) ? 'Bunun için yönetici hesabıyla bağlanın' : e.message);

export function renderSetup(root, cleanup) {
  let step = 0;
  const body = h('div', { class: 'setup-body' });
  const dots = h('ol', { class: 'setup-steps' });
  const back = h('button', { class: 'btn ghost', type: 'button' }, icon('left', 16), 'Geri');
  const next = h('button', { class: 'btn primary', type: 'button' });
  back.addEventListener('click', () => { step = Math.max(0, step - 1); draw(); });
  next.addEventListener('click', () => { if (step < STEPS.length - 1) { step++; draw(); } else location.hash = '#/home'; });

  let stepCleanup = [];
  const cleanupStep = (fn) => stepCleanup.push(fn);
  cleanup.push(() => stepCleanup.forEach((f) => f()));

  function draw() {
    stepCleanup.forEach((f) => f());
    stepCleanup = [];
    dots.replaceChildren(...STEPS.map((s, i) => h('li', { class: i === step ? 'active' : i < step ? 'done' : '' }, h('span', null, i < step ? icon('check', 12) : String(i + 1)), s)));
    back.hidden = step === 0;
    next.replaceChildren(...(step === STEPS.length - 1 ? ['Ana sayfaya git'] : step === 2 ? ['Atla', icon('right', 16)] : ['İleri', icon('right', 16)]));
    body.replaceChildren(...[roomsStep, devicesStep, settingsStep, doneStep][step]());
    window.scrollTo(0, 0);
  }

  // 1 · rooms
  function roomsStep() {
    const have = h('div', { class: 'setup-chips' });
    const add = async (name) => {
      name = name.trim();
      if (!name) return;
      if (sortedAreas().some((a) => a.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'))) { toast(`${name} zaten var`); return; }
      try { await store.backend.createArea(name); toast(`${name} eklendi`); } catch (e) { toast(`Eklenemedi: ${why(e)}`, 'error'); }
    };
    const paint = () => {
      const names = sortedAreas().map((a) => a.name);
      have.replaceChildren(...(names.length ? names.map((n) => h('span', { class: 'room-chip active' }, icon('check', 12), n)) : [h('span', { class: 'muted small' }, 'Henüz oda yok.')]));
      usual.replaceChildren(...USUAL.filter((n) => !names.some((x) => x.toLocaleLowerCase('tr') === n.toLocaleLowerCase('tr')))
        .map((n) => h('button', { class: 'room-chip', type: 'button', onclick: () => add(n) }, icon('plus', 12), n)));
    };
    const usual = h('div', { class: 'setup-chips' });
    const input = h('input', { class: 'input', type: 'text', placeholder: 'Başka bir oda, örneğin Kiler', 'aria-label': 'Oda adı' });
    const form = h('form', { class: 'setup-add' }, input, h('button', { class: 'btn', type: 'submit' }, icon('plus', 16), 'Ekle'));
    form.addEventListener('submit', (e) => { e.preventDefault(); add(input.value); input.value = ''; });
    const stop = store.onRegistry(paint);
    cleanupStep(stop);
    return [card({ title: 'Evde hangi odalar var?', iconName: 'rooms' },
      h('p', { class: 'muted small' }, 'Eklemek için dokunun. Odalar Ana sayfada ve sahnelerde kullanılır.'),
      h('strong', { class: 'setup-label' }, 'Evdeki odalar'), have,
      h('strong', { class: 'setup-label' }, 'Sık kullanılanlar'), usual, form)];
  }

  // 2 · devices
  function devicesStep() {
    const list = h('div', { class: 'setup-devices' });
    const paint = () => {
      const areas = sortedAreas();
      const devs = userDevices().sort((a, b) => (!!a.area_id - !!b.area_id) || deviceName(a).localeCompare(deviceName(b), 'tr'));
      list.replaceChildren(...(devs.length ? devs.map((d) => {
        const name = h('input', { class: 'input', type: 'text', value: deviceName(d), 'aria-label': `${deviceName(d)}: ad` });
        name.addEventListener('change', async () => {
          const v = name.value.trim();
          if (!v || v === deviceName(d)) { name.value = deviceName(d); return; }
          try { await store.backend.updateDevice(d.id, { name_by_user: v }); toast('Ad kaydedildi'); } catch (e) { toast(`Kaydedilemedi: ${why(e)}`, 'error'); }
        });
        const sel = h('select', { class: 'input', 'aria-label': `${deviceName(d)}: oda` },
          h('option', { value: '' }, 'Oda seçin'), areas.map((a) => h('option', { value: a.area_id, selected: a.area_id === d.area_id }, a.name)));
        sel.addEventListener('change', async () => {
          try { await store.backend.updateDevice(d.id, { area_id: sel.value || null }); toast('Oda kaydedildi'); } catch (e) { toast(`Kaydedilemedi: ${why(e)}`, 'error'); }
        });
        return h('div', { class: `setup-device${d.area_id ? '' : ' missing'}` }, h('span', { class: 'setup-dev-icon' }, icon(kindIcon(d), 20)), name, sel);
      }) : [h('p', { class: 'muted small' }, 'Henüz cihaz yok. Cihaz ekledikten sonra buraya dönün.')]));
    };
    paint();
    const missing = userDevices().filter((d) => !d.area_id).length;
    return [card({ title: 'Cihazlara ad ve oda verin', iconName: 'devices' },
      h('p', { class: 'muted small' }, missing ? `Odası olmayan ${missing} cihaz en üstte. Her değişiklik hemen kaydedilir.` : 'Hepsinin odası var. İsterseniz adlarını değiştirin; her değişiklik hemen kaydedilir.'),
      list)];
  }

  // 3 · recommended smart settings
  function settingsStep() {
    const rows = userDevices().flatMap((d) => recommendedRules(d, kindOf(d)).map((r) => ({ d, ...r, on: true })));
    if (!rows.length) {
      return [card({ title: 'Önerilen ayarlar', iconName: 'sparkle' }, h('p', { class: 'muted small' }, 'Önerdiğimiz ayarların hepsi zaten açık. 👍'))];
    }
    const apply = h('button', { class: 'btn primary', type: 'button' }, icon('check', 16), `Seçilenleri aç (${rows.length})`);
    const count = () => { const n = rows.filter((r) => r.on).length; apply.replaceChildren(icon('check', 16), `Seçilenleri aç (${n})`); apply.disabled = !n; };
    apply.addEventListener('click', async () => {
      apply.disabled = true;
      let ok = 0;
      for (const r of rows.filter((x) => x.on)) { try { await applyRule(r.rule, r.d, kindOf(r.d), r.values); ok++; } catch { /* the next one */ } }
      toast(ok ? `${ok} ayar açıldı` : 'Açılamadı: yönetici hesabıyla bağlanın', ok ? undefined : 'error');
      if (ok) { step = 3; draw(); } else apply.disabled = false;
    });
    return [card({ title: 'Önerilen ayarlar', iconName: 'sparkle' },
      h('p', { class: 'muted small' }, 'Çoğu evde işe yarayanlar. İstemediğinizin işaretini kaldırın; sonra cihazın sayfasında "Akıllı ayarlar"dan değiştirebilirsiniz.'),
      h('div', { class: 'setup-rules' }, rows.map((r) => {
        const box = h('input', { type: 'checkbox', checked: true });
        box.addEventListener('change', () => { r.on = box.checked; count(); });
        return h('label', { class: 'setup-rule' }, box,
          h('span', null, h('strong', null, r.rule.title), h('small', { class: 'muted' }, `${deviceName(r.d)} · ${r.rule.hint}`)));
      })),
      h('div', { class: 'btn-row' }, apply))];
  }

  function doneStep() {
    return [card({ title: 'Eviniz hazır', iconName: 'check' },
      h('p', null, 'Odalar ve cihazlar yerinde. Bundan sonra:'),
      h('ul', { class: 'setup-next' },
        h('li', null, 'Ana sayfada bir cihaza dokunarak açıp kapatın.'),
        h('li', null, 'Bir cihazın sayfasındaki ', h('strong', null, 'Zamanla'), ' ile saat kurun (örneğin perdeler her sabah 07:00).'),
        h('li', null, h('a', { href: '#/scenes' }, 'Sahneler'), '’de odaları seçip tek dokunuşla ortam ayarlayın.')),
      h('p', { class: 'muted small' }, 'Sihirbaza istediğiniz zaman Ayarlar → Ev’den dönebilirsiniz.'))];
  }

  root.append(
    h('p', { class: 'muted intro' }, 'Yeni evinizi birkaç dakikada hazırlayın. Her adım hemen kaydedilir; istediğiniz zaman bırakabilirsiniz.'),
    dots, body, h('div', { class: 'btn-row setup-nav' }, back, next));
  draw();
}
