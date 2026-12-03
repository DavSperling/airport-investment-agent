"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatMessage } from "./useAgentChat";

/** What the voice model hears back from the analyst: the short written answer, never the tables. */
export function forVoice(m: ChatMessage | undefined): string {
  if (!m) return "Error: the analyst is busy with another question. Ask the user to wait a moment.";
  if (m.error) return `Error: ${m.error}`;
  if (m.questions?.length) return "The analyst needs these figures from the user:\n" + m.questions.map((q, i) => `${i + 1}. ${q.question} Suggested answers: ${q.options.join(", ")}.`).join("\n");
  return m.text || "The analyst put tables on the user's screen but wrote no answer.";
}

const KEY = "openai-key";

/**
 * A live voice conversation over WebRTC with OpenAI's realtime model. The model listens and speaks on its own
 * (it stops when the user talks over it); each airport question comes here as a tool call and goes to `ask`.
 */
export function useVoice(accessCode: string, ask: (question: string) => Promise<string>, onUnauthorized: () => void) {
  const [state, setState] = useState<"off" | "connecting" | "on">("off");
  const [error, setError] = useState("");
  const [needsKey, setNeedsKey] = useState(false); // the server has no OpenAI key: the interface asks the visitor for one
  const session = useRef<{ pc: RTCPeerConnection; mic: MediaStream; audio: HTMLAudioElement } | null>(null);
  // The data channel lives for the whole call, so it must reach the `ask` of the latest render.
  const askRef = useRef(ask);
  useEffect(() => { askRef.current = ask; });

  const stop = useCallback(() => {
    const s = session.current;
    session.current = null;
    s?.mic.getTracks().forEach((t) => t.stop());
    s?.pc.close();
    if (s) s.audio.srcObject = null;
    setState("off");
  }, []);
  useEffect(() => stop, [stop]);

  const start = useCallback(async () => {
    setError("");
    setState("connecting");
    try {
      const mint = () => fetch("/api/voice", { method: "POST", headers: { "x-access-code": accessCode, "x-openai-key": sessionStorage.getItem(KEY) ?? "" } });
      const res = await mint();
      if (res.status === 503) { setState("off"); setNeedsKey(true); return; }
      if (res.status === 400) sessionStorage.removeItem(KEY); // refused key: ask again next time
      if (res.status === 401) { setState("off"); onUnauthorized(); return; }
      const body = (await res.json().catch(() => null)) as { secret?: string; error?: string } | null;
      if (!res.ok || !body?.secret) throw new Error(body?.error ?? "The voice service is unavailable right now.");

      const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      const pc = new RTCPeerConnection();
      const audio = new Audio();
      audio.autoplay = true;
      session.current = { pc, mic, audio };
      pc.ontrack = (e) => { audio.srcObject = e.streams[0]; };
      pc.onconnectionstatechange = () => {
        if (session.current?.pc === pc && (pc.connectionState === "failed" || pc.connectionState === "disconnected")) { stop(); setError("The voice connection dropped."); }
      };
      pc.addTrack(mic.getTracks()[0], mic);

      const events = pc.createDataChannel("oai-events");
      const answered = new Set<string>(); // a finished tool call can be announced by more than one event
      events.onmessage = async (e) => {
        const ev = JSON.parse(e.data) as { type?: string; error?: unknown; item?: { type?: string; call_id?: string; arguments?: string } };
        if (ev.type === "error") { console.error("Realtime error", ev.error); return; }
        const call = ev.item;
        if (!ev.type?.endsWith("item.done") || call?.type !== "function_call" || !call.call_id || answered.has(call.call_id)) return;
        answered.add(call.call_id);
        let output: string;
        try { output = await askRef.current(String((JSON.parse(call.arguments ?? "{}") as { question?: unknown }).question ?? "")); }
        catch { output = "Error: the analyst could not be reached."; }
        if (events.readyState !== "open") return;
        events.send(JSON.stringify({ type: "conversation.item.create", item: { type: "function_call_output", call_id: call.call_id, output } }));
        // shortcut: if the model is mid-sentence because the user spoke during the wait, this request is refused and the
        // result is only said on the next turn. Queue it behind response.done if that shows up in testing.
        events.send(JSON.stringify({ type: "response.create" }));
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const answer = await fetch("https://api.openai.com/v1/realtime/calls", {
        method: "POST", body: offer.sdp, headers: { Authorization: `Bearer ${body.secret}`, "Content-Type": "application/sdp" },
      });
      if (!answer.ok) throw new Error("The voice service refused the connection.");
      if (session.current?.pc !== pc) return; // stopped while connecting
      await pc.setRemoteDescription({ type: "answer", sdp: await answer.text() });
      setState("on");
    } catch (e) {
      stop();
      setError((e as Error).name === "NotAllowedError" ? "Microphone access was refused. Allow it in the browser to talk." : (e as Error).message || "Voice could not start.");
    }
  }, [accessCode, onUnauthorized, stop]);

  /** Keeps the pasted key for this browser tab, then starts the call. An empty key just closes the question. */
  const submitKey = (key: string) => { setNeedsKey(false); if (key.trim()) { sessionStorage.setItem(KEY, key.trim()); start(); } };
  return { state, error, needsKey, submitKey, start, stop };
}
