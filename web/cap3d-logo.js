// LZ Studio Tools · Gorras 3D: detección del logo, contorno de la placa y geometrías del acabado.
import * as THREE from './box/vendor/three.module.min.js';

const MAX_TEX = 2048, WORK = 640;
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };

async function decode(file) {
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url; await img.decode();
      const w = img.naturalWidth || 1024, h = img.naturalHeight || 1024, k = MAX_TEX / Math.max(w, h);
      const c = mk(w * k, h * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c;
    } finally { URL.revokeObjectURL(url); }
  }
  return await createImageBitmap(file);
}

/** Quita un fondo sólido conectado a los bordes (para JPG o PNG sin transparencia). */
function removeSolidBackground(ctx, w, h, tolerance = 38) {
  const img = ctx.getImageData(0, 0, w, h), d = img.data;
  const corners = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].map(([x, y]) => (y * w + x) * 4);
  const ref = [0, 1, 2].map(k => corners.reduce((s, i) => s + d[i + k], 0) / 4);
  const t2 = tolerance * tolerance * 3, seen = new Uint8Array(w * h), stack = [];
  const near = i => { const a = d[i * 4] - ref[0], b = d[i * 4 + 1] - ref[1], c = d[i * 4 + 2] - ref[2]; return a * a + b * b + c * c <= t2; };
  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
  let removed = 0;
  while (stack.length) {
    const i = stack.pop(); if (seen[i]) continue; seen[i] = 1; if (!near(i)) continue;
    d[i * 4 + 3] = 0; removed++;
    const x = i % w, y = (i / w) | 0;
    if (x > 0) stack.push(i - 1); if (x < w - 1) stack.push(i + 1); if (y > 0) stack.push(i - w); if (y < h - 1) stack.push(i + w);
  }
  // Suaviza el borde: píxeles cercanos al color del fondo junto a la zona eliminada.
  ctx.putImageData(img, 0, 0); return removed / (w * h);
}

/** Carga el archivo, detecta el logo (transparencia o fondo sólido) y lo recorta a su contenido. */
export async function loadLogo(file, { removeBackground = 'auto' } = {}) {
  const src = await decode(file);
  const sw = src.width, sh = src.height, k = Math.min(1, MAX_TEX / Math.max(sw, sh));
  const c = mk(sw * k, sh * k), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(src, 0, 0, c.width, c.height); src.close?.();
  let data = g.getImageData(0, 0, c.width, c.height).data, transparent = 0;
  for (let i = 3; i < data.length; i += 16) if (data[i] < 250) transparent++;
  const hasAlpha = transparent / (data.length / 16) > 0.01;
  let bgRemoved = 0;
  if (removeBackground === true || (removeBackground === 'auto' && !hasAlpha)) { bgRemoved = removeSolidBackground(g, c.width, c.height); data = g.getImageData(0, 0, c.width, c.height).data; }
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (data[(y * c.width + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) throw new Error('No se detectó ningún logo: la imagen está vacía o es de un solo color.');
  const out = mk(x1 - x0 + 1, y1 - y0 + 1); out.getContext('2d').drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return { canvas: out, aspect: out.width / out.height, hasAlpha, bgRemoved, name: file.name };
}

// ------------------------- Campo de distancia y contorno -------------------------
function edt1d(f, n, d, v, z) {
  let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s; do { const p = v[k]; s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p); if (s <= z[k]) k--; else break; } while (k >= 0);
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0; for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; const p = v[k]; d[q] = (q - p) * (q - p) + f[p]; }
}
function edt(mask, w, h, target) {
  const INF = 1e20, grid = new Float64Array(w * h), n = Math.max(w, h), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let i = 0; i < w * h; i++) grid[i] = mask[i] === target ? 0 : INF;
  for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) f[y] = grid[y * w + x]; edt1d(f, h, d, v, z); for (let y = 0; y < h; y++) grid[y * w + x] = d[y]; }
  for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) f[x] = grid[y * w + x]; edt1d(f, w, d, v, z); for (let x = 0; x < w; x++) grid[y * w + x] = Math.sqrt(d[x]); }
  return grid;
}
function marchingSquares(field, w, h, level) {
  // Devuelve lazos cerrados (coordenadas de píxel) donde field < level es "dentro".
  const inside = (x, y) => field[y * w + x] < level;
  const lerp = (a, b) => { const fa = a - level, fb = b - level; return fa / (fa - fb); };
  const key = (x, y, o) => (y * (w + 1) + x) * 2 + o; // o=0 arista horizontal (x..x+1,y), o=1 vertical (x,y..y+1)
  const pt = new Map(), next = new Map();
  const edgePoint = (x, y, o) => { const k = key(x, y, o); if (!pt.has(k)) { if (o === 0) pt.set(k, [x + lerp(field[y * w + x], field[y * w + x + 1]), y]); else pt.set(k, [x, y + lerp(field[y * w + x], field[(y + 1) * w + x])]); } return k; };
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const tl = inside(x, y), tr = inside(x + 1, y), br = inside(x + 1, y + 1), bl = inside(x, y + 1);
    const code = (tl << 3) | (tr << 2) | (br << 1) | bl; if (code === 0 || code === 15) continue;
    const T = () => edgePoint(x, y, 0), R = () => edgePoint(x + 1, y, 1), Bm = () => edgePoint(x, y + 1, 0), L = () => edgePoint(x, y, 1);
    const seg = (a, b) => next.set(a, b); // orientado: interior a la izquierda en coordenadas de imagen
    switch (code) {
      case 1: seg(L(), Bm()); break; case 2: seg(Bm(), R()); break; case 3: seg(L(), R()); break;
      case 4: seg(R(), T()); break; case 6: seg(Bm(), T()); break; case 7: seg(L(), T()); break;
      case 8: seg(T(), L()); break; case 9: seg(T(), Bm()); break; case 11: seg(T(), R()); break;
      case 12: seg(R(), L()); break; case 13: seg(R(), Bm()); break; case 14: seg(Bm(), L()); break;
      case 5: { const c = (field[y * w + x] + field[y * w + x + 1] + field[(y + 1) * w + x] + field[(y + 1) * w + x + 1]) / 4 < level; if (c) { seg(L(), T()); seg(R(), Bm()); } else { seg(L(), Bm()); seg(R(), T()); } break; }
      case 10: { const c = (field[y * w + x] + field[y * w + x + 1] + field[(y + 1) * w + x] + field[(y + 1) * w + x + 1]) / 4 < level; if (c) { seg(Bm(), L()); seg(T(), R()); } else { seg(Bm(), R()); seg(T(), L()); } break; }
    }
  }
  const loops = [], used = new Set();
  for (const start of next.keys()) {
    if (used.has(start)) continue; const loop = []; let k = start;
    while (k !== undefined && !used.has(k)) { used.add(k); loop.push(pt.get(k)); k = next.get(k); }
    if (loop.length > 8) loops.push(loop);
  }
  return loops;
}
function area(loop) { let a = 0; for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) a += (loop[j][0] - loop[i][0]) * (loop[j][1] + loop[i][1]); return a / 2; }
function pointIn(p, loop) { let c = false; for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) { const a = loop[i], b = loop[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
function rdp(points, eps) {
  if (points.length < 4) return points;
  const keep = new Uint8Array(points.length); keep[0] = keep[points.length - 1] = 1; const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let best = -1, bi = -1; const [ax, ay] = points[a], [bx, by] = points[b], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs(dy * points[i][0] - dx * points[i][1] + bx * ay - by * ax) / L; if (d > best) { best = d; bi = i; } }
    if (best > eps) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

function simplifyLoop(l) {
  // RDP sobre dos mitades: un lazo cerrado tiene extremos iguales y RDP los colapsaría.
  const h = l.length >> 1; if (h < 3) return l;
  const a = rdp(l.slice(0, h + 1), 0.35), b = rdp(l.slice(h).concat([l[0]]), 0.35);
  return a.slice(0, -1).concat(b.slice(0, -1));
}

/**
 * Contorno exterior de la placa (logo + borde), en cm, centrado en el logo.
 * widthCm = ancho del logo; borderCm = margen alrededor.
 */
export function patchOutline(logo, widthCm, borderCm) {
  const wp = logo.aspect >= 1 ? WORK : WORK * logo.aspect, hp = wp / logo.aspect;
  const pxPerCm = wp / widthCm, borderPx = Math.max(0, borderCm * pxPerCm), pad = Math.ceil(borderPx) + 4;
  const W = Math.ceil(wp + 2 * pad), H = Math.ceil(hp + 2 * pad), c = mk(W, H), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(logo.canvas, pad, pad, wp, hp);
  const a = g.getImageData(0, 0, W, H).data, mask = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) mask[i] = a[i * 4 + 3] > 110 ? 1 : 0;
  const dOut = edt(mask, W, H, 1), dIn = edt(mask, W, H, 0), field = new Float64Array(W * H);
  for (let i = 0; i < W * H; i++) field[i] = mask[i] ? -dIn[i] + 0.5 : dOut[i] - 0.5;
  let loops = marchingSquares(field, W, H, borderPx).map(simplifyLoop).filter(l => Math.abs(area(l)) > 30);
  // Solo contornos exteriores: la placa se corta por fuera, sin huecos interiores.
  loops = loops.filter((l, i) => !loops.some((o, j) => j !== i && Math.abs(area(o)) > Math.abs(area(l)) && pointIn(l[0], o)));
  const toCm = ([x, y]) => [(x - pad) / pxPerCm - widthCm / 2, (hp / 2 - (y - pad)) / pxPerCm];
  const heightCm = widthCm / logo.aspect;
  return {
    loops: loops.map(l => { const p = l.map(toCm); if (area(p) > 0) p.reverse(); return p; }),
    texRect: { x0: -pad / pxPerCm - widthCm / 2, y0: -heightCm / 2 - pad / pxPerCm, w: W / pxPerCm, h: H / pxPerCm },
    pixel: { pad, wp, hp, W, H, loops }
  };
}

/** Textura frontal de la placa: base de color en todo el contorno + logo impreso. */
export function patchTexture(logo, outline, borderColor, target = null) {
  const { pad, wp, hp, W, H, loops } = outline.pixel;
  // Con target se reutiliza un lienzo cuadrado fijo y la misma textura (sin crear memoria de video nueva en cada cambio).
  const S = target ? target.canvas.width : 0, k = target ? S / Math.max(W, H) : Math.min(4, MAX_TEX / Math.max(W, H));
  const c = target ? target.canvas : mk(W * k, H * k), g = c.getContext('2d');
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
  if (target) g.translate(0, S - H * k); // contenido abajo a la izquierda: v = 0 coincide con la base de la textura
  if (borderColor !== 'none') {
    g.fillStyle = borderColor; g.beginPath();
    for (const l of loops) { l.forEach(([x, y], i) => i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k)); g.closePath(); }
    g.fill(); g.lineWidth = 2; g.strokeStyle = borderColor; g.stroke();
  }
  g.drawImage(logo.canvas, pad * k, pad * k, wp * k, hp * k);
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (target) { const t = target.texture; t.repeat.set(W * k / S, H * k / S); t.offset.set(0, 0); t.needsUpdate = true; return t; }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/** Delaunay (Bowyer-Watson). Suficiente para unos miles de puntos. */
function delaunay(pts) {
  const n = pts.length; let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) { if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y; }
  const d = Math.max(maxX - minX, maxY - minY) * 20, mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
  const P = pts.concat([[mx - d, my - d], [mx + d, my - d], [mx, my + d]]);
  const circ = (a, b, c) => {
    const [ax, ay] = P[a], [bx, by] = P[b], [cx, cy] = P[c], D = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by)) || 1e-12;
    const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / D;
    const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / D;
    return [a, b, c, ux, uy, (ax - ux) ** 2 + (ay - uy) ** 2];
  };
  let tris = [circ(n, n + 1, n + 2)];
  // Inserción en orden espacial para que la búsqueda sea más estable.
  const order = [...pts.keys()].sort((i, j) => (pts[i][1] - pts[j][1]) || (pts[i][0] - pts[j][0]));
  for (const i of order) {
    const [px, py] = P[i], keep = [], edges = new Map();
    for (const t of tris) {
      if ((px - t[3]) ** 2 + (py - t[4]) ** 2 < t[5] * (1 + 1e-12)) {
        for (const [u, v] of [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]) { const k = u < v ? u + ',' + v : v + ',' + u; edges.set(k, edges.has(k) ? null : [u, v]); }
      } else keep.push(t);
    }
    for (const e of edges.values()) if (e) keep.push(circ(e[0], e[1], i));
    tris = keep;
  }
  return tris.filter(t => t[0] < n && t[1] < n && t[2] < n).map(t => [t[0], t[1], t[2]]);
}
function densify(loop, step) {
  const out = [];
  for (let i = 0; i < loop.length; i++) { const a = loop[i], b = loop[(i + 1) % loop.length], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)); for (let s = 0; s < n; s++) out.push([a[0] + (b[0] - a[0]) * s / n, a[1] + (b[1] - a[1]) * s / n]); }
  return out;
}
function distToLoop(p, loop) { let best = Infinity; for (let i = 0; i < loop.length; i++) { const a = loop[i], b = loop[(i + 1) % loop.length], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)); best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)); } return best; }

/**
 * Placa extruida con cara frontal teselada (para poder curvarla).
 * Grupos: 0 = cara impresa, 1 = canto y reverso.
 */
export function patchGeometry(outline, thicknessCm, step = 0) {
  if (!step) { const ar = outline.loops.reduce((s, l) => s + Math.abs(area(l)), 0); step = Math.max(0.22, Math.sqrt(ar / 2200)); }
  const pos = [], uv = [], idx = [], col = [], { x0, y0, w, h } = outline.texRect;
  let frontCount = 0;
  const loops = outline.loops.map(l => densify(l, step));
  const bevel = Math.min(0.05, thicknessCm * 0.3);
  // Cara frontal y reverso
  const faces = [];
  for (const loop of loops) {
    const xs = loop.map(p => p[0]), ys = loop.map(p => p[1]), steiner = [];
    for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) { const p = [x + (Math.floor(y / step) % 2) * step / 2, y]; if (pointIn(p, loop) && distToLoop(p, loop) > step * 0.45) steiner.push(p); }
    const all = loop.concat(steiner), inside = (x, y) => pointIn([x, y], loop);
    const L = loop.length, contourEdge = (a, b) => a < L && b < L && (Math.abs(a - b) === 1 || Math.abs(a - b) === L - 1);
    const mid = (a, b) => contourEdge(a, b) || inside((all[a][0] + all[b][0]) / 2, (all[a][1] + all[b][1]) / 2);
    const tris = delaunay(all).filter(([a, b, c]) => {
      const A = all[a], Bp = all[b], C = all[c];
      return inside((A[0] + Bp[0] + C[0]) / 3, (A[1] + Bp[1] + C[1]) / 3) && mid(a, b) && mid(b, c) && mid(a, c);
    }).map(([a, b, c]) => { const A = all[a], Bp = all[b], C = all[c]; return (Bp[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (Bp[1] - A[1]) > 0 ? [a, b, c] : [a, c, b]; });
    faces.push({ all, tris, loop });
  }
  for (const pass of ['front', 'back']) {
    for (const f of faces) {
      const base = pos.length / 3, z = pass === 'front' ? thicknessCm : 0;
      for (const [x, y] of f.all) { pos.push(x, y, z); uv.push((x - x0) / w, (y - y0) / h); col.push(1, 1, 1); }
      for (const [a, b, c] of f.tris) {
        const A = f.all[a], Bp = f.all[b], C = f.all[c];
        if (Math.abs((Bp[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (Bp[1] - A[1])) < 1e-7) continue; // triángulos degenerados: normales NaN
        pass === 'front' ? idx.push(base + a, base + b, base + c) : idx.push(base + a, base + c, base + b);
      }
    }
    if (pass === 'front') frontCount = idx.length;
  }
  // Canto con bisel ligero
  for (const loop of loops) {
    const n = loop.length, rings = [[0, 0], [thicknessCm - bevel, 0], [thicknessCm, bevel]], base = pos.length / 3;
    for (let i = 0; i < n; i++) {
      const a = loop[(i - 1 + n) % n], b = loop[(i + 1) % n]; let nx = b[1] - a[1], ny = -(b[0] - a[0]); const L = Math.hypot(nx, ny) || 1; nx /= L; ny /= L;
      for (const [z, inset] of rings) {
        pos.push(loop[i][0] - nx * inset, loop[i][1] - ny * inset, z); uv.push((loop[i][0] - x0) / w, (loop[i][1] - y0) / h);
        const k = z === 0 ? 0.58 : 1; col.push(k, k, k);   // el canto se oscurece hacia la gorra: se ve el grosor y que está pegada
      }
    }
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; for (let r = 0; r < 2; r++) { const a = base + i * 3 + r, b = base + j * 3 + r, c = a + 1, d = b + 1; idx.push(a, d, b, a, c, d); } }   // canto hacia afuera (antes quedaba al revés y se veía transparente)
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  g.addGroup(0, frontCount, 0); g.addGroup(frontCount, idx.length - frontCount, 1);
  return g;
}

/** Textura de vinil: colores originales del logo o un color sólido con el alfa del logo. */
export function vinylTexture(logo, solidColor) {
  const k = Math.min(1, 1536 / Math.max(logo.canvas.width, logo.canvas.height));
  const c = mk(logo.canvas.width * k, logo.canvas.height * k), g = c.getContext('2d');
  g.drawImage(logo.canvas, 0, 0, c.width, c.height);
  if (solidColor) { g.globalCompositeOperation = 'source-in'; g.fillStyle = solidColor; g.fillRect(0, 0, c.width, c.height); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
export function vinylGeometry(widthCm, aspect, thicknessCm, layers = 1) {
  const plane = () => new THREE.PlaneGeometry(widthCm, widthCm / aspect, 120, Math.max(8, Math.round(120 / aspect)));
  if (layers <= 1) { const g = plane(); g.translate(0, 0, thicknessCm); return g; }
  // Flock en capas: láminas apiladas con el mismo recorte. Las de abajo, más oscuras, forman el canto del relieve.
  const slices = Math.min(24, layers * 4), pos = [], uv = [], col = [], idx = [];
  for (let s = 0; s < slices; s++) {
    const g = plane(), t = s / (slices - 1), z = 0.006 + (thicknessCm - 0.006) * t;
    const shade = s === slices - 1 ? 1 : 0.42 + 0.4 * t, layerLine = (Math.round(t * layers * 4) % 4 === 0) ? 0.85 : 1;   // línea tenue donde se junta cada capa
    const base = pos.length / 3, P = g.attributes.position, U = g.attributes.uv;
    for (let i = 0; i < P.count; i++) { pos.push(P.getX(i), P.getY(i), z); uv.push(U.getX(i), U.getY(i)); const k = shade * (s === slices - 1 ? 1 : layerLine); col.push(k, k, k); }
    const I = g.index.array; for (let i = 0; i < I.length; i++) idx.push(base + I[i]);
    g.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  g.computeVertexNormals(); return g;
}
export const __test={marchingSquares,edt,area,rdp};
export { edt };
