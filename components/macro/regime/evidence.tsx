// Shared pieces for the Signals click-in pages (spec 7.2): the one-paragraph
// intro every page opens with, an "on this page" line, a table that becomes a
// list on phones, a key-facts grid, pass/fail check lines (ink glyph plus a
// word, never colour alone) and a small diverging z bar. Server components.

import Link from "next/link";
import type { ReactNode } from "react";
import { SIGNALS_ROUTES } from "@/lib/regime/labels";

/**
 * What the page shows and how it feeds the takeaways, in one paragraph, with
 * an optional "On this page" line of anchors below it.
 */
export function PageIntro({ shows, feeds, sections = [] }: { shows: ReactNode; feeds: ReactNode; sections?: { id: string; label: string }[] }) {
  return (
    <div className="mt-4 rounded-sm border border-rule bg-surface p-4 sm:p-5">
      <p className="max-w-[48rem] text-[14px] leading-relaxed text-fg-soft">
        <span className="font-semibold text-fg">What this page shows. </span>
        {shows} <span className="font-semibold text-fg">How it feeds the takeaways. </span>
        {feeds}
      </p>
      {sections.length ? (
        <nav aria-label="On this page" className="mt-3 border-t border-rule pt-2.5 text-[12px] leading-relaxed text-muted">
          <span className="mr-1">On this page:</span>
          {sections.map((s, i) => (
            <span key={s.id}>
              {i ? <span className="mx-1.5 text-rule-strong">·</span> : null}{" "}
              <a href={`#${s.id}`} className="whitespace-nowrap !text-fg-soft underline decoration-dotted underline-offset-2 hover:!text-fg">
                {s.label}
              </a>
            </span>
          ))}
        </nav>
      ) : null}
    </div>
  );
}

/** A titled block on a click-in page; the native card look, without the chart frame. */
export function Block({
  id,
  title,
  meta,
  children,
  caption,
  className = "mt-8",
}: {
  id?: string;
  title: string;
  meta?: ReactNode;
  children: ReactNode;
  caption?: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-title` : undefined} className={`scroll-mt-16 rounded-sm border border-rule bg-surface p-4 sm:p-5 ${className}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-rule pb-3">
        <h2 id={id ? `${id}-title` : undefined} className="font-display text-lg font-semibold text-fg">
          {title}
        </h2>
        {meta ? <div className="text-[11px] font-medium uppercase tracking-wider text-muted">{meta}</div> : null}
      </div>
      <div className="mt-4">{children}</div>
      {caption ? <div className="mt-4 space-y-2 border-t border-rule pt-3 text-[11px] leading-relaxed text-muted">{caption}</div> : null}
    </section>
  );
}

/** A label–value grid of key facts. Values are ink; labels muted. */
export function KeyFacts({ items, className = "" }: { items: { label: string; value: ReactNode; note?: ReactNode }[]; className?: string }) {
  return (
    <dl className={`grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-4 ${className}`}>
      {items.map((it) => (
        <div key={it.label} className="min-w-0">
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">{it.label}</dt>
          <dd className="mt-0.5 text-[15px] font-semibold text-fg">{it.value}</dd>
          {it.note ? <dd className="text-[11px] leading-snug text-muted">{it.note}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

/** A pass/fail glyph in ink: a check or a cross, with the word beside it carrying the meaning. */
export function CheckGlyph({ ok }: { ok: boolean | null }) {
  if (ok == null)
    return (
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="shrink-0">
        <path d="M2.5 6h7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  return ok ? (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="shrink-0">
      <path d="M2 6.4l2.6 2.6L10 3.4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ) : (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="shrink-0">
      <path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** One requirement and whether it is met: glyph, "Met"/"Not met"/"n/a", the rule, and the value. */
export function CheckLine({ ok, rule, value, status }: { ok: boolean | null; rule: ReactNode; value: ReactNode; /** Label when ok is null (default "n/a"). */ status?: string }) {
  return (
    <li className="grid grid-cols-[4.75rem_minmax(0,1fr)] gap-x-2 py-1.5 text-[12px] leading-snug">
      <span className={`inline-flex items-center gap-1 font-semibold ${ok ? "text-fg" : "text-muted"}`}>
        <CheckGlyph ok={ok} />
        {ok == null ? (status ?? "n/a") : ok ? "Met" : "Not met"}
      </span>
      <span className="min-w-0 text-fg-soft">
        {rule}
        <span className="block text-[11px] text-muted">{value}</span>
      </span>
    </li>
  );
}

/**
 * A small diverging bar for a z value on a fixed −3..+3 scale, centred at zero.
 * Decorative: the value is always printed beside it.
 */
export function ZBar({ z, className = "" }: { z: number; className?: string }) {
  const v = Math.max(-3, Math.min(3, z));
  const w = (Math.abs(v) / 3) * 50;
  return (
    <span aria-hidden className={`relative inline-block h-2 w-16 rounded-sm bg-bg ${className}`}>
      <span className="absolute inset-y-[-2px] left-1/2 w-px bg-rule-strong" />
      <span className="absolute inset-y-0 rounded-sm bg-fg-soft" style={{ width: `${w}%`, left: v >= 0 ? "50%" : `${50 - w}%` }} />
    </span>
  );
}

export type Column<R> = {
  key: string;
  label: ReactNode;
  render: (row: R) => ReactNode;
  align?: "left" | "right";
  /** On phones: "title" leads the row's card, "hide" drops the cell, default shows "label: value". */
  phone?: "title" | "hide" | "full";
  /** Extra classes for the desktop cell. */
  className?: string;
};

/**
 * A table on wider screens and a list of cards on phones (spec 7.5: tables
 * become lists). Group rows insert a heading row (table) or a heading (list).
 */
export function ResponsiveTable<R>({
  columns,
  rows,
  rowKey,
  caption,
  groupOf,
  breakpoint = "md",
  dense = false,
}: {
  columns: Column<R>[];
  rows: R[];
  rowKey: (row: R) => string;
  caption?: string;
  /** Rows sharing a group label are headed by it, in order of first appearance. */
  groupOf?: (row: R) => string;
  breakpoint?: "md" | "lg";
  dense?: boolean;
}) {
  const showTable = breakpoint === "lg" ? "hidden lg:block" : "hidden md:block";
  const showList = breakpoint === "lg" ? "lg:hidden" : "md:hidden";
  const groups: { label: string; rows: R[] }[] = [];
  for (const r of rows) {
    const g = groupOf ? groupOf(r) : "";
    const last = groups[groups.length - 1];
    if (last && last.label === g) last.rows.push(r);
    else groups.push({ label: g, rows: [r] });
  }
  const title = columns.find((c) => c.phone === "title");
  const pad = dense ? "py-1" : "py-1.5";
  return (
    <>
      <div className={`${showTable} overflow-x-auto`}>
        <table className="w-full border-collapse text-[12px]">
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead>
            <tr className="border-b border-rule-strong text-left text-[10px] uppercase tracking-wider text-muted">
              {columns.map((c) => (
                <th key={c.key} scope="col" className={`px-2 pb-1.5 font-semibold first:pl-0 last:pr-0 ${c.align === "right" ? "text-right" : ""}`}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <GroupRows key={g.label || "all"} label={g.label} span={columns.length}>
                {g.rows.map((r) => (
                  <tr key={rowKey(r)} className="border-b border-rule align-top last:border-0">
                    {columns.map((c) => {
                      const cell = `px-2 ${pad} first:pl-0 last:pr-0 ${c.align === "right" ? "text-right tabular-nums" : ""} ${c.className ?? "text-fg-soft"}`;
                      // The column that titles a row's card on phones heads its row here, so screen readers name the row with each cell.
                      return c === title ? (
                        <th key={c.key} scope="row" className={`${cell} font-normal ${c.align === "right" ? "" : "text-left"}`}>
                          {c.render(r)}
                        </th>
                      ) : (
                        <td key={c.key} className={cell}>
                          {c.render(r)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </GroupRows>
            ))}
          </tbody>
        </table>
      </div>
      <div className={showList}>
        {groups.map((g) => (
          <div key={g.label || "all"} className="mt-3 first:mt-0">
            {g.label ? <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">{g.label}</p> : null}
            <ul className="divide-y divide-rule border-y border-rule">
              {g.rows.map((r) => (
                <li key={rowKey(r)} className="py-2.5">
                  {title ? <div className="text-[13px] font-semibold text-fg">{title.render(r)}</div> : null}
                  <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
                    {columns
                      .filter((c) => c !== title && c.phone !== "hide")
                      .map((c) => (
                        <div key={c.key} className={`min-w-0 ${c.phone === "full" ? "col-span-2" : ""}`}>
                          <dt className="text-[10px] uppercase tracking-wider text-muted">{c.label}</dt>
                          <dd className="text-fg-soft">{c.render(r)}</dd>
                        </div>
                      ))}
                  </dl>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </>
  );
}

function GroupRows({ label, span, children }: { label: string; span: number; children: ReactNode }) {
  return (
    <>
      {label ? (
        <tr>
          <th colSpan={span} scope="colgroup" className="pb-1 pt-3 text-left text-[10px] font-semibold uppercase tracking-wider text-muted">
            {label}
          </th>
        </tr>
      ) : null}
      {children}
    </>
  );
}

/** "← Takeaways" and links to the sibling click-ins, for the foot of each page. */
export function ClickInFoot({ current }: { current: keyof typeof SIGNALS_ROUTES }) {
  const links: { key: keyof typeof SIGNALS_ROUTES; label: string }[] = [
    { key: "takeaways", label: "Takeaways" },
    { key: "regime", label: "Regime" },
    { key: "pricing", label: "Markets vs data" },
    { key: "assets", label: "Asset evidence" },
    { key: "method", label: "Method & record" },
  ];
  return (
    <nav aria-label="Signals pages" className="mt-10 border-t border-rule pt-4 text-[12px] text-muted">
      {links
        .filter((l) => l.key !== current)
        .map((l, i) => (
          <span key={l.key}>
            {i ? <span className="mx-1.5 text-rule-strong">·</span> : null}{" "}
            <Link href={SIGNALS_ROUTES[l.key]} className="font-medium !text-fg-soft hover:!text-fg">
              {l.key === "takeaways" ? <span aria-hidden>← </span> : null}
              {l.label}
            </Link>
          </span>
        ))}
    </nav>
  );
}
