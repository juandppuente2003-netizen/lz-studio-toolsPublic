/**
 * LZ Nest · Diseño: editor de vectores dentro de la app (unidades en milímetros).
 * Herramientas básicas de dibujo y de CAD, buscatrazos, colores, texto con las fuentes de la PC,
 * vectorizar imágenes y herramientas de vinil/flock (separar colores, depilado, registro, encimados,
 * nombres en dos capas). Exporta SVG, PNG, JPG, PDF y DXF, y manda el diseño al Acomodo.
 */
import {ICONS} from '../vendor/icons.js';
import {P, itemRings, ringsToItem, solidRings, clipRings, offsetRegion, smoothRings, roundCorners, vectorize, textPath, WARPS, warpItem} from './geo.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const fmt = (n, d = 2) => (Number.isFinite(n) ? Number(n).toFixed(d).replace(/\.?0+$/, '') : '');
const ACCENT = '#ff793d', FOCUS = '#91cdff';
const icon = (name) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
const hex = (c) => (c && c.alpha > 0 ? c.toCSS(true) : null);
const LASER = [['#000000', 'Negro · grabado'], ['#ff0000', 'Rojo · corte'], ['#0000ff', 'Azul · marcado'], ['#ffffff', 'Blanco']];
const BASIC = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#00acc1', '#1e88e5', '#8e24aa', '#d81b60', '#6d4c41', '#757575', '#c0a062', '#b0b7bf'];
const BOARD_PRESETS = [['Cama K40 · 300 × 200', 300, 200], ['Cama 400 × 400', 400, 400], ['Carta · 216 × 279', 215.9, 279.4], ['A4 · 210 × 297', 210, 297], ['Gorra frente · 120 × 60', 120, 60], ['Termo · 230 × 100', 230, 100], ['Cuadrado 100 × 100', 100, 100]];

export function initStudio(ctx) {
  const {lz, toast, modal} = ctx;
  let ready = false;
  let pp, view, project, boardLayer, uiLayer;
  const doc = {name: 'Diseño sin título', path: null, w: 300, h: 200, dirty: false};
  const st = {tool: 'select', fill: '#000000', stroke: null, sw: 0.3, grid: false, gridSize: 10, snap: true, alignTo: 'sel', lastSwatch: null, panel: true};
  let sel = [];                 // elementos seleccionados (de primer nivel en su capa)
  let nodeSel = new Set();      // nodos seleccionados (herramienta Nodos)
  let undo = [], redo = [], clip = null;
  let fonts = null;

  /* ============================================================ arranque */
  function boot() {
    if (ready) return; ready = true;
    pp = new globalThis.paper.PaperScope();
    pp.setup($('dsCanvas'));
    globalThis.paper = pp; // geo.js usa paper global
    view = pp.view; project = pp.project;
    view.autoUpdate = true;
    boardLayer = project.activeLayer; boardLayer.name = '__board'; boardLayer.data = {board: true}; boardLayer.locked = true;
    uiLayer = new pp.Layer({name: '__ui', data: {ui: true}});
    paintIcons($('designview'));
    buildTools(); buildPanels(); buildMenubar(); wireTop(); wireCanvas(); wireKeys();
    new ResizeObserver(() => resize()).observe($('dsStage'));
    resize();
    restore();
  }
  function paintIcons(root) {
    for (const n of root.querySelectorAll('[data-icon]')) { if (n.querySelector(':scope > svg.ic')) continue; const d = ICONS[n.dataset.icon]; if (d) n.insertAdjacentHTML('afterbegin', icon(n.dataset.icon)); }
  }
  function resize() {
    const c = $('dsCanvas'), r = c.parentElement.getBoundingClientRect();
    const w = Math.max(50, r.width - 22), h = Math.max(50, r.height - 22 - 26);
    c.style.width = w + 'px'; c.style.height = h + 'px';
    view.viewSize = new pp.Size(w, h);
    drawRulers(); redraw();
  }

  /* ============================================================ documento, capas e historial */
  const userLayers = () => project.layers.filter((l) => l.data?.user);
  const activeLayer = () => { const a = project.activeLayer; return a?.data?.user ? a : userLayers().at(-1); };
  function newLayer(name, opts = {}) {
    const l = new pp.Layer({name: name || `Capa ${userLayers().length + 1}`, data: {user: true, color: opts.color || null}});
    l.insertBelow(uiLayer);
    l.activate();
    return l;
  }
  function ensureLayer() { if (!userLayers().length) newLayer('Capa 1'); const a = activeLayer(); if (a.locked || !a.visible) { toast(`La capa «${a.name}» está ${a.locked ? 'bloqueada' : 'oculta'}.`, 'warn'); return null; } a.activate(); return a; }
  function snapshot() {
    return JSON.stringify({w: doc.w, h: doc.h, active: userLayers().indexOf(activeLayer()), layers: userLayers().map((l) => ({name: l.name, visible: l.visible, locked: l.locked, data: l.data, json: l.exportJSON({asString: true})}))});
  }
  function loadSnapshot(text) {
    const s = JSON.parse(text);
    for (const l of userLayers()) l.remove();
    doc.w = s.w || doc.w; doc.h = s.h || doc.h;
    for (const L of s.layers || []) {
      const l = new pp.Layer({insert: false}); l.importJSON(L.json);
      l.name = L.name; l.data = {...(L.data || {}), user: true}; l.visible = L.visible !== false; l.locked = !!L.locked;
      project.addLayer(l); l.insertBelow(uiLayer);
    }
    if (!userLayers().length) newLayer('Capa 1');
    (userLayers()[s.active] || userLayers().at(-1)).activate();
    sel = []; nodeSel.clear();
    drawBoard(); paintAll();
  }
  let lastSnap = null;
  function commit(label) {
    const s = snapshot();
    if (s === lastSnap) return;
    if (lastSnap) { undo.push(lastSnap); if (undo.length > (s.length > 4e6 ? 15 : 80)) undo.shift(); }
    redo = []; lastSnap = s; doc.dirty = true; paintTitle(); scheduleAutosave();
    if (label) status(label);
    paintAll();
  }
  function doUndo() { if (!undo.length) return; redo.push(lastSnap); lastSnap = undo.pop(); loadSnapshot(lastSnap); doc.dirty = true; paintTitle(); scheduleAutosave(); }
  function doRedo() { if (!redo.length) return; undo.push(lastSnap); lastSnap = redo.pop(); loadSnapshot(lastSnap); doc.dirty = true; paintTitle(); scheduleAutosave(); }
  let autoT = 0;
  function scheduleAutosave() { clearTimeout(autoT); autoT = setTimeout(() => lz.studio?.autosave(docText()).catch(() => {}), 1500); }
  const docText = () => JSON.stringify({format: 'lz-diseno', version: 1, name: doc.name, path: doc.path, snapshot: snapshot(), saved: Date.now()});
  async function restore() {
    let t = null; try { t = await lz.studio?.loadAutosave(); } catch {}
    if (t) { try { const d = JSON.parse(t); doc.name = d.name || doc.name; doc.path = d.path || null; loadSnapshot(d.snapshot); lastSnap = snapshot(); fit(); paintTitle(); return; } catch {} }
    newLayer('Capa 1'); lastSnap = snapshot(); drawBoard(); fit(); paintAll();
  }
  function paintTitle() { $('dsDocName').textContent = doc.name + (doc.dirty ? ' •' : ''); }
  function status(t) { $('dsHint').textContent = t || ''; }

  /* ============================================================ vista: mesa, cuadrícula, reglas, zoom */
  function drawBoard() {
    boardLayer.removeChildren(); boardLayer.activate();
    const z = view.zoom;
    new pp.Path.Rectangle({point: [-4000, -4000], size: [8000 + doc.w, 8000 + doc.h], fillColor: getCss('--ds-out', '#2a313b')});
    new pp.Path.Rectangle({point: [0, 0], size: [doc.w, doc.h], fillColor: '#ffffff', shadowColor: new pp.Color(0, 0, 0, 0.35), shadowBlur: 12, shadowOffset: new pp.Point(0, 2 / z)});
    if (st.grid) {
      const g = st.gridSize, lw = 1 / z;
      const minor = g / 5 * z >= 6;
      for (let x = 0; x <= doc.w + 1e-6; x += minor ? g / 5 : g) { const major = Math.abs(x / g - Math.round(x / g)) < 1e-6; new pp.Path.Line({from: [x, 0], to: [x, doc.h], strokeColor: major ? '#c9d2dc' : '#eef1f4', strokeWidth: lw}); }
      for (let y = 0; y <= doc.h + 1e-6; y += minor ? g / 5 : g) { const major = Math.abs(y / g - Math.round(y / g)) < 1e-6; new pp.Path.Line({from: [0, y], to: [doc.w, y], strokeColor: major ? '#c9d2dc' : '#eef1f4', strokeWidth: lw}); }
    }
    new pp.Path.Rectangle({point: [0, 0], size: [doc.w, doc.h], strokeColor: '#9aa6b2', strokeWidth: 1 / z});
    (activeLayer() || boardLayer).activate();
    $('dsBoardSize').textContent = `${fmt(doc.w, 1)} × ${fmt(doc.h, 1)} mm`;
  }
  const getCss = (v, d) => getComputedStyle(document.body).getPropertyValue(v).trim() || d;
  function fit() {
    const vs = view.viewSize; const z = Math.min((vs.width - 60) / doc.w, (vs.height - 60) / doc.h);
    view.zoom = Math.max(0.05, z); view.center = new pp.Point(doc.w / 2, doc.h / 2);
    drawBoard(); drawRulers(); redraw();
  }
  function zoomAt(f, at) {
    const old = view.zoom, nz = Math.max(0.05, Math.min(400, old * f));
    const p = at || view.center; view.zoom = nz;
    view.center = view.center.add(p.subtract(view.center).multiply(1 - old / nz));
    drawBoard(); drawRulers(); redraw();
  }
  const pxPerMm = () => 96 / 25.4;
  function paintZoom() { $('dsZoom').textContent = `${Math.round(view.zoom / pxPerMm() * 100)}%`; }
  function drawRulers() {
    if (!view) return;
    paintZoom();
    for (const [id, horiz] of [['dsRulerX', true], ['dsRulerY', false]]) {
      const c = $(id), r = c.getBoundingClientRect(), dpr = devicePixelRatio || 1;
      c.width = Math.max(1, r.width * dpr); c.height = Math.max(1, r.height * dpr);
      const g = c.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, r.width, r.height);
      g.fillStyle = getCss('--ds-ruler', '#1b2129'); g.fillRect(0, 0, r.width, r.height);
      g.strokeStyle = getCss('--ds-tick', '#6b7785'); g.fillStyle = getCss('--ds-ticktext', '#9aa6b2'); g.font = '10px Inter, sans-serif'; g.lineWidth = 1;
      const z = view.zoom, steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]; const major = steps.find((s) => s * z >= 60) || 1000; const minor = major / (major % 5 === 0 ? 5 : 2);
      const len = horiz ? r.width : r.height;
      const toProj = (px) => (horiz ? view.viewToProject(new pp.Point(px, 0)).x : view.viewToProject(new pp.Point(0, px)).y);
      const a = toProj(0), b = toProj(len);
      for (let v = Math.floor(a / minor) * minor; v <= b; v += minor) {
        const px = horiz ? view.projectToView(new pp.Point(v, 0)).x : view.projectToView(new pp.Point(0, v)).y;
        const isMaj = Math.abs(v / major - Math.round(v / major)) < 1e-6, t = isMaj ? 9 : 4;
        g.beginPath();
        if (horiz) { g.moveTo(px + 0.5, 22); g.lineTo(px + 0.5, 22 - t); } else { g.moveTo(22, px + 0.5); g.lineTo(22 - t, px + 0.5); }
        g.stroke();
        if (isMaj) { if (horiz) g.fillText(String(Math.round(v)), px + 3, 10); else { g.save(); g.translate(10, px - 3); g.rotate(-Math.PI / 2); g.fillText(String(Math.round(v)), 0, 0); g.restore(); } }
      }
      if (cursor) { const px = horiz ? view.projectToView(cursor).x : view.projectToView(cursor).y; g.strokeStyle = ACCENT; g.beginPath(); if (horiz) { g.moveTo(px + 0.5, 0); g.lineTo(px + 0.5, 22); } else { g.moveTo(0, px + 0.5); g.lineTo(22, px + 0.5); } g.stroke(); }
    }
  }

  /* ============================================================ selección y dibujo de ayudas */
  const isUserItem = (it) => !!it && it.layer?.data?.user;
  const topOf = (it) => { while (it && it.parent && !(it.parent instanceof pp.Layer)) it = it.parent; return it; };
  const editable = (it) => isUserItem(it) && it.layer.visible && !it.layer.locked && !it.locked && it.visible;
  function selBounds(items = sel) {
    let b = null; for (const it of items) { const r = it.strokeBounds && it.strokeWidth ? it.strokeBounds : it.bounds; b = b ? b.unite(r) : r.clone(); } return b;
  }
  function setSel(items) { sel = [...new Set(items.filter(Boolean))]; nodeSel.clear(); paintAll(); }
  function hitItem(pt, {deep = false} = {}) {
    const tol = 5 / view.zoom;
    const res = project.hitTest(pt, {fill: true, stroke: true, segments: true, curves: true, tolerance: tol, match: (r) => editable(r.item)});
    if (res) return deep ? res : {item: topOf(res.item), res};
    // Texto y fotos: también al hacer clic dentro de su caja.
    for (const l of [...userLayers()].reverse()) {
      if (!l.visible || l.locked) continue;
      for (const it of [...l.children].reverse()) if ((it.data?.text || it instanceof pp.Raster) && it.visible && !it.locked && it.bounds.contains(pt)) return {item: it};
    }
    return null;
  }
  function redraw() {
    if (!uiLayer) return;
    uiLayer.removeChildren(); uiLayer.activate();
    const z = view.zoom, px = (n) => n / z;
    // capa de color: contorno fino de lo seleccionado
    for (const it of sel) {
      if (!it.parent) continue;
      const b = it.bounds;
      new pp.Path.Rectangle({rectangle: b, strokeColor: FOCUS, strokeWidth: px(1), dashArray: [px(3), px(3)]});
    }
    if (st.tool === 'node') drawNodes();
    else if (sel.length && st.tool === 'select') {
      const b = selBounds();
      if (b) {
        new pp.Path.Rectangle({rectangle: b, strokeColor: ACCENT, strokeWidth: px(1.2)});
        for (const h of handles(b)) {
          if (h.k === 'rot') { new pp.Path.Line({from: b.topCenter, to: h.p, strokeColor: ACCENT, strokeWidth: px(1)}); new pp.Path.Circle({center: h.p, radius: px(5), fillColor: '#fff', strokeColor: ACCENT, strokeWidth: px(1.5)}); }
          else new pp.Path.Rectangle({point: h.p.subtract(px(4)), size: [px(8), px(8)], fillColor: '#fff', strokeColor: ACCENT, strokeWidth: px(1.5)});
        }
      }
    }
    if (overlay) overlay(z);
    (activeLayer() || boardLayer).activate();
  }
  let overlay = null; // dibujo temporal de la herramienta activa (pluma, marco, medida, imán)
  function handles(b) {
    const off = 22 / view.zoom;
    return [['nw', b.topLeft], ['n', b.topCenter], ['ne', b.topRight], ['e', b.rightCenter], ['se', b.bottomRight], ['s', b.bottomCenter], ['sw', b.bottomLeft], ['w', b.leftCenter], ['rot', b.topCenter.subtract(new pp.Point(0, off))]].map(([k, p]) => ({k, p}));
  }
  const pathsOf = (it) => (it instanceof pp.Path ? [it] : it.children ? it.children.flatMap(pathsOf) : []);
  function drawNodes() {
    const z = view.zoom, px = (n) => n / z;
    for (const it of sel) for (const p of pathsOf(it)) {
      const ol = p.clone({insert: true}); ol.fillColor = null; ol.strokeColor = FOCUS; ol.strokeWidth = px(1); ol.dashArray = null; ol.data = {};
      for (const s of p.segments) {
        const on = nodeSel.has(s);
        if (on || nodeSel.has(s.previous) || nodeSel.has(s.next)) for (const hnd of [s.handleIn, s.handleOut]) if (!hnd.isZero()) {
          const hp = s.point.add(hnd); new pp.Path.Line({from: s.point, to: hp, strokeColor: ACCENT, strokeWidth: px(1)}); new pp.Path.Circle({center: hp, radius: px(3.5), fillColor: '#fff', strokeColor: ACCENT, strokeWidth: px(1.2)});
        }
        new pp.Path.Rectangle({point: s.point.subtract(px(3.5)), size: [px(7), px(7)], fillColor: on ? ACCENT : '#fff', strokeColor: ACCENT, strokeWidth: px(1.2)});
      }
    }
  }

  /* ============================================================ imanes (CAD básico) */
  let snapPts = null;
  function collectSnaps(exclude = []) {
    const ex = new Set(exclude), pts = [];
    const add = (p, kind) => pts.push({p, kind});
    for (const [p, k] of [[[0, 0], 'esquina de la mesa'], [[doc.w, 0], 'esquina de la mesa'], [[0, doc.h], 'esquina de la mesa'], [[doc.w, doc.h], 'esquina de la mesa'], [[doc.w / 2, doc.h / 2], 'centro de la mesa'], [[doc.w / 2, 0], 'medio de la mesa'], [[doc.w / 2, doc.h], 'medio de la mesa'], [[0, doc.h / 2], 'medio de la mesa'], [[doc.w, doc.h / 2], 'medio de la mesa']]) add(new pp.Point(p), k);
    for (const l of userLayers()) {
      if (!l.visible) continue;
      for (const it of l.children) {
        if (ex.has(it) || !it.visible) continue;
        const b = it.bounds;
        for (const [p, k] of [[b.topLeft, 'esquina'], [b.topRight, 'esquina'], [b.bottomLeft, 'esquina'], [b.bottomRight, 'esquina'], [b.center, 'centro'], [b.topCenter, 'medio'], [b.bottomCenter, 'medio'], [b.leftCenter, 'medio'], [b.rightCenter, 'medio']]) add(p, k);
        let n = 0;
        for (const path of pathsOf(it)) {
          for (const c of path.curves) { if (n++ > 600) break; add(c.point1, 'punto'); if (c.isStraight()) add(c.getPointAt(c.length / 2), 'mitad'); }
          if (!path.closed && path.lastSegment) add(path.lastSegment.point, 'extremo');
          if (path.data?.shape?.type === 'ellipse' || path.data?.shape?.type === 'polygon') add(path.bounds.center, 'centro');
        }
      }
    }
    return pts;
  }
  function snapPoint(p, {exclude = [], noGrid = false} = {}) {
    let best = null; const thr = 7 / view.zoom;
    if (st.snap) {
      snapPts ||= collectSnaps(exclude);
      for (const s of snapPts) { const d = s.p.getDistance(p); if (d < thr && (!best || d < best.d)) best = {d, p: s.p, kind: s.kind}; }
    }
    if (!best && st.grid && !noGrid) { const g = st.gridSize / 5; const q = new pp.Point(Math.round(p.x / g) * g, Math.round(p.y / g) * g); if (q.getDistance(p) < thr * 1.4) best = {d: 0, p: q, kind: 'cuadrícula'}; }
    return best || {p, kind: null};
  }
  const snapMark = (s) => (z) => { if (!s?.kind) return; new pp.Path.Circle({center: s.p, radius: 5 / z, strokeColor: '#1fb57a', strokeWidth: 1.5 / z}); new pp.PointText({point: s.p.add(new pp.Point(8 / z, -8 / z)), content: s.kind, fillColor: '#1fb57a', fontSize: 11 / z, fontFamily: 'Inter, sans-serif'}); };
  const constrain = (from, to, step = 45) => { const v = to.subtract(from); const a = Math.round(v.angle / step) * step; return from.add(new pp.Point({length: v.length, angle: a})); };

  /* ============================================================ estilos */
  const applyDefaults = (it, kind) => {
    if (kind === 'line') { it.fillColor = null; it.strokeColor = st.stroke || '#000000'; it.strokeWidth = st.sw || 0.3; }
    else { it.fillColor = st.fill; it.strokeColor = st.stroke; it.strokeWidth = st.stroke ? st.sw : 0; }
    it.strokeJoin = 'round'; it.strokeCap = 'round';
  };
  function setFill(c) { st.fill = c; if (sel.length) { for (const it of sel) styleDeep(it, (p) => { p.fillColor = c; }); commit('Relleno cambiado'); } paintColors(); }
  function setStroke(c) { st.stroke = c; if (sel.length) { for (const it of sel) styleDeep(it, (p) => { p.strokeColor = c; if (c && !p.strokeWidth) p.strokeWidth = st.sw; }); commit('Contorno cambiado'); } paintColors(); }
  function setStrokeWidth(w) { st.sw = w; if (sel.length) { for (const it of sel) styleDeep(it, (p) => { p.strokeWidth = w; }); commit('Grosor cambiado'); } }
  function styleDeep(it, fn) { if (it instanceof pp.Group || it instanceof pp.Layer) it.children.forEach((c) => styleDeep(c, fn)); else if (!(it instanceof pp.Raster)) fn(it); }
  const firstStyled = (it) => (it instanceof pp.Group ? it.children.map(firstStyled).find(Boolean) : it instanceof pp.Raster ? null : it);

  /* ============================================================ herramientas */
  const TOOLS = [
    ['select', 'mouse-pointer-2', 'Selección (V): elegir, mover, escalar y girar', 'v'],
    ['node', 'spline-pointer', 'Nodos (A): editar puntos y curvas', 'a'],
    ['pen', 'pen-tool', 'Pluma (P): clic = esquina, arrastrar = curva, clic al inicio = cerrar', 'p'],
    ['pencil', 'pencil', 'Lápiz (N): dibujo a mano alzada suavizado', 'n'],
    ['line', 'minus', 'Línea (L): Mayús = ángulos de 15°', 'l'],
    ['rect', 'square', 'Rectángulo (R): Mayús = cuadrado, Alt = desde el centro', 'r'],
    ['ellipse', 'circle', 'Elipse (E): Mayús = círculo, Alt = desde el centro', 'e'],
    ['polygon', 'pentagon', 'Polígono: lados en la barra de arriba', ''],
    ['star', 'star', 'Estrella: puntas y radio interior en la barra de arriba', ''],
    ['text', 'type', 'Texto (T): clic para escribir con tus fuentes', 't'],
    ['eyedrop', 'pipette', 'Cuentagotas (I): copia el color de un objeto a lo seleccionado', 'i'],
    ['measure', 'ruler', 'Medir (M): distancia y ángulo', 'm'],
    ['hand', 'hand', 'Mano (H o barra espaciadora): mover la vista', 'h'],
    ['zoom', 'zoom-in', 'Zoom (Z): clic acerca, Alt+clic aleja', 'z'],
  ];
  const shapeOpts = {sides: 6, points: 5, inner: 0.5, radius: 0};
  function buildTools() {
    const bar = $('dsTools'); bar.replaceChildren();
    for (const [k, ic, title] of TOOLS) {
      const b = el('button', 'ds-tool'); b.type = 'button'; b.dataset.tool = k; b.title = title; b.setAttribute('aria-label', title.split(':')[0]);
      b.innerHTML = icon(ic); b.onclick = () => setTool(k); bar.append(b);
      if (['node', 'line', 'star', 'eyedrop'].includes(k)) bar.append(el('span', 'ds-tsep'));
    }
    const sw = el('div', 'ds-fs'); sw.id = 'dsToolSwatch'; sw.title = 'Relleno (atrás) y contorno (adelante). X intercambia.';
    sw.innerHTML = '<i class="f"></i><i class="s"></i>'; sw.onclick = () => { const f = st.fill; setFill(st.stroke); setStroke(f); };
    bar.append(el('span', 'ds-tsep'), sw);
    setTool('select');
  }
  function setTool(k) {
    if (st.tool === 'pen' && k !== 'pen') penFinish();
    st.tool = k; overlay = null;
    for (const b of document.querySelectorAll('.ds-tool')) b.classList.toggle('on', b.dataset.tool === k);
    $('dsCanvas').dataset.tool = k;
    status({select: 'Clic para elegir · arrastra para mover · tiradores para escalar · círculo de arriba para girar · Mayús = proporcional', node: 'Arrastra puntos y manijas · doble clic en una línea agrega punto · Supr borra puntos · Alt+clic = esquina/curva', pen: 'Clic = punto recto · arrastra = curva · clic en el primer punto cierra · Enter termina', pencil: 'Dibuja a mano; al soltar se suaviza. Termina cerca del inicio para cerrarlo', line: 'Arrastra · Mayús = cada 15° · luego escribe largo y ángulo arriba', rect: 'Arrastra · Mayús = cuadrado · Alt = desde el centro', ellipse: 'Arrastra · Mayús = círculo · Alt = desde el centro', polygon: 'Arrastra desde el centro', star: 'Arrastra desde el centro', text: 'Clic en la mesa para escribir', eyedrop: 'Clic en un objeto: su relleno y contorno pasan a lo seleccionado', measure: 'Arrastra para medir', hand: 'Arrastra para mover la vista', zoom: 'Clic acerca · Alt+clic aleja · arrastra un recuadro'}[k] || '');
    paintAll();
  }

  /* ---------- eventos del lienzo */
  let drag = null, spaceDown = false, cursor = null;
  function wireCanvas() {
    const c = $('dsCanvas');
    const evOf = (e) => { const r = c.getBoundingClientRect(); return {pt: view.viewToProject(new pp.Point(e.clientX - r.left, e.clientY - r.top)), shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey, button: e.button, raw: e, view: new pp.Point(e.clientX - r.left, e.clientY - r.top)}; };
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId); c.focus();
      const ev = evOf(e); snapPts = null;
      if (e.button === 1 || spaceDown || st.tool === 'hand') { drag = {pan: true, last: ev.view}; c.classList.add('panning'); return; }
      if (e.button !== 0) return;
      (TOOL[st.tool]?.down || (() => {}))(ev);
    });
    c.addEventListener('pointermove', (e) => {
      const ev = evOf(e); cursor = ev.pt;
      $('dsPos').textContent = `X ${fmt(ev.pt.x, 1)}  Y ${fmt(ev.pt.y, 1)} mm`;
      if (drag?.pan) { const d = ev.view.subtract(drag.last); drag.last = ev.view; view.center = view.center.subtract(d.divide(view.zoom)); drawRulers(); return; }
      if (e.buttons & 1) (TOOL[st.tool]?.drag || (() => {}))(ev); else (TOOL[st.tool]?.hover || (() => {}))(ev);
      drawRulers();
    });
    c.addEventListener('pointerup', (e) => {
      const ev = evOf(e);
      if (drag?.pan) { drag = null; c.classList.remove('panning'); return; }
      if (e.button === 0) (TOOL[st.tool]?.up || (() => {}))(ev);
      snapPts = null;
    });
    c.addEventListener('dblclick', (e) => (TOOL[st.tool]?.dbl || (() => {}))(evOf(e)));
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const ev = evOf(e);
      if (e.ctrlKey || e.metaKey || !e.shiftKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX) && !e.altKey) zoomAt(Math.pow(1.0015, -e.deltaY), ev.pt);
      else { view.center = view.center.add(new pp.Point(e.deltaX || e.deltaY, e.shiftKey ? 0 : e.deltaY).divide(view.zoom)); drawRulers(); }
    }, {passive: false});
    c.addEventListener('pointerleave', () => { cursor = null; drawRulers(); });
    c.addEventListener('contextmenu', (e) => { e.preventDefault(); contextMenu(e, evOf(e)); });
  }

  /* ---------- Selección */
  const TOOL = {};
  TOOL.select = {
    down(ev) {
      const b = sel.length ? selBounds() : null;
      if (b) for (const h of handles(b)) if (h.p.getDistance(ev.pt) < 8 / view.zoom) {
        const start = b.clone();
        if (h.k === 'rot') drag = {rot: true, c: b.center, a0: ev.pt.subtract(b.center).angle, applied: 0};
        else drag = {scale: h.k, start, anchor: anchorOf(start, h.k, ev.alt), cur: [1, 1]};
        return;
      }
      const hit = hitItem(ev.pt);
      if (hit) {
        if (ev.shift) setSel(sel.includes(hit.item) ? sel.filter((x) => x !== hit.item) : [...sel, hit.item]);
        else if (!sel.includes(hit.item)) setSel([hit.item]);
        if (ev.alt && sel.length) { const copies = sel.map((it) => it.clone()); setSel(copies); }
        drag = {move: true, from: ev.pt, start: selBounds(), applied: new pp.Point(0, 0)};
      } else {
        if (!ev.shift) setSel([]);
        drag = {marquee: true, from: ev.pt, keep: ev.shift ? sel.slice() : []};
      }
    },
    drag(ev) {
      if (!drag) return;
      if (drag.move) {
        let d = ev.pt.subtract(drag.from);
        if (ev.shift) d = Math.abs(d.x) > Math.abs(d.y) ? new pp.Point(d.x, 0) : new pp.Point(0, d.y);
        // imán: esquinas y centro de lo seleccionado contra puntos de los demás
        let best = null;
        if (st.snap || st.grid) {
          const s0 = drag.start; const cands = [s0.topLeft, s0.topRight, s0.bottomLeft, s0.bottomRight, s0.center].map((p) => p.add(d));
          for (const c of cands) { const s = snapPoint(c, {exclude: sel}); if (s.kind) { const adj = s.p.subtract(c); if (!best || adj.length < best.adj.length) best = {adj, s}; } }
          if (best) d = d.add(best.adj);
        }
        const step = d.subtract(drag.applied); for (const it of sel) it.translate(step); drag.applied = d; drag.moved = true;
        overlay = best ? snapMark(best.s) : null; redraw(); paintProps(true);
      } else if (drag.scale) {
        const {start, anchor} = drag, k = drag.scale; const s = snapPoint(ev.pt, {exclude: sel}).p;
        let sx = 1, sy = 1;
        const hx = k.includes('e') ? start.right : k.includes('w') ? start.left : null, hy = k.includes('s') ? start.bottom : k.includes('n') ? start.top : null;
        if (hx !== null && Math.abs(hx - anchor.x) > 1e-9) sx = (s.x - anchor.x) / (hx - anchor.x);
        if (hy !== null && Math.abs(hy - anchor.y) > 1e-9) sy = (s.y - anchor.y) / (hy - anchor.y);
        if (ev.shift || (hx !== null && hy !== null && sel.some((it) => it.data?.text))) { const m = hx !== null && hy !== null ? Math.max(Math.abs(sx), Math.abs(sy)) : hx !== null ? Math.abs(sx) : Math.abs(sy); sx = Math.sign(sx || 1) * m; sy = Math.sign(sy || 1) * m; }
        sx = Math.max(0.005, sx); sy = Math.max(0.005, sy);
        const fx = sx / drag.cur[0], fy = sy / drag.cur[1];
        for (const it of sel) { it.scale(fx, fy, anchor); scaleData(it, fx, fy); }
        drag.cur = [sx, sy]; drag.moved = true; redraw(); paintProps(true);
      } else if (drag.rot) {
        let a = ev.pt.subtract(drag.c).angle - drag.a0; if (ev.shift) a = Math.round(a / 15) * 15;
        const da = a - drag.applied; for (const it of sel) { it.rotate(da, drag.c); it.data.rot = ((it.data.rot || 0) + da) % 360; }
        drag.applied = a; drag.moved = true; status(`Giro ${fmt(a, 1)}°`); redraw();
      } else if (drag.marquee) {
        const r = new pp.Rectangle(drag.from, ev.pt);
        const inside = [];
        for (const l of userLayers()) if (l.visible && !l.locked) for (const it of l.children) if (it.visible && !it.locked && r.intersects(it.bounds)) inside.push(it);
        sel = [...new Set([...drag.keep, ...inside])];
        overlay = (z) => new pp.Path.Rectangle({rectangle: r, strokeColor: FOCUS, strokeWidth: 1 / z, dashArray: [4 / z, 3 / z], fillColor: new pp.Color(0.57, 0.8, 1, 0.08)});
        redraw();
      }
    },
    up() { const moved = drag?.moved; overlay = null; drag = null; if (moved) commit(); else paintAll(); },
    dbl(ev) { const hit = hitItem(ev.pt); if (!hit) return; if (hit.item.data?.text) { setSel([hit.item]); $('dsProps').querySelector('textarea')?.focus(); } else if (hit.item instanceof pp.Group) { setSel([...hit.item.children].filter((c) => c.bounds.contains(ev.pt)).slice(0, 1)); } else { setSel([hit.item]); setTool('node'); } },
    hover(ev) {
      const c = $('dsCanvas'); let cur = '';
      if (sel.length) { const b = selBounds(); for (const h of handles(b)) if (h.p.getDistance(ev.pt) < 8 / view.zoom) cur = h.k === 'rot' ? 'grab' : {nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize'}[h.k]; }
      if (!cur && hitItem(ev.pt)) cur = 'move';
      c.style.cursor = cur;
    },
  };
  function anchorOf(b, k, center) {
    if (center) return b.center;
    return new pp.Point(k.includes('e') ? b.left : k.includes('w') ? b.right : b.center.x, k.includes('s') ? b.top : k.includes('n') ? b.bottom : b.center.y);
  }
  function scaleData(it, fx, fy) {
    if (it.data?.text) { it.data.text = {...it.data.text, size: it.data.text.size * Math.sqrt(fx * fy), spacing: (it.data.text.spacing || 0) * fx}; }
    if (it.data?.shape && !(it.data.rot % 360)) { const s = it.data.shape; if (s.w) { s.w *= fx; s.h *= fy; } }
  }

  /* ---------- Nodos */
  TOOL.node = {
    down(ev) {
      const tol = 6 / view.zoom;
      // manijas de los nodos seleccionados
      for (const s of nodeSel) for (const which of ['handleIn', 'handleOut']) { const h = s[which]; if (!h.isZero() && s.point.add(h).getDistance(ev.pt) < tol) { drag = {handle: which, seg: s}; return; } }
      for (const it of sel) for (const p of pathsOf(it)) for (const s of p.segments) if (s.point.getDistance(ev.pt) < tol) {
        if (ev.alt) { toggleSmooth(s); commit('Nodo cambiado'); return; }
        if (ev.shift) { nodeSel.has(s) ? nodeSel.delete(s) : nodeSel.add(s); } else if (!nodeSel.has(s)) { nodeSel = new Set([s]); }
        drag = {nodes: true, from: ev.pt, last: new pp.Point(0, 0)}; redraw(); paintProps(); return;
      }
      const hit = hitItem(ev.pt);
      if (hit) { if (!sel.includes(hit.item)) { sel = [hit.item]; nodeSel = new Set(); } drag = {marquee: true, from: ev.pt}; redraw(); paintProps(); return; }
      sel = []; nodeSel = new Set(); drag = {marquee: true, from: ev.pt}; paintAll();
    },
    drag(ev) {
      if (!drag) return;
      if (drag.handle) {
        const s = drag.seg, v = snapPoint(ev.pt, {exclude: []}).p.subtract(s.point);
        s[drag.handle] = v;
        if (!ev.alt) { const other = drag.handle === 'handleIn' ? 'handleOut' : 'handleIn'; if (!s[other].isZero()) s[other] = v.normalize(-s[other].length); }
        drag.moved = true; redraw();
      } else if (drag.nodes) {
        let d = ev.pt.subtract(drag.from);
        if (nodeSel.size === 1) { const [s] = nodeSel; const sp = snapPoint(s.point.subtract(drag.last).add(d), {exclude: sel}); d = sp.p.subtract(s.point.subtract(drag.last)); overlay = snapMark(sp); }
        const step = d.subtract(drag.last); for (const s of nodeSel) s.point = s.point.add(step); drag.last = d; drag.moved = true;
        for (const it of sel) { delete it.data.shape; delete it.data.text; }
        redraw();
      } else if (drag.marquee) {
        const r = new pp.Rectangle(drag.from, ev.pt); nodeSel = new Set();
        for (const it of sel) for (const p of pathsOf(it)) for (const s of p.segments) if (r.contains(s.point)) nodeSel.add(s);
        overlay = (z) => new pp.Path.Rectangle({rectangle: r, strokeColor: FOCUS, strokeWidth: 1 / z, dashArray: [4 / z, 3 / z]});
        redraw();
      }
    },
    up() { const m = drag?.moved; drag = null; overlay = null; if (m) commit(); else redraw(); paintProps(); },
    dbl(ev) {
      for (const it of sel) for (const p of pathsOf(it)) { const loc = p.getNearestLocation(ev.pt); if (loc && loc.point.getDistance(ev.pt) < 6 / view.zoom) { const curve = loc.curve; const nu = curve.divideAt(loc.curveOffset); const s = nu ? nu.segment1 : p.segments[loc.index + 1]; nodeSel = new Set([s]); delete it.data.shape; commit('Punto agregado'); return; } }
    },
  };
  function toggleSmooth(s) { if (s.handleIn.isZero() && s.handleOut.isZero()) s.smooth({type: 'catmull-rom'}); else { s.handleIn = null; s.handleOut = null; } for (const it of sel) delete it.data.shape; }
  function deleteNodes() {
    if (!nodeSel.size) return false;
    for (const s of [...nodeSel]) { const p = s.path; if (!p) continue; s.remove(); if (p.segments.length < 2) { const top = topOf(p); p.remove(); if (top && top !== p && !top.children?.length) top.remove(); } }
    nodeSel.clear(); sel = sel.filter((x) => x.parent); commit('Puntos borrados'); return true;
  }

  /* ---------- Pluma */
  let pen = null;
  TOOL.pen = {
    down(ev) {
      const s = snapPoint(ev.pt); let pt = s.p;
      if (pen && ev.shift && pen.path.lastSegment) pt = constrain(pen.path.lastSegment.point, pt);
      if (!pen) {
        const l = ensureLayer(); if (!l) return;
        const path = new pp.Path({segments: [pt]}); applyDefaults(path, 'line'); if (st.fill && st.stroke == null) { path.strokeColor = '#000000'; path.strokeWidth = st.sw; }
        pen = {path}; setSel([path]);
      } else if (pen.path.segments.length > 1 && pt.getDistance(pen.path.firstSegment.point) < 8 / view.zoom) {
        pen.path.closed = true; if (st.fill) pen.path.fillColor = st.fill; pen.closing = true;
      } else pen.path.add(pt);
      drag = {penSeg: pen.closing ? pen.path.firstSegment : pen.path.lastSegment, from: pt};
    },
    drag(ev) {
      if (!drag?.penSeg) return;
      const v = ev.pt.subtract(drag.from); if (v.length < 1 / view.zoom) return;
      drag.penSeg.handleOut = v; drag.penSeg.handleIn = ev.alt ? drag.penSeg.handleIn : v.multiply(-1); redraw();
    },
    up() { drag = null; if (pen?.closing) penFinish(); },
    hover(ev) {
      if (!pen) { overlay = snapMark(snapPoint(ev.pt)); redraw(); return; }
      let pt = snapPoint(ev.pt).p; if (ev.shift) pt = constrain(pen.path.lastSegment.point, pt);
      const near = pen.path.segments.length > 1 && pt.getDistance(pen.path.firstSegment.point) < 8 / view.zoom;
      overlay = (z) => { const last = pen.path.lastSegment; const pr = new pp.Path({segments: [new pp.Segment(last.point, null, last.handleOut), pt], strokeColor: ACCENT, strokeWidth: 1 / z, dashArray: [4 / z, 3 / z]}); void pr; if (near) new pp.Path.Circle({center: pen.path.firstSegment.point, radius: 6 / z, strokeColor: '#1fb57a', strokeWidth: 2 / z}); };
      redraw();
    },
  };
  function penFinish() { if (!pen) return; const p = pen.path; pen = null; overlay = null; if (p.segments.length < 2) { p.remove(); setSel([]); } else { setSel([p]); commit('Trazo creado'); } }

  /* ---------- Lápiz */
  TOOL.pencil = {
    down(ev) { const l = ensureLayer(); if (!l) return; const p = new pp.Path({segments: [ev.pt]}); applyDefaults(p, 'line'); drag = {pencil: p}; },
    drag(ev) { if (drag?.pencil) { drag.pencil.add(ev.pt); } },
    up() {
      const p = drag?.pencil; drag = null; if (!p) return;
      if (p.segments.length < 3 || p.length < 1) { p.remove(); return; }
      const closeIt = p.firstSegment.point.getDistance(p.lastSegment.point) < 10 / view.zoom;
      p.simplify(Math.max(0.05, 2.5 / view.zoom));
      if (closeIt) { p.closed = true; if (st.fill) p.fillColor = st.fill; }
      setSel([p]); commit('Trazo a mano');
    },
  };

  /* ---------- Formas */
  function shapeTool(type) {
    return {
      down(ev) { const l = ensureLayer(); if (!l) return; const s = snapPoint(ev.pt); drag = {shape: type, from: s.p, item: null}; },
      drag(ev) {
        if (!drag?.shape) return;
        let to = snapPoint(ev.pt).p, from = drag.from;
        drag.item?.remove();
        let it;
        if (type === 'line') { if (ev.shift) to = constrain(from, to, 15); it = new pp.Path.Line({from, to, data: {shape: {type: 'line'}}}); applyDefaults(it, 'line'); }
        else if (type === 'polygon' || type === 'star') {
          const r = to.getDistance(from); if (r < 0.1) return;
          it = type === 'polygon' ? new pp.Path.RegularPolygon({center: from, sides: shapeOpts.sides, radius: r}) : new pp.Path.Star({center: from, points: shapeOpts.points, radius1: r, radius2: r * shapeOpts.inner});
          const ang = to.subtract(from).angle + 90; if (!ev.shift) it.rotate(ang, from);
          it.data = {shape: {type, r}}; applyDefaults(it);
        } else {
          let v = to.subtract(from); if (ev.shift) { const m = Math.max(Math.abs(v.x), Math.abs(v.y)); v = new pp.Point(Math.sign(v.x || 1) * m, Math.sign(v.y || 1) * m); }
          const a = ev.alt ? from.subtract(v) : from, b = from.add(v); const rect = new pp.Rectangle(a, b); if (rect.width < 0.05 || rect.height < 0.05) return;
          it = type === 'rect' ? new pp.Path.Rectangle({rectangle: rect, radius: shapeOpts.radius}) : new pp.Path.Ellipse({rectangle: rect});
          it.data = {shape: type === 'rect' ? {type, w: rect.width, h: rect.height, r: shapeOpts.radius} : {type: 'ellipse'}}; applyDefaults(it);
        }
        drag.item = it; sel = [it]; status(type === 'line' ? `Largo ${fmt(to.getDistance(from))} mm · ángulo ${fmt(-to.subtract(from).angle, 1)}°` : `${fmt(it.bounds.width)} × ${fmt(it.bounds.height)} mm`);
        redraw(); paintProps(true);
      },
      up() { const it = drag?.item; drag = null; if (it) { setSel([it]); commit('Figura creada'); } },
      hover(ev) { overlay = snapMark(snapPoint(ev.pt)); redraw(); },
    };
  }
  for (const t of ['line', 'rect', 'ellipse', 'polygon', 'star']) TOOL[t] = shapeTool(t);

  /* ---------- Texto */
  TOOL.text = {
    async down(ev) {
      const hit = hitItem(ev.pt); if (hit?.item.data?.text) { setSel([hit.item]); setTool('select'); focusText(); return; }
      const l = ensureLayer(); if (!l) return;
      const f = await pickDefaultFont(); if (!f) return;
      const spec = {text: 'Texto', file: f.file, family: f.family, size: 12, spacing: 0, lineGap: 1.2, align: 'left', arc: 0, weld: false};
      const it = await makeText(spec, ev.pt); if (!it) return;
      setSel([it]); setTool('select'); commit('Texto creado'); focusText(true);
    },
  };
  async function loadFonts() { if (fonts) return fonts; if (!lz.fonts) { toast('El texto necesita la app de escritorio.', 'warn'); return []; } fonts = await lz.fonts.list(); return fonts; }
  async function pickDefaultFont() {
    const list = await loadFonts(); if (!list.length) { toast('No se encontraron fuentes en esta computadora.', 'warn'); return null; }
    const pref = st.lastFont && list.find((f) => f.file === st.lastFont);
    return pref || list.find((f) => /^arial$/i.test(f.family) && /regular|normal/i.test(f.style)) || list.find((f) => /regular/i.test(f.style)) || list[0];
  }
  async function makeText(spec, at, replace = null) {
    let path;
    try { path = await textPath(lz, spec); } catch (e) { toast('No se pudo usar esa fuente: ' + e.message, 'warn'); return null; }
    const layer = replace?.layer || activeLayer();
    layer.addChild(path);
    path.fillColor = replace ? firstStyled(replace)?.fillColor || st.fill : st.fill || '#000000';
    path.strokeColor = replace ? firstStyled(replace)?.strokeColor || null : st.stroke; path.strokeWidth = replace ? firstStyled(replace)?.strokeWidth || 0 : st.stroke ? st.sw : 0;
    const warp = replace?.data?.warp || spec.warp || null;
    if (warp && warp.bend) warpItem(path, warp.style, warp.bend);
    path.data = {text: {...spec}, rot: replace?.data?.rot || 0, warp};
    if (replace) { path.insertAbove(replace); if (path.data.rot) path.rotate(path.data.rot); path.position = replace.bounds.center; replace.remove(); }
    else if (path.bounds.width) path.bounds.topLeft = at.subtract(new pp.Point(0, path.bounds.height * 0.8));
    st.lastFont = spec.file;
    return path;
  }
  // Los cambios de texto van en fila (uno tras otro) y mientras escribes no se rehace la barra de arriba,
  // para que el cuadro de texto no pierda el cursor.
  let textQueue = Promise.resolve(), keepProps = false;
  function updateText(it, patch) {
    textQueue = textQueue.then(async () => {
      const cur = it.parent ? it : sel.find((x) => x.data?.text) || null; if (!cur) return;
      const spec = {...cur.data.text, ...patch};
      const nu = await makeText(spec, cur.bounds.topLeft, cur); if (!nu) return;
      it = nu;
      sel = sel.map((x) => (x === cur ? nu : x)); if (!sel.includes(nu)) sel = [nu];
      keepProps = $('dsProps').contains(document.activeElement);
      try { commit('Texto cambiado'); } finally { keepProps = false; }
    }).catch((e) => toast('No se pudo cambiar el texto: ' + e.message, 'warn'));
    return textQueue;
  }
  function focusText(selectAll) { setTimeout(() => { const ta = $('dsProps').querySelector('textarea'); if (ta) { ta.focus(); if (selectAll) ta.select(); } }, 30); }

  /* ---------- Cuentagotas, medir, zoom */
  TOOL.eyedrop = {
    down(ev) {
      const hit = hitItem(ev.pt) || (() => { const r = project.hitTest(ev.pt, {fill: true, stroke: true, tolerance: 4 / view.zoom, match: (h) => isUserItem(h.item)}); return r ? {item: topOf(r.item), res: r} : null; })();
      if (!hit) return;
      const src = hit.res?.item && !(hit.res.item instanceof pp.Raster) ? hit.res.item : firstStyled(hit.item);
      if (!src) { toast('Ese objeto no tiene color de vector.', 'info'); return; }
      const f = hex(src.fillColor), s = hex(src.strokeColor), w = src.strokeWidth;
      if (sel.length && !sel.includes(hit.item)) { for (const it of sel) styleDeep(it, (p) => { p.fillColor = f; p.strokeColor = s; p.strokeWidth = s ? w : 0; }); commit('Color copiado'); }
      st.fill = f; st.stroke = s; if (s) st.sw = w; paintColors(); status(`Color tomado: relleno ${f || 'ninguno'} · contorno ${s || 'ninguno'}`);
    },
  };
  TOOL.measure = {
    down(ev) { drag = {m: snapPoint(ev.pt).p}; },
    drag(ev) {
      if (!drag?.m) return; let to = snapPoint(ev.pt).p; if (ev.shift) to = constrain(drag.m, to, 15); const from = drag.m;
      const d = to.getDistance(from), a = -to.subtract(from).angle;
      overlay = (z) => { new pp.Path.Line({from, to, strokeColor: '#1fb57a', strokeWidth: 1.5 / z}); for (const p of [from, to]) new pp.Path.Circle({center: p, radius: 3 / z, fillColor: '#1fb57a'}); new pp.PointText({point: to.add(new pp.Point(10 / z, -10 / z)), content: `${fmt(d)} mm · ${fmt(a, 1)}° · ΔX ${fmt(to.x - from.x)} ΔY ${fmt(to.y - from.y)}`, fillColor: '#1fb57a', fontSize: 12 / z, fontFamily: 'Inter, sans-serif'}); };
      status(`Distancia ${fmt(d)} mm · ángulo ${fmt(a, 1)}°`); redraw();
    },
    up() { drag = null; },
  };
  TOOL.zoom = {
    down(ev) { drag = {z: ev.pt, alt: ev.alt}; },
    drag(ev) { if (!drag?.z) return; const r = new pp.Rectangle(drag.z, ev.pt); overlay = (z) => new pp.Path.Rectangle({rectangle: r, strokeColor: FOCUS, strokeWidth: 1 / z, dashArray: [4 / z, 3 / z]}); drag.r = r; redraw(); },
    up(ev) {
      const d = drag; drag = null; overlay = null; if (!d) return;
      if (d.r && d.r.width * view.zoom > 8) { const vs = view.viewSize; view.zoom = Math.min(400, Math.min(vs.width / d.r.width, vs.height / d.r.height)); view.center = d.r.center; drawBoard(); drawRulers(); redraw(); }
      else zoomAt(d.alt || ev.alt ? 1 / 1.5 : 1.5, ev.pt);
    },
  };
  TOOL.hand = {};

  /* ============================================================ operaciones de objeto */
  const ordered = (items) => [...items].sort((a, b) => (a.layer.index - b.layer.index) || (a.index - b.index));
  function del() { if (st.tool === 'node' && deleteNodes()) return; if (!sel.length) return; for (const it of sel) it.remove(); setSel([]); commit('Borrado'); }
  function copy() { if (!sel.length) return; clip = ordered(sel).map((it) => it.exportJSON({asString: true})); status(`${clip.length} objeto(s) copiado(s)`); }
  function paste(inPlace) {
    if (!clip?.length) return; const l = ensureLayer(); if (!l) return;
    // importJSON en un grupo temporal devuelve el objeto pegado con su propia clase.
    const pasted = clip.map((j) => { const tmp = new pp.Group({insert: false}); const res = tmp.importJSON(j); const it = res === tmp ? tmp : res; l.addChild(it); return it; });
    if (!inPlace) { const b = selBounds(pasted); const target = cursor && view.bounds.contains(cursor) ? cursor : view.center; for (const it of pasted) it.translate(target.subtract(b.center)); }
    setSel(pasted); commit('Pegado');
  }
  function duplicate() { if (!sel.length) return; const copies = ordered(sel).map((it) => { const c = it.clone(); c.translate(new pp.Point(5, 5)); return c; }); setSel(copies); commit('Duplicado'); }
  function selectAll() { const out = []; for (const l of userLayers()) if (l.visible && !l.locked) out.push(...l.children.filter((c) => c.visible && !c.locked)); setTool('select'); setSel(out); }
  function group() {
    if (sel.length < 2) return; const items = ordered(sel); const top = items.at(-1);
    const g = new pp.Group(); g.insertAbove(top); g.addChildren(items); setSel([g]); commit('Agrupado');
  }
  function ungroup() {
    const out = []; let n = 0;
    for (const it of sel) {
      if (it instanceof pp.Group) { const kids = it.removeChildren(); it.parent.insertChildren(it.index, kids); it.remove(); out.push(...kids); n++; }
      else if (it instanceof pp.CompoundPath) {
        // Texto o resultado de buscatrazos: cada letra / pieza queda suelta (el texto pasa a curvas).
        const parts = splitCompound(it);
        if (parts.length < 2) { out.push(it); continue; }
        for (const p of parts) { p.fillColor = it.fillColor; p.strokeColor = it.strokeColor; p.strokeWidth = it.strokeWidth; p.data = {}; }
        it.parent.insertChildren(it.index, parts); it.remove(); out.push(...parts); n++;
      } else out.push(it);
    }
    if (!n) { toast('No hay nada que desagrupar en la selección.', 'info'); return; }
    setSel(out); commit(`Desagrupado (${out.length} piezas)`);
  }
  function arrange(where) {
    for (const it of where === 'front' || where === 'back' ? sel : where === 'up' ? ordered(sel).reverse() : ordered(sel)) {
      if (where === 'front') it.bringToFront(); else if (where === 'back') it.sendToBack(); else if (where === 'up') { const n = it.nextSibling; if (n) it.insertAbove(n); } else { const p = it.previousSibling; if (p) it.insertBelow(p); }
    }
    commit('Orden cambiado');
  }
  function flip(h) { const b = selBounds(); if (!b) return; for (const it of sel) it.scale(h ? -1 : 1, h ? 1 : -1, b.center); commit('Reflejado'); }
  function rotateSel(a) { const b = selBounds(); if (!b) return; for (const it of sel) { it.rotate(a, b.center); it.data.rot = ((it.data.rot || 0) + a) % 360; } commit('Girado'); }
  function lockSel() { for (const it of sel) it.locked = true; setSel([]); commit('Bloqueado (Objeto › Desbloquear todo)'); }
  function unlockAll() { for (const l of userLayers()) for (const it of l.children) it.locked = false; commit('Todo desbloqueado'); }
  function toCurves() {
    const out = sel.map((it) => { if (it.data?.text) { delete it.data.text; it.data = {...it.data}; } if (it.data?.shape) delete it.data.shape; return it; });
    setSel(out); commit('Convertido a curvas');
  }
  function dropEmptyLayers() { for (const l of userLayers()) if (!l.children.length && userLayers().length > 1 && /^Capa \d+$/.test(l.name)) l.remove(); if (!activeLayer()?.parent) userLayers().at(-1)?.activate(); }
  function moveToLayer(l) { for (const it of ordered(sel)) l.addChild(it); l.activate(); commit(`Movido a «${l.name}»`); }

  /* ---------- Alinear y distribuir */
  function align(how) {
    if (!sel.length) return;
    const ref = st.alignTo === 'board' || sel.length === 1 ? new pp.Rectangle(0, 0, doc.w, doc.h) : selBounds();
    for (const it of sel) {
      const b = it.bounds; let d = new pp.Point(0, 0);
      if (how === 'left') d = new pp.Point(ref.left - b.left, 0); if (how === 'hcenter') d = new pp.Point(ref.center.x - b.center.x, 0); if (how === 'right') d = new pp.Point(ref.right - b.right, 0);
      if (how === 'top') d = new pp.Point(0, ref.top - b.top); if (how === 'vcenter') d = new pp.Point(0, ref.center.y - b.center.y); if (how === 'bottom') d = new pp.Point(0, ref.bottom - b.bottom);
      it.translate(d);
    }
    commit('Alineado');
  }
  function distribute(axis) {
    if (sel.length < 3) { toast('Elige 3 o más objetos para repartirlos parejo.', 'info'); return; }
    const k = axis === 'h' ? ['left', 'width', 'x'] : ['top', 'height', 'y'];
    const items = [...sel].sort((a, b) => a.bounds[k[0]] - b.bounds[k[0]]);
    const first = items[0].bounds, last = items.at(-1).bounds;
    const span = (last[k[0]] + last[k[1]]) - first[k[0]], total = items.reduce((a, it) => a + it.bounds[k[1]], 0), gap = (span - total) / (items.length - 1);
    let pos = first[k[0]];
    for (const it of items) { const d = pos - it.bounds[k[0]]; it.translate(axis === 'h' ? new pp.Point(d, 0) : new pp.Point(0, d)); pos += it.bounds[k[1]] + gap; }
    commit('Repartido parejo');
  }

  /* ---------- Buscatrazos */
  const shapesOnly = () => sel.filter((it) => !(it instanceof pp.Raster));
  function flattenGroup(it) { if (it instanceof pp.Group) { const parts = it.children.map(flattenGroup).filter(Boolean); if (!parts.length) return null; let acc = parts[0]; for (const p of parts.slice(1)) { const r = acc.unite(p, {insert: false}); acc = r; } return acc; } if (it instanceof pp.Path || it instanceof pp.CompoundPath) return it.clone({insert: false}); return null; }
  function pathfinder(op) {
    const items = ordered(shapesOnly()); if (items.length < (op === 'divide' ? 1 : 2) && op !== 'unite') { toast('Elige 2 o más figuras.', 'info'); return; }
    if (!items.length) return;
    const shapes = items.map(flattenGroup).filter(Boolean); if (shapes.length < 1) return;
    const styleSrc = firstStyled(op === 'subtract' ? items[0] : items.at(-1)) || items[0];
    const style = {fillColor: styleSrc.fillColor, strokeColor: styleSrc.strokeColor, strokeWidth: styleSrc.strokeWidth};
    const parent = items.at(-1).parent, above = items.at(-1);
    let results = [];
    try {
      if (op === 'unite') { let acc = shapes[0]; for (const s of shapes.slice(1)) acc = acc.unite(s, {insert: false}); if (shapes.length === 1) acc = acc.unite(new pp.Path({insert: false}), {insert: false}); results = [acc]; }
      else if (op === 'subtract') { let acc = shapes[0]; for (const s of shapes.slice(1)) acc = acc.subtract(s, {insert: false}); results = [acc]; }
      else if (op === 'subtractFront') { let front = shapes.at(-1), acc = shapes[0]; for (const s of shapes.slice(1, -1)) acc = acc.unite(s, {insert: false}); results = [acc.subtract(front, {insert: false})]; }
      else if (op === 'intersect') { let acc = shapes[0]; for (const s of shapes.slice(1)) acc = acc.intersect(s, {insert: false}); results = [acc]; }
      else if (op === 'exclude') { let acc = shapes[0]; for (const s of shapes.slice(1)) acc = acc.exclude(s, {insert: false}); results = [acc]; }
      else if (op === 'divide') {
        // Divide: cada zona donde se cruzan las figuras queda como pieza aparte.
        let pieces = [shapes[0]];
        for (const s of shapes.slice(1)) { const nxt = []; let rest = s; for (const p of pieces) { const a = p.intersect(rest, {insert: false}), b = p.subtract(rest, {insert: false}); rest = rest.subtract(p, {insert: false}); for (const x of [a, b]) if (x && !x.isEmpty()) nxt.push(x); } if (rest && !rest.isEmpty()) nxt.push(rest); pieces = nxt; }
        // Las piezas con varias partes separadas se sueltan.
        results = pieces.flatMap((p) => (p instanceof pp.CompoundPath ? splitCompound(p) : [p]));
      }
    } catch (e) { toast('No se pudo combinar: ' + e.message, 'warn'); return; }
    results = results.filter((r) => r && !r.isEmpty());
    for (const it of items) it.remove();
    for (const r of results) { Object.assign(r, style); r.data = {}; parent.insertChild(Math.min(parent.children.length, above.index >= 0 ? above.index : parent.children.length), r); }
    setSel(results); commit({unite: 'Unido', subtract: 'Restado', subtractFront: 'Restado', intersect: 'Intersección', exclude: 'Excluido', divide: 'Dividido'}[op]);
  }
  /** Separa una figura compuesta (texto, resultado de buscatrazos) en piezas: cada contorno exterior con sus huecos. */
  function splitCompound(cp) {
    const kids = [...cp.children].filter((c) => c.segments.length > 1).map((c) => c.clone({insert: false}));
    if (kids.length < 2) return [cp];
    const info = kids.map((k) => ({k, a: Math.abs(k.area), pt: k.interiorPoint}));
    // profundidad = cuántos contornos más grandes lo rodean (par = pieza, impar = hueco)
    for (const x of info) x.depth = info.filter((o) => o !== x && o.a > x.a && o.k.contains(x.pt)).length;
    const outers = info.filter((x) => x.depth % 2 === 0);
    if (outers.length < 2) return [cp];
    return outers.map((o) => {
      const holes = info.filter((h) => h.depth === o.depth + 1 && o.k.contains(h.pt) && !outers.some((o2) => o2 !== o && o2.depth > o.depth && o2.a < o.a && o2.k.contains(h.pt)));
      return new pp.CompoundPath({children: [o.k, ...holes.map((h) => h.k)], fillRule: 'evenodd', insert: false});
    });
  }

  /* ---------- Contorno, solidificar, simplificar, esquinas */
  async function askNumber(title, label, value, note, unit = 'mm', min = -500, max = 500, step = 0.1) {
    const inp = el('input'); inp.type = 'number'; inp.value = value; inp.step = step; inp.min = min; inp.max = max;
    const lab = el('label', 'ds-field', label); lab.append(inp);
    const body = [lab]; if (note) body.push(el('p', 'note', note));
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
    const r = await modal(title, body, [{label: 'Cancelar', value: 'no'}, {label: 'Aplicar', value: 'ok', kind: 'primary'}]);
    return r === 'ok' ? Number(inp.value) : null;
  }
  async function offsetSel() {
    const items = shapesOnly(); if (!items.length) { toast('Elige una figura o texto.', 'info'); return; }
    const d = await askNumber('Contorno desplazado', 'Distancia (mm) · positivo = afuera, negativo = adentro', st.lastOffset ?? 2, 'Crea una figura nueva alrededor (útil para siluetas, stickers, llaveros y la capa de fondo del flock).'); if (d == null) return;
    st.lastOffset = d;
    const out = [];
    for (const it of items) {
      const rings = solidRings(it); if (!rings.length) continue;
      const res = offsetRegion(rings, d); if (!res.length) continue;
      const nu = ringsToItem(res); const src = firstStyled(it);
      nu.fillColor = null; nu.strokeColor = d >= 0 ? '#ff0000' : hex(src?.fillColor) || '#000000'; nu.strokeWidth = 0.2;
      it.parent.insertChild(d >= 0 ? it.index : it.index + 1, nu); out.push(nu);
    }
    if (!out.length) return; setSel(out); commit(`Contorno a ${fmt(d)} mm (línea roja = corte)`);
  }
  function solidify() {
    const items = shapesOnly(); if (!items.length) return; const out = [];
    for (const it of items) {
      const rings = solidRings(it); if (!rings.length) continue;
      const src = firstStyled(it); const nu = ringsToItem(rings); nu.fillColor = hex(src?.strokeColor) && !hex(src?.fillColor) ? src.strokeColor : src?.fillColor || '#000000'; nu.strokeColor = null; nu.strokeWidth = 0;
      it.parent.insertChild(it.index, nu); it.remove(); out.push(nu);
    }
    setSel(out); commit('Solidificado: las líneas ahora son figuras rellenas');
  }
  async function simplifySel() {
    const v = await askNumber('Simplificar trazos', 'Tolerancia (mm) · más alto = menos nodos', st.lastSimplify ?? 0.15, 'Quita nodos sobrantes y suaviza (útil después de vectorizar).', 'mm', 0.01, 5, 0.01); if (v == null) return;
    st.lastSimplify = v; let before = 0, after = 0;
    for (const it of shapesOnly()) for (const p of pathsOf(it)) { before += p.segments.length; p.simplify(v); after += p.segments.length; delete it.data.shape; }
    commit(`Simplificado: ${before} → ${after} nodos`);
  }
  async function roundSel(r) {
    if (r == null) { r = await askNumber('Redondear esquinas', 'Radio (mm)', st.lastRound ?? 2, 'Redondea las esquinas rectas de las figuras seleccionadas.', 'mm', 0.1, 500, 0.1); if (r == null) return; }
    st.lastRound = r; let n = 0;
    for (const it of shapesOnly()) {
      if (it.data?.shape?.type === 'rect' && !(it.data.rot % 360)) { regenRect(it, r); n++; continue; }
      for (const p of pathsOf(it)) if (roundCorners(p, r)) n++;
      delete it.data.shape;
    }
    if (n) commit('Esquinas redondeadas'); else toast('No hay esquinas rectas para redondear.', 'info');
  }
  function regenRect(it, r) {
    const b = it.bounds, s = it.data.shape;
    const nu = new pp.Path.Rectangle({rectangle: new pp.Rectangle(b.topLeft, new pp.Size(b.width, b.height)), radius: Math.min(r, b.width / 2, b.height / 2), insert: false});
    it.segments = nu.segments; it.closed = true; it.data.shape = {...s, w: b.width, h: b.height, r};
  }
  function regenShape(it, patch) {
    const s = {...it.data.shape, ...patch}; const c = it.bounds.center, r = s.r || Math.max(it.bounds.width, it.bounds.height) / 2;
    const nu = s.type === 'polygon' ? new pp.Path.RegularPolygon({center: c, sides: s.sides || shapeOpts.sides, radius: r, insert: false}) : new pp.Path.Star({center: c, points: s.points || shapeOpts.points, radius1: r, radius2: r * (s.inner ?? shapeOpts.inner), insert: false});
    if (it.data.rot) nu.rotate(it.data.rot, c);
    it.segments = nu.segments; it.closed = true; it.data.shape = s; commit('Figura cambiada');
  }
  /** Deformar (envolvente): arco, bandera, onda… El texto sigue siendo editable con su deformación. */
  async function warpDialog() {
    const items = shapesOnly(); if (!items.length) { toast('Elige un texto o una figura para deformar.', 'info'); return; }
    const first = items[0];
    const style = el('select'); for (const [k, t] of WARPS) style.append(new Option(t, k)); style.value = first.data?.warp?.style || st.warpStyle || 'arch';
    const bend = el('input'); bend.type = 'range'; bend.min = -100; bend.max = 100; bend.value = first.data?.warp ? Math.round(first.data.warp.bend * 100) : st.warpBend ?? 40;
    const num = el('input'); num.type = 'number'; num.min = -100; num.max = 100; num.value = bend.value; num.style.width = '70px';
    const prev = el('div', 'ds-names-prev');
    const lab = (t, n) => { const l = el('label', 'ds-field', t); l.append(n); return l; };
    const row = el('div', 'ds-row'); row.append(lab('Curvatura (%)', bend), lab(' ', num));
    // Para el texto se parte del texto sin deformar; para figuras, de la figura actual.
    const base = async (it) => { if (it.data?.text) { const p = await textPath(lz, it.data.text); p.fillColor = firstStyled(it)?.fillColor || '#000'; return p; } const c = it.clone({insert: false}); return c; };
    let t = 0;
    const upd = () => { clearTimeout(t); t = setTimeout(async () => { const g = new pp.Group({insert: false}); for (const it of items.slice(0, 6)) { const c = await base(it); warpItem(c, style.value, Number(bend.value) / 100); g.addChild(c); } prev.replaceChildren(svgThumb(g)); g.remove(); }, 120); };
    bend.oninput = () => { num.value = bend.value; upd(); }; num.oninput = () => { bend.value = num.value; upd(); }; style.onchange = upd; upd();
    const r = await modal('Deformar', [lab('Estilo', style), row, prev, el('p', 'note', 'Negativo = hacia el otro lado. El texto deformado se puede seguir editando (cambia letras, fuente o tamaño y conserva la deformación). Para quitarla pon 0.')], [{label: 'Cancelar', value: 'no'}, {label: 'Aplicar', value: 'ok', kind: 'primary'}]);
    if (r !== 'ok') return;
    st.warpStyle = style.value; st.warpBend = Number(bend.value);
    const w = {style: style.value, bend: Number(bend.value) / 100};
    const out = [];
    for (const it of items) {
      if (it.data?.text) { const center = it.bounds.center; it.data.warp = w; const nu = await makeText({...it.data.text}, it.bounds.topLeft, it); if (nu) { nu.data.warp = w; nu.position = center; out.push(nu); } }
      else { warpItem(it, w.style, w.bend); delete it.data.shape; out.push(it); }
    }
    setSel(out); commit('Deformado');
  }
  function closePath() { for (const it of shapesOnly()) for (const p of pathsOf(it)) if (!p.closed) p.closed = true; commit('Trazo cerrado'); }
  function scissors() {
    // Corta los trazos en los nodos seleccionados.
    if (!nodeSel.size) { toast('Con la herramienta Nodos, elige los puntos donde cortar.', 'info'); return; }
    for (const s of [...nodeSel]) { const p = s.path; if (!p) continue; if (p.closed) { p.splitAt(p.curves[s.index]?.getLocationAt(0) || p.getLocationOf(s.point)); } else { const loc = p.getLocationOf(s.point); if (loc) p.splitAt(loc); } }
    nodeSel.clear(); commit('Trazo cortado');
  }
  function joinPaths() {
    const paths = shapesOnly().filter((it) => it instanceof pp.Path && !it.closed);
    if (paths.length < 2) { if (paths.length === 1) { paths[0].closed = true; commit('Trazo cerrado'); } else toast('Elige dos líneas abiertas para unir sus extremos.', 'info'); return; }
    const a = paths[0]; for (const b of paths.slice(1)) a.join(b, 0.5); setSel([a]); commit('Trazos unidos');
  }

  /* ---------- Colores del documento */
  function docColors() {
    const m = new Map(); const add = (c, k) => { const h = hex(c); if (!h) return; const e = m.get(h) || {fill: 0, stroke: 0}; e[k]++; m.set(h, e); };
    for (const l of userLayers()) l.children.forEach(function walk(it) { if (it.children && !(it instanceof pp.CompoundPath)) it.children.forEach(walk); else if (!(it instanceof pp.Raster)) { add(it.fillColor, 'fill'); add(it.strokeColor, 'stroke'); } });
    return [...m.entries()].sort((a, b) => (b[1].fill + b[1].stroke) - (a[1].fill + a[1].stroke));
  }
  function selectColor(h) {
    const out = [];
    for (const l of userLayers()) if (l.visible && !l.locked) for (const it of l.children) { let has = false; styleDeep(it, (p) => { if (hex(p.fillColor) === h || hex(p.strokeColor) === h) has = true; }); if (has) out.push(it); }
    setTool('select'); setSel(out); status(`${out.length} objeto(s) con ${h}`);
  }
  async function replaceColor(h) {
    const inp = el('input'); inp.type = 'color'; inp.value = h.length === 7 ? h : '#000000';
    const lab = el('label', 'ds-field', `Cambiar ${h} por`); lab.append(inp);
    const r = await modal('Igualar colores', [lab, el('p', 'note', 'Cambia ese color en todo el diseño (rellenos y contornos).')], [{label: 'Cancelar', value: 'no'}, {label: 'Cambiar', value: 'ok', kind: 'primary'}]);
    if (r !== 'ok') return; let n = 0;
    for (const l of userLayers()) for (const it of l.children) styleDeep(it, (p) => { if (hex(p.fillColor) === h) { p.fillColor = inp.value; n++; } if (hex(p.strokeColor) === h) { p.strokeColor = inp.value; n++; } });
    commit(`${n} color(es) cambiado(s)`);
  }

  /* ============================================================ vinil / flock */
  function colorKey(it) { const f = firstStyled(it); return hex(f?.fillColor) || hex(f?.strokeColor) || 'sin color'; }
  async function separateColors() {
    const items = []; const explode = (it) => { if (it instanceof pp.Group && !it.data?.text) { const kids = it.removeChildren(); it.parent.insertChildren(it.index, kids); it.remove(); kids.forEach(explode); } else items.push(it); };
    for (const l of userLayers()) if (l.visible) [...l.children].forEach(explode);
    const groups = new Map(); for (const it of items) { if (it.data?.weed || it.data?.reg) continue; const k = colorKey(it); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); }
    if (groups.size < 2) { toast('El diseño tiene un solo color: no hay nada que separar.', 'info'); return; }
    const r = await modal('Separar por colores', [el('p', '', `Se crearán ${groups.size} capas, una por color (${[...groups.keys()].join(', ')}). Cada capa es un vinil distinto. Puedes deshacer con Ctrl+Z.`)], [{label: 'Cancelar', value: 'no'}, {label: 'Separar', value: 'ok', kind: 'primary'}]);
    if (r !== 'ok') return;
    // El orden de las capas respeta qué color queda más abajo.
    const order = [...groups.entries()].map(([k, list]) => ({k, list, z: Math.min(...list.map((it) => it.layer.index * 1e6 + it.index))})).sort((a, b) => a.z - b.z);
    const olds = userLayers();
    for (const g of order) { const l = newLayer(`Vinil ${g.k}`, {color: g.k}); for (const it of g.list.sort((a, b) => (a.layer.index - b.layer.index) || (a.index - b.index))) l.addChild(it); }
    for (const l of olds) if (!l.children.length) l.remove();
    setSel([]); commit(`Separado en ${order.length} capas de color`);
  }
  async function weedBoxes() {
    const m = await askNumber('Marco de depilado', 'Margen alrededor (mm)', st.lastWeed ?? 3, 'Agrega un rectángulo alrededor de lo que tiene cada capa visible, para depilar el vinil más fácil.', 'mm', 0, 50, 0.5); if (m == null) return;
    st.lastWeed = m;
    for (const l of userLayers()) {
      if (!l.visible) continue;
      for (const it of [...l.children]) if (it.data?.weed) it.remove();
      const items = l.children.filter((c) => !c.data?.reg); if (!items.length) continue;
      const b = selBounds(items).expand(m * 2);
      const box = new pp.Path.Rectangle({rectangle: b, insert: false}); box.strokeColor = l.data.color || '#ff0000'; box.strokeWidth = 0.2; box.fillColor = null; box.data = {weed: true};
      l.addChild(box);
    }
    commit('Marcos de depilado agregados');
  }
  function regMarks() {
    const all = []; for (const l of userLayers()) if (l.visible) for (const it of [...l.children]) { if (it.data?.reg) it.remove(); else all.push(it); }
    if (!all.length) return; const b = selBounds(all), off = 8;
    const spots = [b.topLeft.add(new pp.Point(-off, -off)), b.topRight.add(new pp.Point(off, -off)), b.bottomLeft.add(new pp.Point(-off, off))];
    for (const l of userLayers()) {
      if (!l.visible) continue;
      for (const p of spots) {
        const g = new pp.Group({insert: false, data: {reg: true}});
        const c = new pp.Path.Circle({center: p, radius: 2.5, insert: false}); const h = new pp.Path.Line({from: p.add(new pp.Point(-5, 0)), to: p.add(new pp.Point(5, 0)), insert: false}); const v = new pp.Path.Line({from: p.add(new pp.Point(0, -5)), to: p.add(new pp.Point(0, 5)), insert: false});
        for (const x of [c, h, v]) { x.strokeColor = l.data.color || '#000000'; x.strokeWidth = 0.25; x.fillColor = null; }
        g.addChildren([c, h, v]); l.addChild(g);
      }
    }
    commit('Marcas de registro en todas las capas (cada capa se alinea con ellas al planchar)');
  }
  async function knockout() {
    const ov = await askNumber('Quitar lo que queda debajo', 'Encimado (mm) que se deja debajo de la capa de arriba', st.lastTrap ?? 0.5, 'Cada capa pierde la parte que queda tapada por las capas de arriba, dejando un borde de encimado para que no queden huecos al planchar. Evita planchar vinil sobre vinil de más (queda grueso y se despega).', 'mm', 0, 10, 0.1); if (ov == null) return;
    st.lastTrap = ov;
    const layers = userLayers().filter((l) => l.visible); let changed = 0;
    for (let i = 0; i < layers.length - 1; i++) {
      const above = layers.slice(i + 1).flatMap((l) => l.children.filter((c) => !c.data?.weed && !c.data?.reg && !(c instanceof pp.Raster)));
      if (!above.length) continue;
      const cover = clipRings(above.flatMap((it) => solidRings(it)), [], 'union');
      const shrink = offsetRegion(cover, -ov);
      for (const it of [...layers[i].children]) {
        if (it.data?.weed || it.data?.reg || it instanceof pp.Raster) continue;
        const rings = solidRings(it); if (!rings.length) continue;
        const left = clipRings(rings, shrink, 'diff');
        const src = firstStyled(it); const nu = ringsToItem(left); nu.fillColor = src?.fillColor || hex(src?.strokeColor) || '#000000'; nu.strokeColor = null; nu.strokeWidth = 0;
        it.parent.insertChild(it.index, nu); it.remove(); changed++;
      }
    }
    setSel([]); if (changed) commit(`Listo: cada capa deja ${fmt(ov)} mm debajo de la de arriba`); else toast('No hay capas encimadas.', 'info');
  }

  /* ---------- Nombres en dos capas (fuentes de dos colores) */
  async function namesDialog() {
    const list = await loadFonts(); if (!list.length) { toast('No se encontraron fuentes.', 'warn'); return; }
    const fams = [...new Set(list.map((f) => f.family))];
    const dl = el('datalist'); dl.id = 'dsFamList'; dl.append(...fams.map((f) => new Option(f)));
    const fontPick = (label, initial) => {
      const wrap = el('div', 'ds-fontpick'); const fam = el('input'); fam.setAttribute('list', 'dsFamList'); fam.placeholder = 'Busca la fuente…'; fam.value = initial?.family || '';
      const sty = el('select'); const fill = () => { const opts = list.filter((f) => f.family === fam.value); sty.replaceChildren(...opts.map((f) => new Option(f.style, f.file))); if (initial && opts.some((o) => o.file === initial.file)) sty.value = initial.file; };
      fam.addEventListener('change', () => { fill(); upd(); }); fam.addEventListener('input', () => { if (fams.includes(fam.value)) { fill(); upd(); } }); sty.onchange = () => upd(); fill();
      const l1 = el('label', 'ds-field', label); l1.append(fam); const l2 = el('label', 'ds-field', 'Estilo'); l2.append(sty); wrap.append(l1, l2); return {wrap, get: () => list.find((f) => f.file === sty.value)};
    };
    const base = await pickDefaultFont();
    const names = el('textarea', 'ds-names'); names.rows = 6; names.value = st.lastNames || 'Valeria\nSantiago\nXimena'; names.placeholder = 'Un nombre por renglón';
    const f1 = fontPick('Fuente del frente (capa 1)', base);
    const c1 = el('input'); c1.type = 'color'; c1.value = st.namesC1 || '#ffffff';
    const mode = el('select'); mode.append(new Option('Contorno alrededor (sale solo)', 'offset'), new Option('Segunda fuente (fuentes de 2 capas)', 'font'), new Option('Solo una capa', 'none')); mode.value = st.namesMode || 'offset';
    const off = el('input'); off.type = 'number'; off.step = 0.1; off.value = st.namesOff ?? 1.5;
    const f2 = fontPick('Fuente del fondo (capa 2)', base);
    const c2 = el('input'); c2.type = 'color'; c2.value = st.namesC2 || '#d81b60';
    const sh = el('input'); sh.type = 'text'; sh.value = st.namesShadow || '0, 0'; sh.title = 'Desplazamiento de la capa 2 en mm (x, y), p. ej. sombra 0.8, 0.8';
    const sizeMode = el('select'); sizeMode.append(new Option('Mismo alto de letra', 'height'), new Option('Mismo ancho', 'width'), new Option('Que quepa en un recuadro', 'box')); sizeMode.value = st.namesSizeMode || 'height';
    const sw = el('input'); sw.type = 'number'; sw.value = st.namesW ?? 100; sw.step = 1; const shh = el('input'); shh.type = 'number'; shh.value = st.namesH ?? 25; shh.step = 1;
    const weldC = el('input'); weldC.type = 'checkbox'; weldC.checked = st.namesWeld ?? true;
    const weedC = el('input'); weedC.type = 'checkbox'; weedC.checked = st.namesWeed ?? true;
    const gap = el('input'); gap.type = 'number'; gap.value = st.namesGap ?? 6; gap.step = 1;
    const lsp = el('input'); lsp.type = 'number'; lsp.value = st.namesLsp ?? 0; lsp.step = 0.1; lsp.title = 'Espacio entre letras o números, en mm del tamaño final (negativo = más juntas)';
    const prev = el('div', 'ds-names-prev'); prev.textContent = 'Vista previa…';
    const row = (...kids) => { const r = el('div', 'ds-row'); r.append(...kids); return r; };
    const lab = (t, n) => { const l = el('label', 'ds-field', t); l.append(n); return l; };
    const l2wrap = el('div', 'ds-sub');
    const paintMode = () => { off.parentElement.hidden = mode.value !== 'offset'; f2.wrap.hidden = mode.value !== 'font'; sh.parentElement.hidden = mode.value !== 'font'; c2.parentElement.hidden = mode.value === 'none'; shh.parentElement.hidden = sizeMode.value === 'width' ? true : false; sw.parentElement.hidden = sizeMode.value === 'height'; };
    l2wrap.append(lab('Capa 2', mode), row(lab('Contorno (mm)', off), lab('Color capa 2', c2)), f2.wrap, lab('Desplazar capa 2 (x, y mm)', sh));
    const body = [dl, el('div', 'ds-cols')];
    const left = el('div', 'ds-col'), right = el('div', 'ds-col');
    left.append(lab('Nombres (uno por renglón)', names), f1.wrap, lab('Color capa 1', c1), l2wrap);
    right.append(row(lab('Tamaño', sizeMode)), row(lab('Ancho (mm)', sw), lab('Alto (mm)', shh)), row(lab('Espacio entre letras (mm)', lsp), lab('Separación entre nombres (mm)', gap)), (() => { const l = el('label', 'check'); l.append(weldC, document.createTextNode(' Soldar letras (para letra cursiva)')); return l; })(), (() => { const l = el('label', 'check'); l.append(weedC, document.createTextNode(' Marco de depilado por nombre')); return l; })(), prev);
    body[1].append(left, right);
    let pT = 0;
    const upd = () => { paintMode(); clearTimeout(pT); pT = setTimeout(async () => { try { const g = await buildNames(true); prev.replaceChildren(g ? svgThumb(g) : el('span', 'note', 'Escribe al menos un nombre.')); g?.remove(); } catch (e) { prev.textContent = e.message; } }, 250); };
    for (const n of [names, c1, mode, off, c2, sh, sizeMode, sw, shh, weldC, weedC, gap, lsp]) n.addEventListener('input', upd);
    const opts = () => ({names: names.value.split('\n').map((s) => s.trim()).filter(Boolean), f1: f1.get(), c1: c1.value, mode: mode.value, off: Number(off.value) || 0, f2: f2.get(), c2: c2.value, shadow: sh.value.split(',').map((v) => Number(v) || 0), sizeMode: sizeMode.value, w: Number(sw.value) || 100, h: Number(shh.value) || 25, weld: weldC.checked, weed: weedC.checked, gap: Number(gap.value) || 0, lsp: Number(lsp.value) || 0});
    async function buildNames(preview) {
      const o = opts(); if (!o.names.length || !o.f1) return null;
      const list2 = preview ? o.names.slice(0, 4) : o.names;
      const out = new pp.Group({insert: false}); let y = 0;
      for (const name of list2) {
        // El espacio entre letras se da en mm del tamaño final: se arma una vez para saber la escala y se ajusta.
        const make = async (sp) => {
          const spec = (f) => ({text: name, file: f.file, family: f.family, size: 20, spacing: sp, lineGap: 1.2, align: 'left', arc: 0, weld: o.weld});
          const top = await textPath(lz, spec(o.f1)); top.fillColor = o.c1;
          let back = null;
          if (o.mode === 'font' && o.f2) { back = await textPath(lz, spec(o.f2)); }
          const g = new pp.Group({insert: false, children: back ? [back, top] : [top]});
          const b0 = g.bounds; let k = 1;
          if (o.sizeMode === 'height') k = o.h / b0.height; else if (o.sizeMode === 'width') k = o.w / b0.width; else k = Math.min(o.w / b0.width, o.h / b0.height);
          return {g, top, back, k};
        };
        let r1 = await make(0);
        if (o.lsp) { for (let i = 0; i < 2; i++) { const r2 = await make(o.lsp / r1.k); r1 = r2; } }
        const {g, top} = r1; let {back, k} = r1;
        const b0 = g.bounds;
        if (back && o.mode === 'font') back.translate(new pp.Point((o.shadow[0] || 0) / k, (o.shadow[1] || 0) / k));
        g.scale(k, b0.topLeft);
        if (o.mode === 'offset' && o.off > 0) { const rings = offsetRegion(solidRings(top), o.off); back = ringsToItem(rings); g.insertChild(0, back); }
        if (back) { back.fillColor = o.c2; back.strokeColor = null; back.data = {namesLayer: 2}; }
        top.data = {namesLayer: 1, text: null};
        g.position = new pp.Point(g.bounds.width / 2, y + g.bounds.height / 2); y += g.bounds.height + o.gap;
        g.data = {name};
        out.addChild(g);
      }
      return out;
    }
    upd();
    const r = await modal('Nombres en dos capas (vinil / flock)', body, [{label: 'Cancelar', value: 'no'}, {label: 'Crear nombres', value: 'ok', kind: 'primary'}]);
    if (r !== 'ok') return;
    const o = opts(); Object.assign(st, {lastNames: names.value, namesC1: o.c1, namesC2: o.c2, namesMode: o.mode, namesOff: o.off, namesShadow: sh.value, namesSizeMode: o.sizeMode, namesW: o.w, namesH: o.h, namesWeld: o.weld, namesWeed: o.weed, namesGap: o.gap, namesLsp: o.lsp});
    const all = await buildNames(false); if (!all) return;
    const L2 = o.mode !== 'none' ? newLayer('Nombres · capa 2 (fondo)', {color: o.c2}) : null;
    const L1 = newLayer('Nombres · capa 1 (frente)', {color: o.c1});
    const origin = new pp.Point(10, 10).subtract(all.bounds.topLeft);
    const created = [];
    for (const g of [...all.children]) {
      g.translate(origin);
      const parts = [...g.children];
      const top = parts.find((p) => p.data?.namesLayer === 1), back = parts.find((p) => p.data?.namesLayer === 2);
      const box = o.weed ? g.bounds.expand(4) : null;
      for (const [layer, item, color] of [[L1, top, o.c1], [L2, back, o.c2]]) {
        if (!layer || !item) continue;
        const grp = new pp.Group({insert: false, data: {name: g.data.name}}); item.data = {}; grp.addChild(item);
        if (box) { const w = new pp.Path.Rectangle({rectangle: box, insert: false}); w.strokeColor = color; w.strokeWidth = 0.2; w.fillColor = null; w.data = {weed: true}; grp.addChild(w); }
        layer.addChild(grp); created.push(grp);
      }
    }
    if (all.bounds.width + 20 > doc.w || all.bounds.height + 20 > doc.h) { doc.w = Math.max(doc.w, Math.ceil(all.bounds.width + 20)); doc.h = Math.max(doc.h, Math.ceil(all.bounds.height + 20)); drawBoard(); }
    dropEmptyLayers(); setSel(created); commit(`${o.names.length} nombre(s) en ${L2 ? 2 : 1} capa(s)`); fit();
  }
  function svgThumb(item) {
    const b = item.bounds; const svg = item.exportSVG({asString: true});
    const wrap = el('div'); wrap.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x - 2} ${b.y - 2} ${b.width + 4} ${b.height + 4}" style="width:100%;max-height:260px;background:#9aa3ad">${svg}</svg>`;
    return wrap.firstChild;
  }

  /* ============================================================ imágenes: importar y vectorizar */
  function placeRaster(dataUrl, name) {
    const l = ensureLayer(); if (!l) return;
    const r = new pp.Raster({source: dataUrl, insert: false});
    r.onLoad = () => {
      const px = 25.4 / 96; r.scale(px); // 96 ppp
      const max = Math.min(doc.w, doc.h) * 0.8; if (r.bounds.width > max || r.bounds.height > max) r.scale(max / Math.max(r.bounds.width, r.bounds.height));
      r.position = view.center; r.data = {name}; l.addChild(r); setSel([r]); commit('Imagen agregada · Imagen › Vectorizar para convertirla en vectores');
    };
  }
  async function traceDialog() {
    const r = sel.find((it) => it instanceof pp.Raster); if (!r) { toast('Elige una imagen (Archivo › Importar) para vectorizarla.', 'info'); return; }
    const img = r.image;
    const mode = el('select'); mode.append(new Option('Blanco y negro (un color)', 'bw'), new Option('A colores (separa cada color)', 'color')); mode.value = st.traceMode || 'bw';
    const thr = el('input'); thr.type = 'range'; thr.min = 1; thr.max = 254; thr.value = st.traceThr ?? 128;
    const inv = el('input'); inv.type = 'checkbox';
    const colors = el('input'); colors.type = 'number'; colors.min = 2; colors.max = 12; colors.value = st.traceColors ?? 4;
    const dropBg = el('input'); dropBg.type = 'checkbox'; dropBg.checked = true;
    const smooth = el('input'); smooth.type = 'range'; smooth.min = 0; smooth.max = 4; smooth.step = 0.1; smooth.value = st.traceSmooth ?? 1.2;
    const speck = el('input'); speck.type = 'range'; speck.min = 0; speck.max = 200; speck.value = st.traceSpeck ?? 12;
    const detail = el('select'); detail.append(new Option('Normal (rápido)', '700'), new Option('Alto', '1200'), new Option('Muy alto (lento)', '2000')); detail.value = st.traceDetail || '1200';
    const keep = el('input'); keep.type = 'checkbox'; keep.checked = false;
    const prev = el('div', 'ds-names-prev'); const info = el('p', 'note');
    const lab = (t, n) => { const l = el('label', 'ds-field', t); l.append(n); return l; };
    const chk = (n, t) => { const l = el('label', 'check'); l.append(n, document.createTextNode(' ' + t)); return l; };
    const bwRow = el('div', 'ds-sub'); bwRow.append(lab('Umbral (más alto = más negro)', thr), chk(inv, 'Invertir (vectorizar lo claro)'));
    const colRow = el('div', 'ds-sub'); colRow.append(lab('Número de colores', colors), chk(dropBg, 'Quitar el fondo (color de las orillas)'));
    const paintMode = () => { bwRow.hidden = mode.value !== 'bw'; colRow.hidden = mode.value !== 'color'; };
    let res = null, t = 0;
    const run = () => { paintMode(); clearTimeout(t); t = setTimeout(() => {
      try {
        res = vectorize(img, {mode: mode.value, threshold: Number(thr.value), invert: inv.checked, colors: Number(colors.value), dropBg: dropBg.checked, maxSide: Number(detail.value), speckle: Number(speck.value)});
        const g = buildTrace(res, r.bounds, Number(smooth.value), true);
        prev.replaceChildren(svgThumb(g)); info.textContent = `${res.layers.length} color(es) · ${g.children.reduce((a, c) => a + (c.children?.length || 1), 0)} contornos`; g.remove();
      } catch (e) { info.textContent = 'Error: ' + e.message; }
    }, 200); };
    for (const n of [mode, thr, inv, colors, dropBg, smooth, speck, detail]) n.addEventListener('input', run);
    run();
    const body = [lab('Modo', mode), bwRow, colRow, lab('Suavizado de curvas', smooth), lab('Ignorar manchas pequeñas', speck), lab('Detalle', detail), chk(keep, 'Conservar la imagen debajo'), prev, info];
    const ok = await modal('Vectorizar imagen', body, [{label: 'Cancelar', value: 'no'}, {label: 'Vectorizar', value: 'ok', kind: 'primary'}]);
    if (ok !== 'ok' || !res) return;
    Object.assign(st, {traceMode: mode.value, traceThr: Number(thr.value), traceColors: Number(colors.value), traceSmooth: Number(smooth.value), traceSpeck: Number(speck.value), traceDetail: detail.value});
    const g = buildTrace(res, r.bounds, Number(smooth.value), false);
    const made = [];
    if (mode.value === 'color') { for (const c of [...g.children]) { const l = newLayer(`Vector ${hex(c.fillColor)}`, {color: hex(c.fillColor)}); l.addChild(c); made.push(c); } }
    else { r.layer.activate(); r.layer.addChild(g.children[0]); made.push(r.layer.lastChild); }
    if (!keep.checked) r.remove(); else r.opacity = 0.35;
    dropEmptyLayers(); setSel(made); commit('Imagen vectorizada');
  }
  function buildTrace(res, bounds, smooth, preview) {
    const g = new pp.Group({insert: false}); const sx = bounds.width / res.w, sy = bounds.height / res.h;
    for (const L of res.layers) {
      const rings = L.rings.map((r) => r.map(([x, y]) => [bounds.x + x * sx, bounds.y + y * sy]));
      const tol = Math.max(0.005, (0.35 + smooth * 0.55) * sx);
      const paths = smoothRings(rings, tol);
      const cp = new pp.CompoundPath({children: paths, fillRule: 'evenodd', insert: false}); cp.fillColor = L.color; cp.strokeColor = null;
      g.addChild(cp);
    }
    return g;
  }

  /* ============================================================ importar, abrir, guardar, exportar */
  function svgUnits(text) {
    const m = /<svg\b[^>]*>/i.exec(text); const tag = m ? m[0] : '';
    const attr = (n) => (new RegExp(`\\s${n}\\s*=\\s*["']([^"']+)["']`, 'i').exec(tag) || [])[1];
    const vb = (attr('viewBox') || '').split(/[\s,]+/).map(Number);
    const unit = (v) => { if (!v) return null; const n = parseFloat(v); const u = (/[a-z%]+$/i.exec(v.trim()) || [''])[0].toLowerCase(); return {mm: n, cm: n * 10, in: n * 25.4, pt: n * 25.4 / 72, pc: n * 25.4 / 6, px: n * 25.4 / (ctx.svgDpi?.() || 96), '': n * 25.4 / (ctx.svgDpi?.() || 96)}[u] ?? null; };
    const w = unit(attr('width'));
    if (w && vb.length === 4 && vb[2] > 0) return w / vb[2];
    if (/Illustrator/i.test(text.slice(0, 600))) return 25.4 / 72;
    return 25.4 / (ctx.svgDpi?.() || 96);
  }
  function importSvgText(text, name) {
    const l = ensureLayer(); if (!l) return;
    let item;
    try { item = project.importSVG(text, {insert: false, expandShapes: true}); } catch (e) { toast('No se pudo leer el SVG: ' + e.message, 'warn'); return; }
    if (!item) return;
    const k = svgUnits(text); item.scale(k, new pp.Point(0, 0));
    // quita rectángulos de recorte vacíos que agrega importSVG
    item.clipped = false;
    l.addChild(item); item.position = view.center.getDistance(item.position) > 1e5 ? view.center : view.center;
    item.data = {name};
    setSel([item]); commit(`«${name}» importado`);
  }
  async function importFiles() {
    const files = await lz.studio.open([{name: 'Diseños e imágenes', extensions: ['svg', 'png', 'jpg', 'jpeg', 'webp', 'lzdiseno']}], true);
    for (const f of files) await ingest(f);
  }
  async function ingest(f) {
    if (f.error) { toast(`${f.name}: ${f.error}`, 'warn'); return; }
    if (/\.lzdiseno$/i.test(f.name)) { openDocText(f.text, f.path); return; }
    if (f.dataUrl) placeRaster(f.dataUrl, f.name);
    else if (f.text && /<svg/i.test(f.text)) importSvgText(f.text, f.name);
  }
  async function openDoc() {
    if (doc.dirty && !(await confirmDiscard())) return;
    const [f] = await lz.studio.open([{name: 'Diseño LZ', extensions: ['lzdiseno']}, {name: 'SVG', extensions: ['svg']}], false);
    if (!f) return;
    if (/\.svg$/i.test(f.name)) { newDoc(true); importSvgText(f.text, f.name); doc.name = f.name.replace(/\.svg$/i, ''); paintTitle(); return; }
    openDocText(f.text, f.path);
  }
  function openDocText(text, p) {
    try { const d = JSON.parse(text); if (d.format !== 'lz-diseno') throw Error('no es un diseño de LZ Nest'); loadSnapshot(d.snapshot); doc.name = d.name || 'Diseño'; doc.path = p || null; doc.dirty = false; undo = []; redo = []; lastSnap = snapshot(); fit(); paintTitle(); scheduleAutosave(); }
    catch (e) { toast('No se pudo abrir: ' + e.message, 'warn'); }
  }
  async function confirmDiscard() { const r = await modal('Diseño sin guardar', [el('p', '', 'Hay cambios sin guardar en este diseño. ¿Continuar de todos modos? (Se pierden si no lo guardas.)')], [{label: 'Cancelar', value: 'no'}, {label: 'Guardar primero', value: 'save'}, {label: 'Continuar sin guardar', value: 'go', kind: 'primary'}]); if (r === 'save') return save(); return r === 'go'; }
  async function save(as = false) {
    const name = (doc.name || 'diseno').replace(/[\\/:*?"<>|]+/g, '-') + '.lzdiseno';
    const p = await lz.studio.saveFile(docText(), name, [{name: 'Diseño LZ', extensions: ['lzdiseno']}], as ? null : doc.path);
    if (!p) return false;
    doc.path = p; doc.name = p.split(/[\\/]/).pop().replace(/\.lzdiseno$/i, ''); doc.dirty = false; paintTitle(); scheduleAutosave(); toast('Diseño guardado.', 'ok'); return true;
  }
  async function newDoc(skipAsk) {
    if (!skipAsk && doc.dirty && !(await confirmDiscard())) return;
    let w = doc.w, h = doc.h;
    if (!skipAsk) {
      const preset = el('select'); preset.append(new Option('Personalizado', ''), ...BOARD_PRESETS.map(([n, pw, ph]) => new Option(n, `${pw}x${ph}`)));
      const iw = el('input'); iw.type = 'number'; iw.value = w; const ih = el('input'); ih.type = 'number'; ih.value = h;
      preset.onchange = () => { if (preset.value) { const [a, b] = preset.value.split('x').map(Number); iw.value = a; ih.value = b; } };
      const lab = (t, n) => { const l = el('label', 'ds-field', t); l.append(n); return l; };
      const r = await modal('Nuevo diseño', [lab('Tamaño', preset), (() => { const d = el('div', 'ds-row'); d.append(lab('Ancho (mm)', iw), lab('Alto (mm)', ih)); return d; })()], [{label: 'Cancelar', value: 'no'}, {label: 'Crear', value: 'ok', kind: 'primary'}]);
      if (r !== 'ok') return; w = Math.max(5, Number(iw.value) || 300); h = Math.max(5, Number(ih.value) || 200);
    }
    for (const l of userLayers()) l.remove();
    doc.w = w; doc.h = h; doc.name = 'Diseño sin título'; doc.path = null; doc.dirty = false; undo = []; redo = [];
    newLayer('Capa 1'); sel = []; lastSnap = snapshot(); fit(); paintTitle(); scheduleAutosave(); paintAll();
  }
  async function boardSize(w, h) { doc.w = Math.max(5, w); doc.h = Math.max(5, h); drawBoard(); commit('Mesa de trabajo cambiada'); }
  function fitBoardToArt() { const all = userLayers().flatMap((l) => l.children); if (!all.length) return; const b = selBounds(all); const m = 5; for (const it of all) it.translate(new pp.Point(m - b.left, m - b.top)); doc.w = Math.ceil(b.width + m * 2); doc.h = Math.ceil(b.height + m * 2); drawBoard(); commit('Mesa ajustada al diseño'); fit(); }

  /** SVG de lo visible (o de una capa), en mm. opts: {layers, mirror, onlySel, recolor} */
  function exportSvg(opts = {}) {
    const layers = opts.layers || userLayers().filter((l) => l.visible);
    let bx = 0, by = 0, bw = doc.w, bh = doc.h;
    if (opts.onlySel && sel.length) { const b = selBounds(); bx = b.x; by = b.y; bw = b.width; bh = b.height; }
    if (opts.fitContent) { const items = layers.flatMap((l) => l.children.filter((c) => c.visible)); if (items.length) { const b = selBounds(items).expand(opts.margin || 0); bx = b.x; by = b.y; bw = b.width; bh = b.height; } }
    const parts = [];
    for (const l of layers) {
      const tmp = l.clone({insert: false, deep: true});
      if (opts.onlySel) for (const c of [...tmp.children]) if (!sel.some((s) => s.layer === l && s.index === c.index)) c.remove();
      if (opts.recolor) tmp.children.forEach(function walk(it) { if (it.children && !(it instanceof pp.CompoundPath)) it.children.forEach(walk); else if (!(it instanceof pp.Raster)) opts.recolor(it); });
      const inner = tmp.children.filter((c) => c.visible).map((c) => c.exportSVG({asString: true, matchShapes: false, precision: 4}).replace(/ xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '').replace(/ data-paper-[a-z]+="[^"]*"/g, '')).join('');
      parts.push(`<g id="capa${layers.indexOf(l) + 1}_${escAttr(l.name.replace(/[^A-Za-z0-9_-]+/g, '_'))}" inkscape:label="${escAttr(l.name)}" inkscape:groupmode="layer">${inner}</g>`);
    }
    const mirror = opts.mirror ? ` transform="translate(${fmt(bx * 2 + bw, 4)} 0) scale(-1 1)"` : '';
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${fmt(bw, 3)}mm" height="${fmt(bh, 3)}mm" viewBox="${fmt(bx, 3)} ${fmt(by, 3)} ${fmt(bw, 3)} ${fmt(bh, 3)}">\n<!-- Hecho en LZ Nest · Diseño -->\n<g${mirror}>${parts.join('\n')}</g>\n</svg>\n`;
  }
  const escAttr = (s) => String(s).replace(/[&"<>]/g, (c) => ({'&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;'}[c]));
  async function rasterize(svg, wmm, hmm, dpi, type, bg) {
    const wpx = Math.max(1, Math.round(wmm / 25.4 * dpi)), hpx = Math.max(1, Math.round(hmm / 25.4 * dpi));
    if (wpx * hpx > 120e6) throw Error('La imagen saldría demasiado grande: baja la resolución.');
    const img = new Image(); const url = URL.createObjectURL(new Blob([svg], {type: 'image/svg+xml'}));
    try {
      await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(Error('no se pudo dibujar')); img.src = url; });
      const c = document.createElement('canvas'); c.width = wpx; c.height = hpx; const g = c.getContext('2d');
      if (bg) { g.fillStyle = bg; g.fillRect(0, 0, wpx, hpx); }
      g.drawImage(img, 0, 0, wpx, hpx);
      const blob = await new Promise((ok) => c.toBlob(ok, type, 0.92));
      return new Uint8Array(await blob.arrayBuffer());
    } finally { URL.revokeObjectURL(url); }
  }
  function exportDxf(layers) {
    // DXF R12 con polilíneas (curvas aplanadas a 0.05 mm). Y hacia arriba, como en CAD.
    const out = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '9', '$MEASUREMENT', '70', '1', '0', 'ENDSEC', '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', String(layers.length)];
    const lname = (l) => l.name.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 30) || 'CAPA';
    for (const l of layers) out.push('0', 'LAYER', '2', lname(l), '70', '0', '62', '7', '6', 'CONTINUOUS');
    out.push('0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES');
    for (const l of layers) for (const it of l.children) { if (!it.visible) continue; for (const r of itemRings(it, 0.05)) {
      out.push('0', 'POLYLINE', '8', lname(l), '66', '1', '70', r.closed ? '1' : '0');
      for (const [x, y] of r.pts) out.push('0', 'VERTEX', '8', lname(l), '10', x.toFixed(4), '20', (doc.h - y).toFixed(4));
      out.push('0', 'SEQEND');
    } }
    out.push('0', 'ENDSEC', '0', 'EOF');
    return out.join('\n');
  }
  async function exportDialog() {
    const fmtSel = el('select'); fmtSel.append(new Option('SVG (vectores, para Illustrator, Inkscape, plotter, láser)', 'svg'), new Option('PNG (imagen, fondo transparente)', 'png'), new Option('JPG (imagen, fondo blanco)', 'jpg'), new Option('PDF (vectores, para imprimir)', 'pdf'), new Option('DXF (CAD: AutoCAD, plotters)', 'dxf')); fmtSel.value = st.expFmt || 'svg';
    const scope = el('select'); scope.append(new Option('Todo lo visible (tamaño de la mesa)', 'all'), new Option('Solo lo seleccionado', 'sel'), new Option('Cada capa en un archivo (vinil por color)', 'layers'), new Option('Recortado al diseño', 'fit')); scope.value = st.expScope || 'all';
    const dpi = el('select'); for (const d of [150, 300, 600, 1200]) dpi.append(new Option(`${d} ppp`, d)); dpi.value = st.expDpi || '300';
    const mir = el('input'); mir.type = 'checkbox'; mir.checked = !!st.expMirror;
    const lab = (t, n) => { const l = el('label', 'ds-field', t); l.append(n); return l; };
    const dpiL = lab('Resolución', dpi); const paint = () => { dpiL.hidden = !['png', 'jpg'].includes(fmtSel.value); }; fmtSel.onchange = paint; paint();
    const chk = el('label', 'check'); chk.append(mir, document.createTextNode(' Espejo (para vinil textil / planchado)'));
    const r = await modal('Exportar', [lab('Formato', fmtSel), lab('Qué exportar', scope), dpiL, chk], [{label: 'Cancelar', value: 'no'}, {label: 'Exportar', value: 'ok', kind: 'primary'}]);
    if (r !== 'ok') return;
    Object.assign(st, {expFmt: fmtSel.value, expScope: scope.value, expDpi: dpi.value, expMirror: mir.checked});
    const base = (doc.name || 'diseno').replace(/[\\/:*?"<>|]+/g, '-');
    const make = async (o, name) => {
      const svg = exportSvg({...o, mirror: mir.checked});
      const vb = /viewBox="([^"]+)"/.exec(svg)[1].split(' ').map(Number);
      const f = fmtSel.value;
      if (f === 'svg') return {name: name + '.svg', data: svg};
      if (f === 'png' || f === 'jpg') return {name: name + '.' + f, data: await rasterize(svg, vb[2], vb[3], Number(dpi.value), f === 'png' ? 'image/png' : 'image/jpeg', f === 'jpg' ? '#ffffff' : null)};
      if (f === 'pdf') return {name: name + '.pdf', data: await lz.studio.pdf(svg.replace(/^<\?xml[^>]*>\s*/, ''), vb[2], vb[3])};
      if (f === 'dxf') return {name: name + '.dxf', data: exportDxf(o.layers || userLayers().filter((l) => l.visible))};
      return null;
    };
    try {
      if (scope.value === 'layers') {
        const files = []; for (const l of userLayers().filter((x) => x.visible && x.children.length)) files.push(await make({layers: [l]}, `${base} - ${l.name}`));
        const dir = await lz.studio.saveMany(files); if (dir) toast(`${files.length} archivos guardados en ${dir}`, 'ok', 7000);
      } else {
        const file = await make({onlySel: scope.value === 'sel', fitContent: scope.value === 'fit', margin: 1}, base);
        const ext = file.name.split('.').pop();
        const p = await lz.studio.saveFile(file.data, file.name, [{name: ext.toUpperCase(), extensions: [ext]}]); if (p) toast('Exportado: ' + p, 'ok', 6000);
      }
    } catch (e) { toast('No se pudo exportar: ' + e.message, 'warn', 7000); }
  }
  async function sendToNest() {
    const visible = userLayers().filter((l) => l.visible && l.children.length); if (!visible.length) { toast('No hay nada visible para mandar.', 'info'); return; }
    const mode = el('select'); mode.append(new Option('Rellenos se graban (negro) y líneas se cortan (rojo)', 'laser'), new Option('Todo se corta (contornos rojos)', 'cut'), new Option('Conservar mis colores tal cual', 'keep')); mode.value = st.sendMode || 'laser';
    const which = el('select'); which.append(new Option('Todo lo visible junto', 'all'), new Option('Cada capa como diseño aparte', 'layers'), new Option('Solo lo seleccionado', 'sel')); which.value = sel.length ? 'sel' : 'all';
    const lab = (t, n) => { const l = el('label', 'ds-field', t); l.append(n); return l; };
    const r = await modal('Mandar al Acomodo', [lab('Cómo usar los colores', mode), lab('Qué mandar', which), el('p', 'note', 'En el Acomodo el rojo es corte, el azul es marcado y el negro es grabado. Puedes cambiar la velocidad y potencia de cada uno en Capas.')], [{label: 'Cancelar', value: 'no'}, {label: 'Mandar', value: 'ok', kind: 'primary'}]);
    if (r !== 'ok') return; st.sendMode = mode.value;
    const recolor = mode.value === 'keep' ? null : (it) => {
      const f = hex(it.fillColor), s = hex(it.strokeColor);
      if (mode.value === 'cut') { if (f || s) { it.fillColor = null; it.strokeColor = '#ff0000'; it.strokeWidth = 0.1; } return; }
      if (f) { it.fillColor = '#000000'; if (s) { it.strokeColor = '#ff0000'; it.strokeWidth = 0.1; } } else if (s) { it.strokeColor = s === '#0000ff' ? '#0000ff' : '#ff0000'; it.strokeWidth = 0.1; }
    };
    const files = which.value === 'layers' ? visible.map((l) => ({kind: 'svg', name: `${doc.name} - ${l.name}.svg`, text: exportSvg({layers: [l], recolor, fitContent: true})}))
      : [{kind: 'svg', name: `${doc.name}.svg`, text: exportSvg({onlySel: which.value === 'sel', recolor, fitContent: which.value !== 'sel'})}];
    await ctx.sendToNest(files);
  }

  /* ============================================================ panel derecho, barra de propiedades, menús */
  function buildPanels() {
    $('dsPanelHide').onclick = () => setPanel(false); $('dsReopen').onclick = () => setPanel(true);
    for (const h of document.querySelectorAll('.ds-sec > h3')) h.onclick = () => h.parentElement.classList.toggle('closed');
    // Alinear
    const al = $('dsAlign'); al.replaceChildren();
    for (const [k, ic, t] of [['left', 'align-start-vertical', 'Alinear a la izquierda'], ['hcenter', 'align-center-vertical', 'Centrar horizontal'], ['right', 'align-end-vertical', 'Alinear a la derecha'], ['top', 'align-start-horizontal', 'Alinear arriba'], ['vcenter', 'align-center-horizontal', 'Centrar vertical'], ['bottom', 'align-end-horizontal', 'Alinear abajo'], ['dh', 'align-horizontal-distribute-center', 'Repartir parejo (horizontal)'], ['dv', 'align-vertical-distribute-center', 'Repartir parejo (vertical)']]) {
      const b = el('button', 'ds-ib'); b.type = 'button'; b.title = t; b.setAttribute('aria-label', t); b.innerHTML = icon(ic); b.onclick = () => (k === 'dh' ? distribute('h') : k === 'dv' ? distribute('v') : align(k)); al.append(b);
    }
    const to = el('select', 'ds-mini'); to.append(new Option('a la selección', 'sel'), new Option('a la mesa', 'board')); to.onchange = () => { st.alignTo = to.value; }; to.title = 'Con un solo objeto siempre se alinea a la mesa';
    al.append(to);
    // Buscatrazos
    const pf = $('dsPath'); pf.replaceChildren();
    for (const [k, ic, t] of [['unite', 'squares-unite', 'Unir (soldar)'], ['subtractFront', 'squares-subtract', 'Restar el de enfrente'], ['intersect', 'squares-intersect', 'Intersectar (dejar lo común)'], ['exclude', 'squares-exclude', 'Excluir (quitar lo común)'], ['divide', 'split', 'Dividir en piezas']]) {
      const b = el('button', 'ds-ib'); b.type = 'button'; b.title = t; b.setAttribute('aria-label', t); b.innerHTML = icon(ic); b.onclick = () => pathfinder(k); pf.append(b);
    }
    const ops = $('dsPathOps'); ops.replaceChildren();
    for (const [t, fn, tip] of [['Deformar…', warpDialog, 'Arco, bandera, onda, abombar… para texto y figuras'], ['Contorno…', offsetSel, 'Contorno desplazado (offset): silueta alrededor'], ['Solidificar', solidify, 'Convierte líneas en figuras rellenas (expandir trazo)'], ['Esquinas…', () => roundSel(), 'Redondear esquinas'], ['Simplificar…', simplifySel, 'Menos nodos, curvas más suaves']]) { const b = el('button', 'btn small', t); b.type = 'button'; b.title = tip; b.onclick = fn; ops.append(b); }
    // Color
    $('dsFillSw').onclick = () => pickColor('fill'); $('dsStrokeSw').onclick = () => pickColor('stroke');
    $('dsFillNone').onclick = () => setFill(null); $('dsStrokeNone').onclick = () => setStroke(null);
    $('dsSwap').onclick = () => { const f = st.fill; setFill(st.stroke); setStroke(f); };
    $('dsSW').onchange = () => setStrokeWidth(Math.max(0, Number($('dsSW').value) || 0));
    // Capas
    $('dsLayerAdd').onclick = () => { newLayer(); commit('Capa nueva'); };
    $('dsLayerDup').onclick = () => { const a = activeLayer(); if (!a) return; const c = a.clone(); c.name = a.name + ' copia'; c.data = {...a.data}; c.insertAbove(a); c.activate(); commit('Capa duplicada'); };
    $('dsLayerDel').onclick = async () => { const a = activeLayer(); if (!a || userLayers().length < 2) { toast('Debe quedar al menos una capa.', 'info'); return; } if (a.children.length && (await modal('Borrar capa', [el('p', '', `La capa «${a.name}» tiene ${a.children.length} objeto(s). ¿Borrarla?`)], [{label: 'Cancelar', value: 'no'}, {label: 'Borrar', value: 'ok', kind: 'primary'}])) !== 'ok') return; a.remove(); userLayers().at(-1).activate(); setSel([]); commit('Capa borrada'); };
    $('dsLayerUp').onclick = () => { const a = activeLayer(); const n = a?.nextSibling; if (n && n.data?.user) { a.insertAbove(n); commit('Capa subida'); } };
    $('dsLayerDown').onclick = () => { const a = activeLayer(); const p = a?.previousSibling; if (p && p.data?.user) { a.insertBelow(p); commit('Capa bajada'); } };
  }
  function setPanel(on) { st.panel = on; $('designview').classList.toggle('ds-nopanel', !on); $('dsReopen').hidden = on; setTimeout(resize, 30); }
  function pickColor(which) {
    const inp = el('input'); inp.type = 'color'; inp.value = (which === 'fill' ? st.fill : st.stroke) || '#000000';
    inp.style.position = 'fixed'; inp.style.left = '-100px'; document.body.append(inp);
    inp.addEventListener('input', () => { if (which === 'fill') { st.fill = inp.value; for (const it of sel) styleDeep(it, (p) => { p.fillColor = inp.value; }); } else { st.stroke = inp.value; for (const it of sel) styleDeep(it, (p) => { p.strokeColor = inp.value; if (!p.strokeWidth) p.strokeWidth = st.sw; }); } paintColors(); });
    inp.addEventListener('change', () => { if (sel.length) commit('Color cambiado'); inp.remove(); });
    inp.click();
  }
  function paintColors() {
    const set = (id, c) => { const n = $(id); n.style.background = c || 'repeating-linear-gradient(45deg,#fff 0 4px,#e6e9ee 4px 8px)'; n.classList.toggle('none', !c); n.title = c || 'Sin color'; };
    // Si hay selección, muestra su color.
    const src = sel.length ? firstStyled(sel[0]) : null;
    const f = src ? hex(src.fillColor) : st.fill, s = src ? hex(src.strokeColor) : st.stroke;
    set('dsFillSw', f); set('dsStrokeSw', s);
    const tsw = $('dsToolSwatch'); if (tsw) { tsw.querySelector('.f').style.background = f || 'transparent'; tsw.querySelector('.s').style.borderColor = s || '#8892a0'; }
    if (src && document.activeElement !== $('dsSW')) $('dsSW').value = src.strokeColor ? fmt(src.strokeWidth, 2) : fmt(st.sw, 2);
    const box = $('dsSwatches'); box.replaceChildren();
    const swatch = (c, title, docColor) => {
      const b = el('button', 'ds-swatch'); b.type = 'button'; b.style.background = c; b.title = `${title}\nClic = relleno · Alt+clic o clic derecho = contorno`;
      b.onclick = (e) => { st.lastSwatch = c; e.altKey ? setStroke(c) : setFill(c); paintDocColorActions(); };
      b.oncontextmenu = (e) => { e.preventDefault(); st.lastSwatch = c; setStroke(c); paintDocColorActions(); };
      if (docColor) b.classList.add('doc'); if (st.lastSwatch === c) b.classList.add('on');
      return b;
    };
    const g1 = el('div', 'ds-swrow'); for (const [c, t] of LASER) g1.append(swatch(c, t)); for (const c of BASIC) g1.append(swatch(c, c));
    const dc = docColors(); const g2 = el('div', 'ds-swrow'); for (const [c, n] of dc.slice(0, 24)) g2.append(swatch(c, `${c} · en el diseño (${n.fill} relleno, ${n.stroke} contorno)`, true));
    box.append(el('small', 'ds-cap', 'Muestras'), g1); if (dc.length) box.append(el('small', 'ds-cap', 'Colores del diseño'), g2);
    paintDocColorActions();
  }
  function paintDocColorActions() {
    const a = $('dsColorActs'); a.replaceChildren(); const c = st.lastSwatch; if (!c) return;
    const inDoc = docColors().some(([h]) => h === c); if (!inDoc) return;
    const b1 = el('button', 'btn small', 'Seleccionar este color'); b1.onclick = () => selectColor(c);
    const b2 = el('button', 'btn small', 'Igualar / cambiar color…'); b2.onclick = () => replaceColor(c);
    a.append(el('span', 'ds-dot'), b1, b2); a.firstChild.style.background = c;
  }
  function paintLayers() {
    const box = $('dsLayers'); box.replaceChildren();
    const act = activeLayer();
    for (const l of [...userLayers()].reverse()) {
      const row = el('div', 'ds-layer'); if (l === act) row.classList.add('on');
      const eye = el('button', 'ds-ib small'); eye.innerHTML = icon(l.visible ? 'eye' : 'eye-off'); eye.title = l.visible ? 'Ocultar capa' : 'Mostrar capa'; eye.onclick = (e) => { e.stopPropagation(); l.visible = !l.visible; if (!l.visible) sel = sel.filter((s) => s.layer !== l); commit(); };
      const lock = el('button', 'ds-ib small'); lock.innerHTML = icon(l.locked ? 'lock' : 'lock-open'); lock.title = l.locked ? 'Desbloquear capa' : 'Bloquear capa'; lock.onclick = (e) => { e.stopPropagation(); l.locked = !l.locked; if (l.locked) sel = sel.filter((s) => s.layer !== l); commit(); };
      const dot = el('button', 'ds-ldot'); dot.style.background = l.data.color || 'transparent'; dot.title = 'Color de la capa (vinil): pinta todo lo de la capa con un color';
      dot.onclick = (e) => { e.stopPropagation(); const inp = el('input'); inp.type = 'color'; inp.value = l.data.color || '#000000'; inp.style.position = 'fixed'; inp.style.left = '-100px'; document.body.append(inp); inp.onchange = () => { l.data = {...l.data, color: inp.value}; l.children.forEach((c) => styleDeep(c, (p) => { if (p.data?.weed || p.parent?.data?.reg) { p.strokeColor = inp.value; return; } if (p.fillColor) p.fillColor = inp.value; else if (p.strokeColor) p.strokeColor = inp.value; })); inp.remove(); commit('Capa pintada'); }; inp.click(); };
      const name = el('span', 'ds-lname', l.name); name.title = 'Doble clic para cambiar el nombre';
      name.ondblclick = (e) => { e.stopPropagation(); const inp = el('input', 'ds-lrename'); inp.value = l.name; name.replaceWith(inp); inp.focus(); inp.select(); const done = (ok) => { if (ok && inp.value.trim()) l.name = inp.value.trim(); commit(); }; inp.onkeydown = (ev) => { if (ev.key === 'Enter') done(true); if (ev.key === 'Escape') done(false); ev.stopPropagation(); }; inp.onblur = () => done(true); };
      const n = el('small', 'ds-lcount', String(l.children.length));
      const selIn = sel.some((s) => s.layer === l); if (selIn) row.classList.add('has-sel');
      row.append(eye, lock, dot, name, n);
      row.onclick = () => { l.activate(); paintLayers(); };
      row.title = 'Clic = capa activa (lo nuevo se dibuja aquí)';
      box.append(row);
    }
    $('dsMoveTo').hidden = !sel.length || userLayers().length < 2;
    const mv = $('dsMoveTo'); mv.replaceChildren(new Option('Mover selección a…', ''), ...userLayers().map((l, i) => new Option(l.name, String(i)))); mv.onchange = () => { if (mv.value !== '') moveToLayer(userLayers()[Number(mv.value)]); };
  }

  /* ---------- barra de propiedades contextual */
  function numField(label, value, onSet, {step = 0.1, w = 64, title = '', unit = ''} = {}) {
    const l = el('label', 'ds-num'); l.title = title; const s = el('span', '', label); const i = el('input'); i.type = 'number'; i.step = step; i.value = fmt(value, 2); i.style.width = w + 'px';
    i.onchange = () => { const v = Number(i.value); if (Number.isFinite(v)) onSet(v); };
    i.onkeydown = (e) => { if (e.key === 'Enter') { i.blur(); } e.stopPropagation(); };
    l.append(s, i); if (unit) l.append(el('small', '', unit)); return l;
  }
  const btn = (t, fn, tip, ic) => { const b = el('button', 'btn small'); b.type = 'button'; if (ic) b.innerHTML = icon(ic); b.append(document.createTextNode(t)); b.title = tip || t; b.onclick = fn; return b; };
  let lockRatio = true;
  function paintProps(light) {
    const bar = $('dsProps');
    if (light && bar.dataset.mode === 'sel') { const b = selBounds(); if (b) { const q = bar.querySelectorAll('.ds-xywh input'); if (q.length === 4) { q[0].value = fmt(b.x, 2); q[1].value = fmt(b.y, 2); q[2].value = fmt(b.width, 2); q[3].value = fmt(b.height, 2); } } return; }
    bar.replaceChildren();
    if (st.tool === 'node' && nodeSel.size) {
      bar.dataset.mode = 'node';
      const [s] = nodeSel;
      bar.append(el('span', 'ds-pt', `${nodeSel.size} punto(s)`));
      if (nodeSel.size === 1) bar.append(numField('X', s.point.x, (v) => { s.point = new pp.Point(v, s.point.y); commit(); }), numField('Y', s.point.y, (v) => { s.point = new pp.Point(s.point.x, v); commit(); }));
      bar.append(btn('Curva', () => { for (const x of nodeSel) x.smooth({type: 'catmull-rom'}); commit('Nodo suave'); }, 'Convertir en curva suave'), btn('Esquina', () => { for (const x of nodeSel) { x.handleIn = null; x.handleOut = null; } commit('Nodo en esquina'); }, 'Convertir en esquina'), btn('Borrar', deleteNodes, 'Borrar puntos (Supr)'), btn('Cortar aquí', scissors, 'Cortar el trazo en estos puntos', 'scissors'), btn('Cerrar trazo', closePath, 'Une el último punto con el primero'), btn('Unir líneas', joinPaths, 'Une dos líneas abiertas por sus extremos'));
      return;
    }
    if (!sel.length) {
      bar.dataset.mode = 'doc';
      const pre = el('select', 'ds-mini'); pre.append(new Option('Tamaño de la mesa…', ''), ...BOARD_PRESETS.map(([n, w, h]) => new Option(n, `${w}x${h}`))); pre.onchange = () => { if (pre.value) { const [w, h] = pre.value.split('x').map(Number); boardSize(w, h); fit(); } };
      bar.append(el('span', 'ds-pt', 'Mesa de trabajo'), numField('Ancho', doc.w, (v) => { boardSize(v, doc.h); }, {step: 1, unit: 'mm'}), numField('Alto', doc.h, (v) => { boardSize(doc.w, v); }, {step: 1, unit: 'mm'}), pre, btn('Ajustar al diseño', fitBoardToArt, 'La mesa toma el tamaño de lo dibujado'));
      if (['polygon', 'star', 'rect'].includes(st.tool)) bar.append(el('span', 'ds-sep'), ...shapeFields(null));
      return;
    }
    bar.dataset.mode = 'sel';
    const b = selBounds(); const xy = el('div', 'ds-xywh');
    const move = (dx, dy) => { for (const it of sel) it.translate(new pp.Point(dx, dy)); commit(); };
    const resizeTo = (w, h) => { const bb = selBounds(); let sx = w / bb.width, sy = h / bb.height; if (lockRatio) { if (w !== bb.width) sy = sx; else sx = sy; } for (const it of sel) { it.scale(sx, sy, bb.topLeft); scaleData(it, sx, sy); } commit('Tamaño cambiado'); };
    const lk = el('button', 'ds-ib small' + (lockRatio ? ' on' : '')); lk.innerHTML = icon(lockRatio ? 'lock' : 'lock-open'); lk.title = 'Mantener proporción'; lk.onclick = () => { lockRatio = !lockRatio; paintProps(); };
    xy.append(numField('X', b.x, (v) => move(v - selBounds().x, 0)), numField('Y', b.y, (v) => move(0, v - selBounds().y)), numField('An', b.width, (v) => resizeTo(Math.max(0.01, v), selBounds().height), {title: 'Ancho (mm)'}), lk, numField('Al', b.height, (v) => resizeTo(selBounds().width, Math.max(0.01, v)), {title: 'Alto (mm)'}));
    bar.append(xy, numField('Giro', 0, (v) => rotateSel(v), {step: 1, w: 52, title: 'Girar estos grados (positivo = horario)', unit: '°'}));
    const one = sel.length === 1 ? sel[0] : null;
    if (one?.data?.text) bar.append(el('span', 'ds-sep'), ...textFields(one));
    else if (one?.data?.shape?.type === 'line' && one.segments?.length === 2) {
      const a = one.firstSegment.point, c = one.lastSegment.point, len = a.getDistance(c), ang = -c.subtract(a).angle;
      bar.append(el('span', 'ds-sep'), numField('Largo', len, (v) => { one.lastSegment.point = a.add(new pp.Point({length: v, angle: -ang})); commit('Largo cambiado'); }, {unit: 'mm'}), numField('Ángulo', ang, (v) => { one.lastSegment.point = a.add(new pp.Point({length: len, angle: -v})); commit('Ángulo cambiado'); }, {step: 1, w: 56, unit: '°'}));
    } else if (one?.data?.shape && ['rect', 'polygon', 'star'].includes(one.data.shape.type)) bar.append(el('span', 'ds-sep'), ...shapeFields(one));
    if (one && !one.data?.text && !(one instanceof pp.Raster)) bar.append(btn('Deformar…', warpDialog, 'Arco, bandera, onda, abombar…', 'spline'));
    if (one instanceof pp.Raster) bar.append(el('span', 'ds-sep'), btn('Vectorizar…', traceDialog, 'Convierte la imagen en vectores', 'wand-sparkles'), numField('Opacidad', one.opacity * 100, (v) => { one.opacity = Math.max(0.05, Math.min(1, v / 100)); commit(); }, {step: 5, w: 52, unit: '%'}));
    if (sel.length > 1) bar.append(el('span', 'ds-sep'), btn('Agrupar', group, 'Agrupar (Ctrl+G)', 'group'), btn('Unir', () => pathfinder('unite'), 'Unir en una figura', 'squares-unite'));
    if (one instanceof pp.Group || (one instanceof pp.CompoundPath && one.children.length > 1)) bar.append(el('span', 'ds-sep'), btn(one.data?.text ? 'Separar letras' : 'Desagrupar', ungroup, one.data?.text ? 'Cada letra queda como pieza suelta (el texto pasa a curvas)' : 'Desagrupar / separar piezas (Ctrl+Mayús+G)', 'ungroup'));
  }
  function shapeFields(it) {
    const s = it?.data?.shape || {type: st.tool, r: shapeOpts.radius};
    if (s.type === 'rect') return [numField('Esquinas', it ? s.r || 0 : shapeOpts.radius, (v) => { shapeOpts.radius = Math.max(0, v); if (it) { if (it.data.rot % 360) roundSel(v); else { regenRect(it, Math.max(0, v)); commit('Esquinas cambiadas'); } } }, {unit: 'mm', title: 'Radio de las esquinas'})];
    if (s.type === 'polygon') return [numField('Lados', it ? s.sides || shapeOpts.sides : shapeOpts.sides, (v) => { shapeOpts.sides = Math.max(3, Math.min(64, Math.round(v))); if (it) regenShape(it, {sides: shapeOpts.sides}); }, {step: 1, w: 48})];
    if (s.type === 'star') return [numField('Puntas', it ? s.points || shapeOpts.points : shapeOpts.points, (v) => { shapeOpts.points = Math.max(3, Math.min(64, Math.round(v))); if (it) regenShape(it, {points: shapeOpts.points}); }, {step: 1, w: 48}), numField('Interior', (it ? s.inner ?? shapeOpts.inner : shapeOpts.inner) * 100, (v) => { shapeOpts.inner = Math.max(0.05, Math.min(0.95, v / 100)); if (it) regenShape(it, {inner: shapeOpts.inner}); }, {step: 5, w: 52, unit: '%'})];
    return [];
  }
  function textFields(it) {
    const t = it.data.text; const out = [];
    const ta = el('textarea', 'ds-ta'); ta.value = t.text; ta.rows = 1; ta.title = 'Texto (Enter = nuevo renglón)';
    let tt = 0; ta.oninput = () => { clearTimeout(tt); tt = setTimeout(() => updateText(sel.find((x) => x.data?.text) || it, {text: ta.value}), 350); };
    ta.onkeydown = (e) => e.stopPropagation();
    const fam = el('input', 'ds-fam'); fam.setAttribute('list', 'dsFonts'); fam.value = t.family || ''; fam.placeholder = 'Fuente…'; fam.title = 'Escribe para buscar entre tus fuentes';
    const sty = el('select', 'ds-mini');
    const fillSty = () => { const opts = (fonts || []).filter((f) => f.family === fam.value); sty.replaceChildren(...opts.map((f) => new Option(f.style, f.file))); if (opts.some((o) => o.file === t.file)) sty.value = t.file; };
    loadFonts().then((list) => { const dl = $('dsFonts'); if (!dl.childElementCount) dl.append(...[...new Set(list.map((f) => f.family))].map((f) => new Option(f))); fillSty(); });
    fam.onkeydown = (e) => e.stopPropagation();
    fam.onchange = () => { fillSty(); if (sty.value) updateText(sel.find((x) => x.data?.text) || it, {file: sty.value, family: fam.value}); };
    sty.onchange = () => updateText(sel.find((x) => x.data?.text) || it, {file: sty.value, family: fam.value});
    out.push(ta, fam, sty,
      numField('Alto', t.size, (v) => updateText(sel.find((x) => x.data?.text) || it, {size: Math.max(0.5, v)}), {unit: 'mm', title: 'Alto de las mayúsculas'}),
      numField('Espacio', t.spacing || 0, (v) => updateText(sel.find((x) => x.data?.text) || it, {spacing: v}), {w: 52, title: 'Espacio entre letras (mm)'}),
      numField('Arco', t.arc || 0, (v) => updateText(sel.find((x) => x.data?.text) || it, {arc: v}), {w: 58, unit: 'mm', title: 'Radio del arco: 0 = recto, positivo = hacia arriba, negativo = hacia abajo (gorras, sellos, logos redondos)'}));
    const al = el('select', 'ds-mini'); al.append(new Option('Izquierda', 'left'), new Option('Centro', 'center'), new Option('Derecha', 'right')); al.value = t.align || 'left'; al.onchange = () => updateText(sel.find((x) => x.data?.text) || it, {align: al.value});
    const wl = el('label', 'check small'); const wc = el('input'); wc.type = 'checkbox'; wc.checked = !!t.weld; wc.onchange = () => updateText(sel.find((x) => x.data?.text) || it, {weld: wc.checked}); wl.append(wc, document.createTextNode(' Soldar')); wl.title = 'Une las letras que se tocan (letra cursiva)';
    out.push(al, wl, btn('Deformar…', warpDialog, 'Arco, bandera, onda, abombar… (el texto sigue editable)', 'spline'), btn('A curvas', toCurves, 'Convertir el texto en trazos editables (Ctrl+Mayús+O)'));
    return out;
  }

  function paintAll() { if (!ready) return; redraw(); if (!keepProps) paintProps(); paintColors(); paintLayers(); $('dsUndo').disabled = !undo.length; $('dsRedo').disabled = !redo.length; $('dsSelInfo').textContent = sel.length ? `${sel.length} seleccionado(s)` : ''; }

  /* ---------- menús y barra superior */
  const MENUS = () => [
    ['Archivo', [['Nuevo diseño…', () => newDoc(), 'Ctrl+N'], ['Abrir…', openDoc, 'Ctrl+O'], ['Guardar', () => save(), 'Ctrl+S'], ['Guardar como…', () => save(true), 'Ctrl+Mayús+S'], '-', ['Importar SVG o imagen…', importFiles, 'Ctrl+I'], ['Exportar (SVG, PNG, JPG, PDF, DXF)…', exportDialog, 'Ctrl+E'], '-', ['Mandar al Acomodo para cortar…', sendToNest, 'Ctrl+Enter']]],
    ['Editar', [['Deshacer', doUndo, 'Ctrl+Z'], ['Rehacer', doRedo, 'Ctrl+Y'], '-', ['Cortar', () => { copy(); del(); }, 'Ctrl+X'], ['Copiar', copy, 'Ctrl+C'], ['Pegar', () => paste(false), 'Ctrl+V'], ['Pegar en el mismo lugar', () => paste(true), 'Ctrl+Mayús+V'], ['Duplicar', duplicate, 'Ctrl+D'], ['Borrar', del, 'Supr'], '-', ['Seleccionar todo', selectAll, 'Ctrl+A'], ['Quitar selección', () => setSel([]), 'Esc']]],
    ['Objeto', [['Agrupar', group, 'Ctrl+G'], ['Desagrupar', ungroup, 'Ctrl+Mayús+G'], '-', ['Traer al frente', () => arrange('front'), 'Ctrl+]'], ['Subir uno', () => arrange('up'), ']'], ['Bajar uno', () => arrange('down'), '['], ['Enviar atrás', () => arrange('back'), 'Ctrl+['], '-', ['Reflejar horizontal', () => flip(true), ''], ['Reflejar vertical', () => flip(false), ''], ['Girar 90°', () => rotateSel(90), ''], '-', ['Contorno desplazado (offset)…', offsetSel, ''], ['Solidificar (expandir trazo)', solidify, ''], ['Deformar (arco, bandera, onda…)…', warpDialog, 'Ctrl+Alt+W'], ['Redondear esquinas…', () => roundSel(), ''], ['Simplificar trazos…', simplifySel, ''], ['Convertir a curvas', toCurves, 'Ctrl+Mayús+O'], '-', ['Bloquear', lockSel, 'Ctrl+L'], ['Desbloquear todo', unlockAll, '']]],
    ['Buscatrazos', [['Unir', () => pathfinder('unite'), ''], ['Restar el de enfrente', () => pathfinder('subtractFront'), ''], ['Intersectar', () => pathfinder('intersect'), ''], ['Excluir', () => pathfinder('exclude'), ''], ['Dividir', () => pathfinder('divide'), '']]],
    ['Imagen', [['Importar imagen…', importFiles, ''], ['Vectorizar imagen…', traceDialog, '']]],
    ['Vinil', [['Nombres en dos capas…', namesDialog, ''], '-', ['Separar por colores (una capa por vinil)', separateColors, ''], ['Quitar lo que queda debajo (encimado)…', knockout, ''], ['Marcos de depilado…', weedBoxes, ''], ['Marcas de registro', regMarks, ''], '-', ['Exportar cada capa para el plotter…', () => { st.expScope = 'layers'; exportDialog(); }, '']]],
    ['Ver', [['Ajustar a la ventana', fit, 'Ctrl+0'], ['Tamaño real (100%)', () => { view.zoom = pxPerMm(); drawBoard(); drawRulers(); redraw(); }, 'Ctrl+1'], ['Acercar', () => zoomAt(1.25), 'Ctrl++'], ['Alejar', () => zoomAt(0.8), 'Ctrl+−'], '-', ['Cuadrícula', toggleGrid, '\''], ['Imanes (puntos, centros, mitades)', toggleSnap, ''], ['Panel derecho', () => setPanel(!st.panel), 'F7']]],
  ];
  function buildMenubar() {
    const bar = $('dsMenubar'); bar.replaceChildren();
    MENUS().forEach(([name], k) => {
      const b = el('button', '', name); b.type = 'button'; b.setAttribute('aria-haspopup', 'menu');
      b.onclick = (e) => { e.stopPropagation(); if (openMenu?.btn === b) closeMenu(); else showMenu(b, MENUS()[k][1]); };
      b.onmouseenter = () => { if (openMenu && openMenu.btn !== b) showMenu(b, MENUS()[k][1]); };
      bar.append(b);
    });
    document.addEventListener('pointerdown', (e) => { if (openMenu && !openMenu.pop.contains(e.target) && !bar.contains(e.target)) closeMenu(); });
  }
  let openMenu = null;
  function closeMenu() { if (!openMenu) return; openMenu.pop.remove(); openMenu.btn.classList.remove('open'); openMenu = null; }
  function showMenu(btnEl, items, at) {
    closeMenu();
    const pop = el('div', 'menu-pop'); pop.setAttribute('role', 'menu');
    for (const it of items) {
      if (it === '-') { pop.append(el('hr')); continue; }
      const [label, run, key, on] = it; const b = el('button'); b.type = 'button'; b.setAttribute('role', 'menuitem');
      b.append(el('span', 'chk', on ? (on() ? '✓' : '') : ''), el('span', '', label), el('kbd', '', key || '')); b.onclick = () => { closeMenu(); run(); }; pop.append(b);
    }
    document.body.append(pop);
    if (at) { pop.style.left = `${Math.min(at.x, innerWidth - pop.offsetWidth - 8)}px`; pop.style.top = `${Math.min(at.y, innerHeight - pop.offsetHeight - 8)}px`; }
    else { const r = btnEl.getBoundingClientRect(); pop.style.left = `${r.left}px`; pop.style.top = `${r.bottom + 4}px`; btnEl.classList.add('open'); }
    openMenu = {btn: btnEl || pop, pop};
    pop.querySelector('button')?.focus();
    pop.addEventListener('keydown', (e) => { const list = [...pop.querySelectorAll('button')], i = list.indexOf(document.activeElement); if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); } if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); } });
  }
  function contextMenu(e, ev) {
    const hit = hitItem(ev.pt); if (hit && !sel.includes(hit.item)) setSel([hit.item]);
    const items = sel.length ? [['Copiar', copy, 'Ctrl+C'], ['Pegar', () => paste(false), 'Ctrl+V'], ['Duplicar', duplicate, 'Ctrl+D'], ['Borrar', del, 'Supr'], '-', ['Agrupar', group, 'Ctrl+G'], ['Desagrupar', ungroup, ''], ['Traer al frente', () => arrange('front'), ''], ['Enviar atrás', () => arrange('back'), ''], '-', ['Unir', () => pathfinder('unite'), ''], ['Deformar…', warpDialog, ''], ['Contorno desplazado…', offsetSel, ''], ['Solidificar', solidify, ''], ['Convertir a curvas', toCurves, ''], ...(sel.some((s) => s instanceof pp.Raster) ? [['Vectorizar imagen…', traceDialog, '']] : []), '-', ['Mandar al Acomodo…', sendToNest, '']]
      : [['Pegar', () => paste(false), 'Ctrl+V'], ['Seleccionar todo', selectAll, 'Ctrl+A'], '-', ['Ajustar a la ventana', fit, 'Ctrl+0'], ['Cuadrícula', toggleGrid, '']];
    showMenu(null, items, {x: e.clientX, y: e.clientY});
  }
  function toggleGrid() { st.grid = !st.grid; $('dsGrid').classList.toggle('on', st.grid); drawBoard(); }
  function toggleSnap() { st.snap = !st.snap; $('dsSnap').classList.toggle('on', st.snap); status(st.snap ? 'Imanes encendidos: se pega a puntos, centros y mitades' : 'Imanes apagados'); }
  function wireTop() {
    $('dsUndo').onclick = doUndo; $('dsRedo').onclick = doRedo;
    $('dsZoomIn').onclick = () => zoomAt(1.25); $('dsZoomOut').onclick = () => zoomAt(0.8); $('dsFit').onclick = fit;
    $('dsGrid').onclick = toggleGrid; $('dsSnap').onclick = toggleSnap; $('dsSnap').classList.toggle('on', st.snap);
    $('dsSend').onclick = sendToNest; $('dsExport').onclick = exportDialog; $('dsImport').onclick = importFiles; $('dsNames').onclick = namesDialog;
    // Soltar archivos sobre el lienzo y pegar desde otros programas.
    const stage = $('dsStage');
    stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('drop'); });
    stage.addEventListener('dragleave', () => stage.classList.remove('drop'));
    stage.addEventListener('drop', async (e) => { e.preventDefault(); e.stopPropagation(); stage.classList.remove('drop'); const files = await lz.files.readDropped(e.dataTransfer.files); for (const f of files) await ingest(f); });
    document.addEventListener('paste', async (e) => {
      if (!visible() || /INPUT|TEXTAREA/.test(document.activeElement?.tagName)) return;
      const dt = e.clipboardData; const txt = dt.getData('image/svg+xml') || dt.getData('text/plain');
      if (txt && /<svg[\s>]/i.test(txt)) { e.preventDefault(); importSvgText(txt, 'pegado.svg'); return; }
      const file = [...dt.files].find((f) => f.type.startsWith('image/'));
      if (file) { e.preventDefault(); const url = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(file); }); placeRaster(url, 'imagen pegada'); return; }
      if (clip?.length) { e.preventDefault(); paste(false); }
    });
  }
  const visible = () => !$('designview').hidden;
  function wireKeys() {
    window.addEventListener('keydown', (e) => { if (visible() && e.code === 'Space' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) { spaceDown = true; $('dsCanvas').classList.add('space'); } });
    window.addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceDown = false; $('dsCanvas').classList.remove('space'); } });
    window.addEventListener('keydown', (e) => {
      if (!visible() || $('modal').open) return;
      const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName);
      const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      const go = (fn) => { e.preventDefault(); fn(); };
      if (ctrl && k === 's') return go(() => save(e.shiftKey));
      if (ctrl && k === 'o') return go(openDoc);
      if (ctrl && k === 'n') return go(() => newDoc());
      if (ctrl && k === 'i') return go(importFiles);
      if (ctrl && k === 'e') return go(exportDialog);
      if (ctrl && e.key === 'Enter') return go(sendToNest);
      if (typing) return;
      if (ctrl && k === 'z') return go(e.shiftKey ? doRedo : doUndo);
      if (ctrl && k === 'y') return go(doRedo);
      if (ctrl && k === 'c') return go(copy);
      if (ctrl && k === 'x') return go(() => { copy(); del(); });
      if (ctrl && k === 'v') { if (clip?.length && !e.shiftKey) return; return go(() => paste(true)); }
      if (ctrl && k === 'd') return go(duplicate);
      if (ctrl && k === 'a') return go(selectAll);
      if (ctrl && k === 'g') return go(e.shiftKey ? ungroup : group);
      if (ctrl && k === 'l') return go(lockSel);
      if (ctrl && e.shiftKey && k === 'o') return go(toCurves);
      if (ctrl && e.altKey && k === 'w') return go(warpDialog);
      if (ctrl && (e.key === '0')) return go(fit);
      if (ctrl && e.key === '1') return go(() => { view.zoom = pxPerMm(); drawBoard(); drawRulers(); redraw(); });
      if (ctrl && (e.key === '+' || e.key === '=')) return go(() => zoomAt(1.25));
      if (ctrl && e.key === '-') return go(() => zoomAt(0.8));
      if (ctrl && e.key === ']') return go(() => arrange('front'));
      if (ctrl && e.key === '[') return go(() => arrange('back'));
      if (ctrl) return;
      if (e.key === ']') return go(() => arrange('up'));
      if (e.key === '[') return go(() => arrange('down'));
      if (e.key === 'Delete' || e.key === 'Backspace') return go(del);
      if (e.key === 'Escape') return go(() => { if (pen) penFinish(); else if (st.tool !== 'select') setTool('select'); else setSel([]); });
      if (e.key === 'Enter' && pen) return go(penFinish);
      if (e.key === 'F7') return go(() => setPanel(!st.panel));
      if (e.key === "'") return go(toggleGrid);
      if (e.key.startsWith('Arrow') && sel.length) {
        const s = e.shiftKey ? 5 : e.altKey ? 0.1 : 0.5, d = {ArrowUp: [0, -s], ArrowDown: [0, s], ArrowLeft: [-s, 0], ArrowRight: [s, 0]}[e.key];
        return go(() => { if (st.tool === 'node' && nodeSel.size) for (const x of nodeSel) x.point = x.point.add(new pp.Point(d)); else for (const it of sel) it.translate(new pp.Point(d)); commit(); });
      }
      if (k === 'x' && !e.shiftKey) return go(() => { const f = st.fill; setFill(st.stroke); setStroke(f); });
      const t = TOOLS.find((x) => x[3] === k); if (t) return go(() => setTool(t[0]));
    });
  }

  return {
    show() { boot(); resize(); paintAll(); setTimeout(() => $('dsCanvas').focus(), 30); },
    hasWork: () => ready && userLayers().some((l) => l.children.length),
    // pruebas
    _: () => ({pp, sel, doc, st, userLayers, setSel, setTool, commit, pathfinder, offsetSel, solidify, separateColors, knockout, weedBoxes, regMarks, exportSvg, exportDxf, namesDialog, traceDialog, placeRaster, importSvgText, makeText, textFields, fit, undo: doUndo, redo: doRedo, roundSel, sendToNest, newDoc, align, distribute, group, ungroup, selectAll, docColors, view: () => view}),
  };
}
