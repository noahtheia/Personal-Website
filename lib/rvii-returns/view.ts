// RVII return model: the page's state and the simulation results it shows. The page computes the
// expected-value model during render; the simulations (about 13,000 model runs on a fresh page) are
// bundled here so the server can render the default state's numbers and the browser can rerun them
// in small steps when a control changes, without blocking the price input.
//
// Pure and deterministic, like model.ts: the step runner below only calls the memoized model
// functions in an order that leaves them cached, so its results are the same doubles as calling
// simAt, simCurve and scenPrices directly.

import { ENTRY_DEFAULT, NCUR, PX_MAX, PX_MIN, SCN, todayDiscount, type Close, type Pay, type ProfileKey } from "./data.ts";
import { scenPrices, simAt, simCurve, simDraws, type ScenPrice, type SimCurve, type SimOpts, type SimResult } from "./model.ts";

/** The controls: entry valuation ($M), outcome data, purchase price ($), what RVII does with exit proceeds, and the year-15 sale price (% below NAV). */
export type ModelState = { entry: number; pk: ProfileKey; px: number; pay: Pay; xd: number };

/** A price rounded to the cent, as the price input and presets set it. */
export const cents = (v: number) => Math.round(v * 100) / 100;

/** The page opens at a $40M entry on YC data, buying at the latest close, proceeds paid out and a sale at today's discount to NAV. */
export function defaultState(latest: Close): ModelState {
  return { entry: ENTRY_DEFAULT, pk: "yc", px: cents(latest.close), pay: "out", xd: todayDiscount(latest.close) };
}

/** A typed price the page accepts: $1 to $100. Anything else leaves the price where it was. */
export const validPx = (v: number) => v >= PX_MIN && v <= PX_MAX;

export const stateKey = (s: ModelState) => [s.entry, s.pk, s.px, s.pay, s.xd].join("|");

export const simOpts = (s: ModelState): SimOpts => ({ pay: s.pay, xd: s.xd, px: s.px });

/** What the page shows from the simulations: the run at the entry valuation, the chance-by-entry curve and the price-needed lines. */
export type SimBundle = {
  key: string;
  /** The state the simulations ran at; the 15% section reads its labels from it, so they always match its numbers. */
  state: ModelState;
  at: Pick<SimResult, "ipo" | "mkt" | "g" | "pIpo" | "pMkt" | "backIpo" | "backMkt">;
  curve: SimCurve;
  /** Price for a 15% IRR at the median outcome, by entry: always on YC data, as the artifact draws it. */
  scen: ScenPrice[];
};

// What each part depends on: the curve on everything but the entry valuation, the price-needed lines
// on the payout policy and sale price only (scenPrices ignores the purchase price).
const curveKey = (s: ModelState) => [s.pk, s.px, s.pay, s.xd].join("|");
const scenKey = (s: ModelState) => [s.pay, s.xd].join("|");

function bundle(s: ModelState, known: SimBundle | null): SimBundle {
  const opts = simOpts(s);
  const o = simAt(s.entry, s.pk, opts);
  return {
    key: stateKey(s),
    state: s,
    at: { ipo: o.ipo, mkt: o.mkt, g: o.g, pIpo: o.pIpo, pMkt: o.pMkt, backIpo: o.backIpo, backMkt: o.backMkt },
    curve: known && curveKey(known.state) === curveKey(s) ? known.curve : simCurve(s.pk, opts),
    scen: known && scenKey(known.state) === scenKey(s) ? known.scen : scenPrices("yc", opts),
  };
}

/** Every simulation the page shows, at once (the server render). */
export function simBundle(s: ModelState): SimBundle {
  return bundle(s, null);
}

/**
 * The same results as simBundle, computed in steps of at most a thousand model runs. Between steps
 * `pause` hands the main thread back (to typing, scrolling, hover). Parts that do not depend on what
 * changed are taken from `known`, the bundle on screen. Returns null as soon as `cancelled()` turns
 * true, so a newer state can start over; finished steps stay cached either way.
 */
export async function simBundleInSteps(
  s: ModelState,
  known: SimBundle | null,
  pause: () => Promise<void>,
  cancelled: () => boolean,
): Promise<SimBundle | null> {
  const opts = simOpts(s);
  const steps: (() => unknown)[] = [() => simDraws(s.pk), () => simAt(s.entry, s.pk, opts)];
  if (!known || curveKey(known.state) !== curveKey(s)) for (let e = 12; e <= 100; e += 4) steps.push(() => simAt(e, s.pk, opts, NCUR));
  if (!known || scenKey(known.state) !== scenKey(s)) {
    steps.push(() => simDraws("yc"));
    for (const [e] of SCN) steps.push(() => simAt(e, "yc", opts));
  }
  for (const step of steps) {
    if (cancelled()) return null;
    step();
    await pause();
  }
  if (cancelled()) return null;
  return bundle(s, known);
}
