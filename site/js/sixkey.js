// Six-key braille input, like a Perkins brailler: F D S are dots 1 2 3, J K L are dots 4 5 6.
// Hold the keys of one cell together and let go; the cell is sent when the last key comes up.
// Turned on in Settings ("Physical keyboard: Six-key"); off, those keys type their own letters.
import { LETTERS, fromDots } from './braille.js';
import { store } from './storage.js';

const CODE = { KeyF: 1, KeyD: 2, KeyS: 3, KeyJ: 4, KeyK: 5, KeyL: 6 };
const DOT = { f: 1, d: 2, s: 3, j: 4, k: 5, l: 6 };
const dotOf = (e) => (e.code && CODE[e.code]) || (e.key && DOT[e.key.toLowerCase()]) || 0;
const LETTER_OF = Object.fromEntries(Object.entries(LETTERS).map(([l, c]) => [c, l]));
const activeChords = new Set();

export const sixKeyOn = () => !!(store.get('settings', {}) || {}).sixKey;
export const resetChords = () => activeChords.forEach((fn) => fn());
if (typeof window !== 'undefined') window.addEventListener('blur', resetChords);

// Returns { down(e), up(e), reset(), off() }: down/up return true when they consumed the event.
// onCell(dots[], cell, letter) gets the chord once every key is released.
// The setting is read on every key, so turning it on or off in Settings works on the screen you're on.
export function chord(onCell) {
  const held = new Set(); let dots = new Set();
  const reset = () => { held.clear(); dots = new Set(); };
  activeChords.add(reset);
  return {
    down(e) {
      const d = dotOf(e); if (!d || !sixKeyOn()) return false;
      e.preventDefault(); if (!e.repeat) { held.add(d); dots.add(d); } return true;
    },
    up(e) {
      const d = dotOf(e); if (!d || (!held.has(d) && !sixKeyOn())) return false;
      e.preventDefault(); held.delete(d);
      if (!held.size && dots.size) { const ds = [...dots].sort(); dots = new Set(); const cell = fromDots(ds.join('')); onCell(ds, cell, LETTER_OF[cell] || null); }
      return true;
    },
    reset,
    off() { reset(); activeChords.delete(reset); },
  };
}
