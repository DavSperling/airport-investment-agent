"use client";
import { useEffect, useRef, useState } from "react";
import { Streamdown } from "streamdown";
import { ArrowUp, ChevronDown, Mic, Plus, Square, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TextShimmer } from "@/components/ui/text-shimmer";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useAccess } from "./AccessGate";
import { ResultCard } from "./ResultCard";
import { useAgentChat, type ChatMessage } from "./useAgentChat";

const EXAMPLES = [
  "Which airports in New England are strong candidates for terminal expansion?",
  "Compare LA and Santa Ana airport congestion levels.",
  "What is the percentage of long haul flights out of Anchorage airport?",
  "What is the unmet flight demand in SFO airport and why?",
];

const TOOL_LABEL: Record<string, string> = {
  list_airports: "Listed airports", get_airport_metrics: "Read airport indicators",
  get_route_breakdown: "Broke down routes", score_airports: "Ran the investment screen",
  estimate_payback: "Estimated the payback", ask_user: "Asked you for a figure",
};

// Browser speech APIs: Chrome, Edge and Safari have recognition; all current browsers have synthesis.
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: (e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void; onend: () => void; start: () => void; stop: () => void;
};
const getRecognition = (): (new () => Recognition) | undefined => {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

function Trace({ message }: { message: ChatMessage }) {
  if (!message.trace.length) return null;
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        What the agent did ({message.trace.length} tool call{message.trace.length === 1 ? "" : "s"})
        <ChevronDown className="size-3 transition-transform group-data-[panel-open]:rotate-180" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ol className="mt-2 space-y-1.5 border-l pl-3 text-xs text-muted-foreground">
          {message.trace.map((t, i) => (
            <li key={i}>
              <span className="font-medium text-foreground">{TOOL_LABEL[t.name] ?? t.name}</span>{" "}
              <code className="break-all font-mono">{t.name}({JSON.stringify(t.input)})</code>
              {t.error && <span className="block text-destructive">Returned an error to the model: {t.error}</span>}
            </li>
          ))}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
}

function Assistant({ message, streaming, last, asking }: { message: ChatMessage; streaming: boolean; last: boolean; asking: boolean }) {
  const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;
  const [speaking, setSpeaking] = useState(false);
  // A list of airports is usually just the agent's first step towards a ranking: show it only when it is the answer itself.
  const visible = message.results.some((r) => r.kind !== "airport_list") ? message.results.filter((r) => r.kind !== "airport_list") : message.results;
  // Open the table that answers the question: the payback estimate when there is one, otherwise the last one.
  const paybackAt = visible.findIndex((r) => r.kind === "payback");
  const openIndex = paybackAt >= 0 ? paybackAt : visible.length - 1;
  useEffect(() => () => { if (typeof window !== "undefined") window.speechSynthesis?.cancel(); }, []);
  const toggleSpeech = () => {
    window.speechSynthesis.cancel(); // stops this answer, or any other one still being read
    if (speaking) { setSpeaking(false); return; }
    const u = new SpeechSynthesisUtterance(message.text.replace(/[*_#`|]/g, ""));
    u.onend = u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(u);
  };
  return (
    <div className="space-y-4">
      {streaming && !message.text && (
        <p className="text-sm" role="status">
          <TextShimmer duration={2}>{message.trace.length ? `${TOOL_LABEL[message.trace[message.trace.length - 1].name] ?? "Working"}…` : "Thinking…"}</TextShimmer>
        </p>
      )}
      {asking && <p className="text-sm text-muted-foreground">I need one figure from you to go on. The question is just below, above the message box.</p>}
      {message.text && !asking && (
        <div className="space-y-3 text-[15px] leading-relaxed [&_a]:underline [&_code]:font-mono [&_code]:text-sm [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_strong]:font-semibold [&_ul]:list-disc [&_ul]:pl-5">
          <Streamdown animated isAnimating={streaming}>{message.text}</Streamdown>
        </div>
      )}
      {message.error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{message.error}</p>}
            {/* Tables appear once the answer is complete, so nothing moves under the reader while the text streams. */}
      {!streaming && visible.map((r, i) => <ResultCard key={i} result={r} defaultOpen={last && i === openIndex} />)}
      {!streaming && (
        <div className="flex flex-wrap items-center gap-4">
          <Trace message={message} />
          {canSpeak && message.text && !asking && (
            <button type="button" aria-pressed={speaking} onClick={toggleSpeech} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
              {speaking ? <><Square className="size-3" aria-hidden /> Stop reading</> : <><Volume2 className="size-3" aria-hidden /> Read aloud</>}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Chat({ scope }: { scope: string }) {
  const { code, reset: forgetCode } = useAccess();
  const { messages, busy, send, stop, reset } = useAgentChat(code, forgetCode);
  const [draft, setDraft] = useState("");
  const [listening, setListening] = useState(false);
  const [canListen, setCanListen] = useState(false);
  const recognition = useRef<Recognition | null>(null);
  const lastQuestion = useRef<HTMLDivElement>(null);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- feature detection needs the browser
  useEffect(() => setCanListen(Boolean(getRecognition())), []);
  // A new question is pinned to the top of the screen; the answer then grows below it and the page never moves on its own.
  useEffect(() => { lastQuestion.current?.scrollIntoView({ block: "start", behavior: "smooth" }); }, [messages.length]);

  const submit = (text: string) => { if (text.trim() && !busy) { window.speechSynthesis?.cancel(); send(text); setDraft(""); } };
  const toggleMic = () => {
    if (listening) { recognition.current?.stop(); return; }
    const R = getRecognition();
    if (!R) return;
    const r = new R();
    r.lang = navigator.language || "en-US";
    r.continuous = false;
    r.interimResults = true;
    // The browser fires this event several times for one sentence, each time with the phrase so far ("Can", "Can I", ...).
    // So the latest result replaces what was dictated, instead of being appended to it.
    const before = draft.trim();
    r.onresult = (e) => setDraft((before ? before + " " : "") + e.results[e.results.length - 1][0].transcript.trim());
    r.onend = () => setListening(false);
    recognition.current = r; setListening(true); r.start();
  };

  // A question from the agent waits for an answer: it is shown docked above the message box, with answers to click.
  const lastMessage = messages[messages.length - 1];
  const pending = !busy && lastMessage?.role === "assistant" && lastMessage.options?.length ? lastMessage : null;

  const newChat = () => { window.speechSynthesis?.cancel(); reset(); setDraft(""); window.scrollTo({ top: 0 }); };

  return (
    <>
    <header className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur">
      <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-4 px-4 py-2.5">
        <div className="min-w-0">
          <h1 className="font-semibold tracking-tight">Airport Investment Intelligence</h1>
          <p className="truncate text-xs text-muted-foreground">{scope}</p>
        </div>
        {messages.length > 0 && <Button type="button" variant="outline" size="sm" onClick={newChat}><Plus aria-hidden /> New chat</Button>}
      </div>
    </header>
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-4">
      <div className="flex-1 space-y-8 py-8" aria-live="polite">
        {messages.length === 0 && (
          <div className="space-y-6 pt-10">
            <div className="space-y-2">
              <h2 className="text-2xl font-semibold tracking-tight">Where would new terminal capacity pay off?</h2>
              <p className="max-w-2xl text-muted-foreground">Ask about any US commercial airport. Rankings and figures are computed by code from public BTS data; the AI chooses the analysis and explains it.</p>
            </div>
            <ul className="grid gap-2 sm:grid-cols-2">
              {EXAMPLES.map((q) => (
                <li key={q}><button type="button" onClick={() => submit(q)} className="h-full w-full rounded-lg border bg-card px-4 py-3 text-left text-sm transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">{q}</button></li>
              ))}
            </ul>
          </div>
        )}
        {messages.map((m, i) => m.role === "user"
          ? <div key={i} ref={i === messages.length - 2 ? lastQuestion : undefined} className="flex scroll-mt-20 justify-end"><p className="max-w-[85%] rounded-2xl bg-primary px-4 py-2.5 text-[15px] whitespace-pre-wrap text-primary-foreground">{m.text}</p></div>
          // The newest answer reserves most of a screen, so its question can sit at the top before the text arrives.
          : <div key={i} className={i === messages.length - 1 ? "min-h-[calc(100dvh-16rem)]" : undefined}><Assistant message={m} streaming={busy && i === messages.length - 1} last={i === messages.length - 1} asking={pending === m} /></div>)}
      </div>

      <form className="sticky bottom-0 bg-background pt-2 pb-4" onSubmit={(e) => { e.preventDefault(); submit(draft); }}>
        {pending && (
          <section aria-labelledby="pending-question" className="mb-2 rounded-2xl border bg-card p-4 shadow-sm">
            <h2 id="pending-question" className="text-[15px] font-medium">{pending.text}</h2>
            <div className="mt-3 grid gap-2 sm:grid-cols-2" role="group" aria-label="Suggested answers">
              {pending.options!.map((o) => (
                <Button key={o} type="button" variant={/typical/i.test(o) ? "secondary" : "outline"} className="h-auto justify-start py-2 text-left whitespace-normal" onClick={() => submit(o)}>{o}</Button>
              ))}
            </div>
          </section>
        )}
        <div className="flex items-end gap-2 rounded-2xl border bg-card p-2 shadow-sm focus-within:ring-2 focus-within:ring-ring">
          <label htmlFor="question" className="sr-only">Your question</label>
          <textarea id="question" rows={1} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={4000}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(draft); } }}
            placeholder={pending ? "Or type your own figure" : "Ask about US airports"}
            className="max-h-40 min-h-10 flex-1 resize-none [field-sizing:content] bg-transparent px-2 py-2 text-[15px] outline-none placeholder:text-muted-foreground" />
          {canListen && (
            <Button type="button" size="icon" variant={listening ? "default" : "ghost"} onClick={toggleMic} aria-pressed={listening} aria-label={listening ? "Stop dictation" : "Dictate your question"}>
              <Mic aria-hidden />
            </Button>
          )}
          {busy
            ? <Button type="button" size="icon" variant="secondary" onClick={stop} aria-label="Stop the answer"><Square aria-hidden /></Button>
            : <Button type="submit" size="icon" disabled={!draft.trim()} aria-label="Send"><ArrowUp aria-hidden /></Button>}
        </div>
        <p className="mt-2 text-center text-xs text-muted-foreground">A screening tool, not investment advice. Open &ldquo;Assumptions, limits and sources&rdquo; under each table.</p>
      </form>
    </div>
    </>
  );
}
