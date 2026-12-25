// LZ Nest · Fibra: lectura de EZCAD2, conversión a galvo, relleno, rotativo por franjas y armado del trabajo.
import assert from 'node:assert/strict';
import {parseMarkcfgText, profileFromMarkcfg, parseCor, fieldTransform, galvoPerMm, hatch, sliceRotary, rotarySteps, minSplit, clipBand,
  estimateOp, wireJob, checkParams, defaultProfile, mergeProfile, framePath, matrixCells, isEraseColor, ORIENTATIONS, FIBER_MATERIALS, GALVO_CENTER} from '../renderer/fiber/core.js';

const near = (a, b, e = 1e-6, msg) => assert.ok(Math.abs(a - b) <= e, `${msg || ''} ${a} ≈ ${b}`);

/* markcfg7: claves reales vistas en archivos de EZCAD2 (formato 1.0e+002, sección [LMC_CFG], textos chinos). */
const MARKCFG = '\uFEFF[LMC_CFG]\r\nGALVOX=0\r\nGALVODISTOR0=1.040000e+000\r\nGALVONEGATE0=0\r\nGALVONEGATE1=0\r\nGALVOASPECT0=9.116500e+001\r\n' +
  'FIELDSIZE=1.500000e+002\r\nFIELDOFFSETX=1.000000e-001\r\nFIELDOFFSETY=0.000000e+000\r\nFIELDANGLE=0.000000e+000\r\nLASERTYPE=3\r\n' +
  'MAXPWMFREQ=600000\r\nMINPWMFREQ=20000\r\nENFPK=1\r\nFPK=40\r\nCORFILE=F:\\EZCAD2\\cor\\jcz150.cor\r\nREDLIGHTSPEED=3000\r\nSTOPIOMSG0=急停\r\nPSW=\r\n';
{
  const {keys} = parseMarkcfgText(MARKCFG);
  assert.equal(keys.FIELDSIZE, '1.500000e+002'); assert.equal(keys.PSW, ''); assert.equal(keys.STOPIOMSG0, '急停');
  const p = profileFromMarkcfg(MARKCFG, defaultProfile(), 'markcfg7');
  assert.equal(p.fieldSize, 150); near(p.offsetX, 0.1); assert.equal(p.angle, 0);
  assert.equal(p.corHint, 'jcz150.cor', 'el COR se busca por nombre (la ruta suele ser de otra unidad)');
  assert.equal(p.markcfg.lens.GALVODISTOR0, '1.040000e+000'); assert.equal(p.redLightSpeed, 3000);
  assert.throws(() => parseMarkcfgText('hola'), /CLAVE=VALOR/);
  assert.throws(() => parseMarkcfgText('[LMC_CFG]\nGALVOX=0\n'), /FIELDSIZE/);
  assert.throws(() => profileFromMarkcfg('[LMC_CFG]\nFIELDSIZE=5\n'), /inválido/);
}

/* COR: los dos formatos de EZCAD. */
function corNew(scale) {
  const b = new Uint8Array(0x16 + 0x1FA + 65 * 65 * 16); const dv = new DataView(b.buffer);
  [...'LMC1COR_1.0'].forEach((ch, i) => dv.setUint16(i * 2, ch.charCodeAt(0), true));
  dv.setFloat64(0x16 + 2 + 43 * 8, scale, true); return b;
}
function corOld(scale) {
  const b = new Uint8Array(0x16 + 0xE + 65 * 65 * 8); const dv = new DataView(b.buffer);
  dv.setFloat64(0x16 + 6, scale, true); return b;
}
{
  const a = parseCor(corNew(436.9)); assert.equal(a.format, 'LMC1COR_1.0'); near(a.scale, 436.9);
  const o = parseCor(corOld(595.8)); assert.equal(o.format, 'antiguo'); near(o.scale, 595.8);
  assert.throws(() => parseCor(corNew(436.9).slice(0, 2000)), /incompleta/);
  assert.throws(() => parseCor(corNew(0)), /Escala/);
}

/* mm → galvo: centro del campo = 0x8000; el campo completo usa todo el rango. */
{
  const p = mergeProfile({fieldSize: 110, orientation: 'n'});
  const T = fieldTransform(p);
  assert.deepEqual(T(55, 55), [GALVO_CENTER, GALVO_CENTER]);
  near(galvoPerMm(p), 65536 / 110);
  const [gx] = T(110, 55); assert.equal(gx, 65535, 'el borde derecho exacto es el último punto');
} {
  const T = fieldTransform({fieldSize: 110, orientation: 'n'});
  assert.throws(() => T(110.01, 55), /fuera del campo/);
  const [x1, y1] = T(65, 45); assert.ok(x1 > GALVO_CENTER && y1 < GALVO_CENTER, 'directa: +x derecha, y hacia abajo');
  // Estándar JCZ (MeerK40t): X↔Y e Y invertido.
  const M = fieldTransform({fieldSize: 110, orientation: 'mk'}); const [mx, my] = M(65, 45);
  assert.ok(mx < GALVO_CENTER && my < GALVO_CENTER, `mk: ${mx},${my}`);
  // Con COR manda la escala del COR.
  const C = mergeProfile({fieldSize: 150, orientation: 'n', cor: {scale: 400}}); near(galvoPerMm(C), 400);
  assert.equal(ORIENTATIONS.length, 8);
}

/* Relleno: cuadrado 10×10 con intervalo 1 → 10 líneas de 10 mm; con hueco (evenodd y blanco que borra). */
{
  const sq = (x, y, s) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];
  const L = hatch([{rings: [sq(0, 0, 10)], rule: 'nonzero'}], {interval: 1, angle: 0, bidirectional: true});
  assert.equal(L.length, 10); for (const [p, q] of L) near(Math.abs(q[0] - p[0]), 10, 1e-9);
  assert.ok(L[0][0][0] < L[0][1][0] && L[1][0][0] > L[1][1][0], 'bidireccional alterna sentido');
  const ring = hatch([{rings: [sq(0, 0, 10), sq(3, 3, 4)], rule: 'evenodd'}], {interval: 1});
  const total = ring.reduce((s, [p, q]) => s + Math.abs(q[0] - p[0]), 0); near(total, 100 - 16, 1e-6, 'área sin el hueco');
  const erased = hatch([{rings: [sq(0, 0, 10)], rule: 'nonzero'}, {rings: [sq(3, 3, 4)], rule: 'nonzero', erase: true}], {interval: 1});
  near(erased.reduce((s, [p, q]) => s + Math.abs(q[0] - p[0]), 0), 84, 1e-6, 'el blanco borra');
  const cross = hatch([{rings: [sq(0, 0, 10)], rule: 'nonzero'}], {interval: 1, cross: true}); assert.equal(cross.length, 20);
  const diag = hatch([{rings: [sq(0, 0, 10)], rule: 'nonzero'}], {interval: 0.5, angle: 45});
  near(diag.reduce((s, [p, q]) => s + Math.hypot(q[0] - p[0], q[1] - p[1]), 0) * 0.5, 100, 1.5, 'a 45° cubre la misma área');
  assert.throws(() => hatch([{rings: [sq(0, 0, 100)]}], {interval: 0.001, maxLines: 1000}), /líneas/);
  assert.ok(isEraseColor('#ffffff') && !isEraseColor('#000000') && !isEraseColor('#808080'));
}

/* Rotativo: pasos por mm, franja mínima, recorte y franjas. */
{
  const r = {type: 'chuck', stepsPerRotation: 12800, objectDiameter: 87, rollerDiameter: 30, splitSize: 5, overlap: 0.2, reverse: false, returnToStart: true};
  near(rotarySteps(r), 12800 / (Math.PI * 87)); near(minSplit(r), Math.PI * 87 / 12800);
  const rr = {...r, type: 'rollers'}; near(rotarySteps(rr), 12800 / (Math.PI * 30), 1e-9, 'rodillos: el diámetro del termo no cuenta');
  assert.throws(() => rotarySteps({...r, objectDiameter: 0}), /diámetro/);
  assert.deepEqual(clipBand([[0, 0], [0, 10]], 2, 4), [[[0, 2], [0, 4]]]);
  assert.equal(clipBand([[0, 0], [10, 0]], 2, 4).length, 0);
  assert.equal(clipBand([[0, 1], [0, 5], [5, 5], [5, 1]], 2, 4).length, 2, 'una U se parte en dos');
  // 20 mm de diseño, franjas de 5 → 4 franjas; cada línea del relleno cae en una sola franja; todo se marca en la línea central.
  const lines = []; for (let y = 0.25; y < 20; y += 0.5) lines.push([[10, y], [30, y]]);
  const op = {id: 'g', name: 'Grabado', power: 60, speed: 1000, freq: 40, passes: 1, hatched: lines, lines: [[[5, 0], [5, 20]]]};
  const s = sliceRotary([op], r, {centerY: 55});
  assert.equal(s.slices.length, 4);
  const count = s.slices.reduce((n, sl) => n + sl.ops[0].hatched.length, 0); assert.equal(count, lines.length, 'sin duplicar ni perder líneas');
  for (const sl of s.slices) for (const [p] of sl.ops[0].hatched) assert.ok(Math.abs(p[1] - 55) <= 2.5 + 1e-9, 'franja centrada');
  assert.equal(s.slices[0].rotate, 0, 'la primera franja no gira');
  const spm = rotarySteps(r); assert.equal(s.slices[1].rotate, Math.round(5 * spm));
  assert.equal(s.returnSteps, -s.totalSteps, 'regresa al inicio');
  const rev = sliceRotary([op], {...r, reverse: true}, {centerY: 55}); assert.equal(rev.slices[1].rotate, -s.slices[1].rotate);
  // El contorno vertical se recorta con traslape: cubre 20 mm + traslapes.
  const len = s.slices.reduce((t, sl) => t + sl.ops[0].lines.reduce((u, l) => u + Math.abs(l[l.length - 1][1] - l[0][1]), 0), 0);
  near(len, 20 + 2 * 0.2 * 3, 1e-6, 'traslape solo entre franjas');
}

/* Estimación, validación y cable. */
{
  const t = estimateOp([[[0, 0], [100, 0]]], {speed: 1000}, {laserOn: 100, laserOff: 100, polygon: 100, jumpShort: 8}, 4000, 2);
  near(t, 2 * (0.1 + 208e-6), 1e-9);
  const prof = mergeProfile({fieldSize: 110, orientation: 'n'});
  assert.deepEqual(checkParams({power: 60, speed: 1000, freq: 40, passes: 1}, prof), []);
  assert.equal(checkParams({power: 160, speed: 0, freq: 300, passes: 0}, prof).length, 4);
  const w = wireJob({name: 'Prueba', profile: prof, slices: [{rotate: 0, ops: [{id: 'g', name: 'Grabado', power: 60, speed: 1000, freq: 40, passes: 1, hatched: [[[50, 55], [60, 55]]], lines: [[[50, 50], [60, 50], [60, 60]]]}]}]});
  assert.equal(w.protocol, 'lz-fiber/v1'); assert.equal(w.slices[0].ops[0].polylines.length, 2); assert.equal(w.points, 5);
  assert.equal(w.slices[0].ops[0].params.pulse, null, 'Q-switch no manda ancho de pulso');
  assert.ok(w.slices[0].ops[0].polylines.flat().every((v) => Number.isInteger(v) && v >= 0 && v <= 65535));
  const fp = framePath({x: 10, y: 10, width: 20, height: 10}, prof); assert.equal(fp.length, 10);
  const cells = matrixCells({cols: 5, rows: 4, base: {speed: 1000, freq: 40, passes: 1}});
  assert.equal(cells.length, 20); assert.equal(cells[0].params.power, 20); assert.equal(cells[4].params.power, 80); assert.equal(cells[19].params.freq, 80);
  assert.equal(FIBER_MATERIALS.length >= 6, true);
  for (const m of FIBER_MATERIALS) assert.deepEqual(checkParams(m.grabado, mergeProfile({})), [], m.name);
}
/* Corrección de medidas con el cuadro de 50 mm. */
{
  const {correctScale, calibrationShapes} = await import('../renderer/fiber/core.js');
  assert.equal(correctScale(1, 49.5), 1.0101); assert.equal(correctScale(1.0101, 50), 1.0101); assert.equal(correctScale(1, 0), 1);
  const T1 = fieldTransform({fieldSize: 110, orientation: 'n'}), T2 = fieldTransform({fieldSize: 110, orientation: 'n', scaleX: 1.02});
  const d1 = T1(80, 55)[0] - GALVO_CENTER, d2 = T2(80, 55)[0] - GALVO_CENTER; near(d2 / d1, 1.02, 1e-3, 'la escala X agranda en X');
  assert.equal(T2(55, 80)[1], T1(55, 80)[1], 'y Y no cambia');
  const sh = calibrationShapes(110); assert.equal(sh.length, 3); near(sh[0][1][0] - sh[0][0][0], 50);
}
console.log('fibra: ok');
