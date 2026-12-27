// Regression test of protocol amendment A1 (research/v2/PROTOCOL.md section 8):
// P6 is built from period-average prices (World Bank Pink Sheet monthly
// averages), so month t + 1's average change is partly known at the end of t
// (Working 1960). On pure random walks, P6 momentum that includes month t
// showed Brier skill and a small family reality-check p when its event started
// at t + 1. With the one-month gap (events and book returns over t + 2 ..
// t + h + 1) it must show none. SYNTHETIC data only: daily Gaussian random
// walks, averaged within each month exactly as the Pink Sheet averages quotes.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { monthRange } from "../../lib/regime/months.ts";
import { realityCheck } from "../../lib/v2/lab/reality-check.ts";
import { commodityPanelFrom, P6_MEMBERS } from "../../lib/v2/panels/commodities.ts";
import { explorePanel, type ExplorePanel } from "../../lib/v2/panels/index.ts";
import { evaluateTrial, panelState, parseGrid, realityTrial, rng, trialSpec } from "./explore.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** grid-1.json's P6 trials: momentum over 3, 6 and 12 months, rev_12_60 and the combo, at h = 1 and 3. */
const P6_GRID = parseGrid(JSON.parse(readFileSync(path.join(HERE, "..", "..", "research", "v2", "grid-1.json"), "utf8"))).filter((g) => g.panel === "P6");
const MOMENTUM = new Set(["mom_0_3", "mom_0_6", "mom_0_12", "combo"]);
const SEEDS = [1, 2, 3, 4, 5, 6];
const DAYS = 21;

/** P6 from daily random walks (no predictability at all), each month's level the average of its daily levels. */
function averagedWalks(seed: number): ExplorePanel {
  const u = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  const months = monthRange("1960-01", "2009-12");
  const index: Record<string, Float64Array> = {};
  for (const { id } of P6_MEMBERS) {
    let lp = Math.log(100);
    index[id] = Float64Array.from(months, () => {
      let s = 0;
      for (let d = 0; d < DAYS; d++) {
        lp += 0.015 * normal();
        s += Math.exp(lp);
      }
      return s / DAYS;
    });
  }
  const rf = new Map(months.map((m) => [m, 0] as [string, number]));
  return explorePanel(commodityPanelFrom({ months, index: index as never }, rf, []));
}

type Run = { momentumBss: number[]; mom3h1: number[]; p: number[] };

function run(averaged: boolean): Run {
  const out: Run = { momentumBss: [], mom3h1: [], p: [] };
  for (const seed of SEEDS) {
    const built = averagedWalks(seed);
    assert.equal(built.averaged, true, "commodityPanelFrom marks P6 as period averages and explorePanel keeps the flag");
    // The contrast drops the flag: the same series scored from t + 1, as before amendment A1.
    const st = panelState(averaged ? built : { ...built, averaged: false });
    const evs = P6_GRID.map((g) => evaluateTrial(st, trialSpec(g, st.panel)));
    for (const ev of evs) {
      assert.equal(ev.fspec.gap, averaged ? 1 : 0);
      if (MOMENTUM.has(ev.spec.signal)) out.momentumBss.push(ev.forecast.bss);
      if (ev.spec.signal === "mom_0_3" && ev.spec.h === 1) out.mom3h1.push(ev.forecast.bss);
    }
    out.p.push(realityCheck(evs.map((ev) => realityTrial(st, ev)), { stride: 8 }).p);
  }
  return out;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

test("A1: P6 momentum on averaged random walks shows no Brier skill with the one-month gap (and does without it)", () => {
  assert.deepEqual(
    P6_GRID.map((g) => `${g.signal}/h${g.h}`),
    ["mom_0_12/h1", "mom_0_12/h3", "mom_0_6/h1", "mom_0_6/h3", "mom_0_3/h1", "mom_0_3/h3", "rev_12_60/h1", "rev_12_60/h3", "combo/h1", "combo/h3"],
  );
  const gap = run(true);
  const noGap = run(false);
  const show = (r: Run) => `momentum BSS mean ${mean(r.momentumBss).toFixed(5)}, mom_0_3 h1 ${r.mom3h1.map((b) => b.toFixed(4)).join(" ")}, family p ${r.p.map((p) => p.toFixed(3)).join(" ")}`;
  // Without the gap the averaging artefact shows: every seed's mom_0_3 h1 has skill and the family p is often small.
  assert.ok(noGap.mom3h1.every((b) => b > 0), `no gap: ${show(noGap)}`);
  assert.ok(mean(noGap.momentumBss) > 0, `no gap: ${show(noGap)}`);
  assert.ok(noGap.p.filter((p) => p <= 0.1).length >= SEEDS.length / 2, `no gap: ${show(noGap)}`);
  // With it: no skill on average, mom_0_3 h1 included, and the family p is not systematically small
  // (under the null about one seed in ten has p ≤ 0.1, and the mean p is about 0.5).
  assert.ok(mean(gap.momentumBss) <= 0, `gap: ${show(gap)}`);
  assert.ok(mean(gap.mom3h1) <= 0, `gap: ${show(gap)}`);
  assert.ok(gap.p.filter((p) => p <= 0.1).length <= 1 && mean(gap.p) >= 0.25, `gap: ${show(gap)}`);
});
