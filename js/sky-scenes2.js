// More illustrated backgrounds, in the same way as js/sky-scenes.js: Cappadocia (fairy chimneys and
// hot-air balloons), the lighthouse on a cliff, the cabin in the pines. Rain is CSS particles (js/sky.js).
// Colours come from CSS variables ("New scenes" in css/app.css), so every scene follows its theme,
// light or dark; movement is CSS animation on transforms and opacity.

const NS = 'http://www.w3.org/2000/svg';
function S(tag, attrs = {}, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  for (const k of kids.flat(Infinity)) if (k) e.append(k);
  return e;
}
const r1 = (n) => Math.round(n * 10) / 10;
const line = (pts) => 'M' + pts.map(([x, y]) => `${r1(x)} ${r1(y)}`).join('L');
const rect = (x, y, w, h) => `M${r1(x)} ${r1(y)}h${r1(w)}v${r1(h)}h${r1(-w)}Z`;
const arch = (x, y, w, h) => `M${r1(x)} ${r1(y + h)}V${r1(y + w / 2)}A${r1(w / 2)} ${r1(w / 2)} 0 0 1 ${r1(x + w)} ${r1(y + w / 2)}V${r1(y + h)}Z`;
const vgrad = (id, stops) => S('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 },
  stops.map(([offset, c, o = 1]) => S('stop', { offset, style: `stop-color:${c};stop-opacity:${o}` })));
const rgrad = (id, stops) => S('radialGradient', { id },
  stops.map(([offset, c, o = 1]) => S('stop', { offset, style: `stop-color:${c};stop-opacity:${o}` })));
const root = (cls, viewBox, ratio) => S('svg', { class: cls, viewBox, preserveAspectRatio: ratio, 'aria-hidden': 'true' });
function seeded(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Smooth hills through points (x, y), closed down to `bottom`.
function hills(pts, bottom) {
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    d += `Q${r1(x0 + (x1 - x0) / 2)} ${r1(y0)} ${r1(x0 + (x1 - x0) / 2)} ${r1((y0 + y1) / 2)}T${x1} ${y1}`;
  }
  return `${d}V${bottom}H${pts[0][0]}Z`;
}
function pine(x, base, h) {
  const w = h * 0.42;
  const pts = [[0, -1], [0.35, -0.66], [0.2, -0.66], [0.45, -0.36], [0.28, -0.36], [0.5, -0.08], [0.06, -0.08], [0.06, 0]];
  const right = pts.map(([px, py]) => [x + px * w, base + py * h]);
  const left = pts.slice(1).reverse().map(([px, py]) => [x - px * w, base + py * h]);
  return line([...right, ...left]) + 'Z';
}

// ---- Cappadocia --------------------------------------------------------------------

// A fairy chimney: a soft cone of tuff with a darker cap stone on top.
function chimney(x, base, h, w) {
  const top = base - h;
  const body = `M${r1(x - w)} ${base}C${r1(x - w * 0.9)} ${r1(base - h * 0.5)} ${r1(x - w * 0.5)} ${r1(top + h * 0.25)} ${r1(x - w * 0.32)} ${r1(top + 3)}`
    + `Q${r1(x)} ${r1(top - w * 0.12)} ${r1(x + w * 0.32)} ${r1(top + 3)}C${r1(x + w * 0.5)} ${r1(top + h * 0.25)} ${r1(x + w * 0.9)} ${r1(base - h * 0.5)} ${r1(x + w)} ${base}Z`;
  const cap = `M${r1(x - w * 0.4)} ${r1(top + 4)}Q${r1(x - w * 0.34)} ${r1(top - w * 0.24)} ${r1(x)} ${r1(top - w * 0.26)}Q${r1(x + w * 0.34)} ${r1(top - w * 0.24)} ${r1(x + w * 0.4)} ${r1(top + 4)}Z`;
  return { body, cap };
}

export function cappadocia() {
  const r = seeded(41);
  const el = root('sky-cappadocia', '0 0 1440 400', 'xMidYMax slice');
  const far = hills([[0, 262], [180, 248], [300, 252], [420, 236], [560, 246], [700, 232], [860, 244], [1000, 228], [1160, 242], [1300, 234], [1440, 246]], 400);
  let mid = '', midCap = '', near = '', nearCap = '', caves = '', lit = '';
  // Chimneys stand in clusters, with open valley between them.
  for (let x = 20; x < 1440; x += r() < 0.3 ? 110 + r() * 80 : 34 + r() * 30) {
    const h = 34 + r() * 60, w = h * (0.38 + r() * 0.2);
    const c = chimney(x, 312, h, w);
    mid += c.body; midCap += c.cap;
  }
  for (let x = -10; x < 1460; x += r() < 0.35 ? 170 + r() * 120 : 52 + r() * 40) {
    const h = 60 + r() * 90, w = h * (0.4 + r() * 0.18), base = 372;
    const c = chimney(x, base, h, w);
    near += c.body; nearCap += c.cap;
    // Cave dwellings carved in, some of them lit at night.
    for (let i = 0; i < 3; i++) {
      if (r() < 0.45) continue;
      const wx = x - w * 0.25 + r() * w * 0.4, wy = base - h * (0.3 + r() * 0.4);
      const d = arch(wx, wy, 5, 8);
      if (r() < 0.5) lit += d; else caves += d;
    }
  }
  el.append(
    S('defs', {},
      vgrad('cap-far-g', [[0, 'var(--cp-far)'], [1, 'var(--cp-far2)']]),
      vgrad('cap-mid-g', [[0, 'var(--cp-mid)'], [1, 'var(--cp-mid2)']]),
      vgrad('cap-near-g', [[0, 'var(--cp-near)'], [1, 'var(--cp-near2)']]),
      rgrad('cap-sun-g', [[0, 'var(--m3)', 0.7], [0.35, 'var(--m1)', 0.3], [1, 'var(--m1)', 0]]),
    ),
    S('circle', { class: 'cp-sun', cx: 820, cy: 236, r: 230, fill: 'url(#cap-sun-g)' }),
    S('path', { class: 'cp-far', fill: 'url(#cap-far-g)', d: far }),
    S('path', { class: 'cp-mid', fill: 'url(#cap-mid-g)', d: mid + rect(0, 308, 1440, 92) }),
    S('path', { class: 'cp-midcap', d: midCap }),
    S('path', { class: 'cp-near', fill: 'url(#cap-near-g)', d: near + rect(0, 368, 1440, 32) }),
    S('path', { class: 'cp-cap', d: nearCap }),
    S('path', { class: 'cp-cave', d: caves }),
    S('path', { class: 'cp-lit', d: lit }),
  );
  return el;
}

// Hot-air balloons drifting up and sideways across the whole sky.
const BALLOONS = [[260, 300, 0.7], [520, 180, 1], [700, 420, 0.55], [860, 250, 0.85], [1040, 140, 0.6], [1220, 330, 0.95], [620, 90, 0.4], [380, 520, 0.45]];
export function balloons() {
  const r = seeded(7);
  const el = root('sky-balloons', '0 0 1440 1000', 'xMidYMid slice');
  el.append(S('defs', {}, S('radialGradient', { id: 'bal-shade', cx: 0.35, cy: 0.3, r: 0.75 },
    S('stop', { offset: 0, style: 'stop-color:#fff;stop-opacity:0.45' }), S('stop', { offset: 0.6, style: 'stop-color:#fff;stop-opacity:0' }),
    S('stop', { offset: 1, style: 'stop-color:#000;stop-opacity:0.35' }))));
  const env = 'M0 -60C34 -60 46 -32 32 -6L11 17H-11L-32 -6C-46 -32 -34 -60 0 -60Z';
  BALLOONS.forEach(([x, y, s], i) => {
    const colour = `var(--m${(i % 3) + 1})`;
    const inner = S('g', {
      class: 'bal',
      style: `--d:${(16 + r() * 14).toFixed(1)}s;--delay:${(-r() * 20).toFixed(1)}s;--dx:${Math.round(r() * 60 - 30)}px;--dy:${Math.round(-30 - r() * 50)}px`,
    },
    S('path', { d: env, style: `fill:${colour}` }),
    S('path', { class: 'bal-stripe', d: 'M0 -60C16 -44 14 -6 6 17H-6C-14 -6 -16 -44 0 -60Z' }),
    S('path', { d: env, fill: 'url(#bal-shade)' }),
    S('path', { class: 'bal-rope', d: 'M-10 17L-6 28M10 17L6 28' }),
    S('circle', { class: 'bal-flame', cx: 0, cy: 21, r: 5 }),
    S('rect', { class: 'bal-basket', x: -7, y: 27, width: 14, height: 9, rx: 2 }));
    el.append(S('g', { transform: `translate(${x} ${y}) scale(${s})`, opacity: (0.55 + s * 0.45).toFixed(2) }, inner));
  });
  return el;
}

// ---- Lighthouse ---------------------------------------------------------------------

export function lighthouse() {
  const r = seeded(17);
  const el = root('sky-lighthouse', '0 0 1440 400', 'xMaxYMax slice');
  const LX = 1250, LY = 132; // the lantern
  const cliff = 'M980 400L1010 330Q1040 300 1080 292L1140 276Q1190 262 1230 258L1300 256Q1360 258 1400 270L1440 276V400Z';
  const tower = `M${LX - 19} 258L${LX - 13} 150H${LX + 13}L${LX + 19} 258Z`;
  const bands = [168, 196, 224].map((y) => `M${r1(LX - 13 - (y - 150) * 0.056)} ${y}H${r1(LX + 13 + (y - 150) * 0.056)}V${y + 12}H${r1(LX - 13 - (y + 12 - 150) * 0.056)}Z`).join('');
  const waves = S('g', { class: 'lh-waves' });
  for (let i = 0; i < 30; i++) {
    const y = 312 + r() * 84;
    waves.append(S('path', { d: `M${r1(r() * 1300)} ${r1(y)}h${r1(20 + r() * 60)}`, style: `animation-delay:${(-r() * 10).toFixed(1)}s;opacity:${(0.2 + (y - 300) / 300).toFixed(2)}` }));
  }
  el.append(
    S('defs', {},
      vgrad('lh-sea-g', [[0, 'var(--lh-sea-top)'], [1, 'var(--lh-sea-bot)']]),
      vgrad('lh-cliff-g', [[0, 'var(--lh-cliff)'], [1, 'var(--lh-cliff2)']]),
      S('linearGradient', { id: 'lh-beam-g', x1: 1, y1: 0, x2: 0, y2: 0 },
        S('stop', { offset: 0, style: 'stop-color:var(--lh-light);stop-opacity:0.55' }), S('stop', { offset: 1, style: 'stop-color:var(--lh-light);stop-opacity:0' })),
      rgrad('lh-glow-g', [[0, 'var(--lh-light)', 0.95], [0.3, 'var(--lh-light)', 0.4], [1, 'var(--lh-light)', 0]]),
    ),
    S('path', { class: 'lh-far', d: 'M0 306Q160 290 320 300T640 296T900 304V310H0Z' }),
    S('rect', { x: 0, y: 304, width: 1440, height: 96, fill: 'url(#lh-sea-g)' }),
    waves,
    S('circle', { class: 'lh-boat', cx: 520, cy: 312, r: 2.2 }),
    S('path', { class: 'lh-foam', d: 'M990 372Q1010 362 1030 370T1070 366M1000 388Q1024 378 1046 386' }),
    // The beam sweeps round: it narrows to the lantern and opens to the other side.
    S('g', { class: 'lh-beam' }, S('path', { d: `M${LX} ${LY}L${LX - 760} ${LY - 70}L${LX - 760} ${LY + 64}Z`, fill: 'url(#lh-beam-g)' })),
    S('path', { class: 'lh-cliff', fill: 'url(#lh-cliff-g)', d: cliff }),
    S('path', { class: 'lh-house', d: rect(LX + 24, 236, 46, 22) + `M${LX + 20} 236L${LX + 47} 220L${LX + 74} 236Z` }),
    S('path', { class: 'lh-win', d: rect(LX + 32, 242, 7, 8) + rect(LX + 52, 242, 7, 8) }),
    S('path', { class: 'lh-tower', d: tower }),
    S('path', { class: 'lh-band', d: bands }),
    S('path', { class: 'lh-gallery', d: rect(LX - 20, 146, 40, 5) + rect(LX - 11, 122, 22, 3) }),
    S('circle', { class: 'lh-glow', cx: LX, cy: LY, r: 44, fill: 'url(#lh-glow-g)' }),
    S('path', { class: 'lh-lamp', d: rect(LX - 8, 125, 16, 20) }),
    S('path', { class: 'lh-tower', d: `M${LX - 12} 122Q${LX} 104 ${LX + 12} 122Z` + rect(LX - 0.8, 100, 1.6, 8) }),
  );
  return el;
}

// ---- Cabin in the pines ---------------------------------------------------------------

export function cabin() {
  const r = seeded(29);
  const el = root('sky-cabin', '0 0 1440 400', 'xMidYMax slice');
  const CX = 760, BASE = 322;
  let farTrees = '', nearTrees = '';
  for (let x = -10; x < 1450; x += 10 + r() * 14) farTrees += pine(x, 286 + r() * 8, 26 + r() * 34);
  for (let x = -10; x < 1450; x += 16 + r() * 26) if (Math.abs(x - CX) > 120) nearTrees += pine(x, 352 + r() * 10, 60 + r() * 70);
  const smoke = S('g', { class: 'cab-smoke' });
  for (let i = 0; i < 6; i++) smoke.append(S('circle', { cx: CX + 38, cy: 248, r: 7 + i * 1.5, style: `animation-delay:${(-i * 1.4).toFixed(1)}s` }));
  el.append(
    S('defs', {},
      vgrad('cab-hill-g', [[0, 'var(--cb-hill)'], [1, 'var(--cb-hill2)']]),
      vgrad('cab-ground-g', [[0, 'var(--cb-ground)'], [1, 'var(--cb-ground2)']]),
      rgrad('cab-glow-g', [[0, 'var(--m1)', 0.55], [1, 'var(--m1)', 0]]),
    ),
    S('path', { class: 'cb-hill', fill: 'url(#cab-hill-g)', d: hills([[0, 250], [240, 226], [480, 246], [760, 218], [1040, 240], [1260, 222], [1440, 238]], 400) }),
    S('path', { class: 'cb-far', d: farTrees }),
    S('path', { class: 'cb-ground', fill: 'url(#cab-ground-g)', d: hills([[0, 330], [300, 318], [CX, BASE], [1100, 314], [1440, 326]], 400) }),
    S('circle', { class: 'cb-glow', cx: CX, cy: 300, r: 120, fill: 'url(#cab-glow-g)' }),
    smoke,
    // The cabin: log walls, a steep roof, a chimney, warm windows and a door.
    S('path', { class: 'cb-wall', d: rect(CX - 52, 276, 104, 48) }),
    S('path', { class: 'cb-logs', d: [284, 292, 300, 308, 316].map((y) => `M${CX - 52} ${y}H${CX + 52}`).join('') }),
    S('path', { class: 'cb-roof', d: `M${CX - 66} 280L${CX} 232L${CX + 66} 280Z` + rect(CX + 30, 240, 12, 26) }),
    S('path', { class: 'cb-win', d: rect(CX - 40, 288, 18, 16) + rect(CX + 22, 288, 18, 16) + rect(CX - 7, 248, 14, 14) }),
    S('path', { class: 'cb-door', d: rect(CX - 9, 296, 18, 28) }),
    S('path', { class: 'cb-path', d: `M${CX - 9} 324Q${CX - 40} 352 ${CX - 110} 400H${CX + 70}Q${CX + 20} 352 ${CX + 9} 324Z` }),
    S('path', { class: 'cb-near', d: nearTrees + rect(0, 356, 1440, 44) }),
  );
  return el;
}
