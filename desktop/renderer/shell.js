/**
 * Apartados de la web dentro de la app (Box, Gorras 3D, Termos 3D, Mockups, DTF) y actualizaciones.
 * Los apartados se cargan en vivo desde lzstudiotools.com; cada uno conserva su estado al cambiar.
 */
const $ = (id) => document.getElementById(id);
const PARTITION = 'persist:lzsite';

let sendArmed = 0;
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
export function initShell({lz, toast, importDesigns, busy, onShowNest, onFromBox, onShowOrders}) {
  const frames = new Map();
  let webInfo = {state: 'idle'};
  let current = 'nest';

  function show(view, url, label) {
    current = view; document.body.dataset.view = view;
    for (const b of document.querySelectorAll('.rail-btn')) b.classList.toggle('active', b.dataset.view === view);
    const nest = view === 'nest', orders = view === 'orders';
    document.querySelector('main.layout').hidden = !nest;
    $('ordersview').hidden = !orders;
    $('siteview').hidden = nest || orders;
    if (nest) { onShowNest?.(); return; }
    if (orders) { onShowOrders?.(); return; }
    $('siteTitle').textContent = label;
    let wv = frames.get(view);
    if (!wv) {
      wv = document.createElement('webview');
      wv.setAttribute('partition', PARTITION);
      wv.setAttribute('src', url);
      wv.setAttribute('allowpopups', '');
      // La página de error también «termina de cargar»: se recuerda el fallo hasta la siguiente carga.
      // En Box se agrega «Mandar al corte»: exporta el SVG de Box y lo trae al Acomodo con la K40 de esta app.
      wv.addEventListener('dom-ready', () => { if (/\/box\//.test(wv.getURL())) wv.executeJavaScript(INJECT_BOX).catch(() => {}); });
      wv.addEventListener('console-message', (e) => { if (e.message === '__LZNEST_SEND__') sendArmed = Date.now(); });
      frames.set(view, wv);
      $('siteFrames').append(wv);
    }
    for (const [k, f] of frames) f.style.visibility = k === view ? 'visible' : 'hidden';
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
    const first = !installed() && current !== 'nest';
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

  // Lo que se descarga en Box (SVG, PNG…) se puede llevar directo al Acomodo.
  lz.site?.onDownload(async (d) => {
    if (d.state !== 'completed') { toast(`No se completó la descarga de ${d.name}.`, 'warn'); return; }
    if (d.fromBox && Date.now() - sendArmed < 60000 && /\.(svg|zip)$/i.test(d.name)) {
      sendArmed = 0;
      const files = await lz.site.readDownload(d.path);
      if (!files?.length) { toast('Box no entregó un SVG que se pueda cortar (si exportaste DXF o PDF, elige SVG).', 'warn', 8000); return; }
      show('nest'); await importDesigns(files, {fromBox: true}); onFromBox?.(files.length);
      return;
    }
    const design = /\.(svg|png|jpe?g|zip)$/i.test(d.name);
    toast(`${d.name} se guardó en Descargas.`, 'ok', 12000, [
      ...(design ? [{label: 'Llevar al Acomodo', run: async () => { const f = await lz.site.readDownload(d.path); if (f?.length) { show('nest'); importDesigns(f, {fromBox: d.fromBox}); } }}] : []),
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
    if (busy()) { toast('La máquina está trabajando: actualiza cuando termine.', 'warn'); return; }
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
