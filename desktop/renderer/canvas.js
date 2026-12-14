/**
 * Vista de la cama: dibujo, zoom, desplazamiento y edición directa de piezas.
 * Todo en milímetros de la cama; la hoja de material se dibuja en su posición real.
 */
import {instanceMatrix} from './parts.js';

const COLORS = {bed: '#141920', grid: '#1d242d', grid10: '#242c37', sheet: '#2a2219', sheetLine: '#6b5434', text: '#7d8896'};

export function createView(canvas, host) {
  const ctx = canvas.getContext('2d');
  const view = {zoom: 1, panX: 40, panY: 40, fitted: false};
  const pathCache = new WeakMap(), imageCache = new Map();
  let drag = null, hover = null, spaceDown = false, ghost = null, needs = true;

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
    const pad = 46;
    view.zoom = Math.min((r.width - pad * 2) / bed.width, (r.height - pad * 2) / bed.height);
    view.panX = (r.width - bed.width * view.zoom) / 2; view.panY = (r.height - bed.height * view.zoom) / 2;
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
      if (e.fill) fills.push({p, color: e.fill.color, rule: e.fill.rule === 'evenodd' ? 'evenodd' : 'nonzero'});
      if (e.stroke) strokes.push({p, color: e.stroke.color});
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
    if (needs) { needs = false; draw(); }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  function draw() {
    const k = dpr(), bed = host.bed(), sheet = host.sheet(), z = view.zoom;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#0b0e12'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(k * z, 0, 0, k * z, k * view.panX, k * view.panY);
    const px = 1 / z;
    // Cama y rejilla.
    ctx.fillStyle = COLORS.bed; ctx.fillRect(0, 0, bed.width, bed.height);
    const step = z > 3 ? 5 : 10;
    ctx.lineWidth = px;
    for (let x = 0; x <= bed.width + 1e-6; x += step) { ctx.strokeStyle = x % 50 === 0 ? COLORS.grid10 : COLORS.grid; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, bed.height); ctx.stroke(); }
    for (let y = 0; y <= bed.height + 1e-6; y += step) { ctx.strokeStyle = y % 50 === 0 ? COLORS.grid10 : COLORS.grid; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(bed.width, y); ctx.stroke(); }
    // Reglas.
    ctx.fillStyle = COLORS.text; ctx.font = `${11 * px}px Segoe UI, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    for (let x = 0; x <= bed.width + 1e-6; x += 50) ctx.fillText(String(x), x, -5 * px);
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let y = 50; y <= bed.height + 1e-6; y += 50) ctx.fillText(String(y), -6 * px, y);
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText('Home', 3 * px, 3 * px);
    // Hoja de material.
    ctx.fillStyle = COLORS.sheet; ctx.globalAlpha = 0.85; ctx.fillRect(sheet.x, sheet.y, sheet.width, sheet.height); ctx.globalAlpha = 1;
    ctx.strokeStyle = COLORS.sheetLine; ctx.lineWidth = 1.5 * px; ctx.strokeRect(sheet.x, sheet.y, sheet.width, sheet.height);
    if (host.margin() > 0) { ctx.setLineDash([4 * px, 4 * px]); ctx.strokeStyle = '#4b3b25'; ctx.lineWidth = px; const m = host.margin(); ctx.strokeRect(sheet.x + m, sheet.y + m, sheet.width - 2 * m, sheet.height - 2 * m); ctx.setLineDash([]); }

    const items = ghost || host.visibleInstances();
    const sel = ghost ? new Set() : host.selection(), bad = ghost ? new Set() : host.problems();
    for (const inst of items) {
      const part = host.part(inst.part);
      if (!part) continue;
      const m = instanceMatrix(inst, [sheet.x, sheet.y]);
      ctx.save();
      ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
      const P = partPaths(part);
      ctx.fillStyle = bad.has(inst.id) ? 'rgba(255,77,94,.28)' : sel.has(inst.id) ? 'rgba(255,122,89,.20)' : hover === inst.id ? 'rgba(255,255,255,.10)' : 'rgba(255,255,255,.05)';
      ctx.fill(P.material, 'evenodd');
      for (const f of P.fills) { ctx.fillStyle = f.color; ctx.globalAlpha = 0.55; ctx.fill(f.p, f.rule); ctx.globalAlpha = 1; }
      for (const im of part.images) {
        const img = imageOf(im.href);
        if (!img) continue;
        ctx.save(); ctx.transform(...im.matrix); ctx.globalAlpha = 0.85; ctx.drawImage(img, im.x, im.y, im.width, im.height); ctx.restore();
      }
      ctx.lineWidth = 1.2 * px;
      for (const s of P.strokes) { ctx.strokeStyle = s.color === '#000000' ? '#cfd6df' : s.color; ctx.stroke(s.p); }
      if (sel.has(inst.id) || bad.has(inst.id)) { ctx.strokeStyle = bad.has(inst.id) ? '#ff4d5e' : '#ff7a59'; ctx.lineWidth = 2 * px; ctx.setLineDash([5 * px, 3 * px]); ctx.stroke(P.material); ctx.setLineDash([]); }
      ctx.restore();
    }
    // Cabezal (posición informada por el conector).
    const head = host.head?.();
    if (head) {
      ctx.strokeStyle = '#4ea3ff'; ctx.lineWidth = 1.5 * px;
      ctx.beginPath(); ctx.arc(head[0], head[1], 4 * px, 0, Math.PI * 2); ctx.moveTo(head[0] - 9 * px, head[1]); ctx.lineTo(head[0] + 9 * px, head[1]); ctx.moveTo(head[0], head[1] - 9 * px); ctx.lineTo(head[0], head[1] + 9 * px); ctx.stroke();
    }
    if (drag?.kind === 'box') {
      const [a, b] = [drag.start, drag.now];
      ctx.strokeStyle = '#ff7a59'; ctx.fillStyle = 'rgba(255,122,89,.08)'; ctx.lineWidth = px;
      ctx.fillRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
      ctx.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
    }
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
    if (ev.button === 1 || spaceDown) { drag = {kind: 'pan', x: ev.clientX, y: ev.clientY, panX: view.panX, panY: view.panY}; canvas.style.cursor = 'grabbing'; return; }
    if (ghost || host.locked()) return;
    const inst = hit(mm);
    if (inst) {
      const sel = host.selection();
      if (ev.shiftKey || ev.ctrlKey) host.toggleSelect(inst.id);
      else if (!sel.has(inst.id)) host.select([inst.id]);
      drag = {kind: 'move', start: mm, moved: false};
    } else {
      if (!ev.shiftKey && !ev.ctrlKey) host.select([]);
      drag = {kind: 'box', start: mm, now: mm, add: ev.shiftKey || ev.ctrlKey};
    }
    redraw();
  });
  canvas.addEventListener('pointermove', (ev) => {
    const mm = toMm(ev);
    host.onCursor?.(mm);
    if (!drag) { const h = ghost ? null : hit(mm); const id = h ? h.id : null; if (id !== hover) { hover = id; redraw(); } canvas.style.cursor = spaceDown ? 'grab' : h ? 'move' : 'default'; return; }
    if (drag.kind === 'pan') { view.panX = drag.panX + ev.clientX - drag.x; view.panY = drag.panY + ev.clientY - drag.y; redraw(); return; }
    if (drag.kind === 'move') {
      const dx = mm[0] - drag.start[0], dy = mm[1] - drag.start[1];
      if (!drag.moved && Math.hypot(dx, dy) * view.zoom < 3) return;
      if (!drag.moved) { host.beginChange(); drag.moved = true; }
      host.moveSelection(dx, dy); drag.start = mm; redraw(); return;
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
    drag = null; canvas.style.cursor = spaceDown ? 'grab' : 'default'; redraw();
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerleave', () => { if (hover) { hover = null; redraw(); } host.onCursor?.(null); });
  window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) { spaceDown = true; canvas.style.cursor = 'grab'; e.preventDefault(); } });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceDown = false; canvas.style.cursor = 'default'; } });

  return {
    redraw, fit, toMm,
    clientToMm: (x, y) => toMm({clientX: x, clientY: y}),
    setGhost(items) { ghost = items; redraw(); },
    get zoom() { return view.zoom; },
  };
}
