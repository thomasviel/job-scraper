import { NextResponse } from "next/server";
import { LAST_SEEN_COOKIE, ROLE_COOKIE, SESSION_COOKIE, logAccess, readSession } from "@/lib/fr/auth";

export const dynamic = "force-dynamic";

/** Fork addition: logout (removes the session cookies). */
export async function POST(request: Request) {
  const cookie = request.headers.get("cookie") || "";
  const value = cookie.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`))?.[1];
  const session = await readSession(value ? decodeURIComponent(value) : null);
  if (session) await logAccess("logout", session.account, request.headers.get("user-agent"));
  const response = NextResponse.json({ ok: true });
  for (const name of [SESSION_COOKIE, LAST_SEEN_COOKIE, ROLE_COOKIE]) response.cookies.delete(name);
  return response;
}
