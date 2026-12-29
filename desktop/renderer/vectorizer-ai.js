/** Limpieza con IA antes de trazar: rehace bordes borrosos y quita la suciedad del JPG. Todo pasa en esta PC. */
const TILE = 112, PAD = 16, LIMIT = 2400;
/** Cuánto crece la imagen: ×4 las chicas, ×2 las medianas, ×1 (solo limpia) las grandes. */
export const aiScale = (w, h) => { const m = Math.max(w, h); return m * 4 <= LIMIT ? 4 : m * 2 <= LIMIT ? 2 : 1; };
/** Bloques del dibujo. Los de un solo color no pasan por la IA: no hay nada que limpiar y así tarda menos. */
export function planTiles({data, width: W, height: H}) {
  const busy = [], flat = [];
  for (let y = 0; y < H; y += TILE) for (let x = 0; x < W; x += TILE) {
    const t = {x, y, w: Math.min(TILE, W - x), h: Math.min(TILE, H - y)}, x0 = Math.max(0, x - 4), y0 = Math.max(0, y - 4), x1 = Math.min(W, x + t.w + 4), y1 = Math.min(H, y + t.h + 4), k0 = (y0 * W + x0) * 4; let plain = true;
    for (let j = y0; plain && j < y1; j++) for (let i = x0; i < x1; i++) { const k = (j * W + i) * 4; if (Math.abs(data[k] - data[k0]) + Math.abs(data[k + 1] - data[k0 + 1]) + Math.abs(data[k + 2] - data[k0 + 2]) + Math.abs(data[k + 3] - data[k0 + 3]) > 6) { plain = false; break; } }
    (plain ? flat : busy).push(t);
  }
  return {busy, flat};
}
/** Entrada de la red: el bloque con margen, sobre blanco. Fuera de la imagen se repite la orilla. */
function tileInput({data, width: W, height: H}, t) {
  const w = t.w + PAD * 2, h = t.h + PAD * 2, n = w * h, input = new Float32Array(n * 3);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const x = Math.min(W - 1, Math.max(0, t.x + i - PAD)), y = Math.min(H - 1, Math.max(0, t.y + j - PAD)), k = (y * W + x) * 4, a = data[k + 3] / 255, u = 1 - a, o = j * w + i; for (let c = 0; c < 3; c++) input[o + c * n] = data[k + c] / 255 * a + u; }
  return {input, w, h};
}
/** Pone la salida ×4 de un bloque en la imagen final (promediada si el tamaño final es ×2 o ×1). */
function place(out, img, t, s) {
  const w = (t.w + PAD * 2) * 4, n = w * (t.h + PAD * 2) * 4, q = 4 / s, W = img.width;
  for (let j = 0; j < t.h * s; j++) for (let i = 0; i < t.w * s; i++) { const k = ((t.y * s + j) * W + t.x * s + i) * 4, X = PAD * 4 + i * q, Y = PAD * 4 + j * q; for (let c = 0; c < 3; c++) { let v = 0; for (let b = 0; b < q; b++) for (let a = 0; a < q; a++) v += out[c * n + (Y + b) * w + X + a]; img.data[k + c] = Math.max(0, Math.min(255, Math.round(v / (q * q) * 255))); } }
}
/** {promise, cancel}. La imagen limpia trae scale: cuántos píxeles nuevos hay por cada uno de la original. */
export function cleanWithAI(src, onProgress = () => {}) {
  const {width: W, height: H, data} = src, s = aiScale(W, H), img = {width: W * s, height: H * s, data: new Uint8ClampedArray(W * s * H * s * 4), scale: s}, {busy, flat} = planTiles(src);
  // Transparencia: se amplía suave por separado. Color liso: se copia tal cual (sobre blanco).
  let clear = false; for (let i = 3; i < data.length; i += 4) if (data[i] < 255) { clear = true; break; }
  for (let y = 0; y < H * s; y++) for (let x = 0; x < W * s; x++) { const o = (y * W * s + x) * 4 + 3; if (!clear) { img.data[o] = 255; continue; } const fx = Math.max(0, Math.min(W - 1, (x + .5) / s - .5)), fy = Math.max(0, Math.min(H - 1, (y + .5) / s - .5)), i = fx | 0, j = fy | 0, i1 = Math.min(W - 1, i + 1), j1 = Math.min(H - 1, j + 1), u = fx - i, v = fy - j, A = (a, b) => data[(b * W + a) * 4 + 3]; img.data[o] = (A(i, j) * (1 - u) + A(i1, j) * u) * (1 - v) + (A(i, j1) * (1 - u) + A(i1, j1) * u) * v; }
  for (const t of flat) for (let y = t.y * s; y < (t.y + t.h) * s; y++) for (let x = t.x * s; x < (t.x + t.w) * s; x++) { const o = (y * W * s + x) * 4, k = (((y / s) | 0) * W + ((x / s) | 0)) * 4, a = data[k + 3] / 255; for (let c = 0; c < 3; c++) img.data[o + c] = data[k + c] * a + 255 * (1 - a); }
  const workers = []; let stop = null;
  const promise = new Promise((resolve, reject) => {
    stop = () => { workers.forEach((w) => w.terminate()); workers.length = 0; }; if (!busy.length) { resolve(img); return; }
    // Se dejan procesadores libres para que la PC (y el láser, si está trabajando) no lo resientan.
    const N = Math.max(1, Math.min(6, busy.length, Math.floor((navigator.hardwareConcurrency || 2) / 2))); let next = 0, done = 0;
    for (let k = 0; k < N; k++) {
      const w = new Worker(new URL('./vectorizer-ai-worker.js', import.meta.url), {type: 'module'}); workers.push(w);
      const feed = () => { if (next >= busy.length) return; const id = next++, {input, w: tw, h: th} = tileInput(src, busy[id]); w.postMessage({id, input, w: tw, h: th}, [input.buffer]); };
      w.onmessage = ({data: r}) => { if (r.error) { stop(); reject(new Error(r.error)); return; } place(r.out, img, busy[r.id], s); onProgress(++done / busy.length); if (done === busy.length) { stop(); resolve(img); } else feed(); };
      w.onerror = (e) => { stop(); reject(new Error(e.message || 'no se pudo iniciar la IA')); }; feed();
    }
  });
  return {promise, cancel: () => stop()};
}
