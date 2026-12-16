import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FULL_RECORD_MONTHS,
  INTEGRITY_HEADROOM,
  MAX_COMPUTED,
  PILLARS,
  gapScore,
  ranks,
  relativeReturn,
  returnsPillar,
  scoreBand,
  teamScore,
  type ResearchedPillar,
} from "./management-score.ts";

const close = (a: number | null, b: number, eps = 1e-9) => assert.ok(a != null && Math.abs(a - b) < eps, `${a} vs ${b}`);
const all = (v: number): Record<ResearchedPillar, number> => ({ capital: v, execution: v, alignment: v, integrity: v, experience: v });

test("pillar weights sum to one", () => {
  close(PILLARS.reduce((a, p) => a + p.weight, 0), 1);
});

test("relativeReturn annualizes the ratio of growth from a year on", () => {
  // Doubled while GDX rose 25%, over two years: (2 / 1.25)^(1/2) - 1.
  close(relativeReturn(1, 0.25, 24), Math.sqrt(1.6) - 1);
  // Under a year it is not annualized.
  close(relativeReturn(0.1, 0, 6), 0.1);
  assert.equal(relativeReturn(-1, 0, 24), null);
  assert.equal(relativeReturn(0.1, 0, 0), null);
});

test("gapScore is 5 at par, a point per 4 pp, clamped", () => {
  close(gapScore(0), 5);
  close(gapScore(0.08), 7);
  close(gapScore(-0.12), 2);
  close(gapScore(1), MAX_COMPUTED);
  close(gapScore(-1), 1);
});

test("returnsPillar blends return and ROIC and scales weight by tenure", () => {
  // Five years, level with GDX; ROIC 8 pp above peers.
  const full = returnsPillar({ months: 60, company: 1, gdx: 1 }, { company: 0.18, peers: 0.1 })!;
  close(full.tsrScore, 5);
  close(full.roicScore, 7);
  close(full.score, 5.8);
  close(full.weight, 0.2);
  // Two and a half years with no ROIC: half the weight, return only.
  const half = returnsPillar({ months: FULL_RECORD_MONTHS / 2, company: 0.21, gdx: 0 }, null)!;
  assert.equal(half.roicScore, null);
  close(half.weight, 0.1);
  close(half.relative!, 1.21 ** (12 / 30) - 1);
  // Too short a record, or none, is no pillar at all.
  assert.equal(returnsPillar({ months: 3, company: 0.5, gdx: 0 }, null), null);
  assert.equal(returnsPillar(null, { company: 0.2, peers: 0.1 }), null);
});

test("teamScore weights the pillars and reports shares", () => {
  const s = teamScore(all(6), returnsPillar({ months: 60, company: 0, gdx: 0 }, null));
  // 0.8 x 6 + 0.2 x 5.
  close(s.score, 5.8);
  assert.equal(s.capped, false);
  close(s.pillars.reduce((a, p) => a + p.share, 0), 1);
  // Without a returns record the researched pillars carry all the weight.
  const none = teamScore(all(6), null);
  close(none.score, 6);
  assert.equal(none.pillars.length, 5);
  close(none.pillars.find((p) => p.key === "capital")!.share, 0.25 / 0.8);
});

test("teamScore caps the total at integrity plus the headroom", () => {
  const s = teamScore({ capital: 9, execution: 9, alignment: 9, integrity: 2, experience: 9 }, null);
  assert.equal(s.capped, true);
  close(s.score, 2 + INTEGRITY_HEADROOM);
  assert.ok(s.uncapped > s.score);
});

test("scale ends: Buffett-like teams near 10, fraud near 1", () => {
  const best = teamScore(all(10), returnsPillar({ months: 120, company: 20, gdx: 1 }, { company: 0.3, peers: 0.1 }));
  assert.ok(best.score >= 9.8, `best ${best.score}`);
  const worst = teamScore(all(1), returnsPillar({ months: 60, company: -0.95, gdx: 0.5 }, null));
  close(worst.score, 1);
  assert.equal(scoreBand(best.score), "Exceptional");
  assert.equal(scoreBand(worst.score), "Value destroying");
  assert.equal(scoreBand(5), "Average");
});

test("ranks put the highest first and share ties", () => {
  assert.deepEqual(ranks([5, 7, 7, 3]), [3, 1, 1, 4]);
});
