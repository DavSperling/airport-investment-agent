import { expect, test } from "vitest";
import { toCsv } from "../lib/export";

const base = { assumptions: ["k = 0.2, say"], data_as_of: "2026-08", sources: ["BTS"] };

test("array data: one line per row, nested fields flattened, cells escaped", () => {
  const csv = toCsv({ ...base, kind: "airport_list", data: [{ code: "BOS", name: 'Logan, "General"', range: [1, 2], p: { lf: 0.8 } }, { code: "=X", name: null }] });
  expect(csv.split("\r\n")).toEqual([
    "﻿code,name,range,p.lf",
    'BOS,"Logan, ""General""",1; 2,0.8',
    "'=X,,,",
    "",
    "Data as of,2026-08",
    "Source,BTS",
    'Assumption,"k = 0.2, say"',
  ]);
});

test("object data: the list becomes rows, other fields follow as key and value", () => {
  const csv = toCsv({ ...base, kind: "ranking", data: { weights: { demand: 5 }, rows: [{ code: "PWM", score: -3 }] } });
  expect(csv).toContain("code,score\r\nPWM,-3\r\n\r\nweights.demand,5\r\n");
});
