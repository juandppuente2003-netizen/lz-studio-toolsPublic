// Producción en serie: datos de CSV/XLSX, validación por fila, precios, costo de material y seguimiento por pieza.
// Funciones puras (se prueban en Node). Nunca se ejecutan macros ni fórmulas: de un XLSX solo se lee el valor guardado.

/* ------------------------------------------------------------ texto y CSV */
/** Decodifica bytes: UTF-8 (con o sin BOM) y, si no es válido, Windows-1252 (CSV guardado desde Excel en español). */
export function decodeText(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  try { return new TextDecoder('utf-8', {fatal: true}).decode(u8).replace(/^\uFEFF/, ''); }
  catch { return new TextDecoder('windows-1252').decode(u8); }
}
/** CSV con comillas, separador automático (coma, punto y coma o tabulador). Todo queda como texto (conserva ceros iniciales). */
export function parseCSV(text) {
  text = String(text).replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const delim = [';', '\t', ','].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"' && cell === '') { q = true; continue; }
    if (c === delim) { row.push(cell); cell = ''; continue; }
    if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; continue; }
    cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return {rows: rows.filter((r) => r.some((x) => x.trim() !== '')), delimiter: delim, formulas: 0};
}

/* ------------------------------------------------------------ XLSX (solo lectura de valores) */
async function inflateRaw(u8) {
  const ds = new DecompressionStream('deflate-raw');
  const out = await new Response(new Blob([u8]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(out);
}
/** Lee las entradas de un ZIP (directorio central). */
async function unzip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), files = new Map();
  let eocd = -1; for (let i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw Error('El archivo no es un XLSX válido.');
  let p = dv.getUint32(eocd + 16, true); const n = dv.getUint16(eocd + 10, true);
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen));
    const lnl = dv.getUint16(off + 26, true), lxl = dv.getUint16(off + 28, true), start = off + 30 + lnl + lxl;
    files.set(name, {method, data: u8.subarray(start, start + csize)});
    p += 46 + nlen + xlen + clen;
  }
  return {async text(name) { const f = files.get(name); if (!f) return null; const raw = f.method === 8 ? await inflateRaw(f.data) : f.data; return new TextDecoder().decode(raw); }, has: (name) => files.has(name), names: () => [...files.keys()]};
}
const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
const colIndex = (ref) => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
/**
 * Primera hoja de un XLSX como filas de texto. Las celdas con fórmula NO se calculan: se usa el valor que Excel guardó
 * y se cuentan para avisar. Las macros (xlsm) ni se leen.
 */
export async function parseXLSX(buf) {
  const z = await unzip(buf);
  if (z.has('xl/vbaProject.bin')) throw Error('El archivo trae macros (xlsm). Guárdalo como .xlsx o .csv: las macros nunca se ejecutan.');
  const shared = [];
  const sst = await z.text('xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(unxml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  const wb = await z.text('xl/workbook.xml'), rels = await z.text('xl/_rels/workbook.xml.rels');
  let target = 'xl/worksheets/sheet1.xml';
  const rid = wb && /<sheet\b[^>]*r:id="([^"]+)"/.exec(wb)?.[1];
  if (rid && rels) { const t = new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)?.[1] || new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${rid}"`).exec(rels)?.[1]; if (t) target = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, ''); }
  const xml = await z.text(target); if (!xml) throw Error('No se encontró la primera hoja del XLSX.');
  const rows = []; let formulas = 0;
  for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1], body = cm[2] || '', ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1], t = /t="([^"]+)"/.exec(attrs)?.[1] || 'n';
      if (/<f[\s>]/.test(body)) formulas++;
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1], is = /<is>([\s\S]*?)<\/is>/.exec(body)?.[1];
      let val = t === 's' ? shared[Number(v)] ?? '' : t === 'inlineStr' ? unxml([...(is || '').matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join('')) : t === 'b' ? (v === '1' ? 'VERDADERO' : 'FALSO') : unxml(v ?? '');
      const i = ref ? colIndex(ref) : row.length; while (row.length < i) row.push(''); row[i] = String(val);
    }
    rows.push(row);
  }
  return {rows: rows.filter((r) => r.some((x) => String(x).trim() !== '')), formulas};
}

/* ------------------------------------------------------------ columnas y validación */
export const FIELDS = {name: 'Nombre / texto', folio: 'Folio', qty: 'Cantidad', variant: 'Variante', width: 'Ancho (mm)', height: 'Alto (mm)', design: 'Diseño'};
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/** Mapeo automático por encabezado (acepta acentos y sinónimos). */
export function autoMap(header) {
  const want = {name: /^(nombre|name|texto|text|jugador|persona)/, folio: /^(folio|numero|num|no\.?|#|id)$/, qty: /^(cantidad|cant\.?|qty|piezas|copias)/, variant: /^(variante|talla|color|modelo|tipo)/, width: /^(ancho|width|w)\b/, height: /^(alto|height|h)\b/, design: /^(diseno|design|archivo|plantilla|logo)/};
  const map = {};
  header.forEach((h, i) => { const n = norm(h); for (const [k, re] of Object.entries(want)) if (map[k] === undefined && re.test(n)) map[k] = i; });
  return map;
}
/** Valida cada fila. Las fórmulas tipo =A1 se toman como texto (no se calculan). */
export function validateRows(rows, map, {hasHeader = true, designs = null} = {}) {
  const body = hasHeader ? rows.slice(1) : rows, out = [], seen = new Map();
  body.forEach((r, k) => {
    const get = (f) => (map[f] === undefined ? '' : String(r[map[f]] ?? '').trim());
    const d = {name: get('name'), folio: get('folio'), qty: get('qty') || '1', variant: get('variant'), width: get('width'), height: get('height'), design: get('design')};
    const errors = [], warnings = [];
    if (!d.name && !d.folio) errors.push('Falta el nombre o el folio.');
    const q = Number(d.qty.replace(',', '.'));
    if (!Number.isInteger(q) || q < 1 || q > 10000) errors.push(`Cantidad inválida («${d.qty}»).`);
    for (const f of ['width', 'height']) if (d[f] && !(Number(d[f].replace(',', '.')) > 0)) errors.push(`${FIELDS[f]} inválido («${d[f]}»).`);
    if (/^[=+\-@]/.test(d.name)) warnings.push('Empieza con =, +, - o @: se usa tal cual como texto (no se calcula).');
    if (designs && d.design && !designs.includes(d.design)) warnings.push(`No hay un diseño llamado «${d.design}»: se usa la plantilla.`);
    const key = norm(`${d.folio || ''}|${d.name}|${d.variant}`);
    if (seen.has(key)) warnings.push(`Repetido de la fila ${seen.get(key)}.`); else seen.set(key, k + (hasHeader ? 2 : 1));
    out.push({row: k + (hasHeader ? 2 : 1), data: {...d, qty: Number.isInteger(q) ? q : 0, width: Number(d.width.replace(',', '.')) || null, height: Number(d.height.replace(',', '.')) || null}, errors, warnings, duplicate: warnings.some((w) => w.startsWith('Repetido'))});
  });
  return out;
}
/** Archivo de ejemplo (CSV con BOM para que Excel lea bien los acentos). */
export const SAMPLE_CSV = '\uFEFFFolio;Nombre;Cantidad;Variante\n001;José Ángel;1;Óvalo\n002;María Fernanda;1;Óvalo\n003;Iñaki;2;Escudo\n010;LUIS;1;Óvalo\n';

/* ------------------------------------------------------------ costo y precio */
/**
 * Material: se cobra UNA sola forma (nunca se suman).
 *   neto: solo el área de las piezas · franja: lo que ocupa el acomodo (incluye huecos entre piezas) · hoja: hojas completas.
 */
export function materialCost({mode = 'franja', pricePerSheet = 0, sheetArea = 1, partArea = 0, stripArea = 0, sheets = 0}) {
  const perMm2 = sheetArea > 0 ? pricePerSheet / sheetArea : 0;
  const area = mode === 'neto' ? partArea : mode === 'hoja' ? sheets * sheetArea : stripArea;
  return {mode, area, cost: area * perMm2, perMm2};
}
/**
 * Precio. markup: costo × (1 + %). margin: costo ÷ (1 − %) (el % es de la venta). Extras por pieza o por pedido se suman al
 * costo. Descuento sobre el precio antes de IVA. Redondeo hacia arriba al múltiplo elegido.
 */
export function quote({cost, mode = 'markup', pct = 0, discountPct = 0, extraPerPiece = 0, extraPerOrder = 0, qty = 1, vatPct = 0, roundTo = 0}) {
  if (mode === 'margin' && !(pct < 100)) throw Error('El margen sobre venta debe ser menor a 100 %.');
  if (pct < 0 || discountPct < 0 || discountPct >= 100 || vatPct < 0) throw Error('Porcentajes fuera de rango.');
  const base = cost + extraPerPiece * qty + extraPerOrder;
  let pre = mode === 'margin' ? base / (1 - pct / 100) : base * (1 + pct / 100);
  pre *= 1 - discountPct / 100;
  if (roundTo > 0) pre = Math.ceil(pre / roundTo - 1e-9) * roundTo;
  const r2 = (v) => Math.round(v * 100) / 100;
  const vat = pre * vatPct / 100, total = pre + vat, profit = pre - base;
  return {base: r2(base), subtotal: r2(pre), vat: r2(vat), total: r2(total), unit: r2(total / Math.max(1, qty)), profit: r2(profit), margin: pre > 0 ? profit / pre : 0};
}

/* ------------------------------------------------------------ seguimiento por pieza */
export const PIECE_STATES = {pendiente: 'Pendiente', proceso: 'En proceso', terminada: 'Terminada', rechazada: 'Rechazada', repetir: 'Por repetir'};
let pseq = 0;
const pid = () => `pz-${Date.now().toString(36)}-${(++pseq).toString(36)}`;
/** Corrida de producción: piezas (una por unidad), hojas, trabajos ya contados y consumo. */
export function createRun({order = null, template = '', rows = [], price = null}) {
  const pieces = [];
  for (const r of rows) for (let c = 0; c < (r.qty || 1); c++) pieces.push({id: pid(), name: r.name || r.folio, folio: r.folio || '', variant: r.variant || '', status: 'pendiente', sheet: null, repeatOf: null, jobs: []});
  return {id: 'run-' + Date.now().toString(36), order, template, created: Date.now(), pieces, sheets: {}, jobs: {}, consumption: [], price, photos: [], replacementCost: 0};
}
/** Asigna piezas a hojas (después del acomodo). */
export function assign(run, map) { for (const [pieceId, sheet] of Object.entries(map)) { const p = run.pieces.find((x) => x.id === pieceId); if (p) { p.sheet = sheet; if (!run.sheets[sheet]) run.sheets[sheet] = {status: 'por cortar', estimated: 0, real: 0, consumed: false, replacement: false}; } } return run; }
/**
 * Resultado de un trabajo sobre una hoja. Idempotente por jobId: el mismo trabajo no se cuenta dos veces.
 * completed → piezas terminadas; cancelled/interrupted → piezas pendientes y hoja interrumpida.
 * El material de una hoja se consume UNA vez aunque se interrumpa y se termine después.
 */
export function sheetResult(run, sheet, {jobId, result, seconds = 0, estimated = 0, materialCost = 0}) {
  if (!jobId || run.jobs[jobId]) return false;
  run.jobs[jobId] = {sheet, result, seconds, at: Date.now()};
  const sh = run.sheets[sheet] ||= {status: 'por cortar', estimated: 0, real: 0, consumed: false, replacement: false};
  sh.real += seconds; sh.estimated = estimated || sh.estimated;
  if (!sh.consumed && ['completed', 'cancelled', 'interrupted'].includes(result)) { sh.consumed = true; run.consumption.push({sheet, jobId, cost: materialCost, replacement: sh.replacement}); if (sh.replacement) run.replacementCost += materialCost; }
  for (const p of run.pieces) if (p.sheet === sheet && ['pendiente', 'proceso', 'repetir'].includes(p.status)) { p.jobs.push(jobId); p.status = result === 'completed' ? 'terminada' : 'pendiente'; }
  sh.status = result === 'completed' ? 'cortada' : 'interrumpida';
  return true;
}
/** Rechaza piezas terminadas: cada una genera una reposición «por repetir» (no se vuelve a cobrar al cliente). */
export function reject(run, ids, reason = '') {
  const made = [];
  for (const id of ids) {
    const p = run.pieces.find((x) => x.id === id); if (!p || p.status !== 'terminada') continue;
    p.status = 'rechazada'; p.reason = reason;
    const r = {...p, id: pid(), status: 'repetir', sheet: null, repeatOf: p.id, jobs: [], reason: ''}; run.pieces.push(r); made.push(r);
  }
  return made;
}
/** Resumen: lo pedido, lo bueno, lo rechazado, lo pendiente y el consumo (sin duplicar). */
export function summary(run) {
  const by = (s) => run.pieces.filter((p) => p.status === s).length;
  const ordered = run.pieces.filter((p) => !p.repeatOf).length;
  return {ordered, done: by('terminada'), rejected: by('rechazada'), pending: by('pendiente') + by('proceso'), toRepeat: by('repetir'), good: by('terminada'), complete: by('terminada') === ordered,
    sheetsConsumed: run.consumption.length, materialCost: Math.round(run.consumption.reduce((a, c) => a + c.cost, 0) * 100) / 100, replacementCost: Math.round(run.replacementCost * 100) / 100,
    estimated: Object.values(run.sheets).reduce((a, s) => a + (s.estimated || 0), 0), real: Object.values(run.sheets).reduce((a, s) => a + (s.real || 0), 0), charged: run.price?.total ?? null};
}

/* ------------------------------------------------------------ plantillas por producto y cliente */
export function compatibility(tpl, machine) {
  const issues = [];
  if (tpl.board && machine.board && tpl.board !== machine.board) issues.push(`La plantilla se hizo para la placa ${tpl.board} y la máquina está en ${machine.board}: revisa potencias.`);
  if (tpl.sheet && machine.bed && (tpl.sheet.width > machine.bed.width || tpl.sheet.height > machine.bed.height)) issues.push(`La hoja de la plantilla (${tpl.sheet.width} × ${tpl.sheet.height} mm) no cabe en la cama (${machine.bed.width} × ${machine.bed.height} mm).`);
  if ((tpl.accessory || 'flat') !== (machine.accessory || 'flat')) issues.push(`La plantilla usa ${tpl.accessory || 'cama plana'} y la máquina está en ${machine.accessory || 'cama plana'}.`);
  return issues;
}
