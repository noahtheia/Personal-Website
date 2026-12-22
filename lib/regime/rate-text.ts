// A rate shown beside the limit it is judged against (amendment A9 review,
// A9-TEXT-1 and INT-A9-2). The calibration's oversize limit is 7.5%; a rate
// just above it (0.0752) must not read "7.5% against a 7.5% limit", and one
// just below it must not read as equal either. One formatter for every place
// a user sees such a rate: the engine's plain-English texts (takeaways), the
// build's log lines, the cross-file checks and the pages (through labels).
// No imports, so the engine, the scripts and client components can all use it.

/** x (0–1) as a percent with `digits` decimals, rounded half up: pctDigits(0.0812, 1) = "8.1". */
function pctDigits(x: number, digits: number): string {
  const k = 10 ** digits;
  return (Math.round(x * 100 * k + 1e-9) / k).toFixed(digits);
}

/** A limit (0–1) as a percent with 1 dp: "7.5%". */
export function fmtLimitPct(limit: number): string {
  return `${pctDigits(limit, 1)}%`;
}

/**
 * A rate (0–1) beside a limit (0–1), as a percent: 1 dp ("8.1%"), with as
 * many more decimals (up to 4) as it takes for a rate that differs from the
 * limit not to read as equal to it: 0.0752 → "7.52%", 0.07501 → "7.501%",
 * 0.0749 → "7.49%" against a 7.5% limit; a rate equal to the limit reads
 * "7.5%". A non-finite rate gives "".
 */
export function fmtRateNearLimit(rate: number, limit: number): string {
  if (!Number.isFinite(rate)) return "";
  const lim = Number(pctDigits(limit, 1));
  let d = 1;
  while (d < 4 && rate !== limit && Number(pctDigits(rate, d)) === lim) d++;
  return `${pctDigits(rate, d)}%`;
}

/**
 * A value (a q or p) beside the bar it is judged against, with `dp` decimals
 * (default 2) and as many more (up to 4) as it takes for a value that differs
 * from the bar not to read as equal to it (audit STATS-01): 0.10185 against a
 * 0.10 bar → "0.102", 0.0996 → "0.0996", 0.10 → "0.10", 0.73 → "0.73". A
 * value below 0.005 with dp = 2 reads "< 0.01" unless the bar is that small.
 * A non-finite value gives "n/a".
 */
export function fmtNearBar(x: number, bar: number, dp = 2): string {
  if (!Number.isFinite(x)) return "n/a";
  const shown = (v: number, d: number) => (Math.round(v * 10 ** d + 1e-9) / 10 ** d).toFixed(d);
  if (dp === 2 && x > 0 && x < 0.005 && bar >= 0.01) return "< 0.01";
  const target = shown(bar, dp);
  let d = dp;
  while (d < 4 && x !== bar && shown(x, d) === (Number(target)).toFixed(d)) d++;
  return shown(x, d);
}
