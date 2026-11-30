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

// One pass of a box filter of radius r along every row, edges repeating the last pixel. A running sum, so the
// cost doesn't depend on r.
function boxRows(src, dst, w, h, r) {
  const k = 1 / (2 * r + 1);
  for (let o = 0; o < w * h; o += w) {
    const at = (i) => src[o + Math.min(w - 1, Math.max(0, i))];
    let acc = 0;
    for (let i = -r; i <= r; i++) acc += at(i);
    let i = 0;
    if (w > 2 * r + 2) {
      for (; i <= r; i++) { dst[o + i] = acc * k; acc += src[o + i + r + 1] - src[o]; }
      for (; i < w - r - 1; i++) { dst[o + i] = acc * k; acc += src[o + i + r + 1] - src[o + i - r]; }
    }
    for (; i < w; i++) { dst[o + i] = acc * k; acc += at(i + r + 1) - at(i - r); }
  }
}
// The same down the columns, a whole row at a time (memory in order, which is much quicker than column by column).
function boxCols(src, dst, w, h, r) {
  const acc = new Float32Array(w), k = 1 / (2 * r + 1), row = (y) => Math.min(h - 1, Math.max(0, y)) * w;
  for (let i = -r; i <= r; i++) { const o = row(i); for (let x = 0; x < w; x++) acc[x] += src[o + x]; }
  for (let y = 0; y < h; y++) {
    const o = y * w, add = row(y + r + 1), sub = row(y - r);
    for (let x = 0; x < w; x++) { dst[o + x] = acc[x] * k; acc[x] += src[add + x] - src[sub + x]; }
  }
}
// Close to a Gaussian blur of sigma s: three box passes each way.
function blur(src, w, h, s) {
  const r = Math.max(1, Math.round((Math.sqrt(4 * s * s + 1) - 1) / 2));
  let a = Float32Array.from(src), b = new Float32Array(w * h);
  for (let p = 0; p < 3; p++) { boxRows(a, b, w, h, r); boxCols(b, a, w, h, r); }
  return a;
}
// The lighting across the picture: a wide blur, worked out on a coarse grid (it changes slowly) and spread back.
function background(src, w, h, s) {
  const q = Math.max(1, Math.floor(s / 3));
  if (q === 1) return blur(src, w, h, s);
  const cw = Math.ceil(w / q), ch = Math.ceil(h / q), c = new Float32Array(cw * ch);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) c[((y / q) | 0) * cw + ((x / q) | 0)] += src[y * w + x];
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) c[y * cw + x] /= Math.min(q, h - y * q) * Math.min(q, w - x * q);
  const cb = blur(c, cw, ch, s / q), out = new Float32Array(w * h);
  // Spread back with bilinear steps: per column a coarse cell and weight, per row the same.
  const xi = new Int32Array(w), xf = new Float32Array(w);
  for (let x = 0; x < w; x++) { const u = Math.min(cw - 1.001, Math.max(0, (x + 0.5) / q - 0.5)); xi[x] = u | 0; xf[x] = u - xi[x]; }
  for (let y = 0; y < h; y++) {
    const v = Math.min(ch - 1.001, Math.max(0, (y + 0.5) / q - 0.5)), y0 = v | 0, fy = v - y0, r0 = y0 * cw, r1 = r0 + cw;
    for (let x = 0, o = y * w; x < w; x++) {
      const j = xi[x], fx = xf[x];
      out[o + x] = (cb[r0 + j] * (1 - fx) + cb[r0 + j + 1] * fx) * (1 - fy) + (cb[r1 + j] * (1 - fx) + cb[r1 + j + 1] * fx) * fy;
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
// The light's direction and the match with a dot lit from it. Seen with light falling along a direction u, a
// raised dot is a bright lobe followed by a dark one, so the slope of the (blurred) picture along u is a matched
// filter for it, strongest at the dot's middle; a dent gives the opposite sign. The slope along any u is
// cos·gx + sin·gy, so the picture's slopes are worked out once and every direction costs almost nothing.
function slopes(B, w, h, r = 1) {
  // Differences across ±r pixels (r need not be whole: the two nearest offsets are mixed).
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h), r0 = Math.max(1, Math.floor(r)), r1 = r0 + 1, t = Math.max(0, r - r0), m = Math.ceil(r);
  for (let y = m; y < h - m; y++) for (let x = m, i = y * w + m; x < w - m; x++, i++) {
    gx[i] = ((B[i + r0] - B[i - r0]) * (1 - t) + (t ? (B[i + r1] - B[i - r1]) * t : 0)) * 0.5;
    gy[i] = ((B[i + r0 * w] - B[i - r0 * w]) * (1 - t) + (t ? (B[i + r1 * w] - B[i - r1 * w]) * t : 0)) * 0.5;
  }
  return { gx, gy };
}
// The direction (mod 180°) along which the slopes are peakiest (4th-power mean: a few strong dots win over
// a gentle shading), from the five 4th-order moments of the slopes, tried every degree.
function lightAngle(gx, gy, w, h, around = null) {
  let a = 0, b = 0, c = 0, d = 0, e = 0;
  for (let y = 2; y < h - 2; y += 2) for (let x = 2, i = y * w + 2; x < w - 2; x += 2, i += 2) {
    const p = gx[i], q = gy[i], p2 = p * p, q2 = q * q;
    a += p2 * p2; b += p2 * p * q; c += p2 * q2; d += p * q * q2; e += q2 * q2;
  }
  const deg = Math.PI / 180, list = [];
  if (around == null) for (let t = 0; t < 180; t++) list.push(t * deg);
  else for (let t = -12; t <= 12; t++) list.push(around + t * deg);
  let best = -Infinity, th = 0;
  for (const t of list) {
    const co = Math.cos(t), si = Math.sin(t);
    const v = co ** 4 * a + 4 * co ** 3 * si * b + 6 * co * co * si * si * c + 4 * co * si ** 3 * d + si ** 4 * e;
    if (v > best) { best = v; th = t; }
  }
  return th;
}
// The q-quantile of |arr| (every stride-th value), from a 2048-bin histogram: no sorting.
function quantile(arr, q, stride = 1) {
  let mx = 0, n = 0;
  for (let i = 0; i < arr.length; i += stride) { const v = Math.abs(arr[i]); if (v > mx) mx = v; n++; }
  if (!mx || !n) return 0;
  const NB = 2048, hist = new Uint32Array(NB), k = (NB - 1) / mx;
  for (let i = 0; i < arr.length; i += stride) hist[(Math.abs(arr[i]) * k) | 0]++;
  const want = Math.min(n - 1, Math.floor(q * n));
  for (let b = 0, c = 0; b < NB; b++) { c += hist[b]; if (c > want) return (b + 0.5) / k; }
  return mx;
}
// Points where |r| is above thr and the largest within `rad` pixels across and down.
function peaks(r, w, h, thr, rad) {
  const out = [], R = Math.max(1, Math.round(rad));
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, a = Math.abs(r[i]);
    if (a < thr) continue;
    if (a < Math.abs(r[i - 1]) || a < Math.abs(r[i + 1]) || a < Math.abs(r[i - w]) || a < Math.abs(r[i + w])) continue;
    let top = true;
    for (let yy = Math.max(0, y - R); yy <= Math.min(h - 1, y + R) && top; yy++) {
      const row = yy * w;
      for (let xx = Math.max(0, x - R); xx <= Math.min(w - 1, x + R); xx++) if (Math.abs(r[row + xx]) > a) { top = false; break; }
    }
    if (top) out.push({ x, y, v: r[i], a });
  }
  return out;
}
// The points within r of (x, y), looked up in square buckets of side b.
function buckets(pts, b) {
  const map = new Map(), key = (i, j) => i * 65536 + j;
  for (const p of pts) { const k = key(Math.floor(p.x / b), Math.floor(p.y / b)); let a = map.get(k); if (!a) map.set(k, a = []); a.push(p); }
  return (x, y, r) => {
    const out = [];
    for (let i = Math.floor((x - r) / b); i <= Math.floor((x + r) / b); i++) for (let j = Math.floor((y - r) / b); j <= Math.floor((y + r) / b); j++) {
      const a = map.get(key(i, j)); if (a) for (const p of a) if ((p.x - x) ** 2 + (p.y - y) ** 2 < r * r) out.push(p);
    }
    return out;
  };
}
const rot = (p, a) => { const c = Math.cos(a), s = Math.sin(a); return { x: c * p.x + s * p.y, y: -s * p.x + c * p.y }; };
const unrot = (x, y, a) => { const c = Math.cos(a), s = Math.sin(a); return { x: c * x - s * y, y: s * x + c * y }; };

// The tilt that lines the dots up into the sharpest rows.
function fitAngle(P, dp, maxDeg = 8) {
  let best = { s: -1, a: 0 };
  const bin = dp / 12;
  for (let d = -maxDeg; d <= maxDeg + 1e-9; d += 0.25) {
    const a = (d * Math.PI) / 180, h = new Map();
    for (const p of P) { const k = Math.floor(rot(p, a).y / bin); h.set(k, (h.get(k) || 0) + 1); }
    let s = 0; for (const v of h.values()) s += v * v;
    if (s > best.s) best = { s, a };
  }
  return best.a;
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
// Three evenly spaced rows make a braille line.
function linesOf(rows, dp) {
  const out = [];
  for (let i = 0; i + 2 < rows.length; i++) {
    const d1 = rows[i + 1] - rows[i], d2 = rows[i + 2] - rows[i + 1];
    if (Math.abs(d1 - d2) < dp * 0.3 && d1 > 0.7 * dp && d1 < 1.4 * dp) out.push([rows[i], rows[i + 1], rows[i + 2]]);
  }
  return out;
}
// Cell pitch C and the left edge x0 that put the most dots in a cell's left or right column.
function fitCols(xs, dp, G = {}) {
  // Across the line the dots can be further apart than down it (a phone leaning back squashes the rows),
  // so the cell pitch is searched over a wide range, with the dot spacing in a cell a fixed share of it.
  // For each pitch, the dots' positions within a cell go into a ring of small bins; a window sum over the
  // ring then scores every left edge at once.
  const lo = G.clo ?? 2.2, hi = G.chi ?? 3.4, q = 2.45, step = dp / 16;
  let best = { s: -Infinity, C: 2.45 * dp, x0: 0, dx: dp / 1 };
  for (let C = lo * dp; C < hi * dp; C += dp / 40) {
    const nb = Math.max(8, Math.round(C / step)), bw = C / nb, ring = new Float32Array(nb);
    for (const x of xs) ring[Math.floor((((x % C) + C) % C) / bw) % nb]++;
    const pre = new Float32Array(2 * nb + 1);
    for (let i = 0; i < 2 * nb; i++) pre[i + 1] = pre[i] + ring[i % nb];
    const tol = Math.max(dp * 0.22, C * 0.09), tw = Math.max(0, Math.round(tol / bw - 0.5)), dx = C / q, db = Math.round(dx / bw);
    const win = (c) => { const a = ((c - tw) % nb + nb) % nb; return pre[a + 2 * tw + 1] - pre[a]; };
    const pen = (G.cpen ?? 0.02) * Math.abs(C - 2.45 * dp) / (dp / 40);
    for (let b = 0; b < nb; b++) {
      const s = win(b) + win(b + db) - pen;
      if (s > best.s) best = { s, C, x0: (b + 0.5) * bw, dx };
    }
  }
  return best;
}
// The cells of one line of dots (rotated coordinates), from the first dot's cell to the last.
function readCells(Q, rows, dp, C, x0, dx = dp) {
  const bits = new Map(), used = [];
  for (const p of Q) {
    let ri = 0; for (let i = 1; i < 3; i++) if (Math.abs(p.y - rows[i]) < Math.abs(p.y - rows[ri])) ri = i;
    if (Math.abs(p.y - rows[ri]) > dp * 0.35) continue;
    const k = Math.floor((p.x - x0 + dp * 0.3) / C), off = p.x - x0 - k * C;
    let ci;
    if (Math.abs(off) < dx * 0.35) ci = 0; else if (Math.abs(off - dx) < dx * 0.4) ci = 1; else continue;
    bits.set(k, (bits.get(k) || 0) | (1 << (ri + 3 * ci)));
    used.push({ ...p, k, ri, ci });
  }
  if (!bits.size) return { cells: [], used };
  const ks = [...bits.keys()], k0 = Math.min(...ks), k1 = Math.max(...ks), cells = [];
  for (let k = k0; k <= k1; k++) cells.push({ k, bits: bits.get(k) || 0 });
  return { cells, used };
}
const uni = (cells) => cells.map((c) => String.fromCharCode(0x2800 + c.bits)).join('');

// One side's dots → the braille line nearest the band's middle.
function lineOf(P, dp, yMid, W = Infinity, at = null, G = {}, all = false) {
  if (P.length < 4) return null;
  const a = fitAngle(P, dp), Q = P.map((p) => ({ ...rot(p, a), src: p }));
  const rows = rowsOf(Q.map((q) => q.y), dp);
  const mid = rot({ x: 0, y: yMid }, a).y; // close enough for small tilts
  let lines = linesOf(rows, dp);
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
  // The line with the most dots, favouring the band's middle.
  const weight = (l) => count(l) * Math.exp(-(((l[1] - mid) / (1.5 * dp)) ** 2));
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
function bendOf(used, x0, C, dx, L, m, span, dp) {
  const none = { x: () => 0, y: () => 0 };
  if (used.length < 10) return none;
  const t = (x) => (x - m) / span;
  let px = used.map((u) => ({ t: t(u.x), ri: u.ri, r: u.x - (x0 + u.k * C + u.ci * dx) }));
  let py = used.map((u) => ({ t: t(u.x), ri: u.ri, r: u.y - L[u.ri] }));
  const fx = [() => 1, (p) => p.t, (p) => p.t * p.t], fy = [() => 1, (p) => p.t, (p) => p.t * p.t, (p) => (p.ri - 1) * p.t];
  let cx = [0, 0, 0], cy = [0, 0, 0, 0];
  for (let round = 0; round < 2; round++) {
    const ex = (p) => p.r - fx.reduce((a, f, i) => a + cx[i] * f(p), 0), ey = (p) => p.r - fy.reduce((a, f, i) => a + cy[i] * f(p), 0);
    const lim = dp * (round ? 0.2 : 0.4);
    const ux = px.filter((p) => Math.abs(ex(p)) < lim), uy = py.filter((p) => Math.abs(ey(p)) < lim);
    if (ux.length < 8 || uy.length < 8) break;
    cx = lsq(ux, fx); cy = lsq(uy, fy);
  }
  // Never more than half a dot spacing anywhere along the line (a wild fit would do more harm than good).
  const clamp = (v) => Math.max(-0.5 * dp, Math.min(0.5 * dp, v));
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
  const xs0 = sel.map((q) => q.x), m = (Math.min(...xs0) + Math.max(...xs0)) / 2, span = Math.max(1, Math.max(...xs0) - Math.min(...xs0));
  let fit = null;
  for (const t of G.warps ?? [0, -0.06, 0.06, -0.12, 0.12]) {
    const b = t / span, f = fitCols(xs0.map((x) => x + b * (x - m) ** 2), dpl, G);
    if (!fit || f.s > fit.s + 0.5) fit = { ...f, b };
  }
  const { C, x0, dx, b } = fit;
  const warp = (x) => x + b * (x - m) ** 2, unwarp = (u) => (b ? m + (-1 + Math.sqrt(Math.max(0, 1 - 4 * b * (m - u)))) / (2 * b) : u);
  const selW = sel.map((q) => ({ ...q, x: warp(q.x) }));
  let { cells, used } = readCells(selW, L, dpl, C, x0, dx);
  let bend = { x: () => 0, y: () => 0 };
  if (at && G.grid !== 0 && used.length) {
    // Read every dot position of the fitted grid from the match itself (dots the peak search missed or misplaced).
    const vs = used.map((u) => Math.abs(u.src.v)).sort((a, b) => a - b), ref = vs[vs.length >> 1];
    const T = ref * (G.gt ?? 0.6), j = dpl * (G.jit ?? 0.1);
    const ks = cells.map((c) => c.k);
    const k0 = Math.min(...ks), k1 = Math.max(...ks);
    if (G.bend !== 0) {
      bend = bendOf(used, x0, C, dx, L, m, span, dpl);
    }
    cells = [];
    for (let k = k0; k <= k1; k++) {
      let bits = 0, faint = 0; const vals = G.vals ? [] : null;
      for (let ci = 0; ci < 2; ci++) for (let ri = 0; ri < 3; ri++) {
        const xw = x0 + k * C + ci * dx, x = unwarp(xw + bend.x(xw)), y = L[ri] + bend.y(xw, ri);
        let v = -Infinity;
        for (const dx of [-j, 0, j]) for (const dy of [-j, 0, j]) { const p = unrot(x + dx, y + dy, a); v = Math.max(v, at(p.x, p.y)); }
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
export function readLine(img, w, h, { dp = h / 4, light = null, rf = 0.17, sf = 0.1, nf = 0.35, tf = 0.35, work = 22, side = 0, ...G } = {}) {
  const src = img instanceof Float32Array ? img : Float32Array.from(img);
  // Work at about 16 px between dots: big enough to see, small enough to be quick.
  const scale = Math.min(1, work / dp);
  let W = w, H = h, g = src;
  if (scale < 0.95) { ({ g, W, H } = shrink(src, w, h, scale)); }
  const d = dp * scale;
  const bg = background(g, W, H, d * (G.bgs ?? 1.2));
  const f = new Float32Array(W * H);
  for (let i = 0; i < f.length; i++) f[i] = g[i] / (bg[i] + 1) - 1;
  const B = blur(f, W, H, Math.max(0.8, d * (G.sg ?? sf)));
  const { gx, gy } = slopes(B, W, H, Math.max(1, d * (G.rs ?? rf)));
  // Light direction: the angle (mod 180°) whose slopes are peakiest; near the known light when there is one.
  const th = lightAngle(gx, gy, W, H, light == null ? null : light % Math.PI);
  // The match: positive where the bright lobe is on the side the light comes from (the slopes are half the
  // difference across ±rf·d, so ×2 gives that difference).
  const R = { r: new Float32Array(W * H), w: W, h: H }, cth = -2 * Math.cos(th), sth = -2 * Math.sin(th);
  for (let i = 0; i < R.r.length; i++) R.r[i] = cth * gx[i] + sth * gy[i];
  const best = quantile(R.r, 0.995, 3);
  const noise = quantile(f, 0.5, 7) + 1e-4;
  const contrast = best / noise;
  let found = peaks(R.r, W, H, best * tf, d * nf);
  // A false dot appears between two dots of the other side that sit one above the other along the light:
  // the lit edge of one and the shaded edge of the next look like a dot of the opposite kind. Drop a dot
  // flanked like that along the light by two stronger dots of the other kind.
  // Dots near a point, by buckets one dot spacing wide (instead of comparing every pair).
  const near = buckets(found, d);
  if (G.ghost !== 0) {
    const ux = Math.cos(th), uy = Math.sin(th), tol = d * 0.3, ga = G.ghostA ?? 1.2;
    const other = (p, s) => near(p.x + s * ux, p.y + s * uy, tol).some((q) => q.v * p.v < 0 && q.a > p.a * ga);
    found = found.filter((p) => { for (const f of [0.5, 0.75, 1]) { const s = f * d; if (other(p, s) && other(p, -s)) return false; } return true; });
  }
  // The dots' own spacing: the commonest distance to the nearest dot of the same kind. When the guess was
  // off by much, read again at the measured size.
  if (!G.again && found.length >= 12) {
    const nn = [];
    for (const p of found) { let m = Infinity; for (const q of near(p.x, p.y, 1.7 * d)) if (q !== p && q.v * p.v > 0) { const e = Math.hypot(p.x - q.x, p.y - q.y); if (e < m) m = e; } if (m > 0.55 * d && m < 1.7 * d) nn.push(m); }
    if (nn.length >= 8) { nn.sort((a, b) => a - b); const est = nn[nn.length >> 1]; if (Math.abs(est / d - 1) > 0.12) return readLine(img, w, h, { dp: est / scale, light, rf, sf, nf, tf, work, side, ...G, again: 1 }); }
  }
  const back = (p) => ({ x: p.x / scale, y: p.y / scale });
  const sides = [1, -1].map((sign) => {
    const P = found.filter((p) => p.v * sign > 0).map((p) => ({ x: p.x, y: p.y, a: p.a, v: p.v }));
    const line = lineOf(P, d, H / 2, W, (x, y) => sign * sample(R.r, W, H, x, y), G);
    const reading = line ? bestReading(uni(line.cells)) : null;
    // How much of every line in view reads as words (cells weighted), unless G.ctx is false.
    let ctx = null;
    if (G.ctx) {
      let num = 0, den = 0;
      for (const l of lineOf(P, d, H / 2, W, (x, y) => sign * sample(R.r, W, H, x, y), { ...G, warps: [0] }, true) || []) {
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
    for (const f of [0.75, 1.33]) { const o = readLine(img, w, h, { dp: dp * f, light, rf, sf, nf, tf, work, side, ...G, again: 1 }); if (o.ok) return o; }
  }
  const dots = found.map((p) => ({ ...back(p), front: p.v * front.sign > 0 }));
  let hint = null;
  if (!found.length || contrast < (G.minC ?? 5.5)) hint = found.length > 20 && contrast >= 3 ? 'light' : 'look';
  else if (!front.line) hint = front.P.length < 6 ? 'light' : 'line';
  else if (front.line.dp / scale < 9) hint = 'closer';
  else if (front.line.dp * 2.6 > H * 0.95) hint = 'farther';
  else if (Math.abs(front.line.angle) > (6 * Math.PI) / 180) hint = 'level';
  const fl = front.line;
  const q = fl ? { fit: fl.fitS / fl.n, used: fl.nUsed / fl.n, n: fl.n, density: found.length * d * d / (W * H), cells: fl.cells.filter((c) => c.bits).length, eng: front.reading?.eng ?? -1, contrast, ndots: found.length } : null;
  // How much this looks like braille rather than a desk, print or a blurred page: a weighed sum of the contrast,
  // the share of the dots near the line that sit on its grid, how well they fit it, and how many dot-like spots
  // there are for the dot size (weights fitted on photos of braille pages and of other things; above 0 counts
  // as braille). Whether it reads as English is left out, so letter drills and other languages still count.
  if (q) q.like = 2.71 * Math.log(contrast) + 14.59 * q.used + 8.34 * q.fit + 3.66 * Math.log(q.density + 1e-3) - 23.07;
  if (q && q.like <= (G.minLike ?? 0) && !hint) hint = 'look';
  const out = { q, margin: Math.abs(sc(sides[0]) - sc(sides[1])), sides: sides.map((x) => ({ sign: x.sign, cells: x.line ? uni(x.line.cells) : '', reading: x.reading })), front: front.sign, ok: !!(front.line && front.reading) && !!q && q.like > (G.minLike ?? 0) && front.line.n >= 8, hint, contrast, light: lightOut, dots, dp: front.line ? front.line.dp / scale : dp };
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
  const W = Math.max(8, Math.round(w * s)), H = Math.max(8, Math.round(h * s)), g = new Float32Array(W * H);
  const fx = w / W, fy = h / H;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = 0, n = 0;
    const xa = Math.floor(x * fx), xb = Math.max(xa + 1, Math.floor((x + 1) * fx)), ya = Math.floor(y * fy), yb = Math.max(ya + 1, Math.floor((y + 1) * fy));
    for (let yy = ya; yy < yb && yy < h; yy++) for (let xx = xa; xx < xb && xx < w; xx++) { v += src[yy * w + xx]; n++; }
    g[y * W + x] = n ? v / n : 0;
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
    if (!this.slots.length || Math.abs(y - this.y) > C * 0.6 || Math.abs(C - this.C) > this.C * 0.15) this.reset();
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
 */
export function mendWord(cells, faint) {
  const top = readBraille(cells)[0];
  if (top && top.score >= 8) return null;
  const cs = [...cells], cand = [];
  cs.forEach((ch, i) => {
    const b = ch.charCodeAt(0) - 0x2800, f = faint[i] || 0;
    for (let d = 0; d < 6; d++) {
      if (!(f >> d & 1) || (b >> d & 1)) continue;
      const c2 = cs.slice(); c2[i] = String.fromCharCode(0x2800 + (b | 1 << d));
      const r = readBraille(c2.join(''))[0];
      if (r && r.score >= 16) cand.push({ cells: c2.join(''), at: i, dot: d, reading: r });
    }
  });
  if (!cand.length) return null;
  cand.sort((a, b) => b.reading.score - a.reading.score);
  return cand[1] && cand[0].reading.score - cand[1].reading.score < 4 ? null : cand[0];
}
