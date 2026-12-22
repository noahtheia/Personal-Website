// A fund's own pages, as a chip row under its header (the Signals sub-nav's chips): the NAV tracker and,
// for a fund that has one, its return model.

import Link from "next/link";

export type FundPage = "tracker" | "returns";

export function FundSubNav({ slug, name, active, className = "" }: { slug: string; name: string; active: FundPage; className?: string }) {
  const items: { id: FundPage; href: string; label: string }[] = [
    { id: "tracker", href: `/analytics/nav/${slug}`, label: "NAV tracker" },
    { id: "returns", href: `/analytics/nav/${slug}/returns`, label: "Return model" },
  ];
  return (
    <nav aria-label={`${name} pages`} className={`-mx-1 px-1 py-2 ${className}`}>
      <ul className="flex flex-wrap gap-1.5">
        {items.map((item) => {
          const on = item.id === active;
          return (
            <li key={item.id}>
              <Link
                href={item.href}
                aria-current={on ? "page" : undefined}
                className={`block whitespace-nowrap rounded-full border px-3 py-1.5 text-[12px] no-underline transition-colors hover:no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  on ? "border-fg bg-fg font-semibold !text-surface" : "border-rule bg-surface !text-fg-soft hover:border-rule-strong hover:!text-fg"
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
