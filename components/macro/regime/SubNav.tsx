"use client";

// The Signals section's sub-navigation (spec 7.1): Takeaways · Regime ·
// Markets vs data · Asset evidence · Method & record. Sticky on desktop,
// wrapping chips on phones; the active chip follows the route.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { SIGNALS_NAV } from "@/lib/regime/labels";

function isActive(pathname: string, href: string, exact: boolean): boolean {
  return pathname === href || (!exact && pathname.startsWith(`${href}/`));
}

export function SubNav({ className = "" }: { className?: string }) {
  const pathname = usePathname() ?? "";
  const list = useRef<HTMLUListElement>(null);
  // On phones the chips scroll sideways: bring the active one into view (horizontally only, so the page does not jump).
  useEffect(() => {
    const ul = list.current;
    const active = ul?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!ul || !active || ul.scrollWidth <= ul.clientWidth) return;
    ul.scrollLeft = Math.max(0, active.offsetLeft - (ul.clientWidth - active.offsetWidth) / 2);
  }, [pathname]);
  return (
    <nav aria-label="Signals sections" className={`z-20 -mx-1 bg-bg px-1 py-2 lg:sticky lg:top-0 ${className}`}>
      <ul ref={list} className="relative -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] sm:flex-wrap sm:overflow-visible [&::-webkit-scrollbar]:hidden">
        {SIGNALS_NAV.map((item) => {
          const active = isActive(pathname, item.href, item.exact);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`block whitespace-nowrap rounded-full border px-3 py-1 text-[12px] no-underline transition-colors hover:no-underline ${
                  active ? "border-fg bg-fg font-semibold !text-surface" : "border-rule bg-surface !text-fg-soft hover:border-rule-strong hover:!text-fg"
                }`}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
