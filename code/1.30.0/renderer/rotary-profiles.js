// Perfiles por accesorio: cama plana, rodillos y mandril. Cada uno guarda sus propios valores; al cambiar de
// accesorio se restauran los suyos. Los campos de siempre (scale, diameter, chuckK, type, enabled) se mantienen
// como espejo del perfil activo, así una versión anterior de la app sigue leyendo los ajustes (se puede volver atrás).

export const ACCESSORIES = {flat: 'Cama plana', rollers: 'Rodillos', chuck: 'Mandril'};
const DEFAULT_ROT = () => ({scale: 1, diameter: 0, chuckK: 0, model: '', models: [], direction: 'normal', step: null, calib: null, samples: []});

export const accessoryOf = (r) => (!r?.enabled ? 'flat' : r.type === 'chuck' ? 'chuck' : 'rollers');

/**
 * Migración a perfiles (v2). Solo el accesorio que estaba en uso hereda su factor y diámetro; el otro rotativo
 * empieza en factor 1 (no hereda una escala ajena). Devuelve {rotary, backup} sin modificar el original.
 */
export function migrateRotary(old = {}) {
  if (old.v === 2 && old.profiles) return {rotary: old, backup: null, migrated: false};
  const backup = JSON.parse(JSON.stringify(old || {}));
  const type = old.type === 'chuck' ? 'chuck' : 'rollers';
  const profiles = {flat: {step: null}, rollers: DEFAULT_ROT(), chuck: DEFAULT_ROT()};
  profiles[type] = {...profiles[type], scale: Number(old.scale) > 0 ? Number(old.scale) : 1, diameter: Number(old.diameter) || 0, chuckK: type === 'chuck' ? Number(old.chuckK) || 0 : 0};
  return {rotary: {...old, v: 2, type, profiles}, backup, migrated: true};
}

/** Copia los valores vigentes (espejo) al perfil del accesorio activo. */
export function storeActive(r, step = null) {
  const acc = accessoryOf(r);
  if (acc === 'flat') { r.profiles.flat = {...r.profiles.flat, step: step ?? r.profiles.flat.step}; return r; }
  const p = r.profiles[acc];
  r.profiles[acc] = {...p, scale: r.scale, diameter: r.diameter, chuckK: acc === 'chuck' ? r.chuckK || 0 : 0, step: step ?? p.step};
  return r;
}

/**
 * Cambia de accesorio: guarda el actual y carga los valores propios del nuevo. Devuelve el paso de grabado
 * preferido del nuevo accesorio (o null si no tiene uno guardado).
 */
export function switchAccessory(r, next, currentStep = null) {
  storeActive(r, currentStep);
  if (next === 'flat') { r.enabled = false; return r.profiles.flat.step ?? null; }
  r.enabled = true; r.type = next;
  const p = r.profiles[next] || DEFAULT_ROT();
  r.scale = p.scale || 1; r.diameter = p.diameter || 0; r.chuckK = next === 'chuck' ? p.chuckK || 0 : 0;
  if (next === 'chuck' && r.chuckK > 0 && r.diameter > 0) r.scale = chuckScale(r.chuckK, r.diameter);
  return p.step ?? null;
}

/** Mandril calibrado: factor × diámetro = constante (k). */
export const chuckScale = (k, d) => Math.round(k / d * 10000) / 10000;

/** Perfil activo (para leer modelo, sentido, muestras…). */
export const activeProfile = (r) => r.profiles?.[accessoryOf(r)] || null;

/**
 * Revisiones antes de grabar con rotativo: tamaño final, circunferencia, cambio de diámetro, bordes y origen.
 * design: {height (mm sobre el objeto, sin escalar), top, bottom}; sheet: {y, height}.
 */
export function rotaryChecks(r, {height = 0, top = 0, bottom = 0} = {}, sheet = {y: 0, height: 0}, origin = 'current') {
  const out = [];
  if (!r?.enabled) return out;
  const p = activeProfile(r) || {};
  const circ = r.diameter > 0 ? Math.PI * r.diameter : 0;
  if (!(r.diameter > 0)) out.push({level: 'warn', text: 'Falta el diámetro de la zona grabada: no se puede revisar la circunferencia.'});
  if (circ && height > circ + 0.01) out.push({level: 'error', text: `El diseño mide ${height.toFixed(1)} mm de alto y la circunferencia es ${circ.toFixed(1)} mm: se encimaría al dar la vuelta.`});
  else if (circ && height > circ * 0.95) out.push({level: 'warn', text: `El diseño ocupa ${Math.round(height / circ * 100)}% de la vuelta: los extremos quedarán casi juntos.`});
  if (!p.calib && !(r.type === 'chuck' && r.chuckK > 0)) out.push({level: 'warn', text: 'Este accesorio no tiene calibración guardada: graba la línea de prueba de 50 mm antes del trabajo final.'});
  if (r.type === 'rollers' && p.calib?.diameter && r.diameter && Math.abs(p.calib.diameter - r.diameter) > 0.5) out.push({level: 'info', text: `Calibrado con Ø ${p.calib.diameter} mm; ahora Ø ${r.diameter} mm. Con rodillos el factor no depende del diámetro, pero mide el resultado.`});
  if (r.type === 'chuck' && r.chuckK > 0 && p.calib?.diameter && r.diameter && Math.abs(p.calib.diameter - r.diameter) > 0.5) out.push({level: 'info', text: `Mandril calibrado con Ø ${p.calib.diameter} mm; el factor se recalculó para Ø ${r.diameter} mm (${chuckScale(r.chuckK, r.diameter)}).`});
  if (sheet.height && (top < sheet.y - 0.01 || bottom > sheet.y + sheet.height + 0.01)) out.push({level: 'warn', text: 'Parte del diseño queda fuera de la hoja del objeto (bordes).'});
  if (origin !== 'current') out.push({level: 'error', text: 'Con rotativo el origen debe ser «Posición actual».'});
  return out;
}
