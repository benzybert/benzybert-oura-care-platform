import { NextResponse, type NextRequest } from "next/server";
import { createSessionToken, readSessionClaims } from "@/lib/crypto";
import { SESSION_COOKIE, SESSION_TTL_MS, sessionNeedsRenewal } from "@/lib/session-renewal";

/**
 * Sliding sign-in: a page visit renews a valid session (at most once a day) for another SESSION_TTL_MS, so a
 * member stays signed in on their devices and never has to go through Oura again just to see their data.
 * Only on GET, so it can never undo a sign-out (a POST that deletes the cookie). An invalid or expired cookie
 * is left alone: the page then sends the visitor to sign in as before. Nothing is logged.
 */
export function proxy(req: NextRequest) {
  const res = NextResponse.next();
  if (req.method !== "GET") return res;
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return res;
  const now = Date.now();
  let claims: { uid: string; exp: number } | null = null;
  try {
    claims = readSessionClaims(token, now);
  } catch {
    return res; // SESSION_SECRET missing: leave the cookie as it is
  }
  if (!claims || !sessionNeedsRenewal(claims.exp, now)) return res;
  res.cookies.set(SESSION_COOKIE, createSessionToken(claims.uid, SESSION_TTL_MS, now), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
  return res;
}

export const config = {
  // Pages only: not static files, images, fonts or API routes.
  matcher: ["/((?!api/|_next/|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)"],
};
