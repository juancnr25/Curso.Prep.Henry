# Lienzo · edición de imágenes, firmas y animación para iPad

PWA pensada para el iPad mini 5 con Apple Pencil. Funciona sin conexión y guarda todo en el dispositivo.

**Abrir:** https://juancnr25.github.io/Curso.Prep.Henry/lienzo/
En Safari toca Compartir → *Añadir a pantalla de inicio* para instalarla (así Safari no borra tus proyectos).

## Módulos

### Editor (tipo Photoshop)
- Capas: crear, duplicar, ordenar, ocultar, opacidad, 15 modos de fusión, combinar hacia abajo, importar fotos como capa.
- Herramientas: mover/transformar (escala, giro, voltear), pincel con presión y dureza, borrador, **tampón de clonar** (origen *Sigue al lápiz* u *Origen fijo*, todas las capas), **pincel corrector** (mismos dos modos), desenfocar, dedo, bote de pintura, borrador mágico, cuentagotas, recortar con proporciones y texto.
- Ajustes de imagen con vista previa: brillo, contraste, exposición, saturación, tono, temperatura, nitidez, desenfoque, umbral, blanco y negro, sepia, invertir.
- Exporta PNG transparente, JPG o solo la capa activa.

### Firmas
1. Toma o elige la foto de una firma, o de un **registro completo con varias firmas** (hasta 8 MP).
2. Ubica la firma con zoom: pellizca, desplázate con dos dedos (o con la herramienta Mover) y toca **Recortar lo visible**, o dibuja el rectángulo. Gira y endereza si hace falta.
3. Lienzo estima el papel (corrige sombras y luz desigual), separa la tinta y limpia manchas.
4. **Limpiar formulario**: quita renglones y bordes de tabla (largo mínimo ajustable) y repara los tramos donde la firma cruza la línea, aunque el cruce sea en diagonal. Si detecta líneas, te propone quitarlas.
5. Herramientas manuales con zoom: **Recortar** (marca la firma que se exporta; mueve el marco a la siguiente y exporta otra), **Borrar**, **Restaurar**, **Tampón** (origen *Sigue al lápiz* o *Fijo*), **Lazo** (borra lo de adentro), **Conservar** (borra lo de afuera), **Quitar trozo** (un toque borra una letra, sello o mancha entera), deshacer y rehacer. Lo eliminado se ve en rojo. **Volver a la hoja** regresa al paso 1 sin recargar la foto.
6. Elige el color en la paleta de tintas o en el selector completo, ajusta grosor y bordes.
7. Exporta PNG transparente recortado al contenido, cópialo, guárdalo en tu biblioteca o mándalo al editor como capa.

### Animación
- Dibujo cuadro por cuadro con lápiz, tinta, rotulador y borrador.
- Papel cebolla (anterior en rojo, siguiente en verde, de 1 a 3 cuadros).
- Línea de tiempo con miniaturas, duplicar, mover y borrar cuadros, 1 a 24 fps, bucle.
- Imagen de referencia opcional.
- Exporta GIF, video MP4, hoja de cuadros PNG o el cuadro actual.

## Gestos
- Apple Pencil dibuja. Al detectarlo, un dedo mueve el lienzo y dos dedos hacen zoom (configurable en Ajustes).
- Toque con 2 dedos: deshacer. Toque con 3 dedos: rehacer.
- Con teclado: ⌘Z, ⇧⌘Z, B pincel, E borrador, S tampón, J corrector, V mover, C recortar, `[` `]` tamaño, 0 encuadrar.

## Memoria del iPad mini 5
El A12 tiene 3 GB de RAM y Safari limita la memoria de los `<canvas>`. Lienzo trabaja dentro de un presupuesto:

| Recurso | Límite |
|---|---|
| Documento | 6,3 MP (una foto de 8 MP se reduce sola) |
| Capas + lienzo auxiliar | 200 MB: con 2048×1536 caben 15 capas, con 6,3 MP caben 7 |
| Historial de deshacer | 80 MB y 40 pasos, guardando solo los mosaicos de 256 px que tocaste |
| Pantalla | resolución máxima 2× |

- Mientras dibujas, las capas de abajo y de arriba se cachean a resolución de pantalla: se recompone una sola capa por cuadro.
- Al borrar una capa, su contenido pasa del canvas a memoria JS (y el canvas se libera a 0×0).
- Los ajustes se previsualizan a ≤1200 px y se aplican a tamaño completo solo al confirmar.
- La animación guarda trazos vectoriales: un clip de 50 cuadros pesa pocos KB. Solo el cuadro actual y el papel cebolla son canvas.
- Firmas: la hoja se reduce a 8 MP, el recorte a 1600 px y la vista previa se calcula a 900 px; las ediciones manuales se guardan como trazos y se repiten a resolución completa al exportar.
- El indicador de MB en la barra superior muestra el uso real; se pone ámbar al 70 % y rojo al 90 %.

## Archivos
- `index.html`: interfaz y estilos · `js/app.js`: pestañas, proyectos, ajustes
- `js/editor.js`, `js/firmas.js`, `js/anim.js`: módulos · `js/imgproc.js`: procesamiento de píxeles
- `js/core.js`: memoria, IndexedDB, selector de color, modales
- `vendor/`: perfect-freehand (trazo suave con presión) y gifenc (GIF), ambos MIT
- `sw.js`: modo sin conexión. Sube `VERSION` en cada despliegue.

## Pruebas
```
node lienzo/tests/unit.mjs        # motor de imagen (43 pruebas)
python3 lienzo/tests/e2e.py       # Playwright, viewport iPad mini 5 (63 pruebas)
```
