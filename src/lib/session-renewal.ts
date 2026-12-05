/**
 * How long a sign-in lasts (owner's request, Dec 2026: "my dashboard always open without connecting again").
 * A year, renewed on every visit at most once a day (src/proxy.ts), so a member who opens the app now and then
 * is never asked to sign in again. Signing out ends it at once. Pure on purpose: the proxy imports it.
 */
export const SESSION_COOKIE = "session";
export const SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000;
/** Renew a session once it is older than this (not on every request, so the cookie is not rewritten constantly). */
export const SESSION_RENEW_AFTER_MS = 24 * 60 * 60 * 1000;

/** True when a valid session expiring at `exp` was issued more than SESSION_RENEW_AFTER_MS ago. */
export function sessionNeedsRenewal(
  exp: number,
  now: number,
  ttlMs: number = SESSION_TTL_MS,
  renewAfterMs: number = SESSION_RENEW_AFTER_MS,
): boolean {
  return exp > now && exp - now < ttlMs - renewAfterMs;
}
