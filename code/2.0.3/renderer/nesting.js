/**
 * Controlador del acomodo: reparte el trabajo en varios hilos (cada uno con su semilla)
 * y entrega en vivo la mejor solución encontrada.
 */
export function autoThreads() { return Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1)); }

export function runNesting(input, {threads = 0, timeLimitMs = 30000, earlyStopMs = 0, onBest, onProgress, onDone}) {
  const n = threads > 0 ? threads : autoThreads();
  const workers = [];
  let best = null, evaluations = 0, finished = 0, stopped = false;
  const bests = new Array(n).fill(null); // mejor solución de cada hilo (para comparar alternativas)
  const counts = new Array(n).fill(0);
  const start = performance.now();
  const end = (reason) => {
    if (stopped) return; stopped = true;
    for (const w of workers) w.terminate();
    clearInterval(timer);
    onDone?.({best, bests: bests.filter(Boolean), evaluations: counts.reduce((a, b) => a + b, 0), reason, ms: performance.now() - start});
  };
  for (let i = 0; i < n; i++) {
    const w = new Worker(new URL('./nest-worker.js', import.meta.url), {type: 'module'});
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'best' || m.type === 'tick') counts[i] = m.evaluations;
      if (m.type === 'best') bests[i] = m.result;
      if (m.type === 'best' && (!best || m.result.fitness < best.fitness)) { best = m.result; onBest?.(best); }
      if (m.type === 'error') { end('error:' + m.message); }
      if (m.type === 'done' && ++finished === n) end('time');
    };
    w.onerror = (e) => end('error:' + (e.message || 'fallo del hilo'));
    // El hilo 0 hace el acomodo inicial probando todos los giros; los demás exploran desde otros puntos.
    w.postMessage({input, seed: 1 + i * 7919, timeLimitMs, earlyStopMs, greedy: i % 2 === 0});
    workers.push(w);
  }
  const timer = setInterval(() => {
    evaluations = counts.reduce((a, b) => a + b, 0);
    onProgress?.({evaluations, elapsed: performance.now() - start, threads: n});
    if (performance.now() - start > timeLimitMs + 4000) end('time');
  }, 200);
  return {stop: () => end('stopped'), threads: n};
}
