// LZ Studio Tools · Gorras 3D: gorras desde modelos GLB (p. ej. generadas con Meshy).
// El GLB trae la forma real separada en piezas (frente, malla, visera, bajo_visera, forro, boton),
// en centímetros, con la base de la corona en y = 0 y el frente hacia +z.
// Los materiales se generan aquí para poder cambiar el color de cada pieza.
import * as THREE from './box/vendor/three.module.min.js';
import { GLTFLoader } from './vendor/three-addons/GLTFLoader.js';
import { MeshoptDecoder } from './vendor/three-addons/meshopt_decoder.module.js';

export const GLTF_CAPS = [
  { id: 'trucker-545', name: 'Trucker 545 (realista)', url: 'assets/caps/trucker-545.glb' }
];

// Malla con agujeros hexagonales calculados en el espacio del objeto (sirve con cualquier UV).
function meshHoles(material) {
  material.alphaToCoverage = true;
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjPos; varying vec3 vObjNrm;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjPos = position; vObjNrm = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vObjPos; varying vec3 vObjNrm;
float hexHole(vec2 p){
  const float s = 0.30; vec2 q = p / s; vec2 r = vec2(1.0, 1.7320508);
  vec2 a = mod(q, r) - r * 0.5, b = mod(q - r * 0.5, r) - r * 0.5;
  vec2 g = dot(a, a) < dot(b, b) ? a : b; return length(g) * s;
}`)
      .replace('#include <alphatest_fragment>', `
  vec3 an = abs(normalize(vObjNrm));
  vec2 hp = an.x > an.y && an.x > an.z ? vObjPos.zy : (an.y > an.z ? vObjPos.xz : vObjPos.xy);
  float d = hexHole(hp), w = max(fwidth(d), 1e-4);
  diffuseColor.a *= smoothstep(0.085 - w, 0.085 + w, d);
  if (diffuseColor.a < 0.02) discard;
  #include <alphatest_fragment>`);
  };
  material.customProgramCacheKey = () => 'lz-mesh-holes';
  return material;
}
// Corona completa: el frente y la malla se separan por ángulo en cada píxel, así la costura queda recta.
function crownMaterial() {
  const m = new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.9, sheen: 0.4, sheenRoughness: 0.6, sheenColor: new THREE.Color('#999'), side: THREE.DoubleSide });
  m.alphaToCoverage = true;
  m.userData.front = { value: new THREE.Color('#2a3fae') }; m.userData.mesh = { value: new THREE.Color('#f2f2f0') };
  m.onBeforeCompile = shader => {
    shader.uniforms.frontColor = m.userData.front; shader.uniforms.meshColor = m.userData.mesh;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjPos; varying vec3 vObjNrm;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjPos = position; vObjNrm = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 frontColor; uniform vec3 meshColor; varying vec3 vObjPos; varying vec3 vObjNrm;
float hexHole(vec2 p){ const float s = 0.30; vec2 q = p / s; vec2 r = vec2(1.0, 1.7320508);
  vec2 a = mod(q, r) - r * 0.5, b = mod(q - r * 0.5, r) - r * 0.5; vec2 g = dot(a, a) < dot(b, b) ? a : b; return length(g) * s; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  float ang = degrees(abs(atan(vObjPos.x, vObjPos.z + 1.11)));
  float aw = max(fwidth(ang), 1e-3), isMesh = smoothstep(48.0 - aw, 48.0 + aw, ang);
  float seam = 1.0 - smoothstep(0.0, 1.6, abs(ang - 48.0));
  diffuseColor.rgb = mix(frontColor, meshColor, isMesh) * (1.0 - 0.28 * seam);`)
      .replace('#include <alphatest_fragment>', `
  if (isMesh > 0.5 && vObjPos.y > -0.5) {
    vec3 an = abs(normalize(vObjNrm));
    vec2 hp = an.x > an.y && an.x > an.z ? vObjPos.zy : (an.y > an.z ? vObjPos.xz : vObjPos.xy);
    float d = hexHole(hp), w = max(fwidth(d), 1e-4);
    diffuseColor.a *= smoothstep(0.085 - w, 0.085 + w, d);
    if (diffuseColor.a < 0.02) discard;
  }
  #include <alphatest_fragment>`);
  };
  m.customProgramCacheKey = () => 'lz-crown';
  return m;
}
// Filas de pespunte paralelas al borde de la visera (atributo _EDGE = distancia al borde en cm).
function visorStitches(material, thread) {
  material.userData.thread = { value: new THREE.Color(thread) };
  material.onBeforeCompile = shader => {
    shader.uniforms.threadColor = material.userData.thread;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float _edge; varying float vEdge; varying vec3 vObjPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdge = _edge; vObjPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 threadColor; varying float vEdge; varying vec3 vObjPos;')
      .replace('#include <color_fragment>', `#include <color_fragment>
  float row = (vEdge - 0.42) / 0.58;
  if (row > -0.5 && row < 7.5) {
    float f = abs(fract(row + 0.5) - 0.5) * 0.58, w = max(fwidth(vEdge), 1e-4);
    float line = 1.0 - smoothstep(0.03 - w, 0.03 + w, f);
    float s = atan(vObjPos.x, vObjPos.z) * 12.0; float dash = smoothstep(0.18, 0.28, abs(fract(s / 0.38) - 0.5));
    diffuseColor.rgb = mix(diffuseColor.rgb, threadColor, line * dash);
  }`);
  };
  material.customProgramCacheKey = () => 'lz-visor-stitches';
  return material;
}

/** Superficie del frente como mapa de alturas, para colocar diseños por longitud de arco. */
function frontSurface(mesh) {
  const x0 = -12, x1 = 12, y0 = -1, y1 = 17, R = 0.08, W = Math.round((x1 - x0) / R), H = Math.round((y1 - y0) / R);
  const Z = new Float32Array(W * H).fill(-Infinity), pos = mesh.geometry.attributes.position, idx = mesh.geometry.index.array;
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let t = 0; t < idx.length; t += 3) {
    for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, idx[t + k]);
    const gx = v.map(p => (p.x - x0) / R), gy = v.map(p => (p.y - y0) / R);
    const ax = Math.max(0, Math.floor(Math.min(...gx))), bx = Math.min(W - 1, Math.ceil(Math.max(...gx))), ay = Math.max(0, Math.floor(Math.min(...gy))), by = Math.min(H - 1, Math.ceil(Math.max(...gy)));
    const d = (gy[1] - gy[2]) * (gx[0] - gx[2]) + (gx[2] - gx[1]) * (gy[0] - gy[2]); if (Math.abs(d) < 1e-9) continue;
    for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) {
      const l0 = ((gy[1] - gy[2]) * (x - gx[2]) + (gx[2] - gx[1]) * (y - gy[2])) / d, l1 = ((gy[2] - gy[0]) * (x - gx[2]) + (gx[0] - gx[2]) * (y - gy[2])) / d, l2 = 1 - l0 - l1;
      if (l0 < -0.02 || l1 < -0.02 || l2 < -0.02) continue;
      const z = l0 * v[0].z + l1 * v[1].z + l2 * v[2].z; if (z > Z[y * W + x]) Z[y * W + x] = z;
    }
  }
  // Rellena huecos con el vecino válido más cercano en la fila.
  for (let y = 0; y < H; y++) { let last = -Infinity; for (let x = 0; x < W; x++) { const i = y * W + x; if (Z[i] > -Infinity) last = Z[i]; else if (last > -Infinity) Z[i] = last; } last = -Infinity; for (let x = W - 1; x >= 0; x--) { const i = y * W + x; if (Z[i] > -Infinity && isFinite(Z[i])) last = Z[i]; else if (last > -Infinity) Z[i] = last; } }
  for (let x = 0; x < W; x++) { for (let y = 1; y < H; y++) { const i = y * W + x; if (!isFinite(Z[i]) && isFinite(Z[i - W])) Z[i] = Z[i - W]; } for (let y = H - 2; y >= 0; y--) { const i = y * W + x; if (!isFinite(Z[i]) && isFinite(Z[i + W])) Z[i] = Z[i + W]; } }
  for (let i = 0; i < Z.length; i++) if (!isFinite(Z[i])) Z[i] = 0;
  // Suavizado ligero para que la placa no copie arrugas diminutas.
  const S = Z.slice(); for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { let s = 0, n = 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const yy = Math.min(H - 1, Math.max(0, y + dy)), xx = Math.min(W - 1, Math.max(0, x + dx)), z = Z[yy * W + xx]; if (isFinite(z)) { s += z; n++; } } if (n) S[y * W + x] = s / n; }
  const z = (x, y) => { const gx = Math.min(W - 1.001, Math.max(0, (x - x0) / R)), gy = Math.min(H - 1.001, Math.max(0, (y - y0) / R)), ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy, a = S[iy * W + ix], b = S[iy * W + ix + 1], c = S[(iy + 1) * W + ix], e = S[(iy + 1) * W + ix + 1]; return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy; };
  // Longitud de arco vertical (columna central) y horizontal (por fila).
  const col = new Float32Array(H); for (let y = 1; y < H; y++) col[y] = col[y - 1] + Math.hypot(R, z(0, y0 + y * R) - z(0, y0 + (y - 1) * R));
  const rows = []; const cx = Math.round(-x0 / R);
  for (let y = 0; y < H; y++) { const r = new Float32Array(W); for (let x = cx + 1; x < W; x++) r[x] = r[x - 1] + Math.hypot(R, z(x0 + x * R, y0 + y * R) - z(x0 + (x - 1) * R, y0 + y * R)); for (let x = cx - 1; x >= 0; x--) r[x] = r[x + 1] - Math.hypot(R, z(x0 + x * R, y0 + y * R) - z(x0 + (x + 1) * R, y0 + y * R)); rows.push(r); }
  const inv = (arr, val) => { let lo = 0, hi = arr.length - 1; if (val <= arr[lo]) return 0; if (val >= arr[hi]) return hi; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (arr[m] <= val) lo = m; else hi = m; } return lo + (val - arr[lo]) / Math.max(1e-9, arr[hi] - arr[lo]); };
  // La base del frente es donde el panel ya está casi vertical (debajo empieza la unión con la visera).
  let zTop = -Infinity; for (let y = 0; y < H; y++) zTop = Math.max(zTop, z(0, y0 + y * R));
  let by = 0; while (by < H - 1 && z(0, y0 + by * R) < zTop - 0.8) by++;
  const baseArc = col[by];
  return {
    point(X, Y, out = new THREE.Vector3(), nOut = new THREE.Vector3()) {
      const gy = inv(col, Y + baseArc), y = y0 + gy * R, r = rows[Math.min(H - 1, Math.round(gy))], x = x0 + inv(r, X) * R;
      const zz = z(x, y), e = 0.15; nOut.set(-(z(x + e, y) - z(x - e, y)) / (2 * e), -(z(x, y + e) - z(x, y - e)) / (2 * e), 1).normalize();
      return out.set(x, y, zz);
    }
  };
}

/** Deforma una geometría plana (x,y en cm; z = espesor) sobre una superficie con point(X,Y). */
export function wrapOnSurface(geometry, surface, { x = 0, y = 6, rotation = 0, gap = 0.04, curvature = 1 } = {}) {
  const pos = geometry.attributes.position, cos = Math.cos(rotation), sin = Math.sin(rotation);
  const S0 = new THREE.Vector3(), N0 = new THREE.Vector3(); surface.point(x, y, S0, N0);
  const up = new THREE.Vector3(); surface.point(x, y + 0.2, up); const Ty = up.sub(S0).normalize();
  const Tx = new THREE.Vector3().crossVectors(Ty, N0).normalize(); if (Tx.x < 0) Tx.negate();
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
/** Carga un modelo GLB por piezas. Devuelve la misma interfaz que createCap(). */
export async function loadGltfCap(url) {
  const gltf = await loader.loadAsync(url);
  const group = new THREE.Group(); group.name = 'gorra';
  const fabric = (side = THREE.DoubleSide) => new THREE.MeshPhysicalMaterial({ color: '#888', roughness: 0.9, sheen: 0.5, sheenRoughness: 0.6, sheenColor: new THREE.Color('#999'), side });
  const mats = {
    crown: crownMaterial(), visera: visorStitches(fabric(), '#ffffff'), bajo_visera: fabric(), boton: fabric(),
    malla: meshHoles(new THREE.MeshStandardMaterial({ color: '#eee', roughness: 0.95, side: THREE.DoubleSide })),
    forro: new THREE.MeshStandardMaterial({ color: '#ddd', roughness: 0.95, side: THREE.DoubleSide })
  };
  let front = null;
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse(o => {
    if (!o.isMesh) return;
    const name = o.material?.name || ''; const m = name === 'frente' || name === 'malla' ? mats.crown : mats[name] || mats.forro;
    const geo = o.geometry.clone(); geo.applyMatrix4(o.matrixWorld); // desempaca la cuantización de meshopt
    for (const k of Object.keys(geo.attributes)) { const a = geo.attributes[k]; if (a.normalized || !(a.array instanceof Float32Array)) { const f = new Float32Array(a.count * a.itemSize); for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f[i * a.itemSize + c] = a.getComponent(i, c); geo.setAttribute(k, new THREE.BufferAttribute(f, a.itemSize)); } }
    if (!geo.attributes._edge && geo.attributes._EDGE) geo.setAttribute('_edge', geo.attributes._EDGE);
    const mesh = new THREE.Mesh(geo, m); mesh.name = name; mesh.castShadow = true; mesh.receiveShadow = true;
    group.add(mesh); if (name === 'frente') front = mesh;
  });
  if (!front) throw new Error('El modelo no trae la pieza "frente".');
  const surface = frontSurface(front);
  function setColors(c) {
    mats.crown.userData.front.value.set(c.front); mats.crown.userData.mesh.value.set(c.mesh); mats.crown.sheenColor.set(c.front).lerp(new THREE.Color('#ffffff'), 0.4); mats.boton.color.set(c.button); mats.visera.color.set(c.visor); mats.bajo_visera.color.set(c.under);
    mats.forro.color.set(c.mesh).lerp(new THREE.Color('#d6d6d2'), 0.7);
    mats.visera.userData.thread.value.set(c.thread);
    for (const [m, col] of [[mats.visera, c.visor], [mats.bajo_visera, c.under], [mats.boton, c.button]]) m.sheenColor.set(col).lerp(new THREE.Color('#ffffff'), 0.35);
  }
  return { group, setColors, surface, materials: mats };
}
