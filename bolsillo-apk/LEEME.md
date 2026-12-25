# Bolsillo — APK para Android

Proyecto Capacitor de la PWA `bolsillo/`, optimizada para Xiaomi 12.

- El APK carga la app desde GitHub Pages (`server.url`): cada cambio que llega a `master` se ve en el Xiaomi sin reinstalar. Sin señal usa la copia guardada por el service worker o, si no hay, la copia que viene dentro del APK (`errorPath`).
- Reinstalar el APK solo hace falta si cambia la parte nativa (Compartir, accesos directos, permisos).

- GitHub Actions compila el APK en cada cambio de `bolsillo/` o `bolsillo-apk/` (workflow `.github/workflows/bolsillo-apk.yml`).
- Cada compilación publica una Release `bolsillo-apk-vN` con `Bolsillo.apk`.
- Firma fija (`signing/debug.keystore`): cada APK nueva se instala encima de la anterior y conservas tus gastos.
- IA: Anthropic, Google Gemini (serie 3.x), Groq y OpenAI, con key por proveedor, lista de modelos en vivo y respaldo automático si el principal falla.
- Lee las notificaciones de Yape, Plin y bancos (con tu permiso en Ajustes → Avisos y bloqueo) y te propone registrar cada pago.
- Recordatorios locales: efectivo a las 21:00, inicio de descanso, día de cobro y gastos fijos.
- Bloqueo con huella o el bloqueo de pantalla del celular.
- Extras nativos: aparece en **Compartir** para una o varias imágenes a la vez (vouchers de Yape, Plin, Galería), accesos directos al mantener presionado el ícono, barras del sistema en negro, vibración nativa y respaldo que se comparte por WhatsApp o Drive.
