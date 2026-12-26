/**
 * Acomodo de la interfaz «LZ Pro» (v3). Solo mueve elementos que ya existen (mismos id, mismos eventos) y lo
 * deshace al volver a la «Interfaz clásica». No cambia ninguna lógica de la app ni habla con la máquina.
 *  - Los apartados (Acomodo, Diseño, Pedidos…) pasan de la barra izquierda a pestañas de texto arriba.
 *  - Las herramientas dejan de flotar sobre la mesa: columna fija a la izquierda del lienzo.
 *  - La paleta de capas y los controles de vista bajan a la barra de estado.
 */
const moved = [];          // [nodo, padre original, hermano siguiente original]
let made = [];             // elementos creados por este acomodo
let on = false;

function move(node, parent, before = null) {
  if (!node || !parent) return;
  moved.push([node, node.parentNode, node.nextSibling]);
  parent.insertBefore(node, before);
}
function make(tag, cls, id) {
  const e = document.createElement(tag); e.className = cls; if (id) e.id = id; made.push(e); return e;
}

export function applyLayoutV3(want) {
  want = !!want;
  document.documentElement.classList.toggle('v3', want);
  if (want === on) return;
  on = want;
  if (!want) {
    for (let i = moved.length - 1; i >= 0; i--) { const [n, p, s] = moved[i]; if (p) p.insertBefore(n, s && s.parentNode === p ? s : null); }
    moved.length = 0; for (const e of made) e.remove(); made = [];
    return;
  }
  const $ = (id) => document.getElementById(id);
  const top = document.querySelector('header.top');
  // Fila de apartados (debajo del menú)
  const bar = make('div', 'modbar', 'modBar');
  const tabs = make('nav', 'modtabs'); tabs.setAttribute('aria-label', 'Apartados');
  const right = make('div', 'modbar-right');
  bar.append(tabs, make('span', 'grow'), right);
  top.after(bar);
  for (const b of [...document.querySelectorAll('#rail .rail-btn')]) move(b, tabs);
  move($('machSwitch'), right); move($('machinePill'), right);
  // Acomodo: herramientas en columna fija, paleta y vista en la barra de estado
  const stage = document.querySelector('main.layout .stage');
  if (stage) {
    move($('toolbar'), stage, document.getElementById('canvasWrap'));
    const st = $('statusBar');
    if (st) {
      const left = make('div', 'st-left'); st.prepend(left);
      move($('palette'), left);
      const hud = stage.querySelector('.hud'), pill = stage.querySelector('.lsim-pill');
      if (pill) move(pill, st);
      if (hud) move(hud, st);
    }
  }
}

export const layoutV3On = () => on;
