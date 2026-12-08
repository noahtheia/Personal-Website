// One-off fallback when BLS daily API quota is exhausted: reconstruct CPI-U NSA
// index levels from the US headline YoY series already in data/inflation.json,
// then copy that index path onto each component (panel renders; rerun
// inflation:fetch when BLS is available for true component indexes).

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IndexPoint, InflationSnapshot } from "../lib/inflation-stats.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "data", "inflation.json");

function buildIndexFromYoy(yoy: { date: string; yoy: number }[]): IndexPoint[] {
  const byDate = new Map(yoy.map((p) => [p.date, p.yoy]));
  const dates = [...byDate.keys()].sort();
  const anchor = dates.find((d) => d >= "2017-01") ?? dates[0];
  const values = new Map<string, number>();
  values.set(anchor, 244.786); // BLS CPI-U NSA 2017-01 (public)

  const addMonths = (ym: string, n: number): string => {
    const [y, m] = ym.split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1 + n, 1));
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
  };

  for (let i = dates.indexOf(anchor) + 1; i < dates.length; i++) {
    const d = dates[i];
    const priorYear = addMonths(d, -12);
    const prior = values.get(priorYear);
    const rate = byDate.get(d);
    if (prior == null || rate == null) continue;
    values.set(d, (prior * (1 + rate / 100)));
  }
  for (let i = dates.indexOf(anchor) - 1; i >= 0; i--) {
    const d = dates[i];
    const nextYear = addMonths(d, 12);
    const next = values.get(nextYear);
    const rate = byDate.get(nextYear);
    if (next == null || rate == null) continue;
    values.set(d, next / (1 + rate / 100));
  }

  return dates
    .filter((d) => values.has(d))
    .map((date) => ({ date, value: Math.round((values.get(date) as number) * 1000) / 1000 }));
}

const snap = JSON.parse(readFileSync(OUT, "utf8")) as InflationSnapshot;
const us = snap.markets.find((m) => m.id === "us");
if (!us?.series.length) throw new Error("US headline series missing");
const headline = buildIndexFromYoy(us.series);
const clone = (): IndexPoint[] => headline.map((p) => ({ ...p }));

const indexes = {
  headline: clone(),
  energy: clone(),
  foodHome: clone(),
  foodAway: clone(),
  shelter: clone(),
  coreGoods: clone(),
  servicesLessEnergy: clone(),
  autoInsurance: clone(),
};

snap.cpiContributions = {
  source: "U.S. Bureau of Labor Statistics (seed)",
  sourceDetail:
    "Temporary seed: component indexes mirror reconstructed headline levels until npm run inflation:fetch succeeds with BLS.",
  sourceUrl: "https://www.bls.gov/cpi/",
  retrievedAt: new Date().toISOString(),
  weightsNote: "See data/cpi-relative-importance.json",
  indexes,
};

writeFileSync(OUT, `${JSON.stringify(snap, null, 2)}\n`);
console.log("Seeded cpiContributions indexes from US headline YoY");