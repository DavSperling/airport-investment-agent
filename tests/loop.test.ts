import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AgentEvent } from "../lib/agent/loop";

// A scripted Claude: each call to the API takes the next step, a message to return or an error to throw.
const { script, seen } = vi.hoisted(() => ({ script: [] as unknown[], seen: [] as { messages: { role: string; content: unknown }[] }[] }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = {
      stream: (params: { messages: { role: string; content: unknown }[] }) => {
        seen.push({ messages: [...params.messages] });
        const step = script.shift();
        let onText: (delta: string) => void = () => {};
        return {
          on: (_event: string, f: (delta: string) => void) => { onText = f; },
          finalMessage: async () => {
            if (!step || step instanceof Error) throw step ?? new Error("the script is empty");
            for (const b of (step as { content: { type: string; text?: string }[] }).content) if (b.type === "text") onText(b.text!);
            return step;
          },
        };
      },
    };
  },
}));
import { runAgent } from "../lib/agent/loop";

const call = (name: string, input: unknown, id = name) => ({ type: "tool_use", id, name, input });
const turn = (content: unknown[], stop_reason = "tool_use") => ({ content, stop_reason });
const says = (text: string) => turn([{ type: "text", text }], "end_turn");
const anchorage = call("get_route_breakdown", { code: "ANC", group_by: "distance_band", include_cargo: true });
const run = async (signal?: AbortSignal) => { const events: AgentEvent[] = []; await runAgent([{ role: "user", content: "question" }], (e) => events.push(e), signal); return events; };
const types = (events: AgentEvent[]) => events.map((e) => e.type);

// No network: the live traffic API "fails" (tools fall back to the preloaded files) and OpenAI answers from a script.
const openai: unknown[][] = [];
const sse = (events: unknown[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n");
beforeEach(() => {
  script.length = 0; seen.length = 0; openai.length = 0;
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url).includes("api.openai.com")) return sse(openai.shift() ?? []);
    throw new Error("offline");
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test("the model asks for a tool, code runs it, the result goes back, the model answers", async () => {
  script.push(turn([anchorage]), says("About 41% with cargo."));
  const events = await run();
  expect(types(events)).toEqual(["tool_call", "tool_result", "text", "done"]);
  expect((events[1] as { result: { kind: string } }).result.kind).toBe("route_breakdown");
  // The second call to the model carries the tool's own figures, in one user message.
  const back = seen[1].messages.at(-1)!;
  expect(back.role).toBe("user");
  expect(JSON.stringify(back.content)).toContain("long_haul_share");
});

test("a bad tool input goes back to the model as an error, and the conversation goes on", async () => {
  script.push(turn([call("score_airports", { codes: "SFO" })]), says("Let me rephrase."));
  const events = await run();
  expect(types(events)).toEqual(["tool_call", "tool_error", "text", "done"]);
  expect(JSON.stringify(seen[1].messages.at(-1)!.content)).toContain("is_error");
});

test("a question to the user ends the turn, and a tool called alongside it is not run", async () => {
  const questions = [{ question: "How many gates?", options: ["4 gates", "8 gates"] }];
  script.push(turn([call("ask_user", { questions }), call("score_airports", { codes: ["PWM"] })]));
  const events = await run();
  expect(types(events)).toEqual(["tool_call", "question", "done"]);
  expect((events[0] as { name: string }).name).toBe("ask_user");
  expect(seen).toHaveLength(1); // the model is not called again until the user has answered
});

test("a cut-off turn runs no tool: its input may be incomplete", async () => {
  script.push(turn([anchorage], "max_tokens"));
  expect(types(await run())).toEqual(["error", "done"]);
});

test("the loop stops after eight tool rounds", async () => {
  for (let i = 0; i < 9; i++) script.push(turn([call("list_airports", { states: ["ME"] }, `call-${i}`)]));
  const events = await run();
  expect(seen).toHaveLength(8);
  expect(events.filter((e) => e.type === "tool_result")).toHaveLength(8);
  expect((events.at(-2) as { message: string }).message).toMatch(/maximum number of tool rounds/);
});

test("when Claude fails, the same request continues on OpenAI with the same tools", async () => {
  vi.stubEnv("OPENAI_API_KEY", "sk-test");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  script.push(new Error("529 overloaded"));
  openai.push(
    [{ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "get_route_breakdown", arguments: JSON.stringify(anchorage.input) } }] } }] }, { choices: [{ delta: {}, finish_reason: "tool_calls" }] }],
    [{ choices: [{ delta: { content: "About 41% with cargo." } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }],
  );
  const events = await run();
  expect(types(events)).toEqual(["tool_call", "tool_result", "text", "done"]);
  expect((events[1] as { result: { kind: string } }).result.kind).toBe("route_breakdown"); // the figures still come from code
  expect(seen).toHaveLength(1); // Claude is not tried again within the request
});

test("no fallback without an OpenAI key, nor after the user pressed Stop", async () => {
  script.push(new Error("529 overloaded"));
  await expect(run()).rejects.toThrow(/overloaded/);
  vi.stubEnv("OPENAI_API_KEY", "sk-test");
  script.push(new Error("aborted"));
  await expect(run(AbortSignal.abort())).rejects.toThrow(/aborted/);
  expect(vi.mocked(fetch)).not.toHaveBeenCalled();
});
