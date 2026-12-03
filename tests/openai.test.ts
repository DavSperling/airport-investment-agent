import { afterEach, expect, test, vi } from "vitest";
import { askOpenAI, toOpenAI } from "../lib/agent/openai";

afterEach(() => vi.unstubAllEnvs());

test("a conversation in Claude's format becomes OpenAI messages, tool calls and results included", () => {
  const out = toOpenAI("SYS", [
    { role: "user", content: "Is SFO a candidate?" },
    { role: "assistant", content: [{ type: "text", text: "Checking." }, { type: "tool_use", id: "t1", name: "score_airports", input: { codes: ["SFO"] } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "{\"tier\":\"airfield_or_slots\"}" }] },
  ]);
  expect(out).toEqual([
    { role: "system", content: "SYS" },
    { role: "user", content: "Is SFO a candidate?" },
    { role: "assistant", content: "Checking.", tool_calls: [{ id: "t1", type: "function", function: { name: "score_airports", arguments: "{\"codes\":[\"SFO\"]}" } }] },
    { role: "tool", tool_call_id: "t1", content: "{\"tier\":\"airfield_or_slots\"}" },
  ]);
});

const sse = (...events: unknown[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n");
const delta = (d: unknown, finish_reason: string | null = null) => ({ choices: [{ delta: d, finish_reason }] });

test("the fallback streams text and rebuilds a tool call sent in pieces, in the shape of a Claude message", async () => {
  vi.stubEnv("OPENAI_API_KEY", "sk-test");
  const fetchStub = vi.fn(async () => sse(
    delta({ content: "Let me " }), delta({ content: "check." }),
    delta({ tool_calls: [{ index: 0, id: "call_1", function: { name: "score_airports", arguments: "{\"codes\":" } }] }),
    delta({ tool_calls: [{ index: 0, function: { arguments: "[\"BNA\"]}" } }] }),
    delta({}, "tool_calls"),
  ));
  const heard: string[] = [];
  const message = await askOpenAI("SYS", [{ name: "score_airports", description: "d", input_schema: { type: "object" } }], [{ role: "user", content: "Nashville?" }], (t) => heard.push(t), undefined, fetchStub as unknown as typeof fetch);
  expect(heard.join("")).toBe("Let me check.");
  expect(message).toEqual({ content: [{ type: "text", text: "Let me check." }, { type: "tool_use", id: "call_1", name: "score_airports", input: { codes: ["BNA"] } }], stop_reason: "tool_use" });
  const sent = JSON.parse((fetchStub.mock.calls[0] as unknown as [string, { body: string }])[1].body) as { tools: { function: { name: string } }[]; messages: { role: string }[] };
  expect(sent.tools[0].function.name).toBe("score_airports");
  expect(sent.messages[0].role).toBe("system");
});

test("a plain answer ends the turn, a cut-off one is reported as such, and an API error is thrown", async () => {
  vi.stubEnv("OPENAI_API_KEY", "sk-test");
  const ask = (res: Response) => askOpenAI("SYS", [], [{ role: "user", content: "hi" }], () => {}, undefined, (async () => res) as unknown as typeof fetch);
  expect((await ask(sse(delta({ content: "Done." }), delta({}, "stop")))).stop_reason).toBe("end_turn");
  expect((await ask(sse(delta({ content: "Too lo" }), delta({}, "length")))).stop_reason).toBe("max_tokens");
  await expect(ask(new Response("no", { status: 500 }))).rejects.toThrow(/OpenAI fallback failed \(500\)/);
});
