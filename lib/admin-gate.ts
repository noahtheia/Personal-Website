export const ADMIN_GITHUB_LOGIN = (process.env.ADMIN_GITHUB_LOGIN || "noahtheia").toLowerCase();

export function isAdminLoginPath(pathname: string): boolean {
  return (
    pathname === "/admin/login" ||
    pathname.startsWith("/api/admin/auth/login") ||
    pathname.startsWith("/api/admin/auth/github") ||
    pathname.startsWith("/api/admin/auth/logout")
  );
}

export function isAdminPage(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

export function isAdminApi(pathname: string): boolean {
  return pathname.startsWith("/api/admin/") || pathname.startsWith("/api/cron/farmland");
}

export function isProtectedPath(pathname: string): boolean {
  if (isAdminLoginPath(pathname)) return false;
  return isAdminPage(pathname) || isAdminApi(pathname);
}

export function githubLoginAllowed(login: string | null | undefined): boolean {
  return (login ?? "").toLowerCase() === ADMIN_GITHUB_LOGIN;
}
