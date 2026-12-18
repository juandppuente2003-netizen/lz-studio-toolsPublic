# LZ Nest · avances del plan 1.29 → 2.0

Lista persistente para continuar sin repetir trabajo. Cada etapa: qué se hizo, archivos, pruebas y pendientes.
Leyenda: ✅ implementado y verificado (simulación/pruebas) · 🟡 implementado sin poder probarse aquí · ⏳ falta.

## Línea base (1.28.1)
- `npm test` pasaba completo (nest, parts, rotary, kerf, stress).
- Reproducción de los tres fallos de máquina/celular: `docs/etapa1-reproduccion-1.28.1.txt`
  (`node test/machine-repro.mjs` sobre 1.28.1): A) `run()` devolvía `undefined` y el celular ya había dicho «ok»;
  B) `goto 20,20` antes de confirmar; C) sin registro del trabajo para el celular.

## Etapa 1 · Confiabilidad de máquina y celular · 1.29.0
✅ Estado del trabajo centralizado en la PC (`renderer/remote/job-state.js`): id de solicitud y de trabajo, fases
   (recibida, validando, esperando confirmación, posicionando, preparando, enviando, ejecutando, pausa, reanudando,
   cancelando, cancelado, terminado, no enviado, error, desconocido). Las fases de máquina salen solo de estados del
   conector. Avance estimado, datos transferidos y fin confirmado van por separado.
✅ `machine.run` por fases: validar y calcular sin mover → confirmar → verificar trabajo, sesión y posición → posicionar →
   preparar y ejecutar. Cancelar o fallar antes de posicionar = cero órdenes de movimiento y corte.
✅ Celular: «Revisar antes de iniciar» con miniatura, medidas, material, origen, movimiento previo, capas, velocidad,
   pasadas, fuente de potencia y tiempo; «Estoy junto a la máquina» obligatorio; la confirmación va ligada a la huella
   del trabajo exacto (si cambia el diseño, la configuración, la sesión o la posición, se rechaza).
✅ Sin duplicados: misma solicitud = un solo `/run`; dos celulares = uno corre y el otro recibe «ocupada».
✅ Pérdida de comunicación: fase «desconocido», hora del último estado, consulta de solo lectura más lenta, nunca
   reenvía ni anuncia éxito; si el conector queda libre sin resultado, se exige Recuperar (y se olvida la posición).
✅ Barra del trabajo activo en todos los apartados de la PC; tarjeta del trabajo en todas las pestañas del celular;
   enlaces separados celular–PC y PC–K40; con datos de más de 5 s no se permite mover ni iniciar desde el celular.
✅ Historial: el resultado real se registra una sola vez (también tras reiniciar la app con un trabajo en curso).
✅ Controles táctiles del celular de 44 px o más.
Pruebas: `test/machine.test.mjs` (18 casos, en `npm test`); `test/e2e-stage1.mjs` (Electron + conector en simulación +
celular a 360/390/430 px y horizontal; 8 comprobaciones).
🟡 Sin probar en hardware: Wi-Fi real, USB real desconectándose, K40 física. Solo simulación.

## Etapa 2 · Rotativo, resolución y calidad · 1.30.0
✅ Perfiles por accesorio (`renderer/rotary-profiles.js`): cama plana, rodillos y mandril con factor Y, diámetro de la zona
   grabada, modelo de termo (con lista de modelos guardados), sentido de giro, paso preferido, calibración y muestras.
   Al cambiar de accesorio se guardan los del actual y se restauran los propios del nuevo.
✅ Migración: solo el accesorio que estaba en uso conserva su factor; el otro empieza en 1. Copia en `rotaryBackupV1`;
   los campos de siempre (scale, diameter, chuckK, type, enabled) siguen como espejo, así 1.29 puede leerlos (reversión).
✅ Se conservan la línea de prueba de 50 mm y el recálculo del mandril por diámetro; la calibración queda guardada.
✅ Resolución efectiva (`renderer/resolution.js`): el conector acepta pasos enteros de 1 a 40 unidades de 0.0254 mm
   (`connector/operations.py`). Paso pedido y efectivo en mm, pulgadas y líneas/pulgada en Y, desviación %, ampliación
   de líneas en el diálogo de grabado, y aviso antes de enviar (PC y celular) si no se puede representar.
✅ Caso de regresión: 0.002 in con factores 1.00 y 0.50 → 0.0508 mm, 500 lpi; factor 0.20 (mínimo 1 unidad) → 0.127 mm,
   200 lpi. Se comprobó contra el paso que realmente viaja al conector (1 unidad).
✅ Pasadas intercaladas: posiciones efectivas; detecta repetidas y corrimientos de una línea completa; no sube potencia
   ni pasadas. `interleave()` marca también la línea completa como «misma línea» (solo cambia el nombre).
✅ Sentido invertido: el diseño se refleja dentro de la hoja antes de escalar (`bedDesign({mirrorH})`), por defecto normal.
✅ Revisiones del rotativo antes de enviar: circunferencia, tamaño final, calibración, cambio de diámetro, bordes, origen.
✅ Muestras guardadas por accesorio con comparación contra los ajustes actuales.
✅ Restricciones de Home con rotativo sin cambios.
Pruebas: `test/resolution.test.mjs` (en `npm test`), `test/rotary.test.mjs` (sentido invertido), `test/e2e-stage2.mjs` (7 OK).
🟡 Sin validación física: que el paso efectivo explique o no rayas reales; medición de muestras en el termo.

## Etapa 3 · Escritorio y control móvil · 1.31.0
✅ Paleta base: fondo #090A0C, paneles #121417, campos #1B1E23, bordes #2C3036, texto #F5F5F5, secundario #A1A1AA,
   acción principal = acento (lima #C1F542 por defecto) con texto oscuro/claro según contraste; selección #38BDF8,
   aviso #F59E0B, error #EF4444. Negro = grabado, azul = marcado, rojo = corte (con texto en cada capa).
✅ Arriba: menús, proyecto, Guardar (con estado), búsqueda y conexión. Izquierda: diseños, cantidades, bandeja y hoja.
✅ Centro: reglas, zoom, coordenadas junto al cursor y referencia de inicio real dibujada en el lienzo.
✅ Abajo: hoja, piezas, bandeja, % de la hoja completa, tiempo y costo (sin el conteo duplicado de antes).
✅ Derecha: Capas · Posicionar · Máquina · Producción (+ Caja contextual). Posicionar distingue visitar un punto, fijar
   inicio y mover el diseño con el cabezal; flechas de 48 px; pasos 0.5/1/5/10/50; estado de posición.
   Máquina: conector, placa y fuente de potencia, rotativo, cámara, celular (QR). Producción: simulación, tiempo,
   costo, cola de hojas, historial y mantenimiento. (El antiguo diálogo «Configuración de la máquina» quedó repartido.)
✅ Paneles redimensionables y persistentes (arrastre, teclado, doble clic), pantalla completa F11, modo taller y
   atajos existentes; barra de acciones fija con el motivo cuando Iniciar/Marco están deshabilitados.
✅ Celular: objetivos ≥ 44 px, enlaces celular–PC y PC–K40 separados, trabajo activo en todas las pestañas.
Resoluciones verificadas (Linux + Xvfb, escalado emulado con --force-device-scale-factor, NO Windows real):
   1366×768, 1440×900, 1920×1080 al 100 %, 1920×1080 al 125 % (1536×864 lógicos) y al 150 % (1280×720 lógicos).
   Sin textos recortados detectados ni errores de JavaScript. Celular: 360, 390 y 430 px vertical y 844×390 horizontal.
🟡 Falta verificar en Windows 10/11 real con escalado del sistema y en un iPhone/Android real.

## Etapa 4 · Revisión de diseños y trayectorias · 1.32.0
✅ `renderer/review.js`: duplicados (sin importar inicio ni sentido), tramos compartidos, contornos de corte abiertos
   (casi cerrados ≤ 0.5 mm con corrección; abiertos mayores como nota, porque pueden ser ranuras), geometría degenerada,
   detalles menores que el kerf, piezas encimadas o fuera de la hoja y capas activas sin parámetros válidos. Las líneas
   abiertas de marcado no se reportan. Un mismo problema en todas las copias se reporta una vez («en N copias»).
✅ Cada hallazgo: pieza, hoja, gravedad, motivo y acción. «Ver» selecciona y acerca la vista con un recuadro;
   «Corregir» (cerrar contorno, quitar repetido o trazo sin largo) muestra antes/después, pide confirmación y se deshace.
✅ Cortes compartidos: YA existía el optimizador de cortes (`lib/cut-optimizer.js`, el de Box) que los une dentro de la
   capa de corte y verifica que no se pierda ningún tramo. No se duplicó: la revisión informa cuánto se ahorra en las
   trayectorias finales (después de kerf y puentes). Con kerf > 0 las piezas ya no comparten orillas. Con puentes se avisa.
✅ `renderer/toolpath.js`: estimación RELATIVA de calor por cercanía y tiempo entre recorridos (sin temperaturas) y
   capa en el lienzo; `smartOrder(..., {spread})`: orden alternado entre piezas que respeta adentro → contorno.
   Se muestra el pico relativo de ambos órdenes y cuánto traslado extra cuesta (puede no haber mejora).
Pruebas: `test/review.test.mjs` (en `npm test`); `test/e2e-stage4.mjs` (14 OK: detección, corrección con confirmación,
deshacer, 320 → 280 mm en trayectorias finales con el optimizador, orden alternado sin perder corte, sin errores JS).
🟡 Pendiente de validar en material: si el orden alternado reduce de verdad deformación o quemado (no hay medición).
⏳ No se implementó unir cortes en la capa de marcado (el optimizador existente trabaja en la de corte).
