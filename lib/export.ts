import type { ToolResult } from "@/lib/scoring/types";

type Flat = Record<string, unknown>;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Nested objects become dotted columns; arrays stay in one cell. */
function flatten(v: unknown, prefix = "", out: Flat = {}): Flat {
  if (isObj(v)) for (const [k, x] of Object.entries(v)) flatten(x, prefix ? `${prefix}.${k}` : k, out);
  else out[prefix] = Array.isArray(v) ? v.map((x) => (isObj(x) ? JSON.stringify(x) : x)).join("; ") : v;
  return out;
}

function cell(v: unknown): string {
  if (v == null) return "";
  // A leading quote stops Excel from running text that looks like a formula.
  const s = typeof v === "string" && /^[=+\-@]/.test(v) ? `'${v}` : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The result's data as CSV: one line per row, then the leftover fields, data date, sources and assumptions. */
export function toCsv(result: ToolResult): string {
  const data = result.data;
  const listKey = isObj(data) ? Object.keys(data).find((k) => Array.isArray(data[k]) && (data[k] as unknown[]).every(isObj)) : undefined;
  const rows = (Array.isArray(data) ? data : listKey ? (data as Record<string, unknown[]>)[listKey] : []).map((r) => flatten(r));
  const columns = [...new Set(rows.flatMap(Object.keys))];
  const rest = isObj(data) ? Object.entries(flatten(Object.fromEntries(Object.entries(data).filter(([k]) => k !== listKey)))) : [];
  const lines = [
    ...(rows.length ? [columns, ...rows.map((r) => columns.map((c) => r[c])), []] : []),
    ...rest,
    ["Data as of", result.data_as_of],
    ...result.sources.map((s) => ["Source", s]),
    ...result.assumptions.map((a) => ["Assumption", a]),
  ];
  // The byte-order mark makes Excel read the file as UTF-8.
  return "﻿" + lines.map((l) => l.map(cell).join(",")).join("\r\n");
}
