// When a call to Claude fails, the agent loop continues on an OpenAI model. This file translates both ways, so the
// loop keeps one conversation format (Claude's) and runs the same tools whichever model answers.
import type Anthropic from "@anthropic-ai/sdk";

type OpenAIMessage = {
  role: "system" | "user" | "assistant" | "tool"; content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[]; tool_call_id?: string;
};
export type FallbackMessage = {
  content: (Anthropic.TextBlockParam | Anthropic.ToolUseBlockParam)[];
  stop_reason: "end_turn" | "tool_use" | "max_tokens" | "refusal";
};

/** A conversation in Claude's format, as OpenAI chat messages. */
export function toOpenAI(system: string, messages: Anthropic.MessageParam[]): OpenAIMessage[] {
  const out: OpenAIMessage[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (typeof m.content === "string") { out.push({ role: m.role, content: m.content }); continue; }
    if (m.role === "assistant") {
      const text = m.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
      const calls = m.content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, type: "function" as const, function: { name: b.name, arguments: JSON.stringify(b.input) } }] : []));
      out.push({ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
    } else for (const b of m.content) {
      if (b.type === "tool_result") out.push({ role: "tool", tool_call_id: b.tool_use_id, content: typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? "") });
      else if (b.type === "text") out.push({ role: "user", content: b.text });
    }
  }
  return out;
}

/** One model turn on the fallback, streamed, returned in the shape of a Claude message. */
export async function askOpenAI(
  system: string, tools: { name: string; description: string; input_schema: unknown }[], messages: Anthropic.MessageParam[],
  onText: (delta: string) => void, signal?: AbortSignal, fetchImpl: typeof fetch = fetch,
): Promise<FallbackMessage> {
  const res = await fetchImpl("https://api.openai.com/v1/chat/completions", {
    method: "POST", signal,
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.OPENAI_FALLBACK_MODEL ?? "gpt-5.5", stream: true, messages: toOpenAI(system, messages),
      tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } })),
    }),
  });
  if (!res.ok || !res.body) throw new Error(`OpenAI fallback failed (${res.status})`);

  // The answer arrives as server-sent events: one JSON object per "data:" line, tool arguments in pieces.
  let text = "", finish = "", buffer = "";
  const calls: { id: string; name: string; args: string }[] = [];
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) {
      if (!line.startsWith("data: ") || line.startsWith("data: [DONE]")) continue;
      const choice = (JSON.parse(line.slice(6)) as { choices?: { delta?: { content?: string; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string }[] }).choices?.[0];
      if (!choice) continue;
      if (choice.delta?.content) { text += choice.delta.content; onText(choice.delta.content); }
      for (const c of choice.delta?.tool_calls ?? []) {
        const call = (calls[c.index] ??= { id: "", name: "", args: "" });
        if (c.id) call.id = c.id;
        if (c.function?.name) call.name = c.function.name;
        call.args += c.function?.arguments ?? "";
      }
      if (choice.finish_reason) finish = choice.finish_reason;
    }
  }
  const said: FallbackMessage["content"] = text ? [{ type: "text", text }] : [];
  // A cut-off or filtered turn carries no usable tool call: the loop stops on it, as it does for Claude.
  if (finish === "length") return { content: said, stop_reason: "max_tokens" };
  if (finish === "content_filter") return { content: said, stop_reason: "refusal" };
  const used = calls.filter(Boolean).map((c) => ({ type: "tool_use" as const, id: c.id, name: c.name, input: JSON.parse(c.args || "{}") as unknown }));
  return { content: [...said, ...used], stop_reason: used.length ? "tool_use" : "end_turn" };
}
