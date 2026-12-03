"use client";
// Pieces shared by every result card: formatting, the foldable shell, bars, stat tiles.
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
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
      <CollapsibleTrigger className="group flex w-full items-center justify-between text-sm font-medium text-muted-foreground hover:text-foreground">
        {label}
        <ChevronDown className="size-4 transition-transform group-data-[panel-open]:rotate-180" aria-hidden />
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
      <p className="mt-3 text-xs text-muted-foreground"><span className="font-medium">Data period:</span> {result.data_as_of}</p>
      <p className="mt-1 text-xs text-muted-foreground"><span className="font-medium">Sources:</span> {result.sources.join("; ")}</p>
    </Disclosure>
  );
}

export function Shell({ title, description, howToRead, result, open, children }: { title: string; description?: string; howToRead: string; result: ToolResult; open: boolean; children: React.ReactNode }) {
  const [initiallyOpen] = useState(open); // a card keeps the state it was shown with once newer answers arrive
  return (
    <Collapsible defaultOpen={initiallyOpen}>
      <Card className="gap-0 py-0">
        <CollapsibleTrigger className="group flex w-full items-center justify-between gap-4 rounded-xl px-5 py-3 text-left hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <span>
            <span className="block text-sm font-semibold">{title}</span>
            {description && <span className="block text-xs text-muted-foreground">{description}</span>}
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[panel-open]:rotate-180" aria-hidden />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <CardContent className="space-y-4 border-t px-5 py-4">
            <p className="text-sm text-muted-foreground"><span className="font-medium text-foreground">How to read this. </span>{howToRead}</p>
            {children}
            <Assumptions result={result} />
          </CardContent>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}

/** Shows the first rows of a long list, with a button for the rest. */
export function useCap<T>(rows: T[], limit = 6): [T[], React.ReactNode] {
  const [all, setAll] = useState(false);
  if (rows.length <= limit) return [rows, null];
  return [all ? rows : rows.slice(0, limit), (
    <button key="more" type="button" onClick={() => setAll((v) => !v)} className="text-xs font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground">
      {all ? "Show fewer" : `Show all ${rows.length}`}
    </button>
  )];
}

/** A 0-100 bar. `alert` colours it when a high value is bad news. */
export function Bar({ value, alert = false, label }: { value: number; alert?: boolean; label: string }) {
  return (
    <div className="h-2 w-full rounded-full bg-muted" role="img" aria-label={label}>
      <div className={`h-2 rounded-full ${alert ? "bg-amber-500" : "bg-foreground/70"}`} style={{ width: `${Math.max(2, Math.min(100, value))}%` }} />
    </div>
  );
}

export function ConstraintList({ items }: { items: Constraint[] }) {
  if (!items.length) return <span className="text-muted-foreground">None recorded</span>;
  return (
    <ul className="space-y-1">
      {items.map((c) => (
        <li key={c.type + c.note}>
          {c.note}{" "}
          <a href={c.source} target="_blank" rel="noreferrer" className="underline underline-offset-2">source</a>
        </li>
      ))}
    </ul>
  );
}

export function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-2xl font-semibold tabular-nums">{value}</div>
      <div className="text-xs text-muted-foreground">{note}</div>
    </div>
  );
}

export const TIER: Record<Tier, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  candidate: { label: "Worth a closer look", variant: "default" }, airfield_or_slots: { label: "Limited by runways or slots", variant: "secondary" },
  no_need: { label: "No clear need today", variant: "outline" }, blocked: { label: "Blocked by a legal cap", variant: "destructive" },
};

