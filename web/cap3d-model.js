// LZ Studio Tools · Gorras 3D: modelo procedural de gorra trucker (unidades en centímetros).
// Frente estructurado de dos paneles, malla en laterales/trasera, visera precurvada con
// costuras paralelas, botón, ojillos, abertura trasera con broche snapback.
import * as THREE from './box/vendor/three.module.min.js';

const A = 9.5, B = 10.4;            // semiejes de la base (lado, frente-atrás)
const H0 = 10.6, HF = 1.2;          // altura media y extra del frente
const N = 2.9;                      // exponente de superelipse del perfil (más estructurado)
const FRONT = 1.08;                 // medio ángulo de los paneles frontales (≈62°)
const VISOR_ARC = 1.4;             // medio ángulo de la unión de la visera
const VISOR_LEN = 7.3;
const ARCH_W = 3.7, ARCH_H = 4.6;   // abertura trasera
const TOP = Math.PI / 2;

const MID = FRONT + (Math.PI - FRONT) / 2;
const SEAMS = [-Math.PI, -MID, -FRONT, 0, FRONT, MID, Math.PI];
/** Abombado de cada panel entre costuras (las costuras quedan hundidas). */
function panelBulge(phi, t) {
  let p = Math.atan2(Math.sin(phi), Math.cos(phi));
  let k = 0; while (k < SEAMS.length - 2 && p > SEAMS[k + 1]) k++;
  const a = SEAMS[k], b = SEAMS[k + 1], u = (p - a) / (b - a);
  const amp = Math.abs(p) < FRONT ? 0.26 : 0.3;
  return amp * Math.pow(Math.max(0, Math.sin(Math.PI * u)), 0.7) * (1 - t ** 3) * Math.min(1, 0.35 + t * 3);
}
export function seamDistance(phi) {
  const p = Math.atan2(Math.sin(phi), Math.cos(phi)); let d = Infinity;
  for (const s of SEAMS) d = Math.min(d, Math.abs(p - s)); return d;
}
export function crownPoint(phi, theta, out = new THREE.Vector3()) {
  const c = Math.max(0, Math.cos(theta)), s = Math.max(0, Math.sin(theta));
  const r = Math.pow(c, 2 / N), t = Math.pow(s, 2 / N);
  const h = H0 + HF * Math.cos(phi), g = 1 + panelBulge(phi, t) / 9.8;
  return out.set(A * r * Math.sin(phi) * g, h * t, B * r * Math.cos(phi) * g - 0.7 * t * t);
}
export function crownNormal(phi, theta, out = new THREE.Vector3()) {
  if (theta > TOP - 1e-3) return out.set(0, 1, 0);
  const e = 1e-4, p = crownPoint(phi, theta), a = crownPoint(phi + e, theta), b = crownPoint(phi, Math.min(TOP, theta + e));
  const du = a.sub(p), dv = b.sub(p);
  out.crossVectors(du, dv).normalize();
  const center = new THREE.Vector3(0, p.y * 0.55, -0.5);
  if (out.dot(p.clone().sub(center)) < 0) out.negate();
  return out;
}
const thetaFromHeight = (phi, y) => { const h = H0 + HF * Math.cos(phi); const t = Math.min(1, Math.max(0, y / h)); return Math.asin(Math.pow(t, N / 2)); };
const ringRadius = theta => ((A + B) / 2) * Math.pow(Math.max(0, Math.cos(theta)), 2 / N);

// ---- Tablas de longitud de arco para "envolver" diseños planos sobre la corona ----
const TS = 240, PS = 181, PH_MIN = -Math.PI / 2, PH_MAX = Math.PI / 2;
let tables = null;
function buildTables() {
  const mer = [], ring = [], p = new THREE.Vector3(), q = new THREE.Vector3();
  for (let i = 0; i < PS; i++) {
    const phi = PH_MIN + (PH_MAX - PH_MIN) * i / (PS - 1), row = new Float32Array(TS); let acc = 0;
    crownPoint(phi, 0, p);
    for (let j = 1; j < TS; j++) { crownPoint(phi, TOP * j / (TS - 1), q); acc += q.distanceTo(p); row[j] = acc; p.copy(q); }
    mer.push(row);
  }
  for (let j = 0; j < TS; j++) {
    const theta = TOP * j / (TS - 1), row = new Float32Array(PS); const mid = (PS - 1) / 2; let acc = 0;
    crownPoint(0, theta, p);
    for (let i = mid + 1; i < PS; i++) { crownPoint(PH_MIN + (PH_MAX - PH_MIN) * i / (PS - 1), theta, q); acc += q.distanceTo(p); row[i] = acc; p.copy(q); }
    acc = 0; crownPoint(0, theta, p);
    for (let i = mid - 1; i >= 0; i--) { crownPoint(PH_MIN + (PH_MAX - PH_MIN) * i / (PS - 1), theta, q); acc -= q.distanceTo(p); row[i] = acc; p.copy(q); }
    ring.push(row);
  }
  tables = { mer, ring };
}
function invert(row, value) {
  const n = row.length; if (value <= row[0]) return 0; if (value >= row[n - 1]) return n - 1;
  let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (row[m] <= value) lo = m; else hi = m; }
  return lo + (value - row[lo]) / Math.max(1e-9, row[hi] - row[lo]);
}
function lerpRows(rows, f, value, size) {
  const i = Math.max(0, Math.min(size - 1, f)), a = Math.floor(i), b = Math.min(size - 1, a + 1), w = i - a;
  return invert(rows[a], value) * (1 - w) + invert(rows[b], value) * w;
}
/** Convierte coordenadas de arco (X lateral desde el centro, Y desde la base) a ángulos de la corona. */
export function arcToAngles(X, Y) {
  if (!tables) buildTables();
  let phi = X / ringRadius(0.6), theta = 0.6;
  for (let k = 0; k < 4; k++) {
    const pi = (phi - PH_MIN) / (PH_MAX - PH_MIN) * (PS - 1);
    theta = lerpRows(tables.mer, pi, Y, PS) / (TS - 1) * TOP;
    const tj = theta / TOP * (TS - 1);
    phi = PH_MIN + lerpRows(tables.ring, tj, X, TS) / (PS - 1) * (PH_MAX - PH_MIN);
  }
  return { phi, theta };
}

/** Deforma una geometría plana (x,y en cm, z = espesor) para colocarla sobre el frente. */
export function wrapOnCrown(geometry, { x = 0, y = 6, rotation = 0, gap = 0.04, curvature = 1 } = {}) {
  const pos = geometry.attributes.position, cos = Math.cos(rotation), sin = Math.sin(rotation);
  const c = arcToAngles(x, y), S0 = crownPoint(c.phi, c.theta), N0 = crownNormal(c.phi, c.theta);
  const Ty = crownPoint(c.phi, Math.min(TOP, c.theta + 1e-3)).sub(S0).normalize();
  const Tx = new THREE.Vector3().crossVectors(Ty, N0).normalize();
  if (Tx.x < 0) Tx.negate();
  const S = new THREE.Vector3(), Nn = new THREE.Vector3(), F = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i), ly = pos.getY(i), lz = pos.getZ(i);
    const rx = lx * cos - ly * sin, ry = lx * sin + ly * cos;
    F.copy(S0).addScaledVector(Tx, rx).addScaledVector(Ty, ry).addScaledVector(N0, lz + gap);
    const a = arcToAngles(x + rx, y + ry);
    crownPoint(a.phi, a.theta, S); crownNormal(a.phi, a.theta, Nn);
    S.addScaledVector(Nn, lz + gap);
    F.lerp(S, curvature);
    pos.setXYZ(i, F.x, F.y, F.z);
  }
  pos.needsUpdate = true; geometry.computeVertexNormals(); geometry.computeBoundingSphere();
  return geometry;
}

// ---------------------------- Texturas procedurales ----------------------------
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function tex(c, { repeat = true, srgb = false } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8; return t;
}
function twillNormal() {
  // Sarga 2/1 en diagonal + ruido de hilo, convertida a mapa de normales.
  const S = 512, h = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const d = ((x + y) % 16) / 16, w = Math.sin(Math.PI * d) ** 2, yarn = 0.5 + 0.5 * Math.sin((x - y) * 0.9 + Math.sin(y * 0.21) * 2);
    h[y * S + x] = w * (0.75 + 0.25 * yarn) + (Math.random() - 0.5) * 0.12;
  }
  const c = canvas(S, S), g = c.getContext('2d'), img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const H = (xx, yy) => h[((yy + S) % S) * S + ((xx + S) % S)];
    const dx = (H(x + 1, y) - H(x - 1, y)) * 2.2, dy = (H(x, y + 1) - H(x, y - 1)) * 2.2, l = Math.hypot(dx, dy, 1), i = (y * S + x) * 4;
    img.data[i] = (-dx / l * 0.5 + 0.5) * 255; img.data[i + 1] = (dy / l * 0.5 + 0.5) * 255; img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0); return tex(c);
}
function mottleMap() {
  // Variación suave de tono de la tela (evita el color plano de plástico).
  const S = 256, c = canvas(S, S), g = c.getContext('2d'); g.fillStyle = '#f4f4f4'; g.fillRect(0, 0, S, S);
  for (let k = 0; k < 900; k++) { const x = Math.random() * S, y = Math.random() * S, r = 6 + Math.random() * 26, v = 225 + Math.random() * 30 | 0; const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, `rgba(${v},${v},${v},.18)`); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { g.save(); g.translate(ox, oy); g.fillRect(x - r, y - r, 2 * r, 2 * r); g.restore(); } }
  return tex(c, { srgb: true });
}
function twillBump() {
  const c = canvas(256, 256), g = c.getContext('2d'); g.fillStyle = '#808080'; g.fillRect(0, 0, 256, 256);
  for (let i = -256; i < 512; i += 6) { g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 2; g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 256, 256); g.stroke(); g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(i + 3, 0); g.lineTo(i + 259, 256); g.stroke(); }
  const d = g.getImageData(0, 0, 256, 256); for (let i = 0; i < d.data.length; i += 4) { const n = (Math.random() - 0.5) * 26; d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n; } g.putImageData(d, 0, 0);
  return tex(c);
}
function meshAlpha() {
  // Malla trucker: celdas hexagonales con agujeros redondeados.
  const S = 256, c = canvas(S, S), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, S, S); g.fillStyle = '#000';
  const cols = 5, rows = 6, dx = S / cols, dy = S / rows;
  for (let r = -1; r <= rows; r++) for (let q = -1; q <= cols; q++) {
    const cx = q * dx + (r % 2 ? dx / 2 : 0) + dx / 2, cy = r * dy + dy / 2;
    g.beginPath(); for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + k * Math.PI / 3; const px = cx + Math.cos(a) * dx * 0.36, py = cy + Math.sin(a) * dy * 0.42; k ? g.lineTo(px, py) : g.moveTo(px, py); } g.closePath(); g.fill();
  }
  return tex(c);
}
function stitchAlpha() {
  const c = canvas(64, 8), g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 64, 8); g.fillStyle = '#fff'; g.fillRect(6, 0, 44, 8);
  return tex(c);
}
function noiseBump(size = 256, amount = 70) {
  const c = canvas(size, size), g = c.getContext('2d'), d = g.createImageData(size, size);
  for (let i = 0; i < d.data.length; i += 4) { const v = 128 + (Math.random() - 0.5) * amount; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
  g.putImageData(d, 0, 0); return tex(c);
}
export const sharedTextures = { noiseBump };

// ---------------------------- Geometrías ----------------------------
function crownPatch(phiA, phiB, segU, segV, skip) {
  const pos = [], uv = [], idx = [], p = new THREE.Vector3();
  for (let j = 0; j <= segV; j++) for (let i = 0; i <= segU; i++) {
    const phi = phiA + (phiB - phiA) * i / segU, theta = TOP * j / segV;
    crownPoint(phi, theta, p); pos.push(p.x, p.y, p.z);
    uv.push(phi * 9.6, theta * 14.5);
  }
  const row = segU + 1, centroid = new THREE.Vector3();
  const tri = (a, b, c) => {
    if (skip) { centroid.set(0, 0, 0); for (const k of [a, b, c]) centroid.add(new THREE.Vector3(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2])); centroid.divideScalar(3); if (skip(centroid)) return; }
    idx.push(a, b, c);
  };
  for (let j = 0; j < segV; j++) for (let i = 0; i < segU; i++) {
    const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
    if (j === segV - 1) { tri(a, b, c); continue; }
    tri(a, b, d); tri(a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  // Normales analíticas: evitan costuras en el cierre y el ápice.
  const nrm = [], n = new THREE.Vector3();
  for (let j = 0; j <= segV; j++) for (let i = 0; i <= segU; i++) { crownNormal(phiA + (phiB - phiA) * i / segU, TOP * j / segV, n); nrm.push(n.x, n.y, n.z); }
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  // Oclusión ambiental aproximada: costuras, base y ápice más oscuros.
  const col = [];
  for (let j = 0; j <= segV; j++) for (let i = 0; i <= segU; i++) {
    const phi = phiA + (phiB - phiA) * i / segU, theta = TOP * j / segV, y = pos[(j * row + i) * 3 + 1];
    const seam = seamDistance(phi) * Math.max(1.5, ringRadius(theta));
    let ao = 1 - 0.42 * Math.exp(-((seam / 0.75) ** 2)) - 0.2 * Math.exp(-((y / 1.1) ** 2)) - 0.12 * Math.exp(-(((TOP - theta) / 0.18) ** 2));
    col.push(ao, ao, ao);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
function inArch(p) {
  if (p.z > -3) return false;
  const phi = Math.atan2(p.x, p.z), d = Math.abs(Math.abs(phi) - Math.PI) * ringRadius(0.15);
  if (d >= ARCH_W) return false;
  return p.y < ARCH_H * Math.sqrt(1 - (d / ARCH_W) ** 2);
}
function archCurve() {
  const pts = [];
  for (let k = 0; k <= 60; k++) {
    const d = -ARCH_W + 2 * ARCH_W * k / 60, y = Math.max(0.02, ARCH_H * Math.sqrt(Math.max(0, 1 - (d / ARCH_W) ** 2)));
    let phi = Math.PI + d / ringRadius(0.15), theta = thetaFromHeight(phi, y);
    phi = Math.PI + d / ringRadius(theta); theta = thetaFromHeight(phi, y);
    const p = crownPoint(phi, theta), n = crownNormal(phi, theta); pts.push(p.addScaledVector(n, 0.05));
  }
  return new THREE.CatmullRomCurve3(pts);
}
function meridianCurve(phi, offsetArc = 0, lift = 0.03, maxTheta = TOP * 0.955, minY = 0) {
  const pts = [];
  for (let k = 0; k <= 48; k++) {
    const theta = maxTheta * k / 48, ph = phi + offsetArc / Math.max(1.2, ringRadius(theta));
    const p = crownPoint(ph, theta); if (p.y < minY) continue;
    pts.push(p.addScaledVector(crownNormal(ph, theta), lift));
  }
  return new THREE.CatmullRomCurve3(pts);
}
function ringCurve(phiA, phiB, theta, lift = 0.05) {
  const pts = []; for (let k = 0; k <= 64; k++) { const phi = phiA + (phiB - phiA) * k / 64; pts.push(crownPoint(phi, theta).addScaledVector(crownNormal(phi, theta), lift)); }
  return new THREE.CatmullRomCurve3(pts);
}
function tube(curve, radius, segs = 96, stitchPitch = 0) {
  const g = new THREE.TubeGeometry(curve, segs, radius, 6, false);
  if (stitchPitch) { const L = curve.getLength(), uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * L / stitchPitch); }
  return g;
}
function visorFrame(u, v, out) {
  const phi = u * VISOR_ARC, ix = A * Math.sin(phi), iz = B * Math.cos(phi);
  const nx = Math.sin(phi) / A, nz = Math.cos(phi) / B, nl = Math.hypot(nx, nz);
  const len = VISOR_LEN * Math.pow(Math.max(0, Math.cos(u * Math.PI / 2)), 0.62);
  const x = ix + nx / nl * len * v * 1.0, z = iz + nz / nl * len * v;
  const y = -Math.tan(0.13) * len * v - 1.7 * (x / 9.8) ** 2 * v - 0.35 * Math.sin(Math.PI * v) * (1 - u * u) * 0;
  return out.set(x, y, z);
}
function visorGeometry() {
  const NU = 96, NV = 28, T = 0.32, pos = [], uv = [], idx = [], groups = [], p = new THREE.Vector3();
  const add = (yOff) => { const base = pos.length / 3; for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) { const u = -1 + 2 * i / NU, v = j / NV; visorFrame(u, v, p); pos.push(p.x, p.y + yOff, p.z); uv.push(i / NU, v); } return base; };
  const top = add(0), bot = add(-T), row = NU + 1;
  const col = [];
  for (const side of [0, 1]) for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
    const u = -1 + 2 * i / NU, len = VISOR_LEN * Math.pow(Math.max(0, Math.cos(u * Math.PI / 2)), 0.62), d = (j / NV) * len;
    const ao = side ? 1 - 0.45 * Math.exp(-d / 1.2) : 1 - 0.38 * Math.exp(-d / 0.9) - 0.1 * Math.exp(-((1 - j / NV) * len) / 0.25);
    col.push(ao, ao, ao);
  }
  let start = idx.length;
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = top + j * row + i, b = a + 1, c = a + row, d = c + 1; idx.push(a, d, b, a, c, d); }
  groups.push([start, idx.length - start, 0]); start = idx.length;
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = bot + j * row + i, b = a + 1, c = a + row, d = c + 1; idx.push(a, b, d, a, d, c); }
  groups.push([start, idx.length - start, 1]); start = idx.length;
  // Canto exterior
  const rim = pos.length / 3;
  for (let i = 0; i <= NU; i++) { const u = -1 + 2 * i / NU; visorFrame(u, 1, p); pos.push(p.x, p.y, p.z, p.x, p.y - T, p.z); uv.push(i / NU, 1, i / NU, 0); col.push(0.92, 0.92, 0.92, 0.8, 0.8, 0.8); }
  for (let i = 0; i < NU; i++) { const a = rim + i * 2, b = a + 1, c = a + 2, d = a + 3; idx.push(a, b, d, a, d, c); }
  groups.push([start, idx.length - start, 2]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  for (const [s, c, m] of groups) g.addGroup(s, c, m);
  g.computeVertexNormals(); return g;
}
function visorTexture(fabric, thread) {
  const W = 2048, Hh = 768, c = canvas(W, Hh), g = c.getContext('2d');
  g.fillStyle = fabric; g.fillRect(0, 0, W, Hh);
  // textura de sarga
  g.globalAlpha = 0.06; g.strokeStyle = '#000'; for (let i = -Hh; i < W; i += 5) { g.beginPath(); g.moveTo(i, Hh); g.lineTo(i + Hh, 0); g.stroke(); } g.globalAlpha = 1;
  g.strokeStyle = thread; g.lineWidth = 3.2; g.setLineDash([13, 7]); g.lineCap = 'round';
  for (let k = 0; k < 8; k++) {
    const dist = 0.42 + k * 0.58; g.beginPath(); let started = false;
    for (let i = 0; i <= 400; i++) {
      const u = -1 + 2 * i / 400, len = VISOR_LEN * Math.pow(Math.max(0, Math.cos(u * Math.PI / 2)), 0.62);
      const v = 1 - dist / Math.max(1e-6, len);
      if (v < 0.04) { started = false; continue; }
      const px = (u + 1) / 2 * W, py = (1 - v) * Hh;
      started ? g.lineTo(px, py) : g.moveTo(px, py); started = true;
    }
    g.stroke();
  }
  const t = tex(c, { repeat: false, srgb: true }); return t;
}
function strapGeometry() {
  // Correa snapback sobre la abertura.
  const pos = [], idx = [], NU = 40, NV = 4, p = new THREE.Vector3();
  const half = (ARCH_W + 1.6) / ringRadius(0.1);
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
    const phi = Math.PI - half + 2 * half * i / NU, y = 0.25 + 1.75 * j / NV, theta = thetaFromHeight(phi, y);
    crownPoint(phi, theta, p).addScaledVector(crownNormal(phi, theta), 0.16 + 0.05 * Math.sin(Math.PI * i / NU)); pos.push(p.x, p.y, p.z);
  }
  const row = NU + 1; for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = j * row + i, b = a + 1, c = a + row, d = c + 1; idx.push(a, b, d, a, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

export const CAP_PRESETS = [
  { name: 'Azul rey / blanco', front: '#2a3fae', mesh: '#f2f2f0', visor: '#2a3fae', under: '#2a3fae', thread: '#f4f4f2', button: '#2a3fae', snap: '#f2f2f0' },
  { name: 'Negro total', front: '#151617', mesh: '#151617', visor: '#151617', under: '#151617', thread: '#2a2b2d', button: '#151617', snap: '#151617' },
  { name: 'Blanco total', front: '#f3f3f1', mesh: '#f3f3f1', visor: '#f3f3f1', under: '#f3f3f1', thread: '#e2e2df', button: '#f3f3f1', snap: '#f3f3f1' },
  { name: 'Negro / blanco', front: '#151617', mesh: '#f2f2f0', visor: '#151617', under: '#151617', thread: '#f4f4f2', button: '#151617', snap: '#f2f2f0' },
  { name: 'Marino / blanco', front: '#1a2540', mesh: '#f2f2f0', visor: '#1a2540', under: '#1a2540', thread: '#f4f4f2', button: '#1a2540', snap: '#f2f2f0' },
  { name: 'Rojo / blanco', front: '#b3202a', mesh: '#f2f2f0', visor: '#b3202a', under: '#b3202a', thread: '#f4f4f2', button: '#b3202a', snap: '#f2f2f0' },
  { name: 'Kaki / café', front: '#c8b48c', mesh: '#5a3e2b', visor: '#5a3e2b', under: '#5a3e2b', thread: '#e9dfc8', button: '#c8b48c', snap: '#5a3e2b' },
  { name: 'Gris / negro', front: '#77797c', mesh: '#151617', visor: '#151617', under: '#151617', thread: '#d9d9d9', button: '#77797c', snap: '#151617' },
  { name: 'Verde militar', front: '#4a5236', mesh: '#2c3022', visor: '#4a5236', under: '#4a5236', thread: '#cfcdb8', button: '#4a5236', snap: '#2c3022' },
  { name: 'Rosa / blanco', front: '#e48ab0', mesh: '#f2f2f0', visor: '#e48ab0', under: '#e48ab0', thread: '#f4f4f2', button: '#e48ab0', snap: '#f2f2f0' }
];

/** Crea la gorra. Devuelve {group, setColors(colors), frontMeshes}. */
export function createCap() {
  const group = new THREE.Group(); group.name = 'gorra';
  const twill = twillBump(); twill.repeat.set(1.3, 1.3);
  const weave = twillNormal(); weave.repeat.set(2.6, 2.6);
  const mottle = mottleMap(); mottle.repeat.set(0.35, 0.35);
  const meshA = meshAlpha(); meshA.repeat.set(3.2, 3.4);
  const meshBump = meshAlpha(); meshBump.repeat.copy(meshA.repeat);
  const stitchA = stitchAlpha();
  const fabric = ({ ao = false, ...opts } = {}) => new THREE.MeshPhysicalMaterial({ color: '#888', roughness: 0.92, sheen: 0.45, sheenRoughness: 0.65, sheenColor: new THREE.Color('#888'), normalMap: weave, normalScale: new THREE.Vector2(1.1, 1.1), map: mottle, vertexColors: ao, side: THREE.DoubleSide, ...opts });
  const mats = {
    front: fabric({ ao: true }),
    mesh: new THREE.MeshStandardMaterial({ color: '#eee', roughness: 0.95, alphaMap: meshA, alphaTest: 0.5, alphaToCoverage: true, bumpMap: meshBump, bumpScale: 1.6, vertexColors: true, side: THREE.DoubleSide }),
    visorTop: new THREE.MeshPhysicalMaterial({ roughness: 0.9, sheen: 0.45, sheenRoughness: 0.65, sheenColor: new THREE.Color('#888'), normalMap: weave, normalScale: new THREE.Vector2(0.45, 0.45), vertexColors: true }),
    under: fabric({ side: THREE.FrontSide, ao: true }),
    rim: fabric({ side: THREE.FrontSide, ao: true }),
    seamFront: fabric({ side: THREE.FrontSide }), seamMesh: fabric({ side: THREE.FrontSide }),
    thread: new THREE.MeshStandardMaterial({ color: '#fff', roughness: 0.7, alphaMap: stitchA, alphaTest: 0.5 }),
    button: fabric({ side: THREE.FrontSide }),
    eyelet: new THREE.MeshStandardMaterial({ color: '#333', roughness: 0.7 }),
    snap: new THREE.MeshStandardMaterial({ color: '#eee', roughness: 0.45, side: THREE.DoubleSide }),
    inner: new THREE.MeshStandardMaterial({ color: '#d9d9d6', roughness: 0.95, side: THREE.BackSide })
  };
  const mesh = (geo, mat, name) => { const m = new THREE.Mesh(geo, mat); m.name = name; m.castShadow = true; m.receiveShadow = true; group.add(m); return m; };

  const frontGeo = crownPatch(-FRONT, FRONT, 72, 72);
  const front = mesh(frontGeo, mats.front, 'paneles-frente');
  mesh(crownPatch(-FRONT, FRONT, 72, 72), mats.inner, 'forro');
  mesh(crownPatch(FRONT, 2 * Math.PI - FRONT, 170, 72, inArch), mats.mesh, 'malla');

  // Costuras: cordón del panel + pespuntes dobles.
  const threadPitch = 0.42;
  const seamPhis = [[0, 'seamFront'], [FRONT, 'seamMesh'], [-FRONT, 'seamMesh'], [FRONT + (Math.PI - FRONT) / 2, 'seamMesh'], [-(FRONT + (Math.PI - FRONT) / 2), 'seamMesh']];
  for (const [phi, mat] of seamPhis) {
    mesh(tube(meridianCurve(phi, 0, -0.02), 0.06), mats[mat], 'costura');
    if (Math.abs(phi) <= FRONT + 1e-6) for (const off of [-0.32, 0.32]) { if (Math.abs(phi) > 0 && Math.sign(off) === Math.sign(phi)) continue; mesh(tube(meridianCurve(phi, off, 0.035), 0.03, 120, threadPitch), mats.thread, 'pespunte'); }
  }
  mesh(tube(meridianCurve(Math.PI, 0, 0.0, TOP * 0.955, ARCH_H + 0.2), 0.075), mats.seamMesh, 'costura-trasera');
  // Ribete inferior y cinta de la abertura
  mesh(tube(ringCurve(FRONT, Math.PI - ARCH_W / ringRadius(0.02), 0.004, 0.04), 0.12, 96), mats.seamMesh, 'ribete');
  mesh(tube(ringCurve(-FRONT, -Math.PI + ARCH_W / ringRadius(0.02), 0.004, 0.04), 0.12, 96), mats.seamMesh, 'ribete');
  mesh(tube(archCurve(), 0.2, 80), mats.seamMesh, 'cinta-abertura');
  mesh(strapGeometry(), mats.snap, 'correa');
  const studs = new THREE.CylinderGeometry(0.28, 0.28, 0.25, 16); studs.rotateX(Math.PI / 2);
  for (let k = -3; k <= 3; k++) { const phi = Math.PI + k * 0.62 / ringRadius(0.1), theta = thetaFromHeight(phi, 1.1); const p = crownPoint(phi, theta), n = crownNormal(phi, theta); const s = mesh(studs, mats.snap, 'broche'); s.position.copy(p.addScaledVector(n, 0.3)); s.lookAt(s.position.clone().add(n)); }
  // Botón superior
  const btn = mesh(new THREE.SphereGeometry(0.85, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2), mats.button, 'boton');
  btn.scale.set(1, 0.5, 1); btn.position.copy(crownPoint(0, TOP)).add(new THREE.Vector3(0, -0.02, 0));
  // Ojillos bordados
  const eye = new THREE.TorusGeometry(0.2, 0.075, 8, 20);
  for (const phi of [-0.62, 0.62]) { const theta = 1.02, p = crownPoint(phi, theta), n = crownNormal(phi, theta); const e = mesh(eye, mats.eyelet, 'ojillo'); e.position.copy(p.addScaledVector(n, 0.03)); e.lookAt(e.position.clone().add(n)); }
  // Visera
  const visor = mesh(visorGeometry(), [mats.visorTop, mats.under, mats.rim], 'visera');

  let visorTex = null;
  function setColors(c) {
    mats.front.color.set(c.front); mats.seamFront.color.set(c.front); mats.button.color.set(c.button);
    mats.eyelet.color.set(c.front).multiplyScalar(0.55);
    mats.mesh.color.set(c.mesh); mats.seamMesh.color.set(c.mesh); mats.snap.color.set(c.snap);
    mats.under.color.set(c.under); mats.rim.color.set(c.visor); mats.thread.color.set(c.thread);
    for (const [m, col] of [[mats.front, c.front], [mats.seamFront, c.front], [mats.button, c.button], [mats.under, c.under], [mats.rim, c.visor], [mats.seamMesh, c.mesh], [mats.visorTop, c.visor]]) m.sheenColor?.set(col).lerp(new THREE.Color('#ffffff'), 0.35);
    mats.inner.color.set(c.front).lerp(new THREE.Color('#d8d8d4'), 0.6);
    visorTex?.dispose(); visorTex = visorTexture(c.visor, c.thread); mats.visorTop.map = visorTex; mats.visorTop.color.set('#ffffff'); mats.visorTop.needsUpdate = true;
  }
  return { group, setColors, front, visor, materials: mats };
}
