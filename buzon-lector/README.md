# Buzón del Lector

Aquí llegan, cifrados, los libros nuevos. El Lector (carpeta `celta`) los recibe solo si el equipo está conectado con la clave de sincronización.

Para agregar un libro:

1. Prepara el JSON del lector: `title`, `author`, `cover` (data URL), `source: "html"`, `figs: [{src, w, h, cap, alt}]` y `units: [{title, sub, part, paras}]`. En `paras`, `\uE001Texto` es un subtítulo y `\uE0000` es la figura 0.
2. `node buzon-lector/publicar.mjs libro.json id-corto`
3. Sube a `master` el `.bin` creado y espera a que responda en GitHub Pages.
4. Ejecuta el SQL impreso en el proyecto de Supabase `uomjdvqhdnfpgaprzsra`. La llave no debe quedar en este repositorio.

El Lector revisa el buzón al abrirse y cada 5 minutos. Un libro que quitas de la biblioteca no vuelve a llegar.
