/**
 * Fork addition: personal accounts and an access log (replaces the shared Basic Auth password).
 *
 * Each site has two accounts:
 *   - the person's own account (APP_USER_LOGIN, e.g. "celine"),
 *   - the admin account ("admin"), the same on every site, which can also read /admin/connexions.
 * Passwords are never stored in clear: Vercel holds PBKDF2 hashes made by
 * `node scripts/hash-password.mjs`. A session is an HMAC-signed cookie that never expires while
 * the site is used (it is renewed on visits); "Se déconnecter" removes it.
 *
 * The access log (table fr_access_log) records logins, failed logins, and one "visit" when the
 * person comes back after 30 minutes away: date, account, device type. Nothing about what is done
 * in the app is recorded.
 *
 * Environment (each Vercel project):
 *   APP_SESSION_SECRET        long random value (openssl rand -base64 48)
 *   APP_ADMIN_PASSWORD_HASH   hash of the admin password (same value on both sites)
 *   APP_USER_LOGIN            login of the person, e.g. celine
 *   APP_USER_PASSWORD_HASH    hash of the person's password
 * Until these are set, the old Basic Auth (APP_PASSWORD) keeps protecting the site.
 *
 * Runs in the proxy and in route handlers: Web Crypto only, no Node-specific API.
 */

export type Role = "admin" | "user";

export interface Session {
  /** Login of the account: "admin" or APP_USER_LOGIN. */
  account: string;
  role: Role;
  /** Issued at (ms). */
  iat: number;
}

export const SESSION_COOKIE = "fr_session";
export const LAST_SEEN_COOKIE = "fr_last_seen";
/** Readable by the page (no secret inside), only to show the admin link. */
export const ROLE_COOKIE = "fr_role";
/** Browsers cap cookie lifetimes at about 400 days; the session is renewed on visits. */
export const COOKIE_MAX_AGE = 400 * 24 * 3600;
/** A new "visit" is logged after this much time without any page view. */
export const VISIT_GAP_MS = 30 * 60 * 1000;
export const ADMIN_LOGIN = "admin";

const enc = new TextEncoder();

export function authConfigured(): boolean {
  return Boolean(
    process.env.APP_SESSION_SECRET?.trim() &&
      process.env.APP_ADMIN_PASSWORD_HASH?.trim() &&
      process.env.APP_USER_LOGIN?.trim() &&
      process.env.APP_USER_PASSWORD_HASH?.trim()
  );
}

export function userLogin(): string {
  return (process.env.APP_USER_LOGIN || "").trim().toLowerCase();
}

function b64urlEncode(bytes: Uint8Array): string {
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64Decode(text: string): Uint8Array {
  const norm = text.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(norm + "===".slice((norm.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/** Stored format: pbkdf2_sha256$<iterations>$<salt base64>$<hash base64> */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iterText, saltB64, hashB64] = stored.trim().split("$");
  const iterations = Number(iterText);
  if (scheme !== "pbkdf2_sha256" || !Number.isInteger(iterations) || iterations < 100_000 || !saltB64 || !hashB64) {
    return false;
  }
  const expected = b64Decode(hashB64);
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: b64Decode(saltB64) as BufferSource, iterations },
    key,
    expected.length * 8
  );
  return sameBytes(new Uint8Array(bits), expected);
}

/** The account matching login + password, or null. Both hashes are always checked (timing). */
export async function checkCredentials(login: string, password: string): Promise<Session | null> {
  const name = login.trim().toLowerCase();
  const [adminOk, userOk] = await Promise.all([
    verifyPassword(password, process.env.APP_ADMIN_PASSWORD_HASH || ""),
    verifyPassword(password, process.env.APP_USER_PASSWORD_HASH || ""),
  ]);
  if (name === ADMIN_LOGIN && adminOk) return { account: ADMIN_LOGIN, role: "admin", iat: Date.now() };
  if (name && name === userLogin() && userOk) return { account: name, role: "user", iat: Date.now() };
  return null;
}

async function hmacKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    enc.encode(process.env.APP_SESSION_SECRET || ""),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signSession(session: Session): Promise<string> {
  const body = b64urlEncode(enc.encode(JSON.stringify(session)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(), enc.encode(body)));
  return `${body}.${b64urlEncode(sig)}`;
}

/** The session of a cookie value, or null when missing, forged, or for an account that no longer exists. */
export async function readSession(value: string | undefined | null): Promise<Session | null> {
  if (!value || !authConfigured()) return null;
  const [body, sig] = value.split(".");
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(), b64Decode(sig) as BufferSource, enc.encode(body));
    if (!ok) return null;
    const s = JSON.parse(new TextDecoder().decode(b64Decode(body))) as Session;
    if (s.role === "admin" && s.account === ADMIN_LOGIN) return s;
    if (s.role === "user" && s.account === userLogin()) return s;
    return null;
  } catch {
    return null;
  }
}

/** "iPhone · Safari", "Windows · Chrome"... (no version, no IP). */
export function deviceLabel(userAgent: string | null): string {
  const ua = userAgent || "";
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(ua)
            ? "Mac"
            : /Linux/.test(ua)
              ? "Linux"
              : "Autre";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Autre";
  return `${os} · ${browser}`;
}

export type AccessKind = "login" | "visit" | "failed_login" | "logout";

/** Adds a line to fr_access_log. Never throws, never waits more than 3 s. */
export async function logAccess(kind: AccessKind, account: string, userAgent: string | null): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return;
  try {
    await fetch(`${url.replace(/\/$/, "")}/rest/v1/fr_access_log`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ kind, account: account.slice(0, 40), device: deviceLabel(userAgent) }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    /* the log must never block the site */
  }
}

/** Failed attempts in a row that lock an account, and for how long. */
export const LOCK_AFTER_FAILURES = 5;
export const LOCK_MS = 15 * 60 * 1000;

/**
 * True when the account's last LOCK_AFTER_FAILURES log lines are all failed logins within the last
 * LOCK_MS. A successful login (or the lock running out) unlocks it. Fails open if the log is unreadable.
 */
export async function accountLocked(account: string): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return false;
  try {
    const since = new Date(Date.now() - LOCK_MS).toISOString();
    const res = await fetch(
      `${url.replace(/\/$/, "")}/rest/v1/fr_access_log?select=kind&account=eq.${encodeURIComponent(account)}` +
        `&kind=in.(login,failed_login)&at=gte.${encodeURIComponent(since)}&order=at.desc&limit=${LOCK_AFTER_FAILURES}`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(3000) }
    );
    if (!res.ok) return false;
    const rows = (await res.json()) as { kind: string }[];
    return rows.length >= LOCK_AFTER_FAILURES && rows.every((r) => r.kind === "failed_login");
  } catch {
    return false;
  }
}

export function cookieOptions(secure: boolean, httpOnly = true) {
  return { httpOnly, secure, sameSite: "lax" as const, path: "/", maxAge: COOKIE_MAX_AGE };
}
