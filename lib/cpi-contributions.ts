// US headline CPI YoY contributions by segment (BLS NSA indexes + December weights).

import { yoyFromIndex, type IndexPoint } from "./inflation-stats.ts";

export type WeightYear = {
  asOf: string;
  energy: number;
  foodAtHome: number;
  foodAway: number;
  shelter: number;
  coreGoods: number;
  servicesLessEnergy: number;
  autoInsurance: number;
};

export type WeightBook = {
  source: string;
  sourceUrl: string;
  note: string;
  howToUpdate?: string;
  years: Record<string, WeightYear>;
};

export type ContributionSegmentId =
  | "energy"
  | "foodHome"
  | "shelter"
  | "coreGoods"
  | "otherServices"
  | "autoInsurance";

export type ContributionMonth = {
  date: string;
  headlineYoy: number | null;
  segments: Record<ContributionSegmentId, number | null>;
  residual: number | null;
  gap: boolean;
};

export const SEGMENTS: {
  id: ContributionSegmentId;
  label: string;
  short: string;
  bar: string;
}[] = [
  { id: "energy", label: "Energy", short: "Energy", bar: "#22a06b" },
  { id: "foodHome", label: "Food at home", short: "Food", bar: "#6b4e9b" },
  { id: "shelter", label: "Shelter", short: "Shelter", bar: "#1e3a5f" },
  { id: "coreGoods", label: "Core goods", short: "Goods", bar: "#e87a2f" },
  { id: "otherServices", label: "Other services", short: "Oth svc", bar: "#5da9e9" },
  { id: "autoInsurance", label: "Auto insurance", short: "Auto ins", bar: "#c73e3e" },
];

const JUN_2022 = "2022-06";

export function weightForMonth(book: WeightBook, month: string): WeightYear | null {
  const y = Number(month.slice(0, 4));
  const key = String(y - 1);
  return book.years[key] ?? null;
}

export function indexYoyByMonth(points: IndexPoint[]): Map<string, number> {
  const byDate = new Map(points.map((p) => [p.date, p.value]));
  const out = new Map<string, number>();
  for (const p of points) {
    const [y, m] = p.date.split("-").map(Number);
    const prior = byDate.get(`${y - 1}-${String(m).padStart(2, "0")}`);
    if (prior != null && prior > 0) {
      out.set(p.date, ((p.value / prior - 1) * 100));
    }
  }
  return out;
}

function contribPp(yoy: number | undefined, weightPct: number): number | null {
  if (yoy === undefined || Number.isNaN(yoy)) return null;
  return (yoy * weightPct) / 100;
}

export function buildContributionsView(
  book: WeightBook,
  indexes: {
    headline: IndexPoint[];
    energy: IndexPoint[];
    foodHome: IndexPoint[];
    foodAway: IndexPoint[];
    shelter: IndexPoint[];
    coreGoods: IndexPoint[];
    servicesLessEnergy: IndexPoint[];
    autoInsurance: IndexPoint[];
    corePce?: IndexPoint[];
  },
  opts?: { from?: string },
): {
  from: string;
  latest: string | null;
  months: ContributionMonth[];
  inset50y: Record<ContributionSegmentId, number | null>;
  callouts: { jun2022: string | null; latest: string | null };
  meanAbsResidual: number;
  maxAbsResidual: number;
  notes: string[];
} {
  const from = opts?.from ?? "2018-01";
  const headlineYoy = yoyFromIndex(indexes.headline);
  const byMonth = new Map(headlineYoy.map((p) => [p.date, p.yoy]));
  const energy = indexYoyByMonth(indexes.energy);
  const foodHome = indexYoyByMonth(indexes.foodHome);
  const foodAway = indexYoyByMonth(indexes.foodAway);
  const shelter = indexYoyByMonth(indexes.shelter);
  const coreGoods = indexYoyByMonth(indexes.coreGoods);
  const sasle = indexYoyByMonth(indexes.servicesLessEnergy);
  const autoIns = indexYoyByMonth(indexes.autoInsurance);

  const months: ContributionMonth[] = [];
  const residuals: number[] = [];
  const notes: string[] = [
    "Oct 2025 headline NSA CPI was not published by BLS; that month is omitted.",
  ];

  for (const [date, headline] of [...byMonth.entries()].sort()) {
    if (date < from) continue;
    const w = weightForMonth(book, date);
    if (!w) continue;

    const e = contribPp(energy.get(date), w.energy);
    const fh = contribPp(foodHome.get(date), w.foodAtHome);
    const sh = contribPp(shelter.get(date), w.shelter);
    const cg = contribPp(coreGoods.get(date), w.coreGoods);
    const fa = foodAway.get(date);
    const ai = autoIns.get(date);
    const sas = sasle.get(date);
    const shY = shelter.get(date);

    let other: number | null = null;
    if (sas !== undefined && shY !== undefined && fa !== undefined && ai !== undefined) {
      const otherYoy = sas - shY - ai + fa;
      const denom = w.servicesLessEnergy - w.shelter - w.autoInsurance + w.foodAway;
      if (denom > 0) other = contribPp(otherYoy, denom);
    }

    const segs: Record<ContributionSegmentId, number | null> = {
      energy: e,
      foodHome: fh,
      shelter: sh,
      coreGoods: cg,
      otherServices: other,
      autoInsurance: contribPp(ai, w.autoInsurance),
    };

    const sum =
      [e, fh, sh, cg, other, segs.autoInsurance].every((x) => x != null)
        ? (e as number) +
          (fh as number) +
          (sh as number) +
          (cg as number) +
          (other as number) +
          (segs.autoInsurance as number)
        : null;

    const residual = sum != null ? headline - sum : null;
    const gap = date.startsWith("2025-10");

    if (residual != null && !gap) residuals.push(Math.abs(residual));

    months.push({
      date,
      headlineYoy: gap ? null : headline,
      segments: segs,
      residual: gap ? null : residual,
      gap,
    });
  }

  const inset50y = averageSegments(months, 50 * 12);
  const latest = months.filter((m) => m.headlineYoy != null).at(-1)?.date ?? null;

  return {
    from,
    latest,
    months,
    inset50y,
    callouts: {
      jun2022: months.some((m) => m.date === JUN_2022 && m.headlineYoy != null) ? JUN_2022 : null,
      latest,
    },
    meanAbsResidual: residuals.length
      ? residuals.reduce((a, b) => a + b, 0) / residuals.length
      : 0,
    maxAbsResidual: residuals.length ? Math.max(...residuals) : 0,
    notes,
  };
}

function averageSegments(
  months: ContributionMonth[],
  maxMonths: number,
): Record<ContributionSegmentId, number | null> {
  const tail = months.filter((m) => m.headlineYoy != null).slice(-maxMonths);
  const keys: ContributionSegmentId[] = [
    "energy",
    "foodHome",
    "shelter",
    "coreGoods",
    "otherServices",
    "autoInsurance",
  ];
  const out = {} as Record<ContributionSegmentId, number | null>;
  for (const id of keys) {
    const vals = tail.map((m) => m.segments[id]).filter((v): v is number => v != null);
    out[id] = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }
  return out;
}