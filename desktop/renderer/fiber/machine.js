/**
 * LZ Nest · Fibra — panel de la máquina (misma forma que machine.js de la K40, para que el editor no cambie).
 * Reglas: nada se envía sin un clic; Iniciar pide confirmación; la luz roja solo con clic y se apaga sola;
 * abrir la ventana o cambiar de pestaña solo consulta /health y /status; nunca se reanuda solo un trabajo.
 */
import {framePath, mergeProfile, galvoPerMm, rotarySteps, hatch, wireJob, estimateOp, checkParams, calibrationShapes} from './core.js';

const BUSY = new Set(['running', 'lighting', 'paused', 'cancelling']);
const fmtTime = (s) => (s < 60 ? `${Math.max(1, Math.round(s))} s` : s < 3600 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);

export function createFiberMachine({api, $, profile, buildJob, frameBox, confirm, toast, onChange, onJobDone}) {
  let health = null, status = null, requesting = false, timer = null, startedAt = 0, lastJob = null, lastDone = null;
  const setMsg = (t, err = false) => { const m = $('machineMsg'); if (!m) return; m.textContent = t || ''; m.classList.toggle('err', !!err); };
  async function call(route, body) {
    const r = await api.request(route, body);
    if (!r.ok) { const e = new Error(r.data?.error || 'El conector de la fibra rechazó la solicitud.'); e.offline = r.offline; throw e; }
    return r.data;
  }
  const connected = () => !!status?.connected;
  const busyState = () => BUSY.has(status?.state);
  const simMode = () => $('fibSim')?.checked !== false;

  function wireProfile() {
    const p = mergeProfile(profile());
    return {fieldSize: p.fieldSize, galvoPerMm: galvoPerMm(p), source: p.source, minFreq: p.minFreq, maxFreq: p.maxFreq, maxSpeed: p.maxSpeed,
      travelSpeed: p.travelSpeed, redLightSpeed: p.redLightSpeed, lightPin: p.lightPin, fpk: p.fpk, delays: p.delays, corB64: p.cor?.b64 || null};
  }

  function consume(s) {
    const was = status?.state, prevLast = status?.last;
    status = s;
    if (s.last && s.last !== prevLast && JSON.stringify(s.last) !== JSON.stringify(lastDone) && was && BUSY.has(was) && !BUSY.has(s.state)) {
      lastDone = s.last;
      const ok = s.last.result === 'done', sim = s.last.simulation ? ' (SIMULACIÓN)' : '';
      setMsg(ok ? `Terminado${sim}: «${s.last.name}» en ${fmtTime(s.last.seconds)}.` : s.last.result === 'cancelled' ? `Cancelado${sim}. No se reanuda solo.` : `Error${sim}: ${s.error || ''}`, !ok && s.last.result !== 'cancelled');
      toast(ok ? `Fibra: «${s.last.name}» terminado en ${fmtTime(s.last.seconds)}${sim}.` : s.last.result === 'cancelled' ? `Fibra: trabajo cancelado${sim}.` : `Fibra: error. ${s.error || ''}`, ok ? 'ok' : 'warn', 8000);
      onJobDone?.({...s.last, job: lastJob});
    }
    paint();
  }
  function poll() {
    clearTimeout(timer);
    if (!health) return;
    timer = setTimeout(async () => {
      try { consume(await call('/status')); } catch (e) { if (e.offline) { health = null; status = null; paint(); return; } }
      poll();
    }, busyState() ? 400 : connected() ? 2500 : 0);
    if (!busyState() && !connected()) clearTimeout(timer);
  }

  /** Solo lectura: no abre el USB ni enciende nada. */
  async function probe() {
    try { const h = await api.request('/health'); health = h.ok ? h.data : null; if (health) consume(await call('/status')); } catch { health = null; }
    paint(); poll();
  }

  async function connect() {
    if (requesting) return; requesting = true; paint();
    try {
      setMsg('Abriendo el conector de la fibra…');
      const r = await api.ensure();
      if (!r?.ok) { setMsg(r?.error || 'No se pudo abrir el conector de la fibra.', true); if (r?.code === 'NOPYTHON') $('btnGetConnector').hidden = false; return; }
      health = r.health;
      const sim = simMode();
      setMsg(sim ? 'Conectando en SIMULACIÓN (no usa la máquina)…' : 'Conectando con la tarjeta por USB…');
      consume(await call('/connect', {simulation: sim, profile: wireProfile()}));
      setMsg(sim ? 'Conectada en SIMULACIÓN: puedes probar todo sin la máquina. Nada se marca de verdad.' : 'Fibra conectada por USB. Nada se mueve ni dispara hasta que pulses Luz roja o Iniciar.');
      poll();
    } catch (e) { setMsg(e.message, true); }
    finally { requesting = false; paint(); }
  }
  async function disconnect() {
    try { consume(await call('/disconnect', {})); setMsg('USB liberado. Puedes abrir EZCAD2 si regresas su driver.'); } catch (e) { setMsg(e.message, true); }
  }

  /** Luz roja: recorre el contorno del trabajo hasta que la apagues (o 60 s). */
  async function light() {
    if (status?.state === 'lighting') { try { consume(await call('/light-stop', {})); } catch (e) { setMsg(e.message, true); } return; }
    if (!connected() || busyState()) return;
    try {
      const box = frameBox();
      if (!box) { toast('La hoja está vacía.', 'warn'); return; }
      consume(await call('/light', {confirmed: true, polylines: [framePath(box, profile())], seconds: 60}));
      setMsg('Luz roja encendida sobre el contorno del trabajo. Ajusta la pieza y pulsa «Apagar luz» (se apaga sola en 60 s).');
      poll();
    } catch (e) { setMsg(e.message, true); }
  }

  async function run(mode, opts = {}) {
    if (mode === 'frame') return light();
    if (!connected()) { toast('Conecta la fibra primero (o en simulación).', 'warn'); return {ok: false}; }
    if (busyState()) { toast('La fibra está ocupada.', 'warn'); return {ok: false}; }
    requesting = true; paint();
    try {
      setMsg('Preparando el trabajo…');
      const built = opts.prebuilt || await buildJob(opts);
      if (built.errors?.length) { setMsg(built.errors.join(' '), true); toast(built.errors[0], 'warn', 8000); return {ok: false}; }
      const {wire, summary} = built, sim = status.simulation;
      const body = [];
      const p = (t, cls = '') => { const e = document.createElement('p'); e.textContent = t; if (cls) e.className = cls; body.push(e); };
      if (sim) p('SIMULACIÓN: no usa la máquina. Sirve para revisar el trabajo y los tiempos.', 'warn');
      if (summary.legend) p(summary.legend, 'note');
      if (summary.ops.length <= 6) for (const o of summary.ops) p(`${o.name}: potencia ${o.power} % · ${o.speed} mm/s · ${o.freq} kHz · ${o.passes} pasada${o.passes === 1 ? '' : 's'} · ${o.lines} trazos`);
      p(`Tiempo estimado: ${fmtTime(summary.seconds)} · ${summary.points.toLocaleString('es-MX')} puntos${summary.rotary ? ` · ${summary.slices} franjas de ${summary.split.toFixed(2)} mm (rotativo)` : ''}.`);
      if (!sim) p('Antes de iniciar: lentes de protección para 1064 nm puestos, mampara en su lugar y la pieza enfocada. El paro siempre está en Cancelar, Esc dos veces o el botón de la máquina.', 'note');
      const yes = await confirm({title: sim ? 'Simular el trabajo' : 'Marcar con la fibra', body, yes: sim ? 'Simular' : 'Iniciar', no: 'No enviar'});
      if (!yes) { setMsg('No se envió nada.'); return {ok: false}; }
      const prep = await call('/prepare', {job: wire});
      lastJob = {name: wire.name, seconds: summary.seconds, simulation: sim};
      startedAt = Date.now();
      consume(await call('/run', {id: prep.id, confirmed: true}));
      setMsg(sim ? 'Simulando…' : 'Marcando…');
      poll();
      return {ok: true};
    } catch (e) { setMsg(e.message, true); return {ok: false, error: e.message}; }
    finally { requesting = false; paint(); }
  }
  /** Luz roja sobre trazos dados en unidades del galvo (prueba de orientación). */
  async function lightPolylines(polylines) {
    if (status?.state === 'lighting') { try { consume(await call('/light-stop', {})); } catch {} return; }
    if (!connected() || busyState()) { toast('Conecta la fibra (o en simulación) para usar la luz roja.', 'warn'); return; }
    try { consume(await call('/light', {confirmed: true, polylines, seconds: 30})); setMsg('Luz roja: prueba de orientación (30 s). Pulsa «Apagar luz» para terminar.'); poll(); }
    catch (e) { setMsg(e.message, true); }
  }
  /** Prueba de matriz: cada cuadro es una operación con sus parámetros. */
  async function runMatrix(cells, {interval, kind, cols, rows}) {
    const prof = mergeProfile(profile());
    const ops = cells.map((c) => ({id: `mx-${c.row}-${c.col}`, name: `F${c.row + 1}C${c.col + 1}`, ...c.params, hatched: hatch([{rings: [c.ring], rule: 'nonzero'}], {interval, angle: 0, cross: false}), lines: [[...c.ring, c.ring[0]]]}));
    const errs = ops.flatMap((o) => checkParams(o, prof).map((e) => `${o.name}: ${e}`));
    if (errs.length) { toast(errs[0], 'warn', 8000); return {ok: false}; }
    const wire = wireJob({name: 'Prueba de matriz', profile: prof, slices: [{rotate: 0, ops}]});
    const seconds = ops.reduce((t, o) => t + estimateOp([...o.hatched, ...o.lines], o, prof.delays, prof.travelSpeed, 1), 0);
    const colsTxt = cells.filter((c) => c.row === 0).map((c) => c.params.power + '%').join(' · ');
    const rowsTxt = cells.filter((c) => c.col === 0).map((c) => c.params[kind] + (kind === 'freq' ? ' kHz' : ' mm/s')).join(' · ');
    const legend = `Columnas (izquierda → derecha), potencia: ${colsTxt}. Filas (arriba → abajo), ${kind === 'freq' ? 'frecuencia' : 'velocidad'}: ${rowsTxt}. Anota la combinación que mejor quede.`;
    return run('cut', {prebuilt: {wire, errors: [], summary: {ops: ops.map((o) => ({name: o.name, power: o.power, speed: o.speed, freq: o.freq, passes: 1, lines: o.hatched.length + 1})), seconds, points: wire.points, slices: 1, rotary: false, legend}}});
  }
  /** Cuadro de prueba de 50 mm con los parámetros del Marcado: para medirlo y corregir la escala. */
  async function runCalibration(params) {
    const prof = mergeProfile(profile());
    const op = {id: 'cal', name: 'Cuadro de prueba 50 mm', ...params, hatched: [], lines: calibrationShapes(prof.fieldSize)};
    const errs = checkParams(op, prof); if (errs.length) { toast(errs[0], 'warn'); return {ok: false}; }
    const wire = wireJob({name: 'Cuadro de prueba 50 mm', profile: prof, slices: [{rotate: 0, ops: [op]}]});
    return run('cut', {prebuilt: {wire, errors: [], summary: {ops: [{name: op.name, power: op.power, speed: op.speed, freq: op.freq, passes: op.passes, lines: 3}], seconds: estimateOp(op.lines, op, prof.delays, prof.travelSpeed, op.passes), points: wire.points, slices: 1, rotary: false,
      legend: 'Mide el cuadro con un calibrador (de orilla a orilla, al centro de la línea) y escribe las medidas en «Medidas exactas».'}}});
  }
  async function control(action) {
    try {
      if (action === 'cancel' && status?.state === 'lighting') { consume(await call('/light-stop', {})); return; }
      consume(await call('/' + action, {})); poll();
    } catch (e) { setMsg(e.message, true); }
  }
  async function rotaryTest() {
    if (!connected() || busyState()) return;
    const r = mergeProfile(profile()).rotary;
    const ok = await confirm({title: 'Probar el rotativo', body: [Object.assign(document.createElement('p'), {textContent: `El rotativo dará una vuelta completa (${r.stepsPerRotation} pasos), esperará 1 s y regresará. Con rodillos debe dar la vuelta el rodillo motriz, no el termo. No enciende el láser.`})], yes: 'Girar', no: 'Cancelar'});
    if (!ok) return;
    try {
      const rot = {minSpeed: r.minSpeed, maxSpeed: r.maxSpeed, accel: r.accel};
      consume(await call('/rotary', {confirmed: true, steps: r.reverse ? -r.stepsPerRotation : r.stepsPerRotation, rotary: rot}));
      await new Promise((res) => setTimeout(res, 1000));
      consume(await call('/rotary', {confirmed: true, steps: r.reverse ? r.stepsPerRotation : -r.stepsPerRotation, rotary: rot}));
      setMsg('Rotativo probado: ¿dio exactamente una vuelta? Si no, corrige los pasos por rotación.');
    } catch (e) { setMsg(e.message, true); }
  }

  function paint() {
    const conn = connected(), busy = requesting || busyState(), st = status?.state, sim = !!status?.simulation;
    const pill = $('machinePill'), card = document.querySelector('.conn-state');
    const state = !health ? 'off' : busyState() ? 'busy' : conn ? (sim ? 'sim' : 'ok') : 'idle';
    for (const el of [card, pill]) { if (!el) continue; el.classList.toggle('ok', state === 'ok'); el.classList.toggle('sim', state === 'sim'); el.classList.toggle('busy', state === 'busy'); el.classList.toggle('err', false); }
    $('connTitle').textContent = !health ? 'Fibra sin conectar' : conn ? (sim ? 'Fibra · SIMULACIÓN' : 'Fibra conectada por USB') : 'Conector de fibra listo';
    $('connDetail').textContent = !health ? 'Pulsa Conectar: LZ Nest abre su conector de fibra (no mueve nada).' : `Conector ${health.bridgeVersion} · campo ${mergeProfile(profile()).fieldSize} mm${status?.state ? ' · ' + ({idle: 'libre', running: 'marcando', lighting: 'luz roja', paused: 'en pausa', error: 'error'}[st] || st) : ''}`;
    pill?.querySelector('span') && (pill.querySelector('span').textContent = state === 'off' ? 'Fibra · sin conectar' : state === 'busy' ? (st === 'lighting' ? 'Fibra · luz roja' : 'Fibra · trabajando') : conn ? (sim ? 'Fibra · simulación' : 'Fibra · conectada') : 'Fibra · lista');
    $('btnConnect').hidden = conn; $('btnConnect').disabled = busy;
    $('btnDisconnect').hidden = !conn; $('btnDisconnect').disabled = busy;
    $('btnStartConnector').hidden = true;
    if ($('fibSim')) $('fibSim').disabled = conn;
    const lightOn = st === 'lighting';
    $('btnFrame').disabled = !(conn && (st === 'idle' || lightOn)) || requesting;
    { const b = $('btnFrame'), t = [...b.childNodes].reverse().find((n) => n.nodeType === 3), label = lightOn ? 'Apagar luz' : 'Luz roja'; if (t && t.textContent.trim() !== label) t.textContent = label; b.title = 'Recorre el contorno del trabajo con la luz roja (no enciende el láser)'; }
    $('btnRun').disabled = !(conn && st === 'idle') || requesting;
    $('btnPause').disabled = st !== 'running'; $('btnResume').disabled = st !== 'paused';
    $('btnContinue').hidden = true; $('btnCancel').disabled = !(st === 'running' || st === 'paused' || st === 'lighting');
    $('btnRecover').hidden = st !== 'error';
    const pr = $('jobProgress'); if (pr) { pr.hidden = !(st === 'running' || st === 'paused'); pr.value = status?.progress?.percent || 0; }
    if ($('fibRotTest')) $('fibRotTest').disabled = !(conn && st === 'idle');
    onChange?.();
  }

  $('btnConnect').onclick = connect;
  $('btnDisconnect').onclick = disconnect;
  $('btnFrame').onclick = () => run('frame');
  $('btnRun').onclick = () => run('cut');
  $('btnPause').onclick = () => control('pause');
  $('btnResume').onclick = () => control('resume');
  $('btnCancel').onclick = () => control('cancel');
  $('btnRecover').onclick = () => control('recover');
  $('btnGetConnector').onclick = () => api.getPython?.();
  if ($('fibRotTest')) $('fibRotTest').onclick = rotaryTest;

  return {
    probe, paint, run, cancel: () => control('cancel'), pulse: () => {}, rotaryTest, lightPolylines, runMatrix, runCalibration,
    get busy() { return requesting || busyState(); },
    get idle() { return connected() && !requesting && status?.state === 'idle'; },
    get uncertain() { return false; },
    get job() { const st = status?.state; return st === 'running' || st === 'paused' ? {phase: st === 'paused' ? 'paused' : 'running', mode: 'cut', estimated: status.progress?.percent ?? null, lastStatusAt: Date.now()} : null; },
    review: async () => ({ok: false, error: 'No disponible en la fibra.'}),
    get sessionId() { return null; },
    goto: () => {}, visit: () => {}, unlock: () => {},
    get machine() { return status ? {connected: !!status.connected, simulation: !!status.simulation, bed: {width: mergeProfile(profile()).fieldSize, height: mergeProfile(profile()).fieldSize}} : null; },
    head: () => null, get manual() { return false; },
    // El dibujo en vivo del avance usa la línea de tiempo de la K40; en la fibra el avance va en la barra de progreso.
    get live() { return null; },
    get status() { return status; },
    stepsPerMm: () => rotarySteps(mergeProfile(profile()).rotary),
  };
}
