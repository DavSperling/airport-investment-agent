"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ToolResult } from "@/lib/scoring/types";

export interface TraceStep { name: string; input: unknown; done?: boolean; error?: string }
export interface Question { question: string; options: string[] }
export interface ChatMessage { role: "user" | "assistant"; text: string; results: ToolResult[]; trace: TraceStep[]; error?: string; questions?: Question[] }

type Event =
  | { type: "text"; delta: string }
  | { type: "tool_call"; name: string; input: unknown }
  | { type: "tool_result"; name: string; result: ToolResult }
  | { type: "tool_error"; name: string; message: string }
  | { type: "question"; questions: Question[] }
  | { type: "error"; message: string }
  | { type: "done" };

const STORAGE_KEY = "airport-agent-chat-v2";

/** Marks the oldest unfinished step of that tool as finished (tools of one round can finish in any order). */
const finish = (trace: TraceStep[], name: string, error?: string): TraceStep[] => {
  const at = trace.findIndex((t) => t.name === name && !t.done);
  return trace.map((t, i) => (i === at ? { ...t, done: true, error } : t));
};

/** Chat state plus streaming from /api/chat (newline-delimited JSON events). */
export function useAgentChat(accessCode: string, onUnauthorized: () => void) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const loaded = useRef(false);

  // The conversation lives in this browser only, so a refresh keeps it. Nothing is stored on the server.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as ChatMessage[];
      if (Array.isArray(saved) && saved.length) setMessages(saved);
    } catch { /* unreadable storage: start empty */ }
    loaded.current = true;
  }, []);
  useEffect(() => {
    if (!loaded.current || busy) return; // never save a half-streamed answer
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-40))); } catch { /* storage full or blocked: keep working without it */ }
  }, [messages, busy]);

  /** Resolves with the finished answer (the voice mode says it aloud), or undefined when nothing was sent. */
  const send = useCallback(async (text: string): Promise<ChatMessage | undefined> => {
    const question = text.trim();
    if (!question || busy) return;
    const history = [...messages, { role: "user" as const, text: question, results: [], trace: [] }];
    setBusy(true);
    let answer: ChatMessage = { role: "assistant", text: "", results: [], trace: [] };
    const patch = (fn: (m: ChatMessage) => ChatMessage) => { answer = fn(answer); setMessages((all) => [...all.slice(0, -1), fn(all[all.length - 1])]); };
    setMessages([...history, answer]);
    abort.current = new AbortController();
    try {
      const res = await fetch("/api/chat", {
        method: "POST", signal: abort.current.signal,
        headers: { "Content-Type": "application/json", "x-access-code": accessCode },
        // Only the text of each turn is sent back; the last 30 turns keep the request within the server limit.
        body: JSON.stringify({ messages: history.slice(-30).map((m) => ({ role: m.role, content: (m.text || "(no text answer)").slice(0, 8000) })) }),
      });
      if (res.status === 401) { setMessages(messages); onUnauthorized(); return; }
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? `Request failed (${res.status})`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line) continue;
          const e = JSON.parse(line) as Event;
          if (e.type === "text") patch((m) => ({ ...m, text: m.text + e.delta }));
          // Text written before a tool call is the model thinking aloud ("Score the 25 largest."), not the answer: drop it.
          else if (e.type === "tool_call") patch((m) => ({ ...m, text: "", trace: [...m.trace, { name: e.name, input: e.input }] }));
          else if (e.type === "tool_result") patch((m) => ({ ...m, results: [...m.results, e.result], trace: finish(m.trace, e.name) }));
          else if (e.type === "tool_error") patch((m) => ({ ...m, trace: finish(m.trace, e.name, e.message) }));
          // The agent needs figures from the user. The questions are kept on the message, and their text is what
          // the model will read back next turn to know what it asked.
          else if (e.type === "question") patch((m) => ({ ...m, questions: e.questions, trace: finish(m.trace, "ask_user"), text: e.questions.map((q, i) => `${i + 1}. ${q.question}`).join("\n") }));
          else if (e.type === "error") patch((m) => ({ ...m, error: e.message }));
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") patch((m) => ({ ...m, error: (e as Error).message || "Something went wrong. Please try again." }));
    } finally {
      setBusy(false);
    }
    return answer;
  }, [accessCode, busy, messages, onUnauthorized]);

  const stop = useCallback(() => abort.current?.abort(), []);
  const reset = useCallback(() => { abort.current?.abort(); setMessages([]); }, []);
  return { messages, busy, send, stop, reset };
}
