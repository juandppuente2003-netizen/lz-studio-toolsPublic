// Un hilo de acomodo. Se detiene con terminate(); cada mejora se envía al momento.
import {setup, optimize} from './nest-core.js';
self.onmessage = (e) => {
  const {input, seed, timeLimitMs, earlyStopMs, greedy} = e.data;
  try {
    const P = setup(input);
    const out = optimize(P, {seed, timeLimitMs, earlyStopMs, greedy,
      onBest: (result, evaluations) => self.postMessage({type: 'best', result, evaluations}),
      onTick: (evaluations) => self.postMessage({type: 'tick', evaluations})});
    self.postMessage({type: 'done', evaluations: out ? out.evaluations : 0});
  } catch (err) { self.postMessage({type: 'error', message: String(err && err.message || err)}); }
};
