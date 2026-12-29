// Copia los módulos compartidos con la web (misma lógica de importación y de trabajos K40).
import {copyFileSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..'), src = join(root, '..', 'web', 'box'), dst = join(root, 'renderer', 'lib');
mkdirSync(dst, {recursive: true});
// job-ops.js y cut-optimizer.js ya NO se copian: la app tiene su versión acelerada (mismos resultados) y copiarlos la borraría.
for (const f of ['svg-import.js']) {
  // Las rutas «?v=» de la web no hacen falta en la app.
  writeFileSync(join(dst, f), readFileSync(join(src, f), 'utf8').replace(/(from '\.\/[a-z0-9-]+\.js)\?v=[0-9.]+'/g, "$1'"));
}
// Generador de cajas de Box (para ajustar la caja desde el Acomodo): módulos puros, sin interfaz.
{
  const bg = join(root, 'renderer', 'boxgen'); mkdirSync(join(bg, 'vendor'), {recursive: true});
  const seen = new Set(), todo = ['geometry.js', 'layout-plus.js', 'cut-optimizer.js'];
  while (todo.length) {
    const f = todo.pop(); if (seen.has(f)) continue; seen.add(f);
    const text = readFileSync(join(src, f), 'utf8');
    for (const m of text.matchAll(/(?:import|export)[^'"]*?from\s*['"]\.\/([a-z0-9-]+\.(?:js|mjs))(?:\?[^'"]*)?['"]/g)) todo.push(m[1]);
    for (const m of text.matchAll(/from\s*['"]\.\/vendor\/([a-z0-9-]+\.mjs)['"]/g)) copyFileSync(join(src, 'vendor', m[1]), join(bg, 'vendor', m[1]));
    writeFileSync(join(bg, f), text);
  }
}
// Bibliotecas de terceros (fuentes y desplazamiento de contornos), copiadas de node_modules.
const vend = join(root, 'renderer', 'vendor'); mkdirSync(vend, {recursive: true});
for (const [from, to] of [['opentype.js/dist/opentype.module.js', 'opentype.module.js'], ['clipper-lib/clipper.js', 'clipper.js'], ['qrcode-generator/dist/qrcode.mjs', 'qrcode.mjs'], ['paper/dist/paper-core.min.js', 'paper-core.min.js']]) copyFileSync(join(root, 'node_modules', from), join(vend, to));
// Limpieza con IA del vectorizador: motor (MIT) y modelo Real-ESRGAN (BSD-3), con sus licencias.
{
  const ai = join(vend, 'ai'), ort = join(root, 'node_modules', 'onnxruntime-web', 'dist'), model = join(root, '..', 'web', 'models', 'realesr-general-x4v3-cnn'); mkdirSync(ai, {recursive: true});
  for (const f of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) copyFileSync(join(ort, f), join(ai, f));
  copyFileSync(join(model, 'model.onnx'), join(ai, 'limpieza.onnx')); copyFileSync(join(model, 'LICENSE'), join(ai, 'LICENSE-modelo.txt'));
}
// Fuente Inter (variable) e íconos Lucide (ISC) usados por la interfaz.
copyFileSync(join(root, 'node_modules', '@fontsource-variable', 'inter', 'files', 'inter-latin-wght-normal.woff2'), join(vend, 'inter.woff2'));
const ICONS = ['smartphone', 'wifi', 'flip-horizontal-2', 'flip-vertical-2', 'copy', 'group', 'ungroup', 'contrast', 'pencil', 'align-center-vertical', 'align-center-horizontal', 'sliders-horizontal', 'settings-2', 'trash-2', 'scan', 'circle-help', 'rocket', 'eye', 'eye-off', 'mouse-pointer-2', 'hand', 'ruler', 'keyboard', 'sun', 'moon', 'panel-left-close', 'hard-hat', 'library', 'refresh-cw', 'crosshair', 'zoom-in', 'zoom-out', 'layout-grid', 'clipboard-list', 'box', 'hard-hat', 'cup-soda', 'shirt', 'sparkles', 'folder-open', 'save', 'file-up', 'type', 'shapes', 'undo-2', 'redo-2', 'download', 'settings', 'maximize', 'camera', 'play', 'flame', 'layers', 'cpu', 'home', 'crosshair', 'unlock', 'arrow-up', 'arrow-down', 'arrow-left', 'arrow-right', 'pause', 'square', 'x', 'circle-alert', 'circle-check', 'info', 'triangle-alert', 'refresh-cw', 'plug', 'unplug', 'zap', 'scan-line', 'wand-sparkles', 'list-ordered', 'history', 'grid-3x3', 'ruler', 'search', 'plus', 'trash-2', 'rotate-cw', 'square-dashed-mouse-pointer', 'mouse-pointer-2', 'pen-tool', 'pencil', 'minus', 'square', 'circle', 'pentagon', 'star', 'pipette', 'lock', 'lock-open', 'chevron-up', 'chevron-down', 'chevron-right', 'align-start-vertical', 'align-end-vertical', 'align-start-horizontal', 'align-end-horizontal', 'align-horizontal-distribute-center', 'align-vertical-distribute-center', 'squares-unite', 'squares-subtract', 'squares-intersect', 'squares-exclude', 'split', 'scissors', 'image', 'palette', 'swatch-book', 'upload', 'file-plus', 'send', 'rotate-ccw', 'bring-to-front', 'send-to-back', 'panel-left-open', 'panel-right-close', 'panel-right-open', 'magnet', 'spline', 'waypoints', 'sticker', 'frame', 'check', 'spline-pointer', 'type-outline', 'paint-bucket', 'blend', 'layers-2', 'square-dashed', 'arrow-up-to-line', 'arrow-down-to-line', 'text-cursor-input', 'repeat', 'combine', 'pen-line', 'route', 'maximize-2', 'activity'];
const icons = {};
for (const n of ICONS) { const svg = readFileSync(join(root, 'node_modules', 'lucide-static', 'icons', n + '.svg'), 'utf8'); icons[n] = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>[\s\S]*$/, '').replace(/\s+/g, ' ').trim(); }
writeFileSync(join(root, 'renderer', 'vendor', 'icons.js'), '// Íconos Lucide (licencia ISC, https://lucide.dev).\nexport const ICONS = ' + JSON.stringify(icons) + ';\n');
console.log('lib sincronizada');
