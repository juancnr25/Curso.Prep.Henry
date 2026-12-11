# Trazo · notas a mano para iPad + Apple Pencil

PWA tipo Notability optimizada para iPad mini 5 y Apple Pencil (1.ª gen). Funciona sin conexión y guarda todo en el dispositivo.

**Abrir:** https://juancnr25.github.io/Curso.Prep.Henry/trazo/
En Safari toca Compartir → *Añadir a pantalla de inicio* para instalarla (así Safari no borra tus notas).

## Funciones
- Lapiceros: pluma estilográfica (presión real del Apple Pencil), bolígrafo, lápiz con grano y resaltador que queda debajo de la tinta. Paleta editable de 6 colores y 3 grosores ajustables por lapicero, más favoritos ★.
- Ajuste de formas: mantén quieto el lápiz al terminar y el trazo se vuelve línea, rectángulo, triángulo o círculo.
- Borrador por trazo o preciso, con modo "solo resaltador".
- Lazo: mover, redimensionar, recolorear, duplicar, copiar, cortar y pegar.
- Texto, imágenes y fotos, puntero láser para proyectar por HDMI.
- Papel: liso, rayado, rayado fino, cuadrícula, puntos y Cornell; 5 colores; Carta o A4.
- PDF: importar (respeta rotación y tamaño), anotar y exportar con el PDF original vectorial y las anotaciones encima.
- Grabación de audio sincronizada: al reproducir, la escritura aparece al ritmo del audio; toca un trazo para saltar a ese momento.
- Gestos: un dedo desplaza (rechazo de palma), pellizco para zoom, 2 dedos deshacer, 3 dedos rehacer.
- Carpetas, búsqueda, miniaturas, gestor de páginas y respaldo `.trazo` completo.

## Pruebas
```bash
node trazo/tests/unit.mjs           # geometría y reconocimiento de formas
python3 trazo/tests/e2e.py          # 57 pruebas de navegador en viewport iPad mini 5
```
Cada despliegue: sube `VERSION` en `sw.js`.
