import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { checkAccess } from "../../../lib/access";
import { runAgent, type AgentEvent } from "../../../lib/agent/loop";

export const maxDuration = 120;

// The browser keeps the conversation as plain text turns; tool calls are replayed by the agent each time.
const Body = z.object({
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(8000) })).min(1).max(30),
});

export async function POST(req: Request) {
  if (!checkAccess(req)) return Response.json({ error: "Invalid or missing access code" }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request: at most 30 messages of 8,000 characters" }, { status: 400 });
  const messages: Anthropic.MessageParam[] = parsed.data.messages;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      // After Stop or a dropped connection the stream is closed and a write would throw: there is no one left to tell.
      const emit = (e: AgentEvent) => { try { controller.enqueue(encoder.encode(JSON.stringify(e) + "\n")); } catch {} };
      try {
        await runAgent(messages, emit, req.signal);
      } catch (e) {
        if (!req.signal.aborted) {
          console.error(e);
          emit({ type: "error", message: "The assistant is unavailable right now. Please try again." });
          emit({ type: "done" });
        }
      }
      try { controller.close(); } catch {}
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}
