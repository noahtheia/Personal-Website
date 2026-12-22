import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CHOLESKY_REL_TOL,
  cholesky,
  choleskySolve,
  finite,
  halton,
  haltonPoints,
  logistic,
  logit,
  logitFit,
  lowerTimes,
  mad,
  mean,
  median,
  normCdf,
  normInv,
  ols,
  quantile,
  rms,
  robustZ,
  sd,
  variance,
} from "./linalg.ts";
import { sha256 } from "./hash.ts";

const close = (a: number, b: number, tol: number, msg?: string) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} ${a} vs ${b} (tol ${tol})`);

test("summaries: mean, sd, rms, median, MAD, finite", () => {
  assert.equal(mean([1, 2, 3, 4]), 2.5);
  assert.ok(Number.isNaN(mean([])));
  close(variance([2, 4, 4, 4, 5, 5, 7, 9]), 32 / 7, 1e-15);
  close(sd([2, 4, 4, 4, 5, 5, 7, 9]), Math.sqrt(32 / 7), 1e-15);
  assert.ok(Number.isNaN(sd([1])));
  close(rms([3, -4]), Math.sqrt(12.5), 1e-15);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(mad([1, 2, 3, 4, 100]), 1);
  assert.deepEqual(finite([1, NaN, 2, Infinity, -3]), [1, 2, -3]);
});

test("quantile type 7 matches R", () => {
  const x = [10, 1, 9, 2, 8, 3, 7, 4, 6, 5];
  close(quantile(x, 0.1), 1.9, 1e-12);
  close(quantile(x, 0.9), 9.1, 1e-12);
  assert.equal(quantile(x, 0), 1);
  assert.equal(quantile(x, 1), 10);
  assert.equal(quantile(x, 0.5), 5.5);
  close(quantile([1, 2, 3, 4], 0.25), 1.75, 1e-15);
  assert.ok(Number.isNaN(quantile(x, 1.2)));
  // with ties and negatives, against numpy.quantile(method="linear") (= type 7)
  const q = [3.2, -1, 7.5, 0, 2.2, 2.2, 9.9, -4.1, 5.5, 1.1, 6.6];
  close(quantile(q, 0.05), -2.55, 1e-12);
  close(quantile(q, 0.33), 1.4300000000000004, 1e-12);
  close(quantile(q, 0.95), 8.7, 1e-12);
  // median 2.2, absolute deviations' median 3.2 (numpy)
  assert.equal(median(q), 2.2);
  close(mad(q), 3.2, 1e-12);
  assert.equal(mad([1, 2, 3, 4, 5, 6]), 1.5);
});

test("robustZ: centre, MAD scale, clip, minimum count and zero MAD", () => {
  const h = [1, 2, 3, 4, 5];
  // median 3, MAD 1, scale 1.4826
  close(robustZ(4, h), 1 / 1.4826, 1e-15);
  assert.equal(robustZ(100, h), 3);
  assert.equal(robustZ(-100, h), -3);
  assert.equal(robustZ(4, h, { clip: 10 }), 1 / 1.4826);
  assert.ok(Number.isNaN(robustZ(4, h, { minCount: 6 })));
  assert.ok(Number.isNaN(robustZ(4, [2, 2, 2])));
  assert.ok(Number.isNaN(robustZ(NaN, h)));
  // NaN history entries are ignored
  close(robustZ(4, [1, NaN, 2, 3, 4, 5]), 1 / 1.4826, 1e-15);
  // sign symmetry: z(−x | −H) = −z(x | H)
  assert.equal(robustZ(-4, h.map((v) => -v)), -robustZ(4, h));
});

test("Cholesky factor and solve", () => {
  const A = [
    [4, 12, -16],
    [12, 37, -43],
    [-16, -43, 98],
  ];
  assert.deepEqual(cholesky(A), [
    [2, 0, 0],
    [6, 1, 0],
    [-8, 5, 3],
  ]);
  const L = cholesky(A)!;
  const x = choleskySolve(L, [1, 2, 3]);
  const back = A.map((row) => row.reduce((s, v, j) => s + v * x[j], 0));
  back.forEach((v, i) => close(v, [1, 2, 3][i], 1e-10));
  assert.equal(cholesky([[1, 2], [2, 1]]), null);
  assert.deepEqual(lowerTimes(L, [1, 0, 0]), [2, 6, -8]);
});

test("Cholesky fails clearly (null) on singular and near-singular matrices", () => {
  assert.equal(cholesky([[0]]), null);
  assert.equal(cholesky([[NaN]]), null);
  assert.equal(cholesky([[1, 1], [1, 1]]), null, "exactly singular");
  assert.equal(cholesky([[1, 1], [1, 1 + 1e-17]]), null, "singular after rounding");
  // A tiny positive pivot (relative 1e-14) is numerical noise: rejected by default, accepted only on request.
  assert.equal(cholesky([[1, 1], [1, 1 + 1e-14]]), null, "near-singular");
  assert.ok(cholesky([[1, 1], [1, 1 + 1e-14]], 0), "relTol 0 disables the check");
  assert.ok(CHOLESKY_REL_TOL > 0 && CHOLESKY_REL_TOL < 1e-9);
  // rank-1 3×3 (v vᵀ with v = [0.3, 0.7, 1.3])
  assert.equal(
    cholesky([
      [0.09, 0.21, 0.39],
      [0.21, 0.49, 0.91],
      [0.39, 0.91, 1.69],
    ]),
    null,
  );
  // a genuinely distinct but highly correlated pair (relative pivot about 1e-8) still factors
  assert.ok(cholesky([[1, 0.99999999], [0.99999999, 1]]));
});

test("OLS recovers an exact fit and reports residual sd", () => {
  const X: number[][] = [];
  const y: number[] = [];
  for (let i = 0; i < 12; i++) {
    const a = i - 5;
    const b = (i * 7) % 5;
    X.push([1, a, b]);
    y.push(1 + 2 * a - 3 * b);
  }
  const fit = ols(X, y)!;
  close(fit.coef[0], 1, 1e-10);
  close(fit.coef[1], 2, 1e-10);
  close(fit.coef[2], -3, 1e-10);
  close(fit.residSd, 0, 1e-10);
  assert.equal(fit.n, 12);
  assert.equal(fit.k, 3);
  // simple regression with noise: slope = cov/var, residual sd = sqrt(SSR/(n−2))
  const xs = [1, 2, 3, 4, 5];
  const ys = [2, 4, 5, 4, 5];
  const f2 = ols(
    xs.map((v) => [1, v]),
    ys,
  )!;
  close(f2.coef[1], 0.6, 1e-12);
  close(f2.coef[0], 2.2, 1e-12);
  const ssr = ys.reduce((s, v, i) => s + (v - 2.2 - 0.6 * xs[i]) ** 2, 0);
  close(f2.residSd, Math.sqrt(ssr / 3), 1e-12);
  // collinear columns → null
  assert.equal(
    ols(
      xs.map((v) => [v, 2 * v]),
      ys,
    ),
    null,
  );
  assert.throws(() => ols([[1, 2, 3, 4, 5, 6, 7]], [1]));
});

test("OLS matches hand-solved systems and rejects designs collinear up to rounding", () => {
  // y = 0.7 + 2.2 x by hand: x̄ 1.5, ȳ 4, Sxy 11, Sxx 5; SSR 1.8 on 2 df.
  const f = ols(
    [
      [1, 0],
      [1, 1],
      [1, 2],
      [1, 3],
    ],
    [1, 3, 4, 8],
  )!;
  close(f.coef[0], 0.7, 1e-14);
  close(f.coef[1], 2.2, 1e-14);
  close(f.residSd, Math.sqrt(0.9), 1e-14);
  // Normal equations solved in exact rationals: coefficients 4/7, 11/7, 12/7.
  const g = ols(
    [
      [1, 0, 0],
      [1, 1, 0],
      [1, 0, 1],
      [1, 1, 1],
      [1, 2, 1],
      [1, 3, 2],
    ],
    [1, 2, 2, 4, 5, 9],
  )!;
  [4 / 7, 11 / 7, 12 / 7].forEach((v, i) => close(g.coef[i], v, 1e-14, `coef ${i}`));
  // Third column = 0.3·x + 0.7 and x / 3: singular in exact arithmetic, a pivot of about 3e-16 after rounding.
  const xc = [0.1, 0.7, 1.3, 2.9, 3.3, 4.1];
  const yc = [1, 2, 3, 4, 5, 6];
  assert.equal(
    ols(
      xc.map((v) => [1, v, 0.3 * v + 0.7]),
      yc,
    ),
    null,
  );
  assert.equal(
    ols(
      xc.map((v) => [1, v, v / 3]),
      yc,
    ),
    null,
  );
});

test("logit by IRLS matches the closed-form 2x2 answer", () => {
  // x = 0: y = 1,0,0,0 (p = 1/4); x = 1: y = 1,1,1,0 (p = 3/4).
  // MLE: b0 = logit(1/4) = −ln 3, b1 = logit(3/4) − logit(1/4) = 2 ln 3.
  const X = [
    [1, 0],
    [1, 0],
    [1, 0],
    [1, 0],
    [1, 1],
    [1, 1],
    [1, 1],
    [1, 1],
  ];
  const y = [1, 0, 0, 0, 1, 1, 1, 0];
  const fit = logitFit(X, y)!;
  assert.ok(fit.converged);
  assert.ok(!fit.clamped);
  close(fit.coef[0], -Math.log(3), 1e-9);
  close(fit.coef[1], 2 * Math.log(3), 1e-9);
  assert.ok(fit.iterations <= 25);
});

test("logit by IRLS matches the closed form for a saturated 3-regressor design and an intercept", () => {
  // Three groups of 10 with 2, 5 and 7 successes: b0 = logit(0.2), b1 = logit(0.5) − b0, b2 = logit(0.7) − b0.
  const X: number[][] = [];
  const y: number[] = [];
  const groups: [number[], number][] = [
    [[1, 0, 0], 2],
    [[1, 1, 0], 5],
    [[1, 0, 1], 7],
  ];
  for (const [row, k] of groups) {
    for (let i = 0; i < 10; i++) {
      X.push(row);
      y.push(i < k ? 1 : 0);
    }
  }
  const fit = logitFit(X, y)!;
  assert.ok(fit.converged && !fit.clamped);
  const b0 = Math.log(0.2 / 0.8);
  close(fit.coef[0], b0, 1e-8);
  close(fit.coef[1], -b0, 1e-8);
  close(fit.coef[2], Math.log(0.7 / 0.3) - b0, 1e-8);
  const one = logitFit(
    Array.from({ length: 10 }, () => [1]),
    [1, 1, 1, 0, 0, 0, 0, 0, 0, 0],
  )!;
  close(one.coef[0], Math.log(3 / 7), 1e-12);
});

test("logit with a continuous regressor satisfies the score equations", () => {
  const X: number[][] = [];
  const y: number[] = [];
  for (let i = 0; i < 40; i++) {
    const x1 = Math.sin(i * 1.3);
    const x2 = ((i * 37) % 11) / 11 - 0.5;
    X.push([1, x1, x2]);
    y.push((i * 13) % 7 < 3 + 2 * x1 ? 1 : 0);
  }
  const fit = logitFit(X, y)!;
  assert.ok(fit.converged);
  for (let j = 0; j < 3; j++) {
    const score = X.reduce((s, row, r) => s + row[j] * (y[r] - logistic(row[0] * fit.coef[0] + row[1] * fit.coef[1] + row[2] * fit.coef[2])), 0);
    close(score, 0, 1e-7, `score ${j}`);
  }
  // deterministic: same inputs, same bits
  assert.deepEqual(logitFit(X, y)!.coef, fit.coef);
});

test("logit on separated data stops at finite coefficients and flags it", () => {
  const X = [
    [1, -2],
    [1, -1],
    [1, 1],
    [1, 2],
  ];
  const fit = logitFit(X, [0, 0, 1, 1])!;
  assert.ok(fit.clamped);
  assert.ok(fit.coef.every(Number.isFinite));
  assert.ok(fit.coef[1] > 0);
});

test("logistic and logit", () => {
  assert.equal(logistic(0), 0.5);
  close(logistic(800), 1, 0);
  close(logistic(-800), 0, 0);
  close(logit(0.75), Math.log(3), 1e-15);
  close(logit(0), Math.log(1e-4 / (1 - 1e-4)), 1e-12);
});

test("normal CDF against reference values (erfc)", () => {
  const ref: [number, number][] = [
    [0, 0.5],
    [1, 0.8413447460685429],
    [-1, 0.15865525393145707],
    [1.96, 0.9750021048517795],
    [-3, 0.0013498980316300957],
    [3.5, 0.9997673709209645],
    [0.3, 0.6179114221889526],
  ];
  for (const [x, p] of ref) close(normCdf(x), p, 1e-14, `Φ(${x})`);
  // tails keep relative precision
  close(normCdf(-6) / 9.865876450377012e-10, 1, 1e-14, "Φ(−6)");
  close(normCdf(-8.5) / 9.479534822203355e-18, 1, 1e-14, "Φ(−8.5)");
  close(normCdf(8), 0.9999999999999993, 1e-16, "Φ(8)");
  close(normCdf(1), 0.841344746, 1e-9);
  assert.equal(normCdf(40), 1);
  assert.equal(normCdf(-40), 0);
});

test("inverse normal CDF against reference values and round trips", () => {
  close(normInv(0.975), 1.959963985, 1e-9);
  const ref: [number, number][] = [
    [0.975, 1.9599639845400536],
    [0.025, -1.9599639845400538],
    [0.001, -3.090232306167813],
    [1e-10, -6.361340902404056],
    [0.9999, 3.7190164854557084],
    [0.3, -0.5244005127080407],
  ];
  for (const [p, x] of ref) close(normInv(p), x, 1e-12, `Φ⁻¹(${p})`);
  // Tails, against Python's statistics.NormalDist (Wichura AS241), to relative 1e-14.
  const tails: [number, number][] = [
    [1e-6, -4.753424308822899],
    [1 - 1e-6, 4.753424308817089],
    [1e-5, -4.2648907939228256],
    [0.02425, -1.9729610513118845],
    [1e-300, -37.0470962993612],
  ];
  for (const [p, x] of tails) close(normInv(p) / x, 1, 1e-14, `Φ⁻¹(${p})`);
  // Φ in the far tail, against 0.5·erfc(−x/√2) from libm.
  close(normCdf(-4.75) / 1.0170832425687061e-6, 1, 1e-14, "Φ(−4.75)");
  close(normCdf(-10) / 7.619853024160593e-24, 1, 1e-14, "Φ(−10)");
  close(normCdf(-30) / 4.906713927148764e-198, 1, 1e-13, "Φ(−30)");
  assert.equal(normInv(0.5), 0);
  assert.equal(normInv(0), -Infinity);
  assert.equal(normInv(1), Infinity);
  assert.ok(Number.isNaN(normInv(1.5)));
  for (let i = 1; i < 200; i++) {
    const p = i / 200;
    close(normCdf(normInv(p)), p, 1e-14, `round trip ${p}`);
  }
});

test("Halton sequences", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((i) => halton(i, 2)), [1 / 2, 1 / 4, 3 / 4, 1 / 8, 5 / 8, 3 / 8, 7 / 8]);
  const b3 = [1, 2, 3, 4, 5, 6].map((i) => halton(i, 3));
  [1 / 3, 2 / 3, 1 / 9, 4 / 9, 7 / 9, 2 / 9].forEach((v, i) => close(b3[i], v, 1e-15));
  // bases 5 and 7: the digits of the index reversed after the radix point
  const b5 = [1, 2, 3, 4, 5, 6, 7, 26].map((i) => halton(i, 5));
  [1 / 5, 2 / 5, 3 / 5, 4 / 5, 1 / 25, 6 / 25, 11 / 25, 1 / 5 + 1 / 125].forEach((v, i) => close(b5[i], v, 1e-15, `base 5 #${i}`));
  const b7 = [1, 6, 7, 8, 13, 49, 50].map((i) => halton(i, 7));
  [1 / 7, 6 / 7, 1 / 49, 8 / 49, 43 / 49, 1 / 343, 1 / 343 + 1 / 7].forEach((v, i) => close(b7[i], v, 1e-15, `base 7 #${i}`));
  const pts = haltonPoints(4096, [2, 3, 5, 7]);
  assert.equal(pts.length, 4096);
  assert.ok(pts.every((row) => row.length === 4 && row.every((v) => v > 0 && v < 1)));
  // low discrepancy: the mean of each coordinate is close to 1/2
  for (let j = 0; j < 4; j++) close(mean(pts.map((r) => r[j])), 0.5, 2e-3, `base ${[2, 3, 5, 7][j]}`);
});

test("sha256 of strings and bytes", () => {
  assert.equal(sha256("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(sha256(new TextEncoder().encode("abc")), sha256("abc"));
  assert.equal(sha256(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
});
