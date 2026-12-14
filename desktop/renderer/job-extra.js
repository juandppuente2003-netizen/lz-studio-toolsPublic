/** Ajustes del trabajo que la web no tiene. */

/**
 * Pasadas intercaladas (grabado de imagen): en vez de repetir las mismas líneas, cada pasada se
 * desplaza en Y una fracción del paso. Las pasadas extra rellenan el hueco entre líneas en lugar
 * de marcar más las mismas (las «rayas»). Desplazamiento en unidades de la placa (0.0254 mm).
 */
export function interleave(job, sent, bed = job.bed) {
  if (sent.length !== job.operations.length) return;
  const out = [];
  job.operations.forEach((wire, i) => {
    const op = sent[i].op;
    if (wire.type !== 'raster' || !op.interleave || wire.passes < 2) { out.push(wire); return; }
    const n = wire.passes, step = wire.raster.step, used = new Set();
    for (let k = 0; k < n; k++) {
      const shift = Math.round(k * step / n);
      // Junto al borde inferior de la cama se corre hacia arriba (el conector no acepta salirse).
      const bottom = wire.raster.y + wire.raster.height * step * 0.0254;
      const dir = bottom + shift * 0.0254 > bed.height - 1e-6 && wire.raster.y - shift * 0.0254 >= 0 ? -1 : 1;
      const copy = {...wire, passes: 1, name: `${wire.name} · pasada ${k + 1}/${n}`, raster: {...wire.raster, y: Math.round((wire.raster.y + dir * shift * 0.0254) * 1e4) / 1e4}};
      if (k) delete copy.pauseBefore;
      if (used.has(shift)) copy.name += ' (misma línea)';
      used.add(shift);
      out.push(copy);
    }
  });
  job.operations = out;
}
