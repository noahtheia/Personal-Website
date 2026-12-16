// Management score: a 1-10 rating of a company's management team on a global
// scale, where 10 is Warren Buffett and 1 is Sam Bankman-Fried or Adam
// Neumann. Five pillars are researched judgments stored with the company
// research; one, the shareholder-returns record, is computed here from total
// return against GDX under the current chief executive and ROIC against tier
// peers. Integrity caps the total: a team scores at most two points above its
// integrity score. Pure functions, no imports, so they can be tested directly.

export const RESEARCHED = ["capital", "execution", "alignment", "integrity", "experience"] as const;
export type ResearchedPillar = (typeof RESEARCHED)[number];
export type PillarKey = ResearchedPillar | "returns";

export type Pillar = { key: PillarKey; label: string; weight: number; blurb: string };

/** In display order. Weights sum to 1. */
export const PILLARS: Pillar[] = [
  {
    key: "capital",
    label: "Capital allocation",
    weight: 0.25,
    blurb: "Deals, project choices, financing, buybacks and dividends, judged by what they did per share.",
  },
  {
    key: "returns",
    label: "Shareholder returns",
    weight: 0.2,
    blurb: "Computed: total return against GDX under the current chief executive, and ROIC against tier peers.",
  },
  {
    key: "execution",
    label: "Execution and candour",
    weight: 0.15,
    blurb: "Guidance met, builds on time and budget, timelines kept, and disclosure that tells it straight.",
  },
  {
    key: "alignment",
    label: "Alignment",
    weight: 0.15,
    blurb: "Shares owned and bought, pay against size and results, and what the pay plan rewards.",
  },
  {
    key: "integrity",
    label: "Integrity and governance",
    weight: 0.15,
    blurb: "Board independence, related-party dealings, regulatory and legal record, treatment of minorities.",
  },
  {
    key: "experience",
    label: "Experience",
    weight: 0.1,
    blurb: "What the people did before: mines built and run, companies grown and sold, or ventures that failed.",
  },
];

export const pillarInfo = (key: PillarKey): Pillar => PILLARS.find((p) => p.key === key)!;

export const MIN_SCORE = 1;
/** Highest a computed pillar can reach: a 10 needs a lifetime record, not a few good years. */
export const MAX_COMPUTED = 9.5;
/** Months of record under a chief executive for the returns pillar to count in full. */
export const FULL_RECORD_MONTHS = 60;
/** Shortest record that counts at all. */
export const MIN_RECORD_MONTHS = 6;
/** Percentage points a year of relative return (or of ROIC gap) per point of score. */
export const POINTS_PER_SCORE = 0.04;
/** Weight of total return in the returns pillar when ROIC is also scored. */
export const TSR_SHARE = 0.6;
/** A team scores at most this far above its integrity score. */
export const INTEGRITY_HEADROOM = 2;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Return relative to a benchmark: the ratio of growth factors, annualized when
 * the period is a year or more. +0.05 means 5% a year ahead of GDX.
 */
export function relativeReturn(companyCum: number, benchmarkCum: number, months: number): number | null {
  const a = 1 + companyCum;
  const b = 1 + benchmarkCum;
  if (!(a > 0) || !(b > 0) || months <= 0) return null;
  const ratio = a / b;
  return months >= 12 ? ratio ** (12 / months) - 1 : ratio - 1;
}

/** 5 for matching the yardstick, one point per POINTS_PER_SCORE ahead or behind. */
export const gapScore = (gap: number) => clamp(5 + gap / POINTS_PER_SCORE, MIN_SCORE, MAX_COMPUTED);

export type ReturnsInput = {
  /** Months of price record under the current chief executive. */
  months: number;
  /** Cumulative total return over those months, company and GDX (0.25 = +25%). */
  company: number;
  gdx: number;
} | null;

export type RoicInput = {
  /** Pooled ROIC over the fiscal years in office, and the tier median, as fractions. */
  company: number;
  peers: number;
} | null;

export type ReturnsPillar = {
  score: number;
  /** Weight in the total: the full weight scaled by how much of a record there is. */
  weight: number;
  months: number;
  relative: number | null;
  tsrScore: number | null;
  roicGap: number | null;
  roicScore: number | null;
};

/**
 * The computed pillar. Total return relative to GDX, plus ROIC against tier
 * peers where the company has operating returns to judge. Its weight scales
 * with the length of the record: a chief executive one year in carries a
 * fifth of the full weight, so a short record neither props up nor drags
 * down the score much.
 */
export function returnsPillar(tsr: ReturnsInput, roic: RoicInput): ReturnsPillar | null {
  if (!tsr || tsr.months < MIN_RECORD_MONTHS) return null;
  const relative = relativeReturn(tsr.company, tsr.gdx, tsr.months);
  if (relative == null) return null;
  const tsrScore = gapScore(relative);
  const roicGap = roic ? roic.company - roic.peers : null;
  const roicScore = roicGap == null ? null : gapScore(roicGap);
  const score = roicScore == null ? tsrScore : TSR_SHARE * tsrScore + (1 - TSR_SHARE) * roicScore;
  return {
    score: round1(score),
    weight: pillarInfo("returns").weight * Math.min(1, tsr.months / FULL_RECORD_MONTHS),
    months: tsr.months,
    relative,
    tsrScore: round1(tsrScore),
    roicGap,
    roicScore: roicScore == null ? null : round1(roicScore),
  };
}

export type PillarScore = { key: PillarKey; score: number; weight: number; share: number };

export type TeamScore = {
  /** Final score, one decimal. */
  score: number;
  /** Weighted average before the integrity cap. */
  uncapped: number;
  capped: boolean;
  pillars: PillarScore[];
  returns: ReturnsPillar | null;
};

/**
 * Weighted average of the pillars that have a score, capped at integrity plus
 * INTEGRITY_HEADROOM. `share` is each pillar's part of the total weight
 * actually used, so the shares sum to 1.
 */
export function teamScore(researched: Record<ResearchedPillar, number>, returns: ReturnsPillar | null): TeamScore {
  const rows = PILLARS.flatMap((p): Omit<PillarScore, "share">[] => {
    if (p.key === "returns") return returns && returns.weight > 0 ? [{ key: p.key, score: returns.score, weight: returns.weight }] : [];
    const s = researched[p.key];
    return Number.isFinite(s) ? [{ key: p.key, score: clamp(s, MIN_SCORE, 10), weight: p.weight }] : [];
  });
  const total = rows.reduce((a, r) => a + r.weight, 0);
  const uncapped = total ? rows.reduce((a, r) => a + r.score * r.weight, 0) / total : MIN_SCORE;
  const ceiling = researched.integrity + INTEGRITY_HEADROOM;
  const capped = Number.isFinite(ceiling) && uncapped > ceiling;
  return {
    score: round1(capped ? ceiling : uncapped),
    uncapped: round1(uncapped),
    capped,
    pillars: rows.map((r) => ({ ...r, share: total ? r.weight / total : 0 })),
    returns,
  };
}

/** Plain-words band for a score. */
export function scoreBand(score: number): string {
  if (score >= 8.5) return "Exceptional";
  if (score >= 7) return "Strong";
  if (score >= 6) return "Above average";
  if (score >= 4.5) return "Average";
  if (score >= 3) return "Below average";
  if (score >= 2) return "Poor";
  return "Value destroying";
}

/** Reference points on the 1-10 scale, for the scale bar. */
export const ANCHORS: { score: number; label: string; detail: string }[] = [
  { score: 1, label: "SBF, Neumann", detail: "Fraud or gross self-dealing; investors misled and value destroyed" },
  { score: 5, label: "Average", detail: "An average public company management team" },
  { score: 10, label: "Buffett", detail: "Decades of per-share compounding, total alignment and candour" },
];

/** 1-based rank of each value, highest first; ties share a rank. */
export function ranks(values: number[]): number[] {
  return values.map((v) => 1 + values.filter((x) => x > v).length);
}
