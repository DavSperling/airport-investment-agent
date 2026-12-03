// The agent loop, written by hand: ask Claude, run the tools it requests, send the results back, repeat.
import Anthropic from "@anthropic-ai/sdk";
import type { ToolResult } from "../scoring/types";
import { SYSTEM_PROMPT } from "./prompt";
import { ASK_USER, runTool, toolDefinitions } from "./tools";

export type AgentEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; name: string; input: unknown }
  | { type: "tool_result"; name: string; result: ToolResult }
  | { type: "tool_error"; name: string; message: string }
  | { type: "question"; question: string; options: string[] }
  | { type: "error"; message: string }
  | { type: "done" };

const MAX_TURNS = 8;

export async function runAgent(history: Anthropic.MessageParam[], emit: (e: AgentEvent) => void, signal?: AbortSignal): Promise<void> {
  const client = new Anthropic();
  const model = process.env.ANTHROPIC_MODEL ?? "claude-opus-5-5";
  const messages = [...history];

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const stream = client.messages.stream(
      { model, max_tokens: 16000, system: SYSTEM_PROMPT, tools: toolDefinitions, messages },
      { signal },
    );
    stream.on("text", (delta) => emit({ type: "text", delta }));
    const message = await stream.finalMessage();

    // Never run tools from a refused or truncated turn: the tool input may be cut off.
    if (message.stop_reason === "refusal") { emit({ type: "error", message: "The model declined to answer this request." }); break; }
    if (message.stop_reason === "max_tokens") { emit({ type: "error", message: "The answer was cut off at the length limit." }); break; }

    const toolUses = message.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (toolUses.length === 0) break;

    messages.push({ role: "assistant", content: message.content });
    let question: { question: string; options: string[] } | null = null;
    const results: Anthropic.ToolResultBlockParam[] = await Promise.all(toolUses.map(async (t) => {
      emit({ type: "tool_call", name: t.name, input: t.input });
      try {
        if (t.name === ASK_USER.name) {
          question = ASK_USER.schema.parse(t.input); // an invalid question goes back to Claude as an error, like any tool
          return { type: "tool_result" as const, tool_use_id: t.id, content: "Question shown to the user." };
        }
        const result = await runTool(t.name, t.input);
        emit({ type: "tool_result", name: t.name, result });
        return { type: "tool_result" as const, tool_use_id: t.id, content: JSON.stringify(result) };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        emit({ type: "tool_error", name: t.name, message });
        return { type: "tool_result" as const, tool_use_id: t.id, content: message, is_error: true };
      }
    }));
    // A question to the user ends the turn: the answer comes back as the next message of the conversation.
    if (question) { emit({ type: "question", ...(question as { question: string; options: string[] }) }); break; }
    messages.push({ role: "user", content: results }); // all results of a turn go back in one message

    if (turn === MAX_TURNS - 1) emit({ type: "error", message: "Stopped after the maximum number of tool rounds." });
  }
  emit({ type: "done" });
}
