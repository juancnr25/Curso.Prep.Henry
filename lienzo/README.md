# Lienzo · dibujo, retoque, firmas y animación para iPad

PWA pensada para el iPad mini 5 con Apple Pencil. Funciona sin conexión y guarda todo en el dispositivo.

**Abrir:** https://juancnr25.github.io/Curso.Prep.Henry/lienzo/
En Safari toca Compartir → *Añadir a pantalla de inicio* para instalarla. Así Safari no borra tus obras. En navegación privada la app funciona, pero Safari borra lo guardado al cerrar.

## Galería
Es la pantalla de entrada. Tiene una hoja para rayar al instante (cada trazo usa otro pincel; si te gusta, sigues en el editor) y tus obras: imágenes, animaciones y firmas.

## Editor
- **15 pinceles y 2 gomas** en familias: grafito, carboncillo, crayón, pluma, técnica, caligrafía, óleo, acuarela, pincel seco, rotulador, resaltador, marcador, aerógrafo, salpicado y neón. Responden a presión e inclinación.
- **Formas inteligentes:** deja el lápiz quieto al final del trazo y sale una línea, círculo, elipse, triángulo o rectángulo perfecto.
- **Simetría:** espejo, cuadrante y mandala de 6, 8 o 12 ejes.
- **Corrector** automático (pinta sobre la mancha y suelta), con origen o con origen fijo. **Tampón** que sigue al lápiz o con origen fijo.
- **Selección** con lazo, marco, óvalo o varita: copiar, cortar, rellenar, invertir, borrar. Pinceles, tampón, corrector y ajustes la respetan.
- **16 filtros** con vista previa de tu imagen e intensidad, **Luz y color** (exposición, luces, sombras, temperatura, nitidez, viñeta y más) y mejora automática.
- Capas con opacidad, 15 modos de fusión y transparencia bloqueada; se ordenan arrastrando. Texto editable. Recortar, girar y cambiar tamaño se pueden deshacer.
- **Video del proceso:** la app guarda el paso a paso y arma el video.
- Exporta PNG, JPG o una sola capa.

## Firmas
1. **Ubicar:** elige la foto de una firma o de un registro completo. Acércate con dos dedos y toca *Usar lo que se ve*, o marca el recuadro con el lápiz.
2. **Limpiar:** Lienzo separa la tinta del papel, detecta las líneas de la tabla y ofrece quitarlas. Para el detalle a mano hay borrar, restaurar, tampón (*Sigue al lápiz* u *Origen fijo*), lazo, conservar, quitar y marco.
3. Elige el color de la tinta y exporta el PNG sin fondo, guárdalo o llévalo al editor como capa.

## Animación
Cuadro por cuadro, con papel cebolla, duración por cuadro, imagen de referencia, 1 a 24 cuadros por segundo. Exporta GIF, video, hoja de cuadros PNG o un cuadro.

## Gestos
| Gesto | Acción |
|---|---|
| Apple Pencil | Dibuja. Tiene prioridad: la mano apoyada no mueve ni deshace |
| Dos dedos | Mover, acercar y girar la hoja |
| Toque con 2 / 3 dedos | Deshacer / rehacer |
| Dedo quieto | Cuentagotas con lupa |
| Arrastrar el color al lienzo | Rellenar |
| Dos toques en un control | Volver a su valor inicial |

Teclado: ⌘Z, ⇧⌘Z, ⌘S, ⌘D, B, E, S, J, V, C, `[`, `]`, 0.

## Memoria del iPad mini 5
| Recurso | Límite |
|---|---|
| Documento | 6,3 MP (una foto mayor se reduce sola) |
| Capas y lienzo auxiliar | 200 MB: 15 capas a 2048×1536, 7 a 6,3 MP |
| Deshacer | 80 MB, guardando solo los mosaicos de 256 px que tocaste |
| Pantalla | resolución máxima 2× |

El trazo se dibuja por tramos: el punto 2000 cuesta casi lo mismo que el primero. Al mover la hoja se compone una sola imagen. Cerrar una obra libera toda su memoria.

## Archivos
- `index.html`, `css/lienzo.css`, `fonts/` (Archivo, licencia OFL)
- `src/app.js` arranque y barra · `home.js` galería · `editor.js` · `firmas.js` · `anim.js`
- `src/brush.js` pinceles · `gestures.js` vista y gestos · `shapes.js` formas · `retouch.js` corrector · `looks.js` filtros · `imgproc.js` píxeles · `timelapse.js` proceso · `colorpanel.js` · `instruments.js` · `core.js` memoria y almacenamiento
- `vendor/` perfect-freehand y gifenc (MIT)
- `sw.js` modo sin conexión. En cada despliegue sube el número en `sw.js` y en `BUILD` de `src/app.js`; una prueba comprueba que coincidan.

## Pruebas
```
node lienzo/tests/unit.mjs              # motor de imagen
python3 lienzo/tests/e2e.py             # Chromium, pantalla de iPad mini 5
python3 lienzo/tests/e2e.py webkit      # además WebKitGTK, el motor de Safari
```
