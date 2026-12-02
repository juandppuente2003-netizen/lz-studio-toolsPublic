// LZ Studio Tools · marca en las descargas (Gorras 3D y Gorra de frente).
// Pastilla oscura semitransparente con el logo LZ Studio y un texto opcional (cliente, precio…).
const KEY = 'lz-mark-v1';
export function markSettings() {
  try { return { on: true, text: '', ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { on: true, text: '' }; }
}
export function saveMarkSettings(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* sin almacenamiento */ } }

let logo = null;
export function loadMarkLogo() {
  if (logo) return logo;
  logo = new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = 'assets/lz-studio-white.svg'; });
  return logo;
}
loadMarkLogo();
let ready = null; loadMarkLogo().then(i => { ready = i; });

/** Dibuja la marca abajo a la derecha. Síncrono (usa el logo ya cargado) para poder usarse en cada cuadro de video. */
export function drawMark(ctx, W, H, s = markSettings()) {
  if (!s.on) return;
  const u = Math.max(W, H) / 1000, pad = 14 * u, lh = 34 * u, text = (s.text || '').trim();
  ctx.save();
  ctx.font = `600 ${15 * u}px system-ui, -apple-system, Segoe UI, sans-serif`;
  const tw = text ? ctx.measureText(text).width + 14 * u : 0;
  const lw = ready ? lh * (ready.naturalWidth / ready.naturalHeight || 1.46) : 0;
  const bw = pad * 2 + lw + tw, bh = lh + pad * 1.2, x = W - bw - 18 * u, y = H - bh - 18 * u, r = bh / 2;
  ctx.fillStyle = 'rgba(8,10,12,.62)';
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + bw, y, x + bw, y + bh, r); ctx.arcTo(x + bw, y + bh, x, y + bh, r); ctx.arcTo(x, y + bh, x, y, r); ctx.arcTo(x, y, x + bw, y, r); ctx.closePath(); ctx.fill();
  if (ready) ctx.drawImage(ready, x + pad, y + (bh - lh) / 2, lw, lh);
  if (text) { ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(text, x + pad + lw + 12 * u, y + bh / 2 + u); }
  ctx.restore();
}

/** Controles: casilla y texto, enlazados a la configuración guardada. */
export function bindMarkControls(checkbox, input, onChange = () => {}) {
  const s = markSettings(); checkbox.checked = s.on; input.value = s.text; input.disabled = !s.on;
  const sync = () => { const v = { on: checkbox.checked, text: input.value.slice(0, 60) }; input.disabled = !v.on; saveMarkSettings(v); onChange(v); };
  checkbox.onchange = sync; input.oninput = sync;
}
