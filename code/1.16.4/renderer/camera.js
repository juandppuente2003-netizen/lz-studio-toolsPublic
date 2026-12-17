/**
 * Cámara sobre la cama: imagen en vivo de una webcam, corregida con 4 puntos para que coincida con la cama.
 * Solo muestra: nunca mueve la máquina.
 */
/** Homografía (DLT) que lleva src[i] → dst[i] (4 puntos). Devuelve matriz 3×3 en arreglo de 9. */
export function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  // Gauss con pivoteo parcial.
  const n = 8;
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) throw Error('Los puntos de la cámara no forman un cuadrilátero válido.');
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < n; k++) A[r][k] -= f * A[c][k]; b[r] -= f * b[c]; }
  }
  const h = b.map((v, i) => v / A[i][i]);
  return [...h, 1];
}
export const applyH = (H, [x, y]) => { const w = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w]; };
/** Afín que lleva el triángulo q (imagen) al triángulo p (cama). */
function affine(q, p) {
  const [[x0, y0], [x1, y1], [x2, y2]] = q, [[u0, v0], [u1, v1], [u2, v2]] = p;
  const d = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (Math.abs(d) < 1e-9) return null;
  const a = ((u1 - u0) * (y2 - y0) - (u2 - u0) * (y1 - y0)) / d, c = ((u2 - u0) * (x1 - x0) - (u1 - u0) * (x2 - x0)) / d;
  const b = ((v1 - v0) * (y2 - y0) - (v2 - v0) * (y1 - y0)) / d, e = ((v2 - v0) * (x1 - x0) - (v1 - v0) * (x2 - x0)) / d;
  return [a, b, c, e, u0 - a * x0 - c * y0, v0 - b * x0 - e * y0];
}
/** Dibuja la imagen de la cámara deformada sobre la cama (coordenadas de cama ya puestas en ctx). */
export function drawWarped(ctx, source, sw, sh, H, bed, n = 10, alpha = 0.85) {
  ctx.save(); ctx.globalAlpha = alpha;
  const cw = bed.width / n, ch = bed.height / n;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const P = [[i * cw, j * ch], [(i + 1) * cw, j * ch], [(i + 1) * cw, (j + 1) * ch], [i * cw, (j + 1) * ch]];
    const Q = P.map((p) => { const q = applyH(H, p); return [q[0] * sw, q[1] * sh]; });
    for (const [a, b, c] of [[0, 1, 2], [0, 2, 3]]) {
      const T = affine([Q[a], Q[b], Q[c]], [P[a], P[b], P[c]]); if (!T) continue;
      ctx.save(); ctx.beginPath();
      // Triángulo apenas agrandado para que no se vean costuras.
      const cx = (P[a][0] + P[b][0] + P[c][0]) / 3, cy = (P[a][1] + P[b][1] + P[c][1]) / 3, g = (p) => [p[0] + (p[0] - cx) * 0.02, p[1] + (p[1] - cy) * 0.02];
      const [A, B, C] = [g(P[a]), g(P[b]), g(P[c])]; ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.lineTo(C[0], C[1]); ctx.closePath(); ctx.clip();
      ctx.transform(...T); ctx.drawImage(source, 0, 0, sw, sh); ctx.restore();
    }
  }
  ctx.restore();
}

/** Webcam: abre el dispositivo y mantiene un cuadro listo para dibujar. */
export function createCamera() {
  const video = document.createElement('video'); video.muted = true; video.playsInline = true;
  let stream = null;
  return {
    video,
    get on() { return !!stream; },
    async devices() { const d = await navigator.mediaDevices.enumerateDevices(); return d.filter((x) => x.kind === 'videoinput'); },
    async start(deviceId) {
      this.stop();
      stream = await navigator.mediaDevices.getUserMedia({video: {deviceId: deviceId ? {exact: deviceId} : undefined, width: {ideal: 1920}, height: {ideal: 1080}}, audio: false});
      video.srcObject = stream; await video.play();
    },
    stop() { if (stream) for (const t of stream.getTracks()) t.stop(); stream = null; video.srcObject = null; },
    ready: () => video.readyState >= 2 && video.videoWidth > 0,
  };
}
