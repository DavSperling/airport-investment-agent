import { z } from "zod";
import { checkAccess } from "../../../lib/access";

const Body = z.object({ text: z.string().min(1).max(4000) });

/** Reads an answer aloud with an OpenAI voice. The browser falls back to its own voice when this route has no key or fails. */
export async function POST(req: Request) {
  if (!checkAccess(req)) return Response.json({ error: "Invalid or missing access code" }, { status: 401 });
  const key = process.env.OPENAI_API_KEY || req.headers.get("x-openai-key");
  if (!key) return Response.json({ error: "Read-aloud voice is not configured on this server." }, { status: 503 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request: text of at most 4,000 characters" }, { status: 400 });

  const res = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.OPENAI_TTS_MODEL ?? "gpt-4o-mini-tts",
      voice: process.env.OPENAI_TTS_VOICE ?? "coral",
      input: parsed.data.text,
      instructions: "Read as a calm, clear analyst briefing a colleague. Say figures naturally.",
      response_format: "mp3",
    }),
  }).catch(() => null);
  if (!res?.ok || !res.body) {
    console.error("Speech failed", res?.status, res ? await res.text().catch(() => "") : "");
    return Response.json({ error: "The voice service is unavailable right now." }, { status: 502 });
  }
  return new Response(res.body, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
}
