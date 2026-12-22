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
