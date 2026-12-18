// Etapa 1 · confiabilidad de máquina y celular. Conector falso: sin USB, sin movimiento real, sin láser.
import assert from 'node:assert/strict';
import {createMachine} from '../renderer/machine.js';
import {announce, createJobTracker, jobHash} from '../renderer/remote/job-state.js';
import {fakeDom, fakeConnector, squareJob, until, sleep} from './fake-machine.mjs';

let design = 1;
async function setup({origin = 'home', position = [0, 0], startPoint = null, confirm = async () => true, buildJob = async () => squareJob(), steps = 2, connectorState = null} = {}) {
  const $ = fakeDom({origin});
  const k = fakeConnector({position, steps});
  const done = [], started = [];
  if (connectorState) Object.assign(k.st, connectorState);
  const m = createMachine({api: k.api, $, buildJob, describeJob: () => ({title: 'x', body: []}), confirm, onChange: () => {}, toast: () => {}, onJobDone: (d) => done.push(d), onJobStart: (d) => started.push(d), homeOnConnect: () => false, startPoint, designKey: () => String(design), pollMs: 40});
  await m.probe();
  if (!connectorState) { $('btnConnect').onclick(); await until(() => m.machine?.connected); k.st.position = position; m.machine.position = position; }
  k.log.length = 0;
  return {m, k, $, done, started};
}
const results = [];
async function test(name, fn) { await fn(); results.push(name); console.log('✓', name); }

await test('A · el celular pide iniciar y la PC rechaza por piezas encimadas: resultado real, cero órdenes', async () => {
  const {m, k} = await setup({buildJob: async () => { throw Error('Hay piezas encimadas o fuera de la hoja.'); }});
  const r = await m.run('cut', {skipConfirm: true, source: 'phone', requestId: 'r1'});
  assert.equal(r.ok, false); assert.match(r.error, /encimadas/);
  assert.equal(k.moves(), 0); assert.equal(k.runs(), 0); assert.equal(k.count('/prepare'), 0);
  assert.equal(m.job.phase, 'rejected');
});

await test('B · posición actual X50 Y50, inicio X20 Y20, el operador cancela: cero movimientos y cero cortes', async () => {
  const {m, k} = await setup({origin: 'current', position: [50, 50], startPoint: () => [20, 20], confirm: async () => false});
  const r = await m.run('cut');
  assert.equal(r.ok, false);
  assert.equal(k.moves(), 0, 'no debe moverse antes ni después de cancelar'); assert.equal(k.runs(), 0); assert.equal(k.count('/prepare'), 0);
});

await test('B2 · mismo caso pero confirma: primero confirma, luego va a X20 Y20, luego corta', async () => {
  let movesAtConfirm = -1;
  const ctx = await setup({origin: 'current', position: [50, 50], startPoint: () => [20, 20], confirm: async () => { movesAtConfirm = ctx.k.moves(); return true; }});
  const {m, k} = ctx;
  const r = await m.run('cut');
  assert.equal(r.ok, true, r.error);
  assert.equal(movesAtConfirm, 0, 'al confirmar todavía no hay movimientos');
  const order = k.log.map((e) => e.route).filter((x) => ['/motion', '/prepare', '/run'].includes(x));
  assert.deepEqual(order, ['/motion', '/prepare', '/run']);
  assert.deepEqual([k.log.find((e) => e.route === '/motion').body.dx, k.log.find((e) => e.route === '/motion').body.dy], [20, 20]);
});

await test('B3 · el diseño cambia mientras la confirmación está abierta: no se mueve ni se envía', async () => {
  const {m, k} = await setup({origin: 'current', position: [50, 50], startPoint: () => [20, 20], confirm: async () => { design++; return true; }});
  const r = await m.run('cut');
  assert.equal(r.ok, false); assert.match(r.error, /cambió/);
  assert.equal(k.moves(), 0); assert.equal(k.runs(), 0);
});

await test('B4 · punto de inicio fuera de la cama: se rechaza al validar, antes de mover', async () => {
  const {m, k} = await setup({origin: 'current', position: [50, 50], startPoint: () => [420, 20], confirm: async () => true});
  const r = await m.run('cut');
  assert.equal(r.ok, false); assert.match(r.error, /fuera de la cama/); assert.equal(k.moves(), 0); assert.equal(k.runs(), 0);
});

await test('C · deja de llegar el estado durante el trabajo: fase desconocida, hora del último estado, sin éxito ni historial', async () => {
  const {m, k, done} = await setup({steps: 50});
  const r = await m.run('cut', {skipConfirm: true});
  assert.equal(r.ok, true);
  await until(() => m.job.lastStatusAt);
  const last = m.job.lastStatusAt;
  k.offline = true;
  await until(() => m.job.phase === 'unknown');
  assert.equal(m.job.end, null, 'no hay fin confirmado');
  assert.equal(m.job.lastStatusAt, last, 'se conserva la hora del último estado real');
  assert.equal(announce(null, m.job), null, 'el celular no anuncia nada');
  assert.equal(done.length, 0);
  const again = await m.run('cut', {skipConfirm: true});
  assert.equal(again.ok, false, 'no se puede iniciar otro con el estado incierto'); assert.equal(k.runs(), 1, 'no se reenvía');
  // Vuelve la comunicación: el conector informa el resultado real y se registra una sola vez.
  k.offline = false; k.st.state = 'idle'; k.st.outcome = {operation: 'cut', result: 'completed'}; k.st.operation = null;
  await until(() => m.job.end, 6000);
  assert.equal(m.job.phase, 'finished'); await sleep(200); assert.equal(done.length, 1);
});

await test('Pérdida USB al ejecutar: estado incierto, sin reenvío; exige Recuperar', async () => {
  const {m, k, done, $} = await setup();
  k.failRun = true;
  const r = await m.run('cut', {skipConfirm: true});
  assert.equal(r.ok, false); assert.equal(r.phase, 'unknown'); assert.equal(k.runs(), 1);
  k.failRun = false;
  // El conector, al volver, dice que quedó libre sin resultado → se exige Recuperar.
  await until(() => m.uncertain && !m.busy || m.job.phase === 'unknown');
  const r2 = await m.run('cut', {skipConfirm: true});
  assert.equal(r2.ok, false); assert.equal(k.runs(), 1);
  await until(() => !m.busy, 4000);
  assert.ok(m.uncertain, 'sigue incierto hasta Recuperar'); assert.equal(done.length, 0);
  assert.equal($('btnRecover').hidden, false);
  $('btnRecover').onclick(); await sleep(50);
  assert.equal(m.uncertain, false); assert.equal(m.head(), null, 'la posición se olvida: hay que hacer Home');
});

await test('Orden duplicada (misma solicitud dos veces, doble toque o reintento): un solo /run', async () => {
  const {m, k} = await setup();
  const [a, b] = await Promise.all([m.run('cut', {skipConfirm: true, requestId: 'tap-1'}), m.run('cut', {skipConfirm: true, requestId: 'tap-1'})]);
  assert.equal(a, b); assert.equal(a.ok, true); assert.equal(k.runs(), 1);
  const c = await m.run('cut', {skipConfirm: true, requestId: 'tap-1'});
  assert.equal(c.jobId, a.jobId); assert.equal(k.runs(), 1);
});

await test('Dos celulares piden iniciar a la vez: uno corre, el otro recibe «ocupada»', async () => {
  const {m, k} = await setup({steps: 20});
  const [a, b] = await Promise.all([m.run('cut', {skipConfirm: true, requestId: 'p1'}), m.run('cut', {skipConfirm: true, requestId: 'p2'})]);
  assert.equal([a, b].filter((x) => x.ok).length, 1); assert.match((a.ok ? b : a).error, /ocupada/); assert.equal(k.runs(), 1);
});

await test('Celular: la confirmación va ligada al trabajo exacto; si cambia el diseño se invalida', async () => {
  const {m, k} = await setup();
  const rv = await m.review('cut');
  assert.equal(k.moves() + k.runs() + k.count('/prepare'), 0, 'revisar no manda nada');
  const bad = await m.run('cut', {expectKey: rv.key + 'x', source: 'phone', requestId: 'q1'});
  assert.equal(bad.ok, false); assert.equal(k.runs(), 0);
  const ok = await m.run('cut', {expectKey: rv.key, source: 'phone', requestId: 'q2'});
  assert.equal(ok.ok, true, ok.error); assert.equal(k.runs(), 1);
});

await test('Celular: si el cabezal se movió después de revisar, la llave ya no coincide', async () => {
  const {m, k} = await setup({origin: 'current', position: [50, 50], startPoint: () => [20, 20]});
  const rv = await m.review('cut');
  m.machine.position = [60, 50]; k.st.position = [60, 50];
  const r = await m.run('cut', {expectKey: rv.key, source: 'phone'});
  assert.equal(r.ok, false); assert.equal(k.moves(), 0); assert.equal(k.runs(), 0);
});

await test('Error al preparar: no hay corte ni movimiento y la fase es «No enviado»', async () => {
  const {m, k} = await setup();
  k.failPrepare = true;
  const r = await m.run('cut', {skipConfirm: true});
  assert.equal(r.ok, false); assert.equal(k.runs(), 0); assert.equal(m.job.phase, 'rejected'); assert.equal(m.busy, false);
});

await test('Cancelar durante el envío: un solo registro «cancelado» y la sesión sigue conectada', async () => {
  const {m, k, done, $} = await setup({steps: 30});
  await m.run('cut', {skipConfirm: true});
  await until(() => m.job.phase === 'sending');
  $('btnCancel').onclick(); await until(() => m.job.end);
  assert.equal(m.job.phase, 'cancelled'); await sleep(150);
  assert.equal(done.length, 1); assert.equal(done[0].result, 'cancelled'); assert.ok(m.machine?.connected);
});

await test('Pausa y reanudación: fases reales del conector', async () => {
  const {m, $} = await setup({steps: 40});
  await m.run('cut', {skipConfirm: true});
  await until(() => m.job.phase === 'sending');
  $('btnPause').onclick(); await until(() => m.job.phase === 'paused');
  $('btnResume').onclick(); await until(() => ['sending', 'running'].includes(m.job.phase));
});

await test('Cola de hojas: cada hoja se registra una vez con su resultado real', async () => {
  const {m, done} = await setup({steps: 1});
  for (let i = 0; i < 3; i++) { const r = await m.run('cut', {skipConfirm: true, meta: {name: 'Hoja ' + (i + 1)}}); assert.equal(r.ok, true, r.error); await until(() => m.job.end && !m.busy); }
  await sleep(150);
  assert.deepEqual(done.map((d) => d.meta.name), ['Hoja 1', 'Hoja 2', 'Hoja 3']);
});

await test('La app se reinicia con un trabajo en curso: lo sigue, no lo reenvía y lo registra una vez', async () => {
  const {m, k, done} = await setup({connectorState: {state: 'sending', operation: 'cut', connected: true, sessionId: 'S9', percent: 10}, steps: 2});
  await until(() => m.job?.end, 6000); await sleep(150);
  assert.equal(k.runs(), 0); assert.equal(k.count('/prepare'), 0); assert.equal(k.moves(), 0);
  assert.equal(done.length, 1); assert.equal(m.job.source, 'recuperado');
});

await test('Celular: anuncia el fin solo si lo confirmó el conector, una sola vez (también al volver del segundo plano)', async () => {
  let t = 1000; const tr = createJobTracker({now: () => t});
  tr.begin({mode: 'cut'}); tr.set('running');
  assert.equal(announce(null, tr.snapshot(), t), null);
  tr.lost('wifi'); assert.equal(announce(null, tr.snapshot(), t), null);
  tr.end('completed'); const j = tr.snapshot();
  assert.equal(announce(null, j, t).text, 'Trabajo terminado ✓');
  assert.equal(announce(j.id, j, t), null, 'mismo trabajo: no se repite');
  assert.equal(tr.end('completed'), false, 'el fin solo cuenta una vez');
  assert.equal(announce(null, j, t + 11 * 60 * 1000), null, 'un fin viejo no se anuncia');
});

await test('Huella del trabajo: cambia con cualquier dato que viaja al conector', async () => {
  const a = squareJob(), b = squareJob(); b.operations[0].speed = 11;
  assert.equal(jobHash(a), jobHash(squareJob())); assert.notEqual(jobHash(a), jobHash(b));
});

console.log(`\nEtapa 1: ${results.length} pruebas de máquina simulada OK`);
process.exit(0);
