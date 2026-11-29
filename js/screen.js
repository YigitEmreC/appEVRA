// "Ekranı açık tut" (Settings › Genel): the wall panel's screen stays on while Evra is open,
// with the browser's Screen Wake Lock. The lock ends whenever the page is hidden, so it is
// asked for again when Evra comes back to the front.

import { loadSettings } from './util.js';

let lock = null;

async function apply() {
  const want = loadSettings().keepAwake === true && document.visibilityState === 'visible';
  try {
    if (want && !lock && 'wakeLock' in navigator) {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => { lock = null; });
    } else if (!want && lock) {
      await lock.release();
      lock = null;
    }
  } catch { lock = null; /* not allowed here (battery saver, or no secure context) */ }
}

export const canKeepAwake = () => 'wakeLock' in navigator;

export function initKeepAwake() {
  apply();
  document.addEventListener('visibilitychange', apply);
  window.addEventListener('evra-prefs', apply);
}
