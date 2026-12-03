import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Fork addition: password protection for an instance hosted on the internet.
 *
 * Upstream JobTrack has no login: anyone with the URL could read the resume, spend the LLM
 * key and rerun /setup. When APP_PASSWORD is set, every request (pages and /api) requires
 * HTTP Basic authentication; the browser shows its own login prompt and remembers it.
 *
 *   APP_PASSWORD  required to enable protection (use a long random value)
 *   APP_USERNAME  optional, defaults to "jobtrack"
 *
 * Without APP_PASSWORD nothing changes locally; on Vercel the app refuses to run unprotected.
 */

const REALM = 'Basic realm="JobTrack", charset="UTF-8"';

function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

function decodeBasic(header: string | null): { user: string; pass: string } | null {
  if (!header?.toLowerCase().startsWith("basic ")) return null;
  try {
    const bytes = Uint8Array.from(atob(header.slice(6).trim()), (c) => c.charCodeAt(0));
    const decoded = new TextDecoder().decode(bytes);
    const sep = decoded.indexOf(":");
    if (sep < 0) return null;
    return { user: decoded.slice(0, sep), pass: decoded.slice(sep + 1) };
  } catch {
    return null;
  }
}

/** Returns a response to send instead of the page when access is denied, otherwise null. */
export function requireBasicAuth(request: NextRequest): NextResponse | null {
  const password = process.env.APP_PASSWORD?.trim();
  if (!password) {
    if (process.env.VERCEL === "1") {
      return new NextResponse(
        "Protection manquante : définissez la variable d'environnement APP_PASSWORD dans Vercel, puis redéployez.",
        { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }
      );
    }
    return null;
  }
  const username = process.env.APP_USERNAME?.trim() || "jobtrack";

  const creds = decodeBasic(request.headers.get("authorization"));
  // Evaluate both comparisons so timing does not reveal which one failed.
  const userOk = creds ? safeEqual(creds.user, username) : false;
  const passOk = creds ? safeEqual(creds.pass, password) : false;
  if (userOk && passOk) return null;

  return new NextResponse("Accès protégé : identifiant ou mot de passe incorrect.", {
    status: 401,
    headers: { "WWW-Authenticate": REALM, "Content-Type": "text/plain; charset=utf-8" },
  });
}
