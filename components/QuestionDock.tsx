"use client";
import { useState } from "react";
import { useReducedMotion } from "motion/react";
import { ArrowLeft, Check, CornerDownLeft } from "lucide-react";
import { TransitionPanel } from "@/components/ui/transition-panel";
import { cn } from "@/lib/utils";
import type { Question } from "./useAgentChat";

const option = "flex items-center justify-between gap-3 rounded-xl border bg-background px-3.5 py-2.5 text-left text-sm font-medium transition-[border-color,background-color,transform] duration-150 hover:border-primary/50 hover:bg-accent active:scale-[0.98]";

/** The last choice of every question: "Other" turns into a field, so a custom figure is typed right here. */
function Other({ onAnswer }: { onAnswer: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={cn(option, "text-muted-foreground")}>Other…</button>;
  return (
    <div className="flex items-center gap-1.5 rounded-xl border border-primary/60 bg-background py-1 pr-1 pl-3.5 ring-4 ring-ring/25">
      <label className="sr-only" htmlFor="other-answer">Your own figure</label>
      <input id="other-answer" autoFocus value={value} onChange={(e) => setValue(e.target.value)} maxLength={80} placeholder="Type your figure"
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); if (value.trim()) onAnswer(value); }
          if (e.key === "Escape") { setOpen(false); setValue(""); }
        }}
        className="min-w-0 flex-1 bg-transparent py-1.5 text-sm font-medium outline-none placeholder:font-normal placeholder:text-muted-foreground focus-visible:outline-none" />
      <button type="button" disabled={!value.trim()} onClick={() => onAnswer(value)} aria-label="Confirm this figure"
        className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground transition-[opacity,transform] duration-150 active:scale-95 disabled:opacity-40">
        <CornerDownLeft className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/**
 * The agent's questions, shown one at a time in place of the message box. Answers are collected here and sent back
 * together, so moving from one question to the next is instant and never waits on the model.
 */
export function QuestionDock({ questions, onDone }: { questions: Question[]; onDone: (summary: string) => void }) {
  const [answers, setAnswers] = useState<string[]>([]);
  const reduce = useReducedMotion();
  const step = Math.min(answers.length, questions.length - 1);
  const total = questions.length;

  const answer = (text: string) => {
    const next = [...answers, text.trim()];
    if (next.length >= total) onDone(next.join(" · "));
    else setAnswers(next);
  };
  const useTypical = () => onDone([...answers, answers.length ? "use typical values for the rest" : "Use typical values"].join(" · "));

  return (
    <section aria-label="Questions from the assistant" className="animate-rise-in rounded-2xl border bg-card p-4 shadow-float sm:p-5">
      {/* A segmented progress bar: one segment per question, filled up to the current one. */}
      {total > 1 && (
        <div className="mb-3 flex items-center gap-3" role="progressbar" aria-label="Question" aria-valuemin={1} aria-valuemax={total} aria-valuenow={step + 1} aria-valuetext={`Question ${step + 1} of ${total}`}>
          <div className="flex flex-1 gap-1.5">
            {questions.map((q, i) => (
              <span key={q.question} className={cn("h-1 flex-1 rounded-full transition-colors duration-300", i <= step ? "bg-primary" : "bg-border")} />
            ))}
          </div>
          <span className="text-xs font-medium tabular-nums text-muted-foreground">{step + 1} of {total}</span>
        </div>
      )}

      {/* Each question slides in from the right as the previous one leaves: the direction says "next". */}
      <TransitionPanel
        activeIndex={step} className="overflow-hidden p-1 -m-1"
        transition={{ duration: reduce ? 0 : 0.28, ease: [0.16, 1, 0.3, 1] }}
        variants={{ enter: { opacity: 0, x: reduce ? 0 : 28 }, center: { opacity: 1, x: 0 }, exit: { opacity: 0, x: reduce ? 0 : -28 } }}
      >
        {questions.map((q) => (
          <div key={q.question}>
            <h2 className="text-[17px] font-semibold tracking-tight text-balance">{q.question}</h2>
            <div className="mt-3 grid gap-2 sm:grid-cols-2" role="group" aria-label="Answers">
              {q.options.map((o) => (
                <button key={o} type="button" onClick={() => answer(o)} className={cn(option, "group")}>
                  {o}
                  <Check className="size-4 shrink-0 text-primary opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
                </button>
              ))}
              <Other onAnswer={answer} />
            </div>
          </div>
        ))}
      </TransitionPanel>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t pt-3">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {answers.length > 0 && (
            <button type="button" onClick={() => setAnswers(answers.slice(0, -1))} className="mr-1 inline-flex items-center gap-1 rounded-sm text-sm font-medium text-foreground hover:text-primary">
              <ArrowLeft className="size-3.5" aria-hidden />Back
            </button>
          )}
          {answers.map((a, i) => <span key={`${i}-${a}`} className="rounded-full bg-muted px-2 py-0.5 text-secondary-foreground">{a}</span>)}
        </div>
        <button type="button" onClick={useTypical} className="rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline">
          {answers.length ? "Use typical values for the rest" : "Use typical values"}
        </button>
      </div>
    </section>
  );
}
