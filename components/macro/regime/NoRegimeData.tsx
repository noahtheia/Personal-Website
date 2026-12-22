// The calm empty state for the Signals pages: before the regime engine's
// first official month (no data/regime-now.json), or when the files exist but
// could not be read.

import Link from "next/link";
import { fmtMonth } from "@/lib/regime/labels";

const CONTEXT_PAGES = [
  { href: "/analytics/macro/recession", label: "Recession risk" },
  { href: "/analytics/macro/policy", label: "Policy stance" },
  { href: "/analytics/macro/commodities", label: "Commodities" },
  { href: "/analytics/macro/valuation", label: "Valuation" },
];

/** What each secondary regime file feeds, for the notice when it fails its checks. */
const FILE_FEEDS: Record<string, string> = {
  history: "the histories and charts (regime ribbon, score histories, forecast and gap charts)",
  record: "the test record: grade evidence, call episodes, placebo tests, power, data depth and splices",
  log: "the live log",
};

/**
 * A calm notice for a regime file that exists but failed its checks while
 * this month's output (regime-now.json) is fine: it names the file and what
 * is hidden because of it, so a missing figure never reads as a measurement
 * that was never made. The validation message folds behind a tap.
 */
export function RegimeFilesNotice({ problems, className = "" }: { problems: { key: string; file: string; reason: string }[]; className?: string }) {
  if (!problems.length) return null;
  const files = problems.map((p) => p.file);
  const one = problems.length === 1;
  return (
    <div role="status" className={`rounded-sm border border-rule border-l-4 border-l-rule-strong bg-surface px-3 py-2 text-[12px] leading-relaxed text-fg-soft ${className}`}>
      <p>
        <span className="font-semibold text-fg">
          {files.join(" and ")} failed {one ? "its" : "their"} checks for this build.
        </span>{" "}
        Figures that depend on {one ? "it" : "them"} are hidden: {problems.map((p) => FILE_FEEDS[p.key] ?? p.file).join("; ")}. Everything else on
        this page reads from files that passed, and the verdict is unaffected.
      </p>
      <details className="mt-1 text-[11px] text-muted">
        <summary className="cursor-pointer select-none hover:text-fg-soft">What failed</summary>
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          {problems.map((p) => (
            <li key={p.file} className="break-words">
              {p.file}: {p.reason}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

export function NoRegimeData({ problems = [], firstMonth = "2026-12" }: { problems?: string[]; firstMonth?: string }) {
  const unreadable = problems.length > 0;
  return (
    <section className="rounded-sm border border-rule bg-surface p-5 sm:p-6">
      <h2 className="font-display text-xl font-semibold text-fg">
        {unreadable ? "The regime files could not be read for this build" : "The regime engine has not produced its first official month yet"}
      </h2>
      <p className="mt-2 max-w-[40rem] text-[14px] leading-relaxed text-fg-soft">
        {unreadable
          ? "The last good month will be back once the files pass validation again. Nothing here is a call until then."
          : `The first official decision month is ${fmtMonth(firstMonth)}, written once its data are published in early January. Until then there are no calls, no regime reading and no record to show.`}
      </p>
      <p className="mt-3 text-[12px] text-muted">
        Context pages in the meantime:{" "}
        {CONTEXT_PAGES.map((p, i) => (
          <span key={p.href}>
            {i ? " · " : ""}
            <Link href={p.href} className="underline decoration-dotted underline-offset-2 !text-fg-soft hover:!text-fg">
              {p.label}
            </Link>
          </span>
        ))}
      </p>
      {unreadable ? (
        <details className="mt-3 text-[11px] text-muted">
          <summary className="cursor-pointer select-none hover:text-fg-soft">What failed</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
