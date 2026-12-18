/**
 * Piezas: separa un SVG importado en piezas físicas y arma el diseño en coordenadas de cama.
 *
 * Una pieza = un contorno de corte exterior + sus huecos + todo lo que se graba dentro.
 * Las islas dentro de un hueco (lo que cae al cortar) son piezas propias.
 * Si el archivo no tiene contornos de corte, todo el archivo es una pieza rectangular.
 */
import {apply, mul, boundsOf, layersOf} from './lib/svg-import.js';
import {ringArea} from './nest-core.js';

/** Mismo criterio que la web: rojo = corte. */
export function isCutColor(c) {
  if (!/^#[0-9a-f]{6}$/.test(c || '')) return false;
  const r = parseInt(c.slice(1, 3), 16), g = parseInt(c.slice(3, 5), 16), b = parseInt(c.slice(5, 7), 16);
  return r >= 150 && g <= 110 && b <= 110 && r - Math.max(g, b) >= 80;
}

export function pointInRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

const bboxOf = (pts) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[0] > x1) x1 = p[0]; if (p[1] > y1) y1 = p[1]; } return {x0, y0, x1, y1}; };
const inside = (a, b) => a.x0 >= b.x0 - 1e-6 && a.y0 >= b.y0 - 1e-6 && a.x1 <= b.x1 + 1e-6 && a.y1 <= b.y1 + 1e-6;

/** Anillos que definen el material: contornos cerrados de corte (o de trazo, si no hay corte). */
function materialRings(design, cutKeys) {
  const pick = (test) => {
    const out = [];
    design.elements.forEach((e, ei) => e.subpaths.forEach((s, si) => {
      if (s.points.length < 3 || !test(e)) return;
      const closed = s.closed || (e.fill && !e.stroke);
      if (!closed) return;
      const area = Math.abs(ringArea(s.points));
      if (area < 0.05) return;
      out.push({ei, si, points: s.points, area, box: bboxOf(s.points)});
    }));
    return out;
  };
  const isCut = (e) => (e.stroke && cutKeys.has('stroke:' + e.stroke.color)) || (e.fill && cutKeys.has('fill:' + e.fill.color));
  let rings = pick(isCut);
  if (!rings.length) rings = pick((e) => !!e.stroke);
  if (!rings.length) rings = pick((e) => !!e.fill);
  return rings;
}

/** Profundidad de anidamiento de cada anillo: 0 exterior, 1 hueco, 2 isla dentro del hueco… */
function nest(rings) {
  const order = rings.map((r, i) => i).sort((a, b) => rings[b].area - rings[a].area);
  for (const i of order) {
    const r = rings[i];
    let parent = null;
    for (const j of order) {
      if (j === i) continue;
      const q = rings[j];
      if (q.area <= r.area || !inside(r.box, q.box)) continue;
      // Un vértice puede caer justo en el borde: se usa el que mejor decide (centro de un lado).
      const probe = [(r.points[0][0] + r.points[1][0]) / 2, (r.points[0][1] + r.points[1][1]) / 2];
      if (!pointInRing(probe, q.points)) continue;
      if (!parent || q.area < parent.area) parent = q;
    }
    r.parent = parent; r.depth = parent ? parent.depth + 1 : 0;
  }
  return rings;
}

/**
 * Separa un diseño importado en piezas.
 * options.cutKeys: capas que son corte (por defecto las rojas). options.split=false → una sola pieza.
 * Devuelve [{name, elements, images, rings, area, width, height}] en coordenadas locales centradas.
 */
export function splitDesign(design, {split = true, cutKeys = null, name = design.name} = {}) {
  cutKeys ||= new Set(design.layers.filter((l) => l.kind !== 'image' && isCutColor(l.color)).map((l) => l.key));
  const rings = nest(materialRings(design, cutKeys));
  const roots = rings.filter((r) => r.depth % 2 === 0);
  if (!split || roots.length <= 1) return [makePart(design.elements, design.images, rings, name)];
  // Cada subtrazo y cada imagen va a la pieza más profunda que lo contiene.
  const owner = (p) => {
    let best = null;
    for (const r of roots) if (p[0] >= r.box.x0 && p[0] <= r.box.x1 && p[1] >= r.box.y0 && p[1] <= r.box.y1 && pointInRing(p, r.points) && (!best || r.depth > best.depth)) best = r;
    if (best) return best;
    // Fuera de todo contorno: la pieza más cercana por su caja.
    let d = Infinity;
    for (const r of roots) { const dx = Math.max(r.box.x0 - p[0], 0, p[0] - r.box.x1), dy = Math.max(r.box.y0 - p[1], 0, p[1] - r.box.y1), v = dx * dx + dy * dy; if (v < d) { d = v; best = r; } }
    return best;
  };
  const ringOf = new Map(rings.map((r) => [r.ei + ':' + r.si, r]));
  const buckets = new Map(roots.map((r) => [r, {elements: new Map(), images: [], rings: []}]));
  for (const r of rings) buckets.get(r.depth % 2 === 0 ? r : r.parent).rings.push(r);
  design.elements.forEach((e, ei) => e.subpaths.forEach((s, si) => {
    const ring = ringOf.get(ei + ':' + si);
    const root = ring ? (ring.depth % 2 === 0 ? ring : ring.parent) : owner(s.points[Math.floor(s.points.length / 2)] || s.points[0]);
    const bucket = buckets.get(root);
    if (!bucket.elements.has(ei)) bucket.elements.set(ei, {...e, id: e.id + '-' + roots.indexOf(root), subpaths: []});
    bucket.elements.get(ei).subpaths.push(s);
  }));
  for (const im of design.images) {
    const c = im.corners.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]);
    buckets.get(owner(c)).images.push(im);
  }
  return roots.map((r, k) => { const b = buckets.get(r); return makePart([...b.elements.values()], b.images, b.rings, `${name} · ${k + 1}`); })
    .sort((a, b) => b.area - a.area);
}

/** Pieza en coordenadas locales: el centro de su caja queda en (0,0). */
export function makePart(elements, images, rings, name) {
  const all = boundsOf(elements, images);
  const cx = all.x + all.width / 2, cy = all.y + all.height / 2, T = [1, 0, 0, 1, -cx, -cy];
  const shift = (p) => [p[0] - cx, p[1] - cy];
  let material = rings.map((r) => r.points.map(shift));
  if (!material.length) material = [[[-all.width / 2, -all.height / 2], [all.width / 2, -all.height / 2], [all.width / 2, all.height / 2], [-all.width / 2, all.height / 2]]];
  // Área de material (par-impar): exteriores suman, huecos restan.
  const area = rings.length ? rings.reduce((s, r) => s + (r.depth % 2 === 0 ? 1 : -1) * r.area, 0) : all.width * all.height;
  return {
    name,
    elements: elements.map((e) => ({...e, subpaths: e.subpaths.map((s) => ({...s, points: s.points.map(shift)}))})),
    images: images.map((im) => ({...im, matrix: mul(T, im.matrix), corners: im.corners.map(shift)})),
    rings: material, area: Math.max(area, 0.01), width: all.width, height: all.height, center: [cx, cy],
  };
}

/** Matriz pieza → hoja/cama: gira alrededor del centro y lo lleva a (x, y). */
export function instanceMatrix(inst, offset = [0, 0]) {
  const r = (inst.rot || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return [c, s, -s, c, inst.x + offset[0], inst.y + offset[1]];
}

/** Caja real (no la del rectángulo girado) de una instancia. */
export function instanceBounds(part, inst) {
  const m = instanceMatrix(inst);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (p) => { const q = apply(m, p); if (q[0] < x0) x0 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[0] > x1) x1 = q[0]; if (q[1] > y1) y1 = q[1]; };
  for (const e of part.elements) for (const s of e.subpaths) s.points.forEach(add);
  for (const im of part.images) im.corners.forEach(add);
  for (const r of part.rings) r.forEach(add);
  return {x: x0, y: y0, width: x1 - x0, height: y1 - y0};
}

/**
 * Diseño de una cama: todas las instancias de esa hoja en coordenadas de la máquina.
 * Listo para analyzePlan con placement {x: bbox.x, y: bbox.y, scale: 1, rotation: 0} (identidad).
 */
export function bedDesign(parts, instances, {offset = [0, 0], name = 'Trabajo', scaleY = 1, post = null, mirrorH = 0} = {}) {
  const elements = [], images = [];
  let z = 0;
  // Rotativo: el eje Y mueve el rodillo; la altura se escala desde el borde superior de la hoja.
  // mirrorH (alto de la hoja): rotativo que gira al revés; el diseño se refleja dentro de la hoja antes de escalar.
  // post: transformación final (corte a registro: giro + desplazamiento medidos en la máquina).
  let S = mirrorH > 0 ? [1, 0, 0, -scaleY, 0, offset[1] + scaleY * (offset[1] + mirrorH)] : scaleY !== 1 ? [1, 0, 0, scaleY, 0, offset[1] * (1 - scaleY)] : null;
  if (post) S = S ? mul(post, S) : post;
  instances.forEach((inst, k) => {
    const part = parts.get(inst.part);
    if (!part) return;
    const m = S ? mul(S, instanceMatrix(inst, offset)) : instanceMatrix(inst, offset);
    for (const e of part.elements) elements.push({...e, id: `i${k}-${e.id}`, z: ++z, subpaths: e.subpaths.map((s) => ({...s, points: s.points.map((p) => apply(m, p))}))});
    for (const im of part.images) images.push({...im, id: `i${k}-${im.id}`, z: ++z, matrix: mul(m, im.matrix), corners: im.corners.map((p) => apply(m, p))});
  });
  const bbox = boundsOf(elements, images);
  return {name, widthMm: bbox.width, heightMm: bbox.height, unitsDeclared: true, unitOverride: 'auto', viewBox: null, elements, images, texts: [], issues: [], bbox, layers: layersOf(elements, images), objectCount: elements.length + images.length};
}

export const identityPlacement = (design) => ({x: design.bbox.x, y: design.bbox.y, scale: 1, rotation: 0});
