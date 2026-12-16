"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { MARKETS, assetWords, inMarket, money, multiple, num, pct, usdM, type CompsRow, type Market, type Tier } from "@/lib/gold-miners";

type SortKey =
  | "name"
  | "marketCap"
  | "enterpriseValue"
  | "netCash"
  | "production2026"
  | "aisc2026"
  | "reservesMoz"
  | "evPerReserveOz"
  | "evPerResourceOz"
  | "navPerShare"
  | "priceToNav"
  | "fcfYield2027"
  | "fcfYield2028"
  | "fcfYield2029"
  | "roic4y"
  | "tsr3y"
  | "mgmtScore";

const COLUMNS: { key: SortKey; label: string; title: string; align?: "left" }[] = [
  { key: "marketCap", label: "Mkt cap", title: "Share price x diluted shares, US$" },
  { key: "enterpriseValue", label: "EV", title: "Market cap + debt - cash - listed investments" },
  { key: "netCash", label: "Net cash", title: "Cash less debt at the latest balance sheet" },
  { key: "production2026", label: "2026E koz", title: "Attributable gold, midpoint of 2026 guidance (gold-equivalent ounces for royalty companies)" },
  { key: "aisc2026", label: "2026E AISC", title: "Midpoint of 2026 AISC guidance, US$/oz (cash cost per gold-equivalent ounce for royalty companies)" },
  { key: "reservesMoz", label: "Reserves", title: "Attributable proven and probable gold, Moz (gold-equivalent where a royalty company reports it)" },
  { key: "evPerReserveOz", label: "EV / rsv oz", title: "Enterprise value per reserve ounce, US$" },
  { key: "evPerResourceOz", label: "EV / res oz", title: "Enterprise value per resource ounce (measured, indicated and inferred, reserves included), US$: the usual yardstick for explorers and developers" },
  { key: "navPerShare", label: "NAV / sh", title: "Model NAV per diluted share at spot gold, US$" },
  { key: "priceToNav", label: "P / NAV", title: "Share price (US$) over model NAV per share" },
  { key: "fcfYield2027", label: "FCF yld 27", title: "Model 2027 free cash flow at spot gold over market cap" },
  { key: "fcfYield2028", label: "FCF yld 28", title: "Model 2028 free cash flow at spot gold over market cap" },
  { key: "fcfYield2029", label: "FCF yld 29", title: "Model 2029 free cash flow at spot gold over market cap" },
  { key: "roic4y", label: "ROIC 4y", title: "After-tax operating profit over invested capital, last four reported fiscal years taken together" },
  { key: "tsr3y", label: "TSR 3y", title: "Total shareholder return over three years, annualized, US$, dividends reinvested" },
  { key: "mgmtScore", label: "Mgmt", title: "Management score, 1 to 10: 10 is Warren Buffett, 1 is Sam Bankman-Fried; see Management scores" },
];

const TIERS: (Tier | "All")[] = ["All", "Senior", "Mid-tier", "Junior", "Developer", "Royalty"];
const TIER_LABEL: Record<Tier | "All", string> = {
  All: "All",
  Senior: "Seniors",
  "Mid-tier": "Mid-tiers",
  Junior: "Juniors",
  Developer: "Developers",
  Royalty: "Royalty & streaming",
};

function cell(row: CompsRow, key: SortKey): string {
  switch (key) {
    case "marketCap":
    case "enterpriseValue":
    case "netCash":
      return usdM(row[key]);
    case "production2026":
      return num(row.production2026);
    case "aisc2026":
      return row.aisc2026 ? `$${num(row.aisc2026)}` : "—";
    case "reservesMoz":
      return num(row.reservesMoz, 1);
    case "evPerReserveOz":
    case "evPerResourceOz":
      return row[key] != null ? `$${num(row[key])}` : "—";
    case "navPerShare":
      return row.navPerShare != null ? num(row.navPerShare, 2) : "—";
    case "priceToNav":
      return multiple(row.priceToNav);
    case "fcfYield2027":
    case "fcfYield2028":
    case "fcfYield2029":
    case "roic4y":
    case "tsr3y":
      return pct(row[key]);
    case "mgmtScore":
      return row.mgmtScore != null ? row.mgmtScore.toFixed(1) : "—";
    default:
      return "";
  }
}

const P_NAV_MAX = 3;

export function CompsTable({ rows }: { rows: CompsRow[] }) {
  const router = useRouter();
  const [tier, setTier] = useState<Tier | "All">("All");
  const [market, setMarket] = useState<Market>("All");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "marketCap", dir: -1 });

  // Search and the listing filter narrow the rows the tier chips count.
  const pool = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inMarket(r, market)) return false;
      if (!q) return true;
      return [r.name, r.ticker, r.usListing ?? "", r.canadaListing ?? "", ...r.countries].some((t) => t.toLowerCase().includes(q));
    });
  }, [rows, market, query]);

  const shown = useMemo(() => {
    const list = pool.filter((r) => tier === "All" || r.tier === tier);
    const value = (r: CompsRow) => (sort.key === "name" ? r.name : r[sort.key]);
    return [...list].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1; // blanks last either way
      if (vb == null) return -1;
      if (typeof va === "string" && typeof vb === "string") return va.localeCompare(vb) * sort.dir;
      return ((va as number) - (vb as number)) * sort.dir;
    });
  }, [pool, tier, sort]);

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "name" ? 1 : -1 }));

  const arrow = (key: SortKey) => (sort.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : "");
  const ariaSort = (key: SortKey) => (sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none");

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
      <div role="group" aria-label="Filter by size" className="flex flex-wrap items-center gap-1.5">
        {TIERS.map((t) => {
          const count = t === "All" ? pool.length : pool.filter((r) => r.tier === t).length;
          if (!count && t !== "All" && tier !== t) return null;
          return (
            <button
              key={t}
              type="button"
              aria-pressed={tier === t}
              onClick={() => setTier(t)}
              className={`rounded-sm border px-2.5 py-1 text-[11px] ${
                tier === t ? "border-fg bg-fg text-bg" : "border-rule bg-surface text-fg-soft hover:border-rule-strong hover:text-fg"
              }`}
            >
              {TIER_LABEL[t]}
              <span className={`ml-1.5 tabular-nums ${tier === t ? "opacity-70" : "text-muted"}`}>{count}</span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <div role="group" aria-label="Filter by listing" className="flex items-center">
          {MARKETS.map((m, i) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={market === m.id}
              onClick={() => setMarket(m.id)}
              title={m.title}
              className={`border px-2.5 py-1 text-[11px] ${i ? "-ml-px" : "rounded-l-sm"} ${i === MARKETS.length - 1 ? "rounded-r-sm" : ""} ${
                market === m.id ? "relative z-10 border-fg bg-fg text-bg" : "border-rule bg-surface text-fg-soft hover:text-fg"
              }`}
            >
              {m.label}
              {m.id !== "All" ? (
                <span className={`ml-1.5 tabular-nums ${market === m.id ? "opacity-70" : "text-muted"}`}>
                  {rows.filter((r) => inMarket(r, m.id)).length}
                </span>
              ) : null}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, ticker, country"
          aria-label="Search companies by name, ticker or country"
          className="w-52 rounded-sm border border-rule bg-surface px-2 py-1 text-[12px] text-fg placeholder:text-muted focus:border-rule-strong focus:outline-none"
        />
      </div>
      </div>

      <div className="mt-3 overflow-x-auto rounded-sm border border-rule">
        <table className="w-full min-w-[93rem] border-collapse text-[12px] tabular-nums">
          <thead>
            <tr className="border-b border-rule bg-bg text-[10px] uppercase tracking-wider text-muted">
              <th
                scope="col"
                aria-sort={ariaSort("name")}
                className="sticky left-0 z-10 bg-bg px-3 py-2 text-left font-semibold"
              >
                <button type="button" onClick={() => toggleSort("name")} className="uppercase tracking-wider hover:text-fg">
                  Company{arrow("name")}
                </button>
              </th>
              <th scope="col" className="px-2 py-2 text-left font-semibold">
                Price
              </th>
              {COLUMNS.map((c) => (
                <th key={c.key} scope="col" aria-sort={ariaSort(c.key)} title={c.title} className="px-2 py-2 text-right font-semibold">
                  <button type="button" onClick={() => toggleSort(c.key)} className="uppercase tracking-wider hover:text-fg">
                    {c.label}
                    {arrow(c.key)}
                  </button>
                </th>
              ))}
              <th scope="col" className="px-3 py-2 text-left font-semibold">
                Where
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const href = `/analytics/gold/miners/${r.slug}`;
              const pNav = r.priceToNav;
              return (
                <tr
                  key={r.slug}
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest("a")) return;
                    router.push(href);
                  }}
                  className="group cursor-pointer border-b border-rule last:border-b-0 hover:bg-bg"
                >
                  <th scope="row" className="sticky left-0 z-10 bg-surface px-3 py-2 text-left font-normal group-hover:bg-bg">
                    <Link href={href} className="font-semibold text-fg no-underline hover:underline">
                      {r.name}
                    </Link>
                    <span className="ml-1.5 text-[10px] text-muted">{(market === "TSX" || market === "TSXV" ? r.canadaListing : null) ?? r.usListing ?? r.canadaListing ?? `${r.exchange}: ${r.ticker}`}</span>
                    <span className="block text-[10px] text-muted">
                      {r.tier} · {r.producingMines} producing of {r.mines}
                      {r.tier === "Royalty" ? ` ${assetWords(r.tier).many}` : ""}
                    </span>
                  </th>
                  <td className="whitespace-nowrap px-2 py-2 text-left text-fg-soft">{money(r.price, r.priceCurrency)}</td>
                  {COLUMNS.map((c) =>
                    c.key === "priceToNav" ? (
                      <td key={c.key} className="px-2 py-2 text-right">
                        <span className="inline-flex items-center gap-1.5">
                          <span aria-hidden className="relative hidden h-1.5 w-12 rounded-sm bg-rule sm:inline-block">
                            {pNav != null ? (
                              <span
                                className="absolute inset-y-0 left-0 rounded-sm bg-fg-soft"
                                style={{ width: `${Math.min(1, pNav / P_NAV_MAX) * 100}%` }}
                              />
                            ) : null}
                            <span className="absolute inset-y-[-2px] w-px bg-fg" style={{ left: `${100 / P_NAV_MAX}%` }} />
                          </span>
                          <span className="w-11 text-right font-semibold text-fg">{cell(r, c.key)}</span>
                        </span>
                      </td>
                    ) : (
                      <td key={c.key} className={`whitespace-nowrap px-2 py-2 text-right ${c.key === "netCash" && (r.netCash ?? 0) < 0 ? "text-fg-soft" : "text-fg"}`}>
                        {cell(r, c.key)}
                      </td>
                    ),
                  )}
                  <td className="px-3 py-2 text-left text-[11px] text-fg-soft">{r.countries.slice(0, 3).join(", ")}</td>
                </tr>
              );
            })}
            {!shown.length ? (
              <tr>
                <td colSpan={COLUMNS.length + 3} className="px-3 py-6 text-center text-[12px] text-muted">
                  No company matches. Clear the search or filters.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[10px] text-muted">
        {shown.length} of {rows.length} companies · click a column to sort · click a company for its profile · the P / NAV bar marks 1.0×
      </p>
    </div>
  );
}
