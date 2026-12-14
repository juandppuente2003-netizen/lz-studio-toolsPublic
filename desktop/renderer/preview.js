/**
 * Vista previa del trabajo: reproduce en pantalla el orden real (grabado por líneas, marcado y corte por
 * trayectorias, viajes en vacío punteados) con una línea de tiempo. No toca la máquina.
 */
const TRAVEL = 100; // mm/s aproximados de los viajes sin láser
const COLORS = {raster: '#e8e8e8', engrave: '#4ea3ff', cut: '#ff4d5e'};

export function buildTimeline(job, analysis) {
  const segs = [];
  let t = 0, at = [0, 0];
  const raw = (analysis?.ops || []).filter((o) => o.op.enabled && !o.empty);
  job.operations.forEach((op, k) => {
    const kind = op.type === 'raster' ? 'raster' : /corte/i.test(op.name) ? 'cut' : 'engrave';
    for (let pass = 0; pass < op.passes; pass++) {
      if (op.type === 'raster') {
        const r = op.raster, w = r.width * r.step * 0.0254, h = r.height * r.step * 0.0254;
        const src = raw.find((o) => o.op.type === 'raster');
        // Tiempo de una pasada según la estimación de la operación (incluye las ida y vuelta de cada línea).
        const dur = Math.max(1, (src?.seconds || (w * h / (r.step * 0.0254) / op.speed)) / Math.max(1, src?.op.passes || 1) / (op.name.includes('pasada') ? 1 : 1));
        const travel = dist(at, [r.x, r.y]) / TRAVEL;
        if (travel > 0.01) { segs.push({kind: 'travel', from: at, to: [r.x, r.y], t0: t, t1: t + travel}); t += travel; }
        segs.push({kind, op: k, name: op.name, raster: {x: r.x, y: r.y, w, h, png: r.png}, t0: t, t1: t + dur, pass}); t += dur; at = [r.x, r.y + h];
      } else {
        for (const p of op.paths) {
          const pts = p.points; if (!pts.length) continue;
          const travel = dist(at, pts[0]) / TRAVEL;
          if (travel > 0.001) { segs.push({kind: 'travel', from: at, to: pts[0], t0: t, t1: t + travel}); t += travel; }
          const ring = p.closed ? [...pts, pts[0]] : pts;
          let len = 0; for (let i = 1; i < ring.length; i++) len += dist(ring[i - 1], ring[i]);
          const dur = Math.max(0.01, len / op.speed);
          segs.push({kind, op: k, name: op.name, path: ring, len, t0: t, t1: t + dur, pass}); t += dur; at = ring.at(-1);
        }
      }
    }
    if (op.pauseBefore) segs.find((s) => s.op === k && s.kind !== 'travel') && (segs.find((s) => s.op === k && s.kind !== 'travel').pause = true);
  });
  return {segs, total: t};
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function openPreview({job, analysis, bed, onClose}) {
  const {segs, total} = buildTimeline(job, analysis);
  const wrap = document.createElement('div'); wrap.className = 'pv';
  wrap.innerHTML = `<div class="pv-bar"><b>Vista previa del trabajo</b><span class="pv-info"></span>
    <button class="btn" data-a="play">▶ Reproducir</button>
    <select data-a="speed"><option value="1">×1 (real)</option><option value="4">×4</option><option value="16" selected>×16</option><option value="64">×64</option><option value="256">×256</option></select>
    <label class="check small"><input type="checkbox" data-a="travel" checked> Ver viajes</label>
    <button class="btn" data-a="end">Ver terminado</button><button class="btn primary" data-a="close">Cerrar</button></div>
    <canvas class="pv-canvas"></canvas>
    <div class="pv-foot"><input type="range" min="0" max="1000" value="0" data-a="seek"><span class="pv-time"></span></div>
    <div class="pv-legend"><span><i style="background:${COLORS.raster}"></i>Grabado</span><span><i style="background:${COLORS.engrave}"></i>Marcado</span><span><i style="background:${COLORS.cut}"></i>Corte</span><span><i class="dash"></i>Viaje sin láser</span><span>El tiempo es aproximado (viajes a ${TRAVEL} mm/s).</span></div>`;
  document.body.append(wrap);
  const cv = wrap.querySelector('canvas'), ctx = cv.getContext('2d'), q = (a) => wrap.querySelector(`[data-a=${a}]`);
  const images = new Map();
  for (const s of segs) if (s.raster && !images.has(s.raster.png)) { const im = new Image(); im.onload = () => draw(); im.src = 'data:image/png;base64,' + s.raster.png; images.set(s.raster.png, im); }
  let now = 0, playing = false, last = 0, raf = 0;
  const fmt = (s) => s < 60 ? `${s.toFixed(0)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
  function size() { const r = cv.getBoundingClientRect(), k = devicePixelRatio || 1; cv.width = r.width * k; cv.height = r.height * k; draw(); }
  function draw() {
    const k = devicePixelRatio || 1, W = cv.width, H = cv.height, pad = 30 * k;
    const z = Math.min((W - 2 * pad) / bed.width, (H - 2 * pad) / bed.height), ox = (W - bed.width * z) / 2, oy = (H - bed.height * z) / 2;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#0b0e12'; ctx.fillRect(0, 0, W, H);
    ctx.setTransform(z, 0, 0, z, ox, oy);
    const px = 1 / z;
    ctx.fillStyle = '#2a2219'; ctx.fillRect(0, 0, bed.width, bed.height);
    ctx.strokeStyle = '#3a3226'; ctx.lineWidth = px; for (let x = 0; x <= bed.width; x += 50) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, bed.height); ctx.stroke(); } for (let y = 0; y <= bed.height; y += 50) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(bed.width, y); ctx.stroke(); }
    // Fantasma de todo el trabajo.
    ctx.globalAlpha = 0.18;
    for (const s of segs) { if (s.path) { ctx.strokeStyle = COLORS[s.kind]; ctx.lineWidth = 1.2 * px; line(s.path); } }
    ctx.globalAlpha = 1;
    let head = [0, 0], cur = null;
    for (const s of segs) {
      if (s.t0 > now) break;
      const f = Math.min(1, (now - s.t0) / Math.max(1e-6, s.t1 - s.t0));
      if (s.t0 <= now && now < s.t1) cur = s;
      if (s.kind === 'travel') { if (q('travel').checked) { ctx.strokeStyle = 'rgba(140,151,165,.6)'; ctx.lineWidth = px; ctx.setLineDash([3 * px, 3 * px]); line([s.from, lerp(s.from, s.to, f)]); ctx.setLineDash([]); } head = lerp(s.from, s.to, f); continue; }
      if (s.raster) {
        const im = images.get(s.raster.png), r = s.raster;
        if (im?.complete && im.naturalWidth) {
          ctx.save(); ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h * f); ctx.clip();
          // El PNG es 1 bit: negro = quemar. Se dibuja oscuro sobre el material.
          ctx.globalCompositeOperation = 'multiply'; ctx.imageSmoothingEnabled = false; ctx.drawImage(im, r.x, r.y, r.w, r.h); ctx.restore();
        }
        head = [r.x + (Math.floor(f * 200) % 2 ? r.w : 0), r.y + r.h * f];
        continue;
      }
      ctx.strokeStyle = COLORS[s.kind]; ctx.lineWidth = (s.kind === 'cut' ? 1.6 : 1.2) * px;
      head = partial(s.path, s.len * f);
    }
    // Cabezal.
    ctx.fillStyle = '#ffd78a'; ctx.beginPath(); ctx.arc(head[0], head[1], 4 * px, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,215,138,.5)'; ctx.lineWidth = px; ctx.beginPath(); ctx.arc(head[0], head[1], 9 * px, 0, Math.PI * 2); ctx.stroke();
    wrap.querySelector('.pv-time').textContent = `${fmt(now)} de ${fmt(total)}`;
    wrap.querySelector('.pv-info').textContent = cur ? `${cur.kind === 'travel' ? 'Moviéndose sin láser' : cur.name}${cur.pass ? ` · pasada ${cur.pass + 1}` : ''}${cur.pause ? ' · (aquí la M2 pausa para la perilla)' : ''}` : now >= total ? 'Terminado' : '';
    q('seek').value = String(Math.round(now / Math.max(total, 1e-6) * 1000));
    function line(pts) { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke(); }
    function partial(pts, L) { ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); let acc = 0, end = pts[0]; for (let i = 1; i < pts.length; i++) { const d = dist(pts[i - 1], pts[i]); if (acc + d >= L) { end = lerp(pts[i - 1], pts[i], d ? (L - acc) / d : 1); ctx.lineTo(end[0], end[1]); ctx.stroke(); return end; } acc += d; ctx.lineTo(pts[i][0], pts[i][1]); end = pts[i]; } ctx.stroke(); return end; }
  }
  const lerp = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  function tick(ts) {
    if (!playing) return;
    const dt = last ? (ts - last) / 1000 : 0; last = ts;
    now = Math.min(total, now + dt * Number(q('speed').value));
    draw();
    if (now >= total) { playing = false; q('play').textContent = '▶ Reproducir'; return; }
    raf = requestAnimationFrame(tick);
  }
  q('play').onclick = () => { playing = !playing; if (now >= total) now = 0; q('play').textContent = playing ? '❚❚ Pausa' : '▶ Reproducir'; last = 0; if (playing) raf = requestAnimationFrame(tick); };
  q('end').onclick = () => { playing = false; now = total; q('play').textContent = '▶ Reproducir'; draw(); };
  q('seek').oninput = () => { now = Number(q('seek').value) / 1000 * total; draw(); };
  q('travel').onchange = draw;
  const close = () => { playing = false; cancelAnimationFrame(raf); ro.disconnect(); wrap.remove(); window.removeEventListener('keydown', key, true); onClose?.(); };
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } if (e.key === ' ') { e.preventDefault(); q('play').click(); } };
  window.addEventListener('keydown', key, true);
  q('close').onclick = close;
  const ro = new ResizeObserver(size); ro.observe(cv);
  return {close, total, segs};
}
