// Revisión previa del diseño (por hoja). Cada hallazgo dice pieza, hoja, gravedad, motivo y qué hacer.
// No modifica nada: las correcciones las aplica la app con confirmación y deshacer.
import {colorRole} from './job-extra.js';
import {mergeShared} from './toolpath.js';

const SEV = {error: 0, warn: 1, info: 2};
const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const subLength = (s) => { let L = 0; for (let i = 1; i < s.points.length; i++) L += len(s.points[i - 1], s.points[i]); return L; };
const boxOf = (pts) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; } return {x: x0, y: y0, width: x1 - x0, height: y1 - y0}; };
const area = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(a / 2); };
const fmt = (n) => (Math.round(n * 100) / 100).toString();

/** Rol del elemento (cut / engrave / raster) por su color de trazo o relleno. */
export function roleOf(e) { return (e.stroke && colorRole(e.stroke.color)) || (e.fill && colorRole(e.fill.color)) || null; }

/** Clave para comparar recorridos sin importar el punto de inicio ni el sentido. */
function shapeKey(s, q = 0.01) {
  let pts = s.points.map(([x, y]) => [Math.round(x / q), Math.round(y / q)]);
  if (pts.length > 1 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts = pts.slice(0, -1);
  const str = (arr) => arr.map((p) => p.join(',')).join(';');
  if (s.closed) {
    let k = 0; pts.forEach((p, i) => { if (p[0] < pts[k][0] || (p[0] === pts[k][0] && p[1] < pts[k][1])) k = i; });
    const a = [...pts.slice(k), ...pts.slice(0, k)], b = [a[0], ...a.slice(1).reverse()];
    return 'c' + [str(a), str(b)].sort()[0];
  }
  return 'o' + [str(pts), str(pts.slice().reverse())].sort()[0];
}

/**
 * design: diseño de la hoja (sin escalar), sus elementos tienen id `i<k>-<idDelElemento>`.
 * pieces[k]: {name, partId, instId}. ops: [{id, name, type, enabled, count, speed, passes, power}].
 * overlapping: Set de índices k de piezas encimadas o fuera de la hoja.
 */
export function reviewDesign({design, pieces = [], sheet = 0, kerf = 0, ops = [], board = 'M2', overlapping = new Set(), tabs = false}) {
  const out = [];
  const add = (f) => out.push({sheet, ...f, id: `${f.kind}:${f.instId ?? ''}:${f.elId ?? ''}:${f.sub ?? ''}:${out.length}`});
  const cutSubs = [];
  const seen = new Map();
  for (const e of design?.elements || []) {
    const m = /^i(\d+)-(.*)$/.exec(e.id); const k = m ? Number(m[1]) : -1, elId = m ? m[2] : e.id, pc = pieces[k] || {};
    const role = roleOf(e);
    e.subpaths.forEach((s, i) => {
      const where = {piece: pc.name || 'Pieza', partId: pc.partId, instId: pc.instId, elId, sub: i, bbox: s.points.length ? boxOf(s.points) : null};
      const L = subLength(s) + (s.closed && s.points.length > 2 ? len(s.points.at(-1), s.points[0]) : 0);
      // Geometría degenerada: sin largo o con un solo punto.
      if (s.points.length < 2 || L < 0.05) { if (role !== 'raster') add({...where, kind: 'degenerate', sev: 'info', reason: `Trazo sin largo (${fmt(L)} mm): no se envía a la máquina. Puedes quitarlo para limpiar el diseño.`, action: 'Quitar el trazo', fix: 'remove'}); return; }
      if (!role) return;
      // El grabado se convierte en una sola imagen (o relleno unido): lo encimado se quema una vez, no hay nada que avisar.
      if (role === 'raster') return;
      // Duplicados exactos dentro de la misma pieza. El optimizador los manda una sola vez.
      const key = `${role}|${k}|${shapeKey(s)}`;
      if (seen.has(key)) { add({...where, kind: 'duplicate', sev: 'info', reason: `Trazo repetido (${role === 'cut' ? 'corte' : 'marcado'}): está dos veces en el archivo, pero se hace una sola. Puedes quitarlo para limpiar el diseño.`, action: 'Quitar el repetido', fix: 'remove'}); return; }
      seen.set(key, where);
      if (role !== 'cut') return; // Las líneas abiertas de marcado son intencionales.
      const gap = s.points.length > 1 ? len(s.points[0], s.points.at(-1)) : 0;
      if (!s.closed && gap > 1e-6) {
        if (gap <= 0.5) add({...where, kind: 'open', sev: 'warn', reason: `Contorno de corte casi cerrado: entre los extremos quedan ${fmt(gap)} mm y la pieza puede no soltarse.`, action: 'Cerrar el contorno', fix: 'close'});
        else add({...where, kind: 'open', sev: 'info', reason: `Corte abierto (${fmt(gap)} mm entre los extremos). Si es una ranura o un corte a propósito, está bien; si es el contorno de una pieza, no se soltará.`, action: 'Revisar en el diseño', fix: null});
      }
      if ((s.closed || gap < 1e-6) && kerf > 0 && s.points.length > 2) {
        const b = boxOf(s.points), a = area(s.points), thick = 2 * a / Math.max(L, 1e-9);
        if (Math.min(b.width, b.height) < 2 * kerf || thick < kerf) add({...where, kind: 'kerf', sev: 'warn', reason: `Detalle de ${fmt(Math.min(b.width, b.height))} mm: con kerf ${fmt(kerf)} mm casi desaparece o se quema de más.`, action: 'Agrandar el detalle o bajar el kerf', fix: null});
      }
      cutSubs.push({...s, points: s.closed && gap > 1e-6 ? s.points : s.points, closed: !!s.closed});
    });
  }
  // Tramos de corte compartidos (dos piezas pegadas, líneas dobles): se cortarían dos veces.
  if (cutSubs.length > 1) {
    const r = mergeShared(cutSubs);
    if (r.savedMm > 0.5) {
      const merged = r.paths.filter((p) => p.merged).flatMap((p) => p.points);
      // El optimizador de cortes ya los corta una sola vez (y lo verifica). Con puentes, un puente sobre un tramo
      // compartido puede quedar cortado desde la otra figura: se avisa.
      add({piece: `${r.splits} recorrido${r.splits === 1 ? '' : 's'}`, kind: 'shared', sev: tabs ? 'warn' : 'info', reason: `${fmt(r.savedMm)} mm de corte son tramos compartidos (líneas dobles u orillas comunes). Se cortan una sola vez: el optimizador los une y lo verifica.${tabs ? ' Con puentes activos, un puente sobre un tramo compartido puede quedar cortado desde la otra figura.' : ''}`, action: tabs ? 'Revisar dónde caen los puentes' : 'Nada que hacer', fix: null, bbox: merged.length ? boxOf(merged) : null, savedMm: r.savedMm});
    }
  }
  // Piezas encimadas o fuera de la hoja.
  for (const k of overlapping) { const pc = pieces[k] || {}; add({piece: pc.name || 'Pieza', partId: pc.partId, instId: pc.instId, kind: 'overlap', sev: 'error', reason: 'Encimada con otra pieza o fuera de la hoja.', action: 'Moverla o volver a acomodar', fix: null, bbox: pc.bbox || null}); }
  // Operaciones con parámetros que no sirven.
  for (const o of ops) {
    if (!o.enabled || !o.count) continue;
    const bad = [];
    if (!(o.speed > 0)) bad.push('velocidad');
    if (!(o.passes >= 1)) bad.push('pasadas');
    if (board === 'M3' && !(o.power >= 1 && o.power <= 100)) bad.push('potencia');
    if (bad.length) add({piece: o.name, kind: 'params', sev: 'error', reason: `${o.name}: ${bad.join(', ')} sin un valor válido.`, action: 'Corregir en Capas', fix: null, opId: o.id});
  }
  // Un mismo problema en todas las copias de una pieza se reporta una vez.
  const grouped = new Map();
  for (const f of out) {
    const k = f.partId && f.elId ? `${f.kind}|${f.partId}|${f.elId}|${f.sub}` : f.id;
    if (grouped.has(k)) { const g = grouped.get(k); g.copies++; g.instIds.push(f.instId); } else grouped.set(k, {...f, copies: 1, instIds: [f.instId]});
  }
  return [...grouped.values()].map((f) => (f.copies > 1 ? {...f, piece: `${f.piece} (en ${f.copies} copias)`} : f)).sort((a, b) => SEV[a.sev] - SEV[b.sev]);
}

/** Aplica una corrección a los elementos de una pieza (coordenadas de la pieza). Devuelve elementos nuevos. */
export function applyFix(elements, {elId, sub, fix}) {
  return elements.map((e) => {
    if (e.id !== elId) return e;
    if (fix === 'remove') return {...e, subpaths: e.subpaths.filter((_, i) => i !== sub)};
    if (fix === 'close') return {...e, subpaths: e.subpaths.map((s, i) => (i === sub ? {...s, closed: true} : s))};
    return e;
  }).filter((e) => e.subpaths.length);
}
