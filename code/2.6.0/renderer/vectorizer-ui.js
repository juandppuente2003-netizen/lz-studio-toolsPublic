/** Ventana del vectorizador (la usan Diseño y Acomodo). Solo prepara curvas: nada se envía a la máquina. */
import {PRESETS, DEFAULTS, pathsToD, flattenPath} from './vectorizer.js';
import {cleanWithAI} from './vectorizer-ai.js';
const el = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x !== undefined) n.textContent = x; return n; };
const KEY = 'lznest-vectorizador', MAX = 2400;
const TYPES = [['logo', 'Logo', 'Un solo color, bordes limpios'], ['dibujo', 'Foto o dibujo', 'Papel con sombra, lápiz o plumón'], ['lineas', 'Línea central', 'Una sola línea por trazo: firmas y dibujos finos'], ['colores', 'Varios colores', 'Una figura por cada color']];
const inside = (p, r) => { let v = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > p[1]) !== (r[j][1] > p[1]) && p[0] < (r[j][0] - r[i][0]) * (p[1] - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) v = !v; return v; };

/** Píxeles de la imagen (reducida solo si pasa de 2400 px). */
function pixels(img) {
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height, k = Math.min(1, MAX / Math.max(W, H)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(W * k)); c.height = Math.max(1, Math.round(H * k));
  const g = c.getContext('2d', {willReadFrequently: true}); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height); return {data: g.getImageData(0, 0, c.width, c.height), canvas: c, original: [W, H]};
}
/** ¿A color, línea o logo? Primera propuesta según la imagen; siempre se puede cambiar. */
function guess({data, width, height}) {
  let color = 0, ink = 0, border = 0, bs = 0; const n = width * height, step = Math.max(1, Math.floor(n / 60000));
  for (let i = 0; i < n; i += step) { const k = i * 4; if (data[k + 3] < 128) continue; const mx = Math.max(data[k], data[k + 1], data[k + 2]), mn = Math.min(data[k], data[k + 1], data[k + 2]); if (mx < 225 || mx - mn > 40) ink++; if (mx - mn > 48) color++; }
  for (let x = 0; x < width; x += 3) for (const y of [1, height - 2]) { const k = (Math.max(0, y) * width + x) * 4; if (data[k + 3] < 128) continue; border += 0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2]; bs++; }
  if (color > ink * 0.12 && ink) return 'colores';
  return bs && border / bs < 232 && border / bs > 110 ? 'dibujo' : 'logo';
}

/**
 * img: imagen cargada. widthMm: ancho real (para avisar de detalles muy finos).
 * roles: [[valor, texto]] si el destino asigna trabajo del láser (Acomodo). Devuelve null si se cancela, o
 * {mode, layers: [{color, role, line, paths}], w, h, lineWidth, keep}.
 */
export function openVectorizer({img, widthMm = 0, roles = null, name = ''}) {
  const px = pixels(img), W = px.data.width, H = px.data.height, mm = widthMm / W; let saved = {}; try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* sin guardado */ }
  const dlg = el('dialog', 'vz'); dlg.id = 'vzDialog'; dlg.setAttribute('aria-label', 'Vectorizador');
  const head = el('div', 'vz-head'), stage = el('div', 'vz-stage'), side = el('div', 'vz-side'), cv = el('canvas'), g = cv.getContext('2d');
  const btn = (t, fn, c = '', tip = '') => { const b = el('button', 'btn ' + c, t); b.type = 'button'; if (tip) b.title = tip; b.onclick = fn; return b; };
  let type = guess(px.data), opt = {}, res = null, busy = 0, view = {z: 1, x: 0, y: 0, fit: true}, look = 'split', split = 0.5, erase = false, nodes = false, marks = [], skip = new Set(), drawn = [], colorRole = {}, off = new Set(), done = false;

  /* ---------------------------------------------------------- lienzo */
  const seg = el('div', 'vz-seg'), LOOKS = [['split', 'Comparar', 'Izquierda la imagen, derecha el vector. Arrastra la línea.'], ['vector', 'Vector', ''], ['image', 'Imagen', ''], ['over', 'Encima', 'El contorno sobre la imagen']];
  for (const [v, t, tip] of LOOKS) { const b = btn(t, () => { look = v; paintBar(); draw(); }, '', tip); b.dataset.v = v; seg.append(b); }
  const bEr = btn('Borrar o rellenar', () => { erase = !erase; paintBar(); draw(); }, '', 'Clic en una mancha: la quita. Clic en un hueco: lo rellena.'), bUn = btn('Deshacer', () => { marks.pop(); apply(); }, ''), bNo = btn('Nodos', () => { nodes = !nodes; paintBar(); draw(); }, '', 'Ver los puntos de cada curva'), zoom = el('span', 'vz-zoom'), bFit = btn('Ver todo', () => { fitView(); draw(); });
  const paintBar = () => { for (const b of seg.children) b.classList.toggle('on', b.dataset.v === look); bEr.classList.toggle('on', erase); bNo.classList.toggle('on', nodes); bUn.disabled = !marks.length; stage.classList.toggle('erase', erase); };
  head.append(el('b', '', 'Vectorizador'), el('small', '', name), el('span', 'grow'), seg, bEr, bUn, bNo, bFit, zoom);
  const spin = el('div', 'vz-busy', 'Trazando…'), hint = el('div', 'vz-hint'); stage.append(cv, spin, hint);
  const fitView = () => { const r = stage.getBoundingClientRect(); view = {z: Math.min((r.width - 40) / W, (r.height - 40) / H), fit: true}; view.x = (r.width - W * view.z) / 2; view.y = (r.height - H * view.z) / 2; };
  function draw() {
    const r = stage.getBoundingClientRect(), k = devicePixelRatio || 1; if (!r.width) return; if (cv.width !== Math.round(r.width * k) || cv.height !== Math.round(r.height * k)) { cv.width = Math.round(r.width * k); cv.height = Math.round(r.height * k); if (view.fit) fitView(); }
    const {z, x, y} = view; g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, r.width, r.height); zoom.textContent = Math.round(z * 100) + ' %';
    g.save(); g.translate(x, y); g.scale(z, z); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.imageSmoothingEnabled = z < 2;
    const cut = look === 'split' ? clampN((split * r.width - x) / z, 0, W) : 0;
    if (look !== 'vector') { g.save(); if (look === 'split') { g.beginPath(); g.rect(0, 0, cut, H); g.clip(); } if (look === 'over') g.globalAlpha = 0.35; g.drawImage(px.canvas, 0, 0); g.restore(); }
    if (look !== 'image') {
      g.save(); if (look === 'split') { g.beginPath(); g.rect(cut, 0, W - cut, H); g.clip(); }
      for (const l of drawn) {
        if (off.has(l.color)) continue;
        if (l.line || look === 'over') { g.strokeStyle = l.line ? '#1f49ff' : '#e5261f'; g.lineWidth = Math.max(1.4 / z, l.line && look !== 'over' ? 1.6 / z : 0); g.lineCap = g.lineJoin = 'round'; g.stroke(l.p2); } else { g.fillStyle = l.color; g.fill(l.p2, 'evenodd'); if (l.color === '#ffffff') { g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 0.8 / z; g.stroke(l.p2); } }
      }
      if (nodes) { const s = 2.2 / z; for (const l of drawn) if (!off.has(l.color)) for (const p of l.paths) for (const q of p.segs) { g.fillStyle = '#fff'; g.fillRect(q.x - s, q.y - s, s * 2, s * 2); g.strokeStyle = '#0a6cff'; g.lineWidth = 1 / z; g.strokeRect(q.x - s, q.y - s, s * 2, s * 2); } }
      g.restore();
    }
    g.restore();
    if (look === 'split') { const X = Math.round(split * r.width) + .5; g.strokeStyle = '#f0a43a'; g.lineWidth = 2; g.beginPath(); g.moveTo(X, 0); g.lineTo(X, r.height); g.stroke(); g.fillStyle = '#f0a43a'; g.beginPath(); g.roundRect(X - 7, r.height / 2 - 18, 14, 36, 4); g.fill(); g.fillStyle = '#241604'; g.fillRect(X - 2.5, r.height / 2 - 7, 1.4, 14); g.fillRect(X + 1.5, r.height / 2 - 7, 1.4, 14); }
  }
  const clampN = (v, a, b) => Math.max(a, Math.min(b, v)); let drag = null;
  const at = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top, r.width]; };
  cv.onpointerdown = (e) => { const [x, y, w] = at(e); cv.setPointerCapture(e.pointerId); drag = look === 'split' && Math.abs(x - split * w) < 9 ? {split: true} : {x, y, vx: view.x, vy: view.y, moved: false}; };
  cv.onpointermove = (e) => { const [x, y, w] = at(e); if (!drag) { cv.style.cursor = look === 'split' && Math.abs(x - split * w) < 9 ? 'ew-resize' : erase ? 'crosshair' : 'grab'; return; } if (drag.split) split = clampN(x / w, 0.02, 0.98); else { if (Math.hypot(x - drag.x, y - drag.y) > 4) drag.moved = true; if (!drag.moved) return; view.x = drag.vx + x - drag.x; view.y = drag.vy + y - drag.y; view.fit = false; } draw(); };
  cv.onpointerup = (e) => { const d = drag; drag = null; if (!d || d.split || d.moved || !erase) return; const [x, y] = at(e); marks.push([(x - view.x) / view.z, (y - view.y) / view.z]); const n = skip.size; apply(); if (skip.size === n) { marks.pop(); paintBar(); } };
  cv.ondblclick = () => { if (!erase) { fitView(); draw(); } };
  stage.addEventListener('wheel', (e) => { e.preventDefault(); const [x, y] = at(e), z = clampN(view.z * Math.exp(-e.deltaY * 0.0016), 0.05, 60), k = z / view.z; view = {z, x: x - (x - view.x) * k, y: y - (y - view.y) * k, fit: false}; draw(); }, {passive: false});

  /* ---------------------------------------------------------- resultado y retoques */
  /** Los retoques se guardan como puntos: si mueves un ajuste, se vuelven a aplicar sobre el trazo nuevo. */
  function apply() {
    skip = new Set();
    for (const p of marks) {
      let hit = null;
      for (const l of res?.layers || []) { if (off.has(l.color)) continue; for (const q of l.paths) { if (skip.has(q)) continue; if (l.line) { const t = 8 / view.z; if (q.flat.some((a, i) => i && segD(p, q.flat[i - 1], a) < t)) hit = {q, l}; } else if (inside(p, q.flat) && (!hit || q.area < hit.q.area)) hit = {q, l}; } }
      if (!hit) continue; skip.add(hit.q);
      // Al quitar una figura se van también sus huecos directos; lo que haya dentro de esos huecos se queda.
      if (!hit.l.line && !hit.q.hole) for (const q of hit.l.paths) if (q.hole && !skip.has(q) && inside(q.flat[0], hit.q.flat) && !hit.l.paths.some((o) => o !== q && o !== hit.q && !o.hole && o.area < hit.q.area && o.area > q.area && inside(q.flat[0], o.flat))) skip.add(q);
    }
    drawn = (res?.layers || []).map((l) => { const paths = l.paths.filter((q) => !skip.has(q)); return {...l, paths, p2: new Path2D(pathsToD(paths))}; }).filter((l) => l.paths.length); paintBar(); paintInfo(); draw();
  }
  const segD = (p, a, b) => { const x = b[0] - a[0], y = b[1] - a[1], t = clampN(((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y || 1), 0, 1); return Math.hypot(p[0] - a[0] - x * t, p[1] - a[1] - y * t); };
  const info = el('div', 'vz-info');
  function paintInfo() {
    const use = drawn.filter((l) => !off.has(l.color) && colorRole[l.color] !== 'none'), paths = use.flatMap((l) => l.paths), lines = [[`${paths.length} ${use[0]?.line ? 'líneas' : 'contornos'} · ${paths.reduce((t, p) => t + p.segs.length, 0)} nodos`, '']];
    if (Math.max(...px.original) < 350 && !usedAI && !ai.job) lines.push([`Imagen chica (${px.original.join(' × ')} px): las letras finas pueden perder forma. Activa «Limpiar con IA» o usa una más grande.`, 'warn']);
    if (mm > 0 && opt.mode !== 'line') { const thin = paths.filter((p) => { let L = 0; const f = p.flat; for (let i = 0; i < f.length; i++) { const q = f[(i + 1) % f.length]; L += Math.hypot(q[0] - f[i][0], q[1] - f[i][1]); } return 2 * p.area / L * mm < 0.2; }).length; if (thin) lines.push([`${thin} detalle${thin === 1 ? '' : 's'} de menos de 0.2 mm al tamaño actual (${(W * mm).toFixed(0)} mm de ancho): puede${thin === 1 ? '' : 'n'} perderse al grabar o cortar.`, 'warn']); }
    if (res && !paths.length) lines.splice(0, 9, ['No quedó nada que trazar. Prueba otro tipo de imagen, mueve el umbral o activa Invertir.', 'warn']);
    info.replaceChildren(...lines.map(([t, c]) => el('p', c, t))); bOk.disabled = !paths.length || !!busy || !!ai.job;
  }

  /* ---------------------------------------------------------- trabajo en segundo plano */
  const worker = new Worker(new URL('./vectorizer-worker.js', import.meta.url), {type: 'module'}); worker.postMessage({img: {data: px.data.data, width: W, height: H}}); let id = 0, timer = 0, again = false;
  worker.onmessage = ({data}) => { busy = 0; if (again) { again = false; run(0); return; } spin.hidden = !ai.job; if (data.error) { info.replaceChildren(el('p', 'warn', 'No se pudo vectorizar: ' + data.error)); return; } res = data.result; usedAI = data.ai; for (const l of res.layers) for (const p of l.paths) p.flat = flattenPath(p, 0.3); paintAuto(); paintColors(); apply(); };
  worker.onerror = (e) => { busy = 0; spin.hidden = true; info.replaceChildren(el('p', 'warn', 'No se pudo vectorizar: ' + (e.message || 'error'))); };
  function run(wait = 120) { clearTimeout(timer); timer = setTimeout(() => { if (busy) { again = true; return; } busy = ++id; spin.hidden = false; bOk.disabled = true; worker.postMessage({id, options: opt, ai: ai.on}); }, wait); }

  /* ---------------------------------------------------------- limpieza con IA (en esta PC, sin internet) */
  // De inicio se enciende sola en imágenes chicas y medianas, que es donde se nota; lo que elijas se recuerda.
  let usedAI = false; const ai = {on: saved.ia ?? Math.max(W, H) <= 800, job: null, ready: false};
  function paintAI() { aiBox.checked = ai.on; }
  function startAI() {
    if (!ai.on || ai.ready || ai.job) return; const job = ai.job = cleanWithAI(px.data, (p) => { if (ai.job === job) spin.textContent = `Limpiando con IA… ${Math.round(p * 100)} %`; });
    spin.textContent = 'Limpiando con IA…'; spin.hidden = false; bOk.disabled = true;
    job.promise.then((img) => { if (ai.job !== job) return; ai.job = null; ai.ready = true; spin.textContent = 'Trazando…'; worker.postMessage({clean: img}, [img.data.buffer]); run(0); },
      (e) => { if (ai.job !== job) return; ai.job = null; ai.on = false; paintAI(); spin.textContent = 'Trazando…'; spin.hidden = !busy; paintInfo(); aiNote.textContent = 'No se pudo usar la IA (' + e.message + '). Se traza la imagen tal cual.'; aiNote.className = 'warn'; });
  }
  function stopAI() { if (!ai.job) return; const j = ai.job; ai.job = null; j.cancel(); spin.textContent = 'Trazando…'; spin.hidden = !busy; }
  const aiBox = el('input'), aiRow = el('label', 'check vz-check'), aiNote = el('small', '', 'Rehace bordes borrosos y quita la suciedad del JPG. Corre en tu PC, sin internet.'), aiWrap = el('div', 'vz-ai'); aiBox.type = 'checkbox'; aiBox.id = 'vzAI';
  aiRow.append(aiBox, document.createTextNode(' Limpiar con IA')); aiWrap.append(aiRow, aiNote); paintAI();
  aiBox.onchange = () => { ai.on = saved.ia = aiBox.checked; if (ai.on) startAI(); else stopAI(); if (!ai.on || ai.ready) run(0); paintInfo(); };

  /* ---------------------------------------------------------- controles */
  const typeBox = el('div', 'vz-types'); for (const [k, t, d] of TYPES) { const b = btn('', () => setType(k)); b.dataset.k = k; b.append(el('b', '', t), el('small', '', d)); typeBox.append(b); }
  const rows = {}, controls = el('div', 'vz-controls');
  const slider = (k, label, min, max, step, tip, only) => { const r = el('label', 'vz-row'), i = el('input'), v = el('span', 'vz-val'); i.type = 'range'; i.min = min; i.max = max; i.step = step; i.setAttribute('aria-label', label); r.title = tip; r.append(el('span', '', label), i, v); i.oninput = () => { opt[k] = Number(i.value); v.textContent = i.value; if (k === 'threshold') bAuto.classList.remove('on'); run(); }; rows[k] = {row: r, set: () => { i.value = opt[k] ?? 128; v.textContent = opt[k] ?? ''; }, only, i, v}; controls.append(r); return r; };
  const check = (k, label, tip, only) => { const r = el('label', 'check vz-check'), i = el('input'); i.type = 'checkbox'; r.title = tip; r.append(i, document.createTextNode(' ' + label)); i.onchange = () => { opt[k] = i.checked; run(); }; rows[k] = {row: r, set: () => { i.checked = !!opt[k]; }, only, i}; controls.append(r); };
  const thr = slider('threshold', 'Umbral', 1, 254, 1, 'Más alto = entra más gris. En Auto se elige solo.', ['bw', 'line']);
  const bAuto = btn('Auto', (e) => { e.preventDefault(); opt.threshold = null; run(0); }, 'small on'); thr.append(bAuto);
  const paintAuto = () => { bAuto.classList.toggle('on', opt.threshold === null); if (opt.threshold === null && res?.threshold) { rows.threshold.i.value = res.threshold; rows.threshold.v.textContent = res.threshold; } };
  slider('colors', 'Colores', 0, 10, 1, '0 = los encuentra solo', ['color']);
  slider('smooth', 'Suavizado', 0, 4, 0.1, 'Más alto = curvas más tersas y menos nodos'); slider('corners', 'Esquinas', 0, 2, 0.1, '0 = todo redondeado · 2 = más puntas'); slider('clean', 'Quitar ruido', 0, 4, 0.1, 'Para JPG comprimidos o capturas'); slider('speckle', 'Ignorar manchas', 0, 300, 1, 'Quita lo que mida menos de estos píxeles');
  check('flatten', 'Emparejar la luz (quita sombras y fondo gris)', 'Para fotos de papel', ['bw', 'line']); check('invert', 'Invertir: trazar lo claro', 'Para logos blancos sobre fondo oscuro', ['bw', 'line']); check('dropBg', 'Quitar el fondo', 'No traza el color que rodea al diseño', ['color']); check('stacked', 'Colores encimados', 'Cada color sigue por debajo del que tiene encima: no quedan rendijas al imprimir o pegar vinil. Apagado: cada color embona con el de al lado.', ['color']);
  const colorBox = el('div', 'vz-colors'), roleSel = roles ? el('select') : null, roleRow = el('label', 'vz-row vz-role'); if (roles) { for (const [v, t] of roles) roleSel.append(new Option(t, v)); roleRow.append(el('span', '', 'En el láser'), roleSel); }
  function paintColors() {
    colorBox.hidden = opt.mode !== 'color' || !res?.palette; if (colorBox.hidden) return;
    colorBox.replaceChildren(el('span', 'vz-cap', 'Colores encontrados'), ...res.palette.filter((c) => res.layers.some((l) => l.color === c.color)).map((c) => {
      const r = el('div', 'vz-color'), sw = el('i'); sw.style.background = c.color; r.append(sw, el('code', '', c.color));
      if (roles) { const s = el('select'); for (const [v, t] of [...roles, ['none', 'No usar']]) s.append(new Option(t, v)); const lum = [1, 3, 5].reduce((t, i, k) => t + parseInt(c.color.slice(i, i + 2), 16) * [0.299, 0.587, 0.114][k], 0); s.value = colorRole[c.color] ||= lum < 128 ? 'raster' : 'none'; s.setAttribute('aria-label', 'Trabajo para ' + c.color); s.onchange = () => { colorRole[c.color] = s.value; vis(); }; const vis = () => { s.value === 'none' ? off.add(c.color) : off.delete(c.color); apply(); }; s.value === 'none' ? off.add(c.color) : off.delete(c.color); r.append(s); }
      else { const l = el('label', 'check'), i = el('input'); i.type = 'checkbox'; i.checked = !off.has(c.color); i.onchange = () => { i.checked ? off.delete(c.color) : off.add(c.color); apply(); }; l.append(i, document.createTextNode(' Usar')); r.append(l); }
      return r; }));
  }
  const keep = el('input'); keep.type = 'checkbox'; const keepRow = el('label', 'check vz-check'); keepRow.append(keep, document.createTextNode(' Conservar también la imagen'));
  const bOk = btn('Crear vector', () => { done = true; dlg.close(); }, 'primary'), foot = el('div', 'vz-foot'); foot.append(btn('Cancelar', () => dlg.close()), bOk);
  const scroll = el('div', 'vz-scroll'); scroll.append(el('span', 'vz-cap', 'Tipo de imagen'), typeBox, aiWrap, el('span', 'vz-cap', 'Ajustes'), controls, btn('Restaurar ajustes', () => { delete saved[type]; setType(type); }, 'small'), colorBox, ...(roles ? [roleRow] : []), keepRow, info); side.append(scroll, foot);
  function setType(k) {
    type = k; opt = {...DEFAULTS, ...PRESETS[k], ...(saved[k] || {}), threshold: null}; off.clear(); for (const b of typeBox.children) b.classList.toggle('on', b.dataset.k === k);
    for (const r of Object.values(rows)) { r.row.hidden = !!r.only && !r.only.includes(opt.mode); r.set(); } if (roles) { roleRow.hidden = opt.mode === 'color'; roleSel.value = opt.mode === 'line' ? 'engrave' : 'raster'; }
    hint.textContent = opt.mode === 'line' ? 'Línea central: mejor con trazos delgados. En letras gruesas usa «Logo».' : ''; hint.hidden = !hint.textContent; run(0);
  }
  dlg.append(head, stage, side); document.body.append(dlg); dlg.showModal(); const ro = new ResizeObserver(() => { if (view.fit) fitView(); draw(); }); ro.observe(stage); fitView(); paintBar(); setType(type); startAI();
  dlg.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (marks.length) { marks.pop(); apply(); } } e.stopPropagation(); });
  return new Promise((resolve) => dlg.addEventListener('close', () => {
    clearTimeout(timer); stopAI(); worker.terminate(); ro.disconnect(); dlg.remove(); if (!done || !res) { resolve(null); return; }
    const {smooth, corners, clean, speckle} = opt; saved[type] = {smooth, corners, clean, speckle}; try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* sin guardado */ }
    const layers = drawn.filter((l) => !off.has(l.color)).map((l) => ({color: l.color, line: !!l.line, role: roles ? (opt.mode === 'color' ? colorRole[l.color] : roleSel.value) : null, paths: l.paths.map(({segs, closed, hole, area}) => ({segs, closed, hole, area}))}));
    resolve(layers.length ? {mode: opt.mode, layers, w: W, h: H, lineWidth: res.lineWidth, keep: keep.checked} : null);
  }, {once: true}));
}
