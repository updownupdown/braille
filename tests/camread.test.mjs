// Camera reader: lines photographed from Alice in Wonderland (chapter 1, pre-UEB contracted, printed on both
// sides) read back from the front side. Run: node --test tests/camread.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readLine, wordsOf } from '../site/js/camread.js';

// Binary greyscale PGM (P5) → { w, h, data }.
function pgm(name) {
  const b = readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
  const head = b.toString('latin1', 0, 40).split(/\s+/), w = Number(head[1]), h = Number(head[2]);
  return { w, h, data: new Uint8ClampedArray(b.buffer, b.byteOffset + b.length - w * h, w * h) };
}
const read = (name, opts = {}) => { const { w, h, data } = pgm(name); return readLine(data, w, h, { dp: h / 6, ...opts }); };

test('reads whole lines of the front side', () => {
  for (const [file, want] of [['line-very-much.pgm', 'so VERY much out of the'], ['line-oh-dear.pgm', 'Oh dear!'], ['line-close-by-her.pgm', 'by her.']]) {
    const r = read(file);
    assert.ok(r.ok, file);
    assert.ok(r.reading.text.includes(want), `${file}: ${r.reading.text}`);
  }
});

test('finds the dot spacing and a level line', () => {
  const r = read('line-very-much.pgm');
  assert.ok(Math.abs(r.dp - 26) < 4, `dot spacing ${r.dp}`);
  assert.ok(Math.abs(r.geometry.angle) < 0.05, `tilt ${r.geometry.angle}`);
  assert.equal(r.geometry.cells.length, [...r.cells].length);
});

test('a known light direction keeps the front side', () => {
  const first = read('line-oh-dear.pgm');
  const again = read('line-oh-dear.pgm', { light: first.light });
  assert.equal(again.cells, first.cells);
});

test('a blank page reads nothing and asks for light', () => {
  const w = 600, h = 150, data = new Uint8ClampedArray(w * h);
  for (let i = 0; i < data.length; i++) data[i] = 200 + ((i * 7919) % 5);
  const out = readLine(data, w, h, { dp: h / 6 });
  assert.equal(out.ok, false);
  assert.equal(out.hint, 'light');
});

test('words line up with the cells between blanks', () => {
  const ws = wordsOf('⠎⠕⠀⠠⠠⠧', { text: 'so VERY' });
  assert.deepEqual(ws.map((w) => [w.from, w.to, w.text]), [[0, 1, 'so'], [3, 5, 'VERY']]);
});
