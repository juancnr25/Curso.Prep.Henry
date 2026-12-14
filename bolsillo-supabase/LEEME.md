# Bolsillo · Supabase

Proyecto `bolsillo` (São Paulo). Aquí queda el código del servidor como referencia; lo que corre está desplegado en Supabase.

- `functions/ia-proxy`: puente de IA. Reenvía llamadas a Groq, Gemini, OpenAI y Anthropic solo para usuarios con sesión.
- `functions/avisos`: avisos push. Lo llaman el cron (21:00 y 07:00 hora de Lima) y el trigger de gastos nuevos.
- Las claves VAPID y el token del cron viven en la tabla `private.bolsillo_conf`, fuera de este repo.
