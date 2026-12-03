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
test("a code with accents of the same length is refused, not an error", () => {
  // Headers cannot carry such characters through fetch, but a proxy or a test client can hand them over.
  const odd = { headers: { get: () => "s\u00e9cret" } } as unknown as Request;
  expect(checkAccess(odd, "secret")).toBe(false);
});
