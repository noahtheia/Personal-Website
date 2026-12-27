// Panel P13, government bonds by country with carry, from the OECD's monthly
// averages via FRED (research/v2/PROTOCOL.md section 11, amendments A26 and
// A27). 37 economies (lib/v2/panels/a24-members.ts P13_MEMBERS), id the ISO
// alpha-2 code; holdout by currency first, P4's six explored by rule, else key
// P13 (lib/v2/quarantine.ts).
//
// Month t's excess return is P4's formula applied to the monthly averages:
//   excess_t = parBondReturn(y̅10_{t−1}, y̅10_t, 10) − s̅3_{t−1} / 12,
// in local currency. A return built from averages approximates a mid-month to
// mid-month return, so the panel is `averaged` and A1's one-month gap applies.
// Most members' averages for month t reach FRED in the middle of t + 1 or of
// t + 2 (A27, review QUA-01), so the panel declares publicationGap 2: a
// forecast formed from data through t is issued at the end of t + 2, and the
// trial's gap is 1 + 2 = 3. The lag is irregular (review TIM-1): on 2026-06-30
// DK's 3-month rate ended in 2026-01, and AT's 10-year series had no update in
// April, August or October 2026. The backtest reads one final vintage, so its
// values are pseudo-real-time throughout, and its timing is approximate for a
// member whose month t was not on FRED by the end of t + 2; in the live log
// such a member has no forecast that month (A16). Inputs at t:
//   carry_t    = y̅10_t − s̅3_t, the term spread of month t's averages
//   eligible_t = 1 iff both rates for t are finite and at most 50% a year and
//                the economy has not adopted the euro by t; else 0.
// A member has no excess return in month t if either rate for t − 1 is above
// 50%, and no score, input or return from the month it adopted the euro
// (Germany stays as the euro benchmark). A month FRED leaves missing stays
// missing (A16). Every declared member is emitted (A25 R2). Pure apart from
// buildOecdBondPanel, which reads the cache through scripts/v2/sources/fred.ts.

import { monthDiff, monthRange } from "../../regime/months.ts";
import { FRED_V, loadFredSeries, type FredCanonical } from "../../../scripts/v2/sources/fred.ts";
import type { Member, Month, Panel } from "../types.ts";
import { P13_MEMBERS } from "./a24-members.ts";
import { bondExcessReturn } from "./bond-math.ts";

export type PanelSource = Panel["sources"][number];

export const P13_LABEL = "Government bonds by country, with carry (OECD via FRED)";

/** A26: the exploration window starts at the first month from 1964-01 in which at least 3 exploration members have a return; FRED's metadata give 1964-07, and the fetch refuses any other month. */
export const P13_WINDOW = { notBefore: "1964-01", minExplore: 3, expected: "1964-07" } as const;

/** A26 and A27 (A19 (a) and (c)): a rate above this, in decimal a year, makes its month ineligible and the next month without a return. */
export const P13_RATE_CAP = 0.5;

/**
 * P13's calendar (review PAN-2, QRT-1): fixed, chosen without member data, so
 * it cannot carry a held-out economy's first or last month. It starts before
 * any OECD MEI rate on FRED and ends with the last month before the vintage V;
 * an observation outside it is refused.
 */
export const P13_CALENDAR_FROM: Month = "1950-01";
export function p13CalendarTo(v: string = FRED_V): Month {
  const [y, m] = [Number(v.slice(0, 4)), Number(v.slice(5, 7))];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** A27: months between the end of a return month and the month-end by which FRED has the OECD's averages for it. */
export const P13_PUBLICATION_GAP = 2;

export const P13_BASIS = `OECD Main Economic Indicators via FRED, pinned to one vintage (amendment A25, R4): each economy's 10-year government bond yield (IRLTLT01) and 3-month rate (IR3TIB01: interbank, or the T-bill or money-market rate the OECD uses), both monthly averages in percent a year. Month t's excess return is P4's par-bond formula on the averages, parBondReturn(y10[t−1], y10[t], 10) less the 3-month rate for t − 1 over 12, in local currency; built from averages, it approximates a mid-month to mid-month return, so A1's one-month gap applies. The OECD's averages for a month reach FRED in the middle of the next month for some members and of the month after for others (on the month-ends of June and October 2026, the latest 10-year average for AT, CZ, DK, IE, IT, LV and NL, and both of CR's rates, were two months old), so a forecast formed from data through t is issued at the end of t + 2: P13's trials have gap 3. The lag is irregular: some members' series were further behind (on 2026-06-30 DK's 3-month rate ended in 2026-01), and AT's 10-year series had no update in April, August or October 2026. The backtest reads the final values of one vintage, so its values are pseudo-real-time throughout (ALFRED's vintages of these series start between 2013-06-03 and 2018-07-17), and its timing is approximate for a member whose month t was not on FRED by the end of t + 2; in the live log such a member has no forecast that month (A16). Approximations: the yields are treated as par yields with annual compounding whatever each economy's convention; the OECD's 10-year benchmark can differ across economies; the short rate is not a risk-free rate; a yield-based return does not capture default or restructuring losses. Inputs: carry, the term spread of month t's averages; eligible, 0 when either rate for t is missing or above 50% a year, or after the economy adopted the euro (no score, input or return from that month; Germany stays as the euro benchmark). A month with either rate for t − 1 above 50% has no return. Capital controls, foreign-investor limits and dual markets limit what a foreign investor could earn in several members' bonds (a tradability limit). A missing month stays missing (A16). Source: OECD, via FRED, Federal Reserve Bank of St. Louis; derived statistics only. This product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St. Louis.`;

/**
 * Panel P13 from the canonical FRED series (by FRED id). Every declared
 * member is emitted, on the fixed calendar (P13_CALENDAR_FROM to the month
 * before V; tests may pass another). Pure.
 */
export function buildOecdBondPanelFrom(series: ReadonlyMap<string, Pick<FredCanonical, "obs">>, sources: PanelSource[], calendar: readonly [Month, Month] = [P13_CALENDAR_FROM, p13CalendarTo()]): Panel {
  let any = false;
  for (const m of P13_MEMBERS) for (const id of [m.y10, m.s3]) {
    const s = series.get(id);
    if (!s) throw new Error(`P13: no series ${id}`);
    if (s.obs.some(([, x]) => x !== null)) any = true;
  }
  if (!any) throw new Error("P13: no series has a value");
  const months: Month[] = monthRange(calendar[0], calendar[1]);
  const T = months.length;
  const onCalendar = (id: string): Float64Array => {
    const v = new Float64Array(T).fill(NaN);
    for (const [m, x] of series.get(id)!.obs) {
      if (x === null) continue;
      const k = monthDiff(months[0], m);
      if (k < 0 || k >= T) throw new Error(`P13: ${id} has an observation outside the calendar ${calendar[0]}..${calendar[1]}`);
      v[k] = x / 100;
    }
    return v;
  };
  const members: Member[] = P13_MEMBERS.map((m) => {
    const y = onCalendar(m.y10);
    const s = onCalendar(m.s3);
    const exit = m.euroFrom ? monthDiff(months[0], m.euroFrom) : T;
    const excess = new Float64Array(T).fill(NaN);
    const carry = new Float64Array(T).fill(NaN);
    const eligible = new Float64Array(T).fill(0);
    const usable = (k: number) => Number.isFinite(y[k]) && Number.isFinite(s[k]) && y[k] <= P13_RATE_CAP && s[k] <= P13_RATE_CAP;
    for (let k = 0; k < exit && k < T; k++) {
      if (Number.isFinite(y[k]) && Number.isFinite(s[k])) carry[k] = y[k] - s[k];
      if (usable(k)) eligible[k] = 1;
      if (k >= 1 && usable(k - 1) && Number.isFinite(y[k])) excess[k] = bondExcessReturn(y[k - 1], y[k], s[k - 1]);
    }
    return { id: m.cc, label: m.name, excess, inputs: { carry, eligible } };
  });
  return { id: "P13", label: P13_LABEL, months, members, basis: P13_BASIS, sources, averaged: true, publicationGap: P13_PUBLICATION_GAP };
}

/** P13 from the cache: the pinned FRED files when pins are given (A25 R4), else the latest cached copies. */
export function buildOecdBondPanel(pins: Readonly<Record<string, string>> | null, opts: { cacheDir?: string; manifestFile?: string } = {}): Panel {
  const { series, sources } = loadFredSeries(pins, opts);
  return buildOecdBondPanelFrom(series, sources);
}
