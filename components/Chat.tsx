"use client";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Streamdown } from "streamdown";
import { AudioLines, Check, ChevronDown, CircleDashed, CornerDownLeft, Mic, PhoneOff, Plus, Square, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TextShimmer } from "@/components/ui/text-shimmer";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { useAccess } from "./AccessGate";
import { Subject } from "./card-parts";
import { QuestionDock } from "./QuestionDock";
import { ResultCard } from "./ResultCard";
import { useAgentChat, type ChatMessage } from "./useAgentChat";
import { forVoice, useVoice } from "./useVoice";

/** What the user asked to get answer `i`: their question plus any replies to the agent's clarifying questions. */
function subjectOf(messages: ChatMessage[], i: number): string {
  const parts: string[] = [];
  for (let j = i - 1; j >= 0; j--) {
    if (messages[j].role === "user") parts.unshift(messages[j].text);
    else if (!messages[j].questions) break;
  }
  return parts.join(" · ");
}

// The four questions of the brief, offered as one-click starting points.
const EXAMPLES = [
  "Which airports in New England are strong candidates for terminal expansion?",
  "Compare LA and Santa Ana airport congestion levels.",
  "What is the percentage of long haul flights out of Anchorage airport?",
  "What is the unmet flight demand in SFO airport and why?",
];

/** The mark: a runway between two taxiways, converging toward the horizon. Drawn here, in the ink colour. */
function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 15" className={className} fill="currentColor" aria-hidden>
      <path d="M10.6 0h2.8l.6 15h-4zM7.2 5h2.7L7.6 15H0zM14.1 5h2.7L24 15h-7.6z" />
    </svg>
  );
}

// What each tool is doing while it runs, and what it did once finished.
const TOOL: Record<string, { doing: string; done: string }> = {
  list_airports: { doing: "Listing airports", done: "Listed airports" },
  get_airport_metrics: { doing: "Reading airport indicators", done: "Read airport indicators" },
  get_route_breakdown: { doing: "Breaking down routes", done: "Broke down routes" },
  score_airports: { doing: "Running the investment screen", done: "Ran the investment screen" },
  estimate_payback: { doing: "Estimating the payback", done: "Estimated the payback" },
  ask_user: { doing: "Preparing questions for you", done: "Asked you for figures" },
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

/** The agent's steps while it works: finished ones are ticked, the running one shimmers. */
function Working({ message }: { message: ChatMessage }) {
  return (
    <ol className="space-y-2 text-sm" role="status" aria-label="The assistant is working">
      {message.trace.map((t, i) => (
        <li key={i} className="flex animate-rise-in items-center gap-2.5">
          {t.done
            ? <span className="grid size-5 place-items-center rounded-full bg-good-surface text-good"><Check className="size-3" strokeWidth={3} aria-hidden /></span>
            : <CircleDashed className="size-5 animate-spin text-primary [animation-duration:2.4s] motion-reduce:animate-none" aria-hidden />}
          {t.done ? <span className="text-muted-foreground">{TOOL[t.name]?.done ?? t.name}</span> : <TextShimmer duration={2}>{`${TOOL[t.name]?.doing ?? "Working"}…`}</TextShimmer>}
        </li>
      ))}
      {message.trace.every((t) => t.done) && (
        <li className="flex items-center gap-2.5">
          <CircleDashed className="size-5 animate-spin text-primary [animation-duration:2.4s] motion-reduce:animate-none" aria-hidden />
          <TextShimmer duration={2}>{message.trace.length ? "Writing the answer…" : "Thinking…"}</TextShimmer>
        </li>
      )}
    </ol>
  );
}

function Trace({ message }: { message: ChatMessage }) {
  if (!message.trace.length) return null;
  return (
    <Collapsible className="w-full">
      <CollapsibleTrigger className="group flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
        What the agent did ({message.trace.length} tool call{message.trace.length === 1 ? "" : "s"})
        <ChevronDown className="size-3 transition-transform duration-200 group-data-[panel-open]:rotate-180" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ol className="mt-2 space-y-1.5 border-l pl-3 text-xs text-muted-foreground">
          {message.trace.map((t, i) => (
            <li key={i}>
              <span className="font-medium text-foreground">{TOOL[t.name]?.done ?? t.name}</span>{" "}
              <code className="break-all font-mono">{t.name}({JSON.stringify(t.input)})</code>
              {t.error && <span className="block text-critical">Returned an error to the model: {t.error}</span>}
            </li>
          ))}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
}

// One answer is read at a time, by an OpenAI voice when the server has a key and by the browser's voice otherwise.
let reading = 0; // changes whenever reading starts or stops, so a voice still loading knows it was cancelled
let stopAudio: (() => void) | null = null;
function stopReading() {
  reading++;
  if (typeof window !== "undefined") window.speechSynthesis?.cancel();
  stopAudio?.();
  stopAudio = null;
}

function Assistant({ message, streaming, last, asking }: { message: ChatMessage; streaming: boolean; last: boolean; asking: boolean }) {
  const { code } = useAccess();
  const [speaking, setSpeaking] = useState(false);
  // A list of airports is usually just the agent's first step towards a ranking: show it only when it is the answer itself.
  const visible = message.results.some((r) => r.kind !== "airport_list") ? message.results.filter((r) => r.kind !== "airport_list") : message.results;
  // Open the table that answers the question: the payback estimate when there is one, otherwise the last one.
  const paybackAt = visible.findIndex((r) => r.kind === "payback");
  const openIndex = paybackAt >= 0 ? paybackAt : visible.length - 1;
  useEffect(() => stopReading, []);
  const toggleSpeech = async () => {
    stopReading(); // stops this answer, or any other one still being read
    if (speaking) { setSpeaking(false); return; }
    const mine = reading;
    const text = message.text.replace(/[*_#`|]/g, "");
    setSpeaking(true);
    const download = new AbortController();
    try {
      const res = await fetch("/api/speak", {
        method: "POST", signal: download.signal, body: JSON.stringify({ text: text.slice(0, 4000) }),
        headers: { "Content-Type": "application/json", "x-access-code": code, "x-openai-key": sessionStorage.getItem("openai-key") ?? "" },
      });
      if (!res.ok || !res.body) throw new Error("no server voice");
      const audio = new Audio();
      if (typeof MediaSource !== "undefined" && MediaSource.isTypeSupported("audio/mpeg")) {
        // Play while the clip is still arriving: the voice starts after the first second of audio, not after the whole answer.
        const source = new MediaSource();
        audio.src = URL.createObjectURL(source);
        source.addEventListener("sourceopen", async () => {
          try {
            const buffer = source.addSourceBuffer("audio/mpeg");
            const reader = res.body!.getReader();
            for (;;) {
              const { value, done } = await reader.read();
              if (done) break;
              buffer.appendBuffer(value);
              await new Promise((next) => buffer.addEventListener("updateend", next, { once: true }));
            }
            if (source.readyState === "open") source.endOfStream();
          } catch { /* reading was stopped, or the clip was cut short: what arrived has been played */ }
        }, { once: true });
      } else {
        audio.src = URL.createObjectURL(await res.blob());
      }
      if (mine !== reading) { download.abort(); return; }
      stopAudio = () => { audio.pause(); download.abort(); setSpeaking(false); };
      audio.onended = audio.onerror = () => setSpeaking(false);
      await audio.play();
    } catch {
      if (mine !== reading) return;
      if (!("speechSynthesis" in window)) { setSpeaking(false); return; }
      const u = new SpeechSynthesisUtterance(text);
      u.onend = u.onerror = () => setSpeaking(false);
      window.speechSynthesis.speak(u);
    }
  };
  return (
    <div className="space-y-4">
      {streaming && !message.text && <Working message={message} />}
      {asking && <p className="text-[15px] text-muted-foreground">I need a few figures that only you know. The questions are just below, one at a time.</p>}
      {message.questions && !asking && !streaming && (
        <div className="text-sm text-muted-foreground">
          <p className="font-medium text-foreground">I asked you for:</p>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5">{message.questions.map((q) => <li key={q.question}>{q.question}</li>)}</ol>
        </div>
      )}
      {message.text && !message.questions && (
        <div className="space-y-3 text-base leading-7 [&_a]:font-medium [&_a]:text-primary [&_a]:underline [&_code]:font-mono [&_code]:text-sm [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_strong]:font-semibold [&_ul]:list-disc [&_ul]:pl-5">
          <Streamdown animated isAnimating={streaming}>{message.text}</Streamdown>
        </div>
      )}
      {message.error && <p role="alert" className="rounded-xl bg-critical-surface px-3.5 py-2.5 text-sm font-medium text-critical">{message.error}</p>}
      {/* Tables appear once the answer is complete, so nothing moves under the reader while the text streams. */}
      {!streaming && visible.map((r, i) => <ResultCard key={i} result={r} defaultOpen={last && i === openIndex} />)}
      {!streaming && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {message.text && !message.questions && (
            <button type="button" aria-pressed={speaking} onClick={toggleSpeech} className="flex items-center gap-1.5 rounded-sm text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
              {speaking ? <><Square className="size-3" aria-hidden /> Stop reading</> : <><Volume2 className="size-3.5" aria-hidden /> Read aloud</>}
            </button>
          )}
          <Trace message={message} />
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
  // Messages sent in this visit animate in; a conversation restored from the browser appears at once.
  const [liveFrom, setLiveFrom] = useState<number | null>(null);
  const recognition = useRef<Recognition | null>(null);
  const lastQuestion = useRef<HTMLDivElement>(null);


  // eslint-disable-next-line react-hooks/set-state-in-effect -- feature detection needs the browser
  useEffect(() => setCanListen(Boolean(getRecognition())), []);
  // A new question is pinned to the top of the screen; the answer then grows below it and the page never moves on its own.
  useEffect(() => { lastQuestion.current?.scrollIntoView({ block: "start", behavior: "smooth" }); }, [messages.length]);

  // A question from the agent waits for an answer: its block takes the place of the message box.
  const lastMessage = messages[messages.length - 1];
  const pending = !busy && lastMessage?.role === "assistant" && lastMessage.questions?.length ? lastMessage : null;

  const submit = (text: string) => {
    if (!text.trim() || busy) return;
    stopReading();
    setLiveFrom((v) => v ?? messages.length);
    send(text);
    setDraft("");
  };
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
  // Voice conversation: the voice model passes each airport question to the same agent, so the answer and its tables land in this chat.
  const voice = useVoice(code, (question) => { setLiveFrom((v) => v ?? messages.length); return send(question).then(forVoice); }, forgetCode);
  const toggleVoice = () => { stopReading(); recognition.current?.stop(); if (voice.state === "off") voice.start(); else voice.stop(); };
  const newChat = () => { stopReading(); reset(); setDraft(""); setLiveFrom(0); window.scrollTo({ top: 0 }); };
  const live = (i: number) => liveFrom !== null && i >= liveFrom;

  const empty = messages.length === 0;
  const note = <p className="text-center text-xs text-muted-foreground">{scope} · a screening tool, not investment advice</p>;
  // The parts of the first page leave quickly when the conversation starts, which gives the message box room to travel.
  const leave = { exit: { opacity: 0, y: -10, filter: "blur(4px)" }, transition: { duration: 0.18, ease: "easeIn" } } as const;

  return (
    <>
      <header className="sticky top-0 z-10 border-b bg-background">
        <div className="flex h-14 items-center justify-between gap-4 px-5 sm:px-8">
          <h1 className="flex items-center">
            <Mark className="h-5 w-auto" />
            <span className="sr-only">Airport Investment Intelligence</span>
          </h1>
          <div className="flex items-center gap-1">
            {!empty && (
              <button type="button" onClick={newChat} className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[15px] text-secondary-foreground transition-colors hover:bg-accent hover:text-foreground">
                <Plus className="size-4" aria-hidden />New chat
              </button>
            )}
          </div>
        </div>
        {voice.state === "on" && <p role="status" className="border-t bg-muted px-5 py-1.5 text-center text-xs text-muted-foreground sm:px-8">Voice is on: just talk, and talk over the assistant to interrupt it. Answers and tables appear below. <button type="button" onClick={toggleVoice} className="ml-1 font-medium text-critical underline underline-offset-2">End voice</button></p>}
        {voice.needsKey && (
          <form className="flex flex-wrap items-center justify-center gap-2 border-t bg-muted px-5 py-2 sm:px-8"
            onSubmit={(e) => { e.preventDefault(); voice.submitKey(String(new FormData(e.currentTarget).get("key") ?? "")); }}>
            <label htmlFor="openai-key" className="text-xs text-muted-foreground">No OpenAI key on the server. Paste yours to try voice; it stays in this tab.</label>
            <Input id="openai-key" name="key" type="password" autoFocus autoComplete="off" placeholder="sk-…" className="h-8 w-56" />
            <Button type="submit" size="sm">Start</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => voice.submitKey("")}>Cancel</Button>
          </form>
        )}
        {voice.error && <p role="alert" className="border-t bg-critical-surface px-5 py-1.5 text-center text-xs font-medium text-critical sm:px-8">{voice.error}</p>}
      </header>

      <div className="relative mx-auto flex w-full max-w-3xl flex-1 flex-col px-4">
        {/* The first page: the mark, a title, the message box right under it, the ready-made questions below. */}
        <AnimatePresence mode="popLayout" initial={false}>
          {empty && (
            <motion.div key="top" {...leave} className="flex flex-1 flex-col items-center justify-end pb-9 text-center">
              <span className="mb-7 grid size-14 animate-rise-in place-items-center rounded-2xl bg-foreground text-background "><Mark className="h-6 w-auto" /></span>
              <h2 className="animate-rise-in text-[1.75rem] font-semibold tracking-[-0.02em] text-balance [animation-delay:60ms] sm:text-[2.25rem]">What do you want to know?</h2>
            </motion.div>
          )}
        </AnimatePresence>

        {!empty && (
        <div className="flex-1 space-y-8 py-8" aria-live="polite">
          {messages.map((m, i) => m.role === "user"
            ? (
              <div key={i} ref={i === messages.length - 2 ? lastQuestion : undefined} className={cn("flex scroll-mt-20 justify-end", live(i) && "animate-rise-in")}>
                <p className="max-w-[85%] rounded-2xl rounded-br-md bg-accent px-4 py-2.5 text-base whitespace-pre-wrap text-accent-foreground">{m.text}</p>
              </div>
            )
            // The newest answer reserves most of a screen, so its question can sit at the top before the text arrives.
            : <div key={i} className={i === messages.length - 1 ? "min-h-[calc(100dvh-16rem)]" : undefined}><Subject value={subjectOf(messages, i)}><Assistant message={m} streaming={busy && i === messages.length - 1} last={i === messages.length - 1} asking={pending === m} /></Subject></div>)}
        </div>
        )}

        {/* While the agent's questions are open they replace the message box: every answer, a custom one included, is given inside the block. */}
        {pending ? (
          <div className="sticky bottom-0 bg-linear-to-t from-background from-80% to-transparent pt-6 pb-4">
            <QuestionDock key={messages.length} questions={pending.questions!} onDone={submit} />
          </div>
        ) : (
        // One message box for both states: under the title on the first page, it glides to the bottom when the conversation starts.
        <motion.form layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, delay: 0.12, ease: [0.16, 1, 0.3, 1], layout: { type: "spring", duration: 0.55, bounce: 0.1 } }}
          className={cn("mx-auto w-full max-w-3xl", !empty && "sticky bottom-0 bg-linear-to-t from-background from-80% to-transparent pt-6 pb-4")}
          onSubmit={(e) => { e.preventDefault(); submit(draft); }}>
          <div className={cn("flex items-end gap-1.5 rounded-[22px] border bg-card p-2 shadow-float transition-[border-color,box-shadow] duration-200 focus-within:border-foreground/30 focus-within:ring-4 focus-within:ring-foreground/5", empty && "sm:p-2.5")}>
            <label htmlFor="question" className="sr-only">Your question</label>
            <textarea id="question" rows={1} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={4000}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(draft); } }}
              placeholder={empty ? "Ask about a US airport, a region or a comparison" : "Ask a follow-up"}
              className={cn("max-h-40 flex-1 resize-none [field-sizing:content] bg-transparent px-3 py-2 outline-none placeholder:text-muted-foreground focus-visible:outline-none", empty ? "min-h-11 text-[17px] sm:py-2.5" : "min-h-10 text-[15px]")} />
            {/* Speaking is a way to ask, so both voice controls live in the message box: Talk for a spoken conversation, the microphone to dictate one question. */}
            <Button type="button" variant="ghost" onClick={toggleVoice} disabled={voice.state === "connecting"} aria-pressed={voice.state === "on"}
              title={voice.state === "on" ? "End the voice conversation" : "Talk with the assistant out loud: it listens and answers by voice"}
              className={cn("gap-1.5 rounded-[10px] px-2.5 text-muted-foreground transition-transform active:scale-95", voice.state === "on" && "bg-critical-surface text-critical hover:bg-critical-surface hover:text-critical")}>
              {voice.state === "on" ? <><PhoneOff aria-hidden />End voice</> : <><AudioLines aria-hidden />{voice.state === "connecting" ? "Connecting…" : "Talk"}</>}
            </Button>
            {canListen && (
              <Button type="button" size="icon" variant="ghost" onClick={toggleMic} aria-pressed={listening} aria-label={listening ? "Stop dictation" : "Dictate your question"} title={listening ? "Stop dictation" : "Dictate one question: your words are typed into the box"}
                className={cn("rounded-[10px] text-muted-foreground transition-transform active:scale-95", listening && "animate-pulse-ring bg-critical-surface text-critical hover:bg-critical-surface hover:text-critical")}>
                <Mic aria-hidden />
              </Button>
            )}
            {/* The send button is an Enter key: pale while there is nothing to send, ink once there is. */}
            {busy
              ? <Button type="button" size="icon" variant="secondary" onClick={stop} aria-label="Stop the answer" className="rounded-[10px] transition-transform active:scale-95"><Square aria-hidden /></Button>
              : <Button type="submit" size="icon" disabled={!draft.trim()} aria-label="Send" className="rounded-[10px] transition-[background-color,color,transform] active:scale-95 disabled:border disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"><CornerDownLeft aria-hidden /></Button>}
          </div>
          {!empty && <div className="mt-2">{note}</div>}
        </motion.form>
        )}

        <AnimatePresence mode="popLayout" initial={false}>
          {empty && (
            <motion.div key="bottom" {...leave} className="flex flex-[1.5] flex-col">
              <ul className="mt-6 flex flex-col items-center gap-2.5">
                {EXAMPLES.map((q, i) => (
                  <li key={q} className="animate-rise-in" style={{ animationDelay: `${200 + i * 60}ms` }}>
                    <button type="button" onClick={() => submit(q)}
                      className="rounded-full border px-5 py-2.5 text-[15px] text-secondary-foreground transition-[border-color,background-color,color,transform] duration-150 hover:border-input hover:bg-muted hover:text-foreground active:scale-[0.98]">
                      {q}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="mt-auto pt-6 pb-4">{note}</div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}
