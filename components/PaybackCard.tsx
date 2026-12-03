"use client";
import { useReducedMotion } from "motion/react";
import { HandCoins } from "lucide-react";
import { Area, CartesianGrid, ComposedChart, Line, ReferenceDot, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { Tier, ToolResult } from "@/lib/scoring/types";
import { Disclosure, int, num, Shell, Stat, TierChip } from "./card-parts";

type Point = { year: number; gainedLow: number; gainedHigh: number; cumulativeLowUsd: number; cumulativeHighUsd: number };
type Payback = {
  code: string; name: string; tier: Tier; reason: string; caveat: string;
  inputs: { gatesAdded: number; costPerGateUsd: number; revenuePerPassengerUsd: number; annualGrowthPct: number }; assumed: string[];
  capacityPerGate: number; horizonYears: number; capexUsd: number; capacityAdded: number; series: Point[];
  paybackYears: [number | null, number | null]; yearsToFill: [number | null, number | null];
};

const usd = (n: number) => (n === 0 ? "$0" : n >= 1e9 ? `$${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)}B` : n >= 1e6 ? `$${Math.round(n / 1e6)}M` : `$${Math.round(n / 1e3)}k`);

/** Round axis steps (1, 2, 2.5 or 5 times a power of ten) covering 0..max in about four intervals. */
function niceTicks(max: number): number[] {
  const raw = max / 4, pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((v) => v >= raw)!;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}
// One series, one hue: slot 1 of the validated dataviz palette, checked against the white chart surface.
const config = { band: { label: "Revenue earned back", color: "var(--primary)" } } satisfies ChartConfig;

const yearsLabel = ([best, worst]: [number | null, number | null], horizon: number) =>
  best === null ? `Not within ${horizon} years` : worst === null ? `${best} years at best` : best === worst ? `${best} years` : `${best} to ${worst} years`;

type Row = { year: number; band: [number, number]; low: number; high: number; gainedLow: number; gainedHigh: number };

function Tip({ active, payload, capex }: { active?: boolean; payload?: { payload: Row }[]; capex: number }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-lg border bg-background px-3 py-2 text-xs shadow-md">
      <div className="font-medium">{p.year === 0 ? "Opening" : `Year ${p.year}`}</div>
      <div>Earned back so far: {p.low === p.high ? usd(p.high) : `${usd(p.low)} to ${usd(p.high)}`}</div>
      <div className="text-muted-foreground">Project cost: {usd(capex)}</div>
      <div className="text-muted-foreground">Passengers gained that year: {p.gainedLow === p.gainedHigh ? int(p.gainedHigh) : `${int(p.gainedLow)} to ${int(p.gainedHigh)}`}</div>
    </div>
  );
}

export function PaybackCard({ result, open }: { result: ToolResult; open: boolean }) {
  const d = result.data as Payback;
  const animate = !useReducedMotion();
  const blocked = d.tier === "blocked";
  const rows: Row[] = d.series.map((p) => ({ year: p.year, band: [p.cumulativeLowUsd, p.cumulativeHighUsd], low: p.cumulativeLowUsd, high: p.cumulativeHighUsd, gainedLow: p.gainedLow, gainedHigh: p.gainedHigh }));
  const [best, worst] = d.paybackYears;
  const ticks = niceTicks(Math.max(d.capexUsd * 1.1, rows[rows.length - 1].high, 1));
  const top = ticks[ticks.length - 1];
  const input = (label: string, value: string, key: string) => (
    <div className="flex items-baseline justify-between gap-3 border-b py-1.5 last:border-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex items-center gap-2 font-medium tabular-nums">
        {value}
        {/* Your own figures wear the accent; assumed ones stay quiet, so the eye finds what you decided. */}
        <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", d.assumed.includes(key) ? "border text-muted-foreground" : "bg-accent text-primary")}>
          {d.assumed.includes(key) ? "typical value" : "your figure"}
        </span>
      </dd>
    </div>
  );

  return (
    <Shell icon={HandCoins} open={open} title={`${d.code}: would ${d.inputs.gatesAdded} new gate${d.inputs.gatesAdded === 1 ? "" : "s"} pay back?`} description={`Simple payback over ${d.horizonYears} years. Not a valuation.`} result={result}
      howToRead="The blue line is the revenue earned back since opening, year after year; the shaded band is the range between the low and high demand estimates. The grey line is what the project costs. The dots mark the year the cost is earned back.">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1 text-sm">
        <TierChip tier={d.tier} />
        <p className="min-w-0 flex-1 basis-64">{d.caveat}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Project cost" value={usd(d.capexUsd)} note={`${d.inputs.gatesAdded} gates at ${usd(d.inputs.costPerGateUsd)} each`} />
        <Stat label="Pays back in" value={blocked ? "Never" : yearsLabel(d.paybackYears, d.horizonYears)} note="before operating and financing costs" />
        <Stat label="New gates full in" value={blocked ? "Never" : yearsLabel(d.yearsToFill, d.horizonYears)} note={`${int(d.capacityAdded)} passengers a year at full use`} />
      </div>

      {!blocked && (
        <ChartContainer config={config} className="aspect-auto h-64 w-full" role="img" aria-label={`Revenue earned back over ${d.horizonYears} years against a project cost of ${usd(d.capexUsd)}. Payback: ${yearsLabel(d.paybackYears, d.horizonYears)}.`}>
          <ComposedChart data={rows} margin={{ top: 20, right: 16, bottom: 0, left: 4 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="year" type="number" domain={[0, d.horizonYears]} ticks={[0, 10, 20, 30, 40].filter((t) => t <= d.horizonYears)} tickLine={false} axisLine={false} tickFormatter={(y: number) => (y === 0 ? "Opening" : `Year ${y}`)} />
            <YAxis tickLine={false} axisLine={false} width={52} domain={[0, top]} ticks={ticks} tickFormatter={usd} />
            <ChartTooltip cursor={{ stroke: "var(--border)" }} content={<Tip capex={d.capexUsd} />} />
            {/* The one authored moment of this card: the revenue line draws its way up to the cost line. */}
            <Area dataKey="band" type="monotone" stroke="none" fill="var(--color-band)" fillOpacity={0.12} isAnimationActive={animate} animationDuration={900} animationEasing="ease-out" />
            <Line dataKey="low" type="monotone" stroke="var(--color-band)" strokeWidth={2} dot={false} activeDot={false} isAnimationActive={animate} animationDuration={900} animationEasing="ease-out" />
            <Line dataKey="high" type="monotone" stroke="var(--color-band)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={animate} animationDuration={900} animationEasing="ease-out" />
            <ReferenceLine y={d.capexUsd} stroke="var(--foreground)" strokeOpacity={0.5} strokeWidth={1.5}
              label={{ value: `Project cost ${usd(d.capexUsd)}`, position: "insideTopLeft", fill: "var(--foreground)", fontSize: 12 }} />
            {[...new Set([best, worst])].filter((y): y is number => y !== null).map((y) => (
              <ReferenceDot key={y} x={y} y={d.capexUsd} r={5} fill="var(--color-band)" stroke="var(--background)" strokeWidth={2} />
            ))}
          </ComposedChart>
        </ChartContainer>
      )}

      <dl className="text-sm">
        {input("Gates added", String(d.inputs.gatesAdded), "gatesAdded")}
        {input("Cost per gate", usd(d.inputs.costPerGateUsd), "costPerGateUsd")}
        {input("Revenue kept per additional passenger", `$${d.inputs.revenuePerPassengerUsd}`, "revenuePerPassengerUsd")}
        {input("Demand growth", `${d.inputs.annualGrowthPct}% a year`, "annualGrowthPct")}
      </dl>

      {!blocked && (
        <Disclosure label="Show the figures year by year">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Year</TableHead><TableHead className={num}>Passengers gained</TableHead><TableHead className={num}>Earned back so far</TableHead></TableRow></TableHeader>
              <TableBody>
                {rows.filter((r) => [1, 5, 10, 20, 30, 40].includes(r.year)).map((r) => (
                  <TableRow key={r.year}>
                    <TableCell>{r.year}</TableCell>
                    <TableCell className={num}>{r.gainedLow === r.gainedHigh ? int(r.gainedHigh) : `${int(r.gainedLow)} to ${int(r.gainedHigh)}`}</TableCell>
                    <TableCell className={num}>{r.low === r.high ? usd(r.high) : `${usd(r.low)} to ${usd(r.high)}`}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Disclosure>
      )}
    </Shell>
  );
}
