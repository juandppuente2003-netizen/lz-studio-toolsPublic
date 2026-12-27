/** Apartado «Base para termo»: medidas, agujeros de la mesa, vista 3D para girar y desarmar, y piezas al Acomodo. No toca la máquina. */
import {TERMOS, BASE_DEFAULTS, designBase, testStrip, platesToSvg} from './termo-base.js';
const el = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x !== undefined) n.textContent = x; return n; };
const MARK = {yeti20: 'A', yeti30: 'B', skinny: 'C', otro: 'D'}, KEY = 'lznest-base-termo', num = (v, d = 1) => Number(v).toFixed(d).replace(/\.0+$/, '');

/* ------------------------------------------------------------ vista 3D (dibujada por software: igual en cualquier computadora, con o sin tarjeta de video) */
function viewer(cv) {
  const ctx = cv.getContext('2d'), buf = document.createElement('canvas'), bx = buf.getContext('2d');
  let items = [], cup = null, yaw = -0.62, pitch = 0.5, zoom = 1, open = 0, showCup = true, target = [0, 0, 55], size = 260, raf = 0, fine = 0, W = 0, H = 0, img = null, px = null, zb = null;
  const norm = (a, b, c) => { const x = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], y = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], n = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]], l = Math.hypot(...n) || 1; return n.map((v) => v / l); };
  /** Una placa: dos caras (contorno con huecos), sus paredes y sus aristas. */
  const plate = (p) => {
    const faces = [0, p.t].map((w) => ({rings: p.rings.map((r) => r.map((q) => p.place(...q, w))), n: norm(p.place(0, 0, w), p.place(1, 0, w), p.place(0, 1, w))})), edges = [];
    for (const f of [0, 1]) for (const r of faces[f].rings) r.forEach((a, i) => edges.push([a, r[(i + 1) % r.length]]));
    p.rings.forEach((r, k) => r.forEach((a, i) => { const b = r[(i + 1) % r.length], z = r[(i + r.length - 1) % r.length], u = [a[0] - z[0], a[1] - z[1]], v = [b[0] - a[0], b[1] - a[1]]; if (Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])) > 0.5) edges.push([faces[0].rings[k][i], faces[1].rings[k][i]]); }));
    const walls = p.rings.flatMap((r, k) => r.map((_, i) => { const j = (i + 1) % r.length, A = faces[0].rings[k], B = faces[1].rings[k], q = [A[i], A[j], B[j], B[i]]; return {q, n: norm(q[0], q[1], q[2])}; }));
    return {p, faces, walls, edges, labels: (p.labels || []).flatMap((l) => l.slice(1).map((q, i) => [p.place(...l[i], p.t + 0.1), p.place(...q, p.t + 0.1)]))};
  };
  const cupMesh = (c) => {
    const out = [], L = c.L, f = L - 22, N = 96, P = (s, t, R) => { const o = c.point(s, 0), z = c.point(s, Math.PI), m = [(o[0] + z[0]) / 2, 0, (o[2] + z[2]) / 2], q = c.point(s, t), k = R / c.r(s); return [m[0] + (q[0] - m[0]) * k, q[1] * k, m[2] + (q[2] - m[2]) * k]; };
    const add = (s0, s1, R0, R1, col) => { for (let i = 0; i < N; i++) { const a = 2 * Math.PI * i / N, b = 2 * Math.PI * (i + 1) / N, q = [P(s0, a, R0), P(s0, b, R0), P(s1, b, R1), P(s1, a, R1)]; out.push({q, n: R1 < 1 ? norm(q[0], q[1], q[2]) : norm(q[1], q[2], q[3]), col}); } }, body = [.23, .25, .29], steel = [.8, .82, .85];
    add(0, 0, 0.01, c.r(0) - 3, body); add(0, 3, c.r(0) - 3, c.r(3), body); for (let i = 0; i < 12; i++) { const a = 3 + (f - 3) * i / 12, b = 3 + (f - 3) * (i + 1) / 12; add(a, b, c.r(a), c.r(b), body); } add(f, L, c.r(f), c.r(L), steel); add(L, L, c.r(L), c.r(L) - 3, steel); add(L, L - 70, c.r(L) - 3, c.r(L - 70) - 4, steel); add(L - 70, L - 70, c.r(L - 70) - 4, 0.01, steel); return out;
  };
  /** Rellena un contorno (con huecos) por renglones, con profundidad. pts: anillos de [x, y, z] ya en pantalla. */
  let rows = [];
  function fill(rings, col) {
    let a = null, y0 = 1e9, y1 = -1e9, area = 0; const o = rings[0]; let i1 = 0, d1 = 0; for (let i = 1; i < o.length; i++) { const d = Math.hypot(o[i][0] - o[0][0], o[i][1] - o[0][1]); if (d > d1) { d1 = d; i1 = i; } }
    let i2 = 0; for (let i = 1; i < o.length; i++) { const k = (o[i1][0] - o[0][0]) * (o[i][1] - o[0][1]) - (o[i1][1] - o[0][1]) * (o[i][0] - o[0][0]); if (Math.abs(k) > Math.abs(area)) { area = k; i2 = i; } } if (Math.abs(area) < 0.02) return;
    { const [A, B, C] = [o[0], o[i1], o[i2]], ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2], gx = (uz * vy - vz * uy) / area, gy = (ux * vz - vx * uz) / area; a = [gx, gy, A[2] - gx * A[0] - gy * A[1]]; }
    for (const r of rings) for (const q of r) { if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; } const r0 = Math.max(0, Math.ceil(y0 - 0.5)), r1 = Math.min(H - 1, Math.floor(y1 - 0.5)); if (r1 < r0) return; for (let y = r0; y <= r1; y++) if (rows[y]) rows[y].length = 0; else rows[y] = [];
    for (const r of rings) for (let i = 0; i < r.length; i++) { let p = r[i], q = r[(i + 1) % r.length]; if (p[1] > q[1]) [p, q] = [q, p]; const s = Math.max(r0, Math.ceil(p[1] - 0.5)), e = Math.min(r1, Math.ceil(q[1] - 0.5) - 1), k = (q[0] - p[0]) / (q[1] - p[1] || 1); for (let y = s; y <= e; y++) rows[y].push(p[0] + (y + 0.5 - p[1]) * k); }
    for (let y = r0; y <= r1; y++) { const x = rows[y]; if (x.length > 2) x.sort((m, n) => m - n); else if (x.length === 2 && x[0] > x[1]) x.reverse(); for (let i = 0; i + 1 < x.length; i += 2) { const s = Math.max(0, Math.ceil(x[i] - 0.5)), e = Math.min(W - 1, Math.ceil(x[i + 1] - 0.5) - 1); let z = a[0] * (s + 0.5) + a[1] * (y + 0.5) + a[2]; for (let j = y * W + s, n = y * W + e; j <= n; j++, z += a[0]) if (z > zb[j]) { zb[j] = z; px[j] = col; } } }
  }
  function line(a, b, col, bias) { const n = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]))) || 1; if (n > 6000) return; for (let i = 0; i <= n; i++) { const t = i / n, x = Math.floor(a[0] + (b[0] - a[0]) * t), y = Math.floor(a[1] + (b[1] - a[1]) * t); if (x < 0 || y < 0 || x >= W || y >= H) continue; const j = y * W + x; if (a[2] + (b[2] - a[2]) * t + bias > zb[j]) px[j] = col; } }
  const pack = (c, l = 1) => (255 << 24 | Math.min(255, c[2] * l * 255) << 16 | Math.min(255, c[1] * l * 255) << 8 | Math.min(255, c[0] * l * 255)) >>> 0;
  function render(ss) {
    raf = 0; const r = cv.getBoundingClientRect(), k = (devicePixelRatio || 1) * ss; if (!r.width || !r.height) return; const w = Math.round(r.width * k), h = Math.round(r.height * k); if (w !== W || h !== H) { W = w; H = h; buf.width = W; buf.height = H; img = bx.createImageData(W, H); px = new Uint32Array(img.data.buffer); zb = new Float32Array(W * H); }
    px.fill(pack(document.documentElement.dataset.theme === 'light' ? [.9, .9, .91] : [.086, .09, .1])); zb.fill(-1e9);
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), ex = [cy, sy, 0], ez = [sy * cp, -cy * cp, sp], ey = [-sy * sp, cy * sp, cp], S = zoom * Math.min(W * 0.8 / size, H / (235 + 215 * open)), T = [target[0], target[1], target[2] + open * 84], dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const cx = W / 2 - dot(ex, T) * S, cyy = H / 2 + dot(ey, T) * S, P = (up) => (v) => { const q = [v[0], v[1], v[2] + up]; return [cx + dot(ex, q) * S, cyy - dot(ey, q) * S, dot(ez, q)]; };
    const light = (n) => { const m = [dot(ex, n), dot(ey, n), dot(ez, n)], g = m[2] < 0 ? -1 : 1, a = (x, y, z) => Math.max(0, (m[0] * x + m[1] * y + m[2] * z) * g); return 0.5 + 0.38 * a(-0.36, 0.67, 0.65) + 0.24 * a(0.8, 0.1, 0.59); };
    for (const it of items) {
      const s = it.p.step, col = s === 0 ? [.4, .45, .53] : s === 1 ? [.5, .56, .65] : s === 2 ? [.95, .66, .26] : it.p.kind === 'seat' ? [.5, .74, .96] : [.76, .81, .88], F = P(open * [-26, 0, 34, 88][s]);
      for (const f of it.faces) fill(f.rings.map((q) => q.map(F)), pack(col, light(f.n))); for (const q of it.walls) fill([q.q.map(F)], pack(col, light(q.n) * 0.92));
      it.pe = () => { const e = pack([.07, .08, .1]), b = pack([.03, .08, .5]); for (const [m, n] of it.edges) line(F(m), F(n), e, 0.35); for (const [m, n] of it.labels) { const A = F(m), B = F(n); line(A, B, b, 0.5); line([A[0] + 1, A[1], A[2]], [B[0] + 1, B[1], B[2]], b, 0.5); } };
    }
    if (cup && showCup) { const F = P(open * 190); for (const q of cup) fill([q.q.map(F)], pack(q.col, light(q.n))); } for (const it of items) it.pe();
    bx.putImageData(img, 0, 0); const cw = Math.round(r.width * (devicePixelRatio || 1)), ch = Math.round(r.height * (devicePixelRatio || 1)); if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; } ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(buf, 0, 0, cw, ch);
  }
  // Al mover: rápido. Al soltar: con bordes suaves.
  const draw = () => { if (!raf) raf = requestAnimationFrame(() => render(1)); clearTimeout(fine); fine = setTimeout(() => render(2), 90); };
  let d = null; cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); d = [e.clientX, e.clientY]; }; cv.onpointermove = (e) => { if (!d) return; yaw -= (e.clientX - d[0]) * 0.008; pitch = Math.max(-0.4, Math.min(1.5, pitch + (e.clientY - d[1]) * 0.008)); d = [e.clientX, e.clientY]; draw(); }; cv.onpointerup = cv.onpointercancel = () => { d = null; };
  cv.addEventListener('wheel', (e) => { e.preventDefault(); zoom = Math.max(0.4, Math.min(6, zoom * Math.exp(-e.deltaY * 0.0012))); draw(); }, {passive: false});
  return {draw, set(b) { items = b.plates.map(plate); cup = cupMesh(b.cup); size = Math.hypot(...b.info.base) * 0.95; target = [0, 0, b.info.height / 2 - 4]; draw(); }, open(v) { open = v; draw(); }, cup(v) { showCup = v; draw(); }, free() { clearTimeout(fine); cancelAnimationFrame(raf); }};
}

/* ------------------------------------------------------------ ventana */
/** bed: {width, height} de la cortadora. offset(ring, d) para el kerf. save(svg, nombre). Devuelve {files} o null. */
export function openTermoBase({bed, kerf = 0.15, offset, save}) {
  let st = {}; try { st = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* sin guardado */ }
  const sizes = Object.fromEntries(Object.entries(TERMOS).map(([k, v]) => [k, {...v, ...(st.sizes?.[k] || {})}])); sizes.otro = {name: 'Otro termo', mouth: 85, mid: 80, base: 72, length: 180, ...(st.sizes?.otro || {})};
  const opt = {...BASE_DEFAULTS, kerf, ...(st.opt || {})}; let id = st.id in sizes ? st.id : 'yeti20', cur = null, turn = false, out = null;
  const dlg = el('dialog', 'vz tb'); dlg.id = 'termoBaseDialog'; dlg.setAttribute('aria-label', 'Base para termo');
  const head = el('div', 'vz-head'), stage = el('div', 'vz-stage'), side = el('div', 'vz-side'), scroll = el('div', 'vz-scroll'), foot = el('div', 'vz-foot'), cv = el('canvas'), hint = el('div', 'vz-hint', 'Arrastra para girar · rueda para acercar'); stage.append(cv, hint);
  const btn = (t, fn, c = '') => { const b = el('button', 'btn ' + c, t); b.type = 'button'; b.onclick = fn; return b; };
  const v = viewer(cv), ex = el('input'); ex.type = 'range'; ex.min = 0; ex.max = 100; ex.value = 0; ex.setAttribute('aria-label', 'Desarmar'); ex.oninput = () => v.open(ex.value / 100);
  const cupOn = el('input'); cupOn.type = 'checkbox'; cupOn.checked = true; cupOn.onchange = () => v.cup(cupOn.checked); const lc = el('label', 'check vz-check'); lc.append(cupOn, document.createTextNode(' Termo')); const le = el('label', 'tb-ex'); le.append(el('span', '', 'Desarmar'), ex);
  head.append(el('b', '', 'Base para termo'), el('small', '', 'para láser de fibra'), el('span', 'grow'), lc, le);
  const cap = (t) => el('span', 'vz-cap', t), row = (label, get, set, {step = 0.1, min = 0, unit = 'mm', tip = ''} = {}) => { const r = el('label', 'tb-row'), i = el('input'); i.type = 'number'; i.step = step; i.min = min; r.title = tip; r.append(el('span', '', label), i, el('small', '', unit)); i.oninput = () => { const n = parseFloat(i.value); if (Number.isFinite(n) && n >= min) { set(n); go(); } }; r.sync = () => { if (document.activeElement !== i) i.value = num(get(), 2); }; return r; };
  const kinds = el('div', 'vz-types'); for (const k of Object.keys(sizes)) { const b = btn('', () => { id = k; go(); paint(); }); b.dataset.k = k; b.append(el('b', '', sizes[k].name)); kinds.append(b); }
  const PI = Math.PI, dia = (k) => [() => sizes[id][k] * (turn ? PI : 1), (n) => { sizes[id][k] = n / (turn ? PI : 1); }], R = {};
  R.mouth = row('Boca', ...dia('mouth'), {min: 30}); R.mid = row('A la mitad', ...dia('mid'), {min: 30, tip: 'Mide justo a la mitad del largo. Los Yeti no son un cono parejo.'}); R.base = row('Fondo', ...dia('base'), {min: 30}); R.length = row('Largo sin tapa', () => sizes[id].length, (n) => { sizes[id].length = n; }, {min: 90, step: 1});
  const tw = el('input'); tw.type = 'checkbox'; tw.onchange = () => { turn = tw.checked; paint(); }; const ltw = el('label', 'check vz-check'); ltw.append(tw, document.createTextNode(' Medí la vuelta con cinta (no el diámetro)'));
  const set = (k) => [() => opt[k], (n) => { opt[k] = n; }];
  R.t = row('Grosor real', ...set('t'), {min: 2, tip: 'Mídelo con calibrador: un acrílico «de 3» suele medir entre 2.7 y 3.1'}); R.fit = row('Holgura', ...set('fit'), {step: 0.05, tip: 'La que entre justa en la probeta'}); R.kerf = row('Kerf del láser', ...set('kerf'), {step: 0.01, tip: 'Lo que se come el corte. Ya va compensado en estas piezas.'}); R.pad = row('Tira antiderrapante', ...set('pad'), {step: 0.5, tip: 'Silicón o foami pegado en los apoyos'}); R.top = row('Altura del lomo', ...set('top'), {step: 1, min: 90, tip: 'Igual en todos los termos: así no tienes que volver a enfocar'});
  const mount = el('select'); mount.setAttribute('aria-label', 'Agujeros de tu mesa'); mount.append(new Option('Todavía no sé (ranuras ajustables)', 'slots'), new Option('Mesa con agujeros en cuadrícula', 'grid'), new Option('Cuatro agujeros a mi medida', 'four')); mount.onchange = () => { opt.mount = mount.value; paint(); go(); };
  const screw = el('select'); screw.setAttribute('aria-label', 'Tornillo'); for (const m of [4, 5, 6, 8]) screw.append(new Option('M' + m, m)); screw.onchange = () => { opt.screw = Number(screw.value); go(); }; const rs = el('label', 'tb-row'); rs.append(el('span', '', 'Tornillo'), screw, el('small', '', ''));
  R.pitchX = row('Entre agujeros, a lo largo', ...set('pitchX'), {step: 1, min: 8}); R.pitchY = row('Entre agujeros, a lo ancho', ...set('pitchY'), {step: 1, min: 8}); R.dx = row('Distancia a lo largo', ...set('dx'), {step: 1, min: 20}); R.dy = row('Distancia a lo ancho', ...set('dy'), {step: 1, min: 20});
  const nb = el('input'); nb.type = 'checkbox'; nb.onchange = () => { opt.numbers = nb.checked; go(); }; const ln = el('label', 'check vz-check'); ln.append(nb, document.createTextNode(' Marcar números para armar')); const info = el('div', 'vz-info'), steps = el('details', 'tb-steps'), ol = el('ol'); steps.append(el('summary', '', 'Cómo se arma'), ol);
  for (const x of ['Corta primero la probeta. La ranura donde la lengüeta entra justa, sin forzar, te da la holgura: 2 = 0.2 mm.', 'Junta las piezas de la misma letra (A = 20 oz, B = 30 oz, C = skinny, D = otro) y arma todo en seco, sin pegar.', 'Mete los dos largueros en la placa, con las ranuras hacia arriba.', 'Baja las costillas por número, de la 1 (fondo) a la última (boca). Todas entran desde arriba.', 'Pega las uniones con cemento para acrílico y deja secar 24 horas. La placa lisa va pegada por debajo.', 'Pega la tira antiderrapante en los apoyos de las costillas con gancho.', 'Atornilla con rondanas. Pon el termo sin tapa, con la boca contra el tope, y sujétalo con ligas en los ganchos.']) ol.append(el('li', '', x));
  scroll.append(cap('Termo'), kinds, R.mouth, R.mid, R.base, R.length, ltw, cap('Agujeros de tu mesa'), mount, R.pitchX, R.pitchY, R.dx, R.dy, rs, cap('Material'), R.t, R.fit, R.kerf, R.pad, R.top, ln, info, steps);
  const files = (list) => list.map(({name, plate}) => ({name: name + '.svg', kind: 'svg', text: platesToSvg([plate], {kerf: opt.kerf, offset})}));
  const all = () => Object.keys(TERMOS).map((k) => ({k, b: designBase(sizes[k], {...opt, mark: MARK[k]})}));
  const piecesOf = (k, b) => b.plates.map((plate) => ({name: `${sizes[k].name} - ${plate.name}`, plate})), probe = () => testStrip(opt.t).map((plate) => ({name: plate.name, plate}));
  const b1 = btn('Pasar al Acomodo', () => { out = files([...probe(), ...piecesOf(id, cur)]); dlg.close(); }, 'primary'), b3 = btn('Pasar los 3', () => { const a = all(), bad = a.find((x) => x.b.errors.length || !fitsBed(x.b)); if (bad) { id = bad.k; paint(); go(); return; } out = files([...probe(), ...a.flatMap((x) => piecesOf(x.k, x.b))]); dlg.close(); }), bs = btn('Guardar SVG', () => save?.(platesToSvg([...testStrip(opt.t), ...cur.plates], {kerf: opt.kerf, offset, width: Math.max(260, bed.width)}), `base-${id}.svg`)), bc = btn('Cancelar', () => dlg.close()); foot.append(bc, bs, b3, b1); foot.classList.add('tb-foot');
  const fitsBed = (b) => { const [W, H] = b.info.base; return Math.max(W, H) <= Math.max(bed.width, bed.height) && Math.min(W, H) <= Math.min(bed.width, bed.height); };
  function paint() { for (const b of kinds.children) b.classList.toggle('on', b.dataset.k === id); for (const r of Object.values(R)) r.sync(); mount.value = opt.mount; screw.value = opt.screw; nb.checked = opt.numbers; R.pitchX.hidden = R.pitchY.hidden = opt.mount !== 'grid'; R.dx.hidden = R.dy.hidden = opt.mount !== 'four'; }
  function go() {
    try { cur = designBase(sizes[id], {...opt, mark: MARK[id]}); } catch (e) { info.replaceChildren(el('p', 'warn', 'Revisa las medidas: ' + e.message)); b1.disabled = bs.disabled = true; return; }
    const i = cur.info, [W, H] = i.base, lines = cur.errors.map((t) => [t, 'warn']), fits = fitsBed(cur);
    if (!fits) lines.push([`La placa mide ${num(W, 0)} × ${num(H, 0)} mm y no cabe en tu hoja de ${num(bed.width, 0)} × ${num(bed.height, 0)} mm.`, 'warn']);
    if (!cur.errors.length) { lines.push([`Placa de ${num(W, 0)} × ${num(H, 0)} mm · ${i.pieces} piezas · ${i.layers === 2 ? 'doble placa' : 'una placa'}`, ''], [i.slot ? `Ranuras para tornillo M${opt.screw}: ${num(i.dy, 0)} mm a lo ancho y de ${num(i.dx - i.slot, 0)} a ${num(i.dx + i.slot, 0)} mm a lo largo.` : `Tornillos M${opt.screw} a ${num(i.dx)} × ${num(i.dy)} mm (agujero de ${num(i.hole)} mm). Usa rondana y aprieta parejo.`, ''], [`Sin rotativo, diseños de hasta ${num(i.wide, 0)} mm de ancho alrededor del termo.`, '']); }
    for (const w of cur.warnings) lines.push([w, 'warn']); info.replaceChildren(...lines.map(([t, c]) => el('p', c, t))); b1.disabled = bs.disabled = !!cur.errors.length; if (!cur.errors.length) v.set(cur);
    try { localStorage.setItem(KEY, JSON.stringify({id, opt, sizes})); } catch { /* sin guardado */ }
  }
  side.append(scroll, foot); dlg.append(head, stage, side); document.body.append(dlg); dlg.showModal(); const ro = new ResizeObserver(() => v.draw()); ro.observe(stage); paint(); go(); dlg.addEventListener('keydown', (e) => e.stopPropagation());
  return new Promise((ok) => dlg.addEventListener('close', () => { ro.disconnect(); v.free(); dlg.remove(); ok(out ? {files: out} : null); }, {once: true}));
}
