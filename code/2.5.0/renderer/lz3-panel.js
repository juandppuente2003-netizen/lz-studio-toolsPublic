/**
 * Panel de capas de la interfaz «LZ Pro»: las tres capas del taller como una tabla compacta (velocidad, potencia y
 * pasadas se editan en la fila) y, debajo, los detalles de la capa elegida. Usa los mismos campos de siempre.
 */
const el = (t, c = '', x = '') => { const e = document.createElement(t); if (c) e.className = c; if (x) e.textContent = x; return e; };
const INFO = {
  'op-grabado': {role: 'raster', color: '#111214', name: 'Grabado', more: ['Configurar grabado…', 'btnEngraveSettings']},
  'op-marcado': {role: 'engrave', color: '#2b4bff', name: 'Marcado'},
  'op-corte': {role: 'cut', color: '#ff2a2a', name: 'Corte', more: ['Kerf y puentes', 'kerf']},
};

export function initLayersV3({icon, isHidden, toggleHidden, solo, isSolo}) {
  const list = document.getElementById('opList'); if (!list || document.getElementById('layerDetail')) return {paint() {}};
  const head = el('div', 'lt-head v3-only');
  for (const [c, t, tip] of [['a', ''], ['b', 'Capa'], ['c', 'mm/s', 'Velocidad'], ['d', '%', 'Potencia'], ['e', 'Pas.', 'Pasadas'], ['f', '']]) { const s = el('span', 'lt-' + c, t); if (tip) s.title = tip; head.append(s); }
  list.before(head);
  const det = el('div', 'layer-detail v3-only'); det.id = 'layerDetail'; list.after(det);
  let cur = 'op-grabado', picked = false;

  const pick = (id) => { cur = id; picked = true; paint(); };
  for (const card of list.querySelectorAll('.op3')) {
    const eye = el('button', 'lt-eye v3-only'); eye.type = 'button';
    eye.onclick = (e) => { e.stopPropagation(); toggleHidden(INFO[card.dataset.op].role); paint(); };
    card.querySelector('.op3-head').append(eye);
    card.addEventListener('pointerdown', () => pick(card.dataset.op));
    card.addEventListener('focusin', () => { if (cur !== card.dataset.op) pick(card.dataset.op); });
  }
  function paint() {
    const cards = [...list.querySelectorAll('.op3')];
    // Hasta que elijas una, se muestra la primera capa que sí tiene piezas.
    if (!picked) cur = (cards.find((c) => !c.classList.contains('empty')) || cards[0]).dataset.op;
    for (const c of cards) {
      const inf = INFO[c.dataset.op], hid = isHidden(inf.role), eye = c.querySelector('.lt-eye');
      c.classList.toggle('lsel', c.dataset.op === cur);
      if (eye.dataset.h !== String(hid)) { eye.dataset.h = String(hid); eye.innerHTML = icon(hid ? 'eye-off' : 'eye'); } // sin repintar a medio clic
      eye.classList.toggle('off', hid);
      eye.title = hid ? 'Mostrar en la mesa' : 'Ocultar en la mesa (no cambia lo que se envía)'; eye.setAttribute('aria-label', `${eye.title}: ${inf.name}`);
    }
    const card = cards.find((c) => c.dataset.op === cur), inf = INFO[cur], empty = card.classList.contains('empty');
    const line = el('div', 'ld-line');
    line.append(el('b', '', inf.name), el('span', '', empty ? 'Sin piezas en esta hoja' : [card.querySelector('.js-count').textContent, card.querySelector('.js-meta').textContent].filter(Boolean).join(' · ')));
    const acts = el('div', 'ld-acts');
    const s = el('button', 'btn small', isSolo(cur) ? 'Enviar todas otra vez' : 'Enviar solo esta'); s.type = 'button'; s.title = 'Al iniciar, manda únicamente esta capa (también con Alt+clic en su color)'; s.onclick = () => { solo(cur); paint(); };
    acts.append(s);
    if (inf.more) {
      const [t, id] = inf.more, b = el('button', 'btn small', t); b.type = 'button';
      b.onclick = () => { const n = document.getElementById(id); if (n?.tagName === 'BUTTON') { n.click(); return; } const d = n?.closest('details'); if (d) d.open = true; n?.scrollIntoView({block: 'center'}); n?.focus(); };
      if (!(document.body.classList.contains('fiber') && inf.role === 'raster')) acts.append(b);
    }
    det.replaceChildren(line, acts);
  }
  // Los conteos y tiempos los escribe el análisis en cada fila: aquí solo se reflejan.
  let raf = 0;
  new MutationObserver((ms) => { if (raf || !ms.some((m) => m.target.closest?.('.js-count, .js-meta') || m.target.parentElement?.closest?.('.js-count, .js-meta'))) return; raf = requestAnimationFrame(() => { raf = 0; paint(); }); })
    .observe(list, {subtree: true, childList: true, characterData: true});
  paint();
  return {paint};
}

/* ------------------------------------------------------------ notas explicativas → ayuda «?» */
/** Notas fijas que en LZ Pro se leen al pasar el puntero por el «?» (los avisos y resultados se quedan a la vista). */
const TIP_IDS = new Set(['nestNote', 'matNote', 'boardNote', 'originNote', 'camNote', 'fibMatNote']);
const KEEP = '.safe-note, .rotary-lock-note, .warn, .bad';
export function initHelpTips() {
  if (document.getElementById('v3Tip')) return;
  const pop = el('div', 'v3-tip-pop'); pop.id = 'v3Tip'; pop.hidden = true; pop.setAttribute('role', 'tooltip'); document.body.append(pop);
  const src = new WeakMap();
  const show = (b) => {
    const t = (src.get(b) || []).filter((n) => !n.hidden).map((n) => n.textContent.trim()).filter(Boolean);
    if (!t.length) return;
    pop.replaceChildren(...t.map((x) => el('p', '', x))); pop.hidden = false;
    const r = b.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    pop.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
    pop.style.top = `${r.bottom + 6 + h > innerHeight ? r.top - h - 6 : r.bottom + 6}px`;
  };
  const hide = () => { pop.hidden = true; };
  const tipFor = (anchor) => {
    let b = anchor.querySelector(':scope > .v3-help');
    if (!b) {
      b = el('button', 'v3-help v3-only', '?'); b.type = 'button'; b.setAttribute('aria-label', 'Ayuda');
      b.onmouseenter = b.onfocus = () => show(b); b.onmouseleave = b.onblur = hide; b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); show(b); };
      anchor.append(b); src.set(b, []);
    }
    return b;
  };
  for (const n of document.querySelectorAll('main.layout .panel .note, main.layout .panel .place-hint')) {
    if (n.matches(KEEP) || (n.id && !TIP_IDS.has(n.id)) || n.closest('#regBox')) continue;
    const anchor = n.id === 'matNote' ? document.querySelector('#blkLayers .mat-row:not(.fib-only) .mat-lbl') : n.id === 'originNote' ? n.previousElementSibling?.matches('label') ? labelText(n.previousElementSibling) : null
      : n.id === 'fibMatNote' ? null : n.closest('details')?.querySelector(':scope > summary');
    if (!anchor) continue;
    src.get(tipFor(anchor)).push(n); n.classList.add('to-tip');
  }
}
/** Envuelve el texto suelto de una etiqueta para poder ponerle el «?» al lado. */
function labelText(label) {
  const t = [...label.childNodes].find((c) => c.nodeType === 3 && c.textContent.trim()); if (!t) return null;
  const s = el('span', 'lbl-t', t.textContent.trim()); t.replaceWith(s); return s;
}
