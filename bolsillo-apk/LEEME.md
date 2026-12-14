# Bolsillo — APK para Android

Proyecto Capacitor que empaqueta la PWA de la carpeta `bolsillo/` como app Android, optimizada para Xiaomi 12.

- GitHub Actions compila el APK en cada cambio de `bolsillo/` o `bolsillo-apk/` (workflow `.github/workflows/bolsillo-apk.yml`).
- Cada compilación publica una Release `bolsillo-apk-vN` con `Bolsillo.apk`.
- Firma fija (`signing/debug.keystore`): cada APK nueva se instala encima de la anterior y conservas tus gastos.
- IA: Anthropic, Google Gemini (serie 3.x), Groq y OpenAI, con key por proveedor, lista de modelos en vivo y respaldo automático si el principal falla.
- Extras nativos: aparece en **Compartir** para imágenes (vouchers de Yape, Plin, Galería), accesos directos al mantener presionado el ícono, barras del sistema en negro, vibración nativa y respaldo que se comparte por WhatsApp o Drive.
