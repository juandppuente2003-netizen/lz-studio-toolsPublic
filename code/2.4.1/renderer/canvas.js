/**
 * Vista de la cama: dibujo, zoom, desplazamiento y edición directa de piezas.
 * Todo en milímetros de la cama; la hoja de material se dibuja en su posición real.
 */
import {instanceMatrix} from './parts.js';
import {drawWarped} from './camera.js';
import {colorRole} from './job-extra.js';
import {texturePattern, LOOKS} from './materials-look.js';

// La hoja se dibuja clara (como el material) para que negro = grabado, azul = marcado y rojo = corte se vean como en el archivo.
const DARK = {bg: '#101318', bed: '#171c23', grid: '#1d242d', grid10: '#242c37', sheet: '#f2f1ed', sheetLine: '#a88a5c', margin: '#bfae8c', text: '#b6c1ce', sheetGrid: '#dadcd8'};
const LIGHT = {bg: '#dde1e6', bed: '#c9cfd7', grid: '#bdc4cd', grid10: '#aeb6c0', sheet: '#f6f5f1', sheetLine: '#9c7c4c', margin: '#c4ae86', text: '#4f5967', sheetGrid: '#dfe1dd'};
// Interfaz LZ Pro: los mismos papeles en gris neutro y la selección en ámbar.
const DARK3 = {...DARK, bg: '#161719', bed: '#1e1f22', grid: '#25272a', grid10: '#2e3035', text: '#a9abb2'};
const LIGHT3 = {...LIGHT, bg: '#d6d7da', bed: '#c8cacd', grid: '#bdbfc3', grid10: '#adb0b5', text: '#555860'};
const isV3 = () => document.documentElement.classList.contains('v3');
let COLORS = DARK, SELC = '#ff7a59', SELD = '#c93d1c', REFC = '#c1f542';
const SHOW = {'#000000': '#0a0a0a'};
const showColor = (c) => SHOW[c] || c;
const luma = (c) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(c || '')); if (!m) return 0; const n = parseInt(m[1], 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255); };

export function createView(canvas, host) {
  const ctx = canvas.getContext('2d');
  const view = {zoom: 1, panX: 40, panY: 40, fitted: false};
  const pathCache = new WeakMap(), imageCache = new Map();
  let drag = null, hover = null, spaceDown = false, ghost = null, needs = true, preview = null, guides = null, tool = 'select', measure = null;
  const HANDLES = [['nw', 0, 0], ['n', .5, 0], ['ne', 1, 0], ['e', 1, .5], ['se', 1, 1], ['s', .5, 1], ['sw', 0, 1], ['w', 0, .5]];
  const CURSORS = {nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize'};

  const dpr = () => window.devicePixelRatio || 1;
  function resize() {
    const r = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(r.width * dpr())); canvas.height = Math.max(1, Math.round(r.height * dpr()));
    if (!view.fitted) fit();
    redraw();
  }
  new ResizeObserver(resize).observe(canvas);

  function fit() {
    const r = canvas.getBoundingClientRect(), bed = host.bed();
    if (!r.width || !r.height) return;
    // Se deja lugar a la izquierda para la barra de herramientas.
    if (isV3()) { // reglas fijas de 18 px arriba y a la izquierda; las herramientas ya no flotan
      const m = 24, r0 = 18; view.zoom = Math.min((r.width - r0 - m * 2) / bed.width, (r.height - r0 - m * 2) / bed.height);
      view.panX = r0 + (r.width - r0 - bed.width * view.zoom) / 2; view.panY = r0 + (r.height - r0 - bed.height * view.zoom) / 2;
      view.fitted = true; host.onZoom?.(view.zoom); redraw(); return;
    }
    const pad = 46, left = 58;
    view.zoom = Math.min((r.width - pad * 2 - left) / bed.width, (r.height - pad * 2) / bed.height);
    view.panX = left + (r.width - left - bed.width * view.zoom) / 2; view.panY = (r.height - bed.height * view.zoom) / 2;
    view.fitted = true; host.onZoom?.(view.zoom); redraw();
  }
  const toMm = (ev) => { const r = canvas.getBoundingClientRect(); return [(ev.clientX - r.left - view.panX) / view.zoom, (ev.clientY - r.top - view.panY) / view.zoom]; };

  /** Trazos de la pieza en coordenadas locales (se reutilizan en cada cuadro). */
  function partPaths(part) {
    let c = pathCache.get(part);
    if (c) return c;
    const material = new Path2D();
    for (const ring of part.rings) { ring.forEach((p, i) => i ? material.lineTo(p[0], p[1]) : material.moveTo(p[0], p[1])); material.closePath(); }
    const strokes = [], fills = [];
    for (const e of part.elements) {
      const p = new Path2D();
      for (const s of e.subpaths) { s.points.forEach((q, i) => i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1])); if (s.closed) p.closePath(); }
      if (e.fill) fills.push({p, color: e.fill.color, role: colorRole(e.fill.color), rule: e.fill.rule === 'evenodd' ? 'evenodd' : 'nonzero'});
      if (e.stroke) strokes.push({p, color: e.stroke.color, role: colorRole(e.stroke.color)});
    }
    c = {material, strokes, fills};
    pathCache.set(part, c);
    return c;
  }
  function imageOf(href) {
    let im = imageCache.get(href);
    if (!im) { im = new Image(); im.onload = () => redraw(); im.src = href; imageCache.set(href, im); }
    return im.complete && im.naturalWidth ? im : null;
  }

  function redraw() { needs = true; }
  function frame() {
    requestAnimationFrame(frame); // primero se agenda el siguiente cuadro: un error al dibujar no deja la mesa congelada
    if (needs) { needs = false; draw(); }
  }
  requestAnimationFrame(frame);

  function draw() {
    const k = dpr(), bed = host.bed(), sheet = host.sheet(), z = view.zoom;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const v3 = isV3(), lightTheme = document.documentElement.dataset.theme === 'light';
    COLORS = v3 ? (lightTheme ? LIGHT3 : DARK3) : lightTheme ? LIGHT : DARK; SELC = v3 ? '#f0a43a' : '#ff7a59'; SELD = v3 ? '#8a5200' : '#c93d1c'; REFC = v3 ? '#12b886' : '#c1f542';
    ctx.fillStyle = COLORS.bg; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(k * z, 0, 0, k * z, k * view.panX, k * view.panY);
    const px = 1 / z;
    // Cama y rejilla.
    ctx.fillStyle = COLORS.bed; ctx.fillRect(0, 0, bed.width, bed.height);
    // Cámara: la imagen real de la cama debajo del diseño.
    const cam = host.camera?.();
    if (cam) { try { drawWarped(ctx, cam.source, cam.w, cam.h, cam.H, bed, 10, cam.alpha); } catch {} }
    const step = z > 3 ? 5 : 10;
    ctx.lineWidth = px;
    for (let x = 0; x <= bed.width + 1e-6; x += step) { ctx.strokeStyle = x % 50 === 0 ? COLORS.grid10 : COLORS.grid; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, bed.height); ctx.stroke(); }
    for (let y = 0; y <= bed.height + 1e-6; y += step) { ctx.strokeStyle = y % 50 === 0 ? COLORS.grid10 : COLORS.grid; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(bed.width, y); ctx.stroke(); }
    // Reglas.
    ctx.fillStyle = COLORS.text; ctx.font = `${11 * px}px Segoe UI, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    if (!v3) for (let x = 0; x <= bed.width + 1e-6; x += 50) ctx.fillText(String(x), x, -5 * px);
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    if (!v3) for (let y = 50; y <= bed.height + 1e-6; y += 50) ctx.fillText(String(y), -6 * px, y);
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText('Home', 3 * px, 3 * px);
    // Hoja de material.
    const look = cam ? 'plano' : (host.look?.() || 'plano'), lk = LOOKS[look] || LOOKS.plano;
    ctx.fillStyle = COLORS.sheet; ctx.globalAlpha = cam ? 0.15 : 1; ctx.fillRect(sheet.x, sheet.y, sheet.width, sheet.height); ctx.globalAlpha = 1;
    // Vista del material: la hoja con la textura del material elegido.
    if (look !== 'plano') { const pat = texturePattern(ctx, look); if (pat) { ctx.save(); ctx.translate(sheet.x, sheet.y); ctx.fillStyle = pat; ctx.fillRect(0, 0, sheet.width, sheet.height); ctx.restore(); } }
    // Cuadrícula de 10 mm sobre la hoja (opcional, menú Ver).
    if (!cam && look === 'plano' && host.sheetGrid?.() !== false) {
      ctx.strokeStyle = COLORS.sheetGrid; ctx.lineWidth = px; ctx.beginPath();
      for (let x = 10; x < sheet.width; x += 10) { ctx.moveTo(sheet.x + x, sheet.y); ctx.lineTo(sheet.x + x, sheet.y + sheet.height); }
      for (let y = 10; y < sheet.height; y += 10) { ctx.moveTo(sheet.x, sheet.y + y); ctx.lineTo(sheet.x + sheet.width, sheet.y + y); }
      ctx.stroke();
    }
    ctx.strokeStyle = COLORS.sheetLine; ctx.lineWidth = 1.5 * px; ctx.strokeRect(sheet.x, sheet.y, sheet.width, sheet.height);
    if (host.margin() > 0) { ctx.setLineDash([4 * px, 4 * px]); ctx.strokeStyle = COLORS.margin; ctx.lineWidth = px; const m = host.margin(); ctx.strokeRect(sheet.x + m, sheet.y + m, sheet.width - 2 * m, sheet.height - 2 * m); ctx.setLineDash([]); }

    // Retazo: fuera del contorno se oscurece; las zonas inútiles en rojo.
    const so = host.sheetOutline?.();
    if (so) {
      ctx.save(); ctx.translate(sheet.x, sheet.y);
      const ring = (r) => { ctx.moveTo(r[0][0], r[0][1]); for (const p of r.slice(1)) ctx.lineTo(p[0], p[1]); ctx.closePath(); };
      ctx.beginPath(); ctx.rect(0, 0, sheet.width, sheet.height); ring(so.outline); ctx.fillStyle = 'rgba(9,10,12,.6)'; ctx.fill('evenodd');
      ctx.beginPath(); ring(so.outline); ctx.strokeStyle = '#c1f542'; ctx.lineWidth = 1.5 * px; ctx.setLineDash([6 * px, 4 * px]); ctx.stroke(); ctx.setLineDash([]);
      for (const u of so.unusable) { ctx.beginPath(); ring(u); ctx.fillStyle = 'rgba(239,68,68,.28)'; ctx.fill(); ctx.strokeStyle = '#ef4444'; ctx.lineWidth = px; ctx.stroke(); }
      ctx.restore();
    }
    const items = ghost || host.visibleInstances();
    const sel = ghost ? new Set() : host.selection(), bad = ghost ? new Set() : host.problems();
    for (const inst of items) {
      const part = host.part(inst.part);
      if (!part) continue;
      const m = instanceMatrix(inst, [sheet.x, sheet.y]);
      ctx.save();
      // Vista en vivo al estirar desde una orilla.
      if (preview && sel.has(inst.id)) { ctx.translate(preview.ax, preview.ay); ctx.scale(preview.sx, preview.sy); ctx.translate(-preview.ax, -preview.ay); }
      ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
      const P = partPaths(part);
      ctx.fillStyle = bad.has(inst.id) ? 'rgba(255,40,60,.22)' : sel.has(inst.id) ? 'rgba(226,88,44,.14)' : hover === inst.id ? 'rgba(0,0,0,.08)' : look !== 'plano' ? 'rgba(0,0,0,0)' : 'rgba(120,90,50,.07)';
      ctx.fill(P.material, 'evenodd');
      const hid = host.hiddenRoles?.() || new Set();
      // En la vista del material, lo que se graba (negro) se ve quemado / grabado en el tono del material.
      for (const f of P.fills) {
        if (hid.has(f.role)) continue;
        const burn = lk.burn && f.role === 'raster', light = burn && luma(f.color) > 128;
        // Blanco dentro del grabado = material sin quemar: se pinta con la misma textura.
        ctx.fillStyle = light ? (texturePattern(ctx, look) || COLORS.sheet) : burn ? lk.burn : showColor(f.color);
        ctx.globalAlpha = cam ? 0.75 : burn && !light ? lk.burnAlpha : light ? 1 : 0.95; ctx.fill(f.p, f.rule); ctx.globalAlpha = 1;
      }
      for (const im of hid.has('raster') ? [] : part.images) {
        const img = imageOf(im.href);
        if (!img) continue;
        ctx.save(); ctx.transform(...im.matrix); ctx.globalAlpha = 0.85; if (lk.imgMode) { ctx.globalCompositeOperation = lk.dark ? 'difference' : 'multiply'; ctx.globalAlpha = 0.9; } ctx.drawImage(img, im.x, im.y, im.width, im.height); ctx.restore();
      }
      // Trazos gruesos y saturados: rojo y azul se distinguen a cualquier zoom.
      ctx.lineWidth = 1.8 * px;
      for (const s of P.strokes) { if (hid.has(s.role)) continue; ctx.strokeStyle = showColor(s.color); ctx.stroke(s.p); }
      if (sel.has(inst.id) || bad.has(inst.id)) { ctx.strokeStyle = bad.has(inst.id) ? '#ff2a3d' : v3 ? '#f0a43a' : '#e2582c'; ctx.lineWidth = 2 * px; ctx.setLineDash([5 * px, 3 * px]); ctx.stroke(P.material); ctx.setLineDash([]); }
      ctx.restore();
    }
    // Avance en vivo: lo ya hecho se pinta encima (estimado por tiempo).
    const live = ghost ? null : host.live?.();
    if (live) {
      ctx.save();
      if (live.scaleY !== 1) { ctx.translate(0, live.offY); ctx.scale(1, 1 / live.scaleY); ctx.translate(0, -live.offY); }
      const lw = 2.4 * px / Math.min(1, live.scaleY);
      let head = null;
      for (const sg of live.segs) {
        if (sg.t0 > live.t) break;
        const f = Math.min(1, (live.t - sg.t0) / Math.max(1e-6, sg.t1 - sg.t0));
        if (sg.kind === 'travel') { head = [sg.from[0] + (sg.to[0] - sg.from[0]) * f, sg.from[1] + (sg.to[1] - sg.from[1]) * f]; continue; }
        if (sg.raster) { const r = sg.raster; ctx.fillStyle = 'rgba(255,122,26,.28)'; ctx.fillRect(r.x, r.y, r.w, r.h * f); head = [r.x + r.w / 2, r.y + r.h * f]; continue; }
        ctx.strokeStyle = sg.kind === 'cut' ? '#ff7a1a' : '#ffb347'; ctx.lineWidth = lw; ctx.beginPath();
        const pts = sg.path; let acc = 0, L = sg.len * f; ctx.moveTo(pts[0][0], pts[0][1]); head = pts[0];
        for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); if (acc + d >= L) { const k2 = d ? (L - acc) / d : 1; head = [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k2, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k2]; ctx.lineTo(head[0], head[1]); break; } acc += d; ctx.lineTo(pts[i][0], pts[i][1]); head = pts[i]; }
        ctx.stroke();
      }
      if (head) { ctx.fillStyle = '#ff7a1a'; ctx.beginPath(); ctx.arc(head[0], head[1], 4.5 * px, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = 'rgba(255,122,26,.45)'; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.arc(head[0], head[1], 10 * px, 0, Math.PI * 2); ctx.stroke(); }
      ctx.restore();
    }
    // Cabezal (posición informada por el conector).
    const head = host.head?.();
    if (head) {
      ctx.strokeStyle = '#4ea3ff'; ctx.lineWidth = 1.5 * px;
      ctx.beginPath(); ctx.arc(head[0], head[1], 4 * px, 0, Math.PI * 2); ctx.moveTo(head[0] - 9 * px, head[1]); ctx.lineTo(head[0] + 9 * px, head[1]); ctx.moveTo(head[0], head[1] - 9 * px); ctx.lineTo(head[0], head[1] + 9 * px); ctx.stroke();
    }
    // Piezas fijas (bloqueadas): el acomodo no las mueve.
    if (!ghost) for (const b of host.lockedBoxes?.() || []) {
      const x = b.x + sheet.x, y = b.y + sheet.y;
      ctx.strokeStyle = '#a1a1aa'; ctx.lineWidth = 1.2 * px; ctx.setLineDash([3 * px, 3 * px]); ctx.strokeRect(x - 1, y - 1, b.width + 2, b.height + 2); ctx.setLineDash([]);
      ctx.font = `700 ${10 * px}px Inter LZ, Segoe UI, sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'top'; const t = 'FIJA', w = ctx.measureText(t).width + 6 * px;
      ctx.fillStyle = 'rgba(9,10,12,.85)'; ctx.fillRect(x - 1, y - 1, w, 13 * px); ctx.fillStyle = '#f5f5f5'; ctx.fillText(t, x + 2 * px, y + 1 * px);
    }
    // Concentración de calor RELATIVA (estimación por cercanía y tiempo entre recorridos; no es temperatura).
    const heat = host.heat?.();
    if (heat?.points?.length && heat.max > 0) {
      for (const [x, y, h] of heat.points) { const t = h / heat.max; if (t < 0.15) continue; ctx.fillStyle = t > 0.6 ? `rgba(239,68,68,${0.25 + 0.5 * t})` : `rgba(245,158,11,${0.15 + 0.4 * t})`; ctx.beginPath(); ctx.arc(x, y, (1.2 + 1.8 * t) * Math.max(px * 2, 0.6), 0, Math.PI * 2); ctx.fill(); }
    }
    // Orden de corte: traslados sin láser y un número donde arranca cada pieza.
    const ord = host.order?.();
    if (ord) {
      ctx.strokeStyle = 'rgba(20,22,26,.75)'; ctx.lineWidth = 1.2 * px; ctx.setLineDash([5 * px, 4 * px]); ctx.beginPath();
      for (const [a, b] of ord.moves) { ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); } ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(20,22,26,.85)';
      for (const [a, b] of ord.moves) { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L * z < 26) continue; const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], h = 5 * px; ctx.beginPath(); ctx.moveTo(m[0] + u[0] * h, m[1] + u[1] * h); ctx.lineTo(m[0] - u[0] * h - u[1] * h * .7, m[1] - u[1] * h + u[0] * h * .7); ctx.lineTo(m[0] - u[0] * h + u[1] * h * .7, m[1] - u[1] * h - u[0] * h * .7); ctx.fill(); }
      ctx.font = `600 ${10.5 * px}px Inter LZ, Segoe UI, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const m of ord.marks) { const t = String(m.n), w = Math.max(16 * px, ctx.measureText(t).width + 8 * px); ctx.fillStyle = m.cut ? '#d3262e' : '#2440d8'; ctx.beginPath(); ctx.roundRect(m.at[0] - w / 2, m.at[1] - 8 * px, w, 16 * px, 8 * px); ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2 * px; ctx.stroke(); ctx.fillStyle = '#fff'; ctx.fillText(t, m.at[0], m.at[1] + .5 * px); }
    }
    const hl = host.highlight?.();
    if (hl) { ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2 * px; ctx.setLineDash([5 * px, 3 * px]); ctx.strokeRect(hl.x - 2, hl.y - 2, hl.width + 4, hl.height + 4); ctx.setLineDash([]); }
    // Referencia de inicio real del trabajo (donde empieza el diseño en la máquina).
    const sr = host.startRef?.();
    if (sr) {
      const [x, y] = sr.pt, r = 7 * px;
      ctx.strokeStyle = REFC; ctx.fillStyle = v3 ? 'rgba(18,184,134,.2)' : 'rgba(193,245,66,.18)'; ctx.lineWidth = 2 * px;
      ctx.beginPath(); ctx.rect(x - r, y - r, 2 * r, 2 * r); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 2 * r, y); ctx.lineTo(x + 2 * r, y); ctx.moveTo(x, y - 2 * r); ctx.lineTo(x, y + 2 * r); ctx.stroke();
      ctx.font = `600 ${11 * px}px Inter LZ, Segoe UI, sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      const t = sr.label, w = ctx.measureText(t).width + 8 * px; ctx.fillStyle = 'rgba(9,10,12,.88)'; ctx.fillRect(x + r + 3 * px, y + r + 2 * px, w, 16 * px);
      ctx.fillStyle = REFC; ctx.fillText(t, x + r + 7 * px, y + r + 4 * px);
    }
    // Marco y manijas de la selección: las esquinas mantienen proporción (Shift = libre); los lados estiran un eje.
    const sb = selBox();
    if (sb) {
      const b = preview ? {x: preview.ax + (sb.x - preview.ax) * preview.sx, y: preview.ay + (sb.y - preview.ay) * preview.sy, width: sb.width * preview.sx, height: sb.height * preview.sy} : sb;
      ctx.strokeStyle = SELC; ctx.lineWidth = px; ctx.setLineDash([3 * px, 3 * px]); ctx.strokeRect(b.x, b.y, b.width, b.height); ctx.setLineDash([]);
      const h = 4.5 * px;
      for (const [, fx, fy] of HANDLES) { const x = b.x + b.width * fx, y = b.y + b.height * fy; ctx.fillStyle = '#fff'; ctx.fillRect(x - h, y - h, 2 * h, 2 * h); ctx.strokeStyle = SELD; ctx.lineWidth = 1.5 * px; ctx.strokeRect(x - h, y - h, 2 * h, 2 * h); }
      if (preview) { ctx.fillStyle = '#ffd78a'; ctx.font = `${12 * px}px Segoe UI, sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'; ctx.fillText(`${b.width.toFixed(1)} × ${b.height.toFixed(1)} mm`, b.x, b.y - 4 * px); }
    }
    // Distancias a las orillas de la hoja mientras se mueve (como una regla).
    if (drag?.kind === 'move' && drag.moved && sb) {
      const sh = host.sheet(), fs = 11 * px, lab = (t, x, y) => { ctx.font = `600 ${fs}px Inter LZ, Segoe UI, sans-serif`; const w = ctx.measureText(t).width + 8 * px; ctx.fillStyle = 'rgba(20,24,30,.92)'; ctx.fillRect(x - w / 2, y - 8 * px, w, 16 * px); ctx.fillStyle = '#ffd78a'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(t, x, y); };
      const cy = sb.y + sb.height / 2, cx = sb.x + sb.width / 2;
      const dims = [[sh.x, cy, sb.x, cy, sb.x - sh.x], [sb.x + sb.width, cy, sh.x + sh.width, cy, sh.x + sh.width - sb.x - sb.width], [cx, sh.y, cx, sb.y, sb.y - sh.y], [cx, sb.y + sb.height, cx, sh.y + sh.height, sh.y + sh.height - sb.y - sb.height]];
      ctx.strokeStyle = '#ffb347'; ctx.lineWidth = px; ctx.setLineDash([2 * px, 2 * px]);
      for (const [x0, y0, x1, y1, d] of dims) { if (d < 0.05) continue; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); }
      ctx.setLineDash([]);
      for (const [x0, y0, x1, y1, d] of dims) if (d >= 0.05) lab(`${d.toFixed(1)}`, (x0 + x1) / 2, (y0 + y1) / 2);
    }
    if (measure) {
      const {a, b} = measure, d = Math.hypot(b[0] - a[0], b[1] - a[1]), ang = Math.atan2(-(b[1] - a[1]), b[0] - a[0]) * 180 / Math.PI;
      ctx.strokeStyle = '#3fd0e0'; ctx.lineWidth = 1.5 * px; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      for (const p of [a, b]) { ctx.beginPath(); ctx.arc(p[0], p[1], 3 * px, 0, Math.PI * 2); ctx.fillStyle = '#3fd0e0'; ctx.fill(); }
      if (d > 0.01) {
        const t = `${d.toFixed(2)} mm · ${Math.abs(b[0] - a[0]).toFixed(1)} × ${Math.abs(b[1] - a[1]).toFixed(1)} · ${ang.toFixed(1)}°`, fs = 12 * px;
        ctx.font = `600 ${fs}px Inter LZ, Segoe UI, sans-serif`; const w = ctx.measureText(t).width + 12 * px, x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2 - 14 * px;
        ctx.fillStyle = 'rgba(20,24,30,.94)'; ctx.fillRect(x - w / 2, y - 10 * px, w, 20 * px); ctx.fillStyle = '#e8fbff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(t, x, y);
      }
    }
    if (guides) {
      const sh = host.sheet(); ctx.strokeStyle = '#3fd0e0'; ctx.lineWidth = px; ctx.setLineDash([4 * px, 3 * px]); ctx.beginPath();
      for (const g of guides) { if (g.x !== undefined) { ctx.moveTo(sh.x + g.x, sh.y - 8 * px); ctx.lineTo(sh.x + g.x, sh.y + sh.height + 8 * px); } else { ctx.moveTo(sh.x - 8 * px, sh.y + g.y); ctx.lineTo(sh.x + sh.width + 8 * px, sh.y + g.y); } }
      ctx.stroke(); ctx.setLineDash([]);
    }
    if (drag?.kind === 'box') {
      const [a, b] = [drag.start, drag.now];
      ctx.strokeStyle = SELC; ctx.fillStyle = 'rgba(240,164,58,.10)'; ctx.lineWidth = px;
      ctx.fillRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
      ctx.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
    }
    host.onDraw?.({zoom: view.zoom, panX: view.panX, panY: view.panY, sel: sb});
  }

  /** Caja de la selección en coordenadas de la cama (o null). */
  function selBox() {
    if (ghost || host.locked()) return null;
    const b = host.selectionBox?.(); if (!b) return null;
    const sh = host.sheet(); return {x: b.x + sh.x, y: b.y + sh.y, width: b.width, height: b.height};
  }
  function handleAt(mm) {
    const b = selBox(); if (!b) return null;
    const r = 7 / view.zoom;
    for (const [id, fx, fy] of HANDLES) { const hx = b.x + b.width * fx, hy = b.y + b.height * fy; if (Math.abs(mm[0] - hx) <= r && Math.abs(mm[1] - hy) <= r) return {id, fx, fy, box: b}; }
    return null;
  }
  /** Pieza bajo el puntero (la de arriba primero), probando su material real. */
  function hit(mm) {
    const sheet = host.sheet(), items = host.visibleInstances();
    for (let i = items.length - 1; i >= 0; i--) {
      const inst = items[i], part = host.part(inst.part);
      if (!part) continue;
      const m = instanceMatrix(inst, [sheet.x, sheet.y]);
      // Inversa de la rotación + traslación.
      const dx = mm[0] - m[4], dy = mm[1] - m[5], lx = m[0] * dx + m[1] * dy, ly = m[2] * dx + m[3] * dy;
      if (Math.abs(lx) > part.width / 2 + 2 || Math.abs(ly) > part.height / 2 + 2) continue;
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
      const P = partPaths(part), inside = ctx.isPointInPath(P.material, lx, ly, 'evenodd') || ctx.isPointInStroke(P.material, lx, ly);
      ctx.restore();
      if (inside || (part.rings.length === 0)) return inst;
    }
    return null;
  }

  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const r = canvas.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top;
    const f = Math.exp(-ev.deltaY * 0.0015), z = Math.min(80, Math.max(0.2, view.zoom * f));
    view.panX = mx - (mx - view.panX) * z / view.zoom; view.panY = my - (my - view.panY) * z / view.zoom; view.zoom = z;
    host.onZoom?.(z); redraw();
  }, {passive: false});
  canvas.addEventListener('pointerdown', (ev) => {
    canvas.setPointerCapture(ev.pointerId);
    const mm = toMm(ev);
    if (ev.button === 2) {
      // Clic derecho: selecciona lo que está debajo (si no lo estaba) y abre el menú.
      if (ghost || host.locked()) return;
      const inst = hit(mm);
      if (inst && !host.selection().has(inst.id)) host.select([inst.id]);
      if (!inst && !ev.shiftKey) host.select([]);
      redraw(); host.onContext?.(ev, inst, mm); return;
    }
    if (ev.button === 0 && tool === 'measure') { measure = {a: mm, b: mm}; drag = {kind: 'measure'}; redraw(); return; }
    if (ev.button === 1 || spaceDown || (ev.button === 0 && tool === 'hand')) { drag = {kind: 'pan', x: ev.clientX, y: ev.clientY, panX: view.panX, panY: view.panY}; canvas.style.cursor = 'grabbing'; return; }
    if (ghost || host.locked()) return;
    const hd = ev.button === 0 && tool === 'select' ? handleAt(mm) : null;
    if (hd) {
      const b = hd.box, ax = b.x + b.width * (1 - hd.fx), ay = b.y + b.height * (1 - hd.fy);
      drag = {kind: 'resize', hd, ax, ay, box: b}; preview = {ax, ay, sx: 1, sy: 1}; redraw(); return;
    }
    const inst = hit(mm);
    if (inst) {
      const sel = host.selection();
      if (ev.shiftKey || ev.ctrlKey) host.toggleSelect(inst.id);
      else if (!sel.has(inst.id)) host.select([inst.id]);
      drag = {kind: 'move', origin: mm, applied: [0, 0], moved: false};
    } else {
      if (!ev.shiftKey && !ev.ctrlKey) host.select([]);
      drag = {kind: 'box', start: mm, now: mm, add: ev.shiftKey || ev.ctrlKey};
    }
    redraw();
  });
  canvas.addEventListener('pointermove', (ev) => {
    const mm = toMm(ev);
    host.onCursor?.(mm);
    if (!drag) {
      const hd = handleAt(mm);
      if (hd && tool === 'select') { canvas.style.cursor = CURSORS[hd.id]; return; }
      const h = ghost || tool !== 'select' ? null : hit(mm); const id = h ? h.id : null; if (id !== hover) { hover = id; redraw(); } canvas.style.cursor = spaceDown || tool === 'hand' ? 'grab' : tool === 'measure' ? 'crosshair' : h ? 'move' : 'default'; return;
    }
    if (drag.kind === 'resize') {
      const {hd, ax, ay, box} = drag, corner = hd.fx !== .5 && hd.fy !== .5;
      const w = hd.fx === .5 ? box.width : Math.max(0.5, Math.abs(mm[0] - ax)), h = hd.fy === .5 ? box.height : Math.max(0.5, Math.abs(mm[1] - ay));
      let sx = w / box.width, sy = h / box.height;
      if (corner && !ev.shiftKey) { const k = Math.max(sx, sy); sx = sy = k; }
      if (!host.canStretch?.()) { const k = hd.fx === .5 ? sy : hd.fy === .5 ? sx : Math.max(sx, sy); sx = sy = k; }
      preview = {ax, ay, sx, sy}; redraw(); return;
    }
    if (drag.kind === 'measure') {
      let b = mm;
      // Shift: recto (horizontal o vertical).
      if (ev.shiftKey) b = Math.abs(mm[0] - measure.a[0]) > Math.abs(mm[1] - measure.a[1]) ? [mm[0], measure.a[1]] : [measure.a[0], mm[1]];
      measure.b = b; redraw(); return;
    }
    if (drag.kind === 'pan') { view.panX = drag.panX + ev.clientX - drag.x; view.panY = drag.panY + ev.clientY - drag.y; redraw(); return; }
    if (drag.kind === 'move') {
      let dx = mm[0] - drag.origin[0], dy = mm[1] - drag.origin[1];
      if (!drag.moved && Math.hypot(dx, dy) * view.zoom < 3) return;
      if (!drag.moved) { host.beginChange(); drag.moved = true; drag.box = host.selectionBox?.(); drag.targets = host.snapTargets?.(); }
      guides = null;
      // Alt = mover sin imanes.
      if (drag.box && drag.targets && !ev.altKey) {
        const tol = 6 / view.zoom, b = drag.box, g = [];
        const best = (edges, cands) => { let d = Infinity, at = null; for (const e of edges) for (const c of cands) if (Math.abs(c - e) < Math.abs(d)) { d = c - e; at = c; } return Math.abs(d) <= tol ? [d, at] : null; };
        const sx = best([b.x + dx, b.x + dx + b.width / 2, b.x + dx + b.width], drag.targets.xs), sy = best([b.y + dy, b.y + dy + b.height / 2, b.y + dy + b.height], drag.targets.ys);
        if (sx) { dx += sx[0]; g.push({x: sx[1]}); }
        if (sy) { dy += sy[0]; g.push({y: sy[1]}); }
        guides = g.length ? g : null;
      }
      const got = host.moveSelection(dx - drag.applied[0], dy - drag.applied[1]) || [dx - drag.applied[0], dy - drag.applied[1]];
      drag.applied[0] += got[0]; drag.applied[1] += got[1]; redraw(); return;
    }
    if (drag.kind === 'box') { drag.now = mm; redraw(); }
  });
  const finish = (ev) => {
    if (!drag) return;
    if (drag.kind === 'box') {
      const [a, b] = [drag.start, drag.now], x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
      if (x1 - x0 > 1 || y1 - y0 > 1) host.selectInRect({x0, y0, x1, y1}, drag.add);
    }
    if (drag.kind === 'move' && drag.moved) host.endChange();
    if (drag.kind === 'resize' && preview && (Math.abs(preview.sx - 1) > 1e-4 || Math.abs(preview.sy - 1) > 1e-4)) {
      const sh = host.sheet(); host.resizeSelection(preview.sx, preview.sy, [preview.ax - sh.x, preview.ay - sh.y]);
    }
    preview = null; guides = null;
    drag = null; canvas.style.cursor = spaceDown ? 'grab' : 'default'; redraw();
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('dblclick', (ev) => { if (ghost || host.locked()) return; const inst = hit(toMm(ev)); if (inst) host.onDoubleClick?.(inst); });
  canvas.addEventListener('pointerleave', () => { if (hover) { hover = null; redraw(); } host.onCursor?.(null); });
  window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) { spaceDown = true; canvas.style.cursor = 'grab'; e.preventDefault(); } });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceDown = false; canvas.style.cursor = 'default'; } });

  /** Acerca la vista a un rectángulo de la cama (mm), con margen. */
  function zoomTo(b, pad = 0.25) {
    const r = canvas.getBoundingClientRect(); if (!r.width || !b) return;
    const w = Math.max(b.width, 4) * (1 + 2 * pad), h = Math.max(b.height, 4) * (1 + 2 * pad);
    view.zoom = Math.min(r.width / w, r.height / h, 40);
    view.panX = r.width / 2 - (b.x + b.width / 2) * view.zoom; view.panY = r.height / 2 - (b.y + b.height / 2) * view.zoom;
    view.fitted = false; host.onZoom?.(view.zoom); redraw();
  }
  return {
    redraw, fit, toMm, zoomTo,
    clientToMm: (x, y) => toMm({clientX: x, clientY: y}),
    setGhost(items) { ghost = items; redraw(); },
    setTool(t) { tool = t; if (t !== 'measure') measure = null; canvas.style.cursor = t === 'hand' ? 'grab' : t === 'measure' ? 'crosshair' : 'default'; redraw(); },
    get tool() { return tool; },
    clearMeasure() { measure = null; redraw(); },
    get zoom() { return view.zoom; },
  };
}
