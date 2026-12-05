// Portada: cambia el color de la gorra del inicio.
const img = document.querySelector('.lzh-cap');
const buttons = document.querySelectorAll('.lzh-swatches button');
for (const b of buttons) {
  b.addEventListener('click', () => {
    if (!img || b.getAttribute('aria-pressed') === 'true') return;
    for (const o of buttons) o.setAttribute('aria-pressed', String(o === b));
    const next = new Image(); next.src = b.dataset.src;
    img.classList.add('out');
    const swap = () => { img.src = b.dataset.src; img.alt = b.dataset.alt; requestAnimationFrame(() => img.classList.remove('out')); };
    next.decode ? next.decode().then(swap, swap) : setTimeout(swap, 200);
  });
}
// Precarga las otras gorras cuando la página ya cargó.
addEventListener('load', () => { for (const b of buttons) { const i = new Image(); i.src = b.dataset.src; } });
