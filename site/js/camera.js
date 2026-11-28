// Translate > Braille to text > Camera: read embossed braille one line at a time with the phone's camera.
// Frames are read straight from the video into a small canvas in memory and dropped; no photo is ever saved.
import { LineTracker, readLine, wordsOf } from './camread.js';
import { readBraille } from './readbraille.js';
import { $, esc, icon } from './core.js';

const WORK = 26; // pixels between dots that the reader works at
const DEEP = 34; // … and when reading closely
const HINTS = {
  light: 'Light the page from the side or the top',
  closer: 'Move closer',
  farther: 'Move back a little',
  level: 'Turn the phone to line up with the braille',
  line: 'Fit one line of braille in the band',
  unclear: 'Hard to read: light the page from the side or top and hold the phone flat',
  look: 'Looking for braille…',
  hold: 'Hold still…',
  held: 'Held still. Resume for the next line',
};

let active = null; // the open camera view's close function

// Open the camera view. onDone(lines) gets the lines the user kept, each a string of braille cells.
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
        <button type="button" class="icon-btn cam-close" aria-label="Close camera">${icon('close', 20)}</button>
        <p class="cam-hint" role="status"></p>
        <span class="cam-acts">
          <button type="button" class="btn small-btn cam-torch" aria-pressed="false" hidden>Light</button>
          <button type="button" class="btn small-btn cam-deep">Read closely</button>
          <button type="button" class="btn small-btn cam-pause" aria-pressed="false">Pause</button>
        </span>
      </div>
    </div>
    <div class="cam-sheet">
      <div class="cam-now"><span class="cam-now-t" aria-live="polite"></span><button type="button" class="btn small-btn accent cam-add" disabled>Add line</button></div>
      <ol class="cam-lines"></ol>
      <div class="cam-foot"><span class="muted small">Front side only. Nothing is saved.</span><button type="button" class="btn small-btn cam-done" disabled>Use in Braille to text</button></div>
    </div>`;
  document.body.appendChild(root);
  document.body.classList.add('cam-open');
  const video = $('.cam-video', root), marks = $('.cam-marks', root), band = $('.cam-band', root), wordsEl = $('.cam-words', root);
  const hintEl = $('.cam-hint', root), nowEl = $('.cam-now-t', root), addBtn = $('.cam-add', root), doneBtn = $('.cam-done', root), pauseBtn = $('.cam-pause', root);
  const deepBtn = $('.cam-deep', root), torchBtn = $('.cam-torch', root);
  const work = document.createElement('canvas');
  const wctx = work.getContext('2d', { willReadFrequently: true });
  const kept = [];
  let stream = null, timer = 0, closed = false, paused = false;
  let dpSrc = 0, misses = 0, light = null;
  const lightVote = { x: 0, y: 0 };
  const tracker = new LineTracker(); // the line so far, combined over frames
  const quality = []; // how well the last frames read (reader score per word; a miss counts as -30), judged by the middle value
  const unclear = () => quality.length >= 10 && quality.slice().sort((a, b) => a - b)[quality.length >> 1] < 8;
  const note = (q) => { quality.push(q); if (quality.length > 12) quality.shift(); };
  let shown = null, lastOk = 0;

  const setHint = (k) => { const t = k ? HINTS[k] : ''; if (hintEl.textContent !== t) hintEl.textContent = t; hintEl.hidden = !t; };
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
  const setPaused = (p) => {
    paused = p;
    pauseBtn.textContent = paused ? 'Resume' : 'Pause'; pauseBtn.setAttribute('aria-pressed', paused);
    clearTimeout(timer);
    if (paused) video.pause(); else { deepBtn.disabled = false; setHint(null); video.play().catch(() => {}); tick(); }
  };
  pauseBtn.onclick = () => setPaused(!paused);
  deepBtn.onclick = () => readClosely();
  torchBtn.onclick = () => {
    const on = torchBtn.getAttribute('aria-pressed') !== 'true', track = stream && stream.getVideoTracks()[0];
    if (!track) return;
    track.applyConstraints({ advanced: [{ torch: on }] }).then(() => torchBtn.setAttribute('aria-pressed', on)).catch(() => {});
  };
  addBtn.onclick = () => {
    if (!shown) return;
    kept.push({ cells: shown.cells, text: shown.text });
    drawKept();
    addBtn.textContent = 'Added ✓'; setTimeout(() => (addBtn.textContent = 'Add line'), 900);
  };
  doneBtn.onclick = () => { const lines = kept.map((k) => k.cells); close(); onDone(lines); };
  function drawKept() {
    $('.cam-lines', root).innerHTML = kept.map((k, i) => `<li><span>${esc(k.text)}</span><button type="button" class="icon-btn small" data-rm="${i}" aria-label="Remove line ${i + 1}">${icon('trash', 16)}</button></li>`).join('');
    doneBtn.disabled = !kept.length;
  }
  $('.cam-lines', root).onclick = (e) => { const b = e.target.closest('[data-rm]'); if (b) { kept.splice(Number(b.dataset.rm), 1); drawKept(); } };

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
    if (closed || paused) return;
    const t0 = performance.now();
    try { await step(); } catch (e) { console.warn('camera read', e); }
    if (!closed && !paused) timer = setTimeout(tick, Math.max(30, 90 - (performance.now() - t0)));
  }
  async function step() {
    const L = layout();
    if (!L) { setHint('look'); return; }
    // Try a few dot sizes until one fits, then follow it.
    if (!dpSrc || misses > 6) { const guesses = [6, 4.5, 8]; dpSrc = L.sh / guesses[Math.floor(misses / 7) % 3]; if (misses > 20) misses = 0; }
    const k = Math.min(1, WORK / dpSrc);
    const { grey, cw, ch } = grab(L, k);
    const r = await read(grey, cw, ch, { dp: dpSrc * k, light, work: WORK });
    if (closed || paused) return;
    const now = performance.now();
    if (r.ok) {
      misses = 0; lastOk = now;
      dpSrc = 0.7 * dpSrc + 0.3 * (r.dp / k);
      // Which side is the front settles over a few frames (it only changes if the light moves).
      const margin = Math.min(10, r.margin) + 0.5;
      lightVote.x = lightVote.x * 0.85 + Math.cos(r.light) * margin; lightVote.y = lightVote.y * 0.85 + Math.sin(r.light) * margin;
      light = Math.hypot(lightVote.x, lightVote.y) > 20 ? Math.atan2(lightVote.y, lightVote.x) : null;
      // Into the band's own pixels, then combined with the frames before.
      const g = r.geometry;
      const fused = tracker.add(g.cells.map((c) => ({ x: c.x / k, bits: c.bits })), g.C / k, g.rowsY[1] / k, L.sw);
      draw(L, g, k, fused);
      note(Math.max(-30, r.reading.per));
      setHint(r.hint === 'level' || r.hint === 'closer' || r.hint === 'farther' ? r.hint : unclear() ? 'unclear' : null);
    } else {
      misses++;
      lightVote.x *= 0.9; lightVote.y *= 0.9;
      // Nothing readable for a while (moved away, another page): start afresh.
      if (now - lastOk > 1200) { tracker.reset(); clear(); light = null; }
      note(-30);
      setHint(unclear() && r.hint !== 'line' ? 'unclear' : r.hint || 'look');
    }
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
  // Read closely: about a second of frames, each read more thoroughly and at more detail, the front side
  // agreed across all of them, the dots voted on, and the result held on a still picture.
  async function readClosely() {
    if (closed) return;
    clearTimeout(timer); paused = true; deepBtn.disabled = true;
    pauseBtn.textContent = 'Resume'; pauseBtn.setAttribute('aria-pressed', 'true');
    setHint('hold');
    const reads = [];
    for (let i = 0; i < 8 && !closed; i++) {
      const L = layout(); if (!L) break;
      const dp = dpSrc || L.sh / 6, k = Math.min(1, DEEP / dp);
      const { grey, cw, ch } = grab(L, k);
      const r = await read(grey, cw, ch, { dp: dp * k, light, work: DEEP, warps: [0, -0.05, 0.05, -0.1, 0.1, -0.16, 0.16] });
      if (r.ok) { reads.push({ r, k, L }); dpSrc = 0.7 * dp + 0.3 * (r.dp / k); }
      await new Promise((res) => setTimeout(res, 40));
    }
    if (closed || pauseBtn.getAttribute('aria-pressed') !== 'true') return;
    video.pause();
    if (!reads.length) { clear(); setHint('unclear'); return; }
    // The front side most frames agree on, by how sure each was.
    let vote = 0;
    for (const { r } of reads) vote += Math.cos(r.light - reads[0].r.light) > 0 ? r.margin + 0.5 : -(r.margin + 0.5);
    const lead = vote >= 0 ? reads[0].r.light : reads[0].r.light + Math.PI;
    const deep = new LineTracker({ keep: 1 });
    let last = null;
    for (const x of reads) {
      if (Math.cos(x.r.light - lead) < 0) continue; // read with the other side as the front: leave it out
      const g = x.r.geometry;
      deep.add(g.cells.map((c) => ({ x: c.x / x.k, bits: c.bits })), g.C / x.k, g.rowsY[1] / x.k, x.L.sw);
      last = x;
    }
    light = lead; lightVote.x = Math.cos(lead) * 30; lightVote.y = Math.sin(lead) * 30;
    const fused = deep.result();
    if (!last || !fused.slots.length) { clear(); setHint('unclear'); return; }
    draw(last.L, last.r.geometry, last.k, fused);
    setHint('held');
  }
  function clear() {
    const c = marks.getContext('2d'); c.clearRect(0, 0, marks.width, marks.height);
    wordsEl.innerHTML = ''; band.classList.remove('lock');
    shown = null; nowEl.textContent = ''; addBtn.disabled = true;
  }
  // Marks over the line's dots, a line under each word and the word above it, all from the combined reading,
  // placed along the line as this frame found it. The text below shows the same reading.
  function draw(L, g, k, fused) {
    const dpr = window.devicePixelRatio || 1;
    if (marks.width !== Math.round(L.view.width * dpr)) { marks.width = Math.round(L.view.width * dpr); marks.height = Math.round(L.view.height * dpr); }
    const c = marks.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, L.view.width, L.view.height);
    if (!fused.slots.length || !g.cells.length) return;
    const ca = Math.cos(g.angle), sa = Math.sin(g.angle), dp = g.dp / k, x0 = g.cells[0].x / k, y0 = g.cells[0].y / k;
    // A point of a cell whose left column is at x along the line (band pixels) → the screen.
    const at = (x, col, row) => {
      const bx = x + col * dp * ca - row * dp * sa, by = y0 + (x - x0) * Math.tan(g.angle) + col * dp * sa + row * dp * ca;
      return { x: L.bx + bx * L.s, y: L.by + by * L.s };
    };
    const accent = getComputedStyle(root).getPropertyValue('--cam-mark').trim() || '#5b9bea';
    c.fillStyle = accent; c.strokeStyle = 'rgba(255,255,255,.85)'; c.lineWidth = 1;
    const rad = Math.max(2, dp * L.s * 0.16);
    for (const sl of fused.slots) {
      c.globalAlpha = sl.sure > 0.85 ? 1 : 0.45; // dots still in doubt are fainter
      for (let col = 0; col < 2; col++) for (let row = 0; row < 3; row++) {
        if (!(sl.bits >> (row + 3 * col) & 1)) continue;
        const p = at(sl.x, col, row); c.beginPath(); c.arc(p.x, p.y, rad, 0, 7); c.fill(); c.stroke();
      }
    }
    c.globalAlpha = 1;
    const reading = readBraille(fused.cells)[0] || null;
    const words = wordsOf([...fused.cells], reading);
    c.strokeStyle = accent; c.lineWidth = 2; c.lineCap = 'round';
    let html = '';
    for (const w of words) {
      const a = at(fused.slots[w.from].x, -0.45, 2.7), b = at(fused.slots[w.to].x, 1.45, 2.7);
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
      const top = at(fused.slots[w.from].x, -0.45, -0.75);
      if (w.text) html += `<span class="cam-w" style="left:${top.x.toFixed(1)}px;top:${top.y.toFixed(1)}px">${esc(w.text)}</span>`;
    }
    wordsEl.innerHTML = html;
    const settled = fused.frames >= 3 && fused.slots.every((sl) => sl.sure > 0.7);
    band.classList.toggle('lock', settled);
    const text = reading ? reading.text : '';
    if (!shown || shown.cells !== fused.cells) { shown = { cells: fused.cells, text }; nowEl.textContent = text; }
    addBtn.disabled = !text;
  }

  if (!navigator.mediaDevices?.getUserMedia) { fail('This browser can’t use the camera here.'); return close; }
  navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } })
    .then((s) => {
      if (closed) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s; video.srcObject = s;
      const track = s.getVideoTracks()[0], caps = track.getCapabilities ? track.getCapabilities() : {};
      if (caps.focusMode && caps.focusMode.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      if (caps.torch) torchBtn.hidden = false;
      video.play().catch(() => {});
      setHint('look');
      video.addEventListener('loadeddata', () => tick(), { once: true });
    })
    .catch((e) => fail(e && e.name === 'NotAllowedError' ? 'Camera access was blocked. Allow the camera for this site in your browser settings, then try again.' : 'No camera could be opened.'));
  function fail(msg) { setHint(null); $('.cam-view', root).insertAdjacentHTML('beforeend', `<p class="cam-fail">${esc(msg)}</p>`); }
  return close;
}
export const closeCamera = () => { if (active) active(); };
