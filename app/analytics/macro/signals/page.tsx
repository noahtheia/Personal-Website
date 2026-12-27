import type { Metadata } from "next";
import Link from "next/link";
import { AnalogStrip } from "@/components/macro/regime/AnalogStrip";
import { CallCard } from "@/components/macro/regime/CallCard";
import { ChipRow } from "@/components/macro/regime/ChipRow";
import { ClickInTiles, type ClickInTile } from "@/components/macro/regime/ClickInTiles";
import { CommodityTilt } from "@/components/macro/regime/CommodityTilt";
import { HonestyFooter } from "@/components/macro/regime/HonestyFooter";
import { MacroContextLines, MacroOutcomeCards } from "@/components/macro/regime/MacroOutcomeCards";
import { NoCallCard } from "@/components/macro/regime/NoCallCard";
import { NoRegimeData } from "@/components/macro/regime/NoRegimeData";
import { PricingRows } from "@/components/macro/regime/PricingRows";
import { RegimeBar } from "@/components/macro/regime/RegimeBar";
import { SignalsHeader } from "@/components/macro/regime/SignalsHeader";
import { HowToRead, SectionHead } from "@/components/macro/regime/ui";
import { Verdict } from "@/components/macro/regime/Verdict";
import { WatchList } from "@/components/macro/regime/WatchList";
import {
  accuracyAnswer,
  NAME_LABEL,
  PRICING_CHIP_IDS,
  SIGNALS_ANCHORS,
  SIGNALS_ROUTES,
  fmtRegimeP,
  fmtUnit,
  gradeBasis,
  nearTieNote,
  pricingHeadline,
  releaseText,
  rungList,
  tidy,
  verdictWords,
} from "@/lib/regime/labels";
import {
  asOfItems,
  calibrationOversize,
  cardObsMonths,
  getHistory,
  getLog,
  getNow,
  getRecord,
  inflationDirNumeric,
  liveRecord,
  loneAssetFloor,
  mainDraws,
  mdeSummary,
  pricingFine,
  pricingFlagAt,
  pricingFlagFrequency,
  rawPassList,
  recordTarget,
  regimeConsistencyLogged,
  regimeFileState,
  regimeProblems,
  systemGateNoise,
  verdictFacts,
} from "@/lib/regime/view";
import type { TargetId } from "@/lib/regime/types";
import { SIGNALS_V2 } from "@/lib/v2/live/data";
import { entryOf } from "@/lib/v2/live/view";

export const metadata: Metadata = {
  title: "Signals · Macro · Analytics",
  description:
    "What the regime system calls this month, how sure it is, and the regime and market pricing behind it: calls tested walk-forward since 1972 against placebo draws, with the evidence one click away.",
};

// Phones get a one-line lede so the verdict and the first card sit near the top.
const LEDE = (
  <>
    <span className="sm:hidden">This month&rsquo;s verdict and its evidence.</span>
    <span className="hidden sm:inline">
      What the system calls this month, how sure it is, and the regime and market pricing behind it. Every takeaway links to its evidence.
    </span>
  </>
);

const CONTEXT_PAGES = [
  { href: "/analytics/macro/recession", label: "Recession risk" },
  { href: "/analytics/macro/policy", label: "Policy stance" },
  { href: "/analytics/macro/commodities", label: "Commodities" },
  { href: "/analytics/macro/valuation", label: "Valuation" },
];

export default function SignalsPage() {
  const now = getNow();
  if (!now) {
    return (
      <div>
        <SignalsHeader title="Signals" lede={LEDE} asOf={null} eyebrow="Analytics · Macro" />
        <div className="mt-6">
          <NoRegimeData problems={regimeProblems()} />
        </div>
      </div>
    );
  }

  const record = getRecord();
  const history = getHistory();
  const live = liveRecord(getLog());
  const { verdict, regime } = now;
  const { chance } = verdict;
  const operativeContext = verdict.operativeRungs.includes(4);
  // Amendment A9: tests the accepted calibration found oversize (an asset capped at Watch, a rung that cannot pass).
  const oversize = calibrationOversize(record);
  const oversizeRates = Object.fromEntries(oversize.targets.map((t) => [t.target, t.rate]));
  const contextBlocked = oversize.rungs.some((r) => r.rung === 4);
  const supportedMacro = now.macro.rec.supported || now.macro.inf.supported;
  const mde = mdeSummary(record);
  const flagAt = { growth: pricingFlagAt(record, "growth"), inflation: pricingFlagAt(record, "inflation"), policy: pricingFlagAt(record, "policy") };
  const modalP = regime.names.find((n) => n.id === regime.modal)?.p ?? 0;
  const flagged = now.pricing.filter((p) => p.flagged).length;
  const badges = now.pricing.filter((p) => p.badge).length;
  const graded = now.targets.length;
  const flagFreq = { growth: pricingFlagFrequency(history, "growth"), inflation: pricingFlagFrequency(history, "inflation"), policy: pricingFlagFrequency(history, "policy") };
  const pricedPath = regime.chips.find((c) => c.id === "pricedPath") ?? null;
  // A tested markets-vs-data readout earns a line in the verdict: badge earned and gap flagged.
  const ledRow = now.pricing.find((p) => p.badge && p.flagged);
  const pricingNote = ledRow
    ? { text: `${pricingHeadline(ledRow)} (gap ${fmtUnit(ledRow.gap, ledRow.unit)}); markets have led this data before`, href: "#pricing-" + ledRow.id }
    : null;
  regimeConsistencyLogged();
  const facts = verdictFacts(record);
  const passList = rawPassList(record, now);
  const lone = loneAssetFloor(record, now.meta.decisionMonth);
  const walkSince = (mainDraws(record)?.window[0] ?? "1972-01").slice(0, 4);
  const qByTarget = Object.fromEntries((record?.targets ?? []).map((t) => [t.id, t.h1.q])) as Partial<Record<TargetId, number>>;
  const commodity = entryOf(SIGNALS_V2, 3);
  const newWatch = now.watch.filter((c) => c.status.kind === "new").map((c) => c.target);
  const fine = { growth: pricingFine(history, now, "growth"), inflation: pricingFine(history, now, "inflation"), policy: pricingFine(history, now, "policy") };

  const tiles: ClickInTile[] = [
    {
      href: SIGNALS_ROUTES.regime,
      title: "Regime",
      value: `${NAME_LABEL[regime.modal]} ${fmtRegimeP(modalP, regime.display)}`,
      detail: "The state vector, the regime history since 1964, what would flip it and the nearest past spells.",
    },
    {
      href: SIGNALS_ROUTES.pricing,
      title: "Markets vs data",
      value: `${flagged} of 3 gaps flagged`,
      detail: badges ? `${badges} with a tested record of leading the data.` : "None yet has a tested record of leading the data.",
    },
    {
      href: SIGNALS_ROUTES.assets,
      title: "Asset evidence",
      value: verdict.kind === "calls" ? `${now.calls.length} ${now.calls.length === 1 ? "call" : "calls"} of ${graded}` : verdict.kind === "no-call" ? `No call of ${graded}` : `No tilts on ${graded}`,
      detail: "Record by decade, episodes, placebo test and live log for every graded asset.",
    },
    {
      href: SIGNALS_ROUTES.method,
      title: "Method & record",
      value: accuracyAnswer(),
      detail:
        regimeFileState("log") === "failed"
          ? `Whether it is getting more accurate: v${now.meta.version}, whose live log could not be read for this build. Accuracy by version, what changed and the live record.`
          : `Whether it is getting more accurate: v${now.meta.version}, ${live.months} live ${live.months === 1 ? "month" : "months"} so far. Accuracy by version, what changed and the live record.`,
    },
  ];

  return (
    <div>
      <SignalsHeader title="Signals" lede={LEDE} asOf={asOfItems(now)} eyebrow="Analytics · Macro" />

      <div className="mt-4">
        <Verdict
          verdict={verdict}
          decisionMonth={now.meta.decisionMonth}
          callCount={now.calls.length}
          calls={now.calls}
          display={regime.display}
          pricingNote={pricingNote}
          sentence={verdictWords(verdict.sentence, facts)}
          passList={passList}
          firstMonth={(getLog()?.entries.length ?? 0) === 0}
          liveSince={live.since}
        />
      </div>

      {verdict.kind === "calls" ? (
        <section id="calls" aria-labelledby="calls-title" className="mt-8 scroll-mt-16">
          <SectionHead
            id="calls-title"
            title="Calls"
            meta={`${now.calls.length} of ${graded} assets · next 12 months`}
          />
          <HowToRead className="mt-1">
            <p>
              Expected return is the return over the asset&apos;s benchmark (cash, or the matched leg named under each asset) expected for the
              next 12 months: the asset&apos;s normal (its long-run average) plus the tilt. The 80% range is what past 12-month excess returns were after months with a similar reading. Size is in risk units:
              one unit adds about 1% tracking error.
            </p>
          </HowToRead>
          <div className="mt-3 space-y-4">
            {now.calls.map((card) => {
              const obs = cardObsMonths(card);
              const rec = recordTarget(record, card.target);
              return (
                <CallCard
                  key={card.target}
                  card={card}
                  liveSince={live.since}
                  macroMonth={obs.macro}
                  marketMonth={obs.markets}
                  basis={rec ? gradeBasis(rec) : undefined}
                  record={rec?.callRecord}
                  episodes={rec?.episodes ?? null}
                />
              );
            })}
          </div>
        </section>
      ) : null}

      {verdict.kind === "no-call" && now.noCall ? (
        <section id="calls" aria-labelledby="calls-title" className="mt-8 scroll-mt-16">
          <SectionHead id="calls-title" title="Closest to a call" meta="No tactical tilt supported" />
          <div className="mt-3">
            <NoCallCard noCall={now.noCall} targets={now.targets} since={walkSince} q={qByTarget} lone={lone} newTargets={newWatch} />
          </div>
        </section>
      ) : null}

      {supportedMacro ? (
        <section id="macro" aria-labelledby="macro-title" className="mt-8 scroll-mt-16">
          <SectionHead id="macro-title" title="Macro takeaways" meta="Tested against benchmarks, walk-forward" />
          <div className="mt-3">
            <MacroOutcomeCards macro={now.macro} pricing={now.pricing} inflationDir={regime.inflationDir} inflationDirNumeric={inflationDirNumeric(record)} />
          </div>
        </section>
      ) : null}

      {now.watch.length ? (
        now.watchOnMain ? (
          <section id="watch" aria-labelledby="watch-title" className="mt-8 scroll-mt-16">
            <SectionHead id="watch-title" title="Watch" meta="Not calls" />
            <div className="mt-2">
              <WatchList watch={now.watch} onMain expected={chance.watchExpected} oversizeRates={oversizeRates} />
            </div>
          </section>
        ) : (
          <div id="watch" className="mt-4">
            <WatchList watch={now.watch} onMain={false} expected={chance.watchExpected} oversizeRates={oversizeRates} />
          </div>
        )
      ) : null}

      {commodity.live ? (
        <section id="commodity-tilt" aria-labelledby="commodity-tilt-title" className="mt-10 scroll-mt-16">
          <SectionHead id="commodity-tilt-title" title="Commodity tilt" meta="Signals v2 · separate from the calls above" />
          <div className="mt-3">
            <CommodityTilt entry={commodity} live={commodity.live} month={new Date().toISOString().slice(0, 7)} methodHref={SIGNALS_ANCHORS.methodV2} />
          </div>
        </section>
      ) : null}

      <section id="pricing" aria-labelledby="pricing-title" className="mt-10 scroll-mt-16">
        <SectionHead id="pricing-title" title="What markets are pricing" meta={`${flagged} of 3 gaps flagged`} />
        <HowToRead className="mt-1">
          <p>
            Market-implied paths come from regressions of the next 6 (12) months of data on today&apos;s data plus market prices, refitted each
            month on past data only. The badge means market prices have added information about this data in walk-forward tests since 1972, beyond
            the data alone. These tests were not blinded: their results were seen while the system was built, and the ×5 search penalty is the
            only correction for that.
          </p>
          <p>
            A gap is flagged when it is at least half the data-only forecast&apos;s typical out-of-sample miss: the dashed ticks on each bar.
            &ldquo;Context&rdquo; means the readout has not earned the badge; the gap is shown, not tested.
          </p>
        </HowToRead>
        <div className="mt-3">
          <PricingRows
            rows={now.pricing}
            flagAt={flagAt}
            marketsAsOf={now.meta.marketsAsOf}
            pricedPath={pricedPath ? { native: pricedPath.native, obsMonth: pricedPath.obsMonth } : null}
            flagFreq={flagFreq}
            fine={fine}
          />
        </div>
      </section>

      <section id="regime" aria-labelledby="regime-title" className="mt-10 scroll-mt-16">
        <SectionHead
          id="regime-title"
          title="Where we are"
          meta="Descriptive: the regime is read, not forecast"
          sub="Names, chips, closest past states and the calls are all read from one 14-coordinate monthly state: growth, inflation, policy, market pricing, valuation and stress."
        />
        <div className="mt-3 rounded-sm border border-rule bg-surface p-4 sm:p-5">
          <RegimeBar
            names={regime.names}
            modal={regime.modal}
            since={regime.since}
            mixed={regime.mixed}
            inflationDir={regime.inflationDir}
            display={regime.display}
            alert={regime.alert}
            frameNote={regime.frameNote}
          />
          <p className="mt-2 text-right">
            <Link href={SIGNALS_ANCHORS.regimeNow} className="whitespace-nowrap text-[12px] font-medium !text-fg-soft hover:!text-fg">
              Regime evidence <span aria-hidden>→</span>
            </Link>
          </p>
          <p className="mt-2 text-[12px] leading-relaxed text-fg-soft">
            <Link href={SIGNALS_ANCHORS.regimeFlips} className="font-medium !text-fg underline decoration-dotted underline-offset-2">
              What would change the name:
            </Link>{" "}
            {regime.flips === "not close" ? (
              <span className="text-muted">not close; no single input within reach would.</span>
            ) : (
              regime.flips.slice(0, 2).map((f, i) => (
                <span key={f.coord}>
                  {i ? <span className="mx-1.5 text-rule-strong">·</span> : null}
                  {tidy(f.move)} <span className="whitespace-nowrap text-muted">({releaseText(f.nextRelease, f.coord)})</span>
                </span>
              ))
            )}
          </p>
          {nearTieNote(regime) ? <p className="mt-1 text-[11px] leading-snug text-muted">{nearTieNote(regime)}</p> : null}
          <HowToRead className="mt-2">
            <p>
              Each probability is the chance that, three months from now and after revisions, growth and inflation read on this side of their
              10-year norms. It is measured from how often readings this close to the line have crossed it. Names describe the state; they do
              not forecast. Policy, valuation, pricing and stress are shown as separate chips.
            </p>
          </HowToRead>

          <div className="mt-5 border-t border-rule pt-4">
            <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <Link href={SIGNALS_ANCHORS.regimeState} className="!text-muted hover:!text-fg-soft">
                Policy, priced path, valuation, stress and novelty <span aria-hidden>→</span>
              </Link>
            </h3>
            <p className="mb-2 text-[11px] leading-snug text-muted">
              Words come from each reading&apos;s z against its own history to date (beyond ±0.5 earns a word other than neutral or fair; z
              shown beside it). Stress averages two z values. The native reading sits below each word.
            </p>
            <ChipRow chips={regime.chips} exclude={PRICING_CHIP_IDS} showZ noveltyPct={regime.novelty.pct} />
          </div>

          <div className="mt-5 border-t border-rule pt-4">
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <Link href={SIGNALS_ANCHORS.regimeAnalogs} className="!text-muted hover:!text-fg-soft">
                Closest past states <span aria-hidden>→</span>
              </Link>
            </h3>
            <AnalogStrip analogs={regime.analogs} from={history?.months[0] ?? "1964-01"} to={now.meta.decisionMonth} />
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              Past months whose whole state (growth, inflation, policy, pricing, valuation and stress) most resembles today, excluding the last
              3 years.{" "}
              {operativeContext
                ? "The regime-context layer passed its test, so these analogs feed the calls this month."
                : contextBlocked
                  ? "They feed a forecast only if the regime-context layer passes its test. It cannot in this version: on synthetic data with nothing to find, its test passed too often. So they are descriptive."
                  : "They feed a forecast only if the regime-context layer passes its test; this month it has not, so they are descriptive."}
            </p>
          </div>

          {!(now.macro.rec.supported && now.macro.inf.supported) ? (
            <div className="mt-5 border-t border-rule pt-4">
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">Macro outcomes</h3>
              <MacroContextLines macro={now.macro} />
            </div>
          ) : null}
        </div>
      </section>

      <section id="evidence" aria-labelledby="evidence-title" className="mt-10 scroll-mt-16">
        <SectionHead id="evidence-title" title="The evidence behind it" />
        <div className="mt-3">
          <ClickInTiles tiles={tiles} />
        </div>
        <p className="mt-3 text-[12px] text-muted">
          Single-topic context:{" "}
          {CONTEXT_PAGES.map((p, i) => (
            <span key={p.href}>
              {i ? " · " : ""}
              <Link href={p.href} className="underline decoration-dotted underline-offset-2 !text-muted hover:!text-fg-soft">
                {p.label}
              </Link>
            </span>
          ))}
        </p>
      </section>

      <footer className="mt-8 border-t border-rule pt-4">
        <HonestyFooter
          tests={chance.tests}
          passes={chance.rawPasses}
          expected={chance.rawExpected}
          mde={mde.pooled}
          liveMonths={live.months}
          liveSince={live.since}
          record={regimeFileState("record")}
          gateNoise={systemGateNoise(record)}
          mdeAsset={mde.perAsset}
          gatePassedOn={verdict.kind === "no-edge" || !verdict.operativeRungs.length ? null : rungList(verdict.operativeRungs)}
        />
      </footer>
    </div>
  );
}
