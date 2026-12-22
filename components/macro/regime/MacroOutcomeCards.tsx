// Macro outcomes (spec 3.6, 7.1 items 4 and 7): recession onset and core
// inflation up, both within 12 months. A Supported outcome is a takeaway card
// (tested); one that does not beat its benchmark is a context line with its
// record, never a card.

import Link from "next/link";
import type { MacroOutcome, PricingRow } from "@/lib/regime/schema";
import type { MacroOutcomeId } from "@/lib/regime/types";
import { MACRO_BENCHMARK, MACRO_LABEL, SIGNALS_ANCHORS, fmtProb, fmtUnit, inflationDirWord, macroContextText, num } from "@/lib/regime/labels";
import { ConflictList } from "./CallCard";
import { Tag } from "./ui";

type Macro = { rec: MacroOutcome; inf: MacroOutcome };
const IDS: MacroOutcomeId[] = ["rec", "inf"];

/** A 0–100% track with the analog estimate (dot), its benchmark (tick) and the base rate (hollow tick). */
function OddsTrack({ o }: { o: MacroOutcome }) {
  const at = (p: number) => `${p * 100}%`;
  return (
    <div aria-hidden className="w-full max-w-[24rem]">
      <div className="relative h-5">
        <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-rule" />
        <div className="absolute top-1/2 h-4 w-px -translate-y-1/2 bg-muted" style={{ left: at(o.baseRate) }} />
        <div className="absolute top-1/2 h-4 w-0.5 -translate-x-1/2 -translate-y-1/2 bg-fg-soft" style={{ left: at(o.benchmark) }} />
        <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-fg" style={{ left: at(o.p) }} />
      </div>
      <div className="flex justify-between text-[10px] text-muted">
        <span>0%</span>
        <span>100%</span>
      </div>
    </div>
  );
}

type InflationDir = { p: number; word: "rising" | "flat" | "falling" };

/**
 * What agrees or conflicts with a macro takeaway, composed from other stored
 * readings (the matching "Markets vs data" row and, for inflation, the
 * regime's inflation direction). Each line restates a stored reading; none is
 * tested against the takeaway.
 */
export function macroAgreement(
  id: MacroOutcomeId,
  o: MacroOutcome,
  pricing: PricingRow[],
  inflationDir: InflationDir | null,
  /** False when the inflation-momentum axis's calibration slope is outside the band: its direction is then a word with no percentage (audit STATS-07). */
  inflationDirNumeric = true,
): string[] {
  const out: string[] = [];
  if (id === "inf") {
    const up = o.p >= 0.5; // the takeaway leans "higher" when the odds are at least even
    const row = pricing.find((r) => r.id === "inflation");
    if (row) {
      if (!row.flagged) out.push(`Neutral: the markets-vs-data gap on inflation, ${fmtUnit(row.gap, row.unit)}, is inside the flag bar`);
      else out.push(`${(row.gap > 0) === up ? "Agrees" : "Conflicts"}: markets price ${row.gap > 0 ? "hotter" : "cooler"} inflation than the data alone (gap ${fmtUnit(row.gap, row.unit)})`);
    }
    if (inflationDir) {
      const lead = inflationDir.word === "flat" ? "Neutral" : (inflationDir.word === "rising") === up ? "Agrees" : "Conflicts";
      out.push(`${lead}: the regime reads ${inflationDirWord(inflationDir.word)}${inflationDirNumeric ? ` (${fmtProb(inflationDir.p)})` : ""}`);
    }
  } else {
    const up = o.p > o.baseRate; // the takeaway leans "more likely than usual"
    const row = pricing.find((r) => r.id === "growth");
    if (row) {
      if (!row.flagged) out.push(`Neutral: the markets-vs-data gap on growth, ${fmtUnit(row.gap, row.unit)}, is inside the flag bar`);
      else out.push(`${(row.gap < 0) === up ? "Agrees" : "Conflicts"}: markets price ${row.gap < 0 ? "weaker" : "stronger"} growth than the data alone (gap ${fmtUnit(row.gap, row.unit)})`);
    }
  }
  return out;
}

/** Takeaway cards for the Supported outcomes; renders nothing when none is Supported. */
export function MacroOutcomeCards({
  macro,
  pricing = [],
  inflationDir = null,
  inflationDirNumeric = true,
}: {
  macro: Macro;
  pricing?: PricingRow[];
  inflationDir?: InflationDir | null;
  inflationDirNumeric?: boolean;
}) {
  const shown = IDS.filter((id) => macro[id].supported);
  if (!shown.length) return null;
  const agreement = (id: MacroOutcomeId, o: MacroOutcome) => macroAgreement(id, o, pricing, inflationDir, inflationDirNumeric);
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {shown.map((id) => {
        const o = macro[id];
        return (
          <article key={id} aria-labelledby={`macro-${id}`} className="rounded-sm border border-rule bg-surface p-4 sm:p-5">
            <Tag kind="tested">Tested · beats its benchmark</Tag>
            <h3 id={`macro-${id}`} className="mt-2 text-[14px] font-semibold text-fg">
              {MACRO_LABEL[id]}
            </h3>
            <p className="mt-1 font-display text-3xl font-semibold text-fg">{fmtProb(o.p)}</p>
            <p className="mt-1 text-[12px] leading-snug text-fg-soft">
              <span className="inline-flex items-center gap-1">
                <span aria-hidden className="inline-block h-2.5 w-0.5 bg-fg-soft" />
                Benchmark ({MACRO_BENCHMARK[id]}) {fmtProb(o.benchmark)}
              </span>
              <span className="mx-1.5 text-rule-strong">·</span>
              <span className="inline-flex items-center gap-1">
                <span aria-hidden className="inline-block h-2.5 w-px bg-muted" />
                base rate {fmtProb(o.baseRate)}
              </span>
            </p>
            <div className="mt-2">
              <OddsTrack o={o} />
            </div>
            <p className="mt-2 text-[11px] leading-snug text-muted">
              Walk-forward since 1977 the analog odds improve on the benchmark (Brier score better by {num(o.dBrier, 3)}; penalised placebo p{" "}
              {num(o.pPen, 2)}){o.loro ? ", with each recession left out in turn" : ""}.
            </p>
            {agreement(id, o).length ? (
              <div className="mt-2 border-t border-rule pt-2">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">Agrees or conflicts · context, not tested</p>
                <ConflictList lines={agreement(id, o)} />
              </div>
            ) : null}
            <p className="mt-2 text-right">
              <Link href={SIGNALS_ANCHORS.regimeOutcome(id)} className="whitespace-nowrap text-[12px] font-medium !text-fg-soft hover:!text-fg">
                Evidence <span aria-hidden>→</span>
              </Link>
            </p>
          </article>
        );
      })}
    </div>
  );
}

/** Context lines for outcomes that are not Supported (shown under "Where we are"). */
export function MacroContextLines({ macro }: { macro: Macro }) {
  const shown = IDS.filter((id) => !macro[id].supported);
  if (!shown.length) return null;
  return (
    <ul className="space-y-1.5 text-[12px] leading-snug text-fg-soft">
      {shown.map((id) => (
        <li key={id}>
          <Tag kind="context" className="mr-2 align-[1px]">
            Context
          </Tag>
          <span className="font-medium text-fg">{MACRO_LABEL[id]}: </span>
          {macroContextText(id, macro[id])}.{" "}
          <Link href={SIGNALS_ANCHORS.regimeOutcome(id)} className="whitespace-nowrap font-medium !text-fg-soft hover:!text-fg">
            Record <span aria-hidden>→</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
