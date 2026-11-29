// Translate > Braille to text > Camera: read embossed braille one line at a time with the phone's camera.
// Frames are read straight from the video into a small canvas in memory and dropped; no photo is ever saved.
import { LineTracker, readLine } from './camread.js';
import { readBraille } from './readbraille.js';
import { $, esc, icon } from './core.js';

const WORK = 22; // pixels between dots that the reader works at
const LIVE = { work: WORK, warps: [0, -0.08, 0.08] };
const BLANK = '⠀';
// Time between frames (ms): normal, and slow to spare the battery.
const PACE = { normal: 90, slow: 400 };
// Short, steady words; the corners' colour says the rest (white: looking, amber: hard to read, blue: reading).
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
function wordOf(cells) {
  const r = readBraille(cells)[0];
  const known = !!r && !r.toks?.some((t) => t.kind === 'unknown') && !/\?/.test(r.text.replace(/[“”"'’]/g, ''));
  return { text: r ? r.text : '', known, toks: (r?.toks || []).filter((t) => t.cells) };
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
// The print a cell could be if its unsure dots went the other way ('' when that reads as nothing).
function otherReading(bits, doubt) {
  const r = readBraille(String.fromCharCode(0x2800 + (bits ^ doubt)))[0];
  return r && !/\?/.test(r.text) && r.text.length <= 3 ? r.text : '';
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
      <div class="cam-shade" aria-hidden="true"><div class="cam-band"></div></div>
      <div class="cam-words" aria-hidden="true"></div>
      <div class="cam-top">
        <p class="cam-hint" role="status"></p>
        <button type="button" class="icon-btn cam-close" aria-label="Close camera">${icon('close', 26)}</button>
      </div>
      <div class="cam-bottom">
        <button type="button" class="btn small-btn cam-pace" aria-pressed="false" title="Read fewer frames a second to spare the battery">Normal speed</button>
        <button type="button" class="icon-btn cam-play" aria-label="Pause" title="Pause">${icon('pause', 26)}</button>
      </div>
    </div>`;
  document.body.appendChild(root);
  document.body.classList.add('cam-open');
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
  const accent = () => getComputedStyle(root).getPropertyValue('--cam-mark').trim() || '#6aa8f0';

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
    document.removeEventListener('keydown', onKey, true);
    if (active === close) active = null;
  }
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  document.addEventListener('keydown', onKey, true);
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
  paceBtn.onclick = () => {
    pace = pace === 'normal' ? 'slow' : 'normal';
    paceBtn.textContent = pace === 'normal' ? 'Normal speed' : 'Battery saver';
    paceBtn.setAttribute('aria-pressed', pace === 'slow');
  };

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
      const g = r.geometry;
      const fused = tracker.add(g.cells.map((c) => ({ x: c.x / k, bits: c.bits })), g.C / k, g.rowsY[1] / k, L.sw);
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
    wordsEl.innerHTML = ''; band.classList.remove('lock', 'weak', 'found');
  }
  // The line as read: each dot glowing in its sign's colour, a chip over each sign, and each word above its
  // signs, all from the combined reading and placed along the line as this frame found it. A dot seen in only
  // some frames is a dashed ring and its chip an outline; a word cut by the band's edge or found in no
  // dictionary has an italic grey label (its cells keep their colours). A box with viewfinder corners
  // closes around the cells being read.
  function draw(L, g, k, fused) {
    const dpr = window.devicePixelRatio || 1;
    if (marks.width !== Math.round(L.view.width * dpr)) { marks.width = Math.round(L.view.width * dpr); marks.height = Math.round(L.view.height * dpr); }
    const c = marks.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, L.view.width, L.view.height);
    if (!fused.slots.length || !g.cells.length) { wordsEl.innerHTML = ''; band.classList.remove('found', 'lock'); return []; }
    const ca = Math.cos(g.angle), sa = Math.sin(g.angle), dp = g.dp / k, x0 = g.cells[0].x / k, y0 = g.cells[0].y / k;
    // A point of a cell whose left column is at x along the line (band pixels) → the screen.
    const at = (x, col, row) => {
      const bx = x + col * dp * ca - row * dp * sa, by = y0 + (x - x0) * Math.tan(g.angle) + col * dp * sa + row * dp * ca;
      return { x: L.bx + bx * L.s, y: L.by + by * L.s };
    };
    const slots = fused.slots, words = wordsIn([...fused.cells]);
    // A word touching the band's edge may go on beyond it: a part of a word, its reading less certain.
    const C = g.C / k, first = slots[0].x, last = slots[slots.length - 1].x;
    for (const w of words) w.part = (w.from === 0 && first < 1.3 * C) || (w.to === slots.length - 1 && last + 2.3 * C > L.sw);
    // Each cell's sign: its colour, and where each sign starts and how many cells it spans.
    const kinds = slots.map(() => 'unk'), signs = [];
    for (const w of words) {
      let i = w.from;
      if (!w.known) { for (; i <= w.to; i++) signs.push({ from: i, to: i, kind: 'unk', text: '' }); continue; }
      for (const t of w.toks) {
        const n = [...t.cells].length, kind = kindClass(t.kind);
        for (let j = 0; j < n; j++) kinds[i + j] = kind;
        signs.push({ from: i, to: i + n - 1, kind, text: t.text.trim() || (kind === 'indicator' ? '⇧' : '·') });
        i += n;
      }
    }
    // The box around the cells being read, its corners coloured by how the reading is going.
    const lock = fused.frames >= 3 && slots.every((sl) => sl.sure > 0.7);
    band.classList.add('found'); band.classList.toggle('lock', lock);
    const corner = lock ? accent() : weak() ? '#f0b34a' : 'rgba(255,255,255,.92)';
    // Kept inside the band, so a word running past its edge doesn't push the corners off it.
    const p0 = at(first, -0.8, -0.8), m = 3;
    const bx0 = Math.max(p0.x, L.bx + m), by0 = Math.max(p0.y, L.by + m);
    const w = Math.min(p0.x + (last - first + 2.6 * dp) * L.s, L.bx + L.bw - m) - bx0, h = Math.min(p0.y + 3.6 * dp * L.s, L.by + L.bh - m) - by0;
    const arm = Math.min(22, w / 4, h / 2);
    c.save(); c.beginPath(); c.rect(L.bx, L.by, L.bw, L.bh); c.clip();
    c.translate(bx0, by0); c.rotate(g.angle);
    c.fillStyle = 'rgba(13,11,10,.16)'; c.beginPath(); c.rect(-L.bw * 2, -L.bh * 2, L.bw * 4, L.bh * 4); c.rect(w, 0, -w, h); c.fill('evenodd');
    c.restore();
    c.save(); c.translate(bx0, by0); c.rotate(g.angle);
    c.strokeStyle = corner; c.lineWidth = 3.5; c.lineCap = 'round'; c.lineJoin = 'round';
    for (const [x, y, sx, sy] of [[0, 0, 1, 1], [w, 0, -1, 1], [0, h, 1, -1], [w, h, -1, -1]]) {
      c.beginPath(); c.moveTo(x + sx * arm, y); c.lineTo(x, y); c.lineTo(x, y + sy * arm); c.stroke();
    }
    c.restore();
    // The dots, glowing so their colour shows on light paper and dark alike.
    const rad = Math.max(2.5, dp * L.s * 0.27);
    c.shadowColor = 'rgba(255,255,255,.9)'; c.shadowBlur = Math.max(3, rad * 0.9);
    slots.forEach((sl, i) => {
      const col = KIND_COLOUR[kinds[i]];
      for (let d = 0; d < 6; d++) {
        const on = sl.bits >> d & 1, unsure = sl.doubt >> d & 1;
        if (!on && !unsure) continue;
        const p = at(sl.x, d >= 3 ? 1 : 0, d % 3);
        c.beginPath(); c.arc(p.x, p.y, rad, 0, 7);
        if (unsure) { c.setLineDash([3, 3]); c.strokeStyle = col; c.lineWidth = 2; c.stroke(); c.setLineDash([]); }
        else { c.fillStyle = col; c.fill(); }
      }
    });
    c.shadowBlur = 0;
    // Chips over each sign; chips that would overlap go up a row. Then each word, above all the chips.
    const chipHTML = signs.map((sg) => {
      const sl = slots[sg.from], unsure = sg.from === sg.to && sl.doubt;
      const alt = unsure ? otherReading(sl.bits, sl.doubt) : '';
      const t = unsure ? sg.text + (alt && alt !== sg.text ? '/' + alt : '') + '?' : sg.text;
      return `<span class="cam-s k-${sg.kind}${unsure ? ' unsure' : ''}">${esc(t)}</span>`;
    }).join('');
    const label = (w) => !w.known ? (w.text && !/^\?+$/.test(w.text) ? w.text : '·'.repeat(Math.min(4, w.to - w.from + 1)))
      : w.part ? (w.from === 0 ? '…' + w.text : w.text + '…') : w.text;
    wordsEl.innerHTML = chipHTML + words.map((w) => `<span class="cam-w${w.part || !w.known ? ' unsure' : ''}">${esc(label(w))}</span>`).join('');
    const els = [...wordsEl.children], chips = els.slice(0, signs.length), labels = els.slice(signs.length);
    const stack = (items, gap) => {
      const right = [];
      return items.map(({ el, x }) => {
        const half = el.offsetWidth / 2; let row = 0;
        while (right[row] != null && right[row] > x - half - gap) row++;
        right[row] = x + half; return row;
      });
    };
    const chipAt = signs.map((sg) => { const a = at(slots[sg.from].x, -0.3, -0.55), b = at(slots[sg.to].x, 1.3, -0.55); return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; });
    const chipRows = stack(chips.map((el, i) => ({ el, x: chipAt[i].x })), 2);
    const chipH = chips.length ? chips[0].offsetHeight + 2 : 0, nChipRows = chips.length ? Math.max(...chipRows) + 1 : 0;
    chips.forEach((el, i) => { el.style.left = chipAt[i].x.toFixed(1) + 'px'; el.style.top = (chipAt[i].y - chipRows[i] * chipH).toFixed(1) + 'px'; });
    const wordAt = words.map((w) => { const a = at(slots[w.from].x, -0.4, -0.55), b = at(slots[w.to].x, 1.4, -0.55); return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - nChipRows * chipH - 2 }; });
    const wordRows = stack(labels.map((el, i) => ({ el, x: wordAt[i].x })), 4);
    labels.forEach((el, i) => { el.style.left = wordAt[i].x.toFixed(1) + 'px'; el.style.top = (wordAt[i].y - wordRows[i] * (el.offsetHeight + 3)).toFixed(1) + 'px'; });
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
