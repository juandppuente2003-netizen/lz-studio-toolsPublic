/**
 * LZ Nest · Fibra — del diseño de la hoja a operaciones de fibra (en mm de la mesa).
 * Grabado (negro/grises/imágenes) = relleno por líneas; Marcado (azul) y Corte (rojo) = contornos.
 * Las figuras blancas dentro del grabado borran, igual que en la K40.
 */
import {FIXED} from '../job-extra.js';
import {dither} from '../job-extra.js';
import {hatch, isEraseColor, sliceRotary, estimateOp, checkParams, wireJob, mergeProfile, circumference, DEFAULT_DELAYS} from './core.js';

/** Parámetros de fibra por operación, con valores de partida si la operación aún no los tiene. */
export const FIBER_OP_DEFAULTS = {
  [FIXED.raster]: {speed: 1000, power: 60, passes: 1, fiber: {freq: 40, pulse: 200, interval: 0.03, angle: 0, cross: true, bidirectional: true}},
  [FIXED.engrave]: {speed: 800, power: 50, passes: 1, fiber: {freq: 40, pulse: 200}},
  [FIXED.cut]: {speed: 500, power: 80, passes: 10, fiber: {freq: 30, pulse: 200}},
};
export function ensureFiberOp(op) {
  const d = FIBER_OP_DEFAULTS[op.id];
  if (!d) return op;
  if (!op.fiber) { op.speed = d.speed; op.power = d.power; op.passes = d.passes; op.fiber = {...d.fiber}; }
  else op.fiber = {...d.fiber, ...op.fiber};
  return op;
}

const closed = (s) => (s.closed ? s.points : [...s.points, s.points[0]]);

/**
 * Agrupa la geometría por operación.
 * imageSegments(images, interval) → segmentos [[x0,y],[x1,y]] (se inyecta: necesita canvas).
 */
export async function fiberOps({design, plan, rotary = false, imageSegments = null}) {
  const byId = Object.fromEntries(plan.operations.map((o) => [o.id, o]));
  const shapes = [], lines = {[FIXED.raster]: [], [FIXED.engrave]: [], [FIXED.cut]: []};
  const els = [...design.elements].sort((a, b) => a.z - b.z);
  for (const e of els) {
    if (e.fill) {
      const target = plan.assignment['fill:' + e.fill.color];
      if (target) {
        const [id, mode] = target.split(':');
        if (id === FIXED.raster && mode !== 'outline') shapes.push({rings: e.subpaths.map((s) => s.points).filter((r) => r.length >= 3), rule: e.fill.rule, erase: isEraseColor(e.fill.color)});
        else if (lines[id]) for (const s of e.subpaths) lines[id].push(closed(s));
      }
    }
    if (e.stroke) {
      const target = plan.assignment['stroke:' + e.stroke.color];
      if (target) { const id = target.split(':')[0]; if (lines[id]) for (const s of e.subpaths) lines[id].push(s.closed ? closed(s) : s.points); }
    }
  }
  const ops = [];
  for (const id of [FIXED.raster, FIXED.engrave, FIXED.cut]) {
    const op = byId[id];
    if (!op?.enabled) continue;
    const f = op.fiber || FIBER_OP_DEFAULTS[id].fiber;
    let hatched = [];
    if (id === FIXED.raster) {
      // Con rotativo las líneas van a lo largo del objeto (ángulo 0): cada una cae en una sola franja.
      const opts = {interval: f.interval, angle: rotary ? 0 : f.angle, cross: rotary ? false : !!f.cross, bidirectional: f.bidirectional !== false};
      if (shapes.some((s) => !s.erase)) hatched = hatch(shapes, opts);
      if (design.images.length && plan.assignment.image === FIXED.raster && imageSegments) hatched.push(...await imageSegments(design.images, f.interval));
    }
    const ls = lines[id].filter((l) => l.length >= 2);
    if (!hatched.length && !ls.length) continue;
    ops.push({id, name: op.name, power: op.power, speed: op.speed, passes: op.passes, freq: f.freq, pulse: f.pulse, hatched, lines: ls});
  }
  return ops;
}

/** Tiempo estimado de un conjunto de operaciones (segundos). */
export function estimateOps(ops, profile) {
  const p = mergeProfile(profile);
  return ops.reduce((t, o) => t + estimateOp([...o.hatched, ...o.lines], o, p.delays || DEFAULT_DELAYS, p.travelSpeed, o.passes), 0);
}

/**
 * Trabajo completo para el conector, con franjas si hay rotativo.
 * Devuelve {wire, summary, errors}.
 */
export async function buildFiberJob({design, plan, profile, name, imageSegments}) {
  const p = mergeProfile(profile), r = p.rotary, rot = !!r.enabled;
  const errors = [];
  const ops = await fiberOps({design, plan, rotary: rot, imageSegments});
  if (!ops.length) throw Error('No hay nada que marcar: revisa que las capas tengan piezas y estén activas.');
  for (const o of ops) for (const e of checkParams(o, p)) errors.push(`${o.name}: ${e}.`);
  const b = design.bbox;
  if (!rot && (b.x < -1e-6 || b.y < -1e-6 || b.x + b.width > p.fieldSize + 1e-6 || b.y + b.height > p.fieldSize + 1e-6))
    errors.push(`El diseño sale del campo de la lente (${p.fieldSize} × ${p.fieldSize} mm).`);
  if (rot) {
    if (b.x < -1e-6 || b.x + b.width > p.fieldSize + 1e-6) errors.push(`A lo largo del objeto el diseño sale del campo (${p.fieldSize} mm).`);
    const C = circumference(r);
    if (r.type === 'chuck' && !(r.objectDiameter > 0)) errors.push('Mandril: falta el diámetro del objeto.');
    if (C > 0 && b.height > C + 0.01) errors.push(`El diseño mide ${b.height.toFixed(1)} mm alrededor y la circunferencia es ${C.toFixed(1)} mm: se encimaría.`);
  }
  if (errors.length) return {errors};
  let slices, sl = null;
  if (rot) { sl = sliceRotary(ops, r, {centerY: p.fieldSize / 2}); slices = sl.slices; }
  else slices = [{rotate: 0, ops}];
  const wire = wireJob({name, profile: p, slices, returnSteps: sl?.returnSteps || 0, rotary: rot ? r : null});
  const seconds = estimateOps(ops, p) + (rot ? slices.length * 0.4 : 0);
  return {wire, errors: [], summary: {ops: ops.map((o) => ({name: o.name, power: o.power, speed: o.speed, freq: o.freq, passes: o.passes, lines: o.hatched.length + o.lines.length})),
    seconds, points: wire.points, slices: slices.length, split: sl?.split || null, rotary: rot, bbox: b}};
}

/**
 * Imágenes → segmentos de línea al intervalo indicado (tramado Floyd-Steinberg).
 * Corre en la interfaz (usa canvas). Límite: 40 millones de píxeles.
 */
export function makeImageSegments(doc = globalThis.document) {
  const load = (href) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(Error('No se pudo leer una imagen.')); im.src = href; });
  return async (images, interval) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of images) for (const [x, y] of i.corners) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const W = Math.ceil((x1 - x0) / interval), H = Math.ceil((y1 - y0) / interval);
    if (!(W > 0 && H > 0)) return [];
    if (W * H > 40e6) throw Error('La foto es muy grande para este intervalo de línea: sube el intervalo o reduce la foto.');
    const c = doc.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d', {willReadFrequently: true});
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    for (const i of images) {
      const im = await load(i.href), m = i.matrix;
      g.setTransform(1 / interval, 0, 0, 1 / interval, -x0 / interval, -y0 / interval);
      g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
      g.globalAlpha = i.opacity ?? 1; g.drawImage(im, i.x, i.y, i.width, i.height); g.globalAlpha = 1;
    }
    const px = g.getImageData(0, 0, W, H).data, gray = new Uint8ClampedArray(W * H);
    for (let k = 0; k < W * H; k++) gray[k] = 0.299 * px[k * 4] + 0.587 * px[k * 4 + 1] + 0.114 * px[k * 4 + 2];
    const bits = dither(gray, W, H, 'fs'), segs = [];
    for (let y = 0; y < H; y++) {
      const row = [], yy = y0 + (y + 0.5) * interval;
      for (let x = 0; x < W;) { if (!bits[y * W + x]) { x++; continue; } let e = x; while (e < W && bits[y * W + e]) e++; row.push([[x0 + x * interval, yy], [x0 + e * interval, yy]]); x = e; }
      if (y & 1) { row.reverse(); for (const s of row) s.reverse(); }
      segs.push(...row);
    }
    return segs;
  };
}
