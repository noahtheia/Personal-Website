"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { site } from "@/lib/site";

export function Header() {
  return (
    <header className="flex flex-col gap-4 border-b border-rule pb-5 sm:flex-row sm:items-baseline sm:justify-between">
      <Link
        href="/"
        className="font-display text-lg font-semibold tracking-tight !text-fg no-underline transition-colors hover:!text-accent"
      >
        {site.brand}
      </Link>
      <nav
        aria-label="Primary"
        className="flex flex-wrap items-center gap-x-5 gap-y-2 font-sans text-sm"
      >
        {site.nav.map((item) => (
          <NavLink key={item.href} href={item.href}>
            {item.label}
          </NavLink>
        ))}
        {process.env.NODE_ENV === "development" ? (
          <NavLink href="/admin">Admin</NavLink>
        ) : null}
      </nav>
    </header>
  );
}

function NavLink({ href, children }: { href: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const active = pathname === href || pathname?.startsWith(href + "/");
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`no-underline underline-offset-4 transition-colors hover:!text-accent ${
        active
          ? "!text-fg underline decoration-[var(--accent-warm)] decoration-2"
          : "!text-muted"
      }`}
    >
      {children}
    </Link>
  );
}
