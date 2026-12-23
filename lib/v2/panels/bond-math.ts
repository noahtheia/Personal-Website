// P4's par-bond return (research/v2/PROTOCOL.md section 2), shared by P4
// (lib/v2/panels/index.ts) and P13 (lib/v2/panels/oecdbonds.ts, amendment A26).
// Pure; its own module so that P13 does not import the panel index.

/** Maturity of P4's bonds, years. */
export const BOND_YEARS = 10;

/** (1 − (1 + y)^−m) / y, the annual-compounding annuity factor (m at y = 0); NaN for y ≤ −1. */
export function annuityFactor(y: number, m: number): number {
  if (!(y > -1)) return NaN;
  if (Math.abs(y) < 1e-12) return m;
  return -Math.expm1(-m * Math.log1p(y)) / y;
}

/**
 * One month's return of an n-year par bond bought at yield yPrev and valued a
 * month later at yield yNow with n − 1/12 years left (annual compounding,
 * coupons as an annuity), plus the month's accrual yPrev/12. Exactly yPrev/12
 * when the yield does not move.
 */
export function parBondReturn(yPrev: number, yNow: number, n = BOND_YEARS): number {
  const m = n - 1 / 12;
  const price = yPrev * annuityFactor(yNow, m) + Math.exp(-m * Math.log1p(yNow));
  return price - 1 + yPrev / 12;
}

/** parBondReturn less the local short rate (known at t − 1) over 12. */
export function bondExcessReturn(yPrev: number, yNow: number, shortPrev: number, n = BOND_YEARS): number {
  return parBondReturn(yPrev, yNow, n) - shortPrev / 12;
}
