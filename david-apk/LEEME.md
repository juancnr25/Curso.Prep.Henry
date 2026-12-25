# David — APK para Android

Proyecto Capacitor que empaqueta la PWA de la carpeta `david/` como app Android.

- GitHub Actions compila el APK en cada cambio de `david/` o `david-apk/` (workflow `.github/workflows/david-apk.yml`). También puedes lanzarlo a mano desde la pestaña **Actions → Compilar APK de David → Run workflow**.
- Cada compilación publica una Release `david-apk-vN` con `David.apk` (no se marca como "latest" para no pisar la descarga directa del Lector).
- La firma es fija (`signing/debug.keystore`), así cada APK nueva se instala encima de la anterior y conservas tus conversaciones y la memoria de David.

Plugins nativos:

| Plugin | Para qué |
|---|---|
| `@capacitor/filesystem` + `@capacitor/share` | Exportar la conversación a PDF y guardarla o compartirla (el WebView no imprime) |
| `@capacitor-community/text-to-speech` | Voz de David con el motor TTS de Android (el WebView no trae voz) |
| `@capacitor/local-notifications` | Aviso diario con los repasos pendientes |
| `native/DavidNativePlugin.java` | Recibir archivos y texto con «Compartir», accesos directos del ícono e impresión a PDF |

Los recursos nativos propios (ícono de los avisos, accesos directos) están en `native-res/`.

Permisos añadidos por `scripts/patch-android.sh`: vibración y micrófono (dictado por voz con Whisper de Groq).
