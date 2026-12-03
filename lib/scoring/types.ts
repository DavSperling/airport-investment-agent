export type HubSize = "large" | "medium" | "small" | "nonhub";
export type ConstraintType = "passenger_cap" | "slots" | "runway" | "curfew";
export interface Constraint { type: ConstraintType; note: string; source: string }

export interface AirportMetrics {
  code: string; name: string; state: string; hub: HubSize;
  passengers12m: number; // departing passengers (enplanements), last 12 months
  departures12m: number;
  growthVs2019: number | null; // fraction, e.g. 0.18
  growth12m: number | null;
  loadFactor: number; // 0..1
  taxiOutMin: number | null;
  depDelayedShare: number | null; // share of departures 15+ min late
  nasDelayMinPerFlight: number | null;
  gates: number | null;
  acreage: number | null;
  topCarrierShare: number | null;
  constraints: Constraint[];
}

export type Indicator = "passengers12m" | "growthVs2019" | "loadFactor" | "taxiOutMin"
  | "depDelayedShare" | "nasDelayMinPerFlight" | "paxPerGate" | "depPerGateDay" | "paxPerAcre" | "topCarrierShare";

/** Sorted ascending values of each indicator for every US airport of a hub size. */
export type Distributions = Record<HubSize, Partial<Record<Indicator, number[]>>>;
export type Tier = "blocked" | "airfield_or_slots" | "candidate" | "no_need";
export interface Weights { demand: number; saturation: number; risk: number }

export interface RouteRow {
  dest: string; destCountry: string; distanceMiles: number; carrier: string;
  passengerService: boolean; departures: number; seats: number; passengers: number;
}

export interface ToolResult<T = unknown> {
  kind: "airport_list" | "metrics" | "route_breakdown" | "ranking" | "payback";
  data: T; assumptions: string[]; data_as_of: string; sources: string[];
}
