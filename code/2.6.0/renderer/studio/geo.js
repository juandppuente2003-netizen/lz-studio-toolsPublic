/**
 * Geometría del apartado Diseño (sobre Paper.js, unidades = milímetros).
 * Contornos desplazados, solidificar trazos, redondear esquinas, vectorizar imágenes y texto con fuentes.
 */
import {offsetRings, traceMask, loadFont, simplify as rdp} from '../design.js';

export const P = () => globalThis.paper;
const Clip = () => globalThis.ClipperLib;
const SCALE = 1000;

/* ------------------------------------------------------------ anillos (polígonos) */
/** Todos los subtrazos de un elemento como polígonos (mm), aplanando curvas. */
export function itemRings(item, tol = 0.04) {
  const out = [];
  const walk = (it) => {
    if (!it.visible) return;
    if (it instanceof P().Path) {
      if (it.segments.length < 2) return;
      const c = it.clone({insert: false}); c.flatten(tol);
      const pts = c.segments.map((s) => [s.point.x, s.point.y]);
      if (pts.length >= 3) out.push({pts, closed: it.closed});
    } else if (it.children) for (const ch of it.children) walk(ch);
  };
  walk(item);
  return out;
}
/** Polígonos cerrados → CompoundPath (par-impar). */
export function ringsToItem(rings, style = {}) {
  const pp = P();
  const cp = new pp.CompoundPath({children: rings.filter((r) => r.length >= 3).map((r) => new pp.Path({segments: r, closed: true})), fillRule: 'evenodd', insert: false});
  Object.assign(cp, style);
  return cp;
}
const toC = (r) => r.map(([x, y]) => ({X: Math.round(x * SCALE), Y: Math.round(y * SCALE)}));
const fromC = (p) => p.map((q) => [q.X / SCALE, q.Y / SCALE]);

/** Región rellena de un elemento (relleno + grosor del contorno si lo tiene), como polígonos. */
export function solidRings(item, {withStroke = true} = {}) {
  const C = Clip(); const all = [];
  const walk = (it) => {
    if (!it.visible) return;
    if (it instanceof P().Path || it instanceof P().CompoundPath) {
      const rings = itemRings(it);
      const hasFill = !!it.fillColor && it.fillColor.alpha > 0;
      if (hasFill) {
        const closed = rings.map((r) => r.pts);
        const c = new C.Clipper(); c.AddPaths(closed.map(toC), C.PolyType.ptSubject, true);
        const out = new C.Paths(); c.Execute(C.ClipType.ctUnion, out, it.fillRule === 'evenodd' ? C.PolyFillType.pftEvenOdd : C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
        all.push(...out);
      }
      if (withStroke && it.strokeColor && it.strokeWidth > 0) {
        const co = new C.ClipperOffset(2, 0.02 * SCALE);
        const join = it.strokeJoin === 'round' ? C.JoinType.jtRound : it.strokeJoin === 'bevel' ? C.JoinType.jtSquare : C.JoinType.jtMiter;
        for (const r of rings) co.AddPath(toC(r.pts), join, r.closed ? C.EndType.etClosedLine : it.strokeCap === 'round' ? C.EndType.etOpenRound : it.strokeCap === 'square' ? C.EndType.etOpenSquare : C.EndType.etOpenButt);
        const out = new C.Paths(); co.Execute(out, (it.strokeWidth / 2) * SCALE);
        all.push(...out);
      }
      return;
    }
    if (it.children) for (const ch of it.children) walk(ch);
  };
  walk(item);
  if (!all.length) return [];
  const c = new C.Clipper(); c.AddPaths(all, C.PolyType.ptSubject, true);
  const out = new C.Paths(); c.Execute(C.ClipType.ctUnion, out, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
  return out.map(fromC).filter((r) => r.length >= 3);
}

/** Booleana con Clipper sobre regiones sólidas (para encimados de vinil, más robusta con muchas piezas). */
export function clipRings(a, b, op) {
  const C = Clip(); const c = new C.Clipper();
  c.AddPaths(a.map(toC), C.PolyType.ptSubject, true); c.AddPaths(b.map(toC), C.PolyType.ptClip, true);
  const type = {union: C.ClipType.ctUnion, diff: C.ClipType.ctDifference, inter: C.ClipType.ctIntersection, xor: C.ClipType.ctXor}[op];
  const out = new C.Paths(); c.Execute(type, out, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
  return out.map(fromC).filter((r) => r.length >= 3);
}
/** Desplaza regiones d mm (positivo = crece). */
export function offsetRegion(rings, d, round = true) {
  if (!rings.length) return [];
  if (Math.abs(d) < 1e-6) return rings;
  return offsetRings(rings, d, {outerOnly: false, round});
}

/**
 * Convierte polígonos densos (vectorizados) en trazos limpios: primero quita nodos sobrantes sin perder las
 * esquinas (Douglas-Peucker, tolerancia tol mm) y luego vuelve curva solo donde el giro es suave
 * (menos de cornerDeg): los círculos quedan redondos y las esquinas quedan en punta.
 */
export function smoothRings(rings, tol, cornerDeg = 38) {
  const pp = P();
  const paths = [];
  for (const r of rings) {
    if (r.length < 3) continue;
    const ring = tol > 0 ? rdp([...r, r[0]], tol).slice(0, -1) : r;
    if (ring.length < 3) continue;
    const p = new pp.Path({segments: ring, closed: true, insert: false});
    if (tol > 0) {
      const n = p.segments.length, smooth = [];
      for (let i = 0; i < n; i++) {
        const a = p.segments[(i - 1 + n) % n].point, b = p.segments[i].point, c = p.segments[(i + 1) % n].point;
        const v1 = b.subtract(a), v2 = c.subtract(b);
        const turn = Math.abs(((v2.angle - v1.angle + 540) % 360) - 180);
        smooth.push(turn < cornerDeg && v1.length < tol * 40 && v2.length < tol * 40);
      }
      p.segments.forEach((sg, i) => { if (smooth[i]) sg.smooth({type: 'catmull-rom', factor: 0.5}); });
    }
    paths.push(p);
  }
  return paths;
}

/* ------------------------------------------------------------ redondear esquinas */
/** Redondea las esquinas rectas (entre segmentos sin curva) con radio r mm. */
export function roundCorners(path, r) {
  const pp = P(); if (!(path instanceof pp.Path) || r <= 0) return false;
  const segs = path.segments, n = segs.length; if (n < 3) return false;
  const out = [];
  let changed = false;
  for (let i = 0; i < n; i++) {
    const s = segs[i];
    const prev = segs[(i - 1 + n) % n], next = segs[(i + 1) % n];
    const isEnd = !path.closed && (i === 0 || i === n - 1);
    const straightIn = s.handleIn.isZero() && prev.handleOut.isZero(), straightOut = s.handleOut.isZero() && next.handleIn.isZero();
    if (isEnd || !straightIn || !straightOut) { out.push(new pp.Segment(s.point, s.handleIn, s.handleOut)); continue; }
    const a = prev.point.subtract(s.point), b = next.point.subtract(s.point);
    const la = a.length, lb = b.length; if (la < 1e-6 || lb < 1e-6) { out.push(new pp.Segment(s.point)); continue; }
    const ang = Math.acos(Math.max(-1, Math.min(1, a.dot(b) / (la * lb)))); // ángulo interior
    if (ang > Math.PI - 0.01) { out.push(new pp.Segment(s.point)); continue; }
    let d = r / Math.tan(ang / 2); d = Math.min(d, la / 2, lb / 2);
    const rad = d * Math.tan(ang / 2), turn = Math.PI - ang, h = (4 / 3) * Math.tan(turn / 4) * rad;
    const p1 = s.point.add(a.normalize(d)), p2 = s.point.add(b.normalize(d));
    out.push(new pp.Segment(p1, null, a.normalize(-h)));
    out.push(new pp.Segment(p2, b.normalize(-h), null));
    changed = true;
  }
  if (changed) path.segments = out;
  return changed;
}

/* ------------------------------------------------------------ vectorizar */
function imageData(img, maxSide) {
  const k = Math.min(1, maxSide / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const w = Math.max(1, Math.round((img.naturalWidth || img.width) * k)), h = Math.max(1, Math.round((img.naturalHeight || img.height) * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', {willReadFrequently: true}); g.drawImage(img, 0, 0, w, h);
  return {data: g.getImageData(0, 0, w, h).data, w, h};
}
/** k-medias en RGB (determinista). Devuelve los colores y, por píxel, el índice (-1 = transparente). */
function quantize({data, w, h}, k) {
  const n = w * h, idx = new Int16Array(n).fill(-1);
  const sample = []; const step = Math.max(1, Math.floor(n / 40000));
  for (let i = 0; i < n; i += step) if (data[i * 4 + 3] > 127) sample.push([data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]);
  if (!sample.length) return {colors: [], idx};
  // Centros iniciales lejanos entre sí (máximo-mínimo): así un color chico pero distinto (letras negras
  // sobre rojo) no se pierde dentro de otro.
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const mean = sample.reduce((m, p) => [m[0] + p[0] / sample.length, m[1] + p[1] / sample.length, m[2] + p[2] / sample.length], [0, 0, 0]);
  let first = sample[0], fd = -1; for (const p of sample) { const d = d2(p, mean); if (d > fd) { fd = d; first = p; } }
  const cent = [first]; const near = sample.map((p) => d2(p, first));
  while (cent.length < Math.min(k, sample.length)) {
    let bi = 0, bd = -1; for (let i = 0; i < sample.length; i++) if (near[i] > bd) { bd = near[i]; bi = i; }
    if (bd < 64) break; // ya no hay colores distintos
    cent.push(sample[bi]); for (let i = 0; i < sample.length; i++) near[i] = Math.min(near[i], d2(sample[i], sample[bi]));
  }
  for (let it = 0; it < 12; it++) {
    const acc = cent.map(() => [0, 0, 0, 0]);
    for (const p of sample) { let bi = 0, bd = Infinity; cent.forEach((c, i) => { const d = d2(p, c); if (d < bd) { bd = d; bi = i; } }); const a = acc[bi]; a[0] += p[0]; a[1] += p[1]; a[2] += p[2]; a[3]++; }
    acc.forEach((a, i) => { if (a[3]) cent[i] = [a[0] / a[3], a[1] / a[3], a[2] / a[3]]; });
  }
  for (let i = 0; i < n; i++) {
    if (data[i * 4 + 3] <= 127) continue;
    const p = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]; let bi = 0, bd = Infinity;
    cent.forEach((c, j) => { const d = d2(p, c); if (d < bd) { bd = d; bi = j; } }); idx[i] = bi;
  }
  return {colors: cent.map((c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')), idx};
}
const ringArea = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
/** Promedia vértices vecinos: quita la escalera de píxeles antes de ajustar curvas. */
const midpoints = (r) => r.map((p, i) => { const q = r[(i + 1) % r.length]; return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; });

/**
 * Vectoriza una imagen. mode 'bw' (un color, umbral) o 'color' (k colores).
 * Devuelve [{color, rings}] en píxeles de la imagen reducida, más el tamaño (w, h) para escalar.
 */
export function vectorize(img, {mode = 'bw', threshold = 128, colors = 4, maxSide = 900, speckle = 6, invert = false, dropBg = true} = {}) {
  const im = imageData(img, maxSide); const {data, w, h} = im; const n = w * h;
  const layers = [];
  const traceIdx = (test, color) => {
    const mask = new Uint8Array(n); let any = false;
    for (let i = 0; i < n; i++) if (test(i)) { mask[i] = 1; any = true; }
    if (!any) return;
    const rings = traceMask(mask, w, h).filter((r) => Math.abs(ringArea(r)) >= speckle).map(midpoints);
    if (rings.length) layers.push({color, rings, area: rings.reduce((a, r) => a + Math.abs(ringArea(r)), 0)});
  };
  if (mode === 'bw') {
    traceIdx((i) => { const a = data[i * 4 + 3]; if (a < 128) return false; const l = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]; return invert ? l >= threshold : l < threshold; }, '#000000');
  } else {
    const q = quantize(im, Math.max(2, Math.min(12, colors)));
    // Fondo: el color que más toca las orillas de la imagen.
    let bg = -1;
    if (dropBg) {
      const cnt = new Map(); const edge = (i) => { const v = q.idx[i]; if (v >= 0) cnt.set(v, (cnt.get(v) || 0) + 1); };
      for (let x = 0; x < w; x++) { edge(x); edge((h - 1) * w + x); } for (let y = 0; y < h; y++) { edge(y * w); edge(y * w + w - 1); }
      let best = 0; for (const [k, v] of cnt) if (v > best) { best = v; bg = k; }
      if (best < (w + h)) bg = -1; // no hay un fondo claro
    }
    q.colors.forEach((c, k) => { if (k !== bg) traceIdx((i) => q.idx[i] === k, c); });
    layers.sort((a, b) => b.area - a.area); // los más grandes abajo
  }
  return {layers, w, h};
}

/* ------------------------------------------------------------ texto con fuentes */
/** Arma el texto como trazos (mm). spec: {text, file, size (alto de mayúscula mm), spacing, lineGap, align, arc, weld} */
export async function textPath(lz, spec) {
  const pp = P();
  const font = await loadFont(await lz.fonts.read(spec.file), spec.file);
  const upm = font.unitsPerEm || 1000;
  const cap = (font.tables?.os2?.sCapHeight || font.tables?.os2?.sxHeight * 1.4 || upm * 0.7) / upm;
  const fontSize = Math.max(0.5, Number(spec.size) || 10) / Math.max(0.2, cap);
  const sc = fontSize / upm, spacing = Number(spec.spacing) || 0, lineH = fontSize * (Number(spec.lineGap) || 1.2);
  const lines = String(spec.text ?? '').split('\n');
  const glyphRows = lines.map((line, li) => {
    const glyphs = font.stringToGlyphs(line); let x = 0; const row = [];
    glyphs.forEach((g, i) => {
      const p = g.getPath(x, li * lineH, fontSize).toPathData(3);
      const adv = (g.advanceWidth || 0) * sc;
      row.push({d: p, x, w: adv});
      x += adv + spacing + (i < glyphs.length - 1 ? font.getKerningValue(g, glyphs[i + 1]) * sc : 0);
    });
    return {row, width: Math.max(0, x - spacing)};
  });
  const maxW = Math.max(...glyphRows.map((r) => r.width), 0);
  const cp = new pp.CompoundPath({insert: false, fillRule: 'nonzero'});
  const arc = Number(spec.arc) || 0;
  glyphRows.forEach(({row, width}, li) => {
    const shift = spec.align === 'center' ? (maxW - width) / 2 : spec.align === 'right' ? maxW - width : 0;
    for (const g of row) {
      if (!g.d) continue;
      const gp = new pp.CompoundPath({pathData: g.d, insert: false});
      gp.translate(new pp.Point(shift, 0));
      if (arc && lines.length === 1) {
        // Texto en arco: cada letra se gira sobre la circunferencia (radio = |arc|, arriba si es positivo).
        const R = Math.abs(arc), cx = maxW / 2, mid = shift + g.x + g.w / 2, theta = (mid - cx) / R;
        const base = new pp.Point(mid, 0);
        const sign = arc > 0 ? 1 : -1;
        const target = new pp.Point(cx + R * Math.sin(theta), sign * (R - R * Math.cos(theta)));
        gp.translate(target.subtract(base));
        gp.rotate((theta * 180) / Math.PI * sign, target);
      }
      for (const ch of [...gp.children]) cp.addChild(ch);
    }
  });
  let out = cp;
  if (spec.weld && cp.children.length > 1) out = weld(cp);
  return out;
}
/** Suelda (une) todas las letras/partes en una sola figura. */
export function weld(item) {
  const pp = P();
  const parts = (item.children ? [...item.children] : [item]).map((c) => (c instanceof pp.Path ? new pp.Path({segments: c.segments, closed: c.closed, insert: false}) : c));
  // Agrupar contornos y sus huecos por letra: se une con no-cero, que respeta los huecos de las fuentes.
  let acc = null;
  const comp = new pp.CompoundPath({children: parts, fillRule: 'nonzero', insert: false});
  try { acc = comp.unite(new pp.Path({insert: false}), {insert: false}); } catch { acc = comp; }
  return acc || comp;
}

/* ------------------------------------------------------------ deformar (arco, bandera, onda…) */
export const WARPS = [
  ['arch', 'Arco (letras en curva, como gorra)'], ['arc', 'Arco simple'], ['arcUpper', 'Arco superior'], ['arcLower', 'Arco inferior'],
  ['bulge', 'Abombar'], ['pinch', 'Comprimir al centro'], ['flag', 'Bandera'], ['wave', 'Onda'], ['rise', 'Subir'], ['fisheye', 'Ojo de pez'],
  ['perspective', 'Perspectiva'],
];
/** Función que deforma un punto dentro de la caja b. bend de -1 a 1. */
export function warpFn(style, bend, b) {
  const pp = P(); const w = b.width, h = b.height, cx = b.center.x, cy = b.center.y;
  const k = Math.max(-1, Math.min(1, bend));
  const uv = (p) => [(p.x - cx) / (w / 2 || 1), (p.y - cy) / (h / 2 || 1)];
  switch (style) {
    case 'arch': {
      if (Math.abs(k) < 1e-3) return (p) => p;
      const tmax = k * Math.PI / 2, R = (w / 2) / Math.abs(tmax), s = Math.sign(k);
      return (p) => { const [u] = uv(p); const t = u * Math.abs(tmax); const r = R - s * (p.y - cy); return new pp.Point(cx + r * Math.sin(t), cy + s * (R - r * Math.cos(t)) ); };
    }
    case 'arc': return (p) => { const [u] = uv(p); return new pp.Point(p.x, p.y - k * h * 0.5 * (1 - u * u)); };
    case 'arcUpper': return (p) => { const [u, v] = uv(p); return new pp.Point(p.x, p.y - k * h * 0.5 * (1 - u * u) * (1 - v) / 2); };
    case 'arcLower': return (p) => { const [u, v] = uv(p); return new pp.Point(p.x, p.y + k * h * 0.5 * (1 - u * u) * (1 + v) / 2); };
    case 'bulge': return (p) => { const [u, v] = uv(p); return new pp.Point(p.x, p.y + k * h * 0.5 * (1 - u * u) * v); };
    case 'pinch': return (p) => { const [u, v] = uv(p); return new pp.Point(p.x, p.y - k * h * 0.4 * (1 - u * u) * v); };
    case 'flag': return (p) => { const [u] = uv(p); return new pp.Point(p.x, p.y + k * h * 0.3 * Math.sin(u * Math.PI)); };
    case 'wave': return (p) => { const [u, v] = uv(p); return new pp.Point(p.x, p.y + k * h * 0.25 * Math.sin(u * Math.PI * 2) * (1 + v * 0.0)); };
    case 'rise': return (p) => { const [u] = uv(p); return new pp.Point(p.x, p.y - k * h * 0.5 * u); };
    case 'fisheye': return (p) => { const [u, v] = uv(p); const f = 1 + k * 0.45 * Math.max(0, 1 - (u * u + v * v) / 2); return new pp.Point(cx + (p.x - cx) * f, cy + (p.y - cy) * f); };
    case 'perspective': return (p) => { const [, v] = uv(p); const f = 1 - k * 0.45 * (1 - v) / 2; return new pp.Point(cx + (p.x - cx) * f, p.y); };
    default: return (p) => p;
  }
}
/** Deforma un elemento (texto, figura o grupo) en su lugar. */
export function warpItem(item, style, bend) {
  const pp = P(); const b = item.bounds; if (!b.width || !b.height) return item;
  const f = warpFn(style, bend, b); const step = Math.max(b.width, b.height) / 260, tol = step / 6;
  const walk = (it) => {
    if (it instanceof pp.Path) {
      // Se muestrea todo el contorno (también las rectas, para que se curven) conservando las esquinas,
      // se deforma punto por punto y se quitan los puntos que sobran sin redondear esquinas.
      const pts = [];
      for (const c of it.curves) {
        const n = Math.max(1, Math.ceil(c.length / step));
        for (let i = 0; i < n; i++) { const q = c.getPointAtTime(i / n); pts.push([q.x, q.y]); }
      }
      if (!it.closed && it.lastSegment) pts.push([it.lastSegment.point.x, it.lastSegment.point.y]);
      if (pts.length < 2) return;
      const moved = pts.map(([x, y]) => { const q = f(new pp.Point(x, y)); return [q.x, q.y]; });
      const clean = moved.length > 4 ? rdp(it.closed ? [...moved, moved[0]] : moved, tol) : moved;
      it.segments = (it.closed ? clean.slice(0, -1) : clean).map((q) => new pp.Segment(new pp.Point(q[0], q[1])));
    } else if (it.children) for (const c of [...it.children]) walk(c);
  };
  walk(item);
  return item;
}
