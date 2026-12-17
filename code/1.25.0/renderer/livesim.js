/**
 * Simulación en vivo: una ventanita sobre la mesa que reproduce sola, en bucle, cómo hará el láser el trabajo
 * de la hoja actual (grabado línea por línea, marcado y corte por trayectoria, viajes sin láser).
 * Se regenera sola cuando cambias algo. Es solo dibujo: nunca habla con la máquina.
 */
import {buildTimeline} from './preview.js';

const COLORS = {raster: '#17181b', engrave: '#2f5bff', cut: '#ff2b2b'};
const LOOP_SECONDS = 28;          // en «Auto», el trabajo completo se ve en ~28 s
const DEBOUNCE = 900;

export function createLiveSim({host, build, settings, save, canRun = () => true, onExpand, fmtTime, icon = () => '', live = () => null}) {
  const cfg = () => (settings().liveSim ||= {open: true, speed: 'auto'});
  const wrap = document.createElement('div');
  wrap.className = 'lsim';
  wrap.innerHTML = `
    <div class="lsim-head" title="Arrastra para mover">
      <span class="lsim-dot" title="En vivo: se actualiza sola cuando cambias algo"></span><b>Simulación</b>
      <span class="lsim-sp"></span>
      <button class="lsim-btn" data-a="play" title="Pausa / reproducir (la máquina no se mueve)"></button>
      <select class="lsim-speed" data-a="speed" title="Velocidad de la simulación">
        <option value="auto">Auto</option><option value="1">×1</option><option value="10">×10</option><option value="50">×50</option><option value="200">×200</option>
      </select>
      <button class="lsim-btn" data-a="travel" title="Mostrar u ocultar los viajes sin láser"></button>
      <button class="lsim-btn" data-a="expand" title="Abrir en grande"></button>
      <button class="lsim-btn" data-a="min" title="Ocultar (queda un botón para volver a abrirla)"></button>
    </div>
    <div class="lsim-body"><canvas></canvas><div class="lsim-msg" hidden></div></div>
    <div class="lsim-foot">
      <input type="range" min="0" max="1000" value="0" data-a="seek" aria-label="Avance de la simulación">
      <div class="lsim-info"><span data-a="op">—</span><span data-a="time"></span></div>
    </div>`;
  const pill = document.createElement('button');
  pill.className = 'lsim-pill'; pill.title = 'Mostrar la simulación del trabajo';
  host.append(wrap, pill);
  const q = (a) => wrap.querySelector(`[data-a=${a}]`);
  const cv = wrap.querySelector('canvas'), ctx = cv.getContext('2d'), msgEl = wrap.querySelector('.lsim-msg');
  q('play').innerHTML = icon('pause'); q('expand').innerHTML = icon('maximize-2'); q('min').innerHTML = icon('minus'); q('travel').innerHTML = icon('route');
  pill.innerHTML = `${icon('play')}<span>Simulación</span><small></small>`;

  let sim = null;            // {job, segs, total, k (seg reales por seg de línea de tiempo), bounds, bed, rasters}
  let now = 0, playing = cfg().paused !== true, last = 0, raf = 0, timer = 0, gen = 0, holdUntil = 0;
  let ghost = null, done = null, doneUpTo = 0, view = null;
  q('speed').value = cfg().speed || 'auto';
  const showTravel = () => cfg().travel !== false;
  q('travel').classList.toggle('on', showTravel());

  /* ---------------------------------------------------------- abrir / ocultar */
  function paintOpen() {
    const open = cfg().open !== false, ok = canRun();
    wrap.hidden = !open || !ok; pill.hidden = open || !ok;
    if (sim) pill.querySelector('small').textContent = fmtTime(sim.realTotal);
    if (!wrap.hidden) { size(); kick(); } else stop();
  }
  q('min').onclick = () => { cfg().open = false; save(); paintOpen(); };
  pill.onclick = () => { cfg().open = true; save(); paintOpen(); schedule(0); };
  q('expand').onclick = () => sim && onExpand?.(sim.job, sim.analysis, sim.bed);
  q('speed').onchange = () => { cfg().speed = q('speed').value; save(); };
  q('travel').onclick = () => { cfg().travel = !showTravel(); save(); q('travel').classList.toggle('on', showTravel()); rebuildLayers(); draw(); };
  q('play').onclick = () => { playing = !playing; cfg().paused = !playing; save(); paintPlay(); if (playing) { if (now >= (sim?.total || 0)) seek(0); kick(); } };
  q('seek').oninput = () => { if (!sim) return; seek(Number(q('seek').value) / 1000 * sim.total); holdUntil = 0; };
  const paintPlay = () => { q('play').innerHTML = icon(playing ? 'pause' : 'play'); };
  paintPlay();

  // Mover la ventana arrastrando la barra; se guarda la posición.
  { const head = wrap.querySelector('.lsim-head'); let d = null;
    head.addEventListener('pointerdown', (e) => { if (e.target.closest('button,select')) return; const r = wrap.getBoundingClientRect(), h = host.getBoundingClientRect(); d = {x: e.clientX, y: e.clientY, l: r.left - h.left, t: r.top - h.top}; head.setPointerCapture(e.pointerId); });
    head.addEventListener('pointermove', (e) => { if (!d) return; place(d.l + e.clientX - d.x, d.t + e.clientY - d.y); });
    head.addEventListener('pointerup', () => { if (!d) return; d = null; const r = wrap.getBoundingClientRect(), h = host.getBoundingClientRect(); cfg().pos = [r.left - h.left, r.top - h.top]; save(); });
  }
  function place(l, t) {
    const h = host.getBoundingClientRect(), w = wrap.offsetWidth, hh = wrap.offsetHeight;
    wrap.style.left = Math.max(4, Math.min(h.width - w - 4, l)) + 'px'; wrap.style.top = Math.max(4, Math.min(h.height - hh - 4, t)) + 'px'; wrap.style.right = 'auto'; wrap.style.bottom = 'auto';
  }
  const restorePos = () => { const p = cfg().pos; if (p && host.clientWidth) place(p[0], p[1]); };
  if (cfg().w) wrap.style.width = cfg().w + 'px';
  const ro = new ResizeObserver(() => { if (wrap.hidden) return; size(); if (wrap.offsetWidth && Math.abs(wrap.offsetWidth - (cfg().w || 0)) > 2) { cfg().w = wrap.offsetWidth; clearTimeout(ro.t); ro.t = setTimeout(save, 400); } });
  ro.observe(wrap);
  new ResizeObserver(restorePos).observe(host);

  /* ---------------------------------------------------------- regenerar */
  // Durante un trabajo real la ventanita sigue al láser (avance estimado por tiempo) en vez de repetir la simulación.
  let following = null;
  async function follow(L) {
    if (following === L.job) return;
    following = L.job; const g = ++gen;
    const tl = buildTimeline(L.job, L.job.analysis || null);
    if (!tl.segs.length) return;
    const realTotal = L.job.summarySeconds || tl.total;
    const s2 = {job: L.job, analysis: L.job.analysis, bed: settings().bed || sim?.bed || {width: 400, height: 400}, segs: tl.segs, total: tl.total, realTotal, k: realTotal / Math.max(1e-6, tl.total), rasters: new Map(), live: true};
    await prepareRasters(s2);
    if (g !== gen) return;
    s2.bounds = boundsOf(s2.segs, s2.bed); sim = s2; message(''); size();
    wrap.classList.add('following'); wrap.querySelector('.lsim-head b').textContent = 'Trabajo en curso';
  }
  function unfollow() { if (!following) return; following = null; wrap.classList.remove('following'); wrap.querySelector('.lsim-head b').textContent = 'Simulación'; schedule(0); }
  setInterval(() => {
    const L = live();
    if (L && cfg().open !== false && canRun()) { follow(L); if (sim?.live) { now = L.frac * sim.total; draw(); q('op').textContent = (L.paused ? 'En pausa · ' : '') + q('op').textContent; } }
    else if (!L && following) unfollow();
  }, 700);
  function schedule(delay = DEBOUNCE) {
    clearTimeout(timer);
    if (following) return; // mientras trabaja la máquina no se cambia lo que se muestra
    if (cfg().open === false || !canRun()) {
      paintOpen();
      // Aunque la ventanita esté oculta, se arma el trabajo (sin dibujarlo) para corregir el tiempo estimado.
      if (canRun()) timer = setTimeout(() => { build().catch(() => {}); }, delay);
      return;
    }
    timer = setTimeout(regen, delay);
  }
  async function regen() {
    const g = ++gen;
    if (wrap.hidden && cfg().open !== false) paintOpen();
    if (!canRun()) return;
    let r;
    try { r = await build(); }
    catch (e) { if (g === gen) { sim = null; message(e.message); } return; }
    if (g !== gen || following) return;
    if (!r) { sim = null; message('Agrega diseños a la hoja y aquí verás cómo los hará el láser.'); return; }
    const {job, analysis, bed} = r;
    const tl = buildTimeline(job, analysis);
    if (!tl.segs.length) { sim = null; message('No hay nada que grabar ni cortar en esta hoja.'); return; }
    const realTotal = analysis?.seconds || tl.total;
    sim = {job, analysis, bed, segs: tl.segs, total: tl.total, realTotal, k: realTotal / Math.max(1e-6, tl.total), rasters: new Map()};
    await prepareRasters(sim);
    if (g !== gen) return;
    sim.bounds = boundsOf(sim.segs, bed);
    message('');
    pill.querySelector('small').textContent = fmtTime(realTotal);
    // Arranca desde el principio, como si le dieras «Iniciar».
    now = 0; holdUntil = 0; size(); kick();
  }
  function message(t) { msgEl.hidden = !t; msgEl.textContent = t || ''; if (t) { stop(); clear(); q('op').textContent = '—'; q('time').textContent = ''; q('seek').value = '0'; } }

  /** Raster: decodifica el PNG (resolución de vista previa) y calcula dónde empieza y termina cada línea. */
  async function prepareRasters(s) {
    for (const seg of s.segs) {
      if (!seg.raster || s.rasters.has(seg.raster.png)) continue;
      const img = new Image(); img.src = 'data:image/png;base64,' + seg.raster.png;
      try { await img.decode(); } catch { continue; }
      // Grabados enormes (trabajo real en curso) se reducen: en la ventanita no se nota y ahorra memoria.
      const sc = Math.min(1, Math.sqrt(1.2e6 / (img.naturalWidth * img.naturalHeight)));
      const W = Math.max(1, Math.round(img.naturalWidth * sc)), H = Math.max(1, Math.round(img.naturalHeight * sc)), c = document.createElement('canvas'); c.width = W; c.height = H;
      const cx = c.getContext('2d', {willReadFrequently: true}); cx.fillStyle = '#fff'; cx.fillRect(0, 0, W, H); cx.imageSmoothingEnabled = sc < 1; cx.drawImage(img, 0, 0, W, H);
      const d = cx.getImageData(0, 0, W, H).data, rows = [];
      // Imagen para pintar: transparente donde no se quema (así se ve el material y lo ya hecho debajo).
      const ink = cx.createImageData(W, H);
      for (let y = 0; y < H; y++) {
        let a = -1, b = -1;
        for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (d[i] < 128) { if (a < 0) a = x; b = x; ink.data[i] = 23; ink.data[i + 1] = 24; ink.data[i + 2] = 27; ink.data[i + 3] = 255; } }
        if (a >= 0) rows.push({y, a, b: b + 1});
      }
      cx.putImageData(ink, 0, 0);
      // Tiempo de cada línea ∝ su largo (más el cambio de línea); las líneas vacías se saltan.
      let acc = 0; const cum = rows.map((r) => (acc += (r.b - r.a) + W * 0.04));
      s.rasters.set(seg.raster.png, {img: c, W, H, rows, cum, sum: acc || 1});
    }
  }
  function boundsOf(segs, bed) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
    for (const s of segs) {
      if (s.kind === 'travel') continue;
      if (s.raster) { add(s.raster.x, s.raster.y); add(s.raster.x + s.raster.w, s.raster.y + s.raster.h); }
      else for (const [x, y] of s.path || []) add(x, y);
    }
    if (!(x1 > x0)) return {x: 0, y: 0, w: bed.width, h: bed.height};
    add(0, 0); // Home: así se ve de dónde sale el cabezal
    const m = Math.max(x1 - x0, y1 - y0) * 0.04 + 2;
    return {x: Math.max(0, x0 - m), y: Math.max(0, y0 - m), w: Math.min(bed.width, x1 + m) - Math.max(0, x0 - m), h: Math.min(bed.height, y1 + m) - Math.max(0, y0 - m)};
  }

  /* ---------------------------------------------------------- dibujo */
  function size() {
    const r = cv.getBoundingClientRect(), k = devicePixelRatio || 1;
    if (!r.width || !r.height) return;
    const W = Math.round(r.width * k), H = Math.round(r.height * k);
    if (cv.width !== W || cv.height !== H || !view) { cv.width = W; cv.height = H; }
    if (!sim) { clear(); return; }
    const b = sim.bounds, pad = 8 * k, z = Math.min((W - 2 * pad) / b.w, (H - 2 * pad) / b.h);
    view = {z, ox: (W - b.w * z) / 2 - b.x * z, oy: (H - b.h * z) / 2 - b.y * z, W, H, k};
    rebuildLayers(); draw();
  }
  const layer = () => { const c = document.createElement('canvas'); c.width = view.W; c.height = view.H; const x = c.getContext('2d'); x.setTransform(view.z, 0, 0, view.z, view.ox, view.oy); return [c, x]; };
  function rebuildLayers() {
    if (!sim || !view) return;
    const px = 1 / view.z;
    // Fondo: material (la cama completa en tono oscuro y la zona del trabajo en tono madera) + fantasma del trabajo.
    const [g, gx] = layer();
    gx.fillStyle = '#20242c'; gx.fillRect(0, 0, sim.bed.width, sim.bed.height);
    gx.fillStyle = '#ece4d4'; gx.fillRect(sim.bounds.x, sim.bounds.y, sim.bounds.w, sim.bounds.h);
    gx.globalAlpha = 0.16;
    for (const s of sim.segs) {
      if (s.path) { gx.strokeStyle = COLORS[s.kind]; gx.lineWidth = 1.2 * px; poly(gx, s.path); }
      else if (s.raster) { const R = sim.rasters.get(s.raster.png); if (R) { gx.imageSmoothingEnabled = true; gx.drawImage(R.img, s.raster.x, s.raster.y, s.raster.w, s.raster.h); } }
    }
    gx.globalAlpha = 1;
    // Home.
    gx.fillStyle = '#4c8dff'; gx.beginPath(); gx.arc(0, 0, 3 * px, 0, Math.PI * 2); gx.fill();
    ghost = g;
    [done] = layer(); doneUpTo = 0; paintDone(now);
  }
  /** Lo ya terminado se pinta una sola vez en su propia capa (rápido aunque haya cientos de piezas). */
  function paintDone(t) {
    const x = done.getContext('2d'), px = 1 / view.z;
    if (t < (sim.segs[doneUpTo - 1]?.t1 ?? 0)) { x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, view.W, view.H); doneUpTo = 0; }
    x.setTransform(view.z, 0, 0, view.z, view.ox, view.oy);
    while (doneUpTo < sim.segs.length && sim.segs[doneUpTo].t1 <= t) { full(x, sim.segs[doneUpTo], px); doneUpTo++; }
  }
  function full(x, s, px) {
    if (s.kind === 'travel') { if (showTravel()) { x.strokeStyle = 'rgba(70,90,120,.55)'; x.lineWidth = px; x.setLineDash([3 * px, 3 * px]); poly(x, [s.from, s.to]); x.setLineDash([]); } return; }
    if (s.raster) { const R = sim.rasters.get(s.raster.png); if (R) { x.imageSmoothingEnabled = true; x.drawImage(R.img, s.raster.x, s.raster.y, s.raster.w, s.raster.h); } return; }
    x.strokeStyle = COLORS[s.kind]; x.lineWidth = (s.kind === 'cut' ? 1.8 : 1.5) * px; poly(x, s.path);
  }
  function clear() { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#15181e'; ctx.fillRect(0, 0, cv.width, cv.height); }
  function draw() {
    if (!sim || !view) return;
    paintDone(now);
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#15181e'; ctx.fillRect(0, 0, view.W, view.H);
    ctx.drawImage(ghost, 0, 0); ctx.drawImage(done, 0, 0);
    ctx.setTransform(view.z, 0, 0, view.z, view.ox, view.oy);
    const px = 1 / view.z, s = sim.segs[doneUpTo];
    let head = s ? (s.from || s.path?.[0] || [s.raster?.x || 0, s.raster?.y || 0]) : lastPoint();
    let laser = false;
    if (s && now >= s.t0) {
      const f = Math.min(1, (now - s.t0) / Math.max(1e-9, s.t1 - s.t0));
      if (s.kind === 'travel') { head = lerp(s.from, s.to, f); if (showTravel()) { ctx.strokeStyle = 'rgba(70,90,120,.7)'; ctx.lineWidth = px; ctx.setLineDash([3 * px, 3 * px]); poly(ctx, [s.from, head]); ctx.setLineDash([]); } }
      else if (s.raster) { head = rasterPartial(s, f); laser = true; }
      else { ctx.strokeStyle = COLORS[s.kind]; ctx.lineWidth = (s.kind === 'cut' ? 1.8 : 1.5) * px; head = partial(ctx, s.path, s.len * f); laser = true; }
    }
    // Cabezal: punto con halo; brilla cuando el láser está encendido.
    ctx.fillStyle = laser ? '#ffb347' : '#ff6a3d';
    if (laser) { ctx.shadowColor = '#ff8a2a'; ctx.shadowBlur = 14 * view.k; }
    ctx.beginPath(); ctx.arc(head[0], head[1], 3.2 * px * view.k, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,106,61,.6)'; ctx.lineWidth = px * view.k; ctx.beginPath(); ctx.arc(head[0], head[1], 7 * px * view.k, 0, Math.PI * 2); ctx.stroke();
    // Textos.
    const cur = s && now >= s.t0 ? s : null;
    q('op').textContent = now >= sim.total ? 'Terminado ✓' : !cur ? 'Listo para empezar' : cur.kind === 'travel' ? 'Moviéndose sin láser' : `${cur.name}${cur.pass ? ` · pasada ${cur.pass + 1}` : ''}`;
    q('time').textContent = `${fmtTime(now * sim.k)} / ${fmtTime(sim.realTotal)}`;
    q('seek').value = String(Math.round(now / Math.max(sim.total, 1e-9) * 1000));
  }
  function lastPoint() { const l = sim.segs.at(-1); return l?.to || l?.path?.at(-1) || [0, 0]; }
  function rasterPartial(s, f) {
    const R = sim.rasters.get(s.raster.png), r = s.raster;
    if (!R || !R.rows.length) return [r.x, r.y + r.h * f];
    const t = f * R.sum;
    let lo = 0, hi = R.rows.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (R.cum[m] < t) lo = m + 1; else hi = m; }
    const row = R.rows[lo], start = lo ? R.cum[lo - 1] : 0, g = Math.min(1, Math.max(0, (t - start) / Math.max(1e-9, R.cum[lo] - start)));
    const sx = r.w / R.W, sy = r.h / R.H;
    // Líneas ya hechas de esta operación (desde la primera hasta la anterior).
    ctx.imageSmoothingEnabled = true;
    if (row.y > 0) ctx.drawImage(R.img, 0, 0, R.W, row.y, r.x, r.y, r.w, row.y * sy);
    // Línea actual: va y viene (bidireccional).
    const ltr = lo % 2 === 0, a = row.a, b = row.b, cut = ltr ? a + (b - a) * g : b - (b - a) * g;
    const x0 = ltr ? a : cut, x1 = ltr ? cut : b;
    if (x1 > x0) ctx.drawImage(R.img, x0, row.y, x1 - x0, 1, r.x + x0 * sx, r.y + row.y * sy, (x1 - x0) * sx, sy);
    return [r.x + cut * sx, r.y + (row.y + 0.5) * sy];
  }
  const lerp = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  function poly(x, pts) { x.beginPath(); pts.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.stroke(); }
  function partial(x, pts, L) { x.beginPath(); x.moveTo(pts[0][0], pts[0][1]); let acc = 0, end = pts[0]; for (let i = 1; i < pts.length; i++) { const d = dist(pts[i - 1], pts[i]); if (acc + d >= L) { end = lerp(pts[i - 1], pts[i], d ? (L - acc) / d : 1); x.lineTo(end[0], end[1]); x.stroke(); return end; } acc += d; x.lineTo(pts[i][0], pts[i][1]); end = pts[i]; } x.stroke(); return end; }

  /* ---------------------------------------------------------- reproducción */
  function seek(t) { now = Math.max(0, Math.min(sim?.total || 0, t)); draw(); }
  function rate() { const v = q('speed').value; return v === 'auto' ? Math.max(1, sim.realTotal / LOOP_SECONDS) / sim.k : Number(v) / sim.k; }
  function stop() { cancelAnimationFrame(raf); raf = 0; last = 0; }
  function kick() { if (!raf && sim && !wrap.hidden) { last = 0; raf = requestAnimationFrame(tick); } }
  function tick(ts) {
    raf = 0;
    if (!sim || wrap.hidden || document.hidden || !host.offsetParent) { last = 0; return; }
    if (sim.live) { last = 0; return; }
    if (playing) {
      const dt = last ? Math.min(0.1, (ts - last) / 1000) : 0; last = ts;
      if (now >= sim.total) {
        // Al terminar se queda un momento mostrando el resultado y vuelve a empezar.
        if (!holdUntil) holdUntil = ts + 2500;
        else if (ts >= holdUntil) { holdUntil = 0; seek(0); }
      } else { now = Math.min(sim.total, now + dt * rate()); draw(); }
    } else { last = 0; return; } // en pausa no se gasta nada; «reproducir» la vuelve a arrancar
    raf = requestAnimationFrame(tick);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });

  paintOpen();
  return {schedule, refresh: paintOpen, get job() { return sim?.job || null; }};
}
