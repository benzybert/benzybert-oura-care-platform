import { and, eq, isNull } from "drizzle-orm";
import { schema, type Db } from "../../db";
import { decrypt, encrypt } from "../crypto";
import { OuraAuthError, refreshTokens } from "./client";

const { ouraConnections } = schema;

/**
 * Oura access tokens last about 30 days. We refresh a week before they run out, not minutes before: a refresh
 * that fails for a passing reason (Oura down, a timeout) is then retried by dozens of later syncs while the old
 * token still works, so the member never has to connect the ring again.
 */
export const REFRESH_AHEAD_MS = 7 * 24 * 60 * 60 * 1000;

export function tokenNeedsRefresh(expiresAt: Date, now: Date, aheadMs: number = REFRESH_AHEAD_MS): boolean {
  return expiresAt.getTime() - now.getTime() < aheadMs;
}

/**
 * What to do when Oura refuses a refresh token. A refused refresh is only fatal when the access token cannot be
 * used either: it was just rejected, or it has expired. Otherwise keep using it and try the refresh again later.
 */
export function refreshRefusalIsFatal(expiresAt: Date, now: Date, accessTokenRejected: boolean): boolean {
  return accessTokenRejected || expiresAt.getTime() <= now.getTime();
}

export type TokenOutcome =
  | { status: "ok"; accessToken: string; refreshed: boolean }
  /** Oura refused both tokens: the member has to connect again. `refreshTokenEnc` names the pair that died. */
  | { status: "dead"; refreshTokenEnc: string }
  /** No active connection (disconnected meanwhile). */
  | { status: "gone" };

/**
 * A usable access token for the member, refreshing it when it is close to expiry or when `rejected` (the token
 * Oura just answered 401 to) is passed.
 *
 * Refresh tokens are single use, and several syncs can run at once (the half-hourly tick, a page visit, a webhook,
 * the daily cron, the sync button). The refresh runs inside a transaction that locks the connection row, so the
 * others wait and then find the new pair instead of spending the old refresh token a second time (which Oura
 * refuses, and which used to disconnect the ring).
 */
export async function usableAccessToken(
  db: Db,
  memberId: string,
  now: Date,
  { rejected }: { rejected?: string } = {},
): Promise<TokenOutcome> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        accessTokenEnc: ouraConnections.accessTokenEnc,
        refreshTokenEnc: ouraConnections.refreshTokenEnc,
        expiresAt: ouraConnections.expiresAt,
      })
      .from(ouraConnections)
      .where(and(eq(ouraConnections.memberId, memberId), isNull(ouraConnections.revokedAt)))
      .for("update")
      .limit(1);
    if (!row) return { status: "gone" } as const;

    const stored = decrypt(row.accessTokenEnc);
    if (rejected !== undefined && stored !== rejected) {
      // Another run refreshed while we waited for the lock: its token is the one to use.
      return { status: "ok", accessToken: stored, refreshed: false } as const;
    }
    if (rejected === undefined && !tokenNeedsRefresh(row.expiresAt, now)) {
      return { status: "ok", accessToken: stored, refreshed: false } as const;
    }

    try {
      const t = await refreshTokens(decrypt(row.refreshTokenEnc));
      // Store the new pair before anything uses it (the old refresh token is spent).
      await tx
        .update(ouraConnections)
        .set({ accessTokenEnc: encrypt(t.accessToken), refreshTokenEnc: encrypt(t.refreshToken), expiresAt: t.expiresAt })
        .where(eq(ouraConnections.memberId, memberId));
      return { status: "ok", accessToken: t.accessToken, refreshed: true } as const;
    } catch (err) {
      // Oura down or a timeout: not the member's problem, the next sync tries again.
      if (!(err instanceof OuraAuthError)) throw err;
      if (!refreshRefusalIsFatal(row.expiresAt, now, rejected !== undefined)) {
        return { status: "ok", accessToken: stored, refreshed: false } as const;
      }
      return { status: "dead", refreshTokenEnc: row.refreshTokenEnc } as const;
    }
  });
}
