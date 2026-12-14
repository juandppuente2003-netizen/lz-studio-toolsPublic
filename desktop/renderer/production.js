/** Producción: materiales, costos, probeta de potencia/velocidad, historial y mantenimiento del tubo. */
import {encodePNG1, K40_PROTOCOL_V2} from './lib/job-ops.js';

/* ------------------------------------------------------------ materiales */
// Puntos de partida para una K40 (M3 en %): se ajustan con la probeta de cada taller.
export const DEFAULT_MATERIALS = [
  {id: 'mdf3', name: 'MDF 3 mm', price: 35, sheet: {width: 400, height: 400}, ops: {raster: {speed: 300, passes: 1, power: 25}, engrave: {speed: 20, passes: 1, power: 15}, cut: {speed: 8, passes: 2, power: 60}}},
  {id: 'acr3', name: 'Acrílico 3 mm', price: 120, sheet: {width: 400, height: 400}, ops: {raster: {speed: 300, passes: 1, power: 20}, engrave: {speed: 25, passes: 1, power: 15}, cut: {speed: 6, passes: 1, power: 65}}},
  {id: 'carton', name: 'Cartón', price: 10, sheet: {width: 400, height: 400}, ops: {raster: {speed: 400, passes: 1, power: 12}, engrave: {speed: 40, passes: 1, power: 10}, cut: {speed: 20, passes: 1, power: 35}}},
  {id: 'cuero', name: 'Cuero / piel', price: 80, sheet: {width: 300, height: 300}, ops: {raster: {speed: 300, passes: 1, power: 15}, engrave: {speed: 30, passes: 1, power: 12}, cut: {speed: 10, passes: 2, power: 45}}},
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
