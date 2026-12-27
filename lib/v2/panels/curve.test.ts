// Tests for panel P5 (lib/v2/panels/curve.ts) on synthetic curves only.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { GswDay, GswMonthEnd } from "../../../scripts/v2/sources/fed.ts";
import { monthRange } from "../../regime/months.ts";
import { quarantine } from "../quarantine.ts";
import {
  CURVE_MEMBERS,
  GSW_FIT_TOLERANCE,
  buildCurvePanel,
  buildCurvePanelFrom,
  gswFitGap,
  svenssonYield,
  usYieldsFrom,
  usYieldsMonthEnd,
  zeroExcessReturn,
  zeroLogReturn,
  type SvenssonParams,
} from "./curve.ts";

const close = (a: number, b: number, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

const SV: SvenssonParams = { beta0: 4, beta1: -1, beta2: 2, beta3: 1, tau1: 2, tau2: 10 };
const NS: SvenssonParams = { beta0: 5, beta1: -2, beta2: 1, beta3: 0, tau1: 1.5, tau2: NaN };
const flat = (y: number): SvenssonParams => ({ beta0: y, beta1: 0, beta2: 0, beta3: 0, tau1: 1, tau2: NaN });
/** A French RF series (decimal per month) for the given months: the one-month return of a flat curve at `pct` percent. */
const rfFlat = (months: readonly string[], pct: number) => new Map(months.map((m) => [m, Math.expm1(pct / 100 / 12)]));

test("svenssonYield matches hand-computed values", () => {
  // n = 5: x1 = 2.5, e^-2.5 = 0.0820849986, L1 = 0.3671660006; x2 = 0.5, e^-0.5 = 0.6065306597, L2 = 0.7869386806
  // y = 4 − 0.3671660006 + 2·(0.3671660006 − 0.0820849986) + (0.7869386806 − 0.6065306597) = 4.3834040242
  close(svenssonYield(SV, 5), 4.383404024164743);
  close(svenssonYield(SV, 1), 3.620665762753911);
  close(svenssonYield(SV, 0.25), 3.187324580992407);
  close(svenssonYield(SV, 30), 4.333616609978052);
  // Nelson-Siegel (beta3 = 0, tau2 unused)
  close(svenssonYield(NS, 2), 4.184100715471068);
  close(svenssonYield(NS, 10), 4.848918261268861);
  // limits: β0 + β1 at n = 0, β0 far out
  assert.equal(svenssonYield(SV, 0), 3);
  close(svenssonYield(SV, 1e-9), 3, 1e-8);
  close(svenssonYield(SV, 1e7), 4, 1e-5);
  assert.ok(Number.isNaN(svenssonYield(SV, -1)));
  assert.ok(Number.isNaN(svenssonYield({ ...SV, tau2: NaN }, 5)));
});

test("on a flat curve the n-year zero earns exactly yield/12 in logs and nothing over cash earning the same", () => {
  for (const y of [0.05, 0.0123, 0, -0.004]) {
    for (const n of [2, 5, 10, 30]) {
      assert.equal(zeroLogReturn(y, y, n), y / 12);
      assert.equal(zeroExcessReturn(y, y, Math.expm1(y / 12), n), 0);
    }
  }
  // the Svensson curve gives a flat yield for flat parameters at every maturity
  for (const n of [1 / 12, 0.25, 2, 29 + 11 / 12, 30]) assert.equal(svenssonYield(flat(5), n), 5);
});

test("a parallel shift: the log return is y/12 plus duration × the fall in yield", () => {
  // flat 5% at t − 1, flat 6% at t
  close(zeroLogReturn(0.05, 0.06, 10), 0.05 / 12 - (10 - 1 / 12) * 0.01, 1e-15);
  const cash = Math.expm1(0.05 / 12);
  close(zeroExcessReturn(0.05, 0.06, cash, 10), Math.expm1(0.05 / 12 - (10 - 1 / 12) * 0.01) - Math.expm1(0.05 / 12), 1e-15);
  close(zeroExcessReturn(0.05, 0.06, cash, 2), -0.01906341968805586, 1e-14);
  close(zeroExcessReturn(0.05, 0.06, cash, 10), -0.09480242482288706, 1e-14);
  // the cash return is subtracted as given
  close(zeroExcessReturn(0.05, 0.05, 0.001, 5) - zeroExcessReturn(0.05, 0.05, 0.003, 5), 0.002, 1e-15);
  // equivalently, from prices: P = e^(−n·y)
  const n = 5;
  const priceRet = Math.exp(-(n - 1 / 12) * 0.06) / Math.exp(-n * 0.05) - 1;
  close(Math.expm1(zeroLogReturn(0.05, 0.06, n)), priceRet, 1e-14);
});

function day(date: string, params: SvenssonParams, maxMaturity: number): GswDay {
  return { date, params, maxMaturity, sveny: Array.from({ length: maxMaturity }, (_, k) => svenssonYield(params, k + 1)) };
}

function monthEnd(months: string[], days: (GswDay | null)[]): GswMonthEnd {
  return { months, days };
}

test("buildCurvePanelFrom: members, coverage, flat-curve zeros, and the 10y − 2y slope", () => {
  const months = monthRange("1985-09", "1986-02");
  const me = monthEnd(months, [
    day("1985-09-30", flat(5), 7), // 10y and 30y not covered yet
    day("1985-10-31", flat(5), 7),
    day("1985-11-29", flat(5), 30), // 30y covered from here
    day("1985-12-31", flat(5), 30),
    null, // a month without a curve
    day("1986-02-28", SV, 30),
  ]);
  const rf = rfFlat(months, 5);
  const p = buildCurvePanelFrom(me, rf);
  assert.equal(p.id, "P5");
  assert.deepEqual(p.months, months);
  assert.deepEqual(
    p.members.map((m) => m.id),
    ["2y", "5y", "10y", "30y"],
  );
  assert.equal(p.sources[0].licence, "Federal Reserve Board: public domain");
  const ex = (id: string) => [...p.members.find((m) => m.id === id)!.excess];
  const nan = NaN;
  // first month: no previous month-end
  assert.deepEqual(ex("2y"), [nan, 0, 0, 0, nan, nan]);
  assert.deepEqual(ex("5y"), [nan, 0, 0, 0, nan, nan]);
  // 10y needs maturity 10 covered at t − 1 and 10 − 1/12 at t
  assert.deepEqual(ex("10y"), [nan, nan, nan, 0, nan, nan]);
  assert.deepEqual(ex("30y"), [nan, nan, nan, 0, nan, nan]);
  const slope = [...p.members[0].inputs.slope_10y_2y];
  assert.deepEqual(slope.slice(0, 5), [nan, nan, 0, 0, nan]);
  close(slope[5], (svenssonYield(SV, 10) - svenssonYield(SV, 2)) / 100);
  // every member carries the same slope, in its own array
  for (const m of p.members) assert.deepEqual([...m.inputs.slope_10y_2y], slope);
  assert.notEqual(p.members[0].inputs.slope_10y_2y, p.members[1].inputs.slope_10y_2y);
  // own-maturity yield, decimal
  assert.deepEqual([...p.members[2].inputs.yield].slice(0, 4), [nan, nan, 0.05, 0.05]);
  for (const m of p.members) {
    assert.equal(m.excess.length, months.length);
    for (const v of Object.values(m.inputs)) assert.equal(v.length, months.length);
  }
  // a month without RF has no excess return; the yields and slope do not depend on RF
  const noRf = new Map(rf);
  noRf.delete("1985-11");
  const q = buildCurvePanelFrom(me, noRf);
  assert.deepEqual([...q.members[0].excess], [nan, 0, nan, 0, nan, nan]);
  assert.deepEqual([...q.members[0].inputs.slope_10y_2y], slope);
});

test("buildCurvePanelFrom on a non-flat curve: the formula with Svensson yields bought at t − 1 and sold at n − 1/12 at t", () => {
  const A: SvenssonParams = { beta0: 5, beta1: -1.5, beta2: 1, beta3: 0.5, tau1: 1.8, tau2: 9 };
  const B: SvenssonParams = { beta0: 4.6, beta1: -0.4, beta2: -1, beta3: 2, tau1: 2.2, tau2: 12 };
  // RF of June 2001 (the month the return is earned over), not May's, and not the curve's 1-month point
  const rf = new Map([
    ["2001-05", 0.009],
    ["2001-06", 0.0031],
  ]);
  const p = buildCurvePanelFrom(monthEnd(["2001-05", "2001-06"], [day("2001-05-31", A, 30), day("2001-06-29", B, 30)]), rf);
  for (const { id, years: n } of CURVE_MEMBERS) {
    const buy = svenssonYield(A, n) / 100;
    const sell = svenssonYield(B, n - 1 / 12) / 100;
    const want = Math.exp(n * buy - (n - 1 / 12) * sell) - 1 - 0.0031;
    close(p.members.find((m) => m.id === id)!.excess[1], want, 1e-13);
  }
  assert.match(p.basis, /French RF/);
});

test("the curve panel passes through the quarantine: months before 1964-01 are blanked, no member is held out", () => {
  const months = monthRange("1963-11", "1964-02");
  const p = buildCurvePanelFrom(
    monthEnd(
      months,
      months.map((m) => day(`${m}-28`, flat(4), 30)),
    ),
    rfFlat(months, 4),
  );
  const q = quarantine(p);
  assert.deepEqual(q.heldOut, []);
  assert.equal(q.members.length, 4);
  for (const m of q.members) {
    assert.deepEqual([...m.excess], [NaN, NaN, 0, 0]);
    assert.deepEqual([...m.inputs.slope_10y_2y], [NaN, NaN, 0, 0]);
  }
});

test("usYieldsFrom gives the 3-month yield from the curve, in decimal, and no 10-year zero (P4 uses the par yield, amendment A7)", () => {
  const months = ["1971-07", "1971-08", "1971-09"];
  const u = usYieldsFrom(monthEnd(months, [day("1971-07-30", NS, 7), day("1971-08-31", NS, 10), null]));
  assert.deepEqual(u.months, months);
  close(u.y3m[0], svenssonYield(NS, 0.25) / 100, 1e-15);
  assert.ok(Number.isNaN(u.y3m[2]));
  assert.equal("y10" in u, false);
});

test("gswFitGap is ~0 when the published yields come from the parameters and flags a misread", () => {
  const months = ["1990-01", "1990-02"];
  const good = monthEnd(months, [day("1990-01-31", SV, 30), day("1990-02-28", NS, 7)]);
  assert.ok(gswFitGap(good).maxGap < 1e-12);
  const bad = monthEnd(months, [day("1990-01-31", SV, 30), { ...day("1990-02-28", NS, 7), sveny: [9, 9, 9, 9, 9, 9, 9] }]);
  const g = gswFitGap(bad);
  assert.ok(g.maxGap > GSW_FIT_TOLERANCE);
  assert.match(g.at, /^1990-02-28 SVENY0\d$/);
});

const FIXTURE = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "..", "scripts", "fixtures", "v2", "fed", "feds200628.csv");

function cacheWith(csv: Buffer | null): string {
  const dir = mkdtempSync(path.join(tmpdir(), "v2curve-"));
  mkdirSync(path.join(dir, "fed"), { recursive: true });
  if (csv) writeFileSync(path.join(dir, "fed", "feds200628.csv"), csv);
  return dir;
}

test("buildCurvePanel and usYieldsMonthEnd read only the cached GSW file (synthetic fixture)", () => {
  const rf = new Map([...monthRange("1961-06", "1961-12"), ...monthRange("1999-12", "2000-03")].map((m) => [m, Math.expm1((m < "1990" ? 0.05 : 0.06) / 12)]));
  assert.throws(() => buildCurvePanel({ cacheDir: cacheWith(null), rf }), /feds200628\.csv is not in/);
  const dir = cacheWith(readFileSync(FIXTURE));
  const p = buildCurvePanel({ cacheDir: dir, rf });
  assert.equal(p.months[0], "1961-06");
  assert.equal(p.months[p.months.length - 1], "2000-02");
  const k = (m: string) => p.months.indexOf(m);
  const two = p.members.find((m) => m.id === "2y")!;
  const thirty = p.members.find((m) => m.id === "30y")!;
  assert.equal(two.excess[k("1961-07")], 0);
  assert.ok(Number.isNaN(two.excess[k("1961-08")])); // no curve that month
  assert.ok(Number.isNaN(two.excess[k("1961-09")])); // nor at t − 1
  assert.ok(Number.isNaN(thirty.excess[k("1961-07")])); // the fixture covers 7 years in 1961
  assert.ok(Number.isNaN(thirty.excess[k("1999-12")]));
  assert.equal(thirty.excess[k("2000-01")], 0);
  assert.equal(thirty.excess[k("2000-02")], 0);
  assert.ok(Number.isNaN(two.inputs.slope_10y_2y[k("1961-07")]));
  assert.equal(two.inputs.slope_10y_2y[k("2000-02")], 0);
  const u = usYieldsMonthEnd({ cacheDir: dir });
  assert.equal(u.y3m[0], 0.05);
  assert.equal(u.y3m[u.months.length - 1], 0.06);
  // a cached file whose yields disagree with its parameters is refused
  const broken = readFileSync(FIXTURE, "utf8").replace("2000-01-31,6,0,2,-2,6,6,6", "2000-01-31,6,0,2,-2,6,6,7");
  assert.throws(() => buildCurvePanel({ cacheDir: cacheWith(Buffer.from(broken)), rf }), /do not reproduce the published yields/);
});
