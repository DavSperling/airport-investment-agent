"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ToolResult } from "@/lib/scoring/types";

export interface TraceStep { name: string; input: unknown; error?: string }
export interface ChatMessage { role: "user" | "assistant"; text: string; results: ToolResult[]; trace: TraceStep[]; error?: string; options?: string[] }

type Event =
  | { type: "text"; delta: string }
  | { type: "tool_call"; name: string; input: unknown }
  | { type: "tool_result"; name: string; result: ToolResult }
  | { type: "tool_error"; name: string; message: string }
  | { type: "question"; question: string; options: string[] }
  | { type: "error"; message: string }
  | { type: "done" };

const STORAGE_KEY = "airport-agent-chat-v1";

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

  const send = useCallback(async (text: string) => {
    const question = text.trim();
    if (!question || busy) return;
    const history = [...messages, { role: "user" as const, text: question, results: [], trace: [] }];
    setMessages([...history, { role: "assistant", text: "", results: [], trace: [] }]);
    setBusy(true);
    const patch = (fn: (m: ChatMessage) => ChatMessage) => setMessages((all) => [...all.slice(0, -1), fn(all[all.length - 1])]);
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
          else if (e.type === "tool_result") patch((m) => ({ ...m, results: [...m.results, e.result] }));
          else if (e.type === "tool_error") patch((m) => ({ ...m, trace: m.trace.map((t, i) => (i === m.trace.length - 1 ? { ...t, error: e.message } : t)) }));
          // The agent needs a figure from the user: its question becomes the message, with answers to click.
          else if (e.type === "question") patch((m) => ({ ...m, text: e.question, options: e.options }));
          else if (e.type === "error") patch((m) => ({ ...m, error: e.message }));
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") patch((m) => ({ ...m, error: (e as Error).message || "Something went wrong. Please try again." }));
    } finally {
      setBusy(false);
    }
  }, [accessCode, busy, messages, onUnauthorized]);

  const stop = useCallback(() => abort.current?.abort(), []);
  const reset = useCallback(() => { abort.current?.abort(); setMessages([]); }, []);
  return { messages, busy, send, stop, reset };
}
