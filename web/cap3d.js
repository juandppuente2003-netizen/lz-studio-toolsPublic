// LZ Studio Tools · Gorras 3D. Visor 3D de gorras con placa acrílica, vinil flock o vinil metálico.
import * as THREE from './box/vendor/three.module.min.js';
import { OrbitControls } from './vendor/three-addons/OrbitControls.js';
import { RoomEnvironment } from './vendor/three-addons/RoomEnvironment.js';
import { createCap, wrapOnCrown, CAP_PRESETS, sharedTextures } from './cap3d-model.js';
import { GLTF_CAPS, loadGltfCap, wrapOnSurface } from './cap3d-gltf.js';
import { loadLogo, patchOutline, patchTexture, patchGeometry, vinylTexture, vinylGeometry } from './cap3d-logo.js';
import { groupStudioNavigation } from './studio-navigation.js';
import './account/account-nav.js';

const $ = id => document.getElementById(id);
const status = (text, error = false) => { const s = $('capStatus'); s.textContent = text; s.classList.toggle('error', error); };

// ------------------------------- Menú -------------------------------
function menu(open) { $('moduleMenu').hidden = !open; $('menuBackdrop').hidden = !open; $('menuButton').setAttribute('aria-expanded', String(open)); if (open) $('menuClose').focus(); }
$('menuButton').onclick = () => menu($('moduleMenu').hidden); $('menuClose').onclick = () => menu(false); $('menuBackdrop').onclick = () => menu(false);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('moduleMenu').hidden) menu(false); });
try { groupStudioNavigation(); } catch { /* el menú sigue funcionando sin agrupar */ }

// ------------------------------- Escena -------------------------------
const wrap = $('capViewport');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
wrap.prepend(renderer.domElement); renderer.domElement.setAttribute('aria-label', 'Vista 3D de la gorra. Arrastra para girar, pellizca o usa la rueda para acercar.');

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.75;
const camera = new THREE.PerspectiveCamera(28, 1, 1, 500);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = 0.08; controls.minDistance = 18; controls.maxDistance = 110; controls.target.set(0, 4.5, 2.5); controls.enablePan = false;
const key = new THREE.DirectionalLight('#fff6ec', 1.7); key.position.set(16, 36, 28); key.castShadow = true;
key.shadow.mapSize.set(2048, 2048); Object.assign(key.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 5, far: 90 }); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.03; key.shadow.radius = 4;
scene.add(key);
const fill = new THREE.DirectionalLight('#dfe8ff', 0.5); fill.position.set(-25, 12, 10); scene.add(fill);
const rimLight = new THREE.DirectionalLight('#ffffff', 0.7); rimLight.position.set(-8, 20, -30); scene.add(rimLight);
scene.add(new THREE.HemisphereLight('#ffffff', '#8a8f96', 0.35));
const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.ShadowMaterial({ opacity: 0.2 }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -3.35; ground.receiveShadow = true; scene.add(ground);

const procedural = createCap();
let cap = procedural; scene.add(cap.group);
const colors = { ...CAP_PRESETS[0] };
cap.setColors(colors);
const capCache = new Map([['basica', procedural]]);
async function setModel(id) {
  let next = capCache.get(id);
  if (!next) {
    const info = GLTF_CAPS.find(c => c.id === id); if (!info) return;
    status('Cargando modelo de gorra…');
    try { next = await loadGltfCap(info.url); capCache.set(id, next); }
    catch (e) { console.error(e); status('No se pudo cargar el modelo. Se usa la gorra básica.', true); $('capModel').value = 'basica'; return; }
  }
  if (design) { cap.group.remove(design); }
  scene.remove(cap.group); cap = next; scene.add(cap.group); cap.setColors(colors);
  const box = new THREE.Box3().setFromObject(cap.group); ground.position.y = box.min.y - 0.02;
  $('capModelName').textContent = $('capModel').selectedOptions[0].textContent;
  buildDesign(); status('Modelo listo.');
}

// ------------------------------- Estado del diseño -------------------------------
const state = { finish: 'plate', width: 9, x: 0, y: 6.2, rotation: 0, thickness: 3, border: 1.5, borderColor: '#ffffff', curvature: 0.85, vinylOriginal: false, vinylColor: '#c9a646', flockOriginal: true, flockColor: '#151617' };
let logo = null, design = null;
const noise = sharedTextures.noiseBump(256, 90); noise.repeat.set(6, 6);

function disposeDesign() {
  if (!design) return; cap.group.remove(design);
  design.geometry.dispose(); for (const m of [].concat(design.material)) { m.map?.dispose(); m.dispose(); }
  design = null;
}
const wrapDesign = (g, o) => cap.surface ? wrapOnSurface(g, cap.surface, o) : wrapOnCrown(g, o);
function placement() { return { x: state.x, y: state.y, rotation: -state.rotation * Math.PI / 180, curvature: state.curvature }; }
function buildDesign() {
  disposeDesign(); if (!logo) return;
  if (state.finish === 'plate') {
    const t = state.thickness / 10, outline = patchOutline(logo, state.width, state.border / 10);
    if (!outline.loops.length) { status('No se pudo trazar el contorno de la placa. Prueba con un borde mayor.', true); return; }
    const geo = wrapDesign(patchGeometry(outline, t), { ...placement(), gap: 0.06 });
    const face = new THREE.MeshPhysicalMaterial({ map: patchTexture(logo, outline, state.borderColor), roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.2, metalness: 0 });
    const edge = new THREE.MeshPhysicalMaterial({ color: state.borderColor === 'none' ? '#f5f7f6' : state.borderColor, roughness: 0.22, clearcoat: 0.6, clearcoatRoughness: 0.1 });
    design = new THREE.Mesh(geo, [face, edge]);
    const pts = outline.loops.flat(), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    $('detectInfo').textContent = `Placa: ${outline.loops.length === 1 ? '1 pieza' : outline.loops.length + ' piezas'} · ${(Math.max(...xs) - Math.min(...xs)).toFixed(1)} × ${(Math.max(...ys) - Math.min(...ys)).toFixed(1)} cm con borde`;
  } else {
    const flock = state.finish === 'flock', th = flock ? 0.05 : 0.025;
    const solid = flock ? (state.flockOriginal ? null : state.flockColor) : (state.vinylOriginal ? null : state.vinylColor);
    const geo = wrapDesign(vinylGeometry(state.width, logo.aspect, th), { ...placement(), gap: 0.03 });
    const map = vinylTexture(logo, solid);
    const mat = flock
      ? new THREE.MeshPhysicalMaterial({ map, alphaTest: 0.45, roughness: 1, metalness: 0, sheen: 1, sheenRoughness: 0.42, sheenColor: new THREE.Color('#ffffff'), bumpMap: noise, bumpScale: 2.2, polygonOffset: true, polygonOffsetFactor: -2 })
      : new THREE.MeshPhysicalMaterial({ map, alphaTest: 0.45, roughness: 0.22, metalness: 1, clearcoat: 0.4, clearcoatRoughness: 0.15, bumpMap: noise, bumpScale: 0.25, polygonOffset: true, polygonOffsetFactor: -2 });
    if (!flock && !solid) mat.metalness = 0.75;
    design = new THREE.Mesh(geo, mat);
    $('detectInfo').textContent = `${state.width.toFixed(1)} × ${(state.width / logo.aspect).toFixed(1)} cm · ${flock ? 'vinil flock' : 'vinil metálico'}`;
  }
  design.name = 'diseño'; design.castShadow = true; design.receiveShadow = false; cap.group.add(design);
}
let rebuildTimer = 0;
const rebuild = (delay = 60) => { clearTimeout(rebuildTimer); rebuildTimer = setTimeout(() => { try { buildDesign(); } catch (e) { console.error(e); status(e.message || 'No se pudo aplicar el diseño.', true); } }, delay); };

// ------------------------------- Controles -------------------------------
async function useFile(file) {
  if (!file) return;
  if (file.size > 60 * 1024 * 1024) { status('El archivo supera 60 MB. Exporta el logo en PNG más ligero.', true); return; }
  status('Detectando el logo…');
  try {
    logo = await loadLogo(file, { removeBackground: $('removeBg').checked ? 'auto' : false });
    $('designName').textContent = file.name; $('clearDesign').hidden = false;
    const thumb = $('logoThumb'); thumb.hidden = false; const tg = thumb.getContext('2d'); const k = Math.min(thumb.width / logo.canvas.width, thumb.height / logo.canvas.height);
    tg.clearRect(0, 0, thumb.width, thumb.height); tg.drawImage(logo.canvas, (thumb.width - logo.canvas.width * k) / 2, (thumb.height - logo.canvas.height * k) / 2, logo.canvas.width * k, logo.canvas.height * k);
    buildDesign();
    status(logo.bgRemoved > 0.02 ? 'Logo detectado: se quitó el fondo sólido automáticamente.' : logo.hasAlpha ? 'Logo detectado con transparencia. Gira la gorra para revisarla.' : 'Logo cargado.');
  } catch (e) { console.error(e); status(e.message || 'No se pudo leer el archivo.', true); }
}
$('designFile').onchange = e => { useFile(e.target.files[0]); e.target.value = ''; };
$('removeBg').onchange = () => status('Vuelve a cargar el logo para aplicar este cambio.');
$('clearDesign').onclick = () => { logo = null; disposeDesign(); $('designName').textContent = 'Sin logo'; $('clearDesign').hidden = true; $('logoThumb').hidden = true; $('detectInfo').textContent = ''; status('Logo quitado.'); };
for (const ev of ['dragover', 'drop']) wrap.addEventListener(ev, e => { e.preventDefault(); if (ev === 'drop') useFile(e.dataTransfer.files[0]); });

function setFinish(f) {
  state.finish = f;
  for (const b of document.querySelectorAll('[data-finish]')) { const on = b.dataset.finish === f; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); }
  $('plateOptions').hidden = f !== 'plate'; $('vinylOptions').hidden = f === 'plate';
  $('vinylTitle').textContent = f === 'flock' ? 'Color del flock' : 'Color del metálico';
  $('vinylOriginal').checked = f === 'flock' ? state.flockOriginal : state.vinylOriginal;
  $('vinylColor').value = f === 'flock' ? state.flockColor : state.vinylColor;
  $('metalSwatches').hidden = f !== 'metal'; $('flockSwatches').hidden = f !== 'flock';
  rebuild(0);
}
for (const b of document.querySelectorAll('[data-finish]')) b.onclick = () => setFinish(b.dataset.finish);

const ranges = [['designWidth', 'width', v => v.toFixed(1) + ' cm'], ['designY', 'y', v => v.toFixed(1) + ' cm'], ['designX', 'x', v => v.toFixed(1) + ' cm'], ['designRotation', 'rotation', v => Math.round(v) + '°'], ['plateThickness', 'thickness', v => v.toFixed(1) + ' mm'], ['plateBorder', 'border', v => v.toFixed(1) + ' mm'], ['plateCurve', 'curvature', v => Math.round(v * 100) + ' %']];
for (const [id, k, fmt] of ranges) { const input = $(id), out = $(id + 'Out'); const sync = () => { state[k] = Number(input.value); out.textContent = fmt(state[k]); }; input.value = state[k]; sync(); input.oninput = () => { sync(); rebuild(); }; }
$('borderColor').onchange = e => { state.borderColor = e.target.value; rebuild(0); };
$('vinylOriginal').onchange = e => { state[state.finish === 'flock' ? 'flockOriginal' : 'vinylOriginal'] = e.target.checked; rebuild(0); };
$('vinylColor').oninput = e => { const k = state.finish === 'flock' ? 'flockColor' : 'vinylColor'; state[k] = e.target.value; state[state.finish === 'flock' ? 'flockOriginal' : 'vinylOriginal'] = false; $('vinylOriginal').checked = false; rebuild(); };
for (const b of document.querySelectorAll('[data-vinyl]')) { b.style.background = b.dataset.vinyl; b.onclick = () => { $('vinylColor').value = b.dataset.vinyl; $('vinylColor').dispatchEvent(new Event('input')); }; }
$('centerDesign').onclick = () => { Object.assign(state, { x: 0, y: 6.2, rotation: 0 }); for (const [id, k, fmt] of ranges) { $(id).value = state[k]; $(id + 'Out').textContent = fmt(state[k]); } rebuild(0); };

// Colores de la gorra
const parts = [['front', 'Frente'], ['mesh', 'Malla'], ['visor', 'Visera'], ['under', 'Bajo visera'], ['thread', 'Costuras'], ['button', 'Botón'], ['snap', 'Broche']];
const partGrid = $('partColors');
for (const [k, label] of parts) { const l = document.createElement('label'); l.className = 'cap-part'; l.innerHTML = `<input type="color" data-part="${k}"><span>${label}</span>`; partGrid.append(l); }
const syncParts = () => { for (const i of partGrid.querySelectorAll('input')) i.value = colors[i.dataset.part]; };
partGrid.addEventListener('input', e => { const k = e.target.dataset.part; if (!k) return; colors[k] = e.target.value; cap.setColors(colors); for (const b of document.querySelectorAll('.cap-preset')) b.classList.remove('active'); });
const presetRow = $('capPresets');
CAP_PRESETS.forEach((p, i) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'cap-preset' + (i === 0 ? ' active' : ''); b.title = p.name; b.setAttribute('aria-label', p.name); b.style.setProperty('--a', p.front); b.style.setProperty('--b', p.mesh); b.onclick = () => { Object.assign(colors, p); cap.setColors(colors); syncParts(); for (const x of presetRow.children) x.classList.toggle('active', x === b); }; presetRow.append(b); });
syncParts();

// Fondo y vistas
const backgrounds = { studio: ['#e6e8ea', '#c9cdd1'], white: ['#ffffff', '#f1f2f3'], dark: ['#26292d', '#0d0f11'], transparent: null };
function setBackground(v) { const b = backgrounds[v]; wrap.dataset.bg = v; wrap.style.background = b ? `radial-gradient(120% 90% at 50% 30%, ${b[0]}, ${b[1]})` : ''; ground.material.opacity = v === 'dark' ? 0.45 : 0.22; }
$('capBackground').onchange = e => setBackground(e.target.value); setBackground('studio');
const views = { front: [0, 7, 52], three: [34, 15, 40], side: [52, 8, 2], back: [0, 12, -50], top: [0, 52, 14] };
let tween = null;
function goView(v) { const to = new THREE.Vector3(...views[v]); tween = { from: camera.position.clone(), to, t: 0 }; for (const b of document.querySelectorAll('[data-view]')) b.classList.toggle('active', b.dataset.view === v); }
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => goView(b.dataset.view);
$('autoRotate').onchange = e => { controls.autoRotate = e.target.checked; controls.autoRotateSpeed = 2.2; };
camera.position.set(...views.three);

// ------------------------------- Render -------------------------------
function resize() { const r = wrap.getBoundingClientRect(); const w = Math.max(10, r.width), h = Math.max(10, r.height); renderer.setSize(w, h, false); renderer.domElement.style.width = w + 'px'; renderer.domElement.style.height = h + 'px'; camera.aspect = w / h; camera.fov = Math.min(55, 28 * Math.pow(Math.max(1, 1.15 / camera.aspect), 0.9)); camera.updateProjectionMatrix(); }
new ResizeObserver(resize).observe(wrap); resize();
renderer.setAnimationLoop(() => {
  if (tween) { tween.t = Math.min(1, tween.t + 0.045); const e = 1 - Math.pow(1 - tween.t, 3); camera.position.lerpVectors(tween.from, tween.to, e); if (tween.t >= 1) tween = null; }
  controls.update(); renderer.render(scene, camera);
});

// ------------------------------- Descargas -------------------------------
$('downloadPng').onclick = async () => {
  const size = Number($('exportSize').value) || 2048, r = wrap.getBoundingClientRect(), aspect = r.width / r.height;
  const w = aspect >= 1 ? size : Math.round(size * aspect), h = aspect >= 1 ? Math.round(size / aspect) : size;
  const prevRatio = renderer.getPixelRatio(); renderer.setPixelRatio(1); renderer.setSize(w, h, false);
  const bg = backgrounds[wrap.dataset.bg];
  if (bg) { const g = document.createElement('canvas').getContext('2d'); g.canvas.width = 2; g.canvas.height = 256; const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, bg[0]); gr.addColorStop(1, bg[1]); g.fillStyle = gr; g.fillRect(0, 0, 2, 256); const t = new THREE.CanvasTexture(g.canvas); t.colorSpace = THREE.SRGBColorSpace; scene.background = t; }
  renderer.render(scene, camera);
  const blob = await new Promise(res => renderer.domElement.toBlob(res, 'image/png'));
  scene.background?.dispose?.(); scene.background = null; renderer.setPixelRatio(prevRatio); resize();
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `gorra-3d_${state.finish}_${Date.now()}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  status(`Mockup descargado · ${w} × ${h} px.`);
};
const arLink = document.createElement('a');
if (arLink.relList?.supports?.('ar')) {
  $('arButton').hidden = false;
  $('arButton').onclick = async () => {
    status('Preparando el modelo para realidad aumentada…');
    try {
      const { USDZExporter } = await import('./vendor/three-addons/USDZExporter.js');
      const clone = cap.group.clone(); clone.scale.setScalar(0.01); clone.position.y = 0.034;
      const data = await new USDZExporter().parseAsync(clone, { quickLookCompatible: true });
      arLink.rel = 'ar'; arLink.href = URL.createObjectURL(new Blob([data], { type: 'model/vnd.usdz+zip' })); arLink.download = 'gorra-lz.usdz';
      if (!arLink.firstChild) arLink.append(document.createElement('img'));
      arLink.click(); status('Abriendo vista AR.');
    } catch (e) { console.error(e); status('No se pudo preparar la vista AR en este dispositivo.', true); }
  };
}
if (new URLSearchParams(location.search).has('debug')) window.__cap3d = { scene, cap, camera, get design() { return design; } };
for (const c of GLTF_CAPS) { const o = document.createElement('option'); o.value = c.id; o.textContent = c.name; $('capModel').prepend(o); }
$('capModel').value = GLTF_CAPS[0]?.id || 'basica';
$('capModel').onchange = e => setModel(e.target.value);
if (GLTF_CAPS[0]) setModel(GLTF_CAPS[0].id);
status('Gorra lista. Carga tu logo (PNG con transparencia, SVG o JPG con fondo liso).');
