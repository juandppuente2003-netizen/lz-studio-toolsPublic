/**
 * LZ Nest · Fibra — panel de la máquina de fibra (perfil EZCAD2, lente, orientación, rotativo, driver),
 * parámetros de fibra en cada capa, materiales de fibra y prueba de matriz.
 * Solo se usa en la ventana «Fibra». No toca nada de la K40.
 */
import {defaultProfile, mergeProfile, profileFromMarkcfg, parseCor, ORIENTATIONS, FIBER_MATERIALS, circumference, minSplit, rotarySteps, matrixCells, fieldTransform, galvoPerMm, correctScale} from './core.js';
import {FIXED} from '../job-extra.js';
import {ensureFiberOp} from './job.js';

const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k in e && typeof v !== 'string') e[k] = v; else e.setAttribute(k, v); }
  for (const k of kids.flat()) if (k != null) e.append(k);
  return e;
};
const numIn = (cls, min, max, step) => h('input', {type: 'number', class: cls, min: String(min), max: String(max), step: String(step)});
const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export function initFiberPanel({S, $, save, onProfile, machine, toast, modal, commit, scheduleAnalysis, paintPlan}) {
  const F = () => { S.settings.fiber ||= {}; S.settings.fiber.profile = mergeProfile(S.settings.fiber.profile); S.settings.fiber.rotaryPresets ||= []; S.settings.fiber.materials ||= []; return S.settings.fiber; };
  const P = () => F().profile;
  const changed = (what = 'perfil') => { save(); onProfile(what); paint(); };

  /* ---------------- campos de fibra en cada capa ---------------- */
  for (const card of document.querySelectorAll('.op3')) {
    if (card.querySelector('.fib-fields')) continue;
    const raster = card.dataset.op === FIXED.raster;
    const box = h('div', {class: 'op3-fields fib-fields fib-only'},
      h('label', {title: 'Frecuencia del pulso (Q-switch). Baja = más energía por pulso (quema/profundo); alta = más suave (negro en acero, plásticos).'}, 'Frecuencia (kHz)', numIn('js-freq', 1, 4000, 1)),
      h('label', {class: 'js-pulse-row', title: 'Solo fuentes MOPA'}, 'Pulso (ns)', numIn('js-pulse', 1, 500, 1)),
      raster ? h('label', {title: 'Separación entre líneas del relleno. Más chica = más parejo y más tiempo.'}, 'Intervalo (mm)', numIn('js-interval', 0.001, 1, 0.001)) : null,
      raster ? h('label', {title: 'Ángulo de las líneas del relleno (con rotativo siempre 0°).'}, 'Ángulo (°)', numIn('js-angle', -180, 180, 1)) : null,
      raster ? h('label', {class: 'check', title: 'Una segunda pasada a 90°. Suele dar blanco en metal; una sola dirección tiende a negro.'}, h('input', {type: 'checkbox', class: 'js-cross'}), ' Relleno cruzado') : null);
    card.querySelector('.op3-fields').after(box);
    const op = () => S.plan.operations.find((o) => o.id === card.dataset.op);
    const set = (fn) => { commit?.(); fn(ensureFiberOp(op())); save(); scheduleAnalysis(); };
    box.querySelector('.js-freq').onchange = (e) => set((o) => { o.fiber.freq = Number(e.target.value); });
    box.querySelector('.js-pulse').onchange = (e) => set((o) => { o.fiber.pulse = Number(e.target.value); });
    if (raster) {
      box.querySelector('.js-interval').onchange = (e) => set((o) => { o.fiber.interval = Math.max(0.001, Number(e.target.value)); });
      box.querySelector('.js-angle').onchange = (e) => set((o) => { o.fiber.angle = Number(e.target.value); });
      box.querySelector('.js-cross').onchange = (e) => set((o) => { o.fiber.cross = e.target.checked; });
    }
  }
  function paintOps() {
    const p = P();
    for (const card of document.querySelectorAll('.op3')) {
      const o = S.plan.operations.find((x) => x.id === card.dataset.op); if (!o) continue;
      ensureFiberOp(o);
      const q = (c) => card.querySelector(c), put = (c, v) => { const i = q(c); if (i && document.activeElement !== i) { if (i.type === 'checkbox') i.checked = !!v; else i.value = v; } };
      put('.js-freq', o.fiber.freq); put('.js-pulse', o.fiber.pulse); put('.js-interval', o.fiber.interval); put('.js-angle', o.fiber.angle); put('.js-cross', o.fiber.cross);
      q('.js-pulse-row').hidden = p.source !== 'mopa';
      const fr = q('.js-freq'); fr.min = String(p.minFreq); fr.max = String(p.maxFreq);
      const sp = q('.js-speed'); sp.min = '1'; sp.max = String(p.maxSpeed);
      const ps = q('.js-passes'); ps.max = '100';
      q('.js-power-row').hidden = false;
      const ang = q('.js-angle'); if (ang) ang.disabled = !!p.rotary.enabled;
    }
  }

  /* ---------------- material de fibra (Capas) ---------------- */
  const matRow = $('fibMatRow');
  if (matRow && !matRow.childElementCount) {
    const sel = h('select', {id: 'fibMat', title: 'Carga potencia, velocidad, frecuencia e intervalo de partida para este material'});
    const saveBtn = h('button', {class: 'btn icon', type: 'button', title: 'Guardar los parámetros actuales como material', 'aria-label': 'Guardar material'}, '＋');
    matRow.append(h('span', {class: 'mat-lbl'}, 'Material'), sel, saveBtn);
    sel.onchange = () => { const m = allMats().find((x) => x.id === sel.value); if (m) applyMaterial(m); };
    saveBtn.onclick = async () => {
      const name = (prompt?.('Nombre del material (por ejemplo «Termo negro mate Yeti»):') || '').trim(); if (!name) return;
      const g = S.plan.operations.find((o) => o.id === FIXED.raster), c = S.plan.operations.find((o) => o.id === FIXED.engrave);
      const m = {id: 'u-' + Date.now().toString(36), name, user: true, grabado: {power: g.power, speed: g.speed, passes: g.passes, ...g.fiber}, contorno: {power: c.power, speed: c.speed, passes: c.passes, freq: c.fiber.freq}};
      F().materials.push(m); save(); paintMats(); sel.value = m.id; toast(`Material «${name}» guardado.`, 'ok');
    };
  }
  const allMats = () => [...FIBER_MATERIALS, ...F().materials];
  function paintMats() {
    const sel = $('fibMat'); if (!sel) return;
    const cur = sel.value; sel.replaceChildren(h('option', {value: '', text: '— elegir —'}), ...allMats().map((m) => h('option', {value: m.id, text: (m.user ? '★ ' : '') + m.name})));
    sel.value = cur;
    $('fibMatNote') && ($('fibMatNote').textContent = 'Puntos de partida para 30 W Q-switch. Confírmalos con la prueba de matriz en una pieza de descarte.');
  }
  function applyMaterial(m) {
    commit?.();
    const g = ensureFiberOp(S.plan.operations.find((o) => o.id === FIXED.raster));
    Object.assign(g, {power: m.grabado.power, speed: m.grabado.speed, passes: m.grabado.passes}); Object.assign(g.fiber, {freq: m.grabado.freq, interval: m.grabado.interval, angle: m.grabado.angle ?? 0, cross: !!m.grabado.cross});
    for (const id of [FIXED.engrave, FIXED.cut]) { const o = ensureFiberOp(S.plan.operations.find((x) => x.id === id)); Object.assign(o, {power: m.contorno.power, speed: m.contorno.speed}); o.fiber.freq = m.contorno.freq; if (id === FIXED.engrave) o.passes = m.contorno.passes; }
    save(); paintPlan(); scheduleAnalysis(); toast(`Material: ${m.name}.`, 'ok');
  }

  /* ---------------- panel de la máquina ---------------- */
  const root = $('fibPanel');
  const field = (label, input, title) => h('label', title ? {title} : {}, label, input);
  const I = (id, min, max, step) => h('input', {type: 'number', id, min: String(min), max: String(max), step: String(step)});
  root.replaceChildren(
    h('label', {class: 'check fib-sim', title: 'Prueba todo sin la máquina: el conector arma las mismas listas pero no usa el USB.'}, h('input', {type: 'checkbox', id: 'fibSim', checked: true}), ' Simulación (sin la máquina)'),
    h('details', {class: 'sec card', open: true}, h('summary', {}, 'Perfil de la máquina (EZCAD2)'),
      h('p', {class: 'note', id: 'fibProfNote'}),
      h('div', {class: 'row gap wrap'}, h('button', {class: 'btn', type: 'button', id: 'fibImport', 'data-icon': 'file-input'}, 'Importar markcfg7…'), h('button', {class: 'btn', type: 'button', id: 'fibCor', 'data-icon': 'file'}, 'Cargar COR…')),
      h('div', {class: 'grid2'},
        field('Campo de la lente (mm)', I('fibField', 20, 600, 1), 'Lado del cuadro que cubre la lente (110, 150, 200, 300)'),
        field('Fuente', h('select', {id: 'fibSource'}, h('option', {value: 'qswitch', text: 'Q-switch (normal)'}), h('option', {value: 'mopa', text: 'MOPA (color)'}))),
        field('Frecuencia mín. (kHz)', I('fibFmin', 1, 4000, 1)), field('Frecuencia máx. (kHz)', I('fibFmax', 1, 4000, 1)),
        field('Velocidad máx. (mm/s)', I('fibVmax', 100, 20000, 100)), field('Salto (mm/s)', I('fibTravel', 100, 20000, 100), 'Velocidad del galvo cuando no marca'),
        field('Luz roja (mm/s)', I('fibRed', 100, 20000, 100)), field('Ángulo (°)', I('fibAngle', -180, 180, 0.1)),
        field('Desplazamiento X (mm)', I('fibOffX', -50, 50, 0.01)), field('Desplazamiento Y (mm)', I('fibOffY', -50, 50, 0.01))),
      field('Orientación del cabezal', h('select', {id: 'fibOrient'}, ...ORIENTATIONS.map((o) => h('option', {value: o.id, text: o.label})))),
      h('button', {class: 'btn wide', type: 'button', id: 'fibOrientTest', 'data-icon': 'crosshair', title: 'Dibuja con la luz roja una flecha que apunta hacia el fondo de la máquina con una pata a la derecha'}, 'Prueba de orientación (luz roja)'),
      h('p', {class: 'note'}, 'La flecha debe apuntar hacia el fondo de la máquina y su pata ir a la derecha. Si no, cambia la orientación y repite. No enciende el láser.'),
      h('span', {class: 'place-step'}, 'Medidas exactas'),
      h('button', {class: 'btn wide', type: 'button', id: 'fibCal', 'data-icon': 'square', title: 'Marca un cuadro de 50 mm con los parámetros del Marcado'}, 'Marcar cuadro de prueba (50 mm)'),
      h('div', {class: 'grid2'}, field('Medí en X (mm)', I('fibMeasX', 1, 200, 0.01)), field('Medí en Y (mm)', I('fibMeasY', 1, 200, 0.01))),
      h('div', {class: 'row gap wrap'}, h('button', {class: 'btn', type: 'button', id: 'fibScaleFix'}, 'Corregir escala'), h('button', {class: 'btn', type: 'button', id: 'fibScaleReset'}, 'Quitar corrección')),
      h('p', {class: 'note', id: 'fibScaleNote'}),
      h('details', {}, h('summary', {}, 'Retardos del galvo (µs)'),
        h('div', {class: 'grid2'}, ...[['laserOn', 'Encendido (Laser On TC)'], ['laserOff', 'Apagado (Laser Off TC)'], ['polygon', 'Esquinas (Polygon TC)'], ['end', 'Final (End TC)'], ['jumpShort', 'Salto corto'], ['jumpLong', 'Salto largo']]
          .map(([k, l]) => field(l, h('input', {type: 'number', class: 'fib-delay', 'data-k': k, min: '0', max: '100000', step: '1'})))),
        h('p', {class: 'note'}, 'Vienen bien de fábrica. Cámbialos solo si las esquinas salen con puntos quemados o los trazos no cierran.'))),
    h('details', {class: 'sec card', open: true}, h('summary', {}, 'Rotativo (termos)'),
      h('label', {class: 'check'}, h('input', {type: 'checkbox', id: 'fibRotOn'}), ' Usar rotativo'),
      h('div', {class: 'grid2'},
        field('Tipo', h('select', {id: 'fibRotType'}, h('option', {value: 'rollers', text: 'Rodillos'}), h('option', {value: 'chuck', text: 'Mandril'}))),
        field('Pasos por rotación', I('fibRotSteps', 100, 1000000, 1), 'Comunes: 9600, 12800, 25600. Lo da el fabricante.'),
        field('Diámetro del rodillo (mm)', I('fibRotRoller', 1, 300, 0.01), 'El rodillo que mueve el motor. Se mide una vez.'),
        field('Diámetro del objeto (mm)', I('fibRotObj', 1, 400, 0.01), 'Mandril: exacto (calibrador); en cónicos, el mayor. Rodillos: solo para la circunferencia.'),
        field('Franja (mm)', I('fibRotSplit', 0.01, 50, 0.01), 'Chica = mejor en cónicos; grande = más rápido. Común en termos: 2–5 mm.'),
        field('Traslape (mm)', I('fibRotOverlap', 0, 2, 0.01), 'Pequeño al quitar pintura; 0 en anealing.'),
        field('Vel. mínima (pulsos/s)', I('fibRotMin', 1, 65535, 1)), field('Vel. máxima (pulsos/s)', I('fibRotMax', 1, 65535, 1)),
        field('Aceleración (ms)', I('fibRotAcc', 1, 65535, 1))),
      h('label', {class: 'check'}, h('input', {type: 'checkbox', id: 'fibRotRev'}), ' Invertir el giro'),
      h('label', {class: 'check'}, h('input', {type: 'checkbox', id: 'fibRotReturn'}), ' Regresar al inicio al terminar'),
      h('p', {class: 'note', id: 'fibRotNote'}),
      h('div', {class: 'row gap wrap'}, h('button', {class: 'btn', type: 'button', id: 'fibRotTest', 'data-icon': 'rotate-cw'}, 'Probar giro (360°)')),
      h('div', {class: 'rot-presets-wrap'}, h('span', {class: 'place-step'}, 'Configuraciones guardadas'), h('div', {class: 'rot-presets', id: 'fibRotPresets'}),
        h('div', {class: 'row gap'}, h('input', {type: 'text', id: 'fibRotName', placeholder: 'Ej. Termo 30 oz', maxlength: '40'}), h('button', {class: 'btn primary', type: 'button', id: 'fibRotSave'}, 'Guardar')))),
    h('details', {class: 'sec card'}, h('summary', {}, 'Conectar la máquina real (driver USB)'),
      h('ol', {class: 'fib-steps'},
        h('li', {}, 'Antes de nada, copia completa la carpeta de EZCAD2 de la memoria USB de la máquina a tu computadora.'),
        h('li', {}, 'Importa aquí el markcfg7 (carpeta «plug») y, si la app no lo encuentra, el archivo .cor de tu lente.'),
        h('li', {}, 'Para que LZ Nest hable con la tarjeta, Windows necesita el driver WinUSB (igual que LightBurn). Descarga Zadig (zadig.akeo.ie), enciende la fibra, en Zadig elige «Options › List All Devices», selecciona «USBLMCV4» (o BJJCZ) y pon «WinUSB» › Replace Driver.'),
        h('li', {}, 'Quita «Simulación», pulsa Conectar y prueba la luz roja.'),
        h('li', {}, 'Para volver a EZCAD2: en el Administrador de dispositivos desinstala el dispositivo (marca «eliminar el controlador») y reconecta, o reinstala el driver de EZCAD2. Mientras esté WinUSB, EZCAD2 no conecta, y viceversa.')),
      h('p', {class: 'note'}, 'Este paso solo se hace una vez. La conexión con la máquina real se verifica cuando llegue (Fase 2).')),
  );

  /* ---- llenar y guardar ---- */
  const num = (id) => Number($(id).value);
  function paint() {
    const p = P(), r = p.rotary;
    const put = (id, v) => { const i = $(id); if (i && document.activeElement !== i) { if (i.type === 'checkbox') i.checked = !!v; else i.value = v; } };
    put('fibField', p.fieldSize); put('fibSource', p.source); put('fibFmin', p.minFreq); put('fibFmax', p.maxFreq); put('fibVmax', p.maxSpeed); put('fibTravel', p.travelSpeed);
    put('fibRed', p.redLightSpeed); put('fibAngle', p.angle); put('fibOffX', p.offsetX); put('fibOffY', p.offsetY); put('fibOrient', p.orientation);
    for (const i of root.querySelectorAll('.fib-delay')) if (document.activeElement !== i) i.value = p.delays[i.dataset.k];
    put('fibRotOn', r.enabled); put('fibRotType', r.type); put('fibRotSteps', r.stepsPerRotation); put('fibRotRoller', r.rollerDiameter); put('fibRotObj', r.objectDiameter);
    put('fibRotSplit', r.splitSize); put('fibRotOverlap', r.overlap); put('fibRotMin', r.minSpeed); put('fibRotMax', r.maxSpeed); put('fibRotAcc', r.accel); put('fibRotRev', r.reverse); put('fibRotReturn', r.returnToStart);
    $('fibRotRoller').closest('label').hidden = r.type !== 'rollers';
    let rn = '';
    try { rn = `Circunferencia ${circumference(r).toFixed(1)} mm · ${rotarySteps(r).toFixed(2)} pasos por mm · franja mínima ${minSplit(r).toFixed(3)} mm.`; } catch (e) { rn = e.message; }
    $('fibRotNote').textContent = r.enabled ? `${rn} La hoja mide ${p.fieldSize} mm a lo largo del objeto y la vuelta completa (${circumference(r).toFixed(1)} mm) alrededor. El relleno va a lo largo del objeto (0°).` : rn;
    const src = [p.markcfg ? `markcfg7 importado (${p.markcfg.count} claves)` : 'Sin markcfg7 (valores de fábrica)', p.cor ? `COR ${p.cor.name} (${p.cor.format}, ${p.cor.scale.toFixed(2)} u/mm)` : p.corHint ? `falta el COR «${p.corHint}»` : 'sin COR'].join(' · ');
    $('fibProfNote').textContent = `${src}. Escala: ${galvoPerMm(p).toFixed(2)} unidades del galvo por mm.`;
    $('fibScaleNote').textContent = `Corrección actual: X ${((p.scaleX || 1) * 100).toFixed(2)} % · Y ${((p.scaleY || 1) * 100).toFixed(2)} %.${p.cor ? ' Con COR, corrige aquí solo lo que falte después de cargarlo.' : ''}`;
    paintPresets(); paintMats(); paintOps();
  }
  const bindNum = (id, fn) => { $(id).onchange = () => { const v = num(id); if (!Number.isFinite(v)) { paint(); return; } fn(v); changed(); }; };
  bindNum('fibField', (v) => { P().fieldSize = Math.min(600, Math.max(20, v)); });
  $('fibSource').onchange = () => { P().source = $('fibSource').value; changed(); };
  bindNum('fibFmin', (v) => { P().minFreq = v; }); bindNum('fibFmax', (v) => { P().maxFreq = v; });
  bindNum('fibVmax', (v) => { P().maxSpeed = v; }); bindNum('fibTravel', (v) => { P().travelSpeed = v; }); bindNum('fibRed', (v) => { P().redLightSpeed = v; });
  bindNum('fibAngle', (v) => { P().angle = v; }); bindNum('fibOffX', (v) => { P().offsetX = v; }); bindNum('fibOffY', (v) => { P().offsetY = v; });
  $('fibOrient').onchange = () => { P().orientation = $('fibOrient').value; changed(); };
  for (const i of root.querySelectorAll('.fib-delay')) i.onchange = () => { const v = Number(i.value); if (v >= 0) P().delays[i.dataset.k] = v; changed(); };
  const R = () => P().rotary;
  $('fibRotOn').onchange = () => { R().enabled = $('fibRotOn').checked; changed('rotativo'); };
  $('fibRotType').onchange = () => { R().type = $('fibRotType').value; changed('rotativo'); };
  for (const [id, k] of [['fibRotSteps', 'stepsPerRotation'], ['fibRotRoller', 'rollerDiameter'], ['fibRotObj', 'objectDiameter'], ['fibRotSplit', 'splitSize'], ['fibRotOverlap', 'overlap'], ['fibRotMin', 'minSpeed'], ['fibRotMax', 'maxSpeed'], ['fibRotAcc', 'accel']])
    bindNum(id, (v) => { R()[k] = v; });
  $('fibRotRev').onchange = () => { R().reverse = $('fibRotRev').checked; changed('rotativo'); };
  $('fibRotReturn').onchange = () => { R().returnToStart = $('fibRotReturn').checked; changed('rotativo'); };

  $('fibCal').onclick = () => { const m = S.plan.operations.find((o) => o.id === FIXED.engrave); ensureFiberOp(m); machine.runCalibration({power: m.power, speed: m.speed, freq: m.fiber.freq, pulse: m.fiber.pulse, passes: 1}); };
  $('fibScaleFix').onclick = () => {
    const mx = num('fibMeasX'), my = num('fibMeasY');
    if (!(mx > 0) && !(my > 0)) { toast('Escribe lo que midió el cuadro (por ejemplo 49.6).', 'warn'); return; }
    if ((mx > 0 && Math.abs(mx - 50) > 5) || (my > 0 && Math.abs(my - 50) > 5)) { toast('Más de 5 mm de diferencia: revisa el campo de la lente o el COR antes de corregir la escala.', 'warn', 8000); return; }
    const p = P(); if (mx > 0) p.scaleX = correctScale(p.scaleX, mx); if (my > 0) p.scaleY = correctScale(p.scaleY, my);
    $('fibMeasX').value = ''; $('fibMeasY').value = ''; changed(); toast('Escala corregida. Marca otro cuadro para comprobar.', 'ok');
  };
  $('fibScaleReset').onclick = () => { P().scaleX = 1; P().scaleY = 1; changed(); };
  // Configuraciones de rotativo guardadas (por termo).
  function paintPresets() {
    const box = $('fibRotPresets'), r = R(); box.replaceChildren();
    const list = F().rotaryPresets;
    if (!list.length) { box.append(h('small', {class: 'muted', text: 'Guarda aquí los ajustes de cada termo cuando salgan bien.'})); return; }
    for (const m of list) {
      const on = m.type === r.type && m.objectDiameter === r.objectDiameter && m.stepsPerRotation === r.stepsPerRotation && m.splitSize === r.splitSize;
      const chip = h('span', {class: 'rot-preset' + (on ? ' on' : '')}, h('button', {type: 'button', class: 'rp-apply', title: `${m.type === 'chuck' ? 'Mandril' : 'Rodillos'} · ${m.objectDiameter} mm · ${m.stepsPerRotation} pasos · franja ${m.splitSize} mm`, text: m.name}), h('button', {type: 'button', class: 'rp-del', title: 'Borrar', text: '×'}));
      chip.querySelector('.rp-apply').onclick = () => { Object.assign(R(), {type: m.type, objectDiameter: m.objectDiameter, rollerDiameter: m.rollerDiameter, stepsPerRotation: m.stepsPerRotation, splitSize: m.splitSize, overlap: m.overlap, reverse: m.reverse}); changed('rotativo'); toast(`Rotativo: ${m.name}.`, 'ok'); };
      chip.querySelector('.rp-del').onclick = () => { F().rotaryPresets = F().rotaryPresets.filter((x) => x !== m); save(); paint(); };
      box.append(chip);
    }
  }
  $('fibRotSave').onclick = () => {
    const name = $('fibRotName').value.trim(); if (!name) { toast('Escribe un nombre, por ejemplo «Termo 30 oz».', 'warn'); return; }
    const r = R(), list = F().rotaryPresets, prev = list.findIndex((m) => m.name.toLowerCase() === name.toLowerCase());
    const m = {name, type: r.type, objectDiameter: r.objectDiameter, rollerDiameter: r.rollerDiameter, stepsPerRotation: r.stepsPerRotation, splitSize: r.splitSize, overlap: r.overlap, reverse: r.reverse};
    if (prev >= 0) list[prev] = m; else list.push(m);
    $('fibRotName').value = ''; save(); paint(); toast(`Guardado: ${name}.`, 'ok');
  };

  // Importar markcfg7 (+ COR) y COR suelto.
  $('fibImport').onclick = async () => {
    const r = await window.lz?.fiber?.pickConfig(); if (!r) return;
    if (r.error) { toast(r.error, 'warn'); return; }
    try {
      const keep = P(), p = profileFromMarkcfg(r.text, keep, r.name);
      p.rotary = {...keep.rotary, stepsPerRotation: p.rotary.stepsPerRotation};
      if (r.cor?.b64) { const c = parseCor(b64ToBytes(r.cor.b64)); p.cor = {name: r.cor.name, b64: r.cor.b64, format: c.format, scale: c.scale}; }
      F().profile = p; changed();
      toast(`EZCAD2 importado: campo ${p.fieldSize} mm${p.cor ? `, lente corregida con ${p.cor.name}` : r.corName ? ` · no encontré «${r.corName}»: cárgalo con «Cargar COR…»` : ''}.`, p.cor || !r.corName ? 'ok' : 'warn', 9000);
    } catch (e) { toast(e.message, 'warn', 8000); }
  };
  $('fibCor').onclick = async () => {
    const r = await window.lz?.fiber?.pickCor(); if (!r) return;
    if (r.error) { toast(r.error, 'warn'); return; }
    try { const c = parseCor(b64ToBytes(r.b64)); P().cor = {name: r.name, b64: r.b64, format: c.format, scale: c.scale}; changed(); toast(`Lente: ${r.name} (${c.scale.toFixed(2)} unidades por mm).`, 'ok'); }
    catch (e) { toast(e.message, 'warn', 8000); }
  };

  // Prueba de orientación: flecha con luz roja (no enciende el láser).
  $('fibOrientTest').onclick = () => {
    const p = P(), c = p.fieldSize / 2, L = p.fieldSize * 0.3;
    const pts = [[c, c + L / 2], [c, c - L / 2], [c - L * 0.15, c - L / 2 + L * 0.2], [c, c - L / 2], [c + L * 0.15, c - L / 2 + L * 0.2], [c, c - L / 2], [c, c + L / 2], [c + L * 0.4, c + L / 2]];
    try { const T = fieldTransform(p); machine.lightPolylines([pts.map(([x, y]) => T(x, y)).flat()]); }
    catch (e) { toast(e.message, 'warn'); }
  };

  return {paint, paintOps, paintMats, applyMaterial};
}

/** Prueba de matriz: cuadros de potencia × frecuencia (o × velocidad) como trabajo independiente. */
export async function matrixDialog({S, modal, toast, machine, profile}) {
  const p = mergeProfile(profile());
  const f = (label, id, v, min, max, step) => h('label', {}, label, h('input', {type: 'number', id, value: String(v), min: String(min), max: String(max), step: String(step)}));
  const vary = h('select', {id: 'mxVary'}, h('option', {value: 'freq', text: 'Frecuencia (kHz)'}), h('option', {value: 'speed', text: 'Velocidad (mm/s)'}));
  const body = [h('p', {class: 'note'}, 'Graba una cuadrícula de prueba en una pieza de descarte: columnas = potencia, filas = frecuencia o velocidad. Elige la que mejor quede y guárdala como material.'),
    h('div', {class: 'grid2'}, f('Columnas', 'mxCols', 5, 2, 10, 1), f('Filas', 'mxRows', 5, 2, 10, 1), f('Potencia desde (%)', 'mxP0', 20, 1, 100, 1), f('Potencia hasta (%)', 'mxP1', 80, 1, 100, 1),
      h('label', {}, 'Filas varían', vary), f('Desde', 'mxO0', p.minFreq, 1, 20000, 1), f('Hasta', 'mxO1', Math.min(p.maxFreq, 80), 1, 20000, 1),
      f('Velocidad base (mm/s)', 'mxSpeed', 1000, 1, p.maxSpeed, 10), f('Frecuencia base (kHz)', 'mxFreq', 40, p.minFreq, p.maxFreq, 1), f('Intervalo (mm)', 'mxInt', 0.03, 0.005, 0.5, 0.005),
      f('Lado del cuadro (mm)', 'mxSize', 5, 2, 20, 0.5), f('Separación (mm)', 'mxGap', 2, 0.5, 10, 0.5))];
  const r = await modal('Prueba de matriz (fibra)', body, [{label: 'Cancelar', value: 'no'}, {label: 'Preparar…', value: 'yes', kind: 'primary'}]);
  if (r !== 'yes') return;
  const v = (id) => Number(document.getElementById(id).value);
  const cols = v('mxCols'), rows = v('mxRows'), size = v('mxSize'), gap = v('mxGap'), w = cols * size + (cols - 1) * gap, hh = rows * size + (rows - 1) * gap;
  if (w > p.fieldSize || hh > p.fieldSize) { toast('La cuadrícula no cabe en el campo de la lente.', 'warn'); return; }
  const kind = document.getElementById('mxVary').value;
  const cells = matrixCells({cols, rows, size, gap, x0: (p.fieldSize - w) / 2, y0: (p.fieldSize - hh) / 2, power: [v('mxP0'), v('mxP1')], other: [v('mxO0'), v('mxO1')], vary: kind,
    base: {speed: v('mxSpeed'), freq: v('mxFreq'), passes: 1}});
  return machine.runMatrix(cells, {interval: v('mxInt'), kind, cols, rows});
}
