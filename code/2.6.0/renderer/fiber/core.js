/**
 * LZ Nest · Fibra (EZCAD2 / tarjeta BJJCZ LMC) — funciones puras (sin DOM ni USB).
 * - Lee la configuración de EZCAD2 (markcfg7) y el archivo de corrección de lente (COR).
 * - Convierte milímetros de la mesa a unidades del galvo (0–65535, centro 0x8000).
 * - Relleno (hatch) por líneas, contornos, franjas para rotativo y estimación de tiempo.
 * Nada aquí dispara el láser: solo arma datos que el conector valida otra vez.
 */

export const FIBER_PROTOCOL = 'lz-fiber/v1';
export const GALVO_MAX = 0xFFFF, GALVO_CENTER = 0x8000;

/** Orientaciones posibles del cabezal (se elige con la prueba de la flecha en luz roja). */
export const ORIENTATIONS = [
  {id: 'mk', label: 'Estándar JCZ (X↔Y, Y invertido)', swap: true, negX: false, negY: true},
  {id: 'n', label: 'Directa', swap: false, negX: false, negY: false},
  {id: 'fx', label: 'X invertido', swap: false, negX: true, negY: false},
  {id: 'fy', label: 'Y invertido', swap: false, negX: false, negY: true},
  {id: 'fxy', label: 'X e Y invertidos', swap: false, negX: true, negY: true},
  {id: 's', label: 'X↔Y', swap: true, negX: false, negY: false},
  {id: 'sx', label: 'X↔Y, X invertido', swap: true, negX: true, negY: false},
  {id: 'sxy', label: 'X↔Y, X e Y invertidos', swap: true, negX: true, negY: true},
];

export const DEFAULT_DELAYS = {laserOn: 100, laserOff: 100, polygon: 100, end: 300, jumpShort: 8, jumpLong: 200, jumpDistance: 10, openMo: 8};

export const DEFAULT_ROTARY = {
  enabled: false, type: 'rollers', stepsPerRotation: 12800, rollerDiameter: 30, objectDiameter: 87,
  splitSize: 3, overlap: 0.1, reverse: false, minSpeed: 100, maxSpeed: 5000, accel: 100, returnToStart: true,
};

export function defaultProfile() {
  return {
    name: 'Fibra 30 W', fieldSize: 110, offsetX: 0, offsetY: 0, angle: 0, orientation: 'mk', scaleX: 1, scaleY: 1,
    source: 'qswitch', minFreq: 20, maxFreq: 80, minPulse: 2, maxPulse: 500, maxSpeed: 10000, travelSpeed: 4000,
    redLightSpeed: 3000, redOffsetX: 0, redOffsetY: 0, lightPin: 8, fpk: 200,
    delays: {...DEFAULT_DELAYS}, cor: null, markcfg: null, rotary: {...DEFAULT_ROTARY},
  };
}

export function mergeProfile(p) {
  const d = defaultProfile();
  return {...d, ...(p || {}), delays: {...d.delays, ...(p?.delays || {})}, rotary: {...d.rotary, ...(p?.rotary || {})}};
}

/* ------------------------------------------------------------ markcfg7 */
/** Lee un markcfg7 de EZCAD2 (texto «[LMC_CFG]» con CLAVE=VALOR). Tolerante a BOM, \r\n, textos chinos y 1.0e+002. */
export function parseMarkcfgText(text) {
  if (typeof text !== 'string') throw Error('Archivo vacío.');
  const keys = {};
  let sections = 0;
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    if (/^\[.*\]$/.test(line)) { sections++; continue; }
    const i = line.indexOf('=');
    if (i <= 0) continue;
    keys[line.slice(0, i).trim().toUpperCase()] = line.slice(i + 1).trim();
  }
  if (!Object.keys(keys).length) throw Error('No parece un archivo de configuración de EZCAD (no hay CLAVE=VALOR).');
  if (!('FIELDSIZE' in keys)) throw Error('El archivo no trae FIELDSIZE (tamaño del campo). Elige el markcfg7 de la carpeta «plug» de EZCAD2.');
  return {keys, sections};
}

const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null; };

/**
 * Convierte las claves del markcfg7 a un perfil. Solo se toman valores con significado claro
 * (campo, desplazamiento, giro, frecuencias, luz roja, pasos del eje rotatorio). Las correcciones de lente
 * (abombado, trapecio, escala por galvo) se guardan para referencia: con el COR las aplica la tarjeta.
 */
export function profileFromMarkcfg(text, base = defaultProfile(), fileName = 'markcfg7') {
  const {keys} = parseMarkcfgText(text);
  const p = mergeProfile(base), k = (n) => num(keys[n]);
  const field = k('FIELDSIZE');
  if (!(field >= 20 && field <= 600)) throw Error(`Tamaño de campo inválido (${keys.FIELDSIZE}).`);
  p.fieldSize = Math.round(field * 1000) / 1000;
  if (k('FIELDOFFSETX') != null) p.offsetX = k('FIELDOFFSETX');
  if (k('FIELDOFFSETY') != null) p.offsetY = k('FIELDOFFSETY');
  if (k('FIELDANGLE') != null) p.angle = k('FIELDANGLE');
  const fmin = k('MINPWMFREQ'), fmax = k('MAXPWMFREQ');
  // En fibras Q-switch estos campos suelen ser de PWM (CO2); solo se usan si son razonables en kHz.
  if (fmin && fmax && fmax > fmin && fmax <= 4e6) { const a = fmin / 1000, b = fmax / 1000; if (a >= 1 && b <= 4000) { p.pwmRange = [a, b]; } }
  if (k('REDLIGHTSPEED')) p.redLightSpeed = Math.min(20000, Math.max(100, k('REDLIGHTSPEED')));
  if (k('ENFPK') === 1 && k('FPK') != null) p.fpkPercent = k('FPK');
  // Eje rotatorio (eje extendido 0): pasos por revolución.
  const spr = ['AXISSTEPSPERREV0', 'AXIS_STEPS_PER_REV0', 'AXISPULSEPERROUND0', 'AXISPPR0'].map(k).find((v) => v > 0);
  if (spr) p.rotary = {...p.rotary, stepsPerRotation: Math.round(spr)};
  const lens = {};
  for (const name of ['GALVOX', 'GALVONEGATE0', 'GALVONEGATE1', 'GALVOASPECT0', 'GALVOASPECT1', 'GALVODISTOR0', 'GALVODISTOR1', 'GALVOTRAPEDISTOR0', 'GALVOTRAPEDISTOR1', 'GALVOHORVER0', 'GALVOHORVER1', 'LASERTYPE', 'CORFILE'])
    if (name in keys) lens[name] = keys[name];
  p.markcfg = {name: fileName, importedAt: new Date().toISOString(), lens, count: Object.keys(keys).length};
  p.corHint = (keys.CORFILE || '').split(/[\\/]/).pop() || null;
  return p;
}

/* ------------------------------------------------------------ COR */
const utf16 = (bytes, n) => { let s = ''; for (let i = 0; i + 1 < n; i += 2) { const c = bytes[i] | (bytes[i + 1] << 8); if (!c) break; s += String.fromCharCode(c); } return s; };
/**
 * Lee un archivo de corrección de lente (COR) de EZCAD. Dos formatos:
 * «LMC1COR_1.0» (doubles, la escala es el double 43 del encabezado) y el antiguo (enteros; escala en el double tras 6 bytes).
 * Devuelve la escala (unidades del galvo por mm) y verifica que la tabla 65×65 esté completa.
 */
export function parseCor(bytes) {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  if (bytes.length < 0x30) throw Error('Archivo COR demasiado pequeño.');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const label = utf16(bytes, 0x16);
  let format, scale, tableStart, cell;
  if (label === 'LMC1COR_1.0') { format = 'LMC1COR_1.0'; scale = dv.getFloat64(0x16 + 2 + 43 * 8, true); tableStart = 0x16 + 0x1FA; cell = 16; }
  else { format = 'antiguo'; scale = dv.getFloat64(0x16 + 6, true); tableStart = 0x16 + 0xE; cell = 8; }
  const need = tableStart + 65 * 65 * cell;
  if (bytes.length < need) throw Error(`La tabla del COR está incompleta (${bytes.length} de ${need} bytes).`);
  if (!(scale > 10 && scale < 100000)) throw Error(`Escala del COR fuera de rango (${scale}).`);
  return {format, scale, bytes: bytes.length};
}

/* ------------------------------------------------------------ mm → galvo */
/** Unidades del galvo por mm: la escala del COR si existe; si no, 65536 / campo. */
export const galvoPerMm = (p) => (p.cor?.scale > 0 ? p.cor.scale : 65536 / p.fieldSize);

/**
 * Transformación de la mesa (mm, origen arriba a la izquierda del campo, Y hacia abajo) a unidades del galvo.
 * Devuelve una función (x, y) → [gx, gy] enteros; lanza si un punto sale del campo.
 */
export function fieldTransform(profile) {
  const p = mergeProfile(profile), F = p.fieldSize, k = galvoPerMm(p);
  const o = ORIENTATIONS.find((v) => v.id === p.orientation) || ORIENTATIONS[0];
  const a = (p.angle || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return (x, y) => {
    let u = x - F / 2 + (p.offsetX || 0), v = y - F / 2 + (p.offsetY || 0);
    // Corrección de medidas (cuadro de prueba de 50 mm): 1 = sin cambio.
    u *= p.scaleX || 1; v *= p.scaleY || 1;
    if (a) [u, v] = [u * c - v * s, u * s + v * c];
    if (o.swap) [u, v] = [v, u];
    if (o.negX) u = -u;
    if (o.negY) v = -v;
    let gx = Math.round(GALVO_CENTER + u * k), gy = Math.round(GALVO_CENTER + v * k);
    // El borde exacto del campo cae en 65536: se acepta como el último punto (65535).
    if (gx === GALVO_MAX + 1) gx = GALVO_MAX; if (gy === GALVO_MAX + 1) gy = GALVO_MAX;
    if (gx < 0 || gx > GALVO_MAX || gy < 0 || gy > GALVO_MAX) throw Error(`Un punto (${x.toFixed(1)}, ${y.toFixed(1)} mm) queda fuera del campo de la lente.`);
    return [gx, gy];
  };
}

/* ------------------------------------------------------------ relleno (hatch) */
const lum = (hex) => { const m = /^#([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return 0; const n = parseInt(m[1], 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255); };
/** Blanco (o casi) dentro del grabado = borra, como en la K40. */
export const isEraseColor = (hex) => lum(hex) >= 230;

/** Cruces de una línea horizontal y con los bordes de los anillos (con sentido para la regla nonzero). */
function crossings(rings, y) {
  const out = [];
  for (const r of rings) {
    for (let i = 0, n = r.length; i < n; i++) {
      const a = r[i], b = r[(i + 1) % n];
      if ((a[1] <= y) === (b[1] <= y)) continue;
      out.push([a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]), b[1] > a[1] ? 1 : -1]);
    }
  }
  return out.sort((p, q) => p[0] - q[0]);
}
/** Intervalos [x0, x1] dentro de la figura en la altura y (evenodd o nonzero). */
function spans(rings, y, rule) {
  const xs = crossings(rings, y), out = [];
  let w = 0, start = null;
  for (const [x, d] of xs) {
    const was = rule === 'evenodd' ? (w & 1) : w !== 0;
    w = rule === 'evenodd' ? w + 1 : w + d;
    const now = rule === 'evenodd' ? (w & 1) : w !== 0;
    if (!was && now) start = x; else if (was && !now && start != null) { if (x - start > 1e-9) out.push([start, x]); start = null; }
  }
  return out;
}
const unite = (a, b) => { const all = [...a, ...b].sort((p, q) => p[0] - q[0]), out = []; for (const s of all) { const l = out[out.length - 1]; if (l && s[0] <= l[1]) l[1] = Math.max(l[1], s[1]); else out.push([...s]); } return out; };
const subtract = (a, b) => { let cur = a; for (const [s0, s1] of b) { const next = []; for (const [a0, a1] of cur) { if (s1 <= a0 || s0 >= a1) { next.push([a0, a1]); continue; } if (s0 > a0) next.push([a0, s0]); if (s1 < a1) next.push([s1, a1]); } cur = next; } return cur; };
const rot = (p, c, s) => [p[0] * c - p[1] * s, p[0] * s + p[1] * c];

/**
 * Relleno por líneas de varias figuras en orden (z): las de color «borrar» quitan relleno.
 * shapes: [{rings: [[[x,y]...]], rule: 'nonzero'|'evenodd', erase: bool}]
 * opts: {interval (mm), angle (grados), cross, bidirectional, maxLines}
 * Devuelve segmentos [[x0,y0],[x1,y1]] en el orden en que se marcan.
 */
export function hatch(shapes, {interval = 0.05, angle = 0, cross = false, bidirectional = true, maxLines = 400000} = {}) {
  if (!(interval >= 0.001)) throw Error('Intervalo de línea inválido.');
  const out = [];
  const pass = (deg) => {
    const a = -deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), ci = Math.cos(-a), si = Math.sin(-a);
    const rs = shapes.map((sh) => ({...sh, rings: sh.rings.filter((r) => r.length >= 3).map((r) => r.map((p) => rot(p, c, s)))})).filter((sh) => sh.rings.length);
    if (!rs.length) return;
    let y0 = Infinity, y1 = -Infinity;
    for (const sh of rs) for (const r of sh.rings) for (const p of r) { if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
    const n = Math.floor((y1 - y0) / interval);
    if (n + 1 > maxLines) throw Error(`El relleno tendría ${n + 1} líneas; sube el intervalo o reduce el área.`);
    let flip = false;
    for (let i = 0; i <= n; i++) {
      const y = y0 + interval / 2 + i * interval;
      if (y > y1) break;
      let cur = [];
      for (const sh of rs) { const sp = spans(sh.rings, y, sh.rule); cur = sh.erase ? subtract(cur, sp) : unite(cur, sp); }
      if (!cur.length) continue;
      const segs = cur.map(([x0, x1]) => [rot([x0, y], ci, si), rot([x1, y], ci, si)]);
      if (bidirectional && flip) { segs.reverse(); for (const g of segs) g.reverse(); }
      out.push(...segs);
      flip = !flip;
    }
  };
  pass(angle);
  if (cross) pass(angle + 90);
  return out;
}

/* ------------------------------------------------------------ rotativo por franjas */
/** Pasos del motor por mm de superficie del objeto (mandril: diámetro del objeto; rodillos: del rodillo). */
export function rotarySteps(r) {
  const d = r.type === 'chuck' ? r.objectDiameter : r.rollerDiameter;
  if (!(d > 0) || !(r.stepsPerRotation > 0)) throw Error('Falta el diámetro o los pasos por rotación del rotativo.');
  return r.stepsPerRotation / (Math.PI * d);
}
export const circumference = (r) => Math.PI * (r.objectDiameter || 0);
/** Franja mínima posible (un paso del motor). */
export const minSplit = (r) => 1 / rotarySteps(r);

/** Recorta un polilínea a la franja y∈[a, b] (puede partirse en varias). */
export function clipBand(points, a, b) {
  const out = []; let cur = null;
  const inside = (p) => p[1] >= a && p[1] <= b;
  for (let i = 0; i < points.length - 1; i++) {
    let p = points[i], q = points[i + 1];
    let t0 = 0, t1 = 1; const dy = q[1] - p[1];
    if (Math.abs(dy) < 1e-12) { if (!inside(p)) { cur = null; continue; } }
    else {
      let ta = (a - p[1]) / dy, tb = (b - p[1]) / dy; if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(0, ta); t1 = Math.min(1, tb);
      if (t0 >= t1) { cur = null; continue; }
    }
    const P = [p[0] + (q[0] - p[0]) * t0, p[1] + dy * t0], Q = [p[0] + (q[0] - p[0]) * t1, p[1] + dy * t1];
    if (!cur || t0 > 1e-9) { cur = [P]; out.push(cur); }
    cur.push(Q);
    if (t1 < 1 - 1e-9) cur = null;
  }
  return out.filter((l) => l.length >= 2);
}

/**
 * Parte el trabajo en franjas para el rotativo (eje Y). La franja k se marca centrada en centerY y luego se gira el objeto.
 * ops: [{params, passes, hatched: [[p,q]...], lines: [[pts]...]}] en mm de la superficie desplegada (Y = vuelta del objeto).
 * Las líneas del relleno van a lo largo del objeto (ángulo 0): cada una cae en una sola franja, sin traslape.
 * Los contornos se recortan con un traslape pequeño para que no queden huecos.
 */
export function sliceRotary(ops, r, {centerY, top = null, bottom = null} = {}) {
  const split = Math.max(r.splitSize, minSplit(r));
  let y0 = top, y1 = bottom;
  if (y0 == null || y1 == null) {
    y0 = Infinity; y1 = -Infinity;
    for (const o of ops) { for (const [p, q] of o.hatched || []) { y0 = Math.min(y0, p[1], q[1]); y1 = Math.max(y1, p[1], q[1]); } for (const l of o.lines || []) for (const p of l) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); } }
  }
  if (!Number.isFinite(y0)) return {slices: [], split, stepsPerMm: rotarySteps(r)};
  const count = Math.max(1, Math.ceil((y1 - y0) / split - 1e-9));
  const spm = rotarySteps(r), dir = r.reverse ? -1 : 1, slices = [];
  let done = 0; // pasos ya girados
  for (let k = 0; k < count; k++) {
    const a = y0 + k * split, b = Math.min(y1, a + split), mid = (a + b) / 2, shift = centerY - mid, last = k === count - 1;
    const sops = [];
    for (const o of ops) {
      const hatched = (o.hatched || []).filter(([p]) => p[1] >= a - 1e-9 && (last ? p[1] <= b + 1e-9 : p[1] < b - 1e-9)).map(([p, q]) => [[p[0], p[1] + shift], [q[0], q[1] + shift]]);
      const lines = []; for (const l of o.lines || []) for (const c of clipBand(l, a - r.overlap, b + r.overlap)) lines.push(c.map((p) => [p[0], p[1] + shift]));
      if (hatched.length || lines.length) sops.push({...o, hatched, lines});
    }
    const target = Math.round((mid - (y0 + split / 2)) * spm) * dir;
    slices.push({index: k, from: a, to: b, rotate: target - done, ops: sops});
    done = target;
  }
  return {slices, split, stepsPerMm: spm, returnSteps: r.returnToStart ? -done : 0, totalSteps: done};
}

/* ------------------------------------------------------------ estimación de tiempo */
const dist = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]);
/** Segundos aproximados de un grupo de trazos con sus parámetros (marca + saltos + retardos del galvo). */
export function estimateOp(paths, params, delays = DEFAULT_DELAYS, travel = 4000, passes = 1) {
  let mark = 0, jump = 0, vertices = 0, at = null;
  for (const pts of paths) {
    if (at) jump += dist(at, pts[0]);
    for (let i = 1; i < pts.length; i++) mark += dist(pts[i - 1], pts[i]);
    vertices += Math.max(0, pts.length - 2); at = pts[pts.length - 1];
  }
  const us = paths.length * (delays.laserOn + delays.laserOff + delays.jumpShort) + vertices * delays.polygon;
  return passes * (mark / Math.max(1, params.speed) + jump / Math.max(1, travel) + us / 1e6);
}

/* ------------------------------------------------------------ cable (lo que va al conector) */
export const OP_LIMITS = {power: [0, 100], speed: [1, 20000], passes: [1, 100], pulse: [1, 500]};
export function checkParams(o, profile) {
  const p = mergeProfile(profile), e = [];
  const range = (v, [a, b], label) => { if (!(Number.isFinite(v) && v >= a && v <= b)) e.push(`${label} fuera de ${a}–${b}`); };
  range(o.power, OP_LIMITS.power, 'Potencia'); range(o.speed, [1, Math.min(OP_LIMITS.speed[1], p.maxSpeed)], 'Velocidad');
  range(o.freq, [p.minFreq, p.maxFreq], 'Frecuencia (kHz)'); range(o.passes, OP_LIMITS.passes, 'Pasadas');
  if (p.source === 'mopa' && o.pulse != null) range(o.pulse, [p.minPulse, p.maxPulse], 'Ancho de pulso (ns)');
  return e;
}

/**
 * Arma el trabajo para el conector: coordenadas en unidades del galvo (planas [x0,y0,x1,y1,...]),
 * parámetros por operación y giros del rotativo entre franjas.
 */
export function wireJob({name, profile, slices, returnSteps = 0, rotary = null}) {
  const p = mergeProfile(profile), T = fieldTransform(p);
  let points = 0;
  const out = slices.map((s) => ({rotate: s.rotate || 0, ops: s.ops.map((o) => {
    const polylines = [];
    for (const [a, b] of o.hatched || []) { polylines.push([...T(a[0], a[1]), ...T(b[0], b[1])]); points += 2; }
    for (const l of o.lines || []) { const flat = []; for (const q of l) flat.push(...T(q[0], q[1])); polylines.push(flat); points += l.length; }
    return {id: o.id, name: o.name, passes: o.passes, params: {power: o.power, speed: o.speed, freq: o.freq, pulse: p.source === 'mopa' ? (o.pulse ?? null) : null}, polylines};
  }).filter((o) => o.polylines.length)})).filter((s) => s.ops.length || s.rotate);
  return {protocol: FIBER_PROTOCOL, name: String(name || 'Trabajo').slice(0, 80), field: p.fieldSize, galvoPerMm: galvoPerMm(p),
    travelSpeed: p.travelSpeed, delays: p.delays, rotary: rotary ? {minSpeed: rotary.minSpeed, maxSpeed: rotary.maxSpeed, accel: rotary.accel} : null,
    returnSteps, slices: out, points};
}

/** Contorno de luz roja: rectángulo del trabajo (o franja central con rotativo) en unidades del galvo. */
export function framePath(bbox, profile) {
  const T = fieldTransform(profile), {x, y, width: w, height: h} = bbox;
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]].map(([a, b]) => T(a, b)).flat();
}

/* ------------------------------------------------------------ materiales de fibra (puntos de partida) */
/** 30 W Q-switch. Son puntos de partida: confirmar con la prueba de matriz en una pieza de descarte. */
export const FIBER_MATERIALS = [
  {id: 'f-powder', name: 'Termo powder coat (quitar pintura)', grabado: {power: 60, speed: 1000, freq: 40, passes: 2, interval: 0.03, angle: 0, cross: true}, contorno: {power: 50, speed: 800, freq: 40, passes: 1}},
  {id: 'f-anod', name: 'Aluminio anodizado blanco (plumas, placas)', grabado: {power: 70, speed: 1000, freq: 40, passes: 1, interval: 0.03, angle: 0, cross: true}, contorno: {power: 60, speed: 800, freq: 40, passes: 1}},
  {id: 'f-ss-black', name: 'Acero inoxidable negro', grabado: {power: 40, speed: 320, freq: 80, passes: 1, interval: 0.01, angle: 0, cross: false}, contorno: {power: 40, speed: 300, freq: 80, passes: 1}},
  {id: 'f-ss-white', name: 'Acero inoxidable blanco', grabado: {power: 35, speed: 1000, freq: 35, passes: 1, interval: 0.05, angle: 0, cross: true}, contorno: {power: 40, speed: 800, freq: 35, passes: 1}},
  {id: 'f-brass', name: 'Latón blanco', grabado: {power: 80, speed: 1000, freq: 40, passes: 1, interval: 0.05, angle: 0, cross: true}, contorno: {power: 80, speed: 800, freq: 40, passes: 1}},
  {id: 'f-abs', name: 'ABS bicapa', grabado: {power: 35, speed: 1500, freq: 30, passes: 1, interval: 0.04, angle: 0, cross: false}, contorno: {power: 35, speed: 1200, freq: 30, passes: 1}},
  {id: 'f-deep', name: 'Grabado profundo en acero', grabado: {power: 50, speed: 500, freq: 20, passes: 5, interval: 0.05, angle: 0, cross: false}, contorno: {power: 60, speed: 400, freq: 20, passes: 5}},
];

/** Prueba de matriz: cuadros de potencia (columnas) × frecuencia (filas) o × velocidad. */
export function matrixCells({cols = 5, rows = 5, size = 5, gap = 2, x0 = 10, y0 = 10, power = [20, 80], other = [20, 80], vary = 'freq', base}) {
  const cells = [];
  const lerp = ([a, b], i, n) => (n <= 1 ? a : Math.round(a + (b - a) * i / (n - 1)));
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const params = {...base, power: lerp(power, c, cols)};
    params[vary] = lerp(other, r, rows);
    const x = x0 + c * (size + gap), y = y0 + r * (size + gap);
    cells.push({row: r, col: c, params, ring: [[x, y], [x + size, y], [x + size, y + size], [x, y + size]]});
  }
  return cells;
}

/** Cuadro de calibración: contorno de `size` mm centrado y una cruz de 10 mm en el centro. */
export function calibrationShapes(fieldSize, size = 50) {
  const c = fieldSize / 2, a = c - size / 2, b = c + size / 2;
  return [[[a, a], [b, a], [b, b], [a, b], [a, a]], [[c - 5, c], [c + 5, c]], [[c, c - 5], [c, c + 5]]];
}
/** Nueva escala a partir de lo medido (medida real del cuadro de `size` mm). */
export const correctScale = (current, measured, size = 50) => (measured > 0 ? Math.round((current || 1) * size / measured * 100000) / 100000 : current || 1);
