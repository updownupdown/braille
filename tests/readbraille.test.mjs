// Braille to text (Translate): the best reading of UEB and pre-UEB (EBAE) braille comes first.
// Run: node --test tests/readbraille.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readBraille } from '../site/js/readbraille.js';
import { translate, unicodeOf } from '../site/js/braille.js';
import { EX, ebaeCells } from '../site/js/preueb.js';
import { PASSAGES } from '../site/js/passages.js';
import { COMMON_WORDS } from '../site/js/wordlist.js';

const ueb = (s) => unicodeOf(translate(s, 'en', 2)).replace(/ /g, '⠀');
const best = (cells) => readBraille(cells)[0];
const same = (a, b) => a.replace(/’/g, "'") === b.replace(/’/g, "'");

test('UEB passages read back as written, as UEB', () => {
  const lines = [...new Set(PASSAGES.flatMap((p) => p[1].match(/[^.!?]+[.!?]+["”]?/g).map((s) => s.trim())))];
  for (const l of lines) { const r = best(ueb(l)); assert.ok(same(r.text, l), `${l} -> ${r.text}`); assert.equal(r.pre, false, l); }
});

test('common words read back as themselves', () => {
  const miss = COMMON_WORDS.filter((w) => w.length > 1).filter((w) => best(ueb(w))?.text !== w);
  assert.ok(miss.length <= 3, miss.join(', '));
});

test('pre-UEB examples from Learn read back, labelled pre-UEB', () => {
  for (const list of Object.values(EX)) for (const x of list) {
    if (/italics/.test(x.p)) continue; // emphasis isn't shown in a reading
    const r = best(ebaeCells(x.e));
    assert.ok(same(r.text, x.p), `${x.p} -> ${r.text}`);
  }
  for (const [cells, text] of [['⠞⠁⠼', 'table'], ['⠤⠏⠥⠞⠻', 'computer'], ['⠍⠊⠲⠇⠑', 'middle'], ['⠝⠠⠝', 'nation'], ['⠖⠮⠀⠏⠜⠅', 'to the park'], ['⠾⠁⠀⠎⠍⠊⠇⠑', 'with a smile']]) {
    const r = best(cells);
    assert.equal(r.text, text); assert.equal(r.pre, true, text);
  }
});

test('UEB comes first when both make sense', () => {
  for (const [cells, text] of [['⠶', 'were'], ['⠴', 'was'], ['⠃', 'but'], ['⠡', 'child'], ['⠖', '!'], ['⠼⠉⠒⠼⠉⠚', '3:30'], ['⠑⠲⠛⠲', 'e.g.'], ['⠉⠄⠞', "can't"]]) {
    const r = best(cells);
    assert.equal(r.text, text); assert.equal(r.pre, false, text);
  }
  const all = readBraille('⠶').map((r) => r.text);
  assert.ok(all.includes('(') && all.indexOf('(') > 0, 'pre-UEB parenthesis offered after "were"');
});

test('UEB Grade 1 indicators, decimals, fractions, passages, accents, and symbols read back', () => {
  for (const [cells, text] of [
    ['⠰⠦', '?'], ['⠰⠠⠃', 'B'], ['⠼⠉⠰⠁', '3a'], ['⠼⠁⠎⠞', '1st'], ['⠼⠉⠰⠉⠓', '3ch'],
    ['⠼⠲⠑', '.5'], ['⠼⠁⠌⠃', '1/2'], ['⠠⠠⠉⠙⠠⠄⠎', 'CDs'], ['⠼⠃⠚⠘⠚⠠⠉', '20°C'],
    ['⠉⠁⠋⠘⠌⠑', 'café'], ['⠋⠕⠕⠈⠁⠃⠁⠗', 'foo@bar'], ['⠠⠠⠠⠐⠕⠀⠞⠺⠕⠀⠹⠗⠑⠑⠠⠄', 'ONE TWO THREE'],
  ]) {
    const r = best(cells);
    assert.equal(r.text, text, `${cells} -> ${r.text}`);
    assert.equal(r.pre, false, `${cells} should be UEB`);
  }
  assert.equal(best('⠼⠨⠑').text, '.5');
  assert.equal(best('⠼⠨⠑').pre, true);
  assert.equal(best('⠯⠠⠮').text, 'and The');
  assert.equal(best('⠯⠠⠮').pre, true);
  assert.notEqual(best('⠁⠁').text, 'a a');
});

test('a chosen braille code puts its readings first, and still reads words only the other code makes', () => {
  const read = (cells, code) => readBraille(cells, 12, { code })[0];
  // Auto: UEB first unless pre-UEB makes more sense; results say which code they show.
  assert.equal(read('⠖⠮', 'auto').text, 'to the'); assert.equal(read('⠖⠮', 'auto').pre, true);
  assert.equal(read('⠞⠗⠳⠃⠇⠑', 'auto').ueb, true); // "trouble" written the UEB way (pre-UEB: ⠞⠗⠳⠼)
  assert.equal(read('⠞⠗⠳⠼', 'auto').pre, true);
  // UEB: ⠈⠑ is the euro sign, not pre-UEB's accent; a pre-UEB reading only when nothing reads as UEB.
  assert.equal(read('⠉⠁⠋⠈⠑', 'ueb').text, 'caf€');
  assert.equal(read('⠖⠮', 'ueb').text, 'to the');
  assert.equal(read('⠶', 'ueb').text, 'were');
  assert.ok(read('⠖⠮', 'ueb').score < read('⠖⠮', 'auto').score);
  // Pre-UEB: ⠈⠑ is é; pre-UEB readings score higher; a UEB-only spelling still reads when nothing else does.
  assert.equal(read('⠉⠁⠋⠈⠑', 'pre').text, 'café');
  assert.equal(read('⠼⠉⠒⠉⠚', 'pre').text, '3:30');
  assert.ok(read('⠖⠮', 'pre').score > read('⠖⠮', 'auto').score);
  assert.equal(read('⠞⠗⠳⠃⠇⠑', 'pre').text, 'trouble');
  assert.ok(read('⠞⠗⠳⠃⠇⠑', 'pre').score < read('⠞⠗⠳⠃⠇⠑', 'auto').score);
  // Words both codes write alike read the same whichever is chosen.
  for (const code of ['auto', 'ueb', 'pre']) assert.equal(readBraille('⠮⠀⠉⠁⠞⠀⠎⠁⠞', 1, { code })[0].text, 'the cat sat');
});
