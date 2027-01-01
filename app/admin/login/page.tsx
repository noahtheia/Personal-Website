import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, verifySessionCookie } from "@/lib/admin-session";

export const dynamic = "force-dynamic";

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const cookieStore = await cookies();
  const session = verifySessionCookie(cookieStore.get(SESSION_COOKIE)?.value);
  if (session) redirect("/admin/farmland");

  const { error, next } = await searchParams;
  const passwordReady =
    !!process.env.ADMIN_PASSWORD &&
    !!process.env.ADMIN_SESSION_SECRET;
  const githubReady =
    !!process.env.GITHUB_OAUTH_CLIENT_ID &&
    !!process.env.GITHUB_OAUTH_CLIENT_SECRET &&
    !!process.env.ADMIN_SESSION_SECRET;

  return (
    <div className="mx-auto mt-16 max-w-sm">
      <h1 className="font-display text-2xl font-semibold">Admin sign-in</h1>
      <p className="mt-2 text-sm text-muted">
        Only the GitHub user <code>noahtheia</code> can open this portal. Sessions last 30 days.
      </p>

      {!passwordReady && !githubReady ? (
        <div className="mt-6 rounded-sm border border-[var(--negative)] bg-[#fdecea] px-3 py-2 font-sans text-xs">
          <div className="font-semibold text-[var(--negative)]">
            Admin isn&rsquo;t configured
          </div>
          <p className="mt-1 text-fg-soft">
            Set <code>ADMIN_SESSION_SECRET</code> and either GitHub OAuth
            (<code>GITHUB_OAUTH_CLIENT_ID</code>, <code>GITHUB_OAUTH_CLIENT_SECRET</code>)
            or <code>ADMIN_PASSWORD</code>, then reload.
          </p>
        </div>
      ) : (
        <div className="mt-6 space-y-4">
          {error ? (
            <p className="rounded-sm border border-[var(--negative)] bg-[#fdecea] px-2 py-1.5 text-xs text-[var(--negative)]">
              {error === "invalid"
                ? "Wrong password."
                : error === "forbidden"
                  ? "That GitHub account is not allowed."
                  : error}
            </p>
          ) : null}
          {githubReady ? (
            <a
              href="/api/admin/auth/github"
              className="block w-full rounded-sm border border-fg bg-fg px-3 py-1.5 text-center font-sans text-sm font-semibold !text-bg no-underline hover:opacity-90"
            >
              Sign in with GitHub
            </a>
          ) : null}
          {passwordReady ? (
            <form action="/api/admin/auth/login" method="post" className="space-y-3">
              {next && next.startsWith("/admin") ? <input type="hidden" name="next" value={next} /> : null}
              <label className="block">
                <span className="font-sans text-[11px] uppercase tracking-wider text-muted">Password</span>
                <input
                  name="password"
                  type="password"
                  autoFocus={!githubReady}
                  required
                  autoComplete="current-password"
                  className="mt-1 w-full rounded-sm border border-rule bg-[var(--bg)] px-2 py-1.5 font-sans text-sm focus:border-[var(--accent-warm)] focus:outline-none"
                />
              </label>
              <button
                type="submit"
                className="w-full rounded-sm border border-[var(--accent-warm)] bg-[var(--accent-warm)] px-3 py-1.5 font-sans text-sm font-semibold !text-fg transition-opacity hover:opacity-90"
              >
                Sign in
              </button>
            </form>
          ) : null}
        </div>
      )}
    </div>
  );
}
