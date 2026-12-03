// EvrAI's side panels (developer mode for now), opened from the EvrAI tab's header:
//   (i)       habit suggestions: automations made from what the person does at the same
//             time on most days (js/habits.js), to approve or decline
//   Kişilik   EvrAI's personalities: Evra's ready ones and the person's own (js/personas.js)
// They slide in from the right like the Customize panel and share its look (cz-* in app.css).

import { h, toast } from '../util.js';
import { icon } from '../icons.js';
import { runProposal } from '../assistant-actions.js';
import { findHabits, declineHabit, approvedHabit } from '../habits.js';
import { cachedData, saveData } from '../appdata.js';
import { VOICES, personaData, loadPersonas, onPersonas, allPersonas, activePersona, choosePersona, savePersona, deletePersona } from '../personas.js';

/** A panel from the right: { panel, body, close }. Escape, the backdrop and × close it. */
function sidePanel({ title, iconName, onClose }) {
  const opener = document.activeElement;
  const id = `ep-${Math.random().toString(36).slice(2, 8)}`;
  const closeBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Kapat' }, icon('close', 18));
  const body = h('div', { class: 'cz-body' });
  const panel = h('aside', { class: 'cz-panel evrai-panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': id, tabindex: '-1' },
    h('header', { class: 'cz-head' },
      h('span', { class: 'card-icon custom-btn-icon' }, icon(iconName, 20)),
      h('h2', { id }, title),
      closeBtn),
    body);
  const backdrop = h('div', { class: 'cz-backdrop' });
  document.body.append(backdrop, panel);
  void panel.offsetWidth; // so the slide-in starts from off-screen
  backdrop.classList.add('show');
  panel.classList.add('show');
  let open = true;
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;
    // Keep the keyboard inside the panel while it's open.
    const items = [...panel.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  function close() {
    if (!open) return;
    open = false;
    document.removeEventListener('keydown', onKey, true);
    backdrop.classList.remove('show');
    panel.classList.remove('show');
    setTimeout(() => { backdrop.remove(); panel.remove(); }, 260);
    onClose?.();
    if (opener?.isConnected) opener.focus();
  }
  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', close);
  document.addEventListener('keydown', onKey, true);
  requestAnimationFrame(() => closeBtn.focus());
  return { panel, body, close, get open() { return open; } };
}

// ---- habit suggestions ----

const HABIT_ICON = { light: 'bulb', switch: 'plug', cover: 'blind', fan: 'fan' };

/** Opens the habit suggestions. onCount(n) hears how many are still waiting. */
export function openHabits({ onCount } = {}) {
  const p = sidePanel({ title: 'Alışkanlık önerileri', iconName: 'info' });
  const intro = h('p', { class: 'muted small' },
    'EvrAI son iki haftada evinizde neyin hangi saatlerde açılıp kapandığına bakar ve çoğu gün aynı saatte yaptığınız şeyleri otomasyon olarak önerir. ',
    'Onaylarsanız normal bir otomasyon olarak kaydedilir; Otomasyonlar sekmesinden değiştirip silebilirsiniz. Hesap bu cihazda yapılır, hiçbir yere gönderilmez.');
  const list = h('div', { class: 'habit-list', 'aria-live': 'polite' });
  const foot = h('div', { class: 'habit-foot' });
  p.body.append(intro, list, foot);

  let waiting = 0;
  const count = (n) => { waiting = n; onCount?.(n); };

  function habitCard(hb) {
    const result = h('p', { class: 'habit-result small', role: 'status', tabindex: '-1' });
    const approve = h('button', { class: 'btn small primary', type: 'button' }, icon('check', 14), 'Onayla', h('span', { class: 'sr-only' }, `: ${hb.title}, ${hb.schedule}`));
    const decline = h('button', { class: 'btn small ghost', type: 'button' }, 'Reddet', h('span', { class: 'sr-only' }, `: ${hb.title}, ${hb.schedule}`));
    const buttons = h('div', { class: 'proposal-actions' }, approve, decline);
    const card = h('article', { class: 'cz-group habit-card', 'aria-label': `${hb.title}, ${hb.schedule}` },
      h('div', { class: 'habit-head' },
        h('span', { class: 'card-icon', 'aria-hidden': 'true' }, icon(HABIT_ICON[hb.entity_id.split('.')[0]] || 'sparkle', 18)),
        h('div', { class: 'habit-titles' }, h('strong', null, hb.title), h('span', { class: 'habit-when' }, icon('clock', 13), hb.schedule))),
      h('p', { class: 'small' }, hb.why),
      hb.room ? h('p', { class: 'muted small' }, `Oda: ${hb.room}`) : null,
      buttons, result);
    const settle = (text, ok = true) => {
      buttons.remove();
      card.classList.add(ok ? 'done' : 'failed');
      result.replaceChildren(icon(ok ? 'check' : 'alert', 14), ` ${text}`);
      result.focus?.();
    };
    approve.addEventListener('click', async () => {
      approve.disabled = true; decline.disabled = true;
      result.textContent = 'Kaydediliyor…';
      const r = await runProposal({ action: { type: 'automation_save', config: hb.config } });
      if (!r.ok) {
        approve.disabled = false; decline.disabled = false;
        result.replaceChildren(icon('alert', 14), ` Olmadı: ${r.detail}`);
        return;
      }
      approvedHabit(hb).catch(() => {});
      settle(`${r.detail}.`);
      card.append(h('a', { class: 'btn small ghost', href: '#/automations' }, icon('robot', 14), 'Otomasyonlara git'));
      count(waiting - 1);
    });
    decline.addEventListener('click', async () => {
      approve.disabled = true; decline.disabled = true;
      try {
        await declineHabit(hb);
        settle('Reddedildi; bunu bir daha önermeyeceğim.');
        count(waiting - 1);
      } catch (e) {
        approve.disabled = false; decline.disabled = false;
        toast(`Kaydedilemedi: ${e.message}`, 'error');
      }
    });
    return card;
  }

  async function load() {
    list.replaceChildren(h('p', { class: 'muted habit-loading' }, h('span', { class: 'dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), ' Alışkanlıklarınıza bakılıyor…'));
    foot.replaceChildren();
    try {
      const { habits, days } = await findHabits();
      if (!p.open) return;
      count(habits.length);
      list.replaceChildren(...(habits.length ? habits.map(habitCard) : [h('div', { class: 'cz-group habit-empty' },
        h('strong', null, 'Şimdilik öneri yok'),
        h('p', { class: 'muted small' }, days
          ? `Son ${days} günün geçmişine bakıldı. Bir şeyi çoğu gün benzer saatte açıp kapattığınızda burada bir öneri görünecek.`
          : 'Evinizin geçmişinde henüz yeterli bilgi yok. Birkaç gün sonra tekrar bakın.'))]));
      const declined = cachedData('habits')?.declined?.length || 0;
      foot.replaceChildren(...[
        h('button', { class: 'btn small ghost', type: 'button', onclick: load }, icon('refresh', 14), 'Yeniden bak'),
        declined ? h('button', {
          class: 'btn small ghost', type: 'button',
          onclick: async () => {
            try { await saveData('habits', { ...(cachedData('habits') || {}), declined: [] }); load(); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); }
          },
        }, `Reddettiklerimi yeniden göster (${declined})`) : null].filter(Boolean));
    } catch (e) {
      if (!p.open) return;
      list.replaceChildren(h('div', { class: 'cz-group' }, h('p', null, `Geçmiş okunamadı: ${e.message}`),
        h('button', { class: 'btn small', type: 'button', onclick: load }, icon('refresh', 14), 'Tekrar dene')));
    }
  }
  load();
  return p;
}

/** How many suggestions are waiting, without opening the panel (for the (i) badge). */
export async function countHabits() {
  try { return (await findHabits()).habits.length; } catch { return 0; }
}

// ---- personalities ----

const voiceLabel = (id) => VOICES.find((v) => v.id === id)?.label || id;

/** Opens the personalities. onChange(persona) hears the chosen one. */
export function openPersonas({ onChange } = {}) {
  let editing = null; // null: the list; {}: a new one; a persona: changing it
  let off = () => {};
  const p = sidePanel({ title: 'EvrAI\'nın kişiliği', iconName: 'face', onClose: () => off() });
  const view = h('div', { class: 'persona-view' });
  p.body.append(
    h('p', { class: 'muted small' }, 'Kişilik, EvrAI\'nın konuşma tarzını ve sesli sohbetteki sesini değiştirir. Kurallar aynı kalır: değişiklikleri yine sizin onayınızla yapar.'),
    view);

  function row(pr, active) {
    const choose = h('button', {
      class: `persona-pick${active ? ' active' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(active),
    },
    h('span', { class: 'card-icon', 'aria-hidden': 'true' }, icon(pr.icon || 'face', 18)),
    h('span', { class: 'persona-text' },
      h('strong', null, pr.name),
      pr.desc ? h('span', { class: 'small' }, pr.desc) : null,
      h('span', { class: 'muted small' }, icon('volume', 12), ` ${voiceLabel(pr.voice)}`)),
    active ? h('span', { class: 'persona-check', 'aria-hidden': 'true' }, icon('check', 16)) : null);
    choose.addEventListener('click', async () => {
      try {
        await choosePersona(pr.id);
        onChange?.(activePersona());
        toast(`EvrAI artık "${pr.name}" kişiliğinde`);
      } catch (e) { toast(`Kaydedilemedi: ${e.message}`, 'error'); }
    });
    if (!pr.custom) return h('div', { class: 'persona-row' }, choose);
    const edit = h('button', { class: 'btn small ghost', type: 'button', onclick: () => { editing = pr; draw(); } }, icon('edit', 14), 'Düzenle', h('span', { class: 'sr-only' }, `: ${pr.name}`));
    const del = h('button', { class: 'btn small ghost', type: 'button' }, icon('trash', 14), 'Sil', h('span', { class: 'sr-only' }, `: ${pr.name}`));
    del.addEventListener('click', async () => {
      if (!confirm(`"${pr.name}" kişiliği silinsin mi?`)) return;
      try { await deletePersona(pr.id); onChange?.(activePersona()); } catch (e) { toast(`Silinemedi: ${e.message}`, 'error'); }
    });
    return h('div', { class: 'persona-row' }, choose, h('div', { class: 'persona-tools' }, edit, del));
  }

  function form(pr) {
    const name = h('input', { class: 'input', type: 'text', maxlength: 40, value: pr.name || '', placeholder: 'Örn. Patron', required: true, id: 'persona-name' });
    const desc = h('input', { class: 'input', type: 'text', maxlength: 120, value: pr.desc || '', placeholder: 'Listede görünen kısa bir açıklama (isteğe bağlı)', id: 'persona-desc' });
    const style = h('textarea', {
      class: 'input', rows: 5, maxlength: 800, id: 'persona-style', required: true,
      placeholder: 'Örn. Esprili ve zeki bir yardımcı gibi konuş; bana "patron" diye hitap et, kısa ve hazırcevap ol.',
    });
    style.value = pr.style || '';
    const voice = h('select', { class: 'select', id: 'persona-voice' }, VOICES.map((v) => h('option', { value: v.id, selected: (pr.voice || 'Kore') === v.id }, v.label)));
    const left = h('span', { class: 'muted small' });
    const paintLeft = () => { left.textContent = `${800 - style.value.length} karakter kaldı`; };
    style.addEventListener('input', paintLeft);
    paintLeft();
    const save = h('button', { class: 'btn primary', type: 'submit' }, icon('check', 16), 'Kaydet');
    const cancel = h('button', { class: 'btn ghost', type: 'button', onclick: () => { editing = null; draw(); } }, 'Vazgeç');
    const f = h('form', { class: 'cz-group persona-form' },
      h('h3', { class: 'cz-title' }, pr.id ? 'Kişiliği düzenle' : 'Yeni kişilik'),
      h('label', { for: 'persona-name' }, 'Adı'), name,
      h('label', { for: 'persona-desc' }, 'Kısa açıklama'), desc,
      h('label', { for: 'persona-style' }, 'EvrAI nasıl konuşsun?'), style, left,
      h('label', { for: 'persona-voice' }, 'Sesli sohbetteki sesi'), voice,
      h('p', { class: 'muted small' }, 'Yazdığınız tarif yalnızca konuşma tarzını belirler; EvrAI\'nın adı ve güvenlik kuralları değişmez. Sohbetlerle birlikte Google Gemini\'ye gönderilir.'),
      h('div', { class: 'btn-row' }, save, cancel));
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      save.disabled = true;
      try {
        const saved = await savePersona({ id: pr.id, name: name.value, desc: desc.value, style: style.value, voice: voice.value });
        if (!pr.id) await choosePersona(saved.id); // a new one is chosen right away
        onChange?.(activePersona());
        editing = null;
        draw();
        toast(pr.id ? 'Kişilik güncellendi' : `"${saved.name}" oluşturuldu ve seçildi`);
      } catch (err) {
        save.disabled = false;
        toast(err.message, 'error');
      }
    });
    requestAnimationFrame(() => name.focus());
    return f;
  }

  function draw() {
    if (editing) { view.replaceChildren(form(editing)); return; }
    const data = personaData();
    const active = activePersona(data);
    const all = allPersonas(data);
    view.replaceChildren(
      h('div', { class: 'persona-list', role: 'radiogroup', 'aria-label': 'Kişilikler' },
        h('p', { class: 'persona-group-title small' }, 'Evra\'nın kişilikleri'),
        ...all.filter((x) => !x.custom).map((x) => row(x, x.id === active.id)),
        data.custom.length ? h('p', { class: 'persona-group-title small' }, 'Sizin kişilikleriniz') : null,
        ...all.filter((x) => x.custom).map((x) => row(x, x.id === active.id))),
      h('button', { class: 'btn persona-new', type: 'button', onclick: () => { editing = {}; draw(); } }, icon('plus', 16), 'Yeni kişilik oluştur'));
  }
  off = onPersonas(() => { if (!editing) draw(); });
  draw();
  loadPersonas().then(() => { if (p.open && !editing) draw(); }).catch(() => {});
  return p;
}

