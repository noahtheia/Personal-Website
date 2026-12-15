"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function ProfileTabs({ slug }: { slug: string }) {
  const pathname = usePathname() ?? "";
  const base = `/analytics/gold/miners/${slug}`;
  const tabs = [
    { href: base, label: "Overview" },
    { href: `${base}/model`, label: "Model" },
    { href: `${base}/management`, label: "Management" },
  ];
  return (
    <nav aria-label="Company sections" className="flex gap-1 border-b border-rule">
      {tabs.map((t) => {
        const active = pathname === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-[13px] no-underline hover:no-underline ${
              active ? "border-accent-warm font-semibold !text-fg" : "border-transparent !text-fg-soft hover:border-rule-strong hover:!text-fg"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
