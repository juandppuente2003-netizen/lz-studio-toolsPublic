// LZ Studio Tools · Gorras 3D. Visor 3D de gorras con placa acrílica, vinil flock o vinil metálico.
import * as THREE from './box/vendor/three.module.min.js';
import { OrbitControls } from './vendor/three-addons/OrbitControls.js';
import { RoomEnvironment } from './vendor/three-addons/RoomEnvironment.js';
import { createCap, wrapOnCrown, CAP_PRESETS, sharedTextures } from './cap3d-model.js';
import { GLTF_CAPS, loadGltfCap, wrapOnSurface } from './cap3d-gltf.js';
import { loadLogo, patchOutline, patchTexture, patchGeometry, vinylTexture, vinylGeometry } from './cap3d-logo.js';
import { groupStudioNavigation } from './studio-navigation.js';
import { drawMark, markSettings, bindMarkControls } from './lz-watermark.js';
import './account/account-nav.js';

const $ = id => document.getElementById(id);
const status = (text, error = false) => { const s = $('capStatus'); s.textContent = text; s.classList.toggle('error', error); };

// ------------------------------- Menú -------------------------------
function menu(open) { window.lzMenu?.(open); }
try { groupStudioNavigation(); } catch { /* el menú sigue funcionando sin agrupar */ }

// ------------------------------- Escena -------------------------------
const wrap = $('capViewport');
let recording = null; // grabación de video en curso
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
let loadingModel = 0;
/** Libera la memoria de video de un modelo que ya no se ve (se vuelve a subir solo si regresas a él).
 *  Cada gorra de Meshy trae texturas 4K: tenerlas todas en la GPU puede dejar sin memoria a la placa. */
function releaseGpu(group) {
  const mine = new Set(allDesigns());
  group.traverse(o => {
    if (!o.isMesh || mine.has(o)) return;
    o.geometry?.dispose();
    for (const m of [].concat(o.material || [])) { for (const v of Object.values(m)) if (v?.isTexture) v.dispose(); m.dispose(); }
  });
}
async function setModel(id) {
  let next = capCache.get(id); const ticket = ++loadingModel;
  if (!next) {
    const info = GLTF_CAPS.find(c => c.id === id); if (!info) return;
    const pct = f => `${Math.round(f * 100)} %`;
    $('capLoading').hidden = false; $('capLoading').textContent = 'Cargando gorra…';
    // 1) Versión ligera (menos de 4 MB) para ver y acomodar el logo de inmediato.
    if (info.lite) {
      try { const lite = await loadGltfCap({ ...info, url: info.lite }, f => { $('capLoading').textContent = `Cargando vista rápida… ${pct(f)}`; }, renderer); lite.textured = true; lite.lite = true; lite.id = id; if (ticket !== loadingModel) return; showCap(lite); status('Vista rápida lista. Cargando la gorra en calidad completa…'); }
      catch (e) { console.warn('Vista rápida no disponible', e); }
    }
    // 2) Calidad completa: reemplaza a la ligera en cuanto termina, sin mover el logo.
    try { next = await loadGltfCap(info, f => { $('capLoading').textContent = `${info.lite ? 'Calidad completa' : 'Cargando gorra'}… ${pct(f)}`; }, renderer); next.textured = true; next.id = id; capCache.set(id, next); }
    catch (e) { console.error(e); $('capLoading').hidden = true; status(cap.lite ? 'No se pudo cargar la calidad completa; sigues con la vista rápida.' : 'No se pudo cargar el modelo. Revisa tu conexión e intenta de nuevo.', true); return; }
  }
  if (ticket !== loadingModel) return;
  $('capLoading').hidden = true;
  showCap(next);
}
/** Pone una gorra en la escena y vuelve a pegar los logos de las tres zonas. */
function showCap(next) {
  const placed = allDesigns(); for (const d of placed) cap.group.remove(d);
  const prev = cap; scene.remove(cap.group); cap = next; if (prev !== next && prev.textured) releaseGpu(prev.group); scene.add(cap.group); cap.setColors(colors);
  const box = new THREE.Box3().setFromObject(cap.group); ground.position.y = box.min.y - 0.02;
  controls.target.set(0, (box.min.y + box.max.y) / 2 - 0.5, (box.min.z + box.max.z) / 2 + 1);
  $('capColorsPanel').hidden = !!cap.textured; applyTint(); renderTint();
  $('capModelName').textContent = $('capModel').selectedOptions[0]?.textContent || 'Gorra';
  for (const d of placed) cap.group.add(d);
  if (!cap.sides && zoneKey !== 'front') { saveZone(); loadZone('front'); }
  eachZone(() => buildDesign()); syncZoneUI(false);
  if (!next.lite) status(logo ? 'Modelo listo. Arrastra el logo para moverlo.' : 'Modelo listo. Carga tu logo.');
}

// ------------------------------- Color a tu gusto
const tints = {};            // por modelo: lista de colores elegidos (null = original)
let tintActive = 0;
const TINT_PALETTE = ['#111214', '#ffffff', '#8d9196', '#1b2a4a', '#2348a8', '#c62828', '#1f6b3a', '#6b4a2b', '#c8b48a', '#e86aa0', '#f2c230', '#6a3fa0', '#0f8a8a', '#e46a1c', '#3c3f44', '#7a1f2b'];
function applyTint() { const r = cap.recolor; if (!r) return; const t = tints[cap.id] || []; r.parts.forEach((_, i) => r.set(i, t[i] || null)); }
function setTint(i, v) { if (!cap.recolor || !cap.id) return; (tints[cap.id] ||= [])[i] = v; cap.recolor.set(i, v); renderTint(); }
function renderTint() {
  const r = cap.recolor, panel = $('capTintPanel'); panel.hidden = !r; if (!r) return;
  const t = tints[cap.id] || []; if (tintActive >= r.parts.length) tintActive = 0;
  $('tintRows').replaceChildren(...r.parts.map((p, i) => {
    const row = document.createElement('div'); row.className = 'tint-row' + (i === tintActive ? ' active' : ''); row.tabIndex = 0; row.setAttribute('role', 'button'); row.setAttribute('aria-pressed', String(i === tintActive));
    row.innerHTML = `<span class="chip" style="background:${p.hex}"></span><span>Color ${i + 1} · ${Math.round(p.share * 100)} %${t[i] ? ' → nuevo' : ''}</span><input type="color" aria-label="Nuevo color para el color ${i + 1}" value="${t[i] || p.hex}"><button type="button" class="undo" aria-label="Dejar el color original" title="Original">↺</button>`;
    row.addEventListener('click', e => { if (e.target.closest('input,.undo')) return; tintActive = i; renderTint(); });
    row.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tintActive = i; renderTint(); } });
    const inp = row.querySelector('input'); inp.addEventListener('input', () => { tintActive = i; (tints[cap.id] ||= [])[i] = inp.value; cap.recolor.set(i, inp.value); }); inp.addEventListener('change', renderTint);
    row.querySelector('.undo').addEventListener('click', () => setTint(i, null));
    return row;
  }));
}
$('tintPalette').replaceChildren(...TINT_PALETTE.map(c => { const b = document.createElement('button'); b.type = 'button'; b.style.background = c; b.setAttribute('aria-label', `Usar ${c}`); b.addEventListener('click', () => setTint(tintActive, c)); return b; }));
$('tintReset').addEventListener('click', () => { if (!cap.id) return; tints[cap.id] = []; applyTint(); renderTint(); });

// ------------------------------- Estado del diseño -------------------------------
const baseState = { finish: 'plate', width: 9, x: 0, y: 6.2, rotation: 0, thickness: 3, border: 1.5, borderColor: '#ffffff', curvature: 1, vinylOriginal: false, vinylColor: '#c9a646', flockOriginal: true, flockColor: '#151617', flockLayers: 4 };
// Zonas: cada una con su logo, acabado, tamaño y posición. Izquierdo/derecho = como la trae puesta quien la usa.
const ZONES = {
  front: { label: 'Frente', view: 'front', place: { width: 9, x: 0, y: 6.2 } },
  left: { label: 'Costado izquierdo', view: 'left', place: { width: 5, x: 0, y: 4.8 } },
  right: { label: 'Costado derecho', view: 'right', place: { width: 5, x: 0, y: 4.8 } },
  back: { label: 'Atrás', view: 'back', place: { width: 6, x: 0, y: 6.5 } }
};
const zones = {};
for (const [k, z] of Object.entries(ZONES)) zones[k] = { state: { ...baseState, ...z.place }, logo: null, design: null, flat: null, plate: null, name: 'Sin logo', info: '' };
let zoneKey = 'front', state = zones.front.state, logo = null, design = null, plate = null;
const noise = sharedTextures.noiseBump(256, 90); noise.repeat.set(6, 6);
const velvet = sharedTextures.noiseBump(256, 110); velvet.repeat.set(16, 16);   // pelo fino del terciopelo

let flat = null; // geometría plana y materiales del diseño actual (se reutilizan al mover)
function saveZone() { Object.assign(zones[zoneKey], { state, logo, design, flat, info: $('detectInfo').textContent }); }
function loadZone(k) { zoneKey = k; ({ state, logo, design, flat, plate } = zones[k]); }
const allDesigns = () => { saveZone(); return Object.values(zones).map(z => z.design).filter(Boolean); };
/** Corre fn con cada zona activa (para reconstruir todas al cambiar de gorra) y regresa a la zona actual. */
function eachZone(fn) { saveZone(); const keep = zoneKey; for (const k of Object.keys(zones)) { loadZone(k); try { fn(k); } catch (e) { console.error(e); } saveZone(); } loadZone(keep); }
const zoneSurface = () => zoneKey === 'front' ? cap.surface : cap.sides?.[zoneKey];
// Materiales de la placa: se crean una sola vez y solo se redibuja su textura (evita que la placa salga negra en algunas tarjetas de video).
// La imagen se sube como píxeles (DataTexture) y no como lienzo: en algunas tarjetas de video con Chrome,
// volver a subir un lienzo deja la placa negra.
const PLATE_TEX = 2048;
/** Placa de una zona: lienzo + textura en píxeles (DataTexture) + materiales de cara y canto.
 *  La imagen se sube como píxeles y no como lienzo: en algunas tarjetas de video con Chrome, volver a subir un lienzo deja la placa negra. */
function makePlate() {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = PLATE_TEX;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const tex = new THREE.DataTexture(new Uint8Array(PLATE_TEX * PLATE_TEX * 4), PLATE_TEX, PLATE_TEX);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  const face = new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.2, metalness: 0 });
  const edge = new THREE.MeshPhysicalMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.35 });
  return { canvas, ctx, tex, face, edge, upload() {   // fila 0 de la textura = parte de abajo
    const src = ctx.getImageData(0, 0, PLATE_TEX, PLATE_TEX).data, dst = tex.image.data, row = PLATE_TEX * 4;
    for (let y = 0; y < PLATE_TEX; y++) dst.set(src.subarray((PLATE_TEX - 1 - y) * row, (PLATE_TEX - y) * row), y * row);
    tex.needsUpdate = true;
  } };
}
for (const z of Object.values(zones)) z.plate = makePlate();
plate = zones.front.plate;
function disposeFlat() { if (!flat) return; flat.geo.dispose(); for (const m of [].concat(flat.material)) { if (m === plate.face || m === plate.edge) continue; m.map?.dispose(); m.dispose(); } flat = null; }
function disposeDesign() {
  if (!design) return; cap.group.remove(design); design.geometry.dispose(); design = null;
}
const wrapDesign = (g, o) => { const surf = zoneSurface(); return surf ? wrapOnSurface(g, surf, o) : wrapOnCrown(g, o); };
function placement() { return { x: state.x, y: state.y, rotation: -state.rotation * Math.PI / 180, curvature: state.curvature }; }
function flatKey() { return JSON.stringify([logo?.id, state.finish, state.width, state.thickness, state.border, state.borderColor, state.vinylOriginal, state.vinylColor, state.flockOriginal, state.flockColor, state.flockLayers]); }
function buildFlat() {
  disposeFlat();
  if (state.finish === 'plate') {
    const t = state.thickness / 10, outline = patchOutline(logo, state.width, state.border / 10);
    if (!outline.loops.length) { status('No se pudo trazar el contorno de la placa. Prueba con un borde mayor.', true); return false; }
    patchTexture(logo, outline, state.borderColor, { canvas: plate.canvas, texture: plate.tex }); plate.upload();
    plate.edge.color.set(state.borderColor === 'none' ? '#e4e7ea' : state.borderColor).multiplyScalar(0.86);   // canto un poco más oscuro que la cara: se lee el grosor
    flat = { geo: patchGeometry(outline, t), material: [plate.face, plate.edge], gap: 0.03, width: state.width };
    const pts = outline.loops.flat(), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    $('detectInfo').textContent = `Placa: ${outline.loops.length === 1 ? '1 pieza' : outline.loops.length + ' piezas'} · ${(Math.max(...xs) - Math.min(...xs)).toFixed(1)} × ${(Math.max(...ys) - Math.min(...ys)).toFixed(1)} cm con borde`;
  } else {
    const flock = state.finish === 'flock', layers = flock ? Math.max(1, Math.round(state.flockLayers || 4)) : 1, th = flock ? 0.05 * layers : 0.025;
    const solid = flock ? (state.flockOriginal ? null : state.flockColor) : (state.vinylOriginal ? null : state.vinylColor);
    const map = vinylTexture(logo, solid);
    const mat = flock
      ? new THREE.MeshPhysicalMaterial({ map, alphaTest: 0.45, vertexColors: layers > 1, roughness: 1, metalness: 0, sheen: 1, sheenRoughness: 0.32, sheenColor: new THREE.Color('#ffffff'), bumpMap: velvet, bumpScale: 2.6, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 })
      : new THREE.MeshPhysicalMaterial({ map, alphaTest: 0.45, roughness: 0.22, metalness: 1, clearcoat: 0.4, clearcoatRoughness: 0.15, bumpMap: noise, bumpScale: 0.25, polygonOffset: true, polygonOffsetFactor: -2 });
    if (!flock && !solid) mat.metalness = 0.75;
    flat = { geo: vinylGeometry(state.width, logo.aspect, th, layers), material: mat, gap: 0.03, width: state.width };
    $('detectInfo').textContent = `${state.width.toFixed(1)} × ${(state.width / logo.aspect).toFixed(1)} cm · ${flock ? `vinil flock · ${layers} ${layers === 1 ? 'capa' : 'capas'} (${(layers * 0.5).toFixed(1)} mm)` : 'vinil metálico'}`;
  }
  flat.key = flatKey(); return true;
}
/** Coloca la geometría plana sobre la gorra. scale permite el gesto de pellizcar sin recalcular la placa. */
function placeDesign(scale = 1) {
  if (!flat) return;
  const geo = flat.geo.clone();
  if (scale !== 1) { const p = geo.attributes.position; for (let i = 0; i < p.count; i++) p.setXY(i, p.getX(i) * scale, p.getY(i) * scale); }
  wrapDesign(geo, { ...placement(), gap: flat.gap });
  if (!design) { design = new THREE.Mesh(geo, flat.material); design.name = 'diseño'; design.castShadow = true; design.receiveShadow = false; cap.group.add(design); }
  else { design.geometry.dispose(); design.geometry = geo; design.material = flat.material; if (design.parent !== cap.group) cap.group.add(design); }
}
function buildDesign() {
  if (!logo) { disposeDesign(); disposeFlat(); return; }
  if (!flat || flat.key !== flatKey()) { if (!buildFlat()) { disposeDesign(); return; } }
  placeDesign();
}
let rebuildTimer = 0;
const rebuild = (delay = 60) => { clearTimeout(rebuildTimer); rebuildTimer = setTimeout(() => { try { buildDesign(); } catch (e) { console.error(e); status(e.message || 'No se pudo aplicar el diseño.', true); } }, delay); };

// ------------------------------- Controles -------------------------------
async function useFile(file) {
  if (!file) return;
  if (file.size > 60 * 1024 * 1024) { status('El archivo supera 60 MB. Exporta el logo en PNG más ligero.', true); return; }
  status('Detectando el logo…');
  try {
    logo = await loadLogo(file, { removeBackground: $('removeBg').checked ? 'auto' : false }); logo.id = Date.now();
    zones[zoneKey].name = file.name; buildDesign(); syncZoneUI(false);
    status(logo.bgRemoved > 0.02 ? 'Logo detectado: se quitó el fondo sólido automáticamente.' : logo.hasAlpha ? 'Logo detectado con transparencia. Gira la gorra para revisarla.' : 'Logo cargado.');
  } catch (e) { console.error(e); status(e.message || 'No se pudo leer el archivo.', true); }
}
$('designFile').onchange = e => { useFile(e.target.files[0]); e.target.value = ''; };
$('removeBg').onchange = () => status('Vuelve a cargar el logo para aplicar este cambio.');
$('clearDesign').onclick = () => { logo = null; disposeDesign(); disposeFlat(); zones[zoneKey].name = 'Sin logo'; $('detectInfo').textContent = ''; syncZoneUI(false); status(`Logo quitado del ${ZONES[zoneKey].label.toLowerCase()}.`); };
function drawThumb() {
  const thumb = $('logoThumb'); thumb.hidden = !logo; if (!logo) return;
  const tg = thumb.getContext('2d'), k = Math.min(thumb.width / logo.canvas.width, thumb.height / logo.canvas.height);
  tg.clearRect(0, 0, thumb.width, thumb.height); tg.drawImage(logo.canvas, (thumb.width - logo.canvas.width * k) / 2, (thumb.height - logo.canvas.height * k) / 2, logo.canvas.width * k, logo.canvas.height * k);
}
/** Pone los controles con los datos de la zona activa. */
function syncZoneUI(moveCamera = true) {
  for (const b of document.querySelectorAll('[data-zone]')) {
    const k = b.dataset.zone, on = k === zoneKey; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on));
    b.classList.toggle('has-logo', k === zoneKey ? !!logo : !!zones[k].logo); b.disabled = k !== 'front' && !cap.sides;
  }
  $('zoneHint').textContent = zoneKey === 'front' ? 'Logo principal al frente.' : zoneKey === 'back' ? 'Logo atrás, arriba del broche.' : `Logo del ${ZONES[zoneKey].label.toLowerCase()} (como la trae puesta quien la usa).`;
  $('designName').textContent = zones[zoneKey].name; $('clearDesign').hidden = !logo; drawThumb();
  if (!logo) $('detectInfo').textContent = ''; else if (zones[zoneKey].info && moveCamera) $('detectInfo').textContent = zones[zoneKey].info;
  setFinishUI(state.finish); $('borderColor').value = state.borderColor; syncSliders();
  $('designY').max = String(Math.max(8, Math.floor((zoneSurface()?.maxY || 11) - 1)));
  if (moveCamera) goView(ZONES[zoneKey].view);
}
function switchZone(k, moveCamera = true) { if (k === zoneKey && !moveCamera) return; saveZone(); loadZone(k); syncZoneUI(moveCamera); }
for (const b of document.querySelectorAll('[data-zone]')) b.onclick = () => { switchZone(b.dataset.zone); status(zones[b.dataset.zone].logo ? `Editando el ${ZONES[b.dataset.zone].label.toLowerCase()}.` : `${ZONES[b.dataset.zone].label}: carga el logo para esta zona.`); };
for (const ev of ['dragover', 'drop']) wrap.addEventListener(ev, e => { e.preventDefault(); if (ev === 'drop') useFile(e.dataTransfer.files[0]); });

function setFinish(f) { state.finish = f; setFinishUI(f); rebuild(0); }
function setFinishUI(f) {
  for (const b of document.querySelectorAll('[data-finish]')) { const on = b.dataset.finish === f; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); }
  $('plateOptions').hidden = f !== 'plate'; $('vinylOptions').hidden = f === 'plate';
  $('vinylTitle').textContent = f === 'flock' ? 'Color del flock' : 'Color del metálico';
  $('vinylOriginal').checked = f === 'flock' ? state.flockOriginal : state.vinylOriginal;
  $('vinylColor').value = f === 'flock' ? state.flockColor : state.vinylColor;
  $('metalSwatches').hidden = f !== 'metal'; $('flockSwatches').hidden = f !== 'flock'; $('flockLayersRow').hidden = f !== 'flock';
}
for (const b of document.querySelectorAll('[data-finish]')) b.onclick = () => setFinish(b.dataset.finish);

const ranges = [['designWidth', 'width', v => v.toFixed(1) + ' cm'], ['designY', 'y', v => v.toFixed(1) + ' cm'], ['designX', 'x', v => v.toFixed(1) + ' cm'], ['designRotation', 'rotation', v => Math.round(v) + '°'], ['plateThickness', 'thickness', v => v.toFixed(1) + ' mm'], ['plateBorder', 'border', v => v.toFixed(1) + ' mm'], ['plateCurve', 'curvature', v => Math.round(v * 100) + ' %'], ['flockLayers', 'flockLayers', v => `${v} · ${(v * 0.5).toFixed(1)} mm`]];
for (const [id, k, fmt] of ranges) { const input = $(id), out = $(id + 'Out'); const sync = () => { state[k] = Number(input.value); out.textContent = fmt(state[k]); }; input.value = state[k]; sync(); const slow = ['width', 'thickness', 'border', 'flockLayers'].includes(k); input.oninput = () => { sync(); rebuild(slow ? 180 : 60); }; input.onchange = () => { sync(); rebuild(0); }; }
$('borderColor').onchange = e => { state.borderColor = e.target.value; rebuild(0); };
$('vinylOriginal').onchange = e => { state[state.finish === 'flock' ? 'flockOriginal' : 'vinylOriginal'] = e.target.checked; rebuild(0); };
$('vinylColor').oninput = e => { const k = state.finish === 'flock' ? 'flockColor' : 'vinylColor'; state[k] = e.target.value; state[state.finish === 'flock' ? 'flockOriginal' : 'vinylOriginal'] = false; $('vinylOriginal').checked = false; rebuild(); };
for (const b of document.querySelectorAll('[data-vinyl]')) { b.style.background = b.dataset.vinyl; b.onclick = () => { $('vinylColor').value = b.dataset.vinyl; $('vinylColor').dispatchEvent(new Event('input')); }; }
/** Ángulo entre -180 y 180 (vuelta completa). */
function wrapDeg(a) { return ((a + 180) % 360 + 360) % 360 - 180; }
for (const b of document.querySelectorAll('[data-rot]')) b.onclick = () => {
  const d = Number(b.dataset.rot); state.rotation = d === 0 ? 0 : wrapDeg(Math.round(state.rotation + d));
  $('designRotation').value = state.rotation; $('designRotationOut').textContent = Math.round(state.rotation) + '°'; queuePlace();
};
$('centerDesign').onclick = () => { Object.assign(state, { x: ZONES[zoneKey].place.x, y: ZONES[zoneKey].place.y, rotation: 0 }); for (const [id, k, fmt] of ranges) { $(id).value = state[k]; $(id + 'Out').textContent = fmt(state[k]); } rebuild(0); };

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
const views = { front: [0, 2, 52], three: [34, 10, 40], side: [52, 3, -1], back: [0, 7, -52], top: [0, 50, 10], left: [50, 6, 6], right: [-50, 6, 6] };
let tween = null;
function goView(v) { const to = new THREE.Vector3(...views[v]).add(controls.target); tween = { from: camera.position.clone(), to, t: 0 }; for (const b of document.querySelectorAll('[data-view]')) b.classList.toggle('active', b.dataset.view === v || (v === 'left' && b.dataset.view === 'side')); }
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => goView(b.dataset.view);
$('autoRotate').onchange = e => { controls.autoRotate = e.target.checked; controls.autoRotateSpeed = 2.2; };
camera.position.set(...views.three).add(controls.target);

// ------------------------------- Mover, escalar y girar el logo sobre la gorra -------------------------------
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), pointers = new Map();
let gesture = null, placeQueued = false;
function hit(ev, objects) {
  const r = renderer.domElement.getBoundingClientRect(); ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera); return ray.intersectObjects(objects, true)[0] || null;
}
const capObjects = () => { const mine = new Set(allDesigns()); return cap.meshes || cap.group.children.filter(o => !mine.has(o)); };
function syncSliders() { for (const [id, k, fmt] of ranges) { $(id).value = state[k]; $(id + 'Out').textContent = fmt(state[k]); } }
function queuePlace(scale = 1) { if (placeQueued) { placeQueued = scale; return; } placeQueued = scale; requestAnimationFrame(() => { const sc = placeQueued; placeQueued = false; placeDesign(sc === true ? 1 : sc); }); }
/** Malla ligera de la zona (rejilla sobre la superficie medida) para arrastrar: su uv guarda la posición (X, Y) en cm.
 *  Así no se revisa la gorra completa en cada movimiento (con millones de triángulos el arrastre se trababa). */
function zoneProxy() {
  const surf = zoneSurface(); if (!surf) return null;
  const cache = cap.proxies || (cap.proxies = {}); if (cache[zoneKey]) return cache[zoneKey];
  const step = 0.35, X0 = -12, X1 = 12, Y0 = -1, Y1 = (surf.maxY || 12) + 0.5, nx = Math.round((X1 - X0) / step) + 1, ny = Math.round((Y1 - Y0) / step) + 1;
  const pos = new Float32Array(nx * ny * 3), uv = new Float32Array(nx * ny * 2), idx = [], v = new THREE.Vector3(), n = new THREE.Vector3();
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, X = X0 + i * step, Y = Y0 + j * step; surf.point(X, Y, v, n);
    pos.set([v.x, v.y, v.z], k * 3); uv.set([X, Y], k * 2);
    if (i && j) idx.push(k - nx - 1, k - nx, k, k - nx - 1, k, k - 1);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })); m.matrixAutoUpdate = false;
  return (cache[zoneKey] = m);
}
function moveTo(ev) {
  const surf = zoneSurface(); if (!surf?.arcAt) return;
  const proxy = zoneProxy(); let a;
  if (proxy) { proxy.matrixWorld.copy(cap.group.matrixWorld); const h = hit(ev, [proxy]); if (!h?.uv) return; a = { X: h.uv.x, Y: h.uv.y }; }
  else { const h = hit(ev, capObjects()); if (!h) return; const p = cap.group.worldToLocal(h.point.clone()); a = surf.arcAt(p.x, p.y, p.z); }
  state.x = Math.max(-8, Math.min(8, a.X - gesture.offX)); state.y = Math.max(1.5, Math.min(Number($('designY').max), a.Y - gesture.offY));
  queuePlace();
}
wrap.addEventListener('pointerdown', ev => {
  if (!allDesigns().length) return;
  pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  if (gesture) { // segundo dedo: pellizcar para escalar y girar
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; gesture.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), ang: Math.atan2(b.y - a.y, b.x - a.x), width: state.width, rot: state.rotation }; }
    ev.stopPropagation(); return;
  }
  const h = hit(ev, allDesigns()); if (!h) { pointers.delete(ev.pointerId); return; }
  const owner = Object.keys(zones).find(k => zones[k].design === h.object); if (owner && owner !== zoneKey) switchZone(owner, false);
  ev.stopPropagation(); ev.preventDefault(); controls.enabled = false; wrap.setPointerCapture?.(ev.pointerId);
  const p = cap.group.worldToLocal(h.point.clone()), surf = zoneSurface(), a = surf?.arcAt ? surf.arcAt(p.x, p.y, p.z) : { X: state.x, Y: state.y };
  gesture = { offX: a.X - state.x, offY: a.Y - state.y }; wrap.classList.add('dragging');
}, true);
wrap.addEventListener('pointermove', ev => {
  if (!gesture || !pointers.has(ev.pointerId)) return;
  pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY }); ev.stopPropagation();
  if (gesture.pinch && pointers.size >= 2) {
    const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y), ang = Math.atan2(b.y - a.y, b.x - a.x);
    state.width = Math.max(3, Math.min(14, gesture.pinch.width * d / gesture.pinch.dist));
    state.rotation = wrapDeg(gesture.pinch.rot + (ang - gesture.pinch.ang) * 180 / Math.PI);
    queuePlace(state.width / flat.width);
  } else if (!gesture.pinch) moveTo(ev);
}, true);
function endGesture(ev) {
  if (!pointers.has(ev.pointerId)) return; pointers.delete(ev.pointerId);
  if (!gesture) return; ev.stopPropagation();
  if (pointers.size) return;
  const scaled = flat && Math.abs(state.width - flat.width) > 1e-3; gesture = null; controls.enabled = true; wrap.classList.remove('dragging');
  syncSliders(); if (scaled) rebuild(0);
}
wrap.addEventListener('pointerup', endGesture, true); wrap.addEventListener('pointercancel', endGesture, true);
wrap.addEventListener('wheel', ev => {
  const wh = design || allDesigns().length ? hit(ev, allDesigns()) : null; if (!wh) return;
  const owner = Object.keys(zones).find(k => zones[k].design === wh.object); if (owner && owner !== zoneKey) switchZone(owner, false);
  ev.preventDefault(); ev.stopPropagation();
  if (ev.shiftKey || ev.altKey) state.rotation = wrapDeg(state.rotation + Math.sign(ev.deltaY || ev.deltaX) * 3);
  else state.width = Math.max(3, Math.min(14, state.width * (ev.deltaY > 0 ? 0.96 : 1.04)));
  syncSliders(); rebuild(120); queuePlace(state.width / flat.width);
}, { capture: true, passive: false });

// ------------------------------- Render -------------------------------
/** Ángulo de giro (desde la vista actual) según la velocidad elegida; t va de 0 a 1. */
function spinCurve(speed) {
  const T = Math.PI * 2, ease = t => t * t * (3 - 2 * t);
  if (speed === 'lenta') return t => (ease(t) - 0.5) * Math.PI;   // media vuelta, centrada en la vista actual
  if (speed === 'rapida') return t => t * T * 2;                   // dos vueltas
  if (speed === 'vaiven') return t => Math.sin(t * T) * 0.75;      // de un lado a otro y regresa
  return t => t * T;                                                // una vuelta
}
function resize() { if (recording) return; const r = wrap.getBoundingClientRect(); const w = Math.max(10, r.width), h = Math.max(10, r.height); renderer.setSize(w, h, false); renderer.domElement.style.width = w + 'px'; renderer.domElement.style.height = h + 'px'; camera.aspect = w / h; camera.fov = Math.min(55, 28 * Math.pow(Math.max(1, 1.15 / camera.aspect), 0.9)); camera.updateProjectionMatrix(); }
new ResizeObserver(resize).observe(wrap); resize();
renderer.setAnimationLoop(() => {
  if (recording) {
    const t = Math.max(0, Math.min(1, (performance.now() - recording.start) / recording.dur)), a = recording.a0 + recording.angle(t);
    camera.position.set(controls.target.x + Math.sin(a) * recording.r, recording.y, controls.target.z + Math.cos(a) * recording.r); camera.lookAt(controls.target);
    renderer.render(scene, camera); recording.frame(); if (t >= 1) recording.stop(); return;
  }
  if (tween) { tween.t = Math.min(1, tween.t + 0.045); const e = 1 - Math.pow(1 - tween.t, 3); camera.position.lerpVectors(tween.from, tween.to, e); if (tween.t >= 1) tween = null; }
  controls.update(); renderer.render(scene, camera);
});

// ------------------------------- Descargas -------------------------------
function bgTexture() {
  const bg = backgrounds[wrap.dataset.bg]; if (!bg) return null;
  const g = document.createElement('canvas').getContext('2d'); g.canvas.width = 2; g.canvas.height = 256;
  const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, bg[0]); gr.addColorStop(1, bg[1]); g.fillStyle = gr; g.fillRect(0, 0, 2, 256);
  const t = new THREE.CanvasTexture(g.canvas); t.colorSpace = THREE.SRGBColorSpace; return t;
}
/** Ajusta el render a un tamaño de salida y la cámara a su proporción; devuelve cómo regresar. */
function renderSize(w, h) {
  const prevRatio = renderer.getPixelRatio(); renderer.setPixelRatio(1); renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.fov = Math.min(55, 28 * Math.pow(Math.max(1, 1.15 / camera.aspect), 0.9)); camera.updateProjectionMatrix();
  return () => { renderer.setPixelRatio(prevRatio); resize(); };
}
const saveBlob = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 8000); };
const canvasBlob = c => new Promise(res => c.toBlob(res, 'image/png'));
function composite(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(renderer.domElement, 0, 0, w, h); return { c, g }; }

$('downloadPng').onclick = async () => {
  const size = Number($('exportSize').value) || 2048, r = wrap.getBoundingClientRect(), aspect = r.width / r.height;
  const w = aspect >= 1 ? size : Math.round(size * aspect), h = aspect >= 1 ? Math.round(size / aspect) : size;
  const restore = renderSize(w, h); scene.background = bgTexture();
  renderer.render(scene, camera); const { c, g } = composite(w, h); drawMark(g, w, h);
  scene.background?.dispose?.(); scene.background = null; restore();
  saveBlob(await canvasBlob(c), `gorra-3d_${state.finish}_${Date.now()}.png`);
  status(`Mockup descargado · ${w} × ${h} px.`);
};

// ------------------------------- Ficha de producto (PDF / PNG) -------------------------------
// Encabezado: modelo a la izquierda, cantidad y precio a la derecha; abajo frente y 3/4 lado a lado.
// La vista previa y la descarga salen de la misma función, así muestran exactamente lo mismo.
const DELIVERY_KEY = 'lz-ficha-v1';
const dlg = $('deliveryDialog'), dform = $('deliveryForm');
const SHEET = { W: 3300, H: 2550, M: 150, bg: '#f8f6f3', card: '#eceef1', ink: '#0b0b0c', cyan: '#22e3f0' };
let sheetShots = null; // renders de frente y 3/4 recortados, del pedido actual
function loadDelivery() { try { return JSON.parse(localStorage.getItem(DELIVERY_KEY)) || {}; } catch { return {}; } }
const modelName = () => ($('capModelName').textContent || 'Gorra').split(' · ')[0].trim();
function deliveryData() {
  const f = new FormData(dform);
  return { model: (f.get('model') || '').trim() || modelName(), qty: (f.get('qty') || '').trim(), price: (f.get('price') || '').trim(), format: f.get('format') || 'pdf' };
}
/** Render de una vista con fondo transparente y sin sombra del piso, recortado justo a la gorra. */
function shotOf(v) {
  const S = 1800, box = new THREE.Box3().setFromObject(cap.group), sph = box.getBoundingSphere(new THREE.Sphere());
  const keepPos = camera.position.clone(), restore = renderSize(S, S), keepBg = scene.background, keepGround = ground.visible;
  scene.background = null; ground.visible = false;
  const d = new THREE.Vector3(...views[v]); d.y *= 0.55; d.setLength(sph.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov) / 2) * 1.08);
  camera.position.copy(sph.center).add(d); camera.lookAt(sph.center); renderer.render(scene, camera);
  const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(renderer.domElement, 0, 0, S, S);
  scene.background = keepBg; ground.visible = keepGround; restore(); camera.position.copy(keepPos); camera.lookAt(controls.target); controls.update();
  const px = g.getImageData(0, 0, S, S).data; let x0 = S, y0 = S, x1 = -1, y1 = -1;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (px[(y * S + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return c;
  const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1; out.getContext('2d').drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height); return out;
}
async function prepareShots() { sheetShots = [shotOf('front'), shotOf('three')]; }
/** Dibuja la ficha completa (carta horizontal a 300 dpi). */
async function buildDeliverySheet(d) {
  if (!sheetShots) await prepareShots();
  const { W, H, M } = SHEET, FONT = '"Inter LZ", system-ui, "Segoe UI", sans-serif';
  try { await document.fonts.load('800 80px "Inter LZ"'); } catch {}
  const out = document.createElement('canvas'); out.width = W; out.height = H; const g = out.getContext('2d');
  const font = (wt, px) => { g.font = `${wt} ${px}px ${FONT}`; };
  g.fillStyle = SHEET.bg; g.fillRect(0, 0, W, H); g.fillStyle = SHEET.ink; g.textBaseline = 'alphabetic';
  // Encabezado: modelo (se achica si es largo)
  const right = [['Cantidad', d.qty || '—'], ['Precio', d.price || '—']];
  font(800, 96); const colW = right.map(([k, v]) => { font(800, 96); const a = g.measureText(k).width; font(800, 190); return Math.max(a, g.measureText(v).width); });
  const gap = 120, rightW = colW[0] + colW[1] + gap * 2;
  let size = 250; font(800, size); while (g.measureText(d.model).width > W - 2 * M - rightW - 80 && size > 120) { size -= 6; font(800, size); }
  g.fillText(d.model, M - 6, 400);
  let x = W - M; for (let i = right.length - 1; i >= 0; i--) {
    const [k, v] = right[i], cx = x - colW[i] / 2; g.textAlign = 'center';
    font(800, 96); g.fillText(k, cx, 250); font(800, 190); g.fillText(v, cx, 435);
    x -= colW[i]; if (i) { x -= gap; g.fillStyle = '#d9d6d2'; g.fillRect(x, 175, 4, 270); g.fillStyle = SHEET.ink; x -= gap; }
  }
  g.textAlign = 'left';
  g.fillStyle = SHEET.cyan; g.fillRect(M - 40, 545, W - 2 * M + 80, 12);
  // Vistas: frente y 3/4, misma altura visual, completas y centradas
  const top = 690, bottom = H - 150, cgap = 44, cw = (W - 2 * (M - 40) - cgap) / 2, ch = bottom - top;
  const roundRect = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  const padW = cw * 0.9, padH = ch * 0.84;
  const hTarget = Math.min(padH, ...sheetShots.map(s => padW * s.height / s.width));   // misma altura para las dos, sin salirse
  sheetShots.forEach((s, i) => {
    const x0 = M - 40 + i * (cw + cgap);
    g.fillStyle = SHEET.card; roundRect(x0, top, cw, ch, 56); g.fill();
    const h = hTarget, w = h * s.width / s.height;
    g.save(); g.shadowColor = 'rgba(0,0,0,0.16)'; g.shadowBlur = 60; g.shadowOffsetY = 26;
    g.drawImage(s, x0 + (cw - w) / 2, top + (ch - h) / 2, w, h); g.restore();
  });
  return out;
}
async function drawPreview() {
  const c = $('sheetPreview'), d = deliveryData(), sheet = await buildDeliverySheet(d), g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(sheet, 0, 0, c.width, c.height);
  $('sheetPreviewNote').textContent = `Así sale la ficha: ${d.model} · cantidad ${d.qty || '—'} · precio ${d.price || '—'}.`;
}
let previewTimer = 0;
$('openDelivery').onclick = async () => {
  saveZone(); const saved = loadDelivery();
  dform.elements.model.value = modelName(); dform.elements.qty.value = saved.qty || ''; dform.elements.price.value = saved.price || ''; dform.elements.format.value = saved.format || 'pdf';
  sheetShots = null; dlg.showModal(); $('sheetPreviewNote').textContent = 'Preparando vista previa…';
  await new Promise(r => requestAnimationFrame(() => r())); await prepareShots(); drawPreview();
};
for (const k of ['model', 'qty', 'price']) dform.elements[k].addEventListener('input', () => { clearTimeout(previewTimer); previewTimer = setTimeout(drawPreview, 150); });
$('deliveryClose').onclick = () => dlg.close();
dform.onsubmit = async ev => {
  ev.preventDefault();
  const d = deliveryData(); localStorage.setItem(DELIVERY_KEY, JSON.stringify({ qty: d.qty, price: d.price, format: d.format })); dlg.close();
  status('Armando la ficha…');
  try {
    const sheet = await buildDeliverySheet(d), base = `ficha_${d.model.replace(/[^\w\-]+/g, '-')}_${new Date().toLocaleDateString('en-CA')}`;
    if (d.format === 'png') saveBlob(await canvasBlob(sheet), base + '.png');
    else saveBlob(await sheetPdf(sheet, `${d.model} · cantidad ${d.qty || '—'} · precio ${d.price || '—'}`), base + '.pdf');
    status(`Ficha descargada en ${d.format === 'png' ? 'PNG' : 'PDF carta'}.`);
  } catch (e) { console.error(e); status('No se pudo armar la ficha: ' + e.message, true); }
};

/** PDF de una página carta horizontal con la hoja como imagen JPG (sin librerías). */
async function sheetPdf(canvas, title) {
  const jpg = new Uint8Array(await (await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.92))).arrayBuffer());
  const enc = new TextEncoder(), parts = [], offs = []; let len = 0;
  const push = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, body) => { offs[n] = len; push(`${n} 0 obj\n`); for (const b of [].concat(body)) push(b); push('\nendobj\n'); };
  const pdfStr = t => '(' + [...t].map(ch => { const c = ch.charCodeAt(0); return c > 126 || c < 32 || '()\\'.includes(ch) ? '\\' + (c < 256 ? c.toString(8).padStart(3, '0') : '077') : ch; }).join('') + ')';
  const content = 'q 792 0 0 612 0 0 cm /Im0 Do Q';
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 792 612] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>');
  obj(4, [`<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`, jpg, '\nendstream']);
  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  obj(6, `<< /Title ${pdfStr(title)} /Producer (LZ Studio Tools) /CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}) >>`);
  const xref = len; push(`xref\n0 7\n0000000000 65535 f \n${offs.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}

// ------------------------------- Video girando -------------------------------
$('recordVideo').onclick = () => {
  if (recording) return;
  const probe = document.createElement('canvas');
  if (!window.MediaRecorder || !probe.captureStream) { status('Este navegador no permite grabar video. Prueba con Chrome o Safari actualizado.', true); return; }
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'], type = types.find(t => MediaRecorder.isTypeSupported(t)) || '';
  const vertical = $('videoFormat').value === 'vertical';
  const r = wrap.getBoundingClientRect(), W = vertical ? 1080 : 1920, H = vertical ? 1920 : Math.round(1920 * Math.min(1, r.height / r.width) / 2) * 2;
  const comp = document.createElement('canvas'); comp.width = W; comp.height = H; const cg = comp.getContext('2d');
  comp.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:2147483647'; document.body.append(comp);
  // Chrome reciente solo manda un cuadro si el lienzo no se ve en pantalla: pedimos cada cuadro a mano.
  let stream = comp.captureStream(0), track = stream.getVideoTracks()[0];
  if (!track?.requestFrame) { stream = comp.captureStream(30); track = null; }
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: vertical ? 10e6 : 8e6 }), chunks = [];
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  rec.onerror = e => { console.error('MediaRecorder', e.error || e); };
  const offset = camera.position.clone().sub(controls.target), seconds = Math.min(6, Math.max(3, Number($('videoSeconds').value) || 5)), mark = markSettings();
  const restore = renderSize(W, H);
  scene.background = bgTexture();
  controls.enabled = false; $('recordVideo').disabled = true; $('recordVideo').textContent = 'Grabando…';
  const camStart = camera.position.clone();
  rec.onstop = () => {
    camera.position.copy(camStart); camera.lookAt(controls.target); comp.remove(); scene.background?.dispose?.(); scene.background = null; restore(); controls.enabled = true; $('recordVideo').disabled = false; $('recordVideo').textContent = 'Grabar video girando';
    const ext = (rec.mimeType || type).includes('mp4') ? 'mp4' : 'webm', size = chunks.reduce((n, c) => n + c.size, 0);
    if (size < 2000) { status('El navegador no pudo grabar el video. Actualiza el navegador o prueba con Chrome o Safari.', true); return; }
    saveBlob(new Blob(chunks, { type: rec.mimeType || type }), `gorra-3d_giro_${vertical ? '9x16_' : ''}${Date.now()}.${ext}`);
    status(`Video descargado (${ext.toUpperCase()}, ${seconds} s, ${W} × ${H}).` + (ext === 'webm' ? ' Si tu teléfono no lo abre, conviértelo a MP4 o grábalo desde Safari/Chrome reciente.' : ''));
  };
  recording = {
    start: performance.now() + 150, dur: seconds * 1000, angle: spinCurve($('videoSpeed').value), a0: Math.atan2(offset.x, offset.z), r: Math.hypot(offset.x, offset.z) * (vertical ? 1.05 : 1), y: camera.position.y,
    frame() { if (!scene.background) { cg.fillStyle = '#fff'; cg.fillRect(0, 0, W, H); } cg.drawImage(renderer.domElement, 0, 0, W, H); drawMark(cg, W, H, mark); track?.requestFrame(); },
    stop() { recording = null; setTimeout(() => rec.stop(), 150); }
  };
  rec.start(250); status(`Grabando ${seconds} s${vertical ? ' en vertical 9:16' : ''}… no cambies de pestaña.`);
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
if (new URLSearchParams(location.search).has('debug')) window.__cap3d = { THREE, scene, get cap() { return cap; }, camera, renderer, get design() { return design; } };
// Si el navegador pierde el contexto 3D (poca memoria de video), se recupera y se vuelve a armar la placa.
renderer.domElement.addEventListener('webglcontextlost', e => { e.preventDefault(); status('Recuperando la vista 3D…'); });
renderer.domElement.addEventListener('webglcontextrestored', () => { eachZone(() => { plate.tex.needsUpdate = true; disposeFlat(); buildDesign(); }); status('Vista 3D recuperada.'); });
$('capModel').innerHTML = '';
for (const c of GLTF_CAPS) { const o = document.createElement('option'); o.value = c.id; o.textContent = c.name; $('capModel').append(o); }
if (!GLTF_CAPS.length) { const o = document.createElement('option'); o.value = 'basica'; o.textContent = 'Trucker básica'; $('capModel').append(o); }
$('capModel').value = GLTF_CAPS[0]?.id || 'basica';
if (GLTF_CAPS.length) { scene.remove(procedural.group); }
$('capModel').onchange = e => setModel(e.target.value);
if (GLTF_CAPS[0]) setModel(GLTF_CAPS[0].id);
status('Gorra lista. Carga tu logo (PNG con transparencia, SVG o JPG con fondo liso).');

bindMarkControls($('markOn'), $('markText'));
