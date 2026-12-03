import { timingSafeEqual } from "node:crypto";

/** True when the request carries the access code. Fails closed when ACCESS_CODE is not configured. */
export function checkAccess(req: Request, expected = process.env.ACCESS_CODE): boolean {
  // Compared as bytes: two strings of the same length can differ in bytes, and timingSafeEqual throws on unequal sizes.
  const given = Buffer.from(req.headers.get("x-access-code") ?? ""), wanted = Buffer.from(expected ?? "");
  return wanted.length > 0 && given.length === wanted.length && timingSafeEqual(given, wanted);
}
