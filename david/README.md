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
- Historial con búsqueda, exportar a PDF, «Otra respuesta», tamaño de letra (13 a 22 px, 16 por defecto) y vibración configurables.
- En el APK la letra no depende del tamaño de fuente del sistema (MIUI la agrandaba); la controlas desde Ajustes.

## Novedades 3.4.0

- **Mi biblioteca** (+ → 📚): guarda manuales, normas y datasheets de hasta 80 MB. El teléfono extrae el texto (`vendor/pdfjs`, pdf.js 3.11.174 *legacy*
  con `isEvalSupported:false`) y busca con BM25 y raíces en español. A la IA solo viajan los fragmentos útiles (12 con Gemini, 7 con Groq, 5 en voz).
  David cita con números; al tocarlos se abre la página con el pasaje resaltado. El buscador funciona sin internet.
  - Almacenamiento: `libIndex` (lista), `lib:<id>` (texto por página), `libfile:<id>` (PDF original).
  - Escaneos: Gemini los transcribe de 3 en 3 páginas y guarda el avance.
- **Word, Excel y PowerPoint** (`.docx`, `.xlsx`, `.pptx`), adjuntos o en la biblioteca. Se leen en el teléfono, sin librerías.
- **Menos datos con PDF adjuntos**: el archivo viaja entero solo la primera vez; después va su texto, salvo que preguntes por figuras, tablas o planos.
- **Android (APK 3.4.0)**: «Compartir → David» desde otras apps, aviso diario de repasos, accesos directos al mantener presionado el ícono y
  PDF completo (ecuaciones, diagramas, tablas) con la impresión del sistema. En un APK anterior la web sigue actualizándose sola, sin estas cuatro cosas.
- **Sincronización por partes**: ver abajo.
- Groq: si rechaza el mensaje por tamaño (413), David repite con lo más reciente del chat y, si no alcanza, pasa a Gemini.

## Novedades 3.3.0

- **Documentos** (botón +): PDF hasta 12 MB con Gemini; texto, CSV y código con ambos motores. El archivo se guarda en el teléfono
  (`file:<id>` en IndexedDB), se reenvía con cada pregunta y no se sincroniza ni entra en el respaldo.
- **Modos de conversación** por chat: Amigo científico, Tú me explicas (técnica Feynman), Socrático y Debate.
- **Simulaciones interactivas**: bloques `html` que corren en un iframe aislado (`sandbox="allow-scripts"`, CSP sin red). Solo arrancan al tocar «Abrir».
- **Cálculos exactos**: `code_execution` de Gemini. Si el modelo lo rechaza (400), David repite la petición sin la herramienta.
- **Verificar**: el otro motor revisa de 3 a 6 afirmaciones. **Crear repasos**, **Compartir** y **Simúlalo** están en «⋯ Más».
- **Editar preguntas** y **versiones de respuesta** (hasta 5). Editar una pregunta antigua abre una copia.
- **Sin señal**: la pregunta queda en espera y sale sola mientras la app siga abierta; si se cierra, queda un botón para retomarla.
- **Memoria** de 2400 caracteres, con «Deshacer», y resumen automático de los chats largos (más de 24 mensajes).
- **Historial**: busca dentro de los mensajes sin importar tildes, fija y renombra conversaciones.
- **Voz natural** opcional con `gemini-3.8-flash-tts`; si falla, sigue la voz del teléfono.
- **Fotos sin Gemini**: Groq las lee con `qwen/qwen3.8-27b`.
- Correcciones: numeración de listas, `<br>` en tablas, «Otra respuesta» ya no borra la anterior si falla, cambiar de chat a mitad
  de una respuesta ya no crea una conversación fantasma, la app no se actualiza sola en plena llamada de voz, botón Atrás de Android.

## Novedades 3.2.0

- **Fotos** (📷 en la barra de escribir): toma una foto o elige una de la galería. David describe lo que ve y explica cómo funciona.
  Usa Gemini o, si no hay clave, Qwen 3.8 en Groq. La foto se comprime a 1280 px antes de enviarse.
- **Modo conversación** (🎙 Hablar): manos libres. Detecta cuándo terminas de hablar, transcribe (Whisper de Groq o Gemini),
  responde corto y en tono de charla, lo dice en voz alta y vuelve a escucharte. Toca el círculo para interrumpir.
- **Respaldo y sincronización** (Ajustes): exporta o importa un archivo JSON, o sincroniza con un código entre el Xiaomi y el iPhone.
  Se sincronizan conversaciones, memoria, rutas, repasos, nombre, instrucciones y (desde la 3.2.2, con un interruptor) las claves de API.
  Las claves viajan solo dentro del paquete cifrado; el archivo de respaldo exportado nunca las incluye.
- **Rutas de aprendizaje** (🎓): David diseña de 6 a 10 lecciones, enseña conversando, comprueba con preguntas y al terminar
  cada lección crea tarjetas de repaso con repetición espaciada (la insignia roja avisa cuando tienes repasos pendientes).
- **Diagramas**: David dibuja esquemas con Mermaid (procesos, ciclos, secuencias) o SVG (circuitos sencillos).
  Mermaid viene incluido (`vendor/mermaid.min.js`) y solo se carga la primera vez que aparece un diagrama. El SVG se sanea:
  sin scripts, eventos ni enlaces externos.

## Sincronización (Supabase, proyecto CUADERNILL)

Desde la 3.4.0 no se sube todo el historial cada vez. Con las mismas funciones de Supabase se usan varias filas por código:

- `portada`: memoria, rutas, repasos, borrados, claves (opcional) y la huella de cada caja.
- `b0` a `b7`: las conversaciones, repartidas por su id. Solo se baja o se sube la caja cuya huella cambió.
- `lib`: el texto de la biblioteca (opcional; los archivos originales no viajan).

El `p_id` de cada fila es `SHA-256("david-sync-id:" + código + ":" + nombre)`. La fila del formato anterior (sin nombre) se lee una vez por teléfono y no se borra.
Si a un teléfono le falta algo que ya había sincronizado y nadie borró, lo recupera de la nube en lugar de subir la caja incompleta.

- Tabla `public.david_sync` con RLS y sin políticas; solo se accede por `david_sync_get(p_id)` y `david_sync_put(p_id, p_data, p_device)`.
- El teléfono cifra todo con AES-GCM usando una clave derivada del código (PBKDF2, 150 000 iteraciones); Supabase solo guarda texto cifrado.
- `p_id` es el SHA-256 del código con otra sal, así que el identificador no revela la clave. Tope: 50 respaldos de 12 MB.
- Fusión: cada conversación gana por su fecha de modificación; los borrados viajan como lápidas durante 120 días.

## Motores (verificados en diciembre de 2026)

| Proveedor | Modelo | Uso |
|---|---|---|
| Gemini | `gemini-3.8-flash` | Recomendado: rápido, razona y busca en la web |
| Gemini | `gemini-4-argon` | El más profundo; usa `maxOutputTokens` 65536 para no quedarse sin respuesta |
| Gemini | `gemini-3.5-flash-lite` | Económico y veloz |
| Gemini | `gemini-2.5-flash` | Legado: Google lo restringió a cuentas que ya lo usaban |
| Groq | `openai/gpt-oss-120b` | El más capaz de Groq |
| Groq | `openai/gpt-oss-20b` | Ultrarrápido (también hace las sugerencias y la memoria) |
| Groq | `qwen/qwen3.8-27b` | Lee fotos cuando no hay clave de Gemini |
| Groq | `whisper-large-v3-turbo` | Dictado por voz |

Hay un campo de **modelo personalizado** en Ajustes para usar un modelo nuevo sin esperar una actualización.

Notas técnicas:

- No se envía `temperature` (Gemini 4 Argon y los modelos de razonamiento la ignoran o la rechazan).
- GPT‑OSS en Groq usa `include_reasoning: false`; `reasoning_format` no es compatible con esos modelos.
- La clave de Gemini va en la cabecera `x-goog-api-key`, no en la URL.

## Actualizaciones automáticas del APK (desde la 3.1.0)

El APK ya no necesita reinstalarse para recibir cambios de la app:

1. Al abrirlo con internet, David lee `version.json` de GitHub Pages (o de `raw.githubusercontent.com` si Pages falla).
2. Descarga solo los archivos cuya huella SHA-256 cambió y verifica cada uno.
3. Cambia la carpeta que sirve Capacitor (`WebView.setServerBasePath`) cuando no estás escribiendo, o al salir de la app.
   El origen sigue siendo `https://localhost`: claves, conversaciones y memoria se conservan.
4. La versión nueva solo queda fija (`persistServerBasePath`) si arranca bien. Si fallara, la siguiente apertura vuelve a la anterior.
5. Al instalar un APK nuevo, Capacitor vuelve solo a los archivos que trae ese APK.

Para publicar un cambio: edita `david/`, ejecuta `python3 david-apk/scripts/make-version.py` (sube la versión y recalcula las huellas) y haz push.
Si cambias algo nativo (plugins, `MainActivity`), usa `--apk X.Y.Z` para que la app pida instalar el APK nuevo.
El workflow falla si olvidas regenerar `version.json`.

## Almacenamiento

IndexedDB `david_db` (patrón repositorio): `settings`, `keys`, `profile`, `convIndex`, `conv:<id>`, `lastConvId`, `file:<id>`, `daily`, `profilePrev`.

## Despliegue

GitHub Pages publica la carpeta tal cual. En cada cambio, sube `VERSION` en `sw.js`.
El service worker solo borra cachés que empiezan con `david-`, porque todas las apps del repo comparten origen.
