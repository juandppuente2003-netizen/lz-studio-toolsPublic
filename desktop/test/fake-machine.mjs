// Banco de pruebas sin hardware: un DOM mínimo y un conector K40 falso que registra cada orden.
// No abre USB, no mueve nada y no dispara el láser: solo simula las respuestas del conector.

export class FakeEl {
  constructor(id = '') { this.id = id; this.value = ''; this.textContent = ''; this.hidden = false; this.disabled = false; this.title = ''; this.childNodes = []; this.style = {}; this.dataset = {}; this.onclick = null; this.onchange = null; this._q = new Map(); this.classList = {set: new Set(), toggle(c, on) { on ? this.set.add(c) : this.set.delete(c); }, add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); }}; }
  querySelector(sel) { if (!this._q.has(sel)) this._q.set(sel, new FakeEl(sel)); return this._q.get(sel); }
  querySelectorAll() { return []; }
  append() {}
  replaceChildren() {}
}

export function fakeDom({origin = 'home', board = 'M2'} = {}) {
  const els = new Map();
  const $ = (id) => { if (!els.has(id)) els.set(id, new FakeEl(id)); return els.get(id); };
  $('origin').value = origin; $('board').value = board; $('maxPower').value = '100';
  globalThis.document = {querySelector: (s) => $('q:' + s), createElement: () => new FakeEl()};
  return $;
}

export const FEATURES = ['persistent-pairing', 'disconnect', 'priority-stop', 'jog', 'current-origin', 'automatic-completion', 'pause-resume', 'automatic-cancel-recovery', 'cancel-keeps-usb', 'operations-v2', 'raster-1bit', 'operation-pauses', 'unlock-rail', 'engrave-500', 'manual-origin', 'manual-visit', 'reference-point'];

/**
 * Conector falso. `steps` controla cuántas consultas de /status tarda un trabajo en pasar de enviando
 * a enviado y a terminado. `offline` hace que /status falle (pérdida de comunicación).
 */
export function fakeConnector({position = null, steps = 2, simulation = true} = {}) {
  const log = [];
  const st = {state: 'idle', connected: false, position, sessionId: null, simulation, bed: {width: 400, height: 400}, features: FEATURES, bridgeVersion: '0.7.5', operation: null, percent: 0, outcome: null, message: 'Listo.'};
  let session = 0, prepared = null, tick = 0;
  const ctl = {log, st, offline: false, failRun: false, failPrepare: false, pauseHold: false, onRun: null};
  const snap = () => ({...st, position: st.position ? st.position.slice() : null});
  function advance() {
    if (!['sending', 'sent'].includes(st.state) || st.operation !== 'cut' && st.operation !== 'frame') return;
    tick++;
    if (st.state === 'sending') { st.percent = Math.min(100, st.percent + 50); if (tick >= steps) { st.state = 'sent'; st.percent = 100; } }
    else if (st.state === 'sent' && tick >= steps * 2) { st.state = 'idle'; st.outcome = {operation: st.operation, result: simulation ? 'simulated' : 'completed'}; st.operation = null; st.message = 'Terminado.'; }
  }
  const ok = (data) => ({ok: true, status: 200, data});
  const err = (msg, status = 409) => ({ok: false, status, data: {error: msg}});
  ctl.api = {
    info: async () => ({installed: true, embedded: '0.7.5'}),
    async request(route, body) {
      log.push({route, body});
      if (ctl.offline && route !== '/health') return {ok: false, status: 0, offline: true, data: {error: 'El conector no responde.'}};
      switch (route) {
        case '/health': return ok({bridgeVersion: '0.7.5', features: FEATURES, bed: st.bed});
        case '/status': advance(); return ok(snap());
        case '/connect': st.connected = true; st.sessionId = 'S' + (++session); st.state = 'idle'; return ok(snap());
        case '/disconnect': st.connected = false; st.sessionId = null; return ok(snap());
        case '/motion': {
          if (!st.connected) return err('Sin conexión.');
          const {action, dx, dy} = body;
          if (action === 'home') st.position = [0, 0];
          else if (action === 'goto' || action === 'visit') st.position = [dx, dy];
          else if (action === 'jog') st.position = [st.position[0] + dx, st.position[1] + dy];
          else if (action === 'unlock') st.position = null;
          st.outcome = {operation: action, result: 'completed'};
          return ok({...snap(), state: 'idle'});
        }
        case '/prepare': if (ctl.failPrepare) return err('El conector no pudo preparar el trabajo.', 422); prepared = {id: 'J' + log.length, job: body.job, mode: body.mode, origin: body.origin}; st.state = 'idle'; return ok({id: prepared.id, state: 'prepared'});
        case '/run':
          if (!prepared || body.id !== prepared.id) return err('Trabajo no preparado.');
          if (ctl.failRun) return err('USB desconectado.', 503);
          st.state = 'sending'; st.operation = prepared.mode; st.percent = 0; st.outcome = null; tick = 0; prepared = null; ctl.onRun?.();
          return ok(snap());
        case '/pause': if (!['sending', 'sent'].includes(st.state)) return err('Nada que pausar.'); st.state = 'paused'; return ok(snap());
        case '/resume': if (st.state !== 'paused') return err('No está en pausa.'); st.state = 'sending'; return ok(snap());
        case '/cancel': st.state = 'idle'; st.outcome = {operation: st.operation || 'cut', result: 'cancelled'}; st.operation = null; return ok(snap());
        case '/recover': st.state = 'idle'; return ok(snap());
        case '/acknowledge': return ok(snap());
        default: return err('Ruta desconocida ' + route, 404);
      }
    },
  };
  ctl.count = (route, pred = () => true) => log.filter((e) => e.route === route && pred(e.body || {})).length;
  ctl.moves = () => log.filter((e) => e.route === '/motion').length;
  ctl.runs = () => log.filter((e) => e.route === '/run').length;
  return ctl;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, ms = 8000) { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw Error('Tiempo agotado esperando la condición'); await sleep(20); } }

/** Un trabajo mínimo de corte (un cuadrado de 40 mm en X 100, Y 100). */
export function squareJob(x = 100, y = 100, s = 40) {
  return {bed: {width: 400, height: 400}, operations: [{type: 'vector', name: 'Corte', speed: 10, passes: 1, paths: [{points: [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]], closed: true}]}], summarySeconds: 30, summary: {pieces: 1, ops: [{name: 'Corte', speed: 10, passes: 1}], bounds: {x, y, width: s, height: s}}};
}
