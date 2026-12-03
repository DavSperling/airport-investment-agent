import { afterEach, expect, test, vi } from "vitest";
import { POST } from "../app/api/voice/route";
import { POST as speak } from "../app/api/speak/route";
import { forVoice } from "../components/useVoice";

const req = (code = "secret") => new Request("http://x/api/voice", { method: "POST", headers: { "x-access-code": code } });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

test("voice key route: access code, missing key, then a short-lived secret and never the real key", async () => {
  vi.stubEnv("ACCESS_CODE", "secret");
  vi.stubEnv("OPENAI_API_KEY", "");
  expect((await POST(req("wrong!"))).status).toBe(401);
  expect((await POST(req())).status).toBe(503);

  // A key pasted in the browser is used when the server has none; a key OpenAI refuses is reported as such.
  const refused = vi.fn(async () => new Response("no", { status: 401 }));
  vi.stubGlobal("fetch", refused);
  const pasted = new Request("http://x/api/voice", { method: "POST", headers: { "x-access-code": "secret", "x-openai-key": "sk-pasted" } });
  expect((await POST(pasted)).status).toBe(400);
  expect((refused.mock.calls[0] as unknown as [string, { headers: { Authorization: string } }])[1].headers.Authorization).toBe("Bearer sk-pasted");

  vi.stubEnv("OPENAI_API_KEY", "sk-real");
  const upstream = vi.fn(async () => Response.json({ value: "ek_short" }));
  vi.stubGlobal("fetch", upstream);
  const res = await POST(req());
  expect(await res.json()).toEqual({ secret: "ek_short" });
  const sent = JSON.parse((upstream.mock.calls[0] as unknown as [string, { body: string }])[1].body);
  expect(sent.session.tools[0].name).toBe("ask_analyst");

  vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 500 })));
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect((await POST(req())).status).toBe(502);
});

test("what the voice model hears: the written answer, the questions to ask, or the error", () => {
  const base = { role: "assistant" as const, results: [], trace: [] };
  expect(forVoice({ ...base, text: "Boston leads." })).toBe("Boston leads.");
  expect(forVoice({ ...base, text: "1. Gates?", questions: [{ question: "How many gates?", options: ["4 gates", "8 gates"] }] })).toContain("How many gates? Suggested answers: 4 gates, 8 gates.");
  expect(forVoice({ ...base, text: "", error: "cut off" })).toBe("Error: cut off");
  expect(forVoice(undefined)).toMatch(/^Error/);
});

test("read-aloud route: access code, missing key, then the audio is passed through", async () => {
  vi.stubEnv("ACCESS_CODE", "secret");
  vi.stubEnv("OPENAI_API_KEY", "");
  const say = (code: string, text = "Boston leads.") => new Request("http://x/api/speak", { method: "POST", headers: { "x-access-code": code }, body: JSON.stringify({ text }) });
  expect((await speak(say("wrong!"))).status).toBe(401);
  expect((await speak(say("secret"))).status).toBe(503);
  vi.stubEnv("OPENAI_API_KEY", "sk-real");
  expect((await speak(say("secret", ""))).status).toBe(400);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("mp3-bytes")));
  const res = await speak(say("secret"));
  expect(res.headers.get("Content-Type")).toBe("audio/mpeg");
  expect(await res.text()).toBe("mp3-bytes");
});
