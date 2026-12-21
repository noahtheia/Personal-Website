import type { Metadata } from "next";
import Link from "next/link";
import { Figure, SourceList } from "@/components/macro/Figure";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { RegimeChart } from "@/components/macro/RegimeChart";
import { FlagList, MarketBoard, PricingTable, RegimeMatrix } from "@/components/macro/Signals";
import { PageHeader } from "@/components/site/PageHeader";
import { macroRetrieved, signalsView } from "@/lib/macro-data";
import { SERIES_SLOTS } from "@/lib/macro-pillars";
import { REGIMES } from "@/lib/macro-regime";
import { periodLabel } from "@/lib/macro-series";
import { CHANCE, MIN_STATE_MONTHS, NEAR_LINE, PASS_T } from "@/lib/regime-signals";
import { LEAD_MONTHS, POLICY_MONTHS, TRAIL_MONTHS } from "@/lib/signals-view";

export const metadata: Metadata = {
  title: "Signals · Macro · Analytics",
  description:
    "What markets price for growth, inflation and rates against what the data show and against history, what today's prices imply for the next months of data, and the regimes whose record says something about what 14 assets returned next.",
};

const GAP_CAPTIONS: Record<string, string> = {
  growth:
    "Markets: the mean of four market moves, each scored against its own prior 10 years: the S&P 500's 6-month total return, high-yield bonds' 6-month return less 7–10 year Treasuries', small caps' less the S&P 500's, and the 6-month change in the copper/gold price ratio. The growth index is the growth page's, extended back before 2010 on fewer components.",
  inflation:
    "Markets: the mean of three readings, each scored against its own prior 10 years: the 10-year breakeven inflation rate (the 10-year Treasury yield less the 10-year TIPS yield), its 6-month change, and the 6-month return on a broad commodity index. Breakevens start in 2003, so the market side, which needs five years of history, starts in 2008.",
  policy:
    "Priced by markets: the 2-year Treasury yield less the effective fed funds rate, roughly where markets expect policy to average over two years compared with today. Taylor rule: a 1993 Taylor rule with the Laubach-Williams neutral rate and output gap and core PCE inflation, less fed funds. The neutral rate and output gap are estimated with hindsight, so the rule's history is cleaner than it looked at the time.",
};

const OTHER_PAGES = [
  { href: "/analytics/macro/recession", label: "Recession risk" },
  { href: "/analytics/macro/policy", label: "Policy stance" },
  { href: "/analytics/macro/commodities", label: "Commodities" },
  { href: "/analytics/macro/valuation", label: "Valuation" },
];

const link = "underline decoration-dotted underline-offset-2 hover:text-fg-soft";

export default function SignalsPage() {
  const view = signalsView();
  const { record } = view;
  const flagCount = view.pricing.filter((p) => p.extreme).length + view.flags.length;
  const chance = Math.round(record.tested * CHANCE);
  const singleChance = Math.round(view.single.tested * CHANCE);
  const fmt = (v: number, unit: string) => `${v < 0 ? "−" : v > 0 ? "+" : ""}${Math.abs(v).toFixed(2)}${unit === "pp" ? " pp" : "σ"}`;

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Signals"
        lede="What markets price for growth, inflation and interest rates, set against what the data show and against each reading's own history, and which regimes, not single readings, have said something about what assets returned next. The flags at the top are what passes the bar this month."
      />
      <p className="mt-3 text-[12px] text-muted">
        Single-topic signal pages:{" "}
        {OTHER_PAGES.map((p, i) => (
          <span key={p.href}>
            {i ? " · " : ""}
            <Link href={p.href} className={link}>
              {p.label}
            </Link>
          </span>
        ))}
      </p>

      <Figure
        id="flags"
        title="Flagged now"
        subtitle={`${flagCount} ${flagCount === 1 ? "flag" : "flags"} · snapshot retrieved ${macroRetrieved()}`}
        caption={
          <>
            <p>
              A pricing flag appears when the gap between what markets price and what the data show sits in the outer 15% of its
              history. A regime flag appears when a family&apos;s current state has an asset whose return over cash after past months
              in that state differs from the average with a t-statistic of at least {PASS_T} (Newey-West), both halves of the sample
              agreeing and at least {MIN_STATE_MONTHS} months in the state. Of {record.tested} regime, asset and horizon tests,{" "}
              {record.passed} pass; chance alone would let about {chance} through. By a comparable bar applied to one reading at a
              time (each index, its 3-month change and each gap), {view.single.passed} of {view.single.tested} pass, against about{" "}
              {singleChance} by chance: the regimes carry more than any single reading.
            </p>
            <p className="mt-2">
              A state is borderline when a reading that defines it sits within {NEAR_LINE} of the line. Historical averages over
              revised data, not forecasts or advice.
            </p>
          </>
        }
      >
        <FlagList view={view} />
      </Figure>

      <Figure
        id="pricing"
        title="What markets price for the data"
        subtitle={`Each gap, and the next ${LEAD_MONTHS} months of data (${POLICY_MONTHS} for rates) with today's prices and from the data alone`}
        caption={
          <p>
            Each outcome is fitted, month by month since the start shown, on the data&apos;s own latest reading (for CPI, its rate over
            the past year), then again with the market reading added. &ldquo;Data alone&rdquo; is the first fit&apos;s prediction for
            today, &ldquo;With prices&rdquo; the second&apos;s; R² is the share of the outcome&apos;s ups and downs each fit explains, and
            t the market reading&apos;s t-statistic (Newey-West, so overlapping windows do not count twice). Where t is under 2 in
            size, shown in grey, markets add little. The fed funds row predicts the change from the 2-year yield less fed funds
            alone; its &ldquo;data alone&rdquo; figure is the average change since 1990. Gaps and percentiles are as on the charts
            below.
          </p>
        }
      >
        <PricingTable rows={view.pricing} />
      </Figure>

      <Figure
        id="map"
        title="The data and markets on one map"
        subtitle={`Growth against inflation · last ${TRAIL_MONTHS} months · σ from trend`}
        caption={
          <p>
            Each dot is a month, darker as it gets more recent. Data: the growth and inflation indexes. Markets: growth and
            inflation as markets price them (the two composites above), on the same scale. When the two sit in different quadrants,
            markets price a regime the data have not reached, or have left. The table gives each regime family&apos;s state in its
            latest month with every reading; the record below tests them all.
          </p>
        }
      >
        <div className="grid gap-6 lg:grid-cols-[minmax(0,40rem)_minmax(0,1fr)]">
          <RegimeChart
            trails={[
              { key: "data", label: "Data", color: SERIES_SLOTS[1], points: view.trails.data },
              { key: "markets", label: "Markets", color: SERIES_SLOTS[0], points: view.trails.markets },
            ]}
            growthColor="#5a6478"
            inflationColor="#5a6478"
            xLabel="Growth →"
            yLabel="Inflation →"
          />
          <div className="text-[12px]">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">Where each family stands</h3>
            <ul className="mt-2 divide-y divide-rule">
              {record.families.map((f) => {
                const now = f.current;
                const state = f.rows.find((r) => r.key === now?.key);
                const near = now?.readings.filter((r) => Math.abs(r.value) < NEAR_LINE) ?? [];
                return (
                  <li key={f.id} className="py-2">
                    <span className="block text-[11px] text-muted">{f.title}</span>
                    <span className="font-semibold text-fg">{state?.label ?? "—"}</span>
                    {now ? (
                      <span className="block text-[11px] text-fg-soft">
                        {periodLabel(now.date)} · {now.readings.map((r) => `${r.label.toLowerCase()} ${fmt(r.value, r.unit)}`).join(", ")}
                        {near.length ? <span className="text-muted"> · borderline</span> : null}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-[11px] leading-snug text-muted">
              The quadrants: {Object.values(REGIMES)
                .map((r) => `${r.label.toLowerCase()}, ${r.blurb}`)
                .join("; ")}
              .
            </p>
          </div>
        </div>
      </Figure>

      <Figure
        id="readings"
        title="Market readings against their history"
        subtitle="The readings behind the market side · latest month"
        caption={
          <p>
            Growth and inflation readings are the components of the two market composites; the rate path is the 2-year Treasury
            yield less fed funds. Each composite is the mean of its components&apos; scores, so a reading far from zero here pulls its
            side of the gap.
          </p>
        }
      >
        <MarketBoard readings={view.board} />
      </Figure>

      <Figure id="history" title="How far apart, over time" subtitle="Each gap's two sides month by month · NBER recessions shaded">
        <div className="space-y-8">
          {view.gaps.map((g, i) => (
            <section key={g.id} aria-labelledby={`gap-${g.id}-title`}>
              <h3 id={`gap-${g.id}-title`} className="text-[13px] font-semibold text-fg">
                {g.id === "policy" ? "Policy path: priced and by the rule" : `${g.label}: priced by markets and in the data`}
                <span className="ml-2 text-[11px] font-normal text-muted">
                  {g.id === "policy" ? "percentage points above or below fed funds" : "σ from each one's own trend"}
                </span>
              </h3>
              <div className="mt-1">
                <MacroLineChart model={view.charts[i]} />
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">{GAP_CAPTIONS[g.id]}</p>
            </section>
          ))}
        </div>
      </Figure>

      <Figure
        id="record"
        title="Regime record"
        subtitle="Annualized return over cash after months in each state, less the average · percentage points"
        caption={
          <>
            <p>
              Each cell is an asset&apos;s annualized return over 3-month Treasury bills in the 3 or 12 months after months in the
              state, starting a month later to allow for publication, less its average after every month the family covers. Hover
              a cell for the full figures. Shading follows the t-statistic of in-state against other months (Newey-West, with a
              bandwidth of twice the horizon and at least 12 months, which covers both overlapping returns and how long states
              last); a ring marks a pass: |t| ≥ {PASS_T} with the in-state edge the same sign in both halves of the sample. A dash
              means fewer than {MIN_STATE_MONTHS} months in the state with that asset&apos;s history; states that rare for every
              asset are left out unless they are today&apos;s.
            </p>
            <p className="mt-2">
              The families that read market pricing start in 2008, when breakevens give the inflation side enough history; the
              rest start in 1990. The index histories use today&apos;s revised data and, before 2010, rest on a third of each
              index&apos;s components, so the record is kinder to the indexes than a real-time one would be. States overlap across
              families, so a result in one family often shows up in another; read the families as views of the same history, not
              independent evidence.
            </p>
          </>
        }
      >
        <div className="space-y-6">
          {record.horizons.map((h) => (
            <section key={h} aria-labelledby={`record-${h}`}>
              <h3 id={`record-${h}`} className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
                Next {h} months
              </h3>
              <RegimeMatrix record={record} horizon={h} />
            </section>
          ))}
        </div>
      </Figure>

      <section className="mt-8 rounded-sm border border-rule bg-surface p-4 text-[13px] leading-relaxed text-fg-soft sm:p-5">
        <h2 className="font-display text-lg font-semibold text-fg">How the signals work</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5">
          <li>
            <span className="font-medium text-fg">Read what markets price.</span> Growth: stocks&apos; 6-month return, high yield
            against Treasuries, small caps against large and copper against gold. Inflation: the 10-year breakeven rate, its
            6-month change and commodities. Each is scored against its own prior 10 years and averaged, so markets and the
            indexes share a scale. Rates: the 2-year yield less fed funds against a Taylor rule.
          </li>
          <li>
            <span className="font-medium text-fg">Ask what the prices imply for the data.</span> Markets move before the data.
            For each index and for CPI, a fit of the next {LEAD_MONTHS} months on the data alone is set against one that adds
            today&apos;s market reading; the difference is the part of the coming data markets already price.
          </li>
          <li>
            <span className="font-medium text-fg">Describe the regime, not one reading.</span> Five families split history into{" "}
            {record.families.reduce((n, f) => n + f.rows.length, 0)} states: the economy&apos;s growth-inflation quadrant; the
            same quadrant split by whether markets price rates above or below the rule; the quadrant markets price; and, for
            growth and for inflation, whether the data sit above trend and whether markets agree.
          </li>
          <li>
            <span className="font-medium text-fg">Test each state against what assets did next,</span> for{" "}
            {record.assets.length} assets over 3 and 12 months, and flag the current states whose record passes the bar.
          </li>
        </ol>
        <p className="mt-3">
          Asset returns are total returns, each fund spliced onto an older fund or index before it launched: {view.assets.map((a) => `${a.short} from ${a.from.slice(0, 4)}`).join(", ")}.
        </p>
      </section>

      <SourceList lines={view.sources} />
    </div>
  );
}
