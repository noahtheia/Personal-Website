/** Gross cash yield: rent divided by price. */
export function grossYield(rentPerAcre: number, pricePerAcre: number): number | null {
  if (!(pricePerAcre > 0) || !Number.isFinite(rentPerAcre) || !Number.isFinite(pricePerAcre)) return null;
  return rentPerAcre / pricePerAcre;
}

/** Price that produces a target gross yield. */
export function priceForYield(rentPerAcre: number, targetYield: number): number | null {
  if (!(targetYield > 0) || !(rentPerAcre > 0)) return null;
  return rentPerAcre / targetYield;
}

export type HoldCashflowInput = {
  pricePerAcre: number;
  rentPerAcre: number;
  holdYears: number;
  appreciation: number;
  closingCostPct: number;
  saleCostPct: number;
  rentGrowth?: number;
  exitPricePerAcre?: number | null;
};

/** Unlevered cash flows per acre. Index 0 is the purchase outlay. */
export function holdCashflows(input: HoldCashflowInput): number[] {
  const years = Math.max(1, Math.round(input.holdYears));
  const growth = input.rentGrowth ?? 0;
  const flows = [-(input.pricePerAcre * (1 + input.closingCostPct))];
  for (let t = 1; t <= years; t++) {
    const rent = input.rentPerAcre * (1 + growth) ** (t - 1);
    flows.push(rent);
  }
  const exitBase = input.exitPricePerAcre ?? input.pricePerAcre;
  const exit = exitBase * (1 + input.appreciation) ** years;
  flows[years] += exit * (1 - input.saleCostPct);
  return flows;
}

export function npv(rate: number, cashflows: number[]): number {
  return cashflows.reduce((sum, cf, t) => sum + cf / (1 + rate) ** t, 0);
}

/** Gross IRR via Newton-Raphson, with a bisection fallback. */
export function irr(cashflows: number[], guess = 0.1): number | null {
  if (cashflows.length < 2) return null;
  if (!cashflows.some((cf) => cf > 0) || !cashflows.some((cf) => cf < 0)) return null;

  let rate = guess;
  for (let i = 0; i < 50; i++) {
    let f = 0;
    let df = 0;
    for (let t = 0; t < cashflows.length; t++) {
      const denom = (1 + rate) ** t;
      f += cashflows[t] / denom;
      if (t > 0) df -= (t * cashflows[t]) / ((1 + rate) ** (t + 1));
    }
    if (!Number.isFinite(f) || !Number.isFinite(df) || Math.abs(df) < 1e-12) break;
    const next = rate - f / df;
    if (!Number.isFinite(next) || next <= -0.999) break;
    if (Math.abs(next - rate) < 1e-10) return next;
    rate = next;
  }

  let lo = -0.9;
  let hi = 1.5;
  let fLo = npv(lo, cashflows);
  let fHi = npv(hi, cashflows);
  if (fLo * fHi > 0) {
    hi = 5;
    fHi = npv(hi, cashflows);
    if (fLo * fHi > 0) return Number.isFinite(rate) ? rate : null;
  }
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid, cashflows);
    if (Math.abs(fMid) < 1e-8) return mid;
    if (fLo * fMid <= 0) {
      hi = mid;
      fHi = fMid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}

export function holdIrr(input: HoldCashflowInput): number | null {
  if (!(input.pricePerAcre > 0)) return null;
  return irr(holdCashflows(input));
}

/**
 * Highest purchase price per acre that still clears `targetIrr`.
 * Binary search; returns null if even a near-zero price misses the hurdle.
 */
export function maxPriceForIrr(
  targetIrr: number,
  base: Omit<HoldCashflowInput, "pricePerAcre">,
  hi = 50000,
): number | null {
  const irrAt = (price: number) => holdIrr({ ...base, pricePerAcre: price });
  const top = irrAt(hi);
  if (top != null && top >= targetIrr) return hi;
  const lowPrice = 1;
  const lowIrr = irrAt(lowPrice);
  if (lowIrr == null || lowIrr < targetIrr) return null;

  let lo = lowPrice;
  let high = hi;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + high) / 2;
    const value = irrAt(mid);
    if (value != null && value >= targetIrr) lo = mid;
    else high = mid;
  }
  return lo;
}

export function median(values: number[]): number | null {
  const xs = values.filter((v) => Number.isFinite(v)).slice().sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 === 1 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
}

export function mean(values: number[]): number | null {
  const xs = values.filter((v) => Number.isFinite(v));
  if (xs.length === 0) return null;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function quantile(values: number[], q: number): number | null {
  const xs = values.filter((v) => Number.isFinite(v)).slice().sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const pos = (xs.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return xs[lo];
  return xs[lo] * (hi - pos) + xs[hi] * (pos - lo);
}
