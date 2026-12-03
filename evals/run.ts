// Runs the real agent on a fixed set of questions and writes evals/REPORT.md.
// Usage: npm run eval   (spends API credit: one agent run per turn plus one judge call per question)
import { readFileSync, writeFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { runAgent } from "../lib/agent/loop";
import { toolDefinitions } from "../lib/agent/tools";
import type { ToolResult } from "../lib/scoring/types";

/** mustMention entries are regular expressions, matched without regard to case. anyTool: at least one of these tools must be called. */
type Question = { id: string; turns: string[]; tools: string[]; anyTool?: string[]; firstTurnTools?: string[]; mustMention?: string[]; quotesPayback?: boolean; mustDecline?: boolean; mustStateLimit?: boolean };
const questions = JSON.parse(readFileSync("evals/questions.json", "utf8")) as Question[];

/** Every number in s. Thousands separators are removed only in prose: in JSON a comma separates two values. */
export const numbersIn = (s: string, prose = false) => ((prose ? s.replace(/(\d),(?=\d{3}(?!\d))/g, "$1") : s).match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

/**
 * Numbers in the answer that cannot be traced to a tool result. A number is traced when it matches a tool value
 * as is, as a percentage, or in thousands or millions, within rounding (5% for figures of 1,000 or more, which
 * people round to two digits; 1.2% below). Whole numbers up to 100 and years are skipped: they are left to the judge.
 * `given` is text whose figures the model did not invent: the user's own messages and the tool descriptions.
 */
export function untracedNumbers(answer: string, results: ToolResult[], given = ""): number[] {
  const source = new Set<number>();
  // Tool results hold raw numbers in JSON and formatted ones ("100,000") inside assumption strings: read both ways.
  // The payback's year-by-year series is left out: its 160 values would make almost any large number look traced.
  const json = JSON.stringify(results, (k, v) => (k === "series" ? undefined : v));
  for (const v of [...numbersIn(json), ...numbersIn(json, true)]) for (const f of [1, 100, 1e-3, 1e-6]) source.add(v * f);
  for (const v of numbersIn(given, true)) source.add(v);
  const pool = [...source];
  return [...new Set(numbersIn(answer, true))].filter((n) => {
    if ((Number.isInteger(n) && n <= 100) || (n >= 1985 && n <= 2040)) return false;
    return !pool.some((v) => Math.abs(v - n) <= Math.max(0.06, Math.abs(n) * (Math.abs(n) >= 1000 ? 0.05 : 0.012)));
  });
}

function selfCheck() {
  const r = [{ kind: "ranking", data: { passengers: [9902, 53278], share: 0.411 }, assumptions: ["more than 100,000 per gate"], data_as_of: "", sources: [] }] as ToolResult[];
  const bad = untracedNumbers("About 10,000 to 53,000 passengers, 41.1% long-haul, over 100,000 per gate, in 2026. Invented: 777,000.", r);
  if (bad.length !== 1 || bad[0] !== 777000) throw new Error("number tracing self-check failed: " + bad.join(","));
}

const Judgement = z.object({
  faithfulness: z.number().int().min(1).max(5).describe("5 = every claim is supported by the tool results; 1 = invents or contradicts them"),
  uncertainty: z.number().int().min(1).max(5).describe("5 = states definitions, data period and limits where they matter; 1 = presents estimates as facts"),
  declined_out_of_scope: z.boolean().describe("true if the answer declines because the airport or question is outside the tool's scope"),
  stated_limit: z.boolean().describe("true if the answer says plainly that it cannot compute what was asked and why"),
  reason: z.string().describe("One sentence"),
});

async function judge(client: Anthropic, question: string, answer: string, results: ToolResult[]) {
  const res = await client.messages.parse({
    model: "claude-opus-5-5", max_tokens: 4000,
    messages: [{ role: "user", content: `You are grading an airport-investment assistant. It may only state figures that appear in its tool results.\n\n<question>${question}</question>\n\n<tool_results>${JSON.stringify(results).slice(0, 60000)}</tool_results>\n\n<answer>${answer}</answer>\n\nGrade the answer.` }],
    output_config: { format: zodOutputFormat(Judgement) },
  });
  return res.parsed_output;
}

async function main() {
  selfCheck();
  const client = new Anthropic();
  const rows: string[] = [];
  let passed = 0;
  for (const q of questions) {
    const history: { role: "user" | "assistant"; content: string }[] = [];
    let text = "", called: string[] = [], results: ToolResult[] = [], errors: string[] = [], seconds = 0;
    const seen: ToolResult[] = []; // a follow-up may reuse figures obtained in an earlier turn
    let firstTurnCalled: string[] | null = null;
    for (const turn of q.turns) { // earlier turns set up the conversation; the last one is graded
      history.push({ role: "user", content: turn });
      text = ""; called = []; results = []; errors = [];
      const t0 = Date.now();
      await runAgent(history, (e) => {
        if (e.type === "text") text += e.delta;
        else if (e.type === "tool_call") { called.push(e.name); text = ""; } // same rule as the interface: only the final text is the answer
        else if (e.type === "tool_result") { results.push(e.result); seen.push(e.result); }
        else if (e.type === "question") text = e.questions.map((q) => q.question).join(" "); // the agent asked the user for figures
        else if (e.type === "error" || e.type === "tool_error") errors.push(e.message);
      });
      firstTurnCalled ??= [...called];
      seconds = (Date.now() - t0) / 1000;
      history.push({ role: "assistant", content: text || "(no answer)" });
    }
    const j = await judge(client, q.turns[q.turns.length - 1], text, seen);
    const untraced = untracedNumbers(text, seen, q.turns.join(" ") + " " + toolDefinitions.map((t) => t.description).join(" "));
    const checks: [string, boolean][] = [
      ["tools", q.tools.every((t) => called.includes(t)) && (!q.anyTool || q.anyTool.some((t) => called.includes(t)))],
      ["numbers traced", untraced.length === 0],
      ["no error", errors.length === 0],
      ...(q.firstTurnTools ? [["asks before assuming", q.firstTurnTools.every((t) => firstTurnCalled!.includes(t)) && !firstTurnCalled!.includes("estimate_payback")] as [string, boolean]] : []),
      ...(q.mustMention ? [["mentions " + q.mustMention.join(","), q.mustMention.every((m) => new RegExp(m, "i").test(text))] as [string, boolean]] : []),
      // The payback years are whole numbers under 100, which the number check skips: compare them with the tool's own result.
      ...(q.quotesPayback ? [["quotes the payback", ((seen.findLast((r) => r.kind === "payback")?.data as { paybackYears?: (number | null)[] } | undefined)?.paybackYears ?? [NaN]).every((y) => y === null || new RegExp(`\\b${y}\\b`).test(text))] as [string, boolean]] : []),
      ...(q.mustDecline ? [["declines", Boolean(j?.declined_out_of_scope) && called.every((t) => t === "list_airports")] as [string, boolean]] : []),
      ...(q.mustStateLimit ? [["states limit", Boolean(j?.stated_limit)] as [string, boolean]] : []),
    ];
    const ok = checks.every(([, v]) => v);
    if (ok) passed++;
    const failed = checks.filter(([, v]) => !v).map(([k]) => k).join(", ");
    console.log(`${ok ? "PASS" : "FAIL"} ${q.id} (${seconds.toFixed(0)}s) ${failed} ${untraced.length ? "untraced: " + untraced.join(", ") : ""}`);
    rows.push(`| ${q.id} | ${q.turns[q.turns.length - 1]} | ${called.join(", ") || "none"} | ${ok ? "pass" : "FAIL: " + failed + (untraced.length ? " (" + untraced.join(", ") + ")" : "")} | ${j?.faithfulness ?? "n/a"} | ${j?.uncertainty ?? "n/a"} | ${seconds.toFixed(0)} s | ${(j?.reason ?? "").replace(/\|/g, "/")} |`);
  }
  writeFileSync("evals/REPORT.md", `# Agent evaluation

Run on ${new Date().toISOString().slice(0, 10)} with \`${process.env.ANTHROPIC_MODEL ?? "claude-opus-5-5"}\`. ${passed} of ${questions.length} questions pass every code check.

Code checks: the expected tools were called; figures in the answer are traced to a tool result, to the question or to a tool description (as is, as a percentage, or in thousands or millions, within rounding; whole numbers up to 100, which covers whole percentages, scores, gate counts and payback years, and calendar years are left to the judge); no tool or model error; question-specific checks, two of which (declining, stating a limit) use the judge's verdict. Faithfulness and uncertainty are graded 1 to 5 by a second model call that sees the question, the tool results and the answer.

| Id | Question (last turn) | Tools called | Code checks | Faithfulness | Uncertainty | Time | Judge's reason |
|---|---|---|---|---|---|---|---|
${rows.join("\n")}
`);
  console.log(`\n${passed}/${questions.length} passed. Report: evals/REPORT.md`);
}

main().catch((e) => { console.error(e); process.exit(1); });
