/**
 * LZ Nest — interfaz.
 * Importa diseños, los separa en piezas, los acomoda en la hoja y prepara el trabajo para la K40.
 */
import {importSVG, imageDesign, layersOf} from './lib/svg-import.js';
import {OP_TYPES, makeOperation, analyzePlan, buildJobV2, pausesBefore, rasterSVG, rasterPixels, sweepStats, rasterTiles, encodePNG1, base64, RESOLUTIONS} from './lib/job-ops.js';
import {splitDesign, makePart, bedDesign, identityPlacement, instanceBounds, instanceMatrix, pointInRing} from './parts.js';
import {rasterize, Sheet, dilation} from './nest-core.js';
import {interleave, FIXED, fixedAssignment, renderEngrave, ENGRAVE_MAX_PIXELS, dither, DITHERS, halftoneCurve, DEFAULT_ENGRAVE, fitRegistration, referencePoints} from './job-extra.js';
import {runNesting, autoThreads} from './nesting.js';
import {createView} from './canvas.js';
import {createMachine} from './machine.js';
import {effectiveStep, interleavePlan, describeStep, motorUnits} from './resolution.js';
import {reviewDesign, applyFix} from './review.js';
import {createOffcutStore, detectOutline, suggestMaterial, rectOutline, ringArea as ocArea, ringBox as ocBox, STATUS as OC_STATUS} from './offcuts.js';
import {applyH} from './camera.js';
import {parseCSV, parseXLSX, decodeText, autoMap, validateRows, quote as seriesQuote, materialCost, createRun, assign as seriesAssign, sheetResult, reject as seriesReject, summary as seriesSummary, compatibility, SAMPLE_CSV, FIELDS, PIECE_STATES} from './series.js';
import {heatEstimate, travelMm, pathLength} from './toolpath.js';
import {migrateRotary, switchAccessory, accessoryOf, activeProfile, rotaryChecks, chuckScale, ACCESSORIES, storeActive} from './rotary-profiles.js';
import {jobHash, PHASES, LIVE, ago} from './remote/job-state.js';
import {initShell} from './shell.js';
import {ICONS} from './vendor/icons.js';
import {adjustImage} from './imaging.js';
import {openPreview, buildTimeline} from './preview.js';
import {createLiveSim} from './livesim.js';
import {CHANGELOG} from './changelog.js';
import {LOOKS, lookForMaterial, SWATCH} from './materials-look.js';
import {packJob, unpackJob, timelineOf, remainderJob} from './resume.js';
import {initStudio} from './studio/studio.js';
import {offsetRing, ROLES, loadFont, fontName, textGeometry, shapeGeometry, maskFromImage, traceMask, ringsToImage, offsetRings, invertEngraving} from './design.js';
import {loadImage} from './imaging.js';
import {createCamera, homography} from './camera.js';
import {smartOrder, travelOf, compensateCut, engraveClusters, colorRole, zoneStrips, cropZone, sweepSeconds} from './job-extra.js';
import {DEFAULT_MATERIALS, MATERIAL_CATEGORIES, OP_KEY, costOf, buildTestGrid, loadHistory, addHistory, saveHistory, loadMaint, saveMaint, dueTasks, MAINT} from './production.js';
import {mul, apply as applyM, boundsOf} from './lib/svg-import.js';
import {createFiberMachine} from './fiber/machine.js';
import {initFiberPanel, matrixDialog} from './fiber/panel.js';
import {buildFiberJob, makeImageSegments, fiberOps, estimateOps, ensureFiberOp} from './fiber/job.js';
import {mergeProfile as fiberMerge, circumference as fiberCirc, sliceRotary as fiberSlice} from './fiber/core.js';
import {applyLayoutV3} from './lz3-layout.js';
import {initLayersV3, initHelpTips} from './lz3-panel.js';
import {createRulers} from './lz3-rulers.js';
import {openVectorizer} from './vectorizer-ui.js';
import {openTermoBase} from './termo-base-ui.js';
import {flattenPath} from './vectorizer.js';

const $ = (id) => document.getElementById(id);
const BIG = {rasterLimit: ENGRAVE_MAX_PIXELS}; // la app manda los grabados grandes en franjas
const lz = window.lz || devBridge();
const SETTINGS_KEY = 'lznest-settings-v1';
// Ventana «Fibra» (EZCAD2): el mismo editor con otra máquina. Su almacenamiento está separado (partición propia),
// así que ajustes, materiales e historial de la K40 no se tocan.
const FIBER = new URLSearchParams(location.search).get('machine') === 'fiber';
/** Pone o quita el acomodo LZ Pro y avisa al lienzo para que se vuelva a medir. */
function setLayoutV3(want) { const was = document.documentElement.dataset.v3lay; applyLayoutV3(want); document.documentElement.dataset.v3lay = want ? '1' : '0'; if (was !== document.documentElement.dataset.v3lay) requestAnimationFrame(() => { window.dispatchEvent(new Event('resize')); requestAnimationFrame(() => $('btnFit')?.click()); }); }
/** Interfaz «LZ Pro» (v3) por defecto; «Interfaz clásica» en Ajustes la quita. */
const uiV3 = () => (S?.settings?.ui ?? (() => { try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}').ui; } catch { return null; } })()) !== 'classic';
document.documentElement.classList.toggle('v3', (() => { try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}').ui !== 'classic'; } catch { return true; } })());
// Registro de errores: lo que falle en la interfaz queda en un archivo que se puede mandar.
const logErr = (kind, e) => { try { lz.log?.write(kind, e?.stack || e?.message || String(e)); } catch {} };
window.addEventListener('error', (e) => logErr('ui', e.error || `${e.message} @ ${e.filename}:${e.lineno}`));
window.addEventListener('unhandledrejection', (e) => logErr('ui', e.reason));
const DEFAULTS = {
  bed: {width: 400, height: 400},
  sheet: {width: 400, height: 400, x: 0, y: 0},
  spacing: 2, margin: 3, rotation: 90, precision: 0.5, time: 20, threads: 0, earlyStop: true, earlyStopSec: 8,
  useHoles: true, multiSheet: true, split: true, smartOrder: true, board: 'M3', maxPower: 100,
  rotary: {enabled: false, scale: 1, diameter: 0, type: 'rollers', chuckK: 0},
  materials: null, material: 'mdf3', rate: 60, currency: '$',
  kerf: 0, tabs: {enabled: false, count: 2, width: 0.6},
  settingsVersion: 2,
};
const mergeSettings = (v) => {
  const out = {...DEFAULTS, materials: structuredClone(DEFAULT_MATERIALS), ...v, bed: {...DEFAULTS.bed, ...v?.bed}, sheet: {...DEFAULTS.sheet, ...v?.sheet}, rotary: {...DEFAULTS.rotary, ...v?.rotary}, tabs: {...DEFAULTS.tabs, ...v?.tabs}};
  // Perfiles por accesorio (1.30). Se guarda una copia del rotativo anterior para poder volver atrás.
  const m = migrateRotary(out.rotary); out.rotary = m.rotary;
  if (m.migrated && !out.rotaryBackupV1) out.rotaryBackupV1 = m.backup;
  return out;
};

/* ------------------------------------------------------------ estado */
const S = {
  settings: loadSettings(),
  parts: [],          // {id, name, file, rotate, geom:{elements, images, rings, area, width, height}}
  instances: [],      // {id, part, sheet (-1 = bandeja), x, y, rot}
  plan: {operations: [], assignment: {}},
  sheet: 0,
  sheetCount: 1,
  selection: new Set(),
  projectPath: null,
  dirty: false,
  nesting: null,
};
let serial = 1;
const uid = (p) => `${p}${Date.now().toString(36)}${(serial++).toString(36)}`;
const partById = new Map();
const geomOf = (id) => partById.get(id)?.geom;

function loadSettings() {
  // v2: el taller usa la M3 (las versiones anteriores guardaban la M2 por defecto).
  try { const v = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); if (v) { if (!(v.settingsVersion >= 2)) { v.board = 'M3'; v.settingsVersion = 2; } if (v.setupDone === undefined) v.setupDone = true; /* quien ya la usaba no ve el asistente */ return mergeSettings(v); } } catch {}
  const fresh = structuredClone(DEFAULTS); fresh.rotary = migrateRotary(fresh.rotary).rotary; return fresh;
}
function ensureMaterials() {
  if (!Array.isArray(S.settings.materials)) S.settings.materials = [];
  // Los materiales de fábrica nuevos se agregan solos (salvo los que el usuario borró); los suyos no se tocan.
  const have = new Set(S.settings.materials.map((m) => m.id)), gone = new Set(S.settings.deletedMaterials || []);
  let added = false;
  for (const d of DEFAULT_MATERIALS) if (!have.has(d.id) && !gone.has(d.id)) { S.settings.materials.push(structuredClone(d)); added = true; }
  for (const m of S.settings.materials) { const d = DEFAULT_MATERIALS.find((x) => x.id === m.id); if (d && !m.category) { m.category = d.category; m.thickness ??= d.thickness; m.notes ??= d.notes; m.factory = true; added = true; } m.category ||= 'Otros'; }
  if (added) saveSettings();
}
let prefsTimer = null;
function saveSettings() {
  S.settings.savedAt = Date.now();
  const text = JSON.stringify(S.settings);
  try { localStorage.setItem(SETTINGS_KEY, text); } catch {}
  clearTimeout(prefsTimer); prefsTimer = setTimeout(() => lz.prefs?.save(text).catch(() => {}), 800);
}
/** Ajustes de la app (no del proyecto): abrir un proyecto o la sesión nunca los reemplaza. */
const APP_KEYS = ['materials', 'deletedMaterials', 'bed', 'board', 'maxPower', 'theme', 'shopMode', 'remote', 'currency', 'rate', 'profit', 'camera', 'camAlpha', 'setupDone', 'svgScale', 'imgSize', 'unlockAfterJob', 'sheetGrid', 'threads', 'settingsVersion', 'openLast'];
function projectSettings(fromFile) {
  const keep = {}; for (const k of APP_KEYS) if (S.settings[k] !== undefined) keep[k] = S.settings[k];
  const next = mergeSettings({...(fromFile || {}), ...keep});
  // Un material del proyecto que no está en la biblioteca se agrega (no se pierde), sin tocar los demás.
  const want = fromFile?.material, mats = fromFile?.materials;
  if (want && Array.isArray(mats) && !next.materials.some((m) => m.id === want)) { const m = mats.find((x) => x.id === want); if (m) next.materials = [...next.materials, structuredClone(m)]; }
  return next;
}

/* ------------------------------------------------------------ deshacer */
const undo = [], redo = [];
const snapshot = () => ({instances: structuredClone(S.instances), parts: S.parts.map((p) => ({...p})), plan: structuredClone(S.plan), sheetCount: S.sheetCount, sheet: S.sheet});
function commit() { undo.push(snapshot()); if (undo.length > 80) undo.shift(); redo.length = 0; markDirty(); paintUndo(); }
function restore(s) { S.instances = s.instances; S.parts = s.parts; S.plan = s.plan; S.sheetCount = s.sheetCount; S.sheet = Math.min(s.sheet, s.sheetCount - 1); reindex(); S.selection.clear(); refreshAll(); }
function doUndo() { if (!undo.length || S.nesting) return; redo.push(snapshot()); restore(undo.pop()); markDirty(); paintUndo(); }
function doRedo() { if (!redo.length || S.nesting) return; undo.push(snapshot()); restore(redo.pop()); markDirty(); paintUndo(); }
function paintUndo() { $('btnUndo').disabled = !undo.length; $('btnRedo').disabled = !redo.length; }
function reindex() { partById.clear(); for (const p of S.parts) partById.set(p.id, p); }
let autosaveTimer = null;
function markDirty() {
  S.dirty = true; paintTitle();
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => lz.session.save(sessionText()).catch(() => {}), 1500);
}

/* ------------------------------------------------------------ avisos */
function toast(text, kind = 'info', ms = 4200, actions = []) {
  if (kind === 'err') logErr('aviso', text);
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = text;
  if (actions.length) {
    const row = document.createElement('div'); row.className = 'toast-actions';
    for (const a of actions) { const b = document.createElement('button'); b.className = 'btn'; b.textContent = a.label; b.onclick = () => { t.remove(); a.run(); }; row.append(b); }
    t.append(row);
  }
  $('toasts').append(t); setTimeout(() => t.remove(), ms);
}
function status(text, err = false) { const s = $('statusText'); s.textContent = text; s.classList.toggle('err', err); if (err) logErr('aviso', text); }
/** Diálogo propio. Devuelve el valor del botón pulsado (o '' si se cierra). */
function modal(title, bodyNode, actions) {
  const d = $('modal');
  $('modalTitle').textContent = title;
  const body = $('modalBody'); body.replaceChildren(...(Array.isArray(bodyNode) ? bodyNode : [bodyNode]));
  const menu = $('modalActions'); menu.replaceChildren();
  for (const a of actions) { const b = document.createElement('button'); b.className = 'btn ' + (a.kind || ''); b.value = a.value; b.textContent = a.label; menu.append(b); }
  d.returnValue = '';
  d.showModal();
  menu.lastElementChild?.focus();
  return new Promise((resolve) => d.addEventListener('close', () => resolve(d.returnValue), {once: true}));
}
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const fmt = (n, d = 1) => Number(n).toFixed(d).replace(/\.0+$/, '');
const fmtTime = (s) => s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;

/* ------------------------------------------------------------ geometría */
const sheetBox = () => S.settings.sheet;
function sheetInstances(k = S.sheet) { return S.instances.filter((i) => i.sheet === k); }
function placedRings(inst) {
  const g = geomOf(inst.part), m = instanceMatrix(inst);
  return g.rings.map((r) => r.map((p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]]));
}
/** Piezas encimadas o fuera de la hoja (en la hoja visible). */
let problemCache = {key: '', set: new Set()};
const atBoxPos = (i) => !!i.boxPos && i.sheet === i.boxPos[3] && i.rot === i.boxPos[2] && Math.abs(i.x - i.boxPos[0]) < 1e-6 && Math.abs(i.y - i.boxPos[1]) < 1e-6;
function problems() {
  const list = sheetInstances();
  const key = JSON.stringify([list.map((i) => [i.id, i.x, i.y, i.rot]), sheetBox().width, sheetBox().height, S.settings.offcutSheet?.id || '']);
  if (key === problemCache.key) return problemCache.set;
  const bad = new Set(), sb = sheetBox();
  const data = list.map((i) => { const rings = placedRings(i); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const r of rings) for (const p of r) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); } return {i, rings, box: {x0, y0, x1, y1}}; });
  for (const d of data) if (d.box.x0 < -1e-6 || d.box.y0 < -1e-6 || d.box.x1 > sb.width + 1e-6 || d.box.y1 > sb.height + 1e-6) bad.add(d.i.id);
  const inMat = (p, rings) => rings.reduce((c, r) => pointInRing(p, r) ? !c : c, false);
  // Retazo: cada pieza dentro del contorno y fuera de las zonas inútiles.
  const oc = activeOffcut();
  if (oc) for (const d of data) {
    const rings = placedRings(d.i), pts = rings.flat();
    if (pts.some((p) => !pointInRing(p, oc.outline)) || oc.unusable.some((u) => pts.some((p) => pointInRing(p, u)) || u.some((q) => inMat(q, rings)))) bad.add(d.i.id);
  }
  const cross = (a, b, c, d) => { const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); return o(a, b, c) * o(a, b, d) < -1e-9 && o(c, d, a) * o(c, d, b) < -1e-9; };
  for (let a = 0; a < data.length; a++) for (let b = a + 1; b < data.length; b++) {
    const A = data[a], B = data[b];
    // Piezas de la misma caja que Box acomodó (cortes compartidos): Box ya cuidó que no se encimen.
    if (A.i.boxGroup && A.i.boxGroup === B.i.boxGroup && atBoxPos(A.i) && atBoxPos(B.i)) continue;
    if (A.box.x1 < B.box.x0 || B.box.x1 < A.box.x0 || A.box.y1 < B.box.y0 || B.box.y1 < A.box.y0) continue;
    let hitAB = A.rings.some((r) => r.some((p) => inMat(p, B.rings))) || B.rings.some((r) => r.some((p) => inMat(p, A.rings)));
    if (!hitAB) outer: for (const ra of A.rings) for (let i = 0; i < ra.length; i++) for (const rb of B.rings) for (let j = 0; j < rb.length; j++) if (cross(ra[i], ra[(i + 1) % ra.length], rb[j], rb[(j + 1) % rb.length])) { hitAB = true; break outer; }
    if (hitAB) { bad.add(A.i.id); bad.add(B.i.id); }
  }
  problemCache = {key, set: bad};
  return bad;
}

/* ------------------------------------------------------------ vista */
const rulers = createRulers($('canvasWrap'));
const view = createView($('view'), {
  onDraw: (st) => rulers.update(st),
  bed: () => S.settings.bed,
  sheet: () => S.settings.sheet,
  margin: () => S.settings.margin,
  visibleInstances: () => sheetInstances(),
  part: geomOf,
  hiddenRoles: () => hiddenRoles,
  sheetGrid: () => S.settings.sheetGrid !== false,
  look: () => currentLook(),
  live: () => liveView(),
  selection: () => S.selection,
  problems,
  head: () => machine?.head(),
  startRef: () => startRef(),
  heat: () => heatForView(),
  order: () => orderForView(),
  sheetOutline: () => { const o = activeOffcut(); return o ? {outline: o.outline, unusable: o.unusable} : null; },
  lockedBoxes: () => sheetInstances().filter((i) => i.locked).map((i) => instanceBounds(geomOf(i.part), i)),
  highlight: () => reviewHL,
  locked: () => !!S.nesting,
  select(ids) { S.selection = new Set(ids); paintSelection(); },
  toggleSelect(id) { S.selection.has(id) ? S.selection.delete(id) : S.selection.add(id); paintSelection(); },
  selectInRect(r, add) {
    const sb = sheetBox(), ids = add ? new Set(S.selection) : new Set();
    for (const i of sheetInstances()) { const b = instanceBounds(geomOf(i.part), i); if (b.x + sb.x >= r.x0 && b.y + sb.y >= r.y0 && b.x + b.width + sb.x <= r.x1 && b.y + b.height + sb.y <= r.y1) ids.add(i.id); }
    S.selection = ids; paintSelection();
  },
  beginChange() { commit(); },
  moveSelection: (dx, dy) => moveSel(dx, dy),
  // Guías inteligentes: la selección se pega a orillas y centros de la hoja y de las otras piezas.
  snapTargets() {
    const sb = sheetBox(), xs = [0, sb.width / 2, sb.width], ys = [0, sb.height / 2, sb.height];
    for (const i of sheetInstances()) { if (S.selection.has(i.id)) continue; const b = instanceBounds(geomOf(i.part), i); xs.push(b.x, b.x + b.width / 2, b.x + b.width); ys.push(b.y, b.y + b.height / 2, b.y + b.height); }
    return {xs, ys};
  },
  endChange() { afterLayoutChange(); linkFollow(); },
  onZoom: (z) => { $('zoomLabel').textContent = Math.round(z * 100 / 2) + '%'; },
  onContext: (ev, inst, mm) => openContextMenu(ev, inst, mm),
  onDoubleClick: (inst) => { const p = inst && partById.get(inst.part); if (p?.text) textDialog(p); },
  camera: () => cameraLayer(),
  selectionBox: () => selectionBounds(),
  // Estirar en un solo eje solo si todas las piezas están a 0/90/180/270° (si no, se deformaría).
  canStretch: () => selected().every((i) => Math.abs(((i.rot % 90) + 90) % 90) < 0.01 || Math.abs(((i.rot % 90) + 90) % 90 - 90) < 0.01),
  resizeSelection: (sx, sy, anchor) => resizeSelection(sx, sy, anchor),
  onCursor: (mm) => { const t = mm ? `X ${fmt(mm[0])} · Y ${fmt(mm[1])} mm` : ''; $('cursorPos').textContent = t; const tip = $('cursorTip'); if (tip) { tip.textContent = t; tip.hidden = !t || S.settings.cursorTip === false; } },
});

/* ------------------------------------------------------------ importación */
/** Los SVG de Box y de la base para termo dicen si ya traen el kerf compensado: aquí no se compensa otra vez. */
const kerfBaked = (f) => f.kind === 'svg' && Number(/<svg[^>]*\sdata-lz-kerf="([\d.]+)"/.exec(f.text || '')?.[1]) > 0;
async function importFiles(files, {fromBox = false, boxInfo = null, noCommit = false, noKerf = false} = {}) {
  if (S.nesting) return;
  let t0 = performance.now();
  const added = [];
  const keepLayout = sheetInstances(0).length === 0 && S.instances.length === 0;
  for (const f of files) {
    if (f.error) { toast(`${f.name}: ${f.error}`, 'err'); continue; }
    try {
      let design, source = f.path ? {path: f.path, kind: f.kind, mtime: f.mtime || 0} : null;
      if (f.kind === 'svg') {
        design = importSVG(f.text, {DOMParser, name: f.name});
        // Sin medidas físicas: se pregunta la escala (como K40 Whisperer). 72 = Illustrator.
        if (!design.unitsDeclared) {
          const ask = performance.now(), upi = await askSvgScale(f.name, design); t0 += performance.now() - ask;
          if (!upi) continue;
          if (upi !== 96) design = scaleDesign(design, 96 / upi);
          if (source) source.upi = upi;
          design.issues = design.issues.filter((i) => i.code !== 'no-units');
        }
      }
      else {
        const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(Error('No se pudo leer la imagen.')); im.src = f.dataUrl; });
        const ask = performance.now(), widthMm = await askImageSize(f.name, img.naturalWidth, img.naturalHeight); t0 += performance.now() - ask;
        if (!widthMm) continue;
        design = imageDesign({name: f.name, href: f.dataUrl, pixelWidth: img.naturalWidth, pixelHeight: img.naturalHeight, widthMm});
        if (source) source.widthMm = widthMm;
      }
      for (const issue of design.issues) if (issue.level !== 'info') toast(`${f.name}: ${issue.message}`, issue.level === 'error' ? 'err' : 'warn', 7000);
      const pieces = splitDesign(design, {split: S.settings.split, name: f.name.replace(/\.[a-z]+$/i, '')});
      if (fromBox || noKerf || kerfBaked(f)) for (const g of pieces) for (const e of g.elements) e.noKerf = true; // Box ya compensa el kerf
      added.push({file: f.name, design, pieces, source});
    } catch (e) { toast(`${f.name}: ${e.message}`, 'err', 7000); }
  }
  if (!added.length) return;
  if (!noCommit) commit();
  let placed = 0, tray = 0;
  // Una caja de Box: sus piezas quedan agrupadas para poder ajustarla aquí (medidas, holgura, kerf…).
  const boxGroup = fromBox && boxInfo?.state ? uid('bx') : null;
  // Desde Box: cada hoja exportada va a su propia hoja, tal cual la acomodó Box.
  let nextSheet = Math.max(-1, ...S.instances.map((i) => i.sheet)) + 1, firstBoxSheet = null;
  if (fromBox) added.sort((x, y) => x.file.localeCompare(y.file, 'es', {numeric: true}));
  for (const a of added) {
    const boxSheet = fromBox && a.design.bbox.x >= -0.01 && a.design.bbox.y >= -0.01 && a.design.bbox.x + a.design.bbox.width <= sheetBox().width + 0.01 && a.design.bbox.y + a.design.bbox.height <= sheetBox().height + 0.01 ? nextSheet++ : null;
    if (boxSheet !== null && firstBoxSheet === null) firstBoxSheet = boxSheet;
    // Las piezas conservan la posición del archivo si es lo primero que entra y cabe en la hoja.
    const fits = keepLayout && added.length === 1 && a.design.bbox.x >= -0.01 && a.design.bbox.y >= -0.01 && a.design.bbox.x + a.design.bbox.width <= sheetBox().width + 0.01 && a.design.bbox.y + a.design.bbox.height <= sheetBox().height + 0.01;
    for (const geom of a.pieces) {
      const part = {id: uid('p'), name: geom.name, file: a.file, rotate: true, geom, ...(a.source ? {source: a.source} : {}), ...(boxGroup ? {box: {group: boxGroup, info: boxInfo}} : {})};
      S.parts.push(part); partById.set(part.id, part);
      const inst = {id: uid('i'), part: part.id, sheet: -1, x: 0, y: 0, rot: 0};
      if (boxGroup) inst.boxGroup = boxGroup;
      if (boxSheet !== null) { inst.sheet = boxSheet; inst.x = geom.center[0]; inst.y = geom.center[1]; placed++; if (boxGroup) inst.boxPos = [inst.x, inst.y, 0, boxSheet]; }
      else if (fits) { inst.sheet = 0; inst.x = geom.center[0]; inst.y = geom.center[1]; placed++; } else tray++;
      S.instances.push(inst);
    }
  }
  syncPlan();
  if (firstBoxSheet !== null) S.sheet = firstBoxSheet;
  refreshAll(); paintBoxPanel();
  const n = added.reduce((s, a) => s + a.pieces.length, 0);
  status(`${n} pieza${n === 1 ? '' : 's'} importada${n === 1 ? '' : 's'}${placed ? ' en su posición del archivo' : ''} · ${fmt((performance.now() - t0) / 1000, 1)} s.`);
  if (tray) toast(`${tray} pieza${tray === 1 ? '' : 's'} en la bandeja. Pulsa Acomodar para colocarlas.`, 'info');
}
/**
 * Recargar diseño (como K40 Whisperer): vuelve a leer del disco los archivos de las piezas seleccionadas (o de
 * todas) con la misma escala con que se abrieron. Si el archivo sigue teniendo las mismas piezas, cada una
 * conserva su lugar, giro y copias; si cambió el número de piezas, las nuevas van a la bandeja.
 */
async function reloadDesigns() {
  if (S.nesting) return;
  if (!lz.files?.reread) { toast('Solo en la app de escritorio.', 'info'); return; }
  const scope = S.selection.size ? [...new Set(selected().map((i) => i.part))].map((id) => partById.get(id)) : S.parts;
  const paths = [...new Set(scope.map((p) => p?.source?.path).filter(Boolean))];
  if (!paths.length) { toast(S.selection.size ? 'Lo seleccionado no viene de un archivo (texto, formas o Box).' : 'No hay diseños abiertos desde un archivo.', 'info'); return; }
  let changed = 0, same = 0, moved = 0; const fails = [];
  const results = [];
  for (const path of paths) {
    const [f] = (await lz.files.reread(path)) || [];
    if (!f || f.error) { fails.push(`${path.split(/[\\/]/).pop()}: ${f?.error || 'no se encontró'}`); continue; }
    const old = S.parts.filter((p) => p.source?.path === path), src = old[0].source;
    try {
      let design;
      if (f.kind === 'svg') { design = importSVG(f.text, {DOMParser, name: f.name}); if (!design.unitsDeclared && src.upi && src.upi !== 96) design = scaleDesign(design, 96 / src.upi); }
      else { const img = await loadImage(f.dataUrl); design = imageDesign({name: f.name, href: f.dataUrl, pixelWidth: img.naturalWidth, pixelHeight: img.naturalHeight, widthMm: src.widthMm}); }
      const pieces = splitDesign(design, {split: S.settings.split, name: f.name.replace(/\.[a-z]+$/i, '')});
      if (kerfBaked(f)) for (const g of pieces) for (const e of g.elements) e.noKerf = true;
      results.push({path, f, old, pieces, src});
    } catch (e) { fails.push(`${f.name}: ${e.message}`); }
  }
  if (results.length) commit();
  for (const {f, old, pieces, src} of results) {
    const source = {...src, mtime: f.mtime || 0};
    if (pieces.length === old.length) {
      // Cada pieza nueva va con la vieja que estaba en el mismo lugar del archivo (el orden puede cambiar).
      const pairs = [];
      old.forEach((p, i) => pieces.forEach((g, j) => pairs.push([Math.hypot((p.geom.center?.[0] ?? 0) - (g.center?.[0] ?? 0), (p.geom.center?.[1] ?? 0) - (g.center?.[1] ?? 0)), i, j])));
      pairs.sort((a, b) => a[0] - b[0]);
      const usedO = new Set(), usedN = new Set();
      for (const [, i, j] of pairs) { if (usedO.has(i) || usedN.has(j)) continue; usedO.add(i); usedN.add(j); old[i].geom = pieces[j]; old[i].source = source; old[i].text = null; }
      if (f.mtime && f.mtime === src.mtime) same++; else changed++;
    } else {
      const ids = new Set(old.map((p) => p.id));
      S.instances = S.instances.filter((i) => !ids.has(i.part)); S.parts = S.parts.filter((p) => !ids.has(p.id));
      for (const geom of pieces) { const part = {id: uid('p'), name: geom.name, file: f.name, rotate: true, geom, source}; S.parts.push(part); S.instances.push({id: uid('i'), part: part.id, sheet: -1, x: 0, y: 0, rot: 0}); }
      moved++;
    }
  }
  reindex(); S.selection.clear(); syncPlan(); refreshAll();
  const msg = [changed && `${changed} archivo${changed === 1 ? '' : 's'} recargado${changed === 1 ? '' : 's'} en su lugar`, same && `${same} sin cambios`, moved && `${moved} cambió el número de piezas: quedaron en la bandeja`].filter(Boolean).join(' · ');
  if (msg) toast(msg + '.', moved ? 'warn' : 'ok', 7000);
  for (const x of fails) toast(x, 'err', 8000);
}
/** Diálogo de escala para SVG sin unidades. Devuelve unidades por pulgada o null si se cancela. */
async function askSvgScale(name, design) {
  const st = S.settings.svgScale || {upi: 72, ask: true};
  if (st.ask === false) return st.upi;
  const base = {w: design.bbox.width || design.widthMm, h: design.bbox.height || design.heightMm};
  const opts = [[96, 'Inkscape 0.92 o más nuevo'], [90, 'Inkscape 0.91 o más viejo'], [72, 'Adobe Illustrator'], [0, 'Personalizado']];
  const wrap = el('div', 'scale-opts'); let chosen = st.upi, customIn;
  const wIn = el('input'), hIn = el('input'); wIn.type = hIn.type = 'number'; wIn.step = hIn.step = '0.01';
  const paint = () => { const u = chosen || Number(customIn.value) || 72; wIn.value = (base.w * 96 / u).toFixed(3); hIn.value = (base.h * 96 / u).toFixed(3); };
  for (const [u, label] of opts) {
    const l = el('label', 'check'); const r = el('input'); r.type = 'radio'; r.name = 'svgu'; r.checked = u ? u === st.upi : ![96, 90, 72].includes(st.upi);
    r.onchange = () => { chosen = u; paint(); };
    l.append(r, document.createTextNode(u ? ` ${u} unidades por pulgada · ${label}` : ' Personalizado: '));
    if (!u) { customIn = el('input'); customIn.type = 'number'; customIn.className = 'inline'; customIn.value = [96, 90, 72].includes(st.upi) ? 72 : st.upi; customIn.oninput = () => { chosen = 0; r.checked = true; paint(); }; l.append(customIn, document.createTextNode(' unidades/in')); }
    wrap.append(l);
  }
  // Escribir el ancho o alto real también calcula la escala.
  wIn.oninput = () => { const v = Number(wIn.value); if (v > 0) { chosen = 0; customIn.value = (base.w * 96 / v).toFixed(4); wrap.querySelectorAll('input[type=radio]')[3].checked = true; hIn.value = (base.h * v / base.w).toFixed(3); } };
  hIn.oninput = () => { const v = Number(hIn.value); if (v > 0) { chosen = 0; customIn.value = (base.h * 96 / v).toFixed(4); wrap.querySelectorAll('input[type=radio]')[3].checked = true; wIn.value = (base.w * v / base.h).toFixed(3); } };
  const lw = el('label', '', 'Ancho (mm)'); lw.append(wIn); const lh = el('label', '', 'Alto (mm)'); lh.append(hIn);
  const g = el('div', 'grid2'); g.append(lw, lh);
  const remember = el('label', 'check'); const rc = el('input'); rc.type = 'checkbox'; remember.append(rc, document.createTextNode(' Usar siempre esta escala y no volver a preguntar (se cambia en ⚙)'));
  paint();
  const r = await modal('Escala del SVG', [el('p', '', `«${name}» no dice su tamaño físico. ¿En qué escala se guardó?`), wrap, g, remember], [{label: 'Cancelar', value: 'no'}, {label: 'Abrir', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return null;
  const upi = chosen || Number(customIn.value);
  if (!(upi > 1 && upi < 10000)) { toast('Escala no válida.', 'warn'); return null; }
  S.settings.svgScale = {upi, ask: !rc.checked}; saveSettings();
  return upi;
}
/** Tamaño de una foto al importarla: por resolución (ppp) o escribiendo el ancho/alto. Devuelve el ancho en mm. */
async function askImageSize(name, pw, ph) {
  const st = S.settings.imgSize || {dpi: 254, ask: true};
  const fitW = (w) => { const sb = sheetBox(); const k = Math.min(1, sb.width / w, sb.height / (w * ph / pw)); return w * k; };
  if (st.ask === false) return fitW(pw * 25.4 / st.dpi);
  const dpi = numIn(st.dpi, 10, 2400, 1), wIn = numIn(0, 0.1, 5000, 0.1), hIn = numIn(0, 0.1, 5000, 0.1);
  const paint = () => { const w = pw * 25.4 / (Number(dpi.value) || 254); wIn.value = w.toFixed(1); hIn.value = (w * ph / pw).toFixed(1); };
  dpi.oninput = paint;
  wIn.oninput = () => { const v = Number(wIn.value); if (v > 0) { dpi.value = (pw * 25.4 / v).toFixed(1); hIn.value = (v * ph / pw).toFixed(1); } };
  hIn.oninput = () => { const v = Number(hIn.value); if (v > 0) { const w = v * pw / ph; dpi.value = (pw * 25.4 / w).toFixed(1); wIn.value = w.toFixed(1); } };
  paint();
  const presets = el('div', 'row gap wrap');
  for (const [v, t] of [[96, '96 ppp (pantalla)'], [254, '254 ppp (grabado)'], [300, '300 ppp (impresión)']]) { const b = el('button', 'btn', t); b.type = 'button'; b.onclick = () => { dpi.value = v; paint(); }; presets.append(b); }
  const g = el('div', 'grid3'); g.append(labeled('Resolución (ppp)', dpi), labeled('Ancho (mm)', wIn), labeled('Alto (mm)', hIn));
  const remember = el('label', 'check'); const rc = el('input'); rc.type = 'checkbox'; remember.append(rc, document.createTextNode(' Usar siempre esta resolución y no volver a preguntar (se cambia en ⚙)'));
  const r = await modal('Tamaño de la imagen', [el('p', '', `«${name}» mide ${pw} × ${ph} píxeles. ¿De qué tamaño la quieres?`), presets, g, remember], [{label: 'Cancelar', value: 'no'}, {label: 'Abrir', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return null;
  const d = Number(dpi.value);
  if (!(d >= 10 && d <= 2400)) { toast('Resolución no válida.', 'warn'); return null; }
  S.settings.imgSize = {dpi: d, ask: !rc.checked}; saveSettings();
  return pw * 25.4 / d;
}
/** Escala un diseño entero (coordenadas del documento) por f. */
function scaleDesign(d, f) {
  const m = [f, 0, 0, f, 0, 0], p = (q) => [q[0] * f, q[1] * f];
  const elements = d.elements.map((e) => ({...e, stroke: e.stroke ? {...e.stroke, widthMm: e.stroke.widthMm * f} : null, subpaths: e.subpaths.map((sp) => ({...sp, points: sp.points.map(p)}))}));
  const images = d.images.map((im) => ({...im, matrix: mul(m, im.matrix), corners: im.corners.map(p)}));
  return {...d, elements, images, widthMm: d.widthMm * f, heightMm: d.heightMm * f, bbox: {x: d.bbox.x * f, y: d.bbox.y * f, width: d.bbox.width * f, height: d.bbox.height * f}};
}
function projectLayers() {
  const els = [], ims = [];
  for (const p of S.parts) { els.push(...p.geom.elements); ims.push(...p.geom.images); }
  return layersOf(els, ims);
}

/* ------------------------------------------------------------ lista de piezas */
function thumb(geom) {
  const s = Math.max(geom.width, geom.height) || 1, k = 44 / s;
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '-24 -24 48 48');
  const add = (d, stroke, fill) => { const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); p.setAttribute('fill', fill); p.setAttribute('stroke', stroke); p.setAttribute('stroke-width', '0.9'); p.setAttribute('fill-rule', 'evenodd'); svg.append(p); };
  const dOf = (rings) => rings.map((r) => 'M' + r.map((p) => `${(p[0] * k).toFixed(2)} ${(p[1] * k).toFixed(2)}`).join('L') + 'Z').join('');
  // Fondo claro como la hoja: negro, azul y rojo se ven igual que en la mesa.
  const bg = document.createElementNS(ns, 'rect'); for (const [k2, v] of [['x', -24], ['y', -24], ['width', 48], ['height', 48], ['rx', 4], ['fill', '#ece6da']]) bg.setAttribute(k2, v); svg.append(bg);
  add(dOf(geom.rings), 'none', 'rgba(120,90,50,.10)');
  for (const e of geom.elements) if (e.fill && /^#[0-9a-f]{6}$/.test(e.fill.color)) add(e.subpaths.map((s) => 'M' + s.points.map((p) => `${(p[0] * k).toFixed(2)} ${(p[1] * k).toFixed(2)}`).join('L') + 'Z').join(''), 'none', e.fill.color);
  for (const e of geom.elements) if (e.stroke) add(e.subpaths.map((s) => 'M' + s.points.map((p) => `${(p[0] * k).toFixed(2)} ${(p[1] * k).toFixed(2)}`).join('L') + (s.closed ? 'Z' : '')).join(''), /^#[0-9a-f]{6}$/.test(e.stroke.color) ? e.stroke.color : '#666', 'none');
  if (geom.images.length) add(dOf([geom.rings[0]]), '#8c97a5', 'rgba(140,151,165,.25)');
  return svg;
}
function paintParts() {
  const list = $('partList'); list.replaceChildren();
  $('emptyParts').hidden = S.parts.length > 0;
  $('partCount').textContent = S.parts.length;
  const selParts = new Set([...S.selection].map((id) => S.instances.find((i) => i.id === id)?.part));
  for (const p of S.parts) {
    const mine = S.instances.filter((i) => i.part === p.id), tray = mine.filter((i) => i.sheet < 0).length;
    const row = el('div', 'part' + (selParts.has(p.id) ? ' sel' : ''));
    row.draggable = true; row.dataset.part = p.id;
    const t = el('div', 'thumb'); t.append(thumb(p.geom));
    const info = el('div', 'info');
    info.append(el('div', 'name', p.name), el('div', 'dims', `${fmt(p.geom.width)} × ${fmt(p.geom.height)} mm`));
    const ctl = el('div', 'ctl');
    const copies = el('input'); copies.type = 'number'; copies.min = 0; copies.max = 500; copies.value = mine.length; copies.title = 'Copias';
    copies.onchange = () => setCopies(p.id, Math.max(0, Math.min(500, Math.round(Number(copies.value) || 0))));
    const rot = el('label', 'check small'); const rc = el('input'); rc.type = 'checkbox'; rc.checked = p.rotate !== false; rc.onchange = () => { commit(); p.rotate = rc.checked; };
    rot.title = 'Permitir girar esta pieza al acomodar (desmárcalo si tiene veta o texto que debe quedar derecho)';
    rot.append(rc, document.createTextNode('Girar'));
    const x = el('button', 'x', '✕'); x.title = 'Quitar pieza'; x.onclick = () => removePart(p.id);
    const stp = el('span', 'stepper'), minus = el('button', '', '−'), plus = el('button', '', '+');
    minus.type = plus.type = 'button'; minus.title = 'Una copia menos'; plus.title = 'Una copia más';
    minus.onclick = () => setCopies(p.id, Math.max(0, mine.length - 1)); plus.onclick = () => setCopies(p.id, Math.min(500, mine.length + 1));
    stp.append(minus, copies, plus);
    ctl.append(el('span', 'cp-lbl', 'Copias'), stp, rot, x);
    info.append(ctl);
    if (tray) info.append(el('div', 'tray', `${tray} en la bandeja`));
    row.append(t, info);
    row.onclick = (e) => { if (e.target.closest('input,button,label')) return; S.selection = new Set(mine.filter((i) => i.sheet === S.sheet).map((i) => i.id)); paintSelection(); };
    row.ondragstart = (e) => e.dataTransfer.setData('text/lz-part', p.id);
    list.append(row);
  }
}
function setCopies(partId, n) {
  if (S.nesting) return;
  const mine = S.instances.filter((i) => i.part === partId);
  if (n === mine.length) return;
  commit();
  if (n > mine.length) for (let k = mine.length; k < n; k++) S.instances.push({id: uid('i'), part: partId, sheet: -1, x: 0, y: 0, rot: 0});
  else {
    // Primero se quitan las de la bandeja, luego las últimas colocadas.
    const order = [...mine].sort((a, b) => (a.sheet < 0 ? -1 : 1) - (b.sheet < 0 ? -1 : 1));
    const drop = new Set(order.slice(0, mine.length - n).map((i) => i.id));
    S.instances = S.instances.filter((i) => !drop.has(i.id));
  }
  refreshAll();
}
function removePart(id) {
  if (S.nesting) return;
  commit();
  S.parts = S.parts.filter((p) => p.id !== id); S.instances = S.instances.filter((i) => i.part !== id); reindex();
  // Capas que ya no existen se quitan de la asignación.
  const keys = new Set(projectLayers().map((l) => l.key));
  for (const k of Object.keys(S.plan.assignment)) if (!keys.has(k)) delete S.plan.assignment[k];
  refreshAll();
}

/* ------------------------------------------------------------ hojas */
function paintSheets() {
  const used = Math.max(0, ...S.instances.map((i) => i.sheet)) + 1;
  S.sheetCount = Math.max(1, used);
  if (S.sheet >= S.sheetCount) S.sheet = S.sheetCount - 1;
  const tabs = $('sheetTabs'); tabs.replaceChildren();
  for (let k = 0; k < S.sheetCount; k++) {
    const b = el('button', 'sheet-tab' + (k === S.sheet ? ' active' : ''));
    b.append(document.createTextNode(`Hoja ${k + 1}`), el('small', '', `${sheetInstances(k).length} pieza${sheetInstances(k).length === 1 ? '' : 's'}`));
    b.onclick = () => { S.sheet = k; S.selection.clear(); refreshAll(); };
    tabs.append(b);
  }
  $('dropHint').hidden = true;
  const empty = S.parts.length === 0; if ($('startScreen').hidden !== !empty) { $('startScreen').hidden = !empty; if (empty) paintStart(); }
  const tray = S.instances.filter((i) => i.sheet < 0).length;
  $('trayBanner').hidden = !tray || !!S.nesting;
  $('trayBanner').textContent = `${tray} pieza${tray === 1 ? '' : 's'} sin colocar · pulsa Acomodar o arrastra una pieza de la lista a la hoja`;
}
function paintSelection() {
  paintNumbar();
  const n = S.selection.size;
  $('selInfo').textContent = n ? `${n} seleccionada${n === 1 ? '' : 's'} · R gira 90° · [ ] giran 15° · flechas mueven · Supr quita · Ctrl+D duplica` : '';
  view.redraw();
  paintPartsSel(); paintPlanner();
}
function paintPartsSel() {
  const selParts = new Set([...S.selection].map((id) => S.instances.find((i) => i.id === id)?.part));
  for (const row of $('partList').children) row.classList.toggle('sel', selParts.has(row.dataset.part));
}
/** Regresa a la cama cualquier pieza que haya quedado fuera (girar, escalar, teclear una posición…). */
function keepInBed() {
  const sh = S.settings.sheet, bed = S.settings.bed;
  for (const i of S.instances) {
    if (i.sheet < 0 || !geomOf(i.part)) continue;
    const b = instanceBounds(geomOf(i.part), i), x0 = b.x + sh.x, y0 = b.y + sh.y;
    const dx = b.width > bed.width ? -x0 : Math.max(-x0, Math.min(0, bed.width - (x0 + b.width))), dy = b.height > bed.height ? -y0 : Math.max(-y0, Math.min(0, bed.height - (y0 + b.height)));
    if (Math.abs(dx) > 1e-9 || Math.abs(dy) > 1e-9) { i.x += dx; i.y += dy; }
  }
}
function afterLayoutChange() { keepInBed(); problemCache.key = ''; markDirty(); paintSheets(); paintSelection(); scheduleAnalysis(); }
function refreshAll() { queueMicrotask(() => { paintStats(); paintActionWhy(); paintProd(); }); keepInBed(); problemCache.key = ''; paintParts(); paintSheets(); paintSelection(); paintPlan(); scheduleAnalysis(); paintTitle(); paintUndo(); paintBoxPanel(); }

/* ------------------------------------------------------------ edición con teclado */
function rotateSelection(deg) {
  if (!S.selection.size || S.nesting) return;
  commit();
  const sel = S.instances.filter((i) => S.selection.has(i.id));
  // Un grupo gira alrededor de su centro común.
  const cx = sel.reduce((s, i) => s + i.x, 0) / sel.length, cy = sel.reduce((s, i) => s + i.y, 0) / sel.length;
  const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  for (const i of sel) { const dx = i.x - cx, dy = i.y - cy; i.x = cx + c * dx - s * dy; i.y = cy + s * dx + c * dy; i.rot = ((i.rot + deg) % 360 + 360) % 360; }
  afterLayoutChange();
}
/** Mueve la selección con tope en las orillas de la cama; devuelve lo que de verdad se movió. */
function moveSel(dx, dy) {
  const b = selectionBounds(), sh = S.settings.sheet, bed = S.settings.bed;
  if (b) { const x0 = b.x + sh.x, y0 = b.y + sh.y; dx = Math.max(-x0, Math.min(dx, bed.width - (x0 + b.width))); dy = Math.max(-y0, Math.min(dy, bed.height - (y0 + b.height))); if (b.width > bed.width) dx = -x0; if (b.height > bed.height) dy = -y0; }
  for (const i of S.instances) if (S.selection.has(i.id) && !i.locked) { i.x += dx; i.y += dy; }
  paintSelection();
  return [dx, dy];
}
function nudge(dx, dy) { if (!S.selection.size || S.nesting) return; commit(); for (const i of S.instances) if (S.selection.has(i.id) && !i.locked) { i.x += dx; i.y += dy; } afterLayoutChange(); linkFollow(); }
/** Bloquear: la pieza se queda donde está; el acomodo pone las demás alrededor. */
function toggleLock(on = null) {
  const sel = S.instances.filter((i) => S.selection.has(i.id) && i.sheet >= 0); if (!sel.length) return;
  const next = on ?? !sel.every((i) => i.locked);
  commit(); for (const i of sel) i.locked = next || undefined;
  refreshAll(); toast(next ? `${sel.length} pieza${sel.length === 1 ? '' : 's'} fija${sel.length === 1 ? '' : 's'}: el acomodo no ${sel.length === 1 ? 'la' : 'las'} mueve.` : 'Piezas liberadas.', 'info');
}
function deleteSelection() {
  if (!S.selection.size || S.nesting) return;
  commit(); S.instances = S.instances.filter((i) => !S.selection.has(i.id)); S.selection.clear(); refreshAll();
}
function duplicateSelection() {
  if (!S.selection.size || S.nesting) return;
  commit();
  const ids = [];
  for (const i of S.instances.filter((x) => S.selection.has(x.id))) { const c = {...i, id: uid('i'), x: i.x + 5, y: i.y + 5}; S.instances.push(c); ids.push(c.id); }
  S.selection = new Set(ids); refreshAll();
}
/* Portapapeles interno: copias de piezas (también entre hojas). */
let clip = null;
function copySelection(cut = false) {
  const sel = selected(); if (!sel.length || S.nesting) return;
  clip = {items: sel.map((i) => ({part: i.part, x: i.x, y: i.y, rot: i.rot, sheet: i.sheet})), parts: new Map(sel.map((i) => [i.part, partById.get(i.part)])), pastes: 0};
  if (cut) { commit(); S.instances = S.instances.filter((i) => !S.selection.has(i.id)); S.selection.clear(); refreshAll(); status(`${sel.length} pieza${sel.length === 1 ? '' : 's'} cortada${sel.length === 1 ? '' : 's'}. Ctrl+V para pegar.`); }
  else status(`${sel.length} pieza${sel.length === 1 ? '' : 's'} copiada${sel.length === 1 ? '' : 's'}. Ctrl+V para pegar (también en otra hoja).`);
}
function pasteClip(at = null) {
  if (!clip || S.nesting) return;
  commit();
  for (const [id, part] of clip.parts) if (!partById.has(id) && part) { S.parts.push(part); partById.set(id, part); }
  const same = clip.items.some((i) => i.sheet === S.sheet), k = same || at ? ++clip.pastes : 0;
  let ox = same && !at ? 5 * k : 0, oy = ox;
  if (at) { const sh = sheetBox(), cx = clip.items.reduce((s, i) => s + i.x, 0) / clip.items.length, cy = clip.items.reduce((s, i) => s + i.y, 0) / clip.items.length; ox = at[0] - sh.x - cx; oy = at[1] - sh.y - cy; }
  const ids = [];
  for (const it of clip.items) { if (!partById.has(it.part)) continue; const inst = {id: uid('i'), part: it.part, sheet: S.sheet, x: it.x + ox, y: it.y + oy, rot: it.rot}; S.instances.push(inst); ids.push(inst.id); }
  S.selection = new Set(ids); syncPlan(); refreshAll();
}
window.addEventListener('keydown', (e) => {
  if ($('modal').open || document.querySelector('main.layout').hidden) return;
  const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName);
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); saveProject(e.shiftKey); return; }
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openProject(); return; }
  if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newProject(); return; }
  if (ctrl && e.key.toLowerCase() === 'i') { e.preventDefault(); pickFiles(); return; }
  if ((ctrl && e.key.toLowerCase() === 'r') || e.key === 'F5') { e.preventDefault(); reloadDesigns(); return; }
  if (typing) return;
  if (ctrl && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); return; }
  if (ctrl && e.key.toLowerCase() === 'y') { e.preventDefault(); doRedo(); return; }
  if (ctrl && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelection(); return; }
  if (ctrl && e.key.toLowerCase() === 'c') { e.preventDefault(); copySelection(); return; }
  if (ctrl && e.key.toLowerCase() === 'x') { e.preventDefault(); copySelection(true); return; }
  if (ctrl && e.key.toLowerCase() === 'v') { e.preventDefault(); pasteClip(); return; }
  if (ctrl && e.key.toLowerCase() === 'g') { e.preventDefault(); e.shiftKey ? ungroupSelection() : groupSelection(); return; }
  if (ctrl && e.key.toLowerCase() === 'a') { e.preventDefault(); S.selection = new Set(sheetInstances().map((i) => i.id)); paintSelection(); return; }
  const step = e.shiftKey ? 10 : 1;
  switch (e.key) {
    case 'r': case 'R': rotateSelection(e.shiftKey ? -90 : 90); break;
    case 'l': case 'L': if (!e.ctrlKey && !e.metaKey) toggleLock(); break;
    case '[': rotateSelection(-15); break;
    case ']': rotateSelection(15); break;
    case 'Delete': case 'Backspace': deleteSelection(); break;
    case 'ArrowLeft': nudge(-step, 0); break;
    case 'ArrowRight': nudge(step, 0); break;
    case 'ArrowUp': nudge(0, -step); break;
    case 'ArrowDown': nudge(0, step); break;
    case 'f': case 'F': view.fit(); break;
    case 'p': case 'P': previewJob(); break;
    case 't': case 'T': textDialog(); break;
    case 'Escape': view.clearMeasure(); if (view.tool !== 'select') setTool('select'); S.selection.clear(); paintSelection(); break;
    case 'v': case 'V': setTool('select'); break;
    case 'h': case 'H': setTool('hand'); break;
    case 'm': case 'M': setTool('measure'); break;
    case 'Tab': togglePanels(); break;
    case '?': shortcutsSheet(); break;
    default: return;
  }
  e.preventDefault();
});


/* ------------------------------------------------------------ edición tipo LightBurn */
const selected = () => S.instances.filter((i) => S.selection.has(i.id));
function selectionBounds(list = selected()) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const i of list) { const b = instanceBounds(geomOf(i.part), i); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height); }
  return list.length ? {x: x0, y: y0, width: x1 - x0, height: y1 - y0} : null;
}
/** Transforma la geometría de una pieza (todas sus copias): escala o espejo alrededor de su centro. */
function transformPart(partId, m) {
  const p = partById.get(partId); if (!p) return;
  const g = p.geom, f = (q) => applyM(m, q), det = Math.abs(m[0] * m[3] - m[1] * m[2]);
  const geom = {...g,
    elements: g.elements.map((e) => ({...e, subpaths: e.subpaths.map((sp) => ({...sp, points: sp.points.map(f)}))})),
    images: g.images.map((im) => ({...im, matrix: mul(m, im.matrix), corners: im.corners.map(f)})),
    rings: g.rings.map((r) => r.map(f)), area: g.area * det,
    width: Math.abs(m[0]) * g.width + Math.abs(m[2]) * g.height, height: Math.abs(m[1]) * g.width + Math.abs(m[3]) * g.height};
  p.geom = geom;
  // Texto editable: una escala pareja se recuerda en el alto; espejo o estirado lo dejan como dibujo.
  if (p.text) { const uni = Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 && m[0] > 0 && Math.abs(m[0] - m[3]) < 1e-6; p.text = uni ? {...p.text, height: p.text.height * m[0], spacing: p.text.spacing * m[0]} : null; }
}
let numLock = true;
function paintNumbar() {
  const sel = selected(), b = selectionBounds(sel), bar = $('numbar');
  bar.classList.toggle('off', !b);
  const set = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v === '' ? '' : Number(v).toFixed(id === 'nbR' ? 0 : 2); };
  set('nbX', b ? b.x : ''); set('nbY', b ? b.y : ''); set('nbW', b ? b.width : ''); set('nbH', b ? b.height : '');
  set('nbR', sel.length === 1 ? sel[0].rot : '');
  $('nbR').disabled = sel.length !== 1;
  const one = new Set(sel.map((i) => i.part)).size === 1;
  for (const id of ['nbW', 'nbH']) { $(id).disabled = !one; $(id).title = one ? 'Cambia el tamaño de la pieza (todas sus copias)' : 'Selecciona copias de una sola pieza para cambiar su tamaño'; }
  $('nbLock').setAttribute('aria-pressed', String(numLock));
  $('propEmpty').hidden = !!b;
  paintCtxbar(sel);
}
/** Barra de propiedades: cambia según lo seleccionado (como LightBurn). */
function paintCtxbar(sel = selected()) {
  const bar = $('ctxbar');
  if (!sel.length) { bar.replaceChildren(); return; }
  const btn = (icon, title, run, {label = '', disabled = false} = {}) => { const b = el('button', 'btn' + (label ? '' : ' icon'), label); b.type = 'button'; b.dataset.icon = icon; b.title = title; b.setAttribute('aria-label', title); b.disabled = disabled; b.onclick = run; return b; };
  const parts = [...new Set(sel.map((i) => i.part))].map((id) => partById.get(id)).filter(Boolean);
  const items = [
    btn('rotate-cw', 'Girar 90° (R)', () => rotateSelection(90)),
    btn('flip-horizontal-2', 'Espejo horizontal', () => mirrorSelection(true)),
    btn('flip-vertical-2', 'Espejo vertical', () => mirrorSelection(false)),
    btn('align-center-vertical', sel.length > 1 ? 'Centrar en horizontal' : 'Centrar en la hoja', () => (sel.length > 1 ? alignSelection('hcenter') : centerOnSheet())),
    btn('copy', 'Duplicar (Ctrl+D)', duplicateSelection),
    sel.length > 1 ? btn('group', 'Agrupar (Ctrl+G)', groupSelection) : btn('ungroup', 'Desagrupar (Ctrl+Shift+G)', ungroupSelection),
  ];
  // Texto: editar sin buscar en menús.
  if (parts.length === 1 && parts[0].text) {
    const t = parts[0].text, f = (fonts || []).find((x) => x.file === t.file);
    items.push(el('span', 'lbl', f ? `${f.family} ${f.style !== 'Regular' ? f.style : ''}`.trim() : 'Texto'), btn('pencil', 'Editar texto (doble clic)', () => textDialog(parts[0]), {label: 'Editar texto'}));
  }
  // Imagen: lo más usado a la mano.
  if (parts.some((p) => p.geom.images?.length)) {
    items.push(el('span', 'lbl', 'Imagen'), btn('contrast', 'Escala de grises', () => applyImage((p) => ({...p, gray: true}), 'Imagen en escala de grises.'), {label: 'Grises'}),
      btn('contrast', 'Invertir', () => applyImage((p) => ({gray: true, ...p, invert: !p.invert}), 'Imagen invertida.'), {label: 'Invertir'}),
      btn('sliders-horizontal', 'Brillo, contraste y gamma', imageAdjustDialog));
  }
  if (parts.some(hasVectorEngrave)) items.push(el('span', 'lbl', 'Vector'), btn('contrast', 'Invertir grabado (negativo): lo negro dentro del contorno rojo deja de grabarse y lo vacío se graba', invertVectors, {label: 'Invertir'}));
  bar.replaceChildren(...items);
  paintIcons(bar);
}
function initNumbar() {
  $('nbLock').onclick = () => { numLock = !numLock; paintNumbar(); };
  const num = (id) => Number($(id).value);
  $('nbX').onchange = $('nbY').onchange = () => { const b = selectionBounds(); if (!b) return; const dx = num('nbX') - b.x, dy = num('nbY') - b.y; if (!Number.isFinite(dx + dy)) return; commit(); for (const i of selected()) { i.x += dx; i.y += dy; } document.activeElement?.blur(); afterLayoutChange(); linkFollow(); };
  const resize = (axis) => {
    const sel = selected(), b = selectionBounds(sel); if (!b || new Set(sel.map((i) => i.part)).size !== 1) return;
    const w = num('nbW'), h = num('nbH');
    if (!(w > 0.1 && h > 0.1)) { paintNumbar(); return; }
    let sx = w / b.width, sy = h / b.height;
    if (numLock) { if (axis === 'w') sy = sx; else sx = sy; }
    // El tamaño se mide en la hoja (ya girada): se convierte al sistema de la pieza.
    const r = (sel[0].rot % 180 + 180) % 180;
    const [px, py] = Math.abs(r - 90) < 45 ? [sy, sx] : [sx, sy];
    commit();
    // Como en LightBurn: la esquina superior izquierda de cada copia se queda en su lugar.
    const copies = S.instances.filter((i) => i.part === sel[0].part), before = copies.map((i) => instanceBounds(geomOf(i.part), i));
    transformPart(sel[0].part, [px, 0, 0, py, 0, 0]);
    copies.forEach((i, k) => { const a = instanceBounds(geomOf(i.part), i); i.x += before[k].x - a.x; i.y += before[k].y - a.y; });
    document.activeElement?.blur(); refreshAll();
  };
  $('nbW').onchange = () => resize('w'); $('nbH').onchange = () => resize('h');
  $('nbR').onchange = () => { const i = selected()[0], v = num('nbR'); if (!i || !Number.isFinite(v)) return; commit(); i.rot = ((v % 360) + 360) % 360; document.activeElement?.blur(); afterLayoutChange(); };
}
/** Escala la selección desde una orilla (ancla en coordenadas de la hoja). Afecta a la pieza y a todas sus copias. */
function resizeSelection(sx, sy, anchor) {
  const sel = selected(); if (!sel.length) return;
  const parts = [...new Set(sel.map((i) => i.part))];
  commit();
  const before = new Map(S.instances.filter((i) => parts.includes(i.part)).map((i) => [i.id, instanceBounds(geomOf(i.part), i)]));
  for (const id of parts) {
    const ref = sel.find((i) => i.part === id), r = (((ref.rot % 180) + 180) % 180);
    const [px, py] = Math.abs(r - 90) < 45 ? [sy, sx] : [sx, sy];
    transformPart(id, [px, 0, 0, py, 0, 0]);
  }
  for (const i of S.instances) {
    const b0 = before.get(i.id); if (!b0) continue;
    const b1 = instanceBounds(geomOf(i.part), i);
    // Seleccionadas: crecen desde el ancla. Otras copias: su esquina superior izquierda no se mueve.
    const tx = S.selection.has(i.id) ? anchor[0] + (b0.x - anchor[0]) * sx : b0.x, ty = S.selection.has(i.id) ? anchor[1] + (b0.y - anchor[1]) * sy : b0.y;
    i.x += tx - b1.x; i.y += ty - b1.y;
  }
  refreshAll();
  const b = selectionBounds(); if (b) status(`Tamaño: ${fmt(b.width)} × ${fmt(b.height)} mm (todas las copias de la pieza).`);
}
function mirrorSelection(horizontal) {
  const parts = [...new Set(selected().map((i) => i.part))]; if (!parts.length) return;
  commit();
  for (const id of parts) transformPart(id, horizontal ? [-1, 0, 0, 1, 0, 0] : [1, 0, 0, -1, 0, 0]);
  refreshAll(); toast(`Espejo aplicado a ${parts.length === 1 ? 'la pieza' : parts.length + ' piezas'} (todas sus copias).`, 'ok');
}
function alignSelection(how) {
  const sel = selected(); if (!sel.length) return;
  const sb = sheetBox(), all = sel.length === 1 ? {x: 0, y: 0, width: sb.width, height: sb.height} : selectionBounds(sel);
  commit();
  for (const i of sel) {
    const b = instanceBounds(geomOf(i.part), i);
    if (how === 'left') i.x += all.x - b.x;
    if (how === 'right') i.x += all.x + all.width - (b.x + b.width);
    if (how === 'top') i.y += all.y - b.y;
    if (how === 'bottom') i.y += all.y + all.height - (b.y + b.height);
    if (how === 'hcenter') i.x += all.x + all.width / 2 - (b.x + b.width / 2);
    if (how === 'vcenter') i.y += all.y + all.height / 2 - (b.y + b.height / 2);
  }
  afterLayoutChange();
}
function centerOnSheet() {
  const sel = selected(), b = selectionBounds(sel); if (!b) return;
  const sb = sheetBox(), dx = sb.width / 2 - (b.x + b.width / 2), dy = sb.height / 2 - (b.y + b.height / 2);
  commit(); for (const i of sel) { i.x += dx; i.y += dy; } afterLayoutChange();
}
function toTray() { const sel = selected(); if (!sel.length) return; commit(); for (const i of sel) i.sheet = -1; S.selection.clear(); refreshAll(); }

/* Imágenes: se aplican a la pieza (todas sus copias) y siempre se puede volver al original. */
const imageParts = () => [...new Set(selected().map((i) => i.part))].map((id) => partById.get(id)).filter((p) => p?.geom.images.length);
async function applyImage(adj, label) {
  const parts = imageParts(); if (!parts.length) return;
  status('Procesando imagen…');
  try {
    const next = [];
    for (const p of parts) {
      const images = [];
      for (const im of p.geom.images) {
        const orig = im.origHref || im.href, prevAdj = im.adjust || {};
        const a = typeof adj === 'function' ? adj(prevAdj) : adj;
        images.push({...im, origHref: orig, adjust: a, href: a ? await adjustImage(orig, a) : orig});
      }
      next.push([p, images]);
    }
    commit();
    for (const [p, images] of next) p.geom = {...p.geom, images};
    refreshAll(); status(label);
  } catch (e) { toast('No se pudo procesar la imagen: ' + e.message, 'err'); }
}
async function imageAdjustDialog() {
  const parts = imageParts(); if (!parts.length) return;
  const first = parts[0].geom.images[0], base = first.origHref || first.href, a = {gray: true, invert: false, brightness: 0, contrast: 0, gamma: 1, sharpen: 0, ...(first.adjust || {})};
  const prev = el('img', 'adj-preview'); prev.src = first.href;
  const slider = (label, key, min, max, step) => { const l = el('label', '', `${label} `); const v = el('b', '', String(a[key])); const r = el('input'); r.type = 'range'; r.min = min; r.max = max; r.step = step; r.value = a[key]; r.oninput = () => { a[key] = Number(r.value); v.textContent = String(a[key]); update(); }; l.append(v, r); return l; };
  const check = (label, key) => { const l = el('label', 'check'); const c = el('input'); c.type = 'checkbox'; c.checked = !!a[key]; c.onchange = () => { a[key] = c.checked; update(); }; l.append(c, document.createTextNode(label)); return l; };
  let pending = 0;
  const update = () => { const n = ++pending; setTimeout(async () => { if (n !== pending) return; try { prev.src = await adjustImage(base, a); } catch {} }, 120); };
  const body = [prev, check(' Escala de grises', 'gray'), check(' Invertir (para materiales oscuros, vidrio o acrílico por detrás)', 'invert'), slider('Brillo', 'brightness', -100, 100, 1), slider('Contraste', 'contrast', -100, 100, 1), slider('Gamma', 'gamma', 0.2, 3, 0.05), slider('Nitidez', 'sharpen', 0, 100, 1),
    el('p', 'note', 'Se aplica a la imagen de la pieza y a todas sus copias. «Original» la regresa como la importaste.')];
  update();
  const r = await modal('Ajustar imagen', body, [{label: 'Original', value: 'orig'}, {label: 'Cancelar', value: 'no'}, {label: 'Aplicar', value: 'yes', kind: 'primary'}]);
  if (r === 'yes') applyImage({...a}, 'Imagen ajustada.');
  if (r === 'orig') applyImage(null, 'Imagen original restaurada.');
}

/**
 * Fotos: compara los tramados lado a lado con la imagen ya ajustada, a la resolución real del grabado y con el
 * tono del material (madera, piel, acrílico…). Al elegir uno se activa el medio tono con ese tramado.
 */
async function ditherCompareDialog() {
  const parts = imageParts(); if (!parts.length) { toast('Selecciona una pieza con foto.', 'info'); return; }
  const op = opById(FIXED.raster), eng = {...DEFAULT_ENGRAVE, ...(op.engrave || {})};
  const im = parts[0].geom.images[0], src = await loadImage(im.href);
  // Recorte del centro de la foto, al tamaño de puntos que tendrá en el material (como lo verás de cerca).
  const pitch = op.step * 0.0254, scanDpi = 25.4 / pitch, dpi = Math.min(eng.dpi, scanDpi), mmPerDot = 25.4 / dpi;
  const sc = im.matrix ? Math.hypot(im.matrix[0], im.matrix[1]) : 1, sy = im.matrix ? Math.hypot(im.matrix[2], im.matrix[3]) : 1;
  const wMm = Math.abs((im.width || 50) * sc), hMm = Math.abs((im.height || 50) * sy);
  const dotsW = Math.max(40, Math.round(wMm / mmPerDot)), dotsH = Math.max(40, Math.round(hMm / mmPerDot));
  const CW = Math.min(220, dotsW), CH = Math.min(220, dotsH);
  const full = document.createElement('canvas'); full.width = dotsW; full.height = dotsH;
  const fx = full.getContext('2d', {willReadFrequently: true}); fx.fillStyle = '#fff'; fx.fillRect(0, 0, dotsW, dotsH); fx.drawImage(src, 0, 0, dotsW, dotsH);
  const x0 = Math.max(0, ((dotsW - CW) / 2) | 0), y0 = Math.max(0, ((dotsH - CH) / 2) | 0), d = fx.getImageData(x0, y0, CW, CH).data;
  const {lut} = halftoneCurve(eng.black, eng.white, eng.transition), gray = new Uint8ClampedArray(CW * CH);
  for (let i = 0; i < gray.length; i++) gray[i] = lut[Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2])];
  const look = currentLook(), lk = LOOKS[look] || {}, bg = {madera: [216, 176, 122], piel: [139, 90, 54], acrilico: [18, 18, 20], carton: [196, 160, 114]}[look] || [242, 241, 237];
  const ink = lk.burn ? [parseInt(lk.burn.slice(1, 3), 16), parseInt(lk.burn.slice(3, 5), 16), parseInt(lk.burn.slice(5, 7), 16)] : [10, 10, 10];
  const grid = el('div', 'dith-grid'); let chosen = eng.halftone ? (eng.dither || 'fs') : 'fs';
  const tiles = [];
  for (const [k, name] of Object.entries(DITHERS)) {
    const bits = dither(gray, CW, CH, k), c = document.createElement('canvas'); c.width = CW; c.height = CH;
    const cx = c.getContext('2d'), out = cx.createImageData(CW, CH);
    for (let i = 0; i < bits.length; i++) { const col = bits[i] ? ink : bg; out.data[i * 4] = col[0]; out.data[i * 4 + 1] = col[1]; out.data[i * 4 + 2] = col[2]; out.data[i * 4 + 3] = 255; }
    cx.putImageData(out, 0, 0);
    const b = el('button', 'dith-tile' + (k === chosen ? ' on' : '')); b.type = 'button'; b.append(c, el('span', '', name));
    b.onclick = () => { chosen = k; for (const t of tiles) t.classList.toggle('on', t === b); };
    tiles.push(b); grid.append(b);
  }
  const body = [el('p', 'note', `Recorte del centro de la foto, punto por punto como saldrá a ${Math.round(dpi)} puntos por pulgada${look !== 'plano' ? ` sobre ${lk.label.toLowerCase()}` : ''}. Ajusta brillo, contraste y nitidez antes (clic derecho › Ajustar imagen) para ver el cambio aquí.`), grid];
  const r = await modal('Comparar tramados', body, [{label: 'Ajustar imagen…', value: 'adj'}, {label: 'Cancelar', value: 'no'}, {label: 'Usar este tramado', value: 'yes', kind: 'primary'}]);
  if (r === 'adj') { await imageAdjustDialog(); return; }
  if (r !== 'yes') return;
  commit(); op.engrave = {...eng, halftone: true, dither: chosen}; markDirty(); paintPlan(); scheduleAnalysis();
  toast(`Grabado de fotos: medio tono con «${DITHERS[chosen]}».`, 'ok');
}

function openContextMenu(ev, inst, mm = null) {
  const menu = $('ctxmenu'), sel = selected(), any = sel.length > 0, imgs = imageParts().length > 0;
  const items = [];
  const add = (label, run, {key = '', disabled = false} = {}) => items.push({label, run, key, disabled});
  const sep = (head) => items.push({sep: true, head});
  if (any) {
    add('Copiar', () => copySelection(), {key: 'Ctrl+C'});
    if (sel.some((i) => partById.get(i.part)?.source?.path)) add('Recargar desde el archivo', reloadDesigns, {key: 'Ctrl+R'});
    add('Cortar', () => copySelection(true), {key: 'Ctrl+X'});
    add('Duplicar', duplicateSelection, {key: 'Ctrl+D'});
    if (sel.some((i) => i.sheet >= 0)) add(sel.every((i) => i.locked) ? 'Desbloquear (el acomodo la puede mover)' : 'Bloquear en su lugar (el acomodo no la mueve)', () => toggleLock(), {key: 'L'});
    if (!FIBER && sel.some((i) => i.sheet >= 0)) { const v = sel.every((i) => (i.prio || 0) === (sel[0].prio || 0)) ? sel[0].prio || 0 : null; if (v !== -1) add('Cortar primero', () => setPriority(-1)); if (v !== 1) add('Cortar al final', () => setPriority(1)); if (v !== 0) add('Quitar prioridad de corte', () => setPriority(0)); }
    add('Girar 90° a la derecha', () => rotateSelection(90), {key: 'R'});
    add('Girar 90° a la izquierda', () => rotateSelection(-90), {key: 'Shift+R'});
    add('Espejo horizontal', () => mirrorSelection(true));
    add('Espejo vertical', () => mirrorSelection(false));
    if (sel.length === 1 && partById.get(sel[0].part)?.text) add('Editar texto…', () => textDialog(partById.get(sel[0].part)), {key: 'Doble clic'});
    add('Repetir en matriz…', arrayDialog, {disabled: sel.length !== 1});
    add('Nombres o números en esta pieza…', variableTextDialog, {disabled: sel.length !== 1});
    add('Contorno desplazado (offset)…', offsetDialog, {disabled: sel.length !== 1});
    if (imgs) add('Vectorizar imagen…', traceDialog, {disabled: sel.length !== 1});
    if (sel.some((i) => { const p = partById.get(i.part); return p && hasVectorEngrave(p); })) add('Invertir grabado (negativo)', invertVectors);
    add('Agrupar', groupSelection, {key: 'Ctrl+G', disabled: sel.length < 2});
    add('Desagrupar', ungroupSelection, {key: 'Ctrl+Shift+G'});
    add('Cambiar tamaño…', () => { $('nbW').focus(); $('nbW').select(); }, {disabled: new Set(sel.map((i) => i.part)).size !== 1});
    sep('Posición');
    add('Centrar en la hoja', centerOnSheet);
    add(sel.length > 1 ? 'Alinear a la izquierda' : 'Pegar a la izquierda de la hoja', () => alignSelection('left'));
    add(sel.length > 1 ? 'Alinear a la derecha' : 'Pegar a la derecha de la hoja', () => alignSelection('right'));
    add(sel.length > 1 ? 'Alinear arriba' : 'Pegar arriba de la hoja', () => alignSelection('top'));
    add(sel.length > 1 ? 'Alinear abajo' : 'Pegar abajo de la hoja', () => alignSelection('bottom'));
    add(sel.length > 1 ? 'Centrar en horizontal' : 'Centrar en horizontal en la hoja', () => alignSelection('hcenter'));
    add(sel.length > 1 ? 'Centrar en vertical' : 'Centrar en vertical en la hoja', () => alignSelection('vcenter'));
    if (imgs) {
      sep('Imagen');
      add('Escala de grises', () => applyImage((p) => ({...p, gray: true}), 'Imagen en escala de grises.'));
      add('Invertir', () => applyImage((p) => ({gray: true, ...p, invert: !p.invert}), 'Imagen invertida.'));
      add('Ajustar brillo, contraste, nitidez…', imageAdjustDialog);
      add('Comparar tramados…', ditherCompareDialog);
      add('Volver al original', () => applyImage(null, 'Imagen original restaurada.'));
    }
    sep('');
    add('Llenar la hoja con esta pieza', fillSheet, {disabled: sel.length !== 1});
    add('Mandar a la bandeja', toTray);
    add('Eliminar de la hoja', deleteSelection, {key: 'Supr'});
  } else {
    add('Pegar aquí', () => pasteClip(mm), {key: 'Ctrl+V', disabled: !clip});
    add('Recargar diseños desde sus archivos', reloadDesigns, {key: 'Ctrl+R'});
    add('Importar diseños…', pickFiles, {key: 'Ctrl+I'});
    add('Seleccionar todo', () => { S.selection = new Set(sheetInstances().map((i) => i.id)); paintSelection(); }, {key: 'Ctrl+A'});
    add('Acomodar todo', () => startNesting());
    add('Ver toda la cama', () => view.fit(), {key: 'F'});
  }
  menu.replaceChildren(...items.map((it) => {
    if (it.sep) { const f = document.createDocumentFragment(); f.append(el('hr')); if (it.head) f.append(el('div', 'head', it.head)); return f; }
    const b = el('button'); b.type = 'button'; b.disabled = it.disabled; b.append(el('span', '', it.label), el('kbd', '', it.key));
    b.onclick = () => { closeMenu(); it.run(); }; return b;
  }));
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.min(ev.clientX, innerWidth - r.width - 6) + 'px';
  menu.style.top = Math.min(ev.clientY, innerHeight - r.height - 6) + 'px';
}
function closeMenu() { $('ctxmenu').hidden = true; }
window.addEventListener('pointerdown', (e) => { if (!$('ctxmenu').hidden && !e.target.closest('#ctxmenu')) closeMenu(); }, true);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); }, true);
window.addEventListener('blur', closeMenu);



/* ------------------------------------------------------------ crear: texto, formas, trazar, offset, matriz */
/** Lugar libre en la hoja para una pieza nueva (sin encimarse con lo que ya está). */
function freeSpot(geom) {
  const sb = sheetBox(), cell = 1, {pad, radius} = dilation(S.settings.spacing / cell);
  const W = Math.floor(sb.width / cell), H = Math.floor(sb.height / cell), sheet = new Sheet(W, H, Math.max(0, Math.ceil(S.settings.margin / cell) - Math.floor(radius)));
  for (const i of sheetInstances()) {
    const g = geomOf(i.part); if (!g) continue;
    const m = rasterize(g.rings, i.rot || 0, cell, pad, radius), gx = Math.floor((i.x + m.ox) / cell), gy = Math.floor((i.y + m.oy) / cell);
    // Se marca lo que cae dentro de la hoja (las piezas fuera no estorban).
    for (let k = 0; k < m.spans.length; k += 3) { const y = gy + m.spans[k]; if (y < 0 || y >= H) continue; const a = Math.max(0, gx + m.spans[k + 1]), b = Math.min(W, gx + m.spans[k + 1] + m.spans[k + 2]); if (b > a) sheet.occ.fill(1, y * W + a, y * W + b); }
  }
  for (let j = 0; j < H; j++) sheet.refreshRow(j);
  const m = rasterize(geom.rings, 0, cell, pad, radius), at = sheet.find(m);
  return at ? [at[0] * cell - m.ox, at[1] * cell - m.oy] : null;
}
/** Agrega una pieza nueva en un lugar libre de la hoja actual (o donde se indique). */
function addPart(geom, name, at = null) {
  commit();
  const part = {id: uid('p'), name, file: 'creado', rotate: true, geom};
  S.parts.push(part); partById.set(part.id, part);
  const sb = sheetBox(), spot = at || freeSpot(geom), inst = {id: uid('i'), part: part.id, sheet: S.sheet, x: spot ? spot[0] : sb.width / 2, y: spot ? spot[1] : sb.height / 2, rot: 0};
  S.instances.push(inst); syncPlan();
  S.selection = new Set([inst.id]); refreshAll();
  return inst;
}
const roleSelect = (def) => { const sel = el('select'); for (const [k, r] of Object.entries(ROLES)) sel.append(new Option(r.label, k)); sel.value = def; return sel; };
const labeled = (label, input) => { const l = el('label', '', label); l.append(input); return l; };
const numIn = (v, min, max, step = 'any') => { const i = el('input'); i.type = 'number'; i.value = v; i.min = min; i.max = max; i.step = step; return i; };
let fonts = null, lastFont = null;
/** Texto: se elige familia y estilo; el texto queda editable (doble clic) y se rehace al cambiarlo. */
async function textDialog(editPart = null) {
  if (!lz.fonts) { toast('El texto solo está disponible en la app de escritorio.', 'warn'); return; }
  fonts ||= await lz.fonts.list();
  if (!fonts.length) { toast('No se encontraron fuentes instaladas.', 'warn'); return; }
  const prevT = editPart?.text || null;
  const families = new Map(); for (const f of fonts) { const k = f.family || f.name; if (!families.has(k)) families.set(k, []); families.get(k).push(f); }
  const ta = el('textarea'); ta.rows = 3; ta.value = prevT?.content ?? 'LZ Studio'; ta.className = 'ta';
  const search = el('input'); search.type = 'text'; search.placeholder = `Buscar entre ${families.size} fuentes…`;
  const fam = el('select'); fam.size = 7; fam.className = 'font-list';
  const style = el('select');
  const startFile = prevT?.file || lastFont, startFam = fonts.find((f) => f.file === startFile)?.family;
  const fillStyles = (pick = null) => { const list = families.get(fam.value) || []; style.replaceChildren(...list.map((f) => new Option(f.style || 'Regular', f.file))); if (pick && list.some((f) => f.file === pick)) style.value = pick; };
  const fill = () => {
    const q = search.value.trim().toLowerCase(), keep = fam.value || startFam;
    fam.replaceChildren(...[...families.keys()].filter((k) => k.toLowerCase().includes(q)).slice(0, 500).map((k) => new Option(families.get(k).length > 1 ? `${k}  ·  ${families.get(k).length} estilos` : k, k)));
    if (keep && [...fam.options].some((o) => o.value === keep)) fam.value = keep; else if (fam.options.length) fam.selectedIndex = 0;
    fillStyles(startFile);
  };
  search.oninput = () => { fill(); draw(); };
  fam.onchange = () => { fillStyles(); draw(); };
  const h = numIn(prevT?.height ?? 10, 1, 300), sp = numIn(prevT?.spacing ?? 0, -20, 50), align = el('select'); for (const [v, t] of [['left', 'Izquierda'], ['center', 'Centro'], ['right', 'Derecha']]) align.append(new Option(t, v));
  align.value = prevT?.align || 'left';
  const role = roleSelect(prevT?.role || 'raster');
  const prev = el('canvas'); prev.width = 760; prev.height = 150; prev.className = 'text-prev';
  const prevName = el('small', 'muted');
  let busy = 0;
  const draw = async () => {
    const n = ++busy;
    if (!style.value) { prevName.textContent = 'Sin fuentes con ese nombre.'; return; }
    try {
      const font = await loadFont(await lz.fonts.read(style.value), style.value);
      if (n !== busy) return;
      const g = textGeometry(font, ta.value || ' ', {height: 10, spacing: Number(sp.value) || 0, align: align.value, role: role.value});
      const ctx = prev.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, prev.width, prev.height);
      const all = g.rings.flat(); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of all) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      const k = Math.min((prev.width - 20) / (x1 - x0 || 1), (prev.height - 20) / (y1 - y0 || 1));
      ctx.beginPath(); for (const r of g.rings) r.forEach(([x, y], i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, 10 + (x - x0) * k, 10 + (y - y0) * k));
      if (role.value === 'raster') { ctx.fillStyle = '#000'; ctx.fill('nonzero'); } else { ctx.strokeStyle = role.value === 'cut' ? '#e00' : '#00c'; ctx.lineWidth = 1.5; ctx.stroke(); }
      prevName.textContent = fontName(font);
    } catch { prevName.textContent = 'No se pudo leer esta fuente.'; }
  };
  fill();
  for (const x of [ta, sp, align, role]) x.addEventListener('input', draw); style.addEventListener('change', draw);
  draw();
  const g = el('div', 'grid2'); g.append(labeled('Estilo', style), labeled('Alto de mayúsculas (mm)', h), labeled('Espacio entre letras (mm)', sp), labeled('Alineación', align), labeled('Qué hacer', role));
  const r = await modal(editPart ? 'Editar texto' : 'Agregar texto', [labeled('Texto', ta), search, fam, prev, prevName, g, el('p', 'note', 'Doble clic sobre el texto en la hoja para volver a editarlo.')], [{label: 'Cancelar', value: 'no'}, {label: editPart ? 'Aplicar' : 'Agregar', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes' || !ta.value.trim() || !style.value) return;
  try {
    lastFont = style.value;
    const spec = {content: ta.value, file: style.value, height: Math.max(0.5, Number(h.value) || 10), spacing: Number(sp.value) || 0, align: align.value, role: role.value};
    const font = await loadFont(await lz.fonts.read(spec.file), spec.file);
    const t = textGeometry(font, spec.content, {height: spec.height, spacing: spec.spacing, align: spec.align, role: spec.role});
    const label = spec.content.split('\n')[0];
    const geom = makePart(t.elements, [], spec.role === 'cut' ? t.rings.map((points) => ({points, depth: 0, area: Math.abs(area(points))})) : [], label.slice(0, 30));
    if (editPart) {
      commit();
      editPart.geom = geom; editPart.text = spec; editPart.name = `Texto «${label.slice(0, 20)}»`;
      syncPlan(); refreshAll(); toast('Texto actualizado (todas sus copias).', 'ok');
    } else {
      const inst = addPart(geom, `Texto «${label.slice(0, 20)}»`);
      partById.get(inst.part).text = spec;
    }
  } catch (e) { toast(e.message, 'warn'); }
}
/**
 * Texto variable y numeración: una lista de nombres o números (o del 1 al 100) se convierte en piezas, cada una
 * con su texto; opcionalmente dentro de la pieza seleccionada (un parche, una placa). Luego se acomodan solas.
 */
async function variableTextDialog() {
  if (!lz.fonts) { toast('El texto solo está disponible en la app de escritorio.', 'warn'); return; }
  fonts ||= await lz.fonts.list();
  if (!fonts.length) { toast('No se encontraron fuentes instaladas.', 'warn'); return; }
  const tplInst = selected().length === 1 ? selected()[0] : null, tpl = tplInst ? partById.get(tplInst.part) : null;
  const ta = el('textarea'); ta.rows = 7; ta.className = 'ta'; ta.placeholder = 'Un nombre o número por línea\nLUIS\nANA\n10\n…'; ta.value = S.settings.varText || '';
  const from = numIn(1, -99999, 99999, 1), to = numIn(20, -99999, 99999, 1), digits = numIn(0, 0, 8, 1), pre = el('input'), suf = el('input');
  pre.type = suf.type = 'text'; pre.placeholder = 'Ej. #'; suf.placeholder = '';
  const gen = el('button', 'btn', 'Poner números en la lista'); gen.type = 'button';
  gen.onclick = () => { const a = Math.round(Number(from.value)), b = Math.round(Number(to.value)), d = Math.round(Number(digits.value)) || 0, st = a <= b ? 1 : -1, out = [];
    for (let v = a; st > 0 ? v <= b : v >= b; v += st) { out.push(`${pre.value}${String(Math.abs(v)).padStart(d, '0')}${v < 0 ? '' : ''}${suf.value}`); if (out.length > 999) break; }
    ta.value = out.join('\n'); draw(); };
  const fontSel = el('select'); const files = [...new Map(fonts.map((f) => [f.file, f])).values()].sort((x, y) => `${x.family} ${x.style}`.localeCompare(`${y.family} ${y.style}`));
  for (const f of files) fontSel.append(new Option(`${f.family || f.name}${f.style && f.style !== 'Regular' ? ' · ' + f.style : ''}`, f.file));
  fontSel.value = files.some((f) => f.file === lastFont) ? lastFont : (files.find((f) => /arial|helvetica|dejavu ?sans|inter/i.test(f.family || ''))?.file || files[0].file);
  const h = numIn(S.settings.varTextH ?? 8, 1, 200), sp = numIn(0, -20, 50), role = roleSelect('raster'), copies = numIn(1, 1, 50, 1);
  const inside = el('input'); inside.type = 'checkbox'; inside.checked = !!tpl; inside.disabled = !tpl;
  const fitW = numIn(80, 20, 100, 1), dy = numIn(0, -200, 200, 0.5);
  const lin = el('label', 'check'); lin.append(inside, document.createTextNode(tpl ? ` Poner cada texto dentro de «${tpl.name}» (la pieza seleccionada)` : ' Para ponerlo dentro de un parche o placa, selecciona esa pieza antes de abrir esto'));
  const prev = el('canvas'); prev.width = 760; prev.height = 170; prev.className = 'text-prev';
  const count = el('small', 'muted');
  const lines = () => ta.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  let busy = 0, fontObj = null, fontFile = '';
  const getFont = async () => { if (fontFile !== fontSel.value) { fontObj = await loadFont(await lz.fonts.read(fontSel.value), fontSel.value); fontFile = fontSel.value; } return fontObj; };
  /** Una pieza: texto (ajustado al ancho) centrado en la plantilla, o solo. */
  const build = (font, txt) => {
    const t = textGeometry(font, txt, {height: Math.max(0.5, Number(h.value) || 8), spacing: Number(sp.value) || 0, align: 'center', role: role.value});
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const e of t.elements) for (const sp2 of e.subpaths) for (const [x, y] of sp2.points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const useTpl = inside.checked && tpl, maxW = useTpl ? tpl.geom.width * (Number(fitW.value) || 80) / 100 : Infinity;
    const k = x1 - x0 > maxW ? maxW / (x1 - x0) : 1, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, oy = useTpl ? Number(dy.value) || 0 : 0;
    const tf = ([x, y]) => [(x - cx) * k, (y - cy) * k + oy];
    const textEls = t.elements.map((e) => ({...e, id: uid('e'), subpaths: e.subpaths.map((q) => ({...q, points: q.points.map(tf)}))}));
    if (!useTpl) return {elements: textEls, images: [], rings: role.value === 'cut' ? t.rings.map((r) => r.map(tf)).map((points) => ({points, depth: 0, area: Math.abs(area(points))})) : [], scaled: k < 1};
    const g = tpl.geom;
    return {elements: [...g.elements.map((e) => ({...e, id: uid('e')})), ...textEls], images: g.images, rings: g.rings.map((points) => ({points, depth: 0, area: Math.abs(area(points))})), scaled: k < 1};
  };
  const draw = async () => {
    const n = ++busy, list = lines();
    count.textContent = list.length ? `${list.length} pieza${list.length === 1 ? '' : 's'}${Number(copies.value) > 1 ? ` × ${copies.value} copias` : ''}.` : 'Escribe la lista o genera números.';
    const ctx = prev.getContext('2d'); ctx.fillStyle = '#f2f1ed'; ctx.fillRect(0, 0, prev.width, prev.height);
    if (!list.length) return;
    try {
      const font = await getFont(); if (n !== busy) return;
      const show = list.slice(0, 4), cellW = prev.width / show.length;
      show.forEach((txt, i) => {
        const b = build(font, txt); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        const pts = [...b.elements.flatMap((e) => e.subpaths.flatMap((q) => q.points)), ...b.rings.flatMap((r) => r.points)];
        for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
        const k = Math.min((cellW - 24) / (x1 - x0 || 1), (prev.height - 30) / (y1 - y0 || 1)), ox = i * cellW + cellW / 2, oy = prev.height / 2;
        for (const e of b.elements) {
          ctx.beginPath(); for (const q of e.subpaths) q.points.forEach(([x, y], j) => (j ? ctx.lineTo : ctx.moveTo).call(ctx, ox + (x - (x0 + x1) / 2) * k, oy + (y - (y0 + y1) / 2) * k));
          if (e.fill) { ctx.fillStyle = e.fill.color; ctx.fill(e.fill.rule === 'evenodd' ? 'evenodd' : 'nonzero'); }
          if (e.stroke) { ctx.strokeStyle = e.stroke.color; ctx.lineWidth = 1.4; ctx.stroke(); }
        }
        if (b.scaled) { ctx.fillStyle = '#9a5b00'; ctx.font = '11px Segoe UI, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('reducido para caber', ox, prev.height - 6); }
      });
    } catch { count.textContent = 'No se pudo leer esa fuente.'; }
  };
  for (const x of [ta, h, sp, role, inside, fitW, dy, copies]) x.addEventListener('input', draw);
  for (const x of [fontSel, inside]) x.addEventListener('change', draw);
  const numRow = el('div', 'grid2'); numRow.append(labeled('Desde', from), labeled('Hasta', to), labeled('Cifras (0 = sin ceros)', digits), labeled('Antes / después', (() => { const d = el('div', 'row gap'); d.append(pre, suf); return d; })()));
  const opts = el('div', 'grid2'); opts.append(labeled('Fuente', fontSel), labeled('Alto de letra (mm)', h), labeled('Espacio entre letras (mm)', sp), labeled('Qué hacer', role), labeled('Copias de cada uno', copies), labeled('Ancho máximo dentro de la pieza (%)', fitW), labeled('Subir / bajar el texto (mm)', dy));
  draw();
  const numBox = el('details', 'sec card var-num'); const numSum = el('summary', '', 'Numeración automática (folios, del 1 al 100…)'); numBox.append(numSum, numRow, gen);
  const r = await modal('Texto variable y numeración', [labeled('Lista (uno por línea)', ta), numBox, opts, lin, prev, count,
    el('p', 'note', 'Cada texto se vuelve una pieza. Si no cabe a lo ancho, se reduce solo. Al terminar se acomodan en la hoja (Ctrl+Z regresa).')],
    [{label: 'Cancelar', value: 'no'}, {label: 'Crear y acomodar', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return;
  const list = lines(); if (!list.length) return;
  S.settings.varText = ta.value; S.settings.varTextH = Number(h.value) || 8; lastFont = fontSel.value; saveSettings();
  try {
    const font = await getFont();
    commit();
    let made = 0;
    for (const txt of list) {
      const b = build(font, txt), geom = makePart(b.elements, b.images, b.rings, txt.slice(0, 30));
      const part = {id: uid('p'), name: `${tpl && inside.checked ? tpl.name + ' · ' : 'Texto '}«${txt.slice(0, 20)}»`, file: 'creado', rotate: true, geom};
      S.parts.push(part); partById.set(part.id, part);
      for (let c = 0; c < Math.max(1, Number(copies.value) || 1); c++) { S.instances.push({id: uid('i'), part: part.id, sheet: -1, x: 0, y: 0, rot: 0}); made++; }
    }
    // La plantilla vacía se va a la bandeja: en la hoja quedan solo las piezas con nombre.
    if (tplInst && inside.checked) tplInst.sheet = -1;
    syncPlan(); refreshAll();
    toast(`${made} pieza${made === 1 ? '' : 's'} creada${made === 1 ? '' : 's'}. Acomodando…`, 'ok');
    startNesting();
  } catch (e) { toast(e.message, 'warn'); }
}
/* Plantillas de parche para gorra: la forma de corte (y un borde marcado opcional) a medidas típicas. */
const PATCH_SHAPES = {
  ovalo: ['Óvalo', (w, h) => arcPts(w / 2, h / 2, w / 2, h / 2, 0, 360)],
  rect: ['Rectángulo redondeado', (w, h) => roundRect(w, h, Math.min(w, h) * 0.22)],
  escudo: ['Escudo', (w, h) => {
    // Mitad derecha (de arriba al pico de abajo) y su espejo: siempre simétrico.
    const r = Math.min(w, h) * 0.12, right = [...arcPts(w - r, r, r, r, 270, 360), [w, h * 0.42]];
    for (let k = 1; k <= 24; k++) { const t = k / 24; right.push([w - (w / 2) * Math.pow(t, 1.8), h * 0.42 + h * 0.58 * t]); } // panza hacia afuera y pico abajo
    const left = right.slice(0, -1).reverse().map(([x, y]) => [w - x, y]);
    return [[w / 2, 0], ...right, ...left];
  }],
  circulo: ['Círculo', (w, h) => { const d = Math.min(w, h); return arcPts(w / 2, h / 2, d / 2, d / 2, 0, 360); }],
  hexagono: ['Hexágono', (w, h) => [0, 60, 120, 180, 240, 300].map((a) => [w / 2 + w / 2 * Math.cos(a * Math.PI / 180), h / 2 + h / 2 * Math.sin(a * Math.PI / 180)])],
  arco: ['Arco abajo', (w, h) => { const r = Math.min(w, h) * 0.15; return [...arcPts(r, r, r, r, 180, 270), ...arcPts(w - r, r, r, r, 270, 360), ...arcPts(w / 2, h * 0.35, w / 2, h * 0.65, 0, 180)]; }],
};
function arcPts(cx, cy, rx, ry, a0, a1) { const n = Math.max(12, Math.round(Math.abs(a1 - a0) / 4)), out = []; for (let k = 0; k <= n; k++) { const a = (a0 + (a1 - a0) * k / n) * Math.PI / 180; out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); } if (a1 - a0 >= 360) out.pop(); return out; }
function roundRect(w, h, r) { return [...arcPts(w - r, r, r, r, 270, 360), ...arcPts(w - r, h - r, r, r, 0, 90), ...arcPts(r, h - r, r, r, 90, 180), ...arcPts(r, r, r, r, 180, 270)]; }
const PATCH_SIZES = [['Frente chico', 70, 45], ['Frente mediano', 80, 52], ['Frente grande', 95, 58], ['Lateral', 50, 35], ['Trasero', 60, 25]];
/** Base atornillable para grabar termos en láser de fibra: diseña las piezas y las deja en la bandeja del Acomodo. */
async function termoBaseDialog() {
  const r = await openTermoBase({bed: sheetBox(), kerf: Number(S.settings.kerf) || 0.15, offset: offsetRing, save: (svg, name) => lz.files.exportSvg(svg, name)}); if (!r) return;
  const split = S.settings.split; S.settings.split = false;
  try { await importFiles(r.files, {noKerf: true}); } finally { S.settings.split = split; }
  toast(`${r.files.length} piezas en la bandeja. Pulsa Acomodar y corta primero la probeta.`, 'ok', 8000);
}
async function capTemplateDialog() {
  let shape = S.settings.patchShape || 'ovalo';
  const grid = el('div', 'patch-grid'), tiles = [];
  const w = numIn(S.settings.patchW || 80, 10, 300, 0.5), h = numIn(S.settings.patchH || 52, 10, 300, 0.5), inset = numIn(S.settings.patchInset ?? 2.5, 0, 20, 0.5), copies = numIn(1, 1, 60, 1);
  const drawTile = (c, key) => { const x = c.getContext('2d'), W = c.width, H = c.height, ww = Number(w.value) || 80, hh = Number(h.value) || 52, k = Math.min((W - 16) / ww, (H - 16) / hh), pts = PATCH_SHAPES[key][1](ww, hh);
    x.clearRect(0, 0, W, H); x.save(); x.translate((W - ww * k) / 2, (H - hh * k) / 2); x.scale(k, k); x.beginPath(); pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); x.fillStyle = 'rgba(255,255,255,.06)'; x.fill(); x.strokeStyle = '#ff3b3b'; x.lineWidth = 1.6 / k; x.stroke(); x.restore(); };
  for (const [key, [name]] of Object.entries(PATCH_SHAPES)) { const b = el('button', 'patch-tile' + (key === shape ? ' on' : '')); b.type = 'button'; const c = document.createElement('canvas'); c.width = 150; c.height = 100; b.append(c, el('span', '', name)); b.onclick = () => { shape = key; for (const t of tiles) t.classList.toggle('on', t === b); }; tiles.push(b); grid.append(b); b._c = c; b._k = key; }
  const redraw = () => tiles.forEach((t) => drawTile(t._c, t._k));
  const sizes = el('div', 'chips'); for (const [name, a, bb] of PATCH_SIZES) { const c = el('button', 'chip', `${name} · ${a}×${bb}`); c.type = 'button'; c.onclick = () => { w.value = a; h.value = bb; redraw(); }; sizes.append(c); }
  for (const x of [w, h]) x.addEventListener('input', redraw);
  const g2 = el('div', 'grid2'); g2.append(labeled('Ancho (mm)', w), labeled('Alto (mm)', h), labeled('Borde marcado por dentro (mm, 0 = sin borde)', inset), labeled('Cuántos', copies));
  redraw();
  const r = await modal('Plantilla de parche para gorra', [grid, sizes, g2, el('p', 'note', 'Se crea la forma de corte (rojo) y, si quieres, un borde marcado (azul) por dentro. Luego pon tu logo encima o usa «Nombres o números en esta pieza». Medidas típicas del frente de una gorra: hasta unos 95 × 60 mm.')],
    [{label: 'Cancelar', value: 'no'}, {label: 'Crear', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return;
  const W = Number(w.value) || 80, H = Number(h.value) || 52, ins = Math.max(0, Number(inset.value) || 0);
  S.settings.patchShape = shape; S.settings.patchW = W; S.settings.patchH = H; S.settings.patchInset = ins; saveSettings();
  const outer = PATCH_SHAPES[shape][1](W, H);
  const els = [{id: uid('e'), z: 1, tag: 'path', subpaths: [{points: outer, closed: true}], fill: null, stroke: {...ROLES.cut.stroke}}];
  if (ins > 0) { try { const inner = offsetRing(outer, -ins); if (inner?.length > 2) els.push({id: uid('e'), z: 2, tag: 'path', subpaths: [{points: inner, closed: true}], fill: null, stroke: {...ROLES.engrave.stroke}}); } catch {} }
  const name = `Parche ${PATCH_SHAPES[shape][0].toLowerCase()} ${fmt(W)}×${fmt(H)}`;
  const inst = addPart(makePart(els, [], [{points: outer, depth: 0, area: Math.abs(area(outer))}], name), name);
  const n = Math.max(1, Number(copies.value) || 1);
  if (n > 1) { for (let k = 1; k < n; k++) S.instances.push({id: uid('i'), part: inst.part, sheet: -1, x: 0, y: 0, rot: 0}); refreshAll(); startNesting(); }
  toast(`${name} creado. Pon tu logo encima o agrega nombres (clic derecho).`, 'ok', 6000);
}
async function shapeDialog() {
  const kind = el('select'); for (const [v, t] of [['rect', 'Rectángulo'], ['ellipse', 'Círculo / elipse'], ['polygon', 'Polígono'], ['star', 'Estrella']]) kind.append(new Option(t, v));
  const w = numIn(50, 1, 2000), h = numIn(50, 1, 2000), rad = numIn(0, 0, 500), sides = numIn(6, 3, 64, 1), inner = numIn(0.5, 0.1, 0.95, 0.05), role = roleSelect('cut');
  const g = el('div', 'grid2'); g.append(labeled('Forma', kind), labeled('Qué hacer', role), labeled('Ancho (mm)', w), labeled('Alto (mm)', h), labeled('Radio de esquinas (mm)', rad), labeled('Lados / puntas', sides), labeled('Hundimiento de la estrella', inner));
  const r = await modal('Agregar forma', [g, el('p', 'note', 'Para un círculo pon el mismo ancho y alto.')], [{label: 'Cancelar', value: 'no'}, {label: 'Agregar', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return;
  const s = shapeGeometry({kind: kind.value, width: Number(w.value) || 50, height: Number(h.value) || 50, radius: Number(rad.value) || 0, sides: Number(sides.value) || 6, inner: Number(inner.value) || 0.5, role: role.value});
  addPart(makePart(s.elements, [], role.value === 'cut' ? s.rings.map((points) => ({points, depth: 0, area: Math.abs(area(points))})) : [], kind.selectedOptions[0].text), kind.selectedOptions[0].text);
}
/** Vectorizar: usa la imagen seleccionada; si no hay, pide un archivo y lo importa primero. */
async function traceDialog() {
  let inst = selected()[0], part = inst && partById.get(inst.part);
  if (!part?.geom.images[0]) {
    if (S.nesting) return;
    const files = (await lz.files.openDesigns()).filter((f) => f.kind === 'image').slice(0, 1); if (!files.length) { toast('Elige una imagen PNG o JPG para vectorizarla.', 'info'); return; }
    const had = new Set(S.parts.map((p) => p.id)); await importFiles(files);
    part = S.parts.find((p) => !had.has(p.id)); inst = part && S.instances.find((i) => i.part === part.id); if (!inst) return;
    if (inst.sheet < 0) { const spot = freeSpot(part.geom), sb = sheetBox(); Object.assign(inst, {sheet: S.sheet, x: spot ? spot[0] : sb.width / 2, y: spot ? spot[1] : sb.height / 2}); }
    S.selection = new Set([inst.id]); refreshAll();
  }
  const im = part.geom.images[0], m = im.matrix, img = await loadImage(im.href);
  const r = await openVectorizer({img, name: part.name, widthMm: im.width * Math.hypot(m[0], m[1]), roles: [['raster', 'Grabado'], ['engrave', 'Marcado'], ['cut', 'Corte']]});
  if (!r) return;
  const sx = im.width / r.w, sy = im.height / r.h, k = sx * Math.hypot(m[0], m[1]), toPart = ([x, y]) => applyM(m, [im.x + x * sx, im.y + y * sy]), els = [], cuts = [];
  r.layers.forEach((l, n) => {
    const subpaths = l.paths.map((p) => ({points: flattenPath(p, 0.01 / Math.max(1e-6, k)).map(toPart), closed: p.closed})).filter((q) => q.points.length > (q.closed ? 2 : 1)); if (!subpaths.length) return;
    const R = ROLES[l.role], solid = l.role === 'raster' && !l.line;
    els.push({id: uid('t'), z: 9999 + n, tag: 'path', fill: solid ? {...R.fill, rule: 'evenodd'} : null, stroke: solid ? null : {...(R.stroke || {color: '#000000'}), ...(l.role === 'raster' ? {widthMm: Math.max(0.1, (r.lineWidth || 1) * k)} : {})}, subpaths});
    if (l.role === 'cut') l.paths.forEach((p, q) => { if (subpaths[q]?.closed) cuts.push({points: subpaths[q].points, depth: p.hole ? 1 : 0, area: Math.abs(area(subpaths[q].points))}); });
  });
  if (!els.length) return;
  commit();
  const g0 = part.geom, others = g0.elements, images = r.keep ? g0.images : g0.images.filter((x) => x !== im);
  const rings = cuts.length ? cuts : others.length || images.length ? g0.rings.map((points) => ({points, depth: 0, area: Math.abs(area(points))})) : [];
  const geom = makePart([...others, ...els], images, rings, part.name), shift = geom.center; part.geom = geom;
  // La pieza se recentra en su nueva forma: se compensa cada copia para que el dibujo no se mueva de lugar.
  for (const i of S.instances.filter((x) => x.part === part.id)) { const c = applyM(instanceMatrix({...i, x: 0, y: 0}), shift); i.x += c[0]; i.y += c[1]; }
  syncPlan(); refreshAll(); toast(`Vector listo: ${els.reduce((t, e) => t + e.subpaths.length, 0)} ${r.mode === 'line' ? 'líneas' : 'contornos'}. Ctrl+Z regresa la imagen.`, 'ok');
}
/** Negativo del grabado vectorial: lo negro dentro del contorno rojo pasa a no grabarse y viceversa. */
const hasVectorEngrave = (p) => p.geom.elements.some((e) => (e.fill && colorRole(e.fill.color) === 'raster') || (e.stroke && colorRole(e.stroke.color) === 'raster'));
function invertVectors() {
  const parts = [...new Set(selected().map((i) => i.part))].map((id) => partById.get(id)).filter((p) => p && hasVectorEngrave(p));
  if (!parts.length) { toast('La selección no tiene grabado vectorial (relleno negro) para invertir.', 'info'); return; }
  let next;
  try { next = parts.map((part) => invertEngraving(part.geom.elements)); } catch (e) { toast(e.message, 'warn', 7000); return; }
  commit();
  parts.forEach((part, k) => {
    const g0 = part.geom;
    const geom = makePart(next[k], g0.images, g0.rings.map((points) => ({points, depth: 0, area: Math.abs(area(points))})), part.name);
    // El contorno de material no cambia, pero makePart recentra por la caja: se compensa cada copia.
    const shift = geom.center; geom.area = g0.area;
    part.geom = geom;
    for (const i of S.instances.filter((x) => x.part === part.id)) { const c = applyM(instanceMatrix({...i, x: 0, y: 0}), shift); i.x += c[0]; i.y += c[1]; }
  });
  syncPlan(); refreshAll();
  toast(parts.length > 1 ? `Grabado invertido en ${parts.length} diseños (todas sus copias).` : 'Grabado invertido (todas sus copias). Ctrl+Z lo regresa.', 'ok');
}
async function offsetDialog() {
  const inst = selected()[0], part = inst && partById.get(inst.part);
  if (!part) { toast('Selecciona una pieza.', 'info'); return; }
  const d = numIn(2, -50, 50, 0.1), role = roleSelect('cut');
  const src = el('select'); src.append(new Option('El contorno de la pieza', 'rings'), new Option('Todo lo que tiene la pieza (trazos e imagen)', 'all'));
  if (part.geom.images.length) src.value = 'all';
  const g = el('div', 'grid2'); g.append(labeled('Distancia (mm, negativo = hacia adentro)', d), labeled('Qué hacer con el contorno', role), labeled('Alrededor de', src));
  const r = await modal('Contorno desplazado (offset)', [g, el('p', 'note', 'Ideal para stickers y para cortar alrededor de un grabado. El contorno se agrega a la pieza y se mueve con ella.')], [{label: 'Cancelar', value: 'no'}, {label: 'Crear', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return;
  try {
    let base = part.geom.rings;
    if (src.value === 'all') {
      base = [];
      for (const e of part.geom.elements) for (const sp of e.subpaths) if (sp.closed && sp.points.length > 2) base.push(sp.points);
      for (const im of part.geom.images) {
        const img = await loadImage(im.href), alphaish = (() => { const c = document.createElement('canvas'); c.width = 8; c.height = 8; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 8, 8); const dd = x.getImageData(0, 0, 8, 8).data; for (let i = 3; i < dd.length; i += 4) if (dd[i] < 200) return true; return false; })();
        const {mask, w, h} = maskFromImage(img, {maxSide: 600, mode: alphaish ? 'alpha' : 'dark', threshold: 200});
        base.push(...ringsToImage(traceMask(mask, w, h), w, h, im, 1.2));
      }
      if (!base.length) base = part.geom.rings;
    }
    const rings = offsetRings(base, Number(d.value) || 0);
    if (!rings.length) throw Error('El contorno quedó vacío (distancia muy grande hacia adentro).');
    commit();
    const el0 = {id: uid('o'), z: 9998, tag: 'path', fill: null, stroke: {...(ROLES[role.value].stroke || {color: '#000000', widthMm: 0.1})}, subpaths: rings.map((points) => ({points, closed: true}))};
    if (role.value === 'raster') el0.fill = {color: '#000000', rule: 'evenodd'};
    // El contorno nuevo define el material de la pieza si es de corte (para acomodar).
    const g0 = part.geom, all = [...g0.elements, el0];
    const geom = makePart(all, g0.images, role.value === 'cut' ? rings.map((points) => ({points, depth: 0, area: Math.abs(area(points))})) : g0.rings.map((points) => ({points, depth: 0, area: Math.abs(area(points))})), part.name);
    const shift = geom.center; // makePart recentra: se compensa la posición de cada copia
    part.geom = geom;
    for (const i of S.instances.filter((x) => x.part === part.id)) { const c = applyM(instanceMatrix({...i, x: 0, y: 0}), shift); i.x += c[0]; i.y += c[1]; }
    syncPlan(); refreshAll(); toast('Contorno agregado a la pieza.', 'ok');
  } catch (e) { toast(e.message, 'warn', 7000); }
}
async function arrayDialog() {
  const inst = selected()[0]; if (!inst) { toast('Selecciona una pieza.', 'info'); return; }
  const b = instanceBounds(geomOf(inst.part), inst);
  const cols = numIn(3, 1, 50, 1), rows = numIn(2, 1, 50, 1), gx = numIn(3, 0, 200), gy = numIn(3, 0, 200);
  const g = el('div', 'grid2'); g.append(labeled('Columnas', cols), labeled('Filas', rows), labeled('Separación horizontal (mm)', gx), labeled('Separación vertical (mm)', gy));
  const r = await modal('Repetir en matriz', [g, el('p', 'note', `Pieza de ${fmt(b.width)} × ${fmt(b.height)} mm. Las copias que no quepan en la cama se omiten.`)], [{label: 'Cancelar', value: 'no'}, {label: 'Crear', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return;
  const C = Math.round(Number(cols.value) || 1), R = Math.round(Number(rows.value) || 1), sx = b.width + (Number(gx.value) || 0), sy = b.height + (Number(gy.value) || 0);
  const sh = S.settings.sheet, bed = S.settings.bed;
  commit();
  const ids = [inst.id]; let skipped = 0;
  for (let rr = 0; rr < R; rr++) for (let cc = 0; cc < C; cc++) {
    if (!rr && !cc) continue;
    const nx = b.x + cc * sx, ny = b.y + rr * sy;
    if (nx + sh.x + b.width > bed.width + 1e-6 || ny + sh.y + b.height > bed.height + 1e-6) { skipped++; continue; }
    const n = {...inst, id: uid('i'), x: inst.x + cc * sx, y: inst.y + rr * sy}; S.instances.push(n); ids.push(n.id);
  }
  S.selection = new Set(ids); refreshAll();
  toast(`${ids.length} piezas en matriz${skipped ? ` (${skipped} no cabían en la cama)` : ''}.`, 'ok');
}


/* ------------------------------------------------------------ cámara */
const cam = createCamera();
let camTimer = null, camH = null;
function camCal() { return S.settings.camera || {}; }
function computeCamH() {
  const c = camCal(); camH = null;
  if (!c.points || c.points.length !== 4 || !c.rect) return;
  const {x, y, width: w, height: h} = c.rect;
  try { camH = homography([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], c.points); } catch { camH = null; }
}
function cameraLayer() {
  if (!cam.on || !cam.ready() || !camH) return null;
  return {source: cam.video, w: cam.video.videoWidth, h: cam.video.videoHeight, H: camH, alpha: S.settings.camAlpha || 0.85};
}
async function cameraToggle(on = !cam.on) {
  try {
    if (on) {
      await cam.start(camCal().deviceId || '');
      computeCamH();
      clearInterval(camTimer); camTimer = setInterval(() => view.redraw(), 200);
      if (!camH) toast('Cámara encendida. Calíbrala una vez para que la imagen coincida con la cama.', 'info', 7000);
      paintCameraDevices();
    } else { cam.stop(); clearInterval(camTimer); view.redraw(); }
  } catch (e) { toast('No se pudo abrir la cámara: ' + (e.message || e), 'warn', 7000); }
  $('camToggle').textContent = cam.on ? 'Apagar' : 'Encender'; $('btnCam').classList.toggle('on', cam.on);
}
async function paintCameraDevices() {
  try {
    const list = await cam.devices(), sel = $('camDevice');
    sel.replaceChildren(new Option('Predeterminada', ''), ...list.map((d, i) => new Option(d.label || `Cámara ${i + 1}`, d.deviceId)));
    sel.value = camCal().deviceId || '';
  } catch {}
}
async function cameraCalibrate() {
  if (!cam.on) await cameraToggle(true);
  if (!cam.ready()) { toast('La cámara todavía no da imagen.', 'warn'); return; }
  const vw = cam.video.videoWidth, vh = cam.video.videoHeight;
  const shot = el('canvas'); shot.width = vw; shot.height = vh; shot.getContext('2d').drawImage(cam.video, 0, 0);
  const view2 = el('canvas'); view2.className = 'cam-cal'; view2.width = 760; view2.height = Math.round(760 * vh / vw);
  const pts = [], names = ['arriba a la izquierda', 'arriba a la derecha', 'abajo a la derecha', 'abajo a la izquierda'];
  const tip = el('p', 'note');
  const paint = () => {
    const g = view2.getContext('2d'); g.drawImage(shot, 0, 0, view2.width, view2.height);
    g.strokeStyle = '#ff4d5e'; g.fillStyle = '#ff4d5e'; g.lineWidth = 2; g.font = '14px Segoe UI';
    pts.forEach((p, i) => { const x = p[0] * view2.width, y = p[1] * view2.height; g.beginPath(); g.arc(x, y, 6, 0, 7); g.stroke(); g.fillText(String(i + 1), x + 8, y - 8); });
    if (pts.length > 1) { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, p[0] * view2.width, p[1] * view2.height)); if (pts.length === 4) g.closePath(); g.stroke(); }
    tip.textContent = pts.length < 4 ? `Haz clic en la esquina ${names[pts.length]} del rectángulo de referencia (${pts.length + 1} de 4).` : 'Listo. Revisa las medidas del rectángulo y guarda.';
  };
  view2.onclick = (e) => { if (pts.length >= 4) pts.length = 0; const r = view2.getBoundingClientRect(); pts.push([(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]); paint(); };
  const c = camCal(), rect = c.rect || {x: 0, y: 0, width: S.settings.bed.width, height: S.settings.bed.height};
  const rx = numIn(rect.x, 0, 2000), ry = numIn(rect.y, 0, 2000), rw = numIn(rect.width, 10, 2000), rh = numIn(rect.height, 10, 2000);
  const g = el('div', 'grid2'); g.append(labeled('Rectángulo X (mm)', rx), labeled('Rectángulo Y (mm)', ry), labeled('Ancho (mm)', rw), labeled('Alto (mm)', rh));
  paint();
  const r = await modal('Calibrar cámara', [view2, tip, g, el('p', 'note', 'Más preciso: corta o marca con el láser un rectángulo grande en cartón (p. ej. 300 × 300 mm en X 50, Y 50), déjalo en la cama y marca sus esquinas. Si no, usa las esquinas de la cama.')], [{label: 'Cancelar', value: 'no'}, {label: 'Guardar calibración', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return;
  if (pts.length !== 4) { toast('Marca las 4 esquinas.', 'warn'); return; }
  S.settings.camera = {...c, points: pts, rect: {x: Number(rx.value) || 0, y: Number(ry.value) || 0, width: Number(rw.value) || 100, height: Number(rh.value) || 100}};
  saveSettings(); computeCamH(); view.redraw(); toast('Cámara calibrada.', 'ok');
}

/* ------------------------------------------------------------ agrupar / desagrupar */
/** Separa una pieza en sus partes (por contornos de corte; si no hay, por cada trazo). Mantiene la posición de cada parte. */
function ungroupSelection() {
  const ids = [...new Set(selected().map((i) => i.part))]; if (!ids.length) return;
  let made = 0;
  const plans = [];
  for (const id of ids) {
    const part = partById.get(id), g = part.geom;
    const design = {name: part.name, elements: g.elements, images: g.images, layers: layersOf(g.elements, g.images), bbox: boundsOf(g.elements, g.images)};
    let pieces = splitDesign(design, {split: true, name: part.name});
    if (pieces.length < 2) {
      // Sin contornos que separar: cada trazo o imagen queda como pieza propia.
      const units = [...g.elements.map((e) => ({els: [e], ims: []})), ...g.images.map((im) => ({els: [], ims: [im]}))];
      if (units.length < 2) continue;
      pieces = units.map((u, k) => makePart(u.els, u.ims, [], `${part.name} · ${k + 1}`));
    }
    plans.push([part, pieces]);
  }
  if (!plans.length) { toast('Esta pieza ya no se puede separar más.', 'info'); return; }
  commit();
  const newSel = [];
  for (const [part, pieces] of plans) {
    const copies = S.instances.filter((i) => i.part === part.id);
    const newParts = pieces.map((geom) => ({id: uid('p'), name: geom.name, file: part.file, rotate: part.rotate, geom}));
    for (const np of newParts) { S.parts.push(np); partById.set(np.id, np); }
    for (const inst of copies) {
      const m = instanceMatrix(inst);
      newParts.forEach((np) => {
        const c = applyM(m, np.geom.center);
        const ni = {id: uid('i'), part: np.id, sheet: inst.sheet, x: c[0], y: c[1], rot: inst.rot};
        S.instances.push(ni); if (S.selection.has(inst.id)) newSel.push(ni.id);
      });
    }
    S.instances = S.instances.filter((i) => i.part !== part.id);
    S.parts = S.parts.filter((p) => p !== part); made += newParts.length;
  }
  reindex(); S.selection = new Set(newSel); refreshAll();
  toast(`Separado en ${made} piezas.`, 'ok');
}
/** Une las piezas seleccionadas (de la misma hoja) en una sola pieza. */
function groupSelection() {
  const sel = selected(); if (sel.length < 2) { toast('Selecciona dos o más piezas para agruparlas.', 'info'); return; }
  const elements = [], images = [], rings = [];
  for (const i of sel) {
    const g = geomOf(i.part), m = instanceMatrix(i), f = (q) => applyM(m, q);
    for (const e of g.elements) elements.push({...e, id: uid('e'), subpaths: e.subpaths.map((sp) => ({...sp, points: sp.points.map(f)}))});
    for (const im of g.images) images.push({...im, id: uid('im'), matrix: mul(m, im.matrix), corners: im.corners.map(f)});
    for (const r of g.rings) rings.push({points: r.map(f), depth: 0, area: Math.abs(area(r))});
  }
  // Material: los anillos de cada pieza (con sus huecos, par-impar).
  const geom = makePart(elements, images, rings.map((r) => ({...r})), 'Grupo');
  geom.area = sel.reduce((a, i) => a + geomOf(i.part).area, 0);
  commit();
  const part = {id: uid('p'), name: `Grupo de ${sel.length}`, file: 'grupo', rotate: true, geom};
  S.parts.push(part); partById.set(part.id, part);
  const inst = {id: uid('i'), part: part.id, sheet: sel[0].sheet, x: geom.center[0], y: geom.center[1], rot: 0};
  const drop = new Set(sel.map((i) => i.id));
  S.instances = S.instances.filter((i) => !drop.has(i.id)); S.instances.push(inst);
  // Piezas que ya no tienen copias se quitan de la lista.
  S.parts = S.parts.filter((p) => S.instances.some((i) => i.part === p.id)); reindex();
  S.selection = new Set([inst.id]); refreshAll();
  toast(`Agrupadas ${sel.length} piezas en una.`, 'ok');
}

/* ------------------------------------------------------------ paleta de colores (como LightBurn) */
const PALETTE = [['raster', FIXED.raster, '#000000', 'Grabado'], ['engrave', FIXED.engrave, '#0000ff', 'Marcado'], ['cut', FIXED.cut, '#ff0000', 'Corte']];
function paintPalette() {
  const bar = $('palette'); if (!bar) return;
  bar.replaceChildren(...PALETTE.map(([role, id, color, label]) => {
    const o = opById(id), wrap = el('div', 'pal-wrap' + (hiddenRoles.has(role) ? ' hidden-layer' : '')), b = el('button', 'pal' + (o?.enabled ? '' : ' off'));
    b.title = `${label}: clic con piezas seleccionadas = pasarlas a ${label.toLowerCase()}. Clic sin selección o clic derecho = ajustes del color. Alt+clic = enviar solo esta capa (otra vez = todas).`;
    const sw = el('span', 'sw'); sw.style.background = color;
    b.append(sw, el('b', '', label), el('small', '', o ? (o.enabled ? `${o.speed} mm/s · ${o.passes}×${S.settings.board === 'M3' ? ` · ${o.power}%` : ''}` : 'no se envía') : ''));
    b.onclick = (e) => { if (e.altKey) { soloLayer(id); return; } S.selection.size ? recolorSelection(role) : layerPopover(id, b); };
    b.oncontextmenu = (e) => { e.preventDefault(); layerPopover(id, b); };
    // Ojo: oculta la capa en la mesa (solo la vista; no cambia lo que se envía).
    const eye = el('button', 'pal-eye'); eye.type = 'button'; eye.dataset.icon = hiddenRoles.has(role) ? 'eye-off' : 'eye';
    eye.title = hiddenRoles.has(role) ? `Mostrar ${label.toLowerCase()} en la mesa` : `Ocultar ${label.toLowerCase()} en la mesa (no cambia lo que se envía)`;
    eye.onclick = () => { hiddenRoles.has(role) ? hiddenRoles.delete(role) : hiddenRoles.add(role); paintPalette(); view.redraw(); };
    wrap.append(eye, b);
    return wrap;
  }));
  paintIcons(bar); layersV3?.paint();
}
let layersV3 = null;
/** Capas ocultas en la mesa (solo vista). */
const hiddenRoles = new Set();
let soloSaved = null;
/** Alt+clic en una capa: se envía solo esa; repetir restaura las que estaban. */
function soloLayer(id) {
  commit();
  if (soloSaved && soloSaved.id === id) { for (const op of S.plan.operations) op.enabled = soloSaved.state[op.id] ?? op.enabled; soloSaved = null; toast('Se envían otra vez las capas que tenías.', 'info'); }
  else { const state = soloSaved?.state || Object.fromEntries(S.plan.operations.map((op) => [op.id, op.enabled])); for (const op of S.plan.operations) op.enabled = op.id === id; soloSaved = {id, state}; toast(`Solo se enviará ${opById(id).name.toLowerCase()}. Alt+clic otra vez para volver.`, 'info', 6000); }
  paintPlan(); paintPalette(); scheduleAnalysis();
}
/** Cambia la operación de las piezas seleccionadas (todas sus copias) cambiando el color de sus trazos. */
function recolorSelection(role) {
  const parts = [...new Set(selected().map((i) => i.part))].map((id) => partById.get(id)).filter(Boolean);
  if (!parts.length) return;
  commit();
  for (const p of parts) {
    const color = PALETTE.find((x) => x[0] === role)[2];
    p.geom = {...p.geom, elements: p.geom.elements.map((e) => role === 'raster'
      ? {...e, fill: {color, rule: e.fill?.rule || 'nonzero'}, stroke: e.subpaths.some((sp) => sp.closed) ? null : {color, widthMm: e.stroke?.widthMm || 0.3}}
      : {...e, fill: null, stroke: {color, widthMm: e.stroke?.widthMm || 0.1}})};
  }
  syncPlan(); refreshAll();
  toast(`${parts.length === 1 ? 'Pieza pasada' : parts.length + ' piezas pasadas'} a ${PALETTE.find((x) => x[0] === role)[3].toLowerCase()}.`, 'ok');
}
async function layerPopover(id) {
  const o = opById(id), m3 = S.settings.board === 'M3';
  const f = (label, key, min, max) => { const l = el('label', '', label); const i = el('input'); i.type = 'number'; i.min = min; i.max = max; i.value = o[key]; i.dataset.key = key; l.append(i); return l; };
  const g = el('div', 'grid2'); g.append(f('Velocidad (mm/s)', 'speed', id === FIXED.raster ? 10 : 1, id === FIXED.cut ? 100 : 500), f('Pasadas', 'passes', 1, 10)); if (m3) g.append(f('Potencia (%)', 'power', 1, 100));
  const on = el('label', 'check'); const c = el('input'); c.type = 'checkbox'; c.checked = o.enabled; on.append(c, document.createTextNode(' Activo'));
  const save = el('label', 'check'); const sc = el('input'); sc.type = 'checkbox'; save.append(sc, document.createTextNode(currentMaterial() ? ` Guardar también en el material «${currentMaterial().name}»` : ' (Elige un material en Corte para poder guardarlo)')); sc.disabled = !currentMaterial();
  const r = await modal(`Ajustes de ${o.name}`, [g, on, save], [{label: 'Cancelar', value: 'no'}, {label: 'Aplicar', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return;
  commit();
  for (const i of g.querySelectorAll('input')) { const v = Number(i.value); if (v >= Number(i.min) && v <= Number(i.max)) o[i.dataset.key] = i.dataset.key === 'speed' ? v : Math.round(v); }
  o.enabled = c.checked;
  if (sc.checked && currentMaterial()) { currentMaterial().ops = opsSnapshot(); saveSettings(); }
  paintPlan(); scheduleAnalysis();
}

/* ------------------------------------------------------------ acomodo */
function nestItems({fill = null, only = null} = {}) {
  const s = S.settings, items = [];
  for (const p of S.parts) {
    const count = fill ? (p.id === fill.part ? fill.copies : 0) : S.instances.filter((i) => i.part === p.id && !i.locked && (!only || only.has(i.id))).length;
    if (!count) continue;
    // Sin huecos: solo el contorno exterior (el anillo de mayor área).
    const rings = s.useHoles ? p.geom.rings : [p.geom.rings.reduce((a, r) => (Math.abs(area(r)) > Math.abs(area(a)) ? r : a), p.geom.rings[0])];
    items.push({key: p.id, rings, area: p.geom.area, rotate: p.rotate !== false, copies: count});
  }
  return items;
}
const area = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return a / 2; };

function startNesting({fill = null, only = null, toSheet = 0} = {}) {
  if (S.nesting) return;
  readNestFields();
  const s = S.settings;
  const items = nestItems({fill, only});
  if (!items.length) { toast('No hay piezas para acomodar. Importa un diseño primero.', 'warn'); return; }
  const oc = activeOffcut();
  const input = {sheet: {width: s.sheet.width, height: s.sheet.height}, spacing: s.spacing, margin: s.margin, cell: s.precision,
    rotationStep: s.rotation, maxSheets: fill || oc ? 1 : s.multiSheet || only ? 50 : 1, items, sheetSpecs: only ? [] : nestSheetSpecs(fill)};
  const before = fill || only ? null : layoutOf(S.instances.filter((i) => i.sheet >= 0 && !i.locked).map((i) => ({key: i.part, sheet: i.sheet, x: i.x, y: i.y, deg: i.rot})));
  const total = items.reduce((a, it) => a + it.copies, 0);
  const t0 = performance.now();
  $('btnNest').hidden = true; $('btnStopNest').hidden = false; $('nestLive').hidden = false; $('trayBanner').hidden = true;
  $('liveUsage').textContent = '—'; $('liveMeta').textContent = 'Preparando formas…'; $('liveProgress').value = 0;
  let best = null;
  S.selection.clear();
  const timeLimitMs = s.time * 1000;
  const run = runNesting(input, {
    threads: s.threads, timeLimitMs, earlyStopMs: s.earlyStop ? s.earlyStopSec * 1000 : 0,
    onBest(r) {
      best = r;
      // Vista en vivo de la hoja actual (como el plugin): las piezas se reacomodan mientras busca.
      const ghost = r.placements.filter((p) => p.sheet === Math.min(S.sheet, r.sheets - 1)).map((p, k) => ({id: 'g' + k, part: p.key, x: p.x, y: p.y, rot: p.deg}));
      view.setGhost(ghost);
      $('liveUsage').textContent = Math.round(r.usage * 100) + '%';
    },
    onProgress({evaluations, elapsed, threads}) {
      $('liveProgress').value = Math.min(1, elapsed / timeLimitMs);
      $('liveMeta').innerHTML = '';
      const lines = [best ? `${total - best.unplaced} de ${total} piezas · ${best.sheets} hoja${best.sheets === 1 ? '' : 's'}` : 'Buscando…', `${evaluations.toLocaleString('es')} pruebas · ${threads} hilo${threads === 1 ? '' : 's'} · ${(elapsed / 1000).toFixed(1)} s`];
      $('liveMeta').append(...lines.flatMap((l, i) => i ? [document.createElement('br'), document.createTextNode(l)] : [document.createTextNode(l)]));
    },
    onDone({best: r, bests, evaluations, reason, ms}) {
      S.nesting = null; view.setGhost(null); liveSim?.refresh();
      $('btnNest').hidden = false; $('btnStopNest').hidden = true; $('nestLive').hidden = true;
      if (reason.startsWith('error:')) { toast('El acomodo falló: ' + reason.slice(6), 'err'); refreshAll(); return; }
      if (!r) { toast('No se encontró acomodo.', 'warn'); refreshAll(); return; }
      const after = layoutOf(r.placements), total0 = total;
      const finish = (chosen) => {
      const r = chosen, mt = layoutOf(r.placements);
      applyNest(r, {fill, only, toSheet});
      const res = $('nestResult'); res.hidden = false; res.replaceChildren();
      const lines = [
        ['Colocadas', `${total0 - r.unplaced} de ${total0}${fill ? ' (llenado)' : ''}${r.unplaced ? ` · ${r.unplaced} pendientes en la bandeja` : ''}`],
        ['De la hoja completa', `${Math.round(mt.sheetPct * 100)}% (${r.sheets} hoja${r.sheets === 1 ? '' : 's'}${activeOffcut() ? ', retazo' : ''})`],
        ['De la franja usada', `${Math.round(r.usage * 100)}%`],
        ['Sobrante reutilizable', mt.reusable ? `${fmt(mt.reusable.width)} × ${fmt(mt.reusable.height)} mm` : 'ninguno útil'],
        ['Área desperdiciada', `${fmt(mt.waste / 100, 0)} cm²`],
        ...(before && before.placed ? [['Contra el acomodo anterior', compareText(before, mt)]] : []),
        ['Parte usada de la última hoja', r.used ? `${fmt(r.used.width)} × ${fmt(r.used.height)} mm` : '—'],
        ['Búsqueda', `${evaluations.toLocaleString('es')} pruebas en ${(ms / 1000).toFixed(1)} s${reason === 'stopped' ? ' (detenida)' : ''}`],
      ];
      for (const [k, v] of lines) { const d = el('div'); d.append(document.createTextNode(k + ': '), el('b', '', v)); res.append(d); }
      if (r.unplaced && !fill) toast(`${r.unplaced} pieza${r.unplaced === 1 ? '' : 's'} no caben en la hoja (más grandes que la hoja o sin hojas extra). Quedan en la bandeja.`, 'warn', 8000);
      status(`Acomodo listo: las piezas ocupan ${Math.round(r.usage * 100)}% de la franja usada (abajo, el % de la hoja completa).`);
      };
      // Si ya había un acomodo, se conserva hasta aceptar el nuevo: se comparan las alternativas.
      if (before && before.placed && !fill) proposeLayouts(before, bests?.length ? bests : [r], total0).then((pick) => { if (pick) finish(pick); else { view.setGhost(null); status('Se conservó el acomodo anterior.'); refreshAll(); } });
      else finish(r);
    },
  });
  S.nesting = run; liveSim?.refresh();
  status(`Acomodando ${total} piezas en ${run.threads} hilo${run.threads === 1 ? '' : 's'}…`);
}
/* ------------------------------------------------------------ retazos, piezas fijas y comparación de acomodos */
const offcuts = createOffcutStore();
function activeOffcut() {
  const a = S.settings.offcutSheet; if (!a?.id) return null;
  const o = offcuts.get(a.id); return o && o.status !== 'usado' ? o : null;
}
/** Hojas especiales para el acomodo: piezas fijas como obstáculos y, si hay retazo, su contorno y zonas inútiles. */
function nestSheetSpecs(fill = null) {
  const specs = [], oc = activeOffcut(), at = (k) => (specs[k] ||= {obstacles: []});
  for (const i of S.instances) if (i.locked && i.sheet >= 0) { const k = fill ? (i.sheet === S.sheet ? 0 : -1) : i.sheet; if (k >= 0) at(k).obstacles.push(placedRings(i)); }
  if (oc) { at(0).outline = oc.outline; for (const u of oc.unusable) at(0).obstacles.push([u]); }
  return specs;
}
/** Métricas de un acomodo: colocadas, hojas, % de la hoja completa, sobrante reutilizable, desperdicio y traslado. */
function layoutOf(pl) {
  const sb = sheetBox(), oc = activeOffcut(), m = S.settings.margin || 0, sp = S.settings.spacing || 0;
  const usable = oc ? oc.area : sb.width * sb.height;
  const sheets = [...new Set(pl.map((p) => p.sheet))].sort((a, b) => a - b), last = sheets.at(-1);
  let partArea = 0, usedH = 0, travel = 0;
  const centers = new Map();
  for (const p of pl) {
    const g = geomOf(p.key); if (!g) continue; partArea += g.area;
    const b = instanceBounds(g, {x: p.x, y: p.y, rot: p.deg});
    if (p.sheet === last) usedH = Math.max(usedH, b.y + b.height);
    if (!centers.has(p.sheet)) centers.set(p.sheet, []); centers.get(p.sheet).push([b.x + b.width / 2, b.y + b.height / 2]);
  }
  // Traslado aproximado: recorrido por cercanía entre los centros de las piezas, desde (0,0).
  for (const list of centers.values()) { let at = [0, 0]; const rest = list.slice(); while (rest.length) { let k = 0, d = Infinity; rest.forEach((c, i) => { const e = Math.hypot(c[0] - at[0], c[1] - at[1]); if (e < d) { d = e; k = i; } }); travel += d; at = rest.splice(k, 1)[0]; } }
  const full = sheets.length * usable, freeH = sb.height - usedH - sp - m;
  const reusable = !oc && sheets.length && freeH >= 30 ? {width: Math.max(0, sb.width - 2 * m), height: freeH} : null;
  const waste = Math.max(0, full - partArea - (reusable ? reusable.width * reusable.height : 0));
  return {placed: pl.length, sheets: sheets.length, partArea, sheetPct: full ? partArea / full : 0, reusable, waste, travelS: travel / 120};
}
function compareText(a, b) {
  const parts = [];
  if (b.sheets !== a.sheets) parts.push(`${b.sheets < a.sheets ? '' : '+'}${b.sheets - a.sheets} hoja${Math.abs(b.sheets - a.sheets) === 1 ? '' : 's'}`);
  parts.push(`${b.waste <= a.waste ? 'ahorra' : 'gasta'} ${fmt(Math.abs(a.waste - b.waste) / 100, 0)} cm² de material`);
  parts.push(`traslado ${b.travelS <= a.travelS ? '−' : '+'}${fmtTime(Math.abs(a.travelS - b.travelS))}`);
  return parts.join(' · ');
}
/** Muestra el acomodo anterior y las alternativas nuevas; nada cambia hasta aceptar. Devuelve la elegida o null. */
async function proposeLayouts(before, cands, total) {
  const seen = new Set(), alts = [];
  for (const r of cands.slice().sort((a, b) => a.fitness - b.fitness)) { const k = `${r.unplaced}|${r.sheets}|${Math.round(r.used?.height || 0)}|${Math.round(r.usage * 100)}`; if (seen.has(k)) continue; seen.add(k); alts.push({r, m: layoutOf(r.placements)}); if (alts.length === 3) break; }
  const rows = [{name: 'Anterior', m: before, r: null}, ...alts.map((a, i) => ({name: `Opción ${String.fromCharCode(65 + i)}`, ...a}))];
  // Ganador por criterio entre TODAS las filas (incluido el anterior), para no presumir una mejora que no hay.
  const bestBy = (f) => rows.reduce((b, x) => (f(x.m) < f(b.m) - 1e-9 ? x : b), rows[0]);
  const wins = new Map([[bestBy((m) => m.waste), 'menos desperdicio'], [bestBy((m) => m.travelS), 'menos traslado']]);
  const fewer = bestBy((m) => m.sheets * 1e9 - m.placed); wins.set(fewer, [wins.get(fewer), 'menos hojas'].filter(Boolean).join(' · '));
  const table = el('table', 'samples'), head = el('tr');
  for (const h of ['', 'Colocadas', 'Hojas', 'Hoja completa', 'Sobrante útil', 'Desperdicio', 'Traslado', '']) head.append(el('th', '', h));
  table.append(head);
  const pick = (i) => { const r = rows[i].r; view.setGhost(r ? r.placements.filter((p) => p.sheet === Math.min(S.sheet, r.sheets - 1)).map((p, k) => ({id: 'g' + k, part: p.key, x: p.x, y: p.y, rot: p.deg})) : null); };
  rows.forEach((x, i) => {
    const tr = el('tr'), radio = el('input'); radio.type = 'radio'; radio.name = 'nestAlt'; radio.value = String(i); radio.checked = i === 1; radio.onchange = () => pick(i);
    const lab = el('label'); lab.append(radio, document.createTextNode(' ' + x.name)); const td0 = el('td'); td0.append(lab); tr.append(td0);
    for (const v of [`${x.m.placed} de ${total}`, String(x.m.sheets), `${Math.round(x.m.sheetPct * 100)}%`, x.m.reusable ? `${fmt(x.m.reusable.width, 0)} × ${fmt(x.m.reusable.height, 0)} mm` : '—', `${fmt(x.m.waste / 100, 0)} cm²`, fmtTime(x.m.travelS), [i ? '' : 'el que tienes ahora', wins.get(x) || ''].filter(Boolean).join(' · ')]) tr.append(el('td', '', v));
    table.append(tr);
  });
  pick(1);
  const wrap = el('div', 'samples-wrap'); wrap.append(table);
  const ans = await modal('Comparar acomodos', [el('p', '', 'Tu acomodo actual se conserva hasta que aceptes otro. En el lienzo ves la opción marcada.'), wrap, el('p', 'note', 'Traslado: estimación del recorrido sin láser entre piezas. Desperdicio: hoja completa menos piezas y menos el sobrante reutilizable.')], [{label: 'Conservar el anterior', value: 'no'}, {label: 'Usar la opción marcada', value: 'yes', kind: 'primary'}]);
  const i = Number(document.querySelector('input[name=nestAlt]:checked')?.value || 1);
  view.setGhost(null);
  return ans === 'yes' && i > 0 ? rows[i].r : null;
}
/* ------------------------------------------------------------ producción en serie */
const RUNS_KEY = 'lznest-series-runs-v1', TPL_KEY = 'lznest-series-templates-v1';
const loadJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const saveJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('No se pudo guardar: ' + e.message, 'err'); } };
let runs = loadJSON(RUNS_KEY, []), seriesTpls = loadJSON(TPL_KEY, []);
const saveRuns = () => saveJSON(RUNS_KEY, runs.slice(0, 60));
const activeRun = () => runs.find((r) => r.id === S.settings.activeRun) || null;
const machineProfile = () => ({board: S.settings.board, bed: machine.machine?.bed || S.settings.bed, accessory: accessoryOf(S.settings.rotary)});
/** Geometría de una pieza con texto dentro de la plantilla (misma lógica que «Texto variable»). */
function namePiece(font, txt, tpl, {height, fitW, dy, role}) {
  const t = textGeometry(font, txt, {height: Math.max(0.5, height), spacing: 0, align: 'center', role});
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const e of t.elements) for (const q of e.subpaths) for (const [x, y] of q.points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const maxW = tpl.geom.width * fitW / 100, k = x1 - x0 > maxW ? maxW / (x1 - x0) : 1, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const tf = ([x, y]) => [(x - cx) * k, (y - cy) * k + dy];
  const textEls = t.elements.map((e) => ({...e, id: uid('e'), subpaths: e.subpaths.map((q) => ({...q, points: q.points.map(tf)}))}));
  const g = tpl.geom;
  return {geom: makePart([...g.elements.map((e) => ({...e, id: uid('e')})), ...textEls], g.images, g.rings.map((points) => ({points, depth: 0, area: Math.abs(area(points))})), txt.slice(0, 30)), scaled: k < 1};
}
/** Estimado y franja usada por hoja (sin construir los trabajos). */
function sheetsReport() {
  const ks = [...new Set(S.instances.filter((i) => i.sheet >= 0).map((i) => i.sheet))].sort((a, b) => a - b), sb = sheetBox();
  return ks.map((k) => {
    let seconds = 0; const d = currentBedDesign(k);
    try { if (d) seconds = analyzePlan(d, identityPlacement(d), S.plan, S.settings.bed, BIG).seconds; } catch {}
    const inst = sheetInstances(k); let maxY = 0, partArea = 0;
    for (const i of inst) { const g = geomOf(i.part); partArea += g?.area || 0; const b = instanceBounds(g, i); maxY = Math.max(maxY, b.y + b.height); }
    return {k, pieces: inst.length, seconds, partArea, stripArea: sb.width * Math.min(sb.height, maxY + (S.settings.spacing || 0))};
  });
}
/** Asistente: datos + plantilla → piezas → acomodo → cotización. */
async function seriesDialog() {
  if (!lz.fonts) { toast('Producción en serie necesita las fuentes de la app de escritorio.', 'warn'); return; }
  fonts ||= await lz.fonts.list();
  const sel = selected().length === 1 ? selected()[0] : null, selPart = sel ? partById.get(sel.part) : null;
  // Plantilla
  const tplSel = el('select'); tplSel.append(new Option(selPart ? `Pieza seleccionada: ${selPart.name}` : '— Selecciona una pieza en la hoja como plantilla —', ''));
  for (const t of seriesTpls) tplSel.append(new Option(`${t.product} · ${t.client || 'cualquier cliente'} · v${t.versions.length}`, t.id));
  const product = el('input'), client = el('input'); product.type = client.type = 'text'; product.placeholder = 'Producto (p. ej. Parche gorra óvalo)'; client.placeholder = 'Cliente (opcional)';
  const tplNote = el('p', 'note');
  const ordSel = el('select'); ordSel.append(new Option('Pedido nuevo', ''), ...orders.filter((o) => !['Entregado'].includes(o.state)).map((o) => new Option(`#${o.number} · ${o.client || 'sin nombre'} · ${o.what || ''}`, String(o.number))));
  // Datos
  const file = el('input'); file.type = 'file'; file.accept = '.csv,.xlsx,text/csv';
  const paste = el('textarea'); paste.rows = 4; paste.className = 'ta'; paste.placeholder = 'O pega aquí desde Excel (con encabezados): Folio, Nombre, Cantidad, Variante…';
  const sample = el('button', 'btn small', 'Guardar archivo de ejemplo'); sample.type = 'button';
  sample.onclick = async () => { try { const at = await lz.studio?.saveFile(SAMPLE_CSV, 'ejemplo-produccion.csv', [{name: 'CSV', extensions: ['csv']}]); if (at) toast('Ejemplo guardado: ábrelo en Excel, llena tus nombres y guárdalo como CSV o XLSX.', 'ok', 7000); } catch (e) { toast(e.message, 'err'); } };
  const mapBox = el('div', 'grid2 series-map'), prevBox = el('div', 'samples-wrap'), info = el('p', 'note'), skipDup = el('input'); skipDup.type = 'checkbox'; skipDup.checked = true;
  let table = null, map = {}, checked = [];
  const paintData = () => {
    mapBox.replaceChildren(); prevBox.replaceChildren(); info.textContent = '';
    if (!table?.rows?.length) return;
    const head = table.rows[0];
    for (const [k, label] of Object.entries(FIELDS)) { const s2 = el('select'); s2.append(new Option('— no usar —', ''), ...head.map((h, i) => new Option(h || `Columna ${i + 1}`, String(i)))); s2.value = map[k] === undefined ? '' : String(map[k]); s2.onchange = () => { if (s2.value === '') delete map[k]; else map[k] = Number(s2.value); paintData(); }; mapBox.append(labeled(label, s2)); }
    checked = validateRows(table.rows, map);
    const t = el('table', 'samples'), hr = el('tr'); for (const h of ['Fila', 'Folio', 'Nombre', 'Cant.', 'Variante', 'Revisión']) hr.append(el('th', '', h)); t.append(hr);
    for (const r of checked.slice(0, 200)) { const tr = el('tr', r.errors.length ? 'bad' : r.warnings.length ? 'warnrow' : ''); for (const v of [r.row, r.data.folio, r.data.name, r.data.qty || '—', r.data.variant]) tr.append(el('td', '', String(v ?? ''))); tr.append(el('td', '', [...r.errors, ...r.warnings].join(' ') || 'OK')); t.append(tr); }
    prevBox.append(t);
    const ok = checked.filter((r) => !r.errors.length && !(skipDup.checked && r.duplicate)), units = ok.reduce((a, r) => a + r.data.qty, 0);
    info.textContent = `${checked.length} filas · ${checked.filter((r) => r.errors.length).length} con error (no se usan) · ${checked.filter((r) => r.duplicate).length} repetidas${skipDup.checked ? ' (se omiten)' : ''} · ${units} pieza${units === 1 ? '' : 's'} a producir.${table.formulas ? ` ${table.formulas} celda(s) con fórmula: se usó el valor guardado, no se calculó.` : ''}`;
  };
  skipDup.onchange = paintData;
  const load = async (rowsObj) => { table = rowsObj; map = autoMap(table.rows[0] || []); paintData(); };
  file.onchange = async () => { const f = file.files[0]; if (!f) return; try { const buf = new Uint8Array(await f.arrayBuffer()); await load(/\.xlsx$/i.test(f.name) ? await parseXLSX(buf) : parseCSV(decodeText(buf))); } catch (e) { info.textContent = e.message; } };
  paste.oninput = () => { if (paste.value.trim()) load(parseCSV(paste.value)); };
  // Texto
  const fontSel = el('select'); const files = [...new Map(fonts.map((f) => [f.file, f])).values()].sort((x, y) => `${x.family} ${x.style}`.localeCompare(`${y.family} ${y.style}`));
  for (const f of files) fontSel.append(new Option(`${f.family || f.name}${f.style && f.style !== 'Regular' ? ' · ' + f.style : ''}`, f.file));
  fontSel.value = files.some((f) => f.file === lastFont) ? lastFont : (files.find((f) => /arial|helvetica|dejavu ?sans|inter/i.test(f.family || ''))?.file || files[0]?.file);
  const h = numIn(S.settings.varTextH ?? 8, 1, 200), fitW = numIn(80, 20, 100, 1), dy = numIn(0, -200, 200, 0.5), role = roleSelect('raster');
  const paintTpl = () => {
    const t = seriesTpls.find((x) => x.id === tplSel.value);
    if (t) { const v = t.versions.at(-1); product.value = t.product; client.value = t.client || ''; h.value = v.text?.height ?? h.value; fitW.value = v.text?.fitW ?? fitW.value; dy.value = v.text?.dy ?? dy.value; role.value = v.text?.role || role.value; const issues = compatibility(v, machineProfile()); tplNote.textContent = issues.length ? 'Compatibilidad: ' + issues.join(' ') : `Versión ${t.versions.length} del ${new Date(v.date).toLocaleDateString('es-MX')}: compatible con la máquina configurada.`; tplNote.classList.toggle('warn', !!issues.length); }
    else { tplNote.textContent = selPart ? 'Se guardará como plantilla nueva (o versión nueva si ya existe el mismo producto y cliente).' : 'Selecciona en la hoja la pieza base (parche, placa…) antes de abrir esto, o elige una plantilla guardada.'; tplNote.classList.remove('warn'); }
  };
  tplSel.onchange = paintTpl; paintTpl();
  const g1 = el('div', 'grid2'); g1.append(labeled('Plantilla', tplSel), labeled('Pedido', ordSel), labeled('Producto', product), labeled('Cliente', client));
  const g2 = el('div', 'grid2'); g2.append(labeled('Fuente', fontSel), labeled('Alto de letra (mm)', h), labeled('Ancho máximo dentro de la pieza (%)', fitW), labeled('Subir / bajar el texto (mm)', dy), labeled('Qué hacer con el texto', role));
  const dRow = el('div', 'row gap wrap'); dRow.append(file, sample);
  const dup = el('label', 'check'); dup.append(skipDup, document.createTextNode(' Omitir filas repetidas'));
  const r = await modal('Producción en serie', [el('p', 'note', 'Nombres, folios y cantidades desde un CSV o XLSX: una pieza por unidad, dentro de la plantilla. Nada se envía a la máquina.'), g1, tplNote, el('h3', '', 'Datos'), dRow, paste, mapBox, dup, info, prevBox, el('h3', '', 'Texto'), g2], [{label: 'Cancelar', value: 'no'}, {label: 'Generar y acomodar', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return;
  const rows = (checked || []).filter((x) => !x.errors.length && !(skipDup.checked && x.duplicate)).map((x) => x.data);
  if (!rows.length) { toast('No hay filas válidas para producir.', 'warn'); return; }
  // Plantilla: pieza seleccionada o la guardada.
  let tplPart = selPart, tplRec = seriesTpls.find((x) => x.id === tplSel.value);
  if (tplRec) { const v = tplRec.versions.at(-1); tplPart = {id: uid('p'), name: tplRec.product, file: 'plantilla', rotate: true, geom: v.geom}; S.parts.push(tplPart); partById.set(tplPart.id, tplPart); }
  if (!tplPart) { toast('Falta la plantilla: selecciona una pieza en la hoja o elige una plantilla guardada.', 'warn'); return; }
  const textCfg = {height: Number(h.value) || 8, fitW: Number(fitW.value) || 80, dy: Number(dy.value) || 0, role: role.value, font: fontSel.value};
  // Guardar plantilla (versión nueva).
  const prodName = product.value.trim() || tplPart.name, cli = client.value.trim();
  let rec = seriesTpls.find((x) => x.product === prodName && (x.client || '') === cli);
  if (!rec) { rec = {id: uid('tp'), product: prodName, client: cli, versions: []}; seriesTpls.unshift(rec); }
  rec.versions.push({date: Date.now(), geom: tplPart.geom, text: textCfg, material: S.settings.material || '', board: S.settings.board, sheet: {width: sheetBox().width, height: sheetBox().height}, accessory: accessoryOf(S.settings.rotary), pricing: S.settings.seriesPricing || null});
  saveJSON(TPL_KEY, seriesTpls);
  lastFont = fontSel.value; S.settings.varTextH = textCfg.height; saveSettings();
  let font;
  try { font = await loadFont(await lz.fonts.read(fontSel.value), fontSel.value); } catch (e) { toast('No se pudo leer la fuente: ' + e.message, 'err'); return; }
  commit();
  // La hoja queda solo con el pedido: lo que había se va a la bandeja (Ctrl+Z regresa).
  for (const i of S.instances) i.sheet = -1;
  S.instances = S.instances.filter((i) => i.part !== tplPart.id);
  const order = ordSel.value ? Number(ordSel.value) : null;
  const run = createRun({order, template: `${prodName}${cli ? ' · ' + cli : ''} v${rec.versions.length}`, rows});
  const cache = new Map(); let scaled = 0;
  for (const pz of run.pieces) {
    const txt = pz.name || pz.folio;
    let part = cache.get(txt);
    if (!part) { const b = namePiece(font, txt, tplPart, textCfg); if (b.scaled) scaled++; part = {id: uid('p'), name: `${prodName} «${txt.slice(0, 24)}»`, file: 'serie', rotate: true, geom: b.geom}; S.parts.push(part); partById.set(part.id, part); cache.set(txt, part); }
    const inst = {id: uid('i'), part: part.id, sheet: -1, x: 0, y: 0, rot: 0, runPiece: pz.id}; S.instances.push(inst); pz.inst = inst.id;
  }
  runs.unshift(run); S.settings.activeRun = run.id; saveRuns(); saveSettings();
  syncPlan(); refreshAll();
  toast(`${run.pieces.length} piezas creadas${scaled ? ` (${scaled} texto(s) reducidos para caber)` : ''}. Acomodando…`, 'ok', 6000);
  startNesting();
  for (let i = 0; i < 2400 && !S.nesting; i++) await new Promise((r2) => setTimeout(r2, 50));
  while (S.nesting) await new Promise((r2) => setTimeout(r2, 200));
  seriesSyncSheets(run); saveRuns();
  await seriesQuoteDialog(run);
}
/** Liga cada pieza de la corrida con la hoja donde quedó su instancia. */
function seriesSyncSheets(run) {
  const byInst = new Map(S.instances.map((i) => [i.id, i]));
  const m = {}; for (const pz of run.pieces) { const i = byInst.get(pz.inst); if (i && i.sheet >= 0 && ['pendiente', 'proceso', 'repetir'].includes(pz.status)) m[pz.id] = i.sheet; }
  seriesAssign(run, m);
}
/** Cotización de la corrida: hojas, consumo, tiempo, costos y precio. Conserva la configuración anterior. */
async function seriesQuoteDialog(run) {
  const rep = sheetsReport(), mat = currentMaterial(), sb = sheetBox(), oc = activeOffcut();
  const sheetArea = oc ? oc.area : sb.width * sb.height, pricePerSheet = Number(mat?.price) || 0, rate = Number(S.settings.rate) || 0;
  const cfg = {matMode: 'franja', mode: 'markup', pct: S.settings.profit ?? 150, discountPct: 0, extraPerPiece: 0, extraPerOrder: 0, vatPct: 16, roundTo: 0, ...(S.settings.seriesPricing || {})};
  const qty = run.pieces.filter((p) => !p.repeatOf).length, secs = rep.reduce((a, r) => a + r.seconds, 0);
  const partArea = rep.reduce((a, r) => a + r.partArea, 0), strip = rep.reduce((a, r) => a + r.stripArea, 0);
  const matMode = el('select'); for (const [v, t] of [['neto', 'Solo el área de las piezas (neto)'], ['franja', 'Lo que ocupa el acomodo (franja)'], ['hoja', 'Hojas completas']]) matMode.append(new Option(t, v)); matMode.value = cfg.matMode;
  const mode = el('select'); mode.append(new Option('Ganancia sobre el costo (recargo)', 'markup'), new Option('Margen sobre la venta', 'margin')); mode.value = cfg.mode;
  const pct = numIn(cfg.pct, 0, 2000, 1), disc = numIn(cfg.discountPct, 0, 99, 1), exP = numIn(cfg.extraPerPiece, 0, 1e6, 0.5), exO = numIn(cfg.extraPerOrder, 0, 1e7, 1), vat = numIn(cfg.vatPct, 0, 100, 1);
  const round = el('select'); for (const [v, t] of [[0, 'Sin redondeo'], [1, 'Al peso'], [5, 'A $5'], [10, 'A $10'], [50, 'A $50']]) round.append(new Option(t, String(v))); round.value = String(cfg.roundTo);
  const out = el('div', 'series-out');
  const upd = () => {
    const m = materialCost({mode: matMode.value, pricePerSheet, sheetArea, partArea, stripArea: strip, sheets: rep.length});
    const machineCost = secs / 3600 * rate, cost = m.cost + machineCost;
    let q; try { q = seriesQuote({cost, mode: mode.value, pct: Number(pct.value) || 0, discountPct: Number(disc.value) || 0, extraPerPiece: Number(exP.value) || 0, extraPerOrder: Number(exO.value) || 0, qty, vatPct: Number(vat.value) || 0, roundTo: Number(round.value) || 0}); }
    catch (e) { out.replaceChildren(el('p', 'warnbox', e.message)); return null; }
    const lines = [
      ['Piezas', `${qty} en ${rep.length} hoja${rep.length === 1 ? '' : 's'}${oc ? ' (retazo)' : ''}`],
      ['Tiempo estimado', fmtTime(secs)],
      ['Material neto · franja · hojas', `${fmt(partArea / 100, 0)} · ${fmt(strip / 100, 0)} · ${fmt(rep.length * sheetArea / 100, 0)} cm²`],
      ['Material cobrado', `${money(m.cost)} (${matMode.selectedOptions[0].textContent.toLowerCase()})`],
      ['Máquina', `${money(machineCost)} (${fmtTime(secs)} a ${money(rate)}/h)`],
      ['Costo total · por pieza', `${money(q.base)} · ${money(q.base / qty)}`],
      ['Precio sin IVA', money(q.subtotal)], ['IVA', money(q.vat)], ['Precio total · por pieza', `${money(q.total)} · ${money(q.unit)}`],
      ['Utilidad · margen final', `${money(q.profit)} · ${fmt(q.margin * 100, 1)}%`],
    ];
    out.replaceChildren(...lines.map(([k, v]) => { const d = el('div', 'kv'); d.append(el('span', '', k), el('b', '', v)); return d; }), el('p', 'note', matMode.value === 'hoja' ? 'Con hojas completas el sobrante ya va cobrado: si lo guardas como retazo, regístralo sin costo para no cobrarlo dos veces.' : matMode.value === 'neto' ? 'Solo el área de las piezas: la merma la absorbes tú (o súbela con el % o un extra).' : 'La franja incluye los huecos entre piezas; el sobrante de abajo queda para otro trabajo.'));
    return {q, m, machineCost};
  };
  for (const x of [matMode, mode, pct, disc, exP, exO, vat, round]) { x.oninput = upd; x.onchange = upd; }
  const g = el('div', 'grid2'); g.append(labeled('Cobrar el material', matMode), labeled('Cómo calcular el precio', mode), labeled('Porcentaje (%)', pct), labeled('Descuento (%)', disc), labeled('Extra por pieza ($)', exP), labeled('Extra por pedido ($)', exO), labeled('IVA (%)', vat), labeled('Redondeo (hacia arriba)', round));
  upd();
  const ans = await modal(`Cotización · ${run.template}`, [g, out, el('p', 'note', `Material «${mat?.name || 'sin material'}» a ${money(pricePerSheet)} la hoja. Costo por hora en ⚙. Los extras se suman al costo antes del porcentaje.`)], [{label: 'Cerrar sin guardar precio', value: 'no'}, {label: run.order ? `Guardar en el pedido #${run.order}` : 'Crear pedido con este precio', value: 'yes', kind: 'primary'}]);
  const res = upd();
  S.settings.seriesPricing = {matMode: matMode.value, mode: mode.value, pct: Number(pct.value), discountPct: Number(disc.value), extraPerPiece: Number(exP.value), extraPerOrder: Number(exO.value), vatPct: Number(vat.value), roundTo: Number(round.value)};
  if (mode.value === 'markup') S.settings.profit = Number(pct.value);
  saveSettings();
  if (ans !== 'yes' || !res) return;
  run.price = {...res.q, material: res.m.cost, machine: res.machineCost, config: S.settings.seriesPricing};
  for (const r2 of rep) { run.sheets[r2.k] ||= {status: 'por cortar', estimated: 0, real: 0, consumed: false, replacement: false}; run.sheets[r2.k].estimated = r2.seconds; run.sheets[r2.k].material = materialCost({mode: S.settings.seriesPricing.matMode, pricePerSheet, sheetArea, partArea: r2.partArea, stripArea: r2.stripArea, sheets: 1}).cost; }
  let o = orders.find((x) => x.number === run.order);
  if (!o) { o = {id: 'o' + Date.now().toString(36), created: Date.now(), number: orders.reduce((m, x) => Math.max(m, x.number || 0), 0) + 1, client: run.template.split(' · ')[1]?.replace(/ v\d+$/, '') || '', paid: 0, state: 'Por cortar'}; orders.unshift(o); run.order = o.number; }
  Object.assign(o, {what: run.template, qty, price: res.q.total, seconds: secs, cost: res.q.base, run: run.id});
  try { await lz.orders?.saveProject(o.id, serialize()); o.hasProject = true; } catch {}
  await saveOrders(); paintOrders(); saveRuns();
  toast(`Pedido #${o.number}: ${qty} piezas por ${money(res.q.total)}. Corta las hojas como siempre; cada hoja se registra al terminar.`, 'ok', 8000);
}
/** Seguimiento por pieza: estados, rechazos con reposición, fotos y estimado contra real. */
async function seriesTrackDialog(run = activeRun()) {
  if (!run) { toast('No hay una producción en serie activa.', 'info'); return; }
  seriesSyncSheets(run);
  const s = seriesSummary(run), box = el('div', 'series-track');
  box.append(el('p', '', `${s.good} de ${s.ordered} buenas · ${s.pending} pendientes · ${s.rejected} rechazadas · ${s.toRepeat} por repetir${s.complete ? ' · pedido completo ✓' : ''}`));
  box.append(el('p', 'note', `Hojas consumidas: ${s.sheetsConsumed} (${money(s.materialCost)} de material${s.replacementCost ? `, ${money(s.replacementCost)} de reposición que no se cobra` : ''}). Tiempo real ${fmtTime(s.real)} contra estimado ${fmtTime(s.estimated)}.${s.charged != null ? ` Cobro al cliente: ${money(s.charged)} (una sola vez).` : ''}`));
  const st = el('table', 'samples'), hr = el('tr'); for (const h of ['Hoja', 'Estado', 'Piezas', 'Estimado', 'Real']) hr.append(el('th', '', h)); st.append(hr);
  for (const [k, sh] of Object.entries(run.sheets).sort((a, b) => a[0] - b[0])) { const tr = el('tr'); for (const v of [`${Number(k) + 1}${sh.replacement ? ' (reposición)' : ''}`, sh.status, run.pieces.filter((p) => p.sheet === Number(k)).length, fmtTime(sh.estimated || 0), sh.real ? fmtTime(sh.real) : '—']) tr.append(el('td', '', String(v))); st.append(tr); }
  const pt = el('table', 'samples'), ph = el('tr'); for (const h of ['', 'Folio', 'Nombre', 'Hoja', 'Estado']) ph.append(el('th', '', h)); pt.append(ph);
  const checks = new Map();
  for (const p of run.pieces) { const tr = el('tr'), c = el('input'); c.type = 'checkbox'; c.disabled = p.status !== 'terminada'; checks.set(p.id, c); const td = el('td'); td.append(c); tr.append(td); for (const v of [p.folio, p.name + (p.repeatOf ? ' (reposición)' : ''), p.sheet == null ? '—' : p.sheet + 1, PIECE_STATES[p.status]]) tr.append(el('td', '', String(v))); pt.append(tr); }
  const w1 = el('div', 'samples-wrap'); w1.append(st); const w2 = el('div', 'samples-wrap'); w2.append(pt);
  const reason = el('input'); reason.type = 'text'; reason.placeholder = 'Motivo del rechazo (p. ej. quemado, desfasado)';
  const photo = el('input'); photo.type = 'file'; photo.accept = 'image/*';
  box.append(w1, w2, labeled('Motivo para las marcadas', reason), labeled('Foto del resultado (se guarda en el historial)', photo));
  const ans = await modal(`Producción · ${run.template}${run.order ? ` · pedido #${run.order}` : ''}`, [box], [{label: 'Cerrar', value: 'no'}, {label: 'Guardar foto', value: 'photo'}, {label: 'Rechazar marcadas y preparar reposición', value: 'reject', kind: 'primary'}]);
  if (photo.files[0]) { const ph2 = await shrinkPhoto(photo.files[0]).catch(() => ''); if (ph2) { run.photos.push({at: Date.now(), data: ph2}); addHistory({date: Date.now(), name: `${run.template}: foto del resultado`, result: 'foto', seconds: 0, estimated: 0, simulation: false, material: currentMaterial()?.name || '', photo: ph2, run: run.id}); saveRuns(); toast('Foto guardada en el historial.', 'ok'); } }
  if (ans !== 'reject') return;
  const ids = [...checks.entries()].filter(([, c]) => c.checked).map(([id]) => id);
  if (!ids.length) { toast('Marca las piezas rechazadas.', 'info'); return; }
  const reps = seriesReject(run, ids, reason.value.trim());
  // Reposición: mismas piezas a la bandeja, en una hoja nueva al acomodar.
  commit();
  const next = Math.max(-1, ...S.instances.map((i) => i.sheet)) + 1;
  for (const r2 of reps) { const orig = run.pieces.find((p) => p.id === r2.repeatOf), inst = S.instances.find((i) => i.id === orig?.inst); if (!inst) continue; const n = {id: uid('i'), part: inst.part, sheet: -1, x: 0, y: 0, rot: 0, runPiece: r2.id}; S.instances.push(n); r2.inst = n.id; }
  saveRuns(); refreshAll();
  // Solo las reposiciones se acomodan, en hojas nuevas; lo ya cortado no se toca.
  startNesting({only: new Set(reps.map((r2) => r2.inst)), toSheet: next});
  for (let i = 0; i < 2400 && !S.nesting; i++) await new Promise((r3) => setTimeout(r3, 50));
  while (S.nesting) await new Promise((r3) => setTimeout(r3, 200));
  seriesSyncSheets(run);
  for (const r2 of reps) if (r2.sheet != null) { const sh = run.sheets[r2.sheet]; sh.replacement = true; sh.estimated = sheetsReport().find((x) => x.k === r2.sheet)?.seconds || 0; }
  saveRuns(); S.sheet = next; refreshAll(); view.fit();
  toast(`${reps.length} reposición(es) en la hoja ${next + 1}. Córtala cuando quieras: no cambia el precio del pedido.`, 'ok', 9000);
}
/** Al terminar un corte real: registra la hoja en la producción activa (una vez por trabajo). */
function seriesAfterJob({result, seconds, estimated, simulation, meta}) {
  const run = activeRun(); if (!run || simulation || meta?.sheet === undefined) return;
  seriesSyncSheets(run);
  const k = meta.sheet, sh = run.sheets[k]; if (!sh) return;
  const pending = run.pieces.filter((p) => p.sheet === k && ['repetir'].includes(p.status)).length;
  if (pending) sh.replacement = true;
  if (sh.material == null) { const r2 = sheetsReport().find((x) => x.k === k), cfg = S.settings.seriesPricing || {matMode: 'franja'}, sb = sheetBox(); sh.material = r2 ? materialCost({mode: cfg.matMode, pricePerSheet: Number(currentMaterial()?.price) || 0, sheetArea: sb.width * sb.height, partArea: r2.partArea, stripArea: r2.stripArea, sheets: 1}).cost : 0; }
  const ok = sheetResult(run, k, {jobId: machine.job?.id || `job-${Date.now()}`, result: result === 'cancelled' ? 'cancelled' : 'completed', seconds, estimated, materialCost: sh.material || 0});
  if (ok) { saveRuns(); const s = seriesSummary(run); toast(`Producción: hoja ${k + 1} ${result === 'cancelled' ? 'interrumpida (sus piezas siguen pendientes)' : 'registrada'} · ${s.good}/${s.ordered} buenas.`, result === 'cancelled' ? 'warn' : 'ok', 7000); }
}
/** Usar un retazo como hoja (o volver a la hoja completa). */
function useOffcut(o) {
  const sh = S.settings.sheet;
  if (o) { S.settings.offcutSheet = {id: o.id, prev: S.settings.offcutSheet?.prev || {width: sh.width, height: sh.height}}; sh.width = o.width; sh.height = o.height; }
  else { const prev = S.settings.offcutSheet?.prev; S.settings.offcutSheet = null; if (prev) { sh.width = prev.width; sh.height = prev.height; } }
  problemCache.key = ''; paintFields(); saveSettings(); afterSettings(); paintOffcutNote();
  toast(o ? `Hoja = retazo «${offcutName(o)}» (${fmt(o.width)} × ${fmt(o.height)} mm). Acomoda para usarlo.` : 'De vuelta a la hoja completa.', 'info');
}
const offcutName = (o) => `${o.materialName || 'Material'}${o.thickness && !/\bmm\b/.test(o.materialName || '') ? ' ' + o.thickness + ' mm' : ''} · ${fmt(o.width, 0)}×${fmt(o.height, 0)} mm`;
function paintOffcutNote() {
  const n = $('offcutNote'); if (!n) return;
  const o = activeOffcut(); n.replaceChildren();
  if (!o) { n.textContent = offcuts.available().length ? `${offcuts.available().length} disponible${offcuts.available().length === 1 ? '' : 's'}` : ''; return; }
  n.append(document.createTextNode(`Usando retazo ${offcutName(o)} · `));
  const b = el('button', 'linkbtn', 'volver a la hoja completa'); b.type = 'button'; b.onclick = () => useOffcut(null); n.append(b);
}
const ocSvg = (o, size = 120) => {
  const w = o.width || 1, h = o.height || 1, ring = (r) => 'M' + r.map((p) => p.join(' ')).join('L') + 'Z';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${w + 4} ${h + 4}" width="${size}" height="${Math.round(size * (h + 4) / (w + 4))}"><path d="${ring(o.outline)}" fill="#c49a6c" stroke="#111" stroke-width="${Math.max(w, h) / 150}"/>${o.unusable.map((u) => `<path d="${ring(u)}" fill="#ef4444" fill-opacity=".5"/>`).join('')}</svg>`;
  const img = el('img'); img.alt = 'Contorno del retazo'; img.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg); return img;
};
/** Biblioteca de retazos. */
async function offcutsDialog() {
  ensureMaterials();
  const mats = S.settings.materials || [];
  const box = el('div', 'oc-dlg'), listBox = el('div', 'oc-list'), filter = el('select');
  filter.append(new Option('Todos los materiales', ''), ...mats.map((m) => new Option(m.name, m.id)));
  const showUsed = el('input'); showUsed.type = 'checkbox';
  const paintList = () => {
    const items = offcuts.list.filter((o) => (!filter.value || o.material === filter.value) && (showUsed.checked || o.status !== 'usado'));
    listBox.replaceChildren(...(items.length ? items.map((o) => {
      const c = el('div', 'oc-card ' + o.status);
      const info = el('div', 'oc-info');
      info.append(el('b', '', offcutName(o)), el('small', '', `${fmt(o.area / 100, 0)} cm² útiles${o.unusable.length ? ` · ${o.unusable.length} zona${o.unusable.length === 1 ? '' : 's'} inútil${o.unusable.length === 1 ? '' : 'es'}` : ''}`), el('small', '', `${o.location ? '📍 ' + o.location + ' · ' : ''}${new Date(o.date).toLocaleDateString('es-MX')} · ${OC_STATUS[o.status]}${o.reservedFor ? ` para el pedido #${o.reservedFor}` : ''}${o.consumedBy ? ` (${o.consumedBy === 'manual' ? 'a mano' : 'tras un corte'})` : ''}`));
      if (o.photo) { const ph = el('img', 'oc-photo'); ph.alt = 'Foto del retazo'; ph.src = o.photo; info.append(ph); }
      const acts = el('div', 'oc-acts'), btn = (t, f, kind = '') => { const b = el('button', 'btn small ' + kind, t); b.type = 'button'; b.onclick = f; acts.append(b); };
      if (o.status !== 'usado') {
        btn(activeOffcut()?.id === o.id ? 'En uso como hoja' : 'Usar como hoja', () => { useOffcut(o); $('modal').close('no'); }, 'primary');
        if (o.status === 'reservado') btn('Liberar reserva', () => { offcuts.release(o.id); paintList(); });
        else btn('Reservar para pedido…', async () => { const n = prompt('Número de pedido:', ''); if (n === null) return; offcuts.reserve(o.id, Number(n) || n); paintList(); });
        btn('Marcar como usado', () => { if (confirm('¿Marcar este retazo como usado? Ya no aparecerá como disponible.')) { offcuts.consume(o.id, 'manual'); if (activeOffcut() === null && S.settings.offcutSheet?.id === o.id) useOffcut(null); paintList(); } });
      }
      btn('Borrar', () => { if (confirm('¿Borrar este retazo de la biblioteca?')) { if (S.settings.offcutSheet?.id === o.id) useOffcut(null); offcuts.remove(o.id); paintList(); } }, 'danger');
      c.append(ocSvg(o), info, acts); return c;
    }) : [el('p', 'muted', 'No hay retazos con ese filtro. Agrega uno abajo.')]));
    paintOffcutNote();
  };
  filter.onchange = paintList; showUsed.onchange = paintList;
  // Agregar
  const mat = el('select'); mat.append(new Option('— Material —', ''), ...mats.map((m) => new Option(m.name, m.id)));
  if (S.settings.material) mat.value = S.settings.material;
  const thick = numIn(currentMaterial()?.thickness || 3, 0, 50, 0.1), loc = el('input'); loc.type = 'text'; loc.placeholder = 'Ubicación (p. ej. rack 2)'; loc.maxLength = 60;
  const mode = el('select'); for (const [v, t] of [['rect', 'Rectángulo'], ['draw', 'Dibujar el contorno'], ['svg', 'Importar SVG (rojo = contorno, otros = zonas inútiles)'], ['cam', 'Detectar con la cámara']]) mode.append(new Option(t, v));
  const W = numIn(300, 10, 2000, 1), H = numIn(200, 10, 2000, 1), photo = el('input'); photo.type = 'file'; photo.accept = 'image/*';
  const drawBox = el('div', 'oc-draw'), note = el('p', 'note');
  let drawn = {outline: [], unusable: [], zone: null, mode: 'outline'};
  const cv = el('canvas'); cv.width = 420; cv.height = 300; cv.className = 'oc-canvas';
  const bed = S.settings.bed, k = Math.min(cv.width / bed.width, cv.height / bed.height);
  const paintDraw = () => {
    const g = cv.getContext('2d'); g.fillStyle = '#1b1e23'; g.fillRect(0, 0, cv.width, cv.height);
    g.strokeStyle = '#2c3036'; for (let x = 0; x <= bed.width; x += 50) { g.beginPath(); g.moveTo(x * k, 0); g.lineTo(x * k, bed.height * k); g.stroke(); } for (let y = 0; y <= bed.height; y += 50) { g.beginPath(); g.moveTo(0, y * k); g.lineTo(bed.width * k, y * k); g.stroke(); }
    const ring = (r, stroke, fill, close = true) => { if (!r.length) return; g.beginPath(); g.moveTo(r[0][0] * k, r[0][1] * k); for (const p of r.slice(1)) g.lineTo(p[0] * k, p[1] * k); if (close) g.closePath(); if (fill) { g.fillStyle = fill; g.fill(); } g.strokeStyle = stroke; g.lineWidth = 2; g.stroke(); for (const p of r) { g.fillStyle = stroke; g.fillRect(p[0] * k - 2, p[1] * k - 2, 4, 4); } };
    ring(drawn.outline, '#c1f542', 'rgba(193,245,66,.12)', drawn.mode !== 'outline');
    for (const u of drawn.unusable) ring(u, '#ef4444', 'rgba(239,68,68,.25)');
    if (drawn.zone) ring([drawn.zone], '#ef4444', null, false);
    note.textContent = drawn.mode === 'outline' ? `Clic para agregar puntos del contorno (${drawn.outline.length}). Mínimo 3.` : 'Zona inútil: clic en dos esquinas opuestas.';
  };
  cv.onclick = (e) => {
    const r = cv.getBoundingClientRect(), p = [Math.round((e.clientX - r.left) * cv.width / r.width / k), Math.round((e.clientY - r.top) * cv.height / r.height / k)];
    if (drawn.mode === 'outline') drawn.outline.push(p);
    else if (!drawn.zone) drawn.zone = p; else { const [a, b] = [drawn.zone, p]; drawn.unusable.push([[Math.min(a[0], b[0]), Math.min(a[1], b[1])], [Math.max(a[0], b[0]), Math.min(a[1], b[1])], [Math.max(a[0], b[0]), Math.max(a[1], b[1])], [Math.min(a[0], b[0]), Math.max(a[1], b[1])]]); drawn.zone = null; }
    paintDraw();
  };
  const dBtns = el('div', 'row gap wrap'), dbtn = (t, f) => { const b = el('button', 'btn small', t); b.type = 'button'; b.onclick = () => { f(); paintDraw(); }; dBtns.append(b); };
  dbtn('Deshacer punto', () => { if (drawn.mode === 'outline') drawn.outline.pop(); else if (drawn.zone) drawn.zone = null; else drawn.unusable.pop(); });
  dbtn('Contorno', () => { drawn.mode = 'outline'; }); dbtn('Agregar zona inútil', () => { drawn.mode = 'zone'; }); dbtn('Borrar todo', () => { drawn = {outline: [], unusable: [], zone: null, mode: 'outline'}; });
  const svgIn = el('input'); svgIn.type = 'file'; svgIn.accept = '.svg,image/svg+xml';
  svgIn.onchange = async () => { const f = svgIn.files[0]; if (!f) return; try { const d = await importSVG(await f.text(), {name: f.name}); const rings = []; for (const e2 of d.elements) for (const sp of e2.subpaths) if (sp.closed && sp.points.length > 2) rings.push({pts: sp.points, red: (e2.stroke && colorRole(e2.stroke.color) === 'cut') || (e2.fill && colorRole(e2.fill.color) === 'cut')}); const outer = rings.filter((r) => r.red).sort((a, b) => ocArea(b.pts) - ocArea(a.pts))[0]; if (!outer) { note.textContent = 'No encontré un contorno rojo cerrado en el SVG.'; return; } drawn = {outline: outer.pts, unusable: rings.filter((r) => r !== outer && !r.red).map((r) => r.pts), zone: null, mode: 'zone'}; paintDraw(); note.textContent = `Contorno importado: ${fmt(ocBox(outer.pts).width)} × ${fmt(ocBox(outer.pts).height)} mm${drawn.unusable.length ? `, ${drawn.unusable.length} zona(s) inútil(es)` : ''}. Revisa y guarda.`; } catch (err) { note.textContent = 'No se pudo leer el SVG: ' + err.message; } };
  const camBtn = el('button', 'btn small', 'Detectar ahora'); camBtn.type = 'button';
  const camNote = el('p', 'note');
  camBtn.onclick = () => {
    const det = detectOffcutWithCamera(); if (det.error) { camNote.textContent = det.error; return; }
    drawn = {outline: det.outline, unusable: [], zone: null, mode: 'zone'}; paintDraw();
    const sug = det.suggest;
    camNote.textContent = `Contorno detectado (${det.note} Confianza ${Math.round(det.confidence * 100)}%). Ajusta los puntos si hace falta y confirma.${sug.options.length ? ` Por el color podría ser: ${sug.options.map((o) => o.name).join(', ')} (incertidumbre ${sug.uncertainty}). Elige tú el material: los parámetros del láser nunca salen de la imagen.` : ''}`;
  };
  const sw = () => { const m = mode.value; rectRow.hidden = m !== 'rect'; drawBox.hidden = m === 'rect'; svgIn.hidden = m !== 'svg'; camRow.hidden = m !== 'cam'; dBtns.hidden = m === 'rect'; paintDraw(); };
  mode.onchange = sw;
  const rectRow = el('div', 'grid2'); rectRow.append(labeled('Ancho (mm)', W), labeled('Alto (mm)', H));
  const camRow = el('div', 'row gap wrap'); camRow.append(camBtn, camNote);
  drawBox.append(cv, dBtns, svgIn, camRow, note);
  const addBtn = el('button', 'btn primary', 'Guardar retazo'); addBtn.type = 'button';
  addBtn.onclick = async () => {
    const outline = mode.value === 'rect' ? rectOutline(Number(W.value) || 0, Number(H.value) || 0) : drawn.outline;
    if (!mat.value) { toast('Elige el material del retazo.', 'warn'); return; }
    if (outline.length < 3 || ocArea(outline) < 100) { toast('El contorno necesita al menos 3 puntos y algo de área.', 'warn'); return; }
    let ph = ''; if (photo.files[0]) ph = await shrinkPhoto(photo.files[0]).catch(() => '');
    const m = mats.find((x) => x.id === mat.value);
    offcuts.add({material: mat.value, materialName: m?.name || '', thickness: Number(thick.value) || 0, outline, unusable: mode.value === 'rect' ? [] : drawn.unusable, photo: ph, location: loc.value.trim()});
    drawn = {outline: [], unusable: [], zone: null, mode: 'outline'}; paintDraw(); paintList(); toast('Retazo guardado.', 'ok');
  };
  const top = el('div', 'row gap wrap'); const su = el('label', 'check'); su.append(showUsed, document.createTextNode(' Ver usados')); top.append(filter, su);
  const add = el('details', 'sec card'); add.append(el('summary', '', 'Agregar retazo'));
  const g2 = el('div', 'grid2'); g2.append(labeled('Material', mat), labeled('Espesor (mm)', thick), labeled('Ubicación', loc), labeled('Foto (opcional)', photo));
  add.append(g2, labeled('Contorno', mode), rectRow, drawBox, addBtn);
  box.append(top, listBox, add);
  paintList(); sw();
  await modal('Retazos', [box], [{label: 'Cerrar', value: 'no'}]);
}
async function shrinkPhoto(file) {
  const im = await loadImage(URL.createObjectURL(file)), k = Math.min(1, 320 / Math.max(im.naturalWidth || im.width, im.naturalHeight || im.height));
  const c = document.createElement('canvas'); c.width = Math.round((im.naturalWidth || im.width) * k); c.height = Math.round((im.naturalHeight || im.height) * k);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.7);
}
/** Detección asistida: rectifica la imagen de la cámara a la cama (calibración de 4 puntos) y busca el contorno. */
function detectOffcutWithCamera() {
  if (!cam.on || !cam.ready()) return {error: 'Enciende la cámara (Máquina › Cámara) y vuelve a intentar.'};
  if (!camH) return {error: 'Calibra la cámara primero (Máquina › Cámara › Calibrar): sin calibración no hay escala.'};
  const bed = S.settings.bed, step = 2, w = Math.floor(bed.width / step), h = Math.floor(bed.height / step);
  const vw = cam.video.videoWidth, vh = cam.video.videoHeight, src = document.createElement('canvas'); src.width = vw; src.height = vh;
  const sg = src.getContext('2d', {willReadFrequently: true}); sg.drawImage(cam.video, 0, 0); const px = sg.getImageData(0, 0, vw, vh).data;
  const gray = new Uint8Array(w * h), rgb = [];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const [u, v] = applyH(camH, [(i + 0.5) * step, (j + 0.5) * step]), x = Math.min(vw - 1, Math.max(0, Math.round(u * vw))), y = Math.min(vh - 1, Math.max(0, Math.round(v * vh))), o = (y * vw + x) * 4;
    gray[j * w + i] = Math.round(0.299 * px[o] + 0.587 * px[o + 1] + 0.114 * px[o + 2]); rgb.push([px[o], px[o + 1], px[o + 2]]);
  }
  const d = detectOutline(gray, w, h, {step});
  if (!d) return {error: 'No se distingue el material de la cama (poco contraste). Dibuja el contorno a mano.'};
  // Color promedio dentro del contorno, solo para sugerir material.
  let n = 0; const sum = [0, 0, 0];
  for (let j = 0; j < h; j += 2) for (let i = 0; i < w; i += 2) if (pointInRing([(i + 0.5) * step, (j + 0.5) * step], d.outline)) { const c = rgb[j * w + i]; sum[0] += c[0]; sum[1] += c[1]; sum[2] += c[2]; n++; }
  const avg = n ? sum.map((v) => v / n) : [128, 128, 128];
  const swatches = (S.settings.materials || []).map((m) => ({id: m.id, name: m.name, color: (String(SWATCH?.[lookForMaterial(m)] || '').match(/#[0-9a-f]{6}/i) || [null])[0]}));
  return {...d, suggest: suggestMaterial(avg, swatches)};
}
/** Después de un corte real en un retazo: confirmar que se usó (se descuenta una sola vez). */
async function offcutAfterJob(result) {
  const o = activeOffcut(); if (!o || result === 'cancelled' || result === 'simulated') return;
  const ans = await modal('¿Se usó el retazo?', [el('p', '', `El trabajo terminó sobre el retazo «${offcutName(o)}». ¿Lo marco como usado en el inventario?`), el('p', 'note', 'Solo se descuenta una vez. Si te sobró un pedazo útil, regístralo como retazo nuevo.')], [{label: 'Todavía no', value: 'no'}, {label: 'Sí, marcar como usado', value: 'yes', kind: 'primary'}]);
  if (ans === 'yes' && offcuts.consume(o.id, machine.job?.id || 'trabajo')) { useOffcut(null); toast('Retazo marcado como usado.', 'ok'); }
}
function applyNest(r, {fill, only = null, toSheet = 0}) {
  commit();
  if (only) {
    // Solo las instancias indicadas, en hojas nuevas a partir de toSheet; el resto se queda igual.
    const pool = new Map(); for (const i of S.instances) if (only.has(i.id)) { if (!pool.has(i.part)) pool.set(i.part, []); pool.get(i.part).push(i); }
    for (const p of r.placements) { const inst = pool.get(p.key)?.shift(); if (inst) Object.assign(inst, {sheet: toSheet + p.sheet, x: p.x, y: p.y, rot: p.deg}); }
    refreshAll(); return;
  }
  if (fill) {
    // Llenar: se reemplazan las piezas de la hoja actual por el llenado.
    S.instances = S.instances.filter((i) => i.sheet !== S.sheet || i.locked);
    for (const p of r.placements) S.instances.push({id: uid('i'), part: p.key, sheet: S.sheet, x: p.x, y: p.y, rot: p.deg});
  } else {
    const byPart = new Map();
    for (const i of S.instances) { if (i.locked) continue; if (!byPart.has(i.part)) byPart.set(i.part, []); byPart.get(i.part).push(i); }
    const next = S.instances.filter((i) => i.locked);
    for (const p of r.placements) { const pool = byPart.get(p.key); const inst = pool.shift(); next.push({...inst, sheet: p.sheet, x: p.x, y: p.y, rot: p.deg}); }
    for (const pool of byPart.values()) for (const inst of pool) next.push({...inst, sheet: -1, x: 0, y: 0, rot: 0});
    S.instances = next;
    S.sheet = 0;
  }
  refreshAll();
}
function fillSheet() {
  const sel = S.instances.find((i) => S.selection.has(i.id));
  if (!sel) { toast('Selecciona una pieza en la hoja (o en la lista) para llenar la hoja con ella.', 'warn'); return; }
  const g = geomOf(sel.part), s = S.settings;
  const copies = Math.min(500, Math.ceil((s.sheet.width * s.sheet.height) / Math.max(1, g.area)) + 2);
  startNesting({fill: {part: sel.part, copies}});
}

/* ------------------------------------------------------------ campos */
function bindNumber(id, path, {min = -Infinity, max = Infinity} = {}) {
  const n = $(id), get = () => path.reduce((o, k) => o[k], S.settings);
  const set = (v) => { const keys = path.slice(0, -1), last = path.at(-1); keys.reduce((o, k) => o[k], S.settings)[last] = v; };
  n.addEventListener('change', () => {
    const v = Number(n.value);
    if (!Number.isFinite(v) || v < min || v > max) { n.setAttribute('aria-invalid', 'true'); toast(`Valor entre ${min} y ${max}.`, 'warn'); n.value = get(); return; }
    n.removeAttribute('aria-invalid'); set(v); saveSettings(); afterSettings();
  });
  fieldPainters.push(() => { n.value = get(); n.removeAttribute('aria-invalid'); });
}
const fieldPainters = [];
function readNestFields() {
  const s = S.settings;
  s.rotation = Number($('rotation').value); s.precision = Number($('precision').value); s.threads = Number($('threads').value);
  s.earlyStop = $('earlyStop').checked; s.useHoles = $('useHoles').checked; s.multiSheet = $('multiSheet').checked;
  saveSettings();
}
function afterSettings() { problemCache.key = ''; view.redraw(); scheduleAnalysis(); markDirty(); paintRotary(); }

/* ------------------------------------------------------------ rotativo */
const rotaryOn = () => !!S.settings.rotary?.enabled;
const ROTARY_LOCK_MSG = 'Con el rotativo activo se graba de corrido, de arriba a abajo. Se vuelve a activar al regresar a plano.';
/** Con rotativo: «por partes» y «por zonas» se muestran apagadas y no se pueden activar. Lo guardado no se toca. */
function paintRotaryLock() {
  const on = rotaryOn(), s = S.settings;
  for (const [id, key] of [['engraveParts', 'engraveParts'], ['engraveZones', 'engraveZones']]) {
    const c = $(id); if (!c) continue;
    c.disabled = on; c.checked = on ? false : s[key] !== false;
    const l = c.closest('label'); if (l) { l.classList.toggle('locked', on); if (!l.dataset.title) l.dataset.title = l.title || ''; l.title = on ? ROTARY_LOCK_MSG : l.dataset.title; }
  }
  const n = $('rotaryLockNote'); if (n) n.hidden = !on;
}
function paintRotary() {
  paintRotaryLock();
  const r = S.settings.rotary;
  if (!$('rotaryBox')) return;
  $('rotaryBox').hidden = !r.enabled;
  const circ = r.diameter > 0 ? Math.PI * r.diameter : 0;
  $('rotaryType').value = r.type || 'rollers';
  const eng = opById(FIXED.raster), st = eng?.step || 0, mst = st ? rotaryStep(st) : 0;
  const chuck = r.type === 'chuck' ? (r.chuckK ? `Mandril calibrado: el factor se recalcula solo con el diámetro (${fmt(r.chuckK / Math.max(r.diameter || 1, 1e-6), 4)} para ${fmt(r.diameter)} mm). ` : 'Mandril sin calibrar: pon el diámetro del objeto, graba la línea de prueba y calcula el factor una vez; después, al cambiar de diámetro, el factor se ajusta solo. ') : '';
  $('rotaryNote').textContent = chuck + (circ ? `Circunferencia: ${fmt(circ)} mm. ` : '') + `El eje Y se multiplica por ${r.scale}: 10 mm en el objeto = ${fmt(10 * r.scale, 2)} mm de motor.` + (st && mst !== st ? ` El paso del grabado se compensa (${mst} en vez de ${st} milésimas de motor) para que las líneas queden juntas sobre el objeto, sin rayas.` : '') + ' Home: deja el puente (eje Y) arriba en su tope antes de conectar el rotativo y así Home solo mueve el cabezal; luego usa las flechas para colocarlo. Otra forma: Desbloquear riel y colocar cabezal y objeto a mano. Baja la velocidad de grabado si el objeto patina.';
  $('rotaryBadge').hidden = !r.enabled;
  $('rotaryBadge').textContent = `ROTATIVO · Y × ${r.scale}`;
  paintRotaryProfile();
  if (r.enabled) $('origin').value = 'current';
  machine?.paint();
}
/** Perfil del accesorio, modelo, sentido, resolución efectiva y revisiones en el diálogo del rotativo. */
function paintRotaryProfile() {
  const r = S.settings.rotary; if (!$('rotaryProfile') || !r.profiles) return;
  storeActive(r);
  const acc = accessoryOf(r), p = activeProfile(r) || {};
  $('rotaryProfile').textContent = acc === 'flat' ? '' : `Perfil «${ACCESSORIES[acc]}»: guarda su factor, diámetro, modelo, sentido y paso. ${p.calib ? `Calibrado el ${new Date(p.calib.at).toLocaleDateString('es-MX')} (la línea midió ${fmt(p.calib.measured)} mm${p.calib.diameter ? `, Ø ${fmt(p.calib.diameter)} mm` : ''}).` : 'Sin calibrar todavía.'}`;
  if (document.activeElement !== $('rotaryModel')) $('rotaryModel').value = p.model || '';
  $('rotaryModels').replaceChildren(...(p.models || []).map((m) => new Option(`Ø ${m.diameter} mm${m.scale ? ` · factor ${m.scale}` : ''}`, m.name)));
  paintRotaryPresets(p);
  $('rotaryDir').value = p.direction === 'inverse' ? 'inverse' : 'normal';
  const si = stepInfo();
  $('rotaryStepInfo').textContent = si ? `Grabado: ${describeStep(si.e)}. Es un cálculo con los datos que se envían, no una medición.` : '';
  const checks = currentRotaryChecks();
  $('rotaryChecks').replaceChildren(...(checks.length ? checks : (r.enabled ? [{level: 'ok', text: 'Tamaño, circunferencia, bordes y origen en orden.'}] : [])).map((c) => el('li', c.level, c.text)));
}
/** Configuraciones guardadas del accesorio (termo 20 oz, 30 oz…): un toque aplica factor, diámetro y sentido. */
function paintRotaryPresets(p = activeProfile(S.settings.rotary)) {
  const box = $('rotaryPresets'); if (!box) return;
  const r = S.settings.rotary, list = p?.models || [];
  box.closest('.rot-presets-wrap').hidden = !r.enabled;
  if (!list.length) { box.replaceChildren(el('p', 'note', 'Cuando encuentres el factor de un termo, escribe su nombre arriba y pulsa Guardar. Aquí aparecerá para usarlo con un toque.')); return; }
  box.replaceChildren(...list.map((m) => {
    const on = m.scale && Math.abs((m.scale || 0) - r.scale) < 1e-6 && Math.abs((m.diameter || 0) - r.diameter) < 1e-6;
    const chip = el('div', 'rot-preset' + (on ? ' on' : ''));
    const use = el('button', 'btn', ''); use.type = 'button';
    use.append(el('b', '', m.name), el('small', '', `${m.scale ? `factor ${m.scale}` : 'sin factor'} · Ø ${m.diameter} mm${m.direction === 'inverse' ? ' · invertido' : ''}`));
    use.title = `Aplicar «${m.name}»`; use.onclick = () => applyRotaryPreset(m);
    const del = el('button', 'btn icon small', '×'); del.type = 'button'; del.title = `Borrar «${m.name}»`; del.setAttribute('aria-label', `Borrar ${m.name}`);
    del.onclick = () => { if (!confirm(`¿Borrar la configuración «${m.name}»?`)) return; p.models = p.models.filter((x) => x !== m); saveSettings(); paintRotary(); };
    chip.append(use, del); return chip;
  }));
}
function applyRotaryPreset(m) {
  const r = S.settings.rotary, p = activeProfile(r); if (!p || !r.enabled) return;
  r.diameter = m.diameter || r.diameter;
  if (m.scale > 0) { r.scale = m.scale; if (r.type === 'chuck') r.chuckK = Math.round(m.scale * r.diameter * 10000) / 10000; }
  if (m.direction) p.direction = m.direction;
  p.model = m.name;
  saveSettings(); paintFields(); afterSettings();
  toast(`«${m.name}»: factor ${r.scale}, Ø ${r.diameter} mm${m.scale ? '' : ' (esta configuración no tenía factor guardado)'}.`, 'ok');
}
/** Muestras guardadas del accesorio activo: parámetros + lo medido, para comparar contra los ajustes actuales. */
async function rotarySampleDialog() {
  const r = S.settings.rotary, p = activeProfile(r);
  if (!p || !r.enabled) { toast('Activa el rotativo para guardar muestras de ese accesorio.', 'info'); return; }
  const eng = opById(FIXED.raster), si = stepInfo(), last = loadHistory().find((h) => !h.simulation && h.result !== 'cancelled');
  const cur = {at: Date.now(), model: p.model || '', diameter: r.diameter || 0, scale: r.scale, direction: p.direction || 'normal', stepMm: si?.e.effectiveMm ?? null, lpi: si?.e.lpi ?? null, speed: eng?.speed ?? null, passes: eng?.passes ?? null, power: S.settings.board === 'M3' ? eng?.power ?? null : null, estimated: lastAnalysis?.seconds ? Math.round(lastAnalysis.seconds) : null, origin: $('origin').value};
  const measured = numIn('', 0, 2000), circ = numIn('', 0, 2000), real = numIn(last?.seconds ? Math.round(last.seconds) : '', 0, 1e6), edges = el('select'), note = el('input');
  for (const [v, t] of [['', '—'], ['bien', 'Bien'], ['corridos', 'Corridos o encimados'], ['cortados', 'Cortados / faltan']]) edges.append(new Option(t, v));
  note.maxLength = 120; note.placeholder = 'Notas (bordes, rayas, material…)';
  const rows = [cur, ...(p.samples || [])];
  const cols = [['Fecha', (x) => new Date(x.at).toLocaleDateString('es-MX')], ['Modelo', (x) => x.model || '—'], ['Ø mm', (x) => x.diameter], ['Factor', (x) => x.scale], ['Sentido', (x) => (x.direction === 'inverse' ? 'invertido' : 'normal')], ['Paso mm', (x) => x.stepMm ?? '—'], ['lpi', (x) => x.lpi ?? '—'], ['mm/s', (x) => x.speed ?? '—'], ['Pasadas', (x) => x.passes ?? '—'], ['Potencia', (x) => (x.power == null ? '—' : x.power + '%')], ['Estimado', (x) => (x.estimated ? fmtTime(x.estimated) : '—')], ['Real', (x) => (x.real ? fmtTime(x.real) : '—')], ['Línea 50 mm', (x) => (x.measured ? fmt(x.measured) + ' mm' : '—')], ['Circunf.', (x) => (x.circ ? fmt(x.circ) + ' mm' : '—')], ['Bordes', (x) => x.edges || '—'], ['Origen', (x) => (x.origin === 'current' ? 'cabezal' : x.origin || '—')], ['Notas', (x) => x.note || '']];
  const table = el('table', 'samples'), head = el('tr');
  for (const [h] of cols) head.append(el('th', '', h));
  table.append(head);
  rows.forEach((x, i) => { const tr = el('tr'); for (const [h, f] of cols) { const v = String(f(x)), td = el('td', i && !['Fecha', 'Notas', 'Real', 'Línea 50 mm', 'Circunf.', 'Bordes'].includes(h) && v !== String(f(cur)) ? 'diff' : '', i ? v : h === 'Fecha' ? 'Ahora' : v); tr.append(td); } table.append(tr); });
  const wrap = el('div', 'samples-wrap'); wrap.append(table);
  const grid = el('div', 'grid2'); grid.append(labeled('La línea de 50 mm midió (mm)', measured), labeled('Circunferencia medida (mm)', circ), labeled('Tiempo real (s)', real), labeled('Bordes', edges));
  const body = [el('p', 'note', `Accesorio: ${ACCESSORIES[accessoryOf(r)]}. La primera fila son los ajustes actuales; en amarillo, lo que cambió en cada muestra guardada.`), wrap, el('h3', '', 'Guardar muestra con los ajustes actuales'), grid, labeled('Notas', note)];
  const ans = await modal('Muestras del rotativo', body, [{label: 'Cerrar', value: 'no'}, {label: 'Guardar muestra', value: 'yes', kind: 'primary'}]);
  if (ans !== 'yes') return;
  p.samples = [{...cur, measured: Number(measured.value) || null, circ: Number(circ.value) || null, real: Number(real.value) || null, edges: edges.value, note: note.value.trim()}, ...(p.samples || [])].slice(0, 40);
  saveSettings(); toast('Muestra guardada en este accesorio.', 'ok');
}
/** Paso de línea en el motor para que, sobre el objeto, las líneas queden al paso elegido (el eje Y va escalado). */
const rotaryStep = (step) => (rotaryOn() ? motorUnits(step, S.settings.rotary.scale || 1) : step);
/** Paso pedido contra paso efectivo del grabado y avisos de pasadas intercaladas (predicción, no medición). */
function stepInfo(op = opById(FIXED.raster)) {
  if (!op) return null;
  const factor = rotaryOn() ? S.settings.rotary.scale || 1 : 1, e = effectiveStep({stepUnits: op.step, factor});
  const inter = op.interleave && op.passes > 1 ? interleavePlan({motorStep: e.motorUnits, passes: op.passes, factor}) : null;
  const warnings = [];
  if (!e.representable) warnings.push(`Paso del grabado: el equipo no puede representar ${e.requestedMm} mm${factor !== 1 ? ` con el factor ${factor}` : ''}; quedará en ${e.effectiveMm} mm (${e.lpi} líneas/pulgada, ${e.deviationPct > 0 ? '+' : ''}${e.deviationPct}%).`);
  if (inter && (inter.repeated.length || inter.fullLine.length)) warnings.push(`Pasadas intercaladas: ${[...inter.repeated.map(([a, b]) => `la ${b} cae en la misma línea que la ${a}`), ...inter.fullLine.map((k) => `la ${k} se corre una línea completa`)].join('; ')}. Esas pasadas no agregan resolución (solo repiten).`);
  return {e, inter, factor, warnings};
}
/** Revisiones del rotativo con el diseño actual (sin escalar). */
function currentRotaryChecks() {
  if (!rotaryOn()) return [];
  const d = currentBedDesign(S.sheet, {forMachine: false}), sb = S.settings.sheet;
  return rotaryChecks(S.settings.rotary, d ? {height: d.bbox.height, top: d.bbox.y, bottom: d.bbox.y + d.bbox.height} : {}, {y: sb.y, height: sb.height}, $('origin').value);
}
function addRotaryTest() {
  if (S.nesting) return;
  // Línea vertical de 50 mm con marcas de 10 mm arriba y abajo: se mide la distancia entre marcas.
  const stroke = {color: '#0000ff', widthMm: 0.2};
  const line = (pts) => ({subpaths: [{points: pts, closed: false}]});
  const els = [line([[5, 0], [5, 50]]), line([[0, 0], [10, 0]]), line([[0, 50], [10, 50]])].map((e, i) => ({id: 'rt' + i, z: i + 1, tag: 'path', fill: null, stroke, ...e}));
  const geom = makePart(els, [], [], 'Prueba rotativo 50 mm');
  commit();
  const part = {id: uid('p'), name: geom.name, file: 'prueba', rotate: false, geom};
  S.parts.push(part); partById.set(part.id, part);
  const sb = sheetBox();
  S.instances.push({id: uid('i'), part: part.id, sheet: S.sheet, x: sb.width / 2, y: Math.min(sb.height / 2, 35), rot: 0});
  syncPlan();
  refreshAll();
  toast('Línea de prueba agregada. Grábala con el rotativo, mide la distancia entre las marcas y escríbela en «La línea midió».', 'info', 8000);
}
function rotarySheet() {
  const r = S.settings.rotary;
  if (!(r.diameter > 0)) { toast('Escribe primero el diámetro del objeto.', 'warn'); return; }
  S.settings.sheet.height = Math.round(Math.PI * r.diameter * 10) / 10;
  S.settings.sheet.y = 0;
  paintFields(); saveSettings(); afterSettings();
  toast(`Hoja: ${S.settings.sheet.width} × ${S.settings.sheet.height} mm (alto = circunferencia). Ajusta el ancho al largo útil del objeto.`, 'ok', 7000);
}
function rotaryCalc() {
  const r = S.settings.rotary, m = Number($('rotaryMeasured').value);
  if (!(m > 1)) { toast('Escribe cuánto midió la línea de prueba (debería ser 50 mm).', 'warn'); return; }
  const next = Math.round(r.scale * 50 / m * 10000) / 10000;
  if (!(next >= 0.05 && next <= 20)) { toast('Esa medida da un factor fuera de rango. Revisa la prueba.', 'warn'); return; }
  if (r.type === 'chuck') { if (!(r.diameter > 0)) { toast('Con mandril, escribe primero el diámetro del objeto con el que hiciste la prueba.', 'warn'); return; } r.chuckK = next * r.diameter; }
  const prof = activeProfile(r); if (prof) prof.calib = {measured: m, scaleBefore: r.scale, scale: next, diameter: r.diameter || 0, model: prof.model || '', at: Date.now()};
  r.scale = next; $('rotaryMeasured').value = '';
  paintFields(); saveSettings(); afterSettings();
  toast(`Factor nuevo: ${next}. Repite la prueba si quieres confirmarlo.`, 'ok', 6000);
}
/** Los campos se enlazan una sola vez; paintFields los rellena desde S.settings (también al abrir un proyecto). */
function initFields() {
  bindNumber('sheetW', ['sheet', 'width'], {min: 10, max: 2500});
  bindNumber('sheetH', ['sheet', 'height'], {min: 10, max: 2500});
  bindNumber('sheetX', ['sheet', 'x'], {min: 0, max: 2500});
  bindNumber('sheetY', ['sheet', 'y'], {min: 0, max: 2500});
  bindNumber('spacing', ['spacing'], {min: 0, max: 30});
  bindNumber('margin', ['margin'], {min: 0, max: 50});
  bindNumber('nestTime', ['time'], {min: 2, max: 600});
  bindNumber('earlyStopSec', ['earlyStopSec'], {min: 2, max: 120});
  bindNumber('maxPower', ['maxPower'], {min: 1, max: 100});
  bindNumber('rotaryScale', ['rotary', 'scale'], {min: 0.05, max: 20});
  bindNumber('rotaryDiameter', ['rotary', 'diameter'], {min: 0, max: 300});
  // Mandril: el objeto gira con el eje, así que el factor depende del diámetro (factor × diámetro = constante).
  $('rotaryDiameter').addEventListener('change', () => { const r = S.settings.rotary; if (r.type === 'chuck' && r.chuckK > 0 && r.diameter > 0) { r.scale = Math.round(r.chuckK / r.diameter * 10000) / 10000; saveSettings(); paintFields(); afterSettings(); } });
  // Cambiar de accesorio guarda los valores del actual y restaura los propios del nuevo (factor, diámetro, paso…).
  const toAccessory = (next) => {
    const eng = opById(FIXED.raster), step = switchAccessory(S.settings.rotary, next, eng?.step ?? null);
    if (eng && step && step !== eng.step) { eng.step = step; markDirty(); paintPlan(); }
    saveSettings(); paintFields(); afterSettings();
    toast(`${ACCESSORIES[next]}: se cargaron sus propios ajustes${next === 'flat' ? '' : ` (factor ${S.settings.rotary.scale}). «Por partes» y «por zonas» quedan apagadas: el grabado sale de corrido`}.`, 'info', 6000);
  };
  $('rotaryType').onchange = () => toAccessory(S.settings.rotary.enabled ? $('rotaryType').value : 'flat');
  $('rotaryOn').onchange = () => toAccessory($('rotaryOn').checked ? $('rotaryType').value : 'flat');
  $('rotaryModel').onchange = () => { const p = activeProfile(S.settings.rotary); if (!p) return; const v = $('rotaryModel').value.trim().slice(0, 60); const m = (p.models || []).find((x) => x.name === v); if (m) applyRotaryPreset(m); else { p.model = v; saveSettings(); paintRotary(); } };
  $('btnRotaryModel').onclick = () => {
    const p = activeProfile(S.settings.rotary), r = S.settings.rotary, name = $('rotaryModel').value.trim().slice(0, 60);
    if (!r.enabled || !p) { toast('Activa el rotativo primero.', 'warn'); return; }
    if (!name) { toast('Escribe un nombre, p. ej. «Termo 30 oz».', 'warn'); $('rotaryModel').focus(); return; }
    if (!(r.diameter > 0)) { toast('Escribe el diámetro de la zona grabada antes de guardar.', 'warn'); return; }
    const old = (p.models || []).find((m) => m.name.toLowerCase() === name.toLowerCase());
    if (old && !confirm(`Ya existe «${old.name}» (factor ${old.scale ?? '—'}, Ø ${old.diameter} mm). ¿Reemplazarla con factor ${r.scale} y Ø ${r.diameter} mm?`)) return;
    p.models = [...(p.models || []).filter((m) => m !== old), {name, diameter: r.diameter, scale: r.scale, direction: p.direction || 'normal', saved: Date.now()}].slice(-30);
    p.model = name; saveSettings(); paintRotary();
    toast(`«${name}» guardada: factor ${r.scale}, Ø ${r.diameter} mm.`, 'ok');
  };
  $('rotaryDir').onchange = () => { const p = activeProfile(S.settings.rotary); if (!p) return; p.direction = $('rotaryDir').value === 'inverse' ? 'inverse' : 'normal'; saveSettings(); afterSettings(); };
  $('btnRotarySample').onclick = rotarySampleDialog;
  for (const id of ['spreadOrder', 'heatView']) $(id).onchange = () => { S.settings[id] = $(id).checked; saveSettings(); if (id !== 'heatView') { markDirty(); scheduleAnalysis(); } paintPathStats(); view.redraw(); };
  $('btnRotaryTest').onclick = addRotaryTest;
  $('btnRotarySheet').onclick = rotarySheet;
  $('btnRotaryCalc').onclick = rotaryCalc;
  const th = $('threads'); th.replaceChildren(new Option(`Auto (${autoThreads()})`, '0'), ...Array.from({length: 8}, (_, i) => new Option(String(i + 1), String(i + 1))));
  $('optSplit').onchange = () => { S.settings.split = $('optSplit').checked; saveSettings(); };
  $('board').addEventListener('change', () => { S.settings.board = $('board').value; saveSettings(); paintPlan(); scheduleAnalysis(); });
  $('homeOnConnect').checked = S.settings.homeOnConnect !== false;
  $('homeOnConnect').addEventListener('change', () => { S.settings.homeOnConnect = $('homeOnConnect').checked; saveSettings(); });
  initPlanFields(); initEngraveDialog(); initPanels(); initResizers();
  $('secReview').addEventListener('toggle', paintPathStats);
  layersV3 = initLayersV3({
    icon: (n) => ICONS[n] ? `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>` : '',
    isHidden: (r) => hiddenRoles.has(r), toggleHidden: (r) => { hiddenRoles.has(r) ? hiddenRoles.delete(r) : hiddenRoles.add(r); paintPalette(); view.redraw(); },
    solo: soloLayer, isSolo: (id) => soloSaved?.id === id,
  });
  initHelpTips();
  for (const id of ['btnRotarySettings', 'btnRotarySettings2']) $(id).onclick = () => $('rotaryDlg').showModal();
  for (const id of ['rotation', 'precision', 'threads', 'earlyStop', 'useHoles', 'multiSheet']) $(id).addEventListener('change', readNestFields);
  // Medidas rápidas de hoja.
  const presets = [['Cama completa', () => [S.settings.bed.width, S.settings.bed.height]], ['300 × 200', () => [300, 200]], ['300 × 300', () => [300, 300]], ['200 × 200', () => [200, 200]], ['A4', () => [297, 210]]];
  $('sheetPresets').replaceChildren(...presets.map(([label, f]) => { const b = el('button', 'chip', label); b.type = 'button'; b.onclick = () => { const [w, h] = f(); S.settings.sheet.width = w; S.settings.sheet.height = h; paintFields(); saveSettings(); afterSettings(); }; return b; }));
  paintFields();
}
function paintFields() {
  const s = S.settings;
  for (const f of fieldPainters) f();
  $('rotation').value = String(s.rotation); $('precision').value = String(s.precision); $('threads').value = String(s.threads);
  $('earlyStop').checked = s.earlyStop; $('useHoles').checked = s.useHoles; $('multiSheet').checked = s.multiSheet;
  $('optSplit').checked = s.split; $('board').value = s.board;
  $('rotaryOn').checked = s.rotary.enabled;
  $('smartOrder').checked = s.smartOrder !== false;
  $('engraveParts').checked = s.engraveParts !== false;
  $('engraveZones').checked = s.engraveZones !== false;
  paintKerf();
  paintRotary();
}

/* ------------------------------------------------------------ operaciones (tres fijas por color) */
/** Siempre tres operaciones: Grabado (negro/imágenes), Marcado (azul) y Corte (rojo), en ese orden. */
function syncPlan() {
  const old = S.plan?.operations || [];
  const keep = (id, type, name) => {
    const prev = old.find((o) => o.id === id) || old.find((o) => o.type === type);
    const op = prev ? {...prev, id, type, name} : makeOperation(type, {id, name});
    if (type === 'raster') op.engrave = {...DEFAULT_ENGRAVE, ...(op.engrave || {})};
    return op;
  };
  S.plan = {operations: [keep(FIXED.raster, 'raster', 'Grabado'), keep(FIXED.engrave, 'engrave', 'Marcado'), keep(FIXED.cut, 'cut', 'Corte')], assignment: {}};
  const {assignment, ignored} = fixedAssignment(projectLayers());
  S.plan.assignment = assignment;
  S.ignored = ignored;
}
const opById = (id) => S.plan.operations.find((o) => o.id === id);
function initPlanFields() {
  for (const card of document.querySelectorAll('.op3')) {
    const id = card.dataset.op, q = (c) => card.querySelector(c);
    q('.js-on').onchange = () => { commit(); opById(id).enabled = q('.js-on').checked; paintPlan(); scheduleAnalysis(); };
    for (const [cls, key, round] of [['.js-speed', 'speed', false], ['.js-passes', 'passes', true], ['.js-power', 'power', true]]) {
      const n = q(cls);
      n.onchange = () => {
        const v = Number(n.value), lo = Number(n.min), hi = Number(n.max);
        if (!(v >= lo && v <= hi)) { n.setAttribute('aria-invalid', 'true'); toast(`Valor entre ${lo} y ${hi}.`, 'warn'); n.value = opById(id)[key]; return; }
        n.removeAttribute('aria-invalid'); commit(); opById(id)[key] = round ? Math.round(v) : v; scheduleAnalysis();
      };
    }
  }
}
const OP_ROLE = {'op-grabado': 'raster', 'op-marcado': 'engrave', 'op-corte': 'cut'};
let roleCounts = {};
/** Cuántas piezas de la hoja actual llevan cada operación (para plegar las vacías). */
/** Acomodar es «el siguiente paso» (naranja) solo si hay piezas esperando en la bandeja. */
function paintNestEmphasis() { const tray = S.instances.some((i) => i.sheet < 0); $('btnNest').classList.toggle('soft', !tray); }
function countRoles() {
  paintNestEmphasis();
  const per = new Map(), c = {raster: 0, engrave: 0, cut: 0};
  for (const i of sheetInstances()) {
    let r = per.get(i.part);
    if (!r) {
      const g = geomOf(i.part); r = new Set();
      if (g) { for (const e of g.elements) { if (e.fill) r.add(colorRole(e.fill.color)); if (e.stroke) r.add(colorRole(e.stroke.color)); } if (g.images?.length) r.add('raster'); }
      per.set(i.part, r);
    }
    for (const k of r) if (k in c) c[k]++;
  }
  roleCounts = c;
  const sheets = new Set(S.instances.filter((i) => i.sheet >= 0).map((i) => i.sheet)).size || 1, n = S.instances.filter((i) => i.sheet >= 0).length;
  if ($('nestSummary')) $('nestSummary').textContent = `${n} pieza${n === 1 ? '' : 's'} / ${sheets} hoja${sheets === 1 ? '' : 's'}`;
}
function paintPlan() {
  countRoles();
  if (S.plan.operations.length !== 3 || S.plan.operations[0].id !== FIXED.raster) syncPlan();
  const m3 = S.settings.board === 'M3';
  for (const card of document.querySelectorAll('.op3')) {
    const o = opById(card.dataset.op), q = (c) => card.querySelector(c);
    card.classList.toggle('off', !o.enabled);
    q('.js-on').checked = o.enabled;
    for (const [cls, key] of [['.js-speed', 'speed'], ['.js-passes', 'passes'], ['.js-power', 'power']]) if (document.activeElement !== q(cls)) q(cls).value = o[key];
    q('.js-power-row').hidden = !m3;
    const n = roleCounts[OP_ROLE[card.dataset.op]] || 0;
    q('.js-count').textContent = n ? `${n} pieza${n === 1 ? '' : 's'}` : 'sin piezas';
    card.classList.toggle('empty', !n);
  }
  paintPalette();
  if (FIBER) fiberPanel?.paintOps();
  const ig = S.ignored || [];
  $('ignoredColors').textContent = ig.length ? `Se ignoran ${ig.length} color${ig.length === 1 ? '' : 'es'}: ${ig.map((l) => l.color).join(', ')}. Cámbialos a negro, azul o rojo en tu diseño.` : '';
}

/* ------------------------------------------------------------ configuración de grabado */
function initEngraveDialog() {
  const op = () => opById(FIXED.raster), e = () => op().engrave;
  const paint = () => {
    const o = op(), s = e();
    $('engStep').value = (o.step / 1000).toFixed(3); $('engStepMm').textContent = `= ${(o.step * 0.0254).toFixed(4)} mm · ${Math.round(1000 / o.step)} líneas por pulgada`;
    { const si = stepInfo(o); $('engStepReal').textContent = si ? `${describeStep(si.e)}${si.inter ? ` · intercalado: ${si.inter.distinct === 1 ? '1 posición distinta' : `${si.inter.distinct} posiciones distintas`} por línea` : ''}.${si.warnings.length ? ' ' + si.warnings.join(' ') : ''} Cálculo con los datos que se envían, no un diagnóstico de rayas.` : ''; $('engStepReal').classList.toggle('warn', !!si?.warnings.length); drawLoupe(si); }
    $('engHalftone').checked = s.halftone; $('engDpi').value = String(s.dpi); $('engDither').value = s.dither || 'fs';
    $('engBlack').value = s.black; $('engWhite').value = s.white; $('engTrans').value = s.transition;
    $('engBlackV').textContent = `(${s.black})`; $('engWhiteV').textContent = `(${s.white})`; $('engTransV').textContent = `(${s.transition})`;
    for (const id of ['engDpi', 'engDither', 'engBlack', 'engWhite', 'engTrans']) $(id).disabled = !s.halftone;
    $('engInterleave').checked = !!o.interleave; $('engBidir').checked = o.bidirectional !== false;
    drawCurve();
  };
  // Ampliación: 1 mm del eje Y sobre el objeto. Arriba, líneas pedidas; abajo, las que el equipo puede hacer.
  const drawLoupe = (si) => {
    const c = $('engLoupe'); if (!c || !si) return;
    const ctx = c.getContext('2d'), W = c.width, H = c.height, span = 1, X = (mm) => 10 + mm / span * (W - 20);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.font = '13px Segoe UI, sans-serif'; ctx.textAlign = 'left';
    ctx.fillStyle = '#444'; ctx.fillText(`Pedido: ${si.e.requestedMm} mm`, 10, 16); ctx.fillText(`Efectivo: ${si.e.effectiveMm} mm`, 10, 74);
    const tick = (x, y0, y1, color, w = 2) => { ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke(); };
    for (let mm = 0; mm <= span + 1e-9; mm += si.e.requestedMm) tick(X(mm), 24, 56, '#999');
    const PASS = ['#111', '#2563eb', '#ef4444', '#16a34a', '#a855f7', '#f59e0b'];
    const passes = si.inter ? si.inter.passes : [{onObjectMm: 0}];
    passes.forEach((ps, k) => { for (let mm = ps.onObjectMm % si.e.effectiveMm; mm <= span + 1e-9; mm += si.e.effectiveMm * (si.inter ? 1 : 1)) tick(X(mm), 82 + k * 3, 120, PASS[k % PASS.length], si.inter ? 1.5 : 2); });
    ctx.fillStyle = '#666'; ctx.textAlign = 'right'; ctx.fillText('1 mm ampliado', W - 10, 16);
  };
  const drawCurve = () => {
    const c = $('engCurve'), ctx = c.getContext('2d'), W = c.width, H = c.height, s = e(), pad = 18;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#000'; ctx.font = '22px Segoe UI, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('Salida contra entrada', W / 2, 26);
    const X = (v) => pad + v / 255 * (W - 2 * pad), Y = (v) => H - pad - v / 255 * (H - 2 * pad - 20);
    ctx.strokeStyle = '#bbb'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(X(0), Y(0)); ctx.lineTo(X(255), Y(255)); ctx.stroke();
    const {xs, ys} = halftoneCurve(s.black, s.white, s.transition);
    ctx.strokeStyle = s.halftone ? '#000' : '#999'; ctx.lineWidth = 4; ctx.beginPath(); xs.forEach((x, i) => (i ? ctx.lineTo(X(x), Y(ys[i])) : ctx.moveTo(X(x), Y(ys[i])))); ctx.stroke();
  };
  const set = (fn) => { commit(); fn(); paint(); scheduleAnalysis(); };
  $('engStep').onchange = () => { const v = Math.round(Number($('engStep').value) * 1000); if (!(v >= 1 && v <= 40)) { toast('Paso entre 0.001 y 0.040 in.', 'warn'); paint(); return; } set(() => { op().step = v; }); };
  $('engHalftone').onchange = () => set(() => { e().halftone = $('engHalftone').checked; });
  $('engDpi').onchange = () => set(() => { e().dpi = Number($('engDpi').value); });
  $('engDither').onchange = () => set(() => { e().dither = $('engDither').value; });
  for (const [id, key] of [['engBlack', 'black'], ['engWhite', 'white'], ['engTrans', 'transition']]) {
    $(id).oninput = () => { e()[key] = Number($(id).value); $(id + 'V').textContent = `(${e()[key]})`; drawCurve(); };
    $(id).onchange = () => { markDirty(); scheduleAnalysis(); };
  }
  $('engInterleave').onchange = () => set(() => { op().interleave = $('engInterleave').checked; });
  $('engBidir').onchange = () => set(() => { op().bidirectional = $('engBidir').checked; });
  $('engReset').onclick = () => set(() => { op().engrave = {...DEFAULT_ENGRAVE}; op().step = 2; });
  $('btnEngraveSettings').onclick = () => { paint(); $('engraveDlg').showModal(); };
}

/* ------------------------------------------------------------ análisis de la hoja */
let analysisTimer = null, lastAnalysis = null, liveSim = null;
function scheduleAnalysis() { clearTimeout(analysisTimer); analysisTimer = setTimeout(analyzeSheet, 350); }
function currentBedDesign(k = S.sheet, {forMachine = true, post = null, only = null} = {}) {
  const insts = only ? [only] : sheetInstances(k);
  if (!insts.length) return null;
  const parts = new Map(S.parts.map((p) => [p.id, p.geom]));
  const mirror = forMachine && rotaryOn() && !post && activeProfile(S.settings.rotary)?.direction === 'inverse';
  return bedDesign(parts, insts, {offset: [S.settings.sheet.x, S.settings.sheet.y], scaleY: forMachine && rotaryOn() && !post ? S.settings.rotary.scale : 1, post, mirrorH: mirror ? S.settings.sheet.height : 0, name: `${S.projectPath ? S.projectPath.split(/[\\/]/).pop().replace(/\.lznest$/, '') : 'LZ Nest'} · hoja ${k + 1}`});
}
function analyzeSheet() {
  syncPlan(); paintPlan();
  liveSim?.schedule();
  const box = $('estimate'), summary = $('jobSummary');
  box.replaceChildren(); summary.replaceChildren();
  const design = currentBedDesign();
  if (!design) { box.append(el('div', 'muted', 'La hoja actual está vacía.')); summary.append(el('div', '', 'La hoja actual está vacía.')); lastAnalysis = null; paintIssues([]); return; }
  paintIssues([]);
  if (FIBER) { fiberAnalyze(design, box, summary); return; }
  let a;
  try { a = analyzePlan(design, identityPlacement(design), S.plan, S.settings.bed, BIG); }
  catch (e) { box.append(el('div', 'bad', e.message)); return; }
  lastAnalysis = a;
  for (const card of $('opList').children) {
    const o = a.ops.find((x) => x.op.id === card.dataset.op), meta = card.querySelector('.js-meta');
    if (!o || !meta) continue;
    meta.textContent = o.empty ? 'Sin elementos en esta hoja.' : `${o.op.type === 'raster' ? `${o.data.pixels.widthPx} × ${o.data.pixels.heightPx} px` : `${o.data.paths.length} trayectorias · ${fmt(o.data.lengthMm / 1000, 2)} m`} · ≈ ${fmtTime(o.seconds)}`;
  }
  const bad = problems();
  const c = sheetCost(a.seconds);
  const lines = [['Tiempo mínimo estimado', fmtTime(a.seconds)], ['Piezas', String(sheetInstances().length)], ...(c.total > 0 ? [['Costo aproximado', `${money(c.total)} (material ${money(c.material)} · máquina ${money(c.machine)})`]] : [])];
  // El resumen (tiempo y costo) va en el pie fijo del panel; en Capas solo quedan avisos.
  const short = [['Tiempo estimado', fmtTime(a.seconds)], ...(c.total > 0 ? [['Costo estimado', money(c.total)]] : [])];
  for (const [k, v] of short) { const d = el('div'); d.append(document.createTextNode(k + ': '), el('b', '', v)); summary.append(d); }
  summary.title = lines.map(([k, v]) => `${k}: ${v}`).join('\n');
  paintStats(a, c); prodDetail = lines; paintProd();
  if (bad.size) { const t = `${bad.size} pieza${bad.size === 1 ? '' : 's'} encimada${bad.size === 1 ? '' : 's'} o fuera de la hoja (en rojo).`; box.append(el('div', 'warn', t)); }
  for (const p of a.problems) box.append(el('div', 'bad', p));
  paintIssues(bad.size ? [...a.problems, `${bad.size} pieza${bad.size === 1 ? '' : 's'} encimada${bad.size === 1 ? '' : 's'} o fuera de la hoja (en rojo).`] : a.problems);
  const eng = opById(FIXED.raster);
  if (eng.enabled && !eng.engrave?.halftone && design.images.length) box.append(el('div', 'warn', 'Hay fotos en la hoja: activa «Medio tono» en Configuración de grabado para que salgan con sombras.'));
  for (const w of a.warnings) box.append(el('div', 'warn', w));
  paintReview(); schedulePathStats();
}

/* ------------------------------------------------------------ revisión del diseño y trayectorias */
let reviewFindings = [], reviewHL = null, pathStats = null, pathTimer = null;
function reviewNow() {
  const design = currentBedDesign(S.sheet, {forMachine: false}); if (!design) return [];
  const inst = sheetInstances(), bad = problems();
  const pieces = inst.map((i) => { const p = partById.get(i.part); const b = p ? instanceBounds(p.geom, i) : null; return {name: p?.name || 'Pieza', partId: i.part, instId: i.id, bbox: b ? {x: b.x + S.settings.sheet.x, y: b.y + S.settings.sheet.y, width: b.width, height: b.height} : null}; });
  const overlapping = new Set(inst.map((i, k) => (bad.has(i.id) ? k : -1)).filter((k) => k >= 0));
  const ops = S.plan.operations.map((o) => ({id: o.id, name: o.name, type: o.type, enabled: o.enabled, count: roleCounts[OP_ROLE[o.id]] || 0, speed: o.speed, passes: o.passes, power: o.power}));
  return reviewDesign({design, pieces, sheet: S.sheet, kerf: Number(S.settings.kerf) || 0, ops, board: S.settings.board, overlapping, tabs: !!S.settings.tabs?.enabled});
}
function paintReview() {
  if (!$('reviewList')) return;
  try { reviewFindings = reviewNow(); } catch (e) { logErr('revisión', e); reviewFindings = []; }
  const SEVN = {error: 'Error', warn: 'Aviso', info: 'Nota'};
  // Plegada: solo se ve cuántos errores o avisos hay. Las notas no cuentan, no piden hacer nada.
  const nOf = (s) => reviewFindings.filter((f) => f.sev === s).length, nE = nOf('error'), nW = nOf('warn'), cnt = $('reviewCount');
  cnt.textContent = [nE ? `${nE} error${nE === 1 ? '' : 'es'}` : '', nW ? `${nW} aviso${nW === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ') || (sheetInstances().length ? 'Sin problemas' : '');
  cnt.className = 'rv-count' + (nE ? ' error' : nW ? ' warn' : '');
  // El mismo hallazgo muchas veces en una pieza es un solo renglón.
  const groups = new Map();
  for (const f of reviewFindings) { const k = f.fix === 'remove' ? `${f.kind}|${f.partId}|${f.reason}` : f.id, g = groups.get(k); if (g) g.push(f); else groups.set(k, [f]); }
  $('reviewList').replaceChildren(...(reviewFindings.length ? [...groups.values()].slice(0, 30).map((g) => {
    const f = g.length > 1 ? {...g[0], reason: `${g.length} veces · ${g[0].reason}`, action: 'Quitar todos', group: g, bbox: unionBox(g.map((x) => x.bbox))} : g[0];
    const d = el('div', 'rv-item ' + f.sev); d.append(el('span', 'sev', SEVN[f.sev]), el('span', 'who', `${f.piece} · hoja ${f.sheet + 1}`), el('p', '', f.reason));
    const acts = el('div', 'acts');
    if (f.bbox || f.instIds?.length) { const b = el('button', 'btn', 'Ver'); b.type = 'button'; b.title = 'Acerca la vista y lo marca en el lienzo'; b.onclick = () => locateFinding(f); acts.append(b); }
    if (f.fix) { const b = el('button', 'btn', f.action); b.type = 'button'; b.onclick = () => fixFinding(f); acts.append(b); }
    else if (f.kind === 'params') { const b = el('button', 'btn', 'Ir a la capa'); b.type = 'button'; b.onclick = () => { rightTab('blkLayers'); document.querySelector(`.op3[data-op="${f.opId}"] .js-speed`)?.focus(); }; acts.append(b); }
    else acts.append(el('small', 'muted', f.action));
    d.append(acts); return d;
  }) : [el('p', 'rv-ok', sheetInstances().length ? 'Sin problemas en esta hoja: contornos cerrados, sin duplicados, sin piezas encimadas y parámetros válidos.' : 'La hoja está vacía.')]));
}
const unionBox = (l) => { l = l.filter(Boolean); if (!l.length) return null; const x = Math.min(...l.map((b) => b.x)), y = Math.min(...l.map((b) => b.y)); return {x, y, width: Math.max(...l.map((b) => b.x + b.width)) - x, height: Math.max(...l.map((b) => b.y + b.height)) - y}; };
function locateFinding(f) {
  const inst = f.instIds?.filter(Boolean) || [];
  if (inst.length) { S.selection.clear(); for (const id of inst) S.selection.add(id); paintSelection(); }
  reviewHL = f.bbox ? {x: f.bbox.x, y: f.bbox.y, width: f.bbox.width, height: f.bbox.height} : null;
  if (reviewHL) view.zoomTo(reviewHL); else view.redraw();
  clearTimeout(locateFinding.t); locateFinding.t = setTimeout(() => { reviewHL = null; view.redraw(); }, 6000);
}
/** Corrige con comparación antes/después, confirmación y deshacer (Ctrl+Z). Cambia el diseño de la pieza (todas sus copias). */
async function fixFinding(f) {
  const part = partById.get(f.partId); if (!part) return;
  // Varios a la vez: de atrás para adelante, para que quitar uno no recorra el número de los demás.
  const after = {...part.geom, elements: [...(f.group || [f])].sort((a, b) => b.sub - a.sub).reduce((els, x) => applyFix(els, x), part.geom.elements)};
  const fig = (geom, cap) => { const g = el('figure'); const t = thumb(geom); t.setAttribute('viewBox', '-26 -26 52 52'); g.append(t, el('figcaption', '', cap)); return g; };
  const cmp = el('div', 'fix-compare'); cmp.append(fig(part.geom, 'Antes'), fig(after, 'Después'));
  const ok = await modal(`${f.action} · ${part.name}`, [el('p', '', f.reason), cmp, el('p', 'note', `Cambia el diseño de «${part.name}»${f.copies > 1 ? ` (sus ${f.copies} copias en la hoja)` : ''}. Puedes deshacer con Ctrl+Z.`)], [{label: 'Cancelar', value: 'no'}, {label: f.action, value: 'yes', kind: 'primary'}]);
  if (ok !== 'yes') return;
  commit(); part.geom = after; refreshAll(); scheduleAnalysis();
  toast(`${f.action}: listo. Ctrl+Z para deshacer.`, 'ok');
}
/** Trayectorias finales de corte y marcado (después de kerf y puentes): unificar y orden alternado, sin construir el trabajo. */
function computePathStats() {
  const design = currentBedDesign(S.sheet, {forMachine: true}); if (!design) return null;
  const kerf = Number(S.settings.kerf) || 0, tabs = S.settings.tabs;
  const els = kerf > 0 || tabs?.enabled ? compensateCut(design.elements, {kerf, tabs, offset: offsetRing}) : design.elements;
  const byOp = new Map();
  for (const e of els) { const r = (e.stroke && colorRole(e.stroke.color)); if (r !== 'cut' && r !== 'engrave') continue; const op = opById(r === 'cut' ? FIXED.cut : FIXED.engrave); if (!op?.enabled) continue; if (!byOp.has(op)) byOp.set(op, []); for (const s of e.subpaths) if (s.points.length > 1) byOp.get(op).push({points: s.points, closed: !!s.closed}); }
  const ordered = (spread) => [...byOp.entries()].map(([op, paths]) => ({op, paths: smartOrder(paths, [0, 0], {spread}), speed: op.speed, passes: op.passes || 1}));
  const near = ordered(false), spread = ordered(true);
  // El orden que de verdad se enviará, con las opciones del planificador (marcado y luego corte, encadenados).
  // Mismas trayectorias que el trabajo final (ya optimizadas), no las del dibujo: así el número en pantalla es el orden real.
  const plan = {steps: [], travelMm: 0}; let at = [0, 0];
  const bed = machine.machine?.bed || S.settings.bed; let kd = null;
  try { kd = kerfDesign(design, bed); } catch { /* no cabe con el kerf: el aviso sale al preparar el trabajo */ }
  const final = !kd ? {ops: []} : kd === design && lastAnalysis ? lastAnalysis : analyzePlan(kd, identityPlacement(kd), {...S.plan, assignment: fixedAssignment(kd.layers).assignment}, bed, BIG);
  for (const {op, data, empty} of final.ops) {
    const paths = op.type !== 'raster' && op.enabled && !empty ? data.paths.filter((q) => q.points.length > 1) : []; if (!paths.length) continue;
    const trace = [], on = S.settings.smartOrder !== false, out = on ? smartOrder(paths, at, plannerOpts({trace})) : paths;
    plan.travelMm += travelOf(out, at);
    out.forEach((q, i) => plan.steps.push({op: op.id, group: on ? trace[i].root : q, from: at, to: q.points[0], end: at = q.closed ? q.points[0] : q.points.at(-1)}));
  }
  // Lo que el optimizador de cortes (job-ops, verificado) ya quita de las trayectorias finales.
  const cutData = lastAnalysis?.ops.find((o) => o.op.id === FIXED.cut)?.data, cutOp = opById(FIXED.cut);
  const savedMm = cutData?.savedMm || 0, savedS = cutOp?.speed ? savedMm / cutOp.speed * (cutOp.passes || 1) : 0, optimized = !!cutData?.optimized;
  // El calor es caro y casi nunca se mira: se calcula solo cuando se va a mostrar.
  let hN = null, hS = null;
  const tN = near.reduce((t, o) => t + travelMm(o.paths), 0), tS = spread.reduce((t, o) => t + travelMm(o.paths), 0);
  return {plan, savedMm, savedS, optimized, get heatNear() { return hN ||= heatEstimate(near); }, get heatSpread() { return hS ||= heatEstimate(spread); }, travelNear: tN, travelSpread: tS, cutMm: near.reduce((t, o) => t + o.paths.reduce((u, p) => u + pathLength(p), 0) * o.passes, 0)};
}
/* ------------------------------------------------------------ planificador de corte */
const PLAN_ROUTES = ['near', 'short', 'rows', 'cols', 'spread', 'file'];
/** Recorrido elegido. «Orden inteligente» y «Orden alternado» son los ajustes de siempre; aquí solo se juntan en una lista. */
const planRoute = () => S.settings.smartOrder === false ? 'file' : S.settings.spreadOrder ? 'spread' : S.settings.planner?.route || 'near';
/** Opciones para smartOrder. La prioridad se asigna por pieza completa, buscando de qué pieza de la hoja es cada contorno. */
function plannerOpts({trace = null, post = null} = {}) {
  const p = S.settings.planner || {}, opts = {spread: !!S.settings.spreadOrder, route: p.route || 'near', start: p.start || 'near', dir: p.dir || 'any'};
  if (trace) opts.trace = trace;
  const insts = sheetInstances();
  if (insts.some((i) => i.prio)) {
    const boxes = insts.map((i) => { const b = currentBedDesign(S.sheet, {only: i, post})?.bbox; return b && {b, prio: i.prio || 0, a: b.width * b.height}; }).filter(Boolean).sort((x, y) => x.a - y.a);
    opts.prioOf = (path) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of path.points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      return boxes.find(({b}) => x0 >= b.x - 1 && y0 >= b.y - 1 && x1 <= b.x + b.width + 1 && y1 <= b.y + b.height + 1)?.prio || 0;
    };
  }
  return opts;
}
/** Prioridad de las piezas seleccionadas: -1 se cortan primero, 1 al final. */
function setPriority(v) {
  const sel = selected(); if (!sel.length) { toast('Selecciona primero la pieza en la mesa.', 'info'); return; }
  commit(); for (const i of sel) i.prio = v || undefined;
  markDirty(); scheduleAnalysis(); paintPlanner(); view.redraw();
}
let showOrder = false;
/** Orden sobre la mesa: un número por pieza y los traslados sin láser. */
function orderForView() {
  const plan = showOrder && !FIBER ? pathStats?.plan : null; if (!plan || !plan.steps.length) return null;
  const seen = new Map(), marks = [];
  for (const s of plan.steps) { const k = s.op + '|'; let m = seen.get(k); if (!m) seen.set(k, m = new Set()); if (!m.has(s.group)) { m.add(s.group); marks.push({n: marks.length + 1, at: s.to, cut: s.op === FIXED.cut}); } }
  return {marks, moves: plan.steps.map((s) => [s.from, s.to])};
}
function paintPlanner() {
  const box = $('secOrder'); if (!box) return;
  const p = S.settings.planner || {}, r = planRoute(), off = r === 'file';
  $('planRoute').value = r; $('planStart').value = p.start || 'near'; $('planDir').value = p.dir || 'any'; $('planStart').disabled = $('planDir').disabled = off;
  const sel = selected(), v = sel.length && sel.every((i) => (i.prio || 0) === (sel[0].prio || 0)) ? sel[0].prio || 0 : null;
  for (const b of $('planPrio').children) { b.disabled = off || !sel.length; b.classList.toggle('on', v !== null && Number(b.dataset.v) === v); }
  $('planPrio').title = sel.length ? '' : 'Selecciona una pieza en la mesa';
  $('planShow').classList.toggle('on', showOrder); $('planShow').textContent = showOrder ? 'Ocultar orden' : 'Ver orden en la mesa';
  const st = pathStats, out = $('planStats');
  if (!st?.plan.steps.length) { out.textContent = 'Sin líneas de marcado o corte en esta hoja.'; return; }
  const d = st.travelNear - st.plan.travelMm;
  out.textContent = `${st.plan.steps.length} trayectoria${st.plan.steps.length === 1 ? '' : 's'} · traslado sin láser ${fmt(st.plan.travelMm / 1000, 2)} m${Math.abs(d) > 1 ? ` (${fmt(Math.abs(d) / 1000, 2)} m ${d > 0 ? 'menos' : 'más'} que por cercanía)` : ''}`;
}
function initPlanner() {
  const set = (k, v) => { S.settings.planner = {...(S.settings.planner || {}), [k]: v}; };
  $('planRoute').onchange = () => {
    const r = $('planRoute').value; if (!PLAN_ROUTES.includes(r)) return;
    S.settings.smartOrder = r !== 'file'; S.settings.spreadOrder = r === 'spread'; if (r !== 'file' && r !== 'spread') set('route', r);
    $('smartOrder').checked = S.settings.smartOrder; $('spreadOrder').checked = S.settings.spreadOrder;
    saveSettings(); markDirty(); scheduleAnalysis(); paintPlanner();
  };
  for (const [id, k] of [['planStart', 'start'], ['planDir', 'dir']]) $(id).onchange = () => { set(k, $(id).value); saveSettings(); markDirty(); scheduleAnalysis(); };
  for (const b of $('planPrio').children) b.onclick = () => setPriority(Number(b.dataset.v));
  $('planShow').onclick = () => { showOrder = !showOrder; paintPlanner(); view.redraw(); };
  $('planPreview').onclick = () => previewJob();
}
function schedulePathStats() { clearTimeout(pathTimer); pathTimer = setTimeout(() => { try { pathStats = computePathStats(); } catch (e) { logErr('trayectorias', e); pathStats = null; } paintPathStats(); paintPlanner(); view.redraw(); }, 500); }
function paintPathStats() {
  const p = $('pathStats'); if (!p) return;
  $('spreadOrder').checked = !!S.settings.spreadOrder; $('heatView').checked = !!S.settings.heatView;
  if (!pathStats || !($('secReview').open || S.settings.heatView)) { p.textContent = ''; return; }
  const lines = [];
  lines.push(pathStats.savedMm > 0.5 ? `Trayectorias finales: el optimizador de cortes ya quita ${fmt(pathStats.savedMm, 1)} mm repetidos (≈ ${fmtTime(pathStats.savedS)}) y lo verifica antes de enviar.` : `Trayectorias finales: sin tramos de corte repetidos${Number(S.settings.kerf) > 0 ? ' (con el kerf, las piezas ya no comparten orillas)' : ''}.`);
  const hn = pathStats.heatNear.max, hs = pathStats.heatSpread.max, dT = pathStats.travelSpread - pathStats.travelNear;
  if (hn > 0) lines.push(`Calor relativo (pico): por cercanía ${fmt(hn, 2)} · alternado ${fmt(hs, 2)} (${hs < hn ? `${Math.round((1 - hs / hn) * 100)}% menos` : 'sin mejora'}), a cambio de ${fmt(Math.max(0, dT) / 1000, 2)} m más de traslado. Estimación relativa: no son temperaturas.`);
  p.textContent = lines.join(' ');
}
function heatForView() {
  if (!S.settings.heatView || !pathStats) return null;
  return S.settings.spreadOrder ? pathStats.heatSpread : pathStats.heatNear;
}

/* ------------------------------------------------------------ barra inferior y pestaña Producción */
let prodDetail = [];
/** Barra inferior: hoja, piezas, aprovechamiento, tiempo y costo, una sola vez. */
function paintStats(a = lastAnalysis, c = a ? sheetCost(a.seconds) : null) {
  const box = $('sheetStats'); if (!box) return;
  const sheets = [...new Set(S.instances.filter((i) => i.sheet >= 0).map((i) => i.sheet))], inst = sheetInstances(), sb = sheetBox();
  const area = inst.reduce((t, i) => t + (partById.get(i.part)?.geom?.area || 0), 0), use = sb.width * sb.height > 0 ? area / (sb.width * sb.height) : 0;
  const tray = S.instances.filter((i) => i.sheet < 0).length;
  const items = [[`Hoja ${S.sheet + 1} de ${Math.max(1, sheets.length)}`], [`${inst.length} pieza${inst.length === 1 ? '' : 's'}`], ...(tray ? [[`${tray} en la bandeja`, 'warn']] : []), ...(area > 0 ? [[`${Math.round(use * 100)}% de la hoja`, '', 'Área de las piezas entre el área de la hoja completa']] : []), ...(a ? [[`⏱ ${fmtTime(a.seconds)}`, '', 'Tiempo mínimo estimado']] : []), ...(c?.total > 0 ? [[money(c.total), '', 'Costo aproximado (material + máquina)']] : [])];
  box.replaceChildren(...items.map(([t, cls = '', title = '']) => { const e = el('span', cls, t); if (title) e.title = title; return e; }));
}
/** Pestaña Producción: detalle de tiempo y costo y la cola de hojas. */
function paintProd() {
  if (!$('prodLines') || $('blkProd').hidden) return;
  $('prodLines').replaceChildren(...prodDetail.map(([k, v]) => { const d = el('div', 'kv'); d.append(el('span', '', k), el('b', '', v)); return d; }));
  const sheets = [...new Set(S.instances.filter((i) => i.sheet >= 0).map((i) => i.sheet))].sort((a, b) => a - b);
  const q = $('prodQueue');
  q.replaceChildren(...sheets.map((k) => { const b = el('button', 'btn small' + (k === S.sheet ? ' on' : ''), `Hoja ${k + 1} · ${sheetInstances(k).length} pzas`); b.type = 'button'; b.onclick = () => { if (machine.busy) return; S.sheet = k; S.selection.clear(); refreshAll(); view.fit(); }; return b; }));
  const go = el('button', 'btn wide', sheets.length > 1 ? `Cortar las ${sheets.length} hojas en fila…` : 'Con una sola hoja no hay cola');
  go.type = 'button'; go.disabled = !canPress('btnQueue'); go.title = whyDisabled('btnQueue') || 'Entre hojas te pide cambiar el material'; go.onclick = () => $('btnQueue').click();
  q.append(go);
}
/** Por qué una acción está deshabilitada (para el pie y para las ayudas al pasar el cursor). */
function whyDisabled(id) {
  if (canPress(id)) return '';
  if (machine.uncertain) return 'El último trabajo quedó en estado incierto: revisa la máquina y pulsa Recuperar.';
  if (machine.busy) return 'La máquina está ocupada con otra operación.';
  if (!machine.machine?.connected) return 'Conecta la máquina en la pestaña Máquina.';
  if (S.nesting) return 'Espera a que termine el acomodo.';
  if (!sheetInstances().length) return 'La hoja actual está vacía.';
  if (id === 'btnQueue') return 'Hace falta más de una hoja.';
  return 'No disponible ahora.';
}
function paintActionWhy() {
  const box = $('actionWhy'); if (!box) return;
  const why = whyDisabled('btnRun');
  for (const id of ['btnRun', 'btnFrame']) { const b = $(id), base = b.dataset.baseTitle ??= b.title || ''; b.title = b.disabled && why ? `No disponible: ${why}` : base; }
  box.hidden = !why || machine.busy; box.textContent = why ? `Iniciar y Marco: ${why}` : '';
  const st = $('headState');
  if (st) { const h = machine.head(), org = $('origin').value; st.textContent = !machine.machine?.connected ? 'Máquina sin conectar.' : h ? `Cabezal en X ${fmt(h[0])} · Y ${fmt(h[1])} mm · ${org === 'current' ? (place?.origin ? `inicio fijado en X ${fmt(place.origin[0])} · Y ${fmt(place.origin[1])}` : 'el inicio será donde está el cabezal') : org === 'registro' ? 'corte a registro' : 'el diseño se corta en su lugar de la hoja'}.` : machine.manual ? 'Riel desbloqueado: el inicio es donde dejaste el cabezal.' : 'Posición desconocida: haz Home o desbloquea el riel.'; }
}
/** Dónde empieza de verdad el trabajo en la máquina, para dibujarlo en el lienzo. */
function startRef() {
  if (!machine?.machine?.connected || S.nesting) return null;
  const d = currentBedDesign(S.sheet, {forMachine: false}); if (!d) return null;
  const org = $('origin').value;
  if (org === 'registro') return null;
  if (org === 'current') {
    // En la hoja se dibuja sobre la esquina del diseño; la etiqueta dice dónde queda en la cama.
    const at = place?.origin || machine.head();
    return {pt: [d.bbox.x, d.bbox.y], label: at ? `Inicio · cabezal X ${fmt(at[0])} Y ${fmt(at[1])}` : machine.manual ? 'Inicio · donde dejaste el cabezal' : 'Inicio · haz Home'};
  }
  return {pt: [d.bbox.x, d.bbox.y], label: `Inicio · X ${fmt(d.bbox.x)} Y ${fmt(d.bbox.y)} desde Home`};
}
let fsOn = false;
function toggleFullscreen() { if (document.fullscreenElement) document.exitFullscreen?.(); else document.documentElement.requestFullscreen?.().catch(() => toast('Pantalla completa no disponible.', 'info')); }

/**
 * Avisos del pie del panel: uno solo por problema, con botón para arreglarlo cuando hay una salida clara.
 * (Antes el mismo error salía repetido en el resumen y en el mensaje de la máquina.)
 */
function issueFix(text) {
  if (/demasiado grande para esa resolución/i.test(text)) return {label: 'Bajar resolución', run: () => {
    const op = S.plan.operations.find((o) => o.type === 'raster'); if (!op) return;
    const steps = RESOLUTIONS.map((r) => r.step), next = steps.find((x) => x > op.step);
    if (!next) { toast('Ya está en la resolución más baja: reduce el área del grabado.', 'warn'); return; }
    op.step = next; markDirty(); paintPlan(); scheduleAnalysis(); toast(`Resolución del grabado: ${RESOLUTIONS.find((r) => r.step === next).dpi} DPI.`, 'ok');
  }};
  if (/encimad|fuera de la hoja/i.test(text)) return {label: 'Acomodar', run: () => startNesting()};
  if (/no hay nada que grabar|ninguna operación/i.test(text)) return {label: 'Ver capas', run: () => rightTab('blkLayers')};
  return null;
}
let issueList = [];
function paintIssues(list) {
  issueList = [...new Set(list)];
  const card = $('issueCard'); card.replaceChildren();
  card.hidden = !issueList.length;
  for (const t of issueList) {
    const row = el('div', 'issue'), fix = issueFix(t);
    row.append(el('span', 'issue-ic', '!'), el('span', 'issue-tx', t));
    if (fix) { const b = el('button', 'btn small', fix.label); b.type = 'button'; b.onclick = fix.run; row.append(b); }
    card.append(row);
  }
  dedupeMachineMsg();
}
/** Si el mensaje de la máquina repite un aviso que ya está en la tarjeta, no se muestra dos veces. */
new MutationObserver(() => dedupeMachineMsg()).observe(document.getElementById('machineMsg'), {childList: true, characterData: true, subtree: true});
function dedupeMachineMsg() {
  const m = $('machineMsg'), t = m.textContent.trim();
  m.classList.toggle('dup', !!t && issueList.some((x) => x.trim() === t || t.includes(x.trim())));
}

/** Con grabado por zonas el tiempo real baja: se corrige el estimado del pie del panel (lo calcula la simulación). */
function paintZoneSaving(seconds, saved, zonesOn = false) {
  const sum = $('jobSummary'), rows = [...sum.children];
  const t = rows.find((d) => /^Tiempo estimado/.test(d.textContent)), c = rows.find((d) => /^Costo estimado/.test(d.textContent));
  if (!t) return;
  t.replaceChildren(document.createTextNode('Tiempo estimado: '), el('b', '', fmtTime(seconds)), ...(saved > 20 ? [el('small', 'zone-save', ` · por zonas ahorra ${fmtTime(saved)}`)] : zonesOn ? [el('small', 'zone-none', ' · por zonas: en esta hoja no ahorra (las figuras van muy juntas)')] : []));
  if (c) { const k = sheetCost(seconds); c.replaceChildren(document.createTextNode('Costo estimado: '), el('b', '', money(k.total))); }
}

/* ------------------------------------------------------------ trabajo para la máquina */
/** El diseño como se corta: con kerf y puentes aplicados. Devuelve el mismo objeto si no hay nada que compensar. */
function kerfDesign(design, bed) {
  const kerf = Number(S.settings.kerf) || 0, tabs = S.settings.tabs;
  if (kerf > 0 || tabs?.enabled) {
    let elements = compensateCut(design.elements, {kerf, tabs, offset: offsetRing}), images = design.images;
    let bbox = boundsOf(elements, images);
    // Diseño pegado a Home u otra orilla: lo que crece con el kerf (medio kerf) no cabe fuera de la cama, así que
    // todo el trabajo se recorre esa fracción de milímetro hacia adentro en vez de dar error.
    const dx = bbox.x < 0 ? -bbox.x : Math.min(0, bed.width - (bbox.x + bbox.width)), dy = bbox.y < 0 ? -bbox.y : Math.min(0, bed.height - (bbox.y + bbox.height));
    if ((dx || dy) && Math.abs(dx) <= kerf / 2 + 1e-3 && Math.abs(dy) <= kerf / 2 + 1e-3) {
      elements = elements.map((e) => ({...e, subpaths: e.subpaths.map((sp) => ({...sp, points: sp.points.map(([x, y]) => [x + dx, y + dy])}))}));
      images = images.map((im) => ({...im, matrix: mul([1, 0, 0, 1, dx, dy], im.matrix), corners: im.corners.map(([x, y]) => [x + dx, y + dy])}));
      bbox = boundsOf(elements, images);
    }
    // Lo que crece con el kerf no puede salir de la cama.
    if (bbox.x < -1e-6 || bbox.y < -1e-6 || bbox.x + bbox.width > bed.width + 1e-6 || bbox.y + bbox.height > bed.height + 1e-6) throw Error('Con el kerf, el corte queda pegado a la orilla de la cama: deja al menos medio kerf de margen.');
    design = {...design, elements, images, bbox, widthMm: bbox.width, heightMm: bbox.height, layers: layersOf(elements, images)};
  }
  return design;
}
async function buildJob({bed, mode, origin, profile, preview = false}) {
  let design = currentBedDesign();
  if (!design) throw Error('La hoja actual está vacía.');
  let wireOrigin = null, post = null;
  if (origin === 'registro') {
    if (S.settings.rotary.enabled) throw Error('El corte a registro no se usa con rotativo.');
    const fit = registro.fit();
    design = currentBedDesign(S.sheet, {post: post = fit.matrix});
    const b = design.bbox;
    if (b.x < 0 || b.y < 0 || b.x + b.width > bed.width || b.y + b.height > bed.height) throw Error('Con el registro, parte del trabajo queda fuera de la cama.');
    origin = 'home'; wireOrigin = 'home';
  }
  const rot = S.settings.rotary;
  if (rot.enabled) {
    if (origin !== 'current') throw Error('Con rotativo usa «Posición actual» como origen (Home no sirve: el eje Y mueve el rodillo).');
    const flat = currentBedDesign(S.sheet, {forMachine: false});
    if (rot.diameter > 0 && flat.bbox.height > Math.PI * rot.diameter + 0.01) throw Error(`El diseño mide ${fmt(flat.bbox.height)} mm de alto y la circunferencia del objeto es ${fmt(Math.PI * rot.diameter)} mm: se encimaría al dar la vuelta.`);
  }
  if (problems().size) throw Error('Hay piezas encimadas o fuera de la hoja. Corrígelas (o vuelve a acomodar) antes de enviar.');
  const sb = S.settings.sheet;
  if (origin === 'home' && (sb.x + sb.width > bed.width + 1e-6 || sb.y + sb.height > bed.height + 1e-6)) throw Error(`La hoja (${fmt(sb.x + sb.width)} × ${fmt(sb.y + sb.height)} mm desde Home) no cabe en la cama del conector (${bed.width} × ${bed.height} mm).`);
  let plan = S.plan;
  // Rotativo: el diseño va escalado en Y, así que el paso del grabado también, para no dejar rayas sobre el objeto.
  if (rotaryOn()) plan = {...plan, operations: plan.operations.map((op) => (op.type === 'raster' ? {...op, step: rotaryStep(op.step)} : op))};
  // Simulación en vivo: el grabado se calcula a menos resolución (se ve igual en la ventanita y es mucho más rápido).
  // Los tiempos se siguen tomando del análisis a la resolución real.
  if (preview) plan = {...plan, operations: plan.operations.map((op) => {
    if (op.type !== 'raster') return op;
    const o = lastAnalysis?.ops.find((x) => x.op.id === op.id), px = o?.data?.pixels ? o.data.pixels.widthPx * o.data.pixels.heightPx : 4e6, f = Math.sqrt(px / 9e5);
    return f > 1 ? {...op, step: Math.ceil(op.step * f)} : op;
  })};
  // Kerf y puentes: solo en lo que se manda a la máquina (la pantalla muestra la medida real de la pieza).
  const kd = kerfDesign(design, bed); if (kd !== design) { design = kd; plan = {...plan, assignment: fixedAssignment(design.layers).assignment}; }
  const placement = identityPlacement(design);
  const a = analyzePlan(design, placement, plan, bed, BIG);
  if (a.problems.length) throw Error(a.problems[0]);
  const active = a.ops.filter((o) => o.op.enabled && !o.empty);
  if (profile.board === 'M3') for (const o of active) if (!(o.op.power >= 1 && o.op.power <= 100)) throw Error(`${o.op.name}: potencia entre 1 y 100 %.`);
  const renders = new Map();
  const prof = {board: profile.board, maxPower: profile.maxPower};
  const parts = profile.board === 'M3' && S.settings.engraveParts !== false && !rotaryOn() ? await engraveByParts(design, plan, a, active, bed, prof) : null;
  let job;
  if (parts) {
    // Grabado por partes: cada grupo (logo, nombre…) se graba completo, uno tras otro; luego marcado y corte.
    const rest = active.filter((o) => o.op.type !== 'raster');
    const planRest = {...plan, operations: plan.operations.map((op) => (op.type === 'raster' ? {...op, enabled: false} : op))};
    const aRest = rest.length ? analyzePlan(design, placement, planRest, bed, BIG) : null;
    const main = rest.length ? await buildJobV2({design, placement, plan: planRest, bed, name: design.name, profile: prof}, aRest, new Map()) : {operations: []};
    job = {...main, ...(rest.length ? {} : parts.shell), operations: [...parts.ops, ...main.operations]};
    interleave(job, [...parts.ops.map(() => ({op: parts.op})), ...rest]);
    a.seconds = (aRest?.seconds || 0) + parts.seconds;
  } else {
    for (const o of active) if (o.op.type === 'raster') renders.set(o.op.id, await renderEngrave(o.data.area, o.op, {rasterSVG, rasterPixels, sweepStats}));
    job = await buildJobV2({design, placement, plan, bed, name: design.name, profile: prof}, a, renders);
    // Con rotativo se graba de corrido, de arriba a abajo: partir obliga a regresar el objeto a media pieza y puede patinar.
    if (S.settings.engraveZones !== false && !rotaryOn()) await applyZones(job, a, active, renders, preview);
    // Un grabado grande llega en varias franjas: cada una se relaciona con su operación.
    interleave(job, job.operations.map((w) => ({op: w.sourceOp || {}})));
  }
  // Orden inteligente: pieza por pieza, de adentro hacia afuera, y por cercanía.
  const planOpts = plannerOpts({post});
  if (S.settings.smartOrder !== false) { let at = [0, 0]; for (const op of job.operations) if (op.type === 'vector' && op.paths.length) { op.paths = smartOrder(op.paths, at, planOpts); const l = op.paths.at(-1); at = l.closed ? l.points[0] : l.points.at(-1); } }
  Object.defineProperty(job, 'analysis', {value: a, enumerable: false});
  job.summarySeconds = a.seconds;
  if (wireOrigin) job.wireOrigin = wireOrigin;
  if (!preview && job.operations.length > 12) throw Error(`El trabajo tiene ${job.operations.length} operaciones y el conector acepta 12: baja las pasadas intercaladas.`);
  job.meta = {name: `Hoja ${S.sheet + 1}`, sheet: S.sheet};
  job.summary = {pieces: sheetInstances().length, ops: active.map((o) => ({name: o.op.name, type: o.op.type, speed: o.op.speed, passes: o.op.passes, power: o.op.power, interleave: o.op.type === 'raster' && !!o.op.interleave})), bounds: a.bounds, pauses: active.filter((o, i) => pausesBefore(o.op, i, profile.board, active[i - 1]?.op)).length};
  return job;
}
/**
 * Grabado por zonas: parte el grabado en columnas para no barrer los huecos entre figuras (ver zoneStrips).
 * Solo se aplica si ahorra al menos 5 % y cabe en las 12 operaciones del conector. Ajusta el tiempo estimado.
 */
async function applyZones(job, a, active, renders, preview) {
  const src = active.find((o) => o.op.type === 'raster'); if (!src) return;
  const r = renders.get(src.op.id); if (!r?.sweep?.burnPixels) return;
  const old = job.operations.filter((w) => w.sourceOp === src.op); if (!old.length) return;
  const idx = job.operations.indexOf(old[0]), others = job.operations.length - old.length;
  const maxStrips = Math.min(10, 12 - others - Math.max(0, Math.ceil(r.widthPx * r.heightPx / 16e6) - 1));
  const strips = zoneStrips(r.bits, r.widthPx, r.heightPx, {pitch: r.pitch, speed: src.op.speed, maxStrips});
  if (strips.length < 2) return;
  const f4 = (n) => Math.round(n * 1e6) / 1e6, area = src.data.area, ops = [], per = [];
  let secs = 0, n = 0;
  const {pauseBefore, power} = old[0];
  for (const st of strips) {
    const z = cropZone(r.bits, r.widthPx, r.heightPx, st); if (!z) continue;
    const zs = sweepSeconds(sweepStats(z.bits, z.w, z.h, r.pitch), src.op.speed) + 2.5;
    secs += zs; n++;
    for (const t of rasterTiles({widthPx: z.w, heightPx: z.h})) {
      let bits = z.bits;
      if (!t.full) { bits = new Uint8Array(t.w * t.h); for (let y = 0; y < t.h; y++) bits.set(z.bits.subarray((t.y + y) * z.w + t.x, (t.y + y) * z.w + t.x + t.w), y * t.w); if (!bits.some((b) => b)) continue; }
      const wire = {type: 'raster', name: `${src.op.name} · zona ${n}`, speed: src.op.speed, passes: src.op.passes, ...(power !== undefined ? {power} : {}),
        raster: {x: f4(area.x + (z.x0 + t.x) * r.pitch), y: f4(area.y + (z.y0 + t.y) * r.pitch), step: old[0].raster.step, width: t.w, height: t.h, png: base64(await encodePNG1(bits, t.w, t.h)), bidirectional: old[0].raster.bidirectional}};
      Object.defineProperty(wire, 'sourceOp', {value: src.op, enumerable: false});
      ops.push(wire); per.push(zs * t.h / z.h);
    }
  }
  const full = sweepSeconds(r.sweep, src.op.speed);
  if (n < 2 || others + ops.length > 12 || secs > full * 0.95) return;
  if (pauseBefore) ops[0].pauseBefore = true;
  ops.forEach((w) => { w.name = w.name.replace(/zona (\d+)$/, `zona $1 de ${n}`); });
  // Tiempo: el estimado general se baja en la misma proporción que el barrido medido.
  const ratio = secs / full, base = (preview ? lastAnalysis?.ops.find((o) => o.op.id === src.op.id)?.seconds : src.seconds) || src.seconds;
  ops.forEach((w, i) => Object.defineProperty(w, 'estSeconds', {value: base * ratio * per[i] / secs / Math.max(1, src.op.passes), enumerable: false, writable: true}));
  a.seconds -= src.seconds * (1 - ratio); src.seconds *= ratio;
  job.operations.splice(idx, old.length, ...ops);
  Object.defineProperty(job, 'zoneRatio', {value: ratio, enumerable: false});
}
/**
 * Grabado por partes: si lo negro está en grupos separados (p. ej. un logo y un nombre), cada grupo es su
 * propio grabado. Así no barre el hueco entre ellos línea por línea y se graba uno y luego el otro.
 * Devuelve null si hay un solo grupo (se graba como siempre).
 */
async function engraveByParts(design, plan, a, active, bed, prof) {
  const src = active.find((o) => o.op.type === 'raster');
  if (!src) return null;
  const others = active.filter((o) => o.op.type !== 'raster').length, perGroup = src.op.interleave ? Math.max(1, src.op.passes) : 1;
  let groups = null;
  for (const gap of [4, 8, 16, 32]) { const g = engraveClusters(design, plan.assignment, FIXED.raster, gap); if (g.length < 2) return null; if (g.length * perGroup + others <= 12) { groups = g; break; } }
  if (!groups) return null; // demasiados grupos para el conector: se graba todo junto
  const onlyRaster = {...plan, operations: plan.operations.map((op) => ({...op, enabled: op.type === 'raster' ? op.enabled : false}))};
  const ops = []; let seconds = 0, shell = null;
  for (const g of groups) {
    const elements = design.elements.filter((e) => g.elements.has(e.id)), images = design.images.filter((im) => g.images.has(im.id));
    const bbox = boundsOf(elements, images);
    const sub = {...design, elements, images, bbox, widthMm: bbox.width, heightMm: bbox.height, layers: layersOf(elements, images), objectCount: elements.length + images.length};
    const pl = identityPlacement(sub), aG = analyzePlan(sub, pl, onlyRaster, bed, BIG);
    const o = aG.ops.find((x) => x.op.type === 'raster' && !x.empty); if (!o) continue;
    const render = await renderEngrave(o.data.area, o.op, {rasterSVG, rasterPixels, sweepStats});
    if (!render.sweep.burnPixels) continue;
    const jg = await buildJobV2({design: sub, placement: pl, plan: onlyRaster, bed, name: design.name, profile: prof}, aG, new Map([[o.op.id, render]]));
    shell ||= jg;
    for (const op of jg.operations) {
      op.name = `${o.op.name} · parte ${ops.length + 1}`;
      Object.defineProperty(op, 'estSeconds', {value: o.seconds / Math.max(1, o.op.passes), enumerable: false});
      ops.push(op);
    }
    seconds += o.seconds;
  }
  if (ops.length < 2) return null;
  ops.forEach((op, i) => { op.name = op.name.replace(/parte \d+$/, `parte ${i + 1} de ${ops.length}`); });
  return {ops, seconds, op: src.op, shell: {...shell, operations: []}};
}
function describeJob(job, {origin, simulation, profile}) {
  const s = job.summary, list = el('ul');
  for (const o of s.ops) list.append(el('li', '', `${o.name}: ${o.speed} mm/s · ${o.passes} pasada${o.passes === 1 ? '' : 's'}${profile.board === 'M3' ? ` · ${o.power}%` : ''}`));
  const body = [
    el('p', '', `Hoja ${S.sheet + 1}: ${s.pieces} pieza${s.pieces === 1 ? '' : 's'} · ${fmt(s.bounds.width)} × ${fmt(s.bounds.height)} mm · tiempo mínimo ${fmtTime(job.summarySeconds)}.`),
    list,
    el('p', '', origin === 'registro' ? `Corte a registro: girado ${fmt(registro.fit().angle, 2)}° y alineado a ${registro.count()} puntos (error máximo ${fmt(registro.fit().max, 2)} mm).${machine.head() ? ' Ya hiciste Home: va directo, sin repetirlo.' : ' Hará Home antes.'}` : origin === 'home' ? (machine.head() ? `Cortará desde X ${fmt(s.bounds.x)} · Y ${fmt(s.bounds.y)} mm. Ya hiciste Home: va directo al diseño, sin repetirlo, y al terminar regresa a donde arrancó, no a Home.` : `Hará Home y cortará desde X ${fmt(s.bounds.x)} · Y ${fmt(s.bounds.y)} mm.`) : 'Empezará en la posición actual del cabezal (sin Home).'),
  ];
  { const c = sheetCost(job.summarySeconds); if (c.total > 0) body.push(el('p', '', `Costo aproximado: material ${money(c.material)} + máquina ${money(c.machine)} = ${money(c.total)}.`)); }
  if (S.settings.rotary.enabled) body.push(el('p', '', `Rotativo (${ACCESSORIES[accessoryOf(S.settings.rotary)]}${activeProfile(S.settings.rotary)?.model ? ' · ' + activeProfile(S.settings.rotary).model : ''}): eje Y × ${S.settings.rotary.scale}${activeProfile(S.settings.rotary)?.direction === 'inverse' ? ', sentido invertido' : ''}. Empieza donde dejaste el cabezal y el objeto.`));
  for (const w of jobWarnings()) body.push(el('p', 'warnbox', w));
  const inter = s.ops.filter((o) => o.interleave && o.passes > 1);
  if (inter.length) body.push(el('p', '', `${inter.map((o) => o.name).join(', ')}: ${inter.length === 1 ? 'pasadas intercaladas' : 'pasadas intercaladas'} (cada pasada se corre una fracción de línea).`));
  if (profile.board === 'M2' && s.pauses) body.push(el('p', 'warnbox', `Se pausará ${s.pauses} vez${s.pauses === 1 ? '' : 'es'} antes del corte: sube la perilla de potencia y pulsa Continuar.`));
  if (simulation) body.push(el('p', 'warnbox', 'El conector está en SIMULACIÓN: no se abrirá el USB.'));
  else body.push(el('p', 'warnbox', 'El láser se encenderá. Ten la tapa cerrada, el extractor y el agua funcionando y la mano cerca del paro.'));
  return {title: 'Iniciar trabajo', body};
}

/** Avisos antes de enviar: paso que no se puede representar, pasadas que se repiten y revisiones del rotativo. */
function jobWarnings() {
  const out = [], eng = opById(FIXED.raster);
  if (eng?.enabled && roleCounts?.[OP_ROLE[FIXED.raster]]) out.push(...(stepInfo(eng)?.warnings || []));
  out.push(...currentRotaryChecks().filter((c) => c.level !== 'info').map((c) => c.text));
  return out;
}

/* ------------------------------------------------------------ corte a registro */
const registro = (() => {
  let pairs = [], session = null, key = '';
  const fingerprint = () => JSON.stringify([S.sheet, S.settings.sheet.x, S.settings.sheet.y, sheetInstances().map((i) => [i.part, i.x, i.y, i.rot])]);
  const points = () => { const d = currentBedDesign(S.sheet, {forMachine: false}); return d ? referencePoints(d.bbox) : []; };
  function clear(msg = '') { pairs = []; session = null; key = ''; paint(); $('regResult').textContent = msg; }
  function check() {
    if (pairs.length && (key !== fingerprint() || (session && session !== machine.sessionId))) clear('El diseño o la sesión USB cambió: vuelve a capturar los puntos.');
  }
  function paint() {
    if (!$('regPoint')) return;
    const pts = points(), sel = $('regPoint'), prev = sel.value;
    sel.replaceChildren(...pts.map(([name, p], i) => new Option(`${name} · X ${fmt(p[0])} Y ${fmt(p[1])}${pairs.some((q) => q.index === i) ? ' ✓' : ''}`, String(i))));
    if (prev && Number(prev) < pts.length) sel.value = prev;
    const idle = machine?.idle, pos = machine?.head(), bed = machine?.machine?.bed || S.settings.bed, cur = pts[Number(sel.value)]?.[1];
    const inside = !!cur && cur[0] >= 0 && cur[1] >= 0 && cur[0] <= bed.width && cur[1] <= bed.height;
    $('regGo').disabled = !idle || !pos || !inside; $('regPulse').disabled = !idle || !pos; $('regCapture').disabled = !idle || !pos || !pts.length; $('regClear').disabled = !pairs.length;
    $('regList').replaceChildren(...pairs.map((p, k) => { const d = el('div'); d.append(el('span', '', `${pts[p.index]?.[0] || 'Punto'} → cabezal X ${fmt(p.machine[0], 2)} Y ${fmt(p.machine[1], 2)}`)); const x = el('button', '', '✕'); x.onclick = () => { pairs.splice(k, 1); paint(); }; d.append(x); return d; }));
    if (pairs.length >= 2) { try { const f = fitRegistration(pairs); $('regResult').textContent = `Giro ${fmt(f.angle, 2)}° · error medio ${f.rms.toFixed(3)} mm · máximo ${f.max.toFixed(3)} mm. Medidas sin cambio.`; } catch (e) { $('regResult').textContent = e.message; } }
    else if (!$('regResult').textContent.startsWith('El diseño')) $('regResult').textContent = pairs.length ? 'Captura al menos un punto más, lejos del primero.' : 'Sin puntos capturados.';
  }
  $('regGo').onclick = () => { const p = points()[Number($('regPoint').value)]; if (p) machine.goto(p[1][0], p[1][1]); };
  $('regPulse').onclick = () => machine.pulse();
  $('regCapture').onclick = () => {
    const i = Number($('regPoint').value), pts = points(), pos = machine.head();
    if (!pts[i] || !pos) return;
    if (pairs.length && key !== fingerprint()) pairs = [];
    key = fingerprint(); session = machine.sessionId;
    pairs = pairs.filter((p) => p.index !== i).concat([{index: i, design: pts[i][1], machine: [...pos]}]);
    $('regResult').textContent = ''; paint();
    // Siguiente punto sugerido: el opuesto.
    $('regPoint').value = String((i + 4) % 8);
  };
  $('regClear').onclick = () => clear();
  $('regPoint').onchange = () => paint();
  return {paint: () => { check(); paint(); }, ready: () => { check(); try { fitRegistration(pairs); return true; } catch { return false; } }, fit: () => { check(); return fitRegistration(pairs); }, count: () => pairs.length};
})();


/* ------------------------------------------------------------ materiales y costo */
const money = (v) => `${S.settings.currency || '$'}${(Math.round(v * 100) / 100).toFixed(2)}`;
const currentMaterial = () => { ensureMaterials(); return S.settings.materials.find((m) => m.id === S.settings.material) || null; };
function paintMaterials() {
  ensureMaterials();
  const sel = $('matSelect');
  const cats = [...new Set([...MATERIAL_CATEGORIES, ...S.settings.materials.map((m) => m.category || 'Otros')])];
  sel.replaceChildren(new Option('— Sin material —', ''), ...cats.map((c) => { const g = document.createElement('optgroup'); g.label = c; g.append(...S.settings.materials.filter((m) => (m.category || 'Otros') === c).map((m) => new Option(m.name, m.id))); return g; }).filter((g) => g.children.length));
  sel.value = currentMaterial() ? S.settings.material : '';
  const m = currentMaterial();
  $('matNote').textContent = m ? `${m.notes ? m.notes + ' ' : ''}${m.price ? `Hoja de ${m.sheet?.width || '?'} × ${m.sheet?.height || '?'} mm a ${money(m.price)}. ` : ''}${m.factory ? 'Valores de fábrica: afínalos con la probeta y pulsa Guardar.' : ''}` : 'Elige un material o abre la biblioteca.';
  $('matNote').title = $('matNote').textContent;
  $('matDel').disabled = !m; $('matSave').disabled = !m;
  paintQuickMaterials();
}
/* Materiales rápidos: un clic pone velocidades y potencias de la biblioteca y la vista del material. */
const FAV_DEFAULT = ['cuero', 'mdf3', 'acrneg3', 'absplata', 'absoro'];
const SHORT = {cuero: 'Cuero', mdf3: 'MDF 3 mm', acrneg3: 'Acrílico negro', absplata: 'ABS plata', absoro: 'ABS oro'};
function paintQuickMaterials() {
  ensureMaterials();
  const box = $('matQuick'); if (!box) return;
  const favs = (S.settings.matFavs || FAV_DEFAULT).map((id) => S.settings.materials.find((m) => m.id === id)).filter(Boolean);
  const look = S.settings.look || 'auto', cur = S.settings.material;
  const chip = (label, sw, on, title, run, ctx) => {
    const b = el('button', 'mq' + (on ? ' on' : '')); b.type = 'button'; b.title = title;
    const i = el('i'); i.style.background = sw; b.append(i, el('span', '', label)); b.onclick = run; if (ctx) b.oncontextmenu = (e) => { e.preventDefault(); ctx(); };
    return b;
  };
  const kids = favs.map((m) => chip(SHORT[m.id] || m.name.replace(/\s*\d+(\.\d+)?\s*mm$/i, '').slice(0, 18), SWATCH[lookForMaterial(m)] || SWATCH.plano, cur === m.id && look !== 'plano',
    `${m.name}: carga sus velocidades y potencias y muestra la hoja como ese material. Clic derecho: quitar de rápidos.`,
    () => { applyMaterial(m.id); S.settings.look = 'auto'; $('lookSel').value = 'auto'; saveSettings(); view.redraw(); paintQuickMaterials(); },
    () => { S.settings.matFavs = (S.settings.matFavs || FAV_DEFAULT).filter((x) => x !== m.id); saveSettings(); paintQuickMaterials(); toast(`«${m.name}» ya no está en rápidos.`, 'info'); }));
  kids.push(chip('Blanco', SWATCH.plano, look === 'plano', 'Hoja blanca como antes (solo cambia la vista; las velocidades no se tocan).',
    () => { S.settings.look = 'plano'; $('lookSel').value = 'plano'; saveSettings(); view.redraw(); paintQuickMaterials(); }));
  const add = el('button', 'mq add', '+'); add.type = 'button'; add.title = 'Agregar un material de la biblioteca a los rápidos';
  add.onclick = async () => {
    const sel = el('select'); for (const m of S.settings.materials) if (!(S.settings.matFavs || FAV_DEFAULT).includes(m.id)) sel.append(new Option(m.name, m.id));
    const lab = el('label', '', 'Material de la biblioteca'); lab.append(sel);
    if (await modal('Agregar a materiales rápidos', [lab, el('p', 'note', 'Para quitar uno, dale clic derecho.')], [{label: 'Cancelar', value: 'no'}, {label: 'Agregar', value: 'yes', kind: 'primary'}]) !== 'yes' || !sel.value) return;
    S.settings.matFavs = [...(S.settings.matFavs || FAV_DEFAULT), sel.value]; saveSettings(); paintQuickMaterials();
  };
  kids.push(add);
  box.replaceChildren(...kids);
}
function applyMaterial(id) {
  S.settings.material = id; saveSettings();
  const m = currentMaterial();
  if (m) { commit(); for (const op of S.plan.operations) { const v = m.ops?.[OP_KEY[op.id]]; if (!v) continue; Object.assign(op, {speed: v.speed, passes: v.passes, power: v.power ?? op.power}, v.step ? {step: v.step} : {}); if (v.off) { op.enabled = false; op.offByMaterial = true; } else if (op.offByMaterial) { op.enabled = true; delete op.offByMaterial; } } if (m.kerf != null) { S.settings.kerf = m.kerf; saveSettings(); paintKerf(); } toast(`Material «${m.name}» cargado.`, 'ok'); }
  paintMaterials(); paintPlan(); scheduleAnalysis();
}
function paintKerf() {
  const s = S.settings; $('kerf').value = String(s.kerf ?? 0); $('tabsOn').checked = !!s.tabs?.enabled;
  $('tabsCount').value = String(s.tabs?.count ?? 2); $('tabsWidth').value = String(s.tabs?.width ?? 0.6);
  $('tabsCount').disabled = $('tabsWidth').disabled = !s.tabs?.enabled;
}
function initKerf() {
  const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  $('kerf').onchange = () => { S.settings.kerf = num($('kerf').value, 0, 1, 0); saveSettings(); paintKerf(); schedulePathStats(); };
  $('tabsOn').onchange = () => { S.settings.tabs = {...S.settings.tabs, enabled: $('tabsOn').checked}; saveSettings(); paintKerf(); schedulePathStats(); };
  $('tabsCount').onchange = () => { S.settings.tabs = {...S.settings.tabs, count: Math.round(num($('tabsCount').value, 1, 12, 2))}; saveSettings(); paintKerf(); schedulePathStats(); };
  $('tabsWidth').onchange = () => { S.settings.tabs = {...S.settings.tabs, width: num($('tabsWidth').value, 0.1, 5, 0.6)}; saveSettings(); paintKerf(); schedulePathStats(); };
}
function deleteMaterial(m) {
  S.settings.materials = S.settings.materials.filter((x) => x !== m);
  if (DEFAULT_MATERIALS.some((d) => d.id === m.id)) S.settings.deletedMaterials = [...new Set([...(S.settings.deletedMaterials || []), m.id])];
  if (S.settings.material === m.id) S.settings.material = '';
  saveSettings(); paintMaterials();
}
/* ------------------------------------------------------------ biblioteca de materiales */
const OPS3 = [['raster', 'Grabado', 'black'], ['engrave', 'Marcado', 'blue'], ['cut', 'Corte', 'red']];
const opLine = (v) => !v ? '—' : v.off ? 'no se hace' : `${fmt(v.speed)} mm/s · ${v.passes}× · ${v.power ?? '—'}%`;
let libFilter = {q: '', cat: ''};
/** Biblioteca: lista con búsqueda y categorías. Cada acción cierra la lista, hace lo suyo y la vuelve a abrir. */
async function materialLibrary() {
  for (;;) {
    ensureMaterials();
    let action = null;
    const search = el('input'); search.type = 'search'; search.placeholder = 'Buscar material…'; search.value = libFilter.q; search.className = 'lib-search';
    const chips = el('div', 'lib-chips'), list = el('div', 'lib-list');
    const cats = ['', ...new Set([...MATERIAL_CATEGORIES, ...S.settings.materials.map((m) => m.category || 'Otros')])];
    const go = (a) => { action = a; $('modal').close('act'); };
    const paint = () => {
      chips.replaceChildren(...cats.map((c) => { const b = el('button', 'chip' + (libFilter.cat === c ? ' on' : ''), c || 'Todos'); b.type = 'button'; b.onclick = () => { libFilter.cat = c; paint(); }; return b; }));
      const q = libFilter.q.trim().toLowerCase();
      const items = S.settings.materials.filter((m) => (!libFilter.cat || (m.category || 'Otros') === libFilter.cat) && (!q || `${m.name} ${m.category} ${m.notes || ''}`.toLowerCase().includes(q)));
      items.sort((a, b) => cats.indexOf(a.category || 'Otros') - cats.indexOf(b.category || 'Otros') || (a.thickness || 0) - (b.thickness || 0) || a.name.localeCompare(b.name, 'es', {numeric: true}));
      list.replaceChildren(...(items.length ? items.map((m) => {
        const row = el('div', 'lib-row' + (m.id === S.settings.material ? ' current' : ''));
        const head = el('div', 'lib-head'); head.append(el('b', '', m.name), el('small', 'muted', [m.category, m.thickness ? `${fmt(m.thickness)} mm` : '', m.kerf ? `kerf ${fmt(m.kerf, 2)} mm` : '', m.factory ? 'de fábrica' : 'tuyo'].filter(Boolean).join(' · ')));
        const ops = el('div', 'lib-ops'); for (const [k, label, dot] of OPS3) { const d = el('div', 'lib-op' + (m.ops?.[k]?.off ? ' off' : '')); d.append(el('span', 'dot ' + dot), el('span', '', `${label}: ${opLine(m.ops?.[k])}`)); ops.append(d); }
        const acts = el('div', 'lib-acts');
        const btn = (t, cls, fn, title = '') => { const b = el('button', 'btn ' + cls, t); b.type = 'button'; b.title = title; b.onclick = fn; acts.append(b); };
        btn(m.id === S.settings.material ? 'En uso' : 'Usar', 'primary', () => go({kind: 'use', m}), 'Carga sus velocidades, potencias y kerf en Corte');
        btn('Editar', '', () => go({kind: 'edit', m})); btn('Duplicar', '', () => go({kind: 'dup', m}));
        if (m.factory) btn('Valores de fábrica', '', () => go({kind: 'reset', m}), 'Vuelve a los valores con los que vino');
        btn('Borrar', 'ghost', () => go({kind: 'del', m}));
        row.append(head, ops, acts);
        if (m.notes) row.append(el('p', 'note', m.notes));
        return row;
      }) : [el('p', 'muted', 'No hay materiales con ese nombre.')]));
    };
    search.oninput = () => { libFilter.q = search.value; paint(); };
    paint();
    const tools = el('div', 'row gap wrap');
    for (const [t, a] of [['Nuevo material…', 'new'], ['Nuevo con lo que tengo en Corte', 'fromCurrent'], ['Importar…', 'import'], ['Exportar…', 'export']]) { const b = el('button', 'btn', t); b.type = 'button'; b.onclick = () => go({kind: a}); tools.append(b); }
    document.querySelector('#modal').classList.add('wide');
    const r = await modal('Biblioteca de materiales', [el('p', 'note', 'Valores de inicio para una K40 de 40 W con placa M3. Cada tubo es distinto: afínalos con la probeta y guárdalos aquí.'), search, chips, list, tools], [{label: 'Cerrar', value: 'no'}]);
    document.querySelector('#modal').classList.remove('wide');
    if (r !== 'act' || !action) return;
    const {kind, m} = action;
    if (kind === 'use') { applyMaterial(m.id); return; }
    if (kind === 'edit') await materialEditor(m);
    if (kind === 'dup') await materialEditor({...structuredClone(m), id: 'm' + Date.now().toString(36), name: m.name + ' (copia)', factory: false}, true);
    if (kind === 'new') await materialEditor({id: 'm' + Date.now().toString(36), name: '', category: libFilter.cat || 'Madera', thickness: 3, kerf: 0.15, price: 0, sheet: {width: 400, height: 400}, ops: structuredClone(DEFAULT_MATERIALS[0].ops)}, true);
    if (kind === 'fromCurrent') await materialEditor({id: 'm' + Date.now().toString(36), name: '', category: libFilter.cat || 'Madera', thickness: 3, kerf: Number(S.settings.kerf) || 0, price: 0, sheet: {width: S.settings.sheet.width, height: S.settings.sheet.height}, ops: opsSnapshot()}, true);
    if (kind === 'reset') { const d = DEFAULT_MATERIALS.find((x) => x.id === m.id); if (d) { Object.assign(m, structuredClone(d)); saveSettings(); paintMaterials(); toast(`«${m.name}» volvió a sus valores de fábrica.`, 'ok'); } }
    if (kind === 'del') { if ((await modal('Borrar material', el('p', '', `¿Borrar «${m.name}» de la biblioteca? Tus diseños no cambian.`), [{label: 'Cancelar', value: 'no'}, {label: 'Borrar', value: 'yes', kind: 'danger'}])) === 'yes') deleteMaterial(m); }
    if (kind === 'export') await exportMaterials();
    if (kind === 'import') await importMaterials();
  }
}
/** Editor completo de un material: datos de la hoja y parámetros de las tres operaciones. */
async function materialEditor(m, isNew = false) {
  const inp = (v, type = 'number', step = 'any') => { const i = el('input'); i.type = type; i.value = v ?? ''; if (type === 'number') i.step = step; return i; };
  const name = inp(m.name, 'text'), cat = el('select');
  for (const c of new Set([...MATERIAL_CATEGORIES, m.category || 'Otros'])) cat.append(new Option(c, c)); cat.value = m.category || 'Otros';
  const thick = inp(m.thickness ?? 0), kerf = inp(m.kerf ?? 0, 'number', '0.01'), price = inp(m.price ?? 0), sw = inp(m.sheet?.width ?? 400), sh = inp(m.sheet?.height ?? 400);
  const notes = el('textarea'); notes.rows = 2; notes.className = 'ta'; notes.value = m.notes || '';
  const g = el('div', 'grid2'); g.append(labeled('Nombre', name), labeled('Categoría', cat), labeled('Grosor (mm)', thick), labeled('Kerf (mm)', kerf), labeled(`Precio por hoja (${S.settings.currency || '$'})`, price), el('span'), labeled('Ancho de la hoja (mm)', sw), labeled('Alto de la hoja (mm)', sh));
  const table = el('div', 'mat-ops'), fields = {};
  table.append(el('span'), el('small', 'muted', 'mm/s'), el('small', 'muted', 'Pasadas'), el('small', 'muted', 'Potencia %'), el('small', 'muted', 'Se hace'));
  for (const [k, label, dot] of OPS3) {
    const v = m.ops?.[k] || {}, n = el('span', 'op-name'); n.append(el('span', 'dot ' + dot), document.createTextNode(label));
    const sp = inp(v.speed ?? 10), pa = inp(v.passes ?? 1, 'number', '1'), pw = inp(v.power ?? 50, 'number', '1'), on = el('input'); on.type = 'checkbox'; on.checked = !v.off;
    fields[k] = {sp, pa, pw, on, step: v.step};
    table.append(n, sp, pa, pw, on);
  }
  const r = await modal(isNew ? 'Nuevo material' : `Editar «${m.name}»`, [g, el('h4', '', 'Parámetros'), table, labeled('Notas (foco, aire, cuidados…)', notes)], [{label: 'Cancelar', value: 'no'}, {label: 'Guardar', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return false;
  const nm = name.value.trim().slice(0, 50); if (!nm) { toast('Escribe un nombre.', 'warn'); return false; }
  const num = (i, lo, hi, d) => { const x = Number(i.value); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
  const ops = {};
  for (const [k] of OPS3) { const f = fields[k]; ops[k] = {speed: num(f.sp, 0.5, 500, 10), passes: Math.round(num(f.pa, 1, 20, 1)), power: Math.round(num(f.pw, 1, 100, 50)), ...(f.step ? {step: f.step} : {}), ...(f.on.checked ? {} : {off: true})}; }
  const wasFactory = m.factory && !isNew;
  Object.assign(m, {name: nm, category: cat.value, thickness: num(thick, 0, 100, 0), kerf: num(kerf, 0, 1, 0), price: num(price, 0, 1e7, 0), sheet: {width: num(sw, 10, 3000, 400), height: num(sh, 10, 3000, 400)}, notes: notes.value.trim().slice(0, 400), ops});
  if (wasFactory) m.factory = true; // conserva «Valores de fábrica» para poder regresar
  if (isNew) { ensureMaterials(); S.settings.materials.push(m); }
  saveSettings();
  if (S.settings.material === m.id) applyMaterial(m.id); else paintMaterials();
  toast(`Material «${nm}» guardado.`, 'ok');
  return true;
}
async function exportMaterials() {
  if (!lz.backup) { toast('Solo en la app de escritorio.', 'info'); return; }
  const p = await lz.backup.save(JSON.stringify({app: 'lz-nest-materials', version: 1, created: new Date().toISOString(), materials: S.settings.materials}, null, 1), 'materials');
  if (p) toast('Materiales exportados.', 'ok');
}
async function importMaterials() {
  if (!lz.backup) { toast('Solo en la app de escritorio.', 'info'); return; }
  const text = await lz.backup.open('materials'); if (!text) return;
  let d; try { d = JSON.parse(text); } catch { toast('El archivo no es válido.', 'err'); return; }
  const list = Array.isArray(d?.materials) ? d.materials : d?.settings?.materials;
  if (!Array.isArray(list)) { toast('El archivo no trae materiales de LZ Nest.', 'err'); return; }
  ensureMaterials();
  let added = 0, updated = 0;
  for (const raw of list) {
    if (!raw || typeof raw.name !== 'string' || !raw.ops) continue;
    const m = {...raw, name: raw.name.slice(0, 50), id: String(raw.id || 'm' + Date.now().toString(36) + added).replace(/[^\w-]/g, '').slice(0, 40)};
    const i = S.settings.materials.findIndex((x) => x.id === m.id);
    if (i >= 0) { S.settings.materials[i] = m; updated++; } else { S.settings.materials.push(m); added++; }
  }
  saveSettings(); paintMaterials(); toast(`${added} materiales nuevos, ${updated} actualizados.`, 'ok');
}
function opsSnapshot() { const out = {}; for (const op of S.plan.operations) out[OP_KEY[op.id]] = {speed: op.speed, passes: op.passes, power: op.power, ...(op.type === 'raster' ? {step: op.step} : {})}; return out; }
async function materialDialog(base = null) {
  const f = (label, value, type = 'number') => { const l = el('label', '', label); const i = el('input'); i.type = type; i.value = value ?? ''; l.append(i); return [l, i]; };
  const [ln, iname] = f('Nombre', base?.name || '', 'text'), [lp, iprice] = f(`Precio por hoja (${S.settings.currency || '$'})`, base?.price ?? 0);
  const [lw, iw] = f('Ancho de la hoja (mm)', base?.sheet?.width ?? 400), [lh, ih] = f('Alto de la hoja (mm)', base?.sheet?.height ?? 400);
  const g = el('div', 'grid2'); g.append(ln, lp, lw, lh);
  const r = await modal(base ? 'Editar material' : 'Nuevo material', [g, el('p', 'note', 'Se guardan también las velocidades, pasadas y potencias que tienes ahora en Corte.')], [{label: 'Cancelar', value: 'no'}, {label: 'Guardar', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return;
  const name = iname.value.trim().slice(0, 40); if (!name) { toast('Escribe un nombre.', 'warn'); return; }
  ensureMaterials();
  const m = base || {id: 'm' + Date.now().toString(36)};
  Object.assign(m, {name, price: Math.max(0, Number(iprice.value) || 0), sheet: {width: Number(iw.value) || 400, height: Number(ih.value) || 400}, ops: opsSnapshot(), kerf: Number(S.settings.kerf) || 0});
  if (!base) S.settings.materials.push(m);
  S.settings.material = m.id; saveSettings(); paintMaterials(); toast(`Material «${name}» guardado.`, 'ok');
}
$('matSelect').onchange = () => applyMaterial($('matSelect').value);
$('matSave').onclick = () => { const m = currentMaterial(); if (!m) return; m.ops = opsSnapshot(); m.kerf = Number(S.settings.kerf) || 0; saveSettings(); toast(`Velocidades y kerf guardados en «${m.name}».`, 'ok'); };
$('matNew').onclick = () => materialLibrary();
$('matDel').onclick = async () => { const m = currentMaterial(); if (!m) return; if ((await modal('Borrar material', el('p', '', `¿Borrar «${m.name}»? Tus diseños no cambian.`), [{label: 'Cancelar', value: 'no'}, {label: 'Borrar', value: 'yes', kind: 'danger'}])) !== 'yes') return; deleteMaterial(m); };
function sheetCost(seconds, k = S.sheet) {
  const partArea = sheetInstances(k).reduce((a, i) => a + (geomOf(i.part)?.area || 0), 0);
  return costOf({seconds, partArea, sheetArea: S.settings.sheet.width * S.settings.sheet.height, material: currentMaterial(), rate: S.settings.rate});
}

/* ------------------------------------------------------------ historial, tubo y cola */
function paintMaint() {
  const m = loadMaint(), tasks = dueTasks(m), box = $('maintBox');
  box.replaceChildren(el('div', 'tube', `Tubo: ${(m.tubeSeconds / 3600).toFixed(1)} h de trabajo registradas por la app`));
  for (const t of tasks) {
    const row = el('div', 'task' + (t.due ? ' due' : ''));
    row.append(el('span', '', `${t.label} · cada ${t.every} h · ${t.due ? 'toca ya' : `faltan ${(t.every - t.since).toFixed(1)} h`}`));
    const b = el('button', 'btn', 'Hecho'); b.onclick = () => { const mm = loadMaint(); mm.done[t.id] = mm.tubeSeconds / 3600; saveMaint(mm); paintMaint(); };
    row.append(b); box.append(row);
  }
}
let queue = null;
function onJobDone({result, seconds, estimated, simulation, meta}) {
  resumeFinished(result);
  setTimeout(() => offcutAfterJob(simulation ? 'simulated' : result), 1500);
  try { seriesAfterJob({result, seconds, estimated, simulation, meta}); } catch (e) { logErr('serie', e); }
  if (result !== 'cancelled') chime();
  const name = meta?.name || 'Trabajo', cost = meta?.sheet !== undefined ? sheetCost(seconds, meta.sheet) : null;
  addHistory({date: Date.now(), name, result, seconds, estimated, simulation, material: currentMaterial()?.name || '', cost: cost ? cost.total : null});
  if (!simulation && result !== 'cancelled' && seconds > 0) {
    const m = loadMaint(); m.tubeSeconds += seconds; saveMaint(m);
    const due = dueTasks(m).filter((t) => t.due);
    if (due.length) toast(`Mantenimiento: ${due.map((t) => t.label.toLowerCase()).join(', ')}.`, 'warn', 10000);
  }
  paintMaint();
  // Ajuste avanzado: soltar los motores al terminar para mover el cabezal o la pieza a mano.
  if (S.settings.unlockAfterJob && !simulation && result !== 'cancelled' && !queue?.length) setTimeout(() => { if (machine.idle) machine.unlock(); }, 400);
  notifyDone(result === 'cancelled' ? `${name}: cancelado` : `${name} terminado`, result === 'cancelled' ? 'El trabajo se canceló.' : `Tardó ${fmtTime(seconds)}.${queue?.length ? ' Pon el material de la siguiente hoja.' : ' Ya puedes sacar las piezas.'}`);
  if (seconds > 0 && estimated > 0) status(`${name}: ${fmtTime(seconds)} reales (estimado ${fmtTime(estimated)}).`);
  // Cola: siguiente hoja.
  if (queue) {
    if (result === 'cancelled') { queue = null; toast('Cola detenida: el trabajo se canceló.', 'warn'); return; }
    const next = queue.shift();
    if (next === undefined) { queue = null; toast('Cola terminada: todas las hojas listas.', 'ok', 8000); return; }
    setTimeout(async () => {
      S.sheet = next; S.selection.clear(); refreshAll();
      const r = await modal(`Siguiente: hoja ${next + 1}`, [el('p', '', `La hoja anterior terminó. Saca las piezas, pon el material para la hoja ${next + 1} (${sheetInstances(next).length} piezas) y pulsa «Cortar hoja ${next + 1}».`), el('p', 'warnbox', 'El láser se encenderá al pulsar. Revisa tapa, extractor y agua.')], [{label: 'Detener la cola', value: 'no'}, {label: `Cortar hoja ${next + 1}`, value: 'yes', kind: 'primary'}]);
      if (r !== 'yes') { queue = null; return; }
      machine.run('cut', {skipConfirm: true, meta: {name: `Hoja ${next + 1}`, sheet: next}});
    }, 600);
  }
}
/** Aviso de Windows (con sonido) aunque la app esté detrás de otra ventana. */
function notifyDone(title, body) {
  try {
    if (!('Notification' in window)) return;
    const go = () => { const n = new Notification(title, {body, silent: false}); n.onclick = () => window.focus(); };
    if (Notification.permission === 'granted') go(); else if (Notification.permission !== 'denied') Notification.requestPermission().then((p) => p === 'granted' && go());
  } catch (e) { logErr('aviso', e); }
}
async function startQueue() {
  const sheets = [...new Set(S.instances.filter((i) => i.sheet >= 0).map((i) => i.sheet))].sort((a, b) => a - b);
  if (sheets.length < 2) { toast('Solo hay una hoja: usa «Iniciar trabajo».', 'info'); return; }
  const r = await modal('Cortar todas las hojas en fila', [el('p', '', `Se cortarán ${sheets.length} hojas, una tras otra. Al terminar cada una, la app te pide cambiar el material y pulsar para seguir. Nunca avanza sola.`)], [{label: 'Cancelar', value: 'no'}, {label: 'Empezar con la hoja 1', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return;
  queue = sheets.slice(1);
  S.sheet = sheets[0]; refreshAll();
  machine.run('cut', {meta: {name: `Hoja ${sheets[0] + 1}`, sheet: sheets[0]}});
}
function showHistory() {
  const h = loadHistory(), t = el('table', 'hist');
  const head = el('tr'); for (const c of ['Fecha', 'Trabajo', 'Material', 'Real', 'Estimado', 'Costo', 'Resultado']) head.append(el('th', '', c)); t.append(head);
  for (const e of h.slice(0, 100)) {
    const tr = el('tr');
    for (const v of [new Date(e.date).toLocaleString('es-MX', {dateStyle: 'short', timeStyle: 'short'}), e.name, e.material || '—', e.seconds ? fmtTime(e.seconds) : '—', e.estimated ? fmtTime(e.estimated) : '—', e.cost != null ? money(e.cost) : '—', e.simulation ? 'simulación' : e.result === 'cancelled' ? 'cancelado' : 'terminado']) tr.append(el('td', '', v));
    t.append(tr);
  }
  const wrap = el('div'); wrap.style.cssText = 'max-height:60vh;overflow:auto'; wrap.append(h.length ? t : el('p', 'note', 'Todavía no hay trabajos registrados.'));
  modal('Historial de trabajos', wrap, [{label: 'Cerrar', value: 'ok', kind: 'primary'}]);
}

/* ------------------------------------------------------------ probeta */
async function probetaDialog() {
  const m3 = S.settings.board === 'M3';
  const field = (label, value, type = 'text') => { const l = el('label', '', label); const i = el('input'); i.type = type; i.value = value; l.append(i); return [l, i]; };
  const lt = el('label', '', 'Qué probar'); const st = el('select'); for (const [v, t] of [['cut', 'Corte (cuadros que atraviesan)'], ['engrave', 'Marcado (líneas)'], ['raster', 'Grabado (relleno)']]) st.append(new Option(t, v)); lt.append(st);
  const [ls, is] = field('Velocidades mm/s (filas, separadas por coma)', '6, 8, 10');
  const [lc, ic] = field(m3 ? 'Potencias % (columnas)' : 'Pasadas (columnas)', m3 ? '50, 60, 70' : '1, 2, 3');
  const [lz, iz] = field('Tamaño de cada cuadro (mm)', '10', 'number');
  const [lx, ix] = field('Posición X en la cama (mm)', String(S.settings.sheet.x + 5), 'number');
  const [ly, iy] = field('Posición Y en la cama (mm)', String(S.settings.sheet.y + 5), 'number');
  st.onchange = () => { is.value = st.value === 'cut' ? '6, 8, 10' : st.value === 'engrave' ? '15, 25, 40' : '150, 250, 350'; };
  const g = el('div', 'probe-grid'); g.append(lt, ls, lc, lz, lx, ly);
  const body = [g, el('p', 'note', `${m3 ? 'Cada columna usa una potencia distinta.' : 'M2: la potencia es la de la perilla; cada columna usa más pasadas.'} Las etiquetas se marcan con la operación «Marcado». Máximo 11 cuadros. Usa la que corte limpio con la menor potencia y guárdala en el material.`)];
  const r = await modal('Probeta de potencia y velocidad', body, [{label: 'Cancelar', value: 'no'}, {label: 'Previsualizar', value: 'preview'}, {label: 'Enviar a la máquina…', value: 'send', kind: 'primary'}]);
  if (r !== 'preview' && r !== 'send') return;
  const nums = (t) => t.split(/[,;\s]+/).map(Number).filter((n) => n > 0);
  try {
    const label = opById(FIXED.engrave);
    const job = await buildTestGrid({type: st.value, speeds: nums(is.value), cols: nums(ic.value).map((v) => Math.round(v)), colKind: m3 ? 'power' : 'passes', cell: Math.max(3, Number(iz.value) || 10), origin: [Number(ix.value) || 0, Number(iy.value) || 0], board: S.settings.board, maxPower: S.settings.maxPower, bed: machine.machine?.bed || S.settings.bed, step: opById(FIXED.raster).step, label: {speed: label.speed, power: label.power}});
    for (const o of job.operations) { const lim = o.type === 'raster' ? [10, 500] : [1, 500]; if (o.speed < lim[0] || o.speed > lim[1]) throw Error(`Velocidad ${o.speed} fuera de rango (${lim[0]}–${lim[1]} mm/s).`); if (m3 && !(o.power >= 1 && o.power <= 100)) throw Error('Potencias entre 1 y 100 %.'); }
    if (r === 'preview') { openPreview({job, analysis: null, bed: job.bed}); return; }
    if (!machine.machine?.connected) { toast('Conecta la K40 (pestaña Máquina, a la derecha) para enviar la probeta.', 'warn'); showLaser(); return; }
    showLaser();
    machine.run('cut', {job, meta: {name: 'Probeta'}});
  } catch (e) { toast(e.message, 'warn', 7000); }
}


/* ------------------------------------------------------------ pedidos y cotizador */
const STATES = ['Cotización', 'Diseño', 'Por cortar', 'Terminado', 'Entregado'];
let orders = [], shellRef = null;
async function loadOrders() { try { orders = (await lz.orders?.load()) || []; } catch { orders = []; } }
const saveOrders = () => lz.orders?.save(orders);
/** Cotización del acomodo actual: tiempo de cada hoja + material + máquina, con margen. */
function quoteCurrent() {
  const sheets = [...new Set(S.instances.filter((i) => i.sheet >= 0).map((i) => i.sheet))].sort((a, b) => a - b), rows = [];
  for (const k of sheets) {
    const d = currentBedDesign(k); if (!d) continue;
    let secs = 0; try { secs = analyzePlan(d, identityPlacement(d), S.plan, S.settings.bed, BIG).seconds; } catch {}
    rows.push({sheet: k, pieces: sheetInstances(k).length, seconds: secs, ...sheetCost(secs, k)});
  }
  return rows;
}
async function quoteDialog(order = null) {
  const rows = quoteCurrent();
  if (!rows.length) { toast('El acomodo está vacío: importa o crea un diseño primero.', 'info'); return null; }
  const t = el('table', 'hist'), head = el('tr'); for (const c of ['Hoja', 'Piezas', 'Tiempo', 'Material', 'Máquina', 'Subtotal']) head.append(el('th', '', c)); t.append(head);
  for (const r of rows) { const tr = el('tr'); for (const v of [r.sheet + 1, r.pieces, fmtTime(r.seconds), money(r.material), money(r.machine), money(r.total)]) tr.append(el('td', '', String(v))); t.append(tr); }
  const base = rows.reduce((a, r) => a + r.total, 0), secs = rows.reduce((a, r) => a + r.seconds, 0);
  const margin = numIn(S.settings.profit ?? 150, 0, 2000, 1), qty = numIn(order?.qty || 1, 1, 100000, 1), extra = numIn(0, 0, 1e7, 1);
  const out = el('div', 'quote-total');
  const upd = () => { const unit = (base * (1 + Number(margin.value) / 100) + Number(extra.value)) ; out.textContent = `Precio sugerido: ${money(unit)} por juego · ${money(unit * Number(qty.value))} por ${qty.value}`; return unit; };
  for (const x of [margin, qty, extra]) x.oninput = upd; upd();
  const g = el('div', 'grid2'); g.append(labeled('Ganancia sobre el costo (%)', margin), labeled('Cantidad de juegos', qty), labeled(`Extra (diseño, empaque… ${S.settings.currency || '$'})`, extra));
  const note = el('p', 'note', `Costo base ${money(base)} (${fmtTime(secs)} de máquina a ${money(S.settings.rate || 0)}/h + material «${currentMaterial()?.name || 'sin material'}»). Cambia el costo por hora en ⚙ y el precio de la hoja en el material.`);
  const r = await modal('Cotizar el acomodo', [t, note, g, out], [{label: 'Cerrar', value: 'no'}, {label: order ? 'Guardar en el pedido' : 'Crear pedido con esta cotización', value: 'yes', kind: 'primary'}]);
  S.settings.profit = Number(margin.value); saveSettings();
  if (r !== 'yes') return null;
  return {price: Math.round(upd() * Number(qty.value) * 100) / 100, qty: Number(qty.value), seconds: secs, cost: base};
}
async function orderDialog(o = null, quote = null) {
  const f = (label, v, type = 'text') => { const i = el('input'); i.type = type; i.value = v ?? ''; return [labeled(label, i), i]; };
  const [l1, cli] = f('Cliente', o?.client), [l2, tel] = f('Teléfono', o?.phone), [l3, what] = f('Qué lleva', o?.what || (S.parts.length ? S.parts.map((p) => p.name).slice(0, 3).join(', ') : ''));
  const [l4, qty] = f('Cantidad', o?.qty ?? quote?.qty ?? 1, 'number'), [l5, price] = f(`Precio total (${S.settings.currency || '$'})`, o?.price ?? quote?.price ?? 0, 'number'), [l6, paid] = f('Anticipo', o?.paid ?? 0, 'number');
  const [l7, due] = f('Entrega', o?.due || '', 'date');
  const st = el('select'); for (const x of STATES) st.append(new Option(x, x)); st.value = o?.state || (quote ? 'Cotización' : 'Diseño');
  const attach = el('label', 'check'); const ac = el('input'); ac.type = 'checkbox'; ac.checked = !o || !o.hasProject; attach.append(ac, document.createTextNode(o?.hasProject ? ' Reemplazar el diseño guardado con el acomodo actual' : ' Guardar el acomodo actual con el pedido'));
  const g = el('div', 'grid2'); g.append(l1, l2, l3, l4, l5, l6, l7, labeled('Estado', st));
  const r = await modal(o ? 'Editar pedido' : 'Nuevo pedido', [g, attach], [{label: 'Cancelar', value: 'no'}, {label: 'Guardar', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return;
  const order = o || {id: 'o' + Date.now().toString(36), created: Date.now(), number: (orders.reduce((m, x) => Math.max(m, x.number || 0), 0) + 1)};
  Object.assign(order, {client: cli.value.trim(), phone: tel.value.trim(), what: what.value.trim(), qty: Number(qty.value) || 1, price: Number(price.value) || 0, paid: Number(paid.value) || 0, due: due.value, state: st.value, ...(quote ? {seconds: quote.seconds, cost: quote.cost} : {})});
  if (ac.checked && S.instances.length) { await lz.orders?.saveProject(order.id, serialize()); order.hasProject = true; }
  if (!o) orders.unshift(order);
  await saveOrders(); paintOrders(); toast('Pedido guardado.', 'ok');
}
const tag = (kind, text) => { const sp = el('span', 'st-tag ' + kind); sp.append(el('i'), document.createTextNode(text)); return sp; };
function paintOrders() {
  const q = ($('ordSearch').value || '').toLowerCase(), fil = $('ordFilter').value, t = $('ordTable');
  const list = orders.filter((o) => (!fil || o.state === fil) && (!q || `${o.number} ${o.client} ${o.what} ${o.phone}`.toLowerCase().includes(q)));
  t.replaceChildren(); $('ordEmpty').hidden = true;
  $('ordNew').hidden = $('btnQuote').hidden = !orders.length; // con la lista vacía, las acciones van al centro
  // Lista vacía: «Nuevo pedido» al centro y «Cotizar acomodo» como segunda opción.
  if (!orders.length) {
    const box = el('div', 'orders-empty'), nb = el('button', 'btn primary', 'Nuevo pedido'), qb = el('button', 'btn', 'Cotizar el acomodo actual');
    nb.onclick = () => $('ordNew').click(); qb.onclick = () => $('btnQuote').click();
    const row = el('div', 'row gap'); row.append(nb, qb);
    box.append(el('b', '', 'Aún no hay pedidos'), el('span', '', 'Anota aquí lo que te encargan: cliente, cantidad, precio, anticipo y fecha de entrega.'), row);
    const tr = el('tr'), td = el('td'); td.append(box); tr.append(td); t.append(tr);
    return;
  }
  if (!list.length) { const tr = el('tr'), td = el('td', 'muted', 'Ningún pedido coincide con la búsqueda.'); tr.append(td); t.append(tr); return; }
  const head = el('tr'); for (const c of ['#', 'Cliente', 'Qué lleva', 'Cant.', 'Importe', 'Entrega', 'Producción', 'Pago', '']) head.append(el('th', '', c)); t.append(head);
  for (const o of list) {
    const tr = el('tr');
    const late = o.due && !['Terminado', 'Entregado'].includes(o.state) && new Date(o.due + 'T23:59') < new Date();
    for (const v of [o.number, o.client || '—', o.what || '—', o.qty, money(o.price || 0)]) tr.append(el('td', '', String(v)));
    const due = el('td'); due.append(o.due ? new Date(o.due + 'T12:00').toLocaleDateString('es-MX', {day: 'numeric', month: 'short'}) : '—'); if (late) due.append(' ', tag('bad', 'atrasado')); tr.append(due);
    const stc = el('td'); const sel = el('select'); for (const x of STATES) sel.append(new Option(x, x)); sel.value = o.state; sel.onchange = async () => { o.state = sel.value; await saveOrders(); paintOrders(); }; stc.append(sel); tr.append(stc);
    // El pago va aparte de la producción, siempre con texto junto al color.
    const price = o.price || 0, paid = o.paid || 0, debt = Math.max(0, price - paid);
    const pay = el('td'); pay.append(!price ? tag('', 'sin precio') : debt <= 0 ? tag('ok', 'pagado') : paid > 0 ? tag('warn', `anticipo · debe ${money(debt)}`) : tag('bad', `pendiente · ${money(debt)}`)); tr.append(pay);
    const act = el('td'); const box = el('div', 'act');
    const open = el('button', 'btn', 'Abrir diseño'); open.disabled = !o.hasProject; open.onclick = async () => { const text = await lz.orders.readProject(o.id); if (!text) { toast('No se encontró el diseño del pedido.', 'warn'); return; } load(text); shellRef?.show('nest'); toast(`Pedido #${o.number}: diseño abierto. Nada se envía solo.`, 'ok'); };
    const edit = el('button', 'btn', 'Editar'); edit.onclick = () => orderDialog(o);
    const del = el('button', 'btn', '✕'); del.title = 'Borrar pedido'; del.onclick = async () => { if ((await modal('Borrar pedido', el('p', '', `¿Borrar el pedido #${o.number} de ${o.client || 'sin nombre'}?`), [{label: 'Cancelar', value: 'no'}, {label: 'Borrar', value: 'yes', kind: 'danger'}])) !== 'yes') return; orders = orders.filter((x) => x !== o); await saveOrders(); paintOrders(); };
    box.append(open, edit, del); act.append(box); tr.append(act);
    t.append(tr);
  }
}

/* ------------------------------------------------------------ máquina */
const machine = FIBER ? createFiberMachine({
  api: lz.k40, $, toast, profile: () => fiberProfile(), buildJob: () => fiberBuild(), frameBox: () => fiberFrameBox(),
  confirm: async ({title, body, yes = 'Iniciar', no = 'No enviar'}) => (await modal(title, body, [{label: no, value: 'no'}, {label: yes, value: 'yes', kind: 'primary'}])) === 'yes',
  onChange: () => { view.redraw(); paintJobBar(); paintActionWhy(); },
}) : createMachine({
  api: lz.k40, $, buildJob, describeJob, toast, rotary: rotaryOn, registro, onJobDone: (d) => onJobDone(d), onJobStart: (d) => resumeRecord(d), homeOnConnect: () => S.settings.homeOnConnect !== false,
  // Factor real/estimado: mediana de los últimos trabajos reales terminados.
  startPoint: () => placeStart(),
  // Huella de todo lo que cambia el trabajo: si cambia mientras se confirma, no se envía.
  designKey: () => designKey(),
  manualRef: () => null, // el inicio es siempre la esquina superior izquierda
  timeFactor: () => { const r = loadHistory().filter((h) => !h.simulation && h.result !== 'cancelled' && h.seconds > 20 && h.estimated > 0).slice(0, 12).map((h) => h.seconds / h.estimated).sort((a, b) => a - b); return r.length >= 2 ? r[Math.floor(r.length / 2)] : 1.15; },
  confirm: async ({title, body, yes = 'Iniciar', no = 'No enviar'}) => (await modal(title, body, [{label: no, value: 'no'}, {label: yes, value: 'yes', kind: 'primary'}])) === 'yes',
  onChange: () => { placeFollowJog(); view.redraw(); paintPlace(); paintLink?.(); linkAfterHome(); foldMachineSections(); paintJobBar(); paintActionWhy(); },
});
const DESIGN_KEY_SKIP = new Set(['remote', 'seenVersion', 'matFavs', 'accent', 'brand', 'theme', 'look', 'panels', 'tab', 'zoom', 'importCounts']);
function designKey() {
  const settings = Object.fromEntries(Object.entries(S.settings).filter(([k]) => !DESIGN_KEY_SKIP.has(k)));
  const inst = sheetInstances(), ids = new Set(inst.map((i) => i.part));
  return jobHash({sheet: S.sheet, plan: S.plan, settings, origin: $('origin').value, inst: inst.map((i) => [i.part, i.x, i.y, i.rot, i.flip || 0]), parts: S.parts.filter((p) => ids.has(p.id)).map((p) => [p.id, p.geom]), place: place?.origin || null, reg: registro?.count?.() || 0});
}
/* Barra del trabajo activo: visible en todos los apartados mientras la máquina trabaja. El paro físico es aparte. */
for (const [b, src] of [['jbPause', 'btnPause'], ['jbResume', 'btnResume'], ['jbContinue', 'btnContinue'], ['jbCancel', 'btnCancel'], ['jbRecover', 'btnRecover']]) $(b).onclick = () => { if (!$(src).disabled) $(src).click(); };
setInterval(() => { if (!$('jobBar').hidden) paintJobBar(); }, 1000);
function paintJobBar() {
  const bar = $('jobBar'); if (!bar) return;
  const j = machine.job, live = !!j && (LIVE.has(j.phase) || ['positioning', 'preparing'].includes(j.phase)) && machine.busy;
  const show = live || machine.uncertain;
  bar.hidden = !show; document.body.classList.toggle('has-jobbar', show);
  if (!show) return;
  $('jobBarPhase').textContent = machine.uncertain && !live ? 'Estado incierto' : (PHASES[j.phase] || j.phase);
  const parts = [];
  if (j?.transferred != null && ['sending', 'running'].includes(j.phase)) parts.push(`datos en la placa ${j.transferred}%`);
  if (j?.estimated != null && j.mode === 'cut') parts.push(`avance estimado ${j.estimated}%`);
  parts.push(`último estado ${ago(j?.lastStatusAt)}`);
  $('jobBarInfo').textContent = parts.join(' · ');
  for (const [b, src] of [['jbPause', 'btnPause'], ['jbResume', 'btnResume'], ['jbContinue', 'btnContinue'], ['jbCancel', 'btnCancel'], ['jbRecover', 'btnRecover']]) { $(b).hidden = $(src).hidden || ($(src).disabled && b !== 'jbCancel'); $(b).disabled = $(src).disabled; }
}

/* ------------------------------------------------------------ caja de Box en el Acomodo */
// Una caja mandada desde Box guarda sus medidas y ajustes. Aquí se cambian (medidas, interior/exterior, grosor,
// kerf, holguras, diente) y la caja se vuelve a generar con el mismo generador de Box, en las mismas hojas.
const BOX_FIELDS = [
  ['width', 'Ancho (X)', 12, 2400, 1], ['depth', 'Fondo (Y)', 12, 2400, 1], ['height', 'Alto (Z)', 12, 2400, 1],
  ['thickness', 'Grosor del material', 1, 20, 0.1], ['kerf', 'Kerf (ancho del corte)', 0, 1, 0.01],
  ['clearance', 'Holgura de unión (dientes)', 0, 0.5, 0.05], ['slotFit', 'Holgura de ranuras (base, rieles)', 0, 1, 0.05], ['finger', 'Largo del diente', 2, 150, 1],
];
// La base para termo se calcula con las medidas del termo, no con ancho × fondo × alto.
const TERMOBASE_FIELDS = [
  ['tbMouth', 'Boca del termo', 40, 160, 0.1], ['tbMid', 'A la mitad', 40, 160, 0.1], ['tbBase', 'Fondo del termo', 40, 160, 0.1], ['tbLength', 'Largo sin tapa', 110, 330, 1],
  ['tbTop', 'Altura del lomo', 90, 220, 1], ['tbPad', 'Tira antiderrapante', 0, 4, 0.5], ...BOX_FIELDS.slice(3, 7),
];
let boxSel = null, boxEdit = null;
function boxGroups() { const m = new Map(); for (const p of S.parts) if (p.box?.group && S.instances.some((i) => i.part === p.id)) if (!m.has(p.box.group)) m.set(p.box.group, p.box.info); return m; }
async function paintBoxPanel() {
  const groups = boxGroups(), had = !$('rtBox').hidden;
  $('rtBox').hidden = !groups.size;
  if (!groups.size) { boxSel = null; boxEdit = null; if ($('rtBox').classList.contains('on')) rightTab('blkLayers'); return; }
  // Al llegar una caja nueva se abre su pestaña.
  if (!had) rightTab('blkBox');
  if (!groups.has(boxSel)) { boxSel = [...groups.keys()].at(-1); boxEdit = null; }
  const info = groups.get(boxSel); boxEdit ||= {...info.state};
  const G = await import('./boxgen/geometry.js');
  const body = $('boxPanel'); body.replaceChildren();
  if (groups.size > 1) { const sel = el('select'); [...groups.entries()].forEach(([g, i], k) => sel.append(new Option(`${k + 1}. ${i.state.name || 'Caja'}`, g))); sel.value = boxSel; sel.onchange = () => { boxSel = sel.value; boxEdit = null; paintBoxPanel(); }; body.append(labeled('Caja', sel)); }
  else body.append(el('div', 'box-name', `${info.state.name || 'Caja'} · ${info.state.model === 'box' || !info.state.model ? 'caja' : info.state.model === 'termobase' ? 'láser de fibra' : info.state.model}`));
  // Exterior / interior: las medidas que escribes son por fuera o el espacio útil de adentro.
  const seg = el('div', 'seg box-seg');
  for (const [v, t] of [['outer', 'Exteriores'], ['inner', 'Interiores']]) { const b = el('button', 'btn small' + ((boxEdit.measure || 'outer') === v ? ' on' : ''), t); b.type = 'button'; b.onclick = () => { boxEdit.measure = v; paintBoxPanel(); }; seg.append(b); }
  if (boxEdit.model !== 'termobase') body.append(labeled('Las medidas son', seg));
  const grid = el('div', 'grid2 box-grid'), info2 = el('p', 'note box-dims');
  const recompute = () => {
    try { const s = {...G.defaults, ...boxEdit}, o = G.dimensions(s), i = G.innerDimensions(s), f = (n) => fmt(n, 1);
      info2.textContent = boxEdit.model === 'termobase' ? `Base de ${f(o.W)} × ${f(o.D)} mm` : `Por fuera ${f(o.W)} × ${f(o.D)} × ${f(o.H)} mm · por dentro ${f(i.W ?? i.w ?? 0)} × ${f(i.D ?? i.d ?? 0)} × ${f(i.H ?? i.h ?? 0)} mm`;
      const errs = G.validate(s); apply.disabled = !!errs.length; if (errs.length) info2.textContent = errs[0];
    } catch (e) { info2.textContent = e.message; }
    const changed = JSON.stringify(boxEdit) !== JSON.stringify(info.state); apply.classList.toggle('primary', changed); reset.disabled = !changed;
  };
  for (const [k, label, mn, mx, st] of boxEdit.model === 'termobase' ? TERMOBASE_FIELDS : BOX_FIELDS) {
    if (boxEdit[k] === undefined || (k === 'finger' && boxEdit.jointMode && boxEdit.jointMode !== 'finger')) continue;
    const inp = numIn(Number(boxEdit[k]), mn, mx, st); inp.oninput = () => { if (inp.value !== '' && Number.isFinite(Number(inp.value))) { boxEdit[k] = Number(inp.value); recompute(); } };
    grid.append(labeled(`${label}${['width', 'depth', 'height', 'thickness', 'finger', 'kerf', 'clearance', 'slotFit'].includes(k) || k.startsWith('tb') ? ' (mm)' : ''}`, inp));
  }
  const row = el('div', 'row gap box-actions'), apply = el('button', 'btn', 'Aplicar a la caja'), reset = el('button', 'btn', 'Deshacer cambios');
  apply.type = reset.type = 'button';
  apply.onclick = () => regenerateBox(boxSel, {...boxEdit});
  reset.onclick = () => { boxEdit = null; paintBoxPanel(); };
  row.append(reset, apply);
  body.append(grid, info2, row, el('p', 'note', 'Se vuelve a generar con el mismo generador de Box y reemplaza las piezas de esta caja en sus hojas. Ctrl+Z regresa.'));
  recompute();
}
async function regenerateBox(group, state) {
  const parts = S.parts.filter((p) => p.box?.group === group); if (!parts.length) return;
  const info = parts[0].box.info;
  try {
    const [G, L, O] = await Promise.all([import('./boxgen/geometry.js'), import('./boxgen/layout-plus.js'), import('./boxgen/cut-optimizer.js')]);
    const s = {...G.defaults, ...state}, errs = G.validate(s);
    if (errs.length) throw Error(errs[0]);
    const panels = G.generate(s), kerfOn = info.kerf !== false, packed = L.arrange(panels, kerfOn ? s : {...s, kerf: 0});
    if (packed.unplaced?.length) throw Error(`${packed.unplaced.length} pieza(s) no caben en el área de corte de Box (${s.sheetW} × ${s.sheetH} mm).`);
    const optimize = !!info.optimize || s.layoutMode === 'shared', base = (s.name || 'caja').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40) || 'caja';
    const files = [];
    for (let i = 0; i < packed.count; i++) {
      const items = packed.panels.filter((p) => p.sheet === i); if (!items.length) continue;
      const text = optimize ? G.svgPathsExport(O.optimizeSheet(items, info.tol || undefined).paths, s, items) : G.svgExport(items, {...s, kerf: kerfOn ? s.kerf : 0});
      files.push({kind: 'svg', name: `${base}-${s.thickness}mm-hoja-${i + 1}.svg`, text});
    }
    commit();
    const ids = new Set(parts.map((p) => p.id));
    S.instances = S.instances.filter((i) => !ids.has(i.part)); S.parts = S.parts.filter((p) => !ids.has(p.id)); for (const id of ids) partById.delete(id);
    S.selection = new Set();
    await importFiles(files, {fromBox: true, boxInfo: {...info, state: s}, noCommit: true});
    boxSel = [...boxGroups().keys()].at(-1); boxEdit = null; paintBoxPanel();
    toast(`Caja actualizada: ${files.length} hoja${files.length === 1 ? '' : 's'}.`, 'ok');
  } catch (e) { toast(`No se pudo generar la caja: ${e.message}`, 'warn', 8000); }
}

/** Vista del material: «auto» sigue el material de la biblioteca; también se puede elegir a mano. */
function currentLook() {
  const v = S.settings.look || 'auto';
  if (v !== 'auto') return LOOKS[v] ? v : 'plano';
  let m = null; try { m = currentMaterial(); } catch {}
  return lookForMaterial(m);
}

/** Sin máquina conectada, «Mover cabezal» y «Colocar diseño» se pliegan (no sirven); al conectar se abren. */
let foldedFor = null;
function foldMachineSections() {
  let c = false; try { c = !!machine?.machine?.connected; } catch { return; }
  if (c === foldedFor) return;
  foldedFor = c; for (const id of ['secMove', 'secPlace']) { const d = document.getElementById(id); if (d) d.open = c; }
}

/* ------------------------------------------------------------ continuar un trabajo interrumpido */
// Se guarda el trabajo al enviarlo y su avance cada pocos segundos. Si se corta la luz, se cancela, falla el USB
// o se cierra la app, queda «Trabajo sin terminar» con «Continuar…». Nunca se envía solo.
let resumeRec = null, resumeSaved = 0, resumeFrac = -1;
async function resumeRecord({job, origin, wireOrigin, simulation, meta}) {
  if (!lz.resume) return;
  try {
    resumeRec = {name: meta?.name || job.meta?.name || 'Trabajo', origin, wireOrigin, simulation, started: Date.now(), estimated: job.summarySeconds || 0, sheet: meta?.sheet ?? job.meta?.sheet ?? null, bed: machine.machine?.bed || S.settings.bed};
    await lz.resume.save(packJob(job, {info: resumeRec}));
    resumeFrac = 0; await lz.resume.state({status: 'running', frac: 0, at: Date.now()});
  } catch (e) { logErr('continuar', e); }
  paintResume();
}
function resumeTick(L) {
  if (!resumeRec || !lz.resume || Date.now() - resumeSaved < 4000 || Math.abs(L.frac - resumeFrac) < 0.001) return;
  resumeSaved = Date.now(); resumeFrac = L.frac;
  lz.resume.state({status: 'running', frac: L.frac, at: Date.now()}).catch(() => {});
}
async function resumeFinished(result) {
  if (!lz.resume) return;
  if (result === 'cancelled') { const f = resumeFrac >= 0 ? resumeFrac : 0; await lz.resume.state({status: 'interrupted', frac: f, at: Date.now(), reason: 'cancelado'}).catch(() => {}); }
  else { await lz.resume.clear().catch(() => {}); resumeRec = null; }
  resumeFrac = -1; paintResume();
}
let resumeInfo = null;
async function paintResume() {
  const box = $('resumeBox');
  if (!lz.resume) { box.hidden = true; return; }
  const r = await lz.resume.load().catch(() => null);
  resumeInfo = r;
  if (!r || machine.busy) { box.hidden = true; return; }
  let info = null; try { info = JSON.parse(r.job).info; } catch {}
  if (!info) { box.hidden = true; return; }
  const pct = Math.round((r.state?.frac || 0) * 100), when = new Date(info.started).toLocaleString('es-MX', {dateStyle: 'short', timeStyle: 'short'});
  $('resumeText').textContent = `${info.name}${info.simulation ? ' (simulación)' : ''} · ${when} · iba cerca del ${pct}%${r.state?.reason ? ' · ' + r.state.reason : ''}.`;
  box.hidden = false;
}
$('btnResumeDrop').onclick = async () => {
  if (await modal('Descartar trabajo sin terminar', [el('p', '', 'Ya no se podrá continuar ese trabajo desde donde se quedó.')], [{label: 'No', value: 'no'}, {label: 'Descartar', value: 'yes', kind: 'danger'}]) !== 'yes') return;
  await lz.resume.clear(); resumeRec = null; paintResume();
};
$('btnResumeJob').onclick = async () => {
  const r = resumeInfo || await lz.resume.load();
  if (!r) return;
  let rec; try { rec = unpackJob(r.job); } catch { toast('No se pudo leer el trabajo guardado.', 'err'); return; }
  const info = rec.info, job = rec.job;
  if (!['home'].includes(info.wireOrigin || info.origin)) {
    await modal('No se puede continuar este trabajo', [el('p', '', 'Este trabajo se envió desde «Posición actual» (o con el riel desbloqueado): la app no sabe exactamente dónde empezó, así que continuar podría quemar fuera de lugar.'), el('p', 'note', 'Solo se pueden continuar trabajos enviados desde Home.')], [{label: 'Entendido', value: 'ok', kind: 'primary'}]);
    return;
  }
  const tl = timelineOf(job), t0 = Math.max(0, Math.min(tl.total, (r.state?.frac || 0) * tl.total));
  // Un poco antes del punto estimado: es mejor ajustar hacia adelante viendo el material.
  const start = Math.max(0, t0 - 20 / tl.k);
  openPreview({job, analysis: null, bed: info.bed || S.settings.bed, pick: {
    t: start, k: tl.k, title: `Continuar: ${info.name}`,
    note: 'Mueve la barra hasta donde de verdad llegó el láser en tu material (lo que se ve dibujado ya está hecho). Lo que está antes de la barra no se repite: el grabado sigue desde esa línea y el corte desde la pieza que iba haciendo. No muevas el material.',
    describe: (t, cur) => { const c = tl.segs.find((sg) => sg.kind !== 'travel' && sg.t1 > t); return c ? `Sigue desde: ${c.name}${c.pass ? ` · pasada ${c.pass + 1}` : ''}${c.raster ? ` · línea ${Math.floor(Math.max(0, (t - c.t0) / (c.t1 - c.t0)) * job.operations[c.op].raster.height) + 1}` : ` · trayectoria ${(c.pi ?? 0) + 1} de ${job.operations[c.op].paths.length}`}` : 'Ya estaba todo hecho.'; },
    onPick: async (t) => {
      const rest = await remainderJob(job, t);
      if (!rest) { toast('A partir de ahí ya no queda nada por hacer.', 'info'); return false; }
      if (!machine.machine?.connected) { toast('Conecta la K40 primero (Conectar hace Home). Luego vuelve a «Continuar…».', 'warn', 8000); return false; }
      rest.meta = {name: `${info.name} (continuación)`, sheet: info.sheet ?? undefined};
      if (!rest.summary) rest.summary = {pieces: 0, ops: [], bounds: {width: 0, height: 0}};
      rest.summary = {...rest.summary, ops: rest.summary.ops?.length ? rest.summary.ops : rest.operations.map((o) => ({name: o.name, type: o.type, speed: o.speed, passes: o.passes, power: o.power ?? 100}))};
      // Mismo origen que el original: desde Home, con las mismas coordenadas de la cama.
      $('origin').value = 'home'; machine.paint();
      setTimeout(() => machine.run('cut', {job: rest, meta: rest.meta}), 50);
      return true;
    },
  }});
};
/** Novedades: después de actualizar se muestran una vez (lo nuevo desde la última versión que abriste). */
async function showWhatsNew(force = false) {
  const v = lz.app?.version ? await lz.app.version() : null; if (!v) return;
  const seen = S.settings.seenVersion || '1.16.0', num = (x) => x.split('.').map(Number).reduce((a, b) => a * 1000 + b, 0);
  if (!force && seen === v) return;
  // No encima de otro aviso (p. ej. «abrir el último trabajo»): espera a que se cierre.
  for (let i = 0; i < 120 && $('modal').open; i++) await new Promise((r) => setTimeout(r, 500));
  const items = CHANGELOG.filter(([ver]) => force || num(ver + '.999') > num(seen)).slice(0, force ? 10 : 6);
  S.settings.seenVersion = v; saveSettings();
  if (!items.length) return;
  const list = el('div', 'news');
  for (const [ver, title, lines] of items) { const c = el('div', 'news-item'); c.append(el('b', '', title), el('small', '', 'v' + ver)); const ul = el('ul'); for (const l of lines) ul.append(el('li', '', l)); c.append(ul); list.append(c); }
  await modal(`LZ Nest ${v}: novedades`, [list, el('p', 'note', 'Puedes volver a verlas en Ayuda › Novedades.')], [{label: 'Listo', value: 'ok', kind: 'primary'}]);
}
setTimeout(() => showWhatsNew().catch(() => {}), 3500);

// Al abrir la app: si quedó un trabajo a medias (corte de luz, app cerrada), se avisa. No se envía nada.
setTimeout(() => paintResume(), 2500);

/** Sonido corto al terminar (tres notas suaves). */
function chime() {
  try {
    const ac = new AudioContext(), t = ac.currentTime;
    [[784, 0], [988, 0.14], [1319, 0.28]].forEach(([f, d]) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.14, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.5); o.connect(g); g.connect(ac.destination); o.start(t + d); o.stop(t + d + 0.55); });
    setTimeout(() => ac.close(), 1200);
  } catch {}
}

/* ------------------------------------------------------------ avance en vivo sobre la mesa */
let liveCache = {job: null, tl: null}, liveOverride = null, prevBusy = false; // liveOverride: solo para pruebas
function liveView() {
  const L = liveOverride || machine?.live; if (!L) return null;
  if (liveCache.job !== L.job) liveCache = {job: L.job, tl: buildTimeline(L.job, L.job.analysis)};
  const {segs, total} = liveCache.tl;
  return {segs, t: L.frac * total, scaleY: rotaryOn() ? S.settings.rotary.scale || 1 : 1, offY: S.settings.sheet.y};
}
setInterval(() => {
  const L = liveOverride || machine?.live, box = $('liveJob');
  if (!L && prevBusy !== machine.busy) { prevBusy = machine.busy; paintResume(); }
  if (!L) { if (!box.hidden) { box.hidden = true; view.redraw(); } return; }
  const lv = liveView(), cur = lv?.segs.find((sg) => sg.kind !== 'travel' && sg.t1 > lv.t);
  box.hidden = false; box.querySelector('span').textContent = `${Math.round(L.frac * 100)}%${cur ? ' · ' + cur.name : ''} · ${L.paused ? 'en pausa' : L.text}`;
  resumeTick(L);
  if (!prevBusy) { prevBusy = true; paintResume(); }
  box.classList.toggle('paused', L.paused);
  view.redraw();
}, 700);
let shopWas = null;
function applyShop() { document.body.classList.toggle('shop', !!S.settings.shopMode); if (S.settings.shopMode) { rightTab('blkLaser'); if (shopWas === null) { shopWas = !document.body.classList.contains('left-off'); leftPanel(false); } } else if (shopWas !== null) { leftPanel(shopWas); shopWas = null; } $('btnShop').classList.toggle('on', !!S.settings.shopMode); setTimeout(() => view.fit(), 60); }

/* ------------------------------------------------------------ control desde el celular (red de la casa) */
const newKey = () => { const a = new Uint8Array(18); crypto.getRandomValues(a); return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
let remoteInfo = {on: false, urls: []}, remoteTimer = 0;
async function applyRemote() {
  if (!lz.remote) return remoteInfo;
  const r = S.settings.remote ||= {on: false, key: '', allowRun: false};
  if (!r.key) { r.key = newKey(); saveSettings(); }
  remoteInfo = await lz.remote.config({on: !!r.on, key: r.key, allowRun: !!r.allowRun}).catch((e) => ({on: false, error: e.message}));
  clearInterval(remoteTimer);
  if (remoteInfo.on) { remoteTimer = setInterval(() => { try { lz.remote.push(remoteState()); } catch (e) { logErr('remote', e); } }, 700); lz.remote.push(remoteState()); }
  $('btnRemote').classList.toggle('on', !!remoteInfo.on);
  return remoteInfo;
}
const canPress = (id) => { const b = $(id); return !!b && !b.disabled && !b.hidden; };
/** Lo que ve el celular: estado de la máquina, avance, capas y el aviso que haya en la PC. */
function remoteState() {
  const L = machine.live, d = $('modal');
  return {
    t: Date.now(), brand: S.settings.brand === 'cobre' ? 'cobre' : 'lz', accent: accentHex(accentNow()), project: S.projectPath ? S.projectPath.split(/[\\/]/).pop() : 'Proyecto sin guardar',
    pill: $('machinePill').textContent.trim(), conn: $('connTitle').textContent, connDetail: $('connDetail').textContent, msg: $('machineMsg').textContent,
    head: machine.head(), board: S.settings.board, origin: $('origin').value,
    live: L ? {frac: L.frac, text: L.text, paused: L.paused} : null,
    can: {...Object.fromEntries(['btnConnect', 'btnStartConnector', 'btnHome', 'btnFrame', 'btnRun', 'btnPause', 'btnResume', 'btnContinue', 'btnCancel', 'jogUp', 'placeHere', 'btnUnlock', 'btnQueue'].map((id) => [id, canPress(id)])), placePad: !$('placePad').querySelector('button').disabled},
    link: {on: linkOn, note: $('linkNote').hidden ? '' : $('linkNote').textContent},
    place: {origin: $('origin').value, ref: S.settings.refPoint || '0,0', start: place?.origin || null, note: $('placeNote').textContent},
    sheet: {n: S.sheet + 1, of: Math.max(1, new Set(S.instances.filter((i) => i.sheet >= 0).map((i) => i.sheet)).size), pieces: sheetInstances().length},
    estimate: $('estimate').innerText.split('\n').map((x) => x.trim()).filter(Boolean).join(' · '),
    ops: S.plan.operations.map((o) => ({id: o.id, name: o.name, on: !!o.enabled, speed: o.speed, passes: o.passes, power: o.power, count: roleCounts[OP_ROLE[o.id]] || 0})),
    materials: (S.settings.materials || []).map((m) => ({id: m.id, name: m.name, cat: m.category || ''})), material: S.settings.material || '',
    modal: d.open ? {title: $('modalTitle').textContent, text: $('modalBody').innerText.slice(0, 600), buttons: [...$('modalActions').children].map((b) => ({label: b.textContent, value: b.value, kind: b.classList.contains('primary') ? 'primary' : b.classList.contains('danger') ? 'danger' : ''}))} : null,
    camera: cam.ready(), camOn: !!cam.on,
    runWhy: remoteRunWhy(),
    job: machine.job, uncertain: machine.uncertain,
    sheets: [...new Set(S.instances.filter((i) => i.sheet >= 0).map((i) => i.sheet))].sort((a, b) => a - b).map((k) => ({k, n: S.instances.filter((i) => i.sheet === k).length})), cur: S.sheet,
    tray: S.instances.filter((i) => i.sheet < 0).length, nesting: !!S.nesting,
    parts: S.parts.map((p) => ({id: p.id, name: p.name, copies: S.instances.filter((i) => i.part === p.id).length, w: Math.round(p.geom.width * 10) / 10, h: Math.round(p.geom.height * 10) / 10})),
    opts: {kerf: Number(S.settings.kerf) || 0, tabs: !!S.settings.tabs?.enabled, tabsCount: S.settings.tabs?.count ?? 2, tabsWidth: S.settings.tabs?.width ?? 0.6, engraveParts: S.settings.engraveParts !== false, smartOrder: S.settings.smartOrder !== false},
    rotary: {on: !!S.settings.rotary?.enabled, diameter: S.settings.rotary?.diameter || 0, scale: S.settings.rotary?.scale || 1, type: S.settings.rotary?.type || 'rollers'},
    pendingOrders: orders.filter((o) => !/terminad|entregad/i.test(o.state || '')).length,
  };
}
/** Por qué no se puede iniciar ahora (para explicarlo en el celular). */
function remoteRunWhy() {
  if (!S.settings.remote?.allowRun) return 'off';
  if (machine.uncertain) return 'El estado del último trabajo quedó incierto: revisa la máquina y pulsa Recuperar en la PC.';
  if (machine.busy) return 'La máquina está trabajando.';
  if (!canPress('btnRun')) return !machine.idle ? 'Conecta la máquina primero.' : !sheetInstances().length ? 'La hoja actual está vacía.' : 'La máquina no está lista (revisa el bloque Láser en la PC).';
  if ($('modal').open) return 'Hay un aviso abierto en la PC (respóndelo arriba).';
  return '';
}
/** Resumen del trabajo para el celular: lo mismo que la confirmación de la PC, en datos. */
function remoteReview(rv) {
  const j = rv.job, s = j.summary || {}, b = s.bounds || {x: 0, y: 0, width: 0, height: 0}, m3 = S.settings.board === 'M3';
  // Miniatura: trayectorias del trabajo (vector) y áreas de grabado, en coordenadas de la cama.
  const pad = 2, vb = [b.x - pad, b.y - pad, b.width + 2 * pad, b.height + 2 * pad].map((v) => Math.round(v * 100) / 100);
  const COLORS = {Corte: '#ef4444', Marcado: '#2563eb', Grabado: '#111'};
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.join(' ')}"><rect x="${vb[0]}" y="${vb[1]}" width="${vb[2]}" height="${vb[3]}" fill="#fff"/>`, n = 0;
  for (const op of j.operations || []) {
    const color = COLORS[Object.keys(COLORS).find((k) => (op.name || '').includes(k))] || '#555';
    if (op.type === 'raster' && op.raster) { const r = op.raster, sz = r.sizeMm || [r.width * (r.step || 1) * 0.0254, r.height * (r.step || 1) * 0.0254]; svg += `<rect x="${r.x}" y="${r.y}" width="${sz[0]}" height="${sz[1]}" fill="#111" opacity=".55"/>`; continue; }
    for (const pth of op.paths || []) { if (n++ > 4000) break; svg += `<polyline fill="none" stroke="${color}" stroke-width="${Math.max(0.3, b.width / 300)}" points="${(pth.points || []).map(([x, y]) => `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`).join(' ')}"/>`; }
  }
  svg += '</svg>';
  const org = $('origin').value;
  return {
    key: rv.key, sheet: S.sheet + 1, sheets: Math.max(1, new Set(S.instances.filter((i) => i.sheet >= 0).map((i) => i.sheet)).size), pieces: s.pieces || 0,
    size: [Math.round(b.width * 10) / 10, Math.round(b.height * 10) / 10], at: [Math.round(b.x * 10) / 10, Math.round(b.y * 10) / 10], thumb: svg,
    material: currentMaterial()?.name || 'Sin material',
    origin: org === 'current' ? 'Posición actual del cabezal' : org === 'registro' ? 'Corte a registro' : 'Desde Home',
    move: rv.sp ? `Antes de cortar, el cabezal va a X ${fmt(rv.sp[0])} · Y ${fmt(rv.sp[1])} mm (inicio guardado).` : rv.anchorGo ? `Antes de cortar, el cabezal va a X ${fmt(rv.anchorGo[0])} · Y ${fmt(rv.anchorGo[1])} mm (esquina del diseño).` : 'El cabezal no se mueve antes de empezar.',
    power: m3 ? `M3: potencia por USB (% del máximo ${S.settings.maxPower || 100}%)` : 'M2: potencia en la perilla del panel',
    ops: (s.ops || []).map((o) => ({name: o.name, speed: o.speed, passes: o.passes, power: m3 ? o.power : null})),
    seconds: Math.round(j.summarySeconds || 0), time: fmtTime(j.summarySeconds || 0),
    rotary: S.settings.rotary?.enabled ? `${S.settings.rotary.type === 'chuck' ? 'Mandril' : 'Rodillos'} · Ø ${fmt(S.settings.rotary.diameter || 0)} mm · Y × ${S.settings.rotary.scale}` : '',
    pauses: S.settings.board === 'M2' ? (s.pauses || 0) : 0,
    warnings: jobWarnings(),
    step: opById(FIXED.raster)?.enabled && roleCounts?.[OP_ROLE[FIXED.raster]] ? describeStep(stepInfo().e) : '',
    simulation: !!machine.machine?.simulation,
  };
}
const REMOTE_PRESS = new Set(['btnConnect', 'btnStartConnector', 'btnHome', 'btnFrame', 'btnPause', 'btnResume', 'btnContinue', 'btnCancel', 'placeHere', 'btnUnlock']);
async function runRemote(cmd) {
  const ok = (extra = {}) => ({ok: true, ...extra}), no = (error) => ({ok: false, error});
  switch (cmd.action) {
    case 'press': if (!REMOTE_PRESS.has(cmd.id)) return no('Botón no permitido.'); if (!canPress(cmd.id)) return no('Ese botón no está disponible ahora.'); $(cmd.id).click(); return ok();
    case 'review': {
      // Resumen para confirmar en el celular. No mueve nada ni envía nada.
      if (!cmd.allowRun) return no('Iniciar desde el celular está apagado en la PC.');
      const why = remoteRunWhy(); if (why) return no(why === 'off' ? 'Iniciar desde el celular está apagado en la PC.' : why);
      const rv = await machine.review('cut');
      return ok({review: remoteReview(rv)});
    }
    case 'run': {
      if (!cmd.allowRun) return no('Iniciar desde el celular está apagado en la PC.');
      if (!cmd.present) return no('Confirma que hay alguien junto a la máquina.');
      if (typeof cmd.key !== 'string' || !cmd.key) return no('Revisa el trabajo en el celular antes de iniciar.');
      if ($('modal').open) return no('Hay un aviso abierto en la PC.');
      // La confirmación del celular vale solo para el trabajo exacto que revisó (misma llave) y una sola vez por solicitud.
      const r = await machine.run('cut', {expectKey: cmd.key, requestId: typeof cmd.requestId === 'string' ? cmd.requestId.slice(0, 80) : null, source: 'phone', meta: {name: `Hoja ${S.sheet + 1}`, sheet: S.sheet}});
      if (r.ok) toast('Trabajo iniciado desde el celular.', 'warn', 8000);
      return r.ok ? ok({jobId: r.jobId, phase: r.phase}) : {ok: false, error: r.error, jobId: r.jobId || null, phase: r.phase};
    }
    case 'jog': {
      const id = {up: 'jogUp', down: 'jogDown', left: 'jogLeft', right: 'jogRight'}[cmd.dir]; if (!id) return no('Dirección inválida.');
      if (!canPress(id)) return no('Para mover el cabezal conecta la máquina y haz Home.');
      if ([...$('jogStep').options].some((o) => o.value === String(cmd.step))) $('jogStep').value = String(cmd.step);
      $(id).click(); return ok();
    }
    case 'op': {
      const card = document.querySelector(`.op3[data-op="${CSS.escape(String(cmd.id))}"]`); if (!card) return no('Capa desconocida.');
      if (machine.busy) return no('No se cambian capas mientras la máquina trabaja.');
      if (cmd.field === 'on') { const c = card.querySelector('.js-on'); c.checked = !!cmd.value; c.dispatchEvent(new Event('change', {bubbles: true})); return ok(); }
      const inp = card.querySelector({speed: '.js-speed', passes: '.js-passes', power: '.js-power'}[cmd.field] || 'x'); if (!inp) return no('Campo inválido.');
      const v = Number(cmd.value); if (!Number.isFinite(v)) return no('Número inválido.');
      inp.value = String(Math.min(Number(inp.max) || 1e9, Math.max(Number(inp.min) || 0, v))); inp.dispatchEvent(new Event('change', {bubbles: true})); inp.dispatchEvent(new Event('input', {bubbles: true}));
      return ok();
    }
    case 'place': {
      const b = [...$('placePad').querySelectorAll('button')].find((x) => x.dataset.f === String(cmd.f)); if (!b) return no('Punto inválido.');
      if (b.disabled) return no('Conecta la máquina y haz Home para ubicar el diseño.');
      b.click(); return ok();
    }
    case 'queue': if (!cmd.allowRun) return no('Iniciar desde el celular está apagado en la PC.'); if (!canPress('btnQueue')) return no('Hace falta más de una hoja y la máquina lista.'); $('btnQueue').click(); return ok({note: 'Confirma en el aviso de arriba.'});
    case 'sheet': { if (machine.busy) return no('Espera a que termine el trabajo.'); const k = Number(cmd.k); if (!S.instances.some((i) => i.sheet === k)) return no('Esa hoja no existe.'); S.sheet = k; refreshAll(); view.fit(); return ok(); }
    case 'nest': if (S.nesting) return no('Ya se está acomodando.'); if (!S.parts.length) return no('No hay diseños.'); if (machine.busy) return no('Espera a que termine el trabajo.'); startNesting(); return ok();
    case 'copies': { const p = partById.get(String(cmd.id)); if (!p) return no('Diseño no encontrado.'); if (S.nesting || machine.busy) return no('Espera a que termine.'); setCopies(p.id, Math.max(0, Math.min(500, Math.round(Number(cmd.n) || 0)))); return ok(); }
    case 'parts': return ok({parts: S.parts.map((p) => { let svg = ''; try { const t = thumb(p.geom); t.setAttribute("xmlns", "http://www.w3.org/2000/svg"); svg = new XMLSerializer().serializeToString(t); } catch {} return {id: p.id, svg}; })});
    case 'option': {
      if (machine.busy) return no('No se cambia mientras la máquina trabaja.');
      const v = cmd.value, set = (id, val, ev = 'change') => { const e = $(id); if (e.type === 'checkbox') e.checked = !!val; else e.value = String(val); e.dispatchEvent(new Event(ev, {bubbles: true})); };
      const map = {kerf: 'kerf', tabs: 'tabsOn', tabsCount: 'tabsCount', tabsWidth: 'tabsWidth', engraveParts: 'engraveParts', smartOrder: 'smartOrder', rotary: 'rotaryOn', diameter: 'rotaryDiameter'};
      if (!map[cmd.key]) return no('Opción desconocida.');
      if (cmd.key === 'engraveParts' && rotaryOn() && v) return no(ROTARY_LOCK_MSG);
      if (['kerf', 'tabsCount', 'tabsWidth', 'diameter'].includes(cmd.key) && !Number.isFinite(Number(v))) return no('Número inválido.');
      set(map[cmd.key], v); if (cmd.key === 'rotary') scheduleAnalysis(); return ok();
    }
    case 'camera': await cameraToggle(!!cmd.value).catch((e) => { throw e; }); return ok();
    case 'library': return ok({materials: (S.settings.materials || []).map((m) => ({id: m.id, name: m.name, cat: m.category || 'Otros', thickness: m.thickness || 0, kerf: m.kerf || 0, notes: m.notes || '', factory: !!m.factory, ops: m.ops}))});
    case 'saveMaterial': { const m = (S.settings.materials || []).find((x) => x.id === S.settings.material); if (!m) return no('Elige primero un material.'); $('matSave').click(); return ok(); }
    case 'orders': return ok({orders: orders.slice().sort((a, b) => b.number - a.number).slice(0, 60).map((o) => ({number: o.number, client: o.client, what: o.what, qty: o.qty, price: o.price, paid: o.paid, due: o.due, state: o.state})), states: STATES});
    case 'orderState': { const o = orders.find((x) => x.number === Number(cmd.number)); if (!o) return no('Pedido no encontrado.'); if (!STATES.includes(cmd.state)) return no('Estado inválido.'); o.state = cmd.state; await saveOrders(); paintOrders(); return ok(); }
    case 'orderPaid': { const o = orders.find((x) => x.number === Number(cmd.number)); if (!o) return no('Pedido no encontrado.'); const v = Number(cmd.paid); if (!Number.isFinite(v) || v < 0) return no('Cantidad inválida.'); o.paid = Math.round(v * 100) / 100; await saveOrders(); paintOrders(); return ok(); }
    case 'link': $('linkHead').checked = !!cmd.value; $('linkHead').dispatchEvent(new Event('change')); return ok();
    case 'refPoint': if (!Object.hasOwn(REF_NAMES, String(cmd.value))) return no('Punto inválido.'); $('refPoint').value = String(cmd.value); $('refPoint').dispatchEvent(new Event('change')); return ok();
    case 'origin': if (!['home', 'current'].includes(cmd.value)) return no('Origen inválido.'); if (machine.busy) return no('Espera a que termine el trabajo.'); $('origin').value = cmd.value; $('origin').dispatchEvent(new Event('change', {bubbles: true})); return ok();
    case 'material': if (machine.busy) return no('Espera a que termine el trabajo.'); if (!(S.settings.materials || []).some((m) => m.id === cmd.id)) return no('Material desconocido.'); applyMaterial(cmd.id); return ok();
    case 'modal': {
      if (!$('modal').open) return no('Ya no hay aviso en la PC.');
      const b = [...$('modalActions').children].find((x) => x.value === String(cmd.value)); if (!b) return no('Opción inválida.');
      if (b.classList.contains('primary') && !cmd.allowRun) return no('Confirmar desde el celular está apagado en la PC.');
      b.click(); return ok();
    }
    case 'upload': {
      const f = cmd.file; if (!f?.name) return no('Archivo inválido.');
      if (S.nesting) return no('Espera a que termine el acomodo.');
      if (document.body.dataset.view !== 'nest') document.querySelector('.rail-btn[data-view="nest"]')?.click();
      await importFiles([f]); toast(`Llegó «${f.name}» desde el celular.`, 'ok', 6000); return ok();
    }
    case 'snapshot': {
      try {
        let src = $('view');
        if (cmd.which === 'camera') { if (!cam.ready()) return no('La cámara está apagada.'); const c = document.createElement('canvas'); c.width = cam.video.videoWidth; c.height = cam.video.videoHeight; c.getContext('2d').drawImage(cam.video, 0, 0); src = c; }
        const k = Math.min(1, 900 / Math.max(src.width, src.height)), c2 = document.createElement('canvas'); c2.width = Math.round(src.width * k); c2.height = Math.round(src.height * k);
        c2.getContext('2d').drawImage(src, 0, 0, c2.width, c2.height);
        return ok({data: c2.toDataURL('image/jpeg', 0.72)});
      } catch (e) { return no(e.message); }
    }
    default: return no('Orden desconocida.');
  }
}
async function remoteDialog() {
  if (!lz.remote) { toast('Solo en la app de escritorio.', 'info'); return; }
  S.settings.remote ||= {on: false, key: '', allowRun: false};
  const r = S.settings.remote;
  const body = el('div', 'remote-dlg');
  const paint = async () => {
    const info = await applyRemote();
    const sw = el('label', 'check big'); const on = el('input'); on.type = 'checkbox'; on.checked = !!r.on; sw.append(on, document.createTextNode(' Permitir el control desde el celular en esta red'));
    on.onchange = () => { r.on = on.checked; saveSettings(); paint(); };
    const parts = [sw];
    if (info.on && !info.urls?.length) parts.push(el('p', 'note', 'No se encontró la dirección de esta PC en la red. Revisa que esté conectada al Wi-Fi o por cable.'));
    if (info.on) {
      if (info.urls?.length) {
      const url = `${info.urls[0]}#k=${r.key}`;
      const {default: qrcode} = await import('./vendor/qrcode.mjs');
      const q = qrcode(0, 'M'); q.addData(url); q.make();
      const qr = el('div', 'remote-qr'); qr.innerHTML = q.createSvgTag({cellSize: 5, margin: 3, scalable: true});
      const side = el('div', 'stack');
      side.append(el('b', '', 'Escanea con la cámara del iPhone'), el('p', 'note', 'Abre la página en Safari y, si quieres, usa Compartir › «Agregar a pantalla de inicio» para tenerla como app. El celular debe estar en el mismo Wi-Fi que esta PC.'),
        el('code', 'remote-url', info.urls[0]), el('p', 'note', info.urls.length > 1 ? `Otras direcciones de esta PC: ${info.urls.slice(1).join(' · ')}` : ''));
      if (info.last) side.append(el('p', 'note', `Último acceso: ${new Date(info.last).toLocaleTimeString('es-MX', {hour: '2-digit', minute: '2-digit'})} desde ${info.lastIp}`));
      const row = el('div', 'remote-row'); row.append(qr, side); parts.push(row);
      }
      const ar = el('label', 'check'); const ai = el('input'); ai.type = 'checkbox'; ai.checked = !!r.allowRun; ar.append(ai, document.createTextNode(' Permitir iniciar cortes y confirmar avisos desde el celular'));
      ai.onchange = () => { r.allowRun = ai.checked; saveSettings(); applyRemote(); };
      parts.push(ar, el('p', 'note', 'Pausar, reanudar y cancelar siempre se pueden. Iniciar solo si alguien está junto a la máquina: una K40 cortando puede prender el material.'));
      const nk = el('button', 'btn', 'Cambiar código'); nk.type = 'button'; nk.title = 'Los celulares que ya estaban conectados dejan de tener acceso';
      nk.onclick = () => { r.key = newKey(); saveSettings(); paint(); toast('Código nuevo: vuelve a escanear el QR en tus celulares.', 'info'); };
      parts.push(nk, el('p', 'note', 'La primera vez Windows pregunta si LZ Nest puede usar la red: elige «Redes privadas».'));
    } else if (info.error) parts.push(el('p', 'note err', info.error));
    else parts.push(el('p', 'note', 'Cuando lo actives aparece un código QR. Desde el celular podrás ver el avance, pausar o cancelar, hacer el marco, mover el cabezal, cambiar capas y mandar fotos o diseños a esta PC.'));
    body.replaceChildren(...parts);
  };
  await paint();
  $('modal').classList.add('wide');
  await modal('Control desde el celular', [body], [{label: 'Cerrar', value: 'no', kind: 'primary'}]);
  $('modal').classList.remove('wide');
}

/* ------------------------------------------------------------ barra de menús (como LightBurn) */
const press = (id) => () => { const b = $(id); if (b && !b.disabled && !b.hidden) b.click(); };
/** Proyecto en blanco. Se puede deshacer (Ctrl+Z) y no toca materiales ni ajustes. */
function newProject() {
  if (S.nesting) return;
  if (S.parts.length) commit();
  S.parts = []; S.instances = []; S.plan = {operations: [], assignment: {}}; S.sheet = 0; S.sheetCount = 1;
  S.selection.clear(); reindex(); S.projectPath = null; markDirty(); S.dirty = false; paintTitle(); refreshAll();
  status('Proyecto en blanco. Ctrl+Z regresa el anterior.');
}
function menus() {
  const sel = () => S.selection.size > 0, one = () => S.selection.size === 1, imgs = () => imageParts().length > 0;
  const M = (label, run, o = {}) => ({label, run, ...o});
  return [
    ['Archivo', [M('Nuevo proyecto en blanco', newProject, {key: 'Ctrl+N'}), M('Abrir proyecto…', openProject, {key: 'Ctrl+O'}), M('Guardar', () => saveProject(), {key: 'Ctrl+S'}), M('Guardar como…', () => saveProject(true), {key: 'Ctrl+Shift+S'}), '-',
      M('Importar diseños…', pickFiles, {key: 'Ctrl+I'}), M('Recargar diseños', reloadDesigns, {key: 'Ctrl+R'}), M('Exportar hoja como SVG…', exportSheetSVG), '-',
      M('Respaldar ajustes…', backupSettings), M('Restaurar respaldo…', restoreSettings), '-', M('Pedidos y cotizaciones', () => document.querySelector('.rail-btn[data-view="orders"]')?.click())]],
    ['Editar', [M('Deshacer', doUndo, {key: 'Ctrl+Z'}), M('Rehacer', doRedo, {key: 'Ctrl+Y'}), '-',
      M('Copiar', () => copySelection(), {key: 'Ctrl+C', off: () => !sel()}), M('Cortar', () => copySelection(true), {key: 'Ctrl+X', off: () => !sel()}), M('Pegar', () => pasteClip(), {key: 'Ctrl+V', off: () => !clip}),
      M('Duplicar', duplicateSelection, {key: 'Ctrl+D', off: () => !sel()}), M('Eliminar de la hoja', deleteSelection, {key: 'Supr', off: () => !sel()}), '-',
      M('Seleccionar todo', () => { S.selection = new Set(sheetInstances().map((i) => i.id)); paintSelection(); }, {key: 'Ctrl+A'})]],
    ['Organizar', [M('Girar 90° a la derecha', () => rotateSelection(90), {key: 'R', off: () => !sel()}), M('Espejo horizontal', () => mirrorSelection(true), {off: () => !sel()}), M('Espejo vertical', () => mirrorSelection(false), {off: () => !sel()}), '-',
      M('Agrupar', groupSelection, {key: 'Ctrl+G', off: () => S.selection.size < 2}), M('Desagrupar', ungroupSelection, {key: 'Ctrl+Shift+G', off: () => !sel()}), '-',
      M('Centrar en la hoja', centerOnSheet, {off: () => !sel()}), M('Alinear a la izquierda', () => alignSelection('left'), {off: () => !sel()}), M('Alinear a la derecha', () => alignSelection('right'), {off: () => !sel()}),
      M('Alinear arriba', () => alignSelection('top'), {off: () => !sel()}), M('Alinear abajo', () => alignSelection('bottom'), {off: () => !sel()}), '-',
      M('Acomodar todo', () => startNesting()), M('Llenar la hoja con la selección', fillSheet, {off: () => !one()}), M('Mandar a la bandeja', toTray, {off: () => !sel()})]],
    ['Herramientas', [M('Texto…', () => textDialog(), {key: 'T'}), M('Texto variable y numeración…', () => variableTextDialog()), M('Plantilla de parche para gorra…', () => capTemplateDialog()), M('Base para termo (láser de fibra)…', () => termoBaseDialog()), M('Formas…', shapeDialog), M('Medir', () => setTool('measure'), {key: 'M'}), '-',
      M('Repetir en matriz…', arrayDialog, {off: () => !one()}), M('Contorno desplazado (offset)…', offsetDialog, {off: () => !one()}), M('Vectorizar imagen…', traceDialog), M('Brillo y contraste de imagen…', imageAdjustDialog, {off: () => !imgs()}), '-',
      M('Biblioteca de materiales…', materialLibrary), M('Probeta de potencia y velocidad…', probetaDialog)]],
    ['Máquina', [M('Conectar', press('btnConnect'), {off: () => $('btnConnect').hidden || $('btnConnect').disabled}), M('Home', press('btnHome'), {off: () => $('btnHome').disabled}), M('Marco', press('btnFrame'), {off: () => $('btnFrame').disabled}),
      M('Iniciar trabajo…', press('btnRun'), {off: () => $('btnRun').disabled}), M('Todas las hojas en fila…', press('btnQueue'), {off: () => $('btnQueue').disabled}), M('Vista previa', previewJob, {key: 'P'}), '-',
      M('Configuración de grabado…', press('btnEngraveSettings')), M('Ajustes rotatorios…', press('btnRotarySettings')), M('Configuración de la máquina…', () => rightTab('blkMachine')), M('Cámara: encender o apagar', () => cameraToggle()), '-',
      M('Control desde el celular…', remoteDialog), M('Historial de trabajos', showHistory), M('Asistente de configuración…', () => setupWizard(true))]],
    ['Ver', [M('Ver toda la cama', () => view.fit(), {key: 'F'}), M('Ocultar paneles', togglePanels, {key: 'Tab', on: () => document.body.classList.contains('focus-mode')}),
      M('Cuadrícula en la hoja', () => { S.settings.sheetGrid = S.settings.sheetGrid === false; saveSettings(); view.redraw(); }, {on: () => S.settings.sheetGrid !== false}),
      M('Tema claro', () => $('btnTheme').click(), {on: () => S.settings.theme === 'light'}), M('Modo taller', () => $('btnShop').click(), {on: () => !!S.settings.shopMode})]],
    ['Ayuda', [M('Atajos de teclado', shortcutsSheet, {key: '?'}), M('Asistente de configuración…', () => setupWizard(true)), M('Ver registro de errores', () => lz.log?.show()),
      M('Buscar actualizaciones', () => lz.update?.check?.().then(() => toast('Buscando actualizaciones…', 'info'))), M('Novedades', () => showWhatsNew(true)), '-', M('Acerca de LZ Nest', aboutDialog)]],
  ];
}
/* ------------------------------------------------------------ buscador de funciones (Ctrl+K) */
const fold = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function commandList() {
  const out = [];
  for (const [group, items] of menus()) for (const it of items) if (it !== '-') out.push({label: it.label, group, key: it.key || '', run: it.run, off: it.off});
  for (const b of document.querySelectorAll('.rail-btn[data-view]')) out.push({label: `Ir a ${b.textContent.trim()}`, group: 'Secciones', key: '', run: () => b.click()});
  const extra = [['Simulación: mostrar u ocultar', 'Ver', () => document.querySelector('.lsim:not([hidden]) [data-a=min]')?.click() || document.querySelector('.lsim-pill')?.click()],
    ['Continuar trabajo sin terminar…', 'Máquina', () => { rightTab('blkLaser'); $('btnResumeJob').click(); }, () => $('resumeBox').hidden],
    ['Grabar por zonas (activar / desactivar)', 'Grabado', () => { if (rotaryOn()) { toast(ROTARY_LOCK_MSG, 'info', 5000); return; } const c = $('engraveZones'); c.checked = !c.checked; c.dispatchEvent(new Event('change')); toast(`Grabar por zonas: ${c.checked ? 'activado' : 'desactivado'}.`, 'info'); }],
    ['Base atornillable para termos Yeti y skinny (láser de fibra)…', 'Herramientas', () => termoBaseDialog()], ['Plantilla de parche para gorra…', 'Herramientas', () => capTemplateDialog()], ['Hacer una caja (Box)', 'Secciones', () => document.querySelector('.rail-btn[data-view=box]')?.click()],
    ['Vectorizar imagen (logo, dibujo, firma, colores)…', 'Imagen', () => traceDialog()],
    ['Texto variable y numeración (nombres, folios)…', 'Herramientas', () => variableTextDialog()], ['Comparar tramados de una foto…', 'Imagen', () => ditherCompareDialog()], ['Ajustar imagen (brillo, contraste, nitidez)…', 'Imagen', () => imageAdjustDialog()],
    ['Panel de capas', 'Ver', () => rightTab('blkLayers')], ['Retazos (sobrantes)…', 'Acomodo', () => offcutsDialog()], ['Producción en serie (CSV / XLSX)…', 'Pedidos', () => seriesDialog()], ['Seguimiento de la producción', 'Pedidos', () => seriesTrackDialog()], ['Bloquear o liberar la selección', 'Acomodo', () => toggleLock()], ['Panel Posicionar', 'Ver', () => rightTab('blkLaser')], ['Panel Máquina', 'Ver', () => rightTab('blkMachine')], ['Panel Producción', 'Ver', () => { rightTab('blkProd'); paintProd(); }], ['Pantalla completa (F11)', 'Ver', () => toggleFullscreen()]];
  for (const [label, group, run, off] of extra) out.push({label, group, key: '', run, off});
  return out;
}
function openCommands() {
  if (document.querySelector('.cmdk')) return;
  const all = commandList(), wrap = el('div', 'cmdk'), box = el('div', 'cmdk-box'), input = document.createElement('input'), list = el('div', 'cmdk-list');
  input.placeholder = 'Escribe lo que quieres hacer: «girar», «probeta», «exportar», «conectar»…'; input.setAttribute('aria-label', 'Buscar función');
  box.append(input, list, el('div', 'cmdk-foot', '↑ ↓ para elegir · Enter para usar · Esc para cerrar'));
  wrap.append(box); document.body.append(wrap);
  let shown = [], idx = 0;
  const paint = () => {
    const q = fold(input.value).split(/\s+/).filter(Boolean);
    shown = all.filter((c) => { const h = fold(c.group + ' ' + c.label); return q.every((w) => h.includes(w)); }).slice(0, 60);
    idx = Math.min(idx, Math.max(0, shown.length - 1));
    list.replaceChildren(...(shown.length ? shown.map((c, i) => {
      const b = el('button', 'cmdk-item' + (i === idx ? ' on' : '')); b.type = 'button'; b.disabled = !!c.off?.();
      b.append(el('span', 'cmdk-g', c.group), el('span', 'cmdk-l', c.label), el('kbd', '', c.key));
      b.onmouseenter = () => { idx = i; for (const [j, x] of [...list.children].entries()) x.classList.toggle('on', j === idx); };
      b.onclick = () => run(c); return b;
    }) : [el('div', 'cmdk-empty', 'No encontré esa función. Prueba con otra palabra.')]));
    list.children[idx]?.scrollIntoView?.({block: 'nearest'});
  };
  const close = () => { wrap.remove(); };
  const run = (c) => { if (!c || c.off?.()) return; close(); setTimeout(() => c.run(), 0); };
  input.oninput = () => { idx = 0; paint(); };
  input.onkeydown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); idx = Math.min(shown.length - 1, idx + 1); paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(0, idx - 1); paint(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(shown[idx]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  };
  wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) close(); });
  paint(); input.focus();
}
window.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); openCommands(); } }, true);
document.getElementById('btnCmdk').onclick = () => openCommands();

let openBarMenu = null;
function closeMenuBar() { openBarMenu?.pop.remove(); openBarMenu?.btn.classList.remove('open'); openBarMenu = null; }
function showMenu(btn, items) {
  closeMenuBar();
  const pop = el('div', 'menu-pop'); pop.setAttribute('role', 'menu');
  for (const it of items) {
    if (it === '-') { pop.append(el('hr')); continue; }
    const b = el('button'); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.disabled = !!it.off?.();
    b.append(el('span', 'chk', it.on ? (it.on() ? '✓' : '') : ''), el('span', '', it.label), el('kbd', '', it.key || ''));
    b.onclick = () => { closeMenuBar(); it.run(); };
    pop.append(b);
  }
  const r = btn.getBoundingClientRect(); pop.style.left = `${r.left}px`; pop.style.top = `${r.bottom + 4}px`;
  document.body.append(pop); btn.classList.add('open'); openBarMenu = {btn, pop};
  pop.querySelector('button:not(:disabled)')?.focus();
  pop.addEventListener('keydown', (e) => {
    const list = [...pop.querySelectorAll('button:not(:disabled)')], i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenuBar(); btn.focus(); }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); const bs = [...$('menubar').children], j = bs.indexOf(btn); bs[(j + (e.key === 'ArrowRight' ? 1 : -1) + bs.length) % bs.length].click(); }
  });
}
function initMenubar() {
  const bar = $('menubar');
  bar.replaceChildren(...menus().map(([name], k) => { const b = el('button', '', name); b.type = 'button'; b.setAttribute('aria-haspopup', 'menu');
    b.onclick = (e) => { e.stopPropagation(); if (openBarMenu?.btn === b) { closeMenuBar(); return; } showMenu(b, menus()[k][1]); };
    b.onmouseenter = () => { if (openBarMenu && openBarMenu.btn !== b) showMenu(b, menus()[k][1]); };
    return b; }));
  document.addEventListener('pointerdown', (e) => { if (openBarMenu && !openBarMenu.pop.contains(e.target) && !bar.contains(e.target)) closeMenuBar(); });
  window.addEventListener('blur', closeMenuBar);
}
async function aboutDialog() {
  const v = lz.app?.version ? await lz.app.version() : '';
  modal('Acerca de LZ Nest', [el('p', '', `LZ Nest ${v} · acomodo, grabado y corte para láser K40 con placa M2 o M3 Nano.`), el('p', 'note', 'Gratis. Funciona sin internet; las actualizaciones llegan solas. El conector usa MeerK40t (licencia MIT). Íconos Lucide (ISC) y tipografía Inter (OFL).')], [{label: 'Cerrar', value: 'no', kind: 'primary'}]);
}

/* ------------------------------------------------------------ asistente de primera vez */
async function setupWizard(force = false) {
  if (!force && S.settings.setupDone) return;
  const st = {board: S.settings.board || 'M2', w: S.settings.bed?.width || 300, h: S.settings.bed?.height || 200};
  const choice = el('div', 'wiz-choice');
  const opt = (v, t, d) => { const b = el('button'); b.type = 'button'; b.append(el('b', '', t), el('small', '', d)); b.onclick = () => { st.board = v; for (const x of choice.children) x.classList.toggle('on', x === b); }; if (st.board === v) b.classList.add('on'); return b; };
  choice.append(opt('M2', 'M2 Nano', 'La potencia se ajusta en la perilla de la máquina. Entre grabado y corte la app hace una pausa para cambiarla.'), opt('M3', 'M3 Nano', 'La potencia de cada capa se manda por USB. Requiere el PWM cableado.'));
  const w = numIn(st.w, 50, 2000, 1), h = numIn(st.h, 50, 2000, 1);
  const sizes = el('div', 'chips'); for (const [a, b2, t] of [[300, 200, 'K40 de fábrica 300 × 200'], [400, 400, '400 × 400'], [500, 300, '500 × 300']]) { const c = el('button', 'chip', t); c.type = 'button'; c.onclick = () => { w.value = a; h.value = b2; }; sizes.append(c); }
  const g = el('div', 'grid2'); g.append(labeled('Ancho del área (mm)', w), labeled('Alto del área (mm)', h));
  const r = await modal('Configura tu K40', [el('p', '', '¿Qué placa tiene tu máquina? Viene escrita en la tarjeta verde dentro del gabinete (al lado de la fuente).'), choice, el('h4', '', 'Área de trabajo'), sizes, g,
    el('p', 'note', 'Para cortar hace falta el conector LZ K40 (usa el mismo controlador USB que K40 Whisperer). Todo se puede cambiar después en Máquina › Configuración.')], [{label: 'Ahora no', value: 'no'}, {label: 'Listo', value: 'yes', kind: 'primary'}]);
  S.settings.setupDone = true;
  if (r === 'yes') {
    const W = Math.round(Number(w.value)) || st.w, H = Math.round(Number(h.value)) || st.h;
    S.settings.board = st.board; S.settings.bed = {width: W, height: H};
    if (S.settings.sheet.x + S.settings.sheet.width > W || S.settings.sheet.y + S.settings.sheet.height > H) S.settings.sheet = {x: 0, y: 0, width: W, height: H};
    paintFields(); afterSettings(); view.fit(); toast(`Listo: ${st.board} con área de ${W} × ${H} mm.`, 'ok');
  }
  saveSettings();
}

/* ------------------------------------------------------------ herramientas, paneles, tema y atajos */
function setTool(t) {
  view.setTool(t);
  for (const b of $('toolbar').querySelectorAll('[data-tool]')) b.classList.toggle('on', b.dataset.tool === t);
  status(t === 'measure' ? 'Medir: arrastra entre dos puntos (Shift = recto). Esc para salir.' : t === 'hand' ? 'Mano: arrastra para mover la vista. V para volver a seleccionar.' : 'Listo.');
}
function togglePanels() {
  const on = document.body.classList.toggle('focus-mode');
  $('tbPanels').title = on ? 'Mostrar los paneles (Tab)' : 'Ocultar los paneles (Tab)';
  setTimeout(() => view.fit(), 60);
}
const ACCENTS = {ambar: ['#f0a43a', 'Ámbar (LZ Pro)'], lima: ['#c1f542', 'Lima (como la web LZ)'], verde: ['#3ddc84', 'Verde'], azul: ['#3d8bff', 'Azul'], cian: ['#4fd8ff', 'Cian'], morado: ['#a78bfa', 'Morado'], rosa: ['#ff5fa2', 'Rosa'], rojo: ['#ff5252', 'Rojo'], naranja: ['#ff8a3d', 'Naranja'], dorado: ['#e2c275', 'Dorado'], ninguno: ['#f5f5f4', 'Sin color (blanco y negro)']};
const accentHex = (v) => ACCENTS[v]?.[0] || (/^#[0-9a-f]{6}$/i.test(v || '') ? v : ACCENTS.lima[0]);
/** En tema claro el acento se oscurece para que se lea sobre blanco. */
/** Cada interfaz recuerda su propio color: LZ Pro empieza en ámbar y la clásica conserva el que ya tenías. */
const accentNow = () => (uiV3() ? S.settings.accentV3 || 'ambar' : S.settings.accent || 'lima');
function applyAccent(v = accentNow(), v3 = uiV3()) {
  setLayoutV3(v3);
  const light = S.settings.theme === 'light', hex = accentHex(v), root = document.documentElement;
  const dark = (h, k) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(h.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('');
  if (v3 && v === 'ambar') { root.style.removeProperty('--hi'); root.style.removeProperty('--on-hi'); delete root.dataset.accent; return; } // el ámbar ya viene afinado en lz3.css
  if (!v3 && S.settings.brand === 'cobre') { root.style.removeProperty('--hi'); delete root.dataset.accent; return; }
  root.dataset.accent = v === 'ninguno' ? 'ninguno' : 'custom';
  const hi = v === 'ninguno' ? (light ? '#111111' : '#f5f5f4') : light ? dark(hex, 0.55) : hex;
  root.style.setProperty('--hi', hi);
  // Texto sobre el color de acción: oscuro sobre colores claros, blanco sobre oscuros (contraste legible).
  const lum = [1, 3, 5].map((i) => parseInt(hi.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
  root.style.setProperty('--on-hi', lum > 0.35 ? '#0b0b0c' : '#ffffff');
}
function applyTheme() { document.documentElement.dataset.brand = S.settings.brand === 'cobre' ? 'cobre' : 'lz'; applyAccent(); document.documentElement.dataset.theme = S.settings.theme === 'light' ? 'light' : 'dark'; $('btnTheme').dataset.icon = S.settings.theme === 'light' ? 'moon' : 'sun'; $('btnTheme').replaceChildren(); paintIcons($('btnTheme').parentElement); view.redraw(); }
function shortcutsSheet() {
  const groups = [
    ['Archivo', [['Ctrl+N', 'Proyecto en blanco'], ['Ctrl+O', 'Abrir proyecto'], ['Ctrl+S', 'Guardar (Ctrl+Shift+S: guardar como)'], ['Ctrl+I', 'Importar diseños'], ['Ctrl+R · F5', 'Recargar diseños desde sus archivos']]],
    ['Editar', [['Ctrl+Z / Ctrl+Y', 'Deshacer / rehacer'], ['Ctrl+C · X · V', 'Copiar, cortar, pegar (también en otra hoja)'], ['Ctrl+D', 'Duplicar'], ['Ctrl+G · Ctrl+Shift+G', 'Agrupar · desagrupar'], ['Ctrl+A', 'Seleccionar todo en la hoja'], ['Supr', 'Quitar de la hoja'], ['Doble clic', 'Editar texto']]],
    ['Mover y girar', [['Flechas', 'Mover 1 mm (Shift: 10 mm)'], ['R · Shift+R', 'Girar 90°'], ['[ · ]', 'Girar 15°'], ['Alt al arrastrar', 'Mover sin imanes'], ['Shift en una esquina', 'Estirar libre']]],
    ['Vista y herramientas', [['V · H · M', 'Seleccionar · mano · medir'], ['Espacio', 'Mover la vista mientras lo mantienes'], ['F', 'Ver toda la cama'], ['Tab', 'Ocultar o mostrar los paneles'], ['P', 'Vista previa del trabajo'], ['T', 'Texto'], ['Alt+clic en una capa', 'Enviar solo esa capa'], ['?', 'Esta hoja de atajos']]],
    ['Máquina', [['Esc dos veces', 'Paro de emergencia (cancela el trabajo)']]],
  ];
  const wrap = el('div', 'keys');
  for (const [title, rows] of groups) { const g = el('div', 'keys-group'); g.append(el('h4', '', title)); for (const [k, d] of rows) { const r = el('div', 'keys-row'); r.append(el('kbd', '', k), el('span', '', d)); g.append(r); } wrap.append(g); }
  $('modal').classList.add('wide');
  modal('Atajos de teclado', [wrap], [{label: 'Cerrar', value: 'no', kind: 'primary'}]).then(() => $('modal').classList.remove('wide'));
}

/* ------------------------------------------------------------ láser y diseño vinculados
   Solo con origen Home (el diseño se corta donde está en la mesa). Opcional y apagado al abrir la app:
   nunca se mueve nada al importar, abrir o cambiar de vista; solo al usar las flechas o mover el diseño. */
let linkOn = false, linkTimer = 0, linkHome = false;
/** Tras Home con vínculo: mueve el diseño para que su punto de referencia quede en el cabezal (con tope en la cama). */
function linkAfterHome() {
  if (!linkHome || !machine.idle) return;
  const h = machine.head(); if (!h) return;
  linkHome = false;
  if (!linkOn || $('origin').value !== 'home') return;
  const p = linkPoint(), list = linkSet(); if (!p || !list.length) return;
  const keep = S.selection; S.selection = new Set(list.map((i) => i.id));
  commit(); moveSel(h[0] - p[0], h[1] - p[1]); S.selection = keep;
  afterLayoutChange(); toast('Home: el diseño se fue con el láser.', 'ok');
  linkFollow(); // si el punto quedó con tope en la cama, el láser va a donde quedó el diseño
}
const linkReady = () => linkOn && $('origin').value === 'home' && machine.idle && !!machine.head() && !S.nesting;
/** Lo que se mueve: la selección o, si no hay, todo lo de la hoja. */
const linkSet = () => { const sel = selected(); return sel.length ? sel : sheetInstances(); };
function linkPoint() {
  const list = linkSet(), b = selectionBounds(list); if (!b) return null;
  const [fx, fy] = refF(), sh = S.settings.sheet;
  return [sh.x + b.x + fx * b.width, sh.y + b.y + fy * b.height];
}
function paintLink() {
  $('linkHead').checked = linkOn;
  const n = $('linkNote');
  n.hidden = !linkOn;
  if (linkOn) n.textContent = $('origin').value !== 'home' ? 'Solo funciona con «Iniciar desde: Home». Con «Posición actual» el diseño ya empieza donde está el láser.' : !machine.head() ? 'Conecta la máquina y haz Home una vez para usarlo.' : `El láser marca la esquina superior izquierda ${S.selection.size ? 'de la selección' : 'de lo que hay en la hoja'}. Las flechas mueven los dos.`;
}
/** Después de mover el diseño (arrastrar, flechas del teclado, medidas): el láser va a su punto. */
function linkFollow() {
  clearTimeout(linkTimer);
  if (!linkReady()) return;
  linkTimer = setTimeout(() => {
    if (!linkReady()) return;
    const p = linkPoint(), h = machine.head(), bed = machine.machine?.bed || S.settings.bed; if (!p || !h) return;
    if (p[0] < 0 || p[1] < 0 || p[0] > bed.width || p[1] > bed.height) return;
    if (Math.hypot(p[0] - h[0], p[1] - h[1]) > 0.05) machine.goto(p[0], p[1]);
  }, 350);
}
/** Flechas con el vínculo activo: el diseño se mueve lo mismo (con tope en la cama) y el láser va a su punto. */
function linkJog(dx, dy) {
  const list = linkSet(); if (!list.length) return false;
  const keep = S.selection; S.selection = new Set(list.map((i) => i.id));
  commit(); const [mx, my] = moveSel(dx, dy); S.selection = keep;
  afterLayoutChange();
  if (Math.abs(mx) < 1e-6 && Math.abs(my) < 1e-6) { toast('El diseño ya está en la orilla de la cama.', 'info'); return true; }
  const p = linkPoint(); if (p) machine.goto(p[0], p[1]);
  return true;
}
function initLink() {
  $('linkHead').onchange = () => {
    linkOn = $('linkHead').checked; paintLink();
    // Al activarlo, el láser va al punto del diseño (el usuario lo acaba de pedir).
    if (linkOn && linkReady()) linkFollow();
  };
  // Home con el vínculo activo: al terminar, el diseño se va con el láser (su punto de referencia a Home).
  $('btnHome').addEventListener('click', () => { if (linkOn && $('origin').value === 'home') linkHome = true; }, true);
  // Las flechas pasan primero por aquí (fase de captura): con el vínculo, mueven diseño y láser juntos.
  $('secMove').querySelector('.jog .pad').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || !linkReady()) return;
    const d = {jogUp: [0, -1], jogDown: [0, 1], jogLeft: [-1, 0], jogRight: [1, 0]}[b.id]; if (!d) return;
    e.stopPropagation(); e.preventDefault();
    const st = Number($('jogStep').value) || 1; linkJog(d[0] * st, d[1] * st);
  }, true);
  $('origin').addEventListener('change', paintLink);
  $('refPoint').addEventListener('change', () => { paintLink(); linkFollow(); });
}

/* ------------------------------------------------------------ ubicar el diseño (como K40 Whisperer) */
// Con «Posición actual»: el inicio guardado es el punto de la cama donde queda el punto de referencia del
// diseño (esquina o centro). Mover el cabezal a las esquinas para revisar no cambia ese inicio.
var place = {origin: null}; // var: la máquina puede pintar antes de que se lea esta línea
const refF = () => [0, 0]; // el cabezal marca siempre la esquina superior izquierda del diseño
const REF_NAMES = {'0,0': 'la esquina superior izquierda', '0.5,0.5': 'el centro', '0.5,0': 'el centro de arriba', '0.5,1': 'el centro de abajo', '1,0': 'la esquina superior derecha', '0,1': 'la esquina inferior izquierda', '1,1': 'la esquina inferior derecha', '0,0.5': 'el centro de la izquierda', '1,0.5': 'el centro de la derecha'};
function placeFollowJog() {
  if (!place?.jogFrom || !machine.idle) return;
  const from = place.jogFrom, h = machine.head(); place.jogFrom = null;
  if (from !== 'manual' && h && place.origin) place.origin = [place.origin[0] + h[0] - from[0], place.origin[1] + h[1] - from[1]];
}
function placeBox() { const d = currentBedDesign(); return d ? d.bbox : null; }
/** Para Marco e Iniciar: esquina donde debe estar el cabezal (o null si empieza justo donde está). */
/* Colocar diseño (como K40 Whisperer): con «Posición actual» la ESQUINA SUPERIOR IZQUIERDA del diseño queda
 * donde pusiste el cabezal (con las flechas o a mano con el riel suelto). Los botones de la cuadrícula
 * llevan el cabezal a ese punto del diseño (derecha arriba, centro…) para ver dónde cae en el material;
 * el diseño no se mueve. Las flechas recorren el diseño junto con el cabezal. Marco e Iniciar siempre
 * salen desde esa esquina. */
function placeStart() {
  if ($('origin').value !== 'current') return null;
  const b = placeBox(); if (!b) return null;
  const h = machine.head();
  if (!h) return null;                         // riel suelto: el conector sabe dónde quedó la esquina
  if (!place.origin) { place.origin = h.slice(); paintPlace(); return null; }
  if (Math.hypot(h[0] - place.origin[0], h[1] - place.origin[1]) < 0.05) return null;
  const tl = placeTopLeft(b, place.origin);    // el cabezal está en otro punto: primero vuelve a la esquina
  return tl;
}
function placeTopLeft(b, o) {
  const bed = machine.machine?.bed || S.settings.bed, [x, y] = o;
  if (x < -1e-6 || y < -1e-6 || x + b.width > bed.width + 1e-6 || y + b.height > bed.height + 1e-6) throw Error(rotaryOn() && (y < -1e-6 || y + b.height > bed.height + 1e-6) ? `Al rodillo no le alcanza el giro desde ahí (el diseño mide ${fmt(b.height)} mm de motor). Pulsa Home otra vez para dejarlo a la mitad, o mueve el inicio con las flechas.` : `Desde esa esquina el diseño (${fmt(b.width)} × ${fmt(b.height)} mm) sale de la cama. Mueve el cabezal con las flechas.`);
  return [x, y];
}
const manualRail = () => !machine.head() && machine.manual && $('origin').value === 'current';
const canVisit = () => !!machine.machine?.features?.includes('manual-visit');
function placeGo(fx, fy) {
  if (!machine.idle) { toast('Conecta la máquina y espera a que esté libre.', 'info'); return; }
  const b = placeBox(); if (!b) { toast('La hoja actual está vacía.', 'info'); return; }
  const org = $('origin').value;
  if (org === 'registro') { toast('Con corte a registro usa los puntos de registro.', 'info'); return; }
  if (manualRail()) {
    if (!canVisit()) { toast('Para recorrer el diseño con el riel suelto, pulsa Conectar otra vez (actualiza el conector).', 'warn', 7000); return; }
    machine.visit(fx * b.width, fy * b.height); return;
  }
  const h = machine.head(); if (!h) { toast('Haz Home o desbloquea el riel y pon el cabezal donde empieza el diseño.', 'warn'); return; }
  let x0 = b.x, y0 = b.y;
  if (org === 'current') { place.origin ||= h.slice(); x0 = place.origin[0]; y0 = place.origin[1]; }
  const bed = machine.machine?.bed || S.settings.bed, tx = x0 + fx * b.width, ty = y0 + fy * b.height;
  if (tx < 0 || ty < 0 || tx > bed.width || ty > bed.height) { toast('Ese punto queda fuera de la cama.', 'warn'); return; }
  machine.goto(tx, ty); paintPlace();
}
function paintPlace() {
  if (!place || !$('placeBox')) return;
  const org = $('origin').value, manual = manualRail(), ok = machine.idle && org !== 'registro' && (!!machine.head() || (manual && canVisit()));
  for (const b of $('placePad').querySelectorAll('button')) { b.disabled = !ok; b.classList.remove('ref'); b.title = 'Lleva el cabezal a este punto del diseño para ver dónde cae (el diseño no se mueve)'; }
  $('placeHere').disabled = !(machine.idle && machine.head()) || org !== 'current';
  const at = manual ? machine.machine?.manualHead : null;
  $('placeNote').textContent = org === 'registro' ? 'Con corte a registro el diseño se ubica con los puntos medidos.'
    : org === 'home' ? 'Con «Home» el diseño se corta donde está en la hoja. Los botones llevan el cabezal a ese punto para revisarlo.'
    : manual ? (canVisit() ? `Riel desbloqueado: la esquina superior izquierda del diseño es donde dejaste el cabezal. Pica un punto para que el cabezal vaya ahí${at && (at[0] || at[1]) ? ` (ahora está a ${fmt(at[0])}, ${fmt(at[1])} mm de la esquina)` : ''}. Las flechas recorren el diseño. Marco e Iniciar salen de la esquina.` : 'Riel desbloqueado: la esquina superior izquierda del diseño queda donde pusiste el cabezal. Pulsa Conectar otra vez para poder recorrer sus puntos.')
    : machine.head() ? 'La esquina superior izquierda del diseño es donde estaba el cabezal. Pica un punto para que el cabezal vaya ahí; las flechas recorren el diseño junto con el cabezal. Marco e Iniciar salen de la esquina.'
    : 'Haz Home, o desbloquea el riel y pon el cabezal a mano donde empieza el diseño.';
}
const manualHint = () => rotaryOn() ? (machine.manual ? 'Riel desbloqueado: el cabezal marca la esquina superior izquierda del diseño. Para centrarlo o usar otra esquina haz Home (con el puente arriba).' : 'Con rotativo: deja el puente arriba en su tope y haz Home. El rodillo queda a la mitad para centrar el diseño o ponerlo en una esquina.') : machine.manual ? 'Riel desbloqueado: el cabezal marca la esquina superior izquierda. Para usar el centro u otro punto haz Home una vez.' : 'Conecta y haz Home para ubicar el diseño con estos botones.';
for (const b of $('placePad').querySelectorAll('button')) b.onclick = () => {
  const [fx, fy] = b.dataset.f.split(',').map(Number); placeGo(fx, fy);
};
$('placeHere').onclick = () => { const h = machine.head(); if (!h) return; place.origin = h.slice(); paintPlace(); toast('Inicio fijado: aquí queda la esquina superior izquierda del diseño.', 'ok'); };
$('refPoint').onchange = () => { S.settings.refPoint = $('refPoint').value; saveSettings(); paintPlace(); };
$('origin').addEventListener('change', () => { place.origin = null; paintPlace(); });
// Mover el cabezal con las flechas (sin vínculo), Home o desbloquear: el nuevo punto del cabezal es el inicio.
// Flechas: el diseño se recorre junto con el cabezal (el inicio se mueve lo mismo que el cabezal).
$('secMove').querySelector('.jog .pad').addEventListener('click', (e) => { if (e.target.closest('button') && !linkOn) place.jogFrom = machine.head()?.slice() || 'manual'; });
$('btnUnlock').addEventListener('click', () => {
  place.origin = null;
  // Con el riel suelto la posición se pierde: el trabajo sale desde donde dejes el cabezal (Posición actual).
  if ($('origin').value === 'home') { $('origin').value = 'current'; $('origin').dispatchEvent(new Event('change')); toast('Riel desbloqueado: «Iniciar desde» cambió a Posición actual. El diseño empieza donde dejes el cabezal.', 'info', 7000); }
}, true);

/* ------------------------------------------------------------ archivos */
/** Sesión automática: el proyecto más su archivo (si tiene) y si había cambios sin guardar. */
function sessionText() { const d = JSON.parse(serialize()); d.session = {path: S.projectPath, dirty: S.dirty}; return JSON.stringify(d); }
function serialize() {
  return JSON.stringify({app: 'lz-nest', version: 1, settings: S.settings, parts: S.parts, instances: S.instances, plan: S.plan, sheet: S.sheet});
}
function load(text) {
  const d = JSON.parse(text);
  if (d.app !== 'lz-nest' || !Array.isArray(d.parts) || !Array.isArray(d.instances)) throw Error('No es un proyecto de LZ Nest.');
  for (const p of d.parts) if (!p.geom || !Array.isArray(p.geom.rings) || !Array.isArray(p.geom.elements)) throw Error('El proyecto está dañado.');
  S.settings = projectSettings(d.settings);
  S.parts = d.parts; S.instances = d.instances; S.plan = d.plan || {operations: [], assignment: {}}; S.sheet = d.sheet || 0;
  S.selection.clear(); reindex(); undo.length = 0; redo.length = 0;
  saveSettings(); paintFields(); machine.paint(); refreshAll(); view.fit();
}
async function saveProject(saveAs = false) {
  try {
    const target = await lz.files.saveProject(serialize(), S.projectPath, saveAs);
    if (!target) return;
    S.projectPath = target; S.dirty = false; paintTitle(); rememberRecent(target); toast('Proyecto guardado en esta computadora.', 'ok');
  } catch (e) { toast('No se pudo guardar: ' + e.message, 'err'); }
}
async function openProject() {
  if (S.nesting) return;
  const r = await lz.files.openProject();
  if (!r) return;
  try { load(r.text); S.projectPath = r.path; S.dirty = false; paintTitle(); rememberRecent(r.path); status('Proyecto abierto. Nada se envía a la máquina hasta que lo pidas.'); }
  catch (e) { toast(e.message, 'err'); }
}
/* ------------------------------------------------------------ pantalla de inicio */
/** Miniatura de la hoja actual (para proyectos recientes). */
function sheetThumb() {
  try {
    const sb = sheetBox(), W = 240, H = Math.max(60, Math.round(240 * sb.height / sb.width)), k = W / sb.width;
    const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
    x.fillStyle = '#ece6da'; x.fillRect(0, 0, W, H); x.scale(k, k);
    for (const i of sheetInstances(0)) {
      const g = geomOf(i.part); if (!g) continue; const m = instanceMatrix(i);
      x.save(); x.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
      for (const e of g.elements) { const p = new Path2D(); for (const sp of e.subpaths) { sp.points.forEach((q, j) => (j ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1]))); if (sp.closed) p.closePath(); } if (e.fill) { x.fillStyle = e.fill.color; x.fill(p, 'evenodd'); } if (e.stroke) { x.strokeStyle = e.stroke.color; x.lineWidth = 1.2 / k; x.stroke(p); } }
      for (const im of g.images) { x.fillStyle = 'rgba(60,60,60,.5)'; x.beginPath(); im.corners.forEach((q, j) => (j ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]))); x.fill(); }
      x.restore();
    }
    return c.toDataURL('image/jpeg', 0.7);
  } catch { return null; }
}
const rememberRecent = (path) => lz.recent?.add({path, pieces: S.instances.filter((i) => i.sheet >= 0).length, thumb: sheetThumb()}).catch(() => {});
async function paintStart() {
  const rec = $('stRecent'), ord = $('stOrders');
  const list = (await lz.recent?.list().catch(() => [])) || [];
  rec.replaceChildren(...(list.length ? list.slice(0, 6).map((r) => {
    const b = el('button', 'start-proj' + (r.exists ? '' : ' missing')); b.type = 'button'; b.title = r.path;
    const im = el('div', 'start-thumb'); if (r.thumb) { const i = document.createElement('img'); i.src = r.thumb; i.alt = ''; im.append(i); }
    b.append(im, el('b', '', r.name), el('small', '', r.exists ? `${new Date(r.date).toLocaleDateString('es-MX', {day: 'numeric', month: 'short'})} · ${r.pieces} piezas` : 'Ya no está en esa carpeta'));
    b.onclick = async () => { if (!r.exists) { await lz.recent.remove(r.path); paintStart(); return; } const f = await lz.recent.open(r.path); if (!f) { toast('No se pudo abrir.', 'err'); return; } try { load(f.text); S.projectPath = f.path; S.dirty = false; paintTitle(); rememberRecent(f.path); status('Proyecto abierto. Nada se envía a la máquina hasta que lo pidas.'); } catch (e) { toast(e.message, 'err'); } };
    return b;
  }) : [el('p', 'muted', 'Aquí aparecerán los proyectos que guardes.')]));
  const pend = orders.filter((o) => !/terminad|entregad/i.test(o.state || '')).sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9'))).slice(0, 5);
  ord.replaceChildren(...(pend.length ? pend.map((o) => { const b = el('button', 'start-order'); b.type = 'button'; b.append(el('b', '', `#${o.number} · ${o.client || 'sin nombre'}`), el('small', '', [o.what, o.state, o.due ? `entrega ${new Date(o.due + 'T12:00').toLocaleDateString('es-MX', {day: 'numeric', month: 'short'})}` : ''].filter(Boolean).join(' · '))); b.onclick = () => document.querySelector('.rail-btn[data-view="orders"]')?.click(); return b; }) : [el('p', 'muted', 'Sin pedidos pendientes.')]));
}
function paintTitle() {
  $('projectName').textContent = (S.projectPath ? S.projectPath.split(/[\\/]/).pop() : 'Proyecto sin guardar') + (S.dirty ? ' •' : '');
  const st = $('saveState'); if (st) { st.textContent = S.dirty || !S.projectPath ? 'Guardar' : 'Guardado'; $('btnSaveTop').classList.toggle('dirty', !!S.dirty); }
}
let picking = false;
async function pickFiles() {
  if (!window.lz) { $('devFile').click(); return; }
  if (picking) return; // un segundo clic mientras Windows abre la ventana no la abre dos veces
  picking = true; status('Abriendo tus archivos…');
  try { const files = await lz.files.openDesigns(); if (!files.length) { status('Listo.'); return; } status(`Importando ${files.length === 1 ? files[0].name : files.length + ' diseños'}…`); await new Promise((r) => setTimeout(r, 30)); await importFiles(files); }
  finally { picking = false; }
}

async function previewJob() {
  if (S.nesting) return;
  if (FIBER) return fiberPreview();
  try {
    status('Preparando la vista previa…');
    const origin = $('origin').value === 'registro' && registro.ready() ? 'registro' : $('origin').value === 'current' ? 'current' : 'home';
    const bed = machine.machine?.bed || S.settings.bed;
    const job = await buildJob({bed, mode: 'cut', origin, profile: {board: S.settings.board, maxPower: S.settings.maxPower}});
    status('Vista previa: nada se envía a la máquina.');
    openPreview({job, analysis: job.analysis, bed});
  } catch (e) { toast(e.message, 'warn', 7000); status(e.message, true); }
}
function exportSheetSVG() {
  const design = currentBedDesign(S.sheet, {forMachine: false});
  if (!design) { toast('La hoja actual está vacía.', 'warn'); return; }
  const {width, height} = S.settings.bed, f = (n) => Math.round(n * 1000) / 1000;
  let body = '';
  for (const e of design.elements) {
    const d = e.subpaths.map((s) => 'M' + s.points.map((p) => `${f(p[0])} ${f(p[1])}`).join('L') + (s.closed ? 'Z' : '')).join('');
    body += `<path d="${d}" fill="${e.fill ? e.fill.color : 'none'}"${e.fill?.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''} stroke="${e.stroke ? e.stroke.color : 'none'}" stroke-width="${e.stroke ? f(e.stroke.widthMm) : 0}"/>\n`;
  }
  for (const im of design.images) body += `<image href="${im.href}" x="${im.x}" y="${im.y}" width="${im.width}" height="${im.height}" preserveAspectRatio="none" transform="matrix(${im.matrix.map(f).join(' ')})"/>\n`;
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}">\n${body}</svg>\n`;
  lz.files.exportSvg(svg, `hoja-${S.sheet + 1}.svg`).then((p) => p && toast('SVG exportado.', 'ok'));
}

/* ------------------------------------------------------------ respaldo de ajustes */
async function backupSettings() {
  if (!lz.backup) { toast('Solo en la app de escritorio.', 'info'); return; }
  const data = {app: 'lz-nest-backup', version: 1, created: new Date().toISOString(), appVersion: lz.app?.version ? await lz.app.version() : null, settings: S.settings, history: loadHistory(), maint: loadMaint(), orders};
  const p = await lz.backup.save(JSON.stringify(data, null, 1));
  if (p) toast('Respaldo guardado.', 'ok');
}
async function restoreSettings() {
  if (!lz.backup) { toast('Solo en la app de escritorio.', 'info'); return false; }
  const text = await lz.backup.open(); if (!text) return false;
  let d; try { d = JSON.parse(text); } catch { toast('El archivo no es un respaldo válido.', 'err'); return false; }
  if (d?.app !== 'lz-nest-backup' || !d.settings) { toast('El archivo no es un respaldo de LZ Nest.', 'err'); return false; }
  const what = [`${(d.settings.materials || []).length} materiales`, `${(d.history || []).length} trabajos en el historial`, `${(d.orders || []).length} pedidos`].join(', ');
  const r = await modal('Restaurar respaldo', [el('p', '', `Respaldo del ${String(d.created || '').slice(0, 10) || 'día desconocido'}: ${what}.`), el('p', 'note', 'Reemplaza los ajustes, el historial y los pedidos de esta computadora. Los proyectos abiertos no cambian.')], [{label: 'Cancelar', value: 'no'}, {label: 'Restaurar', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return true;
  S.settings = mergeSettings(d.settings); saveSettings();
  if (Array.isArray(d.history)) saveHistory(d.history);
  if (d.maint && typeof d.maint === 'object') saveMaint(d.maint);
  if (Array.isArray(d.orders)) { orders = d.orders; await saveOrders(); paintOrders(); }
  paintFields(); paintMaterials(); paintMaint(); machine.paint(); afterSettings(); view.fit();
  toast('Respaldo restaurado.', 'ok');
  return true;
}

/* ------------------------------------------------------------ ajustes */
async function openSettings() {
  const s = S.settings;
  const w = el('input'); w.type = 'number'; w.min = 50; w.max = 2500; w.value = s.bed.width;
  const h = el('input'); h.type = 'number'; h.min = 50; h.max = 2500; h.value = s.bed.height;
  const lw = el('label', '', 'Ancho del área de trabajo (mm)'); lw.append(w);
  const lh = el('label', '', 'Alto del área de trabajo (mm)'); lh.append(h);
  const rate = el('input'); rate.type = 'number'; rate.min = 0; rate.value = s.rate ?? 60;
  const cur = el('input'); cur.type = 'text'; cur.value = s.currency || '$'; cur.maxLength = 4;
  const lr = el('label', '', 'Costo de la máquina por hora'); lr.append(rate);
  const lc = el('label', '', 'Símbolo de moneda'); lc.append(cur);
  const svgSel = el('select'); const ss = s.svgScale || {upi: 72, ask: true};
  svgSel.append(new Option('Preguntar al abrir', 'ask'), new Option('Siempre 72 (Illustrator)', '72'), new Option('Siempre 96 (Inkscape)', '96'), new Option('Siempre 90 (Inkscape viejo)', '90'));
  svgSel.value = ss.ask === false && [72, 96, 90].includes(ss.upi) ? String(ss.upi) : 'ask';
  const lsv = el('label', '', 'SVG sin medidas'); lsv.append(svgSel);
  const imgSel = el('select'); const is = s.imgSize || {dpi: 254, ask: true};
  imgSel.append(new Option('Preguntar al abrir', 'ask'), new Option('Siempre 96 ppp', '96'), new Option('Siempre 254 ppp', '254'), new Option('Siempre 300 ppp', '300'));
  imgSel.value = is.ask === false && [96, 254, 300].includes(is.dpi) ? String(is.dpi) : 'ask';
  const lim = el('label', '', 'Fotos PNG / JPG'); lim.append(imgSel);
  const styleSel = el('select'); styleSel.append(new Option('LZ Studio · negro y blanco', 'lz'), new Option('Cobre · naranja', 'cobre')); styleSel.value = s.brand === 'cobre' ? 'cobre' : 'lz';
  styleSel.onchange = () => { document.documentElement.dataset.brand = styleSel.value; }; // se ve al momento
  const lst = el('label', '', 'Estilo de la app'); lst.append(styleSel);
  const uiSel = el('select'); uiSel.append(new Option('LZ Pro (nueva)', 'v3'), new Option('Clásica', 'classic')); uiSel.value = s.ui === 'classic' ? 'classic' : 'v3';
  uiSel.onchange = () => { const v3 = uiSel.value !== 'classic'; accPick = v3 ? s.accentV3 || 'ambar' : s.accent || 'lima'; applyAccent(accPick, v3); paintSw(); lst.hidden = v3; }; // se ve al momento
  const lui = el('label', '', 'Interfaz'); lui.append(uiSel);
  // Color de acento: muestras rápidas o cualquier color con el selector. Se ve al momento.
  let accPick = accentNow();
  const lacc = el('div', 'acc-box'); lacc.append(el('span', 'acc-lbl', 'Color de acento (líneas y detalles)'));
  const sw = el('div', 'acc-sw'), custom = el('input'); custom.type = 'color'; custom.title = 'Cualquier color';
  custom.value = /^#[0-9a-f]{6}$/i.test(accPick) ? accPick : accentHex(accPick);
  const paintSw = () => { for (const b of sw.querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === accPick); custom.classList.toggle('on', /^#/.test(accPick) && !ACCENTS[accPick]); };
  for (const [k, [hex, name]] of Object.entries(ACCENTS)) { const b = el('button'); b.type = 'button'; b.dataset.v = k; b.title = name; b.style.background = k === 'ninguno' ? 'linear-gradient(135deg,#f5f5f4 50%,#111 50%)' : hex; b.onclick = () => { accPick = k; applyAccent(k, uiSel.value !== 'classic'); paintSw(); }; sw.append(b); }
  custom.oninput = () => { accPick = custom.value; applyAccent(accPick, uiSel.value !== 'classic'); paintSw(); };
  sw.append(custom); lacc.append(sw); paintSw();
  const grid = el('div', 'grid2'); grid.append(lw, lh, lr, lc, lsv, lim, lui, lst); lst.hidden = uiV3();
  const adv = el('div', 'adv');
  const chk = (label, val, title = '') => { const l = el('label', 'check'); const i = el('input'); i.type = 'checkbox'; i.checked = !!val; l.title = title; l.append(i, document.createTextNode(' ' + label)); return [l, i]; };
  const [lUnlock, iUnlock] = chk('Al terminar un trabajo, desbloquear el riel (para mover el cabezal o la pieza a mano)', s.unlockAfterJob, 'Suelta los motores al terminar. Para el siguiente trabajo haz Home o usa «Posición actual».');
  const [lParts, iParts] = chk('Grabar por partes (logo, luego nombre)', s.engraveParts !== false && !rotaryOn(), rotaryOn() ? ROTARY_LOCK_MSG : '');
  if (rotaryOn()) { iParts.disabled = true; lParts.classList.add('locked'); }
  const [lSmart, iSmart] = chk('Orden inteligente de corte (cada pieza completa, primero lo de adentro)', s.smartOrder !== false);
  const ref = el('select'); for (const [v, t] of Object.entries(REF_NAMES)) ref.append(new Option(t[0].toUpperCase() + t.slice(1), v)); ref.value = s.refPoint || '0,0';
  const lRef = el('label', '', 'Con «Posición actual», el cabezal marca'); lRef.append(ref);
  const openSel = el('select'); openSel.append(new Option('Abrir el último trabajo automáticamente', 'auto'), new Option('Preguntar si lo abro', 'ask'), new Option('Empezar siempre en blanco', 'never')); openSel.value = s.openLast || 'auto';
  const lOpen = el('label', '', 'Al abrir LZ Nest'); lOpen.append(openSel);
  adv.append(el('h4', '', 'Avanzado'), lOpen, lUnlock, lParts, lSmart, el('p', 'note', 'Recargar diseño: Ctrl+R (o clic derecho) vuelve a leer el archivo después de editarlo en Inkscape o Illustrator, sin perder el acomodo. El Home de la K40 es la esquina superior izquierda (lo fija el conector).'));
  const tools = el('div', 'row gap wrap settings-tools');
  const bk = el('button', 'btn', 'Respaldar ajustes…'), rs = el('button', 'btn', 'Restaurar respaldo…'), lg = el('button', 'btn', 'Ver registro de errores');
  for (const b of [bk, rs, lg]) b.type = 'button';
  bk.onclick = backupSettings; rs.onclick = () => $('modal').close('restore');
  lg.onclick = () => lz.log ? lz.log.show() : toast('Solo en la app de escritorio.', 'info');
  tools.append(bk, rs, lg);
  const conn = machine.machine?.bed;
  const body = [grid, lacc, adv, tools, el('p', 'note', 'El respaldo guarda materiales, velocidades, cámara, escalas, historial y pedidos en un archivo. Si algo falla, el registro de errores es el archivo que hay que mandar.'), el('p', 'note', 'Es el área que recorre tu láser desde Home (esquina superior izquierda). La K40 estándar de este taller es 400 × 400 mm.'),
    el('p', 'note', conn ? `El conector está configurado a ${conn.width} × ${conn.height} mm: los trabajos se envían con esa medida y deben caber en ella.` : 'Al enviar, el trabajo debe caber en la cama configurada en el conector (400 × 400 mm por defecto).')];
  const r = await modal('Ajustes de la máquina', body, [{label: 'Cancelar', value: 'no'}, {label: 'Guardar', value: 'yes', kind: 'primary'}]);
  if (r === 'restore') { restoreSettings(); applyTheme(); return; }
  if (r !== 'yes') { applyTheme(); return; }
  s.brand = styleSel.value; s.ui = uiSel.value; if (uiV3()) s.accentV3 = accPick; else s.accent = accPick; applyTheme();
  const W = Number(w.value), H = Number(h.value);
  if (!(W >= 50 && W <= 2500 && H >= 50 && H <= 2500)) { toast('Medidas entre 50 y 2500 mm.', 'warn'); return; }
  s.bed = {width: W, height: H};
  s.rate = Math.max(0, Number(rate.value) || 0); s.currency = cur.value.trim() || '$';
  s.svgScale = svgSel.value === 'ask' ? {upi: ss.upi || 72, ask: true} : {upi: Number(svgSel.value), ask: false};
  s.unlockAfterJob = iUnlock.checked; if (!rotaryOn()) s.engraveParts = iParts.checked; s.smartOrder = iSmart.checked; s.refPoint = '0,0'; s.openLast = openSel.value;
  paintFields(); paintPlace();
  s.imgSize = imgSel.value === 'ask' ? {dpi: is.dpi || 254, ask: true} : {dpi: Number(imgSel.value), ask: false};
  if (s.sheet.x + s.sheet.width > W || s.sheet.y + s.sheet.height > H) toast('La hoja sale de la nueva área de trabajo: ajústala en Acomodo.', 'warn', 6000);
  saveSettings(); view.fit(); afterSettings();
}

/* ------------------------------------------------------------ arranque */
function initTabs() {
  // Ya no hay pestañas: Capas y Láser siempre están a la vista. Se consulta el conector al volver a la app (solo lectura).
  window.addEventListener('focus', () => { if (!machine.busy) machine.probe().catch(() => {}); });
  $('btnRemote2').onclick = () => remoteDialog();
  $('btnOffcuts').onclick = () => offcutsDialog(); paintOffcutNote();
  $('btnSeries').onclick = () => seriesDialog(); $('btnSeriesTrack').onclick = () => seriesTrackDialog();
  $('btnSimToggle').onclick = () => { const c = (S.settings.liveSim ||= {open: true, speed: 'auto'}); c.open = !c.open; saveSettings(); liveSim?.refresh(); liveSim?.schedule(); };
  $('btnPreview3').onclick = () => $('btnPreview2').click();
  $('rtProd').addEventListener('click', () => { paintMaint(); paintProd(); });
  $('btnSaveTop').onclick = () => saveProject(false);
}
/** Lleva la vista al bloque Láser (antes: pestaña Máquina). */
function showLaser() { rightTab('blkMachine'); machine.probe().catch(() => {}); }
/* ------------------------------------------------------------ panel derecho en pestañas y panel izquierdo plegable */
function rightTab(id) {
  for (const b of document.querySelectorAll('.rtab')) { const on = b.dataset.tab === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); $(b.dataset.tab).hidden = !on; }
  try { localStorage.setItem('lznest-rtab', id); } catch {}
}
function leftPanel(open) {
  document.body.classList.toggle('left-off', !open);
  $('btnLeftHide').setAttribute('aria-expanded', open);
  try { localStorage.setItem('lznest-left', open ? '1' : '0'); } catch {}
  setTimeout(() => view.fit(), 60);
}
function initPanels() {
  for (const b of document.querySelectorAll('.rtab')) b.onclick = () => rightTab(b.dataset.tab);
  let t = 'blkLayers'; try { t = localStorage.getItem('lznest-rtab') || t; } catch {}
  if (t === 'blkBox') t = 'blkLayers'; // la pestaña Caja solo existe si hay una caja de Box
  rightTab($(t) ? t : 'blkLayers');
  $('btnLeftHide').onclick = () => leftPanel(false);
  // Pestañas para volver a mostrar los paneles ocultos (siempre visibles en la orilla).
  $('reopenLeft').onclick = () => { if (document.body.classList.contains('focus-mode')) togglePanels(); leftPanel(true); };
  $('reopenRight').onclick = () => { if (document.body.classList.contains('focus-mode')) togglePanels(); };
  // «Acomodo» en la barra de la izquierda: si ya estás ahí, abre o cierra el panel de diseños.
  const rail = document.querySelector('.rail-btn[data-view=nest]');
  rail.addEventListener('click', () => { if (document.body.dataset.view === 'nest' && rail.classList.contains('active') && rail.__wasActive) leftPanel(document.body.classList.contains('left-off')); else if (document.body.classList.contains('left-off')) leftPanel(true); });
  rail.addEventListener('pointerdown', () => { rail.__wasActive = rail.classList.contains('active'); });
  let open = true; try { open = localStorage.getItem('lznest-left') !== '0'; } catch {}
  leftPanel(open);
  // Tarjetas de capas: se pliegan solas si no hay piezas con ese color; la flecha las abre o cierra a mano.
  for (const card of document.querySelectorAll('.op3')) card.querySelector('.op3-tog').onclick = () => card.classList.toggle(card.classList.contains('empty') ? 'open' : 'closed');
  // El punto de la pestaña Láser copia el estado de la conexión, para verlo desde Capas.
  const st = $('connDot').parentElement;
  const sync = () => { $('rtDot').className = 'rt-dot ' + [...st.classList].filter((c) => c !== 'conn-state').join(' '); };
  new MutationObserver(sync).observe(st, {attributes: true}); sync();
}
/** Paneles redimensionables (se recuerdan) y coordenadas junto al cursor. */
function initResizers() {
  const root = document.documentElement, KEY = 'lznest-panels';
  let w = {left: 270, right: 340}; try { w = {...w, ...JSON.parse(localStorage.getItem(KEY) || '{}')}; } catch {}
  const apply = () => { root.style.setProperty('--left-w', w.left + 'px'); root.style.setProperty('--right-w', w.right + 'px'); };
  apply();
  for (const side of ['left', 'right']) {
    const h = document.createElement('div'); h.className = `resizer ${side}`; h.setAttribute('role', 'separator'); h.setAttribute('aria-orientation', 'vertical'); h.title = 'Arrastra para cambiar el ancho del panel · doble clic: ancho original'; h.tabIndex = 0;
    document.querySelector(side === 'left' ? '.panel.left, #nestDock' : '.panel.right')?.append(h);
    h.addEventListener('pointerdown', (e) => {
      h.setPointerCapture(e.pointerId); const x0 = e.clientX, w0 = w[side];
      const move = (ev) => { const d = side === 'left' ? ev.clientX - x0 : x0 - ev.clientX; w[side] = Math.round(Math.min(side === 'left' ? 420 : 520, Math.max(side === 'left' ? 220 : 300, w0 + d))); apply(); };
      const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); try { localStorage.setItem(KEY, JSON.stringify(w)); } catch {} view.fit(); };
      h.addEventListener('pointermove', move); h.addEventListener('pointerup', up);
    });
    h.addEventListener('dblclick', () => { w[side] = side === 'left' ? 270 : 340; apply(); try { localStorage.setItem(KEY, JSON.stringify(w)); } catch {} view.fit(); });
    h.addEventListener('keydown', (e) => { if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return; const d = (e.key === 'ArrowRight' ? 10 : -10) * (side === 'left' ? 1 : -1); w[side] = Math.min(side === 'left' ? 420 : 520, Math.max(side === 'left' ? 220 : 300, w[side] + d)); apply(); try { localStorage.setItem(KEY, JSON.stringify(w)); } catch {} });
  }
  const wrap = $('canvasWrap'), tip = document.createElement('div'); tip.id = 'cursorTip'; tip.className = 'cursor-tip'; tip.hidden = true; wrap.append(tip);
  wrap.addEventListener('pointermove', (e) => { const r = wrap.getBoundingClientRect(); tip.style.transform = `translate(${Math.min(e.clientX - r.left + 14, r.width - 150)}px, ${Math.min(e.clientY - r.top + 16, r.height - 28)}px)`; });
  wrap.addEventListener('pointerleave', () => { tip.hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'F11') { e.preventDefault(); toggleFullscreen(); } });
}
function initDrop() {
  const wrap = $('canvasWrap');
  const over = (e) => { e.preventDefault(); wrap.classList.add('drop'); };
  for (const target of [wrap, document.querySelector('.panel.left')]) {
    target.addEventListener('dragover', over);
    target.addEventListener('dragleave', () => wrap.classList.remove('drop'));
    target.addEventListener('drop', async (e) => {
      e.preventDefault(); wrap.classList.remove('drop');
      const partId = e.dataTransfer.getData('text/lz-part');
      if (partId && target === wrap) { placeFromTray(partId, view.clientToMm(e.clientX, e.clientY)); return; }
      if (e.dataTransfer.files.length) importFiles(window.lz ? await lz.files.readDropped(e.dataTransfer.files) : await readFilesInBrowser(e.dataTransfer.files));
    });
  }
}
/** Coloca a mano una copia (de la bandeja o nueva) donde se soltó. */
function placeFromTray(partId, mm) {
  if (S.nesting) return;
  commit();
  let inst = S.instances.find((i) => i.part === partId && i.sheet < 0);
  if (!inst) { inst = {id: uid('i'), part: partId, sheet: -1, x: 0, y: 0, rot: 0}; S.instances.push(inst); }
  inst.sheet = S.sheet; inst.x = mm[0] - S.settings.sheet.x; inst.y = mm[1] - S.settings.sheet.y;
  S.selection = new Set([inst.id]); refreshAll();
}

/** Pone los íconos (Lucide) en todo lo que tenga data-icon. */
function paintIcons(root = document) {
  for (const n of root.querySelectorAll('[data-icon]')) {
    if (n.querySelector(':scope > svg.ic')) continue;
    const d = ICONS[n.dataset.icon]; if (!d) continue;
    n.insertAdjacentHTML('afterbegin', `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`);
  }
}
async function boot() {
  paintIcons();
  if (FIBER) initFiberMode();
  else { $('swK40')?.classList.add('on'); if ($('swFiber')) $('swFiber').onclick = () => (lz.fiber ? lz.fiber.open() : toast('La ventana de la fibra se abre desde la app de escritorio.', 'info')); }
  // Pantalla de inicio con el logo: se desvanece en cuanto la app está lista (máximo ~1 s).
  setTimeout(() => { const sp = $('splash'); if (!sp) return; sp.classList.add('out'); setTimeout(() => sp.remove(), 500); }, 650);
  // Simulación en vivo del trabajo (solo dibujo: nunca habla con la máquina).
  // LZ Pro: nada flota sobre la mesa al empezar; la simulación queda como botón (una sola vez, luego manda lo que elijas)
  const v3SimDefault = () => { if (uiV3() && !S.settings.v3SimInit) { S.settings.v3SimInit = true; S.settings.liveSim = {...(S.settings.liveSim || {speed: 'auto'}), open: false}; saveSettings(); liveSim?.refresh?.(); } };
  v3SimDefault();
  liveSim = createLiveSim({
    host: $('canvasWrap'), settings: () => S.settings, save: saveSettings, fmtTime,
    icon: (n) => ICONS[n] ? `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>` : '',
    canRun: () => !FIBER && !S.nesting && !!document.getElementById('canvasWrap')?.offsetParent,
    build: async () => {
      if (!sheetInstances().length) return null;
      const bed = S.settings.bed;
      const job = await buildJob({bed, mode: 'cut', origin: rotaryOn() ? 'current' : 'home', profile: {board: S.settings.board, maxPower: S.settings.maxPower}, preview: true});
      const base = lastAnalysis || job.analysis, ratio = job.zoneRatio || 1;
      let analysis = base;
      if (ratio < 1 && lastAnalysis) {
        const rs = base.ops.find((o) => o.op.type === 'raster' && !o.empty);
        if (rs) analysis = {...base, seconds: base.seconds - rs.seconds * (1 - ratio), ops: base.ops.map((o) => (o === rs ? {...o, seconds: o.seconds * ratio} : o))};
      }
      paintZoneSaving(analysis.seconds, base.seconds - analysis.seconds, !!base.ops.find((o) => o.op.type === 'raster' && !o.empty && o.op.enabled) && S.settings.engraveZones !== false && !rotaryOn());
      return {job, analysis, bed};
    },
    onExpand: (job, analysis, bed) => openPreview({job, analysis, bed}),
    live: () => (liveOverride || machine?.live) || null,
  });
  initFields(); initTabs(); initDrop(); initNumbar();
  $('btnImport').onclick = pickFiles;
  $('btnReload').onclick = reloadDesigns;
  $('devFile').onchange = async () => { importFiles(await readFilesInBrowser($('devFile').files)); $('devFile').value = ''; };
  $('btnOpen').onclick = openProject;
  $('btnSave').onclick = () => saveProject(false);
  $('btnUndo').onclick = doUndo; $('btnRedo').onclick = doRedo;
  $('btnExport').onclick = exportSheetSVG;
  $('btnSettings').onclick = openSettings;
  $('btnFit').onclick = () => view.fit();
  $('btnNest').onclick = () => startNesting();
  $('btnStopNest').onclick = () => S.nesting?.stop();
  $('btnFill').onclick = fillSheet;
  $('btnCam').onclick = () => cameraToggle(); $('camToggle').onclick = () => cameraToggle(); $('camCalibrate').onclick = cameraCalibrate;
  $('camDevice').onchange = () => { S.settings.camera = {...camCal(), deviceId: $('camDevice').value}; saveSettings(); if (cam.on) cameraToggle(true); };
  $('camAlpha').value = S.settings.camAlpha || 0.85; $('camAlpha').oninput = () => { S.settings.camAlpha = Number($('camAlpha').value); saveSettings(); view.redraw(); };
  $('ordNew').onclick = () => orderDialog(); $('ordFilter').onchange = paintOrders; $('ordSearch').oninput = paintOrders;
  const quoteAndSave = async () => { const q = await quoteDialog(); if (q) orderDialog(null, q); };
  $('btnQuote').onclick = quoteAndSave;
  loadOrders();
  lz.app.onEmergency?.(() => { if (machine.busy) { machine.cancel(); toast('Paro con teclado: se pidió cancelar el trabajo. Usa el paro físico si la máquina no se detiene.', 'err', 10000); } });
  $('btnText').onclick = textDialog; $('btnShape').onclick = shapeDialog;
  for (const b of $('toolbar').querySelectorAll('[data-tool]')) b.onclick = () => setTool(b.dataset.tool);
  $('tbText').onclick = () => textDialog(); $('tbShapes').onclick = shapeDialog; $('tbFit').onclick = () => view.fit(); $('tbPanels').onclick = togglePanels;
  setTool('select');
  $('btnKeys').onclick = shortcutsSheet;
  initMenubar();
  $('btnRemote').onclick = remoteDialog;
  initLink(); paintLink();
  lz.remote?.onCmd(async (id, cmd) => { let r; try { r = await runRemote(cmd); } catch (e) { r = {ok: false, error: e.message}; } lz.remote.reply(id, r); });
  if (S.settings.remote?.on) applyRemote();
  $('stImport').onclick = pickFiles; $('stOpen').onclick = openProject; $('stText').onclick = () => textDialog();
  $('stBox').onclick = () => document.querySelector('.rail-btn[data-view="box"]')?.click();
  $('btnTheme').onclick = () => { S.settings.theme = S.settings.theme === 'light' ? 'dark' : 'light'; saveSettings(); applyTheme(); };
  applyTheme();
  $('btnShop').onclick = () => { S.settings.shopMode = !S.settings.shopMode; saveSettings(); applyShop(); };
  applyShop();
  if (!FIBER) $('btnProbeta').onclick = probetaDialog; $('btnQueue').onclick = startQueue; $('btnHistory').onclick = showHistory;
  paintMaterials(); paintMaint();
  $('btnPreview').onclick = $('btnPreview2').onclick = previewJob;
  initKerf();
  $('engraveParts').onchange = () => { if (rotaryOn()) { paintRotaryLock(); toast(ROTARY_LOCK_MSG, 'info', 5000); return; } S.settings.engraveParts = $('engraveParts').checked; saveSettings(); };
  $('lookSel').value = S.settings.look || 'auto';
  $('lookSel').onchange = () => { S.settings.look = $('lookSel').value; saveSettings(); view.redraw(); paintQuickMaterials(); };
  $('engraveZones').onchange = () => { if (rotaryOn()) { paintRotaryLock(); toast(ROTARY_LOCK_MSG, 'info', 5000); return; } S.settings.engraveZones = $('engraveZones').checked; saveSettings(); scheduleAnalysis(); };
  $('smartOrder').onchange = () => { S.settings.smartOrder = $('smartOrder').checked; saveSettings(); schedulePathStats(); };
  initPlanner();
  // Diseño: editor de vectores (se arma la primera vez que se abre).
  let studio = null;
  const getStudio = () => (studio ||= initStudio({lz, toast, modal, svgDpi: () => 96,
    sendToNest: async (files) => { shellRef.show('nest'); await importFiles(files); toast(`Diseño en el Acomodo (${files.length} archivo${files.length === 1 ? '' : 's'}). Acomódalo y pulsa Iniciar cuando estés listo (nada se envía solo).`, 'ok', 8000); }}));
  window.__lzstudio = () => getStudio()._();
  const shell = initShell({lz, toast, importDesigns: importFiles, busy: () => machine.busy || machine.uncertain, onShowNest: () => { view.redraw(); liveSim?.refresh(); paintResume(); }, onShowOrders: () => paintOrders(), onShowDesign: () => getStudio().show(), onFromBox: (n) => {
    showLaser();
    toast(`Box: ${n} hoja${n === 1 ? '' : 's'} lista${n === 1 ? '' : 's'} en el Acomodo, en su misma posición. Revisa y pulsa «Iniciar trabajo» (nada se envía solo).`, 'ok', 10000);
  }});
  shellRef = shell;
  shell.beforeInstall = () => Promise.all([lz.session.save(sessionText()), lz.prefs?.save(JSON.stringify(S.settings))]);
  // Desde Box: queda en la hoja y se abre la pestaña Máquina (no se envía nada solo).
  lz.app.onBeforeClose(async () => {
    if (machine.busy) {
      const r = await modal('Hay un trabajo en curso', [el('p', '', 'El conector sigue controlando la máquina aunque cierres la app. Si la cierras, no verás el avance ni podrás pausar desde aquí (el paro físico siempre funciona).')], [{label: 'Seguir en la app', value: 'no', kind: 'primary'}, {label: 'Cerrar de todos modos', value: 'yes'}]);
      if (r !== 'yes') return;
    }
    try { await lz.session.save(sessionText()); await lz.prefs?.save(JSON.stringify(S.settings)); } catch {}
    // Si hay una versión nueva descargada, se instala al cerrar y la app vuelve a abrir.
    // Nunca con la máquina trabajando o con su estado incierto.
    if (!machine.busy && !machine.uncertain && shell.updateReady && shell.updateKind !== 'code' && await shell.installNow()) return; // la de código se aplica sola al volver a abrir
    lz.app.close();
  });
  refreshAll();
  machine.probe().catch(() => {});
  // Ajustes guardados en archivo: si el almacenamiento interno se perdió, se recuperan de ahí.
  try {
    // Se queda la copia más reciente (el almacenamiento interno puede no alcanzar a guardarse si Windows cierra la app de golpe).
    const t = await lz.prefs?.load(), file = t ? JSON.parse(t) : null, local = localStorage.getItem(SETTINGS_KEY) ? S.settings : null;
    if (file && (!local || (file.savedAt || 0) > (local.savedAt || 0))) { S.settings = mergeSettings(file); ensureMaterials(); saveSettings(); paintFields(); machine.paint(); refreshAll(); applyTheme(); v3SimDefault(); }
    else saveSettings(); // crea o pone al día la copia en archivo
  } catch {}
  // Último trabajo: se abre solo (o se pregunta, según Ajustes). Solo se muestra; nunca se envía a la máquina.
  try {
    const prev = await lz.session.load();
    if (prev) {
      const d = JSON.parse(prev), mode = S.settings.openLast || 'auto';
      if (d.parts?.length && mode !== 'never') {
        const open = () => {
          load(prev);
          if (d.session?.path) { S.projectPath = d.session.path; rememberRecent(d.session.path); }
          S.dirty = !!d.session?.dirty; paintTitle();
        };
        if (mode === 'ask') {
          const r = await modal('Abrir el último trabajo', [el('p', '', `Se encontró el trabajo que tenías abierto (${d.parts.length} pieza${d.parts.length === 1 ? '' : 's'}). Abrirlo solo lo muestra en pantalla; no envía nada a la máquina.`)], [{label: 'Empezar de cero', value: 'no'}, {label: 'Abrir', value: 'yes', kind: 'primary'}]);
          if (r === 'yes') { open(); status('Último trabajo abierto.'); }
        } else {
          open();
          toast('Se abrió tu último trabajo. Nada se envía a la máquina hasta que lo pidas.', 'info', 6000, [{label: 'Empezar en blanco', run: newProject}]);
        }
      }
    }
  } catch (e) { logErr('sesion', e); }
  if (!FIBER) setupWizard().catch(() => {});
  if (innerHeight < 760) $('secSheet').open = false; // pantallas bajas: más lugar para la lista de diseños
  paintUndo();
}

/* ------------------------------------------------------------ Fibra (EZCAD2) · solo en la ventana «Fibra» */
let fiberPanel = null;
function fiberProfile() { return fiberMerge(S.settings.fiber?.profile); }
/** La hoja es el campo de la lente; con rotativo, el campo a lo largo del objeto y la vuelta completa alrededor. */
function applyFiberBed() {
  const p = fiberProfile(), H = p.rotary.enabled && p.rotary.objectDiameter > 0 ? Math.round(fiberCirc(p.rotary) * 100) / 100 : p.fieldSize;
  S.settings.bed = {width: p.fieldSize, height: H}; S.settings.sheet = {x: 0, y: 0, width: p.fieldSize, height: H};
}
async function fiberBuild() {
  const design = currentBedDesign(S.sheet, {forMachine: false});
  if (!design) throw Error('La hoja actual está vacía.');
  if (problems().size) throw Error('Hay piezas encimadas o fuera de la hoja. Corrígelas antes de marcar.');
  syncPlan(); for (const o of S.plan.operations) ensureFiberOp(o);
  return buildFiberJob({design, plan: S.plan, profile: fiberProfile(), name: `Hoja ${S.sheet + 1}`, imageSegments: makeImageSegments()});
}
/** Contorno para la luz roja: el del diseño; con rotativo, la franja que se marca en la línea central. */
function fiberFrameBox() {
  const d = currentBedDesign(S.sheet, {forMachine: false}); if (!d) return null;
  const p = fiberProfile();
  if (p.rotary.enabled) { const sp = Math.max(p.rotary.splitSize, 1); return {x: d.bbox.x, y: p.fieldSize / 2 - sp / 2, width: d.bbox.width, height: sp}; }
  return d.bbox;
}
let fiberSeq = 0;
async function fiberAnalyze(design, box, summary) {
  const seq = ++fiberSeq;
  syncPlan(); for (const o of S.plan.operations) ensureFiberOp(o);
  let ops;
  try { ops = await fiberOps({design, plan: S.plan, rotary: fiberProfile().rotary.enabled, imageSegments: makeImageSegments()}); }
  catch (e) { if (seq === fiberSeq) box.append(el('div', 'bad', e.message)); return; }
  if (seq !== fiberSeq) return;
  const p = fiberProfile(), secs = estimateOps(ops, p);
  lastAnalysis = null;
  for (const card of $('opList').children) {
    const o = ops.find((x) => x.id === card.dataset.op), meta = card.querySelector('.js-meta');
    if (meta) meta.textContent = o ? `${o.hatched.length ? `${o.hatched.length.toLocaleString('es-MX')} líneas de relleno` : ''}${o.hatched.length && o.lines.length ? ' · ' : ''}${o.lines.length ? `${o.lines.length} contornos` : ''} · ${fmtTime(estimateOps([o], p))}` : 'Sin elementos en esta hoja.';
  }
  const short = [['Tiempo estimado', fmtTime(secs)], ...(p.rotary.enabled ? [['Rotativo', `franjas de ${Math.max(p.rotary.splitSize, 0).toFixed(2)} mm`]] : [])];
  for (const [k, v] of short) { const d = el('div'); d.append(document.createTextNode(k + ': '), el('b', '', v)); summary.append(d); }
  const b = design.bbox;
  if (!p.rotary.enabled && (b.x < -1e-6 || b.y < -1e-6 || b.x + b.width > p.fieldSize + 1e-6 || b.y + b.height > p.fieldSize + 1e-6)) box.append(el('div', 'bad', `El diseño sale del campo de la lente (${p.fieldSize} mm).`));
  if (!ops.length) box.append(el('div', 'muted', 'No hay nada que marcar con las capas activas.'));
  paintIssues([]); paintReview();
}
/** Vista previa de la fibra: rellenos y contornos sobre el campo (y las franjas del rotativo). No envía nada. */
async function fiberPreview() {
  const design = currentBedDesign(S.sheet, {forMachine: false});
  if (!design) { toast('La hoja actual está vacía.', 'warn'); return; }
  syncPlan(); for (const o of S.plan.operations) ensureFiberOp(o);
  const p = fiberProfile();
  let ops;
  try { ops = await fiberOps({design, plan: S.plan, rotary: p.rotary.enabled, imageSegments: makeImageSegments()}); } catch (e) { toast(e.message, 'warn'); return; }
  const W = S.settings.bed.width, H = S.settings.bed.height, px = Math.min(760 / W, 560 / H);
  const c = document.createElement('canvas'); c.width = Math.round(W * px); c.height = Math.round(H * px); c.className = 'fib-preview';
  const g = c.getContext('2d'); g.fillStyle = '#f4f4f2'; g.fillRect(0, 0, c.width, c.height);
  const COL = {'op-grabado': '#111', 'op-marcado': '#2563eb', 'op-corte': '#dc2626'};
  g.lineWidth = 1;
  for (const o of ops) {
    g.strokeStyle = COL[o.id] || '#111'; g.beginPath();
    for (const [a, b2] of o.hatched) { g.moveTo(a[0] * px, a[1] * px); g.lineTo(b2[0] * px, b2[1] * px); }
    for (const l of o.lines) l.forEach(([x, y], i) => (i ? g.lineTo(x * px, y * px) : g.moveTo(x * px, y * px)));
    g.stroke();
  }
  let note = '';
  if (p.rotary.enabled && ops.length) {
    try { const sl = fiberSlice(ops, p.rotary, {centerY: p.fieldSize / 2}); g.strokeStyle = 'rgba(193,245,66,.9)'; g.setLineDash([4, 4]); for (const s2 of sl.slices) { g.beginPath(); g.moveTo(0, s2.from * px); g.lineTo(c.width, s2.from * px); g.stroke(); } g.setLineDash([]); note = ` · ${sl.slices.length} franjas de ${sl.split.toFixed(2)} mm`; } catch (e) { note = ' · ' + e.message; }
  }
  const secs = estimateOps(ops, p);
  await modal('Vista previa (fibra)', [c, el('p', 'note', `Tiempo estimado ${fmtTime(secs)}${note}. Negro = relleno del grabado, azul = marcado, rojo = corte. Nada se envía a la máquina.`)], [{label: 'Cerrar', value: 'ok', kind: 'primary'}]);
}
/** Marca como «solo K40» lo que no aplica a la fibra (se oculta con CSS en esta ventana). */
function initFiberMode() {
  document.body.classList.add('fiber'); document.title = 'LZ Nest · Fibra';
  $('swFiber')?.classList.add('on'); $('swK40') && ($('swK40').onclick = () => lz.fiber?.focusK40());
  $('machinePill').title = 'Estado del conector de la fibra';
  const hide = (n) => n?.classList.add('k40-only');
  for (const id of ['btnEngraveSettings', 'btnRotarySettings', 'matQuick', 'matNote', 'rtLaser', 'btnRemote', 'btnQueue', 'btnSimToggle', 'rotaryLockNote']) hide($(id));
  hide($('matSelect')?.closest('.mat-row'));
  for (const id of ['kerf', 'board', 'camDevice', 'maintBox']) hide($(id)?.closest('details'));
  for (const d of document.querySelectorAll('#blkMachine details')) if (/Celular/.test(d.querySelector('summary')?.textContent || '')) hide(d);
  $('btnProbeta').title = 'Prueba de matriz: potencia × frecuencia (o velocidad)';
  $('btnProbeta').onclick = () => matrixDialog({S, modal, toast, machine, profile: fiberProfile});
  S.settings.fiber = {...(S.settings.fiber || {}), profile: fiberMerge(S.settings.fiber?.profile)};
  applyFiberBed();
  fiberPanel = initFiberPanel({S, $, machine, toast, modal, commit, scheduleAnalysis, paintPlan,
    save: () => saveSettings(),
    onProfile: () => { applyFiberBed(); saveSettings(); problemCache.key = ''; view.fit(); refreshAll(); scheduleAnalysis(); machine.paint(); }});
  syncPlan(); for (const o of S.plan.operations) ensureFiberOp(o);
  fiberPanel.paint();
}

/* ------------------------------------------------------------ navegador (desarrollo y pruebas) */
async function readFilesInBrowser(list) {
  return Promise.all([...list].map((f) => new Promise((res) => {
    const r = new FileReader(), svg = /\.svg$/i.test(f.name);
    r.onload = () => res(svg ? {name: f.name, kind: 'svg', text: r.result} : {name: f.name, kind: 'image', dataUrl: r.result});
    r.onerror = () => res({name: f.name, error: 'No se pudo leer.'});
    svg ? r.readAsText(f) : r.readAsDataURL(f);
  })));
}
/** Sin Electron (pruebas en navegador): el servidor de desarrollo reenvía al conector. */
function devBridge() {
  const k40 = {
    async request(route, body) { try { const r = await fetch('/__k40' + route, {method: body === undefined ? 'GET' : 'POST', headers: {'Content-Type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body)}); return await r.json(); } catch { return {ok: false, status: 0, data: {error: 'El conector no está iniciado.'}, offline: true}; } },
    info: async () => ({installed: false, token: true, platform: 'browser'}), start: async () => ({ok: false, error: 'Solo en la app.'}), download: async () => {},
  };
  let session = null;
  return {k40, files: {openDesigns: async () => [], readDropped: async () => [], openProject: async () => null, saveProject: async () => 'prueba.lznest', exportSvg: async () => null},
    session: {save: async (t) => { session = t; }, load: async () => null}, app: {onBeforeClose() {}, close() {}, version: async () => 'dev'}};
}

window.__lznest = {runRemote, dlg: {termoBaseDialog, textDialog, openSettings, traceDialog, offsetDialog, arrayDialog, probetaDialog, quoteDialog, orderDialog, cameraCalibrate, cameraToggle}, S, paintSelection: () => paintSelection(), selBounds: () => selectionBounds(), importFiles, startNesting, buildJob, machine, applyRemote, offcuts, useOffcut, offcutAfterJob, toggleLock, seriesDialog, seriesTrackDialog, seriesAfterJob, activeRun, problems, view, pathStats: () => pathStats, serialize, load, copySelection, pasteClip, compensate: compensateCut, setLive: (v) => { liveOverride = v; }};
boot();
