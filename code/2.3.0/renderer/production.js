/** Producción: materiales, costos, probeta de potencia/velocidad, historial y mantenimiento del tubo. */
import {encodePNG1, K40_PROTOCOL_V2} from './lib/job-ops.js';

/* ------------------------------------------------------------ materiales */
// Biblioteca de fábrica: puntos de partida para una K40 de 40 W con placa M3 (potencia en %).
// Cada tubo y cada lote de material es distinto: se afinan con la probeta y se guardan.
// ops: raster = grabado (negro), engrave = marcado (azul), cut = corte (rojo); off = ese material no se trabaja así.
const M = (id, name, cat, thick, kerf, price, raster, engrave, cut, notes = '', sheet = {width: 400, height: 400}) => ({id, name, category: cat, thickness: thick, kerf, price, sheet, factory: true, notes,
  ops: {raster: {speed: raster[0], passes: raster[1], power: raster[2], ...(raster[3] ? {off: true} : {})}, engrave: {speed: engrave[0], passes: engrave[1], power: engrave[2], ...(engrave[3] ? {off: true} : {})}, cut: {speed: cut[0], passes: cut[1], power: cut[2], ...(cut[3] ? {off: true} : {})}}});
export const MATERIAL_CATEGORIES = ['Madera', 'Acrílico', 'Placas y parches', 'Papel y cartón', 'Textil y piel', 'Otros', 'Solo grabado'];
export const DEFAULT_MATERIALS = [
  M('mdf3', 'MDF 3 mm', 'Madera', 3, 0.15, 35, [300, 1, 25], [20, 1, 15], [8, 2, 60], 'Con aire asistido el corte sale más limpio. Si no traspasa, baja la velocidad antes de subir la potencia.'),
  M('mdf55', 'MDF 5.5 mm', 'Madera', 5.5, 0.2, 55, [300, 1, 25], [20, 1, 15], [4, 3, 70], 'Revisa el foco a media altura del material. Más pasadas lentas queman menos que una muy potente.'),
  M('tri3', 'Triplay / plywood 3 mm', 'Madera', 3, 0.15, 45, [300, 1, 22], [20, 1, 15], [7, 2, 65], 'El pegamento entre capas a veces no corta parejo: prueba en una orilla primero.'),
  M('balsa2', 'Balsa 2 mm', 'Madera', 2, 0.1, 30, [400, 1, 12], [40, 1, 10], [15, 1, 35]),
  M('acr2', 'Acrílico 2 mm', 'Acrílico', 2, 0.12, 90, [300, 1, 18], [25, 1, 12], [10, 1, 55], 'Usa acrílico cast (colado): el extruido se derrite en las orillas.'),
  M('acr3', 'Acrílico 3 mm', 'Acrílico', 3, 0.15, 120, [300, 1, 20], [25, 1, 15], [6, 1, 65], 'Deja el papel protector al grabar para que no se manche con humo.'),
  M('acr5', 'Acrílico 5 mm', 'Acrílico', 5, 0.2, 190, [300, 1, 20], [25, 1, 15], [3.5, 2, 70], 'Con aire asistido bajo para que la orilla quede brillante.'),
  M('acresp3', 'Acrílico espejo 3 mm', 'Acrílico', 3, 0.15, 160, [300, 1, 22], [25, 1, 15], [6, 1, 65], 'El grabado va por el frente; por atrás se quema el espejo.'),
  M('carton', 'Cartón corrugado 3 mm', 'Papel y cartón', 3, 0.15, 10, [400, 1, 12], [40, 1, 10], [20, 1, 35], 'Vigila siempre: el cartón prende fácil.'),
  M('cartulina', 'Cartulina / papel grueso', 'Papel y cartón', 0.3, 0.1, 5, [400, 1, 8], [60, 1, 8], [30, 1, 22]),
  M('foamy', 'Foamy / goma EVA 2 mm', 'Papel y cartón', 2, 0.2, 8, [400, 1, 10], [50, 1, 10], [20, 1, 30], 'No uses PVC ni vinil: sueltan cloro y dañan la máquina.'),
  M('acrneg3', 'Acrílico negro 3 mm', 'Acrílico', 3, 0.15, 120, [300, 1, 18], [25, 1, 14], [6, 1, 65], 'El grabado sale blanco esmerilado. Deja el papel protector para que no se manche con humo.'),
  M('absplata', 'ABS bicapa plateado cepillado', 'Placas y parches', 1.5, 0.12, 150, [300, 1, 16], [30, 1, 14], [8, 2, 50], 'Bicapa: el láser quita la capa plateada y deja ver la de abajo. Empieza con poca potencia: si se derrite, sube la velocidad. Afínalo con la probeta.'),
  M('absoro', 'ABS bicapa dorado cepillado', 'Placas y parches', 1.5, 0.12, 150, [300, 1, 16], [30, 1, 14], [8, 2, 50], 'Bicapa: el láser quita la capa dorada y deja ver la de abajo. Empieza con poca potencia: si se derrite, sube la velocidad. Afínalo con la probeta.'),
  M('cuero', 'Cuero / piel 2 mm', 'Textil y piel', 2, 0.15, 80, [300, 1, 15], [30, 1, 12], [10, 2, 45], 'Solo cuero curtido vegetal o sintético sin PVC.', {width: 300, height: 300}),
  M('fieltro', 'Fieltro', 'Textil y piel', 2, 0.2, 15, [400, 1, 10], [50, 1, 10], [20, 1, 35]),
  M('mezclilla', 'Tela / mezclilla', 'Textil y piel', 1, 0.15, 20, [400, 1, 10], [50, 1, 10], [25, 1, 30]),
  M('corcho3', 'Corcho 3 mm', 'Otros', 3, 0.2, 25, [350, 1, 15], [30, 1, 12], [12, 1, 40]),
  M('hule', 'Hule para sellos', 'Otros', 2.3, 0.15, 60, [150, 1, 45], [20, 1, 30], [8, 1, 55], 'Para sellos: graba en negativo (invierte la imagen) y en espejo.'),
  M('vidrio', 'Vidrio (grabado)', 'Solo grabado', 0, 0, 0, [250, 1, 30], [30, 1, 25], [5, 1, 50, 1], 'No se corta. Un papel húmedo o jabón encima evita que se astille.'),
  M('pizarra', 'Pizarra / piedra (grabado)', 'Solo grabado', 0, 0, 0, [250, 1, 35], [25, 1, 30], [5, 1, 50, 1], 'No se corta.'),
  M('anodizado', 'Aluminio anodizado (grabado)', 'Solo grabado', 0, 0, 0, [300, 1, 30], [30, 1, 25], [5, 1, 50, 1], 'Quita el anodizado y deja el aluminio claro. El metal sin anodizar no se marca con CO₂.'),
  M('termo', 'Termo de acero pintado (rotativo)', 'Solo grabado', 0, 0, 0, [250, 1, 35], [25, 1, 30], [5, 1, 50, 1], 'Con rotativo. Quita la pintura y deja ver el acero.'),
];
export const OP_KEY = {'op-grabado': 'raster', 'op-marcado': 'engrave', 'op-corte': 'cut'};

/* ------------------------------------------------------------ costo */
export function costOf({seconds, partArea, sheetArea, material, rate}) {
  const machine = (seconds / 3600) * (rate || 0);
  const used = sheetArea > 0 ? Math.min(1, partArea / sheetArea) : 0;
  const mat = material?.price ? material.price * used : 0;
  return {machine, material: mat, total: machine + mat, used};
}

/* ------------------------------------------------------------ dígitos de 7 segmentos (etiquetas de la probeta) */
const SEG = {0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '%': '', x: ''};
function digitPaths(ch, x, y, h) {
  const w = h * 0.55, m = h / 2, seg = {a: [[0, 0], [w, 0]], b: [[w, 0], [w, m]], c: [[w, m], [w, h]], d: [[0, h], [w, h]], e: [[0, m], [0, h]], f: [[0, 0], [0, m]], g: [[0, m], [w, m]]};
  if (ch === 'x') return [[[x, y + m * 0.6], [x + w, y + h]], [[x + w, y + m * 0.6], [x, y + h]]];
  if (ch === '%') return [[[x, y + h], [x + w, y]], [[x, y + h * 0.2], [x + w * 0.2, y + h * 0.2]], [[x + w * 0.8, y + h * 0.8], [x + w, y + h * 0.8]]];
  return [...(SEG[ch] || '')].map((k) => seg[k].map(([a, b]) => [x + a, y + b]));
}
export function textPaths(text, x, y, h) {
  const out = []; let cx = x;
  for (const ch of String(text)) { if (ch !== ' ') out.push(...digitPaths(ch, cx, y, h)); cx += h * 0.85; }
  return out.map((points) => ({points, closed: false}));
}

/* ------------------------------------------------------------ probeta */
/**
 * Cuadrícula de prueba: filas = velocidades, columnas = potencias (M3) o pasadas (M2).
 * El conector acepta 12 operaciones: celdas + 1 de etiquetas ≤ 12.
 */
export async function buildTestGrid({type, speeds, cols, colKind, cell = 10, gap = 3, origin = [5, 5], board, maxPower = 100, bed, step = 2, label}) {
  const n = speeds.length * cols.length;
  if (n < 1 || n > 11) throw Error('La probeta admite hasta 11 celdas (filas × columnas).');
  const lh = 4, labelW = 18, top = origin[1] + lh + 3, left = origin[0] + labelW;
  const W = labelW + cols.length * (cell + gap), H = lh + 3 + speeds.length * (cell + gap);
  if (origin[0] + W > bed.width || origin[1] + H > bed.height) throw Error('La probeta no cabe en la cama desde esa posición.');
  const m3 = board === 'M3', ops = [];
  const labels = [];
  cols.forEach((c, j) => labels.push(...textPaths(colKind === 'power' ? `${c}%` : `${c}x`, left + j * (cell + gap), origin[1], lh)));
  speeds.forEach((v, i) => labels.push(...textPaths(String(v), origin[0], top + i * (cell + gap) + (cell - lh) / 2, lh)));
  ops.push({type: 'vector', name: 'Etiquetas', speed: label.speed, passes: 1, ...(m3 ? {power: label.power} : {}), paths: labels});
  for (let i = 0; i < speeds.length; i++) for (let j = 0; j < cols.length; j++) {
    const x = left + j * (cell + gap), y = top + i * (cell + gap), power = colKind === 'power' ? cols[j] : label.power, passes = colKind === 'passes' ? cols[j] : 1;
    const name = `${type === 'raster' ? 'Grabado' : type === 'cut' ? 'Corte' : 'Marcado'} ${speeds[i]} mm/s ${colKind === 'power' ? cols[j] + '%' : cols[j] + ' pas.'}`;
    const base = {name, speed: speeds[i], passes, ...(m3 ? {power} : {})};
    if (type === 'raster') {
      const px = Math.max(1, Math.round(cell / (step * 0.0254)));
      const bits = new Uint8Array(px * px).fill(1);
      ops.push({type: 'raster', ...base, raster: {x: Math.round(x * 1e4) / 1e4, y: Math.round(y * 1e4) / 1e4, step, width: px, height: px, png: await encodePNG1(bits, px, px), bidirectional: true}});
    } else {
      ops.push({type: 'vector', ...base, paths: [{points: [[x, y], [x + cell, y], [x + cell, y + cell], [x, y + cell]], closed: true}]});
    }
  }
  const seconds = speeds.reduce((s, v) => s + cols.reduce((t, c) => t + (type === 'raster' ? (cell / (step * 0.0254)) * (cell / v + 0.2) : 4 * cell / v) * (colKind === 'passes' ? c : 1), 0), 0);
  const job = {protocol: K40_PROTOCOL_V2, board: m3 ? 'M3' : 'M2', ...(m3 ? {maxPower: Math.round(maxPower)} : {}), bed: {...bed}, name: 'Probeta de potencia y velocidad', operations: ops};
  job.summarySeconds = seconds;
  job.summary = {pieces: n, ops: ops.map((o) => ({name: o.name, type: o.type, speed: o.speed, passes: o.passes, power: o.power})), bounds: {x: origin[0], y: origin[1], width: W, height: H}, pauses: 0};
  return job;
}

/* ------------------------------------------------------------ historial y mantenimiento */
const HKEY = 'lznest-history-v1', MKEY = 'lznest-maintenance-v1';
export const MAINT = [
  {id: 'agua', label: 'Cambiar el agua del enfriamiento', every: 40},
  {id: 'espejos', label: 'Limpiar espejos y lente', every: 10},
  {id: 'rieles', label: 'Limpiar y lubricar rieles', every: 50},
  {id: 'alineacion', label: 'Revisar la alineación del haz', every: 100},
];
export const loadHistory = () => { try { return JSON.parse(localStorage.getItem(HKEY) || '[]'); } catch { return []; } };
export function addHistory(entry) { const h = loadHistory(); h.unshift(entry); try { localStorage.setItem(HKEY, JSON.stringify(h.slice(0, 300))); } catch {} return h; }
export function loadMaint() { try { return {tubeSeconds: 0, done: {}, ...JSON.parse(localStorage.getItem(MKEY) || '{}')}; } catch { return {tubeSeconds: 0, done: {}}; } }
export function saveHistory(h) { try { localStorage.setItem(HKEY, JSON.stringify((Array.isArray(h) ? h : []).slice(0, 300))); } catch {} }
export function saveMaint(m) { try { localStorage.setItem(MKEY, JSON.stringify(m)); } catch {} }
/** Tareas vencidas: horas de tubo desde la última vez. */
export function dueTasks(m) { const h = m.tubeSeconds / 3600; return MAINT.map((t) => ({...t, since: h - (m.done[t.id] ?? 0)})).map((t) => ({...t, due: t.since >= t.every})); }
