"use client";
import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { CircleCheck, CircleMinus, Compass, List, OctagonAlert, Scale, TriangleAlert, Waypoints, type LucideIcon } from "lucide-react";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { AirportMetrics, Constraint, Tier, ToolResult, Weights } from "@/lib/scoring/types";
import { useAccess } from "./AccessGate";
import { Bar, ConstraintList, Disclosure, int, millions, Name, num, pct, perDay, Shell, signed, Stat, StatusChip, TierChip, useCap } from "./card-parts";
import { PaybackCard } from "./PaybackCard";

// ---------- airport_list ----------
type ListRow = { code: string; name: string; state: string; hub: string; passengers12m: number; growthVs2019: number | null; loadFactor: number };
function AirportList({ result, open }: { result: ToolResult; open: boolean }) {
  const rows = result.data as ListRow[];
  const [shown, more] = useCap(rows);
  return (
    <Shell icon={List} open={open} title={`${rows.length} airport${rows.length === 1 ? "" : "s"}`} description="Largest first" result={result}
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
  percentiles: Record<"taxiOutMin" | "depDelayedShare" | "nasDelayMinPerFlight" | "loadFactor" | "paxPerAcre" | "paxPerGate", number | null>;
  passengersPerAcre: number | null; landAlert: boolean; passengersPerGate: number | null;
};
const CONGESTION: Record<MetricsRow["congestion"], { label: string; tone: "critical" | "warn" | "neutral"; icon: LucideIcon }> = {
  high: { label: "High congestion", tone: "critical", icon: OctagonAlert }, moderate: { label: "Moderate congestion", tone: "warn", icon: TriangleAlert },
  low: { label: "Low congestion", tone: "neutral", icon: CircleCheck }, unknown: { label: "Not measurable", tone: "neutral", icon: CircleMinus },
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
    <Shell icon={Scale} open={open} title={rows.length > 1 ? `${rows.map((r) => r.code).join(" vs ")}: congestion and limits` : `${rows[0].code}: congestion and limits`} result={result}
      howToRead="Each bar places the airport among US airports of the same size. A long, orange bar means it is among the most delayed or the fullest. Congestion is high when two of the three delay measures are orange.">
      <div className="overflow-x-auto">
        <Table className="table-fixed" style={{ minWidth: `${11 + rows.length * 11}rem` }}>
          {head}
          <TableBody>
            {line("Verdict", null, (r) => <StatusChip tone={CONGESTION[r.congestion].tone} icon={CONGESTION[r.congestion].icon}>{CONGESTION[r.congestion].label}</StatusChip>)}
            {line("Time from gate to take-off", "Average taxi-out", (r) => <Ranked value={r.taxiOutMin == null ? "n/a" : `${r.taxiOutMin.toFixed(1)} min`} percentile={r.percentiles.taxiOutMin} peers={peers(r)} />)}
            {line("Late departures", "15 minutes or more", (r) => <Ranked value={pct(r.depDelayedShare)} percentile={r.percentiles.depDelayedShare} peers={peers(r)} />)}
            {line("Delay caused by air traffic", "Minutes per flight", (r) => <Ranked value={r.nasDelayMinPerFlight == null ? "n/a" : `${r.nasDelayMinPerFlight.toFixed(1)} min`} percentile={r.percentiles.nasDelayMinPerFlight} peers={peers(r)} />)}
            {line("How full the planes are", "Seats filled", (r) => <Ranked value={pct(r.loadFactor)} percentile={r.percentiles.loadFactor} peers={peers(r)} />)}
            {line("How busy the gates are", "Passengers boarded per gate a year", (r) => <Ranked value={r.passengersPerGate == null ? "n/a" : `${int(r.passengersPerGate)} (${r.gates} gates)`} percentile={r.percentiles.paxPerGate} peers={peers(r)} />)}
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
              {plain("Passengers per acre of land", (r) => <>{int(r.passengersPerAcre)}{r.landAlert && <span className="ml-2 inline-flex"><StatusChip tone="warn" icon={TriangleAlert}>Tight site</StatusChip></span>}</>)}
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

function RouteBreakdown({ result, open }: { result: ToolResult; open: boolean }) {
  const d = result.data as Breakdown;
  const [shown, more] = useCap(d.groups);
  const by = d.group_by.replace("_", " ");
  return (
    <Shell icon={Waypoints} open={open} title={`${d.code}: flights by ${{ distance_band: "distance", destination: "destination", carrier: "airline" }[d.group_by] ?? by}`} description={`${int(d.total_departures)} departures over 12 months, ${d.include_cargo ? "cargo flights included" : "passenger flights only"}`} result={result}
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
type RankRow = { code: string; name: string; state: string; hub: string; tier: Tier; reason: string; score: number; subScores: Record<keyof Weights, number | null>;
  altScores: { demandHeavy: number; saturationHeavy: number }; missing: string[]; landAlert: boolean;
  unmetDemand: { passengers: [number, number]; revenueUsd: [number, number]; flightsPerDay?: [number, number] }; constraints: Constraint[] };
type Ranking = { weights: Weights; rows: RankRow[] };
// One click sets an intention; the sliders under it fine-tune. The 3:1:1 profiles are the alternative weightings of the score.
const PROFILES: { label: string; weights: Weights }[] = [
  { label: "Balanced", weights: { demand: 1, saturation: 1, risk: 1 } },
  { label: "Growth first", weights: { demand: 3, saturation: 1, risk: 1 } },
  { label: "Full terminals first", weights: { demand: 1, saturation: 3, risk: 1 } },
  { label: "Low risk first", weights: { demand: 1, saturation: 1, risk: 3 } },
];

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

  const total = weights.demand + weights.saturation + weights.risk;
  const slider = (key: keyof Weights, label: string, hint: string) => (
    <div className="space-y-2">
      <div className="flex justify-between text-sm"><label id={`w-${key}`} className="font-medium">{label}</label><span className="tabular-nums text-muted-foreground">{total ? Math.round((100 * weights[key]) / total) : 0}%</span></div>
      <Slider aria-labelledby={`w-${key}`} min={0} max={10} step={1} value={[weights[key]]} onValueChange={(v) => setWeights((w) => ({ ...w, [key]: Array.isArray(v) ? v[0] : v }))} />
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );

  return (
    <Shell icon={Compass} open={open} title="Where to look first" description={`${data.rows.length} airport${data.rows.length === 1 ? "" : "s"} screened`} result={result}
      howToRead="The label says whether a new terminal could add passengers at all, and the sentence under it says why. The bar is a 0-100 score. The line under it gives its parts, each from 0 to 100, higher is better: demand, passenger pressure, low risk. Passenger pressure also counts passengers turned away, ranked among all US airports, so a large hub never reads low. Only airports labelled “Worth a closer look” are real candidates, whatever the score.">
      <ol className="divide-y">
        {shown.map((r) => (
          // `layout` slides a row to its new place when the weights reorder the ranking.
          <motion.li key={r.code} layout transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }} className="space-y-2 bg-card py-4 first:pt-0 last:pb-1">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
              <div className="min-w-0"><span className="text-base font-semibold tracking-tight">{r.code}</span> <Name>{r.name}</Name></div>
              <TierChip tier={r.tier} />
            </div>
            <p className="max-w-[70ch] text-sm">{r.reason}</p>
            <div className="flex items-center gap-3">
              <span className="w-10 text-xs font-medium text-muted-foreground">Score</span>
              <Bar value={r.score} label={`Score ${r.score.toFixed(0)} out of 100`} />
              <span className="w-16 text-right text-sm tabular-nums"><AnimatedNumber value={Math.round(r.score)} className="text-base font-semibold" springOptions={{ bounce: 0, duration: 600 }} /><span className="text-muted-foreground">/100</span></span>
            </div>
            <p className="text-xs tabular-nums text-muted-foreground">
              {(["demand", "saturation", "risk"] as const).filter((k) => data.weights[k] > 0).map((k, i) => `${i ? " · " : "Made of: "}${{ demand: "demand", saturation: "passenger pressure", risk: "low risk" }[k]} ${r.subScores[k] == null ? "n/a" : r.subScores[k]!.toFixed(0)}`).join("")}
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>
                Demand turned away today: about {r.unmetDemand.flightsPerDay ? `${perDay(r.unmetDemand.flightsPerDay[0])} to ${perDay(r.unmetDemand.flightsPerDay[1])} flights a day, or ` : ""}
                {millions(r.unmetDemand.passengers[0])} to {millions(r.unmetDemand.passengers[1])} passengers a year (rough estimate)
              </span>
              {r.landAlert && <span className="flex items-center gap-1 font-medium text-warn"><TriangleAlert className="size-3" aria-hidden />Tight site: costlier to extend</span>}
            </div>
          </motion.li>
        ))}
      </ol>
      {more}
      {/* The sliders stay in view: re-ranking without the model is the point of the card. */}
      <div className="border-t pt-3">
        <p className="text-sm font-medium">Change the priorities</p>
        <p className="mt-1 text-xs text-muted-foreground">Pick what matters most to you, then adjust with the sliders if you wish. Each percentage is the share of that criterion in the score.</p>
        <div className="my-3 flex flex-wrap gap-2" role="group" aria-label="Priority profiles">
          {PROFILES.map((p) => {
            const on = (["demand", "saturation", "risk"] as const).every((k) => weights[k] === p.weights[k]);
            return <Button key={p.label} type="button" size="sm" variant={on ? "default" : "outline"} aria-pressed={on} onClick={() => setWeights(p.weights)}>{p.label}</Button>;
          })}
        </div>
        <div className="grid gap-5 sm:grid-cols-3">
          {slider("demand", "Demand", "Traffic and growth since 2019. Raise it to favour large, growing markets.")}
          {slider("saturation", "Passenger pressure", "Busy gates or full planes, passengers turned away. Raise it to favour terminals that are full today.")}
          {slider("risk", "Low risk", "Several airlines, airfield not congested. Raise it to avoid depending on one airline.")}
        </div>
        <p className="mt-3 text-xs text-muted-foreground" role="status">
          {failed ? "Could not recompute. Showing the previous ranking." : "The scores above are recomputed by code, with no call to the AI model. Labels do not change, only the order within each label."}
        </p>
      </div>
      <Disclosure label="Scores under other priorities">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Score if you favour…</TableHead><TableHead className={num}>Your setting</TableHead><TableHead className={num}>Demand</TableHead><TableHead className={num}>Passenger pressure</TableHead></TableRow></TableHeader>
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
    case "payback": return <PaybackCard result={result} open={defaultOpen} />;
  }
}
