import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  LAST_SEEN_COOKIE,
  ROLE_COOKIE,
  SESSION_COOKIE,
  VISIT_GAP_MS,
  authConfigured,
  cookieOptions,
  logAccess,
  readSession,
} from "./auth";

/**
 * Fork addition: the access check run by the proxy on every request (see src/lib/fr/auth.ts).
 *
 * Without a valid session, pages redirect to /login and API calls get 401. With one, a page view
 * after 30 minutes without any is logged as a "visit" (person's account only), and the cookies are
 * renewed so the session never expires while the site is used.
 */

/** Reachable without a session. */
function isPublic(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname === "/api/auth/login" ||
    pathname === "/api/auth/logout" ||
    pathname.startsWith("/_next/") ||
    // static files (icons, manifest, fonts), never API routes
    (!pathname.startsWith("/api/") && /\.[a-z0-9]{2,5}$/i.test(pathname))
  );
}

/** A page the person opens (full load or client navigation), not a prefetch, asset or API call. */
function isPageView(request: NextRequest): boolean {
  if (request.method !== "GET" || request.nextUrl.pathname.startsWith("/api/")) return false;
  const h = request.headers;
  if (h.get("next-router-prefetch") || h.get("purpose") === "prefetch" || /prefetch/i.test(h.get("sec-purpose") || "")) {
    return false;
  }
  return Boolean(h.get("rsc")) || (h.get("accept") || "").includes("text/html");
}

export interface AccessResult {
  deny: NextResponse | null;
  /** Adds the renewed cookies to the response that is sent. */
  decorate: (response: NextResponse) => Promise<void>;
}

const NOTHING = async () => undefined;

export async function checkAccess(
  request: NextRequest,
  basicAuthFallback: (request: NextRequest) => NextResponse | null
): Promise<AccessResult> {
  // Accounts not configured yet: the shared Basic Auth password keeps protecting the site.
  if (!authConfigured()) return { deny: basicAuthFallback(request), decorate: NOTHING };

  const { pathname, search } = request.nextUrl;
  if (isPublic(pathname)) return { deny: null, decorate: NOTHING };

  const session = await readSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) {
    if (pathname.startsWith("/api/")) {
      return { deny: NextResponse.json({ error: "Connexion requise." }, { status: 401 }), decorate: NOTHING };
    }
    const login = request.nextUrl.clone();
    login.pathname = "/login";
    login.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
    return { deny: NextResponse.redirect(login), decorate: NOTHING };
  }

  if (!isPageView(request)) return { deny: null, decorate: NOTHING };

  const lastSeen = Number(request.cookies.get(LAST_SEEN_COOKIE)?.value || 0);
  const now = Date.now();
  const secure = request.nextUrl.protocol === "https:";
  return {
    deny: null,
    decorate: async (response) => {
      if (session.role === "user" && (!lastSeen || now - lastSeen > VISIT_GAP_MS)) {
        await logAccess("visit", session.account, request.headers.get("user-agent"));
      }
      response.cookies.set(LAST_SEEN_COOKIE, String(now), cookieOptions(secure));
      // Renewed on every page view: the session never expires while the site is used.
      response.cookies.set(SESSION_COOKIE, request.cookies.get(SESSION_COOKIE)!.value, cookieOptions(secure));
      response.cookies.set(ROLE_COOKIE, session.role, cookieOptions(secure, false));
    },
  };
}
