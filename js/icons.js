// A small line-icon set drawn on a 24-unit grid. icon('name') returns an <svg>.

const P = {
  home: 'M4 10.4 12 4l8 6.4V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19zM10 20.5v-5.2a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v5.2',
  remote: 'M10.2 2.5h3.6a3.2 3.2 0 0 1 3.2 3.2v12.6a3.2 3.2 0 0 1 -3.2 3.2h-3.6a3.2 3.2 0 0 1 -3.2 -3.2v-12.6a3.2 3.2 0 0 1 3.2 -3.2zM12 5.6a1.9 1.9 0 1 1 0 3.8a1.9 1.9 0 1 1 0 -3.8zM10 12.5h.01M14 12.5h.01M10 16h.01M14 16h.01',
  chart: 'M5.4 12.5h1.2a1.4 1.4 0 0 1 1.4 1.4v5.2a1.4 1.4 0 0 1 -1.4 1.4h-1.2a1.4 1.4 0 0 1 -1.4 -1.4v-5.2a1.4 1.4 0 0 1 1.4 -1.4zM11.4 7.5h1.2a1.4 1.4 0 0 1 1.4 1.4v10.2a1.4 1.4 0 0 1 -1.4 1.4h-1.2a1.4 1.4 0 0 1 -1.4 -1.4v-10.2a1.4 1.4 0 0 1 1.4 -1.4zM17.4 3.5h1.2a1.4 1.4 0 0 1 1.4 1.4v14.2a1.4 1.4 0 0 1 -1.4 1.4h-1.2a1.4 1.4 0 0 1 -1.4 -1.4v-14.2a1.4 1.4 0 0 1 1.4 -1.4z',
  robot: 'M7.5 8h9a3.5 3.5 0 0 1 3.5 3.5v5a3.5 3.5 0 0 1 -3.5 3.5h-9a3.5 3.5 0 0 1 -3.5 -3.5v-5a3.5 3.5 0 0 1 3.5 -3.5zM12 8V5M12 2.7a1.3 1.3 0 1 1 0 2.6a1.3 1.3 0 1 1 0 -2.6zM9 12.3a1.2 1.2 0 1 1 0 2.4a1.2 1.2 0 1 1 0 -2.4zM15 12.3a1.2 1.2 0 1 1 0 2.4a1.2 1.2 0 1 1 0 -2.4zM10 17h4M2.5 12.5v3.5M21.5 12.5v3.5',
  gear: 'M10.13 4.94L10.44 2.63L13.56 2.63L13.87 4.94L15.67 5.69L17.52 4.27L19.73 6.48L18.31 8.33L19.06 10.13L21.37 10.44L21.37 13.56L19.06 13.87L18.31 15.67L19.73 17.52L17.52 19.73L15.67 18.31L13.87 19.06L13.56 21.37L10.44 21.37L10.13 19.06L8.33 18.31L6.48 19.73L4.27 17.52L5.69 15.67L4.94 13.87L2.63 13.56L2.63 10.44L4.94 10.13L5.69 8.33L4.27 6.48L6.48 4.27L8.33 5.69zM12 8.8a3.2 3.2 0 1 1 0 6.4a3.2 3.2 0 1 1 0 -6.4z',
  power: 'M12 3v8M6.4 6.6a8 8 0 1 0 11.2 0',
  thermometer: 'M10 13.5V5a2 2 0 1 1 4 0v8.5a4 4 0 1 1-4 0z',
  droplet: 'M12 3.5s6 6.6 6 10.5a6 6 0 0 1-12 0c0-3.9 6-10.5 6-10.5z',
  window: 'M5 3.5h14v17H5zM12 3.5v17M5 12h14',
  person: 'M12 7.5a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5zM9 21l1.5-6.5L8 12l4-3 3 3 2.5 1M10.5 14.5 13 16l1.5 5',
  plug: 'M9 2.5v5M15 2.5v5M6.5 7.5h11v3a5.5 5.5 0 0 1-11 0zM12 16v5.5',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.4.3.6.8.6 1.3V16h6v-.9c0-.5.2-1 .6-1.3A6 6 0 0 0 12 3z',
  tv: 'M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 21h8M12 17v4',
  heater: 'M6 5v12M10 5v12M14 5v12M18 5v12M4 17h16M6 20v-3M18 20v-3M4 5h16',
  lock: 'M6 11h12v9.5H6zM8.5 11V7.5a3.5 3.5 0 0 1 7 0V11',
  mail: 'M3.5 6h17v12h-17zM3.5 6.5l8.5 6.5 8.5-6.5',
  suitcase: 'M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M4 7h16v12H4zM9 7v12M15 7v12',
  copy: 'M9 9h10v11H9zM5 15V4h10',
  smartphone: 'M7 2.5h10a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 20V4A1.5 1.5 0 0 1 7 2.5zM11 18.5h2',
  phone: 'M6.5 3.5h3l1.5 4.5-2 1.5a11 11 0 0 0 5.5 5.5l1.5-2 4.5 1.5v3a2 2 0 0 1-2 2A16.5 16.5 0 0 1 4.5 5.5a2 2 0 0 1 2-2z',
  wrench: 'M14.5 3.5a5 5 0 0 0-4.6 6.9L3.5 16.8l3.7 3.7 6.4-6.4a5 5 0 0 0 6.9-4.6l-3 3-3-.5-.5-3z',
  leaf: 'M5 19c0-8.5 5.5-14 15-14 0 9.5-5.5 15-14 15M5 19l7-7',
  flame: 'M12 21a6 6 0 0 0 6-6c0-4.5-4-6-4-10-3 1.5-5 4.5-5 7.5-1.2-.6-1.8-1.8-2-3-1.4 1.6-1 3.6-1 5.5a6 6 0 0 0 6 6z',
  moon: 'M20 14.2A8 8 0 1 1 9.8 4a6.5 6.5 0 0 0 10.2 10.2z',
  sun: 'M12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  left: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  play: 'M8 5v14l11-7z',
  pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
  stop: 'M6 6h12v12H6z',
  shield: 'M12 3l7 3v5c0 4.5-3 8.4-7 10-4-1.6-7-5.5-7-10V6zM9 12l2 2 4-4',
  ear: 'M7 10a5 5 0 0 1 10 0c0 3-3 4-3 7a3 3 0 0 1-5.5 1.5M10 10a2 2 0 0 1 4 0',
  mic: 'M12 3.5a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0v-5a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v3.5M9 20.5h6',
  rewind: 'M11 7v10l-7-5zM20 7v10l-7-5z',
  forward: 'M4 7v10l7-5zM13 7v10l7-5z',
  volume: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4zM16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11',
  mute: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4zM16.5 9.5l5 5M21.5 9.5l-5 5',
  back: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  input: 'M3 12h11M10 8l4 4-4 4M15 4h4a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 19 20h-4',
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'M5 12.5 10 17l9-10',
  bolt: 'M13.2 2.5 4.8 13.1a.6.6 0 0 0 .5 1H11l-1 7.4 8.4-10.6a.6.6 0 0 0-.5-1H12.2z',
  sparkle: 'M12 3.5l1.9 5.4 5.6 1.6-5.6 1.6L12 17.5l-1.9-5.4L4.5 10.5l5.6-1.6zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  cloud: 'M7 18.5h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.5A3.3 3.3 0 0 0 7 18.5z',
  battery: 'M3.5 8h15v8h-15zM18.5 10.5h2v3h-2M6 10.5v3',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5H5V6h5',
  toggle: 'M7.5 7h9a5 5 0 0 1 0 10h-9a5 5 0 0 1 0-10zM16.5 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  netflix: 'M8 3.5v17M16 3.5v17M8 3.5l8 17',
  ok: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  wifiOff: 'M3 3l18 18M8.5 16.4a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 4.2-2.4M19 12.9a10 10 0 0 0-2.4-1.6M2 9.3a15 15 0 0 1 4.3-2.7M22 9.3A15 15 0 0 0 11 5.6M12 20h.01',
  wifi: 'M2 9a15 15 0 0 1 20 0M5.5 12.5a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0M12 19.5h.01',
  camera: 'M5.5 7h13a3 3 0 0 1 3 3v7a3 3 0 0 1 -3 3h-13a3 3 0 0 1 -3 -3v-7a3 3 0 0 1 3 -3zM8.5 7l1.2-2a1 1 0 0 1 .9-.5h2.8a1 1 0 0 1 .9.5l1.2 2M12 9.9a3.6 3.6 0 1 1 0 7.2a3.6 3.6 0 1 1 0 -7.2zM17.8 10.3h.01',
  siren: 'M6 16v-5a6 6 0 0 1 12 0v5l1.5 2.5h-15zM10 21h4M12 2.5v1.5M4 5l1.2 1.2M20 5l-1.2 1.2',
  alert: 'M12 3.5 21.5 20h-19zM12 10v4.5M12 17.5h.01',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5.5M12 7.8h.01',
  waves: 'M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4',
  quake: 'M2 12h3.5l2-5 3 11 3-15 3 13 2-4H22',
  face: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8.5 14.2a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01',
  smoke: 'M4 6.5h16v2a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 8.5zM8 14.5c-1 1.2 1 2.2 0 3.6M12 14.5c-1 1.2 1 2.2 0 3.6M16 14.5c-1 1.2 1 2.2 0 3.6',
  valve: 'M3 13h18M3 18h18M3 13v5M21 13v5M12 13V8.5M7.5 5.5h9M12 5.5v3',
  curtain: 'M3 3.5h18M5 3.5c0 7 2.5 11 5 17H5zM19 3.5c0 7-2.5 11-5 17h5z',
  blind: 'M4 3.5h16M5 3.5v11h14v-11M5 7h14M5 10.5h14M12 14.5v4M10.5 20h3',
  shutter: 'M4 4h16v16H4zM4 8h16M4 12h16M4 16h16',
  sprout: 'M12 21v-9M12 12c0-4-3-6.5-7.5-6.5 0 4 3 6.5 7.5 6.5zM12 14.5c0-3.5 2.5-6 6.5-6 0 3.5-2.5 6-6.5 6z',
  cpu: 'M7 7h10v10H7zM10 10h4v4h-4zM9.5 3v4M14.5 3v4M9.5 17v4M14.5 17v4M3 9.5h4M3 14.5h4M17 9.5h4M17 14.5h4',
  tablet: 'M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2',
  radar: 'M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M12 12l5.5-5.5M19.5 12A7.5 7.5 0 1 1 12 4.5M16 12a4 4 0 1 1-4-4',
  door: 'M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17M4 21h16M14.5 12h.01',
  sos: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5v5.5M12 16.5h.01',
  air: 'M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8',
  wallswitch: 'M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM10 7h4v10h-4zM10 12h4',
  devil: 'M5.8 8.6C4.4 7.1 4 5 4.6 3c1.4.9 2.7 2.2 3.5 3.8M18.2 8.6C19.6 7.1 20 5 19.4 3c-1.4.9-2.7 2.2-3.5 3.8M12 21a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15zM8.6 12l2.2 1.2M15.4 12l-2.2 1.2M8.8 16.2c1.9 1.6 4.5 1.6 6.4 0',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20.5 20.5 16 16',
  // weather
  rain: 'M7 15.5h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.5A3.3 3.3 0 0 0 7 15.5zM8.5 18.5l-.8 2M12.5 18.5l-.8 2M16.5 18.5l-.8 2',
  snow: 'M7 15h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.5A3.3 3.3 0 0 0 7 15zM8.5 18.5h.01M12 20h.01M15.5 18.5h.01',
  storm: 'M7 15h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.5A3.3 3.3 0 0 0 7 15zM12.5 15l-2 3.5h3l-2 3.5',
  fog: 'M5 9.5h14M3.5 13.5h17M6 17.5h12',
  partly: 'M8.5 9.5a3.5 3.5 0 1 1 5.6-2.8M8.5 2.5v1M3.5 7.5h1M4.9 3.9l.7.7M9 20h8.5a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.6 1.2A2.9 2.9 0 0 0 9 20z',
  pin: 'M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  rooms: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  devices: 'M4.5 4.5h8.5a2 2 0 0 1 2 2v5.5a2 2 0 0 1 -2 2h-8.5a2 2 0 0 1 -2 -2v-5.5a2 2 0 0 1 2 -2zM17.6 8.5h2.3a1.6 1.6 0 0 1 1.6 1.6v8.8a1.6 1.6 0 0 1 -1.6 1.6h-2.3a1.6 1.6 0 0 1 -1.6 -1.6v-8.8a1.6 1.6 0 0 1 1.6 -1.6zM6.5 18.5h4.5M8.75 14v4.5M18.75 17.5h.01',
  clock: 'M12 3a9 9 0 1 1 0 18a9 9 0 1 1 0 -18zM12 7v5.2l3.3 2',
  bell: 'M5.8 16.8V11a6.2 6.2 0 0 1 12.4 0v5.8l1.3 1.8a.6.6 0 0 1-.5 1H5a.6.6 0 0 1-.5-1zM9.8 20.5a2.3 2.3 0 0 0 4.4 0',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  thermostat: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16.5a4.5 4.5 0 1 0 0-9M12 7.5V5',
  evra: 'M4 10 12 3.5l8 6.5v8.5H4zM12 10.8a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 1 0 0-4.6z',
  auto: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 3v18M12 7.5h6M12 12h8M12 16.5h6',
  send: 'M21 3 3 10.5l7.5 2.5L13 20.5 21 3zM10.5 13l4.5-4.5',
  // Scenes
  scenes: 'M5.5 3.5h3.5a2 2 0 0 1 2 2v3.5a2 2 0 0 1 -2 2h-3.5a2 2 0 0 1 -2 -2v-3.5a2 2 0 0 1 2 -2zM16.75 3.5a3.75 3.75 0 1 1 0 7.5a3.75 3.75 0 1 1 0 -7.5zM5.5 13h3.5a2 2 0 0 1 2 2v3.5a2 2 0 0 1 -2 2h-3.5a2 2 0 0 1 -2 -2v-3.5a2 2 0 0 1 2 -2zM15 13h3.5a2 2 0 0 1 2 2v3.5a2 2 0 0 1 -2 2h-3.5a2 2 0 0 1 -2 -2v-3.5a2 2 0 0 1 2 -2z',
  sunrise: 'M12 3v3M5.6 7.6 7 9M18.4 7.6 17 9M3 16h18M7 16a5 5 0 0 1 10 0M8 20h8',
  bed: 'M3 18.5V6.5M3 14h18v4.5M21 14v-1.5a3 3 0 0 0-3-3h-7.5V14M6.5 12.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  party: 'M12 3a5 5 0 0 0-5 5c0 3.6 3 6.5 5 7 2-.5 5-3.4 5-7a5 5 0 0 0-5-5zM11 15h2l-1 1.6zM12 16.6c0 2-2 2.4-2 4.4M19 4l.6 1.6L21 6l-1.4.5L19 8l-.6-1.5L17 6l1.4-.4z',
  film: 'M4 9h16v10.5H4zM4 9l1.5-4.5L20 4.5 20 9M8.5 4.5 7 9M13 4.5 11.5 9M17.5 4.5 16 9',
  gamepad: 'M7.5 8.5h9a4.5 4.5 0 0 1 4.4 5.4l-.6 2.8a2 2 0 0 1-3.4 1L14.5 15.5h-5l-2.4 2.2a2 2 0 0 1-3.4-1l-.6-2.8a4.5 4.5 0 0 1 4.4-5.4zM8.5 10.8v3.4M6.8 12.5h3.4M15.5 11.8h.01M17.5 13.2h.01',
  music: 'M9 18V5.5l11-2V16M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM9 9.5l11-2',
  dinner: 'M7 3v7.5M5 3v5a2 2 0 0 0 4 0V3M7 10.5V21M17 21V3c-2 1.2-3 3.6-3 6.5V14h3',
  palette: 'M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.8 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8zM7.5 12.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM10 8.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM14.5 8.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
  grip: 'M9 7a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM15 7a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM9 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM15 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM9 19a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM15 19a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 14.75a2.75 2.75 0 1 0 0-5.5 2.75 2.75 0 0 0 0 5.5z',
  eyeOff: 'M4 4l16 16M10.6 6.1A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-2.6 3.3M6.6 7.6C4 9.3 2.5 12 2.5 12S6 18 12 18c1.6 0 3-.4 4.3-1M9.9 10a2.75 2.75 0 0 0 3.9 3.9',
  widen: 'M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4',
  move: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3',
  vacuum: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM7.5 6.5h9',
  fan: 'M12 13.6a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2zM12 10.4C11.2 6 12.4 3.5 15 3.5s3 3.4-1.6 7.5M13.6 12c4.4-.8 6.9.4 6.9 3s-3.4 3-7.5-1.6M12 13.6c.8 4.4-.4 6.9-3 6.9s-3-3.4 1.6-7.5M10.4 12C6 12.8 3.5 11.6 3.5 9s3.4-3 7.5 1.6',
  paw: 'M8.5 9.5a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4zM15.5 9.5a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4zM5 13.6a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2zM19 13.6a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2zM12 12.5c-2.4 0-5 3-5 5 0 1.5 1.2 2.5 2.7 2.5 1 0 1.5-.5 2.3-.5s1.3.5 2.3.5c1.5 0 2.7-1 2.7-2.5 0-2-2.6-5-5-5z',
  litter: 'M3.5 11h17l-1.6 8.5H5.1zM6 11V9a6 6 0 0 1 12 0v2M9 15h6',
  speaker: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  folder: 'M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4.5l2 2.5H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19.5H5A1.5 1.5 0 0 1 3.5 18z',
  download: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14',
  kettle: 'M7 8.5h9l1.2 11.5H5.8zM8.2 8.5l1-3.5h4.6l1 3.5M17 11.5h1.8a1.7 1.7 0 0 1 1.7 1.7v1.6a1.7 1.7 0 0 1-1.7 1.7h-1.3M10 14.5h3',
  support: 'M4.5 13v-1.2a7.5 7.5 0 0 1 15 0V13M4.8 12.5h0.9a1.8 1.8 0 0 1 1.8 1.8v2.9a1.8 1.8 0 0 1 -1.8 1.8h-0.9a1.8 1.8 0 0 1 -1.8 -1.8v-2.9a1.8 1.8 0 0 1 1.8 -1.8zM18.3 12.5h0.9a1.8 1.8 0 0 1 1.8 1.8v2.9a1.8 1.8 0 0 1 -1.8 1.8h-0.9a1.8 1.8 0 0 1 -1.8 -1.8v-2.9a1.8 1.8 0 0 1 1.8 -1.8zM18.75 19v.3a2.2 2.2 0 0 1-2.2 2.2H13.5',
};

const FILLED = new Set(['play', 'pause', 'stop', 'rewind', 'forward']);

// Evra's icon look: a line drawing over a soft aurora body (teal → blue → violet, the website's
// colours). The body is the drawing's own closed shapes, or a shape of its own (BODY); actions
// and arrows have none (PLAIN). CSS (css/app.css "Icons") sets how strong the body is: faint by
// default, gone on a device that's off, full with an amber dot on one that's on.
const PLAIN = new Set(['plus', 'minus', 'up', 'down', 'left', 'right', 'close', 'check', 'menu', 'back', 'grip', 'move', 'expand',
  'widen', 'external', 'refresh', 'copy', 'edit', 'search', 'send', 'link', 'download', 'heater', 'wifi', 'waves', 'rain',
  'snow', 'fog', 'storm', 'input', 'volume', 'mute', 'ear', 'quake', 'radar', 'toggle', 'ok', 'auto', 'wrench', 'leaf', 'sprout',
  'person', 'power', 'sun', 'info', 'alert', 'mic', 'netflix', 'speaker', 'shield']);
const BODY = {
  sun: 'M12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z',
  gear: 'M10.13 4.94L10.44 2.63L13.56 2.63L13.87 4.94L15.67 5.69L17.52 4.27L19.73 6.48L18.31 8.33L19.06 10.13L21.37 10.44L21.37 13.56L19.06 13.87L18.31 15.67L19.73 17.52L17.52 19.73L15.67 18.31L13.87 19.06L13.56 21.37L10.44 21.37L10.13 19.06L8.33 18.31L6.48 19.73L4.27 17.52L5.69 15.67L4.94 13.87L2.63 13.56L2.63 10.44L4.94 10.13L5.69 8.33L4.27 6.48L6.48 4.27L8.33 5.69z',
  clock: 'M12 3a9 9 0 1 1 0 18a9 9 0 1 1 0 -18z',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  alert: 'M10.3 4.2 2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z',
  shield: 'M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z',
  speaker: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4z',
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z',
  leaf: 'M5 19c0-8.5 5.5-14 15-14 0 9.5-5.5 15-14 15z',
  home: 'M4 10.4 12 4l8 6.4V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z',
  devices: 'M4.5 4.5h8.5a2 2 0 0 1 2 2v5.5a2 2 0 0 1 -2 2h-8.5a2 2 0 0 1 -2 -2v-5.5a2 2 0 0 1 2 -2zM17.6 8.5h2.3a1.6 1.6 0 0 1 1.6 1.6v8.8a1.6 1.6 0 0 1 -1.6 1.6h-2.3a1.6 1.6 0 0 1 -1.6 -1.6v-8.8a1.6 1.6 0 0 1 1.6 -1.6z',
  scenes: 'M5.5 3.5h3.5a2 2 0 0 1 2 2v3.5a2 2 0 0 1 -2 2h-3.5a2 2 0 0 1 -2 -2v-3.5a2 2 0 0 1 2 -2zM16.75 3.5a3.75 3.75 0 1 1 0 7.5a3.75 3.75 0 1 1 0 -7.5zM5.5 13h3.5a2 2 0 0 1 2 2v3.5a2 2 0 0 1 -2 2h-3.5a2 2 0 0 1 -2 -2v-3.5a2 2 0 0 1 2 -2zM15 13h3.5a2 2 0 0 1 2 2v3.5a2 2 0 0 1 -2 2h-3.5a2 2 0 0 1 -2 -2v-3.5a2 2 0 0 1 2 -2z',
  robot: 'M7.5 8h9a3.5 3.5 0 0 1 3.5 3.5v5a3.5 3.5 0 0 1 -3.5 3.5h-9a3.5 3.5 0 0 1 -3.5 -3.5v-5a3.5 3.5 0 0 1 3.5 -3.5z',
  chart: 'M5.4 12.5h1.2a1.4 1.4 0 0 1 1.4 1.4v5.2a1.4 1.4 0 0 1 -1.4 1.4h-1.2a1.4 1.4 0 0 1 -1.4 -1.4v-5.2a1.4 1.4 0 0 1 1.4 -1.4zM11.4 7.5h1.2a1.4 1.4 0 0 1 1.4 1.4v10.2a1.4 1.4 0 0 1 -1.4 1.4h-1.2a1.4 1.4 0 0 1 -1.4 -1.4v-10.2a1.4 1.4 0 0 1 1.4 -1.4zM17.4 3.5h1.2a1.4 1.4 0 0 1 1.4 1.4v14.2a1.4 1.4 0 0 1 -1.4 1.4h-1.2a1.4 1.4 0 0 1 -1.4 -1.4v-14.2a1.4 1.4 0 0 1 1.4 -1.4z',
  camera: 'M5.5 7h13a3 3 0 0 1 3 3v7a3 3 0 0 1 -3 3h-13a3 3 0 0 1 -3 -3v-7a3 3 0 0 1 3 -3z',
  remote: 'M10.2 2.5h3.6a3.2 3.2 0 0 1 3.2 3.2v12.6a3.2 3.2 0 0 1 -3.2 3.2h-3.6a3.2 3.2 0 0 1 -3.2 -3.2v-12.6a3.2 3.2 0 0 1 3.2 -3.2z',
  bell: 'M5.8 16.8V11a6.2 6.2 0 0 1 12.4 0v5.8l1.3 1.8a.6.6 0 0 1-.5 1H5a.6.6 0 0 1-.5-1z',
  support: 'M4.8 12.5h0.9a1.8 1.8 0 0 1 1.8 1.8v2.9a1.8 1.8 0 0 1 -1.8 1.8h-0.9a1.8 1.8 0 0 1 -1.8 -1.8v-2.9a1.8 1.8 0 0 1 1.8 -1.8zM18.3 12.5h0.9a1.8 1.8 0 0 1 1.8 1.8v2.9a1.8 1.8 0 0 1 -1.8 1.8h-0.9a1.8 1.8 0 0 1 -1.8 -1.8v-2.9a1.8 1.8 0 0 1 1.8 -1.8z',
};
const NS = 'http://www.w3.org/2000/svg';

// The icon looks (Customize › Temalar › Simgeler; css/app.css "Icon looks"). Every icon is the same
// drawing; a look only changes its line, body, colour and texture. aurora is the default.
export const LOOKS = [
  { id: 'aurora', name: 'Aurora' },
  { id: 'neon', name: 'Neon' },
  { id: 'glass', name: 'Vitray' },
  { id: 'blueprint', name: 'Mavi plan' },
  { id: 'riso', name: 'Riso baskı' },
  { id: 'ink', name: 'Mürekkep' },
];
let look = 'aurora';
/** Switches every icon on the page (and the ones made later) to a look; previews keep their own. */
export function setIconLook(id) {
  look = LOOKS.some((l) => l.id === id) ? id : 'aurora';
  if (typeof document === 'undefined') return;
  for (const svg of document.querySelectorAll('svg.icon:not([data-look])')) svg.setAttribute('class', `icon ic-${look}`);
}

// The gradients, patterns and textures, once per page (the icons' bodies point at them).
let defsDone = false;
function ensureDefs() {
  if (defsDone || typeof document === 'undefined') return;
  defsDone = true;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.position = 'absolute';
  svg.innerHTML = '<defs><linearGradient id="evra-aurora" x1="0" y1="0" x2="1" y2="1">'
    + '<stop offset="0" stop-color="#3EE0C0"/><stop offset=".55" stop-color="#5AA9FF"/><stop offset="1" stop-color="#A97CFF"/></linearGradient>'
    // Stained glass: hard-edged panes of ruby, amber, emerald and sapphire.
    + '<linearGradient id="evra-stain" x1="0" y1="0" x2="1" y2="1">'
    + '<stop offset="0" stop-color="#E5484D"/><stop offset=".3" stop-color="#E5484D"/><stop offset=".3" stop-color="#F5A623"/><stop offset=".5" stop-color="#F5A623"/>'
    + '<stop offset=".5" stop-color="#2FB57A"/><stop offset=".72" stop-color="#2FB57A"/><stop offset=".72" stop-color="#3E7BFA"/><stop offset="1" stop-color="#7B4FD6"/></linearGradient>'
    // Blueprint: graph paper inside the shape, light lines (dark theme) and dark ones (light theme).
    + '<pattern id="evra-grid" width="3" height="3" patternUnits="userSpaceOnUse"><path d="M3 0H0V3" fill="none" stroke="#8CCBFF" stroke-width=".4"/></pattern>'
    + '<pattern id="evra-grid-ink" width="3" height="3" patternUnits="userSpaceOnUse"><path d="M3 0H0V3" fill="none" stroke="#1D5FA8" stroke-width=".4"/></pattern>'
    // Risograph: the ink leaves tiny gaps.
    + '<filter id="evra-grain" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="1.7" numOctaves="1" seed="3" result="n"/>'
    + '<feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.8 1.6" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in"/></filter>'
    // Ink: a brush line that wobbles a little, and a wash that bleeds.
    + '<filter id="evra-brush" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="5" result="t"/>'
    + '<feDisplacementMap in="SourceGraphic" in2="t" scale="1.6" xChannelSelector="R" yChannelSelector="G"/></filter>'
    + '<filter id="evra-wash" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency=".45" numOctaves="2" seed="8" result="t"/>'
    + '<feDisplacementMap in="SourceGraphic" in2="t" scale="2.2" xChannelSelector="R" yChannelSelector="G" result="d"/><feGaussianBlur in="d" stdDeviation=".45"/></filter>'
    + '</defs>';
  (document.body || document.documentElement).prepend(svg);
}

/** An icon. fixedLook: drawn in that look whatever the setting (the look previews). */
export function icon(name, size = 22, fixedLook) {
  ensureDefs();
  const d = P[name] || P.sparkle;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `icon ic-${fixedLook || look}`);
  if (fixedLook) svg.setAttribute('data-look', fixedLook);
  if (!FILLED.has(name) && !(PLAIN.has(name) && !BODY[name])) {
    const body = document.createElementNS(NS, 'path');
    body.setAttribute('d', BODY[name] || d);
    body.setAttribute('class', 'i-body');
    svg.append(body);
  }
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('class', 'i-line');
  if (FILLED.has(name)) {
    path.setAttribute('fill', 'currentColor');
  } else {
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.7');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
  }
  svg.append(path);
  // The "on" dot: shown only by CSS (a device that's on, the open tab).
  const dot = document.createElementNS(NS, 'circle');
  dot.setAttribute('cx', '20');
  dot.setAttribute('cy', '4');
  dot.setAttribute('r', '2.4');
  dot.setAttribute('class', 'i-dot');
  svg.append(dot);
  return svg;
}
