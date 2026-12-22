// The main page's one-line honesty footer (amendment A4): tests run, passes,
// passes expected by chance, the smallest detectable effect, how often the
// system gate opens on pure noise against the level it is built for (A8-STAT-2,
// amendment A9; hidden without a calibration record), live months, and a link
// to the Method page, which holds the statistics-examined counter and the
// search accounting.

import Link from "next/link";
import { SIGNALS_ANCHORS, SIGNALS_ROUTES, fmtIc, fmtMean, fmtMonth, fmtPct } from "@/lib/regime/labels";

export type HonestyFooterProps = {
  tests: number;
  passes: number;
  expected: { mean: number; lo: number; hi: number };
  /** Smallest detectable IC for the pooled gate (view.mdeSummary), or null. */
  mde: number | null;
  liveMonths: number;
  /** First live month, "YYYY-MM". */
  liveSince: string;
  /** The record file's state (view.regimeFileState("record")): a failed file hides the detectable effect rather than leaving it unmeasured. */
  record?: "ok" | "missing" | "failed";
  /**
   * How often the system gate opened on pure-noise datasets in the null-size
   * calibration (rate, 0–1) and the level it is built to hold (design, 0–1, or
   * null), from view.systemGateNoise; null hides the item.
   */
  gateNoise?: { rate: number; design: number | null } | null;
};

/** A rate 0–1 as a percent with one decimal, a whole number without it ("3.4%", "1%"). */
function ratePct(x: number): string {
  const v = Math.round(x * 1000) / 10;
  return fmtPct(v, Number.isInteger(v) ? 0 : 1);
}

export function HonestyFooter({ tests, passes, expected, mde, liveMonths, liveSince, record = "ok", gateNoise = null }: HonestyFooterProps) {
  return (
    <p className="text-[12px] leading-relaxed text-muted">
      <span className="font-medium text-fg-soft">Honesty check: </span>
      {tests} tests, {passes} pass, about {fmtMean(expected.mean)} would by chance
      <span className="mx-1.5 text-rule-strong">·</span>
      {mde != null ? (
        <>effects smaller than IC {fmtIc(mde)} can&rsquo;t be detected yet</>
      ) : record === "failed" ? (
        "detectable effect hidden: the record file failed its checks this build"
      ) : (
        "detectable effect not yet measured"
      )}
      {gateNoise ? (
        <>
          <span className="mx-1.5 text-rule-strong">·</span>
          <Link href={SIGNALS_ANCHORS.methodCalibration} className="!text-muted underline decoration-dotted underline-offset-2 hover:!text-fg-soft">
            the gate opens on {ratePct(gateNoise.rate)} of pure-noise datasets
          </Link>
          {gateNoise.design != null ? <>; designed for {ratePct(gateNoise.design)}</> : null}
        </>
      ) : null}
      <span className="mx-1.5 text-rule-strong">·</span>
      live record {liveMonths} {liveMonths === 1 ? "month" : "months"} (since {fmtMonth(liveSince)})
      <span className="mx-1.5 text-rule-strong">·</span>
      <Link href={SIGNALS_ROUTES.method} className="whitespace-nowrap font-medium !text-fg-soft hover:!text-fg">
        Method &amp; record <span aria-hidden>→</span>
      </Link>
    </p>
  );
}
