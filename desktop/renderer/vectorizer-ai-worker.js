// Limpieza con IA (Real-ESRGAN, licencia BSD-3): corre en el procesador de esta PC, sin internet. Un bloque a la vez.
import * as ort from './vendor/ai/ort.wasm.min.mjs';
ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = new URL('./vendor/ai/', import.meta.url).href;
let net = null;
const load = () => (net ||= fetch(new URL('./vendor/ai/limpieza.onnx', import.meta.url)).then((r) => { if (!r.ok) throw new Error('falta el modelo de IA'); return r.arrayBuffer(); }).then((b) => ort.InferenceSession.create(b, {executionProviders: ['wasm'], graphOptimizationLevel: 'all'})));
self.onmessage = async ({data: {id, input, w, h}}) => {
  try { const s = await load(), o = (await s.run({[s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, h, w])}))[s.outputNames[0]]; self.postMessage({id, out: o.data}, [o.data.buffer]); } catch (e) { self.postMessage({id, error: String(e?.message || e)}); }
};
