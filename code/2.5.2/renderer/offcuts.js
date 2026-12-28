// Retazos (sobrantes): inventario, reservas y consumo; detección asistida del contorno con la cámara.
// La cámara solo SUGIERE el contorno y el material (con incertidumbre). Los parámetros del láser nunca se eligen
// por una imagen: siempre salen del material que el usuario confirma en la biblioteca.

export const STATUS = {disponible: 'Disponible', reservado: 'Reservado', usado: 'Usado'};
const KEY = 'lznest-offcuts-v1';
const r2 = (v) => Math.round(v * 100) / 100;

export function ringArea(r) { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(a / 2); }
export function ringBox(r) { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of r) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; } return {x: x0, y: y0, width: x1 - x0, height: y1 - y0}; }
/** Lleva el contorno (y las zonas inútiles) a que su esquina superior izquierda quede en (0,0). */
export function normalize(outline, unusable = []) {
  const b = ringBox(outline), f = (r) => r.map(([x, y]) => [r2(x - b.x), r2(y - b.y)]);
  return {outline: f(outline), unusable: unusable.map(f), width: r2(b.width), height: r2(b.height)};
}
export const rectOutline = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];

/* ------------------------------------------------------------ inventario */
export function createOffcutStore(storage = globalThis.localStorage) {
  let list = [];
  try { list = JSON.parse(storage?.getItem(KEY) || '[]'); } catch { list = []; }
  const save = () => { try { storage?.setItem(KEY, JSON.stringify(list)); } catch {} };
  let seq = 0;
  return {
    get list() { return list; },
    get(id) { return list.find((o) => o.id === id) || null; },
    add({material = '', materialName = '', thickness = 0, outline, unusable = [], photo = '', location = '', note = ''}) {
      if (!outline || outline.length < 3) throw Error('El retazo necesita un contorno de al menos 3 puntos.');
      const n = normalize(outline, unusable);
      const o = {id: `rz-${Date.now().toString(36)}-${(++seq).toString(36)}`, material, materialName, thickness: Number(thickness) || 0, ...n, area: r2(ringArea(n.outline) - n.unusable.reduce((s, r) => s + ringArea(r), 0)), photo, location, note, date: Date.now(), status: 'disponible', reservedFor: null, consumedBy: null, consumedAt: null};
      list.unshift(o); save(); return o;
    },
    update(id, patch) { const o = this.get(id); if (!o) return null; Object.assign(o, patch); if (patch.outline || patch.unusable) Object.assign(o, normalize(o.outline, o.unusable)); save(); return o; },
    remove(id) { list = list.filter((o) => o.id !== id); save(); },
    /** Reservar para un pedido (no cambia el inventario físico). */
    reserve(id, order) { const o = this.get(id); if (!o || o.status === 'usado') return false; o.status = 'reservado'; o.reservedFor = order ?? null; save(); return true; },
    release(id) { const o = this.get(id); if (!o || o.status !== 'reservado') return false; o.status = 'disponible'; o.reservedFor = null; save(); return true; },
    /**
     * Consumo confirmado por el usuario después del corte. Solo cuenta una vez: si ya se descontó (por ese trabajo o
     * por otro), devuelve false y no cambia nada.
     */
    consume(id, jobId) { const o = this.get(id); if (!o || o.status === 'usado') return false; o.status = 'usado'; o.consumedBy = jobId || 'manual'; o.consumedAt = Date.now(); save(); return true; },
    available(material = null) { return list.filter((o) => o.status !== 'usado' && (!material || o.material === material)); },
  };
}

/* ------------------------------------------------------------ detección asistida con la cámara */
/** Umbral de Otsu sobre valores 0–255. Devuelve {t, separation (0–1)}. */
export function otsu(gray) {
  const hist = new Float64Array(256); for (const v of gray) hist[v]++;
  const n = gray.length; let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wB = 0, sB = 0, best = 0, t = 127;
  for (let i = 0; i < 256; i++) { wB += hist[i]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += i * hist[i]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2; if (v > best) { best = v; t = i; } }
  let mean = sum / n, varT = 0; for (let i = 0; i < 256; i++) varT += hist[i] * (i - mean) ** 2;
  return {t, separation: varT ? best / n / (varT / n) : 0};
}
/** Componente conectado más grande de la máscara. Devuelve {mask, size, touchesBorder}. */
function largest(mask, w, h) {
  const lab = new Int32Array(w * h), q = new Int32Array(w * h); let bestL = 0, bestN = 0, bestB = 0, L = 0;
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || lab[s]) continue;
    L++; let head = 0, tail = 0, n = 0, border = 0; q[tail++] = s; lab[s] = L;
    while (head < tail) { const p = q[head++]; n++; const x = p % w, y = (p / w) | 0; if (!x || !y || x === w - 1 || y === h - 1) border++;
      for (const d of [-1, 1, -w, w]) { const nb = p + d; if (nb < 0 || nb >= w * h || (d === -1 && x === 0) || (d === 1 && x === w - 1)) continue; if (mask[nb] && !lab[nb]) { lab[nb] = L; q[tail++] = nb; } } }
    if (n > bestN) { bestN = n; bestL = L; bestB = border; }
  }
  const out = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) out[i] = lab[i] === bestL ? 1 : 0;
  return {mask: out, size: bestN, border: bestB};
}
/** Contorno exterior (seguimiento de Moore) de una máscara con un solo componente. Puntos en píxeles (esquinas). */
function trace(mask, w, h) {
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x];
  let sx = -1, sy = -1; for (let i = 0; i < w * h && sx < 0; i++) if (mask[i]) { sx = i % w; sy = (i / w) | 0; }
  if (sx < 0) return [];
  // Recorre el borde por las esquinas de las celdas (marching squares) para un contorno cerrado sin huecos.
  const pts = []; let x = sx, y = sy, dir = 0; const D = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  for (let guard = 0; guard < 4 * w * h + 8; guard++) {
    pts.push([x, y]);
    // Celdas alrededor del vértice (x, y): arriba-izq, arriba-der, abajo-izq, abajo-der.
    const tl = at(x - 1, y - 1), tr = at(x, y - 1), bl = at(x - 1, y), br = at(x, y);
    const code = (tl ? 8 : 0) | (tr ? 4 : 0) | (br ? 2 : 0) | (bl ? 1 : 0);
    const NEXT = {1: 2, 2: 1, 3: 2, 4: 0, 5: dir === 1 ? 2 : 0, 6: 1, 7: 2, 8: 3, 9: 3, 10: dir === 0 ? 1 : 3, 11: 3, 12: 0, 13: 0, 14: 1};
    dir = NEXT[code] ?? dir;
    x += D[dir][0]; y += D[dir][1];
    if (x === sx && y === sy) break;
  }
  return pts;
}
/** Douglas-Peucker. */
export function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) { const [a, b] = st.pop(); let md = 0, mi = -1; const [ax, ay] = pts[a], [bx, by] = pts[b], L = Math.hypot(bx - ax, by - ay) || 1e-9;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L; if (d > md) { md = d; mi = i; } }
    if (md > tol && mi > 0) { keep[mi] = 1; st.push([a, mi], [mi, b]); } }
  return pts.filter((_, i) => keep[i]);
}
/**
 * Detecta el contorno del material en una imagen YA RECTIFICADA a la cama (gray[w·h], step mm por píxel).
 * Elige como material la clase cuyo componente más grande toca menos la orilla de la imagen.
 * Devuelve {outline (mm), area, confidence 0–1, note} o null si no hay contraste suficiente.
 */
export function detectOutline(gray, w, h, {step = 1, tol = 1.5, minArea = 400} = {}) {
  const {t, separation} = otsu(gray);
  const lo = new Uint8Array(w * h), hi = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) { if (gray[i] > t) hi[i] = 1; else lo[i] = 1; }
  const A = largest(hi, w, h), B = largest(lo, w, h);
  const pick = (A.border / Math.max(1, A.size)) <= (B.border / Math.max(1, B.size)) ? A : B;
  if (pick.size * step * step < minArea) return null;
  const pts = simplify(trace(pick.mask, w, h), tol / step).map(([x, y]) => [r2(x * step), r2(y * step)]);
  if (pts.length < 3) return null;
  const area = ringArea(pts), borderShare = pick.border / Math.max(1, pick.size);
  const confidence = Math.max(0, Math.min(1, separation * 1.1 - borderShare * 4));
  return {outline: pts, area, confidence, note: confidence > 0.75 ? 'Contraste bueno.' : confidence > 0.45 ? 'Contraste regular: revisa las orillas.' : 'Contraste bajo: ajusta el contorno a mano.'};
}

/**
 * Sugiere materiales por color (promedio RGB del retazo). Solo una sugerencia con incertidumbre: nunca elige
 * velocidades ni potencias. materials: [{id, name, color:'#rrggbb'}].
 */
export function suggestMaterial(rgb, materials) {
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const scored = materials.filter((m) => /^#[0-9a-f]{6}$/i.test(m.color || '')).map((m) => { const c = hex(m.color); return {id: m.id, name: m.name, d: Math.hypot(c[0] - rgb[0], c[1] - rgb[1], c[2] - rgb[2])}; }).sort((a, b) => a.d - b.d);
  if (!scored.length) return {options: [], uncertainty: 'alta'};
  const gap = scored[1] ? scored[1].d - scored[0].d : 99;
  const uncertainty = scored[0].d < 40 && gap > 25 ? 'media' : 'alta';
  return {options: scored.slice(0, 3).map(({id, name}) => ({id, name})), uncertainty};
}
