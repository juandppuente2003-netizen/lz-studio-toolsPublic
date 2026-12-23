// LZ Studio Tools · Termos 3D. Termo de Meshy con uno o más diseños: grabado láser o DTF UV a color.
import * as THREE from './box/vendor/three.module.min.js';
import { OrbitControls } from './vendor/three-addons/OrbitControls.js';
import { RoomEnvironment } from './vendor/three-addons/RoomEnvironment.js';
import { GLTFLoader } from './vendor/three-addons/GLTFLoader.js';
import { MeshoptDecoder } from './vendor/three-addons/meshopt_decoder.module.js';
import { loadLogo } from './cap3d-logo.js';
import { setupRecolor } from './cap3d-gltf.js';
import { groupStudioNavigation } from './studio-navigation.js';
import { drawMark, bindMarkControls } from './lz-watermark.js';
import './account/account-nav.js';

const $ = id => document.getElementById(id);
const status = (text, error = false) => { const s = $('capStatus'); s.textContent = text; s.classList.toggle('error', error); };

// ------------------------------- Menú -------------------------------
function menu(open) { window.lzMenu?.(open); }
try { groupStudioNavigation(); } catch { /* el menú sigue funcionando sin agrupar */ }

// ------------------------------- Escena -------------------------------
const wrap = $('capViewport');
let recording = null;
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
wrap.prepend(renderer.domElement); renderer.domElement.setAttribute('aria-label', 'Vista 3D del termo. Arrastra para girar, pellizca o usa la rueda para acercar.');

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.85;
const camera = new THREE.PerspectiveCamera(26, 1, 1, 500);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = 0.08; controls.minDistance = 22; controls.maxDistance = 130; controls.enablePan = false;
const key = new THREE.DirectionalLight('#fff6ec', 1.6); key.position.set(18, 40, 30); key.castShadow = true;
key.shadow.mapSize.set(2048, 2048); Object.assign(key.shadow.camera, { left: -20, right: 20, top: 30, bottom: -10, near: 5, far: 100 }); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.03; key.shadow.radius = 4;
scene.add(key);
const fill = new THREE.DirectionalLight('#dfe8ff', 0.55); fill.position.set(-25, 14, 12); scene.add(fill);
const rim = new THREE.DirectionalLight('#ffffff', 0.8); rim.position.set(-8, 22, -30); scene.add(rim);
scene.add(new THREE.HemisphereLight('#ffffff', '#8a8f96', 0.35));
const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.ShadowMaterial({ opacity: 0.22 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);

// ------------------------------- Termos -------------------------------
const TUMBLERS = [{ id: 'termo-1', name: 'Termo térmico · negro', url: 'assets/termos/termo-1.glb?v=4', heightCm: 21 },
  { id: 'termo-2', name: 'Termo térmico · blanco', url: 'assets/termos/termo-2.glb?v=1', heightCm: 21 },
  { id: 'termo-3', name: 'Termo térmico · negro mate', url: 'assets/termos/termo-3.glb?v=1', heightCm: 21 },
  { id: 'termo-4', name: 'Termo térmico · negro liso', url: 'assets/termos/termo-4.glb?v=3', heightCm: 21, axis: true }];
for (const t of TUMBLERS) $('tumblerModel').append(new Option(t.name, t.id));
const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
let tumbler = null; // { group, profile, proxy, height }
const cache = new Map();

async function loadTumbler(info, heightCm) {
  if (!cache.has(info.id)) {
    const gltf = await loader.loadAsync(info.url, ev => { if (ev.total) $('capLoading').textContent = `Cargando termo… ${Math.round(ev.loaded / ev.total * 100)} %`; });
    const inner = gltf.scene, meshes = []; inner.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; meshes.push(o); } });
    inner.userData.recolor = setupRecolor(meshes, 3);
    cache.set(info.id, inner);
  }
  const inner = cache.get(info.id), group = new THREE.Group(); group.add(inner);
  inner.position.set(0, 0, 0); inner.scale.setScalar(1); inner.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  // axis: el modelo ya trae el eje del cuerpo en x=z=0 (la tapa o la pestaña no lo descentran).
  const k = heightCm / size.y, cx = info.axis ? 0 : c.x, cz = info.axis ? 0 : c.z; inner.scale.setScalar(k); inner.position.set(-cx * k, -box.min.y * k, -cz * k);
  group.updateMatrixWorld(true);
  const profile = measureProfile(group, heightCm);
  return { id: info.id, group, profile, height: heightCm, proxy: makeProxy(profile), recolor: inner.userData.recolor };
}

/** Radio del termo a cada altura: se mide con mapas de profundidad desde 4 lados (frente, atrás y costados). */
function measureProfile(group, H) {
  const N = 600, W = 16, R = 12, dy = H / (N - 1);
  const target = new THREE.WebGLRenderTarget(W, N, { type: THREE.FloatType });
  const mat = new THREE.ShaderMaterial({ side: THREE.DoubleSide, vertexShader: 'varying vec3 wp; void main(){ vec4 w = modelMatrix * vec4(position,1.0); wp = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }', fragmentShader: 'varying vec3 wp; void main(){ gl_FragColor = vec4(wp.z, 1.0, 0.0, 1.0); }' });
  const cam = new THREE.OrthographicCamera(-0.15, 0.15, H + dy / 2, -dy / 2, 0.1, 100); cam.position.set(0, 0, 50); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true); cam.updateProjectionMatrix();
  const temp = new THREE.Scene(), holder = group.parent; temp.add(group); temp.overrideMaterial = mat;
  const keep = group.rotation.y, prevTarget = renderer.getRenderTarget(), clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
  const buf = new Float32Array(W * N * 4), sums = new Float32Array(N), counts = new Uint16Array(N);
  renderer.setClearColor(0x000000, 0);
  for (let s = 0; s < 4; s++) {
    group.rotation.y = s * Math.PI / 2; group.updateMatrixWorld(true);
    renderer.setRenderTarget(target); renderer.clear(); renderer.render(temp, cam); renderer.readRenderTargetPixels(target, 0, 0, W, N, buf);
    for (let j = 0; j < N; j++) { let best = -1; for (let i = 0; i < W; i++) { const p = (j * W + i) * 4; if (buf[p + 1] > 0.5) best = Math.max(best, buf[p]); } if (best > 0 && best < R) { sums[j] += best; counts[j]++; } }
  }
  group.rotation.y = keep; group.updateMatrixWorld(true); renderer.setRenderTarget(prevTarget); renderer.setClearColor(clear, alpha);
  temp.overrideMaterial = null; temp.remove(group); if (holder) holder.add(group); target.dispose(); mat.dispose();
  let r = Array.from(sums, (v, j) => counts[j] ? v / counts[j] : NaN);
  // huecos: se llenan con el vecino medido; luego se suaviza un poco
  let last = r.find(v => !isNaN(v)) || 4; for (let j = 0; j < N; j++) { if (isNaN(r[j])) r[j] = last; else last = r[j]; }
  const sm = r.map((_, j) => { let a = 0, n = 0; for (let d = -4; d <= 4; d++) { const q = r[Math.min(N - 1, Math.max(0, j + d))]; a += q; n++; } return a / n; });
  const at = y => { const f = Math.min(N - 1, Math.max(0, y / dy)), j = Math.floor(f), t = f - j; return sm[j] * (1 - t) + sm[Math.min(N - 1, j + 1)] * t; };
  return { at, slope: y => (at(y + 0.15) - at(y - 0.15)) / 0.3, H };
}
/** Malla ligera (torno con el perfil) para arrastrar los diseños sin revisar el termo completo. */
function makeProxy(profile) {
  const pts = []; for (let y = 0; y <= profile.H; y += 0.25) pts.push(new THREE.Vector2(profile.at(y) + 0.03, y));
  const m = new THREE.Mesh(new THREE.LatheGeometry(pts, 96), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })); m.updateMatrixWorld(true); return m;
}

// ------------------------------- Color del termo
const tints = {}; let tintActive = 0;
const TINT_PALETTE = ['#111214', '#ffffff', '#8d9196', '#1b2a4a', '#2348a8', '#7fb3e0', '#c62828', '#e86aa0', '#f4b6c8', '#1f6b3a', '#8fc9a3', '#f2c230', '#e46a1c', '#6a3fa0', '#c8b48a', '#0f8a8a'];
function applyTint() { const r = tumbler?.recolor; if (!r) return; const t = tints[tumbler.id] || []; r.parts.forEach((_, i) => r.set(i, t[i] || null)); }
function setTint(i, v) { if (!tumbler?.recolor) return; (tints[tumbler.id] ||= [])[i] = v; tumbler.recolor.set(i, v); renderTint(); }
function renderTint() {
  const r = tumbler?.recolor, panel = $('tintPanel'); panel.hidden = !r; if (!r) return;
  const t = tints[tumbler.id] || []; if (tintActive >= r.parts.length) tintActive = 0;
  $('tintRows').replaceChildren(...r.parts.map((p, i) => {
    const row = document.createElement('div'); row.className = 'tint-row' + (i === tintActive ? ' active' : ''); row.tabIndex = 0; row.setAttribute('role', 'button'); row.setAttribute('aria-pressed', String(i === tintActive));
    row.innerHTML = `<span class="chip" style="background:${p.hex}"></span><span>Color ${i + 1} · ${Math.round(p.share * 100)} %${t[i] ? ' → nuevo' : ''}</span><input type="color" aria-label="Nuevo color para el color ${i + 1}" value="${t[i] || p.hex}"><button type="button" class="undo" aria-label="Dejar el color original" title="Original">↺</button>`;
    row.addEventListener('click', e => { if (e.target.closest('input,.undo')) return; tintActive = i; renderTint(); });
    row.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tintActive = i; renderTint(); } });
    const inp = row.querySelector('input'); inp.addEventListener('input', () => { tintActive = i; (tints[tumbler.id] ||= [])[i] = inp.value; tumbler.recolor.set(i, inp.value); }); inp.addEventListener('change', renderTint);
    row.querySelector('.undo').addEventListener('click', () => setTint(i, null));
    return row;
  }));
}
$('tintPalette').replaceChildren(...TINT_PALETTE.map(c => { const b = document.createElement('button'); b.type = 'button'; b.style.background = c; b.setAttribute('aria-label', `Usar ${c}`); b.addEventListener('click', () => setTint(tintActive, c)); return b; }));
$('tintReset').addEventListener('click', () => { if (!tumbler) return; tints[tumbler.id] = []; applyTint(); renderTint(); });

let loadingId = 0;
async function setTumbler(id) {
  const info = TUMBLERS.find(t => t.id === id) || TUMBLERS[0], my = ++loadingId;
  $('capLoading').hidden = false; $('capLoading').textContent = 'Cargando termo…';
  try {
    const next = await loadTumbler(info, Number($('tumblerHeight').value) || info.heightCm);
    if (my !== loadingId) return;
    if (tumbler) scene.remove(tumbler.group);
    tumbler = next; scene.add(tumbler.group); applyTint(); renderTint();
    controls.target.set(0, tumbler.height * 0.48, 0); goView(currentView, true);
    for (const L of layers) buildLayer(L);
    $('designY').max = String(Math.round(tumbler.height * 10) / 10);
    status(layers.length ? 'Termo listo.' : 'Termo listo. Agrega uno o más diseños.');
  } catch (e) { console.error(e); status('No se pudo cargar el termo: ' + e.message, true); }
  finally { if (my === loadingId) $('capLoading').hidden = true; }
}
$('tumblerModel').onchange = e => { const t = TUMBLERS.find(x => x.id === e.target.value); if (t) $('tumblerHeight').value = t.heightCm; setTumbler(e.target.value); };
$('tumblerHeight').onchange = () => setTumbler($('tumblerModel').value);

// ------------------------------- Diseños -------------------------------
const layers = []; let active = null, uid = 0;
const FINISHES = { laser: 'Grabado láser', dtf: 'DTF UV a color' };
const LASER_COLORS = { steel: { color: '#c9cdd1', metalness: 1, roughness: 0.34, name: 'acero' }, white: { color: '#f3f3f1', metalness: 0, roughness: 0.7, name: 'blanco' }, gold: { color: '#d4b16a', metalness: 1, roughness: 0.3, name: 'dorado' } };

/** Qué grabar por defecto: las partes oscuras si el diseño tiene trazos oscuros; si casi no tiene (logo blanco), toda la silueta. */
function laserDefault(logo) {
  const c = logo.canvas, k = Math.min(1, 256 / Math.max(c.width, c.height)), t = document.createElement('canvas'); t.width = Math.max(1, c.width * k | 0); t.height = Math.max(1, c.height * k | 0);
  const g = t.getContext('2d', { willReadFrequently: true }); g.drawImage(c, 0, 0, t.width, t.height); const d = g.getImageData(0, 0, t.width, t.height).data; let op = 0, dark = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 110) { op++; if (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] < 128) dark++; }
  return op && dark / op > 0.04 ? 'dark' : 'all';
}
/** Máscara del grabado: qué partes del diseño quita el láser. */
function laserMask(L) {
  const src = L.logo.canvas, w = src.width, h = src.height, c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(src, 0, 0); const img = g.getImageData(0, 0, w, h), d = img.data, thr = L.threshold * 255;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3], lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const on = a > 110 && (L.laserMode === 'all' || (L.laserMode === 'dark' ? lum < thr : lum >= thr));
    const v = on ? 255 : 0; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0); return c;
}
function materialFor(L) {
  if (L.finish === 'laser') {
    const t = new THREE.CanvasTexture(laserMask(L)); t.anisotropy = 8; const lc = LASER_COLORS[L.laserColor] || LASER_COLORS.steel;
    return new THREE.MeshPhysicalMaterial({ color: lc.color, metalness: lc.metalness, roughness: lc.roughness, alphaMap: t, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  }
  const t = new THREE.CanvasTexture(L.logo.canvas); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return new THREE.MeshPhysicalMaterial({ map: t, alphaTest: 0.45, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
}
/** Envuelve el diseño en el termo: el ancho se reparte alrededor (arco) y respeta lo angosto o ancho del termo a cada altura. */
function wrapGeometry(L) {
  const w = L.width, h = w / L.logo.aspect, seg = 64, g = new THREE.PlaneGeometry(w, h, seg, Math.max(8, Math.round(seg * h / w)));
  const p = g.attributes.position, n = g.attributes.normal, rot = -L.rotation * Math.PI / 180, cr = Math.cos(rot), sr = Math.sin(rot), th0 = L.angle * Math.PI / 180;
  const off = L.finish === 'laser' ? 0.004 : 0.02, P = tumbler.profile;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), u = x * cr - y * sr, v = x * sr + y * cr;
    const yy = Math.max(0.05, Math.min(P.H - 0.05, L.y + v)), r = P.at(yy) + off, th = th0 + u / r, s = Math.sin(th), c = Math.cos(th);
    p.setXYZ(i, r * s, yy, r * c);
    const nv = new THREE.Vector3(s, -P.slope(yy), c).normalize(); n.setXYZ(i, nv.x, nv.y, nv.z);
  }
  p.needsUpdate = true; n.needsUpdate = true; g.computeBoundingSphere(); return g;
}
function buildLayer(L, rematerial = true) {
  if (!tumbler) return;
  const geo = wrapGeometry(L);
  if (!L.mesh) { L.mesh = new THREE.Mesh(geo, materialFor(L)); L.mesh.castShadow = false; L.mesh.renderOrder = 2; scene.add(L.mesh); return; }
  L.mesh.geometry.dispose(); L.mesh.geometry = geo;
  if (rematerial) { const m = L.mesh.material; m.map?.dispose(); m.alphaMap?.dispose(); m.dispose(); L.mesh.material = materialFor(L); }
}
let placeQueued = false;
const queuePlace = () => { if (placeQueued || !active) return; placeQueued = true; requestAnimationFrame(() => { placeQueued = false; if (active) buildLayer(active, false); syncSliders(); }); };

const angleFree = () => { const used = layers.map(l => l.angle); for (const a of [0, 180, 90, -90, 45, -45, 135, -135]) if (!used.some(u => Math.abs(u - a) < 20)) return a; return 0; };
async function addFiles(files) {
  for (const file of files) {
    try {
      status(`Leyendo ${file.name}…`);
      const logo = await loadLogo(file, { removeBackground: $('removeBg').checked ? 'auto' : false });
      const H = tumbler?.height || 21, L = { id: ++uid, name: file.name, logo, finish: $('defaultFinish')?.value || 'laser', laserMode: laserDefault(logo), threshold: 0.5, laserColor: 'steel', width: 7, y: Math.round(H * 0.56 * 10) / 10, angle: angleFree(), rotation: 0, mesh: null };
      if (L.width / logo.aspect > H * 0.5) L.width = Math.round(H * 0.5 * logo.aspect * 10) / 10;
      layers.push(L); buildLayer(L); select(L);
    } catch (e) { console.error(e); status(`No se pudo leer ${file.name}: ${e.message}`, true); }
  }
  renderList();
  if (active) { goAngle(active.angle); status(`${layers.length} ${layers.length === 1 ? 'diseño' : 'diseños'} en el termo. Arrastra cada uno para moverlo.`); }
}
$('designFile').onchange = e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) addFiles(files); };

function thumbOf(L) { const c = document.createElement('canvas'); c.width = c.height = 56; const g = c.getContext('2d'), s = Math.min(56 / L.logo.canvas.width, 56 / L.logo.canvas.height); g.drawImage(L.logo.canvas, (56 - L.logo.canvas.width * s) / 2, (56 - L.logo.canvas.height * s) / 2, L.logo.canvas.width * s, L.logo.canvas.height * s); return c; }
function renderList() {
  const list = $('layerList'); list.innerHTML = '';
  for (const L of layers) {
    const li = document.createElement('li'); li.className = 'layer' + (L === active ? ' active' : ''); li.tabIndex = 0;
    li.append(thumbOf(L)); const t = document.createElement('div'); t.className = 'layer-text'; t.innerHTML = `<strong></strong><small>${FINISHES[L.finish]}</small>`; t.querySelector('strong').textContent = L.name; li.append(t);
    const del = document.createElement('button'); del.type = 'button'; del.className = 'layer-del'; del.textContent = '×'; del.setAttribute('aria-label', `Quitar ${L.name}`);
    del.onclick = ev => { ev.stopPropagation(); removeLayer(L); }; li.append(del);
    li.onclick = () => { select(L); goAngle(L.angle); }; li.onkeydown = ev => { if (ev.key === 'Enter') li.click(); };
    list.append(li);
  }
  $('layerEmpty').hidden = layers.length > 0; $('layerPanels').hidden = !active;
}
function removeLayer(L) {
  const i = layers.indexOf(L); if (i < 0) return; layers.splice(i, 1);
  if (L.mesh) { scene.remove(L.mesh); L.mesh.geometry.dispose(); L.mesh.material.map?.dispose(); L.mesh.material.alphaMap?.dispose(); L.mesh.material.dispose(); }
  if (active === L) active = layers[layers.length - 1] || null; renderList(); syncUI(); status(layers.length ? `${L.name} quitado.` : 'Sin diseños. Agrega uno o más.');
}
function select(L) { active = L; renderList(); syncUI(); }

// ------------------------------- Controles del diseño activo -------------------------------
const ranges = [['designWidth', 'width', v => v.toFixed(1) + ' cm'], ['designY', 'y', v => v.toFixed(1) + ' cm'], ['designAngle', 'angle', v => Math.round(v) + '°'], ['designRotation', 'rotation', v => Math.round(v) + '°'], ['laserThreshold', 'threshold', v => Math.round(v * 100) + ' %']];
function syncSliders() { if (!active) return; for (const [id, k, fmt] of ranges) { $(id).value = active[k]; $(id + 'Out').textContent = fmt(active[k]); } }
for (const [id, k, fmt] of ranges) $(id).oninput = () => { if (!active) return; active[k] = Number($(id).value); $(id + 'Out').textContent = fmt(active[k]); if (k === 'threshold') { clearTimeout(active.t); const L = active; L.t = setTimeout(() => buildLayer(L), 120); } else queuePlace(); };
function syncUI() {
  $('layerPanels').hidden = !active; if (!active) return;
  for (const b of document.querySelectorAll('[data-finish]')) { const on = b.dataset.finish === active.finish; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); }
  $('laserOptions').hidden = active.finish !== 'laser'; $('dtfOptions').hidden = active.finish !== 'dtf';
  $('laserMode').value = active.laserMode; $('laserColor').value = active.laserColor; $('laserThresholdRow').hidden = active.laserMode === 'all';
  $('activeName').textContent = active.name; syncSliders();
}
for (const b of document.querySelectorAll('[data-finish]')) b.onclick = () => { if (!active) return; active.finish = b.dataset.finish; buildLayer(active); renderList(); syncUI(); };
$('laserMode').onchange = e => { if (!active) return; active.laserMode = e.target.value; buildLayer(active); syncUI(); };
$('laserColor').onchange = e => { if (!active) return; active.laserColor = e.target.value; buildLayer(active); };
const wrapDeg = a => ((a + 180) % 360 + 360) % 360 - 180;
for (const b of document.querySelectorAll('[data-rot]')) b.onclick = () => { if (!active) return; const d = Number(b.dataset.rot); active.rotation = d === 0 ? 0 : wrapDeg(Math.round(active.rotation + d)); queuePlace(); };
for (const b of document.querySelectorAll('[data-angle]')) b.onclick = () => { if (!active) return; active.angle = Number(b.dataset.angle); queuePlace(); goAngle(active.angle); };

// ------------------------------- Arrastrar, escalar y girar -------------------------------
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), pointers = new Map(); let gesture = null;
function hit(ev, objects) { const r = renderer.domElement.getBoundingClientRect(); ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera); return ray.intersectObjects(objects, false)[0] || null; }
const surfaceAt = ev => { if (!tumbler) return null; const h = hit(ev, [tumbler.proxy]); if (!h) return null; return { angle: Math.atan2(h.point.x, h.point.z) * 180 / Math.PI, y: h.point.y }; };
wrap.addEventListener('pointerdown', ev => {
  if (!layers.length) return;
  pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  if (gesture) { if (pointers.size === 2) { const [a, b] = [...pointers.values()]; gesture.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), ang: Math.atan2(b.y - a.y, b.x - a.x), width: active.width, rot: active.rotation }; } ev.stopPropagation(); return; }
  const h = hit(ev, layers.map(l => l.mesh).filter(Boolean)); if (!h) { pointers.delete(ev.pointerId); return; }
  const L = layers.find(l => l.mesh === h.object); if (L !== active) select(L);
  const s = surfaceAt(ev) || { angle: L.angle, y: L.y };
  gesture = { offA: wrapDeg(s.angle - L.angle), offY: s.y - L.y };
  controls.enabled = false; renderer.domElement.setPointerCapture?.(ev.pointerId); ev.stopPropagation(); ev.preventDefault();
}, true);
wrap.addEventListener('pointermove', ev => {
  if (!gesture || !pointers.has(ev.pointerId)) return;
  pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  if (gesture.pinch && pointers.size >= 2) {
    const [a, b] = [...pointers.values()], dist = Math.hypot(a.x - b.x, a.y - b.y), ang = Math.atan2(b.y - a.y, b.x - a.x);
    active.width = Math.max(1, Math.min(24, gesture.pinch.width * dist / gesture.pinch.dist)); active.rotation = wrapDeg(gesture.pinch.rot + (ang - gesture.pinch.ang) * 180 / Math.PI); queuePlace(); return;
  }
  const s = surfaceAt(ev); if (!s) return;
  active.angle = wrapDeg(s.angle - gesture.offA); active.y = Math.max(0.5, Math.min(tumbler.height - 0.5, s.y - gesture.offY)); queuePlace();
}, true);
const endGesture = ev => { pointers.delete(ev.pointerId); if (gesture && pointers.size === 0) { gesture = null; controls.enabled = true; } else if (gesture) gesture.pinch = null; };
wrap.addEventListener('pointerup', endGesture, true); wrap.addEventListener('pointercancel', endGesture, true);
wrap.addEventListener('wheel', ev => {
  const h = layers.length ? hit(ev, layers.map(l => l.mesh).filter(Boolean)) : null; if (!h) return;
  const L = layers.find(l => l.mesh === h.object); if (L !== active) select(L);
  ev.preventDefault(); ev.stopPropagation();
  if (ev.shiftKey || ev.altKey) active.rotation = wrapDeg(active.rotation + Math.sign(ev.deltaY || ev.deltaX) * 3);
  else active.width = Math.max(1, Math.min(24, active.width * (ev.deltaY > 0 ? 0.96 : 1.04)));
  queuePlace();
}, { capture: true, passive: false });

// ------------------------------- Vistas y fondo -------------------------------
const views = { front: [0, 0.18, 1], three: [0.62, 0.3, 0.78], side: [1, 0.15, 0], back: [0, 0.18, -1], top: [0, 1, 0.25] };
let currentView = 'three', tween = null;
const viewDist = () => (tumbler?.height || 21) * 2.9;
function viewVec(v) { return new THREE.Vector3(...views[v]).normalize().multiplyScalar(viewDist()); }
function goView(v, instant = false) { currentView = v; const to = viewVec(v).add(controls.target); if (instant) camera.position.copy(to); else tween = { from: camera.position.clone(), to, t: 0 }; for (const b of document.querySelectorAll('[data-view]')) b.classList.toggle('active', b.dataset.view === v); }
/** Gira la cámara para ver de frente el ángulo dado del termo. */
function goAngle(a) { const r = a * Math.PI / 180, to = new THREE.Vector3(Math.sin(r), 0.22, Math.cos(r)).normalize().multiplyScalar(viewDist()).add(controls.target); tween = { from: camera.position.clone(), to, t: 0 }; }
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => goView(b.dataset.view);
const backgrounds = { studio: ['#e6e8ea', '#c9cdd1'], white: ['#ffffff', '#f1f2f3'], dark: ['#26292d', '#0d0f11'], transparent: null };
function setBackground(k) { wrap.dataset.bg = k; const b = backgrounds[k]; wrap.style.background = b ? `linear-gradient(180deg, ${b[0]}, ${b[1]})` : 'repeating-conic-gradient(#d9dcdf 0 25%, #f2f3f4 0 50%) 0 0/22px 22px'; }
$('capBackground').onchange = e => setBackground(e.target.value); setBackground('studio');
$('autoRotate').onchange = e => { controls.autoRotate = e.target.checked; controls.autoRotateSpeed = 2.2; };

function resize() { if (recording) return; const r = wrap.getBoundingClientRect(); const w = Math.max(10, r.width), h = Math.max(10, r.height); renderer.setSize(w, h, false); renderer.domElement.style.width = w + 'px'; renderer.domElement.style.height = h + 'px'; camera.aspect = w / h; camera.fov = Math.min(55, 26 * Math.pow(Math.max(1, 0.9 / camera.aspect), 0.9)); camera.updateProjectionMatrix(); }
new ResizeObserver(resize).observe(wrap); resize();
renderer.setAnimationLoop(() => {
  if (recording?.offline) return; // el video cuadro por cuadro dibuja por su cuenta
  if (recording) {
    const t = Math.max(0, Math.min(1, (performance.now() - recording.start) / recording.dur)), a = recording.a0 + recording.angle(t);
    camera.position.set(controls.target.x + Math.sin(a) * recording.r, recording.y, controls.target.z + Math.cos(a) * recording.r); camera.lookAt(controls.target);
    renderer.render(scene, camera); recording.frame(); if (t >= 1) recording.stop(); return;
  }
  if (tween) { tween.t = Math.min(1, tween.t + 0.045); const e = 1 - Math.pow(1 - tween.t, 3); camera.position.lerpVectors(tween.from, tween.to, e); if (tween.t >= 1) tween = null; }
  controls.update(); renderer.render(scene, camera);
});

// ------------------------------- Descargas -------------------------------
function bgTexture() { const bg = backgrounds[wrap.dataset.bg]; if (!bg) return null; const g = document.createElement('canvas').getContext('2d'); g.canvas.width = 2; g.canvas.height = 256; const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, bg[0]); gr.addColorStop(1, bg[1]); g.fillStyle = gr; g.fillRect(0, 0, 2, 256); const t = new THREE.CanvasTexture(g.canvas); t.colorSpace = THREE.SRGBColorSpace; return t; }
function renderSize(w, h) { const prev = renderer.getPixelRatio(); renderer.setPixelRatio(1); renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = Math.min(55, 26 * Math.pow(Math.max(1, 0.9 / camera.aspect), 0.9)); camera.updateProjectionMatrix(); return () => { renderer.setPixelRatio(prev); resize(); }; }
const saveBlob = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 8000); };
$('downloadPng').onclick = async () => {
  const size = Number($('exportSize').value) || 2048, r = wrap.getBoundingClientRect(), aspect = r.width / r.height;
  const w = aspect >= 1 ? size : Math.round(size * aspect), h = aspect >= 1 ? Math.round(size / aspect) : size;
  const restore = renderSize(w, h); scene.background = bgTexture(); renderer.render(scene, camera);
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(renderer.domElement, 0, 0, w, h); drawMark(g, w, h);
  scene.background?.dispose?.(); scene.background = null; restore();
  saveBlob(await new Promise(res => c.toBlob(res, 'image/png')), `termo-3d_${Date.now()}.png`); status(`Mockup descargado · ${w} × ${h} px.`);
};
function spinCurve(speed) { const T = Math.PI * 2, ease = t => t * t * (3 - 2 * t); if (speed === 'lenta') return t => (ease(t) - 0.5) * Math.PI; if (speed === 'rapida') return t => t * T * 2; if (speed === 'vaiven') return t => Math.sin(t * T) * 0.75; return t => t * T; }
// El módulo del MP4 se carga desde antes para que «Grabar» arranque sin pausa.
let muxerModule = null; const loadMuxer = () => (muxerModule ||= import('./vendor/mp4-muxer.mjs'));
if (window.VideoEncoder) (window.requestIdleCallback || setTimeout)(() => loadMuxer().catch(() => { muxerModule = null; }));
/** Espera al siguiente cuadro de pantalla a partir del momento indicado (si la pestaña está oculta, no espera a la pantalla). */
const frameAt = at => new Promise(res => { const tick = () => { if (document.hidden) return setTimeout(res, 0); if (performance.now() >= at - 4) return res(); requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
/** Video cuadro por cuadro (WebCodecs): 30 cuadros por segundo exactos, aunque la computadora tarde en dibujar cada uno. */
async function recordFrames() {
  const vertical = $('videoFormat').value === 'vertical', r = wrap.getBoundingClientRect(), W = vertical ? 1080 : 1920, H = vertical ? 1920 : Math.round(1920 * Math.min(1, r.height / r.width) / 2) * 2;
  const fps = 30, seconds = Math.max(3, Math.min(6, Number($('videoSeconds').value) || 5)), N = Math.round(seconds * fps);
  let config = null;
  for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.640033']) {
    const c = { codec, width: W, height: H, bitrate: 12e6, framerate: fps, avc: { format: 'avc' } };
    try { if ((await VideoEncoder.isConfigSupported(c)).supported) { config = c; break; } } catch { /* siguiente */ }
  }
  if (!config) throw new Error('sin codificador H.264');
  status('Preparando video…'); $('recordVideo').disabled = true;
  const { Muxer, ArrayBufferTarget } = await loadMuxer();
  const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H, frameRate: fps }, fastStart: 'in-memory' });
  let failed = null;
  const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => { failed = e; } });
  enc.configure(config);
  const comp = document.createElement('canvas'); comp.width = W; comp.height = H; const cg = comp.getContext('2d');
  const restore = renderSize(W, H); scene.background = bgTexture();
  const camStart = camera.position.clone(), off = camStart.clone().sub(controls.target), a0 = Math.atan2(off.x, off.z), rad = Math.hypot(off.x, off.z), y = camStart.y;
  const speed = $('videoSpeed').value, spin = spinCurve(speed), loops = speed !== 'lenta';
  const cv = renderer.domElement, fitPrev = cv.style.objectFit; cv.style.objectFit = 'contain'; // la vista no se estira (video vertical)
  recording = { offline: true }; controls.enabled = false; $('recordVideo').disabled = true; $('recordVideo').textContent = 'Grabando…';
  try {
    // Cada cuadro se dibuja en un cuadro de pantalla y a su hora: la vista gira en vivo al ritmo del video
    // (si la computadora es más lenta, gira más despacio pero parejo; el video sale igual a 30 cuadros por segundo).
    // El primer cuadro arranca el codificador (puede tardar): se espera ahí, en la pose inicial, y el reloj empieza después.
    // Si la computadora se atrasa, el reloj se recorre: nunca gira de golpe para alcanzar.
    let t0 = 0;
    for (let i = 0; i < N; i++) {
      if (i === 1) { await enc.flush(); t0 = performance.now() - 1000 / fps; }
      if (i >= 1) { const late = performance.now() - (t0 + i * 1000 / fps); if (late > 50) t0 += late; await frameAt(t0 + i * 1000 / fps); }
      if (failed) throw failed;
      const t = loops ? i / N : i / (N - 1), a = a0 + spin(t);
      camera.position.set(controls.target.x + Math.sin(a) * rad, y, controls.target.z + Math.cos(a) * rad); camera.lookAt(controls.target);
      renderer.render(scene, camera);
      if (!scene.background) { cg.fillStyle = '#fff'; cg.fillRect(0, 0, W, H); }
      cg.drawImage(renderer.domElement, 0, 0, W, H); drawMark(cg, W, H);
      const frame = new VideoFrame(comp, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
      enc.encode(frame, { keyFrame: i % (fps * 2) === 0 }); frame.close();
      while (enc.encodeQueueSize > 8) await new Promise(res => setTimeout(res, 2));
      if (i % 6 === 0) status(`Grabando video… ${Math.round(i / N * 100)} %`);
    }
    await enc.flush(); if (failed) throw failed; muxer.finalize();
    saveBlob(new Blob([muxer.target.buffer], { type: 'video/mp4' }), `termo-3d_${Date.now()}.mp4`); status(`Video descargado · ${seconds} s a ${fps} cuadros por segundo.`);
  } finally {
    try { enc.close(); } catch { /* ya cerrado */ }
    cv.style.objectFit = fitPrev; recording = null; camera.position.copy(camStart); camera.lookAt(controls.target);
    scene.background?.dispose?.(); scene.background = null; restore(); controls.enabled = true; $('recordVideo').disabled = false; $('recordVideo').textContent = 'Grabar video girando';
  }
}
$('recordVideo').onclick = async () => {
  if (recording) return;
  if (window.VideoEncoder && window.VideoFrame) {
    try { await recordFrames(); return; } catch (e) { console.warn('Video cuadro por cuadro no disponible, se usa la grabación en tiempo real:', e); }
  }
  const probe = document.createElement('canvas'); if (!window.MediaRecorder || !probe.captureStream) { status('Este navegador no permite grabar video. Prueba con Chrome o Safari actualizado.', true); return; }
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'], type = types.find(t => MediaRecorder.isTypeSupported(t)) || '';
  const vertical = $('videoFormat').value === 'vertical', r = wrap.getBoundingClientRect(), W = vertical ? 1080 : 1920, H = vertical ? 1920 : Math.round(1920 * Math.min(1, r.height / r.width) / 2) * 2;
  const comp = document.createElement('canvas'); comp.width = W; comp.height = H; const cg = comp.getContext('2d'); comp.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:2147483647'; document.body.append(comp);
  const restore = renderSize(W, H); scene.background = bgTexture();
  // Chrome reciente solo manda un cuadro si el lienzo no se ve en pantalla: pedimos cada cuadro a mano.
  let stream = comp.captureStream(0), track = stream.getVideoTracks()[0]; if (!track?.requestFrame) { stream = comp.captureStream(30); track = null; }
  const rec = new MediaRecorder(stream, { mimeType: type || undefined, videoBitsPerSecond: 12e6 }), chunks = [];
  rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  const camStart = camera.position.clone();
  rec.onstop = () => { camera.position.copy(camStart); camera.lookAt(controls.target); comp.remove(); scene.background?.dispose?.(); scene.background = null; restore(); controls.enabled = true; $('recordVideo').disabled = false; $('recordVideo').textContent = 'Grabar video girando'; if (chunks.reduce((n, c) => n + c.size, 0) < 2000) { status('El navegador no pudo grabar el video. Actualiza el navegador o prueba con Chrome o Safari.', true); return; } saveBlob(new Blob(chunks, { type: rec.mimeType || 'video/webm' }), `termo-3d_${Date.now()}.${(rec.mimeType || '').includes('mp4') ? 'mp4' : 'webm'}`); status('Video descargado.'); };
  const seconds = Math.max(3, Math.min(6, Number($('videoSeconds').value) || 5)), off = camera.position.clone().sub(controls.target);
  recording = { start: performance.now() + 150, dur: seconds * 1000, angle: spinCurve($('videoSpeed').value), a0: Math.atan2(off.x, off.z), r: Math.hypot(off.x, off.z), y: camera.position.y,
    frame() { if (!scene.background) { cg.fillStyle = '#fff'; cg.fillRect(0, 0, W, H); } cg.drawImage(renderer.domElement, 0, 0, W, H); drawMark(cg, W, H); track?.requestFrame(); },
    stop() { recording = null; setTimeout(() => rec.stop(), 150); } };
  controls.enabled = false; $('recordVideo').disabled = true; $('recordVideo').textContent = 'Grabando…'; rec.start(); status(`Grabando ${seconds} s…`);
};
bindMarkControls($('markOn'), $('markText'));
if (new URLSearchParams(location.search).has('debug')) window.__termo = { THREE, scene, camera, renderer, get tumbler() { return tumbler; }, layers };
setTumbler(TUMBLERS[0].id);
