// Camera reader: lines photographed from Alice in Wonderland (chapter 1, pre-UEB contracted, printed on both
// sides) read back from the front side. Run: node --test tests/camread.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LineTracker, mendWord, readLine, wordsOf } from '../site/js/camread.js';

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

test('a blank page reads nothing and keeps looking', () => {
  const w = 600, h = 150, data = new Uint8ClampedArray(w * h);
  for (let i = 0; i < data.length; i++) data[i] = 200 + ((i * 7919) % 5);
  const out = readLine(data, w, h, { dp: h / 6 });
  assert.equal(out.ok, false);
  assert.equal(out.hint, 'look');
});

test('words line up with the cells between blanks', () => {
  const ws = wordsOf('⠎⠕⠀⠠⠠⠧', { text: 'so VERY' });
  assert.deepEqual(ws.map((w) => [w.from, w.to, w.text]), [[0, 1, 'so'], [3, 5, 'VERY']]);
});

test('combining frames: a dot misread in one frame is outvoted, a shifted view lines up', () => {
  const C = 20, truth = [0b000001, 0b000011, 0b001001, 0, 0b011001, 0b010001];
  const frame = (shift, flip = -1) => truth.map((bits, i) => ({ x: 10 + i * C - shift, bits: i === flip ? bits ^ 0b100000 : bits }))
    .filter((c) => c.x >= 0);
  const t = new LineTracker();
  t.add(frame(0), C, 30, 200);
  t.add(frame(0, 2), C, 30, 200);
  t.add(frame(3), C, 31, 200);
  const r = t.add(frame(5, 4), C, 30, 200);
  assert.equal(r.frames, 4);
  assert.deepEqual(r.slots.map((s) => s.bits), truth);
  // A different line (moved down by more than a cell) starts afresh.
  const r2 = t.add(frame(0), C, 60, 200);
  assert.equal(r2.frames, 1);
});

// James's second round of phone photos: front and back lines nearly on top of each other, rows squashed by a
// phone leaning back, dot size far from the band's guess.
test('reads lines where the back side overlaps and the phone leans back', () => {
  const near = (a, b) => { let d = 0; for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) d++; return d; };
  for (const [file, want, cells] of [
    ['line-alice-was.pgm', 'Alice was', '⠠⠁⠇⠊⠉⠑⠀⠴⠀⠆⠛⠔⠝⠬'],
    ['line-oh-dear-2.pgm', 'to itself', '⠖⠭⠋⠂⠀⠦⠠⠕⠑⠀⠙⠑⠜⠖'],
    ['line-to-itself.pgm', 'to itself', '⠁⠽⠀⠖⠭⠋⠂⠀⠦⠠⠕⠓'],
  ]) {
    const r = read(file, { work: 26 });
    assert.ok(r.ok, file);
    assert.ok(r.reading.text.includes(want), `${file}: ${r.reading.text}`);
    assert.ok(near([...r.cells], [...cells]) <= 1, `${file}: ${r.cells}`);
  }
});

// The camera pointed at a desk (James's screenshot): textures make dot-like spots, but too faint and too
// irregular to count as braille.
test('a scene without braille is not read', () => {
  for (const file of ['scene-desk-1.pgm', 'scene-desk-2.pgm']) {
    const r = read(file, { work: 22 });
    assert.equal(r.ok, false, `${file}: ${r.reading?.text}`);
  }
});


test('a faint dot mends a word only when it clearly makes a real one', () => {
  // "much" with dot 1 of m too faint to count reads "stch"; the faint dot mends it.
  assert.equal(mendWord('⠌⠡', [1, 0])?.reading.text, 'much');
  assert.equal(mendWord('⠌⠡', [0, 0]), null); // no sign of a dot: "much", "such" and "arch" all fit, so no guess
  assert.equal(mendWord('⠍⠡', [0, 1]), null); // a real word is left alone
  assert.equal(mendWord('⠦⠠⠕⠑', [0, 0, 0, 2])?.reading.text, '“Oh');
});

test('the line tracker reports dot positions that often look faint', () => {
  const t = new LineTracker();
  for (let i = 0; i < 6; i++) t.add([{ x: 10, bits: 12, faint: 1 }, { x: 40, bits: 33, faint: 0 }], 30, 20, 200);
  const r = t.result();
  assert.equal(r.slots[0].faint, 1);
  assert.equal(r.slots[1].faint, 0);
});

// Lines from James's camera-view screenshots (the video around the band): a little bent and dim, which the
// reader used to turn down or misread. The dots are followed along the bend.
test('reads dim, slightly bent lines from the live camera view', () => {
  for (const [file, want] of [['line-hurried-on.pgm', 'that it, and then hurried'], ['line-hot-day.pgm', 'hot day made']]) {
    for (const opts of [{}, { dp: 18 }]) {
      const r = read(file, opts);
      assert.ok(r.ok, `${file} ${JSON.stringify(opts)}: ${r.hint}`);
      assert.ok(r.reading.text.includes(want), `${file}: ${r.reading.text}`);
    }
  }
});

test('reading a line is quick enough for a phone', () => {
  const { w, h, data } = pgm('line-hurried-on.pgm');
  readLine(data, w, h, { dp: 18 });
  const t0 = performance.now();
  for (let i = 0; i < 10; i++) readLine(data, w, h, { dp: 18, work: 22, warps: [0, -0.08, 0.08] });
  const ms = (performance.now() - t0) / 10;
  assert.ok(ms < 60, `${ms.toFixed(1)} ms a frame`); // about 10 ms on a laptop; phones are a few times slower
});
