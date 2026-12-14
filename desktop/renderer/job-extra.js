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
      if (used.has(shift)) copy.name += ' (misma línea)';
      used.add(shift);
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

/**
 * Rasteriza una operación de grabado. Sin medio tono: umbral (todo lo oscuro se graba).
 * Con medio tono: se dibuja a la resolución de medio tono, se aplica la curva, se trama y se lleva al paso de línea.
 */
export async function renderEngrave(area, op, {rasterSVG, rasterPixels, sweepStats}, doc = globalThis.document) {
  const {widthPx, heightPx, pitch} = rasterPixels(area, op.step);
  if (widthPx * heightPx > 16e6) throw Error(`${op.name}: el área supera 16 millones de puntos. Usa un paso de línea mayor.`);
  const s = {...DEFAULT_ENGRAVE, ...(op.engrave || {})};
  const draw = async (w, h, tone) => {
    const url = URL.createObjectURL(new Blob([rasterSVG(area, {widthPx: w, heightPx: h}, {tone})], {type: 'image/svg+xml'}));
    try {
      const img = new Image(); img.decoding = 'async'; img.src = url; await img.decode();
      const c = doc.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d', {willReadFrequently: true});
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h).data, g = new Uint8ClampedArray(w * h);
      for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      return g;
    } finally { URL.revokeObjectURL(url); }
  };
  let bits;
  if (!s.halftone) {
    const g = await draw(widthPx, heightPx, 'solid');
    bits = new Uint8Array(widthPx * heightPx);
    for (let i = 0; i < bits.length; i++) bits[i] = g[i] < 128 ? 1 : 0;
  } else {
    const scanDpi = 25.4 / pitch, dpi = Math.min(s.dpi, scanDpi);
    const hw = Math.max(1, Math.round(widthPx * dpi / scanDpi)), hh = Math.max(1, Math.round(heightPx * dpi / scanDpi));
    const g = await draw(hw, hh, 'gray'), {lut} = halftoneCurve(s.black, s.white, s.transition);
    for (let i = 0; i < g.length; i++) g[i] = lut[g[i]];
    const small = ditherFS(g, hw, hh);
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
