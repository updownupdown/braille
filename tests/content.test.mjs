// Every word and line the app shows in braille (word lists, phrases, passages, game answers and messages, Grade 2
// examples) must translate the same as liblouis's UEB tables, in Grade 2 and Grade 1. A new deviation has to be
// added to KNOWN below with the reason, so it is a decision and not an accident.
// Needs liblouis (apt-get install liblouis-bin liblouis-data); skipped where lou_translate is missing.
// Run: node --test tests/content.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { translate, unicodeOf } from '../site/js/braille.js';

let hasLou = true;
try { execFileSync('lou_translate', ['--version'], { stdio: 'ignore' }); } catch { hasLou = false; }

// Where the app deliberately differs from liblouis.
const KNOWN = {
  '-10': 'a minus sign before a number is ⠐⠤ in UEB (liblouis writes a hyphen)',
};

async function strings() {
  const S = new Map();
  const add = (src, t) => { if (typeof t === 'string' && t.trim()) { t = t.replace(/\s+/g, ' ').trim(); if (!S.has(t)) S.set(t, src); } };
  const walk = (src, o) => { if (typeof o === 'string') add(src, o); else if (Array.isArray(o)) o.forEach((x) => walk(src, x)); else if (o && typeof o === 'object') Object.values(o).forEach((x) => walk(src, x)); };
  const m = (f) => import(`../site/js/${f}.js`);
  (await m('wordlist')).COMMON_WORDS.forEach((w) => add('word list', w));
  const ph = await m('phrases'); walk('phrases', ph.PHRASES); walk('signs', ph.SIGNS);
  walk('passages', (await m('passages')).PASSAGES.map((p) => p[1]));
  const gd = await m('gamedata');
  for (const src of [gd.TRIVIA, (await m('trivia2')).TRIVIA_MORE]) for (const v of Object.values(src)) v.forEach((q) => q.split('|').slice(1).forEach((a) => add('trivia answers', a)));
  gd.RIDDLES.forEach((r) => add('riddle answers', r.split('|')[1]));
  walk('riddles', gd.RIDDLE_CLASH); walk('Braidle', gd.WORDLE); walk('anagrams', gd.ANAGRAM_WORDS);
  const msgs = (o) => { if (Array.isArray(o)) o.forEach(msgs); else if (o && typeof o === 'object') { if (o.msg) add('agent messages', o.msg); Object.values(o).forEach(msgs); } };
  msgs(gd.MISSIONS); msgs((await m('agentcases')).AGENT_CASES);
  walk('Snowman', (await m('snowman')).SNOWMAN_WORDS);
  walk('Learn words', (await m('data')).WORDS);
  for (const v of Object.values((await m('g2examples')).G2_EXAMPLES)) {
    (v.ok || []).forEach((t, i) => { if (!(v.okBraille && v.okBraille[i])) add('Grade 2 examples', t); });
    if (v.no && !v.no.braille) add('Grade 2 examples', v.no.text);
  }
  return [...S.entries()];
}

for (const grade of [2, 1]) {
  test(`app content matches liblouis UEB Grade ${grade}`, { skip: !hasLou && 'liblouis not installed' }, async () => {
    const items = await strings();
    const table = grade === 2 ? 'en-ueb-g2.ctb' : 'en-ueb-g1.ctb';
    const lou = execFileSync('lou_translate', ['--forward', 'unicode.dis,' + table], { input: items.map(([t]) => t).join('\n') + '\n', maxBuffer: 1e8 }).toString().split('\n');
    const diffs = [];
    items.forEach(([t, src], i) => {
      if (KNOWN[t]) return;
      const ours = unicodeOf(translate(t, 'en', grade)).replace(/ /g, '⠀');
      const want = (lou[i] || '').replace(/ /g, '⠀');
      if (ours !== want) diffs.push(`[${src}] ${t}\n    app      ${ours}\n    liblouis ${want}`);
    });
    assert.equal(diffs.length, 0, `${diffs.length} differ:\n${diffs.slice(0, 20).join('\n')}`);
  });
}
