import { checkAccess } from "../../../lib/access";

// The voice model only talks. Everything it says about airports comes from the analyst agent, through one tool.
const INSTRUCTIONS = `You are the voice of an airport investment screening tool. You talk with an analyst at a firm that invests in US airport terminal projects. Speak the language the user speaks, and switch when they switch; start in English.

- You know nothing about airports yourself. For any question about airports, traffic, congestion, rankings, costs or payback, call ask_analyst and pass the user's request in full, in the user's language, as one self-contained sentence. Just before calling it, say one short sentence such as "Let me check that."
- When the result comes back, say it in your own words in two or three short sentences: the conclusion first, then the one or two figures that matter. State only figures that appear in the result, rounded the way a person says them ("about 51 million passengers"). Say airport names, not codes. Never read out a list or a table: the full tables are on the user's screen, and you can say so.
- When the result says the analyst needs figures from the user, ask for them aloud one at a time and mention the suggested answers briefly. Once you have them all, call ask_analyst again with the answers in one message, in the order asked, separated by " · ". If the user prefers defaults, send "Use typical values".
- When the result reports an error, say so plainly and offer to try again.
- Keep every turn short. This is a screening tool, not investment advice.`;

const TOOLS = [{
  type: "function",
  name: "ask_analyst",
  description: "Sends a question, or the user's answers to the analyst's questions, to the airport analyst. It has the data and remembers the conversation. Takes up to a minute.",
  parameters: { type: "object", properties: { question: { type: "string", description: "The user's request, complete, in the user's language" } }, required: ["question"] },
}];

/** Hands the browser a short-lived key for one voice session, so the real OpenAI key never leaves the server. */
export async function POST(req: Request) {
  if (!checkAccess(req)) return Response.json({ error: "Invalid or missing access code" }, { status: 401 });
  // Without a server key, the visitor can paste their own in the browser: it is used for this call and never stored here.
  const key = process.env.OPENAI_API_KEY || req.headers.get("x-openai-key");
  if (!key) return Response.json({ error: "Voice conversation is not configured on this server." }, { status: 503 });

  const res = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      session: {
        type: "realtime",
        model: process.env.OPENAI_REALTIME_MODEL ?? "gpt-realtime-2.1",
        instructions: INSTRUCTIONS,
        audio: {
          // By default the model stops talking at the slightest sound. A higher threshold and noise reduction (far_field:
          // a laptop microphone) make it wait for real speech, and a longer silence before it takes its turn.
          input: { noise_reduction: { type: "far_field" }, turn_detection: { type: "server_vad", threshold: 0.8, prefix_padding_ms: 300, silence_duration_ms: 700 } },
          output: { voice: process.env.OPENAI_REALTIME_VOICE ?? "marin" },
        },
        tools: TOOLS,
      },
    }),
  }).catch(() => null);
  const secret = res?.ok ? ((await res.json().catch(() => null)) as { value?: string } | null)?.value : undefined;
  if (res?.status === 401) return Response.json({ error: "OpenAI refused this API key. Click Talk to paste another one." }, { status: 400 });
  if (!secret) {
    console.error("Realtime client secret failed", res?.status, res && !res.ok ? await res.text().catch(() => "") : "");
    return Response.json({ error: "The voice service is unavailable right now." }, { status: 502 });
  }
  return Response.json({ secret }, { headers: { "Cache-Control": "no-store" } });
}
