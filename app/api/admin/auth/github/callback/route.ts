import { NextResponse, type NextRequest } from "next/server";
import { githubLoginAllowed } from "@/lib/admin-gate";
import { SESSION_COOKIE, SESSION_TTL_SECONDS, serializeSession } from "@/lib/admin-session";

function siteUrl(req: NextRequest): string {
  const env = process.env.NEXT_PUBLIC_SITE_URL;
  if (env) return env.replace(/\/$/, "");
  return new URL(req.url).origin;
}

export async function GET(req: NextRequest) {
  const base = siteUrl(req);
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expected = req.cookies.get("admin_oauth_state")?.value;
  if (!code || !state || !expected || state !== expected) {
    return NextResponse.redirect(`${base}/admin/login?error=oauth_state`);
  }
  const clientId = process.env.GITHUB_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return NextResponse.redirect(`${base}/admin/login?error=oauth_config`);
  }

  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: `${base}/api/admin/auth/github/callback`,
    }),
  });
  const tokenJson = (await tokenRes.json()) as { access_token?: string };
  if (!tokenJson.access_token) {
    return NextResponse.redirect(`${base}/admin/login?error=oauth_token`);
  }
  const userRes = await fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${tokenJson.access_token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "tradernoah-admin",
    },
  });
  const user = (await userRes.json()) as { login?: string };
  if (!githubLoginAllowed(user.login)) {
    return NextResponse.redirect(`${base}/admin/login?error=forbidden`);
  }

  const cookieValue = serializeSession({
    authed: true,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    login: user.login,
    method: "github",
  });
  const res = NextResponse.redirect(`${base}/admin/farmland`);
  res.cookies.set(SESSION_COOKIE, cookieValue, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  res.cookies.delete("admin_oauth_state");
  return res;
}
