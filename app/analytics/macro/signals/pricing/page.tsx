import type { Metadata } from "next";
import { Figure } from "@/components/macro/Figure";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { Block, CheckGlyph, ClickInFoot, PageIntro, ResponsiveTable, type Column } from "@/components/macro/regime/evidence";
import { NoRegimeData } from "@/components/macro/regime/NoRegimeData";
import { GapBar, PricingParts, flagFrequencyText, gapPctileSentence } from "@/components/macro/regime/PricingRows";
import { SignalsHeader } from "@/components/macro/regime/SignalsHeader";
import { Tag } from "@/components/macro/regime/ui";
import { macroSnapshots } from "@/lib/macro-data";
import { SERIES_SLOTS } from "@/lib/macro-pillars";
import type { LineChartModel } from "@/lib/macro-views";
import config from "@/lib/regime/config-v1.json";
import { PRICING_IDS } from "@/lib/regime/ids";
import {
  PRICING_BADGE,
  PRICING_LABEL,
  PRICING_NO_BADGE,
  PRICING_OUTCOME,
  PRICING_READING,
  convergenceText,
  fmtMonth,
  fmtPct,
  fmtUnit,
  num,
  ordinal,
  pricingHeadline,
  tidy,
} from "@/lib/regime/labels";
import type { PricingRow, RegimeRecord } from "@/lib/regime/schema";
import type { PricingId } from "@/lib/regime/types";
import {
  asOfItems,
  getHistory,
  getNow,
  getRecord,
  historyPoints,
  pricingFlagAt,
  pricingFlagFrequency,
  pricingGapPoints,
  pricingLastPointDiffers,
  pricingRmse,
  regimeProblems,
} from "@/lib/regime/view";

export const metadata: Metadata = {
  title: "Markets vs data · Signals · Macro · Analytics",
  description:
    "What markets imply about the next six to twelve months of US growth, inflation and policy data, against what the data alone imply and what then happened, with the test that decides whether markets have led the data.",
};

type Cfg = { pricing: { start: string; flagRmse: number; alpha: number; rows: { id: PricingId; outcome: { months: number; knownLag: number } }[] } };
const cfg = config as unknown as Cfg;
const ALPHA = cfg.pricing.alpha;
const HORIZON = Object.fromEntries(cfg.pricing.rows.map((r) => [r.id, r.outcome.months])) as Record<PricingId, number>;

/** What the data-only forecast uses, and what markets add, in words. */
const INPUTS: Record<PricingId, { data: string; markets: string }> = {
  growth: { data: "payroll growth y/y and the growth momentum coordinate", markets: "the markets' growth-pricing coordinate (equities, cyclicals vs defensives, credit and curve)" },
  inflation: { data: "core CPI y/y and the inflation momentum coordinate", markets: "the markets' inflation-pricing coordinate (commodities and the 10-year yield)" },
  policy: { data: "a reaction function on core inflation, the growth level and the real fed funds rate", markets: "the 1-year Treasury yield minus fed funds" },
};

/** "2026-11" minus k months. */
function monthsBack(ym: string, k: number): string {
  const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 - k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

type TestRow = { id: PricingId; row: PricingRow; rec: RegimeRecord["pricing"][number] | undefined };

/**
 * This month's convergence share with its counts (CONF-3): the row's
 * convergenceN and convergenceHits, else the record's when it describes the
 * same share (files written before the fields have neither; without hits the
 * text falls back to the share).
 */
function convergenceOf({ row, rec }: Pick<TestRow, "row" | "rec">): { convergenceShare: number; convergenceN?: number; convergenceHits?: number } {
  const same = rec && rec.convergenceShare === row.convergenceShare;
  const n = row.convergenceN ?? (same ? rec.convergenceN : undefined);
  const hits = row.convergenceN !== undefined ? row.convergenceHits : same && rec.convergenceN === n ? rec.convergenceHits : undefined;
  if (n === undefined) return { convergenceShare: row.convergenceShare };
  return hits === undefined ? { convergenceShare: row.convergenceShare, convergenceN: n } : { convergenceShare: row.convergenceShare, convergenceN: n, convergenceHits: hits };
}

/** How unusual today's gap is: the row's percentile, else the record's (files written before the fields have neither). */
function gapPctileOf({ row, rec }: Pick<TestRow, "row" | "rec">): { gapPctile?: number | null; gapPctileN?: number } {
  if (row.gapPctile !== undefined) return { gapPctile: row.gapPctile, gapPctileN: row.gapPctileN };
  if (rec?.gapPctile !== undefined) return { gapPctile: rec.gapPctile, gapPctileN: rec.gapPctileN };
  return {};
}

// ---------------------------------------------------------------- context series (published site data, not tested)

type Stored = { points: [string, number][]; detail?: string };

/** a − b on the months both have, in percentage points. */
function spread(a: Stored | undefined, b: Stored | undefined, from: string): [string, number][] {
  if (!a || !b) return [];
  const bm = new Map(b.points);
  return a.points.filter(([m]) => m >= from && bm.has(m)).map(([m, v]) => [m, Math.round((v - (bm.get(m) as number)) * 100) / 100]);
}

/** a ÷ b on the months both have. */
function ratio(a: Stored | undefined, b: Stored | undefined): [string, number][] {
  if (!a || !b) return [];
  const bm = new Map(b.points);
  return a.points.filter(([m]) => bm.has(m) && (bm.get(m) as number) > 0).map(([m, v]) => [m, Math.round((v / (bm.get(m) as number)) * 1000) / 1000]);
}

function contextModel(id: PricingId): { model: LineChartModel; note: string } | null {
  const snaps = macroSnapshots();
  const s = snaps.markets.series as Record<string, Stored | undefined>;
  if (id === "growth") {
    const sig = snaps.signals.series as Record<string, Stored | undefined>;
    const pts = ratio(sig.copper, sig.gold);
    if (!pts.length) return null;
    return {
      model: {
        id: "ctx-copper-gold",
        label: "Copper price per metric ton divided by gold price per troy ounce, monthly averages",
        unit: "",
        digits: 2,
        series: [{ key: "cg", label: "Copper/gold ratio", color: SERIES_SLOTS[0], points: pts }],
      },
      note: "Copper in dollars per metric ton divided by gold in dollars per troy ounce, both World Bank Pink Sheet monthly averages. Copper tends to rise with industrial demand and gold with caution, so the ratio is often read as a growth gauge. It starts in 1985 on this site, is shown for context and is never tested or used as an input.",
    };
  }
  if (id === "inflation") {
    const pts = spread(s.t10y, s.tips10y, "2003-01");
    if (!pts.length) return null;
    return {
      model: {
        id: "ctx-breakeven",
        label: "10-year breakeven inflation, monthly average, percent",
        unit: "%",
        digits: 2,
        series: [{ key: "be", label: "10-year breakeven", color: SERIES_SLOTS[0], points: pts }],
        refs: [{ value: 2, label: "2%" }],
      },
      note: "The 10-year Treasury yield minus the 10-year TIPS yield (H.15 monthly averages): the inflation rate at which nominal and inflation-protected bonds pay the same. It starts in 2003, too late to test, so it is shown beside the readout and never enters it.",
    };
  }
  if (id === "policy") {
    const pts = spread(s.t2y, s.fed_funds, "1976-06");
    if (!pts.length) return null;
    return {
      model: {
        id: "ctx-2y-ff",
        label: "2-year Treasury yield minus fed funds, monthly average, percentage points",
        unit: " pp",
        digits: 2,
        series: [{ key: "s", label: "2y − fed funds", color: SERIES_SLOTS[0], points: pts }],
        refs: [{ value: 0, label: "0" }],
      },
      note: "The 2-year Treasury yield minus the effective fed funds rate (H.15 monthly averages): positive when markets price hikes over the next two years, negative when they price cuts. A longer-horizon cousin of the 1-year spread the readout uses; shown for context and never tested.",
    };
  }
  return null;
}

export default function PricingPage() {
  const now = getNow();
  const intro = (
    <PageIntro
      shows="For growth, inflation and policy: what markets imply about the next 6 to 12 months of the data, what the data alone imply, and what then happened, every month since 1972, with the test that decides whether the gap between the two has ever told you anything."
      feeds={`The takeaways' “What markets are pricing” rows come from here. A gap is flagged when it is at least half the data-only forecast's typical error. The badge “${PRICING_BADGE}” appears only on a readout that passes its test; otherwise the row is context. Gaps never enter the asset tilts.`}
    />
  );
  if (!now) {
    return (
      <div>
        <SignalsHeader title="Markets vs data" asOf={null} />
        {intro}
        <div className="mt-6">
          <NoRegimeData problems={regimeProblems()} />
        </div>
      </div>
    );
  }

  const history = getHistory();
  const record = getRecord();
  const rows: TestRow[] = PRICING_IDS.map((id) => ({
    id,
    row: now.pricing.find((p) => p.id === id) as PricingRow,
    rec: record?.pricing.find((p) => p.id === id),
  }));
  const unitOf = (id: PricingId) => now.pricing.find((p) => p.id === id)?.unit ?? "pp";

  const testColumns: Column<TestRow>[] = [
    {
      key: "readout",
      label: "Readout",
      phone: "title",
      className: "text-fg",
      render: (r) => (
        <span>
          <span className="font-medium">{PRICING_LABEL[r.id]}</span>
          <span className="block text-[11px] font-normal text-muted">{PRICING_OUTCOME[r.id]}</span>
        </span>
      ),
    },
    { key: "ic", label: "Rank correlation", align: "right", render: (r) => (r.rec ? num(r.rec.icU, 3) : "—") },
    { key: "pct", label: "Placebo percentile", align: "right", render: (r) => (r.rec ? ordinal(r.rec.pct) : "—") },
    { key: "pPen", label: "p, penalised", align: "right", render: (r) => (r.rec ? num(r.rec.pPen, 2) : num(r.row.pPen, 2)) },
    {
      key: "pHolm",
      label: `p, Holm (bar ≤ ${num(ALPHA, 2)})`,
      align: "right",
      render: (r) =>
        r.rec ? (
          <span className="inline-flex items-center justify-end gap-1">
            <CheckGlyph ok={r.rec.pHolm <= ALPHA} />
            {num(r.rec.pHolm, 2)}
          </span>
        ) : (
          "—"
        ),
    },
    { key: "conv", label: "Flagged gaps the data then closed", align: "right", render: (r) => convergenceText(convergenceOf(r), pricingFlagFrequency(history, r.id)?.flagged).cell },
    {
      key: "result",
      label: "Result",
      phone: "full",
      render: (r) => (r.row.badge ? <Tag kind="tested">{PRICING_BADGE}</Tag> : <Tag kind="context">{PRICING_NO_BADGE}</Tag>),
    },
  ];

  const holmDisagrees = rows.filter((r) => r.rec && r.row.badge !== r.rec.pHolm <= ALPHA);

  return (
    <div>
      <SignalsHeader title="Markets vs data" asOf={asOfItems(now)} />
      <PageIntro
        shows="For growth, inflation and policy: what markets imply about the next 6 to 12 months of the data, what the data alone imply, and what then happened, every month since 1972, with the test that decides whether the gap between the two has ever told you anything."
        feeds={
          <>
            The takeaways&apos; &ldquo;What markets are pricing&rdquo; rows come from here. A gap is flagged when it is at least half the data-only
            forecast&apos;s typical out-of-sample error. The badge &ldquo;{PRICING_BADGE}&rdquo; appears only on a readout that passes its test;
            otherwise the row is labelled {PRICING_NO_BADGE}. Gaps never enter the asset tilts.
          </>
        }
        sections={[
          { id: "tests", label: "The tests" },
          ...PRICING_IDS.map((id) => ({ id: `readout-${id}`, label: PRICING_LABEL[id] })),
        ]}
      />

      <Block
        id="tests"
        title="Have markets led the data?"
        meta={`Out of sample from ${fmtMonth(cfg.pricing.start)}`}
        className="mt-6"
        caption={
          <>
            <p>
              Each month, two forecasts of the same data are fitted on everything published by then: one from the data alone, one with markets added.
              The test asks whether the gap between them (with market prices minus data alone) ranks with what the data then did beyond the data-only
              forecast. Rank correlation: that relationship across all months, 0 meaning none. Placebo percentile: where it sits among the same
              statistic with markets shifted against the data by at least five years, which keeps each series&apos; own patterns but breaks their
              timing. p, penalised: the one-sided placebo p multiplied by the number of specifications tried. p, Holm: after adjusting for the three
              readouts tested together. The badge needs p, Holm of {num(ALPHA, 2)} or less.
            </p>
            <p>
              Flagged gaps the data then closed: of past months with a flagged gap and a known outcome, the share in which the data then moved
              toward where markets were, with how many such months it rests on, or a note when there are none yet. Descriptive; it is not the
              test.
            </p>
          </>
        }
      >
        <ResponsiveTable columns={testColumns} rows={rows} rowKey={(r) => r.id} caption="Pricing readout tests" />
        {holmDisagrees.length ? (
          <p className="mt-3 text-[11px] leading-relaxed text-muted">
            Note: for {holmDisagrees.map((r) => PRICING_LABEL[r.id].toLowerCase()).join(" and ")}, the badge in this month&apos;s output and the
            stored Holm p disagree. The page shows both as published and does not recompute either; the badge shown is the one in this month&apos;s
            output, and the disagreement is listed under the method page&apos;s cross-file checks.
          </p>
        ) : null}
      </Block>

      {rows.map(({ id, row, rec }) => {
        const unit = unitOf(id);
        const flagAt = pricingFlagAt(record, id);
        const rmse = pricingRmse(record, id);
        const h = HORIZON[id];
        const recentFrom = monthsBack(now.meta.decisionMonth, 180);
        const forecastModel: LineChartModel | null = history
          ? {
              id: `pricing-${id}`,
              label: `${PRICING_LABEL[id]}: forecasts of the ${PRICING_OUTCOME[id]} and what happened, ${unit === "bp" ? "basis points" : "percentage points"}`,
              unit: unit === "bp" ? " bp" : " pp",
              digits: unit === "bp" ? 0 : 2,
              series: [
                { key: "aug", label: "With market prices", color: SERIES_SLOTS[0], points: historyPoints(history, history.pricing[id].marketImplied, { from: recentFrom, digits: 2 }) },
                { key: "data", label: "Data alone", color: SERIES_SLOTS[1], points: historyPoints(history, history.pricing[id].dataOnly, { from: recentFrom, digits: 2 }) },
                { key: "actual", label: "What happened", color: "#0a1628", points: historyPoints(history, history.pricing[id].actual, { from: recentFrom, digits: 2 }) },
              ],
            }
          : null;
        const gap = history ? pricingGapPoints(history, id) : null;
        const gapModel: LineChartModel | null =
          gap && gap.points.length
            ? {
                id: `gap-${id}`,
                label: `${PRICING_LABEL[id]}: gap, with market prices minus data alone, ${unit === "bp" ? "basis points" : "percentage points"}`,
                unit: unit === "bp" ? " bp" : " pp",
                digits: unit === "bp" ? 0 : 2,
                series: [{ key: "gap", label: "Gap", color: SERIES_SLOTS[0], points: gap.points }],
                // Unlabelled: the bar's value is in the subtitle, so the two dashed lines need no inline text to collide with the line.
                refs: flagAt ? [{ value: flagAt, label: "" }, { value: -flagAt, label: "" }] : [{ value: 0, label: "" }],
                bands: gap.flagged,
                bandLabel: "Flagged months",
              }
            : null;
        const flagCount = pricingFlagFrequency(history, id);
        const freq = flagFrequencyText(flagCount);
        const conv = convergenceText(convergenceOf({ row, rec }), flagCount?.flagged);
        const unusual = gapPctileSentence(gapPctileOf({ row, rec }));
        const pricedPath = id === "policy" ? now.regime.chips.find((c) => c.id === "pricedPath") : undefined;
        const ctx = contextModel(id);
        return (
          <section key={id} id={`readout-${id}`} aria-labelledby={`readout-${id}-title`} className="mt-10 scroll-mt-16">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 id={`readout-${id}-title`} className="font-display text-xl font-semibold text-fg">
                {PRICING_LABEL[id]}
              </h2>
              {row.badge ? <Tag kind="tested">{PRICING_BADGE}</Tag> : <Tag kind="context">{PRICING_NO_BADGE}</Tag>}
            </div>
            <p className="mt-1 max-w-[48rem] text-[13px] leading-relaxed text-fg-soft">
              Forecasts the {PRICING_OUTCOME[id]} ({unit === "bp" ? "basis points" : "percentage points"}, over {h} months). Data alone: {INPUTS[id].data}.
              Markets add {INPUTS[id].markets}.
            </p>

            <Block id={`now-${id}`} title={pricingHeadline(row)} meta={`${PRICING_READING[id]} ${fmtPct(row.now)} observed ${fmtMonth(row.obsMonth)}`} className="mt-4">
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)] sm:items-center">
                <div>
                  <PricingParts row={row} flagAt={flagAt} className="text-[13px]" />
                  {pricedPath ? (
                    <p className="mt-2 text-[12px] leading-snug text-fg-soft">
                      <Tag kind="context" className="mr-1.5 align-[1px]">
                        Fact
                      </Tag>
                      Priced path, not a forecast: {tidy(pricedPath.native)}, {fmtMonth(pricedPath.obsMonth)}.
                    </p>
                  ) : null}
                </div>
                <div>
                  <p className="mb-1 text-[11px] text-muted">Gap against the flag bar (dashed)</p>
                  <GapBar gap={row.gap} flagAt={flagAt} unit={unit} />
                </div>
              </div>
              <p className="mt-3 border-t border-rule pt-3 text-[12px] leading-relaxed text-fg-soft">
                {rmse != null ? (
                  <>
                    The data-only forecast&apos;s typical out-of-sample error is {fmtUnit(rmse, unit, false)}; a gap is flagged at half that,{" "}
                    {fmtUnit(rmse * cfg.pricing.flagRmse, unit, false)}.{" "}
                  </>
                ) : null}
                {unusual ? `${unusual} ` : ""}
                {freq ? `${freq}. ` : ""}
                {conv.none
                  ? `No record yet of the data moving toward markets after a flagged gap: ${conv.phrase} (descriptive, not tested).`
                  : `After past flagged gaps, the data then moved toward markets ${conv.phrase}; a coin flip would give about 50% (descriptive, not tested).`}{" "}
                {rec ? (
                  <span className="text-muted">
                    Test: rank correlation {num(rec.icU, 3)}, {ordinal(rec.pct)} placebo percentile, p {num(rec.pPen, 2)} penalised, {num(rec.pHolm, 2)} Holm.
                  </span>
                ) : null}
              </p>
            </Block>

            {forecastModel ? (
              <Figure
                scrollMargin="scroll-mt-16"
                id={`history-${id}`}
                title="Forecasts and what happened"
                subtitle={`Each month's forecast of the next ${h} months, ${unit}, last 15 years`}
                caption={
                  <p>
                    Each point is the forecast made that month, plotted at the month it was made, and what then happened over the following {h}{" "}
                    months. The last {h} months have no outcome yet. Forecasts are walk-forward: refitted monthly on data published by then. The
                    test covers every month from {fmtMonth(cfg.pricing.start)}; the chart shows the last 15 years so the three lines can be told apart,
                    and the gap chart below runs the full period.
                    Outcomes use {id === "growth" ? "first-release payrolls" : id === "inflation" ? "unrevised CPI" : "the effective fed funds rate"}.
                    {pricingLastPointDiffers(history, now, id)
                      ? ` Note: the chart's last point, from the history file, differs from this month's readout above; the readout is this month's official output, and the disagreement is listed under the method page's cross-file checks.`
                      : ""}
                  </p>
                }
              >
                <MacroLineChart model={forecastModel} height={240} plainLegend />
              </Figure>
            ) : null}

            {gapModel ? (
              <Figure
                scrollMargin="scroll-mt-16"
                id={`gap-${id}`}
                title="The gap, and when it was flagged"
                subtitle={`With market prices minus data alone, ${unit}${flagAt ? ` · flag bar ±${fmtUnit(flagAt, unit, false)} (dashed)` : ""}${freq ? ` · ${freq.toLowerCase()}` : ""}`}
                caption={<p>Shaded: months the gap was flagged at the time. The dashed lines mark the flag bar on either side.</p>}
              >
                <MacroLineChart model={gapModel} height={200} plainLegend />
              </Figure>
            ) : null}

            {ctx ? (
              <Figure
                scrollMargin="scroll-mt-16"
                id={`context-${id}`}
                title={`Context: ${ctx.model.series[0].label}`}
                subtitle="Published site data · not tested · not an input"
                caption={<p>{ctx.note}</p>}
              >
                <div className="mb-2">
                  <Tag kind="context">Context, not tested</Tag>
                </div>
                <MacroLineChart model={ctx.model} height={180} plainLegend />
              </Figure>
            ) : null}
          </section>
        );
      })}

      <ClickInFoot current="pricing" />
    </div>
  );
}
