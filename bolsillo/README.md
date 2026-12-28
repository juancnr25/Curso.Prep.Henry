# Bolsillo · control de gastos

PWA para Xiaomi 12 (Android), iPhone y iPad. Funciona sin conexión y sincroniza los celulares con tu Supabase.

**URL:** https://juancnr25.github.io/Curso.Prep.Henry/bolsillo/

## Archivos
- `nucleo.js`: fechas, dinero, ciclo, proyección, alertas y lectura de textos. No toca la pantalla ni la red, así que se prueba solo.
- `app.js`: pantallas, almacenamiento (IndexedDB), sincronización, IA y avisos.
- `app.css`: estilo claro y oscuro. No usa `light-dark()` porque iOS 16 (iPhone 8) no lo entiende.
- `index.html`: estructura e íconos (Lucide, licencia ISC).
- `sw.js`: copia sin conexión, vouchers compartidos y avisos push.

## Publicar una versión
Sube `APP_VERSION` en `nucleo.js` y `VERSION` en `sw.js` al mismo número. Los celulares se actualizan solos y la app recarga cuando no estás escribiendo.

## Instalar
- **Xiaomi:** APK en Releases (`bolsillo-apk-vN`), o la URL en Chrome → menú ⋮ → Instalar app.
- **iPhone y iPad:** la URL en Safari → Compartir → Agregar a inicio.

## Cómo calcula
- **Libre** = sueldo fijo − ahorro − gastado − gastos fijos por pagar del ciclo.
- **Inicio con el sueldo cobrado:** `cuentaSueldo` muestra lo que queda del sueldo (entró menos lo que ya salió) y en qué se va: por pagar, alimentos, pasajes y descanso, y lo que sobra. Sin sueldo registrado sigue el gráfico de plata libre.
- Si el plan tiene escrito cuánto gastas para vivir, la proyección usa ese monto y no el promedio.
- **Por día** reparte lo libre según tu gasto medido en campo y en descanso.
- **Te alcanza hasta** proyecta con tu promedio de los últimos 84 días. Necesita 5 días de registros. Si pasan 3 días o más sin registrar, esos días no cuentan como gasto cero.

## Plan
Simulación aparte: no cambia gastos, topes ni la plata libre. Vive en la colección `planes` (IndexedDB versión 4) y se sincroniza igual que lo demás.
- `leerPlan` convierte un texto en saldo, deudas, pagos y compras sin IA. Con IA, `hojaEntendi` marca los montos que no están en el texto.
- Plan está en la barra de abajo. Análisis pasó a Movimientos, en el selector Lista / Análisis.
- "Para vivir" se edita en `hojaVivir`, por monto total o por día. Se guarda por día (`vivirC`, `vivirD`): null usa tu promedio y 0 no separa nada.
- `subeHoja` levanta las hojas sobre el teclado con `visualViewport`.
- **Cobro real:** los ingresos de tipo "Sueldo" abren el ciclo en su fecha (`cycleOf`). `cfg.prox` guarda la fecha esperada del siguiente y `cfg.diaCobro` queda como aproximación. Cada ciclo conserva el nombre de su mes de cobro (`id`), así las marcas de gastos fijos no cambian si se mueve la fecha.
- **Rotación real:** `cfg.turnos` guarda las entradas a campo y las salidas a descanso como pasaron. `fase` las respeta y después sigue el régimen.
- **Pagos unidos al plan:** cada gasto puede llevar `plan: "idPlan|idPago"` y cada pago guarda su historial en `pagos`. `casaPlan` compara monto y nombre; si dos pagos empatan, la app pregunta. `enlaza` une, mueve o suelta.
- **Saldo:** `saldoHoy` parte del saldo escrito y le aplica lo registrado después. El plan ya no se corrige a mano con cada pago.
- **Meses:** cada plan tiene `mes`. `itemsSiguiente` arma el mes que sigue con lo que se repite y lo pendiente; lo que pasa de mes queda marcado con `paso`.
- **Plata libre:** con el sueldo confirmado, `stats` separa los pagos pendientes del plan (`planPag`). Se apaga en las opciones del plan. La función `avisos` usa la misma regla.
- **Campo sin gastos:** `cfg.campoCero` (activo por defecto) deja en 0 los días de campo en el plan, el promedio, los avisos y los días sin registrar.
- **Pasajes de retorno:** `plan.pasaje` se separa en cada salida de campo (`salidas`). Un gasto con `viaje: fecha` lo da por pagado.
- **Alimentos de la casa:** `paraCasa` calcula cuánto se puede dejar sin romper la reserva; `palancas` lista lo que puede esperar (nunca alquiler, pensiones ni servicios) y la IA solo elige entre esas opciones. Lo postergado queda con `pausa` y vuelve a aparecer al armar el mes siguiente.
- **Excel:** `xlsx.js` arma el libro sin librerías: Resumen, una hoja por mes trabajado y Movimientos. `mesCiclo` dice a qué mes trabajado pertenece un sueldo: el que llega a fin de mes o en los primeros días del siguiente es el del mes que termina. Cada fórmula guarda también su valor para la vista previa del celular.
- El plan de ejemplo (`verEjemplo`) vive en la variable `demo`: `planGuarda` nunca lo escribe en IndexedDB ni en Supabase, y se borra al salir de Plan.
- iPhone: `app.css` alarga `html` en modo standalone porque iOS 26 deja la pantalla corta por el alto de la barra de estado (WebKit 301108).
- `simula` hace las cuentas día por día en tres modos: Equilibrado, Todo en su fecha y Solo lo obligatorio. La IA recibe esos resultados y aconseja; no calcula saldos.
- Equilibrado paga primero lo obligatorio por fecha. Lo demás entra solo si ningún día futuro baja de la reserva.

## Datos
Todo se guarda primero en el celular. Los datos suben antes que las fotos, y cada foto por separado. Gana la última edición de cada registro. Las fotos por confirmar no se suben hasta que las guardas.
