// Resolución real del grabado. El conector K40 (M2/M3 Nano) acepta pasos ENTEROS de 1 a 40 unidades de motor
// de 0.0254 mm (1/1000 de pulgada). Con rotativo el eje Y va escalado por el factor, así que el paso que el motor
// recibe es redondeado y lo que queda sobre el objeto puede ser distinto de lo pedido.
// Todo aquí es una predicción matemática a partir de los datos que se envían; no es un diagnóstico físico.

export const UNIT_MM = 0.0254;
export const MIN_UNITS = 1, MAX_UNITS = 40;
const r4 = (v) => Math.round(v * 1e4) / 1e4;

/** Paso que el motor recibe (entero) para un paso pedido sobre el objeto y un factor Y. */
export function motorUnits(stepUnits, factor = 1) {
  return Math.min(MAX_UNITS, Math.max(MIN_UNITS, Math.round(stepUnits * (factor || 1))));
}

/**
 * Paso pedido contra paso efectivo.
 * stepUnits: paso pedido en unidades de motor (0.002 in = 2). factor: escala Y del rotativo (1 en cama plana).
 */
export function effectiveStep({stepUnits, factor = 1, unitMm = UNIT_MM}) {
  const f = factor > 0 ? factor : 1;
  const exact = stepUnits * f, units = motorUnits(stepUnits, f);
  const reqMm = stepUnits * unitMm, effMm = (units / f) * unitMm;
  const dev = (effMm - reqMm) / reqMm * 100;
  return {
    requestedUnits: stepUnits, requestedMm: r4(reqMm), requestedIn: r4(reqMm / 25.4),
    motorExact: r4(exact), motorUnits: units,
    effectiveMm: r4(effMm), effectiveIn: r4(effMm / 25.4),
    lpi: Math.round(25.4 / effMm * 10) / 10, deviationPct: Math.round(dev * 10) / 10,
    // Se puede representar si el redondeo deja la línea a menos de 1 % de lo pedido.
    representable: Math.abs(dev) < 1,
    clamped: exact < MIN_UNITS - 1e-9 || exact > MAX_UNITS + 1e-9,
  };
}

/**
 * Pasadas intercaladas: cada pasada se corre round(k·paso/n) unidades de motor (igual que interleave()).
 * Devuelve las posiciones efectivas dentro de una línea (sobre el objeto) y avisa cuando dos pasadas caen en la
 * misma línea o cuando el corrimiento equivale a una línea completa (no agrega resolución).
 */
export function interleavePlan({motorStep, passes, factor = 1, unitMm = UNIT_MM}) {
  const f = factor > 0 ? factor : 1, out = [], seen = new Map(), repeated = [], fullLine = [];
  for (let k = 0; k < passes; k++) {
    const shift = Math.round(k * motorStep / passes), phase = ((shift % motorStep) + motorStep) % motorStep;
    if (k > 0 && phase === 0) fullLine.push(k + 1);
    if (seen.has(phase)) repeated.push([seen.get(phase), k + 1]); else seen.set(phase, k + 1);
    out.push({pass: k + 1, shiftUnits: shift, onObjectMm: r4(shift / f * unitMm), phase});
  }
  const distinct = seen.size;
  return {passes: out, distinct, repeated, fullLine, effectiveMm: r4(motorStep / distinct / f * unitMm), lpi: Math.round(25.4 / (motorStep / distinct / f * unitMm) * 10) / 10, gains: distinct > 1};
}

/** Texto corto para mostrar en la app. */
export function describeStep(e) {
  const base = `Pedido ${e.requestedMm} mm (${e.requestedIn} in) · efectivo ${e.effectiveMm} mm (${e.effectiveIn} in) · ${e.lpi} líneas/pulgada en Y`;
  return e.deviationPct ? `${base} · desviación ${e.deviationPct > 0 ? '+' : ''}${e.deviationPct}%` : base;
}
