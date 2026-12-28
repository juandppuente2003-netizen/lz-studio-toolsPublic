# LZ Nest · manual de instalación, actualización y recuperación

LZ Nest es la app de escritorio de LZ Studio para acomodar, grabar y cortar con una láser K40 (placa M2 Nano o M3 Nano).
Funciona en Windows 10 y 11 de 64 bits.

## 1. Instalación limpia
1. Descarga el instalador desde **https://www.lzstudiotools.com/nest.html**. Es la única fuente oficial.
2. Antes de abrirlo, comprueba que el archivo es el publicado:
   - En la página se muestra el **SHA-256** del instalador.
   - En PowerShell, en la carpeta de Descargas: `Get-FileHash .\LZ-Nest-<versión>-instalador.exe -Algorithm SHA256`.
   - Los dos valores deben ser **idénticos**. Si no lo son, no lo abras y vuelve a descargarlo.
3. Mientras no haya firma de código (ver §6), Windows puede mostrar «Editor desconocido» o «PC protegida». Solo si
   descargaste desde la página oficial y el SHA-256 coincide, elige «Más información › Ejecutar de todas formas».
4. Al abrir la app: pestaña **Máquina › Conectar** con la K40 prendida y el USB conectado.
5. Configura la placa (M2: potencia en la perilla; M3: potencia por USB solo si el PWM está cableado; compruébalo con
   el amperímetro). No supongas que toda M3 usa PWM.

## 2. Actualizaciones
- **De código (lo más común):** se descargan solas en segundo plano y se aplican al reiniciar la app (unos segundos, sin
  instalador). La app nunca se reinicia sola: tú pulsas «Reiniciar con …» o se aplica la próxima vez que la abras.
- **De instalador:** cuando cambia el motor de la app (Electron). Se instala al pulsar «Actualizar a …» o al cerrar.
- **Nunca durante un trabajo:** si la máquina trabaja o su estado quedó incierto, la app no aplica actualizaciones
  (termina el trabajo o usa Recuperar primero).
- El canal tarda hasta ~5 minutos en mostrar una versión recién publicada.

## 3. Actualizar desde una versión anterior y migración de datos
- Ajustes, materiales, pedidos, historial, retazos y plantillas se conservan.
- 1.30 migró el rotativo a perfiles por accesorio (cama plana, rodillos, mandril). Solo el accesorio que estaba en uso
  conservó su factor; el otro empieza en 1. Copia del rotativo anterior: `rotaryBackupV1` en los ajustes. Los campos de
  siempre se mantienen, así una versión anterior puede leer los ajustes.
- Los proyectos `.lznest` abren igual en versiones nuevas.

## 4. Recuperación
- **La app se cerró con un trabajo en curso:** al abrir, la app sigue el estado que informa el conector; nunca reenvía
  ni reanuda un corte por su cuenta. «Continuar trabajo sin terminar» siempre pide confirmación.
- **Se perdió la comunicación (USB o Wi-Fi):** se muestra la hora del último estado y no se anuncia éxito. Revisa la
  máquina (el paro físico siempre funciona) y pulsa **Recuperar**: la posición se olvida y hay que hacer Home.
- **Proyecto sin guardar:** la app guarda una copia automática y ofrece abrir el último trabajo al iniciar.
- **Producción en serie:** las corridas, plantillas y retazos se guardan solos; un corte interrumpido deja sus piezas
  pendientes y no se cobra ni se descuenta dos veces.

## 5. Compatibilidad
| Elemento | Compatible |
|---|---|
| Sistema | Windows 10 y 11, 64 bits |
| Máquina | K40 con M2 Nano o M3 Nano (panel físico o PWM según el cableado real) |
| Cama | 400 × 400 mm por defecto; configurable |
| Rotativo | Rodillos y mandril, con perfil y calibración por accesorio (línea de prueba de 50 mm) |
| Archivos | SVG, PNG, JPG, proyectos `.lznest`; datos de producción CSV y XLSX (sin macros ni fórmulas) |
| Celular | Navegador del celular en la misma red Wi-Fi que la PC (Android o iPhone). El celular controla la PC: no se conecta por USB a la máquina. |

Funciona **sin internet**: acomodo, diseño, grabado y corte, Box, mockups, herramientas DTF incluidas en el instalador y
control desde el celular (red local). **Con internet**: actualizaciones de la app y de las herramientas web, cuenta y
biblioteca en línea de LZ Studio.

## 6. Firma de código
Ver `docs/FIRMA-WINDOWS.md`. Estado actual: **pendiente** (sin certificado). La integración ya está lista.

## 7. Reversión
- Si una actualización de código falla al abrir **3 veces seguidas**, la app vuelve sola al código que trae el
  instalador y no vuelve a usar esa actualización.
- Para regresar a mano a la versión del instalador: cierra la app y borra la carpeta
  `%APPDATA%\LZ Nest\code` (tus ajustes, pedidos e historial no están ahí). Al abrir, se usa la versión instalada.
- Si una versión nueva cambia algo que no te sirve, avisa a LZ Studio: nunca borres tus ajustes para «arreglarlo».

## 8. Fibra (EZCAD2)
- Arriba a la derecha, **K40 | Fibra**. «Fibra» abre otra ventana con el mismo editor; sus ajustes, materiales, sesión y
  conector son propios. Puedes tener las dos abiertas.
- **Sin la máquina:** deja marcado «Simulación» en Máquina y pulsa Conectar. Todo funciona igual (luz roja, Iniciar,
  rotativo), pero no se usa el USB y siempre dice SIMULACIÓN.
- **Primera vez con la máquina:** copia la carpeta de EZCAD2 de su memoria USB; en Máquina › Perfil pulsa «Importar
  markcfg7…» (carpeta `plug`); si falta el COR, «Cargar COR…». Cambia el driver a WinUSB con Zadig (guía en Máquina).
  Quita «Simulación», Conectar, «Prueba de orientación», «Marcar cuadro de prueba (50 mm)» y corrige la escala.
- **Volver a EZCAD2:** desinstala el dispositivo en el Administrador de dispositivos (con su controlador) y reconecta, o
  reinstala el driver de EZCAD2. Mientras esté WinUSB, EZCAD2 no conecta, y viceversa.
- **Termos:** Máquina › Rotativo: tipo, pasos por rotación, diámetro (mandril) o del rodillo (rodillos), franja y
  traslape; «Probar giro (360°)»; guarda la configuración con el nombre del termo.
- **Seguridad:** lentes para 1064 nm y mampara. Iniciar siempre pide confirmación; Cancelar, Esc dos veces o el botón de la
  máquina detienen; nada se reanuda solo.

## 9. Interfaz LZ Pro y orden de corte
- Para volver a la ventana anterior: **Ajustes › Interfaz › Clásica**. No cambia tus trabajos ni tus materiales.
- **Capas:** velocidad, potencia y pasadas se cambian en la fila. El ojo solo oculta en pantalla; la casilla decide si se envía.
- **Capas › Orden de corte:** elige el recorrido, dónde empieza cada contorno y el sentido. Con una pieza elegida, «Primero» o
  «Al final» cambia su turno (también con clic derecho). Lo de adentro de una pieza siempre se corta antes que su contorno.
- Prueba un recorrido nuevo primero en material de descarte.

## 10. Vectorizar una imagen
- **Acomodo:** Herramientas › Vectorizar imagen (o clic derecho en la imagen). **Diseño:** Imagen › Vectorizar imagen.
- Elige el tipo; los ajustes se ponen solos. Arrastra la línea ámbar para comparar y usa la rueda para acercar.
- «Borrar o rellenar» quita manchas o tapa huecos con un clic. Ctrl+Z regresa el último.
- «Colores encimados» evita rendijas al imprimir o pegar vinil; apagado, cada color embona con el de al lado.

## 11. Base para termo (láser de fibra)
- Herramientas › Base para termo. Elige el termo y corrige sus medidas: boca, mitad, fondo y largo, sin tapa.
- «Agujeros de tu mesa»: ranuras ajustables, cuadrícula (distancia entre agujeros) o cuatro agujeros a la medida.
- Mide el grosor real del acrílico y corta primero la probeta: la ranura donde la lengüeta entra justa es tu holgura (2 = 0.2 mm).
- «Pasar al Acomodo» deja las piezas en la bandeja. El kerf ya va compensado; no se aplica dos veces.
- Letras: A = 20 oz, B = 30 oz, C = skinny, D = otro. El número es el lugar de la costilla, del fondo a la boca.
- Tamaño: «Compacta» (4 piezas; 5 con tornillos, que van debajo del termo) o «Completa» (placa grande). Las dos se pueden hacer sin tornillos; en ese caso pega gomitas debajo.
