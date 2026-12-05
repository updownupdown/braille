// Learn: lessons and reference sections, Grade 2 lessons and the end-of-lesson checks.
import { LETTERS, IND, UEB_PUNCT, CONTRACTIONS, cellsOf, fromDots, dotsLabel, translate, unicodeOf, LANGS } from './braille.js';
import { SCIENCE, SCIENCE_SYMBOLS, NEMETH, LANG_INFO, JAPANESE, SYSTEMS, HISTORY, SIGN_REGIONS } from './data.js';

import { LANG_CONTRACTIONS } from './langcontractions.js';
import { G2_EXAMPLES } from './g2examples.js';
import { DROPPED, PUNCT, EX, ebaeParts } from './preueb.js';
import { feedback, haptic, cellsLabel, say, refocus, nativeKey } from './a11y.js';
import { MISTAKES, mistake } from './rules.js';
import { checkMilestones } from './milestones.js';

import { $, $$, titleCase, DICT, P, announce, bindRadios, cellHTML, cellsHTML, crowHTML, dropdown, esc, exBlock, groupBlock, groupsHTML, icon, letterDetail, lineHTML, markMulti, openSheet, overlayOpen, pick, practiseLink, radios, setSub, setTitle, shuffle, store, symbolDetail, view, views } from './core.js';
import { SEC_DESC, secIcon } from './home.js';
import { C, CATS } from './practice.js';
// ---------- signs ----------
export const SIGN_ICONS = {
  people: '<svg width="34" height="28" viewBox="0 0 30 24" fill="currentColor"><circle cx="8" cy="4.5" r="2.2"/><path d="M5.5 8h5l1 7h-2l-.4 7H7l-.4-7H4.5z"/><circle cx="22" cy="4.5" r="2.2"/><path d="M19.5 8h5l2.5 9h-3l-.3 5h-3l-.3-5h-3z"/></svg>',
  person: '<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="4.5" r="2.3"/><path d="M9 8h6l1 7h-2l-.5 7h-3L10 15H8z"/></svg>',
  exit: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 4h5v16h-5"/><path d="M4 12h10m-4-4 4 4-4 4"/></svg>',
  stairs: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 20h5v-5h5v-5h5V5h3"/></svg>',
  elevator: '<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><path d="M8 3 4 9h8zM8 21l4-6H4z"/><rect x="14" y="3" width="7" height="18" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  info: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
  fire: '<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2s5 5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-5 1-8.5z"/></svg>',
  door: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="3" width="12" height="18" rx="1"/><circle cx="15" cy="12" r=".8" fill="currentColor"/></svg>',
};
export function signIcon(w) {
  w = w.toLowerCase();
  if (/wash|toilet|restroom/.test(w)) return SIGN_ICONS.people;
  if (/^men|women|hommes|femmes/.test(w)) return SIGN_ICONS.person;
  if (/exit|sortie|way out/.test(w)) return SIGN_ICONS.exit;
  if (/stair|escalier/.test(w)) return SIGN_ICONS.stairs;
  if (/elev|lift|ascen|main floor/.test(w)) return SIGN_ICONS.elevator;
  if (/info|accueil/.test(w)) return SIGN_ICONS.info;
  if (/fire|alarm/.test(w)) return SIGN_ICONS.fire;
  if (/room|office|platform|salle|entr/.test(w)) return SIGN_ICONS.door;
  return '';
}
export function plateHTML(print, lang = 'en', grade = 2, extra = null, cls = '', { lower = false } = {}) {
  const tone = /exit|sortie|way out|fire/i.test(print) ? 'blue' : cls;
  const brText = lower ? print.toLowerCase() : print;
  return `<button type="button" class="plate ${tone}" aria-pressed="false">
    <span class="pic" aria-hidden="true">${signIcon(print)}</span>
    <span class="ptxt">${esc(print)}${extra ? `<br><span class="ptxt2">${esc(extra[0])}</span>` : ''}</span>
    ${lineHTML(translate(brText, lang, grade))}
    ${extra ? lineHTML(translate(extra[0], extra[1], 1)) : ''}
  </button>`;
}
export const textList = (pairs) => `<div class="prose-list">${pairs.map(([t, p]) => `<h4>${esc(t)}</h4><p>${esc(p)}</p>`).join('')}</div>`;
export function kanaTable() {
  return JAPANESE.rows.map(([n, r]) => `<div class="group-title"><h3>${titleCase(n)}</h3></div><div class="ctable narrow">${r.map(([p, c]) => crowHTML(c, p, { kind: 'letter' })).join('')}</div>`).join('');
}
export function signsSection(regionKey) {
  const region = SIGN_REGIONS[regionKey] ? regionKey : (SIGN_REGIONS[store.get('signRegion')] ? store.get('signRegion') : 'ca');
  store.set('signRegion', region);
  const R = SIGN_REGIONS[region];
  const lang = R.signLang || 'en';
  const grade = R.signLang ? 1 : 2;
  const opts = { lower: !!R.adaLower };
  const parts = [];
  if (region === 'jp') parts.push(['sg-kana', 'Kana braille', `<p class="lead-p">${esc(JAPANESE.blurb)}</p>${kanaTable()}`]);
  else parts.push(['sg-read', 'Read these signs', `<div class="sign-gallery">${R.signs.map((s) => plateHTML(s, lang, grade, null, '', opts)).join('')}${(R.bilingual || []).map(([en, fr]) => plateHTML(en, 'en', 2, [fr, 'fr'])).join('')}</div>`]);
  parts.push(['sg-how', 'How it works here', textList(R.facts)]);
  if (R.room) parts.push(['sg-anatomy', 'Anatomy of a room sign', `<div class="anatomy">${plateHTML(R.room, lang, grade, null, '', opts)}<ol>
      <li>Raised capitals or a pictogram you can feel.</li>
      <li>Braille directly <b>below</b>, starting at the left.</li>
      <li>${R.adaLower ? 'Lowercase braille for generic words (ADA only uses capital signs for proper names, initials and acronyms), often contracted.' : `A capital sign, then the word${grade === 2 ? ' — often contracted' : ''}.`}</li>
      <li>A number sign before the digits.</li>
      <li>Mounted on the handle side of the door, at about shoulder height.</li></ol></div>`]);
  if (R.elevator) parts.push(['sg-elevator', 'Elevator buttons', `<div class="elev-wrap"><div class="elevator">
      ${[['★', 'main'], ['3', '3'], ['2', '2'], ['1', '1'], ['◁▷', 'open'], ['▷◁', 'close'], ['bell', 'alarm']].map(([face, word]) => {
        const cs = unicodeOf(translate(word, 'en', 2)).replace(/ /g, '⠀');
        return `<span class="eb">${[...cs].map((c) => cellHTML(c)).join('')}</span><span class="ebtn">${face === 'bell' ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3a6 6 0 0 0-6 6v4l-2 3h16l-2-3V9a6 6 0 0 0-6-6zm-2 15a2 2 0 0 0 4 0z"/></svg>' : face}</span>`;
      }).join('')}
    </div><div class="elev-text">
      <p>Braille sits beside each button, usually on the left. Floors use the number sign: ${cellHTML(IND.number, 'sm')}${cellHTML(LETTERS.b, 'sm')} = 2.</p>
      <p>★ marks the main-entry floor alongside its floor designation (such as ★ 1, ★ G, ★ L, or <b>main</b>: ${cellsHTML(unicodeOf(translate('main', 'en', 2)), 'sm')}, m-a-<span class="acc">in</span>).</p>
      <p>“Open” is ${cellsHTML(unicodeOf(translate('open', 'en', 2)), 'sm')} (o-p-<span class="acc">en</span>); “alarm” uses <span class="acc">ar</span>: <span class="nw">${cellsHTML(unicodeOf(translate('alarm', 'en', 2)), 'sm')}.</span></p>
      <p class="muted small">Outside, the same numbers are on both sides of the door frame.</p></div></div>`]);
  if (R.money) parts.push(['sg-money', 'Feel your money', `<p>Canadian notes carry raised cell-shaped clusters in the top corner. Count them:</p><div class="money">${[5, 10, 20, 50, 100].map((v, i) => { const c = cellHTML(fromDots('123456'), 'sm'); return `<div class="note"><span>${v === 100 ? `${c}<i class="note-gap"></i>${c}` : c.repeat(i + 1)}</span><b>$${v}</b></div>`; }).join('')}</div><p class="muted small">The $100 note has two clusters with a wide smooth gap between them.</p>`]);
  if (R.tips) parts.push(['sg-tips', 'Field tips', textList(R.tips)]);
  return {
    jumps: parts.map(([id, t]) => ({ value: id, label: t })),
    html: `<div class="picker"><div id="regionDD"></div></div>
      ${region === 'jp' ? '' : `<p class="lead-p">Tap a sign to see what each cell means. ${esc(R.note || 'Shown in UEB Grade 2, the way new signs are made.')}</p>`}
      <div class="g2-groups">${parts.map(([id, t, h], i) => foldHTML(id, t, h, i === 0)).join('')}</div>`,
    bind: () => {
      dropdown($('#regionDD'), { label: 'Region', options: Object.entries(SIGN_REGIONS).map(([k, r]) => ({ value: k, label: r.name })), value: region, onChange: (v) => { location.hash = '#/reference/signs/' + v; } });
      $$('.plate').forEach((p) => p.addEventListener('click', () => { const on = p.classList.toggle('decoded'); p.setAttribute('aria-pressed', String(on)); }));
    },
  };
}
// ---------- grade 2: compact tables ----------
export const SHORT_SPELL = {
  about: 'ab', above: 'abv', according: 'ac', across: 'acr', after: 'af', afternoon: 'afn', afterward: 'afw', again: 'ag',
  against: 'ag-st', almost: 'alm', already: 'alr', also: 'al', although: 'al-th', altogether: 'alt', always: 'alw',
  because: 'be-c', before: 'be-f', behind: 'be-h', below: 'be-l', beneath: 'be-n', beside: 'be-s', between: 'be-t', beyond: 'be-y',
  blind: 'bl', braille: 'brl', children: 'ch-n', conceive: 'con-cv', conceiving: 'con-cvg', could: 'cd', deceive: 'dcv',
  deceiving: 'dcvg', declare: 'dcl', declaring: 'dclg', either: 'ei', first: 'f-st', friend: 'fr', good: 'gd', great: 'grt',
  herself: 'h-er-f', him: 'hm', himself: 'hmf', immediate: 'imm', its: 'xs', itself: 'xf', letter: 'lr', little: 'll',
  much: 'm-ch', must: 'm-st', myself: 'myf', necessary: 'nec', neither: 'nei', oneself: 'one-f', ourselves: 'ou-rvs',
  paid: 'pd', perceive: 'p-er-cv', perceiving: 'p-er-cvg', perhaps: 'p-er-h', quick: 'qk', receive: 'rcv', receiving: 'rcvg',
  rejoice: 'rjc', rejoicing: 'rjcg', said: 'sd', should: 'sh-d', such: 's-ch', themselves: 'the-mvs', thyself: 'th-yf',
  today: 'td', together: 'tgr', tomorrow: 'tm', tonight: 'tn', would: 'wd', your: 'yr', yourself: 'yrf', yourselves: 'yrvs',
};
export const G2_EXAMPLE = {
  ch: 'chip', gh: 'laugh', sh: 'shy', th: 'myth', wh: 'whip', ed: 'edit', er: 'verb', ou: 'loud', ow: 'owl', st: 'stop',
  ar: 'park', ing: 'sing', and: 'sand', for: 'form', of: 'often', the: 'other', with: 'without',
  ound: 'pound', ance: 'dance', sion: 'mansion', less: 'useless', ount: 'mount', ence: 'fence', ong: 'song', ful: 'joyful',
  tion: 'nation', ness: 'madness', ment: 'moment', ity: 'city',
};
export const G2_USE = { 'Alphabetic wordsigns': 'whole word', 'Strong contractions': 'word or part of one', 'Strong groupsigns': 'part of a word' };
export const G2_START = ['and', 'for', 'of', 'the', 'with', 'but', 'can', 'do', 'it', 'that', 'you', 'ing', 'st', 'sh', 'th', 'ch', 'er', 'ed'];
// Grade 2 is taught as a short basics lesson and then five lessons, each a few contraction groups with its own check.
export const G2_LESSONS = {
  g2words: ['Wordsigns', ['Alphabetic wordsigns', 'Strong wordsigns'], 'One cell for a whole word: a letter or a strong sign standing alone.'],
  g2strong: ['Strong Signs', ['Strong contractions', 'Strong groupsigns'], 'Signs that work anywhere: and, for, of, the, with, and letter groups like ch, sh and ing.'],
  g2lower: ['Lower Signs', ['Lower groupsigns', 'Lower wordsigns'], 'Cells that use only the lower four dots. Where they sit in a word decides what they mean.'],
  g2affix: ['Initial & Final Letters', ['Initial-letter contractions', 'Final-letter groupsigns'], 'Two-cell signs: a prefix cell plus a letter, at the start or end of a word.'],
  g2short: ['Shortforms', ['Shortforms'], 'Abbreviated spellings of 75 common words, such as ab for about and brl for braille.'],
};
export function grade2Section(key = 'grade2') {
  const lesson = G2_LESSONS[key];
  const cats = Object.entries(CONTRACTIONS).filter(([cat]) => !lesson || lesson[1].includes(cat));
  const catIndex = (cat) => Object.keys(CONTRACTIONS).indexOf(cat);
  // Examples for a sign: two right uses (green tick) and, where it helps, one place it doesn't apply (orange warning).
  const exOf = (e) => G2_EXAMPLES[e.print + '|' + e.cat] || G2_EXAMPLES[e.print];
  const exHTML = (x) => !x ? '' : [...x.ok.map((t) => [t, 'ok', '']), ...(x.no ? [[x.no.text, 'no', x.no.note]] : [])].map(([t, k, n]) => `<div class="g2ex ${k}"><span class="g2ex-mark" aria-label="${k === 'ok' ? 'Correct use' : 'Not this sign'}">${k === 'ok' ? icon('check', 16) : icon('warn', 16)}</span><span class="g2ex-c"><span class="g2ex-b">${lineHTML(translate(t, 'en', 2), { cls: 'sm' })}</span><span class="g2ex-t"><b>${esc(t)}</b>${n ? `<small>${esc(n)}</small>` : ''}</span></span></div>`).join('');
  const row = (e) => {
    const x = exOf(e);
    const note = e.cat === 'Shortforms' ? (SHORT_SPELL[e.print] || '') : (e.note || (!x && G2_EXAMPLE[e.print] ? 'e.g. ' + G2_EXAMPLE[e.print] : ''));
    return crowHTML(e.cells, e.print, { kind: 'contraction', note, pre: e.cat === 'Final-letter groupsigns' ? '-' : '', ex: exHTML(x) });
  };
  const practiseBtn = (href, t = 'Practise these') => `<div class="practise-row"><a class="btn practise-btn" href="${href}">${t} ${icon('right', 16)}</a></div>`;
  const sample = 'The children went to the park with their father.';
  const g1 = unicodeOf(translate(sample, 'en', 1)).replace(/ /g, '').length;
  const g2 = unicodeOf(translate(sample, 'en', 2)).replace(/ /g, '').length;
  // Word by word, so each Grade 2 word sits under its Grade 1 version and the saving shows as a gap.
  const sWords = sample.split(' ');
  const groupHTML = ([cat, { blurb }]) => `<div class="sg g2-sec" id="g2-${catIndex(cat)}"><div class="group-title"><h3>${esc(titleCase(cat))}<span class="count">${CONTRACTIONS[cat].items.length} signs</span></h3><span>${esc(blurb)}</span></div>
      <div class="ctable">${DICT.map((e, i) => [e, i]).filter(([e]) => e.group === cat).map(([e, i]) => row(e, i)).join('')}</div>${practiseBtn(`#/practice/read?cat=contractions&set=k${catIndex(cat)}`)}</div>`;
  // Watch Out: the lesson's common mistakes, each word brailled right and then wrong, with the reason.
  const watchHTML = () => !MISTAKES[key] ? '' : `<div class="sg g2-sec" id="g2-watch"><div class="group-title"><h3>Watch Out</h3><span>Common mistakes with these signs: the right way, then the wrong one.</span></div>
      <div class="mk-grid">${MISTAKES[key].map(mistake).map((m) => `<div class="mk"><div class="print">${esc(m.word)}</div>
        <div class="mk-row ok"><span class="mk-mark" role="img" aria-label="Right">${icon('check', 14)}</span>${lineHTML(m.right, { cls: 'sm' })}</div>
        <div class="mk-row no"><span class="mk-mark" role="img" aria-label="Wrong">${icon('close', 14)}</span>${lineHTML(m.wrong, { cls: 'sm' })}</div>
        <p class="mk-why">${esc(m.why)}</p></div>`).join('')}</div>${practiseBtn('#/practice/read?cat=contractions&set=spot', 'Spot the right brailling')}</div>`;
  const html = lesson ? `<p class="lead-p">${esc(lesson[2])}</p>${cats.map(groupHTML).join('')}${watchHTML()}` : `
    <p class="lead-p">Grade 2 uses about 180 contractions to make braille shorter. Most books and public signs in Canada use it. Many cells mean different things alone versus inside a word, so each table notes where a sign may go.</p>
    <div class="g2-compare"><div class="g2c-scroll"><div class="g2c-grid">
      <small class="g2c-k">Grade 1<span>${g1} cells</span></small><small class="g2c-k">Grade 2<span>${g2} cells</span></small>
      ${sWords.map((w) => `<div class="g2c-w">${lineHTML(translate(w, 'en', 1), { cls: 'sm' })}</div><div class="g2c-w">${lineHTML(translate(w, 'en', 2), { cls: 'sm' })}</div>`).join('')}
    </div></div></div>
    <div class="group-title"><h3>Start with These</h3><span>The most frequent signs. Learn a few at a time.</span></div>
    <div class="ctable narrow">${G2_START.map((w) => { const i = DICT.findIndex((e) => e.print === w && e.group !== 'Letters'); return crowHTML(DICT[i].cells, w, { kind: 'contraction', i, note: G2_USE[DICT[i].cat] || DICT[i].cat }); }).join('')}</div>${practiseBtn('#/practice/read?cat=contractions&set=start')}
    <div class="group-title"><h3>Five Lessons</h3><span>Each covers a few groups and ends with its own check.</span></div>
    <div class="hrows g-tiles g2-lessons">${Object.entries(G2_LESSONS).map(([k, [t, cs]]) => `<a class="hrow g-tile ${lessonsDone().includes(k) ? 'li-done' : ''}" href="#/reference/${k}"><span class="hrow-ic">${secIcon(k, lessonsDone().includes(k))}</span><div class="hrow-text"><b>${titleCase(t)}</b><span>${cs.reduce((n, c) => n + CONTRACTIONS[c].items.length, 0)} signs · ${cs.join(', ')}</span></div>${icon('right', 20)}</a>`).join('')}</div>
    ${exBlock([['the children', 'Two wordsigns: “the” and “children”.'], ['mother and father', 'Initial-letter contractions plus “and”.'], ['with you', '“with” and the wordsign for “you”.'], ['knowledge', 'One cell for a whole word.']], 2)}`;
  const bind = () => {
    // The comparison strip scrolls sideways on narrow screens: fade the right edge while there is more to see.
    const sc = $('.g2c-scroll');
    if (sc) { const f = () => sc.classList.toggle('more', sc.scrollLeft + sc.clientWidth < sc.scrollWidth - 4); sc.addEventListener('scroll', f, { passive: true }); f(); }
    if (!view.dataset.exBound) view.addEventListener('click', (e) => {
      const t = e.target.closest('.ex-tog'); if (!t) return;
      const p = $('.crow-ex', t.closest('.crow')); const open = p.hidden;
      p.hidden = !open; t.setAttribute('aria-expanded', String(open)); t.classList.toggle('open', open);
    });
    view.dataset.exBound = '1';
  };
  return { html, bind, jumps: lesson ? [...cats.map(([cat, { items }]) => ({ value: 'g2-' + catIndex(cat), label: cat, hint: items.length + ' signs' })), ...(MISTAKES[key] ? [{ value: 'g2-watch', label: 'Watch Out', hint: 'Common mistakes' }] : [])] : null };
}
// ---------- reference ----------
export const REF_SECTIONS = [
  ['overview', 'Overview'], ['alphabet', 'Alphabet'], ['numbers', 'Numbers & Symbols'], ['grade2', 'Grade 2 Basics'], ...Object.entries(G2_LESSONS).map(([k, [t]]) => [k, t]), ['preueb', 'Pre-UEB Braille'], ['signs', 'Signs'],
  ['science', 'Maths & Science'], ['languages', 'Languages'], ['systems', 'World Systems'], ['cheatsheet', 'Cheat Sheet'],
];
export function alphabetSection() {
  const ROWS = [
    ['a–j', 'The foundation', 'abcdefghij', null, 'Only the top four dots are used. Learn these ten and the rest follow.', 'aj'],
    ['k–t', 'Add the lower-left dot', 'klmnopqrst', [3], 'The same shapes as a–j, with one more dot below on the left.', 'kt'],
    ['u–z', 'Add both bottom dots', 'uvxyz', [3, 6], 'The same shapes again, with both bottom dots.', 'uz'],
    ['w', 'The latecomer', 'w', [6], 'French had no w in 1824, so it was added later. It’s j plus the lower-right dot.', 'uz'],
  ];
  return `<p class="lead-p">The alphabet is ten shapes, repeated. Each new row adds dots (in blue) to the first.</p>
    <div id="alphaWrap">${ROWS.map(([range, title, letters, added, blurb, set]) => `
      <div class="decade"><div class="decade-head"><h3 class="range">${range}</h3>${letters.length > 1 ? practiseLink(`#/practice/read?cat=letters&set=${set}`) : ''}</div><p class="decade-p">${title}. ${blurb}</p>
      <div class="ctable narrow">${letters.split('').map((l) => crowHTML(LETTERS[l], l, { kind: 'letter', i: 'abcdefghijklmnopqrstuvwxyz'.indexOf(l), added })).join('')}</div></div>`).join('')}</div>
    ${exBlock([['hello', 'Letters are simply written one after another.'], ['braille', ''], ['jazz quiz', 'A space is an empty cell.']])}
    <p class="muted small">New to braille? Start with the <a href="#/reference/overview">Overview</a>. Mixing up d, f, h and j? Try <a href="#/practice/read?cat=letters&set=mirror">mirror pairs</a>.</p>
    <div class="row"><a class="btn primary" href="#/practice/read?cat=letters&set=az">Practise all letters</a><a class="btn" href="#/reference/cheatsheet">Cheat sheet</a></div>`;
}
export function overviewSection() {
  const parts = [
    ['ov-what', 'What braille is', `<p>Braille is a way of <b>writing</b> with raised dots that you read by touch. It isn’t a language: English, French, Japanese and many others each have their own braille. Blind and low-vision people use it to read books, labels, signs, music and maths, and to write with a braille device or a slate and stylus.</p>
      <p>Every symbol is made inside a small <b>cell</b> of six possible dots. Which dots are raised tells you what the cell means.</p>`],
    ['ov-cell', 'How a cell works', `<div class="cell-anatomy">${cellHTML(fromDots('123456'), 'numbered xl')}<div>
      <p>The six spots are numbered <b>1-2-3</b> down the left column and <b>4-5-6</b> down the right. Every braille symbol is described by its raised dots, so “dots 1-2” means the top two on the left.</p>
      <p>That gives 63 possible patterns plus the blank cell. A real cell is about 6 mm tall, small enough to feel all at once under one fingertip.</p></div></div>
      <div class="ctable narrow ov-rows">${['a', 'b', 'c', 'l'].map((l) => crowHTML(LETTERS[l], l, { kind: 'letter', note: dotsLabel(LETTERS[l]) })).join('')}</div>
      <p class="muted small">a is dot 1 alone. b adds dot 2 below it, c adds dot 4 beside it, and l is the whole left column. The <a href="#/reference/alphabet">alphabet</a> builds on these ten-letter patterns.</p>`],
    ['ov-context', 'One cell, several meanings', `<p>There are far more symbols than patterns, so context matters. ${cellHTML(LETTERS.b, 'sm')} is <b>b</b> on its own in a word, the word <b>“but”</b> when it stands alone in Grade 2, and the digit <b>2</b> after the number sign ${cellHTML(IND.number, 'sm')}. A capital sign ${cellHTML(IND.capital, 'sm')} makes the next letter uppercase.</p>
      <p>See <a href="#/reference/numbers">Numbers &amp; symbols</a> for these signs.</p>`],
    ['ov-grades', 'Grade 1 and Grade 2', `<p><b>Grade 1</b> spells every letter. <b>Grade 2</b> adds about 180 contractions, like ${cellHTML('⠮', 'sm')} for “the”, so text takes far less space. Most books and public signs in Canada use Grade 2. Learners usually start with Grade 1, then add contractions a few at a time.</p>
      <p>See <a href="#/reference/grade2">Grade 2 Basics</a> and its five lessons for every contraction.</p>`],
    ['ov-read', 'Reading and writing it', `<p>Readers glide the pads of their fingers lightly left to right along a line, often using both hands, rather than pressing on each cell. Experienced readers can reach speeds similar to reading print aloud. You can try the motion in <a href="#/practice/sweep">Practice › Read</a>.</p>
      <p>Braille is written on a <b>Perkins brailler</b> (a six-key machine from 1951), by hand with a <b>slate and stylus</b> (pressing dots from the back, so you write right to left), or electronically with a <b>refreshable braille display</b> that raises pins under each cell. You can build cells dot by dot in <a href="#/practice/write">Practice › Draw</a>.</p>`],
    ['ov-where', 'Where you’ll see it', `<p>Room and washroom signs, elevator buttons, medicine boxes (required in the EU), ATMs, transit handrails and many product labels. Canadian bank notes have braille-sized dots too, though they are a counting code rather than braille. See <a href="#/reference/signs">Signs</a> for examples by country, and <a href="#/reference/languages">Languages</a> and <a href="#/reference/systems">World systems</a> for braille beyond English.</p>`],
    ['ov-learn', 'Learning it as a sighted person', `<p>Most sighted learners start by reading braille <b>by sight</b>, which is what this site teaches. It’s a great way to understand signs, help a blind friend or family member, or begin training as a teacher or transcriber. Reading by touch takes much longer, because your fingertips need months of practice to tell the dots apart.</p>
      <p>A good order is: the letters a–j, then the rest of the <a href="#/reference/alphabet">alphabet</a>, then <a href="#/reference/numbers">numbers and capitals</a>, then the most common <a href="#/reference/grade2">Grade 2</a> contractions. Practise a little each day in <a href="#/practice/read">Guess</a> and <a href="#/practice/write">Draw</a>, then try real <a href="#/reference/signs">signs</a>.</p>`],
    ['ov-history', 'History', `<p>Louis Braille was born in 1809 in Coupvray, France, and lost his sight after an accident in his father’s workshop at age three. At the Royal Institute for Blind Youth in Paris he met Charles Barbier’s 12-dot “night writing”, a military code for reading in the dark. In 1824, at 15, he simplified it into the six-dot cell that fits under one fingertip. Braille died in 1852; France made his system official two years later.</p>
      <ol class="timeline">${HISTORY.map(([y, t]) => `<li><b>${y}</b>${esc(t)}</li>`).join('')}</ol>`],
  ];
  return {
    jumps: parts.map(([id, t]) => ({ value: id, label: t })),
    html: `<p class="lead-p">A primer for sighted learners: what braille is, how the six-dot cell works, and where it came from.</p>${parts.map(([id, t, h]) => `<div class="sg prose" id="${id}"><h3 class="sg-h">${titleCase(t)}</h3>${h}</div>`).join('')}
      <div class="row"><a class="btn primary" href="#/reference/alphabet">Learn the alphabet</a><a class="btn" href="#/practice/read">Start practising</a></div>`,
  };
}
// A long page's sections fold like the Grade 2 groups: the first starts open, Jump to opens the one it goes to.
export const foldHTML = (id, title, body, open = false, sub = '') => `<details class="g2-group fold" id="${id}"${open ? ' open' : ''}><summary><span class="g2-t"><h3>${title}</h3>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${icon('chevron', 20)}</summary><div class="g2-body">${body}</div></details>`;
export function numbersSection() {
  const parts = [
    ['nu-num', 'Numbers', groupBlock('Numbers', 'Numbers', 'number sign ⠼ + a–j', '#/practice/read?cat=symbols&set=num') + exBlock([
      ['2025', 'One number sign covers every digit that follows.'],
      ['1 2 3', 'After a space, each number needs its own number sign.'],
    ])],
    ['nu-punct', 'Punctuation & symbols', groupBlock('Punctuation', 'Punctuation & symbols', '', '#/practice/read?cat=symbols&set=punct') + exBlock([
      ['yes!', 'Punctuation follows the word, just like print.'],
      ['e-mail', 'A hyphen joins the two parts.'],
      ['3.5', 'The decimal point keeps the number going.'],
      ['1,000', 'So does a comma inside a number.'],
      ['$20', 'Symbols like $ come before the number sign.'],
      ['50%', 'Percent is a two-cell symbol after the digits.'],
    ])],
    ['nu-ind', 'Indicators', groupBlock('Indicators', 'Indicators', '', '#/practice/read?cat=symbols&set=ind') + exBlock([
      ['Canada', 'One capital sign before the letter.'],
      ['CANADA', 'Two capital signs make the whole word uppercase.'],
      ['Hi!', 'Capitals and punctuation together.'],
      ['Room 2b', 'A grade 1 indicator stops “b” being read as a second 2.'],
      ['Room 2B', 'A capital B needs no grade 1 indicator: the capital sign already ends the number.'],
    ])],
  ];
  return {
    jumps: parts.map(([value, label]) => ({ value, label })),
    html: `<p class="lead-p">Numbers, punctuation and the indicators that change how the next cells are read.</p><div class="g2-groups">${parts.map(([id, t, h], i) => foldHTML(id, t, h, i === 0)).join('')}</div>`,
  };
}
// Printable cheat sheets: Grade 1 on one page (letters laid out by decade), Grade 2 over a few pages.
// Each block has an id (cs-letters, cs-numbers, cs-signs, cs-g0… for the contraction groups) so a peek can open at it.
export function cheatHTML(g) {
  const item = (cells, label, kind, cls = '') => `<div class="cs-i ${cls}${cells.length > 1 ? ' wide' : ''}"><span class="cs-c">${[...cells].map((c) => cellHTML(c, '', { kind })).join('')}</span><b>${esc(label)}</b></div>`;
  const block = (id, title, body, cls = '', note = '') => `<section class="cs-block ${cls}" data-cs="${id}"><h3>${title}${note ? `<span>${note}</span>` : ''}</h3><div class="cs-grid">${body}</div></section>`;
  const L = (str) => [...str].map((l) => item(LETTERS[l], l, 'letter')).join('');
  const P = (ch, label) => item(UEB_PUNCT[ch][0], label || ch, 'punct');
  if (String(g) === '2') return `<h2 class="cs-title">Braille Cheat Sheet · Grade 2 <small>Unified English Braille contractions</small></h2>
    ${Object.entries(CONTRACTIONS).map(([cat, { blurb }], i) => block('g' + i, esc(cat), DICT.filter((e) => e.group === cat).map((e) => item(e.cells, e.print, 'contraction', e.cells.length > 1 ? 'wide' : '')).join(''), 'cs-g2', esc(blurb))).join('')}
    <p class="cs-foot">learn braille · updownupdown.github.io/braille</p>`;
  return `<h2 class="cs-title">Braille Cheat Sheet · Grade 1 <small>Unified English Braille</small></h2>
    ${block('letters', 'Letters', `${L('abcdefghij')}${L('klmnopqrst')}${L('uvxyz')}<div class="cs-i cs-wnote">w came later: French had no w in 1824, so it isn’t in the pattern →</div>${L('w')}`, 'cs-decades', 'each row adds dots to the one above')}
    ${block('numbers', 'Numbers', '1234567890'.split('').map((d) => item(LETTERS['jabcdefghi'[Number(d)]], d, 'digit')).join(''), 'cs-decades', `put ${cellHTML(IND.number, 'cs-inline', { kind: 'digit' })} before a number: 1–0 are a–j`)}
    ${block('signs', 'Signs', [item(IND.capital, 'capital', 'indicator'), item(IND.capital + IND.capital, 'all caps', 'indicator'), item(IND.number, 'number', 'digit'), P('.'), P(','), P('?'), P('!'), P('’', '’'), P('-'), P(':'), P(';'), P('“'), P('”'), P('('), P(')'), P('/')].join(''), 'cs-decades')}
    <p class="cs-foot">learn braille · updownupdown.github.io/braille</p>`;
}
// Peek: the cheat sheet in the sheet, over a question or a game, opened at the part that matters there.
// The page says which grade and block (where) and what a peek costs (onPeek, called once per opening:
// Practice counts the open question as missed). The header's peek button only shows where setPeek was called.
const peekBtn = $('#peekBtn');
export function setPeek(where, onPeek = () => {}) {
  peekBtn.hidden = false;
  peekBtn.onclick = () => {
    let [g, at] = where();
    onPeek();
    const body = () => `<div class="peek-top">${radios('pkg', [['1', 'Grade 1'], ['2', 'Grade 2']], String(g))}<a class="st-link" href="#/reference/cheatsheet">Full cheat sheet</a></div><div class="cheatsheet peek-cs" data-grade="${g}">${cheatHTML(g)}</div>`;
    openSheet(body(), { title: 'Cheat Sheet' });
    const sheetEl = $('#sheet');
    const jump = () => { const b = at && $(`[data-cs="${at}"]`, sheetEl); if (b) sheetEl.scrollTop = b.offsetTop - $('.sheet-head', sheetEl).offsetHeight - 8; };
    jump();
    bindRadios($('.peek-top', sheetEl), (k, v) => { g = v; at = null; $('.peek-cs', sheetEl).dataset.grade = v; $('.peek-cs', sheetEl).innerHTML = cheatHTML(v); markMulti(sheetEl); });
  };
}
export const hidePeek = () => { peekBtn.hidden = true; peekBtn.onclick = null; };
export function cheatSection() {
  const grade1 = () => cheatHTML(1), grade2 = () => cheatHTML(2);
  let g = store.get('csGrade', '1');
  return { html: `<div class="cs-head"><p class="lead-p">Print it, or save it as a PDF. Grade 1 fits on one page; Grade 2 takes a few.</p><div class="row">${radios('csg', [['1', 'Grade 1'], ['2', 'Grade 2']], g)}<button class="btn primary" id="csPrint">${icon('print', 18)} Print</button></div></div>
    <div class="cheatsheet" id="cheatsheet"></div>`, bind: () => {
    const render = () => { $('#cheatsheet').innerHTML = g === '2' ? grade2() : grade1(); $('#cheatsheet').dataset.grade = g; };
    render();
    bindRadios($('.cs-head'), (k, v) => { g = v; store.set('csGrade', v); render(); });
    $('#csPrint').onclick = () => window.print();
  } };
}
// Extra charts for World systems that aren't full translators. Cells are dot strings; a space joins multi-cell signs.
export const D = (s) => s.split(' ').map(fromDots).join('');
export const grp = (pairs, kind = '') => pairs.map(([dots, label]) => dots === '_' ? '_' : `${D(dots)}:${label}`).join(' ');
export const MUSIC_NOTES = [['C', '145'], ['D', '15'], ['E', '124'], ['F', '1245'], ['G', '125'], ['A', '24'], ['B', '245']];
export const withDots = (d, add) => [...new Set([...d, ...add])].sort().join('');
export const EXTRA_CHARTS = {
  ebae: { name: 'EBAE', kind: 'contraction',
    blurb: 'Letters, numbers and most contractions are the same as UEB. These signs were dropped when Canada and the US moved to UEB in 2010–2016, but you will still find them on older signs and books.',
    examples: [['by the way', grp([['356', 'by'], ['2346', 'the'], ['_'], ['2456', 'w'], ['1', 'a'], ['13456', 'y']])], ['table', grp([['2345', 't'], ['1', 'a'], ['3456', 'ble']])], ['nation', grp([['1345', 'n'], ['6 1345', 'ation']])]],
    groups: [['Signs dropped in UEB', [['3456', 'ble'], ['36', 'com'], ['256', 'dd'], ['356', 'by'], ['235', 'to'], ['35 235', 'into'], ['6 1345', 'ation'], ['6 13456', 'ally'], ['135 3 14', 'o’clock']]]] },
  nemeth: { name: 'Nemeth Code', kind: 'math',
    blurb: 'Nemeth writes digits in the lower part of the cell, so a number never looks like a letter. The numeric indicator comes before a number that starts a line or follows a space.',
    examples: NEMETH.map((s) => [s.print, s.g]),
    groups: [['Digits', [['2', '1'], ['23', '2'], ['25', '3'], ['256', '4'], ['26', '5'], ['235', '6'], ['2356', '7'], ['236', '8'], ['35', '9'], ['356', '0']]],
      ['Signs', [['3456', 'numeric indicator'], ['346', 'plus'], ['36', 'minus'], ['4 16', 'times'], ['46 34', 'divided by'], ['46 13', 'equals'], ['46', 'decimal point']]]] },
  ar: { name: 'Arabic braille', kind: 'letter',
    blurb: 'Read left to right, even though print Arabic runs right to left. A letter has one cell whatever its position in the word, and many share cells with Latin sound-alikes (ب = b, د = d, ف = f).',
    examples: [['سلام · peace', grp([['234', 'س'], ['1236', 'لا'], ['134', 'م']])], ['كتاب · book', grp([['13', 'ك'], ['2345', 'ت'], ['1', 'ا'], ['12', 'ب']])]],
    groups: [['Letters', [['1', 'ا'], ['12', 'ب'], ['2345', 'ت'], ['1456', 'ث'], ['245', 'ج'], ['156', 'ح'], ['1346', 'خ'], ['145', 'د'], ['2346', 'ذ'], ['1235', 'ر'], ['1356', 'ز'], ['234', 'س'], ['146', 'ش'], ['12346', 'ص'], ['1246', 'ض'], ['23456', 'ط'], ['123456', 'ظ'], ['12356', 'ع'], ['126', 'غ'], ['124', 'ف'], ['12345', 'ق'], ['13', 'ك'], ['123', 'ل'], ['1236', 'لا'], ['134', 'م'], ['1345', 'ن'], ['125', 'ه'], ['2456', 'و'], ['24', 'ي']]]] },
  music: { name: 'Music braille', kind: 'contraction',
    blurb: 'Each note is one cell. The top four dots give the pitch (using the shapes of d to j), and dots 3 and 6 give the length. Octave, rests and dynamics have signs of their own.',
    examples: [['Twinkle, twinkle', grp([['1456', 'C'], ['1456', 'C'], ['1256', 'G'], ['1256', 'G'], ['246', 'A'], ['246', 'A'], ['1235', 'G']])], ['A scale in eighth notes', grp(MUSIC_NOTES.map(([n, d]) => [d, n]))]],
    groups: [['Eighth Notes', MUSIC_NOTES.map(([n, d]) => [d, n])], ['Quarter Notes (Add the Lower-Right Dot)', MUSIC_NOTES.map(([n, d]) => [withDots(d, '6'), n])],
      ['Half Notes (Add the Lower-Left Dot)', MUSIC_NOTES.map(([n, d]) => [withDots(d, '3'), n])], ['Whole Notes (Add Both Bottom Dots)', MUSIC_NOTES.map(([n, d]) => [withDots(d, '36'), n])]] },
};
export const exTiles = (items) => `<div class="group-title"><h3>Examples</h3></div><div class="example-grid">${items.join('')}</div>`;
// Full character table for a language, shown in a modal from World systems or Languages (with examples first in the modal).
export function charsTable(k, { examples = false } = {}) {
  const X = EXTRA_CHARTS[k];
  if (X) return `<p class="muted">${esc(X.blurb)}</p>${exTiles(X.examples.map(([p, g]) => `<div class="example"><div class="print">${esc(p)}</div>${groupsHTML(g, 'sm', X.kind)}</div>`))}
    ${X.groups.map(([t, items]) => `<div class="group-title"><h3>${esc(titleCase(t))}</h3></div><div class="ctable narrow">${items.map(([d, l]) => crowHTML(D(d), l, { kind: X.kind })).join('')}</div>`).join('')}`;
  if (k === 'ja') {
    const kana = Object.fromEntries(JAPANESE.rows.flatMap(([, r]) => r));
    const words = [['さくら · sakura', ['sa', 'ku', 'ra']], ['ねこ · neko', ['ne', 'ko']], ['すし · sushi', ['su', 'shi']], ['やま · yama', ['ya', 'ma']], ['ひかり · hikari', ['hi', 'ka', 'ri']]];
    return `<p class="muted">${esc(JAPANESE.blurb)}</p>${examples ? exTiles(words.map(([p, sy]) => `<div class="example"><div class="print">${esc(p)}</div>${groupsHTML(sy.map((x) => `${kana[x]}:${x}`).join(' '), 'sm', 'letter')}</div>`)) : ''}${kanaTable()}`;
  }
  const info = LANG_INFO[k];
  // Other languages show only what differs from English: a letter is left out when it has the same cell as the English letter.
  const cellOf = (x) => unicodeOf(translate(x, k, 1));
  const enCell = (x) => unicodeOf(translate(x, 'en', 1));
  const letters = k === 'en' ? [...info.letters] : [...info.letters].filter((l) => !/[a-z]/.test(l) || cellOf(l) !== enCell(l));
  const sameLetters = k !== 'en' && letters.length < [...info.letters].length;
  const digits = '1234567890'.split('');
  const sameDigits = k !== 'en' && digits.every((d) => cellOf(d) === enCell(d));
  const C = LANG_CONTRACTIONS[k];
  return `<p class="muted">${esc(info.blurb)}</p>${examples ? exTiles(info.phrases.map((p) => `<div class="example"><div class="print">${esc(p)}</div>${lineHTML(translate(p, k, k === 'en' ? 2 : 1), { cls: 'sm' })}</div>`)) : ''}
    <div class="group-title"><h3>${sameLetters ? 'Letters That Differ From English' : 'Letters'}</h3>${sameLetters ? '<span>The rest of a–z are the same as in English.</span>' : ''}</div>
    ${letters.length ? `<div class="ctable narrow">${letters.map((l) => crowHTML(cellOf(l), l, { kind: 'letter' })).join('')}</div>` : ''}
    ${info.digraphs ? `<div class="group-title"><h3>Vowel Pairs</h3><span>Each pair is written as one cell.</span></div><div class="ctable narrow">${info.digraphs.map(([pr, d]) => crowHTML(cellsOf(d), pr, { kind: 'letter' })).join('')}</div>` : ''}
    ${sameDigits ? '<p class="muted small">Digits are written the same way as in English: the number sign, then a–j.</p>' : `<div class="group-title"><h3>Digits</h3></div>
    <div class="ctable narrow">${digits.map((d) => crowHTML(cellOf(d), d, { kind: 'digit' })).join('')}</div>`}
    ${C ? `<div class="group-title"><h3>${esc(titleCase(C.name))}</h3><span>${esc(C.blurb)}</span></div>${C.groups.map(([t, items]) => `<h4 class="ex-h">${esc(t)}</h4><div class="ctable narrow">${items.map(([pr, d, n]) => crowHTML(cellsOf(d), pr, { kind: 'contraction', note: n || '' })).join('')}</div>`).join('')}` : ''}`;
}
export const LANG_NAMES = () => ({ ...Object.fromEntries(Object.keys(LANG_INFO).map((k) => [k, k === 'en' ? 'English (UEB)' : LANGS[k].name])), ja: '日本語 Japanese' });
export const CHART_NAMES = () => ({ ...LANG_NAMES(), ...Object.fromEntries(Object.entries(EXTRA_CHARTS).map(([k, x]) => [k, x.name])) });
export function languagesSection() {
  return { html: '<div class="picker"><div id="langDD"></div></div><div id="langBody"></div>', bind: () => {
    const render = (k) => {
      store.set('refLang', k);
      const body = $('#langBody');
      if (k === 'ja') { body.innerHTML = charsTable('ja'); markMulti(body); return; }
      const info = LANG_INFO[k];
      body.innerHTML = `${charsTable(k)}
        <div class="group-title"><h3>Phrases</h3><span>${k === 'en' ? 'Grade 2' : 'uncontracted'}</span></div>
        <div class="example-grid">${info.phrases.map((p) => `<a class="example" href="#/translate?lang=${k}&text=${encodeURIComponent(p)}"><div class="print">${esc(p)}</div>${lineHTML(translate(p, k, k === 'en' ? 2 : 1), { cls: 'sm' })}</a>`).join('')}</div>`;
      markMulti(body);
    };
    const v = store.get('refLang', 'en');
    dropdown($('#langDD'), { label: 'Language', options: Object.entries(LANG_NAMES()).map(([value, label]) => ({ value, label })), value: v, onChange: render });
    render(v);
  } };
}
export function systemsSection() {
  return { html: `<p class="lead-p">The braille family: the codes you’re likely to meet, plus special-purpose and tactile cousins. Tap a row to expand it; many include a full chart.</p>
    ${SYSTEMS.map((g) => `<div class="group-title"><h3>${esc(titleCase(g.group))}</h3></div><div class="acc-list">${g.items.map(([n, w, d, chars]) => `
      <details class="acc-item"><summary><span><b>${esc(titleCase(n))}</b><small>${esc(w)}</small></span>${icon('chevron', 20)}</summary>
      <div class="acc-body"><p>${esc(d)}</p>${chars ? `<button class="btn small-btn" data-chars="${chars}">See all characters ${icon('right', 16)}</button>` : ''}${chars === 'ebae' ? ` <a class="btn small-btn" href="#/reference/preueb">Reading guide ${icon('right', 16)}</a>` : ''}</div></details>`).join('')}</div>`).join('')}`,
    bind: () => { $$('[data-chars]').forEach((b) => { b.onclick = () => openSheet(charsTable(b.dataset.chars, { examples: true }), { title: CHART_NAMES()[b.dataset.chars] }); }); },
  };
}
export function scienceSection() {
  const ex = (s) => `<div class="example"><div class="print">${esc(s.print)}</div>${groupsHTML(s.g)}</div>`;
  const parts = [
    ['sc-sym', 'Symbols', `<p class="lead-p">UEB uses extra signs and indicators for technical material. These are the ones used in the examples below.</p><div class="ctable narrow">${SCIENCE_SYMBOLS.map(([c, n]) => crowHTML(c, n, { kind: 'math' })).join('')}</div>`],
    ['sc-ueb', 'UEB examples', `<p class="muted small">Each group of cells is labelled. In Grade 2 text, a grade 1 indicator ⠰ (or grade 1 passage) is needed before superscript ⠔, subscript ⠢, radicals ⠩ / ⠬, and standalone variables like x, y, z or E so they aren’t read as contractions; these examples are shown in Grade 1 mode.</p><div class="example-grid">${SCIENCE.map(ex).join('')}</div>`],
    ['sc-nem', 'Nemeth Code', `<p class="muted small">Still used for maths in many Canadian and US schools.</p><div class="example-grid">${NEMETH.map(ex).join('')}</div>`],
  ];
  return {
    jumps: parts.map(([value, label]) => ({ value, label })),
    html: parts.map(([id, t, h]) => `<div class="sg" id="${id}"><h3 class="sg-h">${titleCase(t)}</h3>${h}</div>`).join(''),
  };
}
// Pre-UEB braille: reading EBAE books and signs with the UEB this app teaches. Cards show each example both ways.
export function preuebSection() {
  const card = (x) => `<div class="mk pu-card"><div class="print">${esc(x.p)}</div>
    <div class="mk-row"><span class="pu-tag">Pre-UEB</span>${lineHTML(ebaeParts(x.e), { cls: 'sm' })}</div>
    <div class="mk-row pu-ueb"><span class="pu-tag">UEB</span>${lineHTML(x.u ? ebaeParts(x.u) : translate(x.p, 'en', 2), { cls: 'sm' })}</div>
    ${x.n ? `<p class="mk-why">${esc(x.n)}</p>` : ''}</div>`;
  const cards = (list, title = 'Examples') => `<h4 class="ex-h">${title}</h4><div class="mk-grid pu-grid">${list.map(card).join('')}</div>`;
  const c = (cells, kind = 'punct') => `<span class="pu-c">${[...cells].map((x) => cellHTML(x, '', { kind })).join('')}</span>`;
  const sm = (cells, kind) => [...cells].map((x) => cellHTML(x, 'sm', { kind })).join('');
  const parts = [
    ['pu-start', 'Before you start', `<p>Before Unified English Braille, Canada and the US used <b>English Braille American Edition</b> (EBAE). Both countries moved to UEB between 2010 and 2016, so books, magazines and signs made before then are usually in EBAE. Older British and Australian braille is very close to it.</p>
      <p><b>Most of it is the same</b>: the letters, digits, number sign, capital sign, and every other contraction and shortform you learn here. Most punctuation is the same too.</p>
      <p>What’s different:</p>
      <ul class="pu-list"><li>Nine contractions that UEB dropped.</li><li>“to”, “into” and “by” are joined to the next word, and “and”, “for”, “of”, “the”, “with” and “a” run together.</li><li>Parentheses, brackets, dashes, the ellipsis and a few other marks.</li><li>One number sign carries across a colon or hyphen, and the decimal point is a different cell.</li><li>Capitals and italics have no passage or end signs, and one sign stands for every accent.</li></ul>
      <p class="muted small">When a cell makes no sense as UEB, it is probably one of the signs on this page. Every example is shown both ways.</p>`],
    ['pu-gone', 'Dropped contractions', `<p class="lead-p">Each of these cells means something else in UEB, so where it sits tells you which reading is meant.</p>
      <div class="ctable">${DROPPED.map(([cells, print, note]) => crowHTML(cells, print, { kind: 'contraction', note })).join('')}</div>${cards(EX.gone)}`],
    ['pu-join', 'Joined words', `<p>“to”, “into” and “by” are written <b>with no space</b> before the next word, so a word that seems to start with ${sm('⠖', 'contraction')} or ${sm('⠴', 'contraction')} is really two words. When nothing follows but punctuation, the word is spelled out.</p>
      <p>The one-cell words “and”, “for”, “of”, “the” and “with”, plus “a”, also <b>run together</b> when one follows another, as in “of the” and “with a”. UEB puts a space between them, as print does.</p>${cards(EX.join)}`],
    ['pu-punct', 'Punctuation', `<p>The period, comma, question and exclamation marks, semicolon, colon, apostrophe, hyphen, slash and double quotes are the same. These are not:</p>
      <div class="pu-table" role="table" aria-label="Punctuation, pre-UEB and UEB"><div class="pu-row pu-head" role="row"><span role="columnheader">Mark</span><span role="columnheader">Pre-UEB</span><span role="columnheader">UEB</span></div>
      ${PUNCT.map(([name, print, e, u, note]) => `<div class="pu-row" role="row"><b role="cell">${esc(name)} <span class="pu-p">${esc(print)}</span></b><span role="cell">${c(e)}</span><span role="cell">${c(u)}</span>${note ? `<span class="cnote" role="cell">${esc(note)}</span>` : ''}</div>`).join('')}</div>${cards(EX.punct)}`],
    ['pu-num', 'Numbers', `<p>Digits and the number sign are the same. Two things differ: the decimal point is ${sm('⠨', 'punct')}, and <b>one number sign covers the whole number</b> even across a colon or hyphen, as in times and phone numbers. UEB starts again with a new number sign after them.</p>
      <p class="muted small">Older books also used contractions right after a number, such as ${sm('⠼⠁⠌', 'digit')} for “1st”.</p>${cards(EX.num)}`],
    ['pu-caps', 'Capitals, letters and italics', `<p><b>Capitals.</b> ${sm('⠠', 'indicator')} and ${sm('⠠⠠', 'indicator')} work as in UEB, but there is no capitals passage and no end sign: every word in capitals gets its own ${sm('⠠⠠', 'indicator')}. Many older signs leave capital signs out altogether.</p>
      <p><b>Letter sign.</b> ${sm('⠰', 'indicator')} shows that a lone letter is a letter, not a word, the same as UEB’s grade 1 indicator. Pre-UEB braille has no grade 1 word or passage indicators.</p>
      <p><b>Italics.</b> ${sm('⠨', 'indicator')} before a word puts it in italics (UEB uses two cells). For a longer passage, ${sm('⠨⠨', 'indicator')} goes before the first word and ${sm('⠨', 'indicator')} before the last. Inside a word, ${sm('⠨', 'contraction')} still begins groupsigns like “ance” and “less”, and between digits it is the decimal point.</p>${cards(EX.caps)}`],
    ['pu-ex', 'Examples', `<p class="lead-p">Whole sentences from an older book, then the same in UEB.</p>${cards(EX.sent, 'Sentences')}`],
  ];
  return {
    jumps: parts.map(([value, label]) => ({ value, label: titleCase(label) })),
    html: `<p class="lead-p">How to read braille made before UEB, using the UEB you learn here plus the differences below.</p><div class="g2-groups">${parts.map(([id, t, h], i) => foldHTML(id, titleCase(t), h, i === 0)).join('')}</div>
      <p class="muted small">See <a href="#/reference/systems">World Systems</a> for EBAE’s place among other braille codes.</p>`,
  };
}
export function refSection(key, sub) {
  switch (key) {
    case 'alphabet': return { html: alphabetSection() };
    case 'numbers': return numbersSection();
    case 'grade2': return grade2Section();
    case 'g2words': case 'g2strong': case 'g2lower': case 'g2affix': case 'g2short': return grade2Section(key);
    case 'preueb': return preuebSection();
    case 'signs': return signsSection(sub);
    case 'science': return scienceSection();
    case 'languages': return languagesSection();
    case 'systems': return systemsSection();
    case 'overview': return overviewSection();
    case 'cheatsheet': return cheatSection();
  }
  return { html: '' };
}
// ---------- Learn: lessons, reference and the end-of-lesson check ----------
// The first four sections are lessons (read in order, each ends with a short check); the rest is look-up material.
export const LESSONS = ['overview', 'alphabet', 'numbers', 'grade2', ...Object.keys(G2_LESSONS)];
export const isLesson = (k) => LESSONS.includes(k);
export const lessonsDone = () => store.get('learnDone', []).filter(isLesson);
export const QUIZ_LEN = 5, QUIZ_PASS = 4;
export const OVERVIEW_QUIZ = [
  { q: 'How many dots can one braille cell have?', a: '6', x: ['4', '8', '12'] },
  { q: 'Which dots run down the left side of a cell?', a: '1-2-3', x: ['4-5-6', '1-4', '2-5'] },
  { q: 'Braille is…', a: 'a way of writing', x: ['a language', 'a typeface', 'a sign language'] },
  { q: 'What does Grade 2 add?', a: 'Contractions', x: ['Capital letters', 'Numbers', 'Punctuation'] },
  { q: 'Which dot is raised here?', cells: LETTERS.a, a: 'dot 1', x: ['dot 2', 'dot 4', 'dot 6'] },
  { q: 'This cell can be b, “but” or 2. What decides?', cells: LETTERS.b, a: 'The cells around it', x: ['How big the dots are', 'Which line it is on', 'How hard it is pressed'] },
  { q: 'Who invented braille?', a: 'Louis Braille', x: ['Charles Barbier', 'Helen Keller', 'Valentin Haüy'] },
];
export function quizQuestions(key) {
  const pick = (arr, n) => shuffle(arr).slice(0, n);
  const fromItems = (items, n) => pick(items, n).map((it) => ({
    cells: it.cells, answer: it.answer,
    choices: shuffle([it, ...pick(items.filter((x) => x.cells !== it.cells && x.answer !== it.answer), 3)]).map((x) => ({ t: x.answer, small: x.label })),
  }));
  if (key === 'overview') return pick(OVERVIEW_QUIZ, QUIZ_LEN).map((o) => ({ q: o.q, cells: o.cells, answer: o.a, choices: shuffle([o.a, ...o.x]).map((t) => ({ t })) }));
  if (key === 'alphabet') return fromItems(CATS.letters.sets.az[1](), QUIZ_LEN);
  if (key === 'numbers') return shuffle([...fromItems(CATS.symbols.sets.num[1](), 2), ...fromItems(CATS.symbols.sets.punct[1](), 2), ...fromItems(CATS.symbols.sets.ind[1](), 1)]);
  if (G2_LESSONS[key]) return fromItems(G2_LESSONS[key][1].flatMap((c) => C(c)()), QUIZ_LEN);
  return fromItems(CATS.contractions.sets.start[1](), QUIZ_LEN);
}
export const quizHTML = (key) => `<div class="sg lq-wrap" id="check"><div class="group-title"><h3>Test Yourself${lessonsDone().includes(key) ? '<span class="count lq-done">Done</span>' : ''}</h3><span>${QUIZ_LEN} quick questions. Get ${QUIZ_PASS} right to complete this lesson.</span></div><div class="card lq" id="lq"></div></div>`;
export function bindQuiz(key) {
  const box = $('#lq'); if (!box) return () => {};
  let qs, n, right, first, tid = 0, ended = false;
  const start = () => { clearTimeout(tid); ended = false; qs = quizQuestions(key); n = 0; right = 0; show(); };
  const pips = () => `<div class="lq-pips" role="img" aria-label="Question ${Math.min(n + 1, QUIZ_LEN)} of ${QUIZ_LEN}">${qs.map((_, i) => `<i class="${i < n ? 'past' : i === n ? 'now' : ''}"></i>`).join('')}</div>`;
  function show() {
    box.classList.remove('glow-good', 'glow-bad');
    const Q = qs[n]; first = true;
    const long = Q.choices.some((c) => c.t.length > 2 || c.small);
    box.innerHTML = `${pips()}<p class="lq-n" aria-hidden="true">Question ${n + 1} of ${QUIZ_LEN}</p>${Q.q ? `<p class="lq-q">${esc(Q.q)}</p>` : ''}${Q.cells ? `<div class="prompt-cells" role="img" tabindex="-1" aria-label="Sign: ${esc(cellsLabel(Q.cells))}">${[...Q.cells].map((c) => cellHTML(c)).join('')}</div>` : ''}
      <div class="choices ${long ? 'words' : ''}" role="group" aria-label="Answers">${Q.choices.map((c) => `<button class="choice" data-t="${esc(c.t)}">${esc(c.t)}${c.small ? `<small>${esc(c.small)}</small>` : ''}</button>`).join('')}</div>`;
    if (n > 0) refocus(box, $('.prompt-cells', box) || $('.lq-q', box));
    say([`Question ${n + 1}`, Q.q, Q.cells ? cellsLabel(Q.cells) : '', 'Choices: ' + Q.choices.map((c) => c.t).join(', ')].filter(Boolean).join('. '));
  }
  function finish() {
    ended = true;
    const pass = right >= QUIZ_PASS;
    haptic('done');
    if (pass) {
      const d = store.get('learnDone', []);
      if (!d.includes(key)) store.set('learnDone', [...d, key]);
      checkMilestones();
    }
    box.classList.remove('glow-good', 'glow-bad');
    box.innerHTML = `<div class="lq-score ${pass ? 'pass' : ''}">${pass ? icon('check', 30) : ''}<b>${right} of ${QUIZ_LEN}</b></div>
      <p class="lq-q">${pass ? 'Lesson complete.' : `Get ${QUIZ_PASS} right to complete this lesson.`}</p>
      <div class="row lq-row"><button class="btn ${pass ? '' : 'primary'}" id="lqAgain">Try again</button></div>`;
    if (pass) { const h = $('#check h3'); if (h && !$('.lq-done', h)) h.insertAdjacentHTML('beforeend', '<span class="count lq-done">Done</span>'); }
    $('#lqAgain').onclick = start;
    announce(`${right} of ${QUIZ_LEN}. ${pass ? 'Lesson complete.' : `Get ${QUIZ_PASS} right to complete this lesson.`}`);
    refocus(box, $('.lq-score', box));
  }
  const choose = (b) => {
    if (!b || b.classList.contains('right') || b.classList.contains('wrong') || $('.choice.right', box)) return;
    const ok = b.dataset.t === qs[n].answer;
    if (ok && first) right++;
    first = false;
    box.classList.remove('glow-good', 'glow-bad'); void box.offsetWidth;
    box.classList.add(ok ? 'glow-good' : 'glow-bad');
    feedback(ok);
    b.classList.add(ok ? 'right' : 'wrong');
    if (!ok && $$('.choice.wrong', box).length >= 2) { const r = $$('.choice', box).find((x) => x.dataset.t === qs[n].answer); if (r) { r.classList.add('reveal'); announce(`The answer is ${qs[n].answer}`); } }
    if (ok) tid = setTimeout(() => { if (!box.isConnected) return; n++; if (n < QUIZ_LEN) show(); else finish(); }, 650);
  };
  box.onclick = (e) => choose(e.target.closest('.choice'));
  const onKey = (e) => {
    if (!box.isConnected || overlayOpen() || e.metaKey || e.ctrlKey || e.altKey || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || nativeKey(e)) return;
    if (ended) { if (e.key === 'Enter' && box.contains(document.activeElement)) { e.preventDefault(); start(); } return; }
    if (/^[1-4]$/.test(e.key)) {
      const btns = $$('.choice', box);
      if (!btns.length || btns.some((x) => /^[0-9]$/.test(x.dataset.t))) return;
      const b = btns[Number(e.key) - 1];
      if (b) { e.preventDefault(); choose(b); }
    }
  };
  document.addEventListener('keydown', onKey);
  start();
  return () => { clearTimeout(tid); document.removeEventListener('keydown', onKey); };
}
// Learn landing page: the lessons in order with progress, then the reference sections.
export function learnIndex() {
  setTitle('Learn'); setSub('');
  const done = lessonsDone();
  // The first lesson not yet done is outlined, once at least one is done (Home already says where to start).
  const next = done.length ? REF_SECTIONS.find(([k]) => isLesson(k) && !done.includes(k))?.[0] : null;
  const row = (k, t, n) => `<a class="hrow g-tile ${done.includes(k) ? 'li-done' : ''}${k === next ? ' li-next' : ''}" href="#/reference/${k}"><span class="hrow-ic">${secIcon(k, done.includes(k))}</span><div class="hrow-text"><b>${n ? `${n}. ` : ''}${titleCase(t)}</b><span>${done.includes(k) ? 'Done · ' : ''}${SEC_DESC[k]}</span></div>${icon('right', 18)}</a>`;
  const les = REF_SECTIONS.filter(([k]) => isLesson(k)), ref = REF_SECTIONS.filter(([k]) => !isLesson(k));
  view.innerHTML = `<h2 class="sec-h li-h">Lessons</h2>
    <p class="lead-p li-p">${les.length} short lessons, from the six-dot cell to every contraction. Each one ends with a quick check.</p>
    <div class="hprog li-prog"><span class="bar"><i style="width:${Math.round(done.length / les.length * 100)}%"></i></span><span>${done.length} of ${les.length} done</span></div>
    <div class="hrows g-tiles">${les.map(([k, t], i) => row(k, t, i + 1)).join('')}</div>
    <h2 class="sec-h">Reference</h2>
    <p class="lead-p li-p">Look things up when you need them.</p>
    <div class="hrows g-tiles">${ref.map(([k, t]) => row(k, t)).join('')}</div>`;
}
views.reference = (q, sub, sub2) => {
  if (!REF_SECTIONS.find(([k]) => k === sub)) return learnIndex();
  const key = sub;
  store.set('refSec', key);
  { const seen = store.get('learnSeen', []); if (!seen.includes(key)) store.set('learnSeen', [...seen, key]); }
  const i = REF_SECTIONS.findIndex(([k]) => k === key);
  const sec = refSection(key, sub2);
  const lesson = isLesson(key);
  if (lesson) sec.jumps = [...(sec.jumps || []), { value: 'check', label: 'Test Yourself' }];
  setTitle('Learn');
  setSub(`<a class="back-link ref-back" href="#/reference" aria-label="All Learn sections">${icon('right', 18)}</a><div id="secDD" class="dd-strong"></div>${sec.jumps ? '<div id="jumpDD" class="dd-right"></div>' : ''}`);
  dropdown($('#secDD'), { lead: 'book', options: REF_SECTIONS.map(([k, t]) => ({ value: k, label: t, group: isLesson(k) ? 'Lessons' : 'Reference' })), value: key, onChange: (v) => { location.hash = '#/reference/' + v; } });
  if (sec.jumps) dropdown($('#jumpDD'), { label: 'Jump to', options: sec.jumps, value: null, onChange: (v) => { const el = document.getElementById(v); if (!el) return; if (el.tagName === 'DETAILS') el.open = true; el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
  const nx = REF_SECTIONS[i + 1];
  const nextCard = lesson && nx ? `<a class="next-card" href="#/reference/${nx[0]}"><span class="hrow-ic">${secIcon(nx[0])}</span><span class="nc-t"><small>${isLesson(nx[0]) ? 'Next lesson' : 'Next'}</small><b>${isLesson(nx[0]) ? `${LESSONS.indexOf(nx[0]) + 1}. ` : ''}${titleCase(nx[1])}</b><span>${SEC_DESC[nx[0]] || ''}</span></span>${icon('right', 20)}</a>` : '';
  view.innerHTML = `${sec.html}${lesson ? quizHTML(key) + nextCard : ''}
      <div class="pager${lesson ? ' lesson-pager' : ''}">${i > 0 ? `<a class="btn" href="#/reference/${REF_SECTIONS[i - 1][0]}"><span class="pg-dir">${icon('right', 18)}</span><span><small>Previous</small>${REF_SECTIONS[i - 1][1]}</span></a>` : '<span></span>'}${i < REF_SECTIONS.length - 1 ? `<a class="btn next" href="#/reference/${REF_SECTIONS[i + 1][0]}"><span><small>Next</small>${REF_SECTIONS[i + 1][1]}</span>${icon('right', 18)}</a>` : ''}</div>`;
  if (lesson) {
    $('.pager .next', view)?.remove();
    // A button in the lesson that goes to the next lesson repeats the card below the check.
    if (nx) $$(`.row a.btn[href="#/reference/${nx[0]}"]`, view).forEach((a) => { const r = a.parentElement; a.remove(); if (!r.children.length) r.remove(); });
  }
  if (sec.bind) sec.bind();
  const offQuiz = lesson ? bindQuiz(key) : null;
  markMulti(view);
  view.onclick = (ev) => {
    const b = ev.target.closest('[data-dict]'); if (!b) return;
    const e = DICT[Number(b.dataset.dict)]; if (!e) return;
    openSheet(e.group === 'Letters' ? letterDetail(e.print) : symbolDetail(e), { title: e.group === 'Letters' ? 'Letter ' + e.print : e.print });
  };
  return () => { if (offQuiz) offQuiz(); view.onclick = null; };
};
