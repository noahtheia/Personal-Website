import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildContributionsView,
  weightForMonth,
  type WeightBook,
} from "./cpi-contributions.ts";
import type { IndexPoint } from "./inflation-stats.ts";

const book: WeightBook = {
  source: "test",
  sourceUrl: "https://example.com",
  note: "test",
  years: {
    "2023": {
      asOf: "2023-12",
      energy: 10,
      foodAtHome: 10,
      foodAway: 5,
      shelter: 30,
      coreGoods: 20,
      servicesLessEnergy: 50,
      autoInsurance: 2,
    },
  },
};

function flat(value: number, from = "2020-01", to = "2025-12"): IndexPoint[] {
  const out: IndexPoint[] = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    for (let m = 1; m <= 12; m++) {
      const date = `${y}-${String(m).padStart(2, "0")}`;
      if (date < from || date > to) continue;
      out.push({ date, value });
    }
  }
  return out;
}

describe("cpi contributions", () => {
  it("uses prior December weights for the calendar year", () => {
    const w = weightForMonth(book, "2024-06");
    assert.equal(w?.asOf, "2023-12");
  });

  it("builds months from 2018 onward", () => {
    const v = 100;
    const idx = flat(v);
    const view = buildContributionsView(book, {
      headline: idx,
      energy: idx,
      foodHome: idx,
      foodAway: idx,
      shelter: idx,
      coreGoods: idx,
      servicesLessEnergy: idx,
      autoInsurance: idx,
    });
    assert.ok(view.months.length > 0);
    assert.ok(view.months.every((m) => m.date >= "2018-01"));
  });

  it("zero YoY gives near-zero contributions", () => {
    const idx = flat(100);
    const view = buildContributionsView(book, {
      headline: idx,
      energy: idx,
      foodHome: idx,
      foodAway: idx,
      shelter: idx,
      coreGoods: idx,
      servicesLessEnergy: idx,
      autoInsurance: idx,
    });
    const last = view.months.at(-1)!;
    assert.ok(last.headlineYoy != null && Math.abs(last.headlineYoy) < 0.01);
  });
});