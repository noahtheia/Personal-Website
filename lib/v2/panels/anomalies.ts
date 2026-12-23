// Panel P9, US anomaly long-short portfolios (research/v2/PROTOCOL.md
// amendment A17): every predictor in Open Source Asset Pricing's long-short
// return file (release 2026.10, PredictorLSretWide.parquet, read by
// scripts/v2/sources/osap.ts) except the six characteristics that are P7's
// factors. Member id: the OSAP signal acronym. Label: the acronym and its long
// description in SignalDoc.csv ("Mom6m: Momentum (6 month)"; a few
// descriptions are shared, such as the three zerotrade windows, so the acronym
// stays in the label).
//
// Month t's excess return is the predictor's long-short return over month t,
// in decimal: the original-paper portfolio's long leg less its short leg, from
// the close on the last trading day of t − 1 to the close on the last trading
// day of t. The difference of two returns is already an excess return (the
// T-bill cancels), so nothing is subtracted and the panel needs no cash rate.
// Month-end returns, so the panel is not `averaged` (amendment A1 does not
// apply). Inputs: none; the lab computes P9's signals from the returns.
//
// The six exclusions are P7's factors: Size (size, SMB), BM and BMdec (value,
// HML; BMdec is book-to-market with December market equity, as Fama and French
// build HML), Mom12m (momentum), OperProf (operating profitability, RMW) and
// AssetGrowth (investment, CMA). The market factor has no OSAP predictor. Many
// other predictors are correlated with these (A17, "P9 and P7 overlap"); the
// rule excludes only the six.
//
// The returns are gross of the cost of rebalancing each long-short portfolio;
// the lab's 10 bp cost applies only to the tilt between portfolios, so P9's
// net Sharpe overstates what could be earned (A17). The release's data end in
// 2025-12, so P9 serves exploration and confirmation, not live forecasts,
// until a later release.
//
// Each member also carries its paper's publication year (SignalDoc.csv's
// Year column; amendments A17 and A33 (g)), which only A17's publication-year
// variant reads (blankBeforePublicationYear). The quarantine digest, the
// arrays and every other trial ignore it.
//
// Node only (buildAnomalyPanel reads the git-ignored cache);
// buildAnomalyPanelFrom, blankBeforePublicationYear and p9MemberIds are pure.

import { monthDiff } from "../../regime/months.ts";
import {
  loadOsapCached,
  loadOsapLabelsCached,
  OSAP_CITATION,
  OSAP_DOC_NAME,
  OSAP_LICENCE,
  OSAP_LS_NAME,
  OSAP_SOURCE,
  OSAP_YEAR_MIN,
  signalDocYearProblem,
  type OsapLongShort,
} from "../../../scripts/v2/sources/osap.ts";
import type { Member, Panel } from "../types.ts";

export type PanelSource = Panel["sources"][number];

/** The predictors that are P7's factors, left out of P9 (amendment A17). Each must be in the file. */
export const P9_EXCLUDED = ["Size", "BM", "BMdec", "Mom12m", "OperProf", "AssetGrowth"] as const;

/** Layout check: the long-short file must have at least this many predictor columns (release 2026.10 has 212). */
export const P9_MIN_PREDICTORS = 200;

export const P9_LABEL = "US anomaly long-short portfolios";

export const P9_BASIS = `Long-short return of each Open Source Asset Pricing predictor portfolio (release 2026.10, PredictorLSretWide.parquet) as OSAP's "OP" implementation builds it: the original paper's portfolio sort (quantiles such as deciles or quintiles, or a discrete signal's categories), stock weighting (equal or value, reset monthly) and signal-updating period, long the leg the paper found to earn more. Month-end to month-end (close on the last trading day of t − 1 to close on the last trading day of t), not averaged; published in percent per month, converted to decimal. The long leg less the short leg is already an excess return (the T-bill cancels), so no T-bill is subtracted. Gross of the portfolios' own trading costs (rebalancing inside each long-short portfolio); the 10 bp cost applies only to the tilt between portfolios. Members: every predictor in the file except P7's six characteristics, ${P9_EXCLUDED.join(", ")} (amendment A17). Data through the release's end, 2025-12; some predictors end earlier, where their signals' data end (release notes: OptionMetrics-based signals in 2022-12, governance-index signals in 2007, PatentsRD's patent data in 2006, ProbInformedTrading's in 2012), and a missing month stays missing (amendment A16). Predictors are kept and signed by their papers' in-sample results, much of P9's history is those samples, so a momentum or trend score on P9 partly reflects that hindsight (amendment A17). Source: ${OSAP_CITATION}; CC BY 4.0. Monthly, decimal.`;

/**
 * P9's members from the long-short file's predictor columns (in file order):
 * every predictor except P9_EXCLUDED. Throws when one of the six is missing or
 * the file has fewer than P9_MIN_PREDICTORS predictors (a layout check).
 */
export function p9MemberIds(predictors: readonly string[]): string[] {
  if (predictors.length < P9_MIN_PREDICTORS) throw new Error(`P9: the long-short file has ${predictors.length} predictor columns, fewer than ${P9_MIN_PREDICTORS} (layout changed?)`);
  const have = new Set(predictors);
  const missing = P9_EXCLUDED.filter((x) => !have.has(x));
  if (missing.length) throw new Error(`P9: the long-short file has no ${missing.join(", ")} column (the exclusions of amendment A17 must all be present)`);
  const excluded = new Set<string>(P9_EXCLUDED);
  return predictors.filter((p) => !excluded.has(p));
}

/** A member's label: "acronym: long description", or the acronym when SignalDoc.csv has no description. */
export function p9Label(id: string, labels: ReadonlyMap<string, string>): string {
  const d = labels.get(id)?.trim();
  return d ? `${id}: ${d}` : id;
}

/**
 * Panel P9 from the parsed long-short file (decimal returns on consecutive
 * months; scripts/v2/sources/osap.ts parseOsapLongShort). Each member's
 * excess return is its long-short return as it stands: no T-bill is
 * subtracted. The calendar runs from the first to the last month in which some
 * member has a return; NaN stays NaN. `labels` are SignalDoc.csv's long
 * descriptions by acronym; `years` its publication years (parseSignalDocYears),
 * set as a member's publicationYear when the map has the member (A33 (g)).
 * Pure.
 */
export function buildAnomalyPanelFrom(parsed: Pick<OsapLongShort, "months" | "columns">, sources: PanelSource[], labels: ReadonlyMap<string, string> = new Map(), years: ReadonlyMap<string, number> = new Map()): Panel {
  const { months, columns } = parsed;
  for (let k = 1; k < months.length; k++) {
    if (monthDiff(months[k - 1], months[k]) !== 1) throw new Error(`P9: ${months[k]} follows ${months[k - 1]} (the calendar must be consecutive months)`);
  }
  const ids = p9MemberIds([...columns.keys()]);
  const series = ids.map((id) => {
    const v = columns.get(id)!;
    if (v.length !== months.length) throw new Error(`P9: ${id} does not span the ${months.length} months`);
    return v;
  });
  const any = (k: number) => series.some((v) => Number.isFinite(v[k]));
  let k0 = 0;
  while (k0 < months.length && !any(k0)) k0++;
  let k1 = months.length - 1;
  while (k1 >= k0 && !any(k1)) k1--;
  if (k0 > k1) throw new Error("P9: no member has a return in any month");
  const members: Member[] = ids.map((id, j) => {
    const m: Member = { id, label: p9Label(id, labels), excess: Float64Array.from(series[j].subarray(k0, k1 + 1)), inputs: {} };
    // A33 (g): the year is kept as parsed; only the publication-year variant checks it.
    if (years.has(id)) m.publicationYear = years.get(id);
    return m;
  });
  return { id: "P9", label: P9_LABEL, months: months.slice(k0, k1 + 1), members, basis: P9_BASIS, sources, averaged: false };
}

/** A copy of v with every value before index k blanked (NaN). */
function nanBefore(v: Float64Array, k: number): Float64Array {
  const out = Float64Array.from(v);
  out.fill(NaN, 0, Math.min(k, out.length));
  return out;
}

/**
 * A17's publication-year variant of a panel (amendment A33 (g)): a copy with
 * each member's excess returns and every input array blanked (NaN) in each
 * month before January of the member's publication year. The months, the
 * members, their order and every other field (an explore-mode panel's
 * quarantine digest, holdout and window included) are kept, so a variant is
 * scored on the same panel with fewer readable months. Throws, naming each,
 * when a member's year is missing, not an integer or outside OSAP_YEAR_MIN
 * to thisYear (the current year): a variant never runs with a member left
 * unblanked. Pure.
 */
export function blankBeforePublicationYear<P extends Panel>(panel: P, thisYear: number): P {
  if (!Number.isInteger(thisYear)) throw new Error(`${panel.id}: the current year must be an integer (got ${thisYear})`);
  const bad = panel.members.flatMap((m) => {
    const why = signalDocYearProblem(m.publicationYear, thisYear);
    return why === null ? [] : [`${m.id} (${why})`];
  });
  if (bad.length) {
    const shown = bad.slice(0, 12).concat(bad.length > 12 ? [`and ${bad.length - 12} more`] : []);
    throw new Error(`${panel.id}: the publication-year variant (amendments A17 and A33 (g)) needs each member's publication year from ${OSAP_DOC_NAME}'s Year column; this lab accepts an integer from ${OSAP_YEAR_MIN} to ${thisYear} (the protocol names no range); refused, ${bad.length} of ${panel.members.length} members have no valid year: ${shown.join(", ")}`);
  }
  const members = panel.members.map((m) => {
    const from = `${m.publicationYear}-01`;
    const k = panel.months.findIndex((x) => x >= from);
    const cut = k < 0 ? panel.months.length : k;
    return { ...m, excess: nanBefore(m.excess, cut), inputs: Object.fromEntries(Object.entries(m.inputs).map(([key, v]) => [key, nanBefore(v, cut)])) };
  });
  return { ...panel, members };
}

/** P9's source lines: the manifest key and recorded URL of each cached OSAP file, with the terms this code states (OSAP_LICENCE). */
export function osapSources(ls: { url: string }, doc: { url: string }): PanelSource[] {
  return [
    { name: `${OSAP_SOURCE}/${OSAP_LS_NAME}`, url: ls.url, licence: OSAP_LICENCE },
    { name: `${OSAP_SOURCE}/${OSAP_DOC_NAME}`, url: doc.url, licence: OSAP_LICENCE },
  ];
}

/**
 * Panel P9 from the cached OSAP files (fetch them with
 * scripts/v2/sources/osap.ts): the long-short returns and SignalDoc.csv's
 * labels and publication years (A33 (g)). Throws when either file was never
 * fetched or its cached bytes are not in the manifest.
 */
export async function buildAnomalyPanel(opts: { cacheDir?: string; manifestFile?: string } = {}): Promise<Panel> {
  const ls = await loadOsapCached(opts);
  if (!ls.url) throw new Error(`anomalies: the cached ${OSAP_SOURCE}/${OSAP_LS_NAME} is not in the manifest; fetch it again`);
  const doc = loadOsapLabelsCached(opts);
  if (!doc.url) throw new Error(`anomalies: the cached ${OSAP_SOURCE}/${OSAP_DOC_NAME} is not in the manifest; fetch it again`);
  return buildAnomalyPanelFrom(ls, osapSources({ url: ls.url }, { url: doc.url }), doc.labels, doc.years);
}
