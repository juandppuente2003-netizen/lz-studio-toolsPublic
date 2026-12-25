# LZ Nest · Fibra (EZCAD2 / tarjeta BJJCZ LMC) — investigación y diseño

Fecha: 25 dic 2026. Máquina prevista: SAGAON fibra 30 W «Negro» (Q-switch), con eje rotatorio, software EZCAD2.

## 1. La tarjeta y el protocolo
- Las fibras con EZCAD2 usan una tarjeta BJJCZ (LMCV4-FIBER-M u otra LMC). USB VID 0x9588, PID 0x9899 («USBLMCV4»). Controla el cabezal galvo por XY2-100 (DB25).
- El protocolo fue descifrado por Balor (Bryce Schroeder) y está implementado en **galvoplotter** (MIT, pip `galvoplotter`, depende de `pyusb`) y en el driver `balormk` de **MeerK40t** (MIT). LZ Nest usa galvoplotter como base del conector de fibra.
- Coordenadas galvo: 0–65535 por eje, centro 0x8000. Unidades por mm = 65536 / campo (mm), o la escala que trae el archivo COR.
- Comandos en «listas»: salto (jump), marca (mark), retardos, velocidad de marca/salto, potencia (0–0xFFF), frecuencia (periodo = 20000/kHz), ancho de pulso (MOPA), puerto de luz roja (pin 8 por defecto), eje extendido (rotativo: `move_axis_to`, posición de 32 bits, velocidad mínima/máxima y aceleración).
- Al conectar se inicializa la tarjeta y se carga la tabla de corrección (COR, 65 × 65 puntos) o una tabla en blanco.
- Detalle encontrado: `rotary_position()` de galvoplotter 0.2.0 decodifica mal la posición; MeerK40t usa `p1 | p2 << 16`. El conector de LZ Nest usa la forma correcta.

## 2. Driver USB en Windows (lo único que no se puede evitar)
- EZCAD2 usa su propio driver (BJJCZ). Las apps abiertas (LightBurn, MeerK40t, LZ Nest) necesitan **WinUSB** (con Zadig) para hablar con la tarjeta por libusb. Los dos drivers no son intercambiables: mientras esté WinUSB, EZCAD2 no conecta, y viceversa.
- LightBurn tiene el mismo requisito; su documentación explica cómo regresar al driver de EZCAD2 (apagar/encender o reinstalar el driver original). Con Zadig el cambio toma ~20 s.
- LZ Nest: el conector de fibra usa `libusb-package` (trae libusb-1.0.dll) + pyusb. La guía de conexión explica el cambio a WinUSB y cómo volver a EZCAD2. Probar en la máquina real (Fase 2).

## 3. Archivos de configuración de EZCAD2
- **markcfg7** (carpeta `plug` de EZCAD2; a veces markcfg0): archivo de texto `[LMC_CFG]` con `CLAVE=VALOR`. Claves útiles:
  - Campo: `FIELDSIZE`, `FIELDOFFSETX`, `FIELDOFFSETY`, `FIELDANGLE`.
  - Galvo: `GALVOX` (qué espejo es X), `GALVONEGATE0/1` (invertir), `GALVOASPECT0/1` (escala), `GALVODISTOR0/1` (abombado), `GALVOTRAPEDISTOR0/1` (trapecio), `GALVOHORVER0/1`.
  - Fuente: `LASERTYPE`, `ENFPK`, `FPK`, `MINPWMFREQ`, `MAXPWMFREQ`.
  - Luz roja: `REDLIGHTSPEED`, `REDLIGHTSCALE`, `REDLIGHTSCALEY`.
  - Rotativo (eje extendido): `AXIS*0`/`AXIS*1` — pasos por revolución (p. ej. 12800), distancia por revolución, velocidades mínima/máxima.
  - `CORFILE` (ruta del COR; puede apuntar a otra unidad, se busca junto al markcfg7).
  - Números en formato `1.000000e+002`; textos chinos en `STOPIOMSG*` (leer como UTF-8 / tolerante).
- **COR**: tabla de corrección de lente 65 × 65. Dos formatos: `LMC1COR_1.0` (UTF-16 al inicio, doubles; escala en el double 43 del encabezado) y el antiguo (enteros de 32 bits; escala en un double tras 6 bytes). Si no hay COR, la escala/abombado/trapecio del markcfg7 se aplican en software.

## 4. Parámetros de una capa de fibra
Potencia %, velocidad (mm/s, miles), frecuencia (kHz; en Q-switch típicamente 20–80), ancho de pulso (ns, solo MOPA), pasadas, relleno (intervalo de línea, ángulo, cruzado, bidireccional), wobble, y retardos del galvo (Laser On/Off TC, End TC, Polygon TC, salto corto/largo).
- Regla útil (GWEIKE): relleno en una dirección tiende a negro; relleno cruzado tiende a blanco.
- Desenfocar un poco ensancha el haz y da blanco más brillante en anodizado (Epilog).

## 5. Rotativo con galvo (lo principal para termos)
Modelo de LightBurn (el estándar):
- Tipo mandril o rodillos; **pasos por rotación** (comunes: 9 600, 12 800, 25 600); Prueba = 360° y regreso.
- Rodillos: diámetro del rodillo motriz (una vez); el diámetro del termo no afecta. Mandril: diámetro del objeto exacto (calibrador), el mayor si es cónico.
- **Partir en franjas (split)**: se marca una franja en la línea central, se gira el objeto, se marca la siguiente. Franja mínima = circunferencia ÷ pasos por rotación (rodillos: circunferencia del rodillo). Franjas chicas = mejor en cónicos/irregulares; grandes = más rápido. Foro: 2–3× el intervalo de línea para anealing fino; ~5 mm común en termos; 10× el intervalo en powder coat.
- **Traslape**: pequeño al quitar pintura/anodizado; en anealing puede dejar marcas.
- Eje Y: relleno a 0° (líneas a lo largo del termo, perpendicular al giro).
- «Todas las figuras en cada franja» (sin regresar el rodillo) es lo mejor para rodillos; «en orden de figura» para mandril.
- Si pierde pasos o patina: bajar velocidad máxima y subir aceleración.

## 6. Puntos de partida por material (30 W Q-switch, a confirmar con prueba de matriz)
| Uso | Potencia | Velocidad | Frecuencia | Intervalo | Relleno | Pasadas |
|---|---|---|---|---|---|---|
| Termo powder coat (quitar pintura) | 60 % | 1000 mm/s | 40 kHz | 0.03 mm | cruzado | 2 |
| Aluminio anodizado blanco (plumas, placas) | 70 % | 1000 mm/s | 40 kHz | 0.03 mm | cruzado | 1 |
| Acero inoxidable negro | 40 % | 320 mm/s | 80 kHz | 0.01 mm | una dirección | 1 |
| Acero inoxidable blanco | 35 % | 1000 mm/s | 35 kHz | 0.05 mm | cruzado | 1 |
| Latón blanco | 80 % | 1000 mm/s | 40 kHz | 0.05 mm | cruzado | 1 |
| ABS bicapa | 35 % | 1500 mm/s | 30 kHz | 0.04 mm | una dirección | 1 |
| Grabado profundo acero | 50 % | 500 mm/s | 20 kHz | 0.05 mm | una dirección | 5+ |
Fuentes: tablas GWEIKE 30 W, Epilog Fusion (fibra), StyleCNC (powder coat), foros LightBurn. El powder coat varía por marca y color: siempre probar en el fondo del termo.

## 7. Diseño en LZ Nest
- **Dos apartados**: K40 (ventana actual, sin cambios) y **Fibra** (ventana propia). La de Fibra usa el mismo editor (importar, texto, acomodo, capas) pero con almacenamiento separado (partición de sesión propia), su propia biblioteca de materiales, su propio conector (puerto 17841, `userData/fiber`) y su propio Python. Se pueden tener abiertas las dos a la vez.
- Capas en Fibra: Grabado (negro/imágenes) = relleno; Marcado (azul) = contorno; Corte (rojo) = contorno con más pasadas. Cada una con potencia, velocidad, frecuencia, pulso, pasadas, intervalo, ángulo, cruzado, wobble.
- Seguridad (igual que K40): importar/previsualizar/abrir nunca dispara; Iniciar pide confirmación; luz roja solo con clic; paro siempre disponible; simulación claramente marcada; nunca reinicia solo un trabajo interrumpido.

## 8. Fases
1. (sin máquina) Importar markcfg7/COR, perfil, parámetros, vista previa, conector en simulación, biblioteca inicial, cuadro de 50 mm y corrección de escala, prueba de orientación. ✅ 2.1.0
2. (con máquina) WinUSB, conectar, luz roja, cuadro de prueba, medidas exactas, paro.
3. Rotativo por franjas (lógica lista en simulación en 2.1.0; calibrar con termos de 20 y 30 oz).
4. Prueba de matriz, plantilla de plumas, fotos, producción en serie.

## Fuentes
- galvoplotter (PyPI, MIT) y MeerK40t balormk (MIT): código revisado.
- LightBurn docs: Add Galvo (markcfg7/markcfg0, carpeta plug), Configure Galvo Settings, Rotary Mode (Galvo) 2.1, Galvo Driver Installation.
- Foros LightBurn: contenido de markcfg7 (claves), split size en termos, powder coat 30 W.
- GWEIKE «Fiber Laser Marking Parameters», Epilog Fusion material settings (fibra), StyleCNC powder-coated tumblers.
