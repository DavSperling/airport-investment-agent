"use client";
// Pieces shared by every result card: formatting, the foldable shell, bars, stat tiles, status chips.
import { createContext, use, useState } from "react";
import { Ban, ChevronDown, FileDown, Printer, CircleCheck, CircleMinus, TriangleAlert, type LucideIcon } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { toCsv } from "@/lib/export";
import type { Constraint, Tier, ToolResult } from "@/lib/scoring/types";

export const int = (n: number | null | undefined) => (n == null ? "n/a" : Math.round(n).toLocaleString("en-US"));
export const pct = (n: number | null | undefined, digits = 1) => (n == null ? "n/a" : `${(n * 100).toFixed(digits)}%`);
export const signed = (n: number | null | undefined) => (n == null ? "n/a" : `${n >= 0 ? "+" : ""}${(n * 100).toFixed(0)}%`);
export const millions = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n)));
export const perDay = (n: number) => (n >= 10 ? String(Math.round(n)) : n.toFixed(1));
export const num = "text-right tabular-nums";
/** FAA names are upper case ("PORTLAND INTL JETPORT"); show them in title case. */
export const Name = ({ children }: { children: string }) => <span className="capitalize text-muted-foreground">{children.toLowerCase()}</span>;

export function Disclosure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Collapsible className="border-t pt-3">
      <CollapsibleTrigger className="group flex w-full items-center justify-between rounded-sm text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">
        {label}
        <ChevronDown className="size-4 transition-transform duration-200 group-data-[panel-open]:rotate-180" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent><div className="pt-3">{children}</div></CollapsibleContent>
    </Collapsible>
  );
}

function Assumptions({ result }: { result: ToolResult }) {
  return (
    <Disclosure label="Assumptions, limits and sources">
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
        {result.assumptions.map((a) => <li key={a}>{a}</li>)}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground"><span className="font-medium text-foreground">Data period:</span> {result.data_as_of}</p>
      <p className="mt-1 text-xs text-muted-foreground"><span className="font-medium text-foreground">Sources:</span> {result.sources.join("; ")}</p>
    </Disclosure>
  );
}

/** The user's question behind a result, shown at the top of its PDF. */
export const Subject = createContext("");

/** Printed only: says what the PDF is, what was asked, about which airports and from which data. */
function PrintHeader({ result }: { result: ToolResult }) {
  const subject = use(Subject);
  const d = result.data as { code?: string; rows?: unknown[] } | unknown[];
  const codes = ((Array.isArray(d) ? d : d.rows ?? [d]) as { code?: string; name?: string }[]).filter((r) => r.code).map((r) => (r.name ? `${r.code} (${r.name.toLowerCase()})` : r.code));
  return (
    <header className="mb-4 hidden space-y-2 border-b px-4 pb-4 print:block sm:px-5">
      <p className="flex justify-between text-xs text-muted-foreground"><span className="font-semibold text-foreground">Airport Investment Intelligence</span><span>Exported {new Date().toLocaleDateString("en-US", { dateStyle: "long" })}</span></p>
      {subject && <h1 className="text-xl font-semibold tracking-tight">{subject}</h1>}
      {codes.length > 0 && <p className="text-sm capitalize"><span className="font-medium">Airport{codes.length === 1 ? "" : "s"}:</span> {codes.join(", ")}</p>}
      <p className="text-xs text-muted-foreground">Data period: {result.data_as_of}. Sources: {result.sources.join("; ")}</p>
    </header>
  );
}

const exportButton = "flex items-center gap-1.5 rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline";

export function Shell({ icon: Icon, title, description, howToRead, result, open, children }: {
  icon: LucideIcon; title: string; description?: string; howToRead: string; result: ToolResult; open: boolean; children: React.ReactNode;
}) {
  const [initiallyOpen] = useState(open); // a card keeps the state it was shown with once newer answers arrive
  return (
    <Collapsible data-card defaultOpen={initiallyOpen} className="animate-rise-in rounded-2xl border bg-card shadow-card">
      <PrintHeader result={result} />
      <CollapsibleTrigger className="group flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left transition-colors hover:bg-muted/60 sm:px-5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-primary"><Icon className="size-[18px]" aria-hidden /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold">{title}</span>
          {description && <span className="block truncate text-xs text-muted-foreground">{description}</span>}
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[panel-open]:rotate-180" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="space-y-4 border-t px-4 py-4 sm:px-5">
          <p className="rounded-lg bg-muted px-3 py-2 text-sm text-secondary-foreground"><span className="font-semibold">How to read this. </span>{howToRead}</p>
          {children}
          <Assumptions result={result} />
          <div className="flex gap-4 print:hidden">
            <button type="button" className={exportButton} onClick={() => {
              const a = document.createElement("a");
              a.href = URL.createObjectURL(new Blob([toCsv(result)], { type: "text/csv" }));
              a.download = `${title.replace(/[^\w]+/g, "-").toLowerCase()}.csv`;
              a.click(); URL.revokeObjectURL(a.href);
            }}><FileDown className="size-4" aria-hidden />Excel (CSV)</button>
            {/* The browser's print dialog saves as PDF; globals.css prints only the marked card. */}
            <button type="button" className={exportButton} onClick={(e) => {
              const card = e.currentTarget.closest("[data-card]");
              card?.setAttribute("data-print", "");
              window.addEventListener("afterprint", () => card?.removeAttribute("data-print"), { once: true });
              window.print();
            }}><Printer className="size-4" aria-hidden />PDF</button>
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Shows the first rows of a long list, with a button for the rest. */
export function useCap<T>(rows: T[], limit = 6): [T[], React.ReactNode] {
  const [all, setAll] = useState(false);
  if (rows.length <= limit) return [rows, null];
  return [all ? rows : rows.slice(0, limit), (
    <button key="more" type="button" onClick={() => setAll((v) => !v)} className="rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline">
      {all ? "Show fewer" : `Show all ${rows.length}`}
    </button>
  )];
}

/** A 0-100 bar that fills in when it appears and slides when its value changes. `alert` colours it when a high value is bad news. */
export function Bar({ value, alert = false, label }: { value: number; alert?: boolean; label: string }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label={label}>
      <div
        className={cn("h-full origin-left animate-grow-x rounded-full transition-[width] duration-500 ease-(--ease-arrive)", alert ? "bg-warn-fill" : "bg-primary")}
        style={{ width: `${Math.max(2, Math.min(100, value))}%` }}
      />
    </div>
  );
}

type Tone = "good" | "warn" | "critical" | "neutral";
const TONE: Record<Tone, string> = {
  good: "bg-good-surface text-good", warn: "bg-warn-surface text-warn",
  critical: "bg-critical-surface text-critical", neutral: "bg-muted text-secondary-foreground",
};
/** A status label: always an icon and words, with the colour as a third cue. */
export function StatusChip({ tone, icon: Icon, children }: { tone: Tone; icon: LucideIcon; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold", TONE[tone])}>
      <Icon className="size-3.5" aria-hidden />{children}
    </span>
  );
}

const TIER: Record<Tier, { label: string; tone: Tone; icon: LucideIcon }> = {
  candidate: { label: "Worth a closer look", tone: "good", icon: CircleCheck },
  airfield_or_slots: { label: "Limited by runways or slots", tone: "warn", icon: TriangleAlert },
  no_need: { label: "No clear need today", tone: "neutral", icon: CircleMinus },
  blocked: { label: "Blocked by a legal cap", tone: "critical", icon: Ban },
};
export const TierChip = ({ tier }: { tier: Tier }) => <StatusChip tone={TIER[tier].tone} icon={TIER[tier].icon}>{TIER[tier].label}</StatusChip>;

export function ConstraintList({ items }: { items: Constraint[] }) {
  if (!items.length) return <span className="text-muted-foreground">None recorded</span>;
  return (
    <ul className="space-y-1">
      {items.map((c) => (
        <li key={c.type + c.note}>
          {c.note}{" "}
          <a href={c.source} target="_blank" rel="noreferrer" className="font-medium text-primary underline">source</a>
        </li>
      ))}
    </ul>
  );
}

export function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-xl border bg-background px-4 py-3">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{note}</div>
    </div>
  );
}
