# Lector de libros (PWA)

Convierte PDF, EPUB, DOCX, TXT, Markdown y HTML en libros para leer con fondo blanco, oscuro o papel, letra ajustable y efecto de hoja.

- La conversión ocurre en el navegador (pdf.js y fflate incluidos en `vendor/`).
- Los libros se guardan solo en el dispositivo (IndexedDB). Este repositorio no contiene ningún libro.

## Escritura con Apple Pencil

- Escribe directo sobre la página con el lápiz. Los dedos siguen pasando páginas y seleccionando texto.
- Una línea recta debajo de una línea de texto se convierte en subrayado del texto. Con el marcador, una pasada recta sobre el texto lo resalta.
- La escritura libre se ancla a la palabra más cercana y la acompaña si cambias el tamaño de letra o el diseño.
- Notas manuscritas: selecciona texto, toca **Nota** y escribe en el lienzo (también puedes teclear).
- Todo aparece en la pestaña **Notas** del índice. La tinta se guarda solo en el dispositivo (IndexedDB).
- Trazos dibujados con perfect-freehand (MIT), incluido en `vendor/freehand.js`.

## Interfaz (v17)

- Secciones: Biblioteca, Notas (las de todos los libros), Progreso y Ajustes. En el teléfono van abajo; en pantallas anchas, a la izquierda.
- El canto: la barra de avance dibuja el borde de las hojas. Las líneas altas son inicios de capítulo; los puntos, notas; las banderas, marcadores.
- El color de acento sale de la portada de cada libro y se ajusta para leerse sobre el fondo elegido.
- Las medidas de la interfaz van en `rem` y crecen con `--k`, que en Android sigue la letra del sistema hasta 1,3.
- Lo que depende de Android (botones de volumen, brillo, voz con la pantalla apagada) está descrito en `lector-apk/LEEME.md`.
