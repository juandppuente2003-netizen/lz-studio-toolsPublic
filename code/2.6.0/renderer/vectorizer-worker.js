// Vectoriza en segundo plano para que la ventana no se trabe. Guarda la imagen original y la limpiada con IA.
import {vectorizeImage, scaleResult, grainFor, trueColors} from './vectorizer.js';
let img = null, clean = null;
self.onmessage = (e) => {
  if (e.data.img) { img = e.data.img; return; }
  if (e.data.clean) { clean = e.data.clean; return; }
  const {id, options, ai} = e.data;
  try {
    const src = ai && clean ? clean : img, s = src.scale || 1;
    // Las medidas del trazo se piden en píxeles de la imagen original.
    const r = vectorizeImage(src, s === 1 ? options : {...options, speckle: options.speckle * s * s / 2, grain: grainFor(src.width / s, src.height / s, s)});
    self.postMessage({id, ai: src === clean, result: src === clean ? trueColors(scaleResult(r, 1 / s), img) : r});
  } catch (err) { self.postMessage({id, error: String(err?.message || err)}); }
};
