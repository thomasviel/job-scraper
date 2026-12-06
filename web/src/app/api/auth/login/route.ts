import { NextResponse } from "next/server";
import {
  ADMIN_LOGIN,
  LAST_SEEN_COOKIE,
  ROLE_COOKIE,
  SESSION_COOKIE,
  authConfigured,
  accountLocked,
  checkCredentials,
  cookieOptions,
  logAccess,
  signSession,
  userLogin,
} from "@/lib/fr/auth";

export const dynamic = "force-dynamic";

/** Fork addition: login with a personal account (src/lib/fr/auth.ts). */
export async function POST(request: Request) {
  if (!authConfigured()) {
    return NextResponse.json({ error: "Les comptes ne sont pas encore configurés sur ce site." }, { status: 503 });
  }
  let login = "";
  let password = "";
  try {
    const body = await request.json();
    login = typeof body?.login === "string" ? body.login : "";
    password = typeof body?.password === "string" ? body.password : "";
  } catch {
    /* empty body: refused below */
  }
  const userAgent = request.headers.get("user-agent");
  const name = login.trim().toLowerCase();
  const known = name === ADMIN_LOGIN || name === userLogin();

  // 5 failed attempts in a row lock the account for 15 minutes (the password is not even checked).
  if (known && (await accountLocked(name))) {
    await logAccess("failed_login", name, userAgent);
    await new Promise((r) => setTimeout(r, 1000));
    return NextResponse.json(
      { error: "Trop d'essais : ce compte est bloqué pendant 15 minutes. Réessaie plus tard." },
      { status: 429 }
    );
  }

  const session = login && password ? await checkCredentials(login, password) : null;

  if (!session) {
    // Only a known login is written to the log (never what was typed otherwise).
    await logAccess("failed_login", known ? name : "inconnu", userAgent);
    // Slows down password guessing.
    await new Promise((r) => setTimeout(r, 1000));
    return NextResponse.json({ error: "Identifiant ou mot de passe incorrect." }, { status: 401 });
  }

  await logAccess("login", session.account, userAgent);
  const secure = new URL(request.url).protocol === "https:";
  const response = NextResponse.json({ ok: true, role: session.role });
  response.cookies.set(SESSION_COOKIE, await signSession(session), cookieOptions(secure));
  response.cookies.set(LAST_SEEN_COOKIE, String(Date.now()), cookieOptions(secure));
  response.cookies.set(ROLE_COOKIE, session.role, cookieOptions(secure, false));
  return response;
}
