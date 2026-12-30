# Trazo · notas a mano para iPad + Apple Pencil

PWA tipo Notability optimizada para iPad mini 5 y Apple Pencil (1.ª gen). Funciona sin conexión y guarda todo en el dispositivo.

**Abrir:** https://juancnr25.github.io/Curso.Prep.Henry/trazo/
En Safari toca Compartir → *Añadir a pantalla de inicio* para instalarla (así Safari no borra tus notas).

## Novedades v8.1 · palma y trazo firme
- **La palma ya no activa nada.** Causa del fallo: el iPad entrega la palma como 1 a 5 toques y enseguida los *cancela* (`touchcancel`); Trazo contaba esa cancelación como un toque de 2 dedos (deshacer) o de 4 (pantalla limpia). Ahora un toque cancelado nunca es un gesto.
- Los toques de 2, 3 y 4 dedos y el cuentagotas por pulsación larga vienen **apagados** (Ajustes → *Toques con varios dedos*).
- El zoom exige que los dedos se abran o cierren a propósito: dos apoyos que se deslizan juntos no amplían. Si la mano movió o amplió la hoja justo antes de escribir, la hoja vuelve a su sitio cuando baja el lápiz.
- **Candado** junto al número de página: la hoja solo responde al lápiz. Ajuste **Mano con la que escribes**: los controles flotantes van al lado contrario.
- **Trazo vectorial nuevo**: remuestreo a distancia constante, suavizado de Whittaker de 3.er orden con detección de esquinas y salida en pocos puntos. Quita el temblor de la mano y los escalones de posición sin redondear las puntas de M, Z o 4. Se ve igual mientras escribes y al soltar.
- **Alisar**: corrige la letra ya escrita (menú ⋯ para la página, o el lazo para una parte). Se puede deshacer.

## Novedades v8 · escritura e interfaz
- **Una sola barra de 52 px** (antes 104): plumas ilustradas que asoman con su tinta en la punta, grosor con muestra real, colores y acciones. La barra lateral de grosor queda como opción en Ajustes.
- **Lupa de escritura**: panel inferior ampliado (1,4× a 5×); avanza sola en la zona derecha, baja un renglón exacto y crea la página siguiente. Un toque en la hoja o arrastrar el recuadro la mueve.
- **Tinta en vivo nítida con cualquier zoom**: la capa en vivo mide lo mismo que la pantalla, así que la memoria no crece al ampliar. La punta se dibuja en la posición real del lápiz más ~14 ms de adelanto (se puede apagar).
- **Tachar para borrar**, **herramienta momentánea** (mantener pulsada con la otra mano) y **volver al lápiz al borrar**.
- **Palma**: margen de 8 px antes de desplazar, se ignoran contactos cerca de lo escrito y la hoja vuelve a su sitio si la mano la movió antes de bajar el lápiz.
- Con un panel abierto, el lápiz lo cierra y escribe en el mismo toque. Los controles flotantes se apartan mientras escribes.
- Figuras automáticas: el primer «deshacer» recupera el trazo a mano. Una pausa corta al final de una letra ya no la convierte en figura.
- Tirar hacia arriba al final (o el botón «Añadir página») agrega una hoja. Indicador de página que abre el gestor.
- Tema oscuro, claro o automático. Biblioteca por fechas, con lomo del color de la carpeta y notas fijadas.
- Nuevo grano del lápiz de grafito.

## Novedades v7.1 · traducción encima del PDF
- En el panel ✦ toca **Ver la traducción encima del PDF**: cada párrafo queda tapado por su traducción, en el mismo lugar y con la letra ajustada al espacio.
- Detecta columnas, viñetas y palabras cortadas con guion; los números sueltos (de página) no se traducen.
- Se traduce cada página al llegar a ella (una llamada por página) y queda guardada: volver a verla no gasta la API.
- Botón **Español / Original** para comparar con un toque; tus anotaciones quedan siempre encima.
- **Fijar página** convierte la traducción en cuadros de texto de la nota: puedes corregirlos y el PDF exportado sale traducido.

## Novedades v7 · rendimiento e IA
- **Perfil Equilibrado para el iPad mini 5** (Ajustes → Rendimiento): lienzos de 4 MP en vez de 6, menos páginas montadas a la vez y contornos con ~30 % menos vértices. Perfil *Ligero* para PDF muy pesados y *Calidad* para iPad recientes.
- El borrador y el resaltador repintan solo la zona tocada; con zoom solo se dibujan los trazos visibles.
- Al cerrar una nota se libera la memoria de PDF e imágenes; pdf.js limita imágenes gigantes.
- No guarda en mitad de un trazo (evita tirones); sin desenfoques de fondo que gastan GPU.
- **IA con Gemini y Groq** (botón ✦): traducir del inglés (u otro idioma) al español una página, una zona marcada con el lazo o todo el PDF; resumir, ideas clave, explicar, preguntas de repaso, corregir, transcribir tu letra y preguntar sobre el documento.
- Si el PDF es escaneado o la página está escrita a mano, Trazo envía la imagen a un modelo que lee imágenes.
- Las traducciones quedan guardadas en el iPad: repetirlas no gasta la API.
- Modelos actuales: Gemini 3.8 Flash (recomendado), 3.5 Flash-Lite, 4 Argon, 3.1 Pro; Groq GPT-OSS 120B/20B, Qwen 3.8 27B (imágenes), Llama 3.3 70B, MiniMax M2.7. «Cargar modelos» lista los que tu clave puede usar.
- Respaldo automático: si Gemini llega al límite o Groq bloquea tu red, responde el otro proveedor.
- Las claves se guardan solo en el iPad. El texto que mandas a la IA sí sale del dispositivo.

## Novedades v6.1
- Hoja a todo el ancho, sin márgenes ni sombra (se puede desactivar en Ajustes); cada página ocupa el ancho de la pantalla.
- Renglones estilo libreta: ~10 mm con margen a los lados (estrecho 7,8 mm · medio 10,2 mm · ancho 12,7 mm); las hojas antiguas conservan su diseño.
- Zoom fluido: el pellizco se escala por GPU y al soltar se redibuja empezando por la hoja visible; lienzos base más livianos para el iPad mini y capa de detalle que solo se redibuja cuando hace falta.
- Íconos nuevos de líneas finas: la herramienta activa toma el color de su tinta, con una rayita debajo.

## Novedades v6 · trazo vectorial uniforme
- Motor de escritura nuevo, como Notability y Notas de iOS: línea central suave (curva continua), grosor uniforme sin "cuentas" ni muescas, vértices agudos con punta redonda.
- Filtro 1€ al capturar (quita el temblor a baja velocidad sin retraso al escribir rápido) y asentado final al levantar el lápiz.
- "Grosor según presión" por lapicero (0 % = totalmente uniforme). Bolígrafo uniforme por defecto; pluma y lápiz con variación sutil.
- Nitidez vectorial con zoom: la zona visible se redibuja a la resolución real de la pantalla.
- Los trazos antiguos también se dibujan con el motor nuevo.

## Novedades v5.2
- Archivos desde otras apps: arrastra un PDF, una foto o un `.trazo` y suéltalo en Trazo (Split View / Slide Over); en la hoja se inserta donde cae, en la biblioteca crea una nota. "Pegar desde otra app" (menú +) y ⌘V para fotos copiadas. "Abrir desde el iPad" también acepta fotos.
- Nota: iPadOS no permite que una app web aparezca en "Abrir con" ni como destino de Compartir (Safari no soporta Web Share Target ni File Handling). Para eso haría falta una app nativa.

## Novedades v5.1
- Cuentagotas con lupa (como Procreate): botón junto a los colores, o mantén un dedo sobre la hoja. Clona cualquier color de una foto insertada, un PDF, la tinta o el papel; la lupa muestra arriba el color nuevo y abajo el actual.
- "De una foto": toma un color de cualquier imagen del iPad sin insertarla en la nota (desde el selector de color).

## Novedades v5
- Guardar en el iPad: cada cuaderno, una carpeta o todos se guardan como archivo `.trazo` (con PDF, imágenes y audios) mediante Compartir → Guardar en Archivos → En mi iPad. Botón "iPad" en la biblioteca, en el menú ⋯ de cada cuaderno y en Exportar dentro del cuaderno.
- Abrir desde el iPad: recupera cuadernos desde Archivos sin borrar nada; lo repetido se omite y lo distinto entra como copia. También abre PDF.
- Aviso si pasan más de 7 días sin respaldo.

## Novedades v4
- Íconos de lápices sin texto, solo el instrumento.
- Más espacio para la hoja: botón en la barra superior (o ⋯ → Ocultar lápices) que esconde la barra de lápices y la de grosor; queda una píldora flotante con el lápiz activo para volver a mostrarlas. La barra de grosor también se pliega sola con su flecha.
- Tamaño de renglones y cuadros a elección, en milímetros: control deslizante en Plantillas y acceso rápido en ⋯ que ajusta la hoja en vivo.

## Novedades v3
- Pantalla de plantillas al crear una nota o desde "Papel y plantilla": tamaño (Carta, A4, A5, B5, Oficio, Cuadrado, iPad), vertical u horizontal, 21 plantillas en Básicas, Cuadernos, Planificadores y Trabajo (acta, checklist de inspección, charla de 5 minutos, AST), temas, espaciado ⋮, favoritas ★ y "Mis plantillas" desde una foto o PDF.
- Imágenes editables con el dedo: tocar para seleccionar, arrastrar, esquinas o pellizco para el tamaño, recortar con proporciones, girar, opacidad y orden.
- Íconos con forma de instrumento real y nombre debajo; la punta muestra el color activo.
- 8 colores rápidos por lapicero, paleta de 120 colores, espectro libre y código hexadecimal.

## Novedades v2
- Trazo con menos retraso: la tinta se dibuja por tramos (solo se redibuja la cola reciente) y un estabilizador ajustable, bajo por defecto, mantiene la tinta pegada a la punta.
- 8 grosores por lapicero en una barra lateral tipo Procreate, con control de opacidad. Puedes ponerla a la derecha u ocultarla.
- Temas de papel: blanco, negro, pizarra y texturizado, rayado o cuadriculado. En papel oscuro la tinta negra se ve blanca, también en el PDF.
- Formas automáticas tipo Sketchbook: una figura grande se ajusta al soltar ("Dejar a mano" la revierte). Al mantener el lápiz quieto, arrástralo para escalar y girar; apoya un dedo para un círculo, cuadrado o triángulo perfecto, o una línea a 15°.
- Cuentagotas (panel de color, o mantén un dedo sobre la tinta con los toques de varios dedos encendidos), pantalla limpia (menú ⋯, tecla F o 4 dedos), sombreado con el lápiz inclinado, colores recientes.

## Funciones
- Lapiceros: pluma estilográfica (presión real del Apple Pencil), bolígrafo, lápiz con grano y resaltador que queda debajo de la tinta. Paleta editable de 6 colores y 3 grosores ajustables por lapicero, más favoritos ★.
- Ajuste de formas: mantén quieto el lápiz al terminar y el trazo se vuelve línea, rectángulo, triángulo o círculo.
- Borrador por trazo o preciso, con modo "solo resaltador".
- Lazo: mover, redimensionar, recolorear, duplicar, copiar, cortar y pegar.
- Texto, imágenes y fotos, puntero láser para proyectar por HDMI.
- Papel: liso, rayado, rayado fino, cuadrícula, puntos y Cornell; 5 colores; Carta o A4.
- PDF: importar (respeta rotación y tamaño), anotar y exportar con el PDF original vectorial y las anotaciones encima.
- Grabación de audio sincronizada: al reproducir, la escritura aparece al ritmo del audio; toca un trazo para saltar a ese momento.
- Gestos: un dedo desplaza (rechazo de palma), pellizco para zoom. Opcionales, apagados por defecto: 2 dedos deshacer, 3 rehacer, 4 pantalla limpia.
- Carpetas, búsqueda, miniaturas, gestor de páginas y respaldo `.trazo` completo.

## Pruebas
```bash
node trazo/tests/unit.mjs           # geometría y reconocimiento de formas
python3 trazo/tests/e2e.py          # 148 pruebas de navegador en viewport iPad mini 5
```
Cada despliegue: sube `VERSION` en `sw.js`.
