import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Member, Panel, PanelId } from "../types.ts";
import {
  COMBO_COMPONENTS,
  comboComponentsFromGrid,
  compounded,
  computeSignal,
  computeSignals,
  isCrossSectional,
  parseSignal,
  signalLookback,
  standardiseAcross,
} from "./signals.ts";

// Synthetic panels only: no real returns are read here.

const months = (n: number) => Array.from({ length: n }, (_, k) => `${1970 + Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`);

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function panel(id: PanelId, members: { id: string; excess: number[] | Float64Array; inputs?: Record<string, number[] | Float64Array> }[]): Panel {
  const T = members[0].excess.length;
  return {
    id,
    label: id,
    months: months(T),
    basis: "synthetic",
    sources: [],
    members: members.map(
      (m): Member => ({
        id: m.id,
        label: m.id,
        excess: Float64Array.from(m.excess),
        inputs: Object.fromEntries(Object.entries(m.inputs ?? {}).map(([k, v]) => [k, Float64Array.from(v)])),
      }),
    ),
  };
}

function randomPanel(id: PanelId, N: number, T: number, seed: number, withCarry = false): Panel {
  const r = mulberry32(seed);
  return panel(
    id,
    Array.from({ length: N }, (_, i) => ({
      id: `m${i}`,
      excess: Array.from({ length: T }, () => 0.04 * (r() - 0.5)),
      inputs: withCarry ? { carry: Array.from({ length: T }, () => r() - 0.5) } : ({} as Record<string, number[]>),
    })),
  );
}

const close = (a: number, b: number, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test("parseSignal: the grid's ids and the grammar", () => {
  assert.deepEqual(parseSignal("mom_1_12"), { kind: "mom", skip: 1, months: 12 });
  assert.deepEqual(parseSignal("mom_0_3"), { kind: "mom", skip: 0, months: 3 });
  assert.deepEqual(parseSignal("rev_12_60"), { kind: "rev", near: 12, far: 60 });
  assert.deepEqual(parseSignal("trend_12"), { kind: "trend", months: 12 });
  assert.deepEqual(parseSignal("carry"), { kind: "input", key: "carry" });
  assert.deepEqual(parseSignal("combo"), { kind: "combo" });
  assert.deepEqual(parseSignal("slope_10y_2y"), { kind: "slope", long: "10y", short: "2y" });
  assert.deepEqual(parseSignal("value"), { kind: "input", key: "value" });
  for (const bad of ["mom_1", "mom_-1_12", "mom_1_0", "rev_60_12", "rev_12_12", "trend_0", "slope_10y_10y", "eligible", "mom_01_12"]) {
    assert.throws(() => parseSignal(bad), /unknown signal/, bad);
  }
  assert.equal(isCrossSectional("mom_1_12"), true);
  assert.equal(isCrossSectional("combo"), true);
  assert.equal(isCrossSectional("trend_12"), false);
  assert.equal(isCrossSectional("slope_10y_2y"), false);
  assert.equal(signalLookback("mom_1_12"), 12);
  assert.equal(signalLookback("mom_0_3"), 2);
  assert.equal(signalLookback("rev_12_60"), 59);
  assert.equal(signalLookback("trend_12"), 11);
  assert.equal(signalLookback("carry"), 0);
  assert.equal(signalLookback("value"), 67, "amendment A18: the real exchange rate back to t − 67");
  assert.equal(signalLookback("combo", "P10"), 67);
  assert.equal(signalLookback("mom_0_3", "P10"), 35, "A19 (b): a P10 score passes the gate, which reads spot changes back to t − 35");
  assert.equal(signalLookback("carry", "P10"), 35);
  assert.equal(signalLookback("value", "P10"), 67);
  assert.equal(signalLookback("mom_0_3", "P8"), 2, "other panels have no gate");
  assert.equal(signalLookback("combo", "P1"), 59);
});

test("every grid signal parses, and COMBO_COMPONENTS are the panel's other family-A signals in the grid that declares its combo", () => {
  const all: PanelId[] = [];
  for (const file of ["grid-1.json", "grid-2.json"]) {
    const grid = JSON.parse(readFileSync(path.join(process.cwd(), "research", "v2", file), "utf8")) as { trials: { family: string; panel: PanelId; signal: string }[] };
    for (const t of grid.trials) parseSignal(t.signal);
    const withCombo = [...new Set(grid.trials.filter((t) => t.signal === "combo").map((t) => t.panel))];
    for (const p of withCombo) assert.deepEqual(comboComponentsFromGrid(grid.trials, p), [...(COMBO_COMPONENTS[p] ?? [])], `${file} ${p}`);
    for (const p of withCombo) assert.ok(!all.includes(p), `${p}'s combo is declared by one grid only`);
    all.push(...withCombo);
  }
  assert.deepEqual(all.sort(), (Object.keys(COMBO_COMPONENTS) as PanelId[]).sort());
  assert.ok(!COMBO_COMPONENTS.P3?.includes("value"), "P3's combo stays grid-1's (amendment A18)");
});

test("value reads the member's value input; an eligible input gates every signal (amendments A18, A19)", () => {
  const T = 80;
  const r = mulberry32(7);
  const ex = () => Array.from({ length: T }, () => 0.04 * (r() - 0.5));
  const value = (k: number) => Array.from({ length: T }, (_, t) => k + 0.01 * t);
  const eligible = Array.from({ length: T }, (_, t) => (t >= 10 && t < 20 ? 0 : 1));
  const p = panel("P10", [
    { id: "a", excess: ex(), inputs: { value: value(1), carry: value(2), eligible } },
    { id: "b", excess: ex(), inputs: { value: value(3), carry: value(4) } },
  ]);
  assert.deepEqual(parseSignal("value"), { kind: "input", key: "value" });
  const v = computeSignal(p, "value");
  close(v[0][5], 1.05);
  close(v[1][15], 3.15);
  for (let t = 10; t < 20; t++) {
    assert.ok(Number.isNaN(v[0][t]), "no score in an ineligible month");
    assert.ok(Number.isFinite(v[1][t]), "a member without the input is not gated");
  }
  const mom = computeSignal(p, "mom_0_3");
  assert.ok(Number.isNaN(mom[0][12]) && Number.isFinite(mom[0][25]) && Number.isFinite(mom[1][12]));
  const combo = computeSignal(p, "combo", { components: ["mom_0_3", "carry", "value"] });
  assert.ok(Number.isNaN(combo[0][15]) && Number.isFinite(combo[0][30]));
});

test("compounded: prod(1 + x) − 1 over a window; NaN for a gap or a window outside the series", () => {
  const x = [0.1, -0.05, 0.02, NaN, 0.01];
  close(compounded(x, 0, 2), 1.1 * 0.95 * 1.02 - 1);
  close(compounded(x, 1, 1), -0.05);
  assert.ok(Number.isNaN(compounded(x, 2, 4)));
  assert.ok(Number.isNaN(compounded(x, -1, 1)));
  assert.ok(Number.isNaN(compounded(x, 3, 5)));
});

test("mom_s_k covers months t−k+1−s .. t−s; rev_a_b is minus t−b+1 .. t−a; trend_k equals mom_0_k", () => {
  const p = randomPanel("P2", 3, 150, 7);
  const x = p.members[1].excess;
  const m112 = computeSignal(p, "mom_1_12")[1];
  const m03 = computeSignal(p, "mom_0_3")[1];
  const rev = computeSignal(p, "rev_12_60")[1];
  const tr = computeSignal(p, "trend_12")[1];
  const m012 = computeSignal(p, "mom_0_12")[1];
  for (let t = 0; t < 150; t++) {
    if (t < 12) assert.ok(Number.isNaN(m112[t]), `mom_1_12 at ${t}`);
    else close(m112[t], compounded(x, t - 12, t - 1));
    if (t < 2) assert.ok(Number.isNaN(m03[t]));
    else close(m03[t], compounded(x, t - 2, t));
    if (t < 59) assert.ok(Number.isNaN(rev[t]));
    else close(rev[t], -compounded(x, t - 59, t - 12));
    assert.ok(Object.is(tr[t], m012[t]) || tr[t] === m012[t]);
  }
});

test("a missing month blanks exactly the windows that contain it", () => {
  const p = randomPanel("P6", 2, 40, 3);
  p.members[0].excess[20] = NaN;
  const s = computeSignal(p, "mom_1_3")[0]; // months t−3 .. t−1
  for (let t = 3; t < 40; t++) assert.equal(Number.isNaN(s[t]), t >= 21 && t <= 23, `t = ${t}`);
});

test("signals use data through month t only: changing month t + 1 onwards leaves every score at t unchanged", () => {
  const base = randomPanel("P3", 5, 140, 11, true);
  const ids = ["mom_0_12", "mom_0_6", "mom_0_3", "rev_12_60", "carry", "combo"];
  const before = computeSignals(base, ids);
  for (const cut of [70, 100, 139]) {
    const changed = structuredClone(base);
    const r = mulberry32(cut);
    for (const m of changed.members) {
      for (let t = cut + 1; t < 140; t++) {
        m.excess[t] = r() - 0.5;
        m.inputs.carry[t] = r() * 10;
      }
    }
    const after = computeSignals(changed, ids);
    for (const id of ids) {
      for (let i = 0; i < 5; i++) {
        for (let t = 0; t <= cut; t++) {
          const a = before.get(id)![i][t];
          const b = after.get(id)![i][t];
          assert.ok((Number.isNaN(a) && Number.isNaN(b)) || a === b, `${id} member ${i} t ${t} cut ${cut}`);
        }
      }
    }
  }
});

test("carry reads the carry input; a panel without one is refused", () => {
  const p = randomPanel("P3", 3, 30, 5, true);
  assert.deepEqual(computeSignal(p, "carry")[2], p.members[2].inputs.carry);
  assert.notEqual(computeSignal(p, "carry")[2], p.members[2].inputs.carry, "a copy, not the input itself");
  assert.throws(() => computeSignal(randomPanel("P6", 3, 30, 5), "carry"), /no "carry" input/);
});

test("standardiseAcross: mean 0 and sd 1 across the members present; too few or no spread gives NaN", () => {
  const s = [Float64Array.from([1, 5, NaN, 2]), Float64Array.from([2, 5, 1, 2]), Float64Array.from([4, 5, NaN, 2]), Float64Array.from([NaN, 5, NaN, 2])];
  const z = standardiseAcross(s);
  const col = (t: number) => z.map((v) => v[t]);
  const fin = col(0).filter(Number.isFinite);
  assert.equal(fin.length, 3);
  close(
    fin.reduce((a, b) => a + b, 0),
    0,
  );
  close(fin.reduce((a, b) => a + b * b, 0) / 2, 1);
  assert.ok(Number.isNaN(col(0)[3]));
  for (const t of [1, 2, 3]) assert.ok(col(t).every(Number.isNaN), `t = ${t}`);
});

test("combo: equal-weight mean of the standardised components; a missing component is skipped", () => {
  // Hand-built: components carry, and two momentum signals of a 3-month panel.
  const p = panel("P3", [
    { id: "a", excess: [0.01, 0.02, 0.03, -0.01], inputs: { carry: [1, 1, 3, NaN] } },
    { id: "b", excess: [0.02, -0.01, 0.0, 0.02], inputs: { carry: [2, 3, 1, 2] } },
    { id: "c", excess: [-0.03, 0.01, 0.01, 0.0], inputs: { carry: [3, 2, 2, 4] } },
  ]);
  const comps = ["mom_0_1", "mom_0_2", "carry"];
  const combo = computeSignal(p, "combo", { components: comps });
  const zs = comps.map((c) => standardiseAcross(computeSignal(p, c)));
  for (let i = 0; i < 3; i++) {
    for (let t = 0; t < 4; t++) {
      const parts = zs.map((z) => z[i][t]).filter(Number.isFinite);
      if (!parts.length) assert.ok(Number.isNaN(combo[i][t]));
      else close(combo[i][t], parts.reduce((a, b) => a + b, 0) / parts.length);
    }
  }
  // t = 0: mom_0_2 is unknown, so the combo averages two components; t = 3: carry has two members only, member a uses the momentum parts alone.
  assert.ok(Number.isFinite(combo[0][0]));
  assert.ok(Number.isNaN(zs[2][0][3]) && Number.isFinite(combo[0][3]));
  // The default components follow the panel id; P5 has no combo.
  const q = randomPanel("P1", 4, 80, 9);
  const viaDefault = computeSignal(q, "combo");
  const viaExplicit = computeSignal(q, "combo", { components: COMBO_COMPONENTS.P1 });
  assert.deepEqual(viaDefault, viaExplicit);
  assert.throws(() => computeSignal(randomPanel("P5", 4, 80, 9), "combo"), /no combo components/);
  assert.throws(() => computeSignal(q, "combo", { components: ["mom_1_3", "combo"] }), /cannot contain itself/);
});

test("slope_10y_2y: from a slope input when every member has one, else 10y minus 2y yield, the same for every member", () => {
  const T = 6;
  const yields = { "2y": [1, 2, 3, 4, NaN, 5], "5y": [2, 2, 2, 2, 2, 2], "10y": [3, 3, 2, 5, 6, NaN], "30y": [4, 4, 4, 4, 4, 4] };
  const p = panel(
    "P5",
    Object.entries(yields).map(([id, y]) => ({ id, excess: new Float64Array(T), inputs: { yield: y } })),
  );
  const s = computeSignal(p, "slope_10y_2y");
  for (const v of s) {
    assert.deepEqual([...v.slice(0, 4)], [2, 1, -1, 1]);
    assert.ok(Number.isNaN(v[4]) && Number.isNaN(v[5]));
  }
  const q = panel(
    "P5",
    Object.keys(yields).map((id) => ({ id, excess: new Float64Array(T), inputs: { slope_10y_2y: [9, 8, 7, 6, 5, 4] } })),
  );
  assert.deepEqual([...computeSignal(q, "slope_10y_2y")[3]], [9, 8, 7, 6, 5, 4]);
  const r = panel("P5", [{ id: "2y", excess: new Float64Array(T), inputs: {} }]);
  assert.throws(() => computeSignal(r, "slope_10y_2y"), /neither/);
});

test("a member array off the calendar is refused", () => {
  const p = randomPanel("P7", 3, 30, 1);
  p.members[1].excess = new Float64Array(29);
  assert.throws(() => computeSignal(p, "mom_1_3"), /calendar/);
});
