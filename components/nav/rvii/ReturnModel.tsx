"use client";

// RVII return model: the React port of the artifact, section by section in its order. The
// expected-value model runs during render, so the static page carries the default numbers; the
// 1,000-portfolio simulations arrive from the server for the default state and rerun in small steps
// after a control changes, never blocking the price input.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { facts, pricePresets, salePresets, type Close, type Pay, type ProfileKey } from "@/lib/rvii-returns/data";
import { curves, discCurve, model } from "@/lib/rvii-returns/model";
import {
  buyerMethodNote,
  closesThrough,
  dragNote,
  headline,
  kick,
  navSub,
  payNote,
  profHead,
  profNote,
  pxNote,
  sub,
  tgHead,
  tgSub,
  type View,
} from "@/lib/rvii-returns/text";
import { simBundleInSteps, simOpts, stateKey, type ModelState, type SimBundle } from "@/lib/rvii-returns/view";
import { EntryControl, OutcomeControl, PayControl, PriceControl } from "./Controls";
import { DpiChart, FeeDragChart, FlowsChart, IrrChart } from "./ModelCharts";
import { HowSimWorks, ModelNotes, ReadingNotes, TargetNotes, ValNotes, Disclosure } from "./Notes";
import { PriceChart, ScenChart } from "./PriceCharts";
import { BenchmarkTable, BothTable, BucketTable, CashFlowTable, DdfTable, ExtLink, Ladder, ModelKpis, SimKpis, TargetTable, TermsGrid } from "./Tables";
import { ChanceChart, DiscChart, ShareChart } from "./TargetCharts";
import { ValChart } from "./ValChart";

const CARD = "rounded-sm border border-rule bg-surface p-4 sm:p-5";
const H2 = "font-display text-lg font-semibold leading-snug text-fg";
const H3 = "font-display text-[15px] font-semibold leading-snug text-fg";
const SMALL = "max-w-4xl text-[12px] leading-relaxed text-muted";

/** Hand the main thread back between simulation steps. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function Kicker({ children }: { children: ReactNode }) {
  return <p className="text-[11px] font-semibold uppercase leading-snug tracking-wider text-muted">{children}</p>;
}

export function ReturnModel({ rvii, rvi, latest, initialSim }: { rvii: Close[]; rvi: Close[]; latest: Close; initialSim: SimBundle }) {
  const [state, setState] = useState<ModelState>(initialSim.state);
  const { entry, pk, px, pay, xd } = state;
  const update = (patch: Partial<ModelState>) =>
    setState((s) => {
      const n = { ...s, ...patch };
      return stateKey(n) === stateKey(s) ? s : n;
    });

  // The expected-value model at the controls, and the other dataset at the same entry.
  const M = useMemo(() => model(entry, pk, { pay, xd, px }), [entry, pk, pay, xd, px]);
  const other = useMemo(() => model(entry, pk === "yc" ? "seed" : "yc", { pay, xd, px }), [entry, pk, pay, xd, px]);
  // The curves across entry valuations depend on the price, payout and sale price only.
  const C = useMemo(() => curves({ pay, xd, px }), [pay, xd, px]);
  const D = useMemo(() => discCurve({ pay, xd, px }), [pay, xd, px]);
  const v: View = { ...state, M };

  // The simulations: the server's bundle first, then a stepwise rerun 60 ms after the controls settle.
  const [sim, setSim] = useState<SimBundle>(initialSim);
  const simRef = useRef(sim);
  useEffect(() => {
    simRef.current = sim;
  }, [sim]);
  const key = stateKey(state);
  useEffect(() => {
    if (simRef.current.key === key) return;
    let dead = false;
    const timer = setTimeout(() => {
      void simBundleInSteps(state, simRef.current, pause, () => dead).then((b) => {
        if (b && !dead) setSim(b);
      });
    }, 60);
    return () => {
      dead = true;
      clearTimeout(timer);
    };
  }, [key, state]);
  const stale = sim.key !== key;
  // The 15% section reads its sentences from the state its simulations ran at, so words and numbers agree.
  const simM = useMemo(() => (stale ? model(sim.state.entry, sim.state.pk, simOpts(sim.state)) : M), [stale, sim.state, M]);
  const simView: View = { ...sim.state, M: simM };
  const busy = { "aria-busy": stale, className: `transition-opacity duration-200 ${stale ? "opacity-60" : ""}` };

  const presets = useMemo(() => pricePresets(latest), [latest]);
  const sales = useMemo(() => salePresets(latest), [latest]);
  const lastDate = [rvii, rvi]
    .filter((a) => a.length)
    .map((a) => a[a.length - 1].date)
    .reduce((a, b) => (b > a ? b : a), latest.date);

  return (
    <div className="mt-6 space-y-6">
      {/* The header band: the model's headline, its controls and the six KPIs. */}
      <section className={CARD} aria-labelledby="rvii-headline">
        <Kicker>
          {"Robinhood Ventures Fund II (NYSE: RVII) · per-share returns over 15 years · "}
          {kick(pk)}
          {" · fees on marked NAV"}
        </Kicker>
        <h2 id="rvii-headline" className="mt-2 max-w-4xl font-display text-xl font-semibold leading-snug tracking-tight text-fg sm:text-2xl">
          {headline(v)}
        </h2>
        <p className="mt-2 max-w-4xl text-[13px] leading-relaxed text-fg-soft">{sub(v)}</p>

        <div className="mt-5 space-y-4 border-t border-rule pt-4">
          <EntryControl entry={entry} onEntry={(e) => update({ entry: e })} dragNote={dragNote(v)} />
          <OutcomeControl pk={pk} onPk={(k: ProfileKey) => update({ pk: k })} />
          <PriceControl px={px} onPx={(p) => update({ px: p })} presets={presets} pxNote={pxNote(px)} />
          <PayControl pay={pay} xd={xd} onPay={(p: Pay) => update({ pay: p })} onXd={(d) => update({ xd: d })} sales={sales} payNote={payNote(v)} />
          <BothTable v={v} other={other} />
        </div>
        <div className="mt-5">
          <ModelKpis M={M} px={px} />
        </div>
      </section>

      {/* The charts, in the artifact's order. */}
      <DpiChart />
      <FeeDragChart px={px} />
      <FlowsChart M={M} />
      <IrrChart C={C} entry={entry} />
      <PriceChart rvii={rvii} rvi={rvi} />
      <div {...busy}>
        <ScenChart rvii={rvii} SP={sim.scen} />
      </div>

      <section className={CARD}>
        <h3 className={`border-b border-rule pb-2 ${H3}`}>Highest entry valuation that still earns a target IRR</h3>
        <div className="mt-3">
          <TargetTable C={C} px={px} />
        </div>
        <h3 className={`mt-6 border-b border-rule pb-2 ${H3}`}>Reading the charts</h3>
        <div className="mt-3">
          <ReadingNotes px={px} navSub={navSub(px)} closesThrough={closesThrough(lastDate)} />
        </div>
      </section>

      <div className="space-y-3">
        <ValChart />
        <ValNotes />
      </div>

      <section className={CARD}>
        <h2 className={`border-b border-rule pb-2 ${H2}`}>YC Demo Day Funds</h2>
        <div className="mt-3">
          <DdfTable />
        </div>
        <p className={`mt-2 ${SMALL}`}>
          AngelList Demo Day funds by YC batch, net of fees and carry, as of Oct 14, 2026. Batches from 2019 on are still mostly unrealized marks.
        </p>
      </section>

      <section className={`${CARD} border-y-2 border-y-accent-warm`}>
        <h2 className={`border-b border-rule pb-2 ${H2}`}>Fixed inputs</h2>
        <p className={`mt-3 ${SMALL}`}>
          {
            "Locked to RVII's prospectus and filings and to historical outcome data. Only the entry valuation above moves; the toggle picks which outcome dataset applies."
          }
        </p>
        <div className="mt-4 grid gap-x-9 gap-y-6 lg:grid-cols-2">
          <div>
            <h3 className={`mb-3 ${H3}`}>Fund terms, from the prospectus and 10-Q</h3>
            <TermsGrid />
          </div>
          <div>
            <h3 className={`mb-3 ${H3}`}>What RVII pays against what YC-era investors paid</h3>
            <Ladder v={v} />
          </div>
        </div>
        <h3 className={`mt-6 ${H3}`}>{profHead(pk)}</h3>
        <p className={`mt-1.5 ${SMALL}`}>{profNote(pk)}</p>
        <div className="mt-3">
          <BucketTable pk={pk} M={M} />
        </div>
      </section>

      <section className={CARD}>
        <h2 className={`border-b border-rule pb-2 ${H2}`}>Fund cash flows, $M</h2>
        <p className={`mt-3 ${SMALL}`}>
          {
            "Whole fund, all shares. The IPO column starts from $225.5M raised ($200.0M IPO plus $25.5M pre-IPO seed) and takes off $14.9M of going-public costs: the 4.5% sales load ($9.0M), offering costs ($4.2M) and organizational costs reimbursed to Robinhood ($1.7M), leaving Day-1 NAV of $210.6M. Cash not yet invested, or held back for checks still to write and a year of fees, earns 3.56% a year in the First American Government Obligations money-market fund (its yield at Sep 30, 2026), credited on each year's opening cash. NAV is cash plus holdings at marked value: each company is written up from cost toward its eventual exit value (geometrically, over the years to exit) and failures are written down to zero in a straight line, and the base fee and expenses are charged on the prior year-end NAV. With proceeds paid out, exit money goes to shareholders each year after keeping cash for checks still to write and one year of fees; with proceeds reinvested, it goes into new Demo Day rounds instead. Either way, the last row is shareholders selling at year 15 at the sale price set at the top."
          }
        </p>
        <div className="mt-3">
          <CashFlowTable v={v} />
        </div>
      </section>

      {/* The 15% target: 1,000 simulated portfolios. */}
      <section id="target" className="border-y-2 border-accent-warm py-6" aria-labelledby="rvii-target">
        <Kicker>Target: 15% net IRR to the shareholder · 1,000 simulated RVII portfolios, company by company</Kicker>
        <div {...busy}>
          <h2 id="rvii-target" className="mt-2 max-w-4xl font-display text-xl font-semibold leading-snug tracking-tight text-fg sm:text-2xl">
            {tgHead(simView, sim.at)}
          </h2>
          <p className="mt-2 max-w-4xl text-[13px] leading-relaxed text-fg-soft">{tgSub(simView, sim.at)}</p>
          <div className="mt-4">
            <SimKpis o={sim.at} px={sim.state.px} />
          </div>
        </div>
        <div className="mt-5 space-y-5">
          <DiscChart D={D} C={C} px={px} entry={entry} />
          <div {...busy}>
            <div className="space-y-5">
              <ChanceChart curve={sim.curve} sim={sim} />
              <ShareChart sim={sim} />
            </div>
          </div>
        </div>
        <div className="mt-4">
          <TargetNotes />
        </div>
        <HowSimWorks />
      </section>

      <section id="appendix" className={CARD}>
        <h2 className={`pb-1 ${H2}`}>Appendix</h2>
        <div className="mt-2 divide-y divide-rule border-y border-rule">
          <Disclosure summary="A. RVII structure">
            <p className={`${SMALL} mb-3`}>
              {"From the Theia fee summary of RVII's filings, the "}
              <ExtLink href="https://www.sec.gov/Archives/edgar/data/2131040/000162828026056830/ck0002131040-20260813.htm" blank={false}>
                424B1 prospectus
              </ExtLink>
              {" (Aug 12, 2026) and the "}
              <ExtLink href="https://www.sec.gov/Archives/edgar/data/2131040/000213104026000013/rvii-20260930.htm" blank={false}>
                10-Q for Sep 30, 2026
              </ExtLink>
              {"."}
            </p>
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-px overflow-hidden rounded-sm border border-rule bg-rule text-[12px]">
              {facts(latest).map(([k, d]) => (
                <div key={k} className="bg-surface px-2.5 py-2">
                  <dt className="text-[11px] text-muted">{k}</dt>
                  <dd className="mt-0.5 leading-snug text-fg-soft">{d}</dd>
                </div>
              ))}
            </dl>
          </Disclosure>
          <Disclosure summary="B. Benchmarks behind the fixed inputs">
            <p className={`${SMALL} mb-3`}>
              {"Each row names the input it informs. Rows marked secondary come from a summary of someone else's analysis."}
            </p>
            <BenchmarkTable />
          </Disclosure>
          <Disclosure summary="C. How the model works, and what it leaves out">
            <ModelNotes buyerNote={buyerMethodNote(latest)} />
          </Disclosure>
        </div>
      </section>
    </div>
  );
}
