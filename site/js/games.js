// Games: each game renders into a container and returns a cleanup function.
import { LETTERS, IND, translate, toCells, toDots, unicodeOf } from './braille.js';
import { wrongWays } from './rules.js';
import { WORDS } from './data.js';
import { activeNow, pauseClock, resumeClock } from './clock.js';
import { chord } from './sixkey.js';
import { gameStore } from './storage.js';
import { SIGNS, PHRASES } from './phrases.js';
import { COMMON_WORDS } from './wordlist.js';
import { announce, feedback, haptic, cellsLabel, say, reducedMotion, nativeKey, refocus } from './a11y.js';
import { overlayOpen } from './core.js';
import { checkMilestones } from './milestones.js';
// Game content (trivia, riddles, word lists, Secret Agent cases) is about 110 KB, so it loads the first time a game
// opens instead of with the app. loadGameData() is safe to call again; gameDataReady() says whether it's in.
let TRIVIA, RIDDLES, RIDDLE_CLASH, WORDLE, ANAGRAM_WORDS, SNOWMAN_WORDS, CASES, dataP = null;
export const gameDataReady = () => !!CASES;
export function loadGameData() {
  dataP = dataP || Promise.all([import('./gamedata.js'), import('./trivia2.js'), import('./snowman.js'), import('./agentcases.js')]).then(([g, t, sn, ag]) => {
    TRIVIA = Object.fromEntries(Object.entries(g.TRIVIA).map(([k, v]) => [k, [...v, ...(t.TRIVIA_MORE[k] || [])]]));
    ({ RIDDLES, RIDDLE_CLASH, WORDLE, ANAGRAM_WORDS } = g);
    SNOWMAN_WORDS = sn.SNOWMAN_WORDS;
    CASES = [...ag.AGENT_CASES, { name: 'The Blue Maple', level: 'Mixed', missions: g.MISSIONS }];
  }).catch((e) => { dataP = null; throw e; });
  return dataP;
}

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const store = gameStore;
const AZ = 'abcdefghijklmnopqrstuvwxyz';
const AJ = 'abcdefghij';
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

// Plain cell markup (same structure as the rest of the site; no colour coding, which would give answers away).
function cell(c, cls = '') {
  const on = new Set(toDots(c));
  let d = '';
  for (let i = 1; i <= 6; i++) d += `<i class="${on.has(i) ? 'on' : ''}"></i>`;
  return `<span class="cell ${cls}" aria-hidden="true">${d}</span>`;
}
// A braille line for any text. slots: an empty label under each print character's first cell (spanning its
// other cells), for typed letters to fill in (Secret Agent).
function line(text, { grade = 1, slots = false, cls = '' } = {}) {
  let out = '', word = '';
  const flush = () => { if (word) out += `<span class="bword">${word}</span>`; word = ''; };
  const list = toCells(translate(text, 'en', grade));
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c.kind === 'space') { word += '<span class="bw space"><span class="cell" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span></span>'; flush(); continue; }
    if (c.kind === 'newline') continue;
    let n = 1; if (c.idx === 0) while (list[i + n] && list[i + n].idx > 0 && list[i + n].kind !== 'space') n++;
    word += `<span class="bw">${cell(c.cell, cls)}${slots ? `<span class="lbl${n > 1 ? ' span" style="--n:' + n : ''}"></span>` : ''}</span>`;
  }
  flush();
  return `<span class="braille-line" role="img" aria-label="Braille: ${esc(cellsLabel(list.filter((c) => c.kind !== 'newline').map((c) => c.kind === 'space' ? ' ' : c.cell).join('')))}">${out}</span>`;
}
const letterCell = (l, cls = '') => cell(LETTERS[l], cls);
const fromDotsLocal = (d) => String.fromCharCode(0x2800 + [...d].reduce((m, n) => m | (1 << (Number(n) - 1)), 0));
// Right/wrong: the glow is the visible cue; feedback() adds the sound (if on) and tells screen readers and speech.
const glow = (el, ok, extra = '') => { el.classList.remove('glow-good', 'glow-bad'); void el.offsetWidth; el.classList.add(ok ? 'glow-good' : 'glow-bad'); feedback(ok, extra); };
// A prompt made of cells: screen readers hear the dots (never the answer).
const cellsAria = (cells, what = 'Braille') => `role="img" aria-label="${what}: ${esc(cellsLabel(cells))}"`;
const best = (k, v) => { const b = store.get('best.' + k, null); if (v != null && (b == null || v > b)) { store.set('best.' + k, v); checkMilestones(); return v; } return b; };
const bestLow = (k, v) => { const b = store.get('best.' + k, null); if (v != null && (b == null || v < b)) { store.set('best.' + k, v); checkMilestones(); return v; } return b; };
// Keyboard listener that ignores typing in inputs and open dialogs.
// With six-key input on (Settings), F D S J K L chords arrive as the letter they spell, so every game takes braille typing.
function keys(fn) {
  const skip = (e) => e.metaKey || e.ctrlKey || e.altKey || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || overlayOpen() || nativeKey(e);
  const six = chord((dots, cell, letter) => { if (letter) fn({ key: letter, preventDefault() {}, target: document.body }); });
  const h = (e) => { if (skip(e)) return; if (six && six.down(e)) return; fn(e); };
  const u = (e) => { if (!skip(e) && six) six.up(e); };
  document.addEventListener('keydown', h); document.addEventListener('keyup', u);
  return () => { six.off(); document.removeEventListener('keydown', h); document.removeEventListener('keyup', u); };
}
const LV3 = [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']];
// Trivia and Riddles: the questions have no difficulty of their own, so the only choice is the braille grade.
// Keys stay easy/hard so saved bests and solved riddles carry over.
const GRADES = [['easy', 'Grade 1'], ['hard', 'Grade 2']];
// On-screen print keyboard for games, in place of a text box (no phone keyboard popping up and taking half the screen).
// The physical keyboard works too. Returns an input-like object: value, disabled, off().
const KB_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
export function letterPad({ display = null, mount, digits = false, onInput, onEnter, only = null }) {
  let value = '', disabled = false;
  const show = () => { if (display) { display.textContent = value; display.classList.toggle('empty', !value); } };
  const rows = (digits ? ['1234567890'] : []).concat(KB_ROWS);
  mount.innerHTML = `<div class="g-kb">${rows.map((r, i) => `<div class="g-kr">${[...r].map((k) => `<button type="button" data-k="${k}">${k}</button>`).join('')}${i === rows.length - 1 ? '<button type="button" class="wide" data-k="back" aria-label="Delete">⌫</button>' : ''}</div>`).join('')}</div>`;
  const press = (k) => {
    if (disabled || (only && k.length === 1 && !only.includes(k))) return;
    if (k === 'enter') { if (onEnter) onEnter(); return; }
    value = k === 'back' ? value.slice(0, -1) : value + k;
    show(); if (onInput) onInput();
  };
  const kb = mount.firstElementChild;
  // only: the keys this level can need; the rest are dimmed (and ignored) so the keyboard doesn't suggest letters that never come up.
  if (only) kb.querySelectorAll('[data-k]').forEach((b) => { if (b.dataset.k.length === 1 && !only.includes(b.dataset.k)) { b.classList.add('dim'); b.disabled = true; } });
  // Act on touch-down for speed; keep the click for keyboard activation (Enter or Space on a focused key).
  kb.addEventListener('pointerdown', (e) => { const b = e.target.closest('[data-k]'); if (!b) return; e.preventDefault(); press(b.dataset.k); });
  kb.addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b && e.detail === 0) press(b.dataset.k); });
  const off = keys((e) => {
    const k = e.key.toLowerCase();
    if (k === 'backspace') press('back'); else if (k === 'enter') press('enter');
    else if (/^[a-z]$/.test(k) || (digits && /^[0-9]$/.test(k))) press(k);
  });
  show();
  return { get value() { return value; }, set value(v) { value = v; show(); }, set disabled(d) { disabled = d; kb.classList.toggle('off', d); }, off };
}
// Typed letters shown under the braille cells they belong to (a contraction's letters go under its first cell).
// Letters that can't be right are red. solved shows the print text itself.
export function paintTyped(lbls, cells, v, solved = false) {
  const t = cells.map((c) => (c.idx === 0 ? norm(c.print || '') : '')).join('');
  let pos = 0;
  cells.forEach((c, i) => {
    if (!lbls[i]) return;
    if (solved) { lbls[i].textContent = c.idx === 0 ? (c.print || '') : ''; return; }
    const k = c.idx === 0 ? norm(c.print || '').length : 0;
    const part = i === cells.length - 1 ? v.slice(pos) : v.slice(pos, pos + k);
    lbls[i].innerHTML = [...part].map((ch, j) => `<span class="${ch === t[pos + j] ? '' : 'bad'}">${esc(ch)}</span>`).join('');
    pos += k;
  });
}
// Hint that types for you: wrong letters are deleted one at a time, then the next right letter goes in.
export function typeHint(pad, target, onStep, stale = () => false) {
  const step = () => {
    if (stale()) return;
    const v = pad.value;
    let k = 0; while (k < v.length && v[k] === target[k]) k++;
    if (k < v.length) { pad.value = v.slice(0, -1); onStep(false); setTimeout(step, 140); return; }
    if (v.length < target.length) pad.value = v + target[v.length];
    onStep(true);
  };
  step();
}
// Braille keyboard in the usual QWERTY layout, shared by Braidle and Snowman.
// state maps a letter to a class (hit, near, miss); actions adds Enter and Delete to the last row.
function brailleKeys({ state = {}, disabled = () => false, actions = false } = {}) {
  return KB_ROWS.map((row, ri) => {
    const last = actions && ri === KB_ROWS.length - 1;
    return `<div class="wd-krow">${last ? '<button class="wd-k wide" data-k="enter">Enter</button>' : ''}${[...row].map((k) => `<button class="wd-k ${state[k] || ''}" data-k="${k}" aria-label="${k}${state[k] ? ', ' + ({ hit: 'in the word', near: 'in the word, wrong spot', miss: 'not in the word' })[state[k]] : ''}" ${disabled(k) ? 'disabled' : ''}>${letterCell(k)}<b>${k}</b></button>`).join('')}${last ? '<button class="wd-k wide" data-k="back" aria-label="Delete">⌫</button>' : ''}</div>`;
  }).join('');
}
// Countdown bar with the seconds written inside it. The blue part is clipped, so the text stays put.
const timerBar = (secs) => `<div class="ta-bar"><span class="ta-t">${secs}s</span><div class="ta-fill" id="bar"><span class="ta-t">${secs}s</span></div></div>`;
function setTimer(el, frac, secs) {
  const b = $('#bar', el); if (!b) return;
  b.style.clipPath = `inset(0 ${((1 - frac) * 100).toFixed(2)}% 0 0 round 999px)`;
  const t = secs + 's';
  if (b.dataset.t !== t) { b.dataset.t = t; $$('.ta-t', b.parentNode).forEach((x) => { x.textContent = t; }); }
}
// One stats row for every game: left, centre and right slots.
const statBar = (l = '', c = '', r = '') => `<div class="g-bar"><span class="l">${l}</span><span class="c">${c}</span><span class="r">${r}</span></div>`;
const scoreBest = (k, extra = '') => `<span class="g-score">Score: <b id="sc">0</b></span><span class="g-sep">/</span><span class="g-best">Best: <b id="best">${store.get('best.' + k, '–') ?? '–'}</b></span>${extra}`;
const HEART = 'M12 20.5s-7.4-4.6-9.5-9.3A5.2 5.2 0 0 1 12 5.8a5.2 5.2 0 0 1 9.5 5.4c-2.1 4.7-9.5 9.3-9.5 9.3z';
const livesHTML = (n, of = 3) => `<span class="visually-hidden">${n} of ${of} lives left</span>${Array.from({ length: of }, (_, i) => `<svg class="${i < n ? 'on' : ''}" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="${HEART}"/></svg>`).join('')}`;
// Start screen for timed games: what to do, which symbols are in play at this level, then Start.
const startScreen = (how, incl) => `<p class="g-how">${how}</p><p class="g-incl"><b>Includes</b> ${incl}</p><button class="btn primary" id="go">Start</button>`;

// ---------- Contraction Hunt ----------
// A Grade 2 word in braille: tap every cell that belongs to a contraction. Letters are traps.
// Easy shows the word in print and has one sign to find; Medium hides the print; Hard has two or more signs.
let HUNT_WORDS = null;
function huntWords() {
  if (HUNT_WORDS) return HUNT_WORDS;
  const out = { easy: [], medium: [], hard: [] };
  for (const w of COMMON_WORDS) {
    if (!/^[a-z]{3,10}$/.test(w)) continue;
    const ps = translate(w, 'en', 2);
    // Whole-word signs (the, about) are one sign standing alone: nothing to hunt for inside them.
    if (ps.length < 2 || ps.some((p) => p.kind !== 'letter' && p.kind !== 'contraction')) continue;
    const n = ps.filter((p) => p.kind === 'contraction').length, cells = ps.reduce((a, p) => a + [...p.cells].length, 0);
    if (!n || cells > 8) continue;
    if (n === 1 && cells <= 6) out.easy.push(w);
    if (n <= 2) out.medium.push(w);
    if (n >= 2) out.hard.push(w);
  }
  return (HUNT_WORDS = out);
}
function chunt(el, level) {
  const pool = huntWords()[level];
  el.innerHTML = `${statBar('', '<span class="lives" id="lives"></span>', scoreBest('chunt.' + level))}
    <div class="card g-card chunt" id="card"><p class="ch-q" id="q"></p><div class="ch-word" id="word" role="group"></div><p class="ch-left" id="left" aria-live="polite"></p></div>`;
  const card = $('#card', el), box = $('#word', el);
  let sc = 0, n = 0, lives = 3, list = [], found = new Set(), busy = false, word = '', tid = 0;
  const total = () => list.filter((c) => c.kind === 'contraction' && c.idx === 0).length;
  const left = () => { const n = total() - found.size; $('#left', el).textContent = n ? `${n} to find` : ''; };
  function round() {
    clearTimeout(tid);
    busy = false; found = new Set(); card.classList.remove('glow-good', 'glow-bad');
    $('.g-bar .l', el).innerHTML = `Word <b>${++n}</b>`;
    word = pick(pool);
    list = toCells(translate(word, 'en', 2));
    // Each cell knows which print piece it belongs to (g), so a two-cell sign is found with either cell.
    let g = -1; list.forEach((c) => { if (c.idx === 0) g++; c.g = g; });
    $('#q', el).innerHTML = level === 'easy' ? `Find the contraction in <b>${esc(word)}</b>` : `Tap every contraction`;
    box.setAttribute('aria-label', level === 'easy' ? `The word ${word} in braille, ${list.length} cells` : `A word in braille, ${list.length} cells`);
    box.innerHTML = list.map((c, i) => `<button type="button" class="ch-c" data-i="${i}" aria-label="Cell ${i + 1} of ${list.length}: ${esc(cellsLabel(c.cell))}">${cell(c.cell)}<span class="lbl"></span></button>`).join('');
    left();
    say(`${level === 'easy' ? 'Find the contraction in ' + word : 'Tap every contraction'}. ${cellsLabel(list.map((c) => c.cell).join(''))}`);
  }
  // Show the print under every cell once the word is done (signs in blue).
  const reveal = () => $$('.ch-c', box).forEach((b, i) => { const c = list[i]; b.disabled = true; const l = $('.lbl', b); l.textContent = c.idx === 0 ? c.print : ''; if (c.kind === 'contraction') b.classList.add('sign'); });
  box.onclick = (e) => {
    const b = e.target.closest('.ch-c'); if (!b || busy || b.disabled) return;
    const c = list[Number(b.dataset.i)];
    if (c.kind === 'contraction') {
      if (found.has(c.g)) return;
      found.add(c.g);
      $$('.ch-c', box).forEach((x, i) => { if (list[i].g === c.g) { x.classList.add('got'); x.setAttribute('aria-label', `${x.getAttribute('aria-label')}, found: ${list.find((y) => y.g === c.g && y.idx === 0).print}`); } });
      left();
      if (found.size === total()) {
        busy = true; sc++; $('#sc', el).textContent = sc; best('chunt.' + level, sc); $('#best', el).textContent = best('chunt.' + level);
        reveal(); glow(card, true, `${word}`); tid = setTimeout(round, 1400);
      } else announce(`Found ${list.find((y) => y.g === c.g && y.idx === 0).print}`);
      return;
    }
    b.classList.add('miss'); b.disabled = true; lives--; $('#lives', el).innerHTML = livesHTML(lives);
    glow(card, false, `That is the letter ${c.print}`);
    if (!lives) {
      busy = true; reveal();
      tid = setTimeout(() => {
        $('#q', el).innerHTML = `<b class="g-big">${sc}</b> found`; $('#left', el).textContent = '';
        box.innerHTML = '<button class="btn primary" id="again">Play again</button>';
        haptic('done'); announce(`Game over. ${sc} words.`);
        $('#again', el).onclick = () => { sc = 0; n = 0; lives = 3; $('#sc', el).textContent = 0; $('#lives', el).innerHTML = livesHTML(lives); round(); };
      }, 1600);
    }
  };
  $('#lives', el).innerHTML = livesHTML(lives);
  round();
  return () => clearTimeout(tid);
}

// ---------- Proofreader ----------
// A sentence in braille with one word brailled wrong: tap that word. Easy is Grade 1 with a look-alike letter swapped
// in, and the sentence in print above; Medium is Grade 2 with a rule broken (a sign where UEB doesn't allow one, or a
// sign left out), print shown; Hard is the same with no print. The reason shows once the word is found.
const PROOF_CFG = { easy: { grade: 1, print: true }, medium: { grade: 2, print: true }, hard: { grade: 2, print: false } };
let PROOF_PHRASES = null;
const proofWrongs = new Map();
function proofWrong(word, grade) {
  const k = grade + word;
  if (!proofWrongs.has(k)) proofWrongs.set(k, word.length < 2 ? [] : wrongWays(word, grade));
  return proofWrongs.get(k);
}
function proof(el, level) {
  const cfg = PROOF_CFG[level];
  PROOF_PHRASES = PROOF_PHRASES || PHRASES.filter((p) => /^[a-z ]+$/.test(p) && p.length <= 44 && p.split(' ').length >= 4);
  el.innerHTML = `${statBar('', '<span class="lives" id="lives"></span>', scoreBest('proof.' + level))}
    <div class="card g-card proof" id="card"><p class="pr-q" id="q"></p><div class="pr-line" id="line" role="group"></div>
    <p class="pr-why" id="why" aria-live="polite"></p><button class="btn primary" id="prNext" type="button" hidden>Next</button></div>`;
  const card = $('#card', el), box = $('#line', el), why = $('#why', el), nextBtn = $('#prNext', el);
  let sc = 0, lives = 3, words = [], bad = -1, wrong = null, done = false, over = false, deckP = [];
  const right = (w) => unicodeOf(translate(w, 'en', cfg.grade));
  const cellsOfWord = (cells) => [...cells].map((c) => cell(c)).join('');
  function round() {
    done = false; card.classList.remove('glow-good', 'glow-bad'); why.textContent = ''; nextBtn.hidden = true;
    let text = '', cands = [];
    for (let tries = 0; tries < 40 && !cands.length; tries++) {
      if (!deckP.length) deckP = shuffle(PROOF_PHRASES);
      text = deckP.pop();
      cands = text.split(' ').map((w, i) => [i, proofWrong(w, cfg.grade)]).filter(([, ws]) => ws.length);
    }
    words = text.split(' ');
    const [i, ws] = pick(cands); bad = i; wrong = pick(ws);
    $('#q', el).innerHTML = cfg.print ? `One word is brailled wrong:<br><b>${esc(text)}</b>` : 'One word is brailled wrong. Tap it.';
    box.setAttribute('aria-label', `Sentence in Grade ${cfg.grade} braille, ${words.length} words`);
    box.innerHTML = words.map((w, k) => {
      const cells = k === bad ? wrong.cells : right(w);
      return `<button type="button" class="pr-w" data-i="${k}" aria-label="Word ${k + 1} of ${words.length}: ${esc(cellsLabel(cells))}"><span class="pr-cells">${cellsOfWord(cells)}</span><span class="lbl"></span></button>`;
    }).join('');
    say(cfg.print ? `One word is brailled wrong: ${text}` : 'One word is brailled wrong.');
  }
  // Every word gets its print; the wrong one is rewritten correctly, and the reason appears.
  function reveal(found) {
    done = true;
    $$('.pr-w', box).forEach((b, k) => {
      b.disabled = true; $('.lbl', b).textContent = words[k];
      if (k !== bad) return;
      b.classList.add(found ? 'got' : 'missed');
      $('.pr-cells', b).innerHTML = cellsOfWord(right(words[k]));
      b.setAttribute('aria-label', `${words[k]}, now brailled right: ${cellsLabel(right(words[k]))}`);
    });
    why.innerHTML = `<b>${esc(words[bad])}:</b> ${esc(wrong.why)}`;
    nextBtn.hidden = false; refocus(card, nextBtn);
  }
  function again() { nextBtn.textContent = 'Next'; sc = 0; lives = 3; $('#sc', el).textContent = 0; $('#lives', el).innerHTML = livesHTML(lives); round(); }
  function next() {
    if (nextBtn.textContent === 'Play again') return again();
    if (!done) return;
    if (!over) return round();
    over = false; done = false;
    $('#q', el).innerHTML = `<b class="g-big">${sc}</b> fixed`; box.innerHTML = ''; why.textContent = '';
    nextBtn.textContent = 'Play again'; nextBtn.hidden = false; refocus(card, nextBtn);
    announce(`Game over. ${sc} fixed.`);
  }
  nextBtn.onclick = next;
  box.onclick = (e) => {
    const b = e.target.closest('.pr-w'); if (!b || done || b.disabled) return;
    const k = Number(b.dataset.i);
    if (k === bad) {
      sc++; $('#sc', el).textContent = sc; best('proof.' + level, sc); $('#best', el).textContent = best('proof.' + level);
      glow(card, true, wrong.why); reveal(true); return;
    }
    b.classList.add('fine'); b.disabled = true; lives--; $('#lives', el).innerHTML = livesHTML(lives);
    glow(card, false, 'That word is right');
    if (!lives) { over = true; reveal(false); }
  };
  const onKey = (e) => { if (e.key === 'Enter' && !nextBtn.hidden && !nativeKey(e)) { e.preventDefault(); next(); } };
  document.addEventListener('keydown', onKey);
  $('#lives', el).innerHTML = livesHTML(lives);
  round();
  return () => document.removeEventListener('keydown', onKey);
}

// ---------- Sign Hunt ----------
// A building directory in braille only: find the line that says the target. Practises scanning a real sign, not just decoding.
const HUNT_ROOMS = ['office', 'library', 'cafeteria', 'gym', 'reception', 'kitchen', 'lounge', 'pharmacy', 'clinic', 'lobby', 'parking', 'stairs', 'elevator', 'washroom', 'information', 'auditorium', 'classroom', 'laboratory', 'storage', 'mailroom'];
function signhunt(el, level) {
  const cfg = { easy: { n: 3, grade: 1 }, medium: { n: 4, grade: 2 }, hard: { n: 5, grade: 2 } }[level];
  const pool = [...new Set([...HUNT_ROOMS, ...SIGNS.filter((x) => /^[a-z ]{3,16}$/.test(x) && x.split(' ').length <= 2)])];
  el.innerHTML = `${statBar('', '<span class="lives" id="lives"></span>', scoreBest('hunt.' + level))}
    <div class="card g-card hunt" id="card"><p class="hunt-q" id="q"></p><div class="plate hunt-plate" id="plate"></div></div>`;
  const card = $('#card', el);
  let sc = 0, n = 0, lives = 3, target = null, busy = false, tid = 0;
  const cap = (t) => t.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  // Hard: lines that start alike (same first letter or a shared word) so the first cell is not enough.
  function lines() {
    const t = pick(pool);
    let others = shuffle(pool.filter((x) => x !== t));
    if (level === 'hard') others.sort((a, b) => (b[0] === t[0]) - (a[0] === t[0]));
    // A line that merely contains the target's words ("exit" / "no exit") would make two right answers: leave it out.
    others = others.filter((x) => !x.split(' ').includes(t) && !t.split(' ').includes(x));
    const ls = shuffle([t, ...others.slice(0, cfg.n - 1)]).map((x) => ({ name: x, text: x }));
    if (level === 'hard') ls.forEach((x, i) => { if (i % 2) x.text = `${x.name} ${100 + Math.floor(Math.random() * 400)}`; });
    return [t, ls];
  }
  function round() {
    clearTimeout(tid);
    busy = false; card.classList.remove('glow-good', 'glow-bad');
    $('.g-bar .l', el).innerHTML = `Sign <b>${++n}</b>`;
    const [t, ls] = lines(); target = t;
    $('#q', el).innerHTML = `Which line says <b>${esc(cap(t))}</b>?`;
    const plate = $('#plate', el);
    plate.innerHTML = ls.map((x, i) => `<button class="hunt-line" data-t="${esc(x.name)}"><span class="visually-hidden">Line ${i + 1} of ${ls.length}: </span>${line(cap(x.text), { grade: cfg.grade })}</button>`).join('');
    fit(plate);
  }
  // Braille words never break, so a long Grade 1 word ("Information") can be wider than a narrow phone: shrink the cells until every word fits.
  function fit(plate) {
    plate.style.removeProperty('--hs');
    const over = () => $$('.hunt-line', plate).some((b) => b.scrollWidth > b.clientWidth + 1);
    for (let s = 5.5; s >= 3.5 && over(); s -= 0.5) plate.style.setProperty('--hs', s + 'px');
  }
  // Once the round is settled every line is locked, so a second tap can't look like another answer.
  const lock = () => $$('.hunt-line', el).forEach((x) => { x.disabled = true; });
  $('#plate', el).onclick = (e) => {
    const b = e.target.closest('.hunt-line'); if (!b || busy) return;
    const ok = b.dataset.t === target;
    glow(card, ok); b.classList.add(ok ? 'right' : 'wrong'); b.disabled = true;
    if (ok) { busy = true; lock(); sc++; $('#sc', el).textContent = sc; best('hunt.' + level, sc); $('#best', el).textContent = best('hunt.' + level); tid = setTimeout(round, 700); return; }
    lives--; $('#lives', el).innerHTML = livesHTML(lives);
    if (!lives) {
      busy = true; lock(); $$('.hunt-line', el).forEach((x) => { if (x.dataset.t === target) x.classList.add('right'); });
      tid = setTimeout(() => {
        $('#q', el).innerHTML = `<b class="g-big">${sc}</b> found`;
        haptic('done'); $('#plate', el).innerHTML = '<button class="btn primary" id="again">Play again</button>';
        $('#again', el).onclick = () => { sc = 0; n = 0; lives = 3; $('#sc', el).textContent = 0; $('#lives', el).innerHTML = livesHTML(lives); round(); };
      }, 1200);
    }
  };
  $('#lives', el).innerHTML = livesHTML(lives);
  round();
  return () => clearTimeout(tid);
}

// ---------- Wordle ----------
function wordle(el) {
  let answer, guesses, cur, done;
  el.innerHTML = `<div class="g-card card wd"><div class="g-confirm" id="cf" hidden><div class="g-confirm-box"><p>Start a new word? This one will be lost.</p><div class="row"><button class="btn" id="cfNo">Keep playing</button><button class="btn primary" id="cfYes">New word</button></div></div></div><button class="btn g-corner" id="new" aria-label="New word" title="New word"><svg class="ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 12a8.5 8.5 0 1 0 2.7-6.2"/><path d="M3 4v5h5"/></svg> New</button><div class="wd-board" id="board"></div><p class="g-msg" id="msg"></p></div>
    <div class="wd-keys" id="keys"></div>`;
  const board = $('#board', el), msg = $('#msg', el), card = $('.g-card', el);
  const state = {};
  const score = (g) => {
    const res = Array(5).fill('miss'), left = {};
    for (let i = 0; i < 5; i++) if (g[i] === answer[i]) res[i] = 'hit'; else left[answer[i]] = (left[answer[i]] || 0) + 1;
    for (let i = 0; i < 5; i++) if (res[i] !== 'hit' && left[g[i]]) { res[i] = 'near'; left[g[i]]--; }
    return res;
  };
  const ST = { hit: 'right spot', near: 'in the word, wrong spot', miss: 'not in the word' };
  const tile = (l, st = '') => `<span class="wd-tile ${st}">${l ? letterCell(l) + `<b>${l}</b>${st ? `<span class="visually-hidden">, ${ST[st]}.</span>` : ''}` : ''}</span>`;
  function render() {
    let h = '';
    for (let r = 0; r < 6; r++) {
      const g = guesses[r], res = g ? score(g) : null;
      const w = g || (r === guesses.length ? cur : '');
      h += `<div class="wd-row ${r === guesses.length && !done ? 'cur' : ''}">${[0, 1, 2, 3, 4].map((i) => tile(w[i], res ? res[i] : '')).join('')}</div>`;
    }
    board.innerHTML = h; card.classList.toggle('done', done);
    $('#keys', el).innerHTML = brailleKeys({ state, actions: true });
  }
  const cf = $('#cf', el);
  function press(k) {
    if (done || !cf.hidden) return;
    if (k === 'enter') {
      if (cur.length < 5) { glow(card, false); return; }
      const res = score(cur);
      [...cur].forEach((l, i) => { const rank = { hit: 3, near: 2, miss: 1 }; if (!state[l] || rank[res[i]] > rank[state[l]]) state[l] = res[i]; });
      guesses.push(cur); cur = '';
      if (guesses[guesses.length - 1] === answer) { done = true; glow(card, true); msg.textContent = `Solved in ${guesses.length}.`; }
      else if (guesses.length === 6) { done = true; glow(card, false); msg.innerHTML = `The word was <b>${answer}</b>.`; }
      render(); return;
    }
    if (k === 'back') { cur = cur.slice(0, -1); render(); return; }
    if (/^[a-z]$/.test(k) && cur.length < 5) { cur += k; render(); }
  }
  $('#keys', el).onclick = (e) => { const b = e.target.closest('[data-k]'); if (b) press(b.dataset.k); };
  const off = keys((e) => { const k = e.key.toLowerCase(); if (!cf.hidden) { if (k === 'escape') cf.hidden = true; else if (k === 'enter') { cf.hidden = true; start(); } return; } if (k === 'enter') press('enter'); else if (k === 'backspace') press('back'); else if (/^[a-z]$/.test(k)) press(k); });
  const start = () => { answer = pick(WORDLE); guesses = []; cur = ''; done = false; Object.keys(state).forEach((k) => delete state[k]); msg.textContent = ''; render(); };
  // Ask first when a word is under way, so a stray tap doesn't throw it away.
  $('#new', el).onclick = () => { if (done || (!guesses.length && !cur)) start(); else cf.hidden = false; };
  $('#cfNo', el).onclick = () => { cf.hidden = true; };
  $('#cfYes', el).onclick = () => { cf.hidden = true; start(); };
  start();
  return off;
}

// ---------- Memory ----------
function memory(el, level) {
  const n = { easy: 6, medium: 8, hard: 15 }[level];
  const LOOK = 'defhijrw';
  const pickLetters = () => (level === 'easy' ? shuffle([...AJ]).slice(0, n) : level === 'hard'
    ? [...LOOK, ...shuffle([...AZ].filter((x) => !LOOK.includes(x))).slice(0, n - LOOK.length)] : shuffle([...AZ]).slice(0, n));
  el.innerHTML = `${statBar(`Pairs <b id="pairs">0</b>/${n}`, '', `<span class="g-score">Moves: <b id="moves">0</b></span><span class="g-sep">/</span><span class="g-best">Best: <b id="best">–</b></span>`)}<div class="mem-grid n${n}" id="grid"></div><p class="g-msg" id="msg"></p>`;
  const grid = $('#grid', el);
  let open = [], moves = 0, matched = 0, lock = false, timer = 0;
  function start() {
    const letters = pickLetters();
    const cards = shuffle(letters.flatMap((l) => [{ l, t: 'b' }, { l, t: 'p' }]));
    grid.innerHTML = cards.map((c, i) => `<button class="mem-card" data-i="${i}" data-l="${c.l}" data-say="${c.t === 'b' ? esc(cellsLabel(LETTERS[c.l])) : 'letter ' + c.l}" aria-label="Card ${i + 1}, face down"><span class="mem-back" aria-hidden="true"><span class="cell"><i></i><i></i><i></i><i></i><i></i><i></i></span></span><span class="mem-face" aria-hidden="true">${c.t === 'b' ? letterCell(c.l) : `<b>${c.l}</b>`}</span></button>`).join('');
    open = []; moves = 0; matched = 0; lock = false; clearTimeout(timer);
    $('#moves', el).textContent = 0; $('#pairs', el).textContent = 0; $('#msg', el).textContent = '';
    const b = store.get('best.mem.' + level, null); $('#best', el).textContent = b == null ? '–' : b;
  }
  const x0 = (c) => c.dataset.say;
  grid.onclick = (e) => {
    const c = e.target.closest('.mem-card');
    if (!c || c.classList.contains('up') || c.classList.contains('done')) return;
    // Tapping another card while a wrong pair is showing turns the pair back over straight away.
    if (lock) { clearTimeout(timer); open.forEach((x) => { x.classList.remove('up'); x.setAttribute('aria-label', `Card ${Number(x.dataset.i) + 1}, face down`); }); open = []; lock = false; }
    c.classList.add('up'); open.push(c);
    const label = (x, st) => x.setAttribute('aria-label', `Card ${Number(x.dataset.i) + 1}, ${st}`);
    label(c, x0(c)); announce(c.dataset.say);
    if (open.length < 2) return;
    moves++; $('#moves', el).textContent = moves;
    const [a, b] = open;
    if (a.dataset.l === b.dataset.l) {
      a.classList.add('done'); b.classList.add('done'); open = []; matched++; $('#pairs', el).textContent = matched;
      label(a, x0(a) + ', matched'); label(b, x0(b) + ', matched'); announce(`Pair ${matched} of ${n}`);
      if (matched === n) { haptic('done'); const bb = bestLow('mem.' + level, moves); $('#best', el).textContent = bb; $('#msg', el).textContent = `All ${n} pairs in ${moves} moves.`; }
    } else {
      lock = true;
      announce('No match');
      timer = setTimeout(() => { a.classList.remove('up'); b.classList.remove('up'); label(a, 'face down'); label(b, 'face down'); open = []; lock = false; }, 1800);
    }
  };
  start();
  return () => clearTimeout(timer);
}

// ---------- multiple-choice engine (Trivia, Riddles) ----------
// No print under the cells: the print answer appears once you've picked.
function quiz(el, level, { next, choices = 4, onAnswer = null }) {
  const grade = level === 'hard' ? 2 : 1;
  el.innerHTML = `<div class="g-qstats"><span>Question <b id="qn">1</b> / 10</span><span>Score: <b id="sc">0</b></span><div class="g-qslot" id="qslot"></div></div>
    <div class="card g-card quiz" id="card"></div><div class="q-next"><button class="btn primary" id="nextBtn" hidden>Next</button></div>`;
  const q$ = (sel) => $(sel, el);
  const card = $('#card', el);
  let n = 0, sc = 0, item, answered, ended = false;
  function show() {
    item = next(); answered = false; ended = false;
    const opts = shuffle([item.a, ...item.w.slice(0, choices - 1)]);
    card.classList.remove('glow-good', 'glow-bad');
    card.innerHTML = `<p class="quiz-q" tabindex="-1">${esc(item.q)}</p><div class="quiz-opts">${opts.map((o) => `<button class="quiz-opt" data-o="${esc(o)}">${line(o, { grade })}<span class="quiz-print">${esc(o)}</span></button>`).join('')}</div>`;
    q$('#qn').textContent = n + 1; $('#nextBtn', el).hidden = true;
    refocus(card, $('.quiz-q', card));
  }
  const pickOpt = (b) => {
    if (!b || answered) return;
    answered = true;
    const ok = b.dataset.o === item.a;
    if (onAnswer) onAnswer(item, ok);
    if (ok) sc++;
    q$('#sc').textContent = sc;
    glow(card, ok);
    card.classList.add('revealed');
    $$('.quiz-opt', card).forEach((x) => x.classList.add(x.dataset.o === item.a ? 'right' : x === b ? 'wrong' : 'dim'));
    $('#nextBtn', el).hidden = false;
    $('#nextBtn', el).textContent = n === 9 ? 'See score' : 'Next';
  };
  card.onclick = (e) => pickOpt(e.target.closest('.quiz-opt'));
  const advance = () => {
    n++;
    if (n < 10) { card.classList.remove('revealed'); show(); return; }
    ended = true;
    const b = best('quiz.' + (el.dataset.k || '') + level, sc);
    card.classList.remove('revealed', 'glow-good', 'glow-bad'); haptic('done');
    card.innerHTML = `<div class="g-end" tabindex="-1"><b>${sc} / 10</b><span>Best ${b}</span><button class="btn primary" id="again">Play again</button></div>`;
    $('#nextBtn', el).hidden = true;
    $('#again', el).onclick = () => { n = 0; sc = 0; q$('#sc').textContent = 0; show(); };
    refocus(card, $('.g-end', card));
  };
  $('#nextBtn', el).onclick = advance;
  const off = keys((e) => {
    if (ended) { if (e.key === 'Enter') { e.preventDefault(); $('#again', el)?.click(); } return; }
    if (!answered && /^[1-4]$/.test(e.key)) {
      const b = $$('.quiz-opt', card)[Number(e.key) - 1];
      if (b) { e.preventDefault(); pickOpt(b); }
    } else if (answered && (e.key === 'Enter' || e.key === 'ArrowRight')) {
      e.preventDefault(); advance();
    }
  });
  show();
  return off;
}
function trivia(el, level, ctx) {
  const topics = Object.keys(TRIVIA);
  let topic = store.get('topic', 'All');
  if (topic !== 'All' && !TRIVIA[topic]) topic = 'All';
  const seen = new Set();
  const all = () => (topic === 'All' ? topics.flatMap((t) => TRIVIA[t]) : TRIVIA[topic]);
  const next = () => {
    let list = all().filter((x) => !seen.has(x));
    if (!list.length) { seen.clear(); list = all(); }
    const l = pick(list); seen.add(l);
    const [q, a, ...w] = l.split('|');
    return { q, a, w };
  };
  let stop = null;
  const run = () => {
    if (stop) stop();
    el.dataset.k = 'trivia';
    stop = quiz(el, level, { next });
    ctx.dropdown($('#qslot', el), { label: 'Topic', options: ['All', ...topics].map((t) => ({ value: t, label: t === 'All' ? 'All topics' : t, hint: t === 'All' ? topics.reduce((n, k) => n + TRIVIA[k].length, 0) + ' questions' : TRIVIA[t].length + ' questions' })), value: topic, onChange: (v) => { topic = v; store.set('topic', v); seen.clear(); run(); } });
  };
  run();
  return () => { if (stop) stop(); };
}
function riddles(el, level, ctx) {
  const items = RIDDLES.map((r) => r.split('|'));
  const seen = new Set();
  const key = 'riddles.solved.' + level;
  const solved = new Set(store.get(key, []));
  el.dataset.k = 'riddles';
  const tally = () => { const s = $('#qslot', el); if (s) s.innerHTML = `<span class="g-solved">Solved <b>${solved.size}</b> of ${items.length}</span>`; };
  const stop = quiz(el, level, {
    onAnswer: (item, ok) => { if (ok && !solved.has(item.q)) { solved.add(item.q); store.set(key, [...solved]); tally(); } },
    next: () => {
      // Riddles not yet solved at this level come first.
      let list = items.filter((x) => !seen.has(x[0]) && !solved.has(x[0]));
      if (!list.length) list = items.filter((x) => !seen.has(x[0]));
      if (!list.length) { seen.clear(); list = items; }
      const [q, a] = pick(list); seen.add(q);
      const clash = new Set(RIDDLE_CLASH.filter((g) => g.includes(a)).flat());
      const w = shuffle(items.filter((x) => x[1] !== a && !clash.has(x[1])).map((x) => x[1])).slice(0, 3);
      return { q, a, w };
    },
  });
  tally();
  return stop;
}

// ---------- Braille Rain ----------
function rain(el, level) {
  const cfg = { easy: { pool: AJ, v: 26, every: 2200, words: 6 }, medium: { pool: AZ, v: 34, every: 1800, words: 4 }, hard: { pool: AZ, v: 44, every: 1400, words: 2 } }[level];
  const shortWords = WORDS.filter((w) => w.length <= 5);
  el.innerHTML = `${statBar('Level <b id="lv">1</b>', '<span class="lives" id="lives"></span>', scoreBest('rain.' + level) + ' <button type="button" class="btn small-btn g-pause" id="pauseBtn" hidden>Pause</button>')}
    <div class="rain-field card" id="field"><div class="g-overlay" id="ov"><button class="btn primary" id="go">Start</button><small>Type each letter before it lands.</small></div></div>
    <div id="kb"></div>`;
  const field = $('#field', el), pauseBtn = $('#pauseBtn', el);
  field.insertAdjacentHTML('beforeend', '<div class="rain-typed" id="typed" aria-live="polite"></div>');
  const inp = letterPad({ display: $('#typed', el), mount: $('#kb', el), onInput: () => check() });
  let items = [], raf = 0, last = 0, spawnT = 0, sc = 0, lives = 3, lv = 1, running = false, paused = false;
  const H = () => field.clientHeight;
  const setLives = () => { $('#lives', el).innerHTML = livesHTML(Math.max(0, lives)); };
  function setPaused(on) {
    if (!running) return;
    paused = on;
    pauseBtn.textContent = on ? 'Resume' : 'Pause';
    inp.disabled = on;
    const ov = $('#ov', el);
    if (on) {
      pauseClock('game');
      ov.hidden = false;
      ov.innerHTML = `<b class="g-big">Paused</b><button class="btn primary" id="resume">Resume</button>`;
      $('#resume', el).onclick = () => setPaused(false);
    } else {
      resumeClock('game');
      ov.hidden = true;
      last = activeNow();
    }
  }
  function spawn() {
    const word = lv >= cfg.words && Math.random() < 0.5;
    const text = word ? pick(shortWords) : pick([...cfg.pool]);
    const d = document.createElement('div');
    d.className = 'drop';
    d.innerHTML = line(text);
    say(cellsLabel(toCells(translate(text, 'en', 1)).map((c) => c.cell).join('')));
    field.appendChild(d);
    const pad = 10, maxX = Math.max(pad, field.clientWidth - d.offsetWidth - pad);
    d.style.left = Math.round(pad + Math.random() * Math.max(0, maxX - pad)) + 'px';
    items.push({ d, text, y: -50 });
  }
  function tick() {
    if (!running) return;
    const now = activeNow();
    if (paused || overlayOpen()) { last = now; raf = requestAnimationFrame(tick); return; }
    const dt = Math.min(60, Math.max(0, now - (last || now))) / 1000; last = now;
    spawnT -= dt * 1000;
    if (spawnT <= 0) { spawn(); spawnT = Math.max(650, cfg.every - lv * 120); }
    const v = cfg.v + lv * 7;
    for (const it of [...items]) {
      it.y += v * dt; it.d.style.transform = `translateY(${it.y}px)`;
      if (it.y > H() - 40) {
        it.d.remove(); items = items.filter((x) => x !== it); lives--; setLives(); glow(field, false);
        if (lives <= 0) return over();
      }
    }
    raf = requestAnimationFrame(tick);
  }
  function over() {
    running = false; paused = false; resumeClock('game'); inp.disabled = false; pauseBtn.hidden = true; cancelAnimationFrame(raf);
    items.forEach((i) => i.d.remove()); items = [];
    const b = best('rain.' + level, sc); $('#best', el).textContent = b;
    const ov = $('#ov', el); ov.hidden = false; haptic('done');
    ov.innerHTML = `<b class="g-big">${sc}</b><small>Best ${b}</small><button class="btn primary" id="go">Play again</button>`;
    $('#go', el).onclick = go;
  }
  function go() {
    sc = 0; lives = 3; lv = 1; paused = false; resumeClock('game'); last = activeNow(); spawnT = 300; setLives();
    $('#sc', el).textContent = 0; $('#lv', el).textContent = 1; $('#ov', el).hidden = true;
    pauseBtn.hidden = false; pauseBtn.textContent = 'Pause'; inp.disabled = false;
    running = true; inp.value = ''; raf = requestAnimationFrame(tick);
  }
  const check = () => {
    const v = inp.value.trim().toLowerCase(); if (!v || !running || paused) return;
    const hits = items.filter((i) => i.text === v).sort((a, b) => b.y - a.y);
    if (hits.length) {
      const it = hits[0]; it.d.classList.add('pop'); setTimeout(() => it.d.remove(), 180);
      items = items.filter((x) => x !== it); sc++; inp.value = '';
      $('#sc', el).textContent = sc;
      if (sc % 10 === 0) { lv++; $('#lv', el).textContent = lv; }
    } else if (!items.some((i) => i.text.startsWith(v))) { inp.value = ''; glow(field, false); }
  };
  pauseBtn.onclick = () => setPaused(!paused);
  $('#go', el).onclick = go; setLives();
  return () => { running = false; resumeClock('game'); cancelAnimationFrame(raf); inp.off(); };
}

// ---------- Time Attack ----------
function timeAttack(el, level) {
  const pool = level === 'easy' ? [...AJ] : level === 'medium' ? [...AZ] : [...AZ, ...'0123456789'];
  const cellsOf = (x) => (/\d/.test(x) ? IND.number + LETTERS['jabcdefghi'[Number(x)]] : LETTERS[x]);
  const incl = { easy: 'the letters a to j.', medium: 'all 26 letters.', hard: 'all 26 letters and the digits 0 to 9, each with the number sign.' }[level];
  el.innerHTML = `${statBar('<button type="button" class="btn small-btn g-pause" id="pauseBtn" hidden>Pause</button>', timerBar(60), scoreBest('time.' + level))}
    <div class="card g-card ta" id="card"><button class="btn g-corner" id="skip" hidden>Skip</button><div class="g-overlay" id="ov">${startScreen('Type what each braille cell says, as fast as you can. You have 60 seconds.', incl)}</div><div class="prompt-cells" id="cells"></div></div>
    <div id="kb"></div>`;
  const card = $('#card', el), pauseBtn = $('#pauseBtn', el);
  const inp = letterPad({ mount: $('#kb', el), digits: level === 'hard', only: level === 'easy' ? AJ : null, onInput: () => check() });
  let cur, sc = 0, end = 0, raf = 0, running = false, paused = false;
  const nextItem = () => { let x; do { x = pick(pool); } while (x === cur && pool.length > 1); cur = x; const cs = $('#cells', el); cs.innerHTML = [...cellsOf(x)].map((c) => cell(c)).join(''); cs.setAttribute('role', 'img'); cs.setAttribute('aria-label', cellsLabel(cellsOf(x))); say(cellsLabel(cellsOf(x))); };
  function setPaused(on) {
    if (!running) return;
    paused = on; pauseBtn.textContent = on ? 'Resume' : 'Pause'; inp.disabled = on;
    $('#cells', el).hidden = on; $('#skip', el).hidden = on;
    const ov = $('#ov', el);
    if (on) {
      pauseClock('game');
      ov.hidden = false;
      ov.innerHTML = `<b class="g-big">Paused</b><button class="btn primary" id="resume">Resume</button>`;
      $('#resume', el).onclick = () => setPaused(false);
    } else { resumeClock('game'); ov.hidden = true; }
  }
  function tick() {
    const left = Math.max(0, end - activeNow());
    setTimer(el, left / 60000, Math.ceil(left / 1000));
    if (!left) return over();
    raf = requestAnimationFrame(tick);
  }
  function over() {
    running = false; paused = false; resumeClock('game'); inp.disabled = false; pauseBtn.hidden = true;
    cancelAnimationFrame(raf); $('#cells', el).innerHTML = ''; $('#cells', el).hidden = false; $('#skip', el).hidden = true;
    const b = best('time.' + level, sc); $('#best', el).textContent = b;
    const ov = $('#ov', el); ov.hidden = false; haptic('done');
    ov.innerHTML = `<b class="g-big">${sc}</b><small>Best ${b}</small><button class="btn primary" id="go">Play again</button>`;
    $('#go', el).onclick = go;
  }
  function go() {
    sc = 0; paused = false; resumeClock('game'); inp.disabled = false;
    $('#sc', el).textContent = 0; $('#ov', el).hidden = true; $('#cells', el).hidden = false; $('#skip', el).hidden = false;
    pauseBtn.hidden = false; pauseBtn.textContent = 'Pause';
    running = true; end = activeNow() + 60000; inp.value = ''; nextItem(); raf = requestAnimationFrame(tick);
  }
  const check = () => {
    if (!running || paused) return;
    const v = inp.value.trim().toLowerCase(); if (!v) return;
    inp.value = '';
    if (v === cur) { sc++; $('#sc', el).textContent = sc; glow(card, true); nextItem(); } else glow(card, false);
  };
  pauseBtn.onclick = () => setPaused(!paused);
  $('#skip', el).onclick = () => { if (running && !paused) nextItem(); };
  $('#go', el).onclick = go;
  return () => { running = false; resumeClock('game'); cancelAnimationFrame(raf); inp.off(); };
}

// Eased horizontal scroll over a set time (the browser's smooth scroll is too quick to follow).
function glide(box, to, ms) {
  to = Math.max(0, Math.min(to, box.scrollWidth - box.clientWidth));
  cancelAnimationFrame(box._glide);
  if (!ms || reducedMotion()) { box.scrollLeft = to; return; }
  const from = box.scrollLeft, d = to - from, t0 = performance.now();
  const f = (t) => {
    const p = Math.min(1, (t - t0) / ms), e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    box.scrollLeft = from + d * e;
    if (p < 1) box._glide = requestAnimationFrame(f);
  };
  box._glide = requestAnimationFrame(f);
}

// ---------- Secret Agent ----------
// Cases in rising difficulty, picked from a dropdown in the header. Progress is kept per case; no going back.
function agent(el, level, ctx) {
  // Carry over progress from the old single case.
  const old = store.get('agent', null);
  if (old != null && store.get('agent.p.' + (CASES.length - 1), null) == null) store.set('agent.p.' + (CASES.length - 1), Math.max(0, old - 1));
  let ci = Math.min(store.get('agent.case', 0), CASES.length - 1), pad = null;
  const prog = (i) => store.get('agent.p.' + i, 0);
  const pickCase = () => ctx.dropdown(ctx.slot, {
    label: 'Case',
    options: CASES.map((c, i) => ({ value: String(i), label: `${i + 1}. ${c.name}`, hint: `${c.level} · ${prog(i) >= c.missions.length ? 'Solved' : `${prog(i)}/${c.missions.length}`}` })),
    value: String(ci), onChange: (v) => { ci = Number(v); store.set('agent.case', ci); render(); },
  });
  function render() {
    pickCase();
    const cs = CASES[ci], N = cs.missions.length, mi = prog(ci);
    if (mi >= N) {
      if (pad) { pad.off(); pad = null; }
      el.innerHTML = `<div class="card g-card ag ag-done"><div class="ag-prog"><span>Case solved</span><span class="bar"><i style="width:100%"></i></span></div>
        <b class="ag-title">${esc(cs.name)}</b><p class="ag-brief">${esc(cs.missions[N - 1].after)}</p>
        <div class="row"><button class="btn" id="again">Play this case again</button>${ci + 1 < CASES.length ? '<button class="btn primary" id="nextCase">Next case</button>' : ''}</div></div>`;
      $('#again', el).onclick = () => { store.set('agent.p.' + ci, 0); render(); };
      if ($('#nextCase', el)) $('#nextCase', el).onclick = () => { ci++; store.set('agent.case', ci); render(); };
      return;
    }
    const m = cs.missions[mi];
    const words = m.msg.split(' ');
    let wi = 0, hinting = false;
    el.innerHTML = `<div class="ag-prog"><span>Mission ${mi + 1} of ${N}${m.grade === 2 ? ' · Grade 2' : ''}</span><span class="bar"><i style="width:${(mi / N) * 100}%"></i></span></div>
      <div class="card g-card ag">
        <div class="ag-top"><b class="ag-title">${esc(m.title)}</b><button class="btn ghost small-btn" id="hint">Hint</button></div>
        <p class="ag-brief">${esc(m.brief)}</p>
        <div class="ag-msg" id="msg" tabindex="0" role="group" aria-label="Message">${words.map((w, i) => `<span class="ag-w" data-i="${i}">${line(w, { grade: m.grade, slots: true })}</span>`).join('')}</div>
        <p class="ag-after" id="after" hidden></p>
      </div>
      <div id="kb"></div>
      <div class="g-actions"><button class="btn primary" id="nextM" hidden>${mi + 1 < N ? 'Next mission' : 'Close the case'}</button></div>`;
    const card = $('.ag', el);
    if (pad) pad.off();
    const tgt = () => norm(words[wi]);
    const wcells = words.map((w) => toCells(translate(w, 'en', m.grade)).filter((c) => c.kind !== 'space' && c.kind !== 'newline'));
    const lblsOf = (i) => $$(`.ag-w[data-i="${i}"] .lbl`, el);
    // What you type appears under the cells of the highlighted word; letters that can't be right turn red.
    const showTyped = () => { if (wi < words.length) paintTyped(lblsOf(wi), wcells[wi], inp.value); };
    const check = () => { if (wi < words.length && norm(inp.value) === tgt()) solveWord(); else showTyped(); };
    const inp = pad = letterPad({ mount: $('#kb', el), digits: /\d/.test(m.msg),
      onInput: () => { if (!hinting) check(); },
      onEnter: () => { if (inp.value.trim() && wi < words.length) glow(card, false); } });
    const mark = () => {
      $$('.ag-w', el).forEach((w, i) => { w.classList.toggle('cur', i === wi); w.classList.toggle('done', i < wi); });
      // The message is one scrolling line, so keep the current word centred in it.
      const msg = $('#msg', el), cur = $('.ag-w.cur', el);
      if (msg && cur) glide(msg, cur.offsetLeft - (msg.clientWidth - cur.offsetWidth) / 2, first ? 0 : 1000);
      first = false;
    };
    let first = true;
    const solveWord = () => {
      paintTyped(lblsOf(wi), wcells[wi], '', true);
      wi++; inp.value = ''; mark();
      if (wi === words.length) {
        glow(card, true); inp.disabled = true; $('#hint', el).disabled = true; $('#kb', el).hidden = true;
        $('#after', el).hidden = false; $('#after', el).textContent = m.after;
        store.set('agent.p.' + ci, mi + 1); pickCase();
        $('.ag-prog .bar i', el).style.width = ((mi + 1) / N) * 100 + '%'; $('.ag-prog span', el).textContent = `Mission ${mi + 1} of ${N} · solved`;
        $('#nextM', el).hidden = false;
      }
    };
    // Hint types for you: wrong letters are deleted one at a time, then the next right letter goes in.
    $('#hint', el).onclick = () => {
      if (wi >= words.length || hinting) return;
      hinting = true;
      const w0 = wi, t = tgt();
      const step = () => {
        if (wi !== w0 || !el.isConnected) { hinting = false; return; }
        const v = inp.value;
        let k = 0; while (k < v.length && v[k] === t[k]) k++;
        if (k < v.length) { inp.value = v.slice(0, -1); showTyped(); setTimeout(step, 140); return; }
        inp.value = v + t[v.length];
        hinting = false; check();
      };
      step();
    };
    $('#nextM', el).onclick = render;
    mark();
  }
  render();
  return () => { if (pad) pad.off(); };
}

// ---------- Anagrams ----------
// Drag the cells into the right order. When they spell the word, the letters appear.
function anagrams(el, level) {
  const list = ANAGRAM_WORDS[level];
  el.innerHTML = `${statBar('Solved <b id="sc">0</b>', '', 'Streak <b id="st">0</b>')}
    <div class="card g-card an" id="card"><div class="an-cells" id="cells"></div><p class="g-msg an-tip" id="msg">Drag the cells into the right order.</p></div>
    <div class="g-actions"><button class="btn ghost" id="hint">Hint</button><button class="btn ghost" id="skip">Skip</button></div>`;
  const card = $('#card', el), box = $('#cells', el);
  let word, sc = 0, st = 0, used = false, solved = false, timer = 0, drag = null;
  const order = () => $$('.an-t', box).map((t) => t.dataset.l).join('');
  function next() {
    word = pick(list);
    let mixed;
    do { mixed = shuffle([...word]); } while (mixed.join('') === word && word.length > 1);
    used = false; solved = false;
    card.classList.remove('glow-good', 'glow-bad', 'solved');
    box.innerHTML = mixed.map((l) => `<div class="an-t" data-l="${l}" tabindex="0" role="button" aria-roledescription="movable cell" aria-label="${esc(cellsLabel(LETTERS[l]))}">${letterCell(l)}<span class="lbl"></span></div>`).join('');
    $('#msg', el).textContent = 'Drag the cells into the right order.';
  }
  function check() {
    if (order() !== word) return;
    solved = true;
    $$('.an-t', box).forEach((t) => { $('.lbl', t).textContent = t.dataset.l; t.setAttribute('aria-label', t.dataset.l); });
    card.classList.add('solved'); glow(card, true, `The word is ${word}`);
    sc++; st = used ? 0 : st + 1; $('#sc', el).textContent = sc; $('#st', el).textContent = st;
    $('#msg', el).textContent = 'Solved!';
    timer = setTimeout(next, 1500);
  }
  box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Cells. Use the left and right arrow keys to move the selected cell.');
  box.addEventListener('keydown', (e) => {
    const t = e.target.closest('.an-t'); if (!t || solved || !/^Arrow(Left|Right)$/.test(e.key)) return;
    e.preventDefault();
    if (e.key === 'ArrowLeft' && t.previousElementSibling) box.insertBefore(t, t.previousElementSibling);
    else if (e.key === 'ArrowRight' && t.nextElementSibling) box.insertBefore(t.nextElementSibling, t);
    else return;
    t.focus();
    const tiles = $$('.an-t', box); announce(`Position ${tiles.indexOf(t) + 1} of ${tiles.length}`);
    check();
  });
  box.addEventListener('pointerdown', (e) => {
    const t = e.target.closest('.an-t'); if (!t || solved) return;
    e.preventDefault();
    const r = t.getBoundingClientRect();
    drag = { t, dx: e.clientX - r.left, dy: e.clientY - r.top };
    t.setPointerCapture(e.pointerId); t.classList.add('drag');
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const { t } = drag;
    // Move the dragged cell in the order when the pointer passes the middle of a neighbour.
    let bestEl = null, bestD = Infinity;
    for (const o of $$('.an-t', box)) {
      if (o === t) continue;
      const r = o.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const d = Math.hypot(e.clientX - cx, (e.clientY - cy) * 2);
      if (d < bestD) { bestD = d; bestEl = { o, cx }; }
    }
    if (bestEl && bestD < 60) {
      const after = e.clientX > bestEl.cx;
      const ref = after ? bestEl.o.nextSibling : bestEl.o;
      if (ref !== t && ref !== t.nextSibling) box.insertBefore(t, ref);
      else if (!after && bestEl.o.nextSibling === t) box.insertBefore(t, bestEl.o);
    }
    t.style.transform = '';
    const r = t.getBoundingClientRect();
    t.style.transform = `translate(${e.clientX - drag.dx - r.left}px, ${e.clientY - drag.dy - r.top}px)`;
  });
  const drop = () => { if (!drag) return; drag.t.style.transform = ''; drag.t.classList.remove('drag'); drag = null; check(); };
  box.addEventListener('pointerup', drop); box.addEventListener('pointercancel', drop);
  // Hint: put the first misplaced letter into its place.
  $('#hint', el).onclick = () => {
    if (solved) return;
    used = true;
    const tiles = $$('.an-t', box), i = tiles.findIndex((t, k) => t.dataset.l !== word[k]);
    if (i < 0) return;
    const j = tiles.findIndex((t, k) => k > i && t.dataset.l === word[i]);
    box.insertBefore(tiles[j], tiles[i]);
    check();
  };
  $('#skip', el).onclick = () => {
    if (solved) return;
    st = 0; $('#st', el).textContent = 0; solved = true;
    box.innerHTML = [...word].map((l) => `<div class="an-t" data-l="${l}">${letterCell(l)}<span class="lbl">${l}</span></div>`).join('');
    card.classList.add('solved'); timer = setTimeout(next, 1500);
  };
  next();
  return () => clearTimeout(timer);
}

// ---------- Snowman ----------
// Each wrong guess adds a piece; six and the snowman is finished. Pale outlines show what's still to come.
const SNOW_PARTS = `<circle cx="60" cy="88" r="22"/><circle cx="60" cy="52" r="15"/><circle cx="60" cy="27" r="10"/>
  <path d="M46 49 28 38m4 2-6-6m6 6-8 0"/><path d="M74 49l18-11m-4 2 6-6m-6 6 8 0"/><path d="M48 18h24M52 18V6h16v12"/>`;
function snowman(el) {
  const maxMiss = 6;
  el.innerHTML = `<div class="card g-card hm" id="card"><button class="btn g-corner" id="new"><svg class="ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 12a8.5 8.5 0 1 0 2.7-6.2"/><path d="M3 4v5h5"/></svg> New word</button><svg class="hm-art sm-art" viewBox="0 0 120 120" id="art" aria-hidden="true">
      <path class="base" d="M14 112h92"/><g class="ghost">${SNOW_PARTS}</g><g class="parts">${SNOW_PARTS}</g></svg>
    <div class="hm-side"><small id="clue"></small><div class="hm-word" id="word"></div><p class="g-msg" id="msg"></p></div></div>
    <div class="wd-keys hm-kb" id="keys"></div>`;
  $$('#art .parts > *', el).forEach((p) => p.classList.add('p'));
  const card = $('#card', el);
  let word, clue, guessed, miss, done;
  function render() {
    $('#clue', el).textContent = clue;
    $('#word', el).innerHTML = [...word].map((l) => `<span class="hm-slot">${guessed.has(l) || done ? letterCell(l) : '<span class="cell blank" aria-hidden="true">' + '<i></i>'.repeat(6) + '</span><span class="visually-hidden">blank</span>'}${guessed.has(l) || done ? `<b>${l}</b>` : ''}</span>`).join(''); card.classList.toggle('done', done);
    const state = {}; guessed.forEach((k) => { state[k] = word.includes(k) ? 'hit' : 'miss'; });
    $('#keys', el).innerHTML = brailleKeys({ state, disabled: (k) => guessed.has(k) || done });
    $$('#art .parts .p', el).forEach((p, i) => p.classList.toggle('on', i < miss));
  }
  function guess(k) {
    if (done || guessed.has(k)) return;
    guessed.add(k);
    if (!word.includes(k)) { miss++; glow(card, false); }
    if ([...word].every((l) => guessed.has(l))) { done = true; glow(card, true); $('#msg', el).textContent = 'Solved!'; }
    else if (miss >= maxMiss) { done = true; $('#msg', el).innerHTML = `The snowman is finished. The word was <b>${word}</b>.`; }
    render();
  }
  $('#keys', el).onclick = (e) => { const b = e.target.closest('[data-k]'); if (b) guess(b.dataset.k); };
  const off = keys((e) => { if (/^[a-z]$/i.test(e.key)) guess(e.key.toLowerCase()); });
  const seen = new Set(store.get('snow.seen', []));
  function start() {
    let pool = SNOWMAN_WORDS.filter(([w]) => !seen.has(w));
    if (!pool.length) { seen.clear(); pool = SNOWMAN_WORDS; }
    [word, clue] = pick(pool); seen.add(word); store.set('snow.seen', [...seen].slice(-800));
    guessed = new Set(); miss = 0; done = false; $('#msg', el).textContent = ''; render();
  }
  $('#new', el).onclick = start;
  start();
  return off;
}

// ---------- Mirror Match ----------
function mirror(el, level) {
  const cfg = {
    easy: { groups: [['d', 'f'], ['e', 'i'], ['h', 'j'], ['r', 'w']], incl: 'the mirror pairs d and f, e and i, h and j, r and w.' },
    medium: { groups: [['d', 'f', 'h', 'j'], ['e', 'i', 'r', 'w'], ['s', 't', 'n', 'z']], incl: 'd, f, h, j; e, i, r, w; s, t, n, z.' },
    hard: { groups: null, incl: 'all of Medium plus k, o, u, m, x, y and the Grade 2 signs ch, sh, th, wh, ed, er, ou and ow.' },
  }[level];
  // Hard: look-alike letters and the Grade 2 groupsigns that are mirror or shifted versions of them.
  const SIGN = { ch: '16', sh: '146', th: '1456', wh: '156', ed: '1246', er: '12456', ou: '1256', ow: '246' };
  const HARD = [...'defhijrwstnzkoumxy', ...Object.keys(SIGN)];
  const cellFor = (x) => (SIGN[x] ? fromDotsLocal(SIGN[x]) : LETTERS[x]);
  const near = (a, b) => { const A = new Set(toDots(cellFor(a))), B = toDots(cellFor(b)); const same = B.filter((d) => A.has(d)).length; return same - Math.abs(A.size - B.length); };
  el.innerHTML = `${statBar('<button type="button" class="btn small-btn g-pause" id="pauseBtn" hidden>Pause</button>', timerBar(30), scoreBest('mirror.' + level))}
    <div class="card g-card mm" id="card"><div class="g-overlay" id="ov">${startScreen('Pick the letter each cell shows. Take your time on each one; you have 30 seconds in all.', cfg.incl)}</div><div class="prompt-cells" id="cells" tabindex="-1"></div><div class="choices" id="opts"></div></div>`;
  const card = $('#card', el), pauseBtn = $('#pauseBtn', el);
  let target, sc = 0, end = 0, raf = 0, running = false, paused = false;
  function setPaused(on) {
    if (!running) return;
    paused = on; pauseBtn.textContent = on ? 'Resume' : 'Pause';
    $('#cells', el).hidden = on; $('#opts', el).hidden = on;
    const ov = $('#ov', el);
    if (on) {
      pauseClock('game');
      ov.hidden = false;
      ov.innerHTML = `<b class="g-big">Paused</b><button class="btn primary" id="resume">Resume</button>`;
      $('#resume', el).onclick = () => setPaused(false);
    } else { resumeClock('game'); ov.hidden = true; }
  }
  function next() {
    let opts;
    if (cfg.groups) opts = pick(cfg.groups);
    else { const t = pick(HARD); opts = [t, ...HARD.filter((x) => x !== t).sort((a, b) => near(t, b) - near(t, a) + (Math.random() - 0.5)).slice(0, 3)]; }
    target = pick(opts);
    $('#cells', el).innerHTML = cell(cellFor(target)); $('#cells', el).setAttribute('role', 'img'); $('#cells', el).setAttribute('aria-label', cellsLabel(cellFor(target))); say(cellsLabel(cellFor(target)));
    $('#opts', el).innerHTML = shuffle(opts).map((o) => `<button class="choice" data-o="${o}">${o}</button>`).join('');
    refocus(card, $('#cells', el));
  }
  function answer(ok) {
    if (ok) sc++;
    $('#sc', el).textContent = sc; glow(card, ok); next();
  }
  function tick() {
    if (!running) return;
    const left = Math.max(0, end - activeNow());
    setTimer(el, left / 30000, Math.ceil(left / 1000));
    if (!left) return over();
    raf = requestAnimationFrame(tick);
  }
  function over() {
    running = false; paused = false; resumeClock('game'); pauseBtn.hidden = true;
    cancelAnimationFrame(raf); $('#cells', el).innerHTML = ''; $('#opts', el).innerHTML = ''; $('#cells', el).hidden = false; $('#opts', el).hidden = false;
    const b = best('mirror.' + level, sc); $('#best', el).textContent = b;
    const ov = $('#ov', el); ov.hidden = false; haptic('done');
    ov.innerHTML = `<b class="g-big">${sc}</b><small>Best ${b}</small><button class="btn primary" id="go">Play again</button>`;
    $('#go', el).onclick = go;
  }
  function go() {
    sc = 0; paused = false; resumeClock('game');
    $('#sc', el).textContent = 0; $('#ov', el).hidden = true; $('#cells', el).hidden = false; $('#opts', el).hidden = false;
    pauseBtn.hidden = false; pauseBtn.textContent = 'Pause';
    running = true; end = activeNow() + 30000; next(); raf = requestAnimationFrame(tick);
  }
  pauseBtn.onclick = () => setPaused(!paused);
  $('#opts', el).onclick = (e) => { const b = e.target.closest('[data-o]'); if (b && running && !paused) answer(b.dataset.o === target); };
  const off = keys((e) => {
    if (!running || paused) return;
    if (/^[1-4]$/.test(e.key)) {
      const b = $$('[data-o]', el)[Number(e.key) - 1];
      if (b) { e.preventDefault(); answer(b.dataset.o === target); }
      return;
    }
    const k = e.key.toLowerCase(); if (/^[a-z]$/.test(k) && $(`[data-o="${k}"]`, el)) answer(k === target);
  });
  $('#go', el).onclick = go;
  return () => { running = false; resumeClock('game'); cancelAnimationFrame(raf); off(); };
}

// ---------- Maze ----------
const MAZE_WORDS = {
  easy: ['cat', 'dog', 'sun', 'map', 'pen', 'cup', 'hat', 'bed', 'fox', 'owl', 'jam', 'box', 'ant', 'bus', 'web', 'zip'],
  medium: ['lake', 'frog', 'milk', 'rain', 'snow', 'bird', 'fish', 'cake', 'kite', 'star', 'ship', 'lamp', 'wolf', 'maple', 'cloud', 'grape', 'horse', 'lemon', 'tiger'],
};
// Hard: longer common words in Grade 2, so the path is made of contractions as well as letters.
const MAZE_HARD = () => COMMON_WORDS.filter((w) => w.length >= 7 && w.length <= 10).filter((w) => toCells(translate(w, 'en', 2)).length < w.length);
const FILLER_CELLS = () => [...Object.values(LETTERS), ...['16', '146', '1456', '156', '1246', '12456', '1256', '246', '1236', '12346', '123456', '12356', '2346', '23456', '34', '346', '26', '35', '356'].map(fromDotsLocal)];
function maze(el, level) {
  const N = { easy: 4, medium: 5, hard: 6 }[level];
  const hardList = level === 'hard' ? MAZE_HARD() : null;
  el.innerHTML = `${statBar('Solved <b id="sc">' + store.get('maze.' + level, 0) + '</b>', '<span class="lives" id="lives"></span>', '<button class="btn small-btn mz-new" id="new"><i class="fill"></i><span>New maze</span></button>')}
    <div class="card g-card mz-card" id="card"><div class="mz-target">Spell: <b id="target"></b></div><div class="mz-grid" id="grid" style="--n:${N}"></div></div>
`;
  const grid = $('#grid', el), card = $('#card', el);
  let word, target, chunks, cells, route, pos, step, lives, done, won;
  function makePath(tCells) {
    const len = tCells.length;
    for (let tries = 0; tries < 300; tries++) {
      const path = [[0, 0]], seen = new Set(['0,0']);
      while (path.length < len + 1) {
        const k = path.length - 1; // index into tCells for the square we are placing
        const [r, c] = path[k];
        const nb = shuffle([[r + 1, c], [r - 1, c], [r, c + 1], [r, c - 1]]).filter(([a, b]) => {
          if (a < 0 || b < 0 || a >= N || b >= N || seen.has(a + ',' + b)) return false;
          // Never place a repeated cell adjacent to an earlier square whose next step wants the same cell (avoids dead-end ambiguity).
          for (let p = 0; p < k; p++) {
            const [pr, pc] = path[p];
            if (Math.abs(pr - a) + Math.abs(pc - b) === 1 && tCells[p] === tCells[k]) return false;
          }
          return true;
        });
        if (!nb.length) break;
        path.push(nb[0]); seen.add(nb[0].join(','));
      }
      if (path.length === len + 1) return path;
    }
    return null;
  }
  let auto = 0;
  function start() {
    clearTimeout(auto); const nb = $('#new', el); if (nb) nb.classList.remove('filling');
    let path;
    do {
      word = level === 'hard' ? pick(hardList) : pick(MAZE_WORDS[level].filter((w) => new Set(w).size === w.length));
      const tc = toCells(translate(word, 'en', level === 'hard' ? 2 : 1));
      target = tc.map((c) => c.cell);
      // Print pieces of the word and the last cell each one needs (contractions can take two cells).
      chunks = [];
      tc.forEach((c, i) => { if (c.idx === 0 || !chunks.length) chunks.push({ t: c.print || '', end: i }); else chunks[chunks.length - 1].end = i; });
      path = target.length <= N * N - 1 ? makePath(target) : null;
    } while (!path);
    route = path;
    const filler = (level === 'hard' ? FILLER_CELLS() : Object.values(LETTERS)).filter((c) => !target.includes(c));
    cells = Array.from({ length: N }, () => Array.from({ length: N }, () => pick(filler)));
    path.slice(1).forEach(([r, c], i) => { cells[r][c] = target[i]; });
    cells[0][0] = null;
    pos = [0, 0]; step = 0; lives = 3; done = false; won = false;
    Object.keys(grid.dataset).forEach((k) => delete grid.dataset[k]);
    render();
  }
  function render() {
    $('#lives', el).innerHTML = livesHTML(lives);
    const t = $('#target', el); t.classList.toggle('won', won);
    t.innerHTML = chunks.map((c) => `<span class="${step > c.end ? 'got' : ''}">${esc(c.t)}</span>`).join('');
    grid.innerHTML = cells.map((row, r) => row.map((c, k) => {
      const here = pos[0] === r && pos[1] === k;
      const st = grid.dataset['s' + r + '_' + k] || '';
      const where = `Row ${r + 1}, column ${k + 1}`, what = c ? cellsLabel(c) : 'start';
      return `<button class="mz-cell ${st} ${here ? 'here' : ''}" data-r="${r}" data-c="${k}" aria-label="${where}: ${what}${here ? ', you are here' : st === 'walked' ? ', on your path' : st === 'trap' ? ', trap' : ''}">${c ? cell(c) : '<span class="mz-flag" aria-hidden="true">⚑</span>'}</button>`;
    }).join('')).join('');
  }
  grid.onclick = (e) => {
    const b = e.target.closest('.mz-cell'); if (!b || done) return;
    const r = Number(b.dataset.r), c = Number(b.dataset.c);
    if (Math.abs(r - pos[0]) + Math.abs(c - pos[1]) !== 1) return;
    if (cells[r][c] === target[step] && grid.dataset['s' + r + '_' + c] !== 'walked') {
      grid.dataset['s' + r + '_' + c] = 'walked'; pos = [r, c]; step++;
      if (step === target.length) {
        done = true; won = true; glow(card, true); const n = store.get('maze.' + level, 0) + 1; store.set('maze.' + level, n); checkMilestones(); $('#sc', el).textContent = n;
        // The New maze button fills up over three seconds, then a new maze starts.
        const nb = $('#new', el); nb.classList.remove('filling'); void nb.offsetWidth; nb.classList.add('filling');
        clearTimeout(auto); auto = setTimeout(start, 3000);
      }
    } else if (grid.dataset['s' + r + '_' + c] !== 'walked') {
      grid.dataset['s' + r + '_' + c] = 'trap'; lives--; glow(card, false);
      if (lives <= 0) { done = true; reveal(); }
    }
    render();
  };
  // Out of lives: reveal the true generated route.
  function reveal() {
    for (let i = 1; i < route.length; i++) {
      const [r, c] = route[i];
      grid.dataset['s' + r + '_' + c] = 'walked';
    }
  }
  $('#new', el).onclick = start;
  start();
  return () => clearTimeout(auto);
}

export const GAME_GROUPS = [
  ['Word Games', ['wordle', 'snowman', 'anagrams', 'agent']],
  ['Quick Fire', ['rain', 'time', 'mirror']],
  ['Puzzles and Quizzes', ['memory', 'maze', 'signhunt', 'chunt', 'proof', 'trivia', 'riddles']],
];
export const GAMES = {
  wordle: { name: 'Braidle', icon: 'grid', desc: 'Guess the five-letter word in six tries, in braille', levels: [['easy', 'With letters'], ['hard', 'Braille only']], display: true, run: wordle,
    help: ['Guess the hidden five-letter word in six tries. Type on the braille keyboard or your own keyboard.', 'After each guess, green means the right letter in the right spot, yellow means it’s in the word somewhere else, and grey means it’s not in the word.', '“With letters” shows print under each cell. “Braille only” makes you read every cell.'] },
  snowman: { name: 'Snowman', icon: 'snowman', desc: 'Guess the word from a braille keyboard before the snowman is built', levels: [['easy', 'With letters'], ['hard', 'Braille only']], display: true, run: snowman,
    help: ['Guess the word one letter at a time. Each correct letter appears as a braille cell. The clue tells you the category.', 'Each wrong guess adds a piece to the snowman. The pale outline shows what’s left; six wrong guesses and it’s finished.', 'Over 1,000 words in 16 categories.', '“Braille only” hides the print letters on the keyboard.'] },
  anagrams: { name: 'Anagrams', icon: 'shuffle', desc: 'Drag scrambled braille cells into the right order', levels: LV3, run: anagrams,
    help: ['The letters of a word appear as braille cells, but in the wrong order.', 'Drag the cells to reorder them. When they spell the word, the letters appear.', 'Hint moves the next letter into place.'] },
  agent: { name: 'Secret Agent', icon: 'key', desc: 'Decode intercepted braille messages to crack ten cases', run: agent,
    help: ['Each mission has a message written in braille. Decode it one word at a time: the highlighted word is the one to type.', 'Pick a case from the menu at the top. Easy cases are lowercase Grade 1, Medium adds capitals, numbers and punctuation, Hard is Grade 2.', 'Your place in each case is saved. Once a case is solved you can play it again.', 'Hint reveals the next letter of the current word.'] },
  rain: { name: 'Braille Rain', icon: 'rain', desc: 'Type falling letters before they land; later, whole words', levels: LV3, run: rain,
    help: ['Braille cells fall from the top. Type the matching letter before each one reaches the bottom.', 'Every ten catches the level goes up and things fall faster. From a later level, whole words start to fall too.', 'Three misses and the game ends.'] },
  time: { name: 'Time Attack', icon: 'timer', desc: 'Sixty seconds: read as many letters as you can', levels: LV3, run: timeAttack,
    help: ['You have 60 seconds. A braille cell appears: type its letter, and the next one appears right away.', 'Easy uses a–j, Medium all letters, Hard adds numbers (type the digit).', 'Your best score is saved for each level.'] },
  mirror: { name: 'Mirror Match', icon: 'mirror', desc: 'Tell look-alike letters like d, f, h and j apart, fast', levels: LV3, run: mirror,
    help: ['Some letters are mirror images of each other, like d and f, or e and i. Pick the right one.', 'Easy gives you two choices, Medium four, and Hard mixes many more look-alikes, including Grade 2 signs.', 'Each round lasts 30 seconds; there is no limit on a single answer.'] },
  memory: { name: 'Memory', icon: 'cards', desc: 'Flip cards to pair each braille cell with its letter', levels: LV3, run: memory,
    help: ['Flip two cards at a time. Match each braille cell with its print letter.', 'Easy uses 6 pairs from a–j, Medium 8 pairs, Hard 15 pairs with lots of look-alikes.', 'Try to finish in as few moves as you can.'] },
  maze: { name: 'Braille Maze', icon: 'maze', desc: 'Step only on the cells that spell the word, in order', levels: LV3, run: maze,
    help: ['Start at the flag. Step up, down, left or right onto the next letter of the word.', 'Cells that don’t spell the word are traps. Three traps and the route is revealed.', 'Bigger grids and longer words on harder levels. Hard uses Grade 2, so some steps are contractions.'] },
  chunt: { name: 'Contraction Hunt', icon: 'hunt', desc: 'Spot the Grade 2 signs hiding inside braille words', levels: LV3, run: chunt,
    help: ['A word appears in Grade 2 braille. Tap every cell that is part of a contraction; a sign that takes two cells is found with either of its cells.', 'Letters are traps: three wrong taps and the round ends.', 'Easy shows the word in print and has one sign to find. Medium hides the print. Hard has two or more signs in every word.', 'When a word is done, the print appears under each cell.'] },
  proof: { name: 'Proofreader', icon: 'proof', desc: 'Find the one word in a sentence that is brailled wrong', levels: LV3, run: proof,
    help: ['A sentence appears in braille. One word in it is brailled wrong: tap that word.', 'Easy is Grade 1 with the sentence in print above; the wrong word has one letter swapped for a look-alike. Medium is Grade 2, also with print: the wrong word breaks a contraction rule, using a sign where it isn’t allowed or leaving one out. Hard is Grade 2 with no print.', 'Once you find it, the word is brailled correctly and the reason appears. Three wrong taps and the game ends.'] },
  signhunt: { name: 'Sign Hunt', icon: 'sign', desc: 'Find the right line on a building directory, in braille only', levels: LV3, run: signhunt,
    help: ['A directory sign lists several places, in braille only. Tap the line that says the place you are looking for.', 'Easy has three lines in Grade 1. Medium has four in Grade 2, the way Canadian signs are made. Hard has five, with look-alike lines and room numbers.', 'Three wrong taps and the round ends. Your best score is saved for each level.'] },
  trivia: { name: 'Trivia', icon: 'help', desc: '1,000 questions on ten topics, with answers in braille', levels: GRADES, run: trivia,
    help: ['Read the question, then pick the answer. The answers are written in braille, and the print appears once you answer.', 'Grade 1 spells every answer letter by letter; Grade 2 uses contractions.', 'Rounds are ten questions. Choose a topic or play them all.'] },
  riddles: { name: 'Riddles', icon: 'bulb', desc: 'Over 100 riddles; pick the answer written in braille', levels: GRADES, run: riddles,
    help: ['Read the riddle, then pick the answer. The answers are written in braille, and the print appears once you answer.', 'Grade 1 spells every answer letter by letter; Grade 2 uses contractions.'] },
};
export { gameStore };
