// Small shared pieces for the Signals pages: evidence tags (tested calls look
// different from facts and context), section headings, the "How to read this"
// disclosure and a colour key. Server components, no state.

import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Evidence tags. The look carries how much a statement has earned:
 * - "call": a tested, graded call (solid ink);
 * - "tested": a tested result that passed (ink outline);
 * - "grade": a grade word (ink outline, normal weight);
 * - "status": change since last month (neutral outline);
 * - "context": a fact or descriptive reading, not a tested claim (dashed, muted);
 * - "watch": a Watch item, "not a call" (dashed, muted).
 */
export type TagKind = "call" | "tested" | "grade" | "status" | "context" | "watch";

const TAG_CLASS: Record<TagKind, string> = {
  call: "bg-fg text-surface border border-fg",
  tested: "border border-fg-soft text-fg",
  grade: "border border-rule-strong text-fg",
  status: "border border-rule text-fg-soft bg-bg",
  context: "border border-dashed border-rule-strong text-muted",
  watch: "border border-dashed border-rule-strong text-muted",
};

export function Tag({ kind, children, className = "" }: { kind: TagKind; children: ReactNode; className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-sm px-1.5 py-px text-[10px] font-semibold uppercase leading-4 tracking-wider ${TAG_CLASS[kind]} ${className}`}
    >
      {kind === "tested" ? <CheckMark /> : null}
      {children}
    </span>
  );
}

/** A small check glyph for tested-and-passed tags (ink, not a status colour). */
function CheckMark() {
  return (
    <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden className="shrink-0">
      <path d="M1.5 5.3l2.2 2.2 4.8-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A section heading: title, optional one-line meta to the right, optional subtitle below. */
export function SectionHead({ id, title, meta, sub }: { id?: string; title: string; meta?: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 id={id} className="font-display text-xl font-semibold text-fg">
        {title}
      </h2>
      {meta ? <div className="text-[12px] text-muted">{meta}</div> : null}
      {sub ? <p className="w-full text-[12px] leading-relaxed text-muted">{sub}</p> : null}
    </div>
  );
}

/**
 * The "How to read this" disclosure for longer captions (spec 7.4); opens on tap.
 * summaryClassName replaces the summary's size and colour (a larger tap target
 * where the disclosure is a list, not a caption).
 */
export function HowToRead({
  children,
  label = "How to read this",
  className = "",
  summaryClassName = "text-[11px] text-muted hover:text-fg-soft",
}: {
  children: ReactNode;
  label?: string;
  className?: string;
  summaryClassName?: string;
}) {
  return (
    <details className={`group text-[12px] ${className}`}>
      <summary className={`inline-flex cursor-pointer select-none list-none items-center gap-1 font-medium [&::-webkit-details-marker]:hidden ${summaryClassName}`}>
        <span aria-hidden className="inline-block transition-transform group-open:rotate-90">
          ›
        </span>
        {label}
      </summary>
      <div className="mt-2 max-w-[44rem] space-y-2 leading-relaxed text-fg-soft">{children}</div>
    </details>
  );
}

/** A colour key square beside a label (identity never rides on text colour). */
export function Swatch({ color, className = "" }: { color: string; className?: string }) {
  return <span aria-hidden className={`inline-block h-2.5 w-2.5 shrink-0 rounded-[2px] ${className}`} style={{ background: color }} />;
}

/** A muted "label: value" pair used in fact lines. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span>
      <span className="text-muted">{label} </span>
      <span className="text-fg">{children}</span>
    </span>
  );
}

/** Joins inline items with a muted middle dot. */
export function Dots({ items }: { items: ReactNode[] }) {
  return (
    <>
      {items.map((item, i) => (
        <span key={i}>
          {i ? <span className="mx-1.5 text-rule-strong">·</span> : null}
          {item}
        </span>
      ))}
    </>
  );
}

/** The arrow link used at the end of a card or tile. */
export function OpenLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="whitespace-nowrap text-[12px] font-medium !text-fg-soft hover:!text-fg">
      {children} <span aria-hidden>→</span>
    </Link>
  );
}
