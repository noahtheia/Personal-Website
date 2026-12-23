// Panel P12, international equity factors by country (research/v2/PROTOCOL.md
// section 11, amendment A26): for each AQR country that is a P1 member (20),
// five long-short factors, BAB (Betting Against Beta workbook, "BAB Factors"),
// QMJ (Quality Minus Junk workbook, "QMJ Factors"), HMLD (The Devil in HML's
// Details workbook, "HML Devil"), and SMB and UMD (the HML Devil workbook's
// "SMB" and "UMD" sheets). 100 members, id `<P1 country id>.<factor>`; a
// member takes P1's holdout status for its country (lib/v2/quarantine.ts).
//
// Month t's excess return is AQR's "self-financing excess return" for that
// factor and country over month t, as published: a long-short return, so no
// cash rate is subtracted. Month-end returns, so the panel is not `averaged`;
// AQR posts month m around the 9th of m + 2, so the panel declares a
// publication gap of 2 (A27): a trial's event and book run over
// t + 3 … t + h + 2, and its forecast can be issued when AQR has published t.
// AQR rebuilds the full history at each update (no vintages): pseudo-real-time
// (A26). Inputs: none; the lab computes momentum from the returns.
//
// Every declared member is emitted, all-missing where AQR has no column (A25
// R2). A month AQR leaves blank stays missing (A16). Pure apart from
// buildAqrFactorPanel, which reads the cache through scripts/v2/sources/aqr.ts.

import { monthDiff, monthRange } from "../../regime/months.ts";
import { loadAqrFactors, type AqrFactorData } from "../../../scripts/v2/sources/aqr.ts";
import type { Member, Month, Panel } from "../types.ts";
import { P12_COUNTRY, P12_FACTORS, p12Id, p12Ids } from "./a24-members.ts";

export type PanelSource = Panel["sources"][number];

export const P12_LABEL = "International equity factors by country (AQR)";

/** A26: the exploration window starts at the first month from 1975-01 in which at least 3 exploration members have a return (evaluated on the quarantined panel). */
export const P12_WINDOW = { notBefore: "1975-01", minExplore: 3 } as const;

/** A27: AQR publishes month m by the end of m + 2. */
export const P12_PUBLICATION_GAP = 2;

export const P12_BASIS = `AQR Data Library monthly workbooks (Betting Against Beta: Equity Factors; Quality Minus Junk: Factors; The Devil in HML's Details: Factors): for each of the 20 AQR countries that are P1 members, five long-short factors, BAB, QMJ, HMLD (HML Devil, book to market with current market equity), SMB and UMD, as AQR publishes them: self-financing long-short returns ("excess returns" in the BAB, QMJ and HML Devil notes; "returns" in SMB's and UMD's), in US dollars as the papers build them (the workbooks do not state the currency), month-end to month-end, decimal. A long-short return is already an excess return, so nothing is subtracted. AQR rebuilds the full history at each update and keeps no vintages, so the panel is pseudo-real-time; grid 3 and Stage 3 read one pinned version (amendment A25, R4). Published about two months after the month (publication gap 2, A27). BAB, QMJ and HML Devil are published, successful factors whose papers' samples end about 2012, so a momentum score across them partly reflects that hindsight (A26). Gross of the portfolios' own trading costs; the 20 bp cost applies to the tilt between members. A month AQR leaves blank stays missing (A16). Source: AQR Capital Management, LLC; derived statistics only.`;

/**
 * Panel P12 from the parsed factor sheets (scripts/v2/sources/aqr.ts
 * parseP12Factors): every declared member, on one calendar from the first to
 * the last dated row of the five factor sheets. The calendar is the sheets'
 * layout and is never trimmed to member data, so it cannot carry a held-out
 * member's first or last month (review PAN-2, QRT-1). Pure.
 */
export function buildAqrFactorPanelFrom(data: AqrFactorData, sources: PanelSource[]): Panel {
  const byCountry = new Map(Object.entries(P12_COUNTRY).map(([code, p1]) => [p1, code]));
  const first = P12_FACTORS.map((f) => data[f].months[0]).sort()[0];
  const last = P12_FACTORS.map((f) => data[f].months[data[f].months.length - 1]).sort().pop()!;
  const all = monthRange(first, last);
  const series = p12Ids().map((id) => {
    const dot = id.lastIndexOf(".");
    const country = id.slice(0, dot);
    const factor = id.slice(dot + 1) as (typeof P12_FACTORS)[number];
    const d = data[factor];
    const src = d.columns.get(byCountry.get(country)!);
    const v = new Float64Array(all.length).fill(NaN);
    if (src) {
      const off = monthDiff(first, d.months[0]);
      for (let k = 0; k < src.length; k++) v[off + k] = src[k];
    }
    return { id, country, factor, v };
  });
  if (!series.some((s) => s.v.some(Number.isFinite))) throw new Error("P12: no member has a return in any month");
  const months: Month[] = all;
  const members: Member[] = series.map((s) => ({ id: s.id, label: `${s.country} ${s.factor}`, excess: s.v, inputs: {} }));
  if (members.map((m) => m.id).join() !== p12Ids().join()) throw new Error("P12: the members differ from the declared ids");
  return { id: "P12", label: P12_LABEL, months, members, basis: P12_BASIS, sources, averaged: false, publicationGap: P12_PUBLICATION_GAP };
}

/** P12 from the cache: the pinned workbooks when pins are given (A25 R4), else the latest cached copies. */
export function buildAqrFactorPanel(pins: Readonly<Record<string, string>> | null, opts: { cacheDir?: string; manifestFile?: string } = {}): Panel {
  const { data, sources } = loadAqrFactors(pins, opts);
  return buildAqrFactorPanelFrom(data, sources);
}

export { p12Id };
