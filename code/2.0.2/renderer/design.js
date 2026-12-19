/** Herramientas de diseño: texto, formas, trazar imagen, contorno desplazado (offset). */
import opentype from './vendor/opentype.module.js';
const Clipper = () => globalThis.ClipperLib;

export const ROLES = {
  cut: {label: 'Corte (contorno rojo)', stroke: {color: '#ff0000', widthMm: 0.1}, fill: null},
  engrave: {label: 'Marcado (contorno azul)', stroke: {color: '#0000ff', widthMm: 0.1}, fill: null},
  raster: {label: 'Grabado (relleno negro)', stroke: null, fill: {color: '#000000', rule: 'nonzero'}},
};
let serial = 0;
const element = (subpaths, role) => ({id: 'd' + Date.now().toString(36) + (serial++), z: serial, tag: 'path', subpaths, fill: ROLES[role].fill ? {...ROLES[role].fill} : null, stroke: ROLES[role].stroke ? {...ROLES[role].stroke} : null});
const closeRing = (pts) => ({points: pts, closed: true});

/* ------------------------------------------------------------ texto */
const fontCache = new Map();
export async function loadFont(bytes, key) { if (!fontCache.has(key)) fontCache.set(key, opentype.parse(bytes)); return fontCache.get(key); }
export function fontName(font) { const n = font.names; const f = (n.fullName || n.fontFamily || {}); return f.es || f.en || Object.values(f)[0] || 'Fuente'; }
/** Convierte comandos de trayectoria (curvas incluidas) en polilíneas cerradas. */
function flatten(commands, tol = 0.05) {
  const out = []; let cur = null, start = null, last = null;
  const push = (p) => { cur.push(p); last = p; };
  const steps = (a, b) => Math.max(2, Math.min(64, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.max(tol, 0.01) / 4)));
  for (const c of commands) {
    if (c.type === 'M') { if (cur && cur.length > 2) out.push(cur); cur = []; start = [c.x, c.y]; push(start); }
    else if (c.type === 'L') push([c.x, c.y]);
    else if (c.type === 'Q') { const p0 = last, n = steps(p0, [c.x, c.y]); for (let i = 1; i <= n; i++) { const t = i / n, u = 1 - t; push([u * u * p0[0] + 2 * u * t * c.x1 + t * t * c.x, u * u * p0[1] + 2 * u * t * c.y1 + t * t * c.y]); } }
    else if (c.type === 'C') { const p0 = last, n = steps(p0, [c.x, c.y]); for (let i = 1; i <= n; i++) { const t = i / n, u = 1 - t; push([u * u * u * p0[0] + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t * t * t * c.x, u * u * u * p0[1] + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t * t * t * c.y]); } }
    else if (c.type === 'Z') { if (cur && cur.length > 2) out.push(cur); cur = null; }
  }
  if (cur && cur.length > 2) out.push(cur);
  return out;
}
/** Texto en mm: height = alto de las mayúsculas. Devuelve {elements, rings}. */
export function textGeometry(font, text, {height = 10, spacing = 0, lineGap = 1.3, align = 'left', role = 'raster'}) {
  const capH = (font.tables.os2?.sCapHeight || font.unitsPerEm * 0.7) / font.unitsPerEm;
  const size = height / capH;
  const lines = String(text).split(/\r?\n/);
  const widths = lines.map((l) => font.getAdvanceWidth(l, size, {kerning: true}) + spacing * Math.max(0, [...l].length - 1));
  const maxW = Math.max(...widths, 0);
  const rings = [];
  lines.forEach((line, k) => {
    const x0 = align === 'center' ? (maxW - widths[k]) / 2 : align === 'right' ? maxW - widths[k] : 0;
    let x = x0; const y = k * size * lineGap;
    const glyphs = font.stringToGlyphs(line);
    glyphs.forEach((g, i) => {
      const path = g.getPath(x, y, size);
      rings.push(...flatten(path.commands));
      x += g.advanceWidth * size / font.unitsPerEm + spacing;
      if (i < glyphs.length - 1) x += font.getKerningValue(g, glyphs[i + 1]) * size / font.unitsPerEm;
    });
  });
  if (!rings.length) throw Error('El texto está vacío o la fuente no tiene esas letras.');
  return {elements: [element(rings.map(closeRing), role)], rings};
}

/* ------------------------------------------------------------ formas */
export function shapeGeometry({kind, width, height, radius = 0, sides = 6, inner = 0.5, role = 'cut'}) {
  const w = width, h = height, pts = [];
  if (kind === 'rect') {
    const r = Math.max(0, Math.min(radius, w / 2, h / 2));
    if (!r) pts.push([0, 0], [w, 0], [w, h], [0, h]);
    else for (const [cx, cy, a0] of [[w - r, r, -90], [w - r, h - r, 0], [r, h - r, 90], [r, r, 180]]) for (let k = 0; k <= 12; k++) { const a = (a0 + k * 90 / 12) * Math.PI / 180; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  } else if (kind === 'ellipse') {
    const n = Math.max(48, Math.ceil(Math.PI * (w + h) / 1.5));
    for (let k = 0; k < n; k++) { const a = 2 * Math.PI * k / n; pts.push([w / 2 + w / 2 * Math.cos(a), h / 2 + h / 2 * Math.sin(a)]); }
  } else if (kind === 'polygon' || kind === 'star') {
    const n = Math.max(3, Math.round(sides)), m = kind === 'star' ? 2 * n : n;
    for (let k = 0; k < m; k++) { const a = -Math.PI / 2 + 2 * Math.PI * k / m, f = kind === 'star' && k % 2 ? inner : 1; pts.push([w / 2 + w / 2 * f * Math.cos(a), h / 2 + h / 2 * f * Math.sin(a)]); }
  }
  return {elements: [element([closeRing(pts)], role)], rings: [pts]};
}

/* ------------------------------------------------------------ trazar imagen (bitmap → vector) */
/** Contornos de una máscara binaria (marching squares). mask[y*w+x] = 1 dentro. Devuelve anillos en píxeles. */
export function traceMask(mask, w, h) {
  const at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? mask[y * w + x] : 0);
  const segs = new Map(), key = (p) => p[0] + ',' + p[1];
  const add = (a, b) => { const k = key(a); if (!segs.has(k)) segs.set(k, []); segs.get(k).push(b); };
  // Bordes entre celdas llenas y vacías, orientados para cerrar anillos.
  for (let y = 0; y <= h; y++) for (let x = 0; x <= w; x++) {
    const c = at(x, y), l = at(x - 1, y), u = at(x, y - 1);
    if (c !== l) { if (c) add([x, y + 1], [x, y]); else add([x, y], [x, y + 1]); }
    if (c !== u) { if (c) add([x, y], [x + 1, y]); else add([x + 1, y], [x, y]); }
  }
  const rings = [];
  for (const [k0] of segs) {
    while (segs.get(k0)?.length) {
      const start = k0.split(',').map(Number), ring = [start];
      let cur = segs.get(k0).pop(), guard = 0;
      while (key(cur) !== k0 && guard++ < 4e6) { ring.push(cur); const nx = segs.get(key(cur)); if (!nx || !nx.length) break; cur = nx.pop(); }
      if (ring.length > 3) rings.push(ring);
    }
  }
  return rings;
}
/** Douglas–Peucker para anillos. */
export function simplify(pts, tol) {
  if (pts.length < 5) return pts;
  const dp = (a, b) => { let idx = -1, dmax = 0; const [ax, ay] = pts[a], [bx, by] = pts[b], L = Math.hypot(bx - ax, by - ay) || 1e-9; for (let i = a + 1; i < b; i++) { const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L; if (d > dmax) { dmax = d; idx = i; } } return dmax > tol ? [...dp(a, idx).slice(0, -1), ...dp(idx, b)] : [pts[a], pts[b]]; };
  const mid = Math.floor(pts.length / 2), out = [...dp(0, mid).slice(0, -1), ...dp(mid, pts.length - 1)];
  return out.length >= 3 ? out : pts;
}
/** Máscara a partir de una imagen: oscuro (o no transparente) = dentro. */
export function maskFromImage(img, {maxSide = 1200, threshold = 128, mode = 'dark', invert = false} = {}) {
  const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', {willReadFrequently: true}); ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data, mask = new Uint8Array(w * h);
  for (let i = 0, j = 0; j < mask.length; i += 4, j++) {
    const a = d[i + 3], lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    let v = mode === 'alpha' ? a > 40 : a > 40 && lum < threshold;
    if (invert) v = !v && a > 40;
    mask[j] = v ? 1 : 0;
  }
  return {mask, w, h};
}
/** Lleva anillos en píxeles al rectángulo de la imagen (mm) con su matriz. */
export function ringsToImage(rings, w, h, im, tolPx = 0.8) {
  const sx = im.width / w, sy = im.height / h, m = im.matrix;
  return rings.map((r) => simplify(r, tolPx)).filter((r) => r.length >= 3).map((r) => r.map(([x, y]) => { const px = im.x + x * sx, py = im.y + y * sy; return [m[0] * px + m[2] * py + m[4], m[1] * px + m[3] * py + m[5]]; }));
}

/* ------------------------------------------------------------ offset (contorno desplazado) */
const SCALE = 1000;
/** Une los anillos (par-impar) y los desplaza d mm (positivo = hacia afuera). Solo los contornos exteriores si outerOnly. */
export function offsetRings(rings, d, {outerOnly = true, round = true} = {}) {
  const C = Clipper(); if (!C) throw Error('Falta el motor de contornos.');
  const toC = (r) => r.map(([x, y]) => ({X: Math.round(x * SCALE), Y: Math.round(y * SCALE)}));
  // Solo contorno exterior: cada anillo cuenta como lleno (misma orientación + no-cero), así dos trazos casi
  // iguales (p. ej. una imagen y su trazo) no se anulan entre sí. Con huecos: par-impar.
  let input = rings.map(toC);
  if (outerOnly) input = input.map((r) => (C.Clipper.Orientation(r) ? r : r.slice().reverse()));
  const fill = outerOnly ? C.PolyFillType.pftNonZero : C.PolyFillType.pftEvenOdd;
  const clip = new C.Clipper(); clip.AddPaths(input, C.PolyType.ptSubject, true);
  const unionTree = new C.PolyTree(); clip.Execute(C.ClipType.ctUnion, unionTree, fill, fill);
  let paths = outerOnly ? unionTree.Childs().map((n) => n.Contour()) : C.Clipper.PolyTreeToPaths(unionTree);
  const co = new C.ClipperOffset(2, 0.05 * SCALE);
  co.AddPaths(paths, round ? C.JoinType.jtRound : C.JoinType.jtMiter, C.EndType.etClosedPolygon);
  const out = new C.Paths(); co.Execute(out, d * SCALE);
  if (outerOnly) { const c2 = new C.Clipper(); c2.AddPaths(out, C.PolyType.ptSubject, true); const t = new C.PolyTree(); c2.Execute(C.ClipType.ctUnion, t, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero); paths = t.Childs().map((n) => n.Contour()); }
  else paths = out;
  return paths.map((p) => p.map((q) => [q.X / SCALE, q.Y / SCALE])).filter((r) => r.length >= 3);
}
/** Desplaza un solo anillo d mm (positivo = crece) con esquinas en punta (para que los encastres queden rectos). */
export function offsetRing(ring, d) {
  const C = Clipper(); if (!C) return null;
  let r = ring.map(([x, y]) => ({X: Math.round(x * SCALE), Y: Math.round(y * SCALE)}));
  if (!C.Clipper.Orientation(r)) r = r.reverse();
  const co = new C.ClipperOffset(4, 0.01 * SCALE); co.AddPath(r, C.JoinType.jtMiter, C.EndType.etClosedPolygon);
  const out = new C.Paths(); co.Execute(out, d * SCALE);
  let best = null, bestA = 0;
  for (const p of out) { const a = Math.abs(C.Clipper.Area(p)); if (a > bestA) { bestA = a; best = p; } }
  return best ? best.map((q) => [q.X / SCALE, q.Y / SCALE]) : null;
}

/* ------------------------------------------------------------ invertir grabado vectorial (negativo) */
const hexRgb = (c) => /^#[0-9a-f]{6}$/i.test(c || '') ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : null;
const isRed = (c) => { const v = hexRgb(c); return !!v && v[0] >= 150 && v[1] <= 110 && v[2] <= 110 && v[0] - Math.max(v[1], v[2]) >= 80; };
const isGray = (c) => { const v = hexRgb(c); return !!v && Math.max(...v) - Math.min(...v) <= 40; };
const isLight = (c) => { const v = hexRgb(c); return !!v && (v[0] + v[1] + v[2]) / 3 >= 200; };
/**
 * Invierte el grabado (relleno negro/gris) de una pieza: lo grabado queda sin grabar y viceversa.
 * Solo dentro de los contornos rojos (corte); si no hay, dentro de la caja del grabado. Lo rojo y lo azul
 * no cambian. Las líneas negras (trazo) cuentan como grabado. El blanco borra lo que tapa, igual que al grabar.
 * Devuelve la lista nueva de elementos, o lanza un error si no hay grabado vectorial.
 */
export function invertEngraving(elements) {
  const C = Clipper(); if (!C) throw Error('Falta el motor de contornos.');
  const toC = (r) => r.map(([x, y]) => ({X: Math.round(x * SCALE), Y: Math.round(y * SCALE)}));
  const run = (type, subj, clip, fs, fc) => { const c = new C.Clipper(); if (subj.length) c.AddPaths(subj, C.PolyType.ptSubject, true); if (clip.length) c.AddPaths(clip, C.PolyType.ptClip, true); const out = new C.Paths(); c.Execute(type, out, fs, fc); return out; };
  const NZ = C.PolyFillType.pftNonZero, EO = C.PolyFillType.pftEvenOdd;
  let region = [], material = [], color = null, touched = 0;
  const kept = [];
  for (const e of [...elements].sort((a, b) => (a.z || 0) - (b.z || 0))) {
    const closed = e.subpaths.filter((s) => s.points.length >= 3 && (s.closed || (e.fill && !e.stroke)));
    if (e.stroke && isRed(e.stroke.color)) material.push(...closed.map((s) => toC(s.points)));
    else if (e.fill && isRed(e.fill.color)) material.push(...closed.map((s) => toC(s.points)));
    let fillShape = null, strokeShape = null, next = {...e};
    if (e.fill && isGray(e.fill.color)) {
      const subs = e.subpaths.filter((s) => s.points.length >= 3).map((s) => toC(s.points));
      fillShape = run(C.ClipType.ctUnion, subs, [], e.fill.rule === 'evenodd' ? EO : NZ, NZ);
      next.fill = null;
    }
    if (e.stroke && isGray(e.stroke.color) && e.stroke.widthMm > 0) {
      const co = new C.ClipperOffset(2, 0.02 * SCALE);
      for (const s of e.subpaths) if (s.points.length >= 2) co.AddPath(toC(s.points), C.JoinType.jtRound, s.closed ? C.EndType.etClosedLine : C.EndType.etOpenRound);
      strokeShape = new C.Paths(); co.Execute(strokeShape, (e.stroke.widthMm / 2) * SCALE);
      next.stroke = null;
    }
    for (const [shape, col] of [[fillShape, e.fill?.color], [strokeShape, e.stroke?.color]]) {
      if (!shape) continue;
      touched++;
      if (isLight(col)) region = run(C.ClipType.ctDifference, region, shape, NZ, NZ);
      else { region = run(C.ClipType.ctUnion, region, shape, NZ, NZ); color ||= col; }
    }
    if (next.fill || next.stroke) kept.push(next);
  }
  if (!touched) throw Error('Esta pieza no tiene grabado vectorial (relleno negro o gris) para invertir.');
  if (!material.length) {
    // Sin contorno rojo: el negativo se hace dentro de la caja de lo grabado.
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of region) for (const q of p) { x0 = Math.min(x0, q.X); y0 = Math.min(y0, q.Y); x1 = Math.max(x1, q.X); y1 = Math.max(y1, q.Y); }
    if (!(x1 > x0 && y1 > y0)) throw Error('No quedó nada grabado para invertir.');
    material = [[{X: x0, Y: y0}, {X: x1, Y: y0}, {X: x1, Y: y1}, {X: x0, Y: y1}]];
  }
  const inside = run(C.ClipType.ctUnion, material, [], EO, EO);
  const out = run(C.ClipType.ctDifference, inside, region, NZ, NZ).map((p) => p.map((q) => [q.X / SCALE, q.Y / SCALE])).filter((r) => r.length >= 3);
  if (out.length) kept.push({id: 'inv' + Date.now().toString(36) + (serial++), z: Math.max(0, ...elements.map((e) => e.z || 0)) + 1, tag: 'path', fill: {color: color || '#000000', rule: 'evenodd'}, stroke: null, subpaths: out.map((points) => ({points, closed: true}))});
  return kept.sort((a, b) => (a.z || 0) - (b.z || 0));
}
