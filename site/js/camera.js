// Translate > Braille to text > Camera: read embossed braille one line at a time with the phone's camera.
// Frames are read straight from the video into a small canvas in memory and dropped; no photo is ever saved.
// What is read with confidence builds up a memory of the page (cleared with Clear, or by closing the view).
import { LineTracker, PageMemory, readLine } from './camread.js';
import { readBraille } from './readbraille.js';
import { $, esc, icon } from './core.js';

const WORK = 22; // pixels between dots that the reader works at
const LIVE = { work: WORK, warps: [0, -0.08, 0.08] };
const BLANK = '⠀';
// Short, steady words; the band's colour says the rest (white: looking, amber: hard to read, blue: reading).
const HINTS = {
  look: 'Point at a line of braille',
  light: 'Light from the side',
  closer: 'Closer',
  farther: 'Further away',
  level: 'Level the phone',
  line: 'One line in the band',
};

let active = null; // the open camera view's close function

// One word's reading: { text, known } (known false when part of it reads as nothing).
function wordOf(cells) {
  const r = readBraille(cells)[0];
  const known = !!r && !r.toks?.some((t) => t.kind === 'unknown') && !/\?/.test(r.text.replace(/[“”"'’]/g, ''));
  return { text: r ? r.text : '', known };
}
// Words of a row of cells with the cells they span: [{ from, to, cells, text, known }].
function wordsIn(cells) {
  const out = [];
  let from = -1;
  for (let i = 0; i <= cells.length; i++) {
    const blank = i === cells.length || cells[i] === BLANK;
    if (!blank && from < 0) from = i;
    if (blank && from >= 0) { const c = cells.slice(from, i).join(''); out.push({ from, to: i - 1, cells: c, ...wordOf(c) }); from = -1; }
  }
  return out;
}
const wordsHTML = (cells) => wordsIn([...cells]).map((w) => (w.known ? esc(w.text) : `<span class="unk" title="Not sure">${'·'.repeat(Math.min(4, w.to - w.from + 1))}</span>`)).join(' ');

// Open the camera view. onDone(lines) gets the page read so far when the view is closed, one string of
// braille cells per line.
export function openCamera({ onDone }) {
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
      <div class="cam-shade" aria-hidden="true"><div class="cam-band"></div></div>
      <div class="cam-words" aria-hidden="true"></div>
      <div class="cam-top">
        <p class="cam-hint" role="status"></p>
        <button type="button" class="icon-btn cam-close" aria-label="Close camera">${icon('close', 26)}</button>
      </div>
      <div class="cam-mem" hidden>
        <div class="cam-mem-lines" aria-live="polite"></div>
        <button type="button" class="btn small-btn cam-clear" aria-label="Clear what was read">${icon('trash', 16)} Clear</button>
      </div>
    </div>`;
  document.body.appendChild(root);
  document.body.classList.add('cam-open');
  const video = $('.cam-video', root), marks = $('.cam-marks', root), band = $('.cam-band', root), wordsEl = $('.cam-words', root);
  const hintEl = $('.cam-hint', root), memEl = $('.cam-mem', root), memLines = $('.cam-mem-lines', root);
  const work = document.createElement('canvas');
  const wctx = work.getContext('2d', { willReadFrequently: true });
  let stream = null, timer = 0, closed = false;
  let dpSrc = 0, misses = 0, light = null, fresh = true;
  const lightVote = { x: 0, y: 0 };
  const tracker = new LineTracker(); // the line in the band, combined over frames
  const memory = new PageMemory(); // the page so far
  const quality = []; // how well the last frames read (share of real words; a miss counts as 0)
  const note = (q) => { quality.push(q); if (quality.length > 12) quality.shift(); };
  const weak = () => quality.length >= 8 && quality.slice().sort((a, b) => a - b)[quality.length >> 1] < 0.35;
  let lastOk = 0, lastCommit = 0, lineY = null, movedUp = false;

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
  function close(done = false) {
    if (closed) return;
    closed = true; clearTimeout(timer);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (worker) worker.terminate();
    video.srcObject = null;
    root.remove(); document.body.classList.remove('cam-open');
    document.removeEventListener('keydown', onKey, true);
    if (active === close) active = null;
    const lines = memory.lines.map((_, i) => memory.text(i)).filter(Boolean);
    if (done && lines.length) onDone(lines);
  }
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(true); } };
  document.addEventListener('keydown', onKey, true);
  active = close;
  $('.cam-close', root).onclick = () => close(true);
  $('.cam-close', root).focus();
  $('.cam-clear', root).onclick = () => { memory.clear(); showMemory(); };

  // The page so far, around the line being read: the line before, this line, the line after.
  function showMemory() {
    memEl.hidden = !memory.lines.length;
    if (!memory.lines.length) { memLines.innerHTML = ''; return; }
    const at = Math.max(0, memory.at), rows = [];
    for (let i = Math.max(0, at - 1); i <= Math.min(memory.lines.length - 1, at + 1); i++) {
      rows.push(`<p class="${i === at ? 'now' : ''}">${wordsHTML(memory.text(i)) || '&nbsp;'}</p>`);
    }
    memLines.innerHTML = rows.join('');
  }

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
  async function tick() {
    if (closed) return;
    try { await step(); } catch (e) { console.warn('camera read', e); }
    // Straight on to the next frame while reading; slowly (sparing the battery) while there's no braille.
    if (!closed) timer = setTimeout(tick, performance.now() - lastOk > 1500 ? 300 : 0);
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
    const r = await read(grey, cw, ch, { dp: dpSrc * k, light, ...LIVE });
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
      const g = r.geometry, y = g.rowsY[1] / k;
      // Moving to the next line: which way (so the page memory puts the new line above or below).
      if (lineY != null && Math.abs(y - lineY) > 0.6 * (g.C / k)) movedUp = y < lineY;
      lineY = y;
      const fused = tracker.add(g.cells.map((c) => ({ x: c.x / k, bits: c.bits })), g.C / k, y, L.sw);
      const words = draw(L, g, k, fused);
      const known = words.length ? words.filter((w) => w.known).reduce((a, w) => a + w.to - w.from + 1, 0) / words.reduce((a, w) => a + w.to - w.from + 1, 0) : 0;
      note(known);
      // A settled reading that is mostly real words goes into the page memory.
      const settled = fused.frames >= 3 && fused.slots.length >= 4 && fused.slots.every((sl) => sl.sure > 0.7);
      if (settled && known >= 0.5 && now - lastCommit > 400) { lastCommit = now; memory.add(fused.cells, { up: movedUp }); showMemory(); }
      band.classList.toggle('weak', weak());
      setHint(r.hint === 'level' || r.hint === 'closer' || r.hint === 'farther' ? r.hint : null);
    } else {
      misses++;
      lightVote.x *= 0.9; lightVote.y *= 0.9;
      note(0);
      // Nothing readable for a while (moved away, another page, something else in view): start afresh,
      // forgetting the dot size and light that suited the last view.
      if (now - lastOk > 1200 && !fresh) { fresh = true; tracker.reset(); clear(); light = null; lightVote.x = lightVote.y = 0; dpSrc = 0; misses = 0; lineY = null; quality.length = 0; }
      band.classList.toggle('weak', weak());
      setHint(now - lastOk < 1000 ? null : r.hint || 'look'); // a frame missed while reading needs no advice
    }
  }
  function clear() {
    const c = marks.getContext('2d'); c.clearRect(0, 0, marks.width, marks.height);
    wordsEl.innerHTML = ''; band.classList.remove('lock', 'weak');
  }
  // Marks over the line's dots and each word centred above its own cells, all from the combined reading,
  // placed along the line as this frame found it. Words that read as nothing are drawn faint, as dots.
  function draw(L, g, k, fused) {
    const dpr = window.devicePixelRatio || 1;
    if (marks.width !== Math.round(L.view.width * dpr)) { marks.width = Math.round(L.view.width * dpr); marks.height = Math.round(L.view.height * dpr); }
    const c = marks.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, L.view.width, L.view.height);
    if (!fused.slots.length || !g.cells.length) { wordsEl.innerHTML = ''; return []; }
    const ca = Math.cos(g.angle), sa = Math.sin(g.angle), dp = g.dp / k, x0 = g.cells[0].x / k, y0 = g.cells[0].y / k;
    // A point of a cell whose left column is at x along the line (band pixels) → the screen.
    const at = (x, col, row) => {
      const bx = x + col * dp * ca - row * dp * sa, by = y0 + (x - x0) * Math.tan(g.angle) + col * dp * sa + row * dp * ca;
      return { x: L.bx + bx * L.s, y: L.by + by * L.s };
    };
    const words = wordsIn([...fused.cells]);
    const unknownSlot = new Set();
    for (const w of words) if (!w.known) for (let i = w.from; i <= w.to; i++) unknownSlot.add(i);
    const accent = getComputedStyle(root).getPropertyValue('--cam-mark').trim() || '#5b9bea';
    c.lineWidth = 1;
    const rad = Math.max(2, dp * L.s * 0.16);
    fused.slots.forEach((sl, i) => {
      const unk = unknownSlot.has(i);
      c.globalAlpha = unk ? 0.4 : sl.sure > 0.85 ? 1 : 0.55;
      c.fillStyle = unk ? 'rgba(255,255,255,.2)' : accent; c.strokeStyle = 'rgba(255,255,255,.9)';
      for (let col = 0; col < 2; col++) for (let row = 0; row < 3; row++) {
        if (!(sl.bits >> (row + 3 * col) & 1)) continue;
        const p = at(sl.x, col, row); c.beginPath(); c.arc(p.x, p.y, rad, 0, 7); c.fill(); c.stroke();
      }
    });
    c.globalAlpha = 1;
    let html = '';
    for (const w of words) {
      const a = at(fused.slots[w.from].x, 0, -0.7), b = at(fused.slots[w.to].x, 1, -0.7);
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, wpx = Math.max(24, b.x - a.x + dp * L.s * 1.2);
      html += w.known
        ? `<span class="cam-w" style="left:${cx.toFixed(1)}px;top:${cy.toFixed(1)}px;max-width:${wpx.toFixed(0)}px">${esc(w.text)}</span>`
        : `<span class="cam-w unk" style="left:${cx.toFixed(1)}px;top:${cy.toFixed(1)}px">${'·'.repeat(Math.min(4, w.to - w.from + 1))}</span>`;
    }
    wordsEl.innerHTML = html;
    band.classList.toggle('lock', fused.frames >= 3 && fused.slots.every((sl) => sl.sure > 0.7));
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
