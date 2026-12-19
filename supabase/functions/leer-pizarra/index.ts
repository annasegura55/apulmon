// Supabase Edge Function: lee la foto de la pizarra del box y devuelve
// { texto, minutos, rpe, km }. Necesita el secreto ANTHROPIC_API_KEY.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const schema = {
  type: "object",
  properties: {
    texto: { type: "string", description: "El entreno transcrito, una línea por bloque o ejercicio" },
    minutos: { type: "integer", description: "Duración total estimada de la sesión en minutos, incluido calentamiento" },
    rpe: { type: "integer", description: "Esfuerzo percibido estimado de 1 a 10" },
    km: { type: "number", description: "Kilómetros de carrera que incluye el entreno (0 si no hay)" },
  },
  required: ["texto", "minutos", "rpe", "km"],
  additionalProperties: false,
};

const prompt = `Es la foto de una pizarra de un box de HYROX/CrossFit con el entreno del día.
Transcribe el entreno de forma limpia y ordenada en español (bloques, rondas, repeticiones, distancias, tiempos).
Estima la duración total de la clase en minutos (si no se indica, unos 60), el RPE típico de 1 a 10
y los kilómetros de carrera que suma (por ejemplo 4 x 800 m = 3,2 km; 1 km de carrera cada ronda x 4 = 4 km).
Si algo no se lee bien, márcalo con [?].`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  // Solo usuarios con sesión iniciada en la app
  const auth = req.headers.get("Authorization") ?? "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return json({ error: "Inicia sesión" }, 401);

  let image: string, media_type: string;
  try {
    ({ image, media_type = "image/jpeg" } = await req.json());
  } catch {
    return json({ error: "Petición no válida" }, 400);
  }
  if (!image || image.length > 7_000_000) return json({ error: "Imagen vacía o demasiado grande" }, 400);

  const client = new Anthropic(); // lee ANTHROPIC_API_KEY
  try {
    const msg = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema } },
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type, data: image } },
          { type: "text", text: prompt },
        ],
      }],
    } as any);
    if (msg.stop_reason === "refusal") return json({ error: "No se pudo leer la imagen" }, 422);
    const text = msg.content.find((b: any) => b.type === "text") as any;
    const out = JSON.parse(text?.text ?? "{}");
    return json(out);
  } catch (e) {
    console.error(e);
    return json({ error: "Fallo al leer la pizarra" }, 500);
  }
});
