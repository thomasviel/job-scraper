import { cookies } from "next/headers";
import { SESSION_COOKIE, readSession } from "./auth";

/** Fork addition: true when the request comes from the admin account (server components and routes). */
export async function isAdminRequest(): Promise<boolean> {
  const session = await readSession((await cookies()).get(SESSION_COOKIE)?.value);
  return session?.role === "admin";
}
