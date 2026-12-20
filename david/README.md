# David · tu amigo científico

PWA offline-first para conversar con David, un científico cálido, detallista y perspicaz.
Vanilla JS en un solo archivo · IndexedDB · Markdown, tablas y KaTeX locales · Gemini y Groq.

- **iPhone / navegador:** https://juancnr25.github.io/Curso.Prep.Henry/david/
  En Safari: Compartir → «Añadir a pantalla de inicio».
- **Android (APK):** pestaña *Releases* del repo, la más reciente `david-apk-vN` → `David.apk`.
  Se compila sola con GitHub Actions (`.github/workflows/david-apk.yml`).

## Qué hace distinto a David

- **Perspicacia:** busca la pregunta detrás de la pregunta, corrige supuestos con tacto y señala lo no obvio.
- **Detalle por capas:** intuición → mecanismo → ejemplo concreto o cifra con escala humana → implicación.
- **Tres profundidades** en la barra inferior: *Charla*, *Explicar* y *A fondo*. Cambian el largo de la
  respuesta y el nivel de razonamiento del modelo (`thinkingLevel` en Gemini, `reasoning_effort` en Groq).
- **Memoria:** David guarda notas sobre ti (intereses, nivel, cómo aprendes) y las usa en las siguientes
  conversaciones. Se editan o borran en Ajustes y viven solo en el teléfono.
- **Sugerencias de seguimiento** después de cada respuesta, para seguir tirando del hilo.
- **Búsqueda web** (botón 🌐, solo Gemini): respuestas con fuentes actuales enlazadas.
- **Voz:** botón 🔊 en cada respuesta o lectura automática; dictado 🎙 con Whisper de Groq.
- **Etiquetas epistémicas** 🟢 hecho · 🟡 evidencia · 🟠 hipótesis · 🔴 especulación.
- **Respaldo automático:** si un proveedor falla o se satura, responde el otro.
- **7 temas:** Auto, Claro, Oscuro, Neón (negro + verde neón), Azul, Rojo y Blanco sobre negro total.
- Historial con búsqueda, exportar a PDF, «Otra respuesta», tamaño de letra y vibración configurables.

## Motores (verificados en diciembre de 2026)

| Proveedor | Modelo | Uso |
|---|---|---|
| Gemini | `gemini-3.8-flash` | Recomendado: rápido, razona y busca en la web |
| Gemini | `gemini-4-argon` | El más profundo; usa `maxOutputTokens` 65536 para no quedarse sin respuesta |
| Gemini | `gemini-3.5-flash-lite` | Económico y veloz |
| Gemini | `gemini-2.5-flash` | Legado: Google lo restringió a cuentas que ya lo usaban |
| Groq | `openai/gpt-oss-120b` | El más capaz de Groq |
| Groq | `openai/gpt-oss-20b` | Ultrarrápido (también hace las sugerencias y la memoria) |
| Groq | `qwen/qwen3.8-27b` | Vista previa |
| Groq | `whisper-large-v3-turbo` | Dictado por voz |

Hay un campo de **modelo personalizado** en Ajustes para usar un modelo nuevo sin esperar una actualización.

Notas técnicas:

- No se envía `temperature` (Gemini 4 Argon y los modelos de razonamiento la ignoran o la rechazan).
- GPT‑OSS en Groq usa `include_reasoning: false`; `reasoning_format` no es compatible con esos modelos.
- La clave de Gemini va en la cabecera `x-goog-api-key`, no en la URL.

## Almacenamiento

IndexedDB `david_db` (patrón repositorio): `settings`, `keys`, `profile`, `convIndex`, `conv:<id>`, `lastConvId`.

## Despliegue

GitHub Pages publica la carpeta tal cual. En cada cambio, sube `VERSION` en `sw.js`.
El service worker solo borra cachés que empiezan con `david-`, porque todas las apps del repo comparten origen.
