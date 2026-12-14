/**
 * Apartados de la web dentro de la app (Box, Gorras 3D, Termos 3D, Mockups, DTF) y actualizaciones.
 * Los apartados se cargan en vivo desde lzstudiotools.com; cada uno conserva su estado al cambiar.
 */
const $ = (id) => document.getElementById(id);
const PARTITION = 'persist:lzsite';

const PAGES = ['index.html', 'dtf.html', 'box/index.html', 'gorras-3d.html', 'termos-3d.html', 'mockups.html', 'gorra-frente.html', 'crop.html', 'editor.html', 'editor.html?tool=remove', 'editor.html?tool=recolor', 'upscale.html', 'premium.html', 'text-creator.html', 'textures.html', 'opacity.html', 'gang-sheet.html', 'vectorize.html', 'color-enhance.html', 'extract.html', 'thickness.html', 'analyzer.html'];

export function initShell({lz, toast, importDesigns, busy, onShowNest}) {
  const frames = new Map();
  // Pruebas: el proceso principal puede apuntar a un servidor local en lugar de la web oficial.
  const testBase = new URLSearchParams(location.search).get('site');
  const BASE = testBase ? testBase.replace(/\/$/, '') + '/' : 'https://www.lzstudiotools.com/';
  for (const b of document.querySelectorAll('.rail-btn[data-url]')) b.dataset.url = BASE + b.dataset.url.replace(/^https:\/\/www\.lzstudiotools\.com\//, '');
  let current = 'nest';

  function show(view, url, label) {
    current = view;
    for (const b of document.querySelectorAll('.rail-btn')) b.classList.toggle('active', b.dataset.view === view);
    const nest = view === 'nest';
    document.querySelector('main.layout').hidden = !nest;
    $('siteview').hidden = nest;
    if (nest) { onShowNest?.(); return; }
    $('siteTitle').textContent = label;
    $('siteOffline').hidden = true;
    let wv = frames.get(view);
    if (!wv) {
      wv = document.createElement('webview');
      wv.setAttribute('partition', PARTITION);
      wv.setAttribute('src', url);
      wv.setAttribute('allowpopups', '');
      // La página de error también «termina de cargar»: se recuerda el fallo hasta la siguiente carga.
      wv.addEventListener('did-start-loading', () => { wv.__failed = false; if (current === view) $('siteOffline').hidden = true; });
      wv.addEventListener('did-fail-load', (e) => { if (e.isMainFrame === false || e.errorCode === -3) return; wv.__failed = true; if (current === view) $('siteOffline').hidden = false; });
      frames.set(view, wv);
      $('siteFrames').append(wv);
    }
    for (const [k, f] of frames) f.style.visibility = k === view ? 'visible' : 'hidden';
    $('siteOffline').hidden = !wv.__failed;
  }
  for (const b of document.querySelectorAll('.rail-btn')) b.onclick = () => show(b.dataset.view, b.dataset.url, b.title);
  $('siteBack').onclick = () => { const f = frames.get(current); if (f?.canGoBack()) f.goBack(); };
  $('siteReload').onclick = () => frames.get(current)?.reload();
  $('siteRetry').onclick = () => { $('siteOffline').hidden = true; frames.get(current)?.reload(); };

  // Guardar todas las herramientas para usarlas sin internet: se abre cada página una vez (sesión del usuario).
  async function paintCache() { try { const c = await lz.site.cacheStats(); $('siteOfflinePrep').title = `Guardado en esta computadora: ${c.files} archivos · ${(c.bytes / 1048576).toFixed(0)} MB. Abre cada herramienta una vez para guardarla.`; } catch {} }
  $('siteOfflinePrep').onclick = async () => {
    const btn = $('siteOfflinePrep'); if (btn.disabled) return;
    btn.disabled = true;
    const wv = document.createElement('webview');
    wv.setAttribute('partition', PARTITION); wv.style.cssText = 'position:absolute;width:1280px;height:800px;left:-20000px;top:0';
    const next = () => new Promise((res) => { const t = setTimeout(res, 25000); wv.addEventListener('did-stop-loading', () => { clearTimeout(t); res(); }, {once: true}); });
    for (let i = 0; i < PAGES.length; i++) {
      btn.textContent = `Guardando ${i + 1}/${PAGES.length}…`;
      const loaded = next();
      // La vista se crea ya con su dirección: solo se permiten vistas de la web oficial.
      if (i === 0) { wv.setAttribute('src', BASE + PAGES[0]); document.body.append(wv); } else { try { wv.loadURL(BASE + PAGES[i]); } catch {} }
      await loaded; await new Promise((r) => setTimeout(r, 2500));
    }
    wv.remove(); btn.disabled = false; btn.textContent = 'Guardar para usar sin internet';
    const c = await lz.site.cacheStats();
    toast(`Listo: ${c.files} archivos (${(c.bytes / 1048576).toFixed(0)} MB) guardados en esta computadora. Lo que uses por primera vez (otra gorra, otro modelo) se guarda al abrirlo con internet.`, 'ok', 12000);
    paintCache();
  };
  paintCache();

  // Lo que se descarga en Box (SVG, PNG…) se puede llevar directo al Acomodo.
  lz.site?.onDownload(async (d) => {
    if (d.state !== 'completed') { toast(`No se completó la descarga de ${d.name}.`, 'warn'); return; }
    const design = /\.(svg|png|jpe?g)$/i.test(d.name);
    toast(`${d.name} se guardó en Descargas.`, 'ok', 12000, [
      ...(design ? [{label: 'Llevar al Acomodo', run: async () => { const f = await lz.site.readDownload(d.path); if (f) { show('nest'); importDesigns([f]); } }}] : []),
      {label: 'Ver en la carpeta', run: () => lz.site.showFile(d.path)},
    ]);
  });

  // Actualizaciones: se descargan solas; se instalan al pulsar o al cerrar la app (nunca con la máquina trabajando).
  let ready = null;
  const btn = $('btnUpdate');
  function paintUpdate(u) {
    if (!u) return;
    if (u.state === 'downloading') { btn.hidden = false; btn.disabled = true; btn.textContent = `Descargando ${u.version}… ${u.percent || 0}%`; }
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
    installNow,
    set beforeInstall(fn) { saveBeforeInstall = fn; },
    show,
  };
}
