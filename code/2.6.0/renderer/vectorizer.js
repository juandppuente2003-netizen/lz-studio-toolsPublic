/**
 * Motor de vectorizado de LZ Nest. Propio, sin dependencias y sin internet: recibe píxeles y devuelve curvas.
 *   1. limpieza   — transparencia a blanco, ampliación suave de imágenes chicas, luz pareja (fotos de papel) y ruido
 *   2. borde fino — el contorno se busca entre píxeles (con el gris del borde), no por la orilla de cada píxel
 *   3. curvas     — esquinas donde de verdad las hay, rectas rectas, círculos redondos y curvas Bézier con pocos nodos
 *   4. línea central, y separación de colores en la que dos colores vecinos comparten el mismo borde
 * Se puede usar en un Worker o en Node: no toca el DOM.
 *
 * Una curva es {segs: [{x, y, ix, iy, ox, oy}], closed}: punto y manijas relativas (como Paper.js), en píxeles de la imagen.
 */
export const DEFAULTS = {mode: 'bw', threshold: null, invert: false, flatten: false, clean: 1, smooth: 1, corners: 1, speckle: 8, colors: 0, dropBg: true, stacked: false, maxSide: 2400, grain: 1};
export const PRESETS = {
  logo: {mode: 'bw', flatten: false, clean: 1, smooth: 1, corners: 1, speckle: 8},
  dibujo: {mode: 'bw', flatten: true, clean: 1.6, smooth: 1.6, corners: 0.6, speckle: 40},
  lineas: {mode: 'line', flatten: true, clean: 1.2, smooth: 1.6, corners: 0.6, speckle: 40},
  colores: {mode: 'color', flatten: false, clean: 0.6, smooth: 1, corners: 1, speckle: 8},
};
const hypot = (x, y) => Math.sqrt(x * x + y * y);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/* ------------------------------------------------------------ 1 · limpieza */
/** Canales flotantes sobre blanco. alpha queda aparte: lo transparente nunca es dibujo. */
function channels({data, width: w, height: h}) {
  const n = w * h, r = new Float32Array(n), g = new Float32Array(n), b = new Float32Array(n), a = new Float32Array(n); let clear = 0;
  for (let i = 0, k = 0; i < n; i++, k += 4) { const t = data[k + 3] / 255, u = 255 * (1 - t); r[i] = data[k] * t + u; g[i] = data[k + 1] * t + u; b[i] = data[k + 2] * t + u; a[i] = t; if (t < 0.5) clear++; }
  return {w, h, r, g, b, a, alpha: clear > n * 0.01};
}
/** Ampliación Catmull-Rom ×s (entera): conserva la posición exacta del borde y evita la escalera en logos chicos. */
function upscale(src, w, h, s) {
  if (s === 1) return src;
  const W = w * s, H = h * s, tmp = new Float32Array(W * h), out = new Float32Array(W * H);
  const taps = []; for (let k = 0; k < s; k++) { const c = (k + 0.5) / s - 0.5, i = Math.floor(c), t = c - i; taps.push({i, w: [-.5 * t ** 3 + t * t - .5 * t, 1.5 * t ** 3 - 2.5 * t * t + 1, -1.5 * t ** 3 + 2 * t * t + .5 * t, .5 * t ** 3 - .5 * t * t]}); }
  for (let x = 0; x < w; x++) for (let k = 0; k < s; k++) { const {i, w: q} = taps[k], X = x * s + k, a = clamp(x + i - 1, 0, w - 1), b = clamp(x + i, 0, w - 1), c = clamp(x + i + 1, 0, w - 1), d = clamp(x + i + 2, 0, w - 1); for (let y = 0; y < h; y++) { const o = y * w; tmp[y * W + X] = src[o + a] * q[0] + src[o + b] * q[1] + src[o + c] * q[2] + src[o + d] * q[3]; } }
  for (let y = 0; y < h; y++) for (let k = 0; k < s; k++) { const {i, w: q} = taps[k], Y = (y * s + k) * W, a = clamp(y + i - 1, 0, h - 1) * W, b = clamp(y + i, 0, h - 1) * W, c = clamp(y + i + 1, 0, h - 1) * W, d = clamp(y + i + 2, 0, h - 1) * W; for (let x = 0; x < W; x++) out[Y + x] = clamp(tmp[a + x] * q[0] + tmp[b + x] * q[1] + tmp[c + x] * q[2] + tmp[d + x] * q[3], 0, 255); }
  return out;
}
function blur(src, w, h, sigma) {
  if (!(sigma > 0.2)) return src;
  const R = Math.ceil(sigma * 2.5), k = []; let sum = 0; for (let i = -R; i <= R; i++) { const v = Math.exp(-i * i / (2 * sigma * sigma)); k.push(v); sum += v; }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0; for (let i = -R; i <= R; i++) v += src[y * w + clamp(x + i, 0, w - 1)] * k[i + R]; tmp[y * w + x] = v; }
  for (let y = 0; y < h; y++) for (let i = -R; i <= R; i++) { const o = clamp(y + i, 0, h - 1) * w, q = k[i + R]; for (let x = 0; x < w; x++) out[y * w + x] += tmp[o + x] * q; }
  return out;
}
/** Luz pareja: estima el papel por zonas (lo más claro de cada una) y lo divide. Quita sombras y fondos grises. */
function flattenLight(lum, w, h) {
  const cell = Math.max(12, Math.round(Math.max(w, h) / 28)), cw = Math.ceil(w / cell), ch = Math.ceil(h / cell); let grid = new Float32Array(cw * ch);
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
    const hist = new Uint32Array(256); let n = 0;
    for (let y = j * cell; y < Math.min(h, (j + 1) * cell); y += 2) for (let x = i * cell; x < Math.min(w, (i + 1) * cell); x += 2) { hist[lum[y * w + x] | 0]++; n++; }
    let acc = 0, v = 255; for (; v > 0; v--) { acc += hist[v]; if (acc >= n * 0.12) break; } grid[j * cw + i] = v;
  }
  // Una zona cubierta por el dibujo (oscura) toma el papel de sus vecinas.
  for (let it = 0; it < 6; it++) { const g2 = grid.slice(); for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) { let s = 0, n = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = i + a, y = j + b; if (x >= 0 && y >= 0 && x < cw && y < ch) { s += grid[y * cw + x]; n++; } } const m = s / n; if (grid[j * cw + i] < m * 0.88) g2[j * cw + i] = m; } grid = g2; }
  grid = blur(grid, cw, ch, 1);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { const fy = clamp((y + .5) / cell - .5, 0, ch - 1), j = Math.min(ch - 1, fy | 0), j1 = Math.min(ch - 1, j + 1), ty = fy - j; for (let x = 0; x < w; x++) { const fx = clamp((x + .5) / cell - .5, 0, cw - 1), i = Math.min(cw - 1, fx | 0), i1 = Math.min(cw - 1, i + 1), tx = fx - i; const p = (grid[j * cw + i] * (1 - tx) + grid[j * cw + i1] * tx) * (1 - ty) + (grid[j1 * cw + i] * (1 - tx) + grid[j1 * cw + i1] * tx) * ty; out[y * w + x] = clamp(lum[y * w + x] / Math.max(40, p) * 255, 0, 255); } }
  return out;
}
/** Umbral automático (Otsu), al centro del valle: el borde queda a la mitad entre tinta y papel. */
export function autoThreshold(lum) {
  const hist = new Float64Array(256); for (let i = 0; i < lum.length; i++) hist[clamp(Math.round(lum[i]), 0, 255)]++;
  let sum = 0; for (let v = 0; v < 256; v++) sum += v * hist[v];
  let wb = 0, sb = 0, best = -1, m0 = 0, m1 = 255; const n = lum.length;
  for (let v = 0; v < 255; v++) { wb += hist[v]; if (!wb) continue; const wf = n - wb; if (!wf) break; sb += v * hist[v]; const a = sb / wb, b = (sum - sb) / wf, k = wb * wf * (a - b) ** 2; if (k > best) { best = k; m0 = a; m1 = b; } }
  return clamp(Math.round((m0 + m1) / 2), 1, 254);
}

/* ------------------------------------------------------------ 2 · borde fino (marching squares con interpolación) */
/** Contornos donde el campo cruza 0 (dentro > 0). Fuera de la imagen es «fuera». Devuelve anillos cerrados [[x, y]…]. */
export function isoRings(f, w, h) {
  const W = w + 1, at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : f[y * w + x] || -1e-6);
  // Cada cruce vive en una arista de la malla: horizontal (x,y)-(x+1,y) = 2k, vertical (x,y)-(x,y+1) = 2k+1.
  const G = w + 2, id = (x, y, v) => ((y + 1) * G + (x + 1)) * 2 + v, next = new Int32Array(G * (h + 2) * 2).fill(-1), starts = [];
  for (let y = -1; y < h; y++) for (let x = -1; x < W - 1; x++) {
    const a = at(x, y), b = at(x + 1, y), c = at(x + 1, y + 1), d = at(x, y + 1), k = (a > 0 ? 1 : 0) | (b > 0 ? 2 : 0) | (c > 0 ? 4 : 0) | (d > 0 ? 8 : 0);
    if (k === 0 || k === 15) continue;
    const T = id(x, y, 0), R = id(x + 1, y, 1), B = id(x, y + 1, 0), L = id(x, y, 1), link = (p, q) => { next[p] = q; starts.push(p); };
    switch (k) { // siempre con lo de adentro a la derecha
      case 1: link(T, L); break; case 2: link(R, T); break; case 3: link(R, L); break; case 4: link(B, R); break;
      case 6: link(B, T); break; case 7: link(B, L); break; case 8: link(L, B); break; case 9: link(T, B); break;
      case 11: link(R, B); break; case 12: link(L, R); break; case 13: link(T, R); break; case 14: link(L, T); break;
      case 5: if (a + b + c + d > 0) { link(T, R); link(B, L); } else { link(T, L); link(B, R); } break;
      case 10: if (a + b + c + d > 0) { link(L, T); link(R, B); } else { link(R, T); link(L, B); } break;
    }
  }
  const pt = (e) => { const v = e & 1, k = e >> 1, x = k % G - 1, y = ((k / G) | 0) - 1, a = at(x, y), b = v ? at(x, y + 1) : at(x + 1, y), t = clamp(a / (a - b), 0.02, 0.98), out = x < 0 || y < 0 || (v ? y + 1 >= h : x + 1 >= w); const q = out ? 0.5 : t; return v ? [x + .5, y + .5 + q] : [x + .5 + q, y + .5]; };
  const rings = [];
  for (const s of starts) { if (next[s] < 0) continue; const r = []; let e = s; while (next[e] >= 0) { r.push(pt(e)); const q = next[e]; next[e] = -1; e = q; } if (r.length > 2) rings.push(r); }
  return rings;
}
export const ringArea = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return a / 2; };

/* ------------------------------------------------------------ 3 · curvas */
/** Puntos a distancia pareja. */
function resample(r, step, closed) {
  const pts = closed ? [...r, r[0]] : r; let L = 0; for (let i = 1; i < pts.length; i++) L += hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const n = Math.max(closed ? 8 : 2, Math.round(L / step)), d = L / n, out = [pts[0].slice()]; let i = 1, acc = 0;
  for (let k = 1; k < n + (closed ? 0 : 1); k++) { const want = k * d; while (i < pts.length - 1 && acc + hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) < want) { acc += hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); i++; } const a = pts[i - 1], b = pts[i], l = hypot(b[0] - a[0], b[1] - a[1]) || 1, t = clamp((want - acc) / l, 0, 1); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  return {pts: out, step: d, length: L};
}
/** Recta que mejor pasa por unos puntos: centro y dirección (en el sentido del recorrido). */
function lineFit(p) {
  let cx = 0, cy = 0; for (const q of p) { cx += q[0]; cy += q[1]; } cx /= p.length; cy /= p.length;
  let xx = 0, xy = 0, yy = 0; for (const q of p) { const x = q[0] - cx, y = q[1] - cy; xx += x * x; xy += x * y; yy += y * y; }
  const t = 0.5 * Math.atan2(2 * xy, xx - yy); let dx = Math.cos(t), dy = Math.sin(t); const a = p[0], b = p.at(-1); if (dx * (b[0] - a[0]) + dy * (b[1] - a[1]) < 0) { dx = -dx; dy = -dy; }
  return {cx, cy, dx, dy};
}
/** Círculo por mínimos cuadrados; dev = mayor desviación. */
function circleFit(p) {
  let mx = 0, my = 0; for (const q of p) { mx += q[0]; my += q[1]; } mx /= p.length; my /= p.length;
  let suu = 0, suv = 0, svv = 0, a = 0, b = 0; for (const q of p) { const u = q[0] - mx, v = q[1] - my, k = u * u + v * v; suu += u * u; suv += u * v; svv += v * v; a += u * k; b += v * k; }
  const det = suu * svv - suv * suv; if (Math.abs(det) < 1e-9) return null;
  const uc = (a * svv - b * suv) / 2 / det, vc = (b * suu - a * suv) / 2 / det, r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / p.length); let dev = 0;
  for (const q of p) dev = Math.max(dev, Math.abs(hypot(q[0] - mx - uc, q[1] - my - vc) - r));
  return {x: mx + uc, y: my + vc, r, dev};
}
/**
 * Esquinas: las dos rectas a cada lado de un punto se cruzan en ángulo y el cruce cae casi sobre el contorno
 * (en una curva cerrada cae lejos). La esquina se pone en el cruce: recupera la punta que el suavizado de la imagen se come.
 */
function findCorners(p, step, px, minDeg, closed) {
  const n = p.length, skip = Math.max(1, Math.round(0.9 * px / step)), arm = Math.max(3, Math.round(3.6 * px / step)), get = (i) => p[((i % n) + n) % n], cand = [];
  if (n < arm * 2 + 3) return [];
  for (let i = closed ? 0 : arm + skip; i < (closed ? n : n - arm - skip); i++) {
    const A = [], B = []; for (let k = arm; k >= 0; k--) A.push(get(i - skip - k)); for (let k = 0; k <= arm; k++) B.push(get(i + skip + k));
    const u = lineFit(A), v = lineFit(B), dot = clamp(u.dx * v.dx + u.dy * v.dy, -1, 1), ang = Math.acos(dot) * 180 / Math.PI; if (ang < minDeg) continue;
    const det = u.dx * v.dy - u.dy * v.dx; let c = p[i].slice(), d = 0;
    if (Math.abs(det) > 0.2) { const t = ((v.cx - u.cx) * v.dy - (v.cy - u.cy) * v.dx) / det; c = [u.cx + u.dx * t, u.cy + u.dy * t]; d = hypot(c[0] - p[i][0], c[1] - p[i][1]); }
    else if (ang > 150) { const t = arm * step / 2 + skip * step; c = [(u.cx + u.dx * t + v.cx - v.dx * t) / 2, (u.cy + u.dy * t + v.cy - v.dy * t) / 2]; d = hypot(c[0] - p[i][0], c[1] - p[i][1]) * 0.5; }
    // Puntas muy agudas: el cruce puede irse lejos, se limita.
    // Si fuera un arco redondo, el cruce caería a «arc» del contorno; una esquina de verdad cae bastante más cerca.
    const th = Math.min(ang, 165) * Math.PI / 180, arc = (2 * skip + arm) * step / th * (1 / Math.cos(th / 2) - 1), lim = Math.min(0.58 * arc, 2.2 * px); if (d > lim * 1.6) continue; if (d > lim) { if (ang < 110) continue; c = [p[i][0] + (c[0] - p[i][0]) * lim / d, p[i][1] + (c[1] - p[i][1]) * lim / d]; }
    cand.push({i, ang, c, d, score: ang - d / px * 18});
  }
  cand.sort((a, b) => b.score - a.score); const keep = [], gap = Math.max(2, Math.round(2.4 * px / step));
  for (const c of cand) if (!keep.some((k) => { const d = Math.abs(k.i - c.i); return Math.min(d, closed ? n - d : d) < gap; })) keep.push(c);
  return keep.sort((a, b) => a.i - b.i);
}
const B0 = (t) => (1 - t) ** 3, B1 = (t) => 3 * t * (1 - t) ** 2, B2 = (t) => 3 * t * t * (1 - t), B3 = (t) => t ** 3;
/** Ajuste de Bézier cúbica por mínimos cuadrados con división en el peor punto (Schneider, Graphics Gems). */
function fitCubic(p, i0, i1, t0, t1, tol, out, depth = 0) {
  const a = p[i0], b = p[i1], n = i1 - i0, chord = hypot(b[0] - a[0], b[1] - a[1]);
  if (n < 2 || (n < 3 && depth)) { const k = chord / 3; out.push([a, [a[0] + t0[0] * k, a[1] + t0[1] * k], [b[0] + t1[0] * k, b[1] + t1[1] * k], b]); return; }
  const u = new Float64Array(n + 1); for (let i = 1; i <= n; i++) u[i] = u[i - 1] + hypot(p[i0 + i][0] - p[i0 + i - 1][0], p[i0 + i][1] - p[i0 + i - 1][1]); const L = u[n] || 1; for (let i = 1; i <= n; i++) u[i] /= L;
  let c = null, worst = 0, at = i0 + (n >> 1);
  for (let it = 0; it < 7; it++) {
    let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
    for (let i = 0; i <= n; i++) { const t = u[i], q = p[i0 + i], b1 = B1(t), b2 = B2(t), k0 = B0(t) + b1, k3 = B3(t) + b2, a1x = t0[0] * b1, a1y = t0[1] * b1, a2x = t1[0] * b2, a2y = t1[1] * b2, rx = q[0] - a[0] * k0 - b[0] * k3, ry = q[1] - a[1] * k0 - b[1] * k3; c00 += a1x * a1x + a1y * a1y; c01 += a1x * a2x + a1y * a2y; c11 += a2x * a2x + a2y * a2y; x0 += a1x * rx + a1y * ry; x1 += a2x * rx + a2y * ry; }
    const det = c00 * c11 - c01 * c01; let al = Math.abs(det) > 1e-9 ? (x0 * c11 - x1 * c01) / det : 0, ar = Math.abs(det) > 1e-9 ? (c00 * x1 - c01 * x0) / det : 0;
    if (al < L * 0.02 || ar < L * 0.02 || al > L * 1.2 || ar > L * 1.2) al = ar = L / 3;
    c = [a, [a[0] + t0[0] * al, a[1] + t0[1] * al], [b[0] + t1[0] * ar, b[1] + t1[1] * ar], b]; worst = 0;
    for (let i = 1; i < n; i++) { const t = u[i], x = c[0][0] * B0(t) + c[1][0] * B1(t) + c[2][0] * B2(t) + c[3][0] * B3(t) - p[i0 + i][0], y = c[0][1] * B0(t) + c[1][1] * B1(t) + c[2][1] * B2(t) + c[3][1] * B3(t) - p[i0 + i][1], e = x * x + y * y; if (e > worst) { worst = e; at = i0 + i; } }
    if (worst <= tol * tol) { out.push(c); return; }
    if (worst > tol * tol * 30) break;
    for (let i = 1; i < n; i++) { // Newton: mejor parámetro para cada punto
      const t = u[i], s = 1 - t, q = p[i0 + i]; let fx = -q[0], fy = -q[1]; const w = [s ** 3, 3 * s * s * t, 3 * s * t * t, t ** 3]; for (let k = 0; k < 4; k++) { fx += c[k][0] * w[k]; fy += c[k][1] * w[k]; }
      const d = (k, j) => c[k + 1][j] - c[k][j], dx = 3 * (d(0, 0) * s * s + 2 * d(1, 0) * s * t + d(2, 0) * t * t), dy = 3 * (d(0, 1) * s * s + 2 * d(1, 1) * s * t + d(2, 1) * t * t), e = (k, j) => c[k + 2][j] - 2 * c[k + 1][j] + c[k][j], ex = 6 * (e(0, 0) * s + e(1, 0) * t), ey = 6 * (e(0, 1) * s + e(1, 1) * t), den = dx * dx + dy * dy + fx * ex + fy * ey; if (Math.abs(den) > 1e-9) u[i] = clamp(t - (fx * dx + fy * dy) / den, 0, 1);
    }
  }
  at = clamp(at, i0 + 1, i1 - 1); const r = Math.min(4, at - i0, i1 - at), A = p[at - Math.max(1, r)], B = p[at + Math.max(1, r)], l = hypot(A[0] - B[0], A[1] - B[1]) || 1, T = [(A[0] - B[0]) / l, (A[1] - B[1]) / l];
  fitCubic(p, i0, at, t0, T, tol, out, depth + 1); fitCubic(p, at, i1, [-T[0], -T[1]], t1, tol, out, depth + 1);
}
const chordDev = (p) => { const a = p[0], b = p.at(-1), dx = b[0] - a[0], dy = b[1] - a[1], l = hypot(dx, dy); let m = 0; for (const q of p) m = Math.max(m, l < 1e-6 ? hypot(q[0] - a[0], q[1] - a[1]) : Math.abs((q[0] - a[0]) * dy - (q[1] - a[1]) * dx) / l); return m; };
/** De puntos densos a curva con pocos nodos. px = tamaño de un píxel original en estas unidades. */
export function fitPath(raw, {px = 1, smooth = 1, corners = 1, closed = true} = {}) {
  const {pts, step, length} = resample(raw, 0.7 * px, closed); if (length < 3 * px) return null;
  const tol = (0.16 + 0.22 * smooth) * px;
  if (closed && smooth > 0) {
    const c = circleFit(pts); if (c && c.r > 1.5 * px && c.dev < Math.max(tol * 1.1, Math.min(1.1 * px, c.r * 0.006)) && Math.abs(length - 2 * Math.PI * c.r) < c.r * 0.5) { const k = c.r * 0.5522847498, s = Math.sign(ringArea(pts)) || 1; return {closed: true, circle: true, segs: [[1, 0], [0, s], [-1, 0], [0, -s]].map(([x, y]) => ({x: c.x + c.r * x, y: c.y + c.r * y, ix: s * y * k, iy: -s * x * k, ox: -s * y * k, oy: s * x * k}))}; }
  }
  const cs = corners > 0 && (!closed || length > 22 * px) ? findCorners(pts, step, px, clamp(68 - 24 * corners, 18, 80), closed) : [], n = pts.length, sections = [], drop = Math.max(1, Math.round(1.1 * px / step));
  const slice = (i, j) => { const o = []; for (let k = i; k <= j; k++) o.push(pts[((k % n) + n) % n]); return o; };
  if (closed) {
    if (!cs.length) { const start = 0, p = slice(start, start + n), A = p[p.length - 4] || p[0], B = p[3], l = hypot(B[0] - A[0], B[1] - A[1]) || 1; sections.push({p, t0: [(B[0] - A[0]) / l, (B[1] - A[1]) / l], t1: [(A[0] - B[0]) / l, (A[1] - B[1]) / l]}); }
    else cs.forEach((c, k) => { const d = cs[(k + 1) % cs.length], j = k + 1 < cs.length ? d.i : d.i + n, mid = j - c.i > drop * 2 ? slice(c.i + drop, j - drop) : []; sections.push({p: [c.c, ...mid, d.c]}); });
  } else { const marks = [{i: 0, c: pts[0], end: true}, ...cs, {i: n - 1, c: pts[n - 1], end: true}]; for (let k = 0; k + 1 < marks.length; k++) { const a = marks[k], b = marks[k + 1], x = a.i + (a.end ? 1 : drop), y = b.i - (b.end ? 1 : drop); sections.push({p: [a.c, ...(y >= x ? slice(x, y) : []), b.c]}); } }
  const beziers = [];
  for (const s of sections) {
    const p = s.p;
    if (!s.t0 && chordDev(p) < Math.max(tol, 0.34 * px)) { beziers.push([p[0], p[0], p.at(-1), p.at(-1)]); continue; }
    // Alisado leve entre esquinas (las puntas no se mueven): quita el temblor del JPG sin comerse el dibujo.
    const R = Math.round(1.8 * smooth * px / step); if (R > 0 && p.length > 6) { const src = p.map((q) => q.slice()), N = src.length, loop = !!s.t0; for (let i = loop ? 0 : 1; i < (loop ? N : N - 1); i++) { const r = loop ? R : Math.min(R, i, N - 1 - i); let x = 0, y = 0, g = 0; for (let j = -r; j <= r; j++) { const v = src[loop ? (((i + j) % (N - 1)) + N - 1) % (N - 1) : i + j], e = Math.exp(-2.2 * j * j / (R * R)); x += v[0] * e; y += v[1] * e; g += e; } p[i] = [x / g, y / g]; } }
    const k = Math.min(p.length - 1, Math.max(2, Math.round(2.2 * px / step))), dir = (u, v) => { const l = hypot(v[0] - u[0], v[1] - u[1]) || 1; return [(v[0] - u[0]) / l, (v[1] - u[1]) / l]; };
    const a = p[0], b = p.at(-1);
    fitCubic(p, 0, p.length - 1, s.t0 || dir(a, p[k]), s.t1 || dir(b, p[p.length - 1 - k]), tol, beziers);
  }
  const segs = []; const m = beziers.length;
  for (let i = 0; i < m; i++) { const b = beziers[i], q = closed ? beziers[(i + m - 1) % m] : beziers[i - 1]; segs.push({x: b[0][0], y: b[0][1], ix: q ? q[2][0] - q[3][0] : 0, iy: q ? q[2][1] - q[3][1] : 0, ox: b[1][0] - b[0][0], oy: b[1][1] - b[0][1]}); }
  if (!closed) { const b = beziers.at(-1); segs.push({x: b[3][0], y: b[3][1], ix: b[2][0] - b[3][0], iy: b[2][1] - b[3][1], ox: 0, oy: 0}); }
  return segs.length >= 2 ? {segs, closed} : null;
}
/** Curva a puntos con error menor a tol (para las piezas del Acomodo, que trabajan con puntos). */
export function flattenPath(path, tol = 0.02) {
  const {segs, closed} = path, out = [], n = segs.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = segs[i], b = segs[(i + 1) % n], c1 = [a.x + a.ox, a.y + a.oy], c2 = [b.x + b.ix, b.y + b.iy]; out.push([a.x, a.y]);
    const dd = Math.max(hypot(a.x - 2 * c1[0] + c2[0], a.y - 2 * c1[1] + c2[1]), hypot(c1[0] - 2 * c2[0] + b.x, c1[1] - 2 * c2[1] + b.y)), k = Math.min(64, Math.ceil(Math.sqrt(dd * 0.75 / tol))); if (Math.abs(a.ox) + Math.abs(a.oy) + Math.abs(b.ix) + Math.abs(b.iy) < 1e-9) continue;
    for (let j = 1; j < k; j++) { const t = j / k; out.push([a.x * B0(t) + c1[0] * B1(t) + c2[0] * B2(t) + b.x * B3(t), a.y * B0(t) + c1[1] * B1(t) + c2[1] * B2(t) + b.y * B3(t)]); }
  }
  if (!closed) out.push([segs[n - 1].x, segs[n - 1].y]);
  return out;
}

/* ------------------------------------------------------------ 4 · línea central */
function thin(m, w, h) {
  // Zhang-Suen: adelgaza hasta un píxel de ancho sin romper la línea.
  let list = []; for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (m[y * w + x]) list.push(y * w + x);
  for (let any = true; any;) { any = false; for (let pass = 0; pass < 2; pass++) { const del = []; for (const i of list) { const p2 = m[i - w], p3 = m[i - w + 1], p4 = m[i + 1], p5 = m[i + w + 1], p6 = m[i + w], p7 = m[i + w - 1], p8 = m[i - 1], p9 = m[i - w - 1], b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9; if (b < 2 || b > 6) continue; const a = (!p2 && p3) + (!p3 && p4) + (!p4 && p5) + (!p5 && p6) + (!p6 && p7) + (!p7 && p8) + (!p8 && p9) + (!p9 && p2); if (a !== 1) continue; if (pass ? p2 * p4 * p8 || p2 * p6 * p8 : p2 * p4 * p6 || p4 * p6 * p8) continue; del.push(i); } if (del.length) { any = true; for (const i of del) m[i] = 0; list = list.filter((i) => m[i]); } } }
  return list;
}
/** Distancia aproximada al borde (medio ancho del trazo). */
function halfWidth(m, w, h) {
  const d = new Float32Array(w * h); for (let i = 0; i < d.length; i++) d[i] = m[i] ? 1e6 : 0; const D = Math.SQRT2;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (d[i]) d[i] = Math.min(d[i], d[i - 1] + 1, d[i - w] + 1, d[i - w - 1] + D, d[i - w + 1] + D); }
  for (let y = h - 2; y > 0; y--) for (let x = w - 2; x > 0; x--) { const i = y * w + x; if (d[i]) d[i] = Math.min(d[i], d[i + 1] + 1, d[i + w] + 1, d[i + w + 1] + D, d[i + w - 1] + D); }
  return d;
}
function centerPaths(mask, w, h, px) {
  const m = mask.slice(), hw = halfWidth(mask, w, h), sk = thin(m, w, h), N8 = [1, w + 1, w, w - 1, -1, -w - 1, -w, -w + 1];
  // Vecinos sin contar diagonales que ya están unidas por un lado (evita cruces falsos).
  const nb = (i) => { const o = []; for (let k = 0; k < 8; k++) { const j = i + N8[k]; if (!m[j]) continue; if (k & 1 && (m[i + N8[k - 1]] || m[i + N8[(k + 1) % 8]])) continue; o.push(j); } return o; };
  const deg = new Map(sk.map((i) => [i, nb(i)])), node = new Map(); let nn = 0;
  // Cruces pegados = un solo nudo.
  for (const i of sk) if (deg.get(i).length !== 2 && !node.has(i)) { const q = [i], id = nn++; node.set(i, id); while (q.length) for (const j of deg.get(q.pop())) if (!node.has(j) && deg.get(j).length > 2 && deg.get(i).length > 2) { node.set(j, id); q.push(j); } }
  const P = (i) => [i % w + .5, ((i / w) | 0) + .5]; let edges = []; const used = new Set();
  const walk = (a, b) => { const path = [a]; let prev = a, cur = b; for (;;) { path.push(cur); if (node.has(cur)) break; used.add(cur); const nx = deg.get(cur).find((j) => j !== prev && !(node.has(j) && node.get(j) === node.get(a) && path.length < 3 && j !== a)); if (nx === undefined || (nx !== a && used.has(nx) && !node.has(nx))) break; prev = cur; cur = nx; } return path; };
  const center = new Map(); for (const [i, id] of node) { const c = center.get(id) || [0, 0, 0, 0]; const [x, y] = P(i); c[0] += x; c[1] += y; c[2]++; c[3] = Math.max(c[3], hw[i]); center.set(id, c); }
  for (const [i, id] of node) for (const j of deg.get(i)) { if (node.has(j)) continue; if (used.has(j)) continue; const path = walk(i, j), z = path.at(-1), end = node.has(z) ? node.get(z) : null; edges.push({a: id, b: end, pts: path.map(P)}); }
  const loops = []; for (const i of sk) if (!used.has(i) && !node.has(i)) { const path = [i]; used.add(i); let cur = i; for (;;) { const nx = deg.get(cur).find((j) => !used.has(j)); if (nx === undefined) break; used.add(nx); path.push(nx); cur = nx; } if (path.length > 6 * px) loops.push({pts: path.map(P), closed: true}); }
  for (const e of edges) { for (const [k, id] of [[0, e.a], [e.pts.length - 1, e.b]]) if (id !== null && center.has(id)) { const c = center.get(id); e.pts[k] = [c[0] / c[2], c[1] / c[2]]; } }
  // Ramitas: puntas más cortas que el ancho del trazo salen del adelgazado, no del dibujo.
  const len = (p) => { let L = 0; for (let i = 1; i < p.length; i++) L += hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return L; };
  for (let again = true; again;) { again = false; const cnt = new Map(); for (const e of edges) for (const id of [e.a, e.b]) if (id !== null) cnt.set(id, (cnt.get(id) || 0) + 1); const ends = (id) => id === null || cnt.get(id) === 1; const bad = edges.filter((e) => ends(e.a) !== ends(e.b) && len(e.pts) < 1.08 * (center.get(ends(e.a) ? e.b : e.a)?.[3] || 0) + 0.8 * px).sort((x, y) => len(x.pts) - len(y.pts))[0]; if (bad) { edges = edges.filter((e) => e !== bad); again = true; } }
  // En cada nudo se unen las dos líneas que siguen más derecho: una firma sale en pocos trazos largos.
  const dirAt = (e, id) => { const p = e.a === id ? e.pts : e.pts.slice().reverse(), q = p[Math.min(p.length - 1, Math.round(5 * px))], l = hypot(q[0] - p[0][0], q[1] - p[0][1]) || 1; return [(q[0] - p[0][0]) / l, (q[1] - p[0][1]) / l]; };
  for (const id of center.keys()) for (;;) {
    const es = edges.filter((e) => !e.done && (e.a === id || e.b === id) && e.a !== e.b); let best = null;
    for (let i = 0; i < es.length; i++) for (let j = i + 1; j < es.length; j++) { const u = dirAt(es[i], id), v = dirAt(es[j], id), d = u[0] * v[0] + u[1] * v[1]; if (d < (es.length === 2 ? 0.2 : -0.5) && (!best || d < best.d)) best = {d, a: es[i], b: es[j]}; }
    if (!best) break; const A = best.a.b === id ? best.a : {a: best.a.b, b: id, pts: best.a.pts.slice().reverse()}, B = best.b.a === id ? best.b : {a: id, b: best.b.a, pts: best.b.pts.slice().reverse()};
    edges = edges.filter((e) => e !== best.a && e !== best.b); edges.push({a: A.a, b: B.b, pts: [...A.pts, ...B.pts.slice(1)]});
  }
  const smoothPts = (p, closed) => { const R = Math.max(2, Math.round(1.6 * px)), n = p.length; return p.map((q, i) => { const r = closed ? R : Math.min(R, i, n - 1 - i); let x = 0, y = 0, s = 0; for (let k = -r; k <= r; k++) { const v = p[((i + k) % n + n) % n], g = Math.exp(-k * k / (R * R)); x += v[0] * g; y += v[1] * g; s += g; } return [x / s, y / s]; }); };
  let sum = 0; for (const i of sk) sum += hw[i];
  return {width: sk.length ? 2 * sum / sk.length : 0, paths: [...edges.filter((e) => len(e.pts) > 3 * px).map((e) => ({pts: smoothPts(e.pts, e.a !== null && e.a === e.b), closed: e.a !== null && e.a === e.b})), ...loops.map((l) => ({pts: smoothPts(l.pts, true), closed: true}))]};
}

/* ------------------------------------------------------------ 5 · colores */
const hex = (c) => '#' + c.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
const cdist = (a, b) => { const r = a[0] - b[0], g = a[1] - b[1], u = a[2] - b[2]; return Math.sqrt(0.9 * r * r + 1.3 * g * g + 0.8 * u * u); };
/** Colores planos del dibujo: solo cuentan zonas lisas, así las orillas difuminadas no inventan colores. */
export function findPalette({r, g, b, w, h}, want = 0) {
  const map = new Map(); let total = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x, e = Math.max(Math.abs(r[i - 1] - r[i + 1]), Math.abs(g[i - 1] - g[i + 1]), Math.abs(b[i - 1] - b[i + 1]), Math.abs(r[i - w] - r[i + w]), Math.abs(g[i - w] - g[i + w]), Math.abs(b[i - w] - b[i + w])); if (e > 26) continue; const k = (r[i] >> 3) << 10 | (g[i] >> 3) << 5 | b[i] >> 3; let c = map.get(k); if (!c) map.set(k, c = [0, 0, 0, 0]); c[0] += r[i]; c[1] += g[i]; c[2] += b[i]; c[3]++; total++; }
  let cl = [...map.values()].map((c) => ({c: [c[0] / c[3], c[1] / c[3], c[2] / c[3]], n: c[3]})).sort((a, b) => b.n - a.n); const out = [];
  const near = want ? 26 : 44;
  for (const x of cl) { let q = null, bd = near; for (const o of out) { const d = cdist(o.c, x.c); if (d < bd) { bd = d; q = o; } } if (q) { q.n += x.n; const t = x.n / q.n; if (bd < 24) q.c = q.c.map((v, i) => v + (x.c[i] - v) * t); } else out.push({c: x.c.slice(), n: x.n}); }
  // Tonos cercanos y escasos (halo del JPG alrededor de un color grande) se suman a ese color.
  out.sort((a, b) => b.n - a.n);
  if (!want) for (let i = out.length - 1; i > 0; i--) { const q = out.slice(0, i).find((o) => cdist(o.c, out[i].c) < (out[i].n < o.n / 25 ? 85 : 44)); if (q) { q.n += out[i].n; out.splice(i, 1); } }
  const min = Math.max(14, total * 0.0006);
  let res = out.filter((o) => o.n >= min);
  // Un color que es la mezcla de otros dos mucho más grandes suele ser orilla, no tinta.
  if (!want) res = res.filter((o) => !(o.n < total * 0.006 && res.some((a) => a.n > o.n * 6 && res.some((b) => b !== a && b.n > o.n * 6 && segDist(o.c, a.c, b.c) < 20))));
  return (want ? res.slice(0, want) : res.slice(0, 10)).map((o) => ({rgb: o.c.map((v) => (v > 248 ? 255 : v < 8 ? 0 : v)), n: o.n / Math.max(1, total)}));
}
function segDist(p, a, b) { const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1, t = clamp(((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / l, 0, 1); return cdist(p, [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t]); }
/**
 * Por píxel, qué tan dentro está de cada color. En la orilla solo compiten los colores que de verdad están al lado:
 * el gris entre blanco y negro no se vuelve un tercer color. El fondo es otro «color» aunque sea igual a uno del dibujo.
 */
function colorLabels(im, pal, dropBg, px) {
  const {r, g, b, w, h, a, alpha} = im, n = w * h, K = pal.length, lab = new Int8Array(n).fill(-1), rgb = pal.map((p) => p.rgb), at = [0, 0, 0];
  const d = pal.map(() => new Float32Array(n));
  for (let i = 0; i < n; i++) { at[0] = r[i]; at[1] = g[i]; at[2] = b[i]; let bi = 0, bd = 1e9; for (let k = 0; k < K; k++) { const v = cdist(at, rgb[k]); d[k][i] = v; if (v < bd) { bd = v; bi = k; } } if (bd < 34) lab[i] = bi; }
  // Fondo: lo que toca la orilla de la imagen con el color que más la toca (o lo transparente).
  let bgColor = -1; const BG = K;
  if (dropBg) {
    const cnt = new Array(K).fill(0); let tot = 0; const edge = (i) => { tot++; if (lab[i] >= 0) cnt[lab[i]]++; }; for (let x = 0; x < w; x++) { edge(x); edge((h - 1) * w + x); } for (let y = 0; y < h; y++) { edge(y * w); edge(y * w + w - 1); }
    const m = cnt.indexOf(Math.max(...cnt)); if (cnt[m] > tot * 0.35) bgColor = m;
    if (bgColor >= 0) { const st = []; const push = (i) => { if (lab[i] === bgColor) { lab[i] = BG; st.push(i); } }; for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); } for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); } while (st.length) { const i = st.pop(), x = i % w; if (x) push(i - 1); if (x < w - 1) push(i + 1); if (i >= w) push(i - w); if (i < n - w) push(i + w); } }
    if (alpha) for (let i = 0; i < n; i++) if (a[i] < 0.5) lab[i] = BG;
  }
  // Colores presentes alrededor de cada píxel (máscara de bits, dilatada).
  const R = Math.max(2, Math.round(1.6 * px)), bits = new Uint16Array(n), t = new Uint16Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0; for (let k = Math.max(0, x - R); k <= Math.min(w - 1, x + R); k++) { const q = lab[y * w + k]; if (q >= 0) v |= 1 << q; } t[y * w + x] = v; }
  for (let y = 0; y < h; y++) for (let k = Math.max(0, y - R); k <= Math.min(h - 1, y + R); k++) for (let x = 0; x < w; x++) bits[y * w + x] |= t[k * w + x];
  // Detalle más fino que la vecindad (letra chica): si los colores de al lado no explican el tono, se suma solo el color
  // que mejor lo explica como mezcla. Así un trazo rosado sobre rojo es blanco delgado, no amarillo.
  const colorOf = (k) => (k === BG ? (bgColor >= 0 ? rgb[bgColor] : [255, 255, 255]) : rgb[k]), allBits = (1 << K) - 1;
  for (let i = 0; i < n; i++) {
    const m = bits[i]; if (!m) { bits[i] = allBits; continue; } if (lab[i] >= 0) continue;
    at[0] = r[i]; at[1] = g[i]; at[2] = b[i]; const L = []; for (let k = 0; k <= K; k++) if (m >> k & 1) L.push(k);
    let own = 1e9; for (let x = 0; x < L.length; x++) for (let y = x; y < L.length; y++) own = Math.min(own, segDist(at, colorOf(L[x]), colorOf(L[y]))); if (own < 30) continue;
    let bk = -1, bd = own * 0.6; for (let k = 0; k < K; k++) if (!(m >> k & 1)) for (const l of L) { const v = segDist(at, colorOf(l), rgb[k]); if (v < bd) { bd = v; bk = k; } } if (bk >= 0) bits[i] |= 1 << bk;
  }
  const bgc = bgColor < 0 ? null : d[bgColor], dist = (k, i) => (k === BG ? (bgc ? bgc[i] : 1e3) : d[k][i]);
  /** Campo del conjunto S (función de etiqueta): > 0 dentro. */
  const field = (inS) => {
    const f = new Float32Array(n), S = [], N = []; for (let k = 0; k <= K; k++) if (k < K || bgColor >= 0 || alpha) (inS(k) ? S : N).push(k);
    for (let i = 0; i < n; i++) {
      if (lab[i] >= 0) { const q = bits[i]; if ((q & (q - 1)) === 0) { f[i] = inS(lab[i]) ? 1 : -1; continue; } }
      let m = bits[i], ds = 1e9, dn = 1e9; for (const k of S) if (m >> k & 1) ds = Math.min(ds, dist(k, i)); for (const k of N) if (m >> k & 1) dn = Math.min(dn, dist(k, i));
      f[i] = ds > 1e8 ? -1 : dn > 1e8 ? 1 : (dn - ds) / Math.max(1e-6, dn + ds);
    }
    return f;
  };
  return {field, bgColor, K, BG};
}

/* ------------------------------------------------------------ entrada principal */
/**
 * img: {data (RGBA), width, height}. Devuelve {layers: [{color, area, paths}], w, h, threshold, palette, stats}
 * con las curvas en píxeles de la imagen recibida.
 */
export function vectorizeImage(img, options = {}) {
  const o = {...DEFAULTS, ...options}, base = channels(img), big = Math.max(base.w, base.h), s = big < 700 ? 3 : big < 1500 ? 2 : 1, w = base.w * s, h = base.h * s, layers = [];
  const speck = Math.max(0, o.speckle) * s * s, fit = {px: s * (o.grain || 1), smooth: o.smooth, corners: o.corners};
  const back = (p) => { for (const g of p.segs) { g.x /= s; g.y /= s; g.ix /= s; g.iy /= s; g.ox /= s; g.oy /= s; } return p; };
  const trace = (f, color) => {
    const all = isoRings(f, w, h).map((r) => ({r, a: ringArea(r)})), sign = Math.sign(all.reduce((m, x) => (Math.abs(x.a) > Math.abs(m) ? x.a : m), 0)) || 1, paths = [];
    // Un hueco chico (el ojo de una letra) importa más que una mancha del mismo tamaño.
    const rings = all.filter((x) => Math.abs(x.a) >= Math.max(Math.sign(x.a) === sign ? speck : speck / 2.5, 2 * s * s));
    for (const {r, a} of rings) { const p = fitPath(r, fit); if (p) paths.push({...back(p), area: Math.abs(a) / s / s, hole: Math.sign(a) !== sign}); }
    if (paths.length) layers.push({color, paths, area: paths.reduce((t, p) => t + (p.hole ? -1 : 1) * p.area, 0)});
  };
  let threshold = null, palette = null, lineWidth = null;
  if (o.mode === 'color') {
    const im = {...base, w, h}; for (const c of ['r', 'g', 'b']) im[c] = blur(upscale(base[c], base.w, base.h, s), w, h, 0.42 * o.clean * s); if (base.alpha) { im.a = upscale(base.a.map((v) => v * 255), base.w, base.h, s).map((v) => v / 255); }
    const pal = o.palette ? o.palette.map((c) => ({rgb: [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)), n: 0})) : findPalette(im, o.colors);
    const L = colorLabels(im, pal, o.dropBg, s); palette = pal.map((p, k) => ({color: hex(p.rgb), share: p.n, bg: k === L.bgColor}));
    const areas = pal.map((_, k) => { const f = L.field((q) => q === k); let n = 0; for (const v of f) if (v > 0) n++; return {k, f, n}; }).filter((x) => x.n > speck).sort((x, y) => y.n - x.n);
    areas.forEach((x, i) => { const above = new Set(areas.slice(i).map((q) => q.k)); trace(o.stacked && i < areas.length - 1 ? L.field((q) => above.has(q)) : x.f, palette[x.k].color); });
  } else {
    let lum = new Float32Array(base.w * base.h); for (let i = 0; i < lum.length; i++) lum[i] = 0.299 * base.r[i] + 0.587 * base.g[i] + 0.114 * base.b[i];
    if (o.flatten) lum = flattenLight(lum, base.w, base.h);
    lum = blur(upscale(lum, base.w, base.h, s), w, h, 0.42 * o.clean * s);
    threshold = o.threshold ?? autoThreshold(lum); const f = new Float32Array(w * h), sg = o.invert ? -1 : 1; for (let i = 0; i < f.length; i++) f[i] = sg * (threshold - lum[i]);
    if (o.invert && base.alpha) { const al = upscale(base.a.map((v) => v * 255), base.w, base.h, s); for (let i = 0; i < f.length; i++) f[i] = Math.min(f[i], al[i] - 127.5); }
    if (o.mode === 'line') {
      const mask = new Uint8Array(w * h); for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) mask[y * w + x] = f[y * w + x] > 0 ? 1 : 0;
      dropSmall(mask, w, h, speck, 1); dropSmall(mask, w, h, speck, 0); // manchas y poros
      for (let x = 0; x < w; x++) mask[x] = mask[(h - 1) * w + x] = 0; for (let y = 0; y < h; y++) mask[y * w] = mask[y * w + w - 1] = 0;
      const c = centerPaths(mask, w, h, s), paths = []; lineWidth = c.width / s;
      for (const p of c.paths) { const q = fitPath(p.pts, {...fit, closed: p.closed}); if (q) paths.push({...back(q), area: 0, hole: false}); }
      if (paths.length) layers.push({color: '#000000', line: true, paths, area: 0});
    } else trace(f, '#000000');
  }
  const paths = layers.flatMap((l) => l.paths);
  return {layers, w: base.w, h: base.h, threshold, palette, lineWidth, stats: {paths: paths.length, nodes: paths.reduce((t, p) => t + p.segs.length, 0)}};
}
/** Quita manchas (value 1) o tapa poros (value 0) de menos de min píxeles. */
function dropSmall(m, w, h, min, value) {
  const seen = new Uint8Array(w * h); for (let s = 0; s < m.length; s++) { if (seen[s] || m[s] !== value) continue; const st = [s], all = [s]; seen[s] = 1; while (st.length) { const i = st.pop(), x = i % w; for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < m.length && !seen[j] && m[j] === value) { seen[j] = 1; st.push(j); all.push(j); } } if (all.length < min) for (const i of all) m[i] = 1 - value; }
}
/** Atributo «d» de SVG de una lista de curvas. */
export function pathsToD(paths, k = 1, dx = 0, dy = 0) {
  const f = (v) => +v.toFixed(3), X = (v) => f(v * k + dx), Y = (v) => f(v * k + dy);
  return paths.map(({segs, closed}) => { let d = `M${X(segs[0].x)} ${Y(segs[0].y)}`; const n = segs.length; for (let i = 0; i < (closed ? n : n - 1); i++) { const a = segs[i], b = segs[(i + 1) % n]; d += Math.abs(a.ox) + Math.abs(a.oy) + Math.abs(b.ix) + Math.abs(b.iy) < 1e-9 ? `L${X(b.x)} ${Y(b.y)}` : `C${X(a.x + a.ox)} ${Y(a.y + a.oy)} ${X(b.x + b.ix)} ${Y(b.y + b.iy)} ${X(b.x)} ${Y(b.y)}`; } return d + (closed ? 'Z' : ''); }).join('');
}
/** Regresa el resultado a otra escala (la imagen limpia de la IA es más grande que la original). */
export function scaleResult(r, k) {
  if (k === 1) return r;
  for (const l of r.layers) for (const p of l.paths) { if (p.area) p.area *= k * k; for (const q of p.segs) for (const c of ['x', 'y', 'ix', 'iy', 'ox', 'oy']) q[c] *= k; }
  if (r.lineWidth) r.lineWidth *= k; return r;
}
/** Tolerancia de curva en imagen limpiada con IA: en las chicas se cuida cada detalle; en las grandes, menos nodos y rectas más rectas. */
export const grainFor = (w, h, s) => Math.max(1, clamp(Math.max(w, h) / 220, 1, 2.2) * s / 4);
/** La IA mueve un poco los tonos: cada color encontrado regresa al tono exacto de la imagen original. */
export function trueColors(r, {data}) {
  if (!r.palette) return r;
  const map = new Map(), pal = r.palette.map((p) => [1, 3, 5].map((i) => parseInt(p.color.slice(i, i + 2), 16))), hist = pal.map(() => new Map()), step = Math.max(1, Math.floor(data.length / 4 / 400000)) * 4;
  for (let i = 0; i < data.length; i += step) { if (data[i + 3] < 250) continue; for (let k = 0; k < pal.length; k++) if (cdist([data[i], data[i + 1], data[i + 2]], pal[k]) < 18) { const c = data[i] << 16 | data[i + 1] << 8 | data[i + 2]; hist[k].set(c, (hist[k].get(c) || 0) + 1); } }
  const used = new Set();
  // El tono que más se repite; si dos colores cayeran en el mismo, el segundo se queda como estaba.
  r.palette.forEach((p, k) => { let best = -1, n = 0; for (const [c, m] of hist[k]) if (m > n) { n = m; best = c; } let c = best < 0 ? p.color : '#' + best.toString(16).padStart(6, '0'); if (used.has(c)) c = p.color; used.add(c); map.set(p.color, c); });
  for (const p of r.palette) p.color = map.get(p.color); for (const l of r.layers) l.color = map.get(l.color) || l.color; return r;
}
