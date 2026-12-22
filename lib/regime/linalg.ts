// Deterministic numeric primitives for the regime engine: summaries, robust z,
// quantiles, Cholesky, small OLS and logit fits, the normal CDF and its
// inverse, and Halton points. Pure: no node modules, no randomness, fixed
// iteration order, so the same inputs give the same bits on the same runtime.
// Functions that take series skip NaN only where the name says so ("finite").

// ---------------------------------------------------------------- summaries

/** Sum, left to right. */
export function sum(xs: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < xs.length; i++) s += xs[i];
  return s;
}

/** Arithmetic mean; NaN for an empty array. */
export function mean(xs: readonly number[]): number {
  return xs.length ? sum(xs) / xs.length : NaN;
}

/** Sample variance (n − 1 denominator, two-pass); NaN when n < 2. */
export function variance(xs: readonly number[]): number {
  const n = xs.length;
  if (n < 2) return NaN;
  const m = mean(xs);
  let ss = 0;
  for (let i = 0; i < n; i++) ss += (xs[i] - m) * (xs[i] - m);
  return ss / (n - 1);
}

/** Sample standard deviation (n − 1); NaN when n < 2. */
export function sd(xs: readonly number[]): number {
  return Math.sqrt(variance(xs));
}

/** Uncentred root mean square, √(Σx²/n); NaN for an empty array. */
export function rms(xs: readonly number[]): number {
  if (!xs.length) return NaN;
  let ss = 0;
  for (let i = 0; i < xs.length; i++) ss += xs[i] * xs[i];
  return Math.sqrt(ss / xs.length);
}

/** The finite entries of xs, in order. */
export function finite(xs: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < xs.length; i++) if (Number.isFinite(xs[i])) out.push(xs[i]);
  return out;
}

function sorted(xs: readonly number[]): number[] {
  return Float64Array.from(xs).sort() as unknown as number[];
}

/** Median (mean of the two middle values for even n); NaN for an empty array. */
export function median(xs: readonly number[]): number {
  const n = xs.length;
  if (!n) return NaN;
  const s = sorted(xs);
  const h = n >> 1;
  return n % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

/** Median absolute deviation from the median, unscaled; NaN for an empty array. */
export function mad(xs: readonly number[]): number {
  if (!xs.length) return NaN;
  const m = median(xs);
  return median(xs.map((x) => Math.abs(x - m)));
}

/**
 * Quantile of type 7 (R's default, linear interpolation between order
 * statistics): h = (n − 1)p, Q = x[⌊h⌋] + (h − ⌊h⌋)(x[⌊h⌋+1] − x[⌊h⌋]).
 */
export function quantile(xs: readonly number[], p: number): number {
  const n = xs.length;
  if (!n || !(p >= 0 && p <= 1)) return NaN;
  const s = sorted(xs);
  const h = (n - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.min(lo + 1, n - 1);
  return s[lo] + (h - lo) * (s[hi] - s[lo]);
}

export type RobustZOptions = { scale?: number; clip?: number; minCount?: number };

/**
 * Robust z of x against a history H (which should already include x when the
 * caller's convention includes the current value): clip((x − median(H)) /
 * (scale·MAD(H)), −clip, clip). NaN entries of H are ignored. Returns NaN when
 * x is not finite, H has fewer than minCount finite values, or MAD(H) = 0.
 */
export function robustZ(x: number, history: readonly number[], opts: RobustZOptions = {}): number {
  const { scale = 1.4826, clip = 3, minCount = 1 } = opts;
  if (!Number.isFinite(x)) return NaN;
  const h = finite(history);
  if (h.length < minCount || !h.length) return NaN;
  const m = median(h);
  const d = scale * mad(h);
  if (!(d > 0)) return NaN;
  const z = (x - m) / d;
  return z > clip ? clip : z < -clip ? -clip : z;
}

// ---------------------------------------------------------------- matrices

/** Dense row-major matrix as an array of rows. */
export type Matrix = number[][];

/**
 * Default relative pivot tolerance of cholesky(). A pivot is the part of a
 * diagonal entry left after removing the earlier rows (for XᵀX, the share of a
 * regressor's sum of squares not explained by the earlier regressors, 1 − R²).
 * Exactly collinear designs leave rounding noise of about 1e-16 to 1e-14 there;
 * genuinely distinct but strongly correlated regressors stay far above 1e-12.
 */
export const CHOLESKY_REL_TOL = 1e-12;

/**
 * Cholesky factor L (lower triangular, A = L·Lᵀ) of a symmetric positive
 * definite matrix. Returns null when A is not numerically positive definite:
 * a pivot is not finite or is at most relTol times its original diagonal entry
 * (so an exactly singular matrix whose rounding leaves a tiny positive pivot
 * fails clearly instead of returning a meaningless factor).
 */
export function cholesky(a: readonly (readonly number[])[], relTol: number = CHOLESKY_REL_TOL): Matrix | null {
  const n = a.length;
  const L: Matrix = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = a[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        if (!(s > 0 && s > relTol * a[i][i] && Number.isFinite(s))) return null;
        L[i][i] = Math.sqrt(s);
      } else {
        L[i][j] = s / L[j][j];
      }
    }
  }
  return L;
}

/** Solve A·x = b given the Cholesky factor L of A (forward then back substitution). */
export function choleskySolve(L: readonly (readonly number[])[], b: readonly number[]): number[] {
  const n = L.length;
  const y = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * y[k];
    y[i] = s / L[i][i];
  }
  const x = new Array<number>(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
    x[i] = s / L[i][i];
  }
  return x;
}

/** L·z for a lower-triangular L (used to map standard normals through a Cholesky factor). */
export function lowerTimes(L: readonly (readonly number[])[], z: readonly number[]): number[] {
  const n = L.length;
  const out = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k <= i; k++) s += L[i][k] * z[k];
    out[i] = s;
  }
  return out;
}

// ---------------------------------------------------------------- OLS

export type OlsFit = {
  /** Coefficients in regressor order. */
  coef: number[];
  /** Residual standard deviation, √(SSR / (n − k)); NaN when n ≤ k. */
  residSd: number;
  residuals: number[];
  fitted: number[];
  n: number;
  k: number;
};

/** Largest regressor count the engine's small OLS supports. */
export const OLS_MAX_REGRESSORS = 6;

/**
 * Ordinary least squares by the normal equations, solved with Cholesky. X is
 * one row per observation (include a column of ones for an intercept); at most
 * OLS_MAX_REGRESSORS columns. Returns null when XᵀX is numerically singular
 * (collinear regressors; see cholesky) or n < k.
 */
export function ols(X: readonly (readonly number[])[], y: readonly number[]): OlsFit | null {
  const n = X.length;
  if (n !== y.length) throw new Error("ols: X and y lengths differ");
  if (!n) return null;
  const k = X[0].length;
  if (k < 1 || k > OLS_MAX_REGRESSORS) throw new Error(`ols: ${k} regressors (1..${OLS_MAX_REGRESSORS})`);
  if (n < k) return null;
  const xtx: Matrix = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty = new Array<number>(k).fill(0);
  for (let r = 0; r < n; r++) {
    const row = X[r];
    for (let i = 0; i < k; i++) {
      xty[i] += row[i] * y[r];
      for (let j = 0; j <= i; j++) xtx[i][j] += row[i] * row[j];
    }
  }
  for (let i = 0; i < k; i++) for (let j = 0; j < i; j++) xtx[j][i] = xtx[i][j];
  const L = cholesky(xtx);
  if (!L) return null;
  const coef = choleskySolve(L, xty);
  const fitted = new Array<number>(n);
  const residuals = new Array<number>(n);
  let ssr = 0;
  for (let r = 0; r < n; r++) {
    let f = 0;
    for (let i = 0; i < k; i++) f += X[r][i] * coef[i];
    fitted[r] = f;
    residuals[r] = y[r] - f;
    ssr += residuals[r] * residuals[r];
  }
  return { coef, residSd: n > k ? Math.sqrt(ssr / (n - k)) : NaN, residuals, fitted, n, k };
}

// ---------------------------------------------------------------- logit

/** Logistic function 1 / (1 + e^−x), computed without overflow. */
export function logistic(x: number): number {
  if (x >= 0) return 1 / (1 + Math.exp(-x));
  const e = Math.exp(x);
  return e / (1 + e);
}

/** log(p / (1 − p)), after clamping p to [lo, hi]. */
export function logit(p: number, lo = 1e-4, hi = 1 - 1e-4): number {
  const q = p < lo ? lo : p > hi ? hi : p;
  return Math.log(q / (1 - q));
}

export type LogitFit = {
  coef: number[];
  iterations: number;
  converged: boolean;
  /** True when the linear predictor hit its clamp: the data are (quasi-)separated and the coefficients are a bounded stand-in. */
  clamped: boolean;
  /** −2 × log-likelihood at coef. */
  deviance: number;
};

export type LogitOptions = { maxIter?: number; tol?: number; etaClamp?: number };

/** Largest regressor count the engine's logit supports. */
export const LOGIT_MAX_REGRESSORS = 3;

function logitDeviance(X: readonly (readonly number[])[], y: readonly number[], b: readonly number[], etaClamp: number): { dev: number; clamped: boolean } {
  let dev = 0;
  let clamped = false;
  for (let r = 0; r < X.length; r++) {
    let eta = 0;
    for (let i = 0; i < b.length; i++) eta += X[r][i] * b[i];
    if (eta > etaClamp || eta < -etaClamp) {
      eta = eta > 0 ? etaClamp : -etaClamp;
      clamped = true;
    }
    // log(1 + e^eta) computed stably
    const softplus = eta > 0 ? eta + Math.log1p(Math.exp(-eta)) : Math.log1p(Math.exp(eta));
    dev += 2 * (softplus - y[r] * eta);
  }
  return { dev, clamped };
}

/**
 * Logistic regression of y ∈ {0, 1} (fractional y allowed) on X by
 * iteratively reweighted least squares from coef = 0: at most maxIter (25)
 * Newton steps, each halved (up to 30 times) until the deviance does not
 * increase. The linear predictor is clamped to ±etaClamp (30), so separated
 * data stop at large finite coefficients and report clamped = true. At most
 * LOGIT_MAX_REGRESSORS columns. Returns null if a Newton system is singular at
 * the first step.
 */
export function logitFit(X: readonly (readonly number[])[], y: readonly number[], opts: LogitOptions = {}): LogitFit | null {
  const { maxIter = 25, tol = 1e-10, etaClamp = 30 } = opts;
  const n = X.length;
  if (n !== y.length) throw new Error("logit: X and y lengths differ");
  if (!n) return null;
  const k = X[0].length;
  if (k < 1 || k > LOGIT_MAX_REGRESSORS) throw new Error(`logit: ${k} regressors (1..${LOGIT_MAX_REGRESSORS})`);
  let b = new Array<number>(k).fill(0);
  let { dev, clamped } = logitDeviance(X, y, b, etaClamp);
  let converged = false;
  let it = 0;
  for (; it < maxIter; it++) {
    // Newton step: (Xᵀ W X) δ = Xᵀ (y − p)
    const H: Matrix = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    const g = new Array<number>(k).fill(0);
    for (let r = 0; r < n; r++) {
      let eta = 0;
      for (let i = 0; i < k; i++) eta += X[r][i] * b[i];
      eta = Math.max(-etaClamp, Math.min(etaClamp, eta));
      const p = logistic(eta);
      const w = Math.max(p * (1 - p), 1e-12);
      for (let i = 0; i < k; i++) {
        g[i] += X[r][i] * (y[r] - p);
        for (let j = 0; j <= i; j++) H[i][j] += w * X[r][i] * X[r][j];
      }
    }
    for (let i = 0; i < k; i++) for (let j = 0; j < i; j++) H[j][i] = H[i][j];
    const L = cholesky(H);
    if (!L) {
      if (it === 0) return null;
      break;
    }
    const delta = choleskySolve(L, g);
    let step = 1;
    let next = b;
    let nextDev = dev;
    let nextClamped = clamped;
    let accepted = false;
    for (let h = 0; h < 30; h++) {
      const cand = b.map((v, i) => v + step * delta[i]);
      const d = logitDeviance(X, y, cand, etaClamp);
      if (d.dev <= dev + 1e-12) {
        next = cand;
        nextDev = d.dev;
        nextClamped = d.clamped;
        accepted = true;
        break;
      }
      step /= 2;
    }
    if (!accepted) {
      converged = true; // no descent direction left at machine precision
      it++;
      break;
    }
    const change = Math.abs(dev - nextDev);
    b = next;
    dev = nextDev;
    clamped = nextClamped;
    if (change <= tol * (Math.abs(dev) + tol)) {
      converged = true;
      it++;
      break;
    }
  }
  return { coef: b, iterations: it, converged, clamped, deviance: dev };
}

// ---------------------------------------------------------------- normal

// W. J. Cody's rational Chebyshev approximations for erf/erfc (CALERF,
// Math. Comp. 1969), relative error near 1e-16 over the whole range.
const ERF_A = [3.1611237438705656, 113.86415415105016, 377.485237685302, 3209.3775891384694, 0.18577770618460315];
const ERF_B = [23.601290952344122, 244.02463793444417, 1282.6165260773723, 2844.236833439171];
const ERFC_C = [
  0.5641884969886701, 8.883149794388377, 66.11919063714163, 298.6351381974001, 881.952221241769, 1712.0476126340707, 2051.0783778260716,
  1230.3393547979972, 2.1531153547440383e-8,
];
const ERFC_D = [15.744926110709835, 117.6939508913125, 537.1811018620099, 1621.3895745666903, 3290.7992357334597, 4362.619090143247, 3439.3676741437216, 1230.3393548037495];
const ERFC_P = [0.30532663496123236, 0.36034489994980445, 0.12578172611122926, 0.016083785148742275, 0.0006587491615298378, 0.016315387137302097];
const ERFC_Q = [2.568520192289822, 1.8729528499234673, 0.5279051029514285, 0.06051834131244132, 0.0023352049762686918];
const INV_SQRT_PI = 0.5641895835477563;

/** erfc(y) for y ≥ 0. */
function erfcPos(y: number): number {
  if (y <= 0.46875) {
    const ysq = y * y;
    let num = ERF_A[4] * ysq;
    let den = ysq;
    for (let i = 0; i < 3; i++) {
      num = (num + ERF_A[i]) * ysq;
      den = (den + ERF_B[i]) * ysq;
    }
    return 1 - (y * (num + ERF_A[3])) / (den + ERF_B[3]);
  }
  let r: number;
  if (y <= 4) {
    let num = ERFC_C[8] * y;
    let den = y;
    for (let i = 0; i < 7; i++) {
      num = (num + ERFC_C[i]) * y;
      den = (den + ERFC_D[i]) * y;
    }
    r = (num + ERFC_C[7]) / (den + ERFC_D[7]);
  } else {
    if (y >= 26.543) return 0;
    const z = 1 / (y * y);
    let num = ERFC_P[5] * z;
    let den = z;
    for (let i = 0; i < 4; i++) {
      num = (num + ERFC_P[i]) * z;
      den = (den + ERFC_Q[i]) * z;
    }
    r = (z * (num + ERFC_P[4])) / (den + ERFC_Q[4]);
    r = (INV_SQRT_PI - r) / y;
  }
  const ysq = Math.trunc(y * 16) / 16;
  const del = (y - ysq) * (y + ysq);
  return Math.exp(-ysq * ysq) * Math.exp(-del) * r;
}

/** Complementary error function. */
export function erfc(x: number): number {
  if (Number.isNaN(x)) return NaN;
  return x >= 0 ? erfcPos(x) : 2 - erfcPos(-x);
}

/**
 * Standard normal CDF Φ(x) = erfc(−x/√2)/2 via Cody's erfc: absolute error
 * about 1e-16, and relative error below 1e-15 in the lower tail.
 */
export function normCdf(x: number): number {
  return 0.5 * erfc(-x / Math.SQRT2);
}

const A = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
const B = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
const C = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
const D = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
const P_LOW = 0.02425;
const SQRT_2PI = Math.sqrt(2 * Math.PI);

function acklam(p: number): number {
  if (p < P_LOW) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5]) / ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1);
  }
  if (p > 1 - P_LOW) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5]) / ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return ((((((A[0] * r + A[1]) * r + A[2]) * r + A[3]) * r + A[4]) * r + A[5]) * q) / (((((B[0] * r + B[1]) * r + B[2]) * r + B[3]) * r + B[4]) * r + 1);
}

/**
 * Inverse standard normal CDF Φ⁻¹(p): Acklam's rational approximation
 * (relative error 1.15e-9) refined by one Halley step on normCdf, giving close
 * to double precision. ±Infinity at 0 and 1, NaN outside [0, 1]. The upper
 * half is computed by symmetry so tails keep their precision.
 */
export function normInv(p: number): number {
  if (!(p >= 0 && p <= 1)) return NaN;
  if (p === 0) return -Infinity;
  if (p === 1) return Infinity;
  if (p > 0.5) return -normInv(1 - p);
  let x = acklam(p);
  const e = normCdf(x) - p;
  const u = e * SQRT_2PI * Math.exp((x * x) / 2);
  x -= u / (1 + (x * u) / 2);
  return x;
}

// ---------------------------------------------------------------- Halton

/** Radical inverse of index (≥ 1) in the given prime base: the index-th Halton coordinate. */
export function halton(index: number, base: number): number {
  let f = 1;
  let r = 0;
  let i = index;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

/** Halton points for indices start .. start + n − 1, one row per point, one column per base. */
export function haltonPoints(n: number, bases: readonly number[], start = 1): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < n; i++) out.push(bases.map((b) => halton(start + i, b)));
  return out;
}
