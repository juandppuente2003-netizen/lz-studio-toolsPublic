/**
 * Vista del material: la hoja se dibuja como madera, piel, acrílico o cartón, y lo que se graba se ve
 * tostado / grabado como sale de verdad. Es solo dibujo (no cambia lo que se manda a la máquina).
 */
export const LOOKS = {
  plano: {label: 'Plano'},
  madera: {label: 'Madera / MDF', burn: '#3b2412', burnAlpha: 0.88, imgMode: 'multiply'},
  piel: {label: 'Piel', burn: '#24140b', burnAlpha: 0.82, imgMode: 'multiply'},
  acrilico: {label: 'Acrílico negro', burn: '#e9e9ea', burnAlpha: 0.78, imgMode: 'screen', dark: true},
  carton: {label: 'Cartón / papel kraft', burn: '#3a2613', burnAlpha: 0.85, imgMode: 'multiply'},
};
const TEX = new Map();
/** Patrón de la textura en milímetros (cada píxel = 0.25 mm). */
export function texturePattern(ctx, kind) {
  if (!LOOKS[kind] || kind === 'plano') return null;
  let c = TEX.get(kind);
  if (!c) { c = makeTexture(kind); TEX.set(kind, c); }
  const p = ctx.createPattern(c, 'repeat');
  p.setTransform(new DOMMatrix().scaleSelf(0.25, 0.25));
  return p;
}
function rand(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function makeTexture(kind) {
  const S = 512, c = document.createElement('canvas'); c.width = S; c.height = S;
  const x = c.getContext('2d'), r = rand(kind.length * 7919);
  const noise = (amt, alpha = 1) => {
    const d = x.getImageData(0, 0, S, S), a = d.data;
    for (let i = 0; i < a.length; i += 4) { const n = (r() - 0.5) * amt; a[i] += n; a[i + 1] += n; a[i + 2] += n * alpha; }
    x.putImageData(d, 0, 0);
  };
  if (kind === 'madera') {
    x.fillStyle = '#d8b07a'; x.fillRect(0, 0, S, S);
    // Vetas: líneas onduladas horizontales de distinto tono (la textura se repite sin cortes).
    for (let k = 0; k < 70; k++) {
      const y0 = r() * S, amp = 2 + r() * 6, f = (1 + Math.floor(r() * 3)) * Math.PI * 2 / S, ph = r() * 6.28, w = 0.6 + r() * 2.2;
      x.strokeStyle = r() < 0.6 ? `rgba(140,90,45,${0.12 + r() * 0.22})` : `rgba(240,205,150,${0.1 + r() * 0.2})`; x.lineWidth = w;
      for (const dy of [-S, 0, S]) { x.beginPath(); for (let px = 0; px <= S; px += 4) { const y = y0 + dy + Math.sin(px * f + ph) * amp; px ? x.lineTo(px, y) : x.moveTo(px, y); } x.stroke(); }
    }
    noise(14, 0.8);
  } else if (kind === 'piel') {
    x.fillStyle = '#8b5a36'; x.fillRect(0, 0, S, S);
    for (let k = 0; k < 900; k++) { const px = r() * S, py = r() * S, rr = 2 + r() * 7; x.fillStyle = r() < 0.5 ? `rgba(60,35,18,${0.06 + r() * 0.08})` : `rgba(175,120,80,${0.05 + r() * 0.08})`; x.beginPath(); x.arc(px, py, rr, 0, 7); x.fill(); }
    noise(22, 0.9);
  } else if (kind === 'acrilico') {
    x.fillStyle = '#121214'; x.fillRect(0, 0, S, S);
    const g = x.createLinearGradient(0, 0, S, S); g.addColorStop(0, 'rgba(255,255,255,.05)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(255,255,255,.04)');
    x.fillStyle = g; x.fillRect(0, 0, S, S); noise(4);
  } else if (kind === 'carton') {
    x.fillStyle = '#c4a072'; x.fillRect(0, 0, S, S);
    for (let k = 0; k < 1400; k++) { const px = r() * S, py = r() * S, l = 3 + r() * 10, a = r() * 6.28; x.strokeStyle = `rgba(${r() < 0.5 ? '120,85,45' : '215,185,140'},${0.15 + r() * 0.2})`; x.lineWidth = 0.6; x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke(); }
    noise(16, 0.8);
  }
  return c;
}
/** Tono del grabado según el material (negro del archivo = quemado). */
export function burnColor(kind) { return LOOKS[kind]?.burn || null; }
/** Elige la vista según el material de la biblioteca (si no se eligió una a mano). */
export function lookForMaterial(mat) {
  if (!mat) return 'plano';
  const t = `${mat.category || ''} ${mat.name || ''}`.toLowerCase();
  if (/acr[ií]lico/.test(t)) return 'acrilico';
  if (/piel|cuero|textil|tela/.test(t)) return 'piel';
  if (/cart[oó]n|papel|kraft/.test(t)) return 'carton';
  if (/madera|mdf|triplay|pino|bamb/.test(t)) return 'madera';
  return 'plano';
}
