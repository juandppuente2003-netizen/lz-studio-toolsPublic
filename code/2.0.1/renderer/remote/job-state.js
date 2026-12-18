// Estado del trabajo, centralizado en la PC. Lo usan la PC (machine.js) y el celular (remote/app.js).
// Cada solicitud y cada trabajo llevan su id. Solo se anuncia «terminado» cuando el conector lo confirma.

/** Fases. Las de la máquina salen de estados reales del conector; las demás son pasos de la PC antes de enviar. */
export const PHASES = {
  received: 'Solicitud recibida',
  validating: 'Validando',
  confirming: 'Esperando confirmación',
  positioning: 'Posicionando cabezal',
  preparing: 'Preparando',
  sending: 'Enviando datos a la placa',
  running: 'Ejecutando',
  pausing: 'Solicitando pausa',
  paused: 'En pausa',
  awaiting: 'En pausa: sube la perilla y pulsa Continuar',
  resuming: 'Reanudando',
  cancelling: 'Cancelando',
  cancelled: 'Cancelado',
  finished: 'Terminado',
  rejected: 'No enviado',
  error: 'Error',
  unknown: 'Estado desconocido',
};
/** Fases en las que la máquina pudo haber recibido datos: pausa y cancelación deben estar a mano. */
export const LIVE = new Set(['sending', 'running', 'pausing', 'paused', 'awaiting', 'resuming', 'cancelling', 'unknown', 'error']);
/** Fases finales: ya no cambian. */
export const FINAL = new Set(['finished', 'cancelled', 'rejected']);

/** Estado del conector → fase. Solo estados que el conector reporta de verdad. */
export function phaseFromConnector(state) {
  return {sending: 'sending', sent: 'running', pausing: 'pausing', paused: 'paused', awaiting: 'awaiting', resuming: 'resuming', continuing: 'resuming', cancelling: 'cancelling', recovering: 'cancelling', error: 'error', pulsing: 'running'}[state] || null;
}

let seq = 0;
const newId = (p) => `${p}-${Date.now().toString(36)}-${(++seq).toString(36)}`;

/**
 * Lleva un solo trabajo a la vez. `now` se inyecta para las pruebas.
 * La fase nunca vuelve atrás de un estado final y el resultado se entrega una sola vez (onEnd).
 */
export function createJobTracker({now = () => Date.now(), onEnd = null} = {}) {
  let job = null;
  const requests = new Map(); // requestId → promesa del resultado (evita ejecuciones duplicadas)
  const t = {
    get current() { return job; },
    begin({mode = 'cut', source = 'pc', requestId = null} = {}) {
      job = {id: newId('job'), requestId, mode, source, phase: 'received', since: now(), lastStatusAt: null, transferred: null, estimated: null, end: null, error: '', note: ''};
      return job;
    },
    set(phase, extra = {}) {
      if (!job || FINAL.has(job.phase)) return job;
      job = {...job, ...extra, phase};
      return job;
    },
    /** Estado que llegó del conector. */
    status(s, {estimated = null} = {}) {
      if (!job || FINAL.has(job.phase)) return job;
      const ph = phaseFromConnector(s.state);
      job = {...job, lastStatusAt: now(), transferred: typeof s.percent === 'number' ? s.percent : job.transferred, estimated: estimated ?? job.estimated, ...(ph ? {phase: ph} : {}), error: s.state === 'error' ? s.message || 'Error del conector.' : ''};
      return job;
    },
    /** Se perdió la comunicación: se guarda la hora del último estado; nunca se da por terminado. */
    lost(message) {
      if (!job || FINAL.has(job.phase)) return job;
      job = {...job, phase: 'unknown', error: message || 'Sin comunicación con el conector.'};
      return job;
    },
    /** Fin confirmado por el conector (resultado real). Solo la primera vez cuenta. */
    end(result, extra = {}) {
      if (!job || FINAL.has(job.phase)) return false;
      const phase = result === 'cancelled' ? 'cancelled' : 'finished';
      job = {...job, ...extra, phase, end: {result, at: now()}};
      try { onEnd?.(job); } catch {}
      return true;
    },
    reject(error) {
      if (!job || FINAL.has(job.phase)) return job;
      job = {...job, phase: 'rejected', error, end: {result: 'rejected', at: now()}};
      return job;
    },
    /** Una misma solicitud (requestId) se atiende una sola vez: los reintentos reciben el mismo resultado. */
    once(requestId, fn) {
      if (!requestId) return fn();
      if (requests.has(requestId)) return requests.get(requestId);
      const p = Promise.resolve().then(fn);
      requests.set(requestId, p);
      if (requests.size > 100) requests.delete(requests.keys().next().value);
      return p;
    },
    snapshot() { return job ? {...job, label: PHASES[job.phase] || job.phase} : null; },
  };
  return t;
}

/**
 * Celular: qué anunciar cuando llega un estado nuevo. Solo se anuncia el fin si el conector lo confirmó
 * (job.end) y una sola vez por trabajo. Si el avance deja de llegar no se anuncia nada.
 */
export function announce(lastAnnouncedId, cur, now = Date.now()) {
  if (!cur?.end || cur.end.result === 'rejected' || cur.mode !== 'cut') return null;
  if (cur.id === lastAnnouncedId) return null;          // ya se anunció (p. ej. al volver del segundo plano)
  if (now - cur.end.at > 10 * 60 * 1000) return null;    // un fin viejo no se anuncia como nuevo
  return cur.end.result === 'cancelled' ? {text: 'Trabajo cancelado.', kind: 'warn'} : cur.end.result === 'simulated' ? {text: 'Simulación terminada ✓', kind: 'ok'} : {text: 'Trabajo terminado ✓', kind: 'ok'};
}

/** Huella estable de un trabajo (FNV-1a de 53 bits sobre su JSON, sin campos de presentación). */
export function jobHash(value) {
  const skip = new Set(['summary', 'summarySeconds', 'meta', 'sourceOp']);
  const s = JSON.stringify(value, (k, v) => (skip.has(k) ? undefined : v));
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519); }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + s.length.toString(36);
}

/** «hace 12 s» desde la hora del último estado. */
export function ago(ts, now = Date.now()) {
  if (!ts) return 'sin datos';
  const s = Math.max(0, Math.round((now - ts) / 1000));
  return s < 60 ? `hace ${s} s` : `hace ${Math.floor(s / 60)} min`;
}
