// Colour themes, moving background effects and button colours for the
// Customize panel. Each theme swaps the ten pastels (the --p-* tokens at the
// top of css/app.css) and the surfaces for dark and light. "Evra" is the
// stylesheet itself; its values here only draw the preview. Red (alarms) and
// amber (heating, warnings) stay the same in every theme.

const pastels = (sky, splash, denim, seawash, stlouis, mint, gentle, stlouis2, alpine, arctic) =>
  ({ sky, splash, denim, seawash, stlouis, mint, gentle, stlouis2, alpine, arctic });

// ---- background effects ------------------------------------------------------------

// The layers the background can show (js/sky.js draws them). They can be mixed.
export const EFFECTS = [
  { id: 'glow', name: 'Üst parıltı' },
  { id: 'aurora', name: 'Kuzey ışıkları' },
  { id: 'mountains', name: 'Dağlar' },
  { id: 'stars', name: 'Yıldızlar' },
  { id: 'lines', name: 'Işık çizgileri' },
  { id: 'draw', name: 'Altın çizgiler' },
  { id: 'beams', name: 'Bağlantılar' },
  { id: 'orbs', name: 'Parlayan ışıklar' },
  { id: 'embers', name: 'Közler' },
  { id: 'waves', name: 'Dalgalar' },
  { id: 'snow', name: 'Kar' },
  { id: 'fireflies', name: 'Ateş böcekleri' },
  { id: 'flow', name: 'Renk akışı' },
  { id: 'fire', name: 'Şömine' },
  { id: 'galaxy', name: 'Galaksi' },
  { id: 'retro', name: 'Retro güneş' },
  { id: 'istanbul', name: 'İstanbul' },
  { id: 'moon', name: 'Ay' },
  { id: 'gulls', name: 'Martılar' },
  { id: 'dusk', name: 'Gün batımı ışıltısı' },
  { id: 'cappadocia', name: 'Kapadokya' },
  { id: 'balloons', name: 'Balonlar' },
  { id: 'lighthouse', name: 'Deniz feneri' },
  { id: 'rain', name: 'Yağmur' },
  { id: 'bokeh', name: 'Şehir ışıkları' },
  { id: 'cabin', name: 'Orman evi' },
];

// Ready-made mixes. "night" is the Evra website's night background.
export const PRESETS = {
  night: ['glow', 'aurora', 'lines', 'stars'],
  aurora: ['glow', 'aurora', 'stars', 'mountains'],
  orbs: ['glow', 'orbs', 'embers'],
  waves: ['glow', 'waves', 'stars'],
  stars: ['glow', 'stars', 'lines'],
  showcase: ['draw', 'orbs'],
  connected: ['glow', 'beams', 'stars'],
  winter: ['glow', 'snow', 'mountains'],
  fireflies: ['glow', 'fireflies'],
  flow: ['flow'],
  cosmos: ['flow', 'stars', 'lines'],
  fireplace: ['dusk', 'fire', 'embers'],
  galaxy: ['glow', 'galaxy', 'stars'],
  retro: ['retro', 'stars'],
  bosphorus: ['glow', 'stars', 'moon', 'istanbul'],
  kizkulesi: ['dusk', 'gulls', 'istanbul'],
  amber: ['dusk', 'fireflies', 'stars'],
  moonlight: ['glow', 'moon', 'waves', 'stars'],
  deco: ['glow', 'draw', 'stars'],
  ukiyoe: ['glow', 'waves', 'moon'],
  neon: ['glow', 'lines', 'orbs'],
  kapadokya: ['dusk', 'balloons', 'cappadocia'],
  kapadokyagece: ['glow', 'stars', 'balloons', 'cappadocia'],
  fener: ['glow', 'stars', 'lighthouse'],
  firtina: ['rain', 'lighthouse'],
  yagmur: ['bokeh', 'rain'],
  kafe: ['glow', 'bokeh', 'rain'],
  kulube: ['glow', 'stars', 'moon', 'fireflies', 'cabin'],
  kulubekar: ['glow', 'snow', 'cabin'],
};

// ---- themes ------------------------------------------------------------------------

// `motion` names the theme's background (a PRESETS key), `m` its three light colours,
// `btn` the button colour that suits that background (used while it shows; see
// applyLook in js/custom.js). A colour picked under Accent still wins.
export const PALETTES = [
  // Moving themes
  {
    id: 'night', name: 'Gece gökyüzü', motion: 'night', m: ['#2dffb0', '#7c5cff', '#22d3ee'], btn: '#FFC65C',
    p: pastels('#7AA2FF', '#6FD3FF', '#9BB8FF', '#5FE0B5', '#B9C8F5', '#BFF5DF', '#A9BDF0', '#C3D0F2', '#EEF2FF', '#E3EAFF'),
    dark: { bg: '#060c1f', card: '#0f1a3a', card2: '#16275a', card3: '#1f2d57', muted: '#a3b1d8', line: 'rgb(91 140 255 / 0.14)', lineStrong: 'rgb(91 140 255 / 0.26)' },
    light: { bg: '#EEF2FF', card: '#ffffff', card2: '#E3EAFF', card3: '#C9D6F7', accent: '#2D55C8', text: '#0E1838', muted: '#4F5E8A' },
  },
  {
    id: 'northern', name: 'Kuzey ışıkları', motion: 'aurora', m: ['#2dffb0', '#19c9d6', '#7c5cff'], btn: '#5FE3C0',
    p: pastels('#5FE3C0', '#6FD3FF', '#A79BFF', '#7BE495', '#BDEDE3', '#D4F7E8', '#A8E0D6', '#C6EAE4', '#ECFBF7', '#E0F6F1'),
    dark: { bg: '#04131A', card: '#0A2129', card2: '#103039', card3: '#17404B', muted: '#8FB8B4' },
    light: { bg: '#ECFBF7', card: '#ffffff', card2: '#DDF3EE', card3: '#BDEDE3', accent: '#14806A', text: '#0B2A27', muted: '#4D7772' },
  },
  {
    id: 'showcase', name: 'Altın çizgiler', motion: 'showcase', m: ['#2d4dff', '#f59e2b', '#5b8cff'], btn: '#FFC65C',
    p: pastels('#FFD27A', '#7AA2FF', '#9BB8FF', '#5FE0B5', '#F5DFB0', '#F7EBCB', '#E9C98F', '#EAD9B6', '#F2F4FF', '#EFE7D6'),
    dark: { bg: '#081028', card: '#0f1a3a', card2: '#16275a', card3: '#1f2d57', muted: '#a3b1d8', line: 'rgb(91 140 255 / 0.15)', lineStrong: 'rgb(245 181 68 / 0.3)' },
    light: { bg: '#FBF6EC', card: '#ffffff', card2: '#F4EAD6', card3: '#EBDDBE', accent: '#9A6A12', text: '#1A1A2E', muted: '#6F6750' },
  },
  {
    id: 'connected', name: 'Bağlantılı', motion: 'connected', m: ['#7aa2ff', '#2fe0c0', '#f5b544'], btn: '#7AA2FF',
    p: pastels('#7AA2FF', '#2FE0C0', '#A79BFF', '#5FE0B5', '#C2CEF5', '#C9F5EA', '#AFC0EE', '#C9D3F0', '#EEF2FF', '#E3F8F4'),
    dark: { bg: '#070B1A', card: '#0E1530', card2: '#152046', card3: '#1E2B58', muted: '#9AA8D6' },
    light: { bg: '#EEF2FF', card: '#ffffff', card2: '#E1E8FB', card3: '#C9D4F4', accent: '#2B4FC0', text: '#0E1838', muted: '#4F5E8A' },
  },
  {
    id: 'ember', name: 'Kor parıltısı', motion: 'orbs', m: ['#f59e2b', '#ff5f6d', '#ffd27a'], btn: '#FFA25C',
    p: pastels('#FFB27A', '#FFD08A', '#F59EB5', '#C8D98F', '#F6D2BE', '#F9E7CF', '#F0BFA8', '#F3D6C7', '#FFF3EA', '#FCEDE3'),
    dark: { bg: '#160B08', card: '#22120E', card2: '#311A14', card3: '#42241C', muted: '#C9A193' },
    light: { bg: '#FFF3EA', card: '#FFFCF9', card2: '#F8E3D6', card3: '#F6D2BE', accent: '#B4532A', text: '#3A1B10', muted: '#8A6455' },
  },
  {
    id: 'deepsea', name: 'Derin deniz', motion: 'waves', m: ['#2d6bff', '#22d3ee', '#2dffb0'], btn: '#4FD6F0',
    p: pastels('#6FB7FF', '#5EE1F0', '#8FA8FF', '#5FD6B2', '#BFD8F2', '#CDEFEA', '#A6C9EC', '#C3DAEE', '#EAF4FD', '#E0F0FA'),
    dark: { bg: '#03101F', card: '#081C33', card2: '#0D2744', card3: '#143457', muted: '#8EADCB' },
    light: { bg: '#EAF4FD', card: '#ffffff', card2: '#DCEBF9', card3: '#BFD8F2', accent: '#1F5FA8', text: '#0A2240', muted: '#4E6E8E' },
  },
  {
    id: 'winter', name: 'Kış', motion: 'winter', m: ['#bfe3ff', '#8fb8ff', '#e8f4ff'], btn: '#BFE3FF',
    p: pastels('#9CCBFF', '#BFE3FF', '#B4C3F0', '#A8D8D0', '#D6E4F2', '#E3F1F4', '#C5D7EA', '#D9E4EE', '#F3F8FD', '#EAF3FA'),
    dark: { bg: '#0B1422', card: '#122033', card2: '#1A2C44', card3: '#243A57', muted: '#A6B8CF' },
    light: { bg: '#F3F8FD', card: '#ffffff', card2: '#E6EFF8', card3: '#D0DEEC', accent: '#2F6CA8', text: '#10243A', muted: '#55697F' },
  },
  {
    id: 'fireflies', name: 'Ateş böcekleri', motion: 'fireflies', m: ['#ffd27a', '#c8ff7a', '#7affc1'], btn: '#D8F27A',
    p: pastels('#C8E27A', '#FFD27A', '#B9D49A', '#9CD49A', '#DCE8C6', '#E8F1D5', '#CADDB2', '#DDE7CC', '#F5F8EC', '#EEF4E3'),
    dark: { bg: '#0A110B', card: '#121C13', card2: '#1A281B', card3: '#243626', muted: '#A3B59E' },
    light: { bg: '#F5F8EC', card: '#ffffff', card2: '#EAF0DA', card3: '#DCE8C6', accent: '#5A7A1E', text: '#1E2A12', muted: '#66735A' },
  },
  {
    id: 'flow', name: 'Renk akışı', motion: 'flow', m: ['#ff5fa2', '#7c5cff', '#22d3ee'], btn: '#FF8FC8',
    p: pastels('#C49BFF', '#7FE0FF', '#FF9BD2', '#8FE3C0', '#E2D3F7', '#EEE3FA', '#D7C2F2', '#E5D9F3', '#F8F3FF', '#F2EBFC'),
    dark: { bg: '#120A1E', card: '#1C1230', card2: '#271A42', card3: '#342456', muted: '#B3A2CF' },
    light: { bg: '#F8F3FF', card: '#ffffff', card2: '#EFE5FC', card3: '#E2D3F7', accent: '#7A3FC8', text: '#24123D', muted: '#6E5E86' },
  },
  {
    id: 'cosmos', name: 'Kozmos', motion: 'cosmos', m: ['#7c5cff', '#ff5f6d', '#22d3ee'], btn: '#A99BFF',
    p: pastels('#A99BFF', '#7FD8FF', '#FF9BB8', '#7FE3C4', '#D5D0F5', '#E2F3EE', '#C4BEEB', '#D8D4EE', '#F2F0FF', '#ECEAFA'),
    dark: { bg: '#05030C', card: '#0F0B1C', card2: '#19132D', card3: '#241C3E', muted: '#A69CC4' },
    light: { bg: '#F2F0FF', card: '#ffffff', card2: '#E7E3FB', card3: '#D5D0F5', accent: '#4F3FC8', text: '#151033', muted: '#5F5A80' },
  },
  {
    id: 'fireplace', name: 'Şömine', motion: 'fireplace', m: ['#ff7a18', '#ff3d2e', '#ffd166'], btn: '#FF9A4D',
    p: pastels('#FFB070', '#FFD08A', '#F2A0A0', '#D6C68A', '#F5D3BD', '#F8E5CC', '#EDBFA5', '#F0D4C2', '#FFF1E6', '#FBEBDD'),
    dark: { bg: '#120806', card: '#1E0F0A', card2: '#2B160F', card3: '#3A1E14', muted: '#C7A08F' },
    light: { bg: '#FFF1E6', card: '#FFFBF7', card2: '#F7E1D2', card3: '#F2CDB6', accent: '#B0471E', text: '#3A1508', muted: '#87604F' },
  },
  {
    id: 'galaxy', name: 'Galaksi', motion: 'galaxy', m: ['#b06bff', '#ff5fb0', '#5fd0ff'], btn: '#D38BFF',
    p: pastels('#B49CFF', '#8FD3FF', '#FF9AD5', '#86E3CF', '#D7CFF7', '#E0F4F0', '#C6BCEE', '#D9D3F0', '#F3F0FF', '#ECE8FB'),
    dark: { bg: '#04020D', card: '#0E0A20', card2: '#181133', card3: '#231A47', muted: '#A9A0D0' },
    light: { bg: '#F3F0FF', card: '#ffffff', card2: '#E8E3FB', card3: '#D7CFF7', accent: '#5A3CC8', text: '#170F36', muted: '#625A85' },
  },
  {
    id: 'retro', name: 'Retro', motion: 'retro', m: ['#ff71ce', '#01cdfe', '#fffb96'], btn: '#FF71CE',
    p: pastels('#FF71CE', '#01CDFE', '#B967FF', '#05FFA1', '#F6C9EA', '#C9F7E6', '#E4B6F2', '#EBCDEF', '#FFF0FA', '#F7E6F5'),
    dark: { bg: '#12041F', card: '#1D0A30', card2: '#2A1045', card3: '#3A185C', muted: '#C3A2D8' },
    light: { bg: '#FFF0FA', card: '#ffffff', card2: '#FBE0F2', card3: '#F6C9EA', accent: '#B0127A', text: '#2B0A2A', muted: '#7A5577' },
  },
  {
    id: 'bosphorus', name: 'Boğaz', motion: 'bosphorus', m: ['#ffd27a', '#3a7bd5', '#7fdbff'], btn: '#FFD27A',
    p: pastels('#7FB2FF', '#7FDBFF', '#A9B8F5', '#6FD6B8', '#C7D5EE', '#D2EEE7', '#B2C6E6', '#CCD8EA', '#EFF4FC', '#E4EEF8'),
    dark: { bg: '#050D1C', card: '#0C1A30', card2: '#132541', card3: '#1C3253', muted: '#9DB0CC' },
    light: { bg: '#EEF3FA', card: '#ffffff', card2: '#E0E9F5', card3: '#C7D5EE', accent: '#1E4F96', text: '#0B1C36', muted: '#4E6383' },
  },
  {
    id: 'kizkulesi', name: 'Kız Kulesi', motion: 'kizkulesi', m: ['#ff8c42', '#ff4f7b', '#ffd166'], btn: '#FF8F70',
    p: pastels('#FF9E7A', '#FFC48A', '#D79BD8', '#9FD3C0', '#F4D0CC', '#F6E3D8', '#E9BCC3', '#EED5D4', '#FFF2EC', '#FBE9E6'),
    dark: { bg: '#1A0E1C', card: '#26152A', card2: '#331D38', card3: '#43284A', muted: '#C9A7C4' },
    light: { bg: '#FFF2EC', card: '#FFFBF9', card2: '#F8E2DC', card3: '#F2CBC4', accent: '#A8432F', text: '#36141A', muted: '#85605F' },
  },
  {
    id: 'amber', name: 'Amber gece', motion: 'amber', m: ['#f5a623', '#ffcf7a', '#ff8a3d'], btn: '#F5A623',
    p: pastels('#F5B85C', '#FFD58A', '#E8A98A', '#C9C98A', '#F2D9B5', '#F6E8CF', '#E6C49A', '#EED9BE', '#FFF6E8', '#FBEFDD'),
    dark: { bg: '#04060B', card: '#0E1118', card2: '#171B25', card3: '#222836', muted: '#B5A78F', line: 'rgb(245 166 35 / 0.12)', lineStrong: 'rgb(245 166 35 / 0.26)' },
    light: { bg: '#FFF6E8', card: '#FFFDF9', card2: '#F7EAD4', card3: '#F2D9B5', accent: '#A8650C', text: '#2A1A06', muted: '#7D6A4E' },
  },
  {
    id: 'moonlight', name: 'Ay ışığı', motion: 'moonlight', m: ['#c9d6ff', '#7aa2ff', '#e8eeff'], btn: '#C9D6FF',
    p: pastels('#A9BCF2', '#B8DCF5', '#C4C6EE', '#A8D6CC', '#D6DEF4', '#E2EEF2', '#C3CDEA', '#D8DEEE', '#F2F5FD', '#E9EEF9'),
    dark: { bg: '#060A16', card: '#0E1424', card2: '#161E33', card3: '#202A44', muted: '#A4AFCB' },
    light: { bg: '#F2F5FD', card: '#ffffff', card2: '#E5EBF8', card3: '#D6DEF4', accent: '#3A55A6', text: '#111A33', muted: '#56607E' },
  },
  {
    id: 'deco', name: 'Art Deco', motion: 'deco', m: ['#d4af37', '#1f8a70', '#8c1c3a'], btn: '#D4AF37',
    p: pastels('#E2C774', '#9FD8C4', '#D9A3B0', '#8FCFB0', '#EADDB8', '#E6F0E3', '#D8C69A', '#E9DEC5', '#FBF6EA', '#F3ECDC'),
    dark: { bg: '#0B0907', card: '#16120D', card2: '#211B13', card3: '#2E261B', muted: '#B8A88A', line: 'rgb(212 175 55 / 0.14)', lineStrong: 'rgb(212 175 55 / 0.3)' },
    light: { bg: '#FBF6EA', card: '#FFFDF8', card2: '#F3EAD3', card3: '#E8D9B3', accent: '#8A6A12', text: '#1E1708', muted: '#6E6247' },
  },
  {
    id: 'ukiyoe', name: 'Ukiyo-e', motion: 'ukiyoe', m: ['#2f5d9a', '#c8323c', '#e8dcc0'], btn: '#E8705F',
    p: pastels('#7FA3D6', '#A9C8E6', '#C9A0A8', '#A8C9A0', '#D6DCE8', '#E8ECE0', '#B9C6DD', '#D3D9E4', '#F5EFE2', '#EEE6D6'),
    dark: { bg: '#0A1424', card: '#122036', card2: '#1A2C48', card3: '#243A5C', muted: '#A7B4CB' },
    light: { bg: '#F5EFE2', card: '#FFFCF5', card2: '#ECE3D0', card3: '#DED2B8', accent: '#1F3F6E', text: '#141B2B', muted: '#5E6578' },
  },
  {
    id: 'neon', name: 'Neon tabela', motion: 'neon', m: ['#1ff2d9', '#ff3d9e', '#3d75ff'], btn: '#1FF2D9',
    p: pastels('#5FE8DA', '#8FD8FF', '#FF8CC6', '#7FF0B8', '#C8EEF0', '#D8F7EE', '#B8D8F0', '#D6E2F0', '#F1FCFC', '#E6F6F8'),
    dark: { bg: '#05080F', card: '#0D1220', card2: '#151B2E', card3: '#1F2740', muted: '#9AA8C4', line: 'rgb(31 242 217 / 0.12)', lineStrong: 'rgb(255 61 158 / 0.28)' },
    light: { bg: '#F1FCFC', card: '#ffffff', card2: '#E0F4F5', card3: '#C8EEF0', accent: '#B0127A', text: '#0A1420', muted: '#4F6070' },
  },
  // Illustrated scenes, two colour variants each (FAMILIES below).
  {
    id: 'kapadokya', name: 'Kapadokya şafağı', motion: 'kapadokya', m: ['#ff9a62', '#ff6f91', '#ffd27a'], btn: '#FF9A62',
    p: pastels('#FFA77F', '#FFC98A', '#E39BC0', '#B9D08F', '#F6D4C4', '#F8E6D2', '#EDBFB4', '#F0D6CC', '#FFF4EC', '#FBEAE2'),
    dark: { bg: '#1E1220', card: '#2A1A2C', card2: '#36223A', card3: '#462D4B', muted: '#CDAFC4' },
    light: { bg: '#FFF3EA', card: '#FFFCF9', card2: '#F9E4D6', card3: '#F2CDB8', accent: '#B14A2A', text: '#3A1A14', muted: '#8A6355' },
  },
  {
    id: 'kapadokyagece', name: 'Kapadokya gecesi', motion: 'kapadokyagece', m: ['#ffb35c', '#8a7cff', '#ffe29a'], btn: '#FFB35C',
    p: pastels('#9FA4FF', '#FFC27A', '#C59BFF', '#8FD6B8', '#CBCDF2', '#E8DCF5', '#B8B6EA', '#D0CFEE', '#F1F0FF', '#E7E6FA'),
    dark: { bg: '#0D0F24', card: '#171A36', card2: '#202447', card3: '#2B305A', muted: '#A7AAD3' },
    light: { bg: '#F1F0FF', card: '#ffffff', card2: '#E5E3FA', card3: '#CFCCF2', accent: '#4A3FB0', text: '#16143A', muted: '#5D5A88' },
  },
  {
    id: 'fener', name: 'Deniz feneri', motion: 'fener', m: ['#ffe08a', '#3aa0ff', '#8ff0ff'], btn: '#FFE08A',
    p: pastels('#7FC4FF', '#8FF0FF', '#A3B4FF', '#6FDCC0', '#C2DCF2', '#D2F2EE', '#ADCBEA', '#C7DBEE', '#EDF6FD', '#E2F0FA'),
    dark: { bg: '#06121F', card: '#0D1F33', card2: '#142B45', card3: '#1C3858', muted: '#94AECA' },
    light: { bg: '#EDF6FD', card: '#ffffff', card2: '#DEECF8', card3: '#C2DCF2', accent: '#1A5E9A', text: '#0A2238', muted: '#4C6A86' },
  },
  {
    id: 'firtina', name: 'Fırtına', motion: 'firtina', m: ['#fff2b0', '#6f8fb8', '#b8d8ff'], btn: '#E8E2B8',
    p: pastels('#9DB4D6', '#B8D8FF', '#A9A9D6', '#8CC7B5', '#CBD5E3', '#DCE6EE', '#BCC6D8', '#D0D7E2', '#F0F3F7', '#E5EAF0'),
    dark: { bg: '#0A0F16', card: '#131A24', card2: '#1B2431', card3: '#253040', muted: '#9FAABB' },
    light: { bg: '#F0F3F7', card: '#ffffff', card2: '#E3E8EF', card3: '#CBD5E3', accent: '#2F4E73', text: '#111A26', muted: '#56637A' },
  },
  {
    id: 'yagmur', name: 'Yağmurlu şehir', motion: 'yagmur', m: ['#ff5fa2', '#4fc3ff', '#ffd166'], btn: '#FF7AB0',
    p: pastels('#FF8FBE', '#7FD3FF', '#B49BFF', '#7FE0C0', '#F3C7DA', '#CDEBF6', '#E0B8E0', '#DCCDE8', '#FDF1F7', '#EEF4FB'),
    dark: { bg: '#0B0E1A', card: '#141829', card2: '#1C2238', card3: '#262D48', muted: '#A6AECB' },
    light: { bg: '#F4F2FA', card: '#ffffff', card2: '#E8E5F4', card3: '#D3CFEA', accent: '#B0306E', text: '#1A1430', muted: '#625C80' },
  },
  {
    id: 'kafe', name: 'Yağmurlu kafe', motion: 'kafe', m: ['#ffb25c', '#ff7a45', '#ffe0a3'], btn: '#FFB25C',
    p: pastels('#FFBE85', '#FFD9A0', '#E6A58F', '#C9CD8F', '#F3D8C2', '#F7EAD5', '#EAC3AA', '#EED9C8', '#FFF6EC', '#FBEFE3'),
    dark: { bg: '#1A120C', card: '#261A12', card2: '#33231A', card3: '#432F23', muted: '#CBB09B' },
    light: { bg: '#FFF6EC', card: '#FFFCF8', card2: '#F7E8D8', card3: '#EED3BA', accent: '#9A4F1C', text: '#33200F', muted: '#836550' },
  },
  {
    id: 'kulube', name: 'Orman evi', motion: 'kulube', m: ['#ffc46b', '#5fd39b', '#ffe7a8'], btn: '#FFC46B',
    p: pastels('#8FD6A8', '#FFD08A', '#A8C49B', '#6FCFB0', '#CDE6CF', '#E6F2DA', '#BFD8BE', '#D3E4D0', '#F1F8F0', '#E6F1E4'),
    dark: { bg: '#0A1512', card: '#12221D', card2: '#1A2F28', card3: '#243D34', muted: '#9DBBAE' },
    light: { bg: '#F1F8F0', card: '#ffffff', card2: '#E2EEE0', card3: '#C9DFC6', accent: '#2E6B47', text: '#10261A', muted: '#53705F' },
  },
  {
    id: 'kulubekar', name: 'Karlı kulübe', motion: 'kulubekar', m: ['#ffd08a', '#9cc8ff', '#ffffff'], btn: '#FFD08A',
    p: pastels('#A9CBFF', '#FFD9A0', '#B9B5F0', '#9FD9CF', '#D2DFF2', '#EEF2F8', '#C6D0EA', '#D8DFEE', '#F4F7FC', '#E9EFF8'),
    dark: { bg: '#0C1424', card: '#152036', card2: '#1E2C47', card3: '#283959', muted: '#A4B4D0' },
    light: { bg: '#F4F7FC', card: '#ffffff', card2: '#E6ECF6', card3: '#CDD8EC', accent: '#2C4F86', text: '#0F1C33', muted: '#53637F' },
  },
  // Still themes
  {
    id: 'evra', name: 'Evra',
    p: pastels('#9AAFDD', '#9ED5FD', '#B3C6EA', '#B3C6B3', '#CDD7F0', '#DAE7D1', '#B8CBE4', '#CFDBE7', '#EDEEFB', '#E1EDF1'),
    dark: { bg: '#0E1322', card: '#151B2E', card2: '#1C2440', card3: '#283153', muted: '#9AA5C6' },
    light: { bg: '#EDEEFB', card: '#ffffff', card2: '#E6EBF8', card3: '#CDD7F0', accent: '#4A64AC', text: '#1A2240', muted: '#5C6787' },
  },
  {
    id: 'ocean', name: 'Okyanus',
    p: pastels('#7FCBD6', '#8FE0F0', '#A6C8D8', '#9FD3BE', '#C6E3EA', '#D2EFE6', '#B0D6DF', '#CBE2E8', '#E8F6F8', '#E0F2F4'),
    dark: { bg: '#0A1A1F', card: '#10252C', card2: '#16323B', card3: '#1F414C', muted: '#8FB0B8' },
    light: { bg: '#E8F6F8', card: '#ffffff', card2: '#DCEFF2', card3: '#C6E3EA', accent: '#1F7A8C', text: '#123038', muted: '#557A83' },
  },
  {
    id: 'forest', name: 'Orman',
    p: pastels('#9CCB9A', '#A8D8C8', '#C3D3A4', '#B5D69A', '#D3E3C8', '#E2EDD3', '#BFD8B8', '#D6E4CE', '#EEF5E9', '#E6F0E2'),
    dark: { bg: '#0E1710', card: '#152117', card2: '#1C2C1F', card3: '#27392A', muted: '#9AB09D' },
    light: { bg: '#EEF5E9', card: '#ffffff', card2: '#E1ECDA', card3: '#D3E3C8', accent: '#3E7A45', text: '#1B2E1E', muted: '#5F7563' },
  },
  {
    id: 'sunset', name: 'Gün batımı',
    p: pastels('#F2A48A', '#F7C59F', '#E8A5B8', '#C9D6A3', '#F3D5C8', '#F6E6D3', '#EBC3B5', '#F0D9CF', '#FCF1EB', '#FAEDE6'),
    dark: { bg: '#1A1110', card: '#251816', card2: '#33211E', card3: '#432C28', muted: '#C0A39C' },
    light: { bg: '#FCF1EB', card: '#FFFCFA', card2: '#F5E3DA', card3: '#F3D5C8', accent: '#B4533A', text: '#3A1F19', muted: '#86675F' },
  },
  {
    id: 'lavender', name: 'Lavanta',
    p: pastels('#B9A6E8', '#C7B8F5', '#E0A8D8', '#A8D0C0', '#DCD3F3', '#E9E1F7', '#CBBDE9', '#DED6F0', '#F4F0FC', '#EFEAF9'),
    dark: { bg: '#15111F', card: '#1E182C', card2: '#29213C', card3: '#362C4E', muted: '#A69BC0' },
    light: { bg: '#F4F0FC', card: '#ffffff', card2: '#E9E2F8', card3: '#DCD3F3', accent: '#6A4FB0', text: '#271F3D', muted: '#6E6487' },
  },
  {
    id: 'graphite', name: 'Grafit',
    p: pastels('#B8BEC9', '#A9C4D6', '#C2C2CC', '#B4C4B4', '#D4D7DD', '#DFE3DF', '#C6CBD3', '#D8DBE0', '#F1F2F4', '#ECEEF0'),
    dark: { bg: '#0F1012', card: '#18191C', card2: '#222327', card3: '#2E3035', muted: '#9A9DA5' },
    light: { bg: '#F1F2F4', card: '#ffffff', card2: '#E6E8EB', card3: '#D4D7DD', accent: '#4A5260', text: '#1C1E22', muted: '#646973' },
  },
  {
    id: 'sakura', name: 'Sakura',
    p: pastels('#F2A9C4', '#F7C6D6', '#D9B0E0', '#B8D8C0', '#F5D6E1', '#F8E7EC', '#EBC0D0', '#F0D7E0', '#FDF2F6', '#FAEAF0'),
    dark: { bg: '#170F14', card: '#22161D', card2: '#2E1E28', card3: '#3D2835', muted: '#C3A3B3' },
    light: { bg: '#FDF2F6', card: '#ffffff', card2: '#F8E4EC', card3: '#F5D6E1', accent: '#B03F6E', text: '#36121F', muted: '#866171' },
  },
  {
    id: 'sand', name: 'Kum',
    p: pastels('#D9BF94', '#E8D3AE', '#CDB9A2', '#BFC79A', '#EADFCB', '#F1E9D8', '#DDCDB2', '#E8DDCA', '#FAF6EE', '#F5EFE3'),
    dark: { bg: '#15120D', card: '#1F1B14', card2: '#2A251C', card3: '#373026', muted: '#B5A890' },
    light: { bg: '#FAF6EE', card: '#FFFDF8', card2: '#F1E9D8', card3: '#EADFCB', accent: '#8A6A2E', text: '#2B2214', muted: '#76684F' },
  },
  {
    id: 'mint', name: 'Nane',
    p: pastels('#8FD9C0', '#A6E6DA', '#A9CBE0', '#B3E0A6', '#CBEDE2', '#DDF4EC', '#B5E0D2', '#D0EAE2', '#F0FBF7', '#E6F7F1'),
    dark: { bg: '#0A1613', card: '#11211D', card2: '#182D28', card3: '#213B35', muted: '#93B8AE' },
    light: { bg: '#F0FBF7', card: '#ffffff', card2: '#E0F4EC', card3: '#CBEDE2', accent: '#1F7F64', text: '#0F2B24', muted: '#517A6F' },
  },
  {
    id: 'midnight', name: 'Gece yarısı',
    p: pastels('#8FA8F0', '#8FD0F5', '#B2B4EE', '#93D6B8', '#C9D2F2', '#D5EEE6', '#B7C3EA', '#CDD4EE', '#F1F3FC', '#E7ECF9'),
    dark: { bg: '#000000', card: '#0A0B10', card2: '#12141C', card3: '#1C1F2A', muted: '#9AA2BC', line: 'rgb(143 168 240 / 0.12)', lineStrong: 'rgb(143 168 240 / 0.24)' },
    light: { bg: '#F1F3FC', card: '#ffffff', card2: '#E4E8F7', card3: '#C9D2F2', accent: '#3349A8', text: '#0B1230', muted: '#525C80' },
  },
  {
    id: 'inkwash', name: 'Mürekkep',
    p: pastels('#C9C2B6', '#B8C4C8', '#D9A89F', '#B8C2AE', '#E2DCCF', '#EAE6DC', '#CFC8BB', '#DDD7CB', '#F7F3EA', '#EFEADF'),
    dark: { bg: '#12110F', card: '#1C1A17', card2: '#26231F', card3: '#332F29', muted: '#A9A297' },
    light: { bg: '#F2ECDE', card: '#FBF8F0', card2: '#E9E1CF', card3: '#DCD2BC', accent: '#B02E22', text: '#1A1714', muted: '#6B645A' },
  },
  {
    id: 'riso', name: 'Risograf',
    p: pastels('#6FB4E6', '#FF8CCB', '#A8A0E6', '#8FD6B0', '#F6D9E8', '#FFF4B8', '#B8D6EE', '#E8DCEE', '#FBF7EE', '#F4EEE2'),
    dark: { bg: '#101525', card: '#18203A', card2: '#212B4A', card3: '#2C385C', muted: '#A6AECB' },
    light: { bg: '#F4EEE2', card: '#FFFCF6', card2: '#ECE3D2', card3: '#E0D4BC', accent: '#0078BF', text: '#1B2340', muted: '#5F6580' },
  },
  {
    id: 'blueprint', name: 'Mavi baskı',
    p: pastels('#8FB3E6', '#A9D2F2', '#B4BEEA', '#9FD3C8', '#C9D9EF', '#DCEBF3', '#B3C8E8', '#CCD8EC', '#EEF4FB', '#E3ECF7'),
    dark: { bg: '#0D1A36', card: '#18336B', card2: '#1F3F80', card3: '#2A58A6', muted: '#B9CBE6', line: 'rgb(231 240 249 / 0.16)', lineStrong: 'rgb(231 240 249 / 0.32)' },
    light: { bg: '#E7F0F9', card: '#ffffff', card2: '#D6E4F3', card3: '#BBD0EA', accent: '#18336B', text: '#0D1A36', muted: '#4B6185' },
  },
  {
    id: 'chalkboard', name: 'Kara tahta',
    p: pastels('#F2B36A', '#F2E38A', '#A9D6C0', '#9CCFA8', '#DDE6D6', '#EEF2E6', '#C7D8C8', '#DCE4D8', '#F4F6EF', '#EBEFE5'),
    dark: { bg: '#16241D', card: '#1E3128', card2: '#263D32', card3: '#304A3D', muted: '#B4C4B8', line: 'rgb(240 240 230 / 0.12)', lineStrong: 'rgb(240 240 230 / 0.26)' },
    light: { bg: '#EEF0E8', card: '#FBFCF8', card2: '#E1E6DA', card3: '#CDD6C6', accent: '#2E5A44', text: '#15221B', muted: '#56685C' },
  },
  {
    id: 'stainedglass', name: 'Vitray',
    p: pastels('#6F8CFF', '#E0566B', '#B98CFF', '#5FC98A', '#F2C14E', '#D6E8D8', '#A9B6F0', '#CCD2EE', '#F2F0F8', '#E8E6F4'),
    dark: { bg: '#070D24', card: '#0E1838', card2: '#15224D', card3: '#1F2F63', muted: '#A3AED6' },
    light: { bg: '#F2F0F8', card: '#ffffff', card2: '#E4E2F2', card3: '#CFCBE8', accent: '#2A3FA8', text: '#0E1230', muted: '#565A80' },
  },
  {
    id: 'contrast', name: 'Yüksek kontrast',
    p: pastels('#A9BDF0', '#9EDCFF', '#C3D2F5', '#A8DDA8', '#DCE4F7', '#E4F0DC', '#C6D6EE', '#DCE5EF', '#FFFFFF', '#F2F6F8'),
    dark: { bg: '#000000', card: '#0B0B10', card2: '#17171F', card3: '#262632', muted: '#BEC2D6', line: 'rgb(255 255 255 / 0.18)', lineStrong: 'rgb(255 255 255 / 0.32)' },
    light: { bg: '#FFFFFF', card: '#FFFFFF', card2: '#EEF0F6', card3: '#D9DEEC', accent: '#233C94', text: '#05091A', muted: '#3E4563', line: 'rgb(0 0 0 / 0.22)', lineStrong: 'rgb(0 0 0 / 0.38)' },
  },
];

// Themes that differ mostly in colour are one family: the Customize panel shows one card per family and
// its variants as colour dots under it. Every palette is in exactly one family.
export const FAMILIES = [
  { id: 'night', name: 'Gece gökyüzü', ids: ['night', 'northern', 'connected', 'moonlight'] },
  { id: 'gold', name: 'Altın', ids: ['showcase', 'deco'] },
  { id: 'warm', name: 'Sıcak ışıklar', ids: ['ember', 'fireplace'] },
  { id: 'fireflies', name: 'Ateş böcekleri', ids: ['fireflies', 'amber'] },
  { id: 'sea', name: 'Deniz', ids: ['deepsea', 'ukiyoe'] },
  { id: 'space', name: 'Uzay', ids: ['flow', 'cosmos', 'galaxy'] },
  { id: 'neon', name: 'Neon', ids: ['retro', 'neon'] },
  { id: 'istanbul', name: 'İstanbul', ids: ['bosphorus', 'kizkulesi'] },
  { id: 'winter', name: 'Kış', ids: ['winter'] },
  { id: 'cappadocia', name: 'Kapadokya', ids: ['kapadokya', 'kapadokyagece'] },
  { id: 'lighthouse', name: 'Deniz feneri', ids: ['fener', 'firtina'] },
  { id: 'rain', name: 'Yağmur', ids: ['yagmur', 'kafe'] },
  { id: 'cabin', name: 'Orman evi', ids: ['kulube', 'kulubekar'] },
  { id: 'plain', name: 'Sade renkler', ids: ['evra', 'ocean', 'forest', 'sunset', 'lavender', 'sakura', 'sand', 'mint', 'graphite', 'midnight'] },
  { id: 'art', name: 'Sanat atölyesi', ids: ['inkwash', 'riso', 'blueprint', 'chalkboard', 'stainedglass'] },
  { id: 'contrast', name: 'Yüksek kontrast', ids: ['contrast'] },
];
export const familyOf = (paletteId) => FAMILIES.find((f) => f.ids.includes(paletteId)) || FAMILIES.find((f) => f.id === 'plain');
// The colour a variant's dot shows: its button colour, else its accent.
export const variantColour = (p) => p.btn || p.light.accent;

// Accent colours offered on top of any theme ('' = the theme's own).
export const ACCENTS = ['#9AAFDD', '#7FCBD6', '#9CCB9A', '#E9BE7C', '#F2A48A', '#E8A5B8', '#B9A6E8', '#B8BEC9'];

// Colours a quick action button can take ('' = its own). Pastels follow the theme.
export const BUTTON_COLOURS = [
  ['var(--p-sky)', 'Blue'], ['var(--p-splash)', 'Sky'], ['var(--p-seawash)', 'Green'], ['var(--p-mint)', 'Mint'],
  ['var(--p-denim)', 'Lilac'], ['#E9BE7C', 'Amber'], ['#F2A48A', 'Coral'], ['#F27D89', 'Red'], ['#B9A6E8', 'Violet'],
  ['#5FD3C4', 'Teal'], ['#F49BC1', 'Pink'], ['#D4AF37', 'Gold'], ['#9BE36B', 'Lime'], ['#B8BEC9', 'Grey'],
];
// Icons a quick action button can show.
export const BUTTON_ICONS = ['tv', 'film', 'flame', 'heater', 'sun', 'moon', 'bulb', 'power', 'music', 'party', 'gamepad', 'dinner', 'bed', 'sunrise', 'leaf', 'lock', 'sparkle', 'home',
  'fan', 'air', 'curtain', 'blind', 'door', 'shield', 'bell', 'camera', 'speaker', 'vacuum', 'kettle', 'paw', 'plug', 'clock', 'snow', 'rain', 'thermometer', 'droplet'];

export const paletteById = (id) => PALETTES.find((p) => p.id === id) || PALETTES.find((p) => p.id === 'evra');

// Self-check: each palette in exactly one family, and every family id names a palette.
for (const p of PALETTES) console.assert(FAMILIES.filter((f) => f.ids.includes(p.id)).length === 1, `theme family: ${p.id}`);
for (const f of FAMILIES) for (const id of f.ids) console.assert(PALETTES.some((p) => p.id === id), `theme family ${f.id}: ${id}`);
