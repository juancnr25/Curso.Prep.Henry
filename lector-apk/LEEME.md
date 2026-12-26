# Lector — APK para Android

Proyecto Capacitor que empaqueta la PWA de la carpeta `celta/` como app Android.

- GitHub Actions compila el APK en cada cambio de `celta/` o `lector-apk/` (workflow `.github/workflows/lector-apk.yml`).
- Cada compilación publica una Release con `Lector.apk`. Descarga directa de la última versión:
  https://github.com/juancnr25/Curso.Prep.Henry/releases/latest/download/Lector.apk
- La firma es fija (`signing/debug.keystore`), así cada APK nueva se instala encima de la anterior y conservas tus libros.

## Código propio

- `android-src/LectorNativo.java`: pantalla completa y barras según el tema, botones de volumen, brillo, 120 Hz, "Abrir con", compartir, vibración.
- `android-src/VozServicio.java`: lectura en voz alta con la pantalla apagada y controles en la pantalla de bloqueo y los audífonos.
- `android-res/`: íconos, avisos y accesos directos.
- `scripts/patch-android.sh` copia todo al proyecto que genera Capacitor y ajusta el manifiesto y los estilos.

La página habla con la app por el plugin `LectorNativo` (ver "Android: funciones propias de la app" en `celta/index.html`). En el navegador esas funciones no aparecen.
