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
