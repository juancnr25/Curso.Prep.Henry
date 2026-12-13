# Bolsillo · control de gastos

PWA optimizada para Xiaomi 12 (Android, Chrome). Datos guardados solo en el celular (IndexedDB), funciona sin conexión.

**URL:** https://juancnr25.github.io/Curso.Prep.Henry/bolsillo/

## Instalar en el Xiaomi 12
1. Abre la URL en Chrome.
2. Menú ⋮ → **Instalar app** (o "Agregar a pantalla principal").
3. Si MIUI/HyperOS no muestra el ícono: Ajustes → Apps → Chrome → Permisos → activa "Accesos directos de pantalla de inicio".

## Funciones del Xiaomi
- **Compartir → Bolsillo:** desde Yape, Plin o la Galería, comparte la captura del voucher y se abre ya cargada.
- **Mantén presionado el ícono:** accesos directos a Subir voucher, Gasto en efectivo y ¿Lo compro?
- **Tomar foto:** abre la cámara trasera directo para boletas impresas.
- Fondo negro puro (pantalla AMOLED), vibración al tocar, botón atrás del sistema vuelve entre pestañas.

## IA
Ajustes → Inteligencia artificial (API): proveedor (Anthropic, OpenAI o Gemini), modelo y API key. La key queda solo en el celular y no sale en los respaldos.

## Actualizar
Al cambiar archivos, sube `VERSION` en `sw.js` (`bolsillo-v2` → `bolsillo-v3`).
