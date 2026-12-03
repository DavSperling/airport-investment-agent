"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Slider } from "@/components/ui/slider";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { AirportMetrics, Constraint, Tier, ToolResult, Weights } from "@/lib/scoring/types";
import { useAccess } from "./AccessGate";

const int = (n: number | null | undefined) => (n == null ? "n/a" : Math.round(n).toLocaleString("en-US"));
const pct = (n: number | null | undefined, digits = 1) => (n == null ? "n/a" : `${(n * 100).toFixed(digits)}%`);
const signed = (n: number | null | undefined) => (n == null ? "n/a" : `${n >= 0 ? "+" : ""}${(n * 100).toFixed(0)}%`);
const millions = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n)));
const num = "text-right tabular-nums";

function Assumptions({ result }: { result: ToolResult }) {
  return (
    <Collapsible className="border-t pt-3">
      <CollapsibleTrigger className="group flex w-full items-center justify-between text-sm font-medium text-muted-foreground hover:text-foreground">
        Assumptions, limits and sources
        <ChevronDown className="size-4 transition-transform group-data-[panel-open]:rotate-180" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
          {result.assumptions.map((a) => <li key={a}>{a}</li>)}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground"><span className="font-medium">Data period:</span> {result.data_as_of}</p>
        <p className="mt-1 text-xs text-muted-foreground"><span className="font-medium">Sources:</span> {result.sources.join("; ")}</p>
      </CollapsibleContent>
    </Collapsible>
  );
}

function Shell({ title, description, result, open, children }: { title: string; description?: string; result: ToolResult; open: boolean; children: React.ReactNode }) {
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
            <div className="overflow-x-auto">{children}</div>
            <Assumptions result={result} />
          </CardContent>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}

/** Shows the first rows of a long table, with a button for the rest. */
function useCap<T>(rows: T[], limit = 6): [T[], React.ReactNode] {
  const [all, setAll] = useState(false);
  if (rows.length <= limit) return [rows, null];
  return [all ? rows : rows.slice(0, limit), (
    <button key="more" type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-xs font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground">
      {all ? "Show fewer" : `Show all ${rows.length}`}
    </button>
  )];
}

function ConstraintList({ items }: { items: Constraint[] }) {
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

// ---------- airport_list ----------
type ListRow = { code: string; name: string; state: string; hub: string; passengers12m: number; growthVs2019: number | null; loadFactor: number };
function AirportList({ result, open }: { result: ToolResult; open: boolean }) {
  const rows = result.data as ListRow[];
  const [shown, more] = useCap(rows);
  return (
    <Shell open={open} title={`${rows.length} airport${rows.length === 1 ? "" : "s"}`} description="Departing passengers over the last 12 months" result={result}>
      <Table>
        <TableHeader><TableRow>
          <TableHead>Airport</TableHead><TableHead>State</TableHead><TableHead>Hub size</TableHead>
          <TableHead className={num}>Passengers</TableHead><TableHead className={num}>Since 2019</TableHead><TableHead className={num}>Load factor</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {shown.map((r) => (
            <TableRow key={r.code}>
              <TableCell><span className="font-medium">{r.code}</span> <span className="text-muted-foreground">{r.name}</span></TableCell>
              <TableCell>{r.state}</TableCell><TableCell className="capitalize">{r.hub}</TableCell>
              <TableCell className={num}>{int(r.passengers12m)}</TableCell><TableCell className={num}>{signed(r.growthVs2019)}</TableCell><TableCell className={num}>{pct(r.loadFactor)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {more}
    </Shell>
  );
}

// ---------- metrics ----------
type MetricsRow = AirportMetrics & {
  congestion: "low" | "moderate" | "high" | "unknown";
  percentiles: Record<"taxiOutMin" | "depDelayedShare" | "nasDelayMinPerFlight" | "loadFactor" | "paxPerAcre", number | null>;
  enplanementsPerGate: number | null; departuresPerGateDay: number | null; passengersPerAcre: number | null; landAlert: boolean;
};
const CONGESTION: Record<MetricsRow["congestion"], { label: string; variant: "destructive" | "secondary" | "outline" }> = {
  high: { label: "High", variant: "destructive" }, moderate: { label: "Moderate", variant: "secondary" },
  low: { label: "Low", variant: "outline" }, unknown: { label: "Not measurable", variant: "outline" },
};
const withPct = (value: string, p: number | null) => (p == null ? value : <>{value} <span className="text-xs text-muted-foreground">(p{p})</span></>);

function Metrics({ result, open }: { result: ToolResult; open: boolean }) {
  const rows = result.data as MetricsRow[];
  const line = (label: string, cell: (r: MetricsRow) => React.ReactNode) => (
    <TableRow key={label}>
      <TableHead scope="row" className="font-normal text-muted-foreground">{label}</TableHead>
      {rows.map((r) => <TableCell key={r.code} className={num}>{cell(r)}</TableCell>)}
    </TableRow>
  );
  return (
    <Shell open={open} title={rows.map((r) => r.code).join(" vs ")} description="p = percentile among US airports of the same hub size" result={result}>
      <Table>
        <TableHeader><TableRow>
          <TableHead />
          {rows.map((r) => <TableHead key={r.code} className="text-right"><span className="font-semibold text-foreground">{r.code}</span><br /><span className="text-xs font-normal capitalize">{r.hub} hub, {r.state}</span></TableHead>)}
        </TableRow></TableHeader>
        <TableBody>
          {line("Congestion level", (r) => <Badge variant={CONGESTION[r.congestion].variant}>{CONGESTION[r.congestion].label}</Badge>)}
          {line("Average taxi-out", (r) => withPct(r.taxiOutMin == null ? "n/a" : `${r.taxiOutMin.toFixed(1)} min`, r.percentiles.taxiOutMin))}
          {line("Departures 15+ min late", (r) => withPct(pct(r.depDelayedShare), r.percentiles.depDelayedShare))}
          {line("Air-traffic delay per flight", (r) => withPct(r.nasDelayMinPerFlight == null ? "n/a" : `${r.nasDelayMinPerFlight.toFixed(1)} min`, r.percentiles.nasDelayMinPerFlight))}
          {line("Departing passengers, 12 months", (r) => int(r.passengers12m))}
          {line("Change since 2019", (r) => signed(r.growthVs2019))}
          {line("Change over 12 months", (r) => signed(r.growth12m))}
          {line("Load factor", (r) => withPct(pct(r.loadFactor), r.percentiles.loadFactor))}
          {line("Gates", (r) => (r.gates == null ? "not recorded" : int(r.gates)))}
          {line("Enplanements per gate", (r) => int(r.enplanementsPerGate))}
          {line("Departures per gate per day", (r) => (r.departuresPerGateDay == null ? "n/a" : r.departuresPerGateDay.toFixed(1)))}
          {line("Passengers per acre", (r) => <>{withPct(int(r.passengersPerAcre), r.percentiles.paxPerAcre)}{r.landAlert && <Badge variant="secondary" className="ml-2">Tight site</Badge>}</>)}
          {line("Largest carrier's share of departures", (r) => pct(r.topCarrierShare, 0))}
          <TableRow>
            <TableHead scope="row" className="align-top font-normal text-muted-foreground">Hard constraints</TableHead>
            {rows.map((r) => <TableCell key={r.code} className="max-w-64 whitespace-normal text-left text-sm"><ConstraintList items={r.constraints} /></TableCell>)}
          </TableRow>
        </TableBody>
      </Table>
    </Shell>
  );
}

// ---------- route_breakdown ----------
type Group = { group: string; departures: number; seats: number; passengers: number; share: number; loadFactor: number | null };
type Shares = { all_flights: number | null; passenger_only: number | null };
type Breakdown = { code: string; name: string; group_by: string; include_cargo: boolean; total_departures: number; groups: Group[]; groups_total: number;
  long_haul_share: { over_4000_km: Shares; over_3000_miles: Shares }; international_share: Shares };

function RouteBreakdown({ result, open }: { result: ToolResult; open: boolean }) {
  const d = result.data as Breakdown;
  const [shown, more] = useCap(d.groups);
  const share = (label: string, s: Shares) => (
    <TableRow key={label}><TableHead scope="row" className="font-normal text-muted-foreground">{label}</TableHead>
      <TableCell className={num}>{pct(s.all_flights)}</TableCell><TableCell className={num}>{pct(s.passenger_only)}</TableCell></TableRow>
  );
  return (
    <Shell open={open} title={`${d.code} departures by ${d.group_by.replace("_", " ")}`} description={`${int(d.total_departures)} departures over 12 months, ${d.include_cargo ? "cargo flights included" : "passenger services only"}`} result={result}>
      <Table>
        <TableHeader><TableRow><TableHead /><TableHead className={num}>All flights</TableHead><TableHead className={num}>Passenger only</TableHead></TableRow></TableHeader>
        <TableBody>
          {share("Long-haul, over 4,000 km", d.long_haul_share.over_4000_km)}
          {share("Long-haul, over 3,000 miles", d.long_haul_share.over_3000_miles)}
          {share("International", d.international_share)}
        </TableBody>
      </Table>
      <Table className="mt-4">
        <TableHeader><TableRow>
          <TableHead className="capitalize">{d.group_by.replace("_", " ")}</TableHead><TableHead className={num}>Departures</TableHead>
          <TableHead className="w-40">Share</TableHead><TableHead className={num}>Load factor</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {shown.map((g) => (
            <TableRow key={g.group}>
              <TableCell className="font-medium">{g.group}</TableCell><TableCell className={num}>{int(g.departures)}</TableCell>
              <TableCell>
                <div className="flex items-center gap-2">
                  <div className="h-1.5 flex-1 rounded-full bg-muted" aria-hidden><div className="h-1.5 rounded-full bg-primary" style={{ width: `${Math.min(100, g.share * 100)}%` }} /></div>
                  <span className="w-12 text-right tabular-nums">{pct(g.share)}</span>
                </div>
              </TableCell>
              <TableCell className={num}>{g.seats ? pct(g.loadFactor) : "n/a"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {more}
    </Shell>
  );
}

// ---------- ranking ----------
type RankRow = { code: string; name: string; state: string; hub: string; tier: Tier; tierLabel: string; score: number;
  altScores: { demandHeavy: number; saturationHeavy: number }; missing: string[]; congestion: string; landAlert: boolean;
  unmetDemand: { passengers: [number, number]; revenueUsd: [number, number] }; constraints: Constraint[]; growthVs2019: number | null; loadFactor: number };
type Ranking = { weights: Weights; rows: RankRow[] };
const TIER: Record<Tier, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  candidate: { label: "Candidate", variant: "default" }, airfield_or_slots: { label: "Airfield or slot limited", variant: "secondary" },
  no_need: { label: "No clear need", variant: "outline" }, blocked: { label: "Blocked by passenger cap", variant: "destructive" },
};

function RankingCard({ result, open }: { result: ToolResult; open: boolean }) {
  const { code } = useAccess();
  const [data, setData] = useState(result.data as Ranking);
  const [weights, setWeights] = useState<Weights>(data.weights);
  const [failed, setFailed] = useState(false);
  const first = useRef(true);
  const codes = (result.data as Ranking).rows.map((r) => r.code).join(",");

  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(async () => {
      try {
        const res = await fetch("/api/score", { method: "POST", headers: { "Content-Type": "application/json", "x-access-code": code }, body: JSON.stringify({ codes: codes.split(","), weights }) });
        if (!res.ok) throw new Error();
        setData(((await res.json()) as ToolResult).data as Ranking); setFailed(false);
      } catch { setFailed(true); }
    }, 200);
    return () => clearTimeout(t);
  }, [weights, codes, code]);

  const [shown, more] = useCap(data.rows);
  const slider = (key: keyof Weights, label: string) => (
    <div className="space-y-2">
      <div className="flex justify-between text-sm"><label id={`w-${key}`} className="font-medium">{label}</label><span className="tabular-nums text-muted-foreground">{weights[key]}</span></div>
      <Slider aria-labelledby={`w-${key}`} min={0} max={10} step={1} value={[weights[key]]} onValueChange={(v) => setWeights((w) => ({ ...w, [key]: Array.isArray(v) ? v[0] : v }))} />
    </div>
  );

  return (
    <Shell open={open} title="Investment screen" description="Tier first, then a 0-100 score. The score of an airport does not depend on the others in the list." result={result}>
      <div className="mb-4 rounded-lg border bg-muted/40 p-4">
        <div className="grid gap-4 sm:grid-cols-3">
          {slider("demand", "Demand")}{slider("saturation", "Saturation")}{slider("risk", "Low carrier risk")}
        </div>
        <p className="mt-3 text-xs text-muted-foreground" role="status">
          {failed ? "Could not recompute. Showing the previous ranking." : "Move a weight: the ranking is recomputed by code, with no call to the AI model."}
        </p>
      </div>
      <Table>
        <TableHeader><TableRow>
          <TableHead>Airport</TableHead><TableHead>Tier</TableHead><TableHead className={num}>Score</TableHead>
          <TableHead className={num}>Demand-heavy</TableHead><TableHead className={num}>Saturation-heavy</TableHead><TableHead className={num}>Unmet demand / yr</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {shown.map((r) => (
            <TableRow key={r.code} className="align-top">
              <TableCell className="whitespace-normal">
                <span className="font-medium">{r.code}</span> <span className="text-muted-foreground">{r.name}</span>
                <div className="mt-1 flex flex-wrap gap-1 text-xs text-muted-foreground">
                  <span>{signed(r.growthVs2019)} since 2019</span><span aria-hidden>·</span><span>{pct(r.loadFactor, 0)} full</span>
                  {r.landAlert && <Badge variant="secondary"><TriangleAlert aria-hidden />Tight site: costlier to extend</Badge>}
                  {r.missing.includes("paxPerGate") && <Badge variant="outline">Gates not recorded</Badge>}
                </div>
                {r.constraints.length > 0 && <div className="mt-1 text-xs text-muted-foreground"><ConstraintList items={r.constraints} /></div>}
              </TableCell>
              <TableCell><Badge variant={TIER[r.tier].variant} title={r.tierLabel}>{TIER[r.tier].label}</Badge></TableCell>
              <TableCell className={`${num} text-base font-semibold`}>{r.score.toFixed(1)}</TableCell>
              <TableCell className={num}>{r.altScores.demandHeavy.toFixed(1)}</TableCell>
              <TableCell className={num}>{r.altScores.saturationHeavy.toFixed(1)}</TableCell>
              <TableCell className={num}>
                {millions(r.unmetDemand.passengers[0])} to {millions(r.unmetDemand.passengers[1])} pax
                <div className="text-xs text-muted-foreground">${millions(r.unmetDemand.revenueUsd[0])} to ${millions(r.unmetDemand.revenueUsd[1])}</div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {more}
    </Shell>
  );
}

export function ResultCard({ result, defaultOpen }: { result: ToolResult; defaultOpen: boolean }) {
  switch (result.kind) {
    case "airport_list": return <AirportList result={result} open={defaultOpen} />;
    case "metrics": return <Metrics result={result} open={defaultOpen} />;
    case "route_breakdown": return <RouteBreakdown result={result} open={defaultOpen} />;
    case "ranking": return <RankingCard result={result} open={defaultOpen} />;
  }
}
