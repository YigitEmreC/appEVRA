// The home's floor plan for the house model on Home (js/home-model.js): where each room is,
// how big, and what kind of room it is (its furniture). Kept with the home in Home Assistant
// (js/appdata.js, key "homePlan"), so every phone and the wall panel show the same house.
//
//   { v: 1, floors: { [floorKey]: { [area_id]: { x, y, w, d, type? } } } }   metres; floorKey '_' = no floor
//
// The plan editor (openPlanEditor) is a top-down drawing: drag a room and it sticks to the walls
// of the rooms next to it; let it go on top of another and it slides to the nearest free spot.
// Sizes come from a few buttons (or the corner handle, or typed in); a live 3D preview shows it.

import { h, toast } from './util.js';
import { icon } from './icons.js';
import { loadData, saveData, cachedData, onData } from './appdata.js';
import { roomType } from './rooms.js';
import { homeModel, autoLayout, furnitureSets } from './home-model.js';

const KEY = 'homePlan';
const fk = (floorKey) => (floorKey == null ? '_' : String(floorKey));

export const ROOM_TYPES = [
  ['living', 'Salon'], ['bedroom', 'Yatak odası'], ['kids', 'Çocuk odası'], ['kitchen', 'Mutfak'], ['bath', 'Banyo'], ['wc', 'Tuvalet'],
  ['office', 'Çalışma odası'], ['hall', 'Koridor / giriş'], ['laundry', 'Çamaşır odası'], ['storage', 'Depo / garaj'], ['garden', 'Balkon / bahçe'], ['room', 'Diğer'],
];
const TYPE_COLOUR = { living: '#c9a56b', bedroom: '#8ea4cf', kids: '#e0a3c0', kitchen: '#d8b27a', bath: '#8fc7d6', wc: '#8fc7d6', office: '#a9b88c', hall: '#b9a58f', laundry: '#9fc0c8', storage: '#a3a3a3', garden: '#8fc48f', room: '#b4a6cf' };

export function planFor(floorKey) { return cachedData(KEY)?.floors?.[fk(floorKey)] || {}; }
export async function loadPlan() { return loadData(KEY); }
export const onPlan = (fn) => onData(KEY, fn);
async function savePlan(floorKey, rooms) {
  const cur = cachedData(KEY) || (await loadData(KEY)) || { v: 1, floors: {} };
  const floors = { ...(cur.floors || {}) };
  if (rooms) floors[fk(floorKey)] = rooms; else delete floors[fk(floorKey)];
  await saveData(KEY, { v: 1, floors });
}

const SNAP = 0.25, MIN = 1.2;
const snap = (v) => Math.round(v / SNAP) * SNAP;
const m = (v) => `${v.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} m`;
const hit = (a, b) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.d - 0.01 && b.y < a.y + a.d - 0.01;

/**
 * Opens the editor for one floor's rooms: rects [{ id, name, type, x, y, w, d }] as the model
 * drew them. onSaved() is called after saving (or resetting).
 */
export function openPlanEditor({ rects, floorKey, floorName, onSaved }) {
  const rooms = rects.map((r) => ({ ...r, look: Number.isInteger(r.look) ? r.look : planFor(floorKey)[r.id]?.look, auto: !planFor(floorKey)[r.id]?.type, nameType: roomType(r.name) }));
  let picked = rooms[0]?.id || null;
  let moreOpen = false;
  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

  const svg = svgEl('svg', { class: 'pe-svg', role: 'img', 'aria-label': 'Ev planı, yukarıdan' });
  const inspector = h('div', { class: 'pe-inspector' });
  const warn = h('p', { class: 'pe-warn', hidden: true, role: 'alert' });
  const preview = h('div', { class: 'pe-preview' });
  const save = h('button', { class: 'btn primary', type: 'button' }, icon('check', 16), 'Kaydet');

  const overlaps = () => {
    const bad = new Set();
    for (const a of rooms) for (const b of rooms) if (a !== b && hit(a, b)) { bad.add(a.id); bad.add(b.id); }
    return bad;
  };

  // ---- the top-down drawing ----
  let previewTimer = null;
  function draw() {
    const W = Math.max(8, ...rooms.map((r) => r.x + r.w)) + 3, D = Math.max(6, ...rooms.map((r) => r.y + r.d)) + 3;
    const x0 = Math.min(-1, ...rooms.map((r) => r.x - 1)), y0 = Math.min(-1, ...rooms.map((r) => r.y - 1));
    svg.setAttribute('viewBox', `${x0} ${y0} ${W - x0} ${D - y0}`);
    svg.replaceChildren();
    const grid = svgEl('g', { class: 'pe-grid' });
    for (let x = Math.ceil(x0); x <= W; x++) grid.append(svgEl('line', { x1: x, y1: y0, x2: x, y2: D }));
    for (let y = Math.ceil(y0); y <= D; y++) grid.append(svgEl('line', { x1: x0, y1: y, x2: W, y2: y }));
    svg.append(grid);
    const bad = overlaps();
    for (const r of rooms) {
      const g = svgEl('g', { class: `pe-room${r.id === picked ? ' picked' : ''}${bad.has(r.id) ? ' bad' : ''}`, 'data-id': r.id });
      const rect = svgEl('rect', { x: r.x, y: r.y, width: r.w, height: r.d, rx: 0.08, style: `--c:${TYPE_COLOUR[r.type] || TYPE_COLOUR.room}` });
      // Narrow rooms (a corridor) get smaller text, so the name stays inside.
      const fit = Math.max(0.2, Math.min(0.42, (r.w * 1.7) / Math.max(4, r.name.length)));
      const name = svgEl('text', { x: r.x + r.w / 2, y: r.y + r.d / 2 - 0.12, 'text-anchor': 'middle', class: 'pe-name', style: `font-size:${fit.toFixed(2)}px` });
      name.textContent = r.name;
      const size = svgEl('text', { x: r.x + r.w / 2, y: r.y + r.d / 2 + 0.42, 'text-anchor': 'middle', class: 'pe-size' });
      size.textContent = `${m(r.w)} × ${m(r.d)}`;
      size.setAttribute('style', `font-size:${Math.min(0.3, fit * 0.75).toFixed(2)}px`);
      const handle = svgEl('rect', { class: 'pe-handle', x: r.x + r.w - 0.32, y: r.y + r.d - 0.32, width: 0.5, height: 0.5, rx: 0.1 });
      g.append(rect, name, size, handle);
      g.addEventListener('pointerdown', (e) => startDrag(e, r, e.target === handle ? 'size' : 'move'));
      svg.append(g);
    }
    warn.hidden = !bad.size;
    warn.textContent = bad.size ? 'Bazı odalar üst üste geliyor (kırmızı). Kaydetmeden önce ayırın.' : '';
    save.disabled = Boolean(bad.size);
    drawInspector();
    clearTimeout(previewTimer);
    previewTimer = setTimeout(drawPreview, 150);
  }

  // ---- dragging (mouse, finger, pen) ----
  function toPlan(e) {
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
  }
  function startDrag(e, r, mode) {
    e.preventDefault();
    picked = r.id;
    const start = toPlan(e);
    const from = { x: r.x, y: r.y, w: r.w, d: r.d };
    svg.setPointerCapture?.(e.pointerId);
    const move = (ev) => {
      const p = toPlan(ev);
      const dx = p.x - start.x, dy = p.y - start.y;
      if (mode === 'move') { r.x = snap(from.x + dx); r.y = snap(from.y + dy); } else { r.w = Math.max(MIN, snap(from.w + dx)); r.d = Math.max(MIN, snap(from.d + dy)); }
      magnet(r, mode);
      draw();
    };
    const up = () => {
      svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', up); svg.removeEventListener('pointercancel', up);
      settle(r, from, mode);
      draw();
    };
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', up);
    draw();
  }

  // Sticks a room's sides to the walls of the rooms around it (within 40 cm), so walls line up
  // without measuring.
  function magnet(r, mode) {
    const others = rooms.filter((o) => o !== r);
    const xs = others.flatMap((o) => [o.x, o.x + o.w]), ys = others.flatMap((o) => [o.y, o.y + o.d]);
    const near = (v, list) => list.reduce((best, t) => (Math.abs(t - v) <= 0.4 && (best === null || Math.abs(t - v) < Math.abs(best - v)) ? t : best), null);
    if (mode === 'move') {
      const l = near(r.x, xs), rr = near(r.x + r.w, xs);
      if (l !== null && (rr === null || Math.abs(l - r.x) <= Math.abs(rr - r.x - r.w))) r.x = l; else if (rr !== null) r.x = rr - r.w;
      const t = near(r.y, ys), b = near(r.y + r.d, ys);
      if (t !== null && (b === null || Math.abs(t - r.y) <= Math.abs(b - r.y - r.d))) r.y = t; else if (b !== null) r.y = b - r.d;
    } else {
      const rr = near(r.x + r.w, xs), b = near(r.y + r.d, ys);
      if (rr !== null && rr - r.x >= MIN) r.w = rr - r.x;
      if (b !== null && b - r.y >= MIN) r.d = b - r.y;
    }
  }
  const clashes = (r) => rooms.some((o) => o !== r && hit(o, r));
  // Let go on top of another room: moved to the nearest free spot (a resize goes back instead).
  function settle(r, from, mode) {
    if (!clashes(r)) return;
    if (mode !== 'move') { Object.assign(r, { w: from.w, d: from.d }); return; }
    const ox = r.x, oy = r.y;
    let best = null;
    for (let rad = SNAP; rad <= 10 && !best; rad += SNAP) {
      for (let i = -rad; i <= rad + 1e-9; i += SNAP) {
        for (const [dx, dy] of [[i, -rad], [i, rad], [-rad, i], [rad, i]]) {
          r.x = ox + dx; r.y = oy + dy;
          if (!clashes(r)) { const dist = dx * dx + dy * dy; if (!best || dist < best.dist) best = { x: r.x, y: r.y, dist }; }
        }
      }
    }
    if (best) { r.x = best.x; r.y = best.y; } else { r.x = from.x; r.y = from.y; }
  }
  // A new size from a button: kept clear of the others.
  function resize(r, w, d) {
    const from = { x: r.x, y: r.y, w: r.w, d: r.d };
    r.w = w; r.d = d;
    settle(r, from, 'move');
    draw();
  }

  // ---- the picked room: type, size, place ----
  function drawInspector() {
    const r = rooms.find((x) => x.id === picked);
    if (!r) { inspector.replaceChildren(h('p', { class: 'muted small' }, 'Bir odaya dokunun.')); return; }
    const num = (label, key, min) => {
      const inp = h('input', { class: 'input short', type: 'number', step: SNAP, min, value: r[key], 'aria-label': `${r.name}: ${label}` });
      inp.addEventListener('change', () => { const v = parseFloat(String(inp.value).replace(',', '.')); if (Number.isFinite(v)) { r[key] = min != null ? Math.max(min, snap(v)) : snap(v); draw(); } });
      return h('label', { class: 'pe-num' }, h('span', null, label), inp, h('span', { class: 'muted small' }, 'm'));
    };
    const type = h('select', { class: 'select', 'aria-label': `${r.name}: oda türü` },
      h('option', { value: '', selected: r.auto }, `Adına göre (${ROOM_TYPES.find(([k]) => k === r.nameType)?.[1] || 'Diğer'})`),
      ROOM_TYPES.map(([k, l]) => h('option', { value: k, selected: !r.auto && r.type === k }, l)));
    type.addEventListener('change', () => { r.auto = !type.value; r.type = type.value || r.nameType; draw(); });
    const turn = h('button', { class: 'btn small ghost', type: 'button', onclick: () => { [r.w, r.d] = [r.d, r.w]; draw(); } }, icon('refresh', 14), 'Döndür');
    const nudge = (dx, dy, ic, label) => h('button', { class: 'icon-btn', type: 'button', 'aria-label': label, title: label, onclick: () => { r.x = snap(r.x + dx); r.y = snap(r.y + dy); draw(); } }, icon(ic, 16));
    const SIZES = [['Küçük', 2.5, 2.5], ['Orta', 3.5, 3], ['Büyük', 4.5, 4], ['Çok büyük', 6, 4.5], ['Koridor', 1.5, 5]];
    const sizes = h('div', { class: 'pe-sizes' }, SIZES.map(([label, w, d]) => h('button', {
      type: 'button', class: `btn small${r.w === w && r.d === d ? ' primary' : ' ghost'}`, onclick: () => resize(r, w, d),
    }, label, h('small', null, ` ${String(w).replace('.', ',')}×${String(d).replace('.', ',')}`))));
    // The furniture: each kind of room has a few arrangements (js/home-model.js furnitureSets).
    const n = furnitureSets(r.type).length;
    const cur = Number.isInteger(r.look) ? r.look % n : null;
    const look = h('button', { class: 'btn small ghost', type: 'button', disabled: n < 2, onclick: () => { r.look = ((cur ?? -1) + 1) % n; draw(); } },
      icon('sparkle', 14), n < 2 ? 'Tek düzen' : `Eşyaları değiştir${cur != null ? ` (${cur + 1}/${n})` : ''}`);
    inspector.replaceChildren(
      h('h3', null, r.name),
      h('label', { class: 'field' }, h('span', null, 'Oda türü'), type),
      h('div', { class: 'pe-row' }, look, turn),
      h('div', { class: 'field' }, h('span', null, 'Boyut'), sizes),
      h('p', { class: 'muted small' }, `${m(r.w)} × ${m(r.d)} · ${(r.w * r.d).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} m²`),
      h('details', { class: 'pe-more' }, h('summary', null, 'Ölçüleri elle gir'),
        h('div', { class: 'pe-nums' }, num('En', 'w', MIN), num('Boy', 'd', MIN)),
        h('div', { class: 'pe-nums' }, num('Soldan', 'x'), num('Üstten', 'y')),
        h('span', { class: 'pe-nudge' }, nudge(-SNAP, 0, 'left', 'Sola'), nudge(0, -SNAP, 'up', 'Yukarı'), nudge(0, SNAP, 'down', 'Aşağı'), nudge(SNAP, 0, 'right', 'Sağa'))));
    const more = inspector.querySelector('.pe-more');
    if (moreOpen) more.open = true;
    more.addEventListener('toggle', () => { moreOpen = more.open; });
  }

  function drawPreview() {
    preview.replaceChildren(homeModel({
      rooms: rooms.map((r) => ({ area_id: r.id, name: r.name })), devices: [], selected: 'all', cleanup: [],
      plan: Object.fromEntries(rooms.map((r) => [r.id, { x: r.x, y: r.y, w: r.w, d: r.d, type: r.type, look: r.look }])),
    }));
  }

  // ---- buttons ----
  const close = () => { clearTimeout(previewTimer); overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  save.addEventListener('click', async () => {
    if (overlaps().size) return;
    save.disabled = true;
    try {
      await savePlan(floorKey, Object.fromEntries(rooms.map((r) => [r.id, { x: r.x, y: r.y, w: r.w, d: r.d, ...(r.auto ? {} : { type: r.type }), ...(Number.isInteger(r.look) ? { look: r.look } : {}) }])));
      toast('Ev planı kaydedildi');
      close();
      onSaved?.();
    } catch (e) { toast(`Kaydedilemedi: ${e.message}`, 'error'); save.disabled = false; }
  });
  const auto = h('button', { class: 'btn ghost', type: 'button' }, icon('sparkle', 16), 'Otomatik yerleşim');
  auto.addEventListener('click', () => {
    const fresh = autoLayout(rooms.map((r) => ({ id: r.id, name: r.name, type: r.type })));
    for (const f of fresh) Object.assign(rooms.find((r) => r.id === f.id), { x: f.x, y: f.y, w: f.w, d: f.d });
    draw();
  });
  const reset = h('button', { class: 'btn ghost', type: 'button' }, icon('refresh', 16), 'Kaydedilen planı sil');
  reset.addEventListener('click', async () => {
    if (!confirm('Bu katın planı silinsin mi? Ev modeli odaları kendisi yerleştirir.')) return;
    try { await savePlan(floorKey, null); toast('Plan silindi'); close(); onSaved?.(); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); }
  });

  const overlay = h('div', { class: 'pe-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Ev planını düzenle' },
    h('div', { class: 'pe-sheet' },
      h('header', { class: 'pe-head' },
        h('div', null, h('h2', null, 'Ev planını düzenle'), h('p', { class: 'muted small' }, `${floorName ? `${floorName} · ` : ''}Odayı sürükleyin; yanındaki odanın duvarına kendiliğinden yapışır. Boyutu sağdan seçin.`)),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Kapat', onclick: close }, icon('close', 18))),
      h('div', { class: 'pe-body' },
        h('div', { class: 'pe-canvas' }, svg, warn),
        h('aside', { class: 'pe-side' }, inspector, h('div', { class: 'pe-preview-wrap' }, h('p', { class: 'muted small' }, 'Önizleme'), preview))),
      h('footer', { class: 'pe-foot' }, save, auto, h('span', { class: 'sep' }), reset)));
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  draw();
}
