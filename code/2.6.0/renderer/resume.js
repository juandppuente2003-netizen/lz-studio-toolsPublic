/**
 * Continuar un trabajo interrumpido (corte de luz, cancelado, error de USB, app cerrada).
 * Se guarda el trabajo tal como se envió; al continuar, el usuario elige en la vista previa hasta dónde llegó
 * el láser y se arma un trabajo nuevo con lo que falta: el grabado se recorta desde la línea donde se quedó y el
 * corte sigue desde la pieza que estaba haciendo (esa trayectoria se repite completa). Nunca se envía solo.
 */
import {buildTimeline} from './preview.js';
import {encodePNG1, base64, NATIVE_MM} from './lib/job-ops.js';

/** Trabajo → texto para guardar, con el tiempo estimado de cada grabado (para reconstruir la línea de tiempo). */
export function packJob(job, extra = {}) {
  const tl = buildTimeline(job, job.analysis);
  const est = new Map();
  for (const s of tl.segs) if (s.raster && s.pass === 0) est.set(s.op, (est.get(s.op) || 0) + (s.t1 - s.t0));
  const ops = job.operations.map((op, k) => (op.type === 'raster' ? {...op, _est: est.get(k) ?? op.estSeconds ?? null} : op));
  return JSON.stringify({...extra, job: {...job, operations: ops}});
}
export function unpackJob(text) {
  const rec = JSON.parse(text), job = rec.job;
  for (const op of job.operations) {
    if (op._est != null) Object.defineProperty(op, 'estSeconds', {value: op._est, enumerable: false, writable: true});
    delete op._est;
  }
  return rec;
}

/** Línea de tiempo y factor para pasar del tiempo de la simulación a minutos reales estimados. */
export function timelineOf(job) {
  const tl = buildTimeline(job, null);
  return {...tl, k: (job.summarySeconds || tl.total) / Math.max(1e-6, tl.total)};
}

/** Lo que falta a partir del momento `t` (segundos de la línea de tiempo). */
export async function remainderJob(job, t) {
  const tl = timelineOf(job);
  const cur = tl.segs.find((s) => s.kind !== 'travel' && s.t1 > t + 1e-9);
  if (!cur) return null; // ya estaba todo hecho
  const k = cur.op, src = job.operations[k], ops = [];
  // Copia que conserva el tiempo estimado por pasada (propiedad oculta).
  const cp = (o, patch = {}, f = 1) => { const c = {...o, ...patch}; if (o.estSeconds != null) Object.defineProperty(c, 'estSeconds', {value: o.estSeconds * f, enumerable: false, writable: true}); return c; };
  const restPasses = src.passes - cur.pass - 1;
  if (src.type === 'raster') {
    const f = Math.min(1, Math.max(0, (t - cur.t0) / Math.max(1e-9, cur.t1 - cur.t0)));
    const row = Math.floor(f * src.raster.height);
    if (row > 0) {
      const part = await cropRaster(src, row);
      if (part) ops.push(part);
      if (restPasses > 0) ops.push(cp(src, {passes: restPasses}));
    } else ops.push(cp(src, {passes: src.passes - cur.pass}));
  } else {
    // Se repite completa la trayectoria que se estaba cortando (mejor de más que dejarla a medias).
    const part = cp(src, {paths: src.paths.slice(cur.pi ?? 0), passes: 1});
    if (part.paths.length) ops.push(part);
    if (restPasses > 0) ops.push(cp(src, {passes: restPasses}));
  }
  for (const op of job.operations.slice(k + 1)) ops.push(cp(op));
  if (!ops.length) return null;
  // Se empieza a mano (ya ajustaste la perilla); las pausas posteriores se respetan.
  delete ops[0].pauseBefore;
  const out = {...job, operations: ops};
  // El tiempo estimado de lo que falta.
  out.summarySeconds = Math.max(1, Math.round((tl.total - t) * tl.k));
  return out;
}

/** Quita las primeras `row` líneas de un grabado (ya hechas) y recorre su posición. */
async function cropRaster(op, row) {
  const r = op.raster, img = new Image();
  img.src = 'data:image/png;base64,' + r.png; await img.decode();
  const W = img.naturalWidth, H = img.naturalHeight, h = H - row;
  if (h <= 0) return null;
  const c = document.createElement('canvas'); c.width = W; c.height = h;
  const x = c.getContext('2d', {willReadFrequently: true});
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, h); x.drawImage(img, 0, -row);
  const d = x.getImageData(0, 0, W, h).data, bits = new Uint8Array(W * h);
  let any = false;
  for (let i = 0, j = 0; j < bits.length; i += 4, j++) if (d[i] < 128) { bits[j] = 1; any = true; }
  if (!any) return null;
  const png = await encodePNG1(bits, W, h);
  const out = {...op, passes: 1, raster: {...r, y: Math.round((r.y + row * r.step * NATIVE_MM) * 1e6) / 1e6, height: h, png: base64(png)}};
  if (op.estSeconds != null) Object.defineProperty(out, 'estSeconds', {value: op.estSeconds * h / H, enumerable: false, writable: true});
  return out;
}
