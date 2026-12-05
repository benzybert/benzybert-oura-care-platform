import { describe, expect, it } from "vitest";
import { REFRESH_AHEAD_MS, refreshRefusalIsFatal, tokenNeedsRefresh } from "./token";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-05T12:00:00Z");
const inDays = (d: number) => new Date(now.getTime() + d * DAY);

describe("Oura token refresh timing", () => {
  it("refreshes a week before expiry, not minutes before", () => {
    expect(REFRESH_AHEAD_MS).toBe(7 * DAY);
    expect(tokenNeedsRefresh(inDays(20), now)).toBe(false);
    expect(tokenNeedsRefresh(inDays(7.5), now)).toBe(false);
    expect(tokenNeedsRefresh(inDays(6.9), now)).toBe(true);
    expect(tokenNeedsRefresh(inDays(-1), now)).toBe(true);
  });
});

describe("a refused refresh token", () => {
  it("keeps a still-valid access token in use", () => {
    expect(refreshRefusalIsFatal(inDays(3), now, false)).toBe(false);
  });

  it("is fatal once the access token was rejected or has expired", () => {
    expect(refreshRefusalIsFatal(inDays(3), now, true)).toBe(true);
    expect(refreshRefusalIsFatal(inDays(-0.1), now, false)).toBe(true);
    expect(refreshRefusalIsFatal(now, now, false)).toBe(true);
  });
});
