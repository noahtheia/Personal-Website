// Ordinary least squares with Newey-West standard errors, for the signal
// tests: forward returns over overlapping windows, and regimes that last
// months, leave neighbouring observations correlated, so plain t-statistics
// overstate how much evidence there is. Pure: no I/O.

export type Fit = {
  /** One coefficient per column of X, in order. */
  beta: number[];
  /** Each coefficient over its Newey-West standard error. */
  t: number[];
  r2: number;
  /** Standard deviation of the residuals. */
  sd: number;
  n: number;
};

/** Inverse of a small square matrix by Gauss-Jordan elimination; null when singular. */
function invert(m: number[][]): number[][] | null {
  const k = m.length;
  const a = m.map((row, i) => [...row, ...row.map((_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < k; c++) {
    let p = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-12) return null;
    [a[c], a[p]] = [a[p], a[c]];
    const d = a[c][c];
    for (let q = 0; q < 2 * k; q++) a[c][q] /= d;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = a[r][c];
      if (f !== 0) for (let q = 0; q < 2 * k; q++) a[r][q] -= f * a[c][q];
    }
  }
  return a.map((row) => row.slice(k));
}

/**
 * Regresses y on the columns of X (include a column of ones for an intercept).
 * `lag` is the Newey-West bandwidth in observations: residual products up to
 * that far apart count, with Bartlett weights. Zero gives White's
 * heteroskedasticity-robust errors. Null when X is singular or too short.
 */
export function fitOLS(X: number[][], y: number[], lag = 0): Fit | null {
  const n = y.length;
  const k = X[0]?.length ?? 0;
  if (!k || n <= k + 1 || X.length !== n) return null;
  const xtx = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty = new Array<number>(k).fill(0);
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < k; a++) {
      xty[a] += X[i][a] * y[i];
      for (let b = 0; b < k; b++) xtx[a][b] += X[i][a] * X[i][b];
    }
  }
  const inv = invert(xtx);
  if (!inv) return null;
  const beta = inv.map((row) => row.reduce((acc, v, j) => acc + v * xty[j], 0));
  const resid = y.map((v, i) => v - X[i].reduce((acc, x, j) => acc + x * beta[j], 0));
  const mean = y.reduce((a, b) => a + b, 0) / n;
  const sst = y.reduce((a, b) => a + (b - mean) ** 2, 0);
  const sse = resid.reduce((a, b) => a + b * b, 0);

  // Long-run covariance of the score X'e.
  const score = X.map((row, i) => row.map((x) => x * resid[i]));
  const S = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const L = Math.max(0, Math.min(Math.floor(lag), n - 1));
  for (let l = 0; l <= L; l++) {
    const w = l === 0 ? 1 : 1 - l / (L + 1);
    for (let t = l; t < n; t++) {
      for (let a = 0; a < k; a++) {
        for (let b = 0; b < k; b++) {
          const v = score[t][a] * score[t - l][b];
          S[a][b] += l === 0 ? v : w * (v + score[t - l][a] * score[t][b]);
        }
      }
    }
  }
  const t = beta.map((b, i) => {
    let v = 0;
    for (let a = 0; a < k; a++) for (let c = 0; c < k; c++) v += inv[i][a] * S[a][c] * inv[c][i];
    return v > 0 ? b / Math.sqrt(v) : 0;
  });
  return { beta, t, r2: sst > 0 ? 1 - sse / sst : 0, sd: Math.sqrt(sse / (n - k)), n };
}
