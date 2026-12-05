import { describe, expect, it } from "vitest";
import { createSessionToken, readSessionClaims } from "./crypto";
import { SESSION_RENEW_AFTER_MS, SESSION_TTL_MS, sessionNeedsRenewal } from "./session-renewal";

const DAY = 24 * 60 * 60 * 1000;
const secret = "test-secret";

describe("sliding sign-in", () => {
  it("lasts a year and renews once a day", () => {
    expect(SESSION_TTL_MS).toBe(365 * DAY);
    expect(SESSION_RENEW_AFTER_MS).toBe(DAY);
  });

  it("does not renew a session issued less than a day ago", () => {
    const now = 1_000_000_000_000;
    expect(sessionNeedsRenewal(now + SESSION_TTL_MS, now)).toBe(false);
    expect(sessionNeedsRenewal(now + SESSION_TTL_MS - DAY + 1, now)).toBe(false);
  });

  it("renews a valid session older than a day", () => {
    const now = 1_000_000_000_000;
    expect(sessionNeedsRenewal(now + SESSION_TTL_MS - DAY - 1, now)).toBe(true);
    expect(sessionNeedsRenewal(now + 10 * DAY, now)).toBe(true);
  });

  it("never renews an expired session", () => {
    const now = 1_000_000_000_000;
    expect(sessionNeedsRenewal(now, now)).toBe(false);
    expect(sessionNeedsRenewal(now - 1, now)).toBe(false);
  });

  it("reads the claims of a valid token only", () => {
    const now = 1_000_000_000_000;
    const token = createSessionToken("user-1", SESSION_TTL_MS, now, secret);
    expect(readSessionClaims(token, now + DAY, secret)).toEqual({ uid: "user-1", exp: now + SESSION_TTL_MS });
    expect(readSessionClaims(token, now + SESSION_TTL_MS, secret)).toBeNull();
    expect(readSessionClaims(token, now, "other")).toBeNull();
  });
});
