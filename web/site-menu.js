// LZ Studio Tools · menú único del sitio y familias de herramientas.
// Una sola definición: la usa el armado del sitio (escribe el menú y las pestañas en cada página)
// y el navegador (abrir y cerrar el menú). Para agregar o quitar una herramienta se cambia solo aquí.

export const MENU = [
  { title: null, items: [
    { href: 'index.html', name: 'Inicio', desc: 'Portada de LZ Studio Tools', icon: '⌂' },
    { href: 'dtf.html', name: 'Todas las herramientas', desc: 'Buscar y abrir herramientas', icon: '◎' },
    { href: 'box/index.html', name: 'LZ Box Studio', desc: 'Cajas y piezas de MDF', icon: '📦' }
  ] },
  { title: 'Ideas y láser', items: [
    { href: 'laser.html', name: 'Láser', desc: 'Todo para grabar y cortar' },
    { href: 'disenos.html', name: 'Diseños gratis', desc: 'SVG para láser y PNG para DTF' },
    { href: 'prompts.html', name: 'Prompts', desc: 'Textos listos para ChatGPT o Gemini' }
  ] },
  { title: 'Preparar', items: [
    { href: 'crop.html', name: 'Recortar imagen', desc: 'Quitar espacio sobrante' },
    { href: 'extract.html', name: 'Extraer diseño · Beta', desc: 'Selección manual desde una foto' },
    { href: 'editor.html?tool=remove', name: 'Quitar fondo color', desc: 'Eliminar un color del original' },
    { href: 'editor.html?tool=recolor', name: 'Reemplazar color', desc: 'Elegir color original y nuevo' },
    { href: 'upscale.html', name: 'Mejorar imagen', desc: 'Resolución ×2 con IA y colores', family: 'mejorar' }
  ] },
  { title: 'Diseñar', items: [
    { href: 'editor.html', name: 'Semitonos', desc: 'Tramas físicas, normal o Premium', family: 'semitonos' },
    { href: 'text-creator.html', name: 'Textos', desc: 'Tipografía y efectos' },
    { href: 'textures.html', name: 'Texturas', desc: 'Desgaste, grano y patrones' },
    { href: 'vectorize.html', name: 'Vectorizar', desc: 'SVG de colores sólidos' }
  ] },
  { title: 'Producir', items: [
    { href: 'opacity.html', name: 'Revisar impresión', desc: 'Semitransparencias, grosor y revisión', family: 'revisar' },
    { href: 'gang-sheet.html', name: 'Pliego DTF', desc: 'Acomodo a medida real' }
  ] },
  { title: 'Presentar', items: [
    { href: 'mockups.html', name: 'Mockups de prendas', desc: 'Playeras, sudaderas y más' },
    { href: 'gorras-3d.html', name: 'Gorras', desc: 'Modelo 3D o foto real de frente', family: 'gorras' },
    { href: 'termos-3d.html', name: 'Termos 3D', desc: 'Grabado láser y DTF UV' }
  ] }
];

// Herramientas que hacen cosas parecidas: se muestran como pestañas de una sola herramienta.
export const FAMILIES = {
  semitonos: [{ href: 'editor.html', name: 'Semitonos' }, { href: 'premium.html', name: 'Premium' }],
  revisar: [{ href: 'opacity.html', name: 'Semitransparencias' }, { href: 'thickness.html', name: 'Grosor' }, { href: 'analyzer.html', name: 'Revisión completa' }],
  mejorar: [{ href: 'upscale.html', name: 'Resolución ×2' }, { href: 'color-enhance.html', name: 'Colores' }],
  gorras: [{ href: 'gorras-3d.html', name: 'Modelo 3D' }, { href: 'gorra-frente.html', name: 'Foto de frente' }]
};

// Secciones de la barra de arriba. En las herramientas abiertas no caben: ahí están en el menú de módulos.
const ICON = {
  inicio: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10"/>',
  laser: '<path d="M12 3v9"/><path d="M9 3h6"/><path d="M12 15v.01M7.5 13.5 5 11M16.5 13.5 19 11"/><path d="M4 20h16"/>',
  dtf: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  disenos: '<rect x="3.5" y="4" width="17" height="16" rx="2.5"/><circle cx="9" cy="9.5" r="1.8"/><path d="m4 18 5.5-5 3.5 3 3-2.5 4.5 4"/>',
  prompts: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
  box: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/>'
};
export const NAV = [['index.html', 'Inicio', 'inicio'], ['laser.html', 'Láser', 'laser'], ['dtf.html', 'Herramientas DTF', 'dtf'], ['disenos.html', 'Diseños', 'disenos'], ['prompts.html', 'Prompts', 'prompts'], ['box/index.html', 'LZ Box Studio', 'box']];
export function renderNav(current) { return NAV.map(([href, name, icon]) => `<a${href === current ? ' class="active" aria-current="page"' : ''} href="${href}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[icon]}</svg><span>${name}</span></a>`).join(''); }

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const pageOf = href => href.split(/[?#]/)[0];
/** Familia a la que pertenece una página (para marcar activo el enlace del menú y poner las pestañas). */
export function familyOf(page) { return Object.keys(FAMILIES).find(k => FAMILIES[k].some(t => pageOf(t.href) === page)) || null; }

/** HTML interno del menú (ya agrupado), con el enlace de la página actual marcado. */
export function renderMenuHTML(current) {
  const fam = familyOf(current);
  let html = '<div class="menu-head"><span class="eyebrow">LZ_STUDIO_TOOLS</span><button id="menuClose" type="button" aria-label="Cerrar menú">×</button></div><h2>Herramientas del taller</h2>';
  for (const group of MENU) {
    const links = group.items.map(it => {
      const active = it.href === current || (it.family && it.family === fam) || (!it.family && pageOf(it.href) === current && !it.href.includes('?'));
      return `<a class="module${active ? ' active' : ''}" href="${esc(it.href)}"${active ? ' aria-current="page"' : ''}>${it.icon ? `<span>${it.icon}</span>` : ''}<strong>${esc(it.name)}</strong><small>${esc(it.desc)}</small></a>`;
    }).join('');
    html += group.title ? `<section class="lz-nav-group"><h3>${esc(group.title)}</h3>${links}</section>` : links;
  }
  return html;
}
/** Pestañas de la familia de la página actual ('' si no tiene familia). */
export function renderFamilyTabs(current) {
  const fam = familyOf(current); if (!fam) return '';
  return `<nav class="lz-family-tabs" aria-label="Modos de la herramienta">${FAMILIES[fam].map(t => { const on = pageOf(t.href) === current; return `<a href="${esc(t.href)}"${on ? ' class="active" aria-current="page"' : ''}>${esc(t.name)}</a>`; }).join('')}</nav>`;
}

/** Abrir y cerrar el menú (un solo lugar para todo el sitio). */
export function setupMenu() {
  if (typeof document === 'undefined') return;
  const $ = id => document.getElementById(id), menu = $('moduleMenu'), button = $('menuButton'), back = $('menuBackdrop');
  if (!menu || !button || menu.dataset.ready) return; menu.dataset.ready = '1';
  const set = open => {
    menu.hidden = !open; if (back) back.hidden = !open; button.setAttribute('aria-expanded', String(open));
    if (open) (menu.querySelector('[aria-current="page"]') || $('menuClose'))?.focus(); else if (document.activeElement && menu.contains(document.activeElement)) button.focus();
  };
  window.lzMenu = set;
  // Quitar fondo / Reemplazar color viven en editor.html con ?tool=: se marca el enlace exacto y no se muestran las pestañas de Semitonos.
  const loc = globalThis.location || { pathname: '', search: '' }, here = loc.pathname.split('/').pop() + loc.search, exact = [...menu.querySelectorAll('a.module')].find(a => a.getAttribute('href') === here);
  if (exact && !exact.classList.contains('active')) { for (const a of menu.querySelectorAll('a.module.active')) { a.classList.remove('active'); a.removeAttribute('aria-current'); } exact.classList.add('active'); exact.setAttribute('aria-current', 'page'); }
  if (/[?&]tool=/.test(loc.search)) for (const t of document.querySelectorAll('.lz-family-tabs')) t.hidden = true;
  // En celular no caben junto al nombre: se pasan al inicio de la página, como una tira.
  const tabs = document.querySelector('.lz-appbar .lz-family-tabs'), main = document.querySelector('main');
  if (tabs && main && globalThis.matchMedia?.('(max-width: 760px)')?.matches) { tabs.classList.add('in-page'); const intro = document.querySelector('.tool-intro'); if (intro) intro.after(tabs); else main.prepend(tabs); }
  button.onclick = () => set(menu.hidden);
  menu.addEventListener('click', e => { if (e.target.closest('#menuClose')) set(false); });
  if (back) back.onclick = () => set(false);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) set(false); });
}
