"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Sub-tabs of /analytics. Add an entry here (and a matching route under
// app/analytics/) to give a new section its own page in the sidebar.
const SECTIONS: { href: string; label: string; detail: string }[] = [
  { href: "/analytics/macro", label: "Macro", detail: "Inflation · rates · labor" },
  { href: "/analytics/gold", label: "Gold", detail: "In progress" },
];

export function AnalyticsSidebar() {
  const pathname = usePathname() ?? "";
  return (
    <aside className="lg:sticky lg:top-6 lg:self-start">
      <nav aria-label="Analytics sections" className="rounded-sm border border-rule bg-surface">
        <div className="hidden border-b border-rule px-4 py-3 lg:block">
          <p className="font-display text-sm font-semibold tracking-tight text-fg">Analytics</p>
        </div>
        <ul className="flex lg:block lg:py-2">
          {SECTIONS.map((section) => {
            const active = pathname === section.href || pathname.startsWith(section.href + "/");
            return (
              <li key={section.href} className="flex-1 lg:flex-none">
                <Link
                  href={section.href}
                  aria-current={active ? "page" : undefined}
                  className={`block border-b-2 px-4 py-2.5 no-underline transition-colors hover:no-underline lg:border-b-0 lg:border-l-2 lg:py-2 ${
                    active
                      ? "border-accent-warm bg-bg !text-fg"
                      : "border-transparent !text-fg-soft hover:border-rule-strong hover:bg-bg hover:!text-fg"
                  }`}
                >
                  <span className={`block text-sm ${active ? "font-semibold" : "font-medium"}`}>
                    {section.label}
                  </span>
                  <span className="mt-0.5 hidden text-[10px] uppercase tracking-wider text-muted lg:block">
                    {section.detail}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}
