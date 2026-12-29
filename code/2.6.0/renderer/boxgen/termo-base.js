/**
 * Base atornillable para grabar termos acostados en una láser de fibra (galvo), hecha con láminas cortadas.
 * Todo en milímetros: x = largo del termo (fondo a la izquierda, boca a la derecha), y = ancho, z = altura.
 *
 * Cómo sujeta el termo
 *  - Apoya SOLO en dos costillas (una cerca del fondo, otra cerca de la boca) y en cada una en dos zonas, a los lados:
 *    4 apoyos. Por eso no se balancea aunque el termo no sea un cono perfecto (los Yeti no lo son). Las de en medio no lo tocan.
 *  - La parte de arriba queda a nivel en la zona de grabado. El termo queda inclinado hacia la boca y se recarga en el tope.
 * Cómo se arma
 *  - Todo entra desde arriba, en el mismo sentido: largueros en la placa y luego costillas a media madera. Ninguna pieza
 *    necesita entrar en dos direcciones.
 */
export const TERMOS = {
  yeti20: {name: 'Tipo Yeti 20 oz', mouth: 88.9, mid: 83, base: 69.9, length: 168},
  yeti30: {name: 'Tipo Yeti 30 oz', mouth: 101.6, mid: 86, base: 69.9, length: 198},
  skinny: {name: 'Skinny 20 oz (recto)', mouth: 75, mid: 75, base: 75, length: 210},
};
/** Dos tamaños: 'compact' (dos costillas y dos largueros, con o sin placa al centro) y 'full' (placa completa con ocho costillas). */
export const BASE_DEFAULTS = {style: 'full', mark: '', t: 3, fit: 0.2, pad: 1, top: 128, numbers: true, mount: 'slots', screw: 6, pitchX: 25, pitchY: 25, dx: 150, dy: 150};
const D = Math.PI / 180, clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ------------------------------------------------------------ termo */
/** Termo acostado: devuelve su superficie y sus cortes en cualquier plano x. */
export function layCup({mouth, mid, base, length: L}, top, shift = 0) {
  const R0 = base / 2, Rm = mid / 2, R1 = mouth / 2, h = L / 2, r = (s) => (s < h ? R0 + (Rm - R0) * s / h : Rm + (R1 - Rm) * (s - h) / h);
  // Inclinación que deja a nivel el lomo en la zona que se graba (del 30 al 80 % del largo).
  const a = Math.atan((r(0.8 * L) - r(0.3 * L)) / (0.5 * L)), c = Math.cos(a), q = Math.sin(a), up = (s) => -s * q + r(s) * c;
  let hi = -1e9, lo = 1e9; for (let i = 0; i <= 40; i++) { const z = up(L * (0.3 + 0.5 * i / 40)); hi = Math.max(hi, z); lo = Math.min(lo, z); }
  let all = hi; for (let i = 0; i <= 60; i++) all = Math.max(all, up(L * i / 60));
  const z0 = top - all, x0 = shift - L * c / 2; // centrado en la placa
  /** Punto de la superficie: s desde el fondo, th desde arriba. */
  const point = (s, th) => { const k = r(s), v = k * Math.cos(th); return [x0 + s * c + v * q, k * Math.sin(th), z0 - s * q + v * c]; };
  /** Corte vertical en x: el punto a un ángulo th (0 = arriba, π = abajo). */
  const cut = (x, th) => { let A = -20, B = L + 20; for (let i = 0; i < 44; i++) { const m = (A + B) / 2; if (point(m, th)[0] < x) A = m; else B = m; } const p = point((A + B) / 2, th); return [p[1], p[2]]; };
  return {L, r, tilt: a / D, point, cut, wobble: hi - lo, sx: (s) => x0 + s * c, drop: all - hi};
}

/* ------------------------------------------------------------ contornos */
/** Redondea esquinas: puntos [x, y, radio]. */
function round(pts) {
  const out = [], n = pts.length;
  pts.forEach(([x, y, r = 0], i) => {
    if (!r) { out.push([x, y]); return; }
    const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n], la = Math.hypot(a[0] - x, a[1] - y), lb = Math.hypot(b[0] - x, b[1] - y), u = [(a[0] - x) / la, (a[1] - y) / la], v = [(b[0] - x) / lb, (b[1] - y) / lb], th = Math.acos(clamp(u[0] * v[0] + u[1] * v[1], -1, 1)); if (Math.PI - th < 0.03) { out.push([x, y]); return; }
    const d = Math.min(r / Math.tan(th / 2), la * 0.49, lb * 0.49), R = d * Math.tan(th / 2), m = [u[0] + v[0], u[1] + v[1]], lm = Math.hypot(...m), k = R / Math.sin(th / 2), cx = x + m[0] / lm * k, cy = y + m[1] / lm * k;
    let s = Math.atan2(y + u[1] * d - cy, x + u[0] * d - cx), e = Math.atan2(y + v[1] * d - cy, x + v[0] * d - cx), w = e - s; if (w > Math.PI) w -= 2 * Math.PI; if (w < -Math.PI) w += 2 * Math.PI;
    const N = Math.max(3, Math.ceil(Math.abs(w) / (12 * D))); for (let j = 0; j <= N; j++) out.push([cx + R * Math.cos(s + w * j / N), cy + R * Math.sin(s + w * j / N)]);
  });
  return out;
}
const rect = (x0, y0, x1, y1, r = 0) => round([[x0, y0, r], [x1, y0, r], [x1, y1, r], [x0, y1, r]]);
const circle = (x, y, r) => Array.from({length: 48}, (_, i) => [x + r * Math.cos(i / 24 * Math.PI), y + r * Math.sin(i / 24 * Math.PI)]);
/** Números de trazo sencillo (marcado), para saber en qué ranura va cada costilla. */
function digits(text, x, y, h = 5) {
  const SEG = {A: [[0, 1, 0, 0, 1, 0, 1, 1], [0, .5, 1, .5]], B: [[0, 0, .8, 0, .8, .5, 0, .5], [.8, .5, 1, .5, 1, 1, 0, 1, 0, 0]], C: [[1, 0, 0, 0, 0, 1, 1, 1]], D: [[0, 0, .7, 0, 1, .3, 1, .7, .7, 1, 0, 1, 0, 0]], 0: [[0, 0, 1, 0, 1, 1, 0, 1, 0, 0]], 1: [[.5, 0, .5, 1]], 2: [[0, 0, 1, 0, 1, .5, 0, .5, 0, 1, 1, 1]], 3: [[0, 0, 1, 0, 1, 1, 0, 1], [0, .5, 1, .5]], 4: [[0, 0, 0, .5, 1, .5], [1, 0, 1, 1]], 5: [[1, 0, 0, 0, 0, .5, 1, .5, 1, 1, 0, 1]], 6: [[1, 0, 0, 0, 0, 1, 1, 1, 1, .5, 0, .5]], 7: [[0, 0, 1, 0, 1, 1]], 8: [[0, 0, 1, 0, 1, 1, 0, 1, 0, 0], [0, .5, 1, .5]], 9: [[1, .5, 0, .5, 0, 0, 1, 0, 1, 1, 0, 1]]};
  const w = h * 0.55, out = []; [...String(text)].forEach((c, i, all) => { const ox = x - (all.length * w * 1.5 - w * .5) / 2 + i * w * 1.5; for (const s of SEG[c] || []) { const l = []; for (let k = 0; k < s.length; k += 2) l.push([ox + s[k] * w, y + h / 2 - s[k + 1] * h]); out.push(l); } });
  return out;
}

/* ------------------------------------------------------------ agujeros de la mesa */
/** Dónde van los tornillos. Devuelve {holes: [{x, y, slot}], dx, dy, text} */
export function mountHoles(o, half) {
  if (o.mount === 'none') return {dx: 0, dy: 0, slot: 0};
  const minY = 2 * (half + o.screw * 1.1 + 2);
  if (o.mount === 'grid') { const near = (p, max) => Math.max(p, Math.floor(max / p) * p), dx = near(o.pitchX, 165), dy = Math.ceil(Math.max(minY, 142) / o.pitchY - 1e-9) * o.pitchY; return {dx, dy, slot: 0}; }
  if (o.mount === 'four') return {dx: o.dx, dy: o.dy, slot: 0};
  return {dx: 120, dy: Math.ceil(Math.max(minY, 142) / 10) * 10, slot: 40};
}

/* ------------------------------------------------------------ diseño */
/**
 * Devuelve {plates, cup, info, errors, warnings}. Cada placa: {id, name, step, t, rings: [contorno, ...huecos], labels, place(u, v, w) → [x, y, z]}
 * u, v son las coordenadas del contorno y w el espesor (0…t).
 */
export function designBase(cupSize, options = {}) {
  if (options.style === 'compact') return designCompact(cupSize, options);
  const o = {...BASE_DEFAULTS, ...options}, t = o.t, errors = [], warnings = [], cup = layCup(cupSize, o.top), {L} = cup, plates = [];
  const Rmax = Math.max(cupSize.mouth, cupSize.mid, cupSize.base) / 2, Rmin = Math.min(cupSize.mouth, cupSize.mid, cupSize.base) / 2;
  const layers = t < 4.5 ? 2 : 1, zb = layers * t, fit = o.fit, slotFit = o.slotFit ?? fit; // una sola holgura: la que se eligió en la probeta
  const half = Rmax + 10, ys = Math.min(34, Math.max(16, Rmin * 0.8)), pair = t < 4.5 ? 2 : 1;

  /* Costillas: dónde y de qué tipo. Se numeran del fondo a la boca. */
  const bottom = (x, y) => { let z = 1e9; for (let d = 100; d <= 180; d += 1) { const p = cup.cut(x, d * D); if (Math.abs(p[0]) <= Math.abs(y) + 0.9) z = Math.min(z, p[1]); } return z; };
  const xr = cup.sx(clamp(L * 0.15, 22, 34)), xf = cup.sx(L - clamp(L * 0.19, 28, 40));
  let rimLow = 1e9; for (let d = 90; d <= 180; d += 2) rimLow = Math.min(rimLow, cup.point(L, d * D)[2]);
  const lipTop = rimLow + 14; let frontX = -1e9, backX = 1e9; for (let d = 0; d <= 180; d += 1) { const p = cup.point(L, d * D), q = cup.point(0, d * D); if (p[2] <= lipTop + 3) frontX = Math.max(frontX, p[0]); backX = Math.min(backX, q[0]); }
  frontX += 0.5; backX -= 2.5; // boca pegada al tope de enfrente; atrás queda aire para meter y sacar
  const mids = L > 150 ? [xr + (xf - xr) * 0.36, xr + (xf - xr) * 0.68] : [xr + (xf - xr) * 0.5], ribs = [];
  ribs.push({kind: 'back', x: backX - t});
  for (let i = 0; i < pair; i++) ribs.push({kind: 'seat', x: xr - pair * t / 2 + i * t});
  for (const x of mids) ribs.push({kind: 'mid', x: x - t / 2});
  for (let i = 0; i < pair; i++) ribs.push({kind: 'seat', x: xf - pair * t / 2 + i * t});
  ribs.push({kind: 'front', x: frontX}); ribs.forEach((r, i) => { r.n = i + 1; });

  /* Largueros: tan altos como deje el termo. */
  const x0 = ribs[0].x - 9, x1 = ribs.at(-1).x + t + 9; let zr = zb + 36; for (let x = backX + 1; x < frontX; x += 6) zr = Math.min(zr, bottom(x, ys + t) - 3);
  if (zr < zb + 15) errors.push(`El termo queda muy bajo: sube la altura del lomo a ${Math.ceil(o.top + zb + 15 - zr)} mm o más.`);
  zr = Math.max(zr, zb + 12); const zh = zb + (zr - zb) / 2, depth = layers === 2 ? t - 0.2 : t;

  /** Orilla de abajo de una costilla: pestañas hacia la placa y ranuras a media madera para los dos largueros (de izq. a der.). */
  const tab = {a: Math.max(3, ys * 0.22), b: ys - 5}; // dos pestañas entre los largueros
  function ribBottom(hw) {
    const p = [[-hw, zb]], n = (y0, y1) => { const c = fit / 2, top = zh + 0.3; p.push([y0 - c, zb], [y0 - c, top, 0.5], [y1 + c, top, 0.5], [y1 + c, zb]); }, k = (y0, y1) => p.push([y0, zb], [y0, zb - depth, 0.6], [y1, zb - depth, 0.6], [y1, zb]);
    n(-ys - t, -ys); k(-tab.b, -tab.a); k(tab.a, tab.b); n(ys, ys + t); p.push([hw, zb]); return p;
  }
  for (const r of ribs) {
    const xa = r.x, xb = r.x + t; let ring;
    const low = (th) => { const a = cup.cut(xa, th), b = cup.cut(xb, th); return a[1] < b[1] ? a : b; };
    // La más ancha de las dos caras manda: la costilla nunca muerde el termo.
    const sec = (deg, off) => { const th = (180 - deg) * D, a = cup.cut(xa, th), b = cup.cut(xb, th), g = deg * D, reach = (p) => p[0] * Math.sin(g) - p[1] * Math.cos(g), p = reach(a) > reach(b) ? a : b; return [p[0] + Math.sin(g) * off, p[1] - Math.cos(g) * off]; };
    if (r.kind === 'back' || r.kind === 'front') {
      const h = r.kind === 'back' ? Math.min(o.top - 22, cup.cut(cup.sx(4), 0)[1] - 18) : lipTop, w = r.kind === 'back' ? Math.min(half, 44) : half;
      ring = round([...ribBottom(half), [half, Math.min(h, zb + 14), 2], [w - 5, h, 7], [-w + 5, h, 7], [-half, Math.min(h, zb + 14), 2]]);
      const holes = []; if (r.kind === 'back') { const c = (cup.point(0, 0)[2] + cup.point(0, Math.PI)[2]) / 2; const z = Math.min(c, h - 20), R = Math.min(15, z - zr - 6); if (R > 6) holes.push(circle(0, z, R)); } // ventana para empujar el termo con el dedo
      r.rings = [ring, ...holes];
    } else {
      const seat = r.kind === 'seat', arm = seat ? 78 : 62, inner = [];
      // Apoyo en ±38° a ±60° del fondo, con la tira antiderrapante; lo demás queda 1.4 mm más abierto.
      const off = (d) => { if (!seat) return 2.6; const e = d < 38 ? (38 - d) / 4 : d > 60 ? (d - 60) / 4 : 0; return o.pad + 1.4 * clamp(e, 0, 1); };
      for (let d = arm; d >= -arm; d -= 1) { const p = sec(Math.abs(d), off(Math.abs(d))); inner.push([d >= 0 ? p[0] : -p[0], p[1]]); }
      const tip = inner[0], wall = seat ? 10 : 8, ox = Math.min(half, tip[0] + wall), zk = zb + 14, slope = (z) => half + (ox - half) * clamp((z - zk) / Math.max(1, tip[1] - zk), 0, 1), right = [[half, zk, 3]];
      if (seat) { const z = tip[1] - 16, k = 5; if (z > zk + 4) right.push([slope(z), z], [slope(z) - k, z + 0.6, 1], [slope(z) - k, z + 5.4, 1], [slope(z + 6), z + 6]); } // gancho para la liga
      right.push([ox, tip[1] + 1, 3], [tip[0] + 0.01, tip[1] + 1, 2.5]); const left = right.map(([a, b, c]) => [-a, b, c]).reverse();
      r.rings = [round([...ribBottom(half), ...right, ...inner, ...left])];
      r.contact = seat ? {x: xa, z: low(Math.PI)[1]} : null;
    }
  }
  /* Tornillos y placa */
  const m = mountHoles(o, half), d = o.screw + 1, wash = o.screw * 1.1, none = o.mount === 'none', xs = none ? [] : [m.dx / 2, -m.dx / 2], hx = Math.max(none ? 0 : m.dx / 2 + m.slot / 2 + wash + 4, -x0 + 3, x1 + 3), hy = Math.max(half + (none ? 9 : 3), none ? 0 : m.dy / 2 + wash + 4), holes = xs.flatMap((x) => [m.dy / 2, -m.dy / 2].map((y) => ({x, y})));
  for (const h of holes) if (Math.abs(h.y) - wash < half + 1 && ribs.some((r) => h.x + m.slot / 2 + wash > r.x - 1 && h.x - m.slot / 2 - wash < r.x + t + 1)) { errors.push(`Los tornillos chocan con las costillas. A lo ancho necesitan al menos ${Math.ceil(2 * (half + wash + 1))} mm de separación, o a lo largo más de ${Math.ceil(2 * (Math.max(-x0, x1) + wash + 2))} mm.`); break; } else if (Math.abs(Math.abs(h.y) - ys - t / 2) < wash + t && h.x > x0 - wash && h.x < x1 + wash && Math.abs(h.y) < half) { errors.push('Los tornillos chocan con los largueros.'); break; }
  const outline = rect(-hx, -hy, hx, hy, 10), bolts = holes.map((h) => (m.slot ? round([[h.x - m.slot / 2 - d / 2, h.y - d / 2, d / 2 - .01], [h.x + m.slot / 2 + d / 2, h.y - d / 2, d / 2 - .01], [h.x + m.slot / 2 + d / 2, h.y + d / 2, d / 2 - .01], [h.x - m.slot / 2 - d / 2, h.y + d / 2, d / 2 - .01]]) : circle(h.x, h.y, d / 2)));
  const slots = [], groups = []; for (const r of ribs) { const g = groups.at(-1); if (g && Math.abs(r.x - g.x1) < 0.01) { g.x1 = r.x + t; } else groups.push({x0: r.x, x1: r.x + t}); }
  // Ranura con esquinas redondeadas (el acrílico se estrella desde las esquinas vivas); el largo de más lo absorben los largueros.
  for (const g of groups) for (const s of [-1, 1]) { const y0 = s > 0 ? tab.a : -tab.b, y1 = s > 0 ? tab.b : -tab.a; slots.push(rect(g.x0 - slotFit / 2, y0 - slotFit / 2, g.x1 + slotFit / 2, y1 + slotFit / 2, 0.4)); }
  /* Pestañas de los largueros: en los huecos entre costillas. */
  const gaps = []; for (let i = 0; i + 1 < groups.length; i++) { const a = groups[i].x1 + 5, b = groups[i + 1].x0 - 5, w = Math.min(26, b - a); if (w >= 8) gaps.push([(a + b - w) / 2, (a + b + w) / 2]); }
  for (const s of [-1, 1]) { const y = s > 0 ? ys : -ys - t; for (const [a, b] of gaps) slots.push(rect(a - slotFit / 2, y - slotFit / 2, b + slotFit / 2, y + t + slotFit / 2, 0.4)); }
  if (gaps.length < 2) errors.push('El termo es muy corto para este tipo de base.');

  const tag = (x, y) => (o.numbers && o.mark ? digits(o.mark, x, y, 5) : []); // la letra separa las piezas cuando se cortan varias bases juntas
  if (layers === 2) plates.push({id: 'placa-abajo', name: 'Placa de abajo', step: 0, t, rings: [outline, ...bolts], labels: tag(-hx + 9, -hy + 9), place: (u, v, w) => [u, v, w]});
  const labels = o.numbers ? ribs.flatMap((r, i) => { const g = groups.find((q) => r.x >= q.x0 - .01 && r.x < q.x1), same = ribs.filter((q) => q.x >= g.x0 - .01 && q.x < g.x1), k = same.indexOf(r); return digits(r.n, r.x + t / 2, half + (k ? -2.8 : 5.2), 4.4); }).concat(tag(-hx + 9, -hy + 9)) : [];
  plates.push({id: 'placa', name: layers === 2 ? 'Placa de arriba' : 'Placa', step: 1, t, rings: [outline, ...bolts, ...slots], labels, place: (u, v, w) => [u, v, zb - t + w]});
  const rail = [[x0, zb]]; for (const [a, b] of gaps) rail.push([a, zb], [a, zb - depth, 0.6], [b, zb - depth, 0.6], [b, zb]); rail.push([x1, zb], [x1, zr, 3]);
  for (const g of [...groups].reverse()) rail.push([g.x1 + fit / 2, zr], [g.x1 + fit / 2, zh, 0.5], [g.x0 - fit / 2, zh, 0.5], [g.x0 - fit / 2, zr]); rail.push([x0, zr, 3]);
  for (const [k, y] of [[1, -ys - t], [2, ys]]) plates.push({id: 'larguero-' + k, name: 'Larguero ' + k, step: 2, t, rings: [round(rail)], labels: tag((gaps[1][0] + gaps[1][1]) / 2, (zb + zr) / 2), place: (u, v, w) => [u, y + w, v]});
  for (const r of ribs) plates.push({id: 'costilla-' + r.n, n: r.n, name: `Costilla ${r.n}` + ({back: ' (tope del fondo)', front: ' (tope de la boca)', seat: ' (apoyo)', mid: ' (refuerzo)'})[r.kind], step: 3, t, kind: r.kind, rings: r.rings, labels: o.numbers ? digits(o.mark + r.n, half - (half - ys - t) / 2, zb + 6.5, 5) : [], place: (u, v, w) => [r.x + w, u, v]});

  if (cup.wobble > 1.5) warnings.push(`El lomo de este termo varía ${cup.wobble.toFixed(1)} mm en la zona de grabado: enfoca en el centro del diseño.`);
  if (t < 2.5) warnings.push('Con menos de 2.5 mm la base queda débil.'); if (o.pad <= 0) warnings.push('Sin tira antiderrapante el termo puede girar sobre sí mismo.');
  // Ancho que se puede grabar sin girar el termo: hasta que la curva baja 2.5 mm.
  const Rz = cup.r(L * 0.55), wide = 2 * Math.sqrt(Rz * Rz - (Rz - 2.5) ** 2);
  return {plates, cup, errors, warnings, options: o, info: {style: 'full', screws: holes.length, ...usage(plates), base: [2 * hx, 2 * hy], height: o.top, dx: m.dx, dy: m.dy, slot: m.slot, hole: d, tilt: cup.tilt, wide, pieces: plates.length, ribs, half, ys, zb, zr, zh, frontX, backX, lipTop, contacts: [xr, xf], layers}};
}
/** Cuánto se corta: metros de corte y cm² de lámina (rectángulo de cada pieza). */
function usage(plates) {
  let cut = 0, area = 0; for (const p of plates) { for (const r of p.rings) r.forEach((a, i) => { const b = r[(i + 1) % r.length]; cut += Math.hypot(b[0] - a[0], b[1] - a[1]); }); const X = p.rings[0].map((q) => q[0]), Y = p.rings[0].map((q) => q[1]); area += (Math.max(...X) - Math.min(...X)) * (Math.max(...Y) - Math.min(...Y)); }
  return {cut: cut / 1000, area: area / 100};
}
/**
 * Base compacta: dos costillas que cargan el termo y dos largueros cruzados a media madera, con el tope de la boca en la punta
 * de los mismos largueros. Más angosta que el termo y más corta que él. Con tornillos lleva una placa chica al centro: van debajo
 * del termo, sobre la línea de en medio, y se aprietan desde arriba antes de ponerlo.
 */
function designCompact(size, options, shift = 0) {
  const o = {...BASE_DEFAULTS, ...options}, t = o.t, fit = o.fit, slotFit = o.slotFit ?? fit, errors = [], warnings = [], cup = layCup(size, o.top, shift), {L} = cup, plates = [], screws = o.mount !== 'none', zb = screws ? t : 0;
  const Rmin = Math.min(size.mouth, size.mid, size.base) / 2, ys = clamp(Rmin * 0.76, 20, 30), foot = ys + t + 8, xr = cup.sx(clamp(L * 0.2, 24, 42)), xf = cup.sx(L - 26), ribs = [xr, xf].map((x, i) => ({kind: 'seat', n: i + 1, x: x - t / 2}));
  // Altura de la superficie del termo en una franja a los lados.
  const under = (x, y0, y1) => { let z = 1e9; for (let d = 92; d <= 180; d += 1) { const p = cup.cut(x, d * D), y = Math.abs(p[0]); if (y >= y0 - 0.9 && y <= y1 + 0.9) z = Math.min(z, p[1]); } return z; };
  let rim = 1e9, frontX = -1e9, backX = 1e9; for (let d = 92; d <= 180; d += 1) { const p = cup.point(L, d * D); if (Math.abs(p[1]) >= ys - 1 && Math.abs(p[1]) <= ys + t + 1) rim = Math.min(rim, p[2]); }
  const lipTop = rim + 10; for (let d = 0; d <= 180; d += 1) { const p = cup.point(L, d * D); if (p[2] <= lipTop + 2) frontX = Math.max(frontX, p[0]); backX = Math.min(backX, cup.point(0, d * D)[0]); } frontX += 0.5;
  let zr = zb + 26; const x0 = ribs[0].x - 9, x1 = frontX + 11; for (let x = x0; x < frontX; x += 4) zr = Math.min(zr, under(x, ys, ys + t) - 3);
  const low = Math.min(...ribs.map((r) => under(r.x, 0, 8))) - o.pad - 1.4 - zb, need = Math.max(zb + 13 - zr, 9 - low); if (need > 0) errors.push(`El termo queda muy bajo: sube la altura del lomo a ${Math.ceil(o.top + need)} mm o más.`);
  zr = Math.max(zr, zb + 12); const zh = zb + (zr - zb) / 2, tag = (x, y, n = '') => (o.numbers && (o.mark || n) ? digits((o.mark || '') + n, x, y, 5) : []);

  for (const r of ribs) {
    const inner = [], sec = (deg, off) => { const th = (180 - deg) * D, g = deg * D, reach = (p) => p[0] * Math.sin(g) - p[1] * Math.cos(g), a = cup.cut(r.x, th), b = cup.cut(r.x + t, th), p = reach(a) > reach(b) ? a : b; return [p[0] + Math.sin(g) * off, p[1] - Math.cos(g) * off]; };
    const off = (d) => o.pad + 1.4 * clamp(d < 38 ? (38 - d) / 4 : d > 60 ? (d - 60) / 4 : 0, 0, 1); for (let d = 65; d >= -65; d -= 1) { const p = sec(Math.abs(d), off(Math.abs(d))); inner.push([d >= 0 ? p[0] : -p[0], p[1]]); }
    const tip = inner[0], ox = tip[0] + 7, zk = zb + 12, slope = (z) => foot + (ox - foot) * clamp((z - zk) / Math.max(1, tip[1] - zk), 0, 1), right = [[foot, zb, 1], [foot, zk, 3]], z = tip[1] - 13;
    if (z > zk + 3) right.push([slope(z), z], [slope(z) - 4, z + 0.6, 1], [slope(z) - 4, z + 4.4, 1], [slope(z + 5), z + 5]); // gancho para la liga
    right.push([ox, tip[1] + 1, 2.5], [tip[0] + 0.01, tip[1] + 1, 2]); const left = right.map(([a, b, c]) => [-a, b, c]).reverse(), c = fit / 2, n = (y0, y1) => [[y0 - c, zb], [y0 - c, zh + 0.3, 0.5], [y1 + c, zh + 0.3, 0.5], [y1 + c, zb]];
    r.rings = [round([...n(-ys - t, -ys), ...n(ys, ys + t), ...right, ...inner, ...left])]; r.labelZ = zb + Math.max(4.5, low / 2);
  }
  /* Placa chica con tornillos sobre la línea de en medio, entre las dos costillas. */
  const d = o.screw + 1, wash = o.screw * 1.1, a = ribs[0].x + t, b = ribs[1].x, xm = (a + b) / 2, room = (b - a) / 2 - wash - 1.5, m = {dx: 0, dy: 0, slot: 0}, holes = [], tabs = [];
  if (screws) {
    const max = Math.floor(2 * room); if (o.mount === 'grid') { m.dx = Math.floor(max / o.pitchX) * o.pitchX; if (!m.dx) errors.push(`Los agujeros de tu mesa están a ${o.pitchX} mm y en la base compacta caben tornillos a ${max} mm o menos. Usa la base completa, o la compacta sin tornillos.`); }
    else if (o.mount === 'four') m.dx = o.dx; else { m.slot = Math.min(30, Math.floor(room * 0.6)); m.dx = Math.floor(2 * room - m.slot); }
    if (m.dx + m.slot > max + 0.5) errors.push(`En la base compacta los dos tornillos pueden ir a ${max} mm de distancia como máximo.`); else if (m.dx && m.dx - m.slot < 2 * wash + 2) errors.push(`Los tornillos quedan encimados: sepáralos al menos ${Math.ceil(2 * wash + 2)} mm.`);
    if (ys - wash - d / 2 < 2) errors.push('Ese tornillo no cabe entre los largueros: usa uno más chico.');
    for (const s of [-1, 1]) { const x = xm + s * m.dx / 2, w = m.slot / 2 + d / 2, k = d / 2 - 0.01; holes.push(m.slot ? round([[x - w, -d / 2, k], [x + w, -d / 2, k], [x + w, d / 2, k], [x - w, d / 2, k]]) : circle(x, 0, d / 2)); }
    const w = Math.min(24, (b - a - 24) / 2); tabs.push([a + 6, a + 6 + w], [b - 6 - w, b - 6]); const px = ribs[0].x - 7, qx = ribs[1].x + t + 7, py = ys + t + 7, slots = [-1, 1].flatMap((s) => { const y = s > 0 ? ys : -ys - t; return tabs.map(([u, v]) => rect(u - slotFit / 2, y - slotFit / 2, v + slotFit / 2, y + t + slotFit / 2, 0.4)); });
    plates.push({id: 'placa', name: 'Placa', step: 1, t, rings: [rect(px, -py, qx, py, 6), ...holes, ...slots], labels: tag(xm, ys - 8), place: (u, v, w2) => [u, v, w2]});
  }
  const rail = [[x0, zb, 2]]; for (const [u, v] of tabs) rail.push([u, zb], [u, 0, 0.6], [v, 0, 0.6], [v, zb]); rail.push([x1, zb, 3], [x1, lipTop, 4], [frontX, lipTop, 3], [frontX, zr, 2]);
  for (const r of [...ribs].reverse()) rail.push([r.x + t + fit / 2, zr], [r.x + t + fit / 2, zh, 0.5], [r.x - fit / 2, zh, 0.5], [r.x - fit / 2, zr]); rail.push([x0, zr, 3]);
  if (!shift) { const c = (x0 + x1) / 2; if (Math.abs(c) > 1e-6) return designCompact(size, options, -c); }
  for (const [k, y] of [[1, -ys - t], [2, ys]]) plates.push({id: 'larguero-' + k, name: 'Larguero ' + k, step: 2, t, rings: [round(rail)], labels: tag(xm, (zb + zr) / 2), place: (u, v, w) => [u, y + w, v]});
  for (const r of ribs) plates.push({id: 'costilla-' + r.n, n: r.n, name: `Costilla ${r.n}` + (r.n === 1 ? ' (fondo)' : ' (boca)'), step: 3, t, kind: 'seat', rings: r.rings, labels: tag(0, r.labelZ, r.n), place: (u, v, w) => [r.x + w, u, v]});

  if (cup.wobble > 1.5) warnings.push(`El lomo de este termo varía ${cup.wobble.toFixed(1)} mm en la zona de grabado: enfoca en el centro del diseño.`);
  if (t < 2.5) warnings.push('Con menos de 2.5 mm la base queda débil.'); if (o.pad <= 0) warnings.push('Sin tira antiderrapante el termo puede girar sobre sí mismo.');
  const Rz = cup.r(L * 0.55), wide = 2 * Math.sqrt(Rz * Rz - (Rz - 2.5) ** 2), W = Math.max(...ribs.map((r) => Math.max(...r.rings[0].map((q) => q[0]))), screws ? ys + t + 7 : 0);
  return {plates, cup, errors, warnings, options: o, info: {style: 'compact', screws: holes.length, ...usage(plates), base: [x1 - x0, 2 * W], height: o.top, dx: m.dx, dy: 0, slot: m.slot, hole: d, tilt: cup.tilt, wide, pieces: plates.length, ribs, half: W, ys, zb, zr, zh, frontX, backX, lipTop, contacts: [xr, xf], layers: screws ? 1 : 0}};
}
/** Probeta chica: tira con ranuras de holgura 0.0 a 0.5 mm (el número son décimas) y una lengüeta para probarlas. */
export function testStrip(t) {
  const n = 6, w = t + 6, H = 20.5, rings = [rect(0, 0, n * w + 3, H, 2)], labels = []; for (let i = 0; i < n; i++) { const c = 1.5 + w * (i + .5), h = (t + i / 10) / 2; rings.push(rect(c - h, 3.5 - i / 20, c + h, 13.5 + i / 20, 0.4)); labels.push(...digits(i, c, 17, 3.6)); }
  return [{id: 'probeta', name: 'Probeta de holgura', rings, labels}, {id: 'lengueta', name: 'Lengüeta de prueba', rings: [round([[0, 0, 1.5], [18, 0, 1.5], [18, 9, 1.5], [14, 9], [14, 15, 0.6], [4, 15, 0.6], [4, 9], [0, 9, 1.5]])], labels: []}];
}
export const ringArea = (r) => { let a = 0; r.forEach((p, i) => { const q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; }); return a / 2; };
/** SVG en milímetros de una o varias placas (rojo = corte, azul = números). offset(ring, d) compensa el kerf. */
export function platesToSvg(plates, {kerf = 0, offset = null, gap = 4, width = 0} = {}) {
  let x = 0, y = 0, row = 0, W = 0; const out = [], f = (v) => +v.toFixed(3);
  for (const p of plates) {
    const rings = p.rings.map((r, i) => { if (!(kerf > 0)) return r; const k = offset?.(r, (i ? -1 : 1) * kerf / 2); if (!k) throw Error('No se pudo compensar el kerf de ' + p.name); return k; }), all = rings[0], x0 = Math.min(...all.map((q) => q[0])), x1 = Math.max(...all.map((q) => q[0])), y0 = Math.min(...all.map((q) => q[1])), y1 = Math.max(...all.map((q) => q[1]));
    if (width && x && x + x1 - x0 > width) { x = 0; y += row + gap; row = 0; } const T = ([a, b]) => `${f(a - x0 + x + 1)} ${f(y1 - b + y + 1)}`; // Y hacia abajo
    for (const r of rings) out.push(`<path d="M${r.map(T).join('L')}Z" fill="none" stroke="#ff0000" stroke-width="0.1"/>`); for (const l of p.labels || []) out.push(`<path d="M${l.map((q) => T(q)).join('L')}" fill="none" stroke="#0000ff" stroke-width="0.1"/>`);
    row = Math.max(row, y1 - y0); x += x1 - x0 + gap; W = Math.max(W, x - gap);
  }
  const H = y + row; return `<svg xmlns="http://www.w3.org/2000/svg" width="${f(W + 2)}mm" height="${f(H + 2)}mm" viewBox="0 0 ${f(W + 2)} ${f(H + 2)}" data-lz-kerf="${kerf > 0 ? kerf : 0}">${out.join('')}</svg>`;
}
