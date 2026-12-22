// RVII return model: every sentence, label and table cell the artifact writes from the model's
// numbers, as pure functions. The wording is the artifact's, word for word, including its quirks
// (payNote's "at  NAV" repair, navSub's "after about 0.0 years" at a price equal to Day-1 NAV).
// Where the page now uses the latest close instead of the artifact's Dec 15 close, the close is a
// parameter; given ARTIFACT_CLOSE the functions return the artifact's text.
//
// Tooltip builders return their lines; the artifact joined them with <br>.

import {
  BENCH,
  CAA,
  CAE,
  CAP,
  CAV,
  DDF,
  DDF_TVPI,
  DPIE,
  F,
  NAMES,
  NAVPS,
  NSIM,
  PROF,
  PX_SOURCE_DIFF,
  SCN,
  SEEDM,
  SEEDR,
  VAL,
  VALG,
  benchAt,
  monthDay,
  monthDayYear,
  type Close,
  type Pay,
  type ProfileKey,
  type ValGroup,
  type ValRow,
} from "./data.ts";
import {
  curveAt,
  discAt,
  discCross,
  f1,
  feeDrag,
  fp,
  fx,
  maxEntry,
  pc0,
  qtl,
  shareAtLeast,
  usd,
  ycLine,
  type Curves,
  type DiscCurve,
  type ModelResult,
  type ScenPrice,
  type SimCurve,
  type SimResult,
} from "./model.ts";

/** What the sentences read from a simulation run (simAt's result, or the page's copy of it). */
export type SimSummary = Pick<SimResult, "ipo" | "mkt" | "g" | "pIpo" | "pMkt" | "backIpo" | "backMkt">;

/** The state a sentence depends on: the controls, and the model run at them. */
export type View = {
  /** Entry valuation, $M. */
  entry: number;
  pk: ProfileKey;
  /** Purchase price, $. */
  px: number;
  pay: Pay;
  /** Year-15 sale price, % below NAV. */
  xd: number;
  /** model(entry, pk, { pay, xd, px }). */
  M: ModelResult;
};

/** A purchase price: "$11.86". */
export const pxLabel = (px: number) => "$" + px.toFixed(2);

/** "Buyer at $11.86". */
export const buyerAt = (px: number) => `Buyer at ${pxLabel(px)}`;

const belowAbove = (d: number) => `${Math.abs(d).toFixed(1)}% ${d >= 0 ? "below" : "above"}`;

// ---------------------------------------------------------------------------
// Header and controls
// ---------------------------------------------------------------------------

/** The kicker's dataset name: "YC Demo Day data". */
export const kick = (pk: ProfileKey) => PROF[pk].name;

export function headline({ entry, pk, px, M }: View): string {
  return `At a $${entry}M entry on ${PROF[pk].short}, an IPO buyer gets ${fx(M.ipo.m)} back over ${M.H} years; a buyer at ${pxLabel(px)} gets ${fx(M.mkt.m)}`;
}

export function sub({ entry, pk, M }: View): string {
  const P = PROF[pk];
  return `${P.refWho} made about ${fx(M.ycGross)} gross on these outcomes; paying $${entry}M instead of $${P.ref}M, RVII\u2019s portfolio makes ${fx(M.grossM)} on ${usd(F.inv)}. Fees and expenses take ${usd(M.totFee)} over ${M.H} years and the incentive fee ${usd(M.totInc)}, on top of ${usd(M.ipoCost)} of IPO costs.`;
}

export function dragNote({ entry, pk, M }: View): string {
  const P = PROF[pk];
  return entry > P.ref
    ? `Against ${P.refPrice} ($${P.ref}M), paying $${entry}M keeps ${Math.round(M.keep * 100)}% of every exit multiple, a valuation drag of ${Math.round((1 - M.keep) * 100)}%.`
    : `At $${entry}M RVII pays no more than ${P.refPrice}, so there is no valuation drag.`;
}

/** "$11.86 is 48.9% below the Sep 30 NAV of $23.21. The buyer at this price is modeled as buying on the IPO date." */
export function pxNote(px: number): string {
  return `${pxLabel(px)} is ${belowAbove(discAt(px))} the Sep 30 NAV of $${NAVPS.toFixed(2)}. The buyer at this price is modeled as buying on the IPO date.`;
}

/** The discount chart's legend entry: "$11.86, 48.9% below NAV". */
export const pxLegend = (px: number) => `${pxLabel(px)}, ${belowAbove(discAt(px))} NAV`;

/**
 * The year-15 sale price against NAV, "48.9% below", from the sale discount. The artifact's discounts
 * were 0, 25 and 48.9; one taken from a close above NAV is negative and reads "5.6% above".
 */
const saleVsNav = (xd: number) => (xd >= 0 ? `${xd}% below` : `${-xd}% above`);

export function payNote({ pay, xd, M }: View): string {
  return pay === "out"
    ? `RVII pays out each year's exit proceeds after the incentive fee, keeping cash for checks still to write and a year of fees. By year 15 almost everything has been paid out; the ${usd(M.nav[M.H])} left is sold with your shares at ${xd ? saleVsNav(xd) : ""} NAV.`.replace("at  NAV", "at NAV")
    : `RVII keeps exit proceeds and reinvests them in new Demo Day rounds on the same terms, so nothing is paid out. Your return is the year-15 sale of your shares: NAV of $${(M.nav[M.H] / F.sh).toFixed(2)} a share${xd ? `, sold ${saleVsNav(xd)} NAV at $${((M.nav[M.H] / F.sh) * (1 - xd / 100)).toFixed(2)}` : ""}, with holdings still at marked value.`;
}

/** The six headline KPIs. */
export function kpis(M: ModelResult) {
  return {
    ipoM: fx(M.ipo.m),
    ipoI: fp(M.ipo.i),
    ipoBack: M.ipo.back ? "Yr " + M.ipo.back : "Never",
    mkt: fx(M.mkt.m) + " / " + fp(M.mkt.i),
    gross: fx(M.grossM) + " / " + fp(M.grossI),
    fees: Math.round(((M.totFee + M.totInc) / M.nav0) * 100) + "%",
  };
}

/** The KPI captions. */
export const kpiLabels = (px: number) => ({
  ipoM: "IPO buyer at $25: MOIC",
  ipoI: "IPO buyer at $25: IRR",
  ipoBack: "Cash back covers $25",
  mkt: `${buyerAt(px)}: MOIC / IRR`,
  gross: "Portfolio gross MOIC / IRR",
  fees: "Fees over 15 yrs, % of Day-1 NAV",
});

/** "Both datasets at this entry valuation": the header, then a row per dataset, YC first; `on` marks the selected one. */
export function bothTable(v: View, other: ModelResult) {
  const mine = { pk: v.pk, m: v.M, on: true },
    theirs = { pk: (v.pk === "yc" ? "seed" : "yc") as ProfileKey, m: other, on: false };
  const pair = v.pk === "yc" ? [mine, theirs] : [theirs, mine];
  return {
    head: ["At this entry valuation", "IPO buyer", buyerAt(v.px), "Portfolio gross"],
    rows: pair.map(({ pk, m, on }) => ({ name: PROF[pk].name, ipo: fx(m.ipo.m), mkt: fx(m.mkt.m), gross: fx(m.grossM), on })),
  };
}

// ---------------------------------------------------------------------------
// Fixed inputs
// ---------------------------------------------------------------------------

/** Fund terms, from the prospectus and 10-Q: [term, value, note]. */
export function termsRows(): [string, string, string][] {
  const nav0 = F.seed + F.ipo * (1 - F.load / 100) - F.cost;
  return [
    ["IPO gross proceeds", "$200.0M", "8,000,000 shares at $25; over-allotment not exercised"],
    ["Sales load", "4.50%", "$9.0M"],
    ["Offering and org costs", "$5.9M", "$4.22M offering + $1.68M organizational"],
    ["Pre-IPO seed net assets", "$25.5M", "Robinhood seed capital"],
    ["Day-1 NAV", usd(nav0), "$" + (nav0 / F.sh).toFixed(2) + " a share over 9,066,384 shares"],
    ["Base management fee", "2.00% a year", "Charged on prior year-end NAV, holdings at marked value"],
    ["Other expenses", "1.17% a year", "Prospectus fee table; AFFE netted in yield"],
    ["Incentive fee", "20%", "Of cumulative net realized gains; no hurdle"],
    ["Money-market yield", "3.56%", "First American Government Obligations Fund, Sep 30, 2026"],
    ["Deployment", "$185.1M over 36 months", "IPO net proceeds, per Use of Proceeds"],
    ["Average check", "$340K", "S26: $15.75M across 46 companies"],
    ["Companies", "About " + Math.round(F.inv / F.chk), "About " + Math.round(F.inv / F.chk / F.D / 4) + " per batch, about 20% of a batch"],
  ];
}

/** The price ladder: what RVII pays against what YC-era investors paid. `width` is the bar's % width. */
export function ladderRows({ entry, pk, M }: View) {
  const P = PROF[pk];
  const lad: [string, number, boolean][] = [...P.ladder.map(([l, v]): [string, number, boolean] => [l, v, false]), ["RVII at your entry valuation", entry, true]],
    lmax = Math.max(...lad.map((r) => r[1]));
  return lad.map(([label, v, me]) => ({
    label,
    width: Math.max(0.5, (v / lmax) * 100),
    value: `$${v < 10 ? v.toFixed(2) : v % 1 ? v.toFixed(1) : v.toFixed(0)}M`,
    // As written in the artifact; it always equals ycGross × ref ÷ v.
    mult: fx(M.ycGross * Math.min(1, P.ref / v) * (v < P.ref ? P.ref / v : 1)),
    me,
  }));
}

/** The ladder's footnote. */
export function ladderNote(pk: ProfileKey): string {
  return `Bars: post-money paid. Right: gross multiple on the same ${PROF[pk].short} outcomes at that price.${pk === "yc" ? " The incubation row overstates YC\u2019s multiple a little, since YC\u2019s 7% is also diluted by the Demo Day round." : ""}`;
}

export const profHead = (pk: ProfileKey) => PROF[pk].head;

export const profNote = (pk: ProfileKey) => PROF[pk].note + " Multiple = exit value × stake kept ÷ RVII\u2019s entry valuation.";

export const BUCKET_HEAD = ["Outcome", "Share of cos", "Exit value", "Seed stake kept", "Years to exit", "Multiple at your entry", "Adds to gross MOIC"];

/** The outcome-bucket table's rows. `width` is the "adds to gross MOIC" bar's % width. */
export function bucketRows(pk: ProfileKey, M: ModelResult) {
  const maxC = Math.max(...M.b.map((x) => x.share * x.mult), 0.01);
  return PROF[pk].b.map((r, k) => {
    const x = M.b[k];
    return {
      name: NAMES[k],
      share: `${r[0]}%`,
      exit: k ? "$" + r[1].toLocaleString("en-US") + "M" : "–",
      kept: k ? r[2] + "%" : "–",
      years: String(r[3]),
      mult: x.mult.toFixed(2) + "x",
      adds: fx(x.share * x.mult),
      width: ((x.share * x.mult) / maxC) * 100,
    };
  });
}

// ---------------------------------------------------------------------------
// Fund cash flows
// ---------------------------------------------------------------------------

export type CashFlowRow = { label: string; cells: string[]; total: string; bold: boolean };

/** The fund cash-flow table, $M: the header, then each row's cells for the IPO column and years 1…H, and its total. */
export function cashFlowTable({ px, pay, xd, M }: View): { head: string[]; rows: CashFlowRow[] } {
  const yrs = [...Array(M.H).keys()].map((t) => t + 1),
    z0 = (a: number[]) => [0, ...a.slice(1)];
  const rows: [string, number[]][] = [
    ["Going-public costs (load, offering, organizational)", [-M.ipoCost, ...Array<number>(M.H).fill(0)]],
    ["Invested in companies", z0(M.inv.map((v) => -v))],
    ...(pay === "reinvest" ? [["Exit proceeds reinvested", z0(M.reinvA.map((v) => -v))] as [string, number[]]] : []),
    ["Exit proceeds", z0(M.proc)],
    [`Money-market income on idle cash (${F.y.toFixed(2)}%)`, z0(M.intr)],
    ["Base fee and expenses", z0(M.fees.map((v) => -v))],
    ["Incentive fee", z0(M.inc.map((v) => -v))],
    ["Paid to shareholders", z0(M.dist)],
    [`Shareholders sell in year ${M.H}${xd ? `, ${saleVsNav(xd)} NAV` : ", at NAV"}`, M.dist.map((_v, t) => (t === M.H ? M.term : 0))],
  ];
  const all = [0, ...yrs];
  return {
    head: ["Year", "IPO", ...yrs.map(String), "Total"],
    rows: [
      ...rows.map(([label, a]) => ({ label, cells: all.map((t) => f1(a[t])), total: f1(a.reduce((s, v) => s + v, 0)), bold: true })),
      { label: "Ending NAV", cells: [f1(M.nav0), ...yrs.map((t) => f1(M.nav[t]))], total: "", bold: false },
      { label: "IPO buyer cash back ÷ $25", cells: ["", ...yrs.map((t) => `${M.ipo.dpi[t].toFixed(2)}x`)], total: fx(M.ipo.m), bold: true },
      { label: `${buyerAt(px)}: cash back ÷ price`, cells: ["", ...yrs.map((t) => `${M.mkt.dpi[t].toFixed(2)}x`)], total: fx(M.mkt.m), bold: true },
    ],
  };
}

// ---------------------------------------------------------------------------
// YC Demo Day funds
// ---------------------------------------------------------------------------

export const DDF_HEAD = ["YC batch", "", "Net TVPI", "Net IRR"];

/** AngelList Demo Day funds by batch; `width` is the TVPI bar's % width on a 12x scale. */
export function ddfRows() {
  const ddfMax = 12;
  return DDF.map(([batch, ir, v]) => ({ batch, width: Math.max(0.5, (v / ddfMax) * 100), tvpi: `${v.toFixed(2)}x`, irr: `${ir}%` }));
}

// ---------------------------------------------------------------------------
// Target IRR
// ---------------------------------------------------------------------------

/** "Highest entry valuation that still earns a target IRR". */
export function targetTable(C: Curves, px: number) {
  const T = [0, 0.1, 0.15, 0.2];
  return {
    head: ["Target IRR", "YC data, IPO buyer", "Seed average, IPO buyer", `YC data, buyer at ${pxLabel(px)}`, `Seed average, buyer at ${pxLabel(px)}`],
    rows: T.map((t) => [t ? Math.round(t * 100) + "%" : "Break even", ...[C.yi, C.si, C.ym, C.sm].map((a) => maxEntry(a, t, C.xs))]),
  };
}

export function tgHead({ entry, px }: View, o: SimSummary): string {
  return `At the $${entry}M entry valuation set at the top, an IPO buyer has ${o.pIpo < 0.005 ? "less than a 1%" : "about a " + pc0(o.pIpo)} chance of a 15% IRR, and a buyer at ${pxLabel(px)} ${o.pMkt < 0.005 ? "less than 1%" : "about " + pc0(o.pMkt)}`;
}

export function tgSub({ pk, M }: View, o: SimSummary): string {
  return `From ${NSIM.toLocaleString("en-US")} simulated RVII portfolios of about ${Math.round(F.inv / F.chk)} companies each, drawn from ${PROF[pk].short} outcomes, after every fee. The portfolio's gross multiple lands between ${fx(qtl(o.g, 0.1))} and ${fx(qtl(o.g, 0.9))} in 80% of runs (expected ${fx(M.grossM)}): with this many companies, luck moves the result far less than it does for a single seed fund.`;
}

/** The five simulation KPIs. */
export function simKpis(o: SimSummary) {
  const pp = (v: number) => (v * 100).toFixed(1) + "%";
  return {
    pIpo: pc0(o.pIpo),
    pMkt: pc0(o.pMkt),
    back: pc0(o.backIpo) + " / " + pc0(o.backMkt),
    median: pp(qtl(o.ipo, 0.5)) + " / " + pp(qtl(o.mkt, 0.5)),
    gross: fx(qtl(o.g, 0.1)) + " – " + fx(qtl(o.g, 0.9)),
  };
}

/** The simulation KPI captions. */
export const simKpiLabels = (px: number) => ({
  pIpo: "IPO buyer: chance of a 15% IRR",
  pMkt: `${buyerAt(px)}: chance of a 15% IRR`,
  back: `Chance of getting at least your money back (IPO / ${pxLabel(px)})`,
  median: `Median IRR across simulations (IPO / ${pxLabel(px)})`,
  gross: "Portfolio gross multiple, 10th to 90th percentile",
});

// ---------------------------------------------------------------------------
// Notes that name the latest close
// ---------------------------------------------------------------------------

/** "NAV per share" note under the charts. */
export function navSub(px: number): string {
  const { p0, rate, nav, pct, cross } = feeDrag(px);
  return `Fee drag on its own: a 0% portfolio return, no interest on cash, no exits and no markups. The 4.5% sales load and IPO costs take NAV to ${pct[0].toFixed(1)}% of $25 on day one; after that the 2.00% base fee, 1.17% other expenses and 0.11% money-market fund expenses take ${(rate * 100).toFixed(2)}% of each year's starting NAV, as the filings charge them on net assets, so the yearly cost shrinks as NAV falls: $${(p0 * rate).toFixed(2)} a share in year 1, $${(nav[9] * rate).toFixed(2)} in year 10, $${(nav[14] * rate).toFixed(2)} in year 15. Year 1 matches the Theia fee waterfall at ${pct[1].toFixed(1)}%. ${cross > 0 ? `NAV reaches your ${pxLabel(px)} price after about ${cross.toFixed(1)} years.` : `Your ${pxLabel(px)} price is above the Day-1 NAV of $${p0.toFixed(2)}, so NAV starts below it.`}`;
}

/** The price chart note's date: "Closes run through Dec 18, 2026" in the artifact. */
export const closesThrough = (lastDate: string) => `Closes run through ${monthDayYear(lastDate)}`;

/** The one close where the site's prices differ from the artifact's sources: "RVI on Apr 9 ($25.71 against $25.70)". */
export const pxSourceDiff = () => {
  const d = PX_SOURCE_DIFF;
  return `${d.fund} on ${monthDay(d.date)} ($${d.site.toFixed(2)} against $${d.artifact.toFixed(2)})`;
};

/** Appendix C's note on the buyer; given ARTIFACT_CLOSE it is the artifact's sentence. */
export function buyerMethodNote(latest: Close): string {
  return `The buyer at your purchase price (set at the top; ${pxLabel(latest.close)}, the ${monthDay(latest.date)} close, by default) is treated as buying at the IPO date and holding to year 15; the discount to NAV then closes only through payouts and the year-15 sale price.`;
}

// ---------------------------------------------------------------------------
// Chart labels and tooltips
// ---------------------------------------------------------------------------

/** Cumulative cash back chart: the end-of-line labels, each as [label, value]. */
export function dpiLabels() {
  const yc = ycLine();
  const end = (k: "med" | "q") => CAE[k][CAE[k].length - 1];
  return {
    returned: "1x returned",
    med: [BENCH.med.label, end("med").toFixed(2) + "x"],
    q: [BENCH.q.label, end("q").toFixed(2) + "x"],
    d: [BENCH.d.label, DPIE.d[DPIE.d.length - 1].toFixed(2) + "x"],
    yc: ["YC Demo Day fund, average batch", yc[15].toFixed(2) + "x"],
  };
}

/** Cumulative cash back chart: tooltip at fund age t (1–15). */
export function dpiTip(t: number): string[] {
  const yc = ycLine(),
    out = [`Year ${t}`, `YC Demo Day fund, average batch: ${yc[t].toFixed(2)}x`];
  const b = (k: "med" | "q" | "d") => (benchAt(k, t) as number).toFixed(2);
  if (t <= 8.5) return [...out, `Seed funds: median ${b("med")}x · top quartile ${b("q")}x · top decile ${b("d")}x`];
  const i = CAA.indexOf(t);
  if (i < 0) return out;
  return [
    ...out,
    `All US VC (Cambridge): median ${CAE.med[i].toFixed(2)}x · top quartile ${CAE.q[i].toFixed(2)}x`,
    `${CAV[i]} vintage at this age: ${CAP.med[i].toFixed(2)}x · ${CAP.q[i].toFixed(2)}x`,
  ];
}

/** NAV-per-share chart labels. */
export function navLabels(px: number) {
  const { H, pct, mk } = feeDrag(px);
  return {
    price: `Your ${pxLabel(px)} = ${mk.toFixed(1)}% of $25`,
    start: `$25 IPO price 100% → Day-1 NAV ${pct[0].toFixed(1)}%`,
    end: `Year ${H}: ${pct[H].toFixed(1)}%`,
  };
}

/** NAV-per-share chart: tooltip at year t (0–15). */
export function navTip(px: number, t: number): string[] {
  const { p0, rate, nav, pct } = feeDrag(px);
  return t
    ? [`Year ${t}`, `NAV $${nav[t].toFixed(2)} a share`, `${pct[t].toFixed(1)}% of $25 · fees this year $${(nav[t - 1] * rate).toFixed(2)}`]
    : [`Day-1 NAV $${p0.toFixed(2)} a share`, `${pct[0].toFixed(1)}% of $25 after the load and IPO costs`];
}

/** Exit proceeds against fees: tooltip at year t. */
export function flowsTip(M: ModelResult, t: number): string[] {
  return [
    `Year ${t}`,
    `Exit proceeds $${M.proc[t].toFixed(1)}M`,
    `Fees $${M.fees[t].toFixed(1)}M · incentive $${M.inc[t].toFixed(1)}M`,
    `Paid out $${M.dist[t].toFixed(1)}M · NAV $${M.nav[t].toFixed(1)}M`,
  ];
}

/** Net IRR by entry valuation: the entry marker's label, when the entry is within the chart's $10–60M. */
export const irrEntryLabel = (entry: number, x1 = 60) => (entry <= x1 ? `$${entry}M` : `Your $${entry}M entry is off this chart`);

/** Net IRR by entry valuation: tooltip at entry x ($10–60M). */
export function irrTip(C: Curves, x: number): string[] {
  const j = x - C.xs[0];
  return [`Entry $${x}M`, `YC Demo Day data: ${fp(C.yi[j])}`, `Average US seed round: ${fp(C.si[j])}`];
}

/** Chance of a 15% IRR by entry valuation: tooltip at entry x ($12–100M). */
export function chanceTip(C: SimCurve, px: number, x: number): string[] {
  return [`Entry $${x}M`, `IPO buyer at $25: ${pc0(curveAt(C, C.ipo, x))} chance of 15%`, `${buyerAt(px)}: ${pc0(curveAt(C, C.mkt, x))}`];
}

/**
 * Share of simulations at or above each IRR: the medians' labels (lower median first, as the chart
 * places them) and the labels of the two dots on the 15% line.
 */
export function shareLabels(o: SimSummary, px: number) {
  const medians = (
    [
      ["ipo", qtl(o.ipo, 0.5)],
      ["mkt", qtl(o.mkt, 0.5)],
    ] as ["ipo" | "mkt", number][]
  ).sort((a, b) => a[1] - b[1]);
  return {
    target: "15% target",
    medians: medians.map(([key, m]) => ({ key, m, text: `Median ${(m * 100).toFixed(1)}%` })),
    dots: [
      { key: "ipo" as const, p: o.pIpo, text: `IPO buyer: ${pc0(o.pIpo)}` },
      { key: "mkt" as const, p: o.pMkt, text: `${pxLabel(px)}: ${pc0(o.pMkt)}` },
    ],
  };
}

/** Share of simulations at or above each IRR: tooltip at IRR v (a fraction, to the cent). */
export function shareTip(o: SimSummary, px: number, v: number): string[] {
  return [`IRR of ${Math.round(v * 100)}% or more`, `IPO buyer: ${pc0(shareAtLeast(o.ipo, v))} of runs`, `${buyerAt(px)}: ${pc0(shareAtLeast(o.mkt, v))}`];
}

/** Discount to NAV needed: the chart's labels. `cross` is the entry ($M) up to which the price earns 15%. */
export function discLabels(D: DiscCurve, px: number, entry: number, x1 = 60) {
  const today = discAt(px),
    ci = discCross(D.pi, px),
    pi = D.pi[entry - 10];
  return {
    cross: ci,
    crossText: ci != null ? `Your price earns 15% up to a $${ci.toFixed(0)}M entry` : null,
    crossShort: ci != null ? `15% only up to $${ci.toFixed(0)}M` : null,
    irr: "15% IRR",
    tvpi: `${DDF_TVPI}x`,
    today: `${pxLabel(px)}: ${today.toFixed(1)}%`,
    entry:
      entry <= x1
        ? `$${entry}M: buy at $${pi.toFixed(2)}, ${discAt(pi).toFixed(0)}% below NAV`
        : `Your $${entry}M entry is off this chart: buy at $${pi.toFixed(2)}, ${discAt(pi).toFixed(0)}% below NAV`,
    entryShort: `$${entry}M: $${pi.toFixed(2)}, ${discAt(pi).toFixed(0)}% off NAV`,
  };
}

/** Discount to NAV needed: tooltip at entry x ($10–60M); `C` is curves() at the same options. */
export function discTip(D: DiscCurve, C: Curves, px: number, x: number): string[] {
  const pi = D.pi[x - 10],
    pm = D.pm[x - 10];
  return [
    `Entry $${x}M`,
    `15% IRR: buy at $${pi.toFixed(2)}, ${discAt(pi).toFixed(1)}% below NAV`,
    `${DDF_TVPI}x: buy at $${pm.toFixed(2)}, ${discAt(pm).toFixed(1)}% below NAV`,
    `At ${pxLabel(px)}: ${fp(C.ym[x - 10])} IRR`,
  ];
}

/** Price needed for 15%: each scenario's right-margin label (long and narrow forms). */
export function scenLabels(SP: readonly ScenPrice[]) {
  return SP.map((x) => ({ e: x.e, text: `$${x.px.toFixed(2)} · $${x.e}M entry`, short: `$${x.e}M: $${x.px.toFixed(2)}` }));
}

/** Price needed for 15%: tooltip for the close on an ISO date. */
export function scenTip(SP: readonly ScenPrice[], date: string, close: number): string[] {
  return [
    `${monthDay(date)} close: $${close.toFixed(2)}`,
    ...SP.map((x, k) => `${SCN[k][2]}: needs $${x.px.toFixed(2)} or less (${close <= x.px ? "met" : "not met"})`),
  ];
}

/** RVI vs RVII price chart: a series' end label ("RVII 51") and tooltip row; prices are indexed to the $25 IPO = 100. */
export const pxIndex = (close: number) => (close / 25) * 100;
export const pxEndLabel = (name: string, close: number) => `${name} ${pxIndex(close).toFixed(0)}`;
export const pxPeakLabel = (date: string, close: number) => `RVI peak ${pxIndex(close).toFixed(0)} ($${close.toFixed(2)}, ${monthDay(date)})`;
export const pxTipRow = (name: string, date: string, close: number) => `${name}: ${pxIndex(close).toFixed(1)} ($${close.toFixed(2)}, ${monthDay(date)})`;

/** YC Demo Day valuations chart labels. */
export function valLabels(narrow = false) {
  const g15 = VALG.find((g) => g.y === "2015") as ValGroup,
    gl = VALG[VALG.length - 1],
    lm = SEEDM[SEEDM.length - 1];
  return {
    gap: narrow ? "No YC figures, 2016\u201320" : "No public YC figures, 2016\u201320",
    model: "Model $12M",
    seed: narrow ? "$" + lm[1] + "M" : "Seed median $" + lm[1] + "M",
    y2015: "2015 ~$" + g15.v.toFixed(0) + "M",
    last: narrow ? "$" + gl.v.toFixed(0) + "M" : "2026 $" + gl.v.toFixed(0) + "M",
  };
}

/** A per-mark tooltip: rendered as "<b>title</b>: value", then the notes. */
export type MarkTip = { title: string; value: string; notes: string[] };

export const valGroupTip = (g: ValGroup): MarkTip => ({
  title: `${g.y} blended estimate`,
  value: `$${g.v.toFixed(1)}M`,
  notes: [`Geometric mean of ${g.n} figure${g.n > 1 ? "s" : ""}${g.un ? ", none with a stated source" : ""}`],
});

export const valTip = (r: ValRow): MarkTip => ({
  title: r[4],
  value: r[1] != null ? "$" + r[1] + "M" : "$" + r[2] + "\u2013" + r[3] + "M",
  notes: [r[5], r[6]],
});

export const seedMedianTip = ([, v, l, src]: (typeof SEEDM)[number]): MarkTip => ({
  title: `US seed rounds, ${l}`,
  value: `$${v}M`,
  notes: [`Median post-money (${src}, all US seed, not YC)`],
});

export const seedRangeTip = ([, lo, hi, l]: (typeof SEEDR)[number]): MarkTip => ({
  title: `Seed note caps, ${l}`,
  value: `$${lo}\u2013${hi}M`,
  notes: ["Typical terms across the seed market, not YC-specific", "TechCrunch (a super angel), Mar 2015"],
});

/** Every valuations-chart mark tooltip, in the artifact's order: blended groups, reported figures, seed medians, seed ranges. */
export const valTips = (): MarkTip[] => [...VALG.map(valGroupTip), ...VAL.map(valTip), ...SEEDM.map(seedMedianTip), ...SEEDR.map(seedRangeTip)];
