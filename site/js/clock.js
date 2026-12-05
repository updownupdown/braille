// A clock that stops while the app is out of sight (phone asleep, another app or tab in front), so answer
// times, round times, writing speed and game countdowns only count time spent looking at the app.
let hiddenAt = document.hidden ? performance.now() : 0, away = 0;
const pauses = new Set();
const sync = () => {
  const paused = document.hidden || pauses.size > 0;
  if (paused && !hiddenAt) hiddenAt = performance.now();
  else if (!paused && hiddenAt) { away += performance.now() - hiddenAt; hiddenAt = 0; }
};
export const pauseClock = (id = 'default') => { pauses.add(id); sync(); };
export const resumeClock = (id = 'default') => { pauses.delete(id); sync(); };
document.addEventListener('visibilitychange', sync);
addEventListener('pagehide', () => { if (!hiddenAt) hiddenAt = performance.now(); });
addEventListener('pageshow', sync);
// Milliseconds of time in view; while hidden or paused it stands still at the moment the app went away.
export const activeNow = () => (hiddenAt || performance.now()) - away;
// One answer never counts as more than this, in case the app stayed open and unattended.
export const MAX_ANSWER_MS = 60000;
