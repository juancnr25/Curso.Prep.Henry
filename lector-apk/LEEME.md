# Lector — APK para Android

Proyecto Capacitor que empaqueta la PWA de la carpeta `celta/` como app Android.

- GitHub Actions compila el APK en cada cambio de `celta/` o `lector-apk/` (workflow `.github/workflows/lector-apk.yml`).
- Cada compilación publica una Release con `Lector.apk`. Descarga directa de la última versión:
  https://github.com/juancnr25/Curso.Prep.Henry/releases/latest/download/Lector.apk
- La firma es fija (`signing/debug.keystore`), así cada APK nueva se instala encima de la anterior y conservas tus libros.
