// LZ Studio Tools · Gorra de frente (mockup fotográfico).
// Foto real de la gorra con piezas recoloreables y logo con acabado por color:
// impresión, metálico, terciopelo (flock) o relieve brillante, opcionalmente sobre placa acrílica.
import { loadLogo, edt } from './cap3d-logo.js';
import { groupStudioNavigation } from './studio-navigation.js';
import { drawMark, bindMarkControls } from './lz-watermark.js';
import './account/account-nav.js';

const $ = id => document.getElementById(id);
const status = (t, err = false) => { const s = $('fotoStatus'); s.textContent = t; s.classList.toggle('error', err); };
function menu(open) { $('moduleMenu').hidden = !open; $('menuBackdrop').hidden = !open; $('menuButton').setAttribute('aria-expanded', String(open)); }
$('menuButton').onclick = () => menu($('moduleMenu').hidden); $('menuClose').onclick = () => menu(false); $('menuBackdrop').onclick = () => menu(false);
try { groupStudioNavigation(); } catch { /* menú sin agrupar */ }

const P545 = 'assets/caps2d/trucker-545-partes.png', A = 'assets/caps2d/';
const CAPS = [
  { id: 'trucker-545', group: '#545 Mesh', name: 'Royal · colores editables', photo: A + 'trucker-545-frente.webp', thumb: A + 'trucker-545-frente-mini.webp', parts: P545, recolor: true },
  ...[['beige', 'Beige'], ['blanco-tres', 'Blanco tres'], ['blanco-marino', 'Blanco / marino'], ['cafe', 'Café'], ['camo-negra', 'Camo negra'], ['caribe-tres', 'Caribe tres'], ['jaspe-oscuro', 'Jaspe oscuro'], ['marino', 'Marino'], ['marino-tres', 'Marino tres'], ['indigo-tres', 'Índigo tres'], ['rojo', 'Rojo'], ['verde-bandera', 'Verde bandera'], ['verde-militar', 'Verde militar']]
    .map(([k, n]) => ({ id: '545-' + k, group: '#545 Mesh', name: n, photo: A + '545-' + k + '.webp', thumb: A + '545-' + k + '-mini.webp', parts: P545 })),
  { id: '125-blanco', group: '#125 Full', name: 'Blanco', photo: A + '125-blanco.webp', thumb: A + '125-blanco-mini.webp', parts: A + '125-partes.png', center: [1005, 820] },
  { id: '125-negro', group: '#125 Full', name: 'Negro', photo: A + '125-negro.webp', thumb: A + '125-negro-mini.webp', parts: A + '125-partes.png', center: [1005, 820] }
].map(c => ({ center: [1005, 760], pxPerCm: 92, radius: 900, ...c }));
const PARTS = [[1, 'front', 'Frente'], [2, 'visor', 'Visera'], [3, 'mesh', 'Malla'], [4, 'button', 'Botón'], [5, 'thread', 'Costuras']];
const PRESETS = [
  ['Original', {}],
  ['Negro / blanco', { front: '#1a1b1d', visor: '#1a1b1d', button: '#1a1b1d', mesh: '#f2f2f0', thread: '#e8e8e6' }],
  ['Negro total', { front: '#1a1b1d', visor: '#1a1b1d', button: '#1a1b1d', mesh: '#1d1e20', thread: '#2c2d30' }],
  ['Blanco total', { front: '#f1f1ef', visor: '#f1f1ef', button: '#f1f1ef', mesh: '#f1f1ef', thread: '#dcdcd8' }],
  ['Marino / blanco', { front: '#1b2642', visor: '#1b2642', button: '#1b2642', mesh: '#f2f2f0', thread: '#e8e8e6' }],
  ['Rojo / blanco', { front: '#a91d27', visor: '#a91d27', button: '#a91d27', mesh: '#f2f2f0', thread: '#f0f0ee' }],
  ['Gris / negro', { front: '#77797c', visor: '#1a1b1d', button: '#77797c', mesh: '#1d1e20', thread: '#d8d8d8' }],
  ['Kaki / café', { front: '#c6b28a', visor: '#5b3f2c', button: '#c6b28a', mesh: '#5b3f2c', thread: '#efe6d2' }],
  ['Verde militar', { front: '#4b5338', visor: '#4b5338', button: '#4b5338', mesh: '#2d3123', thread: '#cfcdb8' }]
];
const FINISHES = [['print', 'Impresión'], ['metal', 'Metálico'], ['flock', 'Terciopelo'], ['gloss', 'Relieve brillante'], ['hide', 'Ocultar']];
const METALS = { same: null, gold: [212, 170, 70], silver: [200, 204, 210], rose: [214, 150, 128], copper: [190, 118, 60] };

const canvas = $('fotoCanvas'), ctx = canvas.getContext('2d');
let cap = null, base = null, partId = null, lum = null, refs = {}, capImg = null, colors = {};
const st = { x: 0, y: 0, width: 9, rotation: 0, plate: false, border: 1.5, borderColor: '#ffffff', thickness: 3, bg: 'white' };
let logo = null, layers = [], flat = null; // flat: canvas del logo con acabados, sin deformar

const loadImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
async function setCap(info) {
  status('Cargando gorra…');
  const [photo, parts] = await Promise.all([loadImg(info.photo), loadImg(info.parts)]);
  const W = photo.naturalWidth, H = photo.naturalHeight; canvas.width = W; canvas.height = H;
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(photo, 0, 0); base = g.getImageData(0, 0, W, H);
  g.clearRect(0, 0, W, H); g.drawImage(parts, 0, 0); const pd = g.getImageData(0, 0, W, H).data;
  partId = new Uint8Array(W * H); lum = new Float32Array(W * H);
  const sums = {}, counts = {};
  for (let i = 0; i < W * H; i++) {
    const p = Math.round(pd[i * 4] / 40); partId[i] = p;
    const r = base.data[i * 4], gg = base.data[i * 4 + 1], b = base.data[i * 4 + 2];
    lum[i] = 0.2126 * r + 0.7152 * gg + 0.0722 * b; sums[p] = (sums[p] || 0) + lum[i]; counts[p] = (counts[p] || 0) + 1;
  }
  for (const k in sums) refs[k] = sums[k] / counts[k];
  cap = info; clipCanvas = null; if (!info.recolor) colors = {};
  $('recolorBox').hidden = !info.recolor;
  for (const b of document.querySelectorAll('.foto-cap')) b.classList.toggle('active', b.dataset.id === info.id);
  capImg = new ImageData(W, H); recolor(); if (logo) buildFlat(); render(); status(logo ? 'Gorra cambiada.' : 'Gorra lista. Carga tu logo.');
}
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
function recolor() {
  const d = base.data, o = capImg.data, n = partId.length, tgt = {};
  for (const [id, key] of PARTS) if (colors[key]) tgt[id] = hex(colors[key]);
  for (let i = 0; i < n; i++) {
    const p = partId[i], t = tgt[p], j = i * 4;
    if (!t) { o[j] = d[j]; o[j + 1] = d[j + 1]; o[j + 2] = d[j + 2]; o[j + 3] = (p === 0 && st.bg === 'transparent') ? 0 : 255; continue; }
    const s = lum[i] / refs[p];
    for (let c = 0; c < 3; c++) { const v = t[c] * Math.min(s, 1) + (s > 1 ? (255 - t[c]) * Math.min(1, (s - 1) * 0.55) : 0); o[j + c] = v; }
    o[j + 3] = 255;
  }
}

// ---------------------- Logo: colores, acabados y placa ----------------------
function quantize(c) {
  const g = c.getContext('2d', { willReadFrequently: true }), d = g.getImageData(0, 0, c.width, c.height).data, pts = [];
  const step = Math.max(1, Math.floor(Math.sqrt(c.width * c.height / 40000)));
  for (let y = 0; y < c.height; y += step) for (let x = 0; x < c.width; x += step) { const i = (y * c.width + x) * 4; if (d[i + 3] > 160) pts.push([d[i], d[i + 1], d[i + 2]]); }
  let cent = [];
  // Semillas: colores frecuentes en una rejilla gruesa.
  const hist = new Map(); for (const p of pts) { const k = (p[0] >> 5) << 10 | (p[1] >> 5) << 5 | (p[2] >> 5); const e = hist.get(k) || { n: 0, s: [0, 0, 0] }; e.n++; e.s[0] += p[0]; e.s[1] += p[1]; e.s[2] += p[2]; hist.set(k, e); }
  for (const e of [...hist.values()].sort((a, b) => b.n - a.n)) { const m = e.s.map(v => v / e.n); if (e.n / pts.length < 0.01) break; if (cent.every(q => Math.hypot(q[0] - m[0], q[1] - m[1], q[2] - m[2]) > 48)) cent.push(m); if (cent.length >= 6) break; }
  if (!cent.length) cent = [[0, 0, 0]];
  for (let it = 0; it < 6; it++) {
    const acc = cent.map(() => [0, 0, 0, 0]);
    for (const p of pts) { let bi = 0, bd = Infinity; cent.forEach((q, k) => { const dd = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2; if (dd < bd) { bd = dd; bi = k; } }); const a = acc[bi]; a[0] += p[0]; a[1] += p[1]; a[2] += p[2]; a[3]++; }
    cent = acc.filter(a => a[3]).map(a => [a[0] / a[3], a[1] / a[3], a[2] / a[3]]);
  }
  return cent;
}
function detectLayers() {
  const cent = quantize(logo.canvas);
  const prev = layers; layers = cent.map((c, i) => ({ color: c, finish: prev[i]?.finish || 'print', metal: prev[i]?.metal || 'gold' }));
  renderLayerUI();
}
function renderLayerUI() {
  const box = $('layerList'); box.innerHTML = '';
  layers.forEach((L, i) => {
    const row = document.createElement('div'); row.className = 'foto-layer';
    const sw = document.createElement('span'); sw.className = 'foto-swatch'; sw.style.background = `rgb(${L.color.map(Math.round).join(',')})`;
    const sel = document.createElement('select'); sel.setAttribute('aria-label', 'Acabado del color ' + (i + 1));
    for (const [v, t] of FINISHES) sel.add(new Option(t, v)); sel.value = L.finish;
    const met = document.createElement('select'); met.setAttribute('aria-label', 'Tono metálico');
    for (const [v, t] of [['gold', 'Dorado'], ['silver', 'Plateado'], ['rose', 'Oro rosa'], ['copper', 'Cobre'], ['same', 'Mismo color']]) met.add(new Option(t, v)); met.value = L.metal; met.hidden = L.finish !== 'metal';
    sel.onchange = () => { L.finish = sel.value; met.hidden = L.finish !== 'metal'; buildFlat(); render(); };
    met.onchange = () => { L.metal = met.value; buildFlat(); render(); };
    row.append(sw, sel, met); box.append(row);
  });
  $('layerPanel').hidden = !layers.length;
}

/** Dibuja el logo plano con los acabados por color y la placa opcional. */
function buildFlat() {
  if (!logo) { flat = null; return; }
  const ppc = cap.pxPerCm, w = Math.max(20, Math.round(st.width * ppc)), h = Math.round(w / logo.aspect);
  const pad = Math.ceil((st.plate ? st.border / 10 * ppc : 0) + 14 + (st.plate ? st.thickness / 10 * ppc : 0));
  const W = w + pad * 2, H = h + pad * 2;
  const src = document.createElement('canvas'); src.width = W; src.height = H; const sg = src.getContext('2d', { willReadFrequently: true });
  sg.imageSmoothingQuality = 'high'; sg.drawImage(logo.canvas, pad, pad, w, h);
  const sd = sg.getImageData(0, 0, W, H).data, N = W * H;
  // Asignación de cada píxel a su capa de color.
  const lay = new Int8Array(N).fill(-1);
  for (let i = 0; i < N; i++) { if (sd[i * 4 + 3] < 20) continue; let bi = 0, bd = Infinity; for (let k = 0; k < layers.length; k++) { const q = layers[k].color, dd = (q[0] - sd[i * 4]) ** 2 + (q[1] - sd[i * 4 + 1]) ** 2 + (q[2] - sd[i * 4 + 2]) ** 2; if (dd < bd) { bd = dd; bi = k; } } lay[i] = bi; }
  const out = new ImageData(W, H), o = out.data;
  const bevel = Math.max(2, ppc * 0.06);
  // Altura por capa: distancia al borde de su propia capa (para relieve y metal).
  const height = new Float32Array(N);
  for (let k = 0; k < layers.length; k++) {
    const f = layers[k].finish; if (f === 'print' || f === 'hide') continue;
    const m = new Uint8Array(N); let any = false; for (let i = 0; i < N; i++) if (lay[i] === k) { m[i] = 1; any = true; } if (!any) continue;
    const dIn = edt(m, W, H, 0); for (let i = 0; i < N; i++) if (m[i]) height[i] = Math.min(1, dIn[i] / bevel);
  }
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, k = lay[i]; if (k < 0) continue; const L = layers[k]; if (L.finish === 'hide') continue;
    const j = i * 4, a = sd[j + 3]; let r = sd[j], g = sd[j + 1], b = sd[j + 2];
    const hx = (x > 0 && x < W - 1) ? height[i + 1] - height[i - 1] : 0, hy = (y > 0 && y < H - 1) ? height[i + W] - height[i - W] : 0;
    const nx = -hx * 1.6, ny = -hy * 1.6, nz = 1, nl = Math.hypot(nx, ny, nz), lx = -0.45, ly = -0.6, lz = 0.66;
    const diff = Math.max(0, (nx * lx + ny * ly + nz * lz) / nl);
    if (L.finish === 'metal') {
      const m = METALS[L.metal] || [r, g, b];
      const band = 0.5 + 0.5 * Math.sin((y / H) * 6.0 + (nx + ny) * 3.0 + x / W * 1.5);
      const val = 0.45 + 0.75 * band * 0.8 + 0.25 * diff, spec = Math.pow(Math.max(0, diff), 28) * 150, brush = (rnd() - 0.5) * 18;
      r = m[0] * val + spec + brush; g = m[1] * val + spec + brush; b = m[2] * val + spec + brush;
    } else if (L.finish === 'flock') {
      const grain = 0.84 + rnd() * 0.16, edge = height[i] < 0.35 ? 0.9 : 1, sheen = 1 + (diff - 0.66) * 0.25;
      r *= grain * edge * sheen; g *= grain * edge * sheen; b *= grain * edge * sheen;
    } else if (L.finish === 'gloss') {
      const shade = 0.78 + 0.35 * diff, spec = Math.pow(Math.max(0, diff), 40) * 170;
      r = r * shade + spec; g = g * shade + spec; b = b * shade + spec;
    }
    o[j] = r; o[j + 1] = g; o[j + 2] = b; o[j + 3] = a;
  }
  const lc = document.createElement('canvas'); lc.width = W; lc.height = H; lc.getContext('2d').putImageData(out, 0, 0);
  // Brillo de los acabados en relieve: franja diagonal suave.
  const fc = document.createElement('canvas'); fc.width = W; fc.height = H; const fg = fc.getContext('2d');
  if (st.plate) {
    const bpx = st.border / 10 * ppc, tpx = Math.max(2, st.thickness / 10 * ppc * 0.6);
    const am = new Uint8Array(N); for (let i = 0; i < N; i++) am[i] = sd[i * 4 + 3] > 60 ? 1 : 0;
    const dOut = edt(am, W, H, 1), pm = document.createElement('canvas'); pm.width = W; pm.height = H; const pg = pm.getContext('2d'), pi = pg.createImageData(W, H);
    const col = hex(st.borderColor === 'none' ? '#ffffff' : st.borderColor);
    for (let i = 0; i < N; i++) { const v = Math.max(0, Math.min(1, bpx + 0.8 - dOut[i])); if (v > 0) { pi.data[i * 4] = col[0]; pi.data[i * 4 + 1] = col[1]; pi.data[i * 4 + 2] = col[2]; pi.data[i * 4 + 3] = v * 255; } }
    pg.putImageData(pi, 0, 0);
    // Canto de la placa (grosor) y sombra.
    const edgeC = document.createElement('canvas'); edgeC.width = W; edgeC.height = H; const eg = edgeC.getContext('2d');
    eg.drawImage(pm, 0, 0); eg.globalCompositeOperation = 'source-in'; eg.fillStyle = shadeHex(col, 0.72); eg.fillRect(0, 0, W, H);
    for (let t = tpx; t > 0; t -= 1) fg.drawImage(edgeC, 0, t);
    fg.drawImage(pm, 0, 0);
  }
  fg.drawImage(lc, 0, 0);
  const anyRaised = st.plate || layers.some(L => L.finish === 'gloss');
  if (anyRaised) { // barniz brillante: reflejo diagonal
    const gl = document.createElement('canvas'); gl.width = W; gl.height = H; const gg = gl.getContext('2d');
    gg.drawImage(fc, 0, 0); gg.globalCompositeOperation = 'source-in';
    const grd = gg.createLinearGradient(0, 0, W, H); grd.addColorStop(0, 'rgba(255,255,255,0)'); grd.addColorStop(0.32, 'rgba(255,255,255,0)'); grd.addColorStop(0.4, 'rgba(255,255,255,.28)'); grd.addColorStop(0.5, 'rgba(255,255,255,0)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    gg.fillStyle = grd; gg.fillRect(0, 0, W, H);
    if (st.plate) fg.drawImage(gl, 0, 0); else { fg.save(); fg.globalAlpha = 0.6; fg.drawImage(gl, 0, 0); fg.restore(); }
  }
  flat = { canvas: fc, W, H, raised: st.plate || layers.some(L => ['metal', 'flock', 'gloss'].includes(L.finish)), printOnly: !st.plate && layers.every(L => L.finish === 'print' || L.finish === 'hide') };
}
const shadeHex = (c, k) => `rgb(${c.map(v => Math.round(v * k)).join(',')})`;

// ---------------------- Composición sobre la foto ----------------------
const warpC = document.createElement('canvas');
function warped() {
  // Rota el logo plano y lo curva siguiendo el frente de la gorra (tiras verticales).
  const R = cap.radius, rot = st.rotation * Math.PI / 180, c = Math.abs(Math.cos(rot)), s = Math.abs(Math.sin(rot));
  const W = Math.ceil(flat.W * c + flat.H * s), H = Math.ceil(flat.W * s + flat.H * c);
  const rc = document.createElement('canvas'); rc.width = W; rc.height = H; const rg = rc.getContext('2d');
  rg.translate(W / 2, H / 2); rg.rotate(rot); rg.drawImage(flat.canvas, -flat.W / 2, -flat.H / 2);
  const cx0 = cap.center[0] + st.x * cap.pxPerCm, cy0 = cap.center[1] - st.y * cap.pxPerCm;
  warpC.width = canvas.width; warpC.height = canvas.height; const wg = warpC.getContext('2d');
  const step = 2;
  for (let sx = 0; sx < W; sx += step) {
    const xf = cx0 - W / 2 + sx - cap.center[0], th = xf / R, x1 = cap.center[0] + R * Math.sin(th), x2 = cap.center[0] + R * Math.sin((xf + step) / R);
    const dy = -(1 - Math.cos(th)) * R * 0.28;
    wg.drawImage(rc, sx, 0, step, H, x1, cy0 - H / 2 + dy, Math.max(0.5, x2 - x1) + 0.4, H);
  }
  return warpC;
}
function render() {
  if (!cap) return;
  ctx.putImageData(capImg, 0, 0);
  if (!flat) return;
  const w = warped();
  ctx.save();
  ctx.shadowColor = flat.raised ? 'rgba(0,0,10,.42)' : 'rgba(0,0,0,0)'; ctx.shadowBlur = flat.raised ? 10 : 0; ctx.shadowOffsetX = 3; ctx.shadowOffsetY = 6;
  // Solo dentro del frente (el logo no se sale a la visera ni a la malla).
  const clip = frontClip(); ctx.drawImage(clipTo(w, clip), 0, 0); ctx.restore();
  if (flat.printOnly || layers.some(L => L.finish === 'print' || L.finish === 'flock')) fabricTexture(w);
}
let clipCanvas = null;
function frontClip() {
  if (clipCanvas) return clipCanvas;
  const W = canvas.width, H = canvas.height; clipCanvas = document.createElement('canvas'); clipCanvas.width = W; clipCanvas.height = H;
  const g = clipCanvas.getContext('2d'), im = g.createImageData(W, H);
  for (let i = 0; i < partId.length; i++) if (partId[i] === 1 || partId[i] === 5 && i / W < 1340) im.data[i * 4 + 3] = 255;
  g.putImageData(im, 0, 0); return clipCanvas;
}
function clipTo(src, mask) { const c = document.createElement('canvas'); c.width = src.width; c.height = src.height; const g = c.getContext('2d'); g.drawImage(src, 0, 0); if (!st.plate) { g.globalCompositeOperation = 'destination-in'; g.drawImage(mask, 0, 0); } return c; }
function fabricTexture(w) {
  // La impresión toma la textura y la luz de la tela: multiplica por la luminancia de la foto.
  const W = canvas.width, H = canvas.height, img = ctx.getImageData(0, 0, W, H), wd = w.getContext('2d').getImageData(0, 0, W, H).data, d = img.data;
  let n = 0;
  for (let i = 0; i < W * H; i++) {
    if (wd[i * 4 + 3] < 10 || partId[i] !== 1 && partId[i] !== 5) continue;
    const k = Math.min(1.12, Math.max(0.7, lum[i] / refs[1])), t = (st.plate ? 0.15 : 0.6) * (wd[i * 4 + 3] / 255), f = 1 + (k - 1) * t;
    d[i * 4] *= f; d[i * 4 + 1] *= f; d[i * 4 + 2] *= f; n++;
  }
  if (n) ctx.putImageData(img, 0, 0);
}

// ---------------------- Controles ----------------------
let rerender = 0; const schedule = (rebuild = false) => { cancelAnimationFrame(rerender); rerender = requestAnimationFrame(() => { if (rebuild) buildFlat(); render(); }); };
$('fotoFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return; status('Detectando el logo…');
  try { logo = await loadLogo(f, { removeBackground: 'auto' }); $('fotoName').textContent = f.name; detectLayers(); buildFlat(); render(); status(`Logo detectado con ${layers.length} ${layers.length === 1 ? 'color' : 'colores'}. Elige el acabado de cada uno.`); }
  catch (err) { console.error(err); status(err.message || 'No se pudo leer el archivo.', true); }
};
const ranges = [['fWidth', 'width', v => v.toFixed(1) + ' cm', true], ['fX', 'x', v => v.toFixed(1) + ' cm', false], ['fY', 'y', v => v.toFixed(1) + ' cm', false], ['fRot', 'rotation', v => Math.round(v) + '°', false], ['fBorder', 'border', v => v.toFixed(1) + ' mm', true], ['fThick', 'thickness', v => v.toFixed(1) + ' mm', true]];
const syncR = () => { for (const [id, k, fmt] of ranges) { $(id).value = st[k]; $(id + 'Out').textContent = fmt(st[k]); } };
for (const [id, k, fmt, rb] of ranges) $(id).oninput = () => { st[k] = Number($(id).value); $(id + 'Out').textContent = fmt(st[k]); schedule(rb); };
$('fPlate').onchange = e => { st.plate = e.target.checked; $('plateOpts').hidden = !st.plate; schedule(true); };
$('fBorderColor').onchange = e => { st.borderColor = e.target.value; schedule(true); };
$('fBg').onchange = e => { st.bg = e.target.value; recolor(); schedule(); canvas.parentElement.dataset.bg = st.bg; };
// Colores por pieza
const partBox = $('partColors');
for (const [, key, label] of PARTS) { const l = document.createElement('label'); l.className = 'cap-part'; l.innerHTML = `<input type="color" data-part="${key}" value="#888888"><span>${label}</span>`; partBox.append(l); }
const syncParts = () => { for (const i of partBox.querySelectorAll('input')) { i.value = colors[i.dataset.part] || '#888888'; i.parentElement.classList.toggle('original', !colors[i.dataset.part]); } };
partBox.addEventListener('input', e => { const k = e.target.dataset.part; if (!k) return; colors[k] = e.target.value; e.target.parentElement.classList.remove('original'); recolor(); schedule(); });
const presetRow = $('fotoPresets');
for (const [name, c] of PRESETS) { const b = document.createElement('button'); b.type = 'button'; b.className = 'cap-preset'; b.title = name; b.setAttribute('aria-label', name); b.style.setProperty('--a', c.front || '#2a3fae'); b.style.setProperty('--b', c.mesh || '#f2f2f0'); b.onclick = () => { colors = { ...c }; syncParts(); recolor(); schedule(); for (const x of presetRow.children) x.classList.toggle('active', x === b); }; presetRow.append(b); }
presetRow.firstChild?.classList.add('active');
syncParts(); syncR();

// Arrastrar para mover; rueda o dos dedos para tamaño y giro.
const pts = new Map(); let drag = null;
const toCanvas = ev => { const r = canvas.getBoundingClientRect(); return [(ev.clientX - r.left) * canvas.width / r.width, (ev.clientY - r.top) * canvas.height / r.height]; };
canvas.addEventListener('pointerdown', ev => {
  if (!flat) return; pts.set(ev.pointerId, [ev.clientX, ev.clientY]); canvas.setPointerCapture(ev.pointerId);
  if (pts.size === 2) { const [a, b] = [...pts.values()]; drag = { pinch: { d: Math.hypot(a[0] - b[0], a[1] - b[1]), ang: Math.atan2(b[1] - a[1], b[0] - a[0]), w: st.width, r: st.rotation } }; return; }
  const [x, y] = toCanvas(ev); drag = { x, y, sx: st.x, sy: st.y };
});
canvas.addEventListener('pointermove', ev => {
  if (!drag || !pts.has(ev.pointerId)) return; pts.set(ev.pointerId, [ev.clientX, ev.clientY]);
  if (drag.pinch && pts.size >= 2) { const [a, b] = [...pts.values()]; st.width = Math.max(2, Math.min(14, drag.pinch.w * Math.hypot(a[0] - b[0], a[1] - b[1]) / drag.pinch.d)); st.rotation = Math.max(-45, Math.min(45, drag.pinch.r + (Math.atan2(b[1] - a[1], b[0] - a[0]) - drag.pinch.ang) * 180 / Math.PI)); syncR(); schedule(true); return; }
  if (drag.pinch) return;
  const [x, y] = toCanvas(ev); st.x = Math.max(-7, Math.min(7, drag.sx + (x - drag.x) / cap.pxPerCm)); st.y = Math.max(-5, Math.min(6, drag.sy - (y - drag.y) / cap.pxPerCm)); syncR(); schedule();
});
const end = ev => { pts.delete(ev.pointerId); if (!pts.size) drag = null; };
canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
canvas.addEventListener('wheel', ev => { if (!flat) return; ev.preventDefault(); if (ev.shiftKey) st.rotation = Math.max(-45, Math.min(45, st.rotation + Math.sign(ev.deltaY) * 2)); else st.width = Math.max(2, Math.min(14, st.width * (ev.deltaY > 0 ? 0.96 : 1.04))); syncR(); schedule(true); }, { passive: false });
$('fCenter').onclick = () => { st.x = 0; st.y = 0; st.rotation = 0; syncR(); schedule(true); };

$('fotoDownload').onclick = () => { const out = document.createElement('canvas'); out.width = canvas.width; out.height = canvas.height; const og = out.getContext('2d'); og.drawImage(canvas, 0, 0); drawMark(og, out.width, out.height); out.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `gorra-frente_${Date.now()}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); status('Mockup descargado.'); }, 'image/png'); };

const grid = $('fotoCaps'); let lastGroup = '';
for (const c of CAPS) {
  if (c.group !== lastGroup) { const h = document.createElement('p'); h.className = 'foto-group'; h.textContent = c.group; grid.append(h); lastGroup = c.group; }
  const b = document.createElement('button'); b.type = 'button'; b.className = 'foto-cap'; b.dataset.id = c.id; b.title = c.group + ' · ' + c.name;
  b.innerHTML = `<img src="${c.thumb}" alt="" loading="lazy" width="90" height="90"><span>${c.name}</span>`;
  b.onclick = () => setCap(c).catch(e => { console.error(e); status('No se pudo cargar la gorra.', true); }); grid.append(b);
}
setCap(CAPS[0]).catch(e => { console.error(e); status('No se pudo cargar la foto de la gorra.', true); });

bindMarkControls($('markOn'), $('markText'));
