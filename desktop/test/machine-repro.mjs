// Línea base de la Etapa 1: reproduce los tres fallos con la versión 1.28.1 de machine.js.
// Uso: node test/machine-repro.mjs  (imprime qué pasó; no falla, solo documenta).
import {createMachine} from '../renderer/machine.js';
import {fakeDom, fakeConnector, squareJob, until, sleep} from './fake-machine.mjs';

async function setup({origin = 'home', position = [0, 0], startPoint = null, confirmAnswer = true, buildJob = async () => squareJob()} = {}) {
  const $ = fakeDom({origin});
  const k = fakeConnector({position});
  const done = [];
  const m = createMachine({api: k.api, $, buildJob, describeJob: () => ({title: 'x', body: []}), confirm: async () => confirmAnswer, onChange: () => {}, toast: () => {}, onJobDone: (d) => done.push(d), homeOnConnect: () => false, startPoint});
  await m.probe();
  $('btnConnect').onclick();
  await until(() => m.machine?.connected);
  k.st.position = position; m.machine.position = position;
  k.log.length = 0;
  return {m, k, $, done};
}

// A. El celular pide iniciar y la PC rechaza el trabajo (piezas encimadas).
{
  const {m, k} = await setup({buildJob: async () => { throw Error('Hay piezas encimadas o fuera de la hoja.'); }});
  const r = await m.run('cut', {skipConfirm: true});
  console.log(`A · run() devolvió ${JSON.stringify(r)} · órdenes /run: ${k.runs()} → el celular no recibe un resultado real; runRemote ya había contestado ok:true.`);
}
// B. Posición actual, cabezal en X50 Y50, inicio guardado en X20 Y20, el operador cancela.
{
  const {m, k} = await setup({origin: 'current', position: [50, 50], startPoint: () => [20, 20], confirmAnswer: false});
  await m.run('cut');
  console.log(`B · movimientos: ${k.moves()} (${k.log.filter((e) => e.route === '/motion').map((e) => `${e.body.action} ${e.body.dx},${e.body.dy}`).join('; ')}) · /run: ${k.runs()} → se movió antes de confirmar.`);
}
// C. Durante el trabajo deja de llegar el estado.
{
  const {m, k, done} = await setup();
  await m.run('cut', {skipConfirm: true});
  k.offline = true;
  await sleep(1600);
  console.log(`C · busy=${m.busy} · registro de trabajo para el celular: ${JSON.stringify(m.job ?? null)} · historial: ${done.length} → el celular solo ve que desaparece el avance y lo anuncia como terminado.`);
}
process.exit(0);
