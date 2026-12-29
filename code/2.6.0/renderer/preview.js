/**
 * Vista previa del trabajo: reproduce en pantalla el orden real (grabado por líneas, marcado y corte por
 * trayectorias, viajes en vacío punteados) con una línea de tiempo. No toca la máquina.
 */
const TRAVEL = 100; // mm/s aproximados de los viajes sin láser
const COLORS = {raster: '#111111', engrave: '#1546ff', cut: '#e01010'};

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
        // Un grabado grande viaja en franjas: a cada franja le toca la parte de tiempo de sus líneas.
        const sib = job.operations.filter((x) => x.type === 'raster' && (op.sourceOp ? x.sourceOp === op.sourceOp : !x.sourceOp));
        const share = op.estSeconds !== undefined ? 1 : r.height / Math.max(1, sib.reduce((a, x) => a + x.raster.height * x.raster.step, 0) / r.step);
        // Tiempo de una pasada según la estimación de la operación (incluye las ida y vuelta de cada línea).
        const dur = Math.max(0.2, op.estSeconds ?? share * (src?.seconds || (w * h / (r.step * 0.0254) / op.speed)) / Math.max(1, src?.op.passes || 1));
        const travel = dist(at, [r.x, r.y]) / TRAVEL;
        if (travel > 0.01) { segs.push({kind: 'travel', from: at, to: [r.x, r.y], t0: t, t1: t + travel}); t += travel; }
        segs.push({kind, op: k, name: op.name, raster: {x: r.x, y: r.y, w, h, png: r.png}, t0: t, t1: t + dur, pass}); t += dur; at = [r.x, r.y + h];
      } else {
        for (const [pi, p] of op.paths.entries()) {
          const pts = p.points; if (!pts.length) continue;
          const travel = dist(at, pts[0]) / TRAVEL;
          if (travel > 0.001) { segs.push({kind: 'travel', from: at, to: pts[0], t0: t, t1: t + travel}); t += travel; }
          const ring = p.closed ? [...pts, pts[0]] : pts;
          let len = 0; for (let i = 1; i < ring.length; i++) len += dist(ring[i - 1], ring[i]);
          const dur = Math.max(0.01, len / op.speed);
          segs.push({kind, op: k, name: op.name, path: ring, len, pi, t0: t, t1: t + dur, pass}); t += dur; at = ring.at(-1);
        }
      }
    }
    if (op.pauseBefore) segs.find((s) => s.op === k && s.kind !== 'travel') && (segs.find((s) => s.op === k && s.kind !== 'travel').pause = true);
  });
  return {segs, total: t};
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function openPreview({job, analysis, bed, onClose, pick = null}) {
  const {segs, total} = buildTimeline(job, analysis);
  const wrap = document.createElement('div'); wrap.className = 'pv';
  wrap.innerHTML = `<div class="pv-bar"><b>Vista previa</b><span class="pv-sim">Simulación · el láser no se mueve</span><span class="pv-info"></span>
    <button class="btn" data-a="play">▶ Reproducir</button>
    <select data-a="speed"><option value="1">×1 (real)</option><option value="4">×4</option><option value="16" selected>×16</option><option value="64">×64</option><option value="256">×256</option></select>
    <label class="check small"><input type="checkbox" data-a="travel" checked> Ver viajes</label>
    <label class="check small" title="Número de cada trayectoria, donde entra el láser"><input type="checkbox" data-a="nums" checked> Ver orden</label>
    <button class="btn" data-a="end">Ver terminado</button>
    <span class="pv-zoom"><button class="btn icon" data-a="zout" title="Alejar (rueda del ratón)">−</button><span data-a="zlabel">100%</span><button class="btn icon" data-a="zin" title="Acercar (rueda del ratón)">+</button><button class="btn" data-a="zpiece" title="Encuadrar el trabajo">Pieza</button><button class="btn" data-a="zfit" title="Ver toda la cama (doble clic)">Cama</button></span>
    <button class="btn primary" data-a="close">Cerrar</button></div>
    <canvas class="pv-canvas"></canvas>
    <div class="pv-foot"><input type="range" min="0" max="1000" value="0" data-a="seek"><span class="pv-time"></span></div>
    <div class="pv-legend"><span><i style="background:${COLORS.raster}"></i>Grabado</span><span><i style="background:${COLORS.engrave}"></i>Marcado</span><span><i style="background:${COLORS.cut}"></i>Corte</span><span><i class="dash"></i>Viaje sin láser</span><span>El tiempo es aproximado (viajes a ${TRAVEL} mm/s).</span></div>`;
  if (pick) wrap.querySelector('[data-a=nums]').checked = false;
  if (pick) {
    // Continuar un trabajo: el usuario mueve la barra hasta donde de verdad llegó el láser en su material.
    wrap.classList.add('pv-pick');
    wrap.querySelector('.pv-bar b').textContent = pick.title || 'Continuar trabajo';
    const box = document.createElement('div'); box.className = 'pv-pickbar';
    box.innerHTML = `<p>${pick.note || ''}</p><div class="pv-pickrow"><button class="btn" data-a="m30">−30 s</button><button class="btn" data-a="m5">−5 s</button><button class="btn" data-a="p5">+5 s</button><button class="btn" data-a="p30">+30 s</button><span class="pv-pickinfo" data-a="pinfo"></span><button class="btn primary" data-a="pick">${pick.label || 'Continuar desde aquí'}</button></div>`;
    wrap.querySelector('.pv-foot').after(box);
  }
  document.body.append(wrap);
  const cv = wrap.querySelector('canvas'), ctx = cv.getContext('2d'), q = (a) => wrap.querySelector(`[data-a=${a}]`);
  const images = new Map();
  for (const s of segs) if (s.raster && !images.has(s.raster.png)) { const im = new Image(); im.onload = () => draw(); im.src = 'data:image/png;base64,' + s.raster.png; images.set(s.raster.png, im); }
  const starts = segs.filter((s) => s.path && s.pass === 0);
  { const sum = (f) => segs.filter(f).reduce((a, s) => a + (s.len ?? dist(s.from, s.to)), 0) / 1000, cut = sum((s) => s.kind === 'cut'), eng = sum((s) => s.kind === 'engrave'), tr = sum((s) => s.kind === 'travel');
    wrap.querySelector('.pv-legend').insertAdjacentHTML('beforeend', `<span class="pv-sum">${starts.length ? `${starts.length} trayectorias · ` : ''}${cut ? `corte ${cut.toFixed(2)} m · ` : ''}${eng ? `marcado ${eng.toFixed(2)} m · ` : ''}viajes ${tr.toFixed(2)} m</span>`); }
  let now = pick ? Math.max(0, Math.min(total, pick.t || 0)) : 0, playing = false, last = 0, raf = 0;
  const fmt = (s) => s < 60 ? `${s.toFixed(0)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
  function size() { const r = cv.getBoundingClientRect(), k = devicePixelRatio || 1; cv.width = r.width * k; cv.height = r.height * k; draw(); }
  // Zoom y desplazamiento: rueda = zoom donde está el puntero; arrastrar = mover; doble clic = ver todo.
  let vz = 1, vx = 0, vy = 0, pan = null;
  function base() { const k = devicePixelRatio || 1, W = cv.width, H = cv.height, pad = 30 * k, z0 = Math.min((W - 2 * pad) / bed.width, (H - 2 * pad) / bed.height); return {k, W, H, z0, ox0: (W - bed.width * z0) / 2, oy0: (H - bed.height * z0) / 2}; }
  function zoomAt(f, sx, sy) {
    const b = base(), nz = Math.min(40, Math.max(1, vz * f));
    if (sx === undefined) { sx = b.W / 2; sy = b.H / 2; }
    const mx = (sx - b.ox0 - vx) / (b.z0 * vz), my = (sy - b.oy0 - vy) / (b.z0 * vz);
    vz = nz; vx = sx - b.ox0 - mx * b.z0 * vz; vy = sy - b.oy0 - my * b.z0 * vz;
    if (vz === 1) { vx = 0; vy = 0; }
    q('zlabel').textContent = Math.round(vz * 100) + '%'; draw();
  }
  function draw() {
    const {W, H, z0, ox0, oy0, k: b0} = base();
    const z = z0 * vz, ox = ox0 + vx, oy = oy0 + vy;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = document.documentElement.classList.contains('v3') ? getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() : '#0b0e12'; ctx.fillRect(0, 0, W, H);
    ctx.setTransform(z, 0, 0, z, ox, oy);
    const px = 1 / z;
    ctx.fillStyle = '#ece6da'; ctx.fillRect(0, 0, bed.width, bed.height);
    ctx.strokeStyle = '#d6ccb8'; ctx.lineWidth = px; for (let x = 0; x <= bed.width; x += 50) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, bed.height); ctx.stroke(); } for (let y = 0; y <= bed.height; y += 50) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(bed.width, y); ctx.stroke(); }
    // Fantasma de todo el trabajo.
    ctx.globalAlpha = 0.22;
    for (const s of segs) { if (s.path) { ctx.strokeStyle = COLORS[s.kind]; ctx.lineWidth = 1.2 * px; line(s.path); } }
    ctx.globalAlpha = 1;
    let head = [0, 0], cur = null;
    for (const s of segs) {
      if (s.t0 > now) break;
      const f = Math.min(1, (now - s.t0) / Math.max(1e-6, s.t1 - s.t0));
      if (s.t0 <= now && now < s.t1) cur = s;
      if (s.kind === 'travel') { if (q('travel').checked) { ctx.strokeStyle = 'rgba(70,80,95,.6)'; ctx.lineWidth = px; ctx.setLineDash([3 * px, 3 * px]); line([s.from, lerp(s.from, s.to, f)]); ctx.setLineDash([]); } head = lerp(s.from, s.to, f); continue; }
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
      ctx.strokeStyle = COLORS[s.kind]; ctx.lineWidth = (s.kind === 'cut' ? 2 : 1.6) * px;
      head = partial(s.path, s.len * f);
    }
    if (q('nums').checked) {
      // Un número por trayectoria (primera pasada). Los que se encimarían a este zoom se omiten: acércate para verlos.
      const put = [], g = 17 * b0 * px; ctx.font = `600 ${10.5 * b0 * px}px "Inter LZ", "Segoe UI", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const [i, s] of starts.entries()) {
        const [x, y] = s.path[0]; if (put.some((o) => Math.abs(o[0] - x) < g && Math.abs(o[1] - y) < g)) continue; put.push([x, y]);
        const t = String(i + 1), h = 15 * b0 * px, w = Math.max(h, ctx.measureText(t).width + 7 * b0 * px);
        ctx.globalAlpha = s.t0 <= now ? 1 : .55; ctx.fillStyle = COLORS[s.kind]; ctx.beginPath(); ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2); ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = b0 * px; ctx.stroke(); ctx.fillStyle = '#fff'; ctx.fillText(t, x, y + .5 * b0 * px);
      }
      ctx.globalAlpha = 1;
    }
    // Cabezal.
    ctx.fillStyle = '#e2582c'; ctx.beginPath(); ctx.arc(head[0], head[1], 4 * px, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(226,88,44,.55)'; ctx.lineWidth = px; ctx.beginPath(); ctx.arc(head[0], head[1], 9 * px, 0, Math.PI * 2); ctx.stroke();
    { const kk = pick?.k || 1; wrap.querySelector('.pv-time').innerHTML = `<b>Faltan ${fmt(Math.max(0, total - now) * kk)}</b> · ${fmt(now * kk)} de ${fmt(total * kk)}`; }
    wrap.querySelector('.pv-info').textContent = cur ? `${cur.kind === 'travel' ? 'Moviéndose sin láser' : cur.name}${cur.pass ? ` · pasada ${cur.pass + 1}` : ''}${cur.pause ? ' · (aquí la M2 pausa para la perilla)' : ''}` : now >= total ? 'Terminado' : '';
    q('seek').value = String(Math.round(now / Math.max(total, 1e-6) * 1000));
    if (pick) q('pinfo').textContent = pick.describe ? pick.describe(now, cur) : '';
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
  q('travel').onchange = q('nums').onchange = draw;
  // Encuadrar el trabajo (lo que se quema), no toda la cama.
  q('zpiece').onclick = () => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const sg of segs) { if (sg.kind === 'travel') continue; const pts = sg.raster ? [[sg.raster.x, sg.raster.y], [sg.raster.x + sg.raster.w, sg.raster.y + sg.raster.h]] : sg.path || []; for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } }
    if (!(x1 > x0)) return;
    const b = base(), pad = 0.08, nz = Math.min(40, Math.max(1, Math.min(bed.width / ((x1 - x0) * (1 + 2 * pad)), bed.height / ((y1 - y0) * (1 + 2 * pad)))));
    vz = nz; const z = b.z0 * vz; vx = b.W / 2 - b.ox0 - ((x0 + x1) / 2) * z; vy = b.H / 2 - b.oy0 - ((y0 + y1) / 2) * z;
    q('zlabel').textContent = Math.round(vz * 100) + '%'; draw();
  };
  q('zin').onclick = () => zoomAt(1.5); q('zout').onclick = () => zoomAt(1 / 1.5); q('zfit').onclick = () => { vz = 1; vx = vy = 0; q('zlabel').textContent = '100%'; draw(); };
  const dprXY = (e) => { const r = cv.getBoundingClientRect(), k = devicePixelRatio || 1; return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; };
  cv.addEventListener('wheel', (e) => { e.preventDefault(); const [x, y] = dprXY(e); zoomAt(Math.exp(-e.deltaY * 0.0015), x, y); }, {passive: false});
  cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); pan = {x: e.clientX, y: e.clientY, vx, vy}; cv.style.cursor = 'grabbing'; });
  cv.addEventListener('pointermove', (e) => { if (!pan) return; const k = devicePixelRatio || 1; vx = pan.vx + (e.clientX - pan.x) * k; vy = pan.vy + (e.clientY - pan.y) * k; draw(); });
  const endPan = () => { pan = null; cv.style.cursor = 'grab'; };
  cv.addEventListener('pointerup', endPan); cv.addEventListener('pointercancel', endPan);
  cv.addEventListener('dblclick', () => q('zfit').click());
  cv.style.cursor = 'grab';
  const close = () => { playing = false; cancelAnimationFrame(raf); ro.disconnect(); wrap.remove(); window.removeEventListener('keydown', key, true); onClose?.(); };
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } if (e.key === ' ') { e.preventDefault(); q('play').click(); } if (e.key === '+' || e.key === '=') zoomAt(1.5); if (e.key === '-') zoomAt(1 / 1.5); if (e.key === '0') q('zfit').click(); };
  window.addEventListener('keydown', key, true);
  q('close').onclick = close;
  if (pick) {
    const step = (d) => { playing = false; q('play').textContent = '▶ Reproducir'; now = Math.max(0, Math.min(total, now + d / (pick.k || 1))); draw(); };
    q('m30').onclick = () => step(-30); q('m5').onclick = () => step(-5); q('p5').onclick = () => step(5); q('p30').onclick = () => step(30);
    q('pick').onclick = async () => { const t = now; const ok = await pick.onPick(t); if (ok !== false) close(); };
  }
  const ro = new ResizeObserver(size); ro.observe(cv);
  return {close, total, segs};
}
