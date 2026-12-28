/** Ajustes de imagen para grabado (escala de grises, invertir, brillo/contraste/gamma). */
export async function loadImage(href) {
  const im = new Image(); im.decoding = 'async'; im.src = href; await im.decode(); return im;
}
/**
 * Aplica ajustes a una imagen y devuelve un PNG (data URL).
 * a: {gray, invert, brightness (-100..100), contrast (-100..100), gamma (0.2..3)}
 */
export async function adjustImage(href, a) {
  const im = await loadImage(href);
  const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
  const ctx = c.getContext('2d', {willReadFrequently: true}); ctx.drawImage(im, 0, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height), d = img.data;
  const b = (a.brightness || 0) * 2.55, k = (259 * ((a.contrast || 0) + 255)) / (255 * (259 - (a.contrast || 0))), g = 1 / (a.gamma || 1);
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) { let x = k * (v - 128) + 128 + b; x = 255 * Math.pow(Math.max(0, Math.min(255, x)) / 255, g); lut[v] = x; }
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i], gg = d[i + 1], bb = d[i + 2];
    if (a.gray) { const y = 0.299 * r + 0.587 * gg + 0.114 * bb; r = gg = bb = y; }
    r = lut[r | 0]; gg = lut[gg | 0]; bb = lut[bb | 0];
    if (a.invert) { r = 255 - r; gg = 255 - gg; bb = 255 - bb; }
    // Lo transparente queda blanco (no se graba), también al invertir: el fondo vacío nunca se quema.
    if (d[i + 3] < 255) { const t = d[i + 3] / 255; r = r * t + 255 * (1 - t); gg = gg * t + 255 * (1 - t); bb = bb * t + 255 * (1 - t); d[i + 3] = 255; }
    d[i] = r; d[i + 1] = gg; d[i + 2] = bb;
  }
  // Nitidez (máscara de enfoque 3×3): resalta bordes y texturas finas, que en el grabado se pierden fácil.
  if (a.sharpen > 0) {
    const W = c.width, H = c.height, src = Uint8ClampedArray.from(d), amt = a.sharpen / 100 * 1.5;
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) for (let ch = 0; ch < 3; ch++) {
      const i = (y * W + x) * 4 + ch;
      const blur = (src[i - 4] + src[i + 4] + src[i - W * 4] + src[i + W * 4] + 4 * src[i]) / 8;
      d[i] = src[i] + (src[i] - blur) * amt * 2;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}
