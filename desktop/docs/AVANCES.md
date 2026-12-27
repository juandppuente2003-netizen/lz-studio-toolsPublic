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

## Etapa 5 · Acomodo y sobrantes · 1.33.0
✅ Motor (`nest-core.js`): `sheetSpecs` por hoja con contorno irregular y obstáculos (piezas fijas, zonas inútiles),
   marcados de forma conservadora en la rejilla. Sin `sheetSpecs` el acomodo es idéntico al anterior.
✅ Retazos (`renderer/offcuts.js` + diálogo): material, espesor, medidas, contorno (rectángulo, dibujado, SVG o cámara),
   zonas inútiles, foto, ubicación, fecha y estado (disponible/reservado/usado). Reservar para pedido, usar como hoja
   (con «volver a la hoja completa») y consumo confirmado al terminar un corte real, una sola vez (`consume` devuelve
   false si ya se descontó).
✅ Cámara: rectifica la imagen con la calibración de 4 puntos, umbral de Otsu, componente principal, contorno y
   simplificación; confianza y ajuste manual antes de guardar. Sugerencia de material por color con incertidumbre;
   nunca fija parámetros del láser.
✅ Piezas fijas (clic derecho / L): no se mueven al arrastrar ni al acomodar; son obstáculos con separación.
✅ Comparación: anterior + alternativas (una por hilo, sin repetidas) con colocadas, hojas, % de hoja completa, sobrante
   útil, desperdicio y traslado; el ganador por criterio se calcula contra todas (también el anterior). Nada cambia
   hasta aceptar; «Conservar el anterior» deja todo igual.
✅ Resultado: colocadas/pendientes, % hoja completa vs % franja usada, sobrante reutilizable, área desperdiciada y
   comparación con el acomodo anterior.
✅ Caso 24 rectángulos 80 × 40 en 400 × 400 (margen 3, separación 2, giro 90°, precisión 0.5): 24/24, 48.0 % de la hoja,
   76.6 % de la franja usada (374.5 × 250.5 mm), separación mínima real 2.00 mm y margen 3.00 mm.
Pruebas: `test/nest-stage5.test.mjs` (en `npm test`: 24 rectángulos, varias hojas, huecos, retazo en L con zona inútil,
piezas fijas, inventario y detección sintética); `test/e2e-stage5.mjs` (12 OK, incluida búsqueda cancelable: cuadro en
4 ms y detención en 13 ms).
🟡 Detección con cámara probada solo con imágenes sintéticas (sin cámara física aquí).

## Etapa 6 · Producción en serie y cotización · 1.34.0
✅ `renderer/series.js`: CSV (separador automático, comillas, UTF-8 o Windows-1252) y XLSX leído en el propio programa
   (zip + XML, sin dependencias). Fórmulas: se usa el valor guardado y se avisa; macros (xlsm): se rechaza el archivo.
   Todo como texto: conserva acentos y ceros iniciales. Mapeo automático de columnas editable, validación por fila,
   repetidos (opción de omitirlos) y archivo de ejemplo.
✅ Precio: se conserva «ganancia sobre el costo» y se agrega «margen sobre la venta» (100 + 20 % = 120; margen 20 % = 125),
   margen < 100 % validado, descuento, extras por pieza y por pedido, IVA configurable y redondeo hacia arriba; utilidad
   y margen final. La última configuración se guarda (`seriesPricing`; la de cotizar el acomodo sigue en `profit`).
✅ Material: se cobra UNA de tres formas (neto, franja usada u hojas completas), nunca sumadas; nota sobre sobrantes.
✅ Plantillas por producto + cliente con versiones (geometría, texto, material, placa, hoja, accesorio, precios) y
   revisión de compatibilidad con la máquina configurada.
✅ Seguimiento por pieza (pendiente, en proceso, terminada, rechazada, por repetir). Cada trabajo se cuenta una vez
   (por id de trabajo); una hoja consume material una vez aunque se interrumpa; las reposiciones se acomodan solas en
   hojas nuevas y su costo va aparte sin cambiar el cobro. Fotos al historial. Estimado contra real por hoja.
✅ Autoguardado de corridas y plantillas; la recuperación nunca reanuda órdenes físicas (Etapa 1).
Pruebas: `test/series.test.mjs` (en `npm test`) y `test/e2e-stage6.mjs` (10 OK). Pedido de 100 parches: CSV de 101
filas con 1 repetida → 100 piezas con nombres distintos en 3 hojas, sin encimarse; margen 40 %; hoja 2 interrumpida
(65 pendientes) y terminada; 2 rechazadas repuestas en la hoja 4; 100/100 buenas, 4 consumos (3 + reposición) y el cobro
al cliente sin cambios.
🟡 Los cortes del caso se registraron como terminados desde la prueba (sin máquina real).

## Etapa 7 · Descarga, actualizaciones y documentación · 2.0.0
✅ `web/nest.html` (rama main) rediseñada: identidad LZ Studio, captura real de 1.34 y demo de 32 s grabada de la app con
   el conector en SIMULACIÓN (marcada en el video y en el pie), funciones, compatibilidad y requisitos, qué funciona sin
   internet / la primera vez / con internet, instalación con comprobación SHA-256 (sin recomendar saltarse avisos sin
   verificar el origen), actualizaciones, celular (QR), novedades, solución de problemas y enlace al manual. En celular:
   copiar o compartir el enlace. Galería preparada y oculta hasta tener fotos autorizadas (`nest/media.json`).
✅ Versión y tamaño del instalador desde `latest.json`, versión de la app desde `code.json`, novedades desde `news.json`
   (lo genera `publish-update.mjs`). Ninguna versión fija en el HTML.
✅ Descarga: 3 intentos por parte con espera creciente, reutiliza partes ya verificadas, SHA-256 de cada parte y del
   instalador completo, mensajes claros. Probado: 468 MB en 14 s, SHA-256 idéntico al publicado.
✅ Firma de código lista (`scripts/sign-windows.mjs`, `docs/FIRMA-WINDOWS.md`): credenciales solo por variables de entorno.
   Estado: PENDIENTE (no hay certificado).
✅ `docs/MANUAL.md`: instalación limpia, actualización, migración, recuperación, compatibilidad y reversión.
✅ Las actualizaciones (botón y al cerrar) no se aplican con la máquina trabajando ni con estado incierto.
⏳ Publicar la página en la web oficial: el push a `main` fue bloqueado por el modo automático; espera aprobación.

## 2.0.3 – 2.0.4
✅ 2.0.3: con rotativo se apagan y bloquean «Grabar por partes» y «Grabar por zonas» (el grabado sale de corrido).
✅ 2.0.4: el conector vuelve a instalarse aunque haya una carpeta `__pycache__`; `publish-update.mjs` ya no publica cachés.

## Fibra (EZCAD2) · 2.1.0
Investigación y diseño completos en `docs/FIBRA.md` (protocolo LMC, markcfg7, COR, parámetros, rotativo, materiales, fuentes).
✅ Dos apartados: «K40 | Fibra» arriba a la derecha. La fibra abre su propia ventana (`index.html?machine=fiber`) con el
   mismo editor, partición de almacenamiento propia (`persist:lzfiber`), sesión y ajustes en archivos propios
   (`fibra-sesion.lznest`, `fibra-ajustes.json`), su propio conector (127.0.0.1:17841, `userData/fiber`, token propio) y su
   propio Python (galvoplotter 0.2.0 MIT + pyusb + libusb-package). El IPC se enruta por ventana; la K40 no cambia
   (prueba: sus ajustes solo difieren en `savedAt`/`seenVersion`).
✅ `renderer/fiber/core.js`: markcfg7 (texto [LMC_CFG]), COR (dos formatos), mm → galvo con 8 orientaciones, ángulo,
   desplazamiento y corrección de escala; relleno nonzero/evenodd con blanco que borra, cruzado y bidireccional; franjas
   del rotativo (mandril/rodillos, traslape solo en contornos, regreso al inicio); estimación; cable `lz-fiber/v1`;
   materiales de partida 30 W; matriz; cuadro de 50 mm.
✅ Conector `connectors/fiber/fiber_bridge.py` (copiado a `renderer/fiber-connector`): no abre el USB al iniciar; luz roja
   con confirmación y apagado a los 60 s; /prepare valida campo, potencia, velocidad, frecuencia, pulso y coordenadas;
   /run con confirmación; cancelar detiene la lista en la tarjeta; nunca reanuda solo. Simulación = mismo código de listas
   de galvoplotter con conexión falsa (cuenta marcas reales).
✅ Interfaz: Capas con frecuencia/pulso/intervalo/ángulo/cruzado; material de fibra + guardar propios; panel Máquina con
   Simulación, perfil EZCAD2 (importar markcfg7 con búsqueda del COR, cargar COR), campo, fuente Q-switch/MOPA, límites,
   orientación con prueba de flecha (luz roja), retardos, cuadro de 50 mm y corrección de escala; rotativo con prueba de
   360° y configuraciones por termo; guía del driver WinUSB y regreso a EZCAD2. Vista previa de la fibra y prueba de matriz.
✅ Las actualizaciones no reinician la app con la fibra trabajando; al cerrar se libera su USB si está libre.
Pruebas: `test/fiber.test.mjs` (en `npm test`), `connectors/fiber/test_fiber_bridge.py` (29 OK, simulación) y
`test/e2e-fiber.mjs` (27 OK: ventana, aislamiento, simulación, luz roja, trabajo, rotativo, vista previa, matriz,
material, cuadro de 50 mm). K40: e2e-rotary-lock y etapa 2 siguen OK.
🟡 Nada probado con la máquina real (no ha llegado). Pendiente Fase 2: driver WinUSB, conectar, luz roja, orientación,
   cuadro de 50 mm, paro; Fase 3: calibrar rotativo con termos de 20 y 30 oz; Fase 4: probar materiales con la matriz.

## Interfaz LZ Pro y orden de corte · 2.2.0
✅ `renderer/lz3.css` (tokens, controles, paneles), `lz3-layout.js` (solo mueve elementos existentes; reversible),
   `lz3-panel.js` (tabla de capas y ayudas «?»), `lz3-rulers.js` (reglas fijas). Todo vive bajo `<html class="v3">`.
✅ Ajustes › Interfaz: LZ Pro (por defecto) o Clásica. Cada una guarda su color (`accentV3` / `accent`).
✅ Orden de corte: `smartOrder(paths, origen, {route, start, dir, prioOf, trace})`. Sin opciones el resultado es idéntico
   al de 2.1.0 (comparado en 600 casos al azar). La prioridad se guarda en la pieza (`inst.prio`).
✅ El orden que se ve en la mesa sale de las mismas trayectorias que el trabajo final, con kerf y puentes incluidos.
✅ Pruebas: `test/planner.test.mjs` (en `npm test`) y `test/e2e-lzpro.mjs` (22). Etapas 1–6, rotativo y fibra OK en simulación.
🟡 Sin probar en la K40 real: las opciones nuevas de recorrido, inicio y sentido (la primera vez, en una pieza de descarte).

## Vectorizador · 2.3.0
✅ `renderer/vectorizer.js` (motor propio, sin dependencias ni GPL), `vectorizer-worker.js`, `vectorizer-ui.js` (ventana común de Diseño y Acomodo).
✅ Limpieza → contorno entre píxeles (marching squares) → esquinas por cruce de rectas → Bézier (Schneider). Colores por mezcla local; línea central Zhang-Suen.
✅ Pruebas: `test/vectorizer.test.mjs` (en `npm test`) y `test/e2e-vector.mjs`.
🟡 Límites: imágenes de menos de ~350 px pierden letra fina; la línea central no conviene en letra gruesa ni conserva puntos sueltos.

## 2.4.0 · Base para termo
✅ `renderer/termo-base.js` (geometría), `renderer/termo-base-ui.js` (ventana y 3D por software, sin WebGL). `test/termo-base.test.mjs`: 36 diseños,
   armado pieza por pieza desde arriba, apoyos, topes y agujeros. `test/e2e-termo-base.mjs`: ventana y paso al Acomodo.
🟡 Sin cortar ni probar en físico: falta confirmar medidas de termos reales, holgura del acrílico y agujeros de la mesa de fibra.
