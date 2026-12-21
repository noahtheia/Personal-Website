"use client";

import Link from "next/link";
import { Fragment } from "react";
import { usePathname } from "next/navigation";

// Sub-tabs of /analytics. Add an entry here (and a matching route under
// app/analytics/) to give a new section its own page in the sidebar. A section
// can list `pages` of its own; they show under it on wide screens and as a
// second row of tabs on phones while the section is open.
type Page = { href: string; label: string; exact?: boolean; /** Starts a labeled group in the list. */ heading?: string };
type Section = { href: string; label: string; detail: string; pages?: Page[] };
const SECTIONS: Section[] = [
  {
    href: "/analytics/macro",
    label: "Macro",
    detail: "Eight indexes · recession risk · policy · markets vs macro",
    pages: [
      { href: "/analytics/macro", label: "Overview", exact: true },
      { href: "/analytics/macro/growth", label: "Growth" },
      { href: "/analytics/macro/labor", label: "Labor" },
      { href: "/analytics/macro/consumer", label: "Consumer" },
      { href: "/analytics/macro/housing", label: "Housing" },
      { href: "/analytics/macro/inflation", label: "Inflation" },
      { href: "/analytics/macro/liquidity", label: "Liquidity" },
      { href: "/analytics/macro/financial-conditions", label: "Financial conditions" },
      { href: "/analytics/macro/fiscal", label: "Fiscal" },
      { href: "/analytics/macro/recession", label: "Recession risk", heading: "Signals" },
      { href: "/analytics/macro/policy", label: "Policy stance" },
      { href: "/analytics/macro/commodities", label: "Commodities" },
      { href: "/analytics/macro/valuation", label: "Valuation" },
      { href: "/analytics/macro/analogs", label: "What happened next" },
      { href: "/analytics/macro/markets", label: "Markets vs macro" },
      { href: "/analytics/macro/track-record", label: "Signal track record" },
      { href: "/analytics/macro/data", label: "Data status", heading: "About the data" },
    ],
  },
  {
    href: "/analytics/gold",
    label: "Gold",
    detail: "Central banks · miners · market · macro drivers · management",
    pages: [
      { href: "/analytics/gold", label: "Central banks", exact: true },
      { href: "/analytics/gold/miners", label: "Miners comps" },
      { href: "/analytics/gold/market", label: "Market analytics" },
      { href: "/analytics/gold/drivers", label: "Macro drivers" },
      { href: "/analytics/gold/management", label: "Management scores" },
    ],
  },
];

/** NAV trackers: one page per fund with data on file, passed in by the layout. */
function navSection(funds: NavFundLink[]): Section {
  return {
    href: "/analytics/nav",
    label: "NAV trackers",
    detail: "Private-market funds",
    pages: [{ href: "/analytics/nav", label: "All funds", exact: true }, ...funds.map((f) => ({ href: `/analytics/nav/${f.slug}`, label: f.label }))],
  };
}

export type NavFundLink = { slug: string; label: string };

const isActive = (pathname: string, href: string, exact = false) =>
  pathname === href || (!exact && pathname.startsWith(href + "/"));

function PageLinks({ pages, pathname, className }: { pages: Page[]; pathname: string; className: string }) {
  return (
    <ul className={className}>
      {pages.map((page) => {
        const active = isActive(pathname, page.href, page.exact);
        return (
          <Fragment key={page.href}>
            {page.heading ? (
              <>
                <li aria-hidden className="mx-1 my-1.5 w-px shrink-0 self-stretch bg-rule lg:hidden" />
                <li className="hidden px-2 pb-0.5 pt-2.5 text-[10px] font-semibold uppercase tracking-wider text-muted lg:block">{page.heading}</li>
              </>
            ) : null}
            <li>
              <Link
                href={page.href}
                aria-current={active ? "page" : undefined}
                className={`block whitespace-nowrap rounded-sm px-2 py-1 text-[13px] no-underline hover:no-underline ${
                  active ? "bg-bg font-semibold !text-fg" : "!text-fg-soft hover:bg-bg hover:!text-fg"
                }`}
              >
                {page.label}
              </Link>
            </li>
          </Fragment>
        );
      })}
    </ul>
  );
}

export function AnalyticsSidebar({ navFunds = [] }: { navFunds?: NavFundLink[] }) {
  const pathname = usePathname() ?? "";
  const sections = [...SECTIONS, navSection(navFunds)];
  const open = sections.find((s) => isActive(pathname, s.href) && s.pages);
  return (
    <aside className="min-w-0 lg:sticky lg:top-6 lg:self-start">
      <nav aria-label="Analytics sections" className="rounded-sm border border-rule bg-surface">
        <div className="hidden border-b border-rule px-4 py-3 lg:block">
          <p className="font-display text-sm font-semibold tracking-tight text-fg">Analytics</p>
        </div>
        <ul className="flex lg:block lg:py-2">
          {sections.map((section) => {
            const active = isActive(pathname, section.href);
            return (
              <li key={section.href} className="flex-1 lg:flex-none">
                <Link
                  href={section.href}
                  aria-current={active && pathname === section.href ? "page" : undefined}
                  className={`block border-b-2 px-4 py-2.5 no-underline transition-colors hover:no-underline lg:border-b-0 lg:border-l-2 lg:py-2 ${
                    active
                      ? "border-accent-warm bg-bg !text-fg"
                      : "border-transparent !text-fg-soft hover:border-rule-strong hover:bg-bg hover:!text-fg"
                  }`}
                >
                  <span className={`block whitespace-nowrap text-sm ${active ? "font-semibold" : "font-medium"}`}>
                    {section.label}
                  </span>
                  <span className="mt-0.5 hidden text-[10px] uppercase tracking-wider text-muted lg:block">
                    {section.detail}
                  </span>
                </Link>
                {section.pages ? (
                  <PageLinks
                    pages={section.pages}
                    pathname={pathname}
                    className="hidden space-y-0.5 py-1.5 pl-5 pr-2 lg:block"
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
        {open?.pages ? (
          <PageLinks
            pages={open.pages}
            pathname={pathname}
            className="flex gap-1 overflow-x-auto border-t border-rule px-2 py-1.5 lg:hidden"
          />
        ) : null}
      </nav>
    </aside>
  );
}
