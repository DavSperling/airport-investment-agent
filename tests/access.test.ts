import { expect, test } from "vitest";
import { checkAccess } from "../lib/access";

const req = (code?: string) => new Request("http://x", { headers: code === undefined ? {} : { "x-access-code": code } });

test("access code", () => {
  expect(checkAccess(req("secret"), "secret")).toBe(true);
  expect(checkAccess(req("wrong!"), "secret")).toBe(false);
  expect(checkAccess(req("secre"), "secret")).toBe(false);
  expect(checkAccess(req(), "secret")).toBe(false);
});
test("fails closed when no code is configured", () => {
  expect(checkAccess(req(""), "")).toBe(false);
  expect(checkAccess(req("anything"), undefined)).toBe(false);
});
