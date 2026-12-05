// Translate > Braille to text > Camera: read embossed braille one line at a time with the phone's camera.
// Frames are read straight from the video into a small canvas in memory and dropped; no photo is ever saved.
import { LineTracker, mendWord, readLine } from './camread.js';
import { readBraille } from './readbraille.js';
import { $, $$, esc, icon, setOverlayInert, store } from './core.js';

const WORK = 22; // pixels between dots that the reader works at
const LIVE = { work: WORK, warps: [0, -0.08, 0.08] };
const BLANK = '⠀';
// Time between frames (ms): normal, and slow to spare the battery.
const PACE = { normal: 90, slow: 400 };
// Short, steady words; the band's corners say the rest (white: looking, amber: hard to read, blue: reading).
const HINTS = {
  look: 'Point at a line of braille',
  light: 'Light from the side',
  closer: 'Closer',
  farther: 'Further away',
  level: 'Level the phone',
  line: 'One line in the band',
};

let active = null; // the open camera view's close function

// One word's reading: { text, known, toks } (known false when part of it reads as nothing).
function wordOf(cells, code) {
  // A stray dot 4 before a letter reads as an accented letter (⠈⠥ "ü"); prefer any reading without one.
  const all = readBraille(cells, 12, { code }), r = all.find((x) => !x.toks?.some((t) => /accented/.test(t.kind))) || all[0];
  const known = !!r && !r.toks?.some((t) => t.kind === 'unknown') && !/\?/.test(r.text.replace(/[“”"'’]/g, ''));
  return { text: r ? r.text : '', known, toks: r?.toks || [] };
}
// The colour family of a sign, as cells are coloured elsewhere in the app.
function kindClass(kind) {
  const k = kind.replace('pre-UEB ', '');
  if (k === 'unknown') return 'unk';
  if (k === 'number') return 'digit';
  if (/^capital|indicator|terminator|number sign|grade 1|italic|bold/.test(k)) return 'indicator';
  if (/letter|^word$/.test(k)) return 'letter';
  if (/sign|contraction|shortform|groupsign/.test(k)) return 'contraction';
  return 'punct';
}
const KIND_COLOUR = { letter: '#1d1a17', contraction: '#2f68a8', punct: '#8a4fbf', indicator: '#94785e', digit: '#13807a', unk: '#8a8178' };
// Which code a line's words show, read either way: 1 pre-UEB (a sign only pre-UEB has: "to the" run together,
// ⠼ ble, ⠤ com…), -1 UEB (a word spelled the UEB way where pre-UEB writes it differently), 0 can't tell. Most lines
// read the same in both: about a third of lines of a pre-UEB book show it, and few lines of UEB do.
function codeOf(words) {
  let pre = 0, ueb = 0;
  for (const w of words) {
    if (w.mend) continue;
    const r = readBraille(w.cells, 1)[0];
    if (!r || r.score < 8) continue;
    if (r.pre) pre++;
    if (r.ueb) ueb++;
  }
  return pre && !ueb ? 1 : ueb && !pre ? -1 : 0;
}
// Words of the line's cells with the cells they span: [{ from, to, cells, text, known, toks, mend }]. A word that
// reads as nothing much is mended with one faint dot when that clearly makes a real word (a poorly embossed
// dot: "stch" → "much"); mend is then { at: the slot, dot }. code: 'auto', 'ueb' or 'pre' (see readBraille).
function wordsIn(slots, code) {
  const out = [];
  let from = -1;
  for (let i = 0; i <= slots.length; i++) {
    const blank = i === slots.length || !slots[i].bits;
    if (!blank && from < 0) from = i;
    if (blank && from >= 0) {
      let c = slots.slice(from, i).map((sl) => String.fromCharCode(0x2800 + sl.bits)).join(''), mend = null;
      if (i - from >= 2) {
        const key = code + c + slots.slice(from, i).map((sl) => sl.faint).join();
        const m = mendCache.get(key);
        const got = m !== undefined ? m : mendWord(c, slots.slice(from, i).map((sl) => sl.faint || 0), code);
        if (m === undefined) { if (mendCache.size > 300) mendCache.clear(); mendCache.set(key, got); }
        if (got) { c = got.cells; mend = { at: from + got.at, dot: got.dot }; }
      }
      out.push({ from, to: i - 1, cells: c, mend });
      from = -1;
    }
  }
  return out;
}
const mendCache = new Map();
// Braille code choices for the camera: Auto works it out from what it reads; the others hold it to one code.
const CODES = [['auto', 'Auto'], ['ueb', 'UEB'], ['pre', 'Pre-UEB']];

// Open the camera view over the page.
export function openCamera() {
  if (active) active();
  const root = document.createElement('div');
  root.className = 'cam';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Read braille with the camera');
  root.innerHTML = `
    <div class="cam-view">
      <video class="cam-video" playsinline muted autoplay></video>
      <canvas class="cam-marks" aria-hidden="true"></canvas>
      <div class="cam-shade" aria-hidden="true"><div class="cam-band"><span class="cam-drift"></span></div></div>
      <div class="cam-words" aria-hidden="true"></div>
      <div class="cam-top">
        <p class="cam-hint" role="status"></p>
        <button type="button" class="icon-btn cam-close" aria-label="Close camera">${icon('close', 26)}</button>
      </div>
      <div class="cam-bottom">
        <div class="cam-opts">
          <div class="cam-code" role="radiogroup" aria-label="Braille code">${CODES.map(([k, t]) => `<button type="button" role="radio" data-code="${k}">${t}</button>`).join('')}</div>
          <label class="cam-sw"><input type="checkbox" role="switch" class="cam-pace"> Battery saver</label>
          <label class="cam-sw"><input type="checkbox" role="switch" class="cam-split"> Break up words</label>
        </div>
        <button type="button" class="icon-btn cam-play" aria-label="Pause" title="Pause">${icon('pause', 26)}</button>
      </div>
    </div>`;
  const opener = document.activeElement;
  document.body.appendChild(root);
  document.body.classList.add('cam-open');
  setOverlayInert('camera', true);
  const video = $('.cam-video', root), marks = $('.cam-marks', root), band = $('.cam-band', root), wordsEl = $('.cam-words', root);
  const hintEl = $('.cam-hint', root), playBtn = $('.cam-play', root), paceBtn = $('.cam-pace', root);
  const work = document.createElement('canvas');
  const wctx = work.getContext('2d', { willReadFrequently: true });
  let stream = null, timer = 0, closed = false, paused = false, pace = 'normal';
  let dpSrc = 0, misses = 0, light = null, fresh = true;
  const lightVote = { x: 0, y: 0 };
  const tracker = new LineTracker(); // the line in the band, combined over frames
  const quality = []; // how well the last frames read (share of real words; a miss counts as 0)
  const note = (q) => { quality.push(q); if (quality.length > 12) quality.shift(); };
  const weak = () => quality.length >= 8 && quality.slice().sort((a, b) => a - b)[quality.length >> 1] < 0.35;
  let lastOk = 0;

  // Hints change only once the same one has been asked for a little while.
  let want = null, wantSince = 0;
  const setHint = (k) => {
    const now = performance.now();
    if (k !== want) { want = k; wantSince = now; }
    if (k && now - wantSince < 700 && hintEl.dataset.k !== undefined) return;
    const t = k ? HINTS[k] : '';
    if (hintEl.textContent !== t) { hintEl.textContent = t; hintEl.dataset.k = k || ''; }
    hintEl.hidden = !t;
  };
  function close() {
    if (closed) return;
    closed = true; clearTimeout(timer);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (worker) worker.terminate();
    video.srcObject = null;
    root.remove(); document.body.classList.remove('cam-open');
    setOverlayInert('camera', false);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('visibilitychange', onShow);
    window.removeEventListener('popstate', onBack);
    // Closed with X or Escape: take back the history entry the view added, so Back isn't needed twice.
    if (history.state?.cam) history.back();
    if (active === close) active = null;
    if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
  }
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Tab') {
      const f = $$('button:not([disabled]), input:not([disabled])', root).filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (!root.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  document.addEventListener('keydown', onKey, true);
  // The phone's Back button closes the view (and stays in the app): the view adds a history entry of its own.
  const onBack = () => close();
  history.pushState({ ...(history.state || {}), cam: 1 }, '');
  window.addEventListener('popstate', onBack);
  // Back from another app: the picture and the view's size may have changed, so start afresh.
  const onShow = () => {
    if (document.hidden || closed) return;
    tracker.reset(); clear(); light = null; lightVote.x = lightVote.y = 0; dpSrc = 0; misses = 0; quality.length = 0; fresh = true;
    if (!paused) video.play().catch(() => {});
  };
  document.addEventListener('visibilitychange', onShow);
  active = close;
  $('.cam-close', root).onclick = close;
  $('.cam-close', root).focus();
  // Pause holds the picture and reads that very frame once more, so the marks match it exactly.
  playBtn.onclick = async () => {
    paused = !paused;
    playBtn.innerHTML = icon(paused ? 'play' : 'pause', 26);
    playBtn.setAttribute('aria-label', paused ? 'Play' : 'Pause'); playBtn.title = paused ? 'Play' : 'Pause';
    clearTimeout(timer);
    if (paused) { video.pause(); await busy; try { await step(); } catch {} }
    else { video.play().catch(() => {}); tick(); }
  };
  // Battery saver: fewer frames a second. Break up words: each word's signs on a second line under it.
  paceBtn.onchange = () => { pace = paceBtn.checked ? 'slow' : 'normal'; };
  $('.cam-split', root).onchange = (e) => root.classList.toggle('split', e.target.checked);
  // Braille code: Auto, UEB or Pre-UEB (older books). Auto leans to a code once lines have shown it a few frames
  // running, and says which on its button. Changing it reads the line in view again straight away (paused too).
  let code = CODES.some(([k]) => k === store.get('camCode', 'auto')) ? store.get('camCode', 'auto') : 'auto', vote = 0;
  const lean = () => (code !== 'auto' ? code : vote >= 3 ? 'pre' : vote <= -3 ? 'ueb' : 'auto');
  const codeBtns = $$('.cam-code button', root);
  const showGuess = () => {
    const auto = codeBtns[0], g = code === 'auto' && lean() !== 'auto' ? (lean() === 'pre' ? 'Pre-UEB' : 'UEB') : '';
    const t = g ? `Auto · ${g}` : 'Auto';
    if (auto.textContent !== t) { auto.textContent = t; auto.setAttribute('aria-label', g ? `Auto, reading as ${g}` : 'Auto'); }
  };
  const showCode = () => { codeBtns.forEach((b) => { const on = b.dataset.code === code; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; }); showGuess(); };
  const setCode = (k, focus) => {
    if (k === code) return;
    code = k; store.set('camCode', k); showCode();
    if (focus) codeBtns.find((b) => b.dataset.code === k)?.focus();
    if (lastDraw) { const keep = steady; draw(...lastDraw); steady = keep; }
  };
  codeBtns.forEach((b, i) => {
    b.onclick = () => setCode(b.dataset.code);
    b.onkeydown = (e) => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (d) { e.preventDefault(); setCode(codeBtns[(i + d + codeBtns.length) % codeBtns.length].dataset.code, true); }
    };
  });
  showCode();

  // Where the video is drawn inside the view (object-fit: cover), and the band in video pixels.
  function layout() {
    const vw = video.videoWidth, vh = video.videoHeight;
    const view = marks.parentElement.getBoundingClientRect(), b = band.getBoundingClientRect();
    if (!vw || !vh || !view.width) return null;
    const s = Math.max(view.width / vw, view.height / vh), ox = (view.width - vw * s) / 2, oy = (view.height - vh * s) / 2;
    const bx = b.left - view.left, by = b.top - view.top;
    return { s, view, bx, by, bw: b.width, bh: b.height, sx: (bx - ox) / s, sy: (by - oy) / s, sw: b.width / s, sh: b.height / s };
  }
  // Frames are read in a worker when the browser allows it (the page stays smooth); otherwise here.
  let worker = null, seq = 0;
  const waiting = new Map();
  try {
    worker = new Worker(new URL('./camworker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => { const f = waiting.get(e.data.id); waiting.delete(e.data.id); if (f) f(e.data.r); };
    worker.onerror = () => { worker = null; waiting.forEach((f) => f({ ok: false, hint: 'look' })); waiting.clear(); };
  } catch { worker = null; }
  const read = (grey, w, h, opts) => (worker
    ? new Promise((res) => { const id = ++seq; waiting.set(id, res); worker.postMessage({ id, grey, w, h, opts }, [grey.buffer]); })
    : Promise.resolve(readLine(grey, w, h, opts)));
  let busy = Promise.resolve();
  async function tick() {
    if (closed || paused) return;
    const t0 = performance.now();
    try { busy = step(); await busy; } catch (e) { console.warn('camera read', e); }
    // At the chosen pace; slowly (sparing the battery) while there's no braille in view.
    const gap = performance.now() - lastOk > 1500 ? Math.max(300, PACE[pace]) : PACE[pace];
    if (!closed && !paused) timer = setTimeout(tick, Math.max(30, gap - (performance.now() - t0)));
  }
  // The band's part of the current video frame, greyscale, at k video pixels per pixel. Kept only in memory.
  function grab(L, k) {
    const cw = Math.max(16, Math.round(L.sw * k)), ch = Math.max(16, Math.round(L.sh * k));
    work.width = cw; work.height = ch;
    wctx.drawImage(video, L.sx, L.sy, L.sw, L.sh, 0, 0, cw, ch);
    const px = wctx.getImageData(0, 0, cw, ch).data, grey = new Float32Array(cw * ch);
    for (let i = 0, j = 0; j < grey.length; i += 4, j++) grey[j] = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    return { grey, cw, ch };
  }
  async function step() {
    const L = layout();
    if (!L) { setHint('look'); return; }
    // Try a few dot sizes until one fits, then follow it.
    if (!dpSrc || misses > 6) { const guesses = [6, 4.5, 8]; dpSrc = L.sh / guesses[Math.floor(misses / 7) % 3]; if (misses > 20) misses = 0; }
    const k = Math.min(1, WORK / dpSrc);
    const { grey, cw, ch } = grab(L, k);
    const lineY = tracker.frames >= 2 && tracker.y ? tracker.y * k : null;
    const r = await read(grey, cw, ch, { dp: dpSrc * k, light, lineY, ...LIVE });
    if (closed) return;
    const now = performance.now();
    if (r.ok) {
      misses = 0; lastOk = now; fresh = false;
      dpSrc = 0.7 * dpSrc + 0.3 * (r.dp / k);
      // Which side is the front settles over a few frames (it only changes if the light moves).
      const margin = Math.min(10, r.margin) + 0.5;
      lightVote.x = lightVote.x * 0.85 + Math.cos(r.light) * margin; lightVote.y = lightVote.y * 0.85 + Math.sin(r.light) * margin;
      light = Math.hypot(lightVote.x, lightVote.y) > 20 ? Math.atan2(lightVote.y, lightVote.x) : null;
      // Into the band's own pixels, then combined with the frames before.
      const g = r.geometry;
      const fused = tracker.add(g.cells.map((c) => ({ x: c.x / k, bits: c.bits, faint: c.faint })), g.C / k, g.rowsY[1] / k, L.sw, r.reading?.eng ?? null);
      const words = draw(L, g, k, fused);
      const known = words.length ? words.filter((w) => w.known).reduce((a, w) => a + w.to - w.from + 1, 0) / words.reduce((a, w) => a + w.to - w.from + 1, 0) : 0;
      note(known);
      band.classList.toggle('weak', weak());
      setHint(r.hint === 'level' || r.hint === 'closer' || r.hint === 'farther' ? r.hint : null);
    } else {
      misses++;
      lightVote.x *= 0.9; lightVote.y *= 0.9;
      note(0);
      // Nothing readable for a while (moved away, another page, something else in view): start afresh,
      // forgetting the dot size and light that suited the last view.
      if (now - lastOk > 1200 && !fresh) { fresh = true; tracker.reset(); clear(); light = null; lightVote.x = lightVote.y = 0; dpSrc = 0; misses = 0; quality.length = 0; }
      band.classList.toggle('weak', weak());
      setHint(now - lastOk < 1000 ? null : r.hint || 'look'); // a frame missed while reading needs no advice
    }
  }
  function clear() {
    const c = marks.getContext('2d'); c.clearRect(0, 0, marks.width, marks.height);
    wordsEl.innerHTML = ''; band.classList.remove('lock', 'weak'); delete band.dataset.drift; steady = null; lastDraw = null;
  }
  // The line as read: each dot glowing in its sign's colour, about the size of the embossed dot, and a white
  // bar above the line with each word over its own cells (see below). A dot seen in only some frames is paler;
  // a word cut by the band's edge or found in no dictionary is italic and paler (its dots keep their colours).
  // The line's height and slant are smoothed over frames to keep it steady.
  let steady = null, shown = [], lastDraw = null;
  const FONT = { min: 9, max: 16 };
  function draw(L, g, k, fused) {
    // A line just started afresh is shown once a second frame agrees: a single odd frame (the dot columns
    // paired into cells wrongly, say) then never shows.
    if (fused.frames < 2 && fused.slots.length) return shown;
    const dpr = window.devicePixelRatio || 1;
    if (marks.width !== Math.round(L.view.width * dpr) || marks.height !== Math.round(L.view.height * dpr)) { marks.width = Math.round(L.view.width * dpr); marks.height = Math.round(L.view.height * dpr); }
    const c = marks.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, L.view.width, L.view.height);
    if (!fused.slots.length || !g.cells.length) { wordsEl.innerHTML = ''; band.classList.remove('lock'); delete band.dataset.drift; steady = null; return []; }
    // Where the line crosses the band's left edge, its slant and dot spacing, smoothed unless the line jumped.
    const dpNow = g.dp / k, yNow = g.cells[0].y / k - (g.cells[0].x / k) * Math.tan(g.angle);
    if (!steady || Math.abs(yNow - steady.y) > dpNow || fused.frames < 2) steady = { y: yNow, a: g.angle, dp: dpNow, C: g.C / k };
    else { steady.y = 0.6 * steady.y + 0.4 * yNow; steady.a = 0.6 * steady.a + 0.4 * g.angle; steady.dp = 0.7 * steady.dp + 0.3 * dpNow; steady.C = 0.85 * steady.C + 0.15 * g.C / k; }
    // Subtle drift cue when the tracked line nears the top or bottom edge of the band (with deadzone so it doesn't flicker).
    const yRel = (g.rowsY[1] / k) / L.sh, curDrift = band.dataset.drift || '';
    const nextDrift = yRel < (curDrift === 'up' ? 0.33 : 0.27) ? 'up' : yRel > (curDrift === 'down' ? 0.67 : 0.73) ? 'down' : '';
    if (nextDrift) band.dataset.drift = nextDrift; else delete band.dataset.drift;
    const ca = Math.cos(steady.a), sa = Math.sin(steady.a), ta = Math.tan(steady.a), dp = steady.dp;
    // A point of a cell whose left column is at x along the line (band pixels) → the screen.
    const at = (x, col, row) => {
      const bx = x + col * dp * ca - row * dp * sa, by = steady.y + x * ta + col * dp * sa + row * dp * ca;
      return { x: L.bx + bx * L.s, y: L.by + by * L.s };
    };
    const slots = fused.slots, words = wordsIn(slots, lean());
    // Auto: a line that shows its code is read in it, and moves the guess for lines that don't.
    let lineCode = code;
    if (code === 'auto') {
      const ev = codeOf(words);
      if (ev) vote = Math.max(-6, Math.min(6, vote + ev));
      lineCode = ev > 0 ? 'pre' : ev < 0 ? 'ueb' : lean();
      showGuess();
    }
    for (const w of words) Object.assign(w, wordOf(w.cells, lineCode));
    lastDraw = [L, g, k, fused];
    // A word touching the band's edge may go on beyond it: a part of a word, its reading less certain.
    const C = g.C / k, first = slots[0].x, last = slots[slots.length - 1].x;
    for (const w of words) w.part = (w.from === 0 && first < 1.3 * C) || (w.to === slots.length - 1 && last + 2.3 * C > L.sw);
    // Each cell's sign: its colour, and where each sign starts and how many cells it spans.
    const kinds = slots.map(() => 'unk');
    for (const w of words) {
      w.signs = [];
      let i = w.from;
      if (!w.known) { for (; i <= w.to; i++) w.signs.push({ from: i, to: i, kind: 'unk', text: '' }); continue; }
      for (const t of w.toks) {
        const n = [...t.cells].length, kind = kindClass(t.kind);
        if (!n) { w.signs.push({ from: i, to: i - 1, kind: 'space', text: t.text }); continue; }
        for (let j = 0; j < n; j++) kinds[i + j] = kind;
        let unsure = false;
        for (let j = 0; j < n; j++) if (slots[i + j].doubt || (w.mend && w.mend.at === i + j)) unsure = true;
        w.signs.push({ from: i, to: i + n - 1, kind, text: t.text, unsure });
        i += n;
      }
    }
    band.classList.toggle('lock', fused.frames >= 3 && slots.every((sl) => sl.sure > 0.7));
    // The dots, glowing so their colour shows on light paper and dark alike.
    const rad = Math.max(1, dp * L.s * 0.3); // an embossed dot: 1.44 mm across, 2.34–2.5 mm apart
    c.shadowColor = 'rgba(255,255,255,.9)'; c.shadowBlur = Math.max(1, rad * 0.7);
    const mended = new Map(words.filter((w) => w.mend).map((w) => [w.mend.at, w.mend.dot])); // dots added, drawn pale
    slots.forEach((sl, i) => {
      const col = KIND_COLOUR[kinds[i]];
      for (let d = 0; d < 6; d++) {
        const added = mended.get(i) === d, on = (sl.bits >> d & 1) || added, unsure = (sl.doubt >> d & 1) || added;
        if (!on && !unsure) continue;
        const p = at(sl.x, d >= 3 ? 1 : 0, d % 3);
        c.beginPath(); c.arc(p.x, p.y, rad, 0, 7);
        c.globalAlpha = unsure ? 0.35 : 1; c.fillStyle = col; c.fill();
      }
    });
    c.shadowBlur = 0; c.globalAlpha = 1;
    // One white bar along the line, above its dots, cut into a part per word by thin lines at the spaces
    // between words. A part shows the word in its signs' colours or, with Break up words on, each sign's print
    // over its own cells. One line either way. The font size follows the cell spacing (smoothed, so it holds
    // steady); text too wide for its room is narrowed (down to 60%) and only then made smaller.
    const split = root.classList.contains('split');
    const signText = (sg) => sg.text || (sg.kind === 'indicator' ? '⇧' : '');
    const wordHTML = (w) => {
      if (!w.known) return esc(w.text && !/^\?+$/.test(w.text) ? w.text : '·'.repeat(Math.min(4, w.to - w.from + 1)));
      const joined = w.signs.map((sg) => sg.text).join('');
      const body = joined === w.text
        ? w.signs.map((sg) => sg.text && (sg.kind === 'space' ? ' ' : `<b class="k-${sg.kind}${sg.unsure ? ' unsure' : ''}">${esc(sg.text)}</b>`)).join('')
        : esc(w.text);
      return w.part ? (w.from === 0 ? '…' + body : body + '…') : body;
    };
    const ROW = -0.85, cos = Math.cos(steady.a) || 1, cellPx = steady.C * L.s;
    const size = Math.max(FONT.min, Math.min(FONT.max, Math.round(cellPx * 0.6)));
    const o = at(slots[words[0].from].x, -0.5, ROW);
    const along = (p) => (p.x - o.x) / cos;
    const ends = words.map((w) => [along(at(slots[w.from].x, -0.5, ROW)), along(at(slots[w.to].x, 1.5, ROW))]);
    const cuts = ends.map((e, i) => [i ? (ends[i - 1][1] + e[0]) / 2 : e[0] - 0.15 * cellPx, i < ends.length - 1 ? (e[1] + ends[i + 1][0]) / 2 : e[1] + 0.15 * cellPx]);
    const x0 = cuts[0][0], width = cuts[cuts.length - 1][1] - x0;
    // Break up words: each sign centred over its cells, with the room from the middle of the gap before it to the
    // middle of the gap after it (the word's edges at the ends).
    const signsHTML = (w, i) => {
      if (!w.known) return `<span class="cam-l" style="left:50%">${wordHTML(w)}</span>`;
      const sgs = w.signs.filter((sg) => sg.kind !== 'space' && signText(sg));
      const mid = sgs.map((sg) => (along(at(slots[sg.from].x, 0.5, ROW)) + along(at(slots[sg.to].x, 0.5, ROW))) / 2 - cuts[i][0]);
      return sgs.map((sg, j) => {
        const lo = j ? (mid[j - 1] + mid[j]) / 2 : 0, hi = j < sgs.length - 1 ? (mid[j] + mid[j + 1]) / 2 : cuts[i][1] - cuts[i][0];
        return `<span class="cam-l k-${sg.kind}${sg.unsure ? ' unsure' : ''}" data-room="${(2 * Math.min(mid[j] - lo, hi - mid[j])).toFixed(1)}" style="left:${mid[j].toFixed(1)}px">${esc(signText(sg))}</span>`;
      }).join('');
    };
    wordsEl.innerHTML = `<div class="cam-bar" style="left:${(o.x + x0 * cos).toFixed(1)}px;top:${(o.y + x0 * Math.sin(steady.a)).toFixed(1)}px;width:${width.toFixed(1)}px;transform:translateY(-100%) rotate(${steady.a.toFixed(4)}rad);font-size:${size}px">`
      + words.map((w, i) => `<div class="cam-part${w.part || !w.known ? ' unsure' : ''}" style="left:${(cuts[i][0] - x0).toFixed(1)}px;width:${(cuts[i][1] - cuts[i][0]).toFixed(1)}px">`
        + (split ? signsHTML(w, i) : `<span class="cam-w">${wordHTML(w)}</span>`) + '</div>').join('') + '</div>';
    // Narrow, then shrink, whatever doesn't fit its room.
    const fit = (el, room, centred) => {
      const need = el.scrollWidth;
      if (need <= room) return;
      let sx = room / need, fs = size;
      if (sx < 0.6) { fs = Math.max(6, size * sx / 0.6); sx = 0.6; }
      if (fs !== size) el.style.fontSize = fs.toFixed(1) + 'px';
      el.style.transform = `${centred ? 'translateX(-50%) ' : ''}scaleX(${sx.toFixed(3)})`;
    };
    if (split) wordsEl.querySelectorAll('.cam-l').forEach((el) => fit(el, el.dataset.room ? +el.dataset.room - 2 : el.parentNode.clientWidth - 6, true));
    else wordsEl.querySelectorAll('.cam-w').forEach((el) => fit(el, el.parentNode.clientWidth - 6, false));
    shown = words;
    return words;
  }

  if (!navigator.mediaDevices?.getUserMedia) { fail('This browser can’t use the camera here.'); return close; }
  navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } })
    .then((s) => {
      if (closed) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s; video.srcObject = s;
      const track = s.getVideoTracks()[0], caps = track.getCapabilities ? track.getCapabilities() : {};
      if (caps.focusMode && caps.focusMode.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      video.play().catch(() => {});
      setHint('look');
      video.addEventListener('loadeddata', () => tick(), { once: true });
    })
    .catch((e) => fail(e && e.name === 'NotAllowedError' ? 'Camera access was blocked. Allow the camera for this site in your browser settings, then try again.' : 'No camera could be opened.'));
  function fail(msg) { setHint(null); $('.cam-view', root).insertAdjacentHTML('beforeend', `<p class="cam-fail">${esc(msg)}</p>`); }
  return close;
}
export const closeCamera = () => { if (active) active(); };
