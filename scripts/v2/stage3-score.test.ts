// Stage 3's decision (scripts/v2/stage3-score.ts decide and stage3Jobs;
// amendments A33 (c) and (h), A34 (b), A36 (b) and (c)) on hand-made score
// records under the config the committed records give.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { maxDrawdown } from "../../lib/v2/lab/portfolio.ts";
import { ROOT } from "../macro-common.ts";
import { buildConfig } from "./stage3-config.ts";
import { atLeastOne, decide, definedDrawdown, stage3Jobs, type ScoreRecord } from "./stage3-score.ts";
import { CAVEATS, P9_NEAR_VARIANTS } from "./stage3-text.ts";

const CONFIG = buildConfig(ROOT, { frozenAt: "2026-12-26T00:00:00.000Z", commit: "abc123" });

/** The deciding records from a p and a held-out slope an entry; the broad set's record always contradicts them. */
function records(rows: Record<number, [p: number | null, b: number | null]>): ScoreRecord[] {
  const make = (entry: number, key: string, decides: boolean, p: number | null, b: number | null) =>
    ({ key, entry, decides, variant: false, slope: { month: "2025-12", b }, placebo: { p, note: p === null ? "no scored forecast" : null }, forecast: { bss: 0.01 }, book: { netSharpe: 0.3 } }) as unknown as ScoreRecord;
  return [...Object.entries(rows).map(([e, [p, b]]) => make(Number(e), `entry-${e}`, true, p, b)), make(5, "entry-5-broad", false, 0.0001, -1)];
}
const verdicts = (rows: Parameters<typeof records>[0]) => decide(CONFIG, records(rows)).map((v) => [v.entry, v.verdict === "confirmed", v.failed.length]);

test("the scores of the run: a deciding one an entry first, then entry 5's broad set and the two variants on their sets", () => {
  assert.deepEqual(stage3Jobs(CONFIG.entries).map((j) => [j.key, j.set, j.decides, j.variant]), [
    ["entry-1", "held-out", true, false],
    ["entry-2", "held-out", true, false],
    ["entry-3", "held-out", true, false],
    ["entry-5", "pre-1964", true, false],
    ["entry-1-variant", "held-out", false, true],
    ["entry-5-broad", "broad", false, false],
    ["entry-5-variant", "pre-1964", false, true],
    ["entry-5-broad-variant", "broad", false, true],
  ]);
});

test("the four entries' p: 2p for entries 1 to 3, p for entry 5, against 0.0125, 0.0167, 0.025 and 0.05", () => {
  // p' = 0.012, 0.016, 0.024 and 0.05: every entry at or under its bar.
  assert.deepEqual(verdicts({ 1: [0.006, 0.01], 2: [0.008, 0.01], 3: [0.012, 0.01], 5: [0.05, 0.01] }), [[1, true, 0], [2, true, 0], [3, true, 0], [5, true, 0]]);
  // Entry 1 at p = 0.007 has p' = 0.014 > 0.0125 and is the smallest: nothing is confirmed, whatever the rest's bars.
  assert.deepEqual(verdicts({ 1: [0.007, 0.01], 2: [0.0075, 0.01], 3: [0.012, 0.01], 5: [0.05, 0.01] }), [[1, false, 1], [2, false, 1], [3, false, 1], [5, false, 1]]);
  // The same p on entry 5 is not doubled.
  assert.deepEqual(verdicts({ 1: [0.5, 0.01], 2: [0.5, 0.01], 3: [0.5, 0.01], 5: [0.0125, 0.01] }).at(-1), [5, true, 0]);
});

test("the same-sign rule decides for entries 1, 3 and 5 and is reported only for entry 2; it reads the deciding set, and does not change Holm for the others", () => {
  const p = 0.001;
  assert.deepEqual(verdicts({ 1: [p, -0.01], 2: [p, -0.01], 3: [p, 0], 5: [p, null] }), [[1, false, 1], [2, true, 0], [3, false, 1], [5, false, 1]]);
  const v = decide(CONFIG, records({ 1: [p, -0.01], 2: [p, -0.01], 3: [p, 0.01], 5: [p, 0.01] }));
  assert.deepEqual(v.map((x) => x.holm.rejected), [true, true, true, true]);
  assert.deepEqual(v[1].sameSign, { decides: false, exploration: CONFIG.entries[1].exploration.slope.b, heldOut: -0.01, holds: false });
  assert.match(v[0].failed[0], /does not have the exploration slope's sign/);
  assert.equal(v[3].verdict, "confirmed", "the broad set's slope of -1 is not read");
});

test("an entry without a p enters Holm at 1 and keeps its place in m; the others' bars do not loosen", () => {
  const v = decide(CONFIG, records({ 1: [0.007, 0.01], 2: [0.5, 0.01], 3: [0.5, 0.01], 5: [null, null] }));
  assert.deepEqual([v[3].holm.pPrime, v[3].holm.rank, v[3].noP, v[3].verdict], [1, 4, "no scored forecast", "not confirmed"]);
  assert.match(v[3].failed[0], /no placebo p \(no scored forecast\), so p' = 1/);
  assert.equal(v[0].holm.bar, 0.0125);
  assert.equal(v[0].verdict, "not confirmed", "p' = 0.014 is above 0.05/4");
  // Two deciding records, or none, is an error.
  const r = records({ 1: [0.1, 1], 2: [0.1, 1], 3: [0.1, 1], 5: [0.1, 1] });
  assert.throws(() => decide(CONFIG, [...r, r[0]]), /entry 1 has 2 deciding scores/);
  assert.throws(() => decide(CONFIG, r.slice(1)), /entry 1 has 0 deciding scores/);
});

test("the list's result is given for both events: a Holm pass, which A33 (j)'s odds are for, and a confirmation (A36 (j))", () => {
  const both = (rows: Parameters<typeof records>[0]) => {
    const r = atLeastOne(CONFIG.predictions.atLeastOne, decide(CONFIG, records(rows)));
    assert.deepEqual(r.predicted, { five: [0.37, 0.14], four: [0.4, 0.15] });
    return [r.holmRejectsAny, r.anyConfirmed];
  };
  // Holm rejects entries 1 and 5, whose held-out slopes have the wrong sign.
  assert.deepEqual(both({ 1: [0.001, -0.01], 2: [0.5, 0.01], 3: [0.5, 0.01], 5: [0.001, -0.01] }), [true, false]);
  assert.deepEqual(both({ 1: [0.001, 0.01], 2: [0.5, 0.01], 3: [0.5, 0.01], 5: [0.5, 0.01] }), [true, true]);
  assert.deepEqual(both({ 1: [0.5, 0.01], 2: [0.5, 0.01], 3: [0.5, 0.01], 5: [0.5, 0.01] }), [false, false]);
});

test("a maximum drawdown is missing exactly when some month took the whole value (A36 (j))", () => {
  assert.equal(definedDrawdown(maxDrawdown([0.1, -0.5, 0.2])), 0.5);
  assert.equal(definedDrawdown(maxDrawdown([0.1, 0.2])), 0);
  assert.ok(definedDrawdown(maxDrawdown([0.1, -0.999, 5])) < 1);
  // A loss of 100% or more, whatever comes after it, two of them included.
  for (const xs of [[0.1, -1, 0.2], [0.1, -1.4, 0.2], [-1.2, -1.2, 0.5], [-3, 0.1]]) assert.ok(Number.isNaN(definedDrawdown(maxDrawdown(xs))), String(xs));
});

test("the caveats name what the protocol asks for, and P9's close variants are on the sides of its holdout that the text says", () => {
  const { heldOut, explore } = (JSON.parse(readFileSync(path.join(ROOT, "research/v2/holdout.json"), "utf8")) as { panels: Record<string, { heldOut: string[]; explore: string[] }> }).panels.P9;
  for (const [held, explored] of P9_NEAR_VARIANTS) {
    for (const id of held.split(" ")) assert.ok(heldOut.includes(id), `${id} is held out`);
    for (const id of explored.split(" ")) assert.ok(explore.includes(id), `${id} is explored`);
  }
  const want: Record<number, RegExp[]> = {
    // A23 and A17, with A17's three named cases; A33 (k).
    1: [/share exploration's months \(A23\)/, /chosen and signed with hindsight \(A17\)/, /zerotrade1M beside zerotrade6M, zerotrade12M/, /cfp, .* beside CF/, /ReturnSkew3F beside ReturnSkew;/, /P9 and P7 overlap/, /before the cost of rebalancing/, /v3 must list that \(A33 \(k\)\)/],
    // A26's bullets on P13, its tradability limit, A28 and A33 (k).
    2: [/share exploration's months \(A23\)/, /9%, 17% or 31% of cases \(A28\)/, /capital controls, limits on foreign investors and dual markets/, /Deutsche Mark bloc/, /Euro convergence/, /Short rates of held-out currencies/, /Across asset classes/, /Six of P13's 20/, /Eligible-month counts of P10/, /The v2 cache/, /euro-area aggregates/, /Global rate shocks/, /treat those two as touched/],
    // A17 on P8 and P6, commodities and industries; A31 row 4.
    3: [/share exploration's months \(A23\)/, /P8 and P6 overlap/, /P2's explored Oil industry/, /Commodities Market column at every date/, /monthly averages/],
    5: [/before 1964-01/, /chosen and signed with hindsight \(A17\)/, /v3 must list that \(A33 \(k\)\)/],
  };
  assert.deepEqual(Object.keys(CAVEATS), Object.keys(want));
  for (const [e, res] of Object.entries(want)) for (const re of res) assert.match(CAVEATS[Number(e)].join("\n"), re, `entry ${e}`);
});
