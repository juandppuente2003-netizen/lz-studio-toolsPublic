// Trayectorias finales: unir cortes compartidos y estimar (en relativo) dónde se concentra el calor.
// Trabaja sobre los recorridos que de verdad se mandan (después de kerf, puentes y orden), por operación.

const RAPID = 120; // mm/s entre trazos (mismo valor que el estimado de job-ops)
const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const pathLength = (p) => { let L = 0; const pts = p.points; for (let i = 1; i < pts.length; i++) L += len(pts[i - 1], pts[i]); if (p.closed && pts.length > 2) L += len(pts.at(-1), pts[0]); return L; };
const segsOf = (p) => { const s = [], pts = p.points; for (let i = 1; i < pts.length; i++) s.push([pts[i - 1], pts[i]]); if (p.closed && pts.length > 2 && len(pts.at(-1), pts[0]) > 1e-9) s.push([pts.at(-1), pts[0]]); return s; };

/** Rejilla para buscar segmentos cercanos. */
function grid(cell) {
  const m = new Map(), key = (i, j) => i * 73856093 ^ j * 19349663;
  return {
    add(seg) { const [a, b] = seg; const i0 = Math.floor(Math.min(a[0], b[0]) / cell), i1 = Math.floor(Math.max(a[0], b[0]) / cell), j0 = Math.floor(Math.min(a[1], b[1]) / cell), j1 = Math.floor(Math.max(a[1], b[1]) / cell); for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const k = key(i, j); if (!m.has(k)) m.set(k, []); m.get(k).push(seg); } },
    near(seg) { const [a, b] = seg, out = new Set(); const i0 = Math.floor(Math.min(a[0], b[0]) / cell), i1 = Math.floor(Math.max(a[0], b[0]) / cell), j0 = Math.floor(Math.min(a[1], b[1]) / cell), j1 = Math.floor(Math.max(a[1], b[1]) / cell); for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const s of m.get(key(i, j)) || []) out.add(s); return out; },
  };
}

/** Partes [t0, t1] del segmento s cubiertas por el segmento q (colineal dentro de tol). */
function covered(s, q, tol) {
  const [a, b] = s, L = len(a, b); if (L < 1e-9) return null;
  const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
  const off = (p) => Math.abs((p[0] - a[0]) * uy - (p[1] - a[1]) * ux);
  if (off(q[0]) > tol || off(q[1]) > tol) return null;
  const t = (p) => ((p[0] - a[0]) * ux + (p[1] - a[1]) * uy) / L;
  const t0 = Math.max(0, Math.min(t(q[0]), t(q[1]))), t1 = Math.min(1, Math.max(t(q[0]), t(q[1])));
  return t1 - t0 > 1e-6 ? [t0, t1] : null;
}

/**
 * Une cortes compartidos: un tramo que ya se cortó (colineal y encimado dentro de `tol` mm) no se vuelve a cortar.
 * Solo se usa dentro de UNA operación (misma velocidad, pasadas y potencia). Los tramos de menos de `minRun` mm
 * se conservan (no vale la pena partir el recorrido por tan poco). Devuelve {paths, savedMm, splits}.
 */
export function mergeShared(paths, {tol = 0.02, minRun = 0.5} = {}) {
  const g = grid(5), out = [];
  let savedMm = 0, splits = 0;
  for (const p of paths) {
    const segs = segsOf(p), runs = []; let cur = null, removedHere = 0;
    for (const s of segs) {
      const L = len(s[0], s[1]);
      const cov = []; for (const q of g.near(s)) { const c = covered(s, q, tol); if (c) cov.push(c); }
      cov.sort((x, y) => x[0] - y[0]);
      // Intervalos sin cubrir.
      const free = []; let t = 0;
      for (const [c0, c1] of cov) { if (c0 > t) free.push([t, c0]); t = Math.max(t, c1); }
      if (t < 1) free.push([t, 1]);
      // Tramos cubiertos de menos de minRun no se quitan.
      const keep = []; let prev = 0;
      for (const [f0, f1] of free) { if ((f0 - prev) * L < minRun && keep.length) keep[keep.length - 1][1] = f1; else if ((f0 - prev) * L < minRun) keep.push([prev, f1]); else keep.push([f0, f1]); prev = f1; }
      if (!keep.length && L * 1 < minRun) keep.push([0, 1]);
      if (keep.length && (1 - keep.at(-1)[1]) * L < minRun) keep[keep.length - 1][1] = 1;
      const at = (u) => [s[0][0] + (s[1][0] - s[0][0]) * u, s[0][1] + (s[1][1] - s[0][1]) * u];
      let covLen = L - keep.reduce((acc, [k0, k1]) => acc + (k1 - k0) * L, 0);
      removedHere += covLen;
      let u = 0;
      for (const [k0, k1] of keep) {
        if (k0 > 1e-9 || !cur) { if (cur && cur.length > 1) runs.push(cur); cur = [at(k0)]; }
        cur.push(at(k1)); u = k1;
      }
      if (u < 1 - 1e-9) { if (cur && cur.length > 1) runs.push(cur); cur = null; }
    }
    if (cur && cur.length > 1) runs.push(cur);
    for (const s of segs) g.add(s);
    if (removedHere < 1e-6) { out.push(p); continue; }
    savedMm += removedHere; splits++;
    // Recorrido cerrado que solo se abrió en un punto: el último tramo se une con el primero.
    if (p.closed && runs.length > 1 && len(runs.at(-1).at(-1), runs[0][0]) < 1e-6) { const last = runs.pop(); runs[0] = [...last, ...runs[0].slice(1)]; }
    for (const r of runs) out.push({...p, points: r, closed: false, merged: true});
  }
  return {paths: out, savedMm, splits};
}

/** Distancia de traslado (sin láser) de una lista de recorridos. */
export function travelMm(paths, origin = [0, 0]) { let at = origin, L = 0; for (const p of paths) { if (!p.points.length) continue; L += len(at, p.points[0]); at = p.closed ? p.points[0] : p.points.at(-1); } return L; }

/**
 * Concentración de calor RELATIVA: muestras cada `step` mm en el orden de corte; cada muestra suma lo que se cortó
 * cerca (radio `radius`) hace poco (decae con `tau` s). No es una temperatura: solo compara órdenes y zonas.
 * ops: [{paths, speed, passes}]. Devuelve {points: [[x, y, h]], max, mean, hot: % de muestras > 0.6 del máximo}.
 */
export function heatEstimate(ops, {step = 2, radius = 4, tau = 6, origin = [0, 0]} = {}) {
  const pts = []; let t = 0, at = origin;
  for (const op of ops) for (let pass = 0; pass < (op.passes || 1); pass++) for (const p of op.paths) {
    if (!p.points.length) continue;
    t += len(at, p.points[0]) / RAPID;
    for (const [a, b] of segsOf(p)) { const L = len(a, b), n = Math.max(1, Math.ceil(L / step)); for (let i = 0; i < n; i++) { const u = (i + 0.5) / n; pts.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, t + (L * u) / op.speed]); } t += L / op.speed; }
    at = p.closed ? p.points[0] : p.points.at(-1);
  }
  const cell = radius, m = new Map(), key = (i, j) => i * 73856093 ^ j * 19349663, out = [];
  let max = 0, sum = 0;
  for (const [x, y, ti] of pts) {
    const ci = Math.floor(x / cell), cj = Math.floor(y / cell); let h = 0;
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) for (const [px, py, pt] of m.get(key(i, j)) || []) { const dx = px - x, dy = py - y, d2 = dx * dx + dy * dy; if (d2 >= radius * radius) continue; const d = Math.sqrt(d2); h += (1 - d / radius) * Math.exp(-(ti - pt) / tau); }
    const k = key(ci, cj); if (!m.has(k)) m.set(k, []); m.get(k).push([x, y, ti]);
    out.push([x, y, h]); if (h > max) max = h; sum += h;
  }
  const hot = max > 0 ? out.filter((p) => p[2] > 0.6 * max).length / out.length : 0;
  return {points: out, max, mean: out.length ? sum / out.length : 0, hot};
}
