import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionCookieEdge } from "@/lib/admin-session-edge";
import { isAdminApi, isAdminPage, isProtectedPath } from "@/lib/admin-gate";

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (!isProtectedPath(pathname)) return NextResponse.next();

  const session = await verifySessionCookieEdge(req.cookies.get(SESSION_COOKIE)?.value);
  if (session) return NextResponse.next();

  if (pathname.startsWith("/api/cron/farmland")) {
    const secret = process.env.CRON_SECRET;
    const auth = req.headers.get("authorization");
    if (secret && auth === `Bearer ${secret}`) return NextResponse.next();
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (isAdminApi(pathname)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (isAdminPage(pathname)) {
    const url = req.nextUrl.clone();
    url.pathname = "/admin/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }

  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

export const config = {
  matcher: ["/admin", "/admin/:path*", "/api/admin/:path*", "/api/cron/farmland", "/api/cron/farmland-backtest"],
};
