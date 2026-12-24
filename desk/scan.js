"use strict";
// Turns a photo of a sheet of paper into something like a scanned page: cut out, straight, white,
// with no shadow or desk. Points on the photo (per mille) are mapped onto the page the same way,
// so positions read off the photo stay right.
const Scan = (() => {
  // The projective map that takes 4 points to 4 points
  function quadMap(from, to) {
    const A = [];
    from.forEach(([x, y], i) => { const [u, v] = to[i]; A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]); });
    for (let c = 0; c < 8; c++) {
      let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]];
      for (let r = 0; r < 8; r++) if (r !== c) { const k = A[r][c] / A[c][c]; for (let j = c; j < 9; j++) A[r][j] -= k * A[c][j]; }
    }
    const h = A.map((r, i) => r[8] / r[i]);
    return (x, y) => { const w = h[6] * x + h[7] * y + 1; return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w]; };
  }
  // Corners in reading order; turns the same way at each, and big enough to be the sheet
  function good(q) {
    if (!q?.every(p => p.every(Number.isFinite))) return false;
    let area = 0;
    for (let i = 0; i < 4; i++) {
      const [a, b, c] = [q[i], q[(i + 1) % 4], q[(i + 2) % 4]];
      if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) <= 0) return false;
      area += (a[0] * b[1] - b[0] * a[1]) / 2;
    }
    return area > 0.2;
  }
  // The brightest large area, when Claude did not say where the paper is. Gray values, w × h.
  function findPaper(g, w, h) {
    const n = w * h, hist = new Array(256).fill(0); let sum = 0;
    for (const v of g) { hist[v]++; sum += v; }
    let cut = 128, best = 0, n0 = 0, s0 = 0;                              // Otsu
    for (let t = 0; t < 255; t++) { n0 += hist[t]; s0 += t * hist[t]; const n1 = n - n0; if (!n0 || !n1) continue; const d = s0 / n0 - (sum - s0) / n1, v = n0 * n1 * d * d; if (v > best) { best = v; cut = t; } }
    const seen = new Uint8Array(n); let big = [];
    for (let i = 0; i < n; i++) {
      if (seen[i] || g[i] <= cut) continue;
      const part = [i]; seen[i] = 1;
      for (let k = 0; k < part.length; k++) { const p = part[k], x = p % w; for (const o of [x && p - 1, x < w - 1 && p + 1, p - w, p + w]) if (o > 0 && o < n && !seen[o] && g[o] > cut) { seen[o] = 1; part.push(o); } }
      if (part.length > big.length) big = part;
    }
    const far = f => { let b = big[0] ?? 0, m = -Infinity; for (const p of big) { const v = f(p % w, Math.floor(p / w)); if (v > m) { m = v; b = p; } } return [(b % w + 0.5) / w, (Math.floor(b / w) + 0.5) / h]; };
    return [far((x, y) => -x - y), far((x, y) => x - y), far((x, y) => x + y), far((x, y) => y - x)];
  }
  // Even out the light: each area is divided by the brightness of the paper there, then paper becomes white.
  function whiten(px, w, h) {
    const C = 40, cw = Math.ceil(w / C), ch = Math.ceil(h / C); let bg = new Float32Array(cw * ch);
    const lum = i => 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2];
    for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
      const v = []; for (let y = cy * C; y < Math.min(h, cy * C + C); y += 4) for (let x = cx * C; x < Math.min(w, cx * C + C); x += 4) v.push(lum((y * w + x) * 4));
      v.sort((a, b) => a - b); bg[cy * cw + cx] = v[Math.floor(v.length * 0.8)];
    }
    const near = f => { const out = new Float32Array(cw * ch); for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const v = []; for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) if (y + j >= 0 && y + j < ch && x + i >= 0 && x + i < cw) v.push(bg[(y + j) * cw + x + i]); out[y * cw + x] = f(v, bg[y * cw + x]); } bg = out; };
    near((v, own) => { const m = Math.max(...v); return own < m * 0.6 ? m : own; }); near(v => v.reduce((a, b) => a + b) / v.length);      // a filled disc is not dark paper, a shadow is
    const paper = Float32Array.from(bg).sort()[Math.floor(bg.length * 0.9)] * 0.3; bg = bg.map(v => Math.max(v, paper));      // darker than any shadow: a large printed area
    const LO = 0.25, HI = 0.94;      // of the brightness of the paper: ink below, bare paper above
    for (let y = 0; y < h; y++) {
      const fy = Math.min(ch - 1, Math.max(0, (y + 0.5) / C - 0.5)), y0 = Math.floor(fy), y1 = Math.min(ch - 1, y0 + 1), ky = fy - y0;
      for (let x = 0; x < w; x++) {
        const fx = Math.min(cw - 1, Math.max(0, (x + 0.5) / C - 0.5)), x0 = Math.floor(fx), x1 = Math.min(cw - 1, x0 + 1), kx = fx - x0, i = (y * w + x) * 4;
        const b = Math.max(30, (bg[y0 * cw + x0] * (1 - kx) + bg[y0 * cw + x1] * kx) * (1 - ky) + (bg[y1 * cw + x0] * (1 - kx) + bg[y1 * cw + x1] * kx) * ky);
        const l = lum(i), t = Math.min(1, Math.max(0, (l / b - LO) / (HI - LO))) * 255, tint = 1 - t / 255;      // colour only where there is ink
        for (let k = 0; k < 3; k++) px[i + k] = t + (px[i + k] - l) * tint;
      }
    }
  }
  // { canvas, poor, at(x, y) }: the page, and where a point of the photo is on it, both in per mille
  function page(img, corners) {
    const fit = Math.min(1, 4000 / Math.max(img.naturalWidth, img.naturalHeight)), W = Math.round(img.naturalWidth * fit), H = Math.round(img.naturalHeight * fit), c = document.createElement("canvas"), x = c.getContext("2d", { willReadFrequently: true });
    let q = corners && [0, 2, 4, 6].map(i => [corners[i] / 1000, corners[i + 1] / 1000]);
    if (!good(q)) {
      const w = c.width = 200, h = c.height = Math.round(200 * H / W); x.drawImage(img, 0, 0, w, h);
      const d = x.getImageData(0, 0, w, h).data; q = findPaper(Uint8Array.from({ length: w * h }, (_, i) => 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2]), w, h);
      if (!good(q)) q = [[0, 0], [1, 0], [1, 1], [0, 1]];
    }
    const side = (a, b) => Math.hypot((q[a][0] - q[b][0]) * W, (q[a][1] - q[b][1]) * H);
    const poor = Math.min(side(0, 1), side(1, 2), side(2, 3), side(3, 0)) < 380;      // too few pixels to read what is printed
    c.width = W; c.height = H; x.drawImage(img, 0, 0, W, H); const src = x.getImageData(0, 0, W, H).data;
    let ratio = (side(0, 3) + side(1, 2)) / (side(0, 1) + side(3, 2)); if (ratio > 1.2 && ratio < 1.65) ratio = Math.SQRT2;      // A4, seen at an angle
    ratio = Math.min(2.5, Math.max(0.4, ratio));                       // wrong corners must not make a giant page
    const w = 1400, h = Math.round(w * ratio), out = new ImageData(w, h), o = out.data, unit = [[0, 0], [1, 0], [1, 1], [0, 1]], back = quadMap(unit, q), to = quadMap(q, unit);
    for (let y = 0, i = 0; y < h; y++) for (let X = 0; X < w; X++, i += 4) {
      const p = back((X + 0.5) / w, (y + 0.5) / h), sx = Math.min(W - 1.001, Math.max(0, p[0] * W - 0.5)), sy = Math.min(H - 1.001, Math.max(0, p[1] * H - 0.5)), x0 = sx | 0, y0 = sy | 0, kx = sx - x0, ky = sy - y0, j = (y0 * W + x0) * 4, r = W * 4;
      for (let k = 0; k < 3; k++) o[i + k] = (src[j + k] * (1 - kx) + src[j + 4 + k] * kx) * (1 - ky) + (src[j + r + k] * (1 - kx) + src[j + r + 4 + k] * kx) * ky;
      o[i + 3] = 255;
    }
    whiten(o, w, h);
    for (let y = 0, i = 0; y < h; y++) for (let X = 0; X < w; X++, i += 4) if (X < 10 || y < 10 || X >= w - 10 || y >= h - 10) o[i] = o[i + 1] = o[i + 2] = 255;      // slivers of the desk
    c.width = w; c.height = h; x.putImageData(out, 0, 0);
    return { canvas: c, ratio, poor, at: (a, b) => to(a / 1000, b / 1000).map(v => v * 1000) };
  }
  return { page, quadMap, good, findPaper, whiten };
})();
if (typeof module !== "undefined") module.exports = Scan;
