// Downloads public BTS data and writes the small JSON files the app reads.
// Usage: npm run ingest            (needs `unzip` on PATH)
// Sources are listed in docs/DESIGN.md. Raw downloads go to data/.raw (gitignored).
import assert from "node:assert";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { topCarrierShare } from "../lib/scoring/routes";
import { indicatorValue } from "../lib/scoring/score";
import type { AirportMetrics, Constraint, Distributions, HubSize, Indicator, RouteRow } from "../lib/scoring/types";

const RAW = "data/.raw";
mkdirSync(RAW, { recursive: true });
const UA = { "User-Agent": "Mozilla/5.0 (airport-agent ingest)" };

// Latest months published by BTS on 2026-12-03 (https://www.transtats.bts.gov/releaseinfo.asp).
const T100_END = { year: 2026, month: 8 };
const ONTIME_END = { year: 2026, month: 9 };

const ym = (y: number, m: number) => y * 12 + (m - 1);
const window12 = (end: { year: number; month: number }, shiftYears = 0) => {
  const last = ym(end.year - shiftYears, end.month);
  return { first: last - 11, last };
};
const fromYm = (n: number) => ({ year: Math.floor(n / 12), month: (n % 12) + 1 });
const iso = (n: number) => `${fromYm(n).year}-${String(fromYm(n).month).padStart(2, "0")}`;

// Airports whose code changed inside the window. The API already reports the whole history under the new code;
// the downloaded files keep the old one for the months before the change.
const RECODED: Record<string, string> = { PBI: "DJT" };
const current = (code: string) => RECODED[code] ?? code;

/** Splits one CSV line, honouring double quotes. */
export function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}
assert.deepEqual(splitCsv('a,"Los Angeles, CA",,"x ""y"""'), ["a", "Los Angeles, CA", "", 'x "y"']);

async function download(url: string, file: string, init?: RequestInit) {
  if (existsSync(file)) return;
  const res = await fetch(url, { ...init, headers: { ...UA, ...(init?.headers ?? {}) } });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.subarray(0, 2).toString() !== "PK") throw new Error(`Not a zip (${buf.length} bytes) from ${url}`);
  writeFileSync(file, buf);
  console.log(`  downloaded ${file} (${(buf.length / 1e6).toFixed(1)} MB)`);
}

/** Streams every data row of the single CSV inside a zip, as a header-keyed accessor. */
async function eachZipRow(file: string, members: string[], onRow: (get: (col: string) => string) => void) {
  const child = spawn("unzip", ["-p", file, ...members], { stdio: ["ignore", "pipe", "ignore"] });
  const lines = createInterface({ input: child.stdout });
  let index: Map<string, number> | null = null, rows = 0;
  const norm = (s: string) => s.replace(/[^a-z0-9]/gi, "").toLowerCase();
  for await (const line of lines) {
    if (!line) continue;
    const cells = splitCsv(line);
    if (!index) { index = new Map(cells.map((c, i) => [norm(c), i])); continue; }
    const idx = index;
    onRow((col) => {
      const i = idx.get(norm(col));
      if (i === undefined) throw new Error(`Column ${col} missing in ${file}`);
      return cells[i] ?? "";
    });
    rows++;
  }
  if (rows === 0) throw new Error(`No rows read from ${file}`);
}

// ---------- 1. Traffic by airport and month (BTS Socrata API) ----------
type Traffic = { departures: number; passengers: number; seats: number };
async function trafficWindow(w: { first: number; last: number }): Promise<Map<string, Traffic>> {
  const a = fromYm(w.first), b = fromYm(w.last);
  const where = `reporting_month between '${a.year}-${String(a.month).padStart(2, "0")}-01T00:00:00' and '${b.year}-${String(b.month).padStart(2, "0")}-28T00:00:00'`;
  const url = "https://data.bts.gov/resource/r495-tyji.json?" + new URLSearchParams({
    $select: "origin_airport_code,sum(total_departures) as d,sum(total_passengers) as p,sum(total_seats) as s,count(*) as n",
    $where: where, $group: "origin_airport_code", $limit: "50000",
  });
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  const rows = (await res.json()) as { origin_airport_code: string; d: string; p: string; s: string }[];
  return new Map(rows.map((r) => [r.origin_airport_code, { departures: +r.d || 0, passengers: +r.p || 0, seats: +r.s || 0 }]));
}

// ---------- 2. Facilities: state, name, acreage (BTS NTAD API) ----------
type Facility = { name: string; state: string; acreage: number | null; lat: number; lon: number };
async function facilities(): Promise<Map<string, Facility>> {
  const base = "https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/NTAD_Aviation_Facilities/FeatureServer/0/query?";
  const out = new Map<string, Facility>();
  for (let offset = 0; ; ) {
    const res = await fetch(base + new URLSearchParams({
      where: "SITE_TYPE_CODE='A'", outFields: "ARPT_ID,ARPT_NAME,STATE_CODE,ACREAGE,LAT_DECIMAL,LONG_DECIMAL",
      returnGeometry: "false", f: "json", resultOffset: String(offset), resultRecordCount: "2000", orderByFields: "OBJECTID",
    }), { headers: UA });
    const body = (await res.json()) as { features?: { attributes: Record<string, string | number | null> }[]; exceededTransferLimit?: boolean };
    const feats = body.features ?? [];
    for (const { attributes: a } of feats) {
      out.set(String(a.ARPT_ID), { name: String(a.ARPT_NAME), state: String(a.STATE_CODE), acreage: a.ACREAGE ? Number(a.ACREAGE) : null, lat: Number(a.LAT_DECIMAL), lon: Number(a.LONG_DECIMAL) });
    }
    offset += feats.length;
    if (feats.length === 0 || !body.exceededTransferLimit) break;
  }
  return out;
}

// ---------- 3. TranStats download form (no API exists for route-level or flight-level data) ----------
/** Posts the TranStats "download" form for one table and saves the zip. `period` is a month number or "All". */
async function transtats(formUrl: string, fields: string[], year: number, period: string, file: string): Promise<string> {
  if (existsSync(file)) return file;
  const page = await fetch(formUrl, { headers: UA });
  const html = await page.text();
  const cookie = (page.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  const hidden = (name: string) => html.match(new RegExp(`name="${name}"[^>]*value="([^"]*)"`))?.[1] ?? "";
  const body = new URLSearchParams({
    __EVENTTARGET: "", __EVENTARGUMENT: "", __LASTFOCUS: "",
    __VIEWSTATE: hidden("__VIEWSTATE"), __VIEWSTATEGENERATOR: hidden("__VIEWSTATEGENERATOR"), __EVENTVALIDATION: hidden("__EVENTVALIDATION"),
    cboGeography: "All", cboYear: String(year), cboPeriod: period, chkDownloadZip: "on", btnDownload: "Download",
  });
  for (const f of fields) body.append(f, "on");
  await download(formUrl, file, { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie, Referer: formUrl } });
  return file;
}

const T100_URL = "https://www.transtats.bts.gov/DL_SelectFields.aspx?gnoyr_VQ=FMG&QO_fu146_anzr=Nv4%20Pn44vr45";
const T100_FIELDS = ["DEPARTURES_PERFORMED", "SEATS", "PASSENGERS", "DISTANCE", "UNIQUE_CARRIER", "ORIGIN", "DEST", "DEST_COUNTRY", "YEAR", "MONTH", "CLASS"];
const t100Year = (year: number) => transtats(T100_URL, T100_FIELDS, year, "All", `${RAW}/t100_${year}.zip`);

async function routes(w: { first: number; last: number }) {
  const agg = new Map<string, Map<string, RouteRow>>();
  const years = new Set([fromYm(w.first).year, fromYm(w.last).year]);
  for (const year of years) {
    await eachZipRow(await t100Year(year), ["T_*.csv"], (get) => {
      const n = ym(+get("YEAR"), +get("MONTH"));
      const dep = +get("DEPARTURES_PERFORMED");
      if (n < w.first || n > w.last || dep <= 0) return;
      const origin = current(get("ORIGIN")), dest = current(get("DEST")), carrier = get("UNIQUE_CARRIER");
      const pax = get("CLASS") === "F" || get("CLASS") === "L"; // F scheduled, L non-scheduled passenger service; G and P are all-cargo
      const key = `${dest}|${carrier}|${pax ? 1 : 0}`;
      const byOrigin = agg.get(origin) ?? new Map<string, RouteRow>();
      const row = byOrigin.get(key) ?? { dest, destCountry: get("DEST_COUNTRY"), distanceMiles: +get("DISTANCE"), carrier, passengerService: pax, departures: 0, seats: 0, passengers: 0 };
      row.departures += dep; row.seats += +get("SEATS"); row.passengers += +get("PASSENGERS");
      byOrigin.set(key, row); agg.set(origin, byOrigin);
    });
  }
  return agg;
}

// ---------- 4. On-Time Performance (monthly pre-zipped files) ----------
type Delay = { flights: number; taxiOut: number; taxiN: number; late: number; nasMin: number };
async function delays(w: { first: number; last: number }) {
  const agg = new Map<string, Delay>();
  const months = Array.from({ length: w.last - w.first + 1 }, (_, i) => w.first + i);
  const fileOf = (n: number) => `${RAW}/ontime_${fromYm(n).year}_${fromYm(n).month}.zip`;
  // About 30 MB a month from a server that is slow per connection, so the twelve months are fetched in parallel.
  await Promise.all(months.map((n) => download(`https://transtats.bts.gov/PREZIP/On_Time_Reporting_Carrier_On_Time_Performance_1987_present_${fromYm(n).year}_${fromYm(n).month}.zip`, fileOf(n))));
  for (const n of months) {
    const file = fileOf(n);
    await eachZipRow(file, ["T_*.csv", "On_Time*.csv"], (get) => {
      if (+get("CANCELLED") === 1) return;
      const origin = current(get("ORIGIN"));
      const d = agg.get(origin) ?? { flights: 0, taxiOut: 0, taxiN: 0, late: 0, nasMin: 0 };
      d.flights++;
      const taxi = get("TAXI_OUT");
      if (taxi !== "") { d.taxiOut += +taxi; d.taxiN++; }
      if (+get("DEP_DEL15") === 1) d.late++;
      d.nasMin += +get("NAS_DELAY") || 0;
      agg.set(origin, d);
    });
    console.log(`  on-time ${iso(n)} done`);
  }
  return agg;
}

// ---------- 5. Gates (OpenStreetMap, queried through the QLever SPARQL API) ----------
/** Gates mapped inside each airport's boundary, by IATA code. Data (c) OpenStreetMap contributors, ODbL. */
async function gateCounts(): Promise<Map<string, number>> {
  const query = `PREFIX osmkey: <https://www.openstreetmap.org/wiki/Key:> PREFIX ogc: <http://www.opengis.net/rdf#>
SELECT ?iata (COUNT(DISTINCT ?g) AS ?gates) WHERE { ?a osmkey:aeroway "aerodrome" ; osmkey:iata ?iata . ?a ogc:sfContains ?g . ?g osmkey:aeroway "gate" } GROUP BY ?iata`;
  const res = await fetch("https://qlever.dev/api/osm-planet?" + new URLSearchParams({ query }), { headers: { ...UA, Accept: "text/csv" }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`${res.status} from the QLever OpenStreetMap API`);
  const out = new Map<string, number>();
  for (const line of (await res.text()).trim().split("\n").slice(1)) {
    const [iata, n] = line.trim().split(",");
    out.set(current(iata), Math.max(+n || 0, out.get(current(iata)) ?? 0)); // two mapped airfields can share a code: keep the larger
  }
  return out;
}

// ---------- Assemble ----------
async function main() {
  const tw = window12(T100_END), ow = window12(ONTIME_END);
  console.log("traffic…");
  const [cur, prev, y2019] = await Promise.all([
    trafficWindow(tw), trafficWindow(window12(T100_END, 1)), trafficWindow({ first: ym(2019, 1), last: ym(2019, 12) }),
  ]);
  console.log("facilities…");
  const fac = await facilities();
  console.log("gates…"); // one quick call, made before the long steps so that a failure costs nothing
  const gts = await gateCounts();
  console.log("routes…");
  const rts = await routes(tw);
  console.log("delays…");
  const dly = await delays(ow);

  const constraints = JSON.parse(readFileSync("data/constraints.json", "utf8")) as Record<string, Constraint[]>;
  // Small hubs: OpenStreetMap is too incomplete there (2 gates mapped at Jackson Hole, which has 11), so their counts are
  // published figures collected by hand, each with its source link. A small hub with no published figure has no count.
  const published = JSON.parse(readFileSync("data/published-gates.json", "utf8")) as Record<string, { gates: number; source: string }>;

  // FAA hub definition: share of national enplanements. Only airports located in the facilities file (US) count.
  const us = [...cur].filter(([code, t]) => fac.has(code) && t.passengers >= 10_000);
  const national = us.reduce((s, [, t]) => s + t.passengers, 0);
  const hubOf = (p: number): HubSize => (p / national >= 0.01 ? "large" : p / national >= 0.0025 ? "medium" : p / national >= 0.0005 ? "small" : "nonhub");
  const growth = (now: number, then?: number) => (then && then >= 10_000 ? now / then - 1 : null);

  const airports: Omit<AirportMetrics, "unmetPassengers">[] = us.map(([code, t]) => {
    const f = fac.get(code)!, d = dly.get(code), rows = [...(rts.get(code)?.values() ?? [])];
    return {
      code, name: f.name, state: f.state, hub: hubOf(t.passengers),
      passengers12m: t.passengers, departures12m: t.departures,
      growthVs2019: growth(t.passengers, y2019.get(code)?.passengers),
      growth12m: growth(t.passengers, prev.get(code)?.passengers),
      loadFactor: t.seats ? t.passengers / t.seats : 0,
      taxiOutMin: d && d.taxiN >= 500 ? d.taxiOut / d.taxiN : null, // fewer than 500 reported flights a year is too thin to compare
      depDelayedShare: d && d.flights >= 500 ? d.late / d.flights : null,
      nasDelayMinPerFlight: d && d.flights >= 500 ? d.nasMin / d.flights : null,
      acreage: f.acreage, gates: published[code]?.gates ?? (hubOf(t.passengers) === "small" ? null : gts.get(code) || null),
      topCarrierShare: topCarrierShare(rows), constraints: constraints[code] ?? [],
    };
  }).sort((a, b) => b.passengers12m - a.passengers12m);

  const INDICATORS: Indicator[] = ["passengers12m", "growthVs2019", "loadFactor", "taxiOutMin", "depDelayedShare", "nasDelayMinPerFlight", "paxPerAcre", "paxPerGate", "topCarrierShare"];
  const distributions = { large: {}, medium: {}, small: {}, nonhub: {} } as Distributions;
  for (const a of airports) for (const i of INDICATORS) {
    const v = indicatorValue({ ...a, unmetPassengers: null }, i); // unmet passengers are ranked at load, in lib/data/store.ts
    if (v !== null && Number.isFinite(v)) (distributions[a.hub][i] ??= []).push(v);
  }
  // Land pressure is physical, not relative to hub size, so every airport is compared with the same group: the large
  // and medium hubs. Against all 397 airports the cut-off was so low that all 30 large hubs were flagged, Denver included.
  const acres = [...(distributions.large.paxPerAcre ?? []), ...(distributions.medium.paxPerAcre ?? [])];
  for (const h of Object.values(distributions)) h.paxPerAcre = [...acres];
  for (const h of Object.values(distributions)) for (const arr of Object.values(h)) arr!.sort((x, y) => x - y);

  const keep = new Set(airports.map((a) => a.code));
  const routesOut: Record<string, (string | number)[][]> = {};
  for (const [origin, m] of rts) if (keep.has(origin)) {
    routesOut[origin] = [...m.values()].map((r) => [r.dest, r.destCountry, r.distanceMiles, r.carrier, r.passengerService ? 1 : 0, r.departures, r.seats, r.passengers]);
  }

  // Self-check before writing anything.
  const by = new Map(airports.map((a) => [a.code, a]));
  for (const c of ["SFO", "LAX", "SNA", "ANC", "BOS", "PWM"]) assert(by.has(c), `${c} missing`);
  assert(by.get("LAX")!.hub === "large" && by.get("PWM")!.hub === "small", "hub sizes look wrong");
  assert(by.get("SNA")!.constraints.some((c) => c.type === "passenger_cap"), "SNA cap missing");
  assert(by.get("SFO")!.taxiOutMin! > by.get("SNA")!.taxiOutMin!, "SFO should taxi longer than SNA");
  assert((distributions.large.loadFactor?.length ?? 0) >= 25, "large-hub distribution too small");
  assert(routesOut.ANC?.length > 50, "ANC routes missing");
  assert(airports.filter((a) => (a.hub === "large" || a.hub === "medium") && a.gates).length >= 60, "gate counts missing for most hubs");
  for (const a of airports) {
    const perGate = indicatorValue({ ...a, unmetPassengers: null }, "paxPerGate");
    assert(perGate === null || (perGate > 10_000 && perGate < 500_000), `${a.code}: ${a.gates} gates for ${a.passengers12m} passengers is not plausible`);
  }
  // Routes must add up to the airport's own traffic: a recoded airport would otherwise keep only part of its year.
  for (const a of airports) {
    const dep = (routesOut[a.code] ?? []).reduce((s, r) => s + (r[5] as number), 0);
    assert(Math.abs(dep - a.departures12m) <= 0.02 * a.departures12m, `${a.code}: routes give ${dep} departures, traffic gives ${a.departures12m}`);
  }

  const write = (name: string, v: unknown) => { writeFileSync(`data/${name}`, JSON.stringify(v)); console.log(`  wrote data/${name} (${(JSON.stringify(v).length / 1e6).toFixed(2)} MB)`); };
  write("airports.json", airports);
  write("distributions.json", distributions);
  write("routes.json", routesOut);
  write("meta.json", {
    traffic_window: `${iso(tw.first)} to ${iso(tw.last)}`, routes_window: `${iso(tw.first)} to ${iso(tw.last)}`,
    delays_window: `${iso(ow.first)} to ${iso(ow.last)}`, gates_as_of: new Date().toISOString().slice(0, 10), generated_at: new Date().toISOString().slice(0, 10), airports: airports.length,
  });
}

main().catch((e) => { console.error(e); process.exit(1); });
