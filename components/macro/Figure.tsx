// The framed figure every analytics chart sits in: a title, a subtitle line,
// the chart, and a caption for sources and method.

import type { SourceLine } from "@/lib/macro-pillars";

export function Figure({
  title,
  subtitle,
  caption,
  children,
  id,
  scrollMargin = "scroll-mt-6",
}: {
  title: string;
  subtitle?: string;
  caption?: React.ReactNode;
  children: React.ReactNode;
  id?: string;
  /** Scroll margin class for anchor links; pages with a sticky sub-nav pass a larger one ("scroll-mt-16"). */
  scrollMargin?: string;
}) {
  return (
    <figure id={id} className={`mt-8 ${scrollMargin} rounded-sm border border-rule bg-surface p-4 sm:p-5`}>
      <figcaption className="border-b border-rule pb-3">
        <div className="font-display text-lg font-semibold text-fg">{title}</div>
        {subtitle ? <div className="mt-1 text-[11px] font-medium uppercase tracking-wider text-muted">{subtitle}</div> : null}
      </figcaption>
      <div className="mt-4">{children}</div>
      {caption ? <figcaption className="mt-4 border-t border-rule pt-3 text-[11px] leading-relaxed text-muted">{caption}</figcaption> : null}
    </figure>
  );
}

export function SourceLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="underline decoration-dotted underline-offset-2 hover:text-fg-soft">
      {children}
    </a>
  );
}

/** One line per series a pillar reads, deduplicated by source and name. */
export function SourceList({ title = "Sources", lines, extra }: { title?: string; lines: SourceLine[]; extra?: React.ReactNode }) {
  return (
    <section className="mt-8 text-[11px] leading-relaxed text-muted">
      <h2 className="font-display text-base font-semibold text-fg">{title}</h2>
      <ul className="mt-3 space-y-1.5">
        {lines.map((line) => (
          <li key={`${line.source}-${line.name}`}>
            <span className="font-medium text-fg-soft">{line.name}.</span> <SourceLink href={line.sourceUrl}>{line.source}</SourceLink>
            {line.detail ? ` — ${line.detail}` : ""}
          </li>
        ))}
        {extra}
      </ul>
    </section>
  );
}
