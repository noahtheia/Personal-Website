import { cookies } from "next/headers";
import { SESSION_COOKIE, verifySessionCookie, type AdminSession } from "@/lib/admin-session";

export async function readAdminSession(): Promise<AdminSession | null> {
  const cookieStore = await cookies();
  return verifySessionCookie(cookieStore.get(SESSION_COOKIE)?.value);
}

export async function requireAdminSession(): Promise<AdminSession> {
  const session = await readAdminSession();
  if (!session) {
    throw new Error("Unauthorized");
  }
  return session;
}
