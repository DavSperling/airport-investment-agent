import { timingSafeEqual } from "node:crypto";

/** True when the request carries the access code. Fails closed when ACCESS_CODE is not configured. */
export function checkAccess(req: Request, expected = process.env.ACCESS_CODE): boolean {
  const given = req.headers.get("x-access-code") ?? "";
  if (!expected || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
