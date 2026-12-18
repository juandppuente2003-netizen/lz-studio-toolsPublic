/**
 * Motor de acomodo (nesting) por forma real.
 *
 * Cada pieza se rasteriza de forma conservadora (toda celda que toca la pieza queda ocupada)
 * con su material real: contorno exterior menos sus huecos (par-impar). Así otras piezas
 * pueden entrar en los huecos. La separación se garantiza dilatando cada máscara.
 * La colocación es «arriba-izquierda» (origen de la K40) con saltos por longitud libre de fila,
 * y un algoritmo genético mejora el orden y los giros durante el tiempo indicado.
 *
 * Sin DOM: se usa en Web Workers y en las pruebas de Node.
 */

/** Ángulos permitidos según el paso de giro (0 = sin giro). */
export function anglesFor(step) {
  step = Number(step) || 0;
  if (step <= 0) return [0];
  if (step >= 180) return [0, 180];
  const out = [];
  for (let a = 0; a < 360 - 1e-9; a += step) out.push(Math.round(a * 1e6) / 1e6);
  return out;
}

export function rotatePoint(p, deg) {
  const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return [c * p[0] - s * p[1], s * p[0] + c * p[1]];
}

/** Área con signo (par-impar no importa: se usa el valor absoluto por anillo). */
export function ringArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return a / 2;
}

/**
 * Máscara conservadora de una pieza girada.
 * rings: anillos cerrados en coordenadas locales (mm). pad: celdas de dilatación (separación).
 * Devuelve {w, h, ox, oy, spans:[[fila, inicio, largo]...], cells}.
 * La celda (i, j) de la máscara cubre x ∈ [ox + i·cell, ox + (i+1)·cell).
 */
export function rasterize(rings, deg, cell, pad, radius = pad + 0.5) {
  const R = rings.map((ring) => ring.map((p) => rotatePoint(p, deg)));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ring of R) for (const p of ring) { if (p[0] < x0) x0 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[0] > x1) x1 = p[0]; if (p[1] > y1) y1 = p[1]; }
  // La máscara se alinea al mínimo real de la pieza: un borde no cae justo en el límite de dos celdas.
  const cw = Math.max(1, Math.ceil((x1 - x0) / cell - 1e-9)), ch = Math.max(1, Math.ceil((y1 - y0) / cell - 1e-9));
  const ox = x0 - pad * cell, oy = y0 - pad * cell, w = cw + 2 * pad, h = ch + 2 * pad;
  const grid = new Uint8Array(w * h);
  const clampI = (i) => i < pad ? pad : i >= pad + cw ? pad + cw - 1 : i, clampJ = (j) => j < pad ? pad : j >= pad + ch ? pad + ch - 1 : j;
  const mark = (i, j) => { grid[clampJ(j) * w + clampI(i)] = 1; };
  const cx = (x) => Math.floor((x - ox) / cell);
  // 1 · Relleno par-impar con tres líneas de muestreo por fila (arriba, centro, abajo).
  const edges = [];
  for (const ring of R) for (let k = 0, m = ring.length - 1; k < ring.length; m = k++) edges.push([ring[m][0], ring[m][1], ring[k][0], ring[k][1]]);
  const xs = [];
  for (let j = pad; j < pad + ch; j++) {
    for (const t of [0.002, 0.5, 0.998]) {
      const y = oy + (j + t) * cell;
      xs.length = 0;
      for (const [ax, ay, bx, by] of edges) {
        if ((ay > y) !== (by > y)) xs.push(ax + (y - ay) * (bx - ax) / (by - ay));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = cx(xs[k]), b = cx(xs[k + 1]);
        for (let i = a; i <= b; i++) mark(i, j);
      }
    }
  }
  // 2 · Bordes: toda celda que cruza un lado (piezas delgadas entre líneas de muestreo).
  for (const [ax, ay, bx, by] of edges) {
    const len = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(len / (cell / 4)));
    for (let k = 0; k <= n; k++) { const t = k / n; mark(cx(ax + (bx - ax) * t), Math.floor((ay + (by - ay) * t - oy) / cell)); }
  }
  // 3 · Dilatación circular (separación entre piezas).
  let out = grid;
  if (pad > 0) {
    out = new Uint8Array(w * h);
    const disc = [];
    for (let dj = -pad; dj <= pad; dj++) for (let di = -pad; di <= pad; di++) if (di * di + dj * dj <= radius * radius + 1e-9) disc.push([di, dj]);
    const at = (i, j) => i >= 0 && j >= 0 && i < w && j < h && grid[j * w + i];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      if (!grid[j * w + i]) continue;
      out[j * w + i] = 1;
      // Basta expandir las celdas con un vecino vacío (8 direcciones): la celda más cercana
      // a cualquier punto exterior siempre es una de ellas, así que el resultado es exacto.
      let edge = false;
      for (let dj = -1; dj <= 1 && !edge; dj++) for (let di = -1; di <= 1; di++) if ((di || dj) && !at(i + di, j + dj)) { edge = true; break; }
      if (!edge) continue;
      for (const [di, dj] of disc) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < w && b < h) out[b * w + a] = 1; }
    }
  }
  const spans = [];
  let cells = 0;
  for (let j = 0; j < h; j++) {
    let i = 0;
    while (i < w) {
      if (!out[j * w + i]) { i++; continue; }
      const s = i; while (i < w && out[j * w + i]) i++;
      spans.push([j, s, i - s]); cells += i - s;
    }
  }
  // Los tramos largos primero: fallan antes y permiten saltos mayores.
  spans.sort((a, b) => b[2] - a[2]);
  const flat = new Int32Array(spans.length * 3);
  spans.forEach((s, k) => { flat[k * 3] = s[0]; flat[k * 3 + 1] = s[1]; flat[k * 3 + 2] = s[2]; });
  return {w, h, ox, oy, spans: flat, cells, deg};
}

/** Hoja: rejilla de ocupación con longitud libre hacia la derecha por celda. */
export class Sheet {
  constructor(W, H, block = 0) {
    this.W = W; this.H = H;
    this.occ = new Uint8Array(W * H);
    this.run = new Int32Array(W * H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (i < block || j < block || i >= W - block || j >= H - block) this.occ[j * W + i] = 1;
    this.rowMax = new Int32Array(H);
    for (let j = 0; j < H; j++) this.refreshRow(j);
    this.maxRow = 0; this.maxCol = 0; this.count = 0; this.cells = 0; this.hint = new Map();
  }
  /** Copia vacía rápida (la hoja en blanco se calcula una sola vez). */
  clone() {
    const s = Object.create(Sheet.prototype);
    Object.assign(s, this, {occ: this.occ.slice(), run: this.run.slice(), rowMax: this.rowMax.slice(), hint: new Map()});
    return s;
  }
  refreshRow(j) {
    const W = this.W, o = this.occ, r = this.run, base = j * W;
    let n = 0, max = 0;
    for (let i = W - 1; i >= 0; i--) { n = o[base + i] ? 0 : n + 1; r[base + i] = n; if (n > max) max = n; }
    this.rowMax[j] = max;
  }
  /** Primera posición libre (fila mínima, luego columna mínima). */
  find(mask) {
    const {W, H, run, rowMax} = this, {w, h, spans} = mask, n = spans.length;
    if (w > W || h > H || !n) return null;
    // La hoja solo se llena: la fila donde esta máscara cupo antes es un límite inferior.
    const r0 = spans[0], L0 = spans[2];
    for (let gy = this.hint.get(mask) || 0; gy <= H - h; gy++) {
      if (rowMax[gy + r0] < L0) continue;
      let gx = 0;
      while (gx <= W - w) {
        let ok = true;
        for (let k = 0; k < n; k += 3) {
          const L = run[(gy + spans[k]) * W + gx + spans[k + 1]];
          if (L < spans[k + 2]) { gx += L + 1; ok = false; break; }
        }
        if (ok) { this.hint.set(mask, gy); return [gx, gy]; }
      }
    }
    this.hint.set(mask, H);
    return null;
  }
  place(mask, gx, gy) {
    const {W, occ} = this, {spans} = mask;
    const rows = new Set();
    for (let k = 0; k < spans.length; k += 3) {
      const j = gy + spans[k], a = j * W + gx + spans[k + 1];
      occ.fill(1, a, a + spans[k + 2]); rows.add(j);
    }
    for (const j of rows) this.refreshRow(j);
    this.maxRow = Math.max(this.maxRow, gy + mask.h); this.maxCol = Math.max(this.maxCol, gx + mask.w);
    this.count++; this.cells += mask.cells;
  }
}

/** Generador pseudoaleatorio reproducible. */
export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/**
 * Prepara el problema.
 * input: {sheet:{width,height}, spacing, margin, cell, rotationStep, maxSheets,
 *         items:[{key, rings, area, rotate:boolean, copies}]}
 */
export function setup(input) {
  const cell = Math.max(0.1, Number(input.cell) || 0.5);
  const spacing = Math.max(0, Number(input.spacing) || 0), margin = Math.max(0, Number(input.margin) || 0);
  const {pad, radius} = dilation(spacing / cell);
  // La máscara ocupa floor(radio) celdas alrededor del material en horizontal y vertical.
  const block = Math.max(0, Math.ceil(margin / cell - 1e-9) - Math.floor(radius + 1e-9));
  const W = Math.floor(input.sheet.width / cell), H = Math.floor(input.sheet.height / cell);
  const angles = anglesFor(input.rotationStep);
  const shapes = input.items.map((it) => ({key: it.key, rings: it.rings, area: Math.abs(it.area) || 1, angles: it.rotate === false ? [0] : angles, masks: new Map()}));
  const instances = [];
  input.items.forEach((it, s) => { for (let c = 0; c < Math.max(0, it.copies | 0); c++) instances.push({shape: s, copy: c}); });
  // sheetSpecs[k] (opcional): hoja k con contorno irregular (retazo) y/u obstáculos (piezas bloqueadas, zonas inútiles),
  // en mm de la hoja. Sin sheetSpecs el acomodo es idéntico al de siempre.
  const specs = Array.isArray(input.sheetSpecs) ? input.sheetSpecs : [];
  return {cell, pad, radius, block, W, H, shapes, instances, maxSheets: Math.max(1, input.maxSheets | 0 || 99), sheetArea: input.sheet.width * input.sheet.height, spacing, margin, specs, blanks: new Map()};
}

const pip = ([x, y], r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
const segDist = ([px, py], [ax, ay], [bx, by]) => { const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy; const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0; return Math.hypot(px - ax - t * dx, py - ay - t * dy); };
/** Marca una máscara como ocupada (sin salirse de la hoja). */
function blockMask(sheet, m, gx, gy) {
  const {W, H, occ} = sheet, rows = new Set();
  for (let k = 0; k < m.spans.length; k += 3) {
    const j = gy + m.spans[k]; if (j < 0 || j >= H) continue;
    const a = Math.max(0, gx + m.spans[k + 1]), b = Math.min(W, gx + m.spans[k + 1] + m.spans[k + 2]);
    if (b > a) { occ.fill(1, j * W + a, j * W + b); rows.add(j); }
  }
  for (const j of rows) sheet.refreshRow(j);
}
/** Hoja en blanco de la posición k: margen, contorno del retazo y obstáculos ya marcados. Se calcula una vez. */
export function blankFor(P, k) {
  const key = P.specs[k] ? k : -1;
  if (P.blanks.has(key)) return P.blanks.get(key);
  const sh = new Sheet(P.W, P.H, P.block), spec = P.specs[k];
  if (spec?.outline?.length > 2) {
    // Fuera del contorno, o más cerca de su orilla que el margen, no se puede poner pieza (conservador: + ¾ de celda).
    const ring = spec.outline, edge = Math.max(0, P.margin - Math.floor(P.radius + 1e-9) * P.cell) + 0.75 * P.cell;
    for (let j = 0; j < P.H; j++) for (let i = 0; i < P.W; i++) {
      const c = [(i + 0.5) * P.cell, (j + 0.5) * P.cell];
      let bad = !pip(c, ring);
      if (!bad) for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) if (segDist(c, ring[b], ring[a]) < edge) { bad = true; break; }
      if (bad) sh.occ[j * P.W + i] = 1;
    }
    for (let j = 0; j < P.H; j++) sh.refreshRow(j);
  }
  for (const rings of spec?.obstacles || []) {
    if (!rings?.length) continue;
    const m = rasterize(rings, 0, P.cell, P.pad, P.radius), gx = Math.floor(m.ox / P.cell), gy = Math.floor(m.oy / P.cell);
    // La rejilla de la hoja no coincide con la de la máscara: se marca también corrida una celda (conservador).
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) blockMask(sh, m, gx + dx, gy + dy);
  }
  P.blanks.set(key, sh);
  return sh;
}

/**
 * Radio de dilatación (en celdas) que garantiza la separación s (en celdas) entre dos piezas
 * cualesquiera, contando que el material real puede estar en cualquier punto de su celda.
 * Dos máscaras dilatadas no se tocan ⇔ el desfase entre celdas no está en D⊕D; se busca el
 * radio mínimo tal que todo desfase con hueco real < s quede bloqueado.
 */
export function dilation(s) {
  if (!(s > 0)) return {pad: 0, radius: 0};
  const gap = (dx, dy) => Math.hypot(Math.max(dx - 1, 0), Math.max(dy - 1, 0));
  const R = Math.ceil(s) + 2;
  const blocked = (dx, dy, rho) => {
    const r2 = rho * rho + 1e-9, mx = dx / 2, my = dy / 2, span = Math.ceil(rho);
    for (let cx = Math.floor(mx - span); cx <= Math.ceil(mx + span); cx++) for (let cy = Math.floor(my - span); cy <= Math.ceil(my + span); cy++)
      if (cx * cx + cy * cy <= r2 && (dx - cx) ** 2 + (dy - cy) ** 2 <= r2) return true;
    return false;
  };
  for (let n = Math.max(0, Math.floor((s / 2) ** 2)); ; n++) {
    const rho = Math.sqrt(n);
    if (rho < s / 2 - 1e-9) continue;
    let ok = true;
    for (let dx = 0; dx <= R && ok; dx++) for (let dy = 0; dy <= R; dy++) if (gap(dx, dy) < s - 1e-9 && !blocked(dx, dy, rho)) { ok = false; break; }
    if (ok) return {pad: Math.ceil(rho - 1e-9), radius: rho};
  }
}

function maskOf(P, shape, deg) {
  let m = shape.masks.get(deg);
  if (!m) { m = rasterize(shape.rings, deg, P.cell, P.pad, P.radius); shape.masks.set(deg, m); }
  return m;
}

/**
 * Coloca las instancias en el orden dado. rot[k] = ángulo de la instancia order[k];
 * con tryAll se prueban todos los ángulos (o una muestra) y se guarda el mejor en rot.
 */
export function evaluate(P, order, rot, {tryAll = false, square = false} = {}) {
  const sheets = [], placements = [];
  let unplaced = 0;
  for (let k = 0; k < order.length; k++) {
    const inst = P.instances[order[k]], shape = P.shapes[inst.shape];
    const candidates = tryAll ? sampleAngles(square ? squareAngles(shape.angles) : shape.angles) : [rot[k]];
    let best = null;
    const tryOn = (si) => {
      for (const deg of candidates) {
        const m = maskOf(P, shape, deg), at = sheets[si].find(m);
        if (!at) continue;
        const score = (at[1] + m.h) * (P.W + 1) * 2 + at[0] + m.w;
        if (!best || score < best.score) best = {score, sheet: si, deg, m, at};
      }
    };
    for (let si = 0; si < sheets.length && !best; si++) tryOn(si);
    // Hoja nueva solo si no cupo en ninguna existente.
    if (!best && sheets.length < P.maxSheets) {
      sheets.push(blankFor(P, sheets.length).clone());
      tryOn(sheets.length - 1);
      if (!best) sheets.pop();
    }
    if (!best) { unplaced++; continue; }
    sheets[best.sheet].place(best.m, best.at[0], best.at[1]);
    rot[k] = best.deg;
    placements.push({index: order[k], key: shape.key, copy: inst.copy, sheet: best.sheet, deg: best.deg,
      x: best.at[0] * P.cell - best.m.ox, y: best.at[1] * P.cell - best.m.oy});
  }
  const last = sheets.at(-1);
  const fitness = unplaced * 1e15 + Math.max(0, sheets.length - 1) * 1e10 + (last ? last.maxRow * (P.W + 1) + last.maxCol : 0);
  const partArea = placements.reduce((s, p) => s + P.shapes[P.instances[p.index].shape].area, 0);
  const usedArea = sheets.length ? (sheets.length - 1) * P.sheetArea + (last.maxRow * P.cell) * (P.W * P.cell) : 0;
  return {fitness, placements, unplaced, sheets: sheets.length, usage: usedArea ? partArea / usedArea : 0, partArea,
    used: last ? {height: Math.min(P.H, last.maxRow) * P.cell, width: Math.min(P.W, last.maxCol) * P.cell} : null};
}

function squareAngles(angles) { const a = angles.filter((x) => x % 90 === 0); return a.length ? a : angles; }
function sampleAngles(angles) {
  if (angles.length <= 8) return angles;
  const set = new Set(angles.filter((a) => a % 90 === 0));
  const stride = Math.ceil(angles.length / 8);
  for (let i = 0; i < angles.length; i += stride) set.add(angles[i]);
  return [...set];
}

/**
 * Bucle de mejora (algoritmo genético con elitismo). Llama a onBest con cada mejora.
 * shouldStop() se consulta entre evaluaciones.
 */
export function optimize(P, {seed = 1, timeLimitMs = 30000, earlyStopMs = 0, onBest = () => {}, onTick = () => {}, shouldStop = () => false, greedy = true} = {}) {
  const rand = rng(seed), n = P.instances.length, start = Date.now();
  if (!n) return null;
  // Orden inicial: área mayor primero (las piezas chicas rellenan huecos al final).
  const base = [...Array(n).keys()].sort((a, b) => P.shapes[P.instances[b].shape].area - P.shapes[P.instances[a].shape].area || a - b);
  const pick = (angles) => angles[Math.floor(rand() * angles.length)];
  const first = {order: base.slice(), rot: base.map((i) => P.shapes[P.instances[i].shape].angles[0])};
  if (!greedy) for (let k = 0; k < n; k++) if (rand() < 0.3) first.rot[k] = pick(P.shapes[P.instances[first.order[k]].shape].angles);
  first.result = evaluate(P, first.order, first.rot, {tryAll: greedy});
  let best = first, evaluations = 1, lastGain = Date.now();
  let population = [first];
  // Con giros finos, el acomodo local puede preferir ángulos raros: también se prueba solo con 90°.
  if (greedy && P.shapes.some((sh) => sh.angles.some((a) => a % 90 !== 0))) {
    const alt = {order: base.slice(), rot: base.map((i) => P.shapes[P.instances[i].shape].angles[0])};
    alt.result = evaluate(P, alt.order, alt.rot, {tryAll: true, square: true});
    evaluations++; population.push(alt);
    if (alt.result.fitness < best.result.fitness) best = alt;
  }
  onBest(best.result, evaluations);
  const angleOf = (ind, k) => P.shapes[P.instances[ind.order[k]].shape].angles;
  const SIZE = 10;
  const mutate = (ind) => {
    const order = ind.order.slice(), rot = ind.rot.slice();
    const swaps = 1 + Math.floor(rand() * 2);
    for (let s = 0; s < swaps; s++) {
      if (n < 2) break;
      const a = Math.floor(rand() * n), b = rand() < 0.6 ? Math.min(n - 1, a + 1) : Math.floor(rand() * n);
      [order[a], order[b]] = [order[b], order[a]]; [rot[a], rot[b]] = [rot[b], rot[a]];
    }
    const rate = Math.max(1 / n, 0.1);
    for (let k = 0; k < n; k++) if (rand() < rate) rot[k] = pick(angleOf({order}, k));
    return {order, rot};
  };
  const cross = (a, b) => {
    // Cruce por orden (OX) conservando el ángulo de cada instancia.
    const cut = 1 + Math.floor(rand() * Math.max(1, n - 1));
    const order = a.order.slice(0, cut), rot = a.rot.slice(0, cut), seen = new Set(order);
    b.order.forEach((v, k) => { if (!seen.has(v)) { order.push(v); rot.push(b.rot[k]); } });
    return {order, rot};
  };
  while (!shouldStop() && Date.now() - start < timeLimitMs && n > 1) {
    if (earlyStopMs && Date.now() - lastGain > earlyStopMs) break;
    let child;
    if (population.length < 2 || rand() < 0.5) child = mutate(population[Math.floor(rand() * Math.min(3, population.length))]);
    else { const a = population[Math.floor(rand() * population.length)], b = population[Math.floor(rand() * population.length)]; child = rand() < 0.5 ? mutate(cross(a, b)) : cross(a, b); }
    child.result = evaluate(P, child.order, child.rot);
    evaluations++;
    population.push(child);
    population.sort((a, b) => a.result.fitness - b.result.fitness);
    if (population.length > SIZE) population.length = SIZE;
    if (child.result.fitness < best.result.fitness - 1e-9) { best = child; lastGain = Date.now(); onBest(best.result, evaluations); }
    if (evaluations % 5 === 0) onTick(evaluations);
  }
  return {best: best.result, evaluations};
}
