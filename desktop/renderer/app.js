/**
 * LZ Nest — interfaz.
 * Importa diseños, los separa en piezas, los acomoda en la hoja y prepara el trabajo para la K40.
 */
import {importSVG, imageDesign, layersOf} from './lib/svg-import.js';
import {OP_TYPES, RESOLUTIONS, makeOperation, assignLayerDefault, compatibleTypes, analyzePlan, renderRaster, buildJobV2, pausesBefore} from './lib/job-ops.js';
import {splitDesign, makePart, bedDesign, identityPlacement, instanceBounds, instanceMatrix, pointInRing} from './parts.js';
import {interleave} from './job-extra.js';
import {runNesting, autoThreads} from './nesting.js';
import {createView} from './canvas.js';
import {createMachine} from './machine.js';
import {initShell} from './shell.js';

const $ = (id) => document.getElementById(id);
const lz = window.lz || devBridge();
const SETTINGS_KEY = 'lznest-settings-v1';
const DEFAULTS = {
  bed: {width: 400, height: 400},
  sheet: {width: 400, height: 400, x: 0, y: 0},
  spacing: 2, margin: 3, rotation: 90, precision: 0.5, time: 20, threads: 0, earlyStop: true, earlyStopSec: 8,
  useHoles: true, multiSheet: true, split: true, board: 'M2', maxPower: 100,
  rotary: {enabled: false, scale: 1, diameter: 0},
};
const mergeSettings = (v) => ({...DEFAULTS, ...v, bed: {...DEFAULTS.bed, ...v?.bed}, sheet: {...DEFAULTS.sheet, ...v?.sheet}, rotary: {...DEFAULTS.rotary, ...v?.rotary}});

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
  try { const v = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); if (v) return mergeSettings(v); } catch {}
  return structuredClone(DEFAULTS);
}
function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(S.settings)); } catch {} }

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
  autosaveTimer = setTimeout(() => lz.session.save(serialize()).catch(() => {}), 1500);
}

/* ------------------------------------------------------------ avisos */
function toast(text, kind = 'info', ms = 4200, actions = []) {
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = text;
  if (actions.length) {
    const row = document.createElement('div'); row.className = 'toast-actions';
    for (const a of actions) { const b = document.createElement('button'); b.className = 'btn'; b.textContent = a.label; b.onclick = () => { t.remove(); a.run(); }; row.append(b); }
    t.append(row);
  }
  $('toasts').append(t); setTimeout(() => t.remove(), ms);
}
function status(text, err = false) { const s = $('statusText'); s.textContent = text; s.classList.toggle('err', err); }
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
function problems() {
  const list = sheetInstances();
  const key = JSON.stringify([list.map((i) => [i.id, i.x, i.y, i.rot]), sheetBox().width, sheetBox().height]);
  if (key === problemCache.key) return problemCache.set;
  const bad = new Set(), sb = sheetBox();
  const data = list.map((i) => { const rings = placedRings(i); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const r of rings) for (const p of r) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); } return {i, rings, box: {x0, y0, x1, y1}}; });
  for (const d of data) if (d.box.x0 < -1e-6 || d.box.y0 < -1e-6 || d.box.x1 > sb.width + 1e-6 || d.box.y1 > sb.height + 1e-6) bad.add(d.i.id);
  const inMat = (p, rings) => rings.reduce((c, r) => pointInRing(p, r) ? !c : c, false);
  const cross = (a, b, c, d) => { const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); return o(a, b, c) * o(a, b, d) < -1e-9 && o(c, d, a) * o(c, d, b) < -1e-9; };
  for (let a = 0; a < data.length; a++) for (let b = a + 1; b < data.length; b++) {
    const A = data[a], B = data[b];
    if (A.box.x1 < B.box.x0 || B.box.x1 < A.box.x0 || A.box.y1 < B.box.y0 || B.box.y1 < A.box.y0) continue;
    let hitAB = A.rings.some((r) => r.some((p) => inMat(p, B.rings))) || B.rings.some((r) => r.some((p) => inMat(p, A.rings)));
    if (!hitAB) outer: for (const ra of A.rings) for (let i = 0; i < ra.length; i++) for (const rb of B.rings) for (let j = 0; j < rb.length; j++) if (cross(ra[i], ra[(i + 1) % ra.length], rb[j], rb[(j + 1) % rb.length])) { hitAB = true; break outer; }
    if (hitAB) { bad.add(A.i.id); bad.add(B.i.id); }
  }
  problemCache = {key, set: bad};
  return bad;
}

/* ------------------------------------------------------------ vista */
const view = createView($('view'), {
  bed: () => S.settings.bed,
  sheet: () => S.settings.sheet,
  margin: () => S.settings.margin,
  visibleInstances: () => sheetInstances(),
  part: geomOf,
  selection: () => S.selection,
  problems,
  head: () => machine?.head(),
  locked: () => !!S.nesting,
  select(ids) { S.selection = new Set(ids); paintSelection(); },
  toggleSelect(id) { S.selection.has(id) ? S.selection.delete(id) : S.selection.add(id); paintSelection(); },
  selectInRect(r, add) {
    const sb = sheetBox(), ids = add ? new Set(S.selection) : new Set();
    for (const i of sheetInstances()) { const b = instanceBounds(geomOf(i.part), i); if (b.x + sb.x >= r.x0 && b.y + sb.y >= r.y0 && b.x + b.width + sb.x <= r.x1 && b.y + b.height + sb.y <= r.y1) ids.add(i.id); }
    S.selection = ids; paintSelection();
  },
  beginChange() { commit(); },
  moveSelection(dx, dy) { for (const i of S.instances) if (S.selection.has(i.id)) { i.x += dx; i.y += dy; } paintSelection(); },
  endChange() { afterLayoutChange(); },
  onZoom: (z) => { $('zoomLabel').textContent = Math.round(z * 100 / 2) + '%'; },
  onCursor: (mm) => { $('cursorPos').textContent = mm ? `X ${fmt(mm[0])} · Y ${fmt(mm[1])} mm` : ''; },
});

/* ------------------------------------------------------------ importación */
async function importFiles(files) {
  if (S.nesting) return;
  const added = [];
  const keepLayout = sheetInstances(0).length === 0 && S.instances.length === 0;
  for (const f of files) {
    if (f.error) { toast(`${f.name}: ${f.error}`, 'err'); continue; }
    try {
      let design;
      if (f.kind === 'svg') design = importSVG(f.text, {DOMParser, name: f.name});
      else {
        const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(Error('No se pudo leer la imagen.')); im.src = f.dataUrl; });
        design = imageDesign({name: f.name, href: f.dataUrl, pixelWidth: img.naturalWidth, pixelHeight: img.naturalHeight});
      }
      for (const issue of design.issues) if (issue.level !== 'info') toast(`${f.name}: ${issue.message}`, issue.level === 'error' ? 'err' : 'warn', 7000);
      const pieces = splitDesign(design, {split: S.settings.split, name: f.name.replace(/\.[a-z]+$/i, '')});
      added.push({file: f.name, design, pieces});
    } catch (e) { toast(`${f.name}: ${e.message}`, 'err', 7000); }
  }
  if (!added.length) return;
  commit();
  let placed = 0, tray = 0;
  for (const a of added) {
    // Las piezas conservan la posición del archivo si es lo primero que entra y cabe en la hoja.
    const fits = keepLayout && added.length === 1 && a.design.bbox.x >= -0.01 && a.design.bbox.y >= -0.01 && a.design.bbox.x + a.design.bbox.width <= sheetBox().width + 0.01 && a.design.bbox.y + a.design.bbox.height <= sheetBox().height + 0.01;
    for (const geom of a.pieces) {
      const part = {id: uid('p'), name: geom.name, file: a.file, rotate: true, geom};
      S.parts.push(part); partById.set(part.id, part);
      const inst = {id: uid('i'), part: part.id, sheet: -1, x: 0, y: 0, rot: 0};
      if (fits) { inst.sheet = 0; inst.x = geom.center[0]; inst.y = geom.center[1]; placed++; } else tray++;
      S.instances.push(inst);
    }
  }
  for (const layer of projectLayers()) if (!(layer.key in S.plan.assignment)) assignLayerDefault(S.plan, layer);
  refreshAll();
  const n = added.reduce((s, a) => s + a.pieces.length, 0);
  status(`${n} pieza${n === 1 ? '' : 's'} importada${n === 1 ? '' : 's'}${placed ? ' en su posición del archivo' : ''}.`);
  if (tray) toast(`${tray} pieza${tray === 1 ? '' : 's'} en la bandeja. Pulsa Acomodar para colocarlas.`, 'info');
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
  add(dOf(geom.rings), 'none', 'rgba(255,255,255,.08)');
  for (const e of geom.elements) if (e.stroke) add(e.subpaths.map((s) => 'M' + s.points.map((p) => `${(p[0] * k).toFixed(2)} ${(p[1] * k).toFixed(2)}`).join('L') + (s.closed ? 'Z' : '')).join(''), /^#[0-9a-f]{6}$/.test(e.stroke.color) ? (e.stroke.color === '#000000' ? '#cfd6df' : e.stroke.color) : '#ccc', 'none');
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
    rot.append(rc, document.createTextNode('girar'));
    const x = el('button', 'x', '✕'); x.title = 'Quitar pieza'; x.onclick = () => removePart(p.id);
    ctl.append(document.createTextNode('copias'), copies, rot, x);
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
    b.append(document.createTextNode(`Hoja ${k + 1}`), el('small', '', `${sheetInstances(k).length} piezas`));
    b.onclick = () => { S.sheet = k; S.selection.clear(); refreshAll(); };
    tabs.append(b);
  }
  const tray = S.instances.filter((i) => i.sheet < 0).length;
  $('trayBanner').hidden = !tray || !!S.nesting;
  $('trayBanner').textContent = `${tray} pieza${tray === 1 ? '' : 's'} sin colocar · pulsa Acomodar o arrastra una pieza de la lista a la hoja`;
}
function paintSelection() {
  const n = S.selection.size;
  $('selInfo').textContent = n ? `${n} seleccionada${n === 1 ? '' : 's'} · R gira 90° · [ ] giran 15° · flechas mueven · Supr quita · Ctrl+D duplica` : `${sheetInstances().length} piezas en la hoja`;
  view.redraw();
  paintPartsSel();
}
function paintPartsSel() {
  const selParts = new Set([...S.selection].map((id) => S.instances.find((i) => i.id === id)?.part));
  for (const row of $('partList').children) row.classList.toggle('sel', selParts.has(row.dataset.part));
}
function afterLayoutChange() { problemCache.key = ''; markDirty(); paintSheets(); paintSelection(); scheduleAnalysis(); }
function refreshAll() { problemCache.key = ''; paintParts(); paintSheets(); paintSelection(); paintPlan(); scheduleAnalysis(); paintTitle(); paintUndo(); }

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
function nudge(dx, dy) { if (!S.selection.size || S.nesting) return; commit(); for (const i of S.instances) if (S.selection.has(i.id)) { i.x += dx; i.y += dy; } afterLayoutChange(); }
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
window.addEventListener('keydown', (e) => {
  if ($('modal').open || document.querySelector('main.layout').hidden) return;
  const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName);
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); saveProject(e.shiftKey); return; }
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openProject(); return; }
  if (ctrl && e.key.toLowerCase() === 'i') { e.preventDefault(); pickFiles(); return; }
  if (typing) return;
  if (ctrl && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); return; }
  if (ctrl && e.key.toLowerCase() === 'y') { e.preventDefault(); doRedo(); return; }
  if (ctrl && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelection(); return; }
  if (ctrl && e.key.toLowerCase() === 'a') { e.preventDefault(); S.selection = new Set(sheetInstances().map((i) => i.id)); paintSelection(); return; }
  const step = e.shiftKey ? 10 : 1;
  switch (e.key) {
    case 'r': case 'R': rotateSelection(e.shiftKey ? -90 : 90); break;
    case '[': rotateSelection(-15); break;
    case ']': rotateSelection(15); break;
    case 'Delete': case 'Backspace': deleteSelection(); break;
    case 'ArrowLeft': nudge(-step, 0); break;
    case 'ArrowRight': nudge(step, 0); break;
    case 'ArrowUp': nudge(0, -step); break;
    case 'ArrowDown': nudge(0, step); break;
    case 'f': case 'F': view.fit(); break;
    case 'Escape': S.selection.clear(); paintSelection(); break;
    default: return;
  }
  e.preventDefault();
});

/* ------------------------------------------------------------ acomodo */
function nestItems({fill = null} = {}) {
  const s = S.settings, items = [];
  for (const p of S.parts) {
    const count = fill ? (p.id === fill.part ? fill.copies : 0) : S.instances.filter((i) => i.part === p.id).length;
    if (!count) continue;
    // Sin huecos: solo el contorno exterior (el anillo de mayor área).
    const rings = s.useHoles ? p.geom.rings : [p.geom.rings.reduce((a, r) => (Math.abs(area(r)) > Math.abs(area(a)) ? r : a), p.geom.rings[0])];
    items.push({key: p.id, rings, area: p.geom.area, rotate: p.rotate !== false, copies: count});
  }
  return items;
}
const area = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return a / 2; };

function startNesting({fill = null} = {}) {
  if (S.nesting) return;
  readNestFields();
  const s = S.settings;
  const items = nestItems({fill});
  if (!items.length) { toast('No hay piezas para acomodar. Importa un diseño primero.', 'warn'); return; }
  const input = {sheet: {width: s.sheet.width, height: s.sheet.height}, spacing: s.spacing, margin: s.margin, cell: s.precision,
    rotationStep: s.rotation, maxSheets: fill ? 1 : s.multiSheet ? 50 : 1, items};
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
    onDone({best: r, evaluations, reason, ms}) {
      S.nesting = null; view.setGhost(null);
      $('btnNest').hidden = false; $('btnStopNest').hidden = true; $('nestLive').hidden = true;
      if (reason.startsWith('error:')) { toast('El acomodo falló: ' + reason.slice(6), 'err'); refreshAll(); return; }
      if (!r) { toast('No se encontró acomodo.', 'warn'); refreshAll(); return; }
      applyNest(r, {fill});
      const res = $('nestResult'); res.hidden = false; res.replaceChildren();
      const lines = [
        ['Aprovechamiento', Math.round(r.usage * 100) + '% (sobre el área usada)'],
        ['Hojas', String(r.sheets)],
        ['Colocadas', `${total - r.unplaced} de ${total}${fill ? ' (llenado)' : ''}`],
        ['Parte usada de la última hoja', r.used ? `${fmt(r.used.width)} × ${fmt(r.used.height)} mm` : '—'],
        ['Búsqueda', `${evaluations.toLocaleString('es')} pruebas en ${(ms / 1000).toFixed(1)} s${reason === 'stopped' ? ' (detenida)' : ''}`],
      ];
      for (const [k, v] of lines) { const d = el('div'); d.append(document.createTextNode(k + ': '), el('b', '', v)); res.append(d); }
      if (r.unplaced && !fill) toast(`${r.unplaced} pieza${r.unplaced === 1 ? '' : 's'} no caben en la hoja (más grandes que la hoja o sin hojas extra). Quedan en la bandeja.`, 'warn', 8000);
      status(`Acomodo listo: ${Math.round(r.usage * 100)}% de aprovechamiento.`);
    },
  });
  S.nesting = run;
  status(`Acomodando ${total} piezas en ${run.threads} hilo${run.threads === 1 ? '' : 's'}…`);
}
function applyNest(r, {fill}) {
  commit();
  if (fill) {
    // Llenar: se reemplazan las piezas de la hoja actual por el llenado.
    S.instances = S.instances.filter((i) => i.sheet !== S.sheet);
    for (const p of r.placements) S.instances.push({id: uid('i'), part: p.key, sheet: S.sheet, x: p.x, y: p.y, rot: p.deg});
  } else {
    const byPart = new Map();
    for (const i of S.instances) { if (!byPart.has(i.part)) byPart.set(i.part, []); byPart.get(i.part).push(i); }
    const next = [];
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
function paintRotary() {
  const r = S.settings.rotary;
  if (!$('rotaryBox')) return;
  $('rotaryBox').hidden = !r.enabled;
  const circ = r.diameter > 0 ? Math.PI * r.diameter : 0;
  $('rotaryNote').textContent = (circ ? `Circunferencia: ${fmt(circ)} mm. ` : '') + `El eje Y se multiplica por ${r.scale}: 10 mm en el objeto = ${fmt(10 * r.scale, 2)} mm de motor. Sin Home: desbloquea el riel, coloca cabezal y objeto a mano y usa la posición actual como origen. Baja la velocidad de grabado si el objeto patina.`;
  $('rotaryBadge').hidden = !r.enabled;
  $('rotaryBadge').textContent = `ROTATIVO · Y × ${r.scale}`;
  if (r.enabled) $('origin').value = 'current';
  machine?.paint();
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
  for (const layer of projectLayers()) if (!(layer.key in S.plan.assignment)) assignLayerDefault(S.plan, layer);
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
  $('rotaryOn').onchange = () => { S.settings.rotary.enabled = $('rotaryOn').checked; saveSettings(); paintRotary(); scheduleAnalysis(); };
  $('btnRotaryTest').onclick = addRotaryTest;
  $('btnRotarySheet').onclick = rotarySheet;
  $('btnRotaryCalc').onclick = rotaryCalc;
  const th = $('threads'); th.replaceChildren(new Option(`Auto (${autoThreads()})`, '0'), ...Array.from({length: 8}, (_, i) => new Option(String(i + 1), String(i + 1))));
  $('optSplit').onchange = () => { S.settings.split = $('optSplit').checked; saveSettings(); };
  $('board').addEventListener('change', () => { S.settings.board = $('board').value; saveSettings(); paintPlan(); scheduleAnalysis(); });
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
  paintRotary();
}

/* ------------------------------------------------------------ operaciones */
function paintPlan() {
  const layers = projectLayers(), plan = S.plan, ops = plan.operations;
  const table = $('layerTable'); table.replaceChildren();
  if (!layers.length) table.append(el('p', 'note', 'Importa un diseño para ver sus capas.'));
  for (const l of layers) {
    const row = el('div', 'layer');
    const sw = el('span', 'swatch' + (l.kind === 'image' ? ' img' : '')); if (l.kind !== 'image') sw.style.background = l.color;
    const label = el('div'); label.append(document.createTextNode(l.kind === 'image' ? 'Imágenes' : `${l.kind === 'fill' ? 'Relleno' : 'Trazo'} ${l.color}`), el('small', '', `${l.count} elemento${l.count === 1 ? '' : 's'}`));
    const sel = el('select');
    sel.append(new Option('No usar', ''));
    for (const t of compatibleTypes(l)) {
      const [type, outline] = t.split('-');
      for (const o of ops.filter((x) => x.type === type)) sel.append(new Option(`${o.name}${outline ? ' (contorno)' : ''}`, o.id + (outline ? ':outline' : '')));
    }
    sel.value = plan.assignment[l.key] || '';
    sel.onchange = () => { commit(); if (sel.value) plan.assignment[l.key] = sel.value; else delete plan.assignment[l.key]; scheduleAnalysis(); };
    row.append(sw, label, sel);
    table.append(row);
  }
  const list = $('opList'); list.replaceChildren();
  const m3 = S.settings.board === 'M3';
  ops.forEach((o, index) => {
    const card = el('div', 'op' + (o.enabled ? '' : ' off')); card.dataset.op = o.id;
    const head = el('div', 'op-head');
    const en = el('input'); en.type = 'checkbox'; en.checked = o.enabled; en.title = 'Activar'; en.onchange = () => { commit(); o.enabled = en.checked; card.classList.toggle('off', !o.enabled); scheduleAnalysis(); };
    const name = el('input'); name.type = 'text'; name.value = o.name; name.onchange = () => { commit(); o.name = name.value.slice(0, 40) || OP_TYPES[o.type].label; paintPlan(); };
    const del = el('button', 'del', '✕'); del.title = 'Quitar operación'; del.onclick = () => { commit(); S.plan.operations = ops.filter((x) => x !== o); for (const [k, v] of Object.entries(plan.assignment)) if (String(v).replace(/:outline$/, '') === o.id) delete plan.assignment[k]; paintPlan(); scheduleAnalysis(); };
    head.append(en, name, el('span', 'kind', OP_TYPES[o.type].short), del);
    const grid = el('div', 'grid3');
    const num = (label, key, min, max, step) => { const l = el('label', '', label); const i = el('input'); i.type = 'number'; i.min = min; i.max = max; i.step = step; i.value = o[key]; i.onchange = () => { const v = Number(i.value); if (!(v >= min && v <= max)) { i.setAttribute('aria-invalid', 'true'); return; } i.removeAttribute('aria-invalid'); commit(); o[key] = key === 'passes' ? Math.round(v) : v; scheduleAnalysis(); }; l.append(i); return l; };
    const [lo, hi] = OP_TYPES[o.type].speed;
    grid.append(num('Velocidad mm/s', 'speed', lo, hi, 1), num('Pasadas', 'passes', 1, 10, 1));
    if (m3) grid.append(num('Potencia %', 'power', 1, 100, 1));
    if (o.type === 'raster') {
      const res = el('label', '', 'Resolución'); const rs = el('select'); for (const r of RESOLUTIONS) rs.append(new Option(`${r.dpi} ppp`, String(r.step))); rs.value = String(o.step); rs.onchange = () => { commit(); o.step = Number(rs.value); scheduleAnalysis(); }; res.append(rs); grid.append(res);
      const chk = (label, key, title, def) => { const l = el('label', 'check small'); l.title = title; const c = el('input'); c.type = 'checkbox'; c.checked = o[key] ?? def; c.onchange = () => { commit(); o[key] = c.checked; }; l.append(c, document.createTextNode(label)); return l; };
      card.__extra = [chk('Barrido en ambos sentidos', 'bidirectional', 'Más rápido. Si ves líneas dentadas o dobles en bordes verticales, desmárcalo (barre siempre hacia el mismo lado).', true),
        chk('Intercalar pasadas', 'interleave', 'Con 2 o más pasadas, cada pasada se corre una fracción de línea: rellena el hueco entre líneas en vez de remarcar las mismas. Recomendado en rotativo.', false)];
      const dl = el('label', '', 'Tramado'); const ds = el('select'); for (const [v, t] of [['auto', 'Automático'], ['threshold', 'Umbral'], ['floyd', 'Difusión']]) ds.append(new Option(t, v)); ds.value = o.dither; ds.onchange = () => { commit(); o.dither = ds.value; }; dl.append(ds); grid.append(dl);
    }
    const pl = el('label', '', 'Pausa antes'); const ps = el('select'); for (const [v, t] of [['auto', 'Automática'], ['yes', 'Sí'], ['no', 'No']]) ps.append(new Option(t, v));
    ps.value = typeof o.pauseBefore === 'boolean' ? (o.pauseBefore ? 'yes' : 'no') : 'auto'; ps.onchange = () => { commit(); o.pauseBefore = ps.value === 'auto' ? null : ps.value === 'yes'; scheduleAnalysis(); }; pl.append(ps); grid.append(pl);
    const up = el('button', 'btn icon', '↑'); up.title = 'Subir'; up.disabled = index === 0; up.onclick = () => { commit(); ops.splice(index - 1, 0, ops.splice(index, 1)[0]); paintPlan(); scheduleAnalysis(); };
    const order = el('label', '', 'Orden'); order.append(up); grid.append(order);
    card.append(head, grid, ...(card.__extra || []), el('div', 'meta js-meta', ''));
    list.append(card);
  });
}
$('btnAddOp').onclick = () => { commit(); S.plan.operations.push(makeOperation($('newOpType').value)); paintPlan(); };

/* ------------------------------------------------------------ análisis de la hoja */
let analysisTimer = null, lastAnalysis = null;
function scheduleAnalysis() { clearTimeout(analysisTimer); analysisTimer = setTimeout(analyzeSheet, 350); }
function currentBedDesign(k = S.sheet, {forMachine = true} = {}) {
  const insts = sheetInstances(k);
  if (!insts.length) return null;
  const parts = new Map(S.parts.map((p) => [p.id, p.geom]));
  return bedDesign(parts, insts, {offset: [S.settings.sheet.x, S.settings.sheet.y], scaleY: forMachine && rotaryOn() ? S.settings.rotary.scale : 1, name: `${S.projectPath ? S.projectPath.split(/[\\/]/).pop().replace(/\.lznest$/, '') : 'LZ Nest'} · hoja ${k + 1}`});
}
function analyzeSheet() {
  const box = $('estimate'), summary = $('jobSummary');
  box.replaceChildren(); summary.replaceChildren();
  const design = currentBedDesign();
  if (!design) { box.append(el('div', 'muted', 'La hoja actual está vacía.')); summary.append(el('div', '', 'La hoja actual está vacía.')); lastAnalysis = null; return; }
  let a;
  try { a = analyzePlan(design, identityPlacement(design), S.plan, S.settings.bed); }
  catch (e) { box.append(el('div', 'bad', e.message)); return; }
  lastAnalysis = a;
  for (const card of $('opList').children) {
    const o = a.ops.find((x) => x.op.id === card.dataset.op), meta = card.querySelector('.js-meta');
    if (!o || !meta) continue;
    meta.textContent = o.empty ? 'Sin elementos en esta hoja.' : `${o.op.type === 'raster' ? `${o.data.pixels.widthPx} × ${o.data.pixels.heightPx} px` : `${o.data.paths.length} trayectorias · ${fmt(o.data.lengthMm / 1000, 2)} m`} · ≈ ${fmtTime(o.seconds)}`;
  }
  const bad = problems();
  const lines = [['Tiempo mínimo estimado', fmtTime(a.seconds)], ['Piezas', String(sheetInstances().length)]];
  for (const [k, v] of lines) { const d = el('div'); d.append(document.createTextNode(k + ': '), el('b', '', v)); box.append(d); summary.append(d.cloneNode(true)); }
  if (bad.size) { const d = el('div', 'warn', `${bad.size} pieza${bad.size === 1 ? '' : 's'} encimada${bad.size === 1 ? '' : 's'} o fuera de la hoja (en rojo).`); box.append(d); summary.append(d.cloneNode(true)); }
  for (const p of a.problems) { box.append(el('div', 'bad', p)); summary.append(el('div', 'bad', p)); }
  for (const w of a.warnings) box.append(el('div', 'warn', w));
}

/* ------------------------------------------------------------ trabajo para la máquina */
async function buildJob({bed, mode, origin, profile}) {
  const design = currentBedDesign();
  if (!design) throw Error('La hoja actual está vacía.');
  const rot = S.settings.rotary;
  if (rot.enabled) {
    if (origin !== 'current') throw Error('Con rotativo usa «Posición actual» como origen (Home no sirve: el eje Y mueve el rodillo).');
    const flat = currentBedDesign(S.sheet, {forMachine: false});
    if (rot.diameter > 0 && flat.bbox.height > Math.PI * rot.diameter + 0.01) throw Error(`El diseño mide ${fmt(flat.bbox.height)} mm de alto y la circunferencia del objeto es ${fmt(Math.PI * rot.diameter)} mm: se encimaría al dar la vuelta.`);
  }
  if (problems().size) throw Error('Hay piezas encimadas o fuera de la hoja. Corrígelas (o vuelve a acomodar) antes de enviar.');
  const sb = S.settings.sheet;
  if (origin === 'home' && (sb.x + sb.width > bed.width + 1e-6 || sb.y + sb.height > bed.height + 1e-6)) throw Error(`La hoja (${fmt(sb.x + sb.width)} × ${fmt(sb.y + sb.height)} mm desde Home) no cabe en la cama del conector (${bed.width} × ${bed.height} mm).`);
  const placement = identityPlacement(design);
  const a = analyzePlan(design, placement, S.plan, bed);
  if (a.problems.length) throw Error(a.problems[0]);
  const active = a.ops.filter((o) => o.op.enabled && !o.empty);
  if (profile.board === 'M3') for (const o of active) if (!(o.op.power >= 1 && o.op.power <= 100)) throw Error(`${o.op.name}: potencia entre 1 y 100 %.`);
  const renders = new Map();
  for (const o of active) if (o.op.type === 'raster') renders.set(o.op.id, await renderRaster(o.data.area, o.op));
  const job = await buildJobV2({design, placement, plan: S.plan, bed, name: design.name, profile: {board: profile.board, maxPower: profile.maxPower}}, a, renders);
  interleave(job, active.filter((o) => o.op.type !== 'raster' || renders.get(o.op.id)?.sweep.burnPixels));
  job.summarySeconds = a.seconds;
  job.summary = {pieces: sheetInstances().length, ops: active.map((o) => ({name: o.op.name, type: o.op.type, speed: o.op.speed, passes: o.op.passes, power: o.op.power, interleave: o.op.type === 'raster' && !!o.op.interleave})), bounds: a.bounds, pauses: active.filter((o, i) => pausesBefore(o.op, i, profile.board, active[i - 1]?.op)).length};
  return job;
}
function describeJob(job, {origin, simulation, profile}) {
  const s = job.summary, list = el('ul');
  for (const o of s.ops) list.append(el('li', '', `${o.name}: ${o.speed} mm/s · ${o.passes} pasada${o.passes === 1 ? '' : 's'}${profile.board === 'M3' ? ` · ${o.power}%` : ''}`));
  const body = [
    el('p', '', `Hoja ${S.sheet + 1}: ${s.pieces} pieza${s.pieces === 1 ? '' : 's'} · ${fmt(s.bounds.width)} × ${fmt(s.bounds.height)} mm · tiempo mínimo ${fmtTime(job.summarySeconds)}.`),
    list,
    el('p', '', origin === 'home' ? `Hará Home y cortará desde X ${fmt(s.bounds.x)} · Y ${fmt(s.bounds.y)} mm.` : 'Empezará en la posición actual del cabezal (sin Home).'),
  ];
  if (S.settings.rotary.enabled) body.push(el('p', '', `Rotativo: eje Y × ${S.settings.rotary.scale}. Empieza donde dejaste el cabezal y el objeto.`));
  const inter = s.ops.filter((o) => o.interleave && o.passes > 1);
  if (inter.length) body.push(el('p', '', `${inter.map((o) => o.name).join(', ')}: ${inter.length === 1 ? 'pasadas intercaladas' : 'pasadas intercaladas'} (cada pasada se corre una fracción de línea).`));
  if (profile.board === 'M2' && s.pauses) body.push(el('p', 'warnbox', `Se pausará ${s.pauses} vez${s.pauses === 1 ? '' : 'es'} antes del corte: sube la perilla de potencia y pulsa Continuar.`));
  if (simulation) body.push(el('p', 'warnbox', 'El conector está en SIMULACIÓN: no se abrirá el USB.'));
  else body.push(el('p', 'warnbox', 'El láser se encenderá. Ten la tapa cerrada, el extractor y el agua funcionando y la mano cerca del paro.'));
  return {title: 'Iniciar trabajo', body};
}

/* ------------------------------------------------------------ máquina */
const machine = createMachine({
  api: lz.k40, $, buildJob, describeJob, toast, rotary: rotaryOn,
  confirm: async ({title, body}) => (await modal(title, body, [{label: 'No enviar', value: 'no'}, {label: 'Iniciar', value: 'yes', kind: 'primary'}])) === 'yes',
  onChange: () => view.redraw(),
});

/* ------------------------------------------------------------ archivos */
function serialize() {
  return JSON.stringify({app: 'lz-nest', version: 1, settings: S.settings, parts: S.parts, instances: S.instances, plan: S.plan, sheet: S.sheet});
}
function load(text) {
  const d = JSON.parse(text);
  if (d.app !== 'lz-nest' || !Array.isArray(d.parts) || !Array.isArray(d.instances)) throw Error('No es un proyecto de LZ Nest.');
  for (const p of d.parts) if (!p.geom || !Array.isArray(p.geom.rings) || !Array.isArray(p.geom.elements)) throw Error('El proyecto está dañado.');
  S.settings = mergeSettings(d.settings);
  S.parts = d.parts; S.instances = d.instances; S.plan = d.plan || {operations: [], assignment: {}}; S.sheet = d.sheet || 0;
  S.selection.clear(); reindex(); undo.length = 0; redo.length = 0;
  saveSettings(); paintFields(); machine.paint(); refreshAll(); view.fit();
}
async function saveProject(saveAs = false) {
  try {
    const target = await lz.files.saveProject(serialize(), S.projectPath, saveAs);
    if (!target) return;
    S.projectPath = target; S.dirty = false; paintTitle(); toast('Proyecto guardado en esta computadora.', 'ok');
  } catch (e) { toast('No se pudo guardar: ' + e.message, 'err'); }
}
async function openProject() {
  if (S.nesting) return;
  const r = await lz.files.openProject();
  if (!r) return;
  try { load(r.text); S.projectPath = r.path; S.dirty = false; paintTitle(); status('Proyecto abierto. Nada se envía a la máquina hasta que lo pidas.'); }
  catch (e) { toast(e.message, 'err'); }
}
function paintTitle() { $('projectName').textContent = (S.projectPath ? S.projectPath.split(/[\\/]/).pop() : 'Proyecto sin guardar') + (S.dirty ? ' •' : ''); }
async function pickFiles() { if (window.lz) importFiles(await lz.files.openDesigns()); else $('devFile').click(); }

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

/* ------------------------------------------------------------ ajustes */
async function openSettings() {
  const s = S.settings;
  const w = el('input'); w.type = 'number'; w.min = 50; w.max = 2500; w.value = s.bed.width;
  const h = el('input'); h.type = 'number'; h.min = 50; h.max = 2500; h.value = s.bed.height;
  const lw = el('label', '', 'Ancho del área de trabajo (mm)'); lw.append(w);
  const lh = el('label', '', 'Alto del área de trabajo (mm)'); lh.append(h);
  const grid = el('div', 'grid2'); grid.append(lw, lh);
  const conn = machine.machine?.bed;
  const body = [grid, el('p', 'note', 'Es el área que recorre tu láser desde Home (esquina superior izquierda). La K40 estándar de este taller es 400 × 400 mm.'),
    el('p', 'note', conn ? `El conector está configurado a ${conn.width} × ${conn.height} mm: los trabajos se envían con esa medida y deben caber en ella.` : 'Al enviar, el trabajo debe caber en la cama configurada en el conector (400 × 400 mm por defecto).')];
  const r = await modal('Ajustes de la máquina', body, [{label: 'Cancelar', value: 'no'}, {label: 'Guardar', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return;
  const W = Number(w.value), H = Number(h.value);
  if (!(W >= 50 && W <= 2500 && H >= 50 && H <= 2500)) { toast('Medidas entre 50 y 2500 mm.', 'warn'); return; }
  s.bed = {width: W, height: H};
  if (s.sheet.x + s.sheet.width > W || s.sheet.y + s.sheet.height > H) toast('La hoja sale de la nueva área de trabajo: ajústala en Acomodo.', 'warn', 6000);
  saveSettings(); view.fit(); afterSettings();
}

/* ------------------------------------------------------------ arranque */
function initTabs() {
  for (const t of document.querySelectorAll('.tab')) t.onclick = () => {
    for (const x of document.querySelectorAll('.tab')) x.classList.toggle('active', x === t);
    for (const p of document.querySelectorAll('.tabpane')) p.classList.toggle('active', p.dataset.pane === t.dataset.tab);
    // Solo consulta: nunca conecta ni mueve.
    if (t.dataset.tab === 'machine') machine.probe().catch(() => {});
  };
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

async function boot() {
  initFields(); initTabs(); initDrop();
  $('btnImport').onclick = pickFiles;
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
  const shell = initShell({lz, toast, importDesigns: importFiles, busy: () => machine.busy, onShowNest: () => view.redraw()});
  shell.beforeInstall = () => lz.session.save(serialize());
  lz.app.onBeforeClose(async () => {
    if (machine.busy) {
      const r = await modal('Hay un trabajo en curso', [el('p', '', 'El conector sigue controlando la máquina aunque cierres la app. Si la cierras, no verás el avance ni podrás pausar desde aquí (el paro físico siempre funciona).')], [{label: 'Seguir en la app', value: 'no', kind: 'primary'}, {label: 'Cerrar de todos modos', value: 'yes'}]);
      if (r !== 'yes') return;
    }
    try { await lz.session.save(serialize()); } catch {}
    // Si hay una versión nueva descargada, se instala al cerrar y la app vuelve a abrir.
    if (!machine.busy && shell.updateReady && await shell.installNow()) return;
    lz.app.close();
  });
  refreshAll();
  machine.probe().catch(() => {});
  // Sesión anterior: se ofrece, nunca se ejecuta.
  try {
    const prev = await lz.session.load();
    if (prev) {
      const d = JSON.parse(prev);
      if (d.parts?.length) {
        const r = await modal('Recuperar la sesión anterior', [el('p', '', `Se encontró el trabajo que tenías abierto (${d.parts.length} pieza${d.parts.length === 1 ? '' : 's'}). Recuperarlo solo lo muestra en pantalla; no envía nada a la máquina.`)], [{label: 'Empezar de cero', value: 'no'}, {label: 'Recuperar', value: 'yes', kind: 'primary'}]);
        if (r === 'yes') { load(prev); status('Sesión recuperada.'); }
      }
    }
  } catch {}
  paintUndo();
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

window.__lznest = {S, importFiles, startNesting, buildJob, machine, problems, view, serialize, load};
boot();
