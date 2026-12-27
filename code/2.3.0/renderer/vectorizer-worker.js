// Vectoriza en segundo plano para que la ventana no se trabe.
import {vectorizeImage} from './vectorizer.js';
let img = null;
self.onmessage = (e) => {
  if (e.data.img) { img = e.data.img; return; }
  const {id, options} = e.data;
  try { self.postMessage({id, result: vectorizeImage(img, options)}); } catch (err) { self.postMessage({id, error: String(err?.message || err)}); }
};
