// LZ Studio Tools · Gorras 3D: modelos GLB de gorras (p. ej. Meshy) mostrados tal cual,
// con su textura original. Solo se escalan a centímetros; el frente debe mirar hacia +z.
import * as THREE from './box/vendor/three.module.min.js';
import { GLTFLoader } from './vendor/three-addons/GLTFLoader.js';
import { MeshoptDecoder } from './vendor/three-addons/meshopt_decoder.module.js';

export const GLTF_CAPS = [
  { id: 'trucker-545', name: 'Trucker 545 · azul rey / blanco', url: 'assets/caps/trucker-545.glb?v=2', lite: 'assets/caps/lite/trucker-545.glb', widthCm: 18 },
  { id: 'trucker-negra', name: 'Trucker · negra', url: 'assets/caps/trucker-negra.glb?v=4', lite: 'assets/caps/lite/trucker-negra.glb', widthCm: 18 },
  { id: 'trucker-verde', name: 'Trucker · verde', url: 'assets/caps/trucker-verde.glb?v=1', lite: 'assets/caps/lite/trucker-verde.glb', widthCm: 18 },
  { id: 'beisbol-negra', name: 'Beisbolera · negra', url: 'assets/caps/beisbol-negra.glb?v=1', lite: 'assets/caps/lite/beisbol-negra.glb', widthCm: 18 },
  { id: 'trucker-roja-negra', name: 'Trucker · roja / malla negra', url: 'assets/caps/trucker-roja-negra.glb?v=1', lite: 'assets/caps/lite/trucker-roja-negra.glb', widthCm: 18 },
  { id: 'trucker-blanca-vino', name: 'Trucker · vino / blanco', url: 'assets/caps/trucker-blanca-vino.glb?v=1', lite: 'assets/caps/lite/trucker-blanca-vino.glb', widthCm: 18 },
  { id: 'beisbol-blanca', name: 'Beisbolera · blanca / visera marino', url: 'assets/caps/beisbol-blanca.glb?v=1', lite: 'assets/caps/lite/beisbol-blanca.glb', widthCm: 18 },
  { id: 'beisbol-roja-negra', name: 'Beisbolera · roja / visera negra', url: 'assets/caps/beisbol-roja-negra.glb?v=1', lite: 'assets/caps/lite/beisbol-roja-negra.glb', widthCm: 18 },
  { id: 'full-gris-negra', name: 'Full cerrada · gris / visera negra', url: 'assets/caps/full-gris-negra.glb?v=2', lite: 'assets/caps/lite/full-gris-negra.glb?v=2', widthCm: 18 },
  { id: 'snapback-negra', name: 'Snapback · negra', url: 'assets/caps/snapback-negra.glb?v=1', lite: 'assets/caps/lite/snapback-negra.glb', widthCm: 18 }
];

/**
 * Superficie del frente como mapa de alturas (z máxima por celda), tomada de las caras que miran
 * al frente. Ofrece point(X,Y) por longitud de arco y arcAt(x,y) para el arrastre.
 */
function frontSurface(group, renderer) {
  const x0 = -12, x1 = 12, y0 = -4, y1 = 20, R = 0.08, W = Math.round((x1 - x0) / R), H = Math.round((y1 - y0) / R);
  // "Foto" de profundidad del frente con cámara ortográfica: z y normal de la superficie más cercana.
  const rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
  const cam = new THREE.OrthographicCamera(x0, x1, y1, y0, 0.1, 200); cam.position.set(0, 0, 100); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
  const mat = new THREE.ShaderMaterial({ side: THREE.DoubleSide, vertexShader: 'varying vec3 vP; varying vec3 vN; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vP = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }', fragmentShader: 'varying vec3 vP; varying vec3 vN; void main(){ vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n; if (n.z < 0.0) n = -n; gl_FragColor = vec4(vP.z, n.y, n.z, 1.0); }' });
  const scene = new THREE.Scene(); const holder = group.parent; scene.add(group); scene.overrideMaterial = mat; scene.background = null;
  const prevTarget = renderer.getRenderTarget(), prevColor = renderer.getClearColor(new THREE.Color()), prevAlpha = renderer.getClearAlpha();
  renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(scene, cam);
  const px = new Float32Array(W * H * 4); renderer.readRenderTargetPixels(rt, 0, 0, W, H, px);
  renderer.setRenderTarget(prevTarget); renderer.setClearColor(prevColor, prevAlpha); rt.dispose(); mat.dispose(); scene.remove(group); if (holder) holder.add(group);
  const Z = new Float32Array(W * H).fill(-Infinity), NY = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) if (px[i * 4 + 3] > 0.5) { Z[i] = px[i * 4]; NY[i] = px[i * 4 + 1]; }
  const cx = Math.round(-x0 / R);
  let top = H - 1; while (top > 0 && !isFinite(Z[top * W + cx])) top--;
  let low = 0; while (low < top && !isFinite(Z[low * W + cx])) low++;
  // La visera se ve desde el frente como superficie hacia arriba: la base del frente está justo encima.
  let base = low; const mid = (low + top) >> 1;
  for (let y = low; y <= mid; y++) { let up = 0, n = 0; for (let x = cx - 25; x <= cx + 25; x++) { const i = y * W + x; if (isFinite(Z[i])) { n++; if (NY[i] > 0.55) up++; } } if (n && up / n > 0.5) base = y + 1; }
  base = Math.min(base + Math.round(0.3 / R), mid);
  for (let y = 0; y < base; y++) for (let x = 0; x < W; x++) Z[y * W + x] = -Infinity;
  // Fuera de la superficie medida, la curva sigue cayendo hacia atrás (no queda una orilla recta que "vuela").
  const K = 2.2 * R; // caída por celda
  for (let y = 0; y < H; y++) { let l = NaN, n = 0; for (let x = cx; x < W; x++) { const i = y * W + x; if (isFinite(Z[i])) { l = Z[i]; n = 0; } else if (!isNaN(l)) Z[i] = l - K * ++n; } l = NaN; n = 0; for (let x = cx; x >= 0; x--) { const i = y * W + x; if (isFinite(Z[i])) { l = Z[i]; n = 0; } else if (!isNaN(l)) Z[i] = l - K * ++n; } }
  for (let x = 0; x < W; x++) { let n = 0; for (let y = 1; y < H; y++) { const i = y * W + x; if (!isFinite(Z[i]) && isFinite(Z[i - W])) Z[i] = Z[i - W] - (y > top ? K : 0); } for (let y = H - 2; y >= 0; y--) { const i = y * W + x; if (!isFinite(Z[i]) && isFinite(Z[i + W])) Z[i] = Z[i + W]; } }
  for (let i = 0; i < Z.length; i++) if (!isFinite(Z[i])) Z[i] = 0;
  // Envolvente: máximo local y luego suavizado, para que la placa se apoye en las crestas sin hundirse en la tela.
  const M = Z.slice(); for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { let m = -Infinity; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) m = Math.max(m, Z[(y + dy) * W + x + dx]); M[y * W + x] = m; }
  const S = M.slice(); for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { let s = 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) s += M[(y + dy) * W + x + dx]; S[y * W + x] = s / 25; }
  const z = (x, y) => { const gx = Math.min(W - 1.001, Math.max(0, (x - x0) / R)), gy = Math.min(H - 1.001, Math.max(0, (y - y0) / R)), ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy, p = S[iy * W + ix], q = S[iy * W + ix + 1], r = S[(iy + 1) * W + ix], s = S[(iy + 1) * W + ix + 1]; return (p * (1 - fx) + q * fx) * (1 - fy) + (r * (1 - fx) + s * fx) * fy; };
  const col = new Float32Array(H); for (let y = 1; y < H; y++) col[y] = col[y - 1] + Math.hypot(R, z(0, y0 + y * R) - z(0, y0 + (y - 1) * R));
  const rows = []; for (let y = 0; y < H; y++) { const r = new Float32Array(W); for (let x = cx + 1; x < W; x++) r[x] = r[x - 1] + Math.hypot(R, z(x0 + x * R, y0 + y * R) - z(x0 + (x - 1) * R, y0 + y * R)); for (let x = cx - 1; x >= 0; x--) r[x] = r[x + 1] - Math.hypot(R, z(x0 + x * R, y0 + y * R) - z(x0 + (x + 1) * R, y0 + y * R)); rows.push(r); }
  const inv = (arr, val) => { let lo = 0, hi = arr.length - 1; if (val <= arr[lo]) return 0; if (val >= arr[hi]) return hi; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (arr[m] <= val) lo = m; else hi = m; } return lo + (val - arr[lo]) / Math.max(1e-9, arr[hi] - arr[lo]); };
  const lerpArr = (arr, f) => { const i = Math.max(0, Math.min(arr.length - 1.001, f)), k = Math.floor(i); return arr[k] + (arr[k + 1] - arr[k]) * (i - k); };
  const baseArc = col[base];
  return {
    maxY: col[top] - baseArc,
    point(X, Y, out = new THREE.Vector3(), nOut = new THREE.Vector3()) {
      const gy = inv(col, Y + baseArc), y = y0 + gy * R, r = rows[Math.min(H - 1, Math.round(gy))], x = x0 + inv(r, X) * R;
      const e = 0.15; nOut.set(-(z(x + e, y) - z(x - e, y)) / (2 * e), -(z(x, y + e) - z(x, y - e)) / (2 * e), 1).normalize();
      return out.set(x, y, z(x, y));
    },
    arcAt(x, y) { const gy = (y - y0) / R, gx = (x - x0) / R; return { X: lerpArr(rows[Math.max(0, Math.min(H - 1, Math.round(gy)))], gx), Y: lerpArr(col, gy) - baseArc }; }
  };
}

const RIGHT = new THREE.Vector3(1, 0, 0), UP = new THREE.Vector3(0, 1, 0);
/**
 * Superficie de un costado: se gira la gorra para que ese costado quede de frente, se mide igual que el frente
 * y los puntos se regresan al sistema de la gorra. sign = +1 para el costado +x (izquierdo de quien la usa), -1 para -x.
 */
function sideSurface(group, renderer, sign, angle = -sign * Math.PI / 2) {
  const keep = group.rotation.y, th = angle;
  group.rotation.y = th; group.updateMatrixWorld(true);
  const s = frontSurface(group, renderer);
  group.rotation.y = keep; group.updateMatrixWorld(true);
  const toLocal = new THREE.Quaternion().setFromAxisAngle(UP, -th), toFrame = new THREE.Quaternion().setFromAxisAngle(UP, th), v = new THREE.Vector3();
  return {
    maxY: s.maxY, right: RIGHT.clone().applyQuaternion(toLocal),
    point(X, Y, out = new THREE.Vector3(), nOut = new THREE.Vector3()) { s.point(X, Y, out, nOut); out.applyQuaternion(toLocal); nOut.applyQuaternion(toLocal); return out; },
    arcAt(x, y, z = 0) { v.set(x, y, z).applyQuaternion(toFrame); return s.arcAt(v.x, v.y); }
  };
}

/** Deforma una geometría plana (x,y en cm; z = espesor) sobre una superficie con point(X,Y). */
export function wrapOnSurface(geometry, surface, { x = 0, y = 6, rotation = 0, gap = 0.04, curvature = 1 } = {}) {
  const pos = geometry.attributes.position, cos = Math.cos(rotation), sin = Math.sin(rotation);
  const S0 = new THREE.Vector3(), N0 = new THREE.Vector3(); surface.point(x, y, S0, N0);
  const up = new THREE.Vector3(); surface.point(x, y + 0.2, up); const Ty = up.sub(S0).normalize();
  const Tx = new THREE.Vector3().crossVectors(Ty, N0).normalize(); if (Tx.dot(surface.right || RIGHT) < 0) Tx.negate();
  const S = new THREE.Vector3(), Nn = new THREE.Vector3(), F = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i), ly = pos.getY(i), lz = pos.getZ(i), rx = lx * cos - ly * sin, ry = lx * sin + ly * cos;
    F.copy(S0).addScaledVector(Tx, rx).addScaledVector(Ty, ry).addScaledVector(N0, lz + gap);
    surface.point(x + rx, y + ry, S, Nn); S.addScaledVector(Nn, lz + gap);
    F.lerp(S, curvature); pos.setXYZ(i, F.x, F.y, F.z);
  }
  pos.needsUpdate = true; geometry.computeVertexNormals(); geometry.computeBoundingSphere(); return geometry;
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
/** Carga un modelo tal cual (textura original). Devuelve {group, surface, meshes}. */
export async function loadGltfCap(info, onProgress, renderer) {
  const gltf = await loader.loadAsync(info.url, ev => { if (ev.total) onProgress?.(ev.loaded / ev.total); });
  const inner = gltf.scene, box = new THREE.Box3().setFromObject(inner), size = box.getSize(new THREE.Vector3()), k = (info.widthCm || 18) / size.x;
  const c = box.getCenter(new THREE.Vector3());
  inner.scale.setScalar(k); inner.position.set(-c.x * k, -box.min.y * k - 2, -c.z * k + 2);
  const group = new THREE.Group(); group.name = 'gorra'; group.add(inner); group.updateMatrixWorld(true);
  const meshes = [];
  inner.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; meshes.push(o); for (const m of [].concat(o.material)) if (m.map) m.map.anisotropy = 8; } });
  const surface = frontSurface(group, renderer), sides = { left: sideSurface(group, renderer, 1), right: sideSurface(group, renderer, -1), back: sideSurface(group, renderer, 0, Math.PI) };
  return { group, surface, sides, meshes, recolor: setupRecolor(meshes), setColors() {} };
}

// ------------------------------ Color a tu gusto ------------------------------
const toLin = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
/**
 * Busca los colores principales de la textura (frente, visera, malla…) y prepara los materiales
 * para cambiarlos en vivo conservando tela, costuras y sombras. Devuelve null si no hay textura.
 */
export function setupRecolor(meshes, K = 4) {
  const mats = []; for (const o of meshes) for (const m of [].concat(o.material)) if (m.map?.image && !mats.includes(m)) mats.push(m);
  if (!mats.length) return null;
  // 1) Muestra pequeña de la textura y k-medias en sRGB.
  const N = 160, cv = document.createElement('canvas'); cv.width = cv.height = N; const g = cv.getContext('2d', { willReadFrequently: true });
  try { g.drawImage(mats[0].map.image, 0, 0, N, N); } catch { return null; }
  const d = g.getImageData(0, 0, N, N).data, px = [];
  for (let i = 0; i < d.length; i += 4) { const r = d[i], gg = d[i + 1], b = d[i + 2]; if (d[i + 3] < 200) continue; px.push([r, gg, b]); }
  if (px.length < 100) return null;
  let cent = []; for (let k = 0; k < 8; k++) cent.push(px[Math.floor((k + 0.5) * px.length / 8)].slice());
  let lab = new Int32Array(px.length);
  for (let it = 0; it < 14; it++) {
    const sum = cent.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < px.length; i++) { let best = 0, bd = Infinity; for (let k = 0; k < cent.length; k++) { const c = cent[k], dr = px[i][0] - c[0], dg = px[i][1] - c[1], db = px[i][2] - c[2], dd = dr * dr + dg * dg + db * db; if (dd < bd) { bd = dd; best = k; } } lab[i] = best; const s = sum[best]; s[0] += px[i][0]; s[1] += px[i][1]; s[2] += px[i][2]; s[3]++; }
    cent = cent.map((c, k) => sum[k][3] ? [sum[k][0] / sum[k][3], sum[k][1] / sum[k][3], sum[k][2] / sum[k][3]] : c);
  }
  // 2) Juntar grupos parecidos y quedarse con los grandes (la etiqueta y detalles chicos no se tocan).
  let groups = cent.map((c, k) => ({ c, n: lab.filter(x => x === k).length }));
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  for (let merged = true; merged;) { merged = false; groups.sort((a, b) => b.n - a.n);
    outer: for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) if (dist(groups[i].c, groups[j].c) < 52) { const a = groups[i], b = groups[j], n = a.n + b.n; a.c = a.c.map((v, t) => (v * a.n + b.c[t] * b.n) / n); a.n = n; groups.splice(j, 1); merged = true; break outer; } }
  groups = groups.filter(gr => gr.n / px.length > 0.06).slice(0, K);
  if (!groups.length) return null;
  const hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
  const parts = groups.map(gr => ({ hex: hex(gr.c), share: gr.n / px.length }));
  // 3) Shader: cada pixel se reparte entre los colores encontrados y se corre al color elegido.
  const U = { tCent: { value: Array.from({ length: 4 }, (_, k) => new THREE.Vector3(...(groups[k] || groups[0]).c.map(v => toLin(v / 255)))) },
    tTarget: { value: Array.from({ length: 4 }, (_, k) => new THREE.Vector3(...(groups[k] || groups[0]).c.map(v => toLin(v / 255)))) },
    tOn: { value: [0, 0, 0, 0] }, tCount: { value: groups.length } };
  for (const m of mats) {
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, U);
      sh.fragmentShader = 'uniform vec3 tCent[4]; uniform vec3 tTarget[4]; uniform float tOn[4]; uniform int tCount;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      {
        vec3 c = diffuseColor.rgb, cs = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2)), outc = vec3(0.0); float wsum = 0.0, any = 0.0;
        for (int k = 0; k < 4; k++) { if (k >= tCount) break; any += tOn[k]; }
        if (any > 0.0) {
          for (int k = 0; k < 4; k++) { if (k >= tCount) break;
            vec3 ks = pow(tCent[k], vec3(1.0 / 2.2)); float dd = distance(cs, ks); float w = 1.0 / (pow(dd, 4.0) + 1e-5);
            float lc = max(dot(tCent[k], vec3(0.2126, 0.7152, 0.0722)), 0.02), lt = dot(tTarget[k], vec3(0.2126, 0.7152, 0.0722));
            vec3 moved = tTarget[k] + (c - tCent[k]) * mix(1.0, clamp(lt / lc, 0.15, 4.0), 0.55);
            outc += w * mix(c, clamp(moved, 0.0, 1.0), tOn[k]); wsum += w; }
          diffuseColor.rgb = outc / wsum;
        }
      }`);
    };
    m.customProgramCacheKey = () => 'lz-recolor'; m.needsUpdate = true;
  }
  return {
    parts,
    set(i, value) { if (i >= groups.length) return; if (value) { const c = new THREE.Color(value); U.tTarget.value[i].set(c.r, c.g, c.b); U.tOn.value[i] = 1; } else U.tOn.value[i] = 0; },
  };
}
