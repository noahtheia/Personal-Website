// Official release dates for the regime engine's triggers (spec 4.6, 3.8 and
// amendment A7). Each trigger names the next scheduled print of the input that
// would move it: CPI for the inflation coordinates, the Employment Situation
// for payrolls and unemployment, the Fed's G.17 for industrial production, and
// the FOMC decision day for policy context. Market coordinates use "month-end"
// and need no calendar.
//
// Every date below was read from the official page named in `source` on the
// `retrieved` date. None is inferred from a pattern: a date an agency has not
// published is simply absent, and nextRelease() then returns null so the page
// says "next release" without a date. The lists cover COVERAGE_START through
// COVERAGE_END and need yearly maintenance (spec 9, risk 9); spec 6.6 has
// data:check warn when calendarEnd() is fewer than 60 days away.

/** The scheduled releases a trigger can point to. */
export type ReleaseKind = "cpi" | "employment" | "g17" | "fomc";

export type ReleaseSchedule = {
  /** Official page the dates were read from. */
  source: string;
  /** Day the page was read, "YYYY-MM-DD". */
  retrieved: string;
  /** Release dates, "YYYY-MM-DD", ascending and unique. */
  dates: string[];
  /** What a date means, cross-checks, and anything omitted or unavailable. */
  note: string;
};

export const RELEASE_KINDS: readonly ReleaseKind[] = ["cpi", "employment", "g17", "fomc"];

/** First and last day the lists are meant to cover. */
export const COVERAGE_START = "2026-12-01";
export const COVERAGE_END = "2027-12-31";

export const RELEASES: Record<ReleaseKind, ReleaseSchedule> = {
  cpi: {
    source: "https://www.bls.gov/schedule/news_release/cpi.htm",
    retrieved: "2026-12-21",
    // Reference months Nov 2026 .. Nov 2027, all at 08:30 ET.
    dates: [
      "2026-12-10",
      "2027-01-13",
      "2027-02-11",
      "2027-03-10",
      "2027-04-13",
      "2027-05-12",
      "2027-06-10",
      "2027-07-14",
      "2027-08-11",
      "2027-09-14",
      "2027-10-14",
      "2027-11-10",
      "2027-12-10",
    ],
    note:
      "BLS Consumer Price Index release dates (reference months Nov 2026 to Nov 2027). " +
      "Every 2027 date matches the BLS 2027 release calendar, https://www.bls.gov/schedule/2027/home.htm. " +
      "The Dec 2027 CPI (released in 2028) was not yet scheduled.",
  },
  employment: {
    source: "https://www.bls.gov/schedule/news_release/empsit.htm",
    retrieved: "2026-12-21",
    // Reference months Nov 2026 .. Nov 2027, all at 08:30 ET.
    dates: [
      "2026-12-04",
      "2027-01-08",
      "2027-02-05",
      "2027-03-05",
      "2027-04-02",
      "2027-05-07",
      "2027-06-04",
      "2027-07-02",
      "2027-08-06",
      "2027-09-03",
      "2027-10-08",
      "2027-11-05",
      "2027-12-03",
    ],
    note:
      "BLS Employment Situation release dates (payrolls and unemployment; reference months Nov 2026 to Nov 2027). " +
      "Every 2027 date matches the BLS 2027 release calendar, https://www.bls.gov/schedule/2027/home.htm. " +
      "The Dec 2027 report (released in 2028) was not yet scheduled.",
  },
  g17: {
    source: "https://www.federalreserve.gov/releases/g17/release_dates.htm",
    retrieved: "2026-12-21",
    dates: [
      "2026-12-16",
      "2027-01-15",
      "2027-02-17",
      "2027-03-15",
      "2027-04-15",
      "2027-05-17",
      "2027-06-16",
      "2027-07-16",
      "2027-08-17",
      "2027-09-16",
      "2027-10-18",
      "2027-11-17",
      "2027-12-16",
    ],
    note:
      "Federal Reserve G.17 Industrial Production and Capacity Utilization release dates, " +
      "from the page's 'Release Dates (historical and scheduled)' table (page last updated 2026-08-18).",
  },
  fomc: {
    source: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
    retrieved: "2026-12-21",
    // The second day of each meeting, when the policy decision is announced.
    dates: ["2026-12-09", "2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09", "2027-07-28", "2027-09-15", "2027-11-17"],
    note:
      "FOMC policy-decision days (second day of each meeting). The Oct 26-27, 2027 meeting is omitted: " +
      "the Fed's revised 2027 schedule (https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm, " +
      "12 Nov 2026) dedicates it to monetary policy strategy with no policy decision, and the calendar labels it " +
      "'Monetary Policy Strategy Meeting'. The next meeting after Nov 2027 is tentatively Jan 25-26, 2028, outside the coverage.",
  },
};

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

/** The "YYYY-MM-DD" day of a date or ISO timestamp; throws on anything else. */
function dayOf(date: string): string {
  const m = ISO_DATE.exec(date);
  if (!m) throw new Error(`bad date: ${date}`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) throw new Error(`bad date: ${date}`);
  return m[0];
}

/** The day before COVERAGE_START: from here on, no release can be missing ahead of the first listed one. */
const COVERED_FROM = new Date(Date.parse(`${COVERAGE_START}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

/**
 * First scheduled release of `kind` strictly after `afterDate` ("YYYY-MM-DD",
 * or an ISO timestamp, whose day is used). Null when the lists cannot say:
 * after the last listed date, or when `afterDate` is before COVERAGE_START − 1
 * day, where an unlisted earlier release could come first.
 */
export function nextRelease(kind: ReleaseKind, afterDate: string): string | null {
  const day = dayOf(afterDate);
  if (day < COVERED_FROM) return null;
  return RELEASES[kind].dates.find((d) => d > day) ?? null;
}

/** Last listed release date of `kind`, or null when none is listed. */
export function calendarEnd(kind: ReleaseKind): string | null {
  const { dates } = RELEASES[kind];
  return dates.length ? dates[dates.length - 1] : null;
}
