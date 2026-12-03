// The agent loop, written by hand: ask Claude, run the tools it requests, send the results back, repeat.
import Anthropic from "@anthropic-ai/sdk";
import type { ToolResult } from "../scoring/types";
import { askOpenAI } from "./openai";
import { SYSTEM_PROMPT } from "./prompt";
import { ASK_USER, runTool, toolDefinitions } from "./tools";

export type Question = { question: string; options: string[] };

export type AgentEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; name: string; input: unknown }
  | { type: "tool_result"; name: string; result: ToolResult }
  | { type: "tool_error"; name: string; message: string }
  | { type: "question"; questions: Question[] }
  | { type: "error"; message: string }
  | { type: "done" };

const MAX_TURNS = 8;

export async function runAgent(history: Anthropic.MessageParam[], emit: (e: AgentEvent) => void, signal?: AbortSignal): Promise<void> {
  const model = process.env.ANTHROPIC_MODEL ?? "claude-opus-5-5";
  const messages = [...history];
  let onFallback = false; // once Claude has failed in this request, the rest of it runs on the OpenAI model

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    let streamed = false;
    const onText = (delta: string) => { streamed = true; emit({ type: "text", delta }); };
    const viaClaude = async () => {
      const stream = new Anthropic().messages.stream({ model, max_tokens: 16000, system: SYSTEM_PROMPT, tools: toolDefinitions, messages }, { signal });
      stream.on("text", onText);
      return stream.finalMessage();
    };
    const viaOpenAI = () => askOpenAI(SYSTEM_PROMPT, toolDefinitions, messages, onText, signal);
    // Same prompt, same tools, same code computing the figures: only the model that chooses and explains changes.
    const message = onFallback ? await viaOpenAI() : await viaClaude().catch((e) => {
      // Fall back only when it is clean: a key is set, the user has not pressed Stop, and no half-written answer is on screen.
      if (signal?.aborted || streamed || !process.env.OPENAI_API_KEY) throw e;
      console.warn("Claude call failed, continuing on the OpenAI fallback:", e instanceof Error ? e.message : e);
      onFallback = true;
      return viaOpenAI();
    });

    // Never run tools from a refused or truncated turn: the tool input may be cut off.
    if (message.stop_reason === "refusal") { emit({ type: "error", message: "The model declined to answer this request." }); break; }
    if (message.stop_reason === "max_tokens") { emit({ type: "error", message: "The answer was cut off at the length limit." }); break; }

    const toolUses = (message.content as { type: string }[]).filter((b) => b.type === "tool_use") as { type: "tool_use"; id: string; name: string; input: unknown }[];
    if (toolUses.length === 0) break;

    messages.push({ role: "assistant", content: message.content as Anthropic.ContentBlockParam[] });
    let questions: Question[] | null = null;
    // ask_user must come alone. If the model combines it with other tools anyway, those are not run: no result card before the user has answered.
    const asking = toolUses.some((t) => t.name === ASK_USER.name);
    const results: Anthropic.ToolResultBlockParam[] = await Promise.all(toolUses.map(async (t) => {
      if (asking && t.name !== ASK_USER.name) return { type: "tool_result" as const, tool_use_id: t.id, content: "Not run: ask_user must be called alone.", is_error: true };
      emit({ type: "tool_call", name: t.name, input: t.input });
      try {
        if (t.name === ASK_USER.name) {
          questions = ASK_USER.schema.parse(t.input).questions; // invalid questions go back to Claude as an error, like any tool
          return { type: "tool_result" as const, tool_use_id: t.id, content: "Questions shown to the user." };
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
    // Questions to the user end the turn: the answers come back as the next message of the conversation.
    if (questions) { emit({ type: "question", questions }); break; }
    messages.push({ role: "user", content: results }); // all results of a turn go back in one message

    if (turn === MAX_TURNS - 1) emit({ type: "error", message: "Stopped after the maximum number of tool rounds." });
  }
  emit({ type: "done" });
}
