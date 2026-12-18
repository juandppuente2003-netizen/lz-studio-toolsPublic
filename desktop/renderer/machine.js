/**
 * Panel de la máquina: habla con el conector K40 ya instalado (a través del proceso principal).
 * Reglas: ninguna orden se envía sin un clic en este panel; el corte pide confirmación;
 * abrir la app o cambiar de pestaña solo consulta el estado (/health, /status).
 */
import {createJobTracker, jobHash} from './remote/job-state.js';

const PENDING = ['pulsing', 'sending', 'sent', 'pausing', 'paused', 'resuming', 'cancelling', 'recovering', 'error', 'awaiting', 'continuing'];
const REQUIRED = ['persistent-pairing', 'disconnect', 'priority-stop', 'jog', 'current-origin', 'automatic-completion', 'pause-resume', 'automatic-cancel-recovery', 'cancel-keeps-usb', 'operations-v2', 'raster-1bit', 'operation-pauses', 'unlock-rail', 'engrave-500'];

export function createMachine({api, $, buildJob, describeJob, confirm, onChange, toast, rotary = () => false, registro = null, onJobDone = null, onJobStart = null, homeOnConnect = () => true, timeFactor = () => 1, startPoint = null, manualRef = null, designKey = null, pollMs = 700}) {
  const SLOW = Math.max(pollMs * 3, 2000);
  const UNCERTAIN = 'La posición o el resultado del último trabajo quedó incierto. Revisa la máquina y pulsa Recuperar antes de iniciar otro trabajo.';
  // runLock: hay un Iniciar/Marco en curso (de la revisión al envío). sent: el conector ya recibió la orden de ejecutar.
  // uncertain: el último trabajo terminó sin que el conector confirmara el resultado; exige Recuperar.
  let runLock = false, sent = false, uncertain = false;
  const tracker = createJobTracker();
  let machine = null, health = null, info = null, active = false, requesting = false, controlBusy = false, lastState = null, timer = null, epoch = 0, polling = false;
  let clock = {start: 0, spent: 0, total: 0}, jobMeta = null, liveJob = null;

  const setMsg = (text, err = false) => { const m = $('machineMsg'); m.textContent = text || ''; m.classList.toggle('err', !!err); };
  async function call(route, body) {
    const r = await api.request(route, body);
    if (!r.ok) {
      const e = new Error(r.status === 401 ? 'El código del conector no coincide. Reinstala o reinicia el conector.' : r.data?.error || 'El conector rechazó la solicitud.');
      e.offline = r.offline; throw e;
    }
    return r.data;
  }
  const hasPosition = () => Array.isArray(machine?.position);
  const manualOrigin = () => !hasPosition() && !!machine?.manualOrigin && !!machine?.features?.includes('manual-origin');

  /** Solo lectura: no abre el USB ni mueve nada. */
  async function probe() {
    info = await api.info();
    const r = await api.request('/health');
    health = r.ok ? r.data : null;
    if (r.ok) {
      // /status también es solo lectura: da la versión, las funciones y la cama del conector.
      // Solo se retoma un trabajo en curso. Una conexión inactiva que quedó de antes (la app se cerró o se
      // apagó la máquina) no se da por buena: Conectar abre el USB desde cero, como K40 Whisperer.
      try { const s = await call('/status'); health = {...health, ...s}; if (!machine && PENDING.includes(s.state) && s.state !== 'error') adopt(s); } catch {}
    }
    paint();
    return health;
  }
  function adopt(s) {
    machine = {...(machine || {}), ...s};
    if (PENDING.includes(s.state)) {
      active = true; lastState = s.state; sent = true;
      // La app se reinició con un trabajo en curso: se sigue su estado; nunca se reenvía.
      if (!tracker.current || ['finished', 'cancelled', 'rejected'].includes(tracker.current.phase)) { tracker.begin({mode: s.operation === 'frame' ? 'frame' : 'cut', source: 'recuperado'}); }
      tracker.status(s); startPolling();
    }
  }

  let noPython = false;
  api.onPrep?.((t) => { if (t) setMsg(t); });
  function features() { return machine?.features || health?.features || []; }
  function versionProblem() {
    const f = features();
    const missing = REQUIRED.filter((x) => !f.includes(x));
    return missing.length ? `Actualiza el conector a 0.7.5 (responde ${health?.bridgeVersion || machine?.bridgeVersion || 'una versión anterior'}).` : '';
  }

  // Un clic, como K40 Whisperer: si el conector no está abierto (o es viejo), la app abre el suyo y conecta.
  // Una operación que quedó en error se restablece sola (no se reenvía nada) y se conecta.
  async function connect() {
    if (requesting || active || machine?.connected) return;
    requesting = true; paint(); setMsg('Conectando…');
    try {
      if (api.ensure && (!health || versionProblem() || (info?.embedded && health.bridgeVersion !== info.embedded))) {
        const r = await api.ensure();
        if (!r.ok) { if (r.code === 'NOPYTHON') noPython = true; throw Error(r.error); }
        noPython = false;
        await probe();
        if (!health) throw Error('El conector no respondió.');
      }
      let s = await call('/status');
      if (s.state === 'error') {
        setMsg('Restableciendo la sesión anterior (no se reenvía nada)…');
        await call('/recover', {});
        for (let i = 0; i < 60 && !['idle', 'prepared'].includes(s.state); i++) { await new Promise((r) => setTimeout(r, 250)); s = await call('/status'); }
      }
      if (!REQUIRED.every((x) => s.features?.includes(x))) throw Error(`Actualiza el conector a 0.7.5. Está respondiendo ${s.bridgeVersion || 'una versión anterior'}.`);
      if (PENDING.includes(s.state)) { adopt(s); setMsg(s.message + ' Se recuperó la operación pendiente; no se reenvió.'); return; }
      // Sesión nueva siempre: si quedó un USB abierto de antes (p. ej. la máquina se apagó y prendió), se libera
      // y se vuelve a abrir. Así no queda una conexión «muerta» que falla en la primera orden.
      if (s.connected) { setMsg('Abriendo el USB desde cero…'); await call('/disconnect', {}).catch(() => {}); }
      let tries = 0;
      for (;;) {
        try { machine = await call('/connect', {}); break; }
        catch (e) { if (++tries >= 3) throw e; setMsg('La K40 aún no responde por USB (¿recién prendida?). Reintentando…'); await new Promise((r) => setTimeout(r, 1500)); }
      }
      lastState = 'idle';
      const who = machine.simulation ? 'Conectado en SIMULACIÓN (no se abre el USB).' : 'K40 conectada.';
      if (homeOnConnect() && !rotary()) { setMsg(who + ' Haciendo Home…'); autoHome = true; }
      else if (machine.simulation) setMsg(who);
      else setMsg(rotary() ? 'K40 conectada. Con rotativo no se hace Home automático: usa Desbloquear riel o Home con el puente arriba.' : 'K40 conectada. Haz Home una vez para habilitar las flechas.');
    } catch (e) { machine = null; setMsg(e.message, true); }
    finally {
      requesting = false; paint();
      if (autoHome) { autoHome = false; await motion('home'); }
    }
  }
  let autoHome = false;
  /** Reconectar tras un error: restablece la sesión (no reenvía nada), libera el USB y conecta de nuevo. */
  async function reconnect() {
    if (controlBusy) return;
    controlBusy = true; ++epoch; stopPolling(); paint();
    try {
      setMsg('Restableciendo la sesión (no se reenvía nada)…');
      let s = await call('/status');
      if (s.state === 'error') { await call('/recover', {}); for (let i = 0; i < 60 && !['idle', 'prepared'].includes(s.state); i++) { await new Promise((r) => setTimeout(r, 250)); s = await call('/status'); } }
      if (!['idle', 'prepared'].includes(s.state)) { consume(s); if (active) startPolling(); return; }
      active = false; lastState = 'idle'; machine = null; $('jobProgress').hidden = true;
    } catch (e) { setMsg(e.message + ' Usa el paro físico si la máquina sigue trabajando.', true); return; }
    finally { controlBusy = false; paint(); }
    await connect();
  }
  async function disconnect() {
    if (active || requesting) return;
    requesting = true; paint();
    try { await call('/disconnect', {}); stopPolling(); machine = null; setMsg('USB liberado. Puedes abrir otro programa de la K40.'); }
    catch (e) { setMsg(e.message, true); }
    finally { requesting = false; paint(); }
  }
  async function startConnector() {
    requesting = true; paint(); setMsg('Iniciando el conector instalado…');
    try { const r = await api.start(); if (!r.ok) throw Error(r.error); setMsg('Conector iniciado. Pulsa Conectar.'); await probe(); }
    catch (e) { setMsg(e.message, true); }
    finally { requesting = false; paint(); }
  }

  // Como K40 Whisperer: con «Posición actual» y un punto de referencia (p. ej. el centro), al terminar el
  // marco o el trabajo el cabezal regresa a ese punto, para que el siguiente marco salga en el mismo lugar.
  let returnTo = null;
  function consume(s) {
    if (clock.start && ['paused', 'idle', 'error', 'awaiting'].includes(s.state)) { clock.spent += (Date.now() - clock.start) / 1000; clock.start = 0; }
    if (s.state === 'sending' && ['resuming', 'continuing', 'awaiting'].includes(lastState) && clock.total) clock.start = Date.now();
    if (s.state === 'awaiting' && lastState !== 'awaiting') beep();
    if (machine) machine = {...machine, ...s};
    lastState = s.state;
    if (PENDING.includes(s.state)) active = true;
    const tracked = sent && tracker.current && !['finished', 'cancelled', 'rejected'].includes(tracker.current.phase);
    if (tracked && s.state !== 'idle') tracker.status(s, {estimated: clock.total && tracker.current.mode === 'cut' ? timeLeft().pct : null});
    const prog = $('jobProgress');
    if (s.state === 'idle' && active) {
      active = false; liveJob = null; stopPolling(); prog.hidden = true;
      if (!s.connected) machine = null;
      setMsg(s.message || 'Listo.');
      const mode = tracker.current?.mode;
      if (tracked && s.outcome?.operation && s.outcome.operation === mode) {
        if (clock.start) { clock.spent += (Date.now() - clock.start) / 1000; clock.start = 0; }
        tracker.status(s);
        // El resultado real se registra una sola vez (tracker.end devuelve false si ya terminó).
        if (tracker.end(s.outcome.result) && mode === 'cut') { try { onJobDone?.({result: s.outcome.result, seconds: clock.spent, estimated: clock.total, simulation: !!machine?.simulation, meta: jobMeta}); } catch {} }
        jobMeta = null; sent = false;
      } else if (tracked) {
        // El conector quedó libre pero no dijo cómo terminó: no se anuncia éxito; se exige Recuperar.
        tracker.lost('El conector quedó libre sin informar el resultado del trabajo.'); uncertain = true; sent = false;
        setMsg(UNCERTAIN, true);
      }
      const back = returnTo; returnTo = null;
      if (back && ['frame', 'cut'].includes(s.outcome?.operation) && s.outcome?.result !== 'cancelled' && s.connected && machine?.position && Math.hypot(machine.position[0] - back[0], machine.position[1] - back[1]) > 0.05) setTimeout(() => motion('goto', back[0], back[1]), 50);
      if (s.outcome?.operation === 'cut' && tracker.current?.end) toast(s.outcome.result === 'cancelled' ? 'Trabajo cancelado.' : s.outcome.result === 'simulated' ? 'Simulación terminada.' : 'Trabajo terminado.', s.outcome.result === 'cancelled' ? 'warn' : 'ok');
    } else if (s.state === 'sending') {
      const t = clock.total && s.operation === 'cut' ? timeLeft() : null;
      prog.hidden = false; prog.value = t ? t.pct : s.percent || 0;
      setMsg(['home', 'jog', 'goto', 'visit'].includes(s.operation) ? 'Moviendo cabezal…' : t ? `Cortando · ${t.text} · datos en la placa: ${s.percent || 0}%` : `Ejecutando · datos enviados a la placa: ${s.percent || 0}% (no es el avance físico).`);
    } else if (s.state === 'sent' && s.canContinue) { prog.hidden = true; setMsg(s.message); }
    else if (s.state === 'sent') { const t = clock.total ? timeLeft() : null; prog.hidden = !t; if (t) prog.value = t.pct; setMsg(`Todos los datos llegaron a la placa. La máquina sigue trabajando hasta que indique fin.${t ? ' ' + t.text + '.' : ''}`); }
    else if (PENDING.includes(s.state)) { if (s.state === 'error') stopPolling(); setMsg(s.message, s.state === 'error'); }
    paint();
  }
  /** Avance físico estimado por tiempo: el estimado se corrige con lo que de verdad tardaron los trabajos anteriores. */
  function timeLeft() {
    const spent = clock.spent + (clock.start ? (Date.now() - clock.start) / 1000 : 0);
    const total = clock.total * Math.min(3, Math.max(0.8, Number(timeFactor()) || 1));
    const left = total - spent, mm = (x) => { x = Math.max(0, Math.round(x)); return x < 60 ? `${x} s` : `${Math.floor(x / 60)} min ${String(x % 60).padStart(2, '0')} s`; };
    return {pct: Math.min(99, Math.round(100 * spent / Math.max(1, total))), text: left > 5 ? `llevas ${mm(spent)} · faltan ≈ ${mm(left)}` : `llevas ${mm(spent)} · terminando…`};
  }
  function stopPolling() { clearInterval(timer); timer = null; }
  function startPolling(ms = pollMs) { stopPolling(); timer = setInterval(poll, ms); }
  async function poll() {
    if (polling) return; polling = true; const g = epoch;
    try { const s = await call('/status'); if (g === epoch) { if (lastState === 'unknown' && timer) startPolling(); consume(s); } }
    catch (e) {
      if (g !== epoch) return;
      // Sin comunicación: se sigue preguntando (solo lectura) más despacio. Nunca se reenvía ni se da por terminado.
      if (lastState !== 'unknown') startPolling(SLOW);
      lastState = 'unknown'; if (machine) machine.position = null; active = true; if (sent) tracker.lost(e.message);
      const at = tracker.current?.lastStatusAt ? new Date(tracker.current.lastStatusAt).toLocaleTimeString('es-MX') : null;
      setMsg(`${e.message} Último estado ${at ? 'a las ' + at : 'desconocido'}. No reenvíes. Revisa la máquina y usa su paro físico si sigue trabajando.`, true); paint();
    }
    finally { polling = false; }
  }

  async function motion(action, dx = 0, dy = 0, internal = false) {
    if (!machine?.connected || requesting || active || (runLock && !internal)) return;
    requesting = true; active = true; lastState = null; const g = ++epoch; paint();
    setMsg(action === 'home' ? 'Solicitando Home…' : action === 'unlock' ? 'Desbloqueando riel…' : 'Moviendo…');
    try { const r = await call('/motion', {action, dx, dy, confirmed: true}); if (g !== epoch) return; consume(r); if (active) startPolling(); }
    catch (e) { if (g !== epoch) return; await poll(); if (!active) setMsg(e.message, true); else { lastState = 'unknown'; setMsg(e.message + ' Verifica la máquina antes de continuar.', true); } }
    finally { requesting = false; paint(); }
  }

  function origin() { return $('origin').value; }
  /** Esquina superior izquierda del trabajo (mm de la cama), igual que la calcula el conector. */
  function jobBounds(job) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const op of job.operations || []) {
      if (op.type === 'vector') for (const p of op.paths || []) for (const [x, y] of p.points || []) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      else if (op.raster) { const r = op.raster, sz = r.sizeMm || [0, 0]; x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + sz[0]); y1 = Math.max(y1, r.y + sz[1]); }
    }
    return Number.isFinite(x0) && Number.isFinite(y0) ? [x0, y0, x1, y1] : null;
  }
  function profile() { return {board: $('board').value, maxPower: Number($('maxPower').value) || 100}; }

  /** Llave de la posición y la sesión: si cambia entre la confirmación y el envío, se invalida. */
  const posKey = () => JSON.stringify([machine?.sessionId || null, hasPosition() ? machine.position.map((v) => Math.round(v * 100) / 100) : null, origin()]);
  const insideBed = (p) => !p || (p[0] >= -1e-6 && p[1] >= -1e-6 && p[0] <= (machine?.bed?.width ?? Infinity) + 1e-6 && p[1] <= (machine?.bed?.height ?? Infinity) + 1e-6);

  /**
   * Revisa y calcula el trabajo SIN mover nada: validaciones, trabajo para el conector y a dónde tendría que ir
   * el cabezal antes de empezar. Devuelve una llave (huella) del trabajo exacto, la sesión y la posición.
   */
  async function plan(mode, given = null) {
    if (!machine?.connected) throw Error('Conecta la máquina primero.');
    const vp = versionProblem(); if (vp) throw Error(vp);
    if (origin() === 'registro' && !registro?.ready()) throw Error('Captura al menos dos puntos de registro antes de enviar.');
    if (origin() === 'current' && !hasPosition() && !manualOrigin()) throw Error('Para usar la posición actual haz Home, o desbloquea el riel y deja el cabezal en el punto de inicio.');
    // Con «Posición actual» y el inicio fijado en otro punto, el cabezal tendrá que volver a la esquina del diseño.
    let sp = null;
    if (origin() === 'current' && startPoint) {
      sp = startPoint();
      if (sp && !hasPosition()) throw Error('Para usar un punto distinto a la esquina superior izquierda haz Home primero (la app necesita saber dónde está el cabezal).');
      if (sp && Math.hypot(machine.position[0] - sp[0], machine.position[1] - sp[1]) <= 0.03) sp = null;
    }
    const job = given || await buildJob({bed: machine.bed, features: features(), mode, origin: origin(), profile: profile()});
    const wire = {...job}; delete wire.summarySeconds; delete wire.summary; delete wire.wireOrigin;
    let wireOrigin = job.wireOrigin || origin(), anchorGo = null;
    // Desde Home con la posición conocida: el trabajo se ancla donde está el cabezal; si no está arriba a la
    // izquierda del diseño, primero irá a la esquina del diseño.
    if (wireOrigin === 'home' && hasPosition() && features().includes('current-origin')) {
      const b = jobBounds(wire);
      if (b) {
        const h = machine.position;
        if (h[0] > b[0] + 1e-6 || h[1] > b[1] + 1e-6) anchorGo = [b[0], b[1]];
        const a = anchorGo || h;
        wire.anchor = [Math.min(a[0], b[0]), Math.min(a[1], b[1])].map((v) => Math.max(0, Math.round(v * 1e6) / 1e6));
        wireOrigin = 'current';
      }
    }
    // Riel desbloqueado (sin posición): el punto elegido del diseño queda donde dejaste el cabezal (conector 0.7.5).
    if (wireOrigin === 'current' && !hasPosition() && manualOrigin()) {
      const r = manualRef?.();
      if (r && (r[0] || r[1])) {
        if (!features().includes('reference-point')) throw Error('Para usar el centro u otra esquina con el riel desbloqueado, actualiza el conector a 0.7.5 (Láser › Detalles de conexión). Con el conector actual solo funciona la esquina superior izquierda.');
        const b = jobBounds(wire);
        if (b) wire.reference = [b[0] + r[0] * (b[2] - b[0]), b[1] + r[1] * (b[3] - b[1])].map((v) => Math.round(v * 1e6) / 1e6);
      }
    }
    for (const p of [sp, anchorGo]) if (!insideBed(p)) throw Error(`El punto de inicio (X ${p[0].toFixed(1)} · Y ${p[1].toFixed(1)} mm) queda fuera de la cama.`);
    const pos = posKey();
    const key = jobHash({wire, mode, wireOrigin, sp, anchorGo, pos, profile: profile()});
    return {job, wire, wireOrigin, sp: sp ? [sp[0], sp[1]] : null, back: sp?.back ? sp.back.slice() : null, anchorGo, pos, key, session: machine.sessionId || null};
  }

  /** Para el celular: revisa el trabajo y devuelve el resumen y su llave. No mueve nada. */
  async function review(mode = 'cut') {
    if (requesting || active || runLock) throw Error('La máquina está ocupada.');
    if (uncertain) throw Error(UNCERTAIN);
    return plan(mode);
  }

  /** Lleva el cabezal a un punto como parte de un trabajo ya confirmado. */
  async function moveFor(p, failMsg) {
    requesting = false;
    await motion('goto', p[0], p[1], true);
    for (let i = 0; i < 900 && (active || requesting); i++) await new Promise((r) => setTimeout(r, 100));
    requesting = true; paint();
    if (active || !hasPosition() || Math.hypot(machine.position[0] - p[0], machine.position[1] - p[1]) > 0.05) throw Error(failMsg);
  }

  /**
   * Iniciar (corte) o Marco. Orden estricto:
   *   1. validar y calcular sin mover; 2. resumen y confirmación (o la llave que ya confirmó el celular);
   *   3. verificar que el trabajo, la sesión y la posición no cambiaron; 4. posicionar; 5. preparar y ejecutar.
   * Si algo falla antes del paso 4 no se envía ninguna orden de movimiento ni de corte.
   * Devuelve {ok, jobId, phase, error}. Una misma requestId se atiende una sola vez.
   */
  function run(mode, opts = {}) { return tracker.once(opts.requestId || null, () => runOnce(mode, opts)); }
  async function runOnce(mode, {job: given = null, skipConfirm = false, meta = null, requestId = null, source = 'pc', expectKey = null} = {}) {
    const fail = (error) => { tracker.reject(error); setMsg(error, true); return {ok: false, phase: 'rejected', error, jobId: tracker.current?.id || null}; };
    if (!machine?.connected) return {ok: false, phase: 'rejected', error: 'Conecta la máquina primero.'};
    if (uncertain || (active && ['unknown', 'error'].includes(lastState))) return {ok: false, phase: 'rejected', error: UNCERTAIN};
    if (requesting || active || runLock) return {ok: false, phase: 'rejected', error: 'La máquina está ocupada.'};
    runLock = true; requesting = true; sent = false;
    tracker.begin({mode, source, requestId}); tracker.set('validating'); paint();
    try {
      setMsg(mode === 'frame' ? 'Preparando el marco…' : 'Revisando el trabajo…');
      let p;
      try { p = await plan(mode, given); } catch (e) { return fail(e.message); }
      const before = designKey?.() ?? null;
      if (expectKey && expectKey !== p.key) return fail('El diseño, la configuración o la posición cambió desde que lo revisaste. Revísalo otra vez antes de iniciar.');
      if (mode === 'cut' && !skipConfirm && !expectKey) {
        tracker.set('confirming'); paint();
        const ok = await confirm(describeJob(p.job, {origin: origin(), simulation: machine.simulation, profile: profile()}));
        if (!ok) { tracker.reject('Cancelado por el operador.'); setMsg('Trabajo no enviado.'); return {ok: false, phase: 'rejected', error: 'Trabajo no enviado.', jobId: tracker.current?.id}; }
      }
      // Antes de mover: el trabajo y la sesión siguen siendo los mismos que se confirmaron.
      if (!machine?.connected || (machine.sessionId || null) !== p.session) return fail('La sesión USB cambió mientras confirmabas. No se envió nada.');
      if (posKey() !== p.pos) return fail('El cabezal o el origen cambió mientras confirmabas. No se envió nada.');
      if (before !== null && designKey() !== before) return fail('El diseño o la configuración cambió mientras confirmabas. No se envió nada.');
      if (active) return fail('La máquina empezó otra operación. No se envió nada.');
      if (mode === 'cut') { clock = {start: Date.now(), spent: 0, total: p.job.summarySeconds || 0}; jobMeta = meta || p.job.meta || null; liveJob = p.job; }
      // Posicionar (solo después de confirmar).
      if (p.sp || p.anchorGo) {
        tracker.set('positioning'); paint();
        if (p.sp) { returnTo = p.back; await moveFor(p.sp, 'No se pudo llevar el cabezal al inicio del diseño. No se envió el trabajo.'); }
        if (p.anchorGo) await moveFor(p.anchorGo, 'No se pudo llevar el cabezal a la esquina del diseño. No se envió el trabajo.');
      }
      tracker.set('preparing'); paint();
      let prepared;
      try { prepared = await call('/prepare', {job: p.wire, mode, origin: p.wireOrigin}); } catch (e) { return fail(e.message); }
      if (!prepared?.id) return fail('El conector no preparó un trabajo válido.');
      active = true; lastState = null; sent = true; const g = ++epoch; paint();
      let r;
      try { r = await call('/run', {id: prepared.id, confirmed: true}); }
      catch (e) {
        // La orden de ejecutar pudo haber llegado: el estado queda incierto hasta recuperar.
        if (g === epoch) { lastState = 'unknown'; tracker.lost(e.message); setMsg(e.message + ' No reenvíes. Revisa la máquina y usa Recuperar.', true); startPolling(SLOW); }
        return {ok: false, phase: 'unknown', error: e.message, jobId: tracker.current?.id};
      }
      if (g !== epoch) return {ok: true, phase: tracker.current?.phase, jobId: tracker.current?.id};
      if (r.state === 'simulated') { r = await call('/acknowledge', {confirmed: true}); if (g !== epoch) return {ok: true, jobId: tracker.current?.id}; }
      if (mode === 'cut') { try { onJobStart?.({job: p.job, origin: origin(), wireOrigin: p.job.wireOrigin || origin(), simulation: !!machine?.simulation, meta: jobMeta}); } catch {} }
      consume(r); if (r.state === 'sending' || r.state === 'sent') startPolling(); await poll();
      return {ok: true, phase: tracker.current?.phase, jobId: tracker.current?.id};
    } catch (e) {
      if (sent) { lastState = 'unknown'; tracker.lost(e.message); setMsg(e.message + ' No reenvíes. Revisa la máquina.', true); return {ok: false, phase: 'unknown', error: e.message, jobId: tracker.current?.id}; }
      return fail(e.message);
    } finally { runLock = false; requesting = false; paint(); }
  }
  async function pulse() {
    if (!machine?.connected || requesting || active || !hasPosition()) return;
    requesting = true; paint();
    try { consume(await call('/pulse', {milliseconds: 50, confirmed: true})); startPolling(); } catch (e) { setMsg(e.message, true); } finally { requesting = false; paint(); }
  }
  async function control(action) {
    if (action === 'recover' && uncertain && !active) {
      // El operador revisó la máquina. La posición se olvida: hay que hacer Home (o fijar el inicio a mano) de nuevo.
      uncertain = false; if (machine) machine.position = null; setMsg('Recuperado. Revisa la pieza y haz Home antes del siguiente trabajo (la posición se olvidó).'); paint(); return;
    }
    if (!active || controlBusy) return;
    if (action === 'recover' && lastState === 'error') return reconnect();
    if (action === 'recover' && lastState === 'unknown') {
      controlBusy = true; ++epoch; paint();
      try { consume(await call('/status')); if (active) startPolling(); } catch (e) { setMsg(e.message, true); } finally { controlBusy = false; paint(); }
      return;
    }
    controlBusy = true; const g = ++epoch; stopPolling();
    lastState = {pause: 'pausing', resume: 'resuming', cancel: 'cancelling', recover: 'recovering', continue: 'continuing'}[action];
    if (sent) tracker.set({pause: 'pausing', resume: 'resuming', cancel: 'cancelling', recover: 'cancelling', continue: 'resuming'}[action]); paint();
    setMsg({pause: 'Solicitando pausa…', resume: 'Reanudando…', cancel: 'Cancelando…', recover: 'Restableciendo la sesión USB…', continue: 'Enviando la siguiente parte…'}[action]);
    try { const r = await call('/' + action, {confirmed: true}); if (g !== epoch) return; consume(r); if (active && r.state !== 'error') startPolling(); }
    catch (e) { lastState = 'unknown'; if (machine) machine.position = null; if (sent) tracker.lost(e.message); setMsg(e.message + ' Usa el paro físico si continúa.', true); startPolling(SLOW); }
    finally { controlBusy = false; paint(); }
  }

  function beep() { try { const ac = new AudioContext(), o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = 880; g.gain.value = 0.12; o.connect(g); g.connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.35); setTimeout(() => ac.close(), 800); } catch {} }

  function paint() {
    const connected = !!machine?.connected, busy = requesting || active || runLock, idle = connected && !busy && !uncertain;
    const card = document.querySelector('.conn-state'), pill = $('machinePill');
    const state = !health && !machine ? 'off' : busy && active ? 'busy' : connected ? (machine.simulation ? 'sim' : 'ok') : 'idle';
    for (const el of [card, pill]) { el.classList.toggle('ok', state === 'ok'); el.classList.toggle('sim', state === 'sim'); el.classList.toggle('busy', state === 'busy'); el.classList.toggle('err', state === 'off' && !!info); }
    const vp = health ? versionProblem() : '';
    const embedded = !!(info?.embedded && api.ensure);
    $('connTitle').textContent = !health && !machine ? (embedded ? 'K40 sin conectar' : 'Conector no iniciado') : connected ? (machine.simulation ? 'Conectado · SIMULACIÓN' : 'K40 conectada por USB') : embedded ? 'K40 sin conectar' : 'Conector listo';
    $('connDetail').textContent = !health && !machine
      ? (embedded ? (noPython ? 'Falta Python (una sola vez). Pulsa «Instalar Python» y luego Conectar.' : 'Pulsa Conectar: LZ Nest abre su conector y la K40 por USB.') : info?.installed ? 'Está instalado pero no responde. Inícialo.' : info?.platform === 'win32' ? 'No está instalado en esta computadora. Descárgalo e instálalo una vez (INICIAR-LZ-BOX.bat).' : 'No responde en 127.0.0.1:17840.')
      : `Versión ${health?.bridgeVersion || machine?.bridgeVersion || '?'} · cama ${machine?.bed?.width || health?.bed?.width || '?'} × ${machine?.bed?.height || health?.bed?.height || '?'} mm${vp ? ' · ' + vp : ''}`;
    pill.querySelector('span').textContent = state === 'off' ? 'K40 · conector apagado' : state === 'busy' ? 'K40 · trabajando' : connected ? (machine.simulation ? 'K40 · simulación' : 'K40 · conectada') : 'K40 · sin conectar';
    $('btnConnect').hidden = connected || (!health && !machine && !embedded); $('btnConnect').disabled = busy;
    $('btnDisconnect').hidden = !connected; $('btnDisconnect').disabled = busy;
    $('btnStartConnector').hidden = embedded || !!health || !!machine || !info?.installed; $('btnStartConnector').disabled = requesting;
    $('btnGetConnector').hidden = !!health || !!machine || (embedded ? !noPython : !!info?.installed);
    { const b = $('btnGetConnector'), t = [...b.childNodes].reverse().find((n) => n.nodeType === 3), label = embedded ? 'Instalar Python' : 'Descargar conector'; if (t) { if (t.textContent.trim() !== label) t.textContent = label; } else b.append(label); }
    for (const id of ['jogUp', 'jogDown', 'jogLeft', 'jogRight']) $(id).disabled = !idle || !(hasPosition() || (manualOrigin() && machine?.features?.includes('manual-visit')));
    // Rotativo: el eje Y mueve el rodillo y no tiene final de carrera; Home lo haría girar sin parar.
    $('btnHome').disabled = !idle; $('btnHome').title = rotary() ? 'Home con rotativo: solo con el puente (eje Y) arriba en su tope, para que el rodillo no gire sin parar.' : 'Home: lleva el cabezal a la esquina superior izquierda';
    $('btnUnlock').disabled = !idle;
    $('origin').querySelector('option[value=home]').disabled = rotary();
    if (rotary()) $('origin').value = 'current';
    $('btnFrame').disabled = !idle; $('btnRun').disabled = !idle;
    const st = lastState;
    $('btnPause').disabled = !(active && ['sending', 'sent'].includes(st) && !controlBusy);
    $('btnResume').disabled = !(active && st === 'paused' && !controlBusy);
    $('btnContinue').disabled = !(active && (st === 'awaiting' || (st === 'sent' && machine?.canContinue)) && !controlBusy);
    $('btnCancel').disabled = !(active && ['sending', 'sent', 'paused', 'awaiting', 'error'].includes(st) && !controlBusy);
    $('btnRecover').hidden = !((active && (st === 'error' || st === 'unknown')) || (uncertain && !active)); $('btnRecover').disabled = controlBusy;
    $('headPos').textContent = hasPosition() ? `Posición: X ${machine.position[0].toFixed(1)} · Y ${machine.position[1].toFixed(1)} mm (estimada)` : manualOrigin() ? 'Posición: punto manual (sin Home)' : 'Posición: desconocida · haz Home';
    $('regBox').hidden = origin() !== 'registro';
    registro?.paint();
    $('originNote').textContent = origin() === 'registro' ? 'Envía desde Home con el trabajo girado y movido para que coincida con los puntos que capturaste.' : origin() === 'current' ? 'La esquina superior izquierda del trabajo empieza en el cabezal. No hace Home al iniciar.' : (hasPosition() ? 'Corta cada pieza en su lugar dentro de la hoja. Como ya hiciste Home, no lo repite: va directo al diseño y al terminar regresa a donde arrancó, no a Home.' : 'Hace Home y corta cada pieza en su lugar dentro de la hoja (usa la posición de la hoja en la cama).');
    const m3 = $('board').value === 'M3';
    $('maxPowerRow').hidden = !m3;
    $('boardNote').textContent = m3 ? 'M3: la potencia de cada operación viaja por USB como % del máximo del tubo. Requiere el PWM de la M3 cableado; comprueba con el amperímetro.' : 'M2: la potencia se ajusta en la perilla. Si grabas y cortas, el trabajo se pausa antes del corte para que subas la perilla y pulses Continuar.';
    onChange?.();
  }

  // Eventos del panel (cada uno es un clic explícito).
  $('btnConnect').onclick = connect;
  $('btnDisconnect').onclick = disconnect;
  $('btnStartConnector').onclick = startConnector;
  $('btnGetConnector').onclick = () => (info?.embedded && noPython && api.getPython ? api.getPython() : api.download());
  // Con rotativo el motor Y mueve el rodillo: Home solo termina si el puente quedó arriba tocando su tope.
  let rotaryHomeOk = false;
  $('btnHome').onclick = async () => {
    if (rotary() && !rotaryHomeOk) {
      const body = [Object.assign(document.createElement('p'), {textContent: 'Con el rotativo conectado, el motor Y gira el rodillo. Home funciona solo si antes de conectar el rotativo dejaste el puente (eje Y) arriba, tocando su tope: así el eje Y ya está en Home y solo se mueve el cabezal en X. Después el rodillo gira hasta la mitad de su recorrido, para poder centrar el diseño y girarlo hacia ambos lados (pon el objeto después).'}),
        Object.assign(document.createElement('p'), {textContent: 'Si el rodillo empieza a girar sin parar, pulsa Cancelar o el paro de la máquina.'}),
        Object.assign(document.createElement('p'), {className: 'note', textContent: 'Sin Home también puedes usar Desbloquear riel, poner el cabezal a mano donde empieza el diseño y usar Marco / Iniciar.'})];
      if (!(await confirm({title: 'Home con rotativo', body, yes: 'El puente está arriba: hacer Home', no: 'Cancelar'}))) return;
      rotaryHomeOk = true; // una vez por sesión de la app
    }
    await motion('home');
    if (!rotary()) return;
    // Rotativo: tras Home el eje Y queda en 0 y el rodillo solo podría girar hacia un lado. Se deja a la mitad
    // de su recorrido (solo gira el rodillo; el puente no se mueve) para poder centrar el diseño o girarlo
    // hacia ambos lados, como en K40 Whisperer. Es parte de la misma orden Home; no dispara el láser.
    for (let i = 0; i < 900 && (active || requesting); i++) await new Promise((r) => setTimeout(r, 100));
    if (!hasPosition() || active || !machine?.bed) return;
    await motion('goto', machine.position[0], Math.round(machine.bed.height / 2));
    for (let i = 0; i < 900 && (active || requesting); i++) await new Promise((r) => setTimeout(r, 100));
    if (hasPosition()) setMsg('Rotativo listo: el rodillo quedó a la mitad de su recorrido para girar hacia ambos lados. Coloca el objeto, mueve el cabezal con las flechas y fija el inicio.');
  };
  $('btnUnlock').onclick = () => motion('unlock');
  for (const [id, x, y] of [['jogUp', 0, -1], ['jogDown', 0, 1], ['jogLeft', -1, 0], ['jogRight', 1, 0]]) $(id).onclick = () => { const s = Number($('jogStep').value); motion('jog', x * s, y * s); };
  $('btnFrame').onclick = () => run('frame');
  $('btnRun').onclick = () => run('cut');
  $('btnPause').onclick = () => control('pause');
  $('btnResume').onclick = () => control('resume');
  $('btnContinue').onclick = () => control('continue');
  $('btnCancel').onclick = () => control('cancel');
  $('btnRecover').onclick = () => control('recover');
  $('origin').onchange = paint; $('board').onchange = paint;

  return {
    probe, paint,
    get busy() { return active || requesting || runLock; },
    get idle() { return !!machine?.connected && !active && !requesting && !runLock && !uncertain; },
    get uncertain() { return uncertain || (active && ['unknown', 'error'].includes(lastState)); },
    /** Registro del trabajo actual (fase, ids, hora del último estado, fin confirmado). */
    get job() { return tracker.snapshot(); },
    review,
    get sessionId() { return machine?.sessionId || null; },
    goto: (x, y) => motion('goto', x, y),
    visit: (x, y) => motion('visit', x, y),
    unlock: () => motion('unlock'),
    run, cancel: () => control('cancel'),
    pulse,
    get machine() { return machine; },
    head: () => hasPosition() ? machine.position : null,
    get manual() { return manualOrigin(); },
    // Avance estimado del corte en curso (por tiempo, corregido con el historial).
    get live() {
      if (!liveJob || !active || !clock.total) return null;
      const spent = clock.spent + (clock.start ? (Date.now() - clock.start) / 1000 : 0), total = clock.total * Math.min(3, Math.max(0.8, Number(timeFactor()) || 1));
      return {job: liveJob, frac: Math.min(0.995, spent / Math.max(1, total)), text: timeLeft().text, paused: !clock.start};
    },
  };
}
