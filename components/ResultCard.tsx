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
const perDay = (n: number) => (n >= 10 ? String(Math.round(n)) : n.toFixed(1));
const num = "text-right tabular-nums";
/** FAA names are upper case ("PORTLAND INTL JETPORT"); show them in title case. */
const Name = ({ children }: { children: string }) => <span className="capitalize text-muted-foreground">{children.toLowerCase()}</span>;

function Disclosure({ label, children }: { label: string; children: React.ReactNode }) {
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

function Shell({ title, description, howToRead, result, open, children }: { title: string; description?: string; howToRead: string; result: ToolResult; open: boolean; children: React.ReactNode }) {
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
function useCap<T>(rows: T[], limit = 6): [T[], React.ReactNode] {
  const [all, setAll] = useState(false);
  if (rows.length <= limit) return [rows, null];
  return [all ? rows : rows.slice(0, limit), (
    <button key="more" type="button" onClick={() => setAll((v) => !v)} className="text-xs font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground">
      {all ? "Show fewer" : `Show all ${rows.length}`}
    </button>
  )];
}

/** A 0-100 bar. `alert` colours it when a high value is bad news. */
function Bar({ value, alert = false, label }: { value: number; alert?: boolean; label: string }) {
  return (
    <div className="h-2 w-full rounded-full bg-muted" role="img" aria-label={label}>
      <div className={`h-2 rounded-full ${alert ? "bg-amber-500" : "bg-foreground/70"}`} style={{ width: `${Math.max(2, Math.min(100, value))}%` }} />
    </div>
  );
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
    <Shell open={open} title={`${rows.length} airport${rows.length === 1 ? "" : "s"}`} description="Largest first" result={result}
      howToRead="One line per airport. The bar shows how full its planes are on average: the longer, the less spare room for extra passengers.">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader><TableRow>
            <TableHead>Airport</TableHead><TableHead className={num}>Departing passengers / yr</TableHead>
            <TableHead className={num}>Since 2019</TableHead><TableHead className="w-44">Planes full</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={r.code}>
                <TableCell className="whitespace-normal"><span className="font-medium">{r.code}</span> <Name>{r.name}</Name> <span className="text-xs text-muted-foreground">· {r.state}</span></TableCell>
                <TableCell className={num}>{int(r.passengers12m)}</TableCell><TableCell className={num}>{signed(r.growthVs2019)}</TableCell>
                <TableCell><div className="flex items-center gap-2"><Bar value={r.loadFactor * 100} alert={r.loadFactor >= 0.8} label={`${pct(r.loadFactor, 0)} of seats filled`} /><span className="w-10 text-right tabular-nums">{pct(r.loadFactor, 0)}</span></div></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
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
  high: { label: "High congestion", variant: "destructive" }, moderate: { label: "Moderate congestion", variant: "secondary" },
  low: { label: "Low congestion", variant: "outline" }, unknown: { label: "Not measurable", variant: "outline" },
};

/** A value with a bar placing it among airports of the same size. */
function Ranked({ value, percentile, peers }: { value: string; percentile: number | null; peers: string }) {
  if (percentile == null) return <span className="text-muted-foreground">{value === "n/a" ? "No data" : value}</span>;
  return (
    <div className="space-y-1">
      <div className="font-medium tabular-nums">{value}</div>
      <Bar value={percentile} alert={percentile >= 75} label={`Higher than ${percentile}% of ${peers}`} />
      <div className="text-xs text-muted-foreground">higher than {percentile}% of {peers}</div>
    </div>
  );
}

function Metrics({ result, open }: { result: ToolResult; open: boolean }) {
  const rows = result.data as MetricsRow[];
  const peers = (r: MetricsRow) => `${r.hub} hubs`;
  const line = (label: string, hint: string | null, cell: (r: MetricsRow) => React.ReactNode) => (
    <TableRow key={label} className="align-top">
      <TableHead scope="row" className="whitespace-normal py-3 font-normal"><span className="font-medium text-foreground">{label}</span>{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</TableHead>
      {rows.map((r) => <TableCell key={r.code} className="min-w-40 whitespace-normal py-3">{cell(r)}</TableCell>)}
    </TableRow>
  );
  const plain = (label: string, cell: (r: MetricsRow) => React.ReactNode) => (
    <TableRow key={label}><TableHead scope="row" className="font-normal text-muted-foreground">{label}</TableHead>{rows.map((r) => <TableCell key={r.code} className={num}>{cell(r)}</TableCell>)}</TableRow>
  );
  const head = (
    <TableHeader><TableRow>
      <TableHead className="w-44" />
      {rows.map((r) => <TableHead key={r.code} className="whitespace-normal py-2"><span className="text-base font-semibold text-foreground">{r.code}</span><span className="block text-xs font-normal capitalize">{r.name.toLowerCase()}</span></TableHead>)}
    </TableRow></TableHeader>
  );
  return (
    <Shell open={open} title={rows.length > 1 ? `${rows.map((r) => r.code).join(" vs ")}: congestion and limits` : `${rows[0].code}: congestion and limits`} result={result}
      howToRead="Each bar places the airport among US airports of the same size. A long, orange bar means it is among the most delayed or the fullest. Congestion is high when two of the three delay measures are orange.">
      <div className="overflow-x-auto">
        <Table className="table-fixed" style={{ minWidth: `${11 + rows.length * 11}rem` }}>
          {head}
          <TableBody>
            {line("Verdict", null, (r) => <Badge variant={CONGESTION[r.congestion].variant}>{CONGESTION[r.congestion].label}</Badge>)}
            {line("Time from gate to take-off", "Average taxi-out", (r) => <Ranked value={r.taxiOutMin == null ? "n/a" : `${r.taxiOutMin.toFixed(1)} min`} percentile={r.percentiles.taxiOutMin} peers={peers(r)} />)}
            {line("Late departures", "15 minutes or more", (r) => <Ranked value={pct(r.depDelayedShare)} percentile={r.percentiles.depDelayedShare} peers={peers(r)} />)}
            {line("Delay caused by air traffic", "Minutes per flight", (r) => <Ranked value={r.nasDelayMinPerFlight == null ? "n/a" : `${r.nasDelayMinPerFlight.toFixed(1)} min`} percentile={r.percentiles.nasDelayMinPerFlight} peers={peers(r)} />)}
            {line("How full the planes are", "Seats filled", (r) => <Ranked value={pct(r.loadFactor)} percentile={r.percentiles.loadFactor} peers={peers(r)} />)}
            {line("Hard limits", "Legal or physical", (r) => <div className="text-sm"><ConstraintList items={r.constraints} /></div>)}
          </TableBody>
        </Table>
      </div>
      <Disclosure label="Show all indicators">
        <div className="overflow-x-auto">
          <Table>
            {head}
            <TableBody>
              {plain("Departing passengers, 12 months", (r) => int(r.passengers12m))}
              {plain("Change since 2019", (r) => signed(r.growthVs2019))}
              {plain("Change over 12 months", (r) => signed(r.growth12m))}
              {plain("Gates", (r) => (r.gates == null ? "not recorded" : int(r.gates)))}
              {plain("Passengers boarded per gate, per year", (r) => int(r.enplanementsPerGate))}
              {plain("Departures per gate, per day", (r) => (r.departuresPerGateDay == null ? "n/a" : r.departuresPerGateDay.toFixed(1)))}
              {plain("Passengers per acre of land", (r) => <>{int(r.passengersPerAcre)}{r.landAlert && <Badge variant="secondary" className="ml-2">Tight site</Badge>}</>)}
              {plain("Largest airline's share of departures", (r) => pct(r.topCarrierShare, 0))}
            </TableBody>
          </Table>
        </div>
      </Disclosure>
    </Shell>
  );
}

// ---------- route_breakdown ----------
type Group = { group: string; departures: number; seats: number; passengers: number; share: number; loadFactor: number | null };
type Shares = { all_flights: number | null; passenger_only: number | null };
type Breakdown = { code: string; name: string; group_by: string; include_cargo: boolean; total_departures: number; groups: Group[]; groups_total: number;
  long_haul_share: { over_4000_km: Shares; over_3000_miles: Shares }; international_share: Shares };

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-2xl font-semibold tabular-nums">{value}</div>
      <div className="text-xs text-muted-foreground">{note}</div>
    </div>
  );
}

function RouteBreakdown({ result, open }: { result: ToolResult; open: boolean }) {
  const d = result.data as Breakdown;
  const [shown, more] = useCap(d.groups);
  const by = d.group_by.replace("_", " ");
  return (
    <Shell open={open} title={`${d.code}: where the flights go`} description={`${int(d.total_departures)} departures over 12 months, ${d.include_cargo ? "cargo flights included" : "passenger flights only"}`} result={result}
      howToRead="The boxes give the share of this airport's departures that are long-haul or international, counted two ways: with cargo flights and without. The table below splits the same departures by group.">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Long-haul, over 4,000 km" value={pct(d.long_haul_share.over_4000_km.passenger_only)} note={`passenger flights · ${pct(d.long_haul_share.over_4000_km.all_flights)} with cargo`} />
        <Stat label="Long-haul, over 3,000 miles" value={pct(d.long_haul_share.over_3000_miles.passenger_only)} note={`passenger flights · ${pct(d.long_haul_share.over_3000_miles.all_flights)} with cargo`} />
        <Stat label="International" value={pct(d.international_share.passenger_only)} note={`passenger flights · ${pct(d.international_share.all_flights)} with cargo`} />
      </div>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader><TableRow>
            <TableHead className="capitalize">{by}</TableHead><TableHead className={num}>Departures</TableHead>
            <TableHead className="w-48">Share of departures</TableHead><TableHead className={num}>Seats filled</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {shown.map((g) => (
              <TableRow key={g.group}>
                <TableCell className="font-medium">{g.group}</TableCell><TableCell className={num}>{int(g.departures)}</TableCell>
                <TableCell><div className="flex items-center gap-2"><Bar value={g.share * 100} label={`${pct(g.share)} of departures`} /><span className="w-12 text-right tabular-nums">{pct(g.share)}</span></div></TableCell>
                <TableCell className={num}>{g.seats ? pct(g.loadFactor, 0) : "cargo"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {more}
    </Shell>
  );
}

// ---------- ranking ----------
type RankRow = { code: string; name: string; state: string; hub: string; tier: Tier; reason: string; score: number;
  altScores: { demandHeavy: number; saturationHeavy: number }; missing: string[]; landAlert: boolean;
  unmetDemand: { passengers: [number, number]; revenueUsd: [number, number]; flightsPerDay?: [number, number] }; constraints: Constraint[] };
type Ranking = { weights: Weights; rows: RankRow[] };
const TIER: Record<Tier, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  candidate: { label: "Worth a closer look", variant: "default" }, airfield_or_slots: { label: "Limited by runways or slots", variant: "secondary" },
  no_need: { label: "No clear need today", variant: "outline" }, blocked: { label: "Blocked by a legal cap", variant: "destructive" },
};

function RankingCard({ result, open }: { result: ToolResult; open: boolean }) {
  const { code } = useAccess();
  const [data, setData] = useState(result.data as Ranking);
  const [weights, setWeights] = useState<Weights>(data.weights);
  const [failed, setFailed] = useState(false);
  const first = useRef(true);
  const codes = (result.data as Ranking).rows.map((r) => r.code).join(",");
  const [shown, more] = useCap(data.rows, 5);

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

  const slider = (key: keyof Weights, label: string, hint: string) => (
    <div className="space-y-2">
      <div className="flex justify-between text-sm"><label id={`w-${key}`} className="font-medium">{label}</label><span className="tabular-nums text-muted-foreground">{weights[key]}</span></div>
      <Slider aria-labelledby={`w-${key}`} min={0} max={10} step={1} value={[weights[key]]} onValueChange={(v) => setWeights((w) => ({ ...w, [key]: Array.isArray(v) ? v[0] : v }))} />
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );

  return (
    <Shell open={open} title="Where to look first" description={`${data.rows.length} airport${data.rows.length === 1 ? "" : "s"} screened`} result={result}
      howToRead="The label says whether a new terminal could add passengers at all, and the sentence under it says why. The bar is a 0-100 score of how strong demand and crowding are. Only airports labelled “Worth a closer look” are real candidates, whatever the score.">
      <ol className="divide-y">
        {shown.map((r) => (
          <li key={r.code} className="space-y-2 py-4 first:pt-0">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <div><span className="text-base font-semibold">{r.code}</span> <Name>{r.name}</Name></div>
              <Badge variant={TIER[r.tier].variant}>{TIER[r.tier].label}</Badge>
            </div>
            <p className="text-sm">{r.reason}</p>
            <div className="flex items-center gap-3">
              <span className="w-12 text-xs text-muted-foreground">Score</span>
              <Bar value={r.score} label={`Score ${r.score.toFixed(0)} out of 100`} />
              <span className="w-14 text-right text-sm font-semibold tabular-nums">{r.score.toFixed(0)}<span className="font-normal text-muted-foreground">/100</span></span>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>
                Demand turned away today: about {r.unmetDemand.flightsPerDay ? `${perDay(r.unmetDemand.flightsPerDay[0])} to ${perDay(r.unmetDemand.flightsPerDay[1])} flights a day, or ` : ""}
                {millions(r.unmetDemand.passengers[0])} to {millions(r.unmetDemand.passengers[1])} passengers a year (rough estimate)
              </span>
              {r.landAlert && <span className="flex items-center gap-1 text-amber-700"><TriangleAlert className="size-3" aria-hidden />Tight site: costlier to extend</span>}
              {r.missing.includes("paxPerGate") && <span>Gate count not on file</span>}
            </div>
          </li>
        ))}
      </ol>
      {more}
      <Disclosure label="Try other priorities">
        <div className="grid gap-5 sm:grid-cols-3">
          {slider("demand", "Demand", "Traffic, growth, full planes")}
          {slider("saturation", "Crowding", "Delays and gate use")}
          {slider("risk", "Airline spread", "Not dependent on one airline")}
        </div>
        <p className="mt-3 text-xs text-muted-foreground" role="status">
          {failed ? "Could not recompute. Showing the previous ranking." : "Move a slider: the scores above are recomputed by code, with no call to the AI model. Labels do not change, only the order within each label."}
        </p>
        <div className="mt-3 overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Score if you favour…</TableHead><TableHead className={num}>Your setting</TableHead><TableHead className={num}>Demand</TableHead><TableHead className={num}>Crowding</TableHead></TableRow></TableHeader>
            <TableBody>
              {data.rows.map((r) => (
                <TableRow key={r.code}><TableCell className="font-medium">{r.code}</TableCell><TableCell className={num}>{r.score.toFixed(0)}</TableCell><TableCell className={num}>{r.altScores.demandHeavy.toFixed(0)}</TableCell><TableCell className={num}>{r.altScores.saturationHeavy.toFixed(0)}</TableCell></TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Disclosure>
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
