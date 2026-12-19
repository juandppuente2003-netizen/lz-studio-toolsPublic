/**
 * Apartados de la web dentro de la app (Box, Gorras 3D, Termos 3D, Mockups, DTF) y actualizaciones.
 * Los apartados se cargan en vivo desde lzstudiotools.com; cada uno conserva su estado al cambiar.
 */
const $ = (id) => document.getElementById(id);
const PARTITION = 'persist:lzsite';

let sendArmed = 0;
/* ---------------------------------------------------------------- herramientas con el estilo de la app
   La web no se cambia: dentro de la app se le pone la paleta grafito y naranja cobre, se quita «Mi cuenta»
   (en la app no hay cuenta) y en Box se quita «Operar máquina» (para eso está el Acomodo con la K40 conectada). */
const THEME_CSS = `
.account-link, .lz-acc-label, a[href$="account.html"], a[href*="account.html?"], .lz-account, #accountMenu, [data-account-nav] { display: none !important; }
.workshop-tab[data-space=operate], .workshop-live, .neo-live-bar, .workshop-machine-bar, #sendEngrave { display: none !important; }
body.workshop .lz-top-nav.lz-appbar { display: none !important; }
.lz-mainnav a[href="../index.html"], .lz-mainnav a[href="index.html"]:not([aria-current]) { display: none !important; }
a.lz-logo { pointer-events: none !important; }
:focus-visible { outline: 2px solid #91cdff !important; outline-offset: 2px !important; }
.lz-appbar:after { background: linear-gradient(90deg, #ff793d, #ff9566) !important; opacity: .5 !important; }
::selection { background: rgba(255,121,61,.35); }
`;
// Cambia los colores de las hojas de estilo de la página (y los que se carguen después) a la paleta de la app.
const RECOLOR_JS = `(() => {
  const MAP = [['030405','101318'],['06080b','101318'],['0a0d12','191e26'],['10141b','252d38'],['171d27','2e3744'],['18202b','2a323e'],['1c2531','2a323e'],['243041','3a4452'],['37465a','718096'],
    ['2ee6ff','ff793d'],['3b7bff','ff9566'],['8a5cff','ff793d'],['ff3fa9','ff9566'],['02101a','101318'],['35e29a','53d6a1'],['0d1e27','252d38'],['a7b3c2','b6c1ce'],['768396','b6c1ce'],['9aa7b7','b6c1ce'],['f3f7fc','f5f7fa']];
  const rgb = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  const reps = MAP.flatMap(([a, b]) => { const [r, g, bl] = rgb(a), [r2, g2, b2] = rgb(b); return [[new RegExp('#' + a, 'gi'), '#' + b], [new RegExp('rgb(a?)\\\\(\\\\s*' + r + ',\\\\s*' + g + ',\\\\s*' + bl + '(?=[,\\\\s)])', 'g'), 'rgb$1(' + r2 + ', ' + g2 + ', ' + b2]]; });
  const fix = (v) => { let o = v; for (const [re, to] of reps) o = o.replace(re, to); return o; };
  const walk = (rules) => { for (const r of rules) { if (r.cssRules) walk(r.cssRules); const st = r.style; if (!st) continue; for (let i = 0; i < st.length; i++) { const k = st[i], v = st.getPropertyValue(k), n = fix(v); if (n !== v) st.setProperty(k, n, st.getPropertyPriority(k)); } } };
  const run = () => { for (const sh of document.styleSheets) { if (sh.__lzDone) continue; try { walk(sh.cssRules); sh.__lzDone = true; } catch {} } for (const el of document.querySelectorAll('[style]')) { const v = el.getAttribute('style'), n = fix(v); if (n !== v) el.setAttribute('style', n); } };
  run();
  if (!window.__lzRecolor) { window.__lzRecolor = true; let t = 0; new MutationObserver(() => { clearTimeout(t); t = setTimeout(run, 120); }).observe(document.documentElement, {subtree: true, childList: true}); addEventListener('load', run); }
  // Box: si se había quedado en «Operar máquina», vuelve a «Preparar corte».
  const fixSpace = () => { if (document.body?.dataset.workshopSpace === 'operate') document.querySelector('.workshop-tab[data-space=prepare]')?.click(); };
  fixSpace(); setTimeout(fixSpace, 800);
  // Sin «Operar máquina», Biblioteca pasa a ser el paso 03.
  const renum = () => { const n = document.querySelector('.workshop-tab[data-space=library] .workshop-number'); if (n && n.textContent !== '03') n.textContent = '03'; };
  renum(); setTimeout(renum, 800);
})();`;
// Pausar una herramienta oculta: su animación 3D deja de dibujarse (en PCs sin tarjeta de video
// seguía ocupando el procesador y trababa el Acomodo). Al volver se reanuda donde estaba.
const PAUSE_JS = `(() => { if (!window.__lzRaf) { window.__lzRaf = window.requestAnimationFrame.bind(window); window.__lzQ = []; window.requestAnimationFrame = (cb) => { if (window.__lzPaused) { window.__lzQ.push(cb); return 0; } return window.__lzRaf(cb); }; } window.__lzPaused = true; document.querySelectorAll('video').forEach((v) => { if (!v.paused && !v.__lzRec) { v.__lzWas = true; v.pause(); } }); })();`;
const RESUME_JS = `(() => { window.__lzPaused = false; const q = window.__lzQ || []; window.__lzQ = []; for (const cb of q) window.__lzRaf(cb); document.querySelectorAll('video').forEach((v) => { if (v.__lzWas) { v.__lzWas = false; v.play().catch(() => {}); } }); })();`;
const INJECT_BOX = `(() => {
  if (document.getElementById('lzNestSend')) return;
  const b = document.createElement('button');
  b.id = 'lzNestSend'; b.type = 'button'; b.textContent = '✂ Mandar al corte';
  b.title = 'Exporta las hojas en SVG y las abre en el Acomodo de LZ Nest para cortarlas con la K40 conectada';
  b.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483000;padding:12px 18px;border:0;border-radius:10px;background:#c93d1c;color:#fff;font:600 15px Segoe UI,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.3);cursor:pointer';
  b.onclick = () => {
    const open = document.getElementById('downloadBtn') || document.getElementById('topExport');
    if (!open) { alert('Abre un diseño de Box primero.'); return; }
    console.log('__LZNEST_SEND__');
    open.click();
    setTimeout(() => {
      const svg = document.querySelector('input[name=format][value=svg]'); if (svg) { svg.checked = true; svg.dispatchEvent(new Event('change', {bubbles: true})); }
      const sheet = document.getElementById('exportSheet'); const all = sheet && [...sheet.options].find((o) => o.value === 'all'); if (all) { sheet.value = 'all'; sheet.dispatchEvent(new Event('change', {bubbles: true})); }
      const go = document.getElementById('confirmDownload'); if (go && !go.disabled) go.click();
    }, 350);
  };
  document.body.append(b);
})();`;
export function initShell({lz, toast, importDesigns, busy, onShowNest, onFromBox, onShowOrders, onShowDesign}) {
  const frames = new Map();
  let webInfo = {state: 'idle'};
  let current = 'nest';

  /** Solo la herramienta visible se dibuja; las ocultas quedan en pausa (sin perder lo que tenían). */
  function syncFrames(view) {
    for (const [k, f] of frames) {
      const on = k === view;
      f.style.visibility = on ? 'visible' : 'hidden';
      if (f.__lzOn !== on) { f.__lzOn = on; try { f.executeJavaScript(on ? RESUME_JS : PAUSE_JS).catch(() => {}); } catch {} }
    }
  }
  function show(view, url, label) {
    current = view; document.body.dataset.view = view;
    for (const b of document.querySelectorAll('.rail-btn')) b.classList.toggle('active', b.dataset.view === view);
    const nest = view === 'nest', orders = view === 'orders', design = view === 'design';
    document.querySelector('main.layout').hidden = !nest;
    $('ordersview').hidden = !orders;
    $('designview').hidden = !design;
    $('siteview').hidden = nest || orders || design;
    if (nest || orders || design) syncFrames(view);
    if (nest) { onShowNest?.(); return; }
    if (orders) { onShowOrders?.(); return; }
    if (design) { onShowDesign?.(); return; }
    $('siteTitle').textContent = label;
    let wv = frames.get(view);
    if (!wv) {
      wv = document.createElement('webview');
      wv.setAttribute('partition', PARTITION);
      wv.setAttribute('src', url);
      wv.setAttribute('allowpopups', '');
      // La página de error también «termina de cargar»: se recuerda el fallo hasta la siguiente carga.
      // En Box se agrega «Mandar al corte»: exporta el SVG de Box y lo trae al Acomodo con la K40 de esta app.
      wv.addEventListener('dom-ready', () => {
        wv.insertCSS(THEME_CSS).catch(() => {});
        if (wv.__lzOn === false) wv.executeJavaScript(PAUSE_JS).catch(() => {}); // si navegó estando oculta, sigue en pausa
        wv.executeJavaScript(RECOLOR_JS).catch(() => {});
        if (/\/box\//.test(wv.getURL())) wv.executeJavaScript(INJECT_BOX).catch(() => {});
      });
      wv.addEventListener('console-message', (e) => { if (e.message === '__LZNEST_SEND__') sendArmed = Date.now(); });
      frames.set(view, wv);
      $('siteFrames').append(wv);
    }
    syncFrames(view);
    paintWeb({});
  }
  for (const b of document.querySelectorAll('.rail-btn')) b.onclick = () => show(b.dataset.view, b.dataset.url, b.title);
  $('siteBack').onclick = () => { const f = frames.get(current); if (f?.canGoBack()) f.goBack(); };
  $('siteReload').onclick = () => frames.get(current)?.reload();
  $('siteRetry').onclick = () => lz.web.check();

  // Herramientas de la web: copia local que se actualiza sola desde GitHub.
  const installed = () => !!webInfo.commit;
  function paintWeb(w) {
    webInfo = {...webInfo, ...w};
    const mb = (n) => (n / 1048576).toFixed(0);
    const note = $('siteNote'), btn = $('webCheck');
    btn.disabled = ['checking', 'downloading'].includes(webInfo.state);
    btn.textContent = webInfo.state === 'checking' ? 'Buscando…' : webInfo.state === 'downloading' ? `Bajando ${mb(webInfo.bytes)}/${mb(webInfo.total)} MB` : 'Buscar cambios';
    note.textContent = webInfo.state === 'offline' ? 'Sin internet: usando la copia guardada' : installed() ? `Funciona sin internet · versión ${String(webInfo.commit).slice(0, 7)} · lo que descargues va a Descargas` : 'Primera descarga de las herramientas…';
    // Sin copia todavía: se muestra el avance en vez de la página.
    const first = !installed() && !['nest', 'orders', 'design'].includes(current);
    $('siteOffline').hidden = !first;
    if (first) {
      $('siteOfflineText').innerHTML = webInfo.state === 'missing'
        ? '<b>Hace falta internet una sola vez</b> para bajar las herramientas (Box, gorras, termos, mockups, DTF). Después funcionan sin conexión.'
        : `<b>Bajando las herramientas por primera vez…</b> ${webInfo.total ? `${mb(webInfo.bytes)} de ${mb(webInfo.total)} MB` : ''}<br>Después funcionan sin internet y se actualizan solas.`;
      $('webProgress').value = webInfo.total ? webInfo.bytes / webInfo.total : 0;
      $('siteRetry').hidden = webInfo.state !== 'missing';
    }
    if (webInfo.state === 'updated') {
      if (webInfo.first) { for (const f of frames.values()) f.reload(); toast('Herramientas listas: ya funcionan sin internet.', 'ok'); }
      else if (frames.size) toast(`La web cambió (${webInfo.changed} archivo${webInfo.changed === 1 ? '' : 's'}): las herramientas se actualizaron.`, 'ok', 12000, [{label: 'Recargar ahora', run: () => { for (const f of frames.values()) f.reload(); }}]);
    }
  }
  lz.web?.onStatus(paintWeb);
  lz.web?.get().then(paintWeb);
  $('webCheck').onclick = () => lz.web.check();

  /** Medidas y ajustes de la caja abierta en Box (para la pestaña «Caja» del Acomodo). */
  async function readBoxInfo(files) {
    if (files.some((f) => /probeta/i.test(f.name))) return null;
    const wv = frames.get('box') || [...frames.values()].find((w) => { try { return /\/box\//.test(w.getURL()); } catch { return false; } });
    if (!wv) { console.warn('Caja: no se encontró la vista de Box'); return null; }
    try {
      const raw = await wv.executeJavaScript(`(()=>{try{const g=(i)=>document.getElementById(i);const st=localStorage.getItem('lzbox-current');return JSON.stringify({state:st?JSON.parse(st):null,kerf:g('exportKerf')?g('exportKerf').checked:true,optimize:!!(g('exportOptimize')&&g('exportOptimize').checked),tol:g('optTolerance')?+g('optTolerance').value:null})}catch(e){return JSON.stringify({error:String(e)})}})()`);
      const info = raw ? JSON.parse(raw) : null;
      if (!info?.state) { console.warn('Caja: Box no entregó sus medidas', raw && raw.slice(0, 200)); lz.log?.write?.('box', 'sin medidas: ' + String(raw).slice(0, 200)); return null; }
      return info;
    } catch (e) { console.warn('Caja: no se pudieron leer las medidas de Box', e); lz.log?.write?.('box', 'error leyendo medidas: ' + e.message); return null; }
  }
  // Lo que se descarga en Box (SVG, PNG…) se puede llevar directo al Acomodo.
  lz.site?.onDownload(async (d) => {
    if (d.state !== 'completed') { toast(`No se completó la descarga de ${d.name}.`, 'warn'); return; }
    if (d.fromBox && Date.now() - sendArmed < 60000 && /\.(svg|zip)$/i.test(d.name)) {
      sendArmed = 0;
      const files = await lz.site.readDownload(d.path);
      if (!files?.length) { toast('Box no entregó un SVG que se pueda cortar (si exportaste DXF o PDF, elige SVG).', 'warn', 8000); return; }
      const boxInfo = await readBoxInfo(files);
      show('nest'); await importDesigns(files, {fromBox: true, boxInfo}); onFromBox?.(files.length);
      return;
    }
    const design = /\.(svg|png|jpe?g|zip)$/i.test(d.name);
    toast(`${d.name} se guardó en Descargas.`, 'ok', 12000, [
      ...(design ? [{label: 'Llevar al Acomodo', run: async () => { const f = await lz.site.readDownload(d.path); if (f?.length) { show('nest'); importDesigns(f, {fromBox: d.fromBox, boxInfo: d.fromBox ? await readBoxInfo(f) : null}); } }}] : []),
      {label: 'Ver en la carpeta', run: () => lz.site.showFile(d.path)},
    ]);
  });

  // Actualizaciones: se descargan solas; se instalan al pulsar o al cerrar la app (nunca con la máquina trabajando).
  let ready = null;
  const btn = $('btnUpdate');
  function paintUpdate(u) {
    if (!u) return;
    if (u.state === 'downloading') { btn.hidden = false; btn.disabled = true; btn.textContent = `Descargando ${u.version}… ${u.percent || 0}%`; }
    else if (u.state === 'ready' && u.kind === 'code') {
      if (!ready) toast(`Versión ${u.version} lista. Se aplica al reiniciar la app (sin instalar nada).`, 'ok', 9000);
      ready = u; btn.hidden = false; btn.disabled = false; btn.textContent = `Reiniciar con ${u.version}`; btn.title = 'Reinicia la app con la versión nueva (unos segundos, sin instalador). Si no, se aplica sola la próxima vez que la abras.';
    }
    else if (u.state === 'ready') { ready = u; btn.hidden = false; btn.disabled = false; btn.textContent = `Actualizar a ${u.version}`; btn.title = 'Cierra la app, instala la versión nueva y la vuelve a abrir. También se instala sola al cerrar.'; }
    else btn.hidden = true;
  }
  lz.update?.onStatus(paintUpdate);
  lz.update?.get().then(paintUpdate);
  btn.onclick = async () => {
    if (busy()) { toast('La máquina está trabajando o su estado quedó incierto: actualiza cuando termine (o después de Recuperar).', 'warn'); return; }
    await installNow();
  };
  let saveBeforeInstall = null;
  async function installNow() { try { await saveBeforeInstall?.(); } catch {} return lz.update.install(); }
  return {
    get updateReady() { return !!ready; },
    get updateKind() { return ready?.kind || null; },
    installNow,
    set beforeInstall(fn) { saveBeforeInstall = fn; },
    show,
  };
}
