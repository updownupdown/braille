// Grade 2 translator check: every "ok" example in js/g2examples.js must use its contraction,
// and every "no" counter-example must not. Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONTRACTIONS, cellsOf, translate, unicodeOf } from '../site/js/braille.js';
import { G2_EXAMPLES } from '../site/js/g2examples.js';

const uses = (text, print, cells) => translate(text, 'en', 2).some((p) => p.cells === cells && String(p.print).toLowerCase() === print);
const tx = (text, lang = 'en', grade = 2) => unicodeOf(translate(text, lang, grade));

for (const [group, { items }] of Object.entries(CONTRACTIONS)) {
  for (const [print, dots] of items) {
    const ex = G2_EXAMPLES[`${print}|${group}`] || G2_EXAMPLES[print];
    if (!ex) continue;
    const cells = cellsOf(dots);
    test(`${group}: ${print}`, () => {
      ex.ok.forEach((t, i) => {
        if (ex.okBraille && ex.okBraille[i]) return; // shown with fixed braille, not translated
        assert.ok(uses(t, print, cells), `"${t}" should use the ${print} sign`);
      });
      if (ex.no) assert.ok(!uses(ex.no.text, print, cells), `"${ex.no.text}" should not use the ${print} sign`);
    });
  }
}

test('UEB Grade 1 & capital indicator ordering and numeric mode', () => {
  assert.equal(tx('B'), '⠰⠠⠃');
  assert.equal(tx('CD'), '⠰⠠⠠⠉⠙');
  assert.equal(tx('Al'), '⠰⠠⠁⠇');
  assert.equal(tx('X-ray'), '⠰⠠⠭⠤⠗⠁⠽');
  assert.equal(tx('1st'), '⠼⠁⠎⠞');
  assert.equal(tx('4th'), '⠼⠙⠞⠓');
  assert.equal(tx('3ch'), '⠼⠉⠰⠉⠓');
  assert.equal(tx('3.a'), '⠼⠉⠲⠰⠁');
  assert.equal(tx('3,b'), '⠼⠉⠂⠰⠃');
  assert.equal(tx('?', 'en', 1), '⠦');
  assert.equal(tx('→', 'en', 1), '⠳⠕');
  assert.equal(tx('?', 'en', 2), '⠰⠦');
});

test('UEB lower-sign rules, slashes, apostrophes, shortforms and exceptions', () => {
  assert.equal(tx('in.'), '⠊⠝⠲');
  assert.equal(tx('enough.'), '⠢⠳⠣⠲');
  assert.equal(tx('(in)'), '⠐⠣⠔⠐⠜');
  assert.equal(tx('in-law'), '⠔⠤⠇⠁⠺');
  assert.equal(tx('be-all'), '⠃⠑⠤⠁⠇⠇');
  assert.equal(tx("be's"), '⠃⠑⠄⠎');
  assert.equal(tx('be.'), '⠃⠑⠲');
  assert.equal(tx('was?'), '⠺⠁⠎⠦');
  assert.equal(tx('his!'), '⠓⠊⠎⠖');
  assert.equal(tx('x/y'), '⠰⠭⠸⠌⠰⠽');
  assert.equal(tx('either/or'), '⠑⠊⠸⠌⠕⠗');
  assert.equal(tx("IT'S"), '⠠⠠⠭⠄⠎');
  assert.equal(tx("DON'T"), '⠠⠠⠙⠕⠝⠄⠞');
  assert.equal(tx("couldn't"), '⠉⠙⠝⠄⠞');
  assert.equal(tx("wouldn't"), '⠺⠙⠝⠄⠞');
  assert.equal(tx("shouldn't"), '⠩⠙⠝⠄⠞');
  assert.equal(tx("mustn't"), '⠍⠌⠝⠄⠞');
  assert.equal(tx("hadn't"), '⠸⠓⠝⠄⠞');
  assert.equal(tx('thereupon'), '⠐⠮⠘⠥');
  assert.equal(tx('coupon'), '⠉⠳⠏⠕⠝');
  assert.equal(tx('shadow'), '⠩⠁⠙⠪');
  assert.equal(tx('ar'), '⠜');
  assert.equal(tx('gh'), '⠣');
  assert.equal(tx('theses'), '⠮⠎⠑⠎');
  assert.equal(tx('unfriendly'), '⠥⠝⠋⠗⠇⠽');
  assert.equal(tx('brailler'), '⠃⠗⠇⠗');
  assert.equal(tx('befriended'), '⠆⠋⠗⠫');
  assert.equal(tx('sword'), '⠎⠘⠺');
  assert.equal(tx('atmosphere'), '⠁⠞⠍⠕⠎⠏⠐⠓');
  assert.equal(tx('honest'), '⠓⠐⠕⠌');
  assert.equal(tx('southeast'), '⠎⠳⠹⠂⠌');
  assert.equal(tx('uneasy'), '⠥⠝⠑⠁⠎⠽');
  assert.equal(tx('enamel'), '⠢⠁⠍⠑⠇');
  assert.equal(tx('somersault'), '⠎⠕⠍⠻⠎⠁⠥⠇⠞');
  assert.equal(tx('germany'), '⠛⠻⠸⠍');
  assert.equal(tx('warthog'), '⠺⠜⠞⠓⠕⠛');
  assert.equal(tx('parthenon'), '⠏⠜⠮⠝⠕⠝');
  assert.equal(tx('infrared'), '⠔⠋⠗⠁⠗⠫');
  assert.equal(tx('mustard'), '⠍⠌⠜⠙');
  assert.equal(tx('deafblind'), '⠙⠂⠋⠃⠇');
  assert.equal(tx('haddock'), '⠸⠓⠙⠕⠉⠅');
  assert.equal(tx('hades'), '⠓⠁⠙⠑⠎');
});

test('UEB punctuation, fractions, capitals passages and foreign normalization', () => {
  assert.equal(tx('-25°C'), '⠐⠤⠼⠃⠑⠘⠚⠠⠉');
  assert.equal(tx('1/2'), '⠼⠁⠌⠃');
  assert.equal(tx('«hello»'), '⠸⠦⠓⠑⠇⠇⠕⠸⠴');
  assert.equal(tx('‘hello’'), '⠠⠦⠓⠑⠇⠇⠕⠠⠴');
  assert.equal(tx('WE HAVE 3 CATS!'), '⠠⠠⠠⠺⠑ ⠓ ⠼⠉ ⠉⠁⠞⠎⠠⠄⠖');
  assert.equal(tx('ALL CAPS ONLY.'), '⠠⠠⠠⠁⠇⠇ ⠉⠁⠏⠎ ⠕⠝⠇⠽⠠⠄⠲');
  assert.equal(tx('CDs'), '⠠⠠⠉⠙⠠⠄⠎');
  assert.equal(tx('„Hallo“', 'de', 1), '⠦⠓⠁⠇⠇⠕⠴');
  assert.equal(tx('e\u0301', 'fr', 1), tx('é', 'fr', 1));
});
