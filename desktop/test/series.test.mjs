// Etapa 6 · producción en serie y cotización (sin interfaz).
import assert from 'node:assert/strict';
import {parseCSV, decodeText, parseXLSX, autoMap, validateRows, quote, materialCost, createRun, assign, sheetResult, reject, summary, compatibility, SAMPLE_CSV} from '../renderer/series.js';
import {deflateRawSync} from 'node:zlib';

// Precio: costo 100, recargo 20 % → 120; margen 20 % → 125.
assert.equal(quote({cost: 100, mode: 'markup', pct: 20}).total, 120);
assert.equal(quote({cost: 100, mode: 'margin', pct: 20}).total, 125);
assert.throws(() => quote({cost: 100, mode: 'margin', pct: 100}), /menor a 100/);
{ const q = quote({cost: 100, mode: 'margin', pct: 20}); assert.equal(q.profit, 25); assert.ok(Math.abs(q.margin - 0.2) < 1e-9, 'margen final 20 %'); }
{ const q = quote({cost: 100, mode: 'markup', pct: 20}); assert.ok(Math.abs(q.margin - 20 / 120) < 1e-9, 'el recargo de 20 % deja 16.7 % de margen'); }
{ // Extras, descuento, IVA y redondeo.
  const q = quote({cost: 100, mode: 'markup', pct: 50, extraPerPiece: 2, extraPerOrder: 30, qty: 10, discountPct: 10, vatPct: 16, roundTo: 10});
  // base = 100 + 20 + 30 = 150 → ×1.5 = 225 → −10 % = 202.5 → redondeo a 210 → IVA 33.6 → 243.6
  assert.deepEqual([q.base, q.subtotal, q.vat, q.total, q.profit], [150, 210, 33.6, 243.6, 60]); assert.equal(q.unit, 24.36);
}
// Material: una sola forma de cobro.
{
  const args = {pricePerSheet: 160, sheetArea: 160000, partArea: 76800, stripArea: 100248, sheets: 1};
  assert.equal(materialCost({...args, mode: 'neto'}).cost, 76.8); assert.equal(Math.round(materialCost({...args, mode: 'franja'}).cost * 100) / 100, 100.25); assert.equal(materialCost({...args, mode: 'hoja'}).cost, 160);
}
// CSV: separador automático, comillas, acentos, ceros iniciales y fórmulas como texto.
{
  const {rows, delimiter} = parseCSV(SAMPLE_CSV);
  assert.equal(delimiter, ';'); assert.deepEqual(rows[1], ['001', 'José Ángel', '1', 'Óvalo']);
  const map = autoMap(rows[0]); assert.deepEqual([map.folio, map.name, map.qty, map.variant], [0, 1, 2, 3]);
  const v = validateRows([...rows, ['011', '=HYPERLINK("x")', '1', ''], ['001', 'José Ángel', '1', 'Óvalo'], ['', '', 'dos', '']], map);
  assert.equal(v[0].data.folio, '001', 'ceros iniciales'); assert.equal(v[2].data.qty, 2);
  assert.ok(v[4].warnings.some((w) => /no se calcula/.test(w)), 'fórmula como texto'); assert.equal(v[4].data.name, '=HYPERLINK("x")');
  assert.ok(v[5].duplicate, 'duplicado'); assert.ok(v[6].errors.length >= 2, 'fila inválida');
  const quoted = parseCSV('Nombre,Cantidad\n"Pérez, Juan",1\n"Dice ""Hola""",2\n').rows; assert.deepEqual(quoted[1], ['Pérez, Juan', '1']); assert.equal(quoted[2][0], 'Dice "Hola"');
  assert.equal(decodeText(new Uint8Array([0x4a, 0x6f, 0x73, 0xe9])), 'José', 'Windows-1252');
}
// XLSX mínimo hecho a mano: cadena compartida, texto con ceros, número y una fórmula (se usa el valor guardado).
{
  const files = {
    '[Content_Types].xml': '<?xml version="1.0"?><Types/>',
    'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="Hoja1" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>Folio</t></si><si><t>Nombre</t></si><si><t>Cantidad</t></si><si><t>007</t></si><si><t>Ñandú &amp; Cía</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2"><f>1+1</f><v>2</v></c></row></sheetData></worksheet>',
  };
  const parts = [], central = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text)), nb = Buffer.from(name), h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(8, 8); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(nb.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nb, data); central.push(c, nb); off += 30 + nb.length + data.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  const x = await parseXLSX(Buffer.concat([...parts, cd, e]));
  assert.deepEqual(x.rows, [['Folio', 'Nombre', 'Cantidad'], ['007', 'Ñandú & Cía', '2']]); assert.equal(x.formulas, 1, 'la fórmula se cuenta, no se calcula');
}

// Pedido de 100 parches con nombres distintos, una hoja interrumpida, dos piezas rechazadas y su reposición.
{
  const rows = Array.from({length: 100}, (_, i) => ({name: `Nombre ${String(i + 1).padStart(3, '0')}`, folio: String(i + 1).padStart(3, '0'), qty: 1}));
  const price = quote({cost: 100 * 6.5, mode: 'margin', pct: 40, vatPct: 16});
  const run = createRun({order: 2001, template: 'Parche óvalo 80×52', rows, price});
  assert.equal(run.pieces.length, 100); assert.equal(new Set(run.pieces.map((p) => p.name)).size, 100, 'nombres distintos');
  // 4 hojas de 25.
  const map = {}; run.pieces.forEach((p, i) => { map[p.id] = Math.floor(i / 25); }); assign(run, map);
  const MAT = 160;
  assert.ok(sheetResult(run, 0, {jobId: 'j1', result: 'completed', seconds: 1500, estimated: 1400, materialCost: MAT}));
  assert.ok(sheetResult(run, 1, {jobId: 'j2', result: 'cancelled', seconds: 600, estimated: 1400, materialCost: MAT}), 'hoja 2 interrumpida');
  assert.equal(summary(run).pending, 75);
  assert.equal(sheetResult(run, 1, {jobId: 'j2', result: 'cancelled', seconds: 600, materialCost: MAT}), false, 'el mismo trabajo no cuenta dos veces');
  assert.ok(sheetResult(run, 1, {jobId: 'j3', result: 'completed', seconds: 900, materialCost: MAT}), 'se termina la hoja 2');
  assert.ok(sheetResult(run, 2, {jobId: 'j4', result: 'completed', seconds: 1450, estimated: 1400, materialCost: MAT}));
  assert.ok(sheetResult(run, 3, {jobId: 'j5', result: 'completed', seconds: 1420, estimated: 1400, materialCost: MAT}));
  let s = summary(run);
  assert.deepEqual([s.done, s.pending, s.sheetsConsumed, s.materialCost], [100, 0, 4, 640], 'la hoja interrumpida se consume una vez');
  // Dos rechazadas → reposición en una hoja nueva.
  const bad = run.pieces.filter((p) => p.sheet === 2).slice(0, 2).map((p) => p.id);
  const reps = reject(run, bad, 'quemado'); assert.equal(reps.length, 2);
  assert.equal(reject(run, bad).length, 0, 'no se rechaza dos veces');
  s = summary(run); assert.deepEqual([s.done, s.rejected, s.toRepeat, s.complete], [98, 2, 2, false]);
  run.sheets[4] = {status: 'por cortar', estimated: 120, real: 0, consumed: false, replacement: true};
  assign(run, Object.fromEntries(reps.map((r) => [r.id, 4]))); run.sheets[4].replacement = true;
  assert.ok(sheetResult(run, 4, {jobId: 'j6', result: 'completed', seconds: 130, materialCost: MAT}));
  s = summary(run);
  assert.deepEqual([s.ordered, s.good, s.rejected, s.toRepeat, s.complete], [100, 100, 2, 0, true], 'cantidades');
  assert.equal(s.sheetsConsumed, 5); assert.equal(s.materialCost, 800); assert.equal(s.replacementCost, 160, 'reposición aparte');
  assert.equal(s.charged, price.total, 'al cliente se le cobra una vez (la reposición no cambia el precio)');
  assert.equal(s.real, 1500 + 600 + 900 + 1450 + 1420 + 130);
  console.log(`pedido de 100: ${s.good}/100 buenas, ${s.rejected} rechazadas repuestas, ${s.sheetsConsumed} hojas consumidas ($${s.materialCost}, reposición $${s.replacementCost}), cobro $${s.charged} una vez · tiempo real ${s.real} s vs estimado ${s.estimated} s`);
}
// Compatibilidad de plantillas.
assert.equal(compatibility({board: 'M3', sheet: {width: 300, height: 200}, accessory: 'flat'}, {board: 'M3', bed: {width: 400, height: 400}, accessory: 'flat'}).length, 0);
assert.equal(compatibility({board: 'M3', sheet: {width: 500, height: 200}, accessory: 'chuck'}, {board: 'M2', bed: {width: 400, height: 400}, accessory: 'flat'}).length, 3);
console.log('producción en serie: precios, material, CSV/XLSX sin fórmulas, validación y seguimiento OK');
