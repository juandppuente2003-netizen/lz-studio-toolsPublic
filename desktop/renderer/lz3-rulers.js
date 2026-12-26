/** Reglas fijas de la mesa (arriba y a la izquierda) para la interfaz «LZ Pro»: se mueven con el zoom y marcan el puntero y la selección. */
const S = 18;
export function createRulers(host) {
  const mk = (c) => { const e = document.createElement('canvas'); e.className = 'v3-ruler v3-only ' + c; e.setAttribute('aria-hidden', 'true'); host.append(e); return e; };
  const top = mk('rt'), left = mk('rl'), corner = document.createElement('div');
  corner.className = 'v3-ruler-corner v3-only'; corner.textContent = 'mm'; host.append(corner);
  let st = null, cur = null, raf = 0;
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  function one(cv, horiz) {
    const r = cv.getBoundingClientRect(); if (!r.width || !r.height || !st) return;
    const k = devicePixelRatio || 1, w = Math.round(r.width * k), h = Math.round(r.height * k);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const c = cv.getContext('2d'); c.setTransform(k, 0, 0, k, 0, 0);
    c.fillStyle = css('--panel'); c.fillRect(0, 0, r.width, r.height);
    const len = horiz ? r.width : r.height, off = horiz ? st.panX - S : st.panY - S, z = st.zoom;
    const bar = (a, b, color) => { c.fillStyle = color; horiz ? c.fillRect(a, 0, b - a, S) : c.fillRect(0, a, S, b - a); };
    if (st.sel) { const a = horiz ? st.sel.x : st.sel.y, d = horiz ? st.sel.width : st.sel.height; c.globalAlpha = .28; bar(off + a * z, off + (a + d) * z, css('--hi')); c.globalAlpha = 1; }
    // Paso de los números: el más chico que deja al menos 46 px entre ellos.
    const big = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((s) => s * z >= 46) || 1000, small = big / (big % 5 === 0 && big % 10 !== 0 ? 5 : 10);
    c.strokeStyle = css('--field'); c.fillStyle = css('--muted'); c.lineWidth = 1; c.font = '10px "Inter LZ", "Segoe UI", sans-serif'; c.textBaseline = 'top';
    const from = Math.floor(-off / z / small), to = Math.ceil((len - off) / z / small);
    c.beginPath();
    for (let i = from; i <= to; i++) {
      const p = Math.round(off + i * small * z) + .5, major = i % Math.round(big / small) === 0, mid = i % Math.round(big / small / 2) === 0, t = major ? S : mid ? 6 : 4;
      if (small * z < 3 && !major && !mid) continue;
      if (horiz) { c.moveTo(p, S); c.lineTo(p, S - t); } else { c.moveTo(S, p); c.lineTo(S - t, p); }
    }
    c.stroke();
    for (let i = Math.floor(-off / z / big); i <= (len - off) / z / big; i++) {
      const p = Math.round(off + i * big * z), t = String(+(i * big).toFixed(2));
      if (horiz) c.fillText(t, p + 3, 2); else { c.save(); c.translate(2, p - 3); c.rotate(-Math.PI / 2); c.fillText(t, 0, 0); c.restore(); }
    }
    if (cur) { const p = Math.round((horiz ? cur[0] : cur[1]) - S) + .5; c.strokeStyle = css('--hi'); c.beginPath(); if (horiz) { c.moveTo(p, 0); c.lineTo(p, S); } else { c.moveTo(0, p); c.lineTo(S, p); } c.stroke(); }
  }
  const draw = () => { raf = 0; if (!document.documentElement.classList.contains('v3')) return; one(top, true); one(left, false); };
  const ask = () => { if (!raf) raf = requestAnimationFrame(draw); };
  host.addEventListener('pointermove', (e) => { const r = host.getBoundingClientRect(); cur = [e.clientX - r.left, e.clientY - r.top]; ask(); });
  host.addEventListener('pointerleave', () => { cur = null; ask(); });
  return {update(s) { st = s; ask(); }};
}
