// Interfaz LZ Pro: acomodo, ida y vuelta a la clásica, tabla de capas, reglas y planificador (el orden en pantalla = el del trabajo).
import fs from 'node:fs';
import {launch, closeModals, sleep, results} from './e2e-lib.mjs';
const OUT = process.argv[2] || '/tmp/lzpro/out'; fs.rmSync('/tmp/lzpro/ud', {recursive: true, force: true});
const R = results(); R.ok = (c, m) => R.check(m, c);
const {pc, cleanup} = await launch({out: OUT, ud: '/tmp/lzpro/ud', port: 9391});
const errors = []; pc.on('pageerror', (e) => errors.push(e.message));
const set = (id, v) => pc.evaluate(([id, v]) => { const e = document.getElementById(id); if (e.type === 'checkbox') e.checked = v; else e.value = v; e.dispatchEvent(new Event('change')); }, [id, v]);
try {
  await closeModals(pc);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="40mm" viewBox="0 0 60 40"><rect x="1" y="1" width="58" height="38" fill="none" stroke="#ff0000" stroke-width="0.1"/><circle cx="15" cy="20" r="6" fill="none" stroke="#ff0000" stroke-width="0.1"/><path d="M30 10 L50 10 M30 30 L50 30" fill="none" stroke="#0000ff" stroke-width="0.1"/></svg>`;
  await pc.evaluate(async (svg) => {
    const L = window.__lznest; L.S.settings.split = false; await L.importFiles([{name: 'p.svg', kind: 'svg', text: svg}]);
    const p = L.S.parts.at(-1).id; L.S.instances = []; for (let i = 0; i < 9; i++) L.S.instances.push({id: 'q' + i, part: p, sheet: 0, x: 45 + (i % 3) * 70, y: 30 + Math.floor(i / 3) * 50, rot: 0}); L.S.sheet = 0; L.paintSelection();
  }, svg);
  await sleep(1500); await closeModals(pc);
  R.ok(await pc.evaluate(() => document.documentElement.classList.contains('v3') && document.querySelectorAll('.modtabs .rail-btn').length === 8 && !!document.querySelector('.stage > #toolbar') && !!document.querySelector('#statusBar #palette')), 'interfaz nueva por defecto, con apartados, herramientas y paleta en su lugar');
  const same = async (name) => {
    await sleep(1300);
    const r = await pc.evaluate(async () => {
      const L = window.__lznest, j = await L.buildJob({bed: L.S.settings.bed, mode: 'cut', origin: 'home', profile: {board: 'M3', maxPower: 100}});
      const f = (p) => p.map((v) => v.toFixed(3)).join(), a = j.operations.filter((o) => o.type === 'vector').flatMap((o) => o.paths.map((p) => f(p.points[0]))), b = L.pathStats().plan.steps.map((s) => f(s.to));
      return {a: a.slice(0, 14), b: b.slice(0, 14), n: a.length, eq: JSON.stringify(a) === JSON.stringify(b)};
    });
    R.ok(r.n > 20 && r.eq, `${name}: el orden en pantalla es el del trabajo (${r.n} trayectorias)`); if (!r.eq) console.log(r.a.join(' '), '\n', r.b.join(' '));
  };
  for (const r of ['near', 'short', 'rows', 'cols', 'spread', 'file']) { await set('planRoute', r); await same(r); }
  await set('planRoute', 'short'); await set('planStart', 'corner'); await set('planDir', 'ccw'); await same('esquina y antihorario');
  await set('kerf', '0.2'); await same('con kerf'); await set('tabsOn', true); await same('con kerf y puentes'); await set('tabsOn', false); await set('kerf', '0');
  await pc.evaluate(() => { const L = window.__lznest; L.S.selection = new Set(['q4']); L.paintSelection(); document.querySelector('#planPrio [data-v="1"]').click(); }); await same('pieza al final');
  const last = await pc.evaluate(() => window.__lznest.pathStats().plan.steps.filter((s) => s.op === 'op-corte').at(-1).to);
  R.ok(last[0] >= 84 && last[0] <= 146 && last[1] >= 59 && last[1] <= 101, 'la pieza marcada «Al final» es la última en cortarse');
  R.ok(await pc.evaluate(() => JSON.parse(window.__lznest.serialize()).instances.some((i) => i.prio === 1)), 'la prioridad se guarda con el proyecto');
  await pc.evaluate(() => document.getElementById('planShow').click()); await sleep(400);
  await closeModals(pc);
  // Revisión: plegada, y el grabado encimado no es un problema (se vuelve una sola imagen).
  await pc.evaluate(async () => { const L = window.__lznest, r = '<rect x="5" y="5" width="20" height="20" fill="#000"/>', c = '<path d="M40 5 L55 5" fill="none" stroke="#f00" stroke-width=".1"/>'; window.__keep = L.S.instances; L.S.instances = []; await L.importFiles([{name: 'dobles.svg', kind: 'svg', text: `<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="40mm" viewBox="0 0 60 40">${r.repeat(5)}${c.repeat(4)}</svg>`}]); });
  await sleep(1500); await closeModals(pc);
  const rv = await pc.evaluate(() => ({open: document.getElementById('secReview').open, n: document.getElementById('reviewCount').textContent, t: [...document.querySelectorAll('#reviewList .rv-item')].map((d) => d.textContent)}));
  R.ok(!rv.open && rv.n === 'Sin problemas' && !rv.t.some((t) => /grabado/.test(t)), 'revisión plegada y sin falsa alarma por grabado encimado ' + rv.n);
  R.ok(rv.t.filter((t) => /repetido/.test(t)).length === 1 && /3 veces/.test(rv.t.join()), 'los cortes repetidos salen en un solo renglón');
  await pc.evaluate(() => [...document.querySelectorAll('#reviewList .btn')].find((b) => b.textContent === 'Quitar todos').click()); await sleep(400);
  await pc.evaluate(() => [...document.querySelector('#modalActions').children].find((b) => b.value === 'yes').click()); await sleep(1000);
  R.ok(await pc.evaluate(() => window.__lznest.S.parts.at(-1).geom.elements.length === 6 && !/repetido/.test(document.getElementById('reviewList').textContent)), '«Quitar todos» deja uno de cada uno y no toca el grabado');
  await pc.evaluate(() => { const L = window.__lznest; L.S.parts.pop(); L.S.instances = window.__keep; L.paintSelection(); }); await sleep(600);
  // Tabla de capas: se edita en la fila y llega al plan.
  await pc.fill('.op3[data-op=op-corte] .js-speed', '12'); await pc.press('.op3[data-op=op-corte] .js-speed', 'Tab');
  R.ok(await pc.evaluate(() => window.__lznest.S.plan.operations[2].speed === 12 && document.querySelector('.op3.lsel').dataset.op === 'op-corte'), 'la velocidad editada en la fila llega a la capa y la fila queda elegida');
  await pc.click('.op3[data-op=op-corte] .lt-eye'); R.ok(await pc.evaluate(() => document.querySelector('.op3[data-op=op-corte] .lt-eye').classList.contains('off') && window.__lznest.S.plan.operations[2].enabled), 'el ojo oculta en la mesa sin apagar la capa'); await pc.click('.op3[data-op=op-corte] .lt-eye');
  // Nada fuera de la ventana ni encimado, en varios tamaños.
  for (const [w, h] of [[1440, 900], [1280, 720], [1024, 700]]) {
    await pc.setViewportSize?.({width: w, height: h}).catch(() => {}); await sleep(500);
    const bad = await pc.evaluate(() => ['#btnRun', '#btnFrame', '#btnNest', '#btnSettings', '#machinePill', '#btnImport', '#view', '#rtProd'].filter((q) => { const r = document.querySelector(q).getBoundingClientRect(); return !r.width || r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1; }));
    R.ok(!bad.length, `${w}×${h}: controles principales a la vista ${bad.join(' ')}`); await pc.screenshot({path: `${OUT}/${w}.png`});
  }
  // Ocultar paneles: el centro ocupa el hueco y el panel derecho conserva su ancho, en cada combinación.
  for (const [w, h] of [[1920, 1000], [1440, 900], [1024, 700]]) {
    await pc.setViewportSize?.({width: w, height: h}).catch(() => {}); await sleep(300);
    for (const [name, cls] of [['todo', ''], ['sin Diseños', 'left-off'], ['taller', 'shop'], ['taller sin Diseños', 'shop left-off'], ['solo la mesa', 'focus-mode'], ['solo la mesa sin Diseños', 'focus-mode left-off'], ['taller solo la mesa', 'shop focus-mode']]) {
      const r = await pc.evaluate((cls) => {
        const b = document.body, all = ['left-off', 'shop', 'focus-mode'], was = all.filter((c) => b.classList.contains(c)); b.classList.remove(...all); if (cls) b.classList.add(...cls.split(' '));
        const box = (q) => { const x = document.querySelector(q).getBoundingClientRect(); return x.width ? x : null; }, L = box('main.layout .panel.left'), C = box('main.layout .stage'), R = box('main.layout .panel.right'), f = cls.includes('focus'), noL = f || cls.includes('left-off');
        const near = (a, c) => Math.abs(a - c) < 1.5, row = near(C.top, 64) || C.top > 0;
        const ok = !!L === !noL && !!R === !f && near(C.left, L ? L.right : 0) && near(C.right, R ? R.left : innerWidth) && (!R || (near(R.right, innerWidth) && R.width <= 480 && near(R.top, C.top))) && C.width >= 200 && row;
        const t = JSON.stringify([L, C, R].map((x) => x && [x.left, x.right].map(Math.round))); b.classList.remove(...all); if (was.length) b.classList.add(...was); return {ok, t};
      }, cls);
      R.ok(r.ok, `${w} · ${name}: paneles en su lugar ${r.t}`);
    }
  }
  await pc.click('#btnLeftHide'); await sleep(400); await pc.screenshot({path: `${OUT}/sin-disenos.png`});
  R.ok(await pc.evaluate(() => document.body.classList.contains('left-off') && document.getElementById('reopenLeft').offsetWidth > 0), 'ocultar «Diseños» con su botón deja la pestaña para volver');
  await pc.click('#reopenLeft'); await sleep(300); R.ok(await pc.evaluate(() => !document.body.classList.contains('left-off')), 'y la pestaña lo vuelve a mostrar');
  // Ida y vuelta a la clásica sin perder nada.
  const ids = () => pc.evaluate(() => [...document.querySelectorAll('[id]')].map((e) => e.id).sort().join());
  const tree = () => pc.evaluate(() => ['rail', 'canvasWrap', 'machinePill', 'machSwitch', 'palette', 'toolbar'].map((i) => document.getElementById(i)?.parentElement?.className + '>' + [...(document.getElementById(i)?.parentElement?.children || [])].indexOf(document.getElementById(i))).join('|'));
  const before = await ids(), t0 = await tree();
  const ui = async (v) => { await pc.click('#btnSettings'); await sleep(400); await pc.evaluate((v) => { const s = [...document.querySelectorAll('dialog[open] select')].find((x) => [...x.options].some((o) => o.value === 'classic')); s.value = v; s.dispatchEvent(new Event('change')); [...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent === 'Guardar').click(); }, v); await sleep(700); };
  await ui('classic');
  R.ok(await pc.evaluate(() => !document.documentElement.classList.contains('v3') && document.querySelectorAll('#rail > .rail-btn').length === 8 && !!document.querySelector('#canvasWrap > #toolbar') && !!document.querySelector('#canvasWrap > #palette') && !document.getElementById('modBar') && !document.querySelector('.v3-only')?.offsetParent), 'la interfaz clásica vuelve tal como estaba'); await pc.screenshot({path: `${OUT}/clasica.png`});
  await ui('v3'); R.ok(await ids() === before && await tree() === t0, 'y de regreso a LZ Pro todo queda en el mismo lugar');
  for (const v of ['design', 'orders', 'nest']) { await pc.click(`.rail-btn[data-view=${v}]`); await sleep(500); }
  R.ok(await pc.evaluate(() => document.body.dataset.view === 'nest'), 'las pestañas de arriba cambian de apartado');
  R.ok(!errors.length, 'sin errores de JavaScript ' + errors.join(' | '));
} catch (e) { R.ok(false, e.message); } finally { console.log(JSON.stringify(R.list.filter((x) => !x.ok))); cleanup(); process.exit(0); }
