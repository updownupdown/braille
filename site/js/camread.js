// Reads one line of embossed braille from a greyscale picture (the camera's guide band). No DOM, so Node tests run it.
//
// How: light falling across the page makes every raised dot a bright lobe beside a dark lobe, and every dent
// (a dot from the other side of an interpoint page) the mirror of that. The picture is evened out, then compared
// with a small "bright here, dark there" pattern turned to the light's direction: a strong match one way is a dot
// of one side, the other way a dot of the other side. Dots of one side are fitted to a braille line (three rows,
// cells of two columns) and read into cells; the side that reads as better English is the front.
import { readBraille } from './readbraille.js';

const BLANK = '⠀';
// A dot position read above this share of the dot threshold, but below it, is a faint dot: maybe a poorly
// embossed one. It never counts as a dot, but can settle which word was meant.
let FAINT = 0.5;
export const setFaint = (f) => { FAINT = f; };

// Scratch buffer pool (single-threaded per worker/tab) avoids allocating large typed arrays every frame.
const POOL = new Map();
function buf(key, len, Ctor = Float32Array) {
  let b = POOL.get(key);
  if (!b || b.length < len) POOL.set(key, b = new Ctor(len));
  return b.length === len ? b : b.subarray(0, len);
}

// One pass of a box filter of radius r along every row, edges repeating the last pixel. A running sum, so the
// cost doesn't depend on r. Explicit edge/interior loops avoid per-row closures and clamping in the hot loop.
function boxRows(src, dst, w, h, r) {
  const k = 1 / (2 * r + 1), w1 = w - 1;
  if (w > 2 * r + 2) {
    const r1 = r + 1, end = w - r - 1;
    for (let o = 0, lim = w * h; o < lim; o += w) {
      const s0 = src[o], sLast = src[o + w1];
      let acc = s0 * (r + 1);
      for (let i = 1; i <= r; i++) acc += src[o + i];
      let i = 0;
      for (; i <= r; i++) { dst[o + i] = acc * k; acc += src[o + i + r1] - s0; }
      for (; i < end; i++) { dst[o + i] = acc * k; acc += src[o + i + r1] - src[o + i - r]; }
      for (; i < w; i++) { dst[o + i] = acc * k; acc += sLast - src[o + i - r]; }
    }
  } else {
    for (let o = 0, lim = w * h; o < lim; o += w) {
      let acc = 0;
      for (let i = -r; i <= r; i++) acc += src[o + (i < 0 ? 0 : i > w1 ? w1 : i)];
      for (let i = 0; i < w; i++) {
        dst[o + i] = acc * k;
        const a = i + r + 1, b = i - r;
        acc += src[o + (a > w1 ? w1 : a)] - src[o + (b < 0 ? 0 : b)];
      }
    }
  }
}
// The same down the columns, a whole row at a time (memory in order, which is much quicker than column by column).
function boxCols(src, dst, w, h, r) {
  const acc = buf('colAcc', w), k = 1 / (2 * r + 1), h1 = h - 1;
  acc.fill(0);
  for (let i = -r; i <= r; i++) {
    const o = (i < 0 ? 0 : i > h1 ? h1 : i) * w;
    for (let x = 0; x < w; x++) acc[x] += src[o + x];
  }
  if (h > 2 * r + 2) {
    const r1 = r + 1, end = h - r - 1, oLast = h1 * w;
    let y = 0;
    for (; y <= r; y++) {
      const o = y * w, add = (y + r1) * w;
      for (let x = 0; x < w; x++) { dst[o + x] = acc[x] * k; acc[x] += src[add + x] - src[x]; }
    }
    for (; y < end; y++) {
      const o = y * w, add = (y + r1) * w, sub = (y - r) * w;
      for (let x = 0; x < w; x++) { dst[o + x] = acc[x] * k; acc[x] += src[add + x] - src[sub + x]; }
    }
    for (; y < h; y++) {
      const o = y * w, sub = (y - r) * w;
      for (let x = 0; x < w; x++) { dst[o + x] = acc[x] * k; acc[x] += src[oLast + x] - src[sub + x]; }
    }
  } else {
    for (let y = 0; y < h; y++) {
      const o = y * w, ya = y + r + 1, ys = y - r;
      const add = (ya > h1 ? h1 : ya) * w, sub = (ys < 0 ? 0 : ys) * w;
      for (let x = 0; x < w; x++) { dst[o + x] = acc[x] * k; acc[x] += src[add + x] - src[sub + x]; }
    }
  }
}
// Close to a Gaussian blur of sigma s: box passes each way (pass 0 reads src directly without an extra copy).
function blur(src, w, h, s, outKey = 'blurA', tmpKey = 'blurB', passes = 2) {
  const n = w * h, r = Math.max(1, Math.round((Math.sqrt((12 * s * s) / passes + 1) - 1) / 2));
  const a = buf(outKey, n), b = buf(tmpKey, n);
  boxRows(src, b, w, h, r);
  boxCols(b, a, w, h, r);
  for (let p = 1; p < passes; p++) { boxRows(a, b, w, h, r); boxCols(b, a, w, h, r); }
  return a;
}
// Divide out the slowly changing lighting across the picture: wide blur on a coarse grid, bilinearly spread back
// and normalized into f = g / (bg + 1) - 1 in a single pass (no full-size intermediate bg buffer).
function normalizeBg(src, w, h, s, out) {
  const q = Math.max(1, Math.floor(s / 3));
  if (q === 1) {
    const bg = blur(src, w, h, s, 'bgOut', 'bgTmp', 2);
    for (let i = 0; i < out.length; i++) out[i] = src[i] / (bg[i] + 1) - 1;
    return out;
  }
  const cw = Math.ceil(w / q), ch = Math.ceil(h / q), c = buf('bgC', cw * ch);
  c.fill(0);
  for (let y = 0; y < h; y++) {
    const cy = ((y / q) | 0) * cw, o = y * w;
    for (let x = 0; x < w; x++) c[cy + ((x / q) | 0)] += src[o + x];
  }
  for (let y = 0; y < ch; y++) {
    const qy = Math.min(q, h - y * q), cy = y * cw;
    for (let x = 0; x < cw; x++) c[cy + x] /= qy * Math.min(q, w - x * q);
  }
  const cb = blur(c, cw, ch, s / q, 'bgCb', 'bgCbTmp', 2);
  const xi = buf('bgXi', w, Int32Array), xf = buf('bgXf', w);
  const invQ = 1 / q, maxU = cw - 1.001, maxV = ch - 1.001;
  for (let x = 0; x < w; x++) {
    let u = (x + 0.5) * invQ - 0.5;
    if (u < 0) u = 0; else if (u > maxU) u = maxU;
    xi[x] = u | 0; xf[x] = u - xi[x];
  }
  for (let y = 0; y < h; y++) {
    let v = (y + 0.5) * invQ - 0.5;
    if (v < 0) v = 0; else if (v > maxV) v = maxV;
    const y0 = v | 0, fy = v - y0, fy1 = 1 - fy, r0 = y0 * cw, r1 = r0 + cw, o = y * w;
    for (let x = 0; x < w; x++) {
      const j = xi[x], fx = xf[x], fx1 = 1 - fx;
      const bg = (cb[r0 + j] * fx1 + cb[r0 + j + 1] * fx) * fy1 + (cb[r1 + j] * fx1 + cb[r1 + j + 1] * fx) * fy;
      out[o + x] = src[o + x] / (bg + 1) - 1;
    }
  }
  return out;
}
function sample(img, w, h, x, y) {
  if (x < 0) x = 0; else if (x > w - 1.001) x = w - 1.001;
  if (y < 0) y = 0; else if (y > h - 1.001) y = h - 1.001;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
  return (img[i] * (1 - fx) + img[i + 1] * fx) * (1 - fy) + (img[i + w] * (1 - fx) + img[i + w + 1] * fx) * fy;
}
// The direction (mod 180°) along which the slopes of B across ±r are peakiest (4th-power mean: a few strong dots
// win over gentle shading), computed directly on stride-2 samples of B without allocating full gx/gy arrays.
// Extreme gradient outliers (specular glare bars or bold printed letters at the edges of a sign) are capped.
function lightAngle(B, w, h, r, around = null) {
  const r0 = Math.max(1, Math.floor(r)), r1 = r0 + 1, t = Math.max(0, r - r0), m = Math.max(2, Math.ceil(r));
  const rw0 = r0 * w, rw1 = r1 * w, k0 = 0.5 * (1 - t), k1 = 0.5 * t, frac = t >= 1e-4;
  // Robust magnitude cap from a stride-4 scan (98.5th percentile × 2.2) so glare bars don't dominate x^4.
  const mags = buf('laMag', ((h >> 2) + 2) * ((w >> 2) + 2));
  let nm = 0, mx = 0;
  for (let y = m; y < h - m; y += 4) for (let x = m, i = y * w + m; x < w - m; x += 4, i += 4) {
    const p = frac ? (B[i + r0] - B[i - r0]) * k0 + (B[i + r1] - B[i - r1]) * k1 : (B[i + r0] - B[i - r0]) * 0.5;
    const q = frac ? (B[i + rw0] - B[i - rw0]) * k0 + (B[i + rw1] - B[i - rw1]) * k1 : (B[i + rw0] - B[i - rw0]) * 0.5;
    const m2 = Math.sqrt(p * p + q * q);
    mags[nm++] = m2; if (m2 > mx) mx = m2;
  }
  let cap2 = Infinity;
  if (nm > 16 && mx > 0) {
    const cap = quantile(mags.subarray(0, nm), 0.985, 1) * 2.2;
    if (cap > 0) cap2 = cap * cap;
  }
  let a = 0, b = 0, c = 0, d = 0, e = 0;
  const yMid = h * 0.5, invH = 2 / Math.max(1, h);
  for (let y = m; y < h - m; y += 2) {
    const dy = (y - yMid) * invH, wy = 1 - 0.45 * dy * dy;
    for (let x = m, i = y * w + m; x < w - m; x += 2, i += 2) {
      let p = frac ? (B[i + r0] - B[i - r0]) * k0 + (B[i + r1] - B[i - r1]) * k1 : (B[i + r0] - B[i - r0]) * 0.5;
      let q = frac ? (B[i + rw0] - B[i - rw0]) * k0 + (B[i + rw1] - B[i - rw1]) * k1 : (B[i + rw0] - B[i - rw0]) * 0.5;
      const m2 = p * p + q * q;
      if (m2 > cap2) { const sc = Math.sqrt(cap2 / m2); p *= sc; q *= sc; }
      const p2 = p * p, q2 = q * q;
      a += wy * p2 * p2; b += wy * p2 * p * q; c += wy * p2 * q2; d += wy * p * q * q2; e += wy * q2 * q2;
    }
  }
  const deg = Math.PI / 180;
  const start = around == null ? 0 : -12, end = around == null ? 179 : 12, base = around == null ? 0 : around;
  let best = -Infinity, th = 0;
  for (let ang = start; ang <= end; ang++) {
    const rad = base + ang * deg, co = Math.cos(rad), si = Math.sin(rad), c2 = co * co, s2 = si * si;
    const v = c2 * c2 * a + 4 * c2 * co * si * b + 6 * c2 * s2 * c + 4 * co * s2 * si * d + s2 * s2 * e;
    if (v > best) { best = v; th = rad; }
  }
  return th;
}
// The matched filter along light angle th: positive where the bright lobe is on the side the light comes from,
// computed directly from B into a single output buffer without intermediate gx/gy arrays.
function directionalResponse(B, w, h, r, th) {
  const out = buf('respR', w * h);
  out.fill(0);
  const r0 = Math.max(1, Math.floor(r)), r1 = r0 + 1, t = Math.max(0, r - r0), m = Math.ceil(r);
  const rw0 = r0 * w, rw1 = r1 * w;
  const cx = -Math.cos(th), sy = -Math.sin(th);
  if (t < 1e-4) {
    for (let y = m; y < h - m; y++) for (let x = m, i = y * w + m; x < w - m; x++, i++) {
      out[i] = cx * (B[i + r0] - B[i - r0]) + sy * (B[i + rw0] - B[i - rw0]);
    }
  } else {
    const cx0 = cx * (1 - t), cx1 = cx * t, sy0 = sy * (1 - t), sy1 = sy * t;
    for (let y = m; y < h - m; y++) for (let x = m, i = y * w + m; x < w - m; x++, i++) {
      out[i] = cx0 * (B[i + r0] - B[i - r0]) + cx1 * (B[i + r1] - B[i - r1])
        + sy0 * (B[i + rw0] - B[i - rw0]) + sy1 * (B[i + rw1] - B[i - rw1]);
    }
  }
  return out;
}
// The q-quantile of |arr| (every stride-th value), from a 2048-bin histogram: no sorting.
const HIST = new Uint32Array(2048);
function quantile(arr, q, stride = 1) {
  let mx = 0, n = 0;
  for (let i = 0; i < arr.length; i += stride) { const v = arr[i] < 0 ? -arr[i] : arr[i]; if (v > mx) mx = v; n++; }
  if (!mx || !n) return 0;
  HIST.fill(0);
  const k = 2047 / mx;
  for (let i = 0; i < arr.length; i += stride) { const v = arr[i]; HIST[((v < 0 ? -v : v) * k) | 0]++; }
  const want = Math.min(n - 1, Math.floor(q * n));
  for (let b = 0, c = 0; b < 2048; b++) { c += HIST[b]; if (c > want) return (b + 0.5) / k; }
  return mx;
}
// Points where |r| is above thr and the largest within `rad` pixels across and down.
function peaks(r, w, h, thr, rad) {
  const out = [], R = Math.max(1, Math.round(rad)), nthr = -thr;
  for (let y = 1; y < h - 1; y++) {
    const rowOff = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = rowOff + x, v = r[i];
      if (v < thr && v > nthr) continue;
      const a = v < 0 ? -v : v, na = -a;
      const l = r[i - 1], ri = r[i + 1], u = r[i - w], dn = r[i + w];
      if (l > a || l < na || ri > a || ri < na || u > a || u < na || dn > a || dn < na) continue;
      let top = true;
      const y0 = y > R ? y - R : 0, y1 = y + R < h ? y + R : h - 1;
      const x0 = x > R ? x - R : 0, x1 = x + R < w ? x + R : w - 1;
      for (let yy = y0; yy <= y1 && top; yy++) {
        const row = yy * w;
        for (let xx = x0; xx <= x1; xx++) { const val = r[row + xx]; if (val > a || val < na) { top = false; break; } }
      }
      if (top) out.push({ x, y, v, a });
    }
  }
  return out;
}
// The points within r of (x, y), looked up in square buckets of side b.
function buckets(pts, b) {
  const map = new Map(), key = (i, j) => i * 65536 + j;
  for (const p of pts) { const k = key(Math.floor(p.x / b), Math.floor(p.y / b)); let a = map.get(k); if (!a) map.set(k, a = []); a.push(p); }
  return (x, y, r) => {
    const out = [], r2 = r * r;
    for (let i = Math.floor((x - r) / b); i <= Math.floor((x + r) / b); i++) for (let j = Math.floor((y - r) / b); j <= Math.floor((y + r) / b); j++) {
      const a = map.get(key(i, j)); if (a) for (const p of a) { const dx = p.x - x, dy = p.y - y; if (dx * dx + dy * dy < r2) out.push(p); }
    }
    return out;
  };
}
const unrot = (x, y, a) => { const c = Math.cos(a), s = Math.sin(a); return { x: c * x - s * y, y: s * x + c * y }; };

// The tilt that lines the dots up into the sharpest rows (coarse-to-fine, array histogram, hoisted trig).
function fitAngle(P, dp, maxDeg = 8) {
  const invBin = 12 / dp, n = P.length;
  const px = buf('faX', n), py = buf('faY', n);
  for (let i = 0; i < n; i++) { px[i] = P[i].x; py[i] = P[i].y; }
  const hist = buf('faH', 4096, Int32Array), touched = buf('faT', n, Int32Array);
  const scoreDeg = (d) => {
    const a = (d * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
    let nt = 0;
    for (let i = 0; i < n; i++) {
      const k = (Math.floor((-si * px[i] + co * py[i]) * invBin) + 2048) & 4095;
      if (hist[k] === 0) touched[nt++] = k;
      hist[k]++;
    }
    let s = 0;
    for (let i = 0; i < nt; i++) { const k = touched[i], v = hist[k]; s += v * v; hist[k] = 0; }
    return s;
  };
  // Coarse sweep at 1°, then refine at 0.25° around the top 2 peaks.
  const coarse = [];
  for (let d = -maxDeg; d <= maxDeg + 1e-9; d += 1) coarse.push({ d, s: scoreDeg(d) });
  coarse.sort((a, b) => b.s - a.s);
  let best = { s: -1, d: 0 };
  for (const c of coarse.slice(0, 2)) {
    const lo = Math.max(-maxDeg, c.d - 1), hi = Math.min(maxDeg, c.d + 1);
    for (let d = lo; d <= hi + 1e-9; d += 0.25) {
      const s = scoreDeg(d);
      if (s > best.s) best = { s, d };
    }
  }
  return (best.d * Math.PI) / 180;
}
// Row positions: peaks of a smoothed histogram of the dots' heights, at least 0.6 dot pitch apart.
function rowsOf(ys, dp) {
  if (!ys.length) return [];
  const lo = Math.floor(Math.min(...ys)), n = Math.ceil(Math.max(...ys)) - lo + 1, h = new Float32Array(n);
  for (const y of ys) h[Math.round(y) - lo]++;
  const win = Math.max(1, Math.round(dp * 0.15)), sm = new Float32Array(n);
  for (let i = 0; i < n; i++) { let v = 0; for (let j = -win; j <= win; j++) if (i + j >= 0 && i + j < n) v += h[i + j]; sm[i] = v; }
  const order = [...sm.keys()].sort((a, b) => sm[b] - sm[a]), rows = [];
  for (const i of order) {
    if (sm[i] < 2) break;
    if (rows.every((r) => Math.abs(i - r) > dp * 0.6)) rows.push(i);
  }
  // Each row at the mean height of the dots near it.
  return rows.sort((a, b) => a - b).map((r) => { const near = ys.filter((y) => Math.abs(y - lo - r) < dp * 0.35); return near.length ? near.reduce((a, b) => a + b) / near.length : r + lo; });
}
// Three evenly spaced rows make a braille line. On a short isolated sign (<=3 candidate rows) where one row has
// only a single dot (e.g. "MEN"), recover the missing row if a dot sits right on it.
function linesOf(rows, dp, ys = null) {
  const out = [];
  for (let i = 0; i + 2 < rows.length; i++) {
    const d1 = rows[i + 1] - rows[i], d2 = rows[i + 2] - rows[i + 1];
    if (Math.abs(d1 - d2) < dp * 0.3 && d1 > 0.7 * dp && d1 < 1.4 * dp) out.push([rows[i], rows[i + 1], rows[i + 2]]);
  }
  if (!out.length && ys && rows.length === 2) {
    const hasDot = (y) => ys.some((v) => Math.abs(v - y) < dp * 0.3);
    const gap = rows[1] - rows[0];
    if (gap > 1.6 * dp && gap < 2.6 * dp) {
      const mid = (rows[0] + rows[1]) * 0.5;
      if (hasDot(mid)) out.push([rows[0], mid, rows[1]]);
    } else if (gap > 0.75 * dp && gap < 1.35 * dp) {
      if (hasDot(rows[1] + gap)) out.push([rows[0], rows[1], rows[1] + gap]);
      if (hasDot(rows[0] - gap)) out.push([rows[0] - gap, rows[0], rows[1]]);
    }
  }
  return out;
}
// Cell pitch C and the left edge x0 that put the most dots in a cell's left or right column.
function fitCols(xs, dp, G = {}) {
  // Across the line the dots can be further apart than down it (a phone leaning back squashes the rows),
  // or tighter on closely set books, and the ratio C/dx varies from ~2.4 (Marburg) to ~2.85 (US/ADA/slate).
  // Coarse-to-fine search over C with reused typed-array buffers scores every left edge in O(nb).
  const lo = G.clo ?? 2.05, hi = G.chi ?? 3.45, step = dp / 16, cpen = G.cpen ?? 0.025;
  const maxNb = Math.max(16, Math.ceil((hi * dp) / step) + 4);
  const ring = buf('fcRing', maxNb), pre = buf('fcPre', 2 * maxNb + 2);
  let best = { s: -Infinity, C: 2.45 * dp, x0: 0, dx: dp };
  const evalC = (C) => {
    const nb = Math.max(8, Math.round(C / step)), bw = C / nb, invBw = 1 / bw;
    ring.fill(0, 0, nb);
    for (let i = 0; i < xs.length; i++) {
      let m = xs[i] % C; if (m < 0) m += C;
      ring[(m * invBw | 0) % nb]++;
    }
    pre[0] = 0;
    for (let i = 0; i < 2 * nb; i++) pre[i + 1] = pre[i] + ring[i % nb];
    const tol = Math.max(dp * 0.22, C * 0.09), tw = Math.max(0, Math.round(tol * invBw - 0.5)), spanW = 2 * tw + 1;
    // Narrower-than-normal cells (C < 2.3·dp) are rare and risk splitting cells; wider cells (leaning phone,
    // ADA signs, slates) are common, so penalise below 2.45·dp more strongly than above it.
    const cpenLo = G.cpen ?? 0.025, cpenHi = G.cpen ?? 0.012;
    const pen = (C < 2.45 * dp ? cpenLo : cpenHi) * Math.abs(C - 2.45 * dp) / (dp / 40);
    // Try standard Marburg/UEB ratio (2.45) and wider ADA/NLS/slate ratio (2.85, slight tie-break preference for 2.45).
    const dx1 = C / 2.45, db1 = Math.round(dx1 * invBw);
    const dx2 = C / 2.85, db2 = Math.round(dx2 * invBw);
    const try2 = db2 !== db1;
    let bestC = { s: -Infinity, C, x0: 0, dx: dx1 };
    for (let b = 0; b < nb; b++) {
      let a0 = b - tw; if (a0 < 0) a0 += nb;
      const w0 = pre[a0 + spanW] - pre[a0];
      let a1 = b + db1 - tw; if (a1 < 0) a1 += nb; else if (a1 >= nb) a1 -= nb;
      const s1 = w0 + (pre[a1 + spanW] - pre[a1]) - pen;
      if (s1 > bestC.s) bestC = { s: s1, C, x0: (b + 0.5) * bw, dx: dx1 };
      if (try2) {
        let a2 = b + db2 - tw; if (a2 < 0) a2 += nb; else if (a2 >= nb) a2 -= nb;
        const s2 = w0 + (pre[a2 + spanW] - pre[a2]) - pen - 0.15;
        if (s2 > bestC.s) bestC = { s: s2, C, x0: (b + 0.5) * bw, dx: dx2 };
      }
    }
    return bestC;
  };
  // Coarse sweep at dp/16, then fine sweep at dp/40 around the top 2 pitches.
  const coarse = [];
  for (let C = lo * dp; C < hi * dp; C += dp / 16) coarse.push(evalC(C));
  coarse.sort((a, b) => b.s - a.s);
  for (const cand of coarse.slice(0, 2)) {
    const cLo = Math.max(lo * dp, cand.C - dp / 12), cHi = Math.min(hi * dp, cand.C + dp / 12);
    for (let C = cLo; C <= cHi; C += dp / 40) {
      const r = evalC(C);
      if (r.s > best.s) best = r;
    }
  }
  return best;
}
// The cells of one line of dots (rotated coordinates), from the first dot's cell to the last.
function readCells(Q, rows, dp, C, x0, dx = dp, bend = null) {
  const bits = new Map(), used = [];
  for (const p of Q) {
    const px = bend ? p.x - bend.x(p.x) : p.x;
    let ri = 0, bestDy = Infinity;
    for (let i = 0; i < 3; i++) {
      const dy = Math.abs(p.y - (rows[i] + (bend ? bend.y(px, i) : 0)));
      if (dy < bestDy) { bestDy = dy; ri = i; }
    }
    if (bestDy > dp * 0.35) continue;
    const k = Math.floor((px - x0 + dp * 0.3) / C), off = px - x0 - k * C;
    let ci;
    if (Math.abs(off) < dx * 0.38) ci = 0; else if (Math.abs(off - dx) < dx * 0.42) ci = 1; else continue;
    bits.set(k, (bits.get(k) || 0) | (1 << (ri + 3 * ci)));
    used.push({ ...p, k, ri, ci });
  }
  if (!bits.size) return { cells: [], used };
  const ks = [...bits.keys()], k0 = Math.min(...ks), k1 = Math.max(...ks), cells = [];
  for (let k = k0; k <= k1; k++) cells.push({ k, bits: bits.get(k) || 0 });
  return { cells, used };
}
const uni = (cells) => cells.map((c) => String.fromCharCode(0x2800 + c.bits)).join('');

// One side's dots → the braille line nearest the band's middle (or the line we were already following, lineY).
function lineOf(P, dp, yMid, W = Infinity, at = null, G = {}, all = false, lineY = null) {
  if (P.length < 4) return null;
  const a = fitAngle(P, dp), ca = Math.cos(a), sa = Math.sin(a);
  const Q = P.map((p) => ({ x: ca * p.x + sa * p.y, y: -sa * p.x + ca * p.y, a: p.a, v: p.v, src: p }));
  const ys = Q.map((q) => q.y);
  const rows = rowsOf(ys, dp);
  const mid = ca * yMid; // close enough for small tilts
  const prev = lineY != null ? ca * lineY : null;
  let lines = linesOf(rows, dp, ys);
  if (!lines.length) return null;
  const count = (l) => Q.filter((q) => l.some((y) => Math.abs(q.y - y) < dp * 0.35)).length;
  if (all) {
    // Every line in view (best supported first, not overlapping), for judging which side is the front.
    const out = [], taken = [];
    for (const l of lines.slice().sort((p, q) => count(q) - count(p))) {
      if (taken.some((t) => Math.abs(t - l[1]) < 2.2 * dp)) continue;
      taken.push(l[1]);
      const r = readLineAt(Q, l, a, dp, W, at, G); if (r) out.push(r);
    }
    return out;
  }
  // The line with the most dots, favouring the band's middle — and sticking to the previously tracked line (prev)
  // while it stays in the band so a slight vertical drift doesn't snap to the line above or below.
  const weight = (l) => {
    const center = Math.exp(-(((l[1] - mid) / (1.5 * dp)) ** 2));
    const sticky = prev != null ? 1.15 * Math.exp(-(((l[1] - prev) / (1.2 * dp)) ** 2)) : 0;
    return count(l) * (center + sticky);
  };
  const L = lines.reduce((b, l) => (weight(l) > weight(b) ? l : b));
  return readLineAt(Q, L, a, dp, W, at, G);
}
// Least squares: the weights c that make Σ c_i·f_i(p) closest to p.r over the points (normal equations).
function lsq(pts, fs) {
  const n = fs.length, A = Array.from({ length: n }, () => new Float64Array(n + 1));
  for (const p of pts) { const f = fs.map((g) => g(p)); for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) A[i][j] += f[i] * f[j]; A[i][n] += f[i] * p.r; } }
  for (let i = 0; i < n; i++) A[i][i] += 1e-6 * pts.length; // a touch of damping keeps a poorly spread set solvable
  for (let c = 0; c < n; c++) {
    let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    if (Math.abs(A[c][c]) < 1e-12) return new Array(n).fill(0);
    for (let r = 0; r < n; r++) if (r !== c) { const k = A[r][c] / A[c][c]; for (let j = c; j <= n; j++) A[r][j] -= k * A[c][j]; }
  }
  return A.map((row, i) => row[n] / row[i]);
}
// A bent page or a phone held at a slant moves the dots gradually off the straight grid along the line: how
// far (across and down, as smooth curves along the line) from the dots the grid did catch.
function bendOf(used, x0, C, dx, L, m, span, dp, maxShift = 0.5) {
  const none = { x: () => 0, y: () => 0 };
  if (used.length < 10) return none;
  const t = (x) => (x - m) / span;
  const px = used.map((u) => ({ t: t(u.x), ri: u.ri, r: u.x - (x0 + u.k * C + u.ci * dx) }));
  const py = used.map((u) => ({ t: t(u.x), ri: u.ri, r: u.y - L[u.ri] }));
  const fx = [() => 1, (p) => p.t, (p) => p.t * p.t], fy = [() => 1, (p) => p.t, (p) => p.t * p.t, (p) => (p.ri - 1) * p.t];
  let cx = [0, 0, 0], cy = [0, 0, 0, 0];
  for (let round = 0; round < 2; round++) {
    const ex = (p) => p.r - fx.reduce((a, f, i) => a + cx[i] * f(p), 0), ey = (p) => p.r - fy.reduce((a, f, i) => a + cy[i] * f(p), 0);
    const lim = dp * (round ? 0.22 : 0.45);
    const ux = px.filter((p) => Math.abs(ex(p)) < lim), uy = py.filter((p) => Math.abs(ey(p)) < lim);
    if (ux.length < 8 || uy.length < 8) break;
    cx = lsq(ux, fx); cy = lsq(uy, fy);
  }
  const lim = maxShift * dp;
  const clamp = (v) => (v < -lim ? -lim : v > lim ? lim : v);
  return {
    x: (x) => { const q = t(x); return clamp(cx[0] + cx[1] * q + cx[2] * q * q); },
    y: (x, ri) => { const q = t(x); return clamp(cy[0] + cy[1] * q + cy[2] * q * q + cy[3] * (ri - 1) * q); },
  };
}
function readLineAt(Q, L, a, dp, W, at, G) {
  const dpl = (L[2] - L[0]) / 2;
  const sel = Q.filter((q) => q.y > L[0] - dpl * 0.45 && q.y < L[2] + dpl * 0.45);
  if (sel.length < 3) return null;
  // Seen at a slant the cells get gradually wider or narrower along the line: allow for that with a gentle
  // stretch u = x + b(x - m)² of the line's x, and keep the stretch that fits the cells best.
  const xs0 = sel.map((q) => q.x), xMin = Math.min(...xs0), xMax = Math.max(...xs0), m = (xMin + xMax) / 2, span = Math.max(1, xMax - xMin);
  let fit = null;
  for (const t of G.warps ?? [0, -0.06, 0.06, -0.12, 0.12]) {
    const b = t / span, f = fitCols(b ? xs0.map((x) => x + b * (x - m) ** 2) : xs0, dpl, G);
    if (!fit || f.s > fit.s + 0.5) fit = { ...f, b };
  }
  let { C, x0, dx, b } = fit;
  const warp = (x) => (b ? x + b * (x - m) ** 2 : x);
  const unwarp = (u) => (b ? m + (-1 + Math.sqrt(Math.max(0, 1 - 4 * b * (m - u)))) / (2 * b) : u);
  const selW = b ? sel.map((q) => ({ ...q, x: warp(q.x) })) : sel;
  let { cells, used } = readCells(selW, L, dpl, C, x0, dx);
  // Refine intra-cell column spacing dx directly from matched dots (handles Marburg, NLS, ADA signs, and slates).
  if (used.length >= 6) {
    const r0 = [], r1 = [];
    for (const u of used) {
      const off = u.x - (x0 + u.k * C);
      if (u.ci === 0) r0.push(off); else r1.push(off);
    }
    if (r0.length >= 3 && r1.length >= 3) {
      r0.sort((p, q) => p - q); r1.sort((p, q) => p - q);
      const med0 = r0[r0.length >> 1], med1 = r1[r1.length >> 1];
      const dxNew = med1 - med0;
      if (dxNew >= C * 0.28 && dxNew <= C * 0.48) {
        x0 += med0; dx = dxNew;
        ({ cells, used } = readCells(selW, L, dpl, C, x0, dx));
      }
    }
  }
  let bend = { x: () => 0, y: () => 0 };
  if (at && G.grid !== 0 && used.length) {
    if (G.bend !== 0) {
      bend = bendOf(used, x0, C, dx, L, m, span, dpl, 0.55);
      // On longer curved/slanted lines, re-associate dots with the bent grid once so end-of-line dots are captured.
      if (selW.length >= 16) {
        const pass2 = readCells(selW, L, dpl, C, x0, dx, bend);
        if (pass2.used.length >= used.length) {
          cells = pass2.cells; used = pass2.used;
          bend = bendOf(used, x0, C, dx, L, m, span, dpl, 0.8);
        }
      }
    }
    // Read every dot position of the fitted grid from the match itself (dots the peak search missed or misplaced).
    // Smoothly adapt the dot threshold along the line when lighting varies across a curved page or glossy sign.
    const vs = used.map((u) => Math.abs(u.src.v)).sort((p, q) => p - q), ref = vs[vs.length >> 1];
    const gt = G.gt ?? 0.62, j = dpl * (G.jit ?? 0.1);
    const ks = cells.map((c) => c.k);
    const k0 = Math.min(...ks), k1 = Math.max(...ks);
    const inv2Sig2 = 1 / (2 * (3 * C) * (3 * C));
    const localRef = (xw) => {
      if (used.length < 8) return ref;
      let num = ref * 1.5, den = 1.5;
      for (let i = 0; i < used.length; i++) {
        const u = used[i], dxu = u.x - xw;
        if (dxu > 7 * C || dxu < -7 * C) continue;
        const w = Math.exp(-dxu * dxu * inv2Sig2);
        num += w * Math.abs(u.src.v); den += w;
      }
      const r = num / den;
      return r < ref * 0.5 ? ref * 0.5 : r > ref * 1.45 ? ref * 1.45 : r;
    };
    const ca = Math.cos(a), sa = Math.sin(a);
    cells = [];
    for (let k = k0; k <= k1; k++) {
      const T = localRef(x0 + k * C) * gt;
      let bits = 0, faint = 0; const vals = G.vals ? [] : null;
      for (let ci = 0; ci < 2; ci++) for (let ri = 0; ri < 3; ri++) {
        const xw = x0 + k * C + ci * dx, x = unwarp(xw + bend.x(xw)), y = L[ri] + bend.y(xw, ri);
        let v = -Infinity;
        for (let ox = -1; ox <= 1; ox++) {
          const sx = x + ox * j;
          for (let oy = -1; oy <= 1; oy++) {
            const sy = y + oy * j;
            const val = at(ca * sx - sa * sy, sa * sx + ca * sy);
            if (val > v) v = val;
          }
        }
        if (vals) vals[ri + 3 * ci] = v / ref;
        if (v > T) bits |= 1 << (ri + 3 * ci);
        else if (v > T * FAINT) faint |= 1 << (ri + 3 * ci); // some sign of a dot, too weak to count
      }
      cells.push({ k, bits, faint, vals });
    }
  }
  // A cell cut by the edge of the picture would be misread: leave it (and any blank cells beside it) out.
  const xAt = (k, ci = 0) => { const xw = x0 + k * C + ci * dx; return unwarp(xw + bend.x(xw)); }, yAt = (k, ri) => L[ri] + bend.y(x0 + k * C, ri);
  const edge = (G.edge ?? 0.25) * dpl, left = (c) => xAt(c.k), inside = (c) => left(c) > edge && xAt(c.k, 1) < W - edge;
  while (cells.length && (!inside(cells[0]) || !cells[0].bits)) cells.shift();
  while (cells.length && (!inside(cells[cells.length - 1]) || !cells[cells.length - 1].bits)) cells.pop();
  if (!cells.length) return null;
  return { fitS: fit.s, nUsed: used.length, angle: a, rows: L, dp: dpl, C, x0, dx, xAt, yAt, cells, used, n: sel.length };
}
function bestReading(str) {
  const s = str.replace(/^⠀+|⠀+$/g, '');
  if (!s) return null;
  const r = readBraille(s)[0];
  if (!r) return null;
  const ws = s.split(/⠀+/), words = ws.length;
  // How much of the line reads as real words: cells in words with a word reading count for, others against
  // (words cut by the band's edges are left out when there are others).
  let good = 0, all = 0;
  ws.forEach((wd, i) => {
    const n = [...wd].length * (i === 0 || i === ws.length - 1 ? 0.5 : 1), top = readBraille(wd)[0];
    all += n; if (top && top.score >= 16) good += n;
  });
  return { ...r, cells: s, per: r.score / words, eng: all ? (2 * good - all) / all : -1 };
}

/**
 * Read the braille line in a greyscale picture.
 * img: Float32Array or Uint8ClampedArray of w*h brightness values; dp: expected dot spacing in pixels (a guess
 * from the guide band); light: angle in radians the light was last found to come from (optional, keeps the
 * front side steady between frames).
 * Returns { ok, hint, dp, light, contrast, front: {cells, text, reading, geometry}, dots } in picture pixels.
 * G (for tests and tuning): gt / jit (grid reading threshold and search), warps, clo / chi / cpen (cell pitch
 * search), ctx (judge the side by every line in view), retry, grid, ghost / ghostA (drop false dots between
 * dots of the other side), minC (contrast below which nothing is looked for), minLike (least braille-likeness
 * that counts as a reading).
 */
export function readLine(img, w, h, { dp = h / 4, light = null, lineY = null, rf = 0.17, sf = 0.1, nf = 0.35, tf = 0.35, work = 22, side = 0, ...G } = {}) {
  // Work at about 16–22 px between dots: big enough to see, small enough to be quick.
  const scale = Math.min(1, work / dp);
  let W = w, H = h, g;
  if (scale < 0.95) { ({ g, W, H } = shrink(img, w, h, scale)); }
  else { g = img instanceof Float32Array ? img : Float32Array.from(img); }
  let d = dp * scale;
  const f = buf('normF', W * H);
  normalizeBg(g, W, H, d * (G.bgs ?? 1.2), f);
  const noise = quantile(f, 0.5, 7) + 1e-4;
  let th, rArr, best, contrast, found, near;
  // Detect dots at dot spacing d (can re-run cheaply on the already-normalized f when d is moderately off).
  const detect = (dd) => {
    const B = blur(f, W, H, Math.max(0.8, dd * (G.sg ?? sf)), 'blurA', 'blurB', 2);
    const rr = Math.max(1, dd * (G.rs ?? rf));
    th = lightAngle(B, W, H, rr, light == null ? null : light % Math.PI);
    rArr = directionalResponse(B, W, H, rr, th);
    best = quantile(rArr, 0.995, 3);
    contrast = best / noise;
    found = peaks(rArr, W, H, best * tf, dd * nf);
    near = buckets(found, dd);
    if (G.ghost !== 0) {
      const ux = Math.cos(th), uy = Math.sin(th), tol = dd * 0.3, ga = G.ghostA ?? 1.2;
      const other = (p, s) => near(p.x + s * ux, p.y + s * uy, tol).some((q) => q.v * p.v < 0 && q.a > p.a * ga);
      found = found.filter((p) => { for (const k of [0.5, 0.75, 1]) { const s = k * dd; if (other(p, s) && other(p, -s)) return false; } return true; });
    }
  };
  detect(d);
  // The dots' own spacing: use the 35th percentile of nearest-neighbour distances (the median is pulled up
  // toward √2·dp on sparse lines with many diagonal pairs). When the guess was off by much, re-detect at est.
  if (!G.again && found.length >= 8) {
    const nn = [];
    for (const p of found) { let m = Infinity; for (const q of near(p.x, p.y, 1.7 * d)) if (q !== p && q.v * p.v > 0) { const e = Math.hypot(p.x - q.x, p.y - q.y); if (e < m) m = e; } if (m > 0.5 * d && m < 1.7 * d) nn.push(m); }
    if (nn.length >= 6) {
      nn.sort((a, b) => a - b);
      const est = nn[Math.floor(nn.length * 0.35)];
      if (Math.abs(est / d - 1) > 0.12) {
        if (est >= 11 && est <= 28 && est / d >= 0.65 && est / d <= 1.55) { d = est; detect(d); }
        else {
          const savedR = rArr.slice();
          const o = readLine(img, w, h, { dp: est / scale, light, rf, sf, nf, tf, work, side, ...G, again: 1 });
          if (o.ok || o.geometry) return o;
          rArr = savedR;
        }
      }
    }
  }
  const back = (p) => ({ x: p.x / scale, y: p.y / scale });
  const sides = [1, -1].map((sign) => {
    const P = found.filter((p) => p.v * sign > 0).map((p) => ({ x: p.x, y: p.y, a: p.a, v: p.v }));
    const line = lineOf(P, d, H / 2, W, (x, y) => sign * sample(rArr, W, H, x, y), G, false, lineY != null ? lineY * scale : null);
    const reading = line ? bestReading(uni(line.cells)) : null;
    // How much of every line in view reads as words (cells weighted), unless G.ctx is false.
    let ctx = null;
    if (G.ctx) {
      let num = 0, den = 0;
      for (const l of lineOf(P, d, H / 2, W, (x, y) => sign * sample(rArr, W, H, x, y), { ...G, warps: [0] }, true) || []) {
        const rd = bestReading(uni(l.cells)); if (!rd) continue; const n = l.cells.length; num += rd.eng * n; den += n;
      }
      ctx = den ? num / den : -1;
    }
    return { sign, P, line, reading, ctx };
  });
  // The front side: the one that reads as better English; with a known light direction, that side unless the other is far better.
  const known = light == null ? null : Math.cos(th - light) > 0 ? 1 : -1;
  // Light usually falls from beyond the top of the page (the reader and phone shade the near side): a small nudge.
  const fromTop = (s) => Math.sin(s.sign > 0 ? th : th + Math.PI);
  // Mostly: how much of the line (and of the other lines in view) reads as real words.
  const words = (s) => (s.reading ? 20 * s.reading.eng + 0.3 * Math.max(-10, Math.min(10, s.reading.per)) : -30);
  const sc = (s) => 20 * (s.ctx ?? 0) + words(s) + 3 * fromTop(s) + (known === s.sign ? 5 : 0);
  const front = side ? sides.find((x) => x.sign === side) : sc(sides[0]) >= sc(sides[1]) ? sides[0] : sides[1];
  const lightOut = front.sign > 0 ? th : th + Math.PI;
  // Nothing read at the guessed dot size: try a size smaller and a size larger before giving up.
  if (!front.line && !G.again && G.retry !== 0) {
    for (const k of [0.75, 1.33]) { const o = readLine(img, w, h, { dp: dp * k, light, lineY, rf, sf, nf, tf, work, side, ...G, again: 1 }); if (o.ok) return o; }
  }
  const dots = found.map((p) => ({ ...back(p), front: p.v * front.sign > 0 }));
  const minC = G.minC ?? 5.0;
  let hint = null;
  if (!found.length || contrast < minC) hint = found.length > 20 && contrast >= 3 ? 'light' : 'look';
  else if (!front.line) hint = front.P.length < 6 ? 'light' : 'line';
  else if (front.line.dp / scale < 9) hint = 'closer';
  else if (front.line.dp * 2.6 > H * 0.95) hint = 'farther';
  else if (Math.abs(front.line.angle) > (6 * Math.PI) / 180) hint = 'level';
  const fl = front.line;
  let q = null;
  if (fl) {
    const lineSpan = Math.max(4 * fl.C, fl.cells.length * fl.C);
    const lineDensity = (fl.nUsed * fl.dp * fl.dp) / (lineSpan * 3.5 * fl.dp);
    const density = found.length * d * d / (W * H);
    // Single-side line density is ~half of two-sided interpoint page density; scale to match so single-line
    // signs with empty margins aren't rejected while sparse noise stays below threshold.
    const effDensity = Math.max(density, Math.min(0.5, lineDensity * 1.8));
    q = { fit: fl.fitS / fl.n, used: fl.nUsed / fl.n, n: fl.n, density, lineDensity, cells: fl.cells.filter((c) => c.bits).length, eng: front.reading?.eng ?? -1, contrast, ndots: found.length };
    // How much this looks like braille rather than a desk, print or a blurred page: a weighed sum of the contrast,
    // the share of the dots near the line that sit on its grid, how well they fit it, and how many dot-like spots
    // there are for the dot size. Whether it reads as English is left out, so letter drills and other languages still count.
    q.like = 2.71 * Math.log(contrast) + 14.59 * q.used + 8.34 * q.fit + 3.66 * Math.log(effDensity + 1e-3) - 23.07;
  }
  if (q && q.like <= (G.minLike ?? 0) && !hint) hint = 'look';
  const out = { q, margin: Math.abs(sc(sides[0]) - sc(sides[1])), sides: sides.map((x) => ({ sign: x.sign, cells: x.line ? uni(x.line.cells) : '', reading: x.reading })), front: front.sign, ok: !!(front.line && front.reading) && contrast >= minC && !!q && q.like > (G.minLike ?? 0) && front.line.n >= 8, hint, contrast, light: lightOut, dots, dp: front.line ? front.line.dp / scale : dp };
  if (front.line) {
    const L = front.line, s = 1 / scale;
    // Where each cell sits, for drawing: its top-left dot and the line's tilt.
    out.geometry = {
      angle: L.angle, dp: L.dp * s, C: L.C * s,
      cells: L.cells.map((c) => { const p = unrot(L.xAt(c.k), L.yAt(c.k, 0), L.angle); return { x: p.x * s, y: p.y * s, bits: c.bits, faint: c.faint || 0, ...(c.vals ? { vals: c.vals } : {}) }; }),
      rowsY: L.rows.map((y) => y * s),
    };
    out.cells = uni(L.cells);
    out.reading = front.reading;
  }
  return out;
}
function shrink(src, w, h, s) {
  const W = Math.max(8, Math.round(w * s)), H = Math.max(8, Math.round(h * s)), g = buf('shrinkG', W * H);
  const fx = w / W, fy = h / H;
  const xa = buf('shXa', W, Int32Array), xb = buf('shXb', W, Int32Array);
  for (let x = 0; x < W; x++) {
    const a = (x * fx) | 0, b = Math.min(w, Math.max(a + 1, ((x + 1) * fx) | 0));
    xa[x] = a; xb[x] = b;
  }
  for (let y = 0; y < H; y++) {
    const ya = (y * fy) | 0, yb = Math.min(h, Math.max(ya + 1, ((y + 1) * fy) | 0)), dy = yb - ya, outRow = y * W;
    for (let x = 0; x < W; x++) {
      const a = xa[x], b = xb[x];
      let v = 0;
      for (let yy = ya; yy < yb; yy++) {
        const row = yy * w;
        for (let xx = a; xx < b; xx++) v += src[row + xx];
      }
      g[outRow + x] = v / (dy * (b - a));
    }
  }
  return { g, W, H };
}
// Split a line's cells into words for labelling: [{ from, to, text }] (cell indexes, inclusive).
export function wordsOf(cells, reading) {
  const spans = [];
  let start = -1;
  for (let i = 0; i <= cells.length; i++) {
    const blank = i === cells.length || cells[i] === BLANK;
    if (!blank && start < 0) start = i;
    if (blank && start >= 0) { spans.push({ from: start, to: i - 1 }); start = -1; }
  }
  const texts = reading ? reading.text.split(' ') : [];
  return spans.map((s, i) => ({ ...s, text: spans.length === texts.length ? texts[i] : i === 0 ? reading?.text || '' : '' }));
}

// Combines the cells read from successive frames into one steadier line. Frames are lined up by their cells'
// positions (the phone drifts a little between frames), each dot is a running vote, and a dot shows when it
// was seen in most recent frames. Positions are along the line, in the band's pixels.
export class LineTracker {
  constructor({ keep = 0.75 } = {}) { this.keep = keep; this.reset(); }
  reset() { this.slots = []; this.C = 0; this.y = 0; this.bad = 0; this.frames = 0; this.q = -1; }
  // cells: [{ x, bits }] left to right (x of the cell's left column); C: cell spacing; y: the line's middle row;
  // q: how well this frame reads on its own (share of real words, -1 to 1), when known.
  add(cells, C, y, width = Infinity, q = null) {
    if (!cells.length) return this.result();
    const k = this.keep;
    if (!this.slots.length || Math.abs(y - this.y) > C || Math.abs(C - this.C) > this.C * 0.15) this.reset();
    if (this.slots.length) {
      // How far the line moved: the offset that best matches this frame's dots with the votes so far.
      const near = (x) => this.slots.reduce((b, s) => (Math.abs(s.x - x) < Math.abs(b.x - x) ? s : b));
      const diffs = cells.filter((c) => c.bits).map((c) => c.x - near(c.x).x).filter((d) => Math.abs(d) < C / 2).sort((a, b) => a - b);
      const o0 = diffs.length ? diffs[diffs.length >> 1] : 0;
      let best = { s: -Infinity, o: o0 };
      for (const o of [o0 - C, o0, o0 + C]) {
        let agree = 0, n = 0;
        for (const c of cells) {
          const s = near(c.x - o);
          if (Math.abs(c.x - o - s.x) > C / 3 || s.seen < 1) continue;
          const f = this.bitsOf(s);
          for (let j = 0; j < 6; j++) if ((c.bits >> j & 1) || (f >> j & 1)) { n++; if ((c.bits >> j & 1) === (f >> j & 1)) agree++; }
        }
        const sc = n ? agree / n : 0;
        if (sc > best.s) best = { s: sc, o };
      }
      // A frame that doesn't match: usually a bad frame, kept out. But when it reads clearly better than what
      // is held (the held one paired the dot columns into cells wrongly, say), start again from it.
      if (best.s < 0.5) { if (++this.bad >= 3 || (q != null && q > this.q + 0.4)) this.reset(); else return this.result(); }
      else { this.bad = 0; for (const s of this.slots) s.x += best.o; }
    }
    if (q != null) this.q = this.q < -0.99 ? q : this.q * 0.7 + q * 0.3;
    this.C = this.C ? this.C * 0.7 + C * 0.3 : C;
    this.y = this.y ? this.y * 0.7 + y * 0.3 : y;
    const lo = cells[0].x - C / 2, hi = cells[cells.length - 1].x + C / 2, used = new Set();
    for (const c of cells) {
      let s = this.slots.find((t) => !used.has(t) && Math.abs(t.x - c.x) < C / 3);
      if (!s) { s = { x: c.x, votes: [0, 0, 0, 0, 0, 0], faint: [0, 0, 0, 0, 0, 0], seen: 0 }; this.slots.push(s); }
      used.add(s);
      for (let j = 0; j < 6; j++) { s.votes[j] = s.votes[j] * k + (c.bits >> j & 1); s.faint[j] = s.faint[j] * k + ((c.faint || 0) >> j & 1); }
      s.seen = s.seen * k + 1;
      s.x = s.x * 0.6 + c.x * 0.4;
    }
    // A slot in view that this frame saw nothing at (between its cells) counts as blank; slots far out of view go.
    for (const s of this.slots) if (!used.has(s) && s.x > lo && s.x < hi) { s.votes = s.votes.map((v) => v * k); s.faint = s.faint.map((v) => v * k); s.seen = s.seen * k + 1; }
    this.slots = this.slots.filter((s) => s.x > -C && s.x < width + C && s.seen > 0.3).sort((a, b) => a.x - b.x);
    this.frames++;
    return this.result();
  }
  bitsOf(s) { let b = 0; for (let j = 0; j < 6; j++) if (s.votes[j] > s.seen * 0.5) b |= 1 << j; return b; }
  // { cells: braille string, slots: [{ x, bits, sure, doubt }] } — sure is how settled the cell's dots are
  // (0.5–1); doubt has a bit for each dot seen in only some of the recent frames; faint (see result).
  result() {
    const slots = this.slots.map((s) => {
      const bits = this.bitsOf(s);
      const sure = s.votes.reduce((a, v) => a + Math.max(v, s.seen - v) / s.seen, 0) / 6;
      let doubt = 0;
      if (s.seen > 2) for (let j = 0; j < 6; j++) { const f = s.votes[j] / s.seen; if (f > 0.3 && f < 0.7) doubt |= 1 << j; }
      // Faint: a dot position that often showed some sign of a dot without being read as one.
      let faint = 0;
      for (let j = 0; j < 6; j++) if (!(bits >> j & 1) && (s.faint[j] + s.votes[j]) > s.seen * 0.4) faint |= 1 << j;
      return { x: s.x, bits, sure, doubt, faint, seen: s.seen };
    });
    while (slots.length && !slots[0].bits) slots.shift();
    while (slots.length && !slots[slots.length - 1].bits) slots.pop();
    return { cells: slots.map((s) => String.fromCharCode(0x2800 + s.bits)).join(''), slots, frames: this.frames };
  }
}


/**
 * A word that reads as nothing much, mended with one poorly embossed dot: of the faint dots (bit masks, one per
 * cell) that would turn it into a real word, the best one, when it clearly beats the rest. Only dots are added,
 * never taken away, and only where the picture showed some sign of one. Returns { cells, at, dot, reading } or null.
 * code: which braille the words may be ('auto', 'ueb' or 'pre', as for readBraille).
 */
export function mendWord(cells, faint, code = 'auto') {
  const top = readBraille(cells, 1, { code })[0];
  if (top && top.score >= 8) return null;
  const cs = [...cells], cand = [];
  cs.forEach((ch, i) => {
    const b = ch.charCodeAt(0) - 0x2800, f = faint[i] || 0;
    for (let d = 0; d < 6; d++) {
      if (!(f >> d & 1) || (b >> d & 1)) continue;
      const c2 = cs.slice(); c2[i] = String.fromCharCode(0x2800 + (b | 1 << d));
      const r = readBraille(c2.join(''), 1, { code })[0];
      if (r && r.score >= 16) cand.push({ cells: c2.join(''), at: i, dot: d, reading: r });
    }
  });
  if (!cand.length) return null;
  cand.sort((a, b) => b.reading.score - a.reading.score);
  return cand[1] && cand[0].reading.score - cand[1].reading.score < 4 ? null : cand[0];
}
