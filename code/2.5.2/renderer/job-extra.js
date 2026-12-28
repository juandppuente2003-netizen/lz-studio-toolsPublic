/** Ajustes del trabajo que la web no tiene. */

/**
 * Pasadas intercaladas (grabado de imagen): en vez de repetir las mismas líneas, cada pasada se
 * desplaza en Y una fracción del paso. Las pasadas extra rellenan el hueco entre líneas en lugar
 * de marcar más las mismas (las «rayas»). Desplazamiento en unidades de la placa (0.0254 mm).
 */
export function interleave(job, sent, bed = job.bed) {
  if (sent.length !== job.operations.length) return;
  const out = [];
  job.operations.forEach((wire, i) => {
    const op = sent[i].op;
    if (wire.type !== 'raster' || !op.interleave || wire.passes < 2) { out.push(wire); return; }
    const n = wire.passes, step = wire.raster.step, used = new Set();
    for (let k = 0; k < n; k++) {
      const shift = Math.round(k * step / n);
      // Junto al borde inferior de la cama se corre hacia arriba (el conector no acepta salirse).
      const bottom = wire.raster.y + wire.raster.height * step * 0.0254;
      const dir = bottom + shift * 0.0254 > bed.height - 1e-6 && wire.raster.y - shift * 0.0254 >= 0 ? -1 : 1;
      const copy = {...wire, passes: 1, name: `${wire.name} · pasada ${k + 1}/${n}`, raster: {...wire.raster, y: Math.round((wire.raster.y + dir * shift * 0.0254) * 1e4) / 1e4}};
      if (k) delete copy.pauseBefore;
      // Misma línea: el corrimiento repite otra pasada o equivale a una línea completa (no agrega resolución).
      const phase = ((shift % step) + step) % step;
      if (used.has(phase)) copy.name += ' (misma línea)';
      used.add(phase);
      out.push(copy);
    }
  });
  job.operations = out;
}

/* ------------------------------------------------------------ colores fijos */
/**
 * Regla del taller (como Sagaon/K40 Whisperer, pero estricta):
 * negro (y grises/imágenes) = Grabado · azul = Marcado (vectorial) · rojo = Corte. Otros colores no se usan.
 */
export const FIXED = {raster: 'op-grabado', engrave: 'op-marcado', cut: 'op-corte'};
const rgb = (c) => /^#[0-9a-f]{6}$/.test(c || '') ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : null;
export function colorRole(color) {
  const v = rgb(color);
  if (!v) return null;
  const [r, g, b] = v, max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (r >= 150 && g <= 110 && b <= 110 && r - Math.max(g, b) >= 80) return 'cut';
  if (b >= 150 && r <= 110 && g <= 140 && b - Math.max(r, g) >= 60) return 'engrave';
  if (max - min <= 40) return 'raster';    // negro, grises y blanco (el blanco borra dentro del grabado)
  return null;
}
/** Asignación automática de capas a las tres operaciones fijas. Devuelve también las capas ignoradas. */
export function fixedAssignment(layers) {
  const assignment = {}, ignored = [];
  for (const l of layers) {
    if (l.kind === 'image') { assignment[l.key] = FIXED.raster; continue; }
    const role = colorRole(l.color);
    if (!role) { ignored.push(l); continue; }
    // Un relleno rojo o azul se corta/marca por su contorno.
    assignment[l.key] = FIXED[role] + (l.kind === 'fill' && role !== 'raster' ? ':outline' : '');
  }
  return {assignment, ignored};
}

/* ------------------------------------------------------------ grabado con curva de medio tono */
/** Curva de K40 Whisperer: pendiente en negro, pendiente en blanco y transición (Bézier racional). */
export function halftoneCurve(black = 2.5, white = 0.5, transition = 3.5, n = 100) {
  let x1 = 0, y1 = 0;
  if (black !== white) { x1 = 255 * (1 - white) / (black - white); y1 = black * x1; }
  const xs = [], ys = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, c = 1 / ((1 - t) ** 2 + 2 * (1 - t) * t * transition + t * t);
    xs.push(c * (2 * (1 - t) * t * transition * x1 + t * t * 255));
    ys.push(c * (2 * (1 - t) * t * transition * y1 + t * t * 255));
  }
  // Tabla de 256 valores (entrada → salida), interpolada y monótona.
  const lut = new Uint8Array(256);
  let j = 0;
  for (let x = 0; x < 256; x++) {
    while (j < n - 1 && xs[j + 1] < x) j++;
    const a = xs[j], b = xs[j + 1], f = b > a ? Math.min(1, Math.max(0, (x - a) / (b - a))) : 0;
    lut[x] = Math.max(0, Math.min(255, Math.round(ys[j] + (ys[j + 1] - ys[j]) * f)));
  }
  return {xs, ys, lut};
}
export const DEFAULT_ENGRAVE = {halftone: false, dpi: 500, black: 2.5, white: 0.5, transition: 3.5};

/** Floyd–Steinberg sobre gris (0 = negro). Devuelve 1 = quemar. */
export function ditherFS(gray, w, h) {
  const buf = Float32Array.from(gray), bits = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, old = buf[i], v = old < 128 ? 0 : 255, e = old - v;
    bits[i] = v === 0 ? 1 : 0;
    if (x + 1 < w) buf[i + 1] += e * 7 / 16;
    if (y + 1 < h) { if (x > 0) buf[i + w - 1] += e * 3 / 16; buf[i + w] += e * 5 / 16; if (x + 1 < w) buf[i + w + 1] += e / 16; }
  }
  return bits;
}

/** Tramados para fotos (gris → 1 bit). Cada uno da un acabado distinto en el material. */
export const DITHERS = {
  fs: 'Difusión (Floyd-Steinberg)',
  atkinson: 'Atkinson (más contraste, menos quemado)',
  jarvis: 'Jarvis (suave, grano fino)',
  stucki: 'Stucki (nítido)',
  bayer: 'Ordenado (patrón regular)',
  lineas: 'Líneas (tipo grabado)',
};
const KERNELS = {
  fs: [[1, 0, 7], [-1, 1, 3], [0, 1, 5], [1, 1, 1], 16],
  atkinson: [[1, 0, 1], [2, 0, 1], [-1, 1, 1], [0, 1, 1], [1, 1, 1], [0, 2, 1], 8],
  jarvis: [[1, 0, 7], [2, 0, 5], [-2, 1, 3], [-1, 1, 5], [0, 1, 7], [1, 1, 5], [2, 1, 3], [-2, 2, 1], [-1, 2, 3], [0, 2, 5], [1, 2, 3], [2, 2, 1], 48],
  stucki: [[1, 0, 8], [2, 0, 4], [-2, 1, 2], [-1, 1, 4], [0, 1, 8], [1, 1, 4], [2, 1, 2], [-2, 2, 1], [-1, 2, 2], [0, 2, 4], [1, 2, 2], [2, 2, 1], 42],
};
const BAYER8 = (() => { const m = [[0]]; let n = 1; let a = m; while (n < 8) { const b = []; for (let y = 0; y < n * 2; y++) { b.push([]); for (let x = 0; x < n * 2; x++) { const q = a[y % n][x % n] * 4; b[y].push(q + [[0, 2], [3, 1]][(y / n) | 0][(x / n) | 0]); } } a = b; n *= 2; } return a; })();
export function dither(gray, w, h, method = 'fs') {
  const bits = new Uint8Array(w * h);
  if (method === 'bayer') { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; bits[i] = gray[i] < (BAYER8[y & 7][x & 7] + 0.5) * 4 ? 1 : 0; } return bits; }
  if (method === 'lineas') {
    // Líneas horizontales cuyo grueso sigue el tono (como un grabado en metal).
    const P = 4; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, t = 1 - gray[i] / 255, ph = (y % P + 0.5) / P; bits[i] = Math.abs(ph - 0.5) * 2 < t ? 1 : 0; } return bits;
  }
  const k = KERNELS[method] || KERNELS.fs, div = k[k.length - 1], taps = k.slice(0, -1), buf = Float32Array.from(gray);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, old = buf[i], v = old < 128 ? 0 : 255, e = (old - v) / div;
    bits[i] = v === 0 ? 1 : 0;
    for (const [dx, dy, f] of taps) { const xx = x + dx, yy = y + dy; if (xx >= 0 && xx < w && yy < h) buf[yy * w + xx] += e * f; }
  }
  return bits;
}

/**
 * Rasteriza una operación de grabado. Sin medio tono: umbral (todo lo oscuro se graba).
 * Con medio tono: se dibuja a la resolución de medio tono, se aplica la curva, se trama y se lleva al paso de línea.
 */
export const ENGRAVE_MAX_PIXELS = 200e6;
export async function renderEngrave(area, op, {rasterSVG, rasterPixels, sweepStats}, doc = globalThis.document) {
  const {widthPx, heightPx, pitch} = rasterPixels(area, op.step);
  if (widthPx * heightPx > ENGRAVE_MAX_PIXELS) throw Error(`${op.name}: el área es demasiado grande para esa resolución (${widthPx} × ${heightPx} puntos). Usa una resolución menor.`);
  const s = {...DEFAULT_ENGRAVE, ...(op.engrave || {})};
  // Se dibuja por franjas horizontales: un lienzo gigante (toda la cama a alta resolución) no cabe en memoria.
  const BAND = 8e6;
  const draw = async (w, h, tone, y0 = 0, rows = h) => {
    const sy = area.height / h, sub = {...area, y: area.y + y0 * sy, height: rows * sy};
    const url = URL.createObjectURL(new Blob([rasterSVG(sub, {widthPx: w, heightPx: rows}, {tone})], {type: 'image/svg+xml'}));
    try {
      const img = new Image(); img.decoding = 'async'; img.src = url; await img.decode();
      const c = doc.createElement('canvas'); c.width = w; c.height = rows;
      const ctx = c.getContext('2d', {willReadFrequently: true});
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, rows); ctx.drawImage(img, 0, 0, w, rows);
      const d = ctx.getImageData(0, 0, w, rows).data, g = new Uint8ClampedArray(w * rows);
      for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      return g;
    } finally { URL.revokeObjectURL(url); }
  };
  const bands = async (w, h, tone, each) => { const per = Math.max(1, Math.floor(BAND / w)); for (let y0 = 0; y0 < h; y0 += per) { const rows = Math.min(per, h - y0); each(await draw(w, h, tone, y0, rows), y0, rows); } };
  let bits;
  if (!s.halftone) {
    bits = new Uint8Array(widthPx * heightPx);
    await bands(widthPx, heightPx, 'solid', (g, y0) => { const o = y0 * widthPx; for (let i = 0; i < g.length; i++) bits[o + i] = g[i] < 128 ? 1 : 0; });
  } else {
    const scanDpi = 25.4 / pitch, dpi = Math.min(s.dpi, scanDpi);
    const hw = Math.max(1, Math.round(widthPx * dpi / scanDpi)), hh = Math.max(1, Math.round(heightPx * dpi / scanDpi));
    const {lut} = halftoneCurve(s.black, s.white, s.transition), small = new Uint8Array(hw * hh);
    await bands(hw, hh, 'gray', (g, y0, rows) => { for (let i = 0; i < g.length; i++) g[i] = lut[g[i]]; small.set(dither(g, hw, rows, s.dither || 'fs'), y0 * hw); });
    // Puntos del medio tono llevados a la rejilla del paso de línea (vecino más cercano).
    bits = new Uint8Array(widthPx * heightPx);
    for (let y = 0; y < heightPx; y++) { const sy = Math.min(hh - 1, Math.floor(y * hh / heightPx)); for (let x = 0; x < widthPx; x++) bits[y * widthPx + x] = small[sy * hw + Math.min(hw - 1, Math.floor(x * hw / widthPx))]; }
  }
  return {bits, widthPx, heightPx, pitch, sweep: sweepStats(bits, widthPx, heightPx, pitch), dither: s.halftone ? 'halftone' : 'threshold'};
}

/* ------------------------------------------------------------ corte a registro */
/**
 * Registro rígido (gira y desplaza, nunca escala): mismo criterio que la web.
 * pairs: [{design:[x,y] (cama, mm), machine:[x,y] (posición real del cabezal)}].
 */
export function fitRegistration(pairs) {
  if (!Array.isArray(pairs) || pairs.length < 2 || pairs.length > 8) throw Error('Registra al menos dos puntos separados.');
  const n = pairs.length, mean = (k) => [0, 1].map((i) => pairs.reduce((s, p) => s + p[k][i], 0) / n), a = mean('design'), b = mean('machine');
  let dot = 0, cross = 0, src = 0, dst = 0;
  for (const p of pairs) { const x = p.design[0] - a[0], y = p.design[1] - a[1], u = p.machine[0] - b[0], v = p.machine[1] - b[1]; dot += x * u + y * v; cross += x * v - y * u; src += x * x + y * y; dst += u * u + v * v; }
  if (src < 50 || dst < 50) throw Error('Separa los puntos al menos 10 mm.');
  const L = Math.hypot(dot, cross); if (L < 1e-9) throw Error('Los puntos no definen un giro válido.');
  const c = dot / L, s = cross / L, scale = Math.sqrt(dst / src);
  if (Math.abs(scale - 1) > 0.02) throw Error('La distancia medida entre puntos difiere más del 2%. Revisa los puntos; el diseño no se deforma.');
  const tx = b[0] - c * a[0] + s * a[1], ty = b[1] - s * a[0] - c * a[1];
  const T = (p) => [c * p[0] - s * p[1] + tx, s * p[0] + c * p[1] + ty];
  const errors = pairs.map((p) => Math.hypot(...T(p.design).map((v, i) => v - p.machine[i])));
  const rms = Math.sqrt(errors.reduce((v, e) => v + e * e, 0) / n), max = Math.max(...errors);
  if (max > 0.5) throw Error(`Error de registro ${max.toFixed(2)} mm: corrige los puntos (máximo 0.50 mm).`);
  return {matrix: [c, s, -s, c, tx, ty], angle: Math.atan2(s, c) * 180 / Math.PI, rms, max};
}
/** Puntos de referencia: esquinas y centros de lado de la caja del diseño (cama, mm). */
export function referencePoints(b) {
  const x0 = b.x, y0 = b.y, x1 = b.x + b.width, y1 = b.y + b.height, xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
  return [['Arriba izquierda', [x0, y0]], ['Arriba centro', [xm, y0]], ['Arriba derecha', [x1, y0]], ['Derecha centro', [x1, ym]], ['Abajo derecha', [x1, y1]], ['Abajo centro', [xm, y1]], ['Abajo izquierda', [x0, y1]], ['Izquierda centro', [x0, ym]]];
}

/* ------------------------------------------------------------ orden de corte inteligente */
const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function inRing(p, ring) { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
const boxOf = (pts) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); } return {x0, y0, x1, y1, a: (x1 - x0) * (y1 - y0)}; };
/**
 * Pieza por pieza: todo lo que está dentro de un contorno (de lo más profundo a lo de afuera) se corta antes que
 * ese contorno, y las piezas se recorren por cercanía. Así una pieza nunca se suelta antes de terminar sus huecos,
 * y el cabezal no cruza la hoja de ida y vuelta. Cada anillo empieza en su vértice más cercano.
 * Planificador de corte (opcional; sin opciones el resultado es el de siempre):
 *  - route: 'near' (por cercanía) · 'short' (prueba varios recorridos y se queda con el más corto) · 'rows' · 'cols'
 *  - start: 'near' · 'corner' (el corte arranca en una esquina, donde la marca de entrada se nota menos)
 *  - dir: 'any' · 'cw' · 'ccw' (sentido de los contornos cerrados)
 *  - prioOf(path) → -1 primero, 0 normal, 1 al final (por pieza completa; lo de adentro siempre va antes)
 *  - trace: arreglo donde se anota a qué pieza (grupo) pertenece cada trayectoria, para numerar la vista
 */
export function smartOrder(paths, origin = [0, 0], opts = {}) {
  const {route = 'near', spread = false} = opts;
  if (route !== 'short' || spread) return orderOnce(paths, origin, opts);
  // «Más corto»: se construyen varios recorridos completos y solo se cambia el de cercanía si alguno de verdad viaja menos.
  let best = null;
  const attempt = (o) => { const trace = [], out = orderOnce(paths, origin, {...opts, ...o, trace}), L = travelOf(out, origin); if (!best || L < best.L - 1e-6) best = {out, L, trace}; return trace; };
  const seq = (trace) => [...new Set(trace.map((t) => t.root))];
  const near = seq(attempt({route: 'near'})), rows = seq(attempt({route: 'rows'})), cols = seq(attempt({route: 'cols'}));
  if (near.length > 2 && near.length <= 400) for (const base of [near, rows, cols]) attempt({route: 'near', sequence: twoOpt(base, origin)});
  if (opts.trace) opts.trace.push(...best.trace);
  return best.out;
}
/** Mejora una secuencia de piezas (por el centro de su contorno) quitando cruces: 2-opt con límite de vueltas. */
function twoOpt(roots, origin) {
  const c = roots.map((r) => { const b = boxOf(r.points); return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]; }), idx = roots.map((_, i) => i), n = idx.length;
  const at = (i) => (i < 0 ? origin : c[idx[i]]);
  for (let round = 0, better = true; better && round < 30; round++) {
    better = false;
    for (let i = 0; i < n - 1; i++) for (let j = i + 1; j < n; j++) {
      const before = dist2(at(i - 1), at(i)) + (j + 1 < n ? dist2(at(j), at(j + 1)) : 0), after = dist2(at(i - 1), at(j)) + (j + 1 < n ? dist2(at(i), at(j + 1)) : 0);
      if (after < before - 1e-9) { for (let a = i, b = j; a < b; a++, b--) [idx[a], idx[b]] = [idx[b], idx[a]]; better = true; }
    }
  }
  return idx.map((i) => roots[i]);
}
const TURN = Math.cos(35 * Math.PI / 180);
/** Vértices con quiebre de más de 35° (una curva fina no cuenta como esquina). */
function corners(pts) {
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++) { const a = pts[(i + n - 1) % n], b = pts[i], c = pts[(i + 1) % n], u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]], l = Math.hypot(...u) * Math.hypot(...v); if (l > 1e-9 && (u[0] * v[0] + u[1] * v[1]) / l < TURN) out.push(i); }
  return out;
}
const clockwise = (pts) => { let s = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; } return s > 0; }; // Y hacia abajo
function orderOnce(paths, origin, {spread = false, route = 'near', start = 'near', dir = 'any', prioOf = null, trace = null, sequence = null} = {}) {
  const items = paths.map((p, i) => ({p, i, box: boxOf(p.points), closed: !!p.closed && p.points.length > 2}));
  for (const it of items) {
    let parent = null;
    const probe = it.p.points[0];
    for (const q of items) {
      if (q === it || !q.closed || q.box.a <= it.box.a) continue;
      if (it.box.x0 < q.box.x0 - 1e-6 || it.box.y0 < q.box.y0 - 1e-6 || it.box.x1 > q.box.x1 + 1e-6 || it.box.y1 > q.box.y1 + 1e-6) continue;
      if (!inRing(probe, q.p.points)) continue;
      if (!parent || q.box.a < parent.box.a) parent = q;
    }
    it.parent = parent;
  }
  const root = (it) => { let r = it; while (r.parent) r = r.parent; return r; };
  const depth = (it) => { let d = 0, r = it; while (r.parent) { d++; r = r.parent; } return d; };
  const groups = new Map();
  for (const it of items) { const r = root(it); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(it); }
  const out = [];
  let at = origin;
  const take = (it) => {
    let pts = it.p.points;
    if (it.closed) {
      let k = 0, best = Infinity; const only = start === 'corner' ? corners(pts) : [], can = only.length ? new Set(only) : null;
      pts.forEach((v, j) => { if (can && !can.has(j)) return; const d = dist2(at, v); if (d < best) { best = d; k = j; } }); if (k) pts = [...pts.slice(k), ...pts.slice(0, k)];
      if (dir !== 'any' && clockwise(pts) !== (dir === 'cw')) pts = [pts[0], ...pts.slice(1).reverse()];
    }
    else if (dist2(at, pts.at(-1)) < dist2(at, pts[0])) pts = pts.slice().reverse();
    out.push({...it.p, points: pts}); trace?.push({root: root(it).p, path: out.at(-1)}); at = it.closed ? pts[0] : pts.at(-1);
  };
  const all = [...groups.entries()], recent = [];
  const centerOf = (list) => { let x = 0, y = 0; for (const it of list) { x += (it.box.x0 + it.box.x1) / 2; y += (it.box.y0 + it.box.y1) / 2; } return [x / list.length, y / list.length]; };
  // Prioridad de la pieza completa: primero → normal → al final.
  const prio = prioOf ? new Map(all.map(([r]) => [r, prioOf(r.p) || 0])) : null;
  const buckets = prio ? [-1, 0, 1].map((k) => all.filter(([r]) => prio.get(r) === k)).filter((b) => b.length) : [all];
  for (const rest of buckets) {
  if (sequence) { const pos = new Map(sequence.map((p, i) => [p, i])); rest.sort((a, b) => pos.get(a[0].p) - pos.get(b[0].p)); }
  else if ((route === 'rows' || route === 'cols') && !spread) lanes(rest, route === 'rows', centerOf);
  const fixed = !spread && (!!sequence || route === 'rows' || route === 'cols');
  while (rest.length) {
    // Siguiente pieza: la que tenga algo más cerca del cabezal. Con «spread» (repartir el calor): la que quede más
    // lejos de las últimas piezas cortadas; dentro de cada pieza se respeta lo de adentro antes que el contorno.
    let bi = 0, bd = Infinity;
    if (fixed) bi = 0;
    else if (spread && recent.length) { let best = -1; rest.forEach(([, list], i) => { const c = centerOf(list), d = Math.min(...recent.map((r) => dist2(c, r))); if (d > best) { best = d; bi = i; } }); }
    else rest.forEach(([, list], i) => { for (const it of list) for (const v of [it.p.points[0], it.p.points.at(-1)]) { const d = dist2(at, v); if (d < bd) { bd = d; bi = i; } } });
    if (spread) { recent.push(centerOf(rest[bi][1])); if (recent.length > 3) recent.shift(); }
    const [, list] = rest.splice(bi, 1)[0];
    // Dentro de la pieza: de lo más profundo a lo de afuera; en cada nivel, por cercanía.
    const levels = new Map(); for (const it of list) { const d = depth(it); if (!levels.has(d)) levels.set(d, []); levels.get(d).push(it); }
    for (const d of [...levels.keys()].sort((a, b) => b - a)) {
      const lv = levels.get(d).slice();
      while (lv.length) { let k = 0, kd = Infinity; lv.forEach((it, j) => { const dd = Math.min(...it.p.points.map((v) => dist2(at, v))); if (dd < kd) { kd = dd; k = j; } }); take(lv.splice(k, 1)[0]); }
    }
  }
  }
  return out;
}
/** Ordena las piezas por filas (o columnas) en zigzag: útil con aire asistido, material largo o rotativo. */
function lanes(list, rows, centerOf) {
  const it = list.map((g) => { const c = centerOf([g[0]]), b = g[0].box; return {g, main: rows ? c[1] : c[0], side: rows ? c[0] : c[1], size: rows ? b.y1 - b.y0 : b.x1 - b.x0}; }).sort((a, b) => a.main - b.main);
  const tol = Math.max(0.5, it.map((x) => x.size).sort((a, b) => a - b)[it.length >> 1] / 2 || 0.5), bands = [];
  for (const x of it) { const l = bands.at(-1); if (l && x.main - l[0].main <= tol) l.push(x); else bands.push([x]); }
  bands.forEach((b, i) => b.sort((a, c) => (i % 2 ? c.side - a.side : a.side - c.side)));
  list.splice(0, list.length, ...bands.flat().map((x) => x.g));
}
export function travelOf(paths, origin = [0, 0]) { let at = origin, L = 0; for (const p of paths) { if (!p.points.length) continue; L += dist2(at, p.points[0]); at = p.closed ? p.points[0] : p.points.at(-1); } return L; }

/* ------------------------------------------------------------ kerf y puentes */
const ringAreaSigned = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return a / 2; };
function inRingK([x, y], r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const ringBox = (r) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of r) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; } return [x0, y0, x1, y1]; };
/** Parte un contorno cerrado en tramos abiertos dejando `count` puentes de `width` mm repartidos parejo. */
export function splitTabs(points, count, width) {
  const n = points.length, cum = [0];
  for (let i = 1; i <= n; i++) { const a = points[i - 1], b = points[i % n]; cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const L = cum[n];
  if (!(L > count * width * 3)) return null;
  const at = (s) => { s = ((s % L) + L) % L; let i = 1; while (i < n && cum[i] < s) i++; const a = points[i - 1], b = points[i % n], seg = cum[i] - cum[i - 1] || 1, t = (s - cum[i - 1]) / seg; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
  const segs = [];
  for (let j = 0; j < count; j++) {
    const s0 = L * (j + 0.5) / count + width / 2, s1 = L * (j + 1.5) / count - width / 2;
    // Se recorren los vértices en orden a partir de s0.
    const pts = [at(s0)];
    for (let k = 1; k <= 2 * n; k++) { const v = cum[((k - 1) % n) + 1] + (k > n ? L : 0); if (v > s0 + 1e-9 && v < s1 - 1e-9) pts.push(points[k % n]); }
    pts.push(at(s1));
    segs.push({points: pts, closed: false});
  }
  return segs;
}
/**
 * Compensa el ancho del rayo (kerf) en las líneas rojas cerradas: los contornos exteriores crecen
 * kerf/2 y los huecos se encogen kerf/2, para que las piezas salgan a la medida. Además deja puentes
 * (micro-uniones) en los contornos exteriores si se piden. Devuelve los elementos nuevos.
 * `offset(ring, d)` desplaza un anillo d mm (positivo = hacia afuera). Los elementos con noKerf
 * (p. ej. los que vienen de Box, que ya compensa) solo reciben puentes.
 */
export function compensateCut(elements, {kerf = 0, tabs = null, offset = null} = {}) {
  const k = kerf > 0 && offset ? kerf / 2 : 0;
  const useTabs = !!(tabs?.enabled && tabs.count > 0 && tabs.width > 0);
  if (!k && !useTabs) return elements;
  const out = [], cutEls = [];
  for (const e of elements) {
    const sc = e.stroke && colorRole(e.stroke.color) === 'cut', fc = e.fill && colorRole(e.fill.color) === 'cut';
    if (!sc && !fc) { out.push(e); continue; }
    const rest = {...e, stroke: sc ? null : e.stroke, fill: fc ? null : e.fill};
    if (rest.stroke || rest.fill) out.push(rest);
    const c = {...e, id: e.id + '-k', fill: null, stroke: {color: sc ? e.stroke.color : e.fill.color, widthMm: e.stroke?.widthMm || 0.1}, subpaths: e.subpaths.map((s) => ({...s}))};
    out.push(c); cutEls.push(c);
  }
  const rings = [];
  for (const e of cutEls) e.subpaths.forEach((s, i) => { if (s.closed && s.points.length > 2) rings.push({e, i, pts: s.points, box: ringBox(s.points), area: Math.abs(ringAreaSigned(s.points))}); });
  for (const r of rings) {
    let depth = 0;
    for (const o of rings) {
      if (o === r || o.area <= r.area) continue;
      if (r.box[0] < o.box[0] || r.box[1] < o.box[1] || r.box[2] > o.box[2] || r.box[3] > o.box[3]) continue;
      if (inRingK(r.pts[0], o.pts)) depth++;
    }
    r.depth = depth;
  }
  const repl = new Map();
  for (const r of rings) {
    let pts = r.pts;
    if (k && !r.e.noKerf) { const moved = offset(pts, r.depth % 2 ? -k : k); if (moved && moved.length > 2) pts = moved; }
    let subs = [{points: pts, closed: true}];
    if (useTabs && r.depth % 2 === 0) { const t = splitTabs(pts, Math.round(tabs.count), tabs.width); if (t) subs = t; }
    repl.set(r.e.id + '#' + r.i, subs);
  }
  for (const e of cutEls) e.subpaths = e.subpaths.flatMap((s, i) => repl.get(e.id + '#' + i) || [s]);
  return out;
}

/* ------------------------------------------------------------ grabado por partes */
/**
 * Separa lo que se graba (negro e imágenes) en grupos que están lejos entre sí (más de `gap` mm),
 * p. ej. un logo y un nombre. Devuelve los grupos en orden de lectura: de arriba hacia abajo y de
 * izquierda a derecha. Cada grupo: {elements: Set(ids), images: Set(ids), box: [x0, y0, x1, y1]}.
 */
export function engraveClusters(design, assignment, rasterId, gap = 4) {
  const isR = (key) => String(assignment[key] || '').split(':')[0] === rasterId;
  const items = [];
  for (const e of design.elements) {
    if (!((e.fill && isR('fill:' + e.fill.color)) || (e.stroke && isR('stroke:' + e.stroke.color)))) continue;
    const pts = e.subpaths.flatMap((s) => s.points); if (!pts.length) continue;
    items.push({kind: 'e', id: e.id, box: ringBox(pts)});
  }
  if (isR('image')) for (const im of design.images) items.push({kind: 'i', id: im.id, box: ringBox(im.corners)});
  const parent = items.map((_, i) => i), find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const h = gap / 2;
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const a = items[i].box, b = items[j].box;
    if (a[0] - h <= b[2] + h && b[0] - h <= a[2] + h && a[1] - h <= b[3] + h && b[1] - h <= a[3] + h) parent[find(i)] = find(j);
  }
  const groups = new Map();
  items.forEach((it, i) => {
    const r = find(i); let g = groups.get(r);
    if (!g) groups.set(r, g = {elements: new Set(), images: new Set(), box: [Infinity, Infinity, -Infinity, -Infinity]});
    (it.kind === 'e' ? g.elements : g.images).add(it.id);
    g.box = [Math.min(g.box[0], it.box[0]), Math.min(g.box[1], it.box[1]), Math.max(g.box[2], it.box[2]), Math.max(g.box[3], it.box[3])];
  });
  // Orden de lectura: filas (si se traslapan en Y van en la misma fila, de izquierda a derecha).
  const list = [...groups.values()].sort((a, b) => a.box[1] - b.box[1]);
  const rows = [];
  for (const g of list) { const row = rows.find((r) => g.box[1] < r.y1 && g.box[3] > r.y0); if (row) { row.items.push(g); row.y1 = Math.max(row.y1, g.box[3]); } else rows.push({y0: g.box[1], y1: g.box[3], items: [g]}); }
  return rows.flatMap((r) => r.items.sort((a, b) => a.box[0] - b.box[0]));
}

/* ------------------------------------------------------------ grabado por zonas */
// En el grabado la M2 barre cada línea desde el primer punto negro hasta el último, aunque en medio haya huecos.
// Partir el grabado en columnas (zonas) hace que cada zona barra solo su ancho: en hojas con varias figuras
// separadas el tiempo baja mucho. Las zonas comparten la misma rejilla de líneas, así que no hay costura.
const ZONE_LINE_S = 0.03;   // s por cambio de línea (igual que la estimación general)
const ZONE_START_S = 2.5;   // s por zona: viaje al inicio y arranque
/** Tiempo de una pasada de un grabado ya calculado (barrido real de cada línea). */
export function sweepSeconds(sweep, speed) { return sweep.sweepMm / speed + sweep.rows * ZONE_LINE_S; }
/**
 * Elige dónde partir: busca columnas que más tiempo ahorran (de preferencia donde casi no hay negro).
 * Devuelve [{x0, x1}] en píxeles del grabado. Una sola zona = no conviene partir.
 */
export function zoneStrips(bits, W, H, {pitch, speed, maxStrips = 8, minGain = 0.05, maxCover = 0.15}) {
  if (maxStrips < 2 || W < 16) return [{x0: 0, x1: W}];
  const fx = Math.max(1, Math.ceil(W / 600)), fy = Math.max(1, Math.ceil(H / 900));
  const w = Math.ceil(W / fx), h = Math.ceil(H / fy), g = new Uint8Array(w * h), col = new Float64Array(w);
  for (let y = 0; y < H; y++) { const gy = ((y / fy) | 0) * w, o = y * W; for (let x = 0; x < W; x++) if (bits[o + x]) g[gy + ((x / fx) | 0)] = 1; }
  // Próximo negro desde x (nb) y último negro antes de x (pb), por fila.
  const nb = new Int32Array(h * (w + 1)), pb = new Int32Array(h * (w + 1));
  for (let y = 0; y < h; y++) {
    const r = y * (w + 1);
    nb[r + w] = w; for (let x = w - 1; x >= 0; x--) nb[r + x] = g[y * w + x] ? x : nb[r + x + 1];
    pb[r] = -1; for (let x = 1; x <= w; x++) pb[r + x] = g[y * w + x - 1] ? x - 1 : pb[r + x - 1];
    for (let x = 0; x < w; x++) col[x] += g[y * w + x];
  }
  const cellMm = fx * pitch, rowsPerCell = fy;
  // Costo en segundos de barrer las columnas [a, b).
  const cost = (a, b) => {
    let mm = 0, rows = 0;
    for (let y = 0; y < h; y++) { const r = y * (w + 1), f = nb[r + a]; if (f >= b) continue; mm += (pb[r + b] - f + 1) * cellMm; rows++; }
    return rows ? (mm * rowsPerCell / speed + rows * rowsPerCell * ZONE_LINE_S + ZONE_START_S) : 0;
  };
  const full = cost(0, w);
  let strips = [{a: 0, b: w, c: full}];
  while (strips.length < maxStrips) {
    let best = null;
    for (const [i, s] of strips.entries()) {
      for (let c = s.a + 1; c < s.b; c++) {
        // Cortar por donde casi no hay negro (una costura en medio de una figura se nota más).
        if (col[c] > h * maxCover) continue;
        const l = cost(s.a, c), r = cost(c, s.b), gain = s.c - l - r;
        if (!best || gain > best.gain) best = {i, c, l, r, gain};
      }
    }
    if (!best || best.gain < full * 0.01) break;
    const s = strips[best.i];
    strips.splice(best.i, 1, {a: s.a, b: best.c, c: best.l}, {a: best.c, b: s.b, c: best.r});
  }
  const total = strips.reduce((t, s) => t + s.c, 0);
  if (strips.length < 2 || total > full * (1 - minGain)) return [{x0: 0, x1: W}];
  return strips.filter((s) => s.c > 0).map((s) => ({x0: Math.min(W, s.a * fx), x1: Math.min(W, s.b * fx)}));
}
/** Recorta una zona del grabado: sus columnas y solo las filas con negro. */
export function cropZone(bits, W, H, {x0, x1}) {
  const w = x1 - x0;
  let top = -1, bottom = -1;
  for (let y = 0; y < H; y++) { const o = y * W + x0; for (let x = 0; x < w; x++) if (bits[o + x]) { if (top < 0) top = y; bottom = y; break; } }
  if (top < 0) return null;
  const h = bottom - top + 1, out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) out.set(bits.subarray((top + y) * W + x0, (top + y) * W + x1), y * w);
  return {bits: out, x0, y0: top, w, h};
}
