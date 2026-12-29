// LZ Studio Tools · menú único del sitio y familias de herramientas.
// Una sola definición: la usa el armado del sitio (escribe el menú y las pestañas en cada página)
// y el navegador (abrir y cerrar el menú). Para agregar o quitar una herramienta se cambia solo aquí.

export const MENU = [
  { title: null, items: [
    { href: 'index.html', name: 'Inicio', desc: 'Portada de LZ Studio Tools', icon: '⌂' },
    { href: 'laser.html', name: 'Láser', desc: 'Grabado y corte', icon: '✦' },
    { href: 'dtf.html', name: 'Herramientas DTF', desc: 'Buscar y abrir herramientas', icon: '◎' },
    { href: 'disenos.html', name: 'Diseños gratis', desc: 'Para láser y DTF', icon: '◆' },
    { href: 'prompts.html', name: 'Prompts', desc: 'Para crear diseños con IA', icon: '✎' },
    { href: 'box/index.html', name: 'LZ Box Studio', desc: 'Cajas y piezas de MDF', icon: '▣' }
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

/** Barra de arriba: igual en todas las páginas. */
export const NAV = [['index.html', 'Inicio'], ['laser.html', 'Láser'], ['dtf.html', 'DTF'], ['disenos.html', 'Diseños'], ['prompts.html', 'Prompts'], ['box/index.html', 'LZ Box Studio']];
export function renderNav(current) { const own = NAV.some(n => n[0] === current) ? current : 'dtf.html'; return NAV.map(([href, name]) => `<a${href === own && current !== 'account.html' ? ' class="active" aria-current="page"' : ''} href="${href}"><span>${name}</span></a>`).join(''); }
export const THEME_BUTTON = '<button type="button" class="lz-theme-btn" data-lz-theme-toggle aria-label="Cambiar entre claro y oscuro" title="Claro / oscuro"><svg class="sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3 7 7M17 17l1.7 1.7M5.3 18.7 7 17M17 7l1.7-1.7"/></svg><svg class="moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg></button>';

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
