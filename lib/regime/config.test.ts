import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CONFIG,
  CONFIG_SHA256,
  block,
  blockOf,
  configHashMatches,
  configPath,
  coordForType,
  coordObsLags,
  coordinate,
  family,
  familyDirections,
  groupLag,
  macroOutcome,
  penalise,
  placeboDrawCount,
  pricingRow,
  primitiveTargets,
  regimeName,
  seriesDef,
  seriesIds,
  seriesLag,
  target,
} from "./config.ts";
import { sha256 } from "./hash.ts";
import { BLOCK_IDS, COORD_BLOCK, COORD_IDS, COORD_TYPES, MACRO_OUTCOME_IDS, NAME_IDS, PRICING_IDS, PRIMITIVE_TARGET_IDS, REGIME_AXES, TARGET_IDS } from "./ids.ts";
import { monthDiff } from "./months.ts";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const isMonth = (x: unknown): boolean => typeof x === "string" && MONTH.test(x);

test("config file bytes hash to CONFIG_SHA256", () => {
  const bytes = readFileSync(configPath());
  assert.match(CONFIG_SHA256, /^[0-9a-f]{64}$/);
  assert.equal(sha256(bytes), CONFIG_SHA256, "config-v1.json changed: bump the version, log the variant, update CONFIG_SHA256");
  assert.ok(configHashMatches());
});

test("config is v1.2.0 (amendment A9), frozen, with the expected sections", () => {
  assert.equal(CONFIG.version, "1.2.0");
  assert.ok(isMonth(CONFIG.liveLogStart));
  assert.ok(Object.isFrozen(CONFIG));
  assert.ok(Object.isFrozen(CONFIG.coordinates.list[0].members[0].inputs));
  assert.deepEqual(Object.keys(CONFIG), [
    "_doc",
    "version",
    "name",
    "liveLogStart",
    "sources",
    "series",
    "timing",
    "robustZ",
    "blocks",
    "transformKinds",
    "combineKinds",
    "coordinates",
    "analog",
    "regimes",
    "chips",
    "cash",
    "parBond",
    "targets",
    "stateSplices",
    "ungraded",
    "forecast",
    "calls",
    "pricing",
    "macroOutcomes",
    "evaluation",
    "live",
    "specSearch",
    "statisticsExamined",
    "releaseCalendar",
    "output",
  ]);
  // Amendments: FRED/ALFRED only, no fallbacks, no provisional figures.
  assert.equal(CONFIG.sources.blsFallback, false);
  assert.equal(CONFIG.sources.h15Fallback, false);
  assert.equal(CONFIG.sources.provisional, false);
});

test("14 coordinates in 6 blocks with analog weights summing to 1", () => {
  assert.deepEqual(
    CONFIG.coordinates.list.map((c) => c.id),
    [...COORD_IDS],
  );
  assert.deepEqual(
    CONFIG.blocks.list.map((b) => b.id),
    [...BLOCK_IDS],
  );
  const inBlocks = CONFIG.blocks.list.flatMap((b) => b.coords);
  assert.deepEqual([...inBlocks].sort(), [...COORD_IDS].sort(), "blocks partition the coordinates");
  let total = 0;
  for (const c of CONFIG.coordinates.list) {
    const b = block(c.block);
    assert.ok(b.coords.includes(c.id), `${c.id} listed in block ${c.block}`);
    assert.equal(blockOf(c.id), c.block);
    assert.equal(COORD_BLOCK[c.id], c.block, `ids.ts COORD_BLOCK for ${c.id}`);
    assert.ok(Math.abs(c.analogWeight - 1 / CONFIG.blocks.list.length / b.coords.length) < 1e-15, `${c.id} weight`);
    total += c.analogWeight;
    assert.ok(isMonth(c.firstStateMonth));
    assert.ok(c.members.length >= 1);
  }
  assert.ok(Math.abs(total - 1) < 1e-12, `weights sum to ${total}`);
  for (const b of CONFIG.blocks.list) {
    const w = b.coords.reduce((s, id) => s + coordinate(id).analogWeight, 0);
    assert.ok(Math.abs(w - 1 / 6) < 1e-15, `${b.id} block weight`);
  }
});

test("coordinate frames, minimum counts and the full-state month", () => {
  for (const c of CONFIG.coordinates.list) {
    assert.equal(c.frame, c.id === "g_lvl" || c.id === "i_lvl" ? "trailing120" : "expanding", c.id);
    assert.equal(c.minCount, c.block === "valuation" ? CONFIG.robustZ.expanding.minCountValuation : CONFIG.robustZ.expanding.minCount, c.id);
  }
  const latest = CONFIG.coordinates.list.map((c) => c.firstStateMonth).sort().at(-1);
  assert.equal(CONFIG.coordinates.fullStateFrom, latest);
  assert.equal(CONFIG.robustZ.madScale, 1.4826);
  assert.equal(CONFIG.robustZ.clip, 3);
  assert.equal(CONFIG.robustZ.trailing.window, 120);
});

test("every member input names a known series, transform and combine, at its timing-group lag", () => {
  const transforms = new Set(Object.keys(CONFIG.transformKinds).filter((k) => !k.startsWith("_")));
  const combines = new Set(Object.keys(CONFIG.combineKinds).filter((k) => !k.startsWith("_")));
  const memberIds = new Set<string>();
  for (const c of CONFIG.coordinates.list) {
    for (const m of c.members) {
      assert.ok(!memberIds.has(m.id), `duplicate member id ${m.id}`);
      memberIds.add(m.id);
      assert.ok(m.sign === 1 || m.sign === -1);
      assert.ok(combines.has(m.combine.kind), `${m.id} combine ${m.combine.kind}`);
      for (const inp of m.inputs) {
        assert.ok(transforms.has(inp.transform.kind), `${m.id} transform ${inp.transform.kind}`);
        const def = seriesDef(inp.series);
        assert.ok(def.group !== "reference", `${m.id} uses reference series ${inp.series}`);
        assert.equal(inp.obsLag, seriesLag(inp.series), `${m.id} ${inp.series} lag`);
      }
    }
  }
  assert.equal(groupLag("macro"), 1);
  assert.equal(groupLag("market"), 0);
  assert.equal(groupLag("shillerEarnings"), 6);
  assert.equal(groupLag("reference"), null);
  assert.deepEqual(coordObsLags("v_eq"), [0, 1, 6]);
  assert.deepEqual(coordObsLags("g_lvl"), [1]);
  for (const id of seriesIds()) assert.ok(seriesDef(id).label.length > 0, id);
  for (const s of CONFIG.stateSplices.list) assert.equal(seriesDef(s.series).splice, s.id);
});

test("11 targets: 10 primitive plus the derived EQ_DUR, with consistent signs", () => {
  assert.deepEqual(
    CONFIG.targets.list.map((t) => t.id),
    [...TARGET_IDS],
  );
  assert.deepEqual(
    primitiveTargets().map((t) => t.id),
    [...PRIMITIVE_TARGET_IDS],
  );
  assert.equal(primitiveTargets().length, 10);
  assert.deepEqual(CONFIG.targets.signOrder, [...COORD_TYPES]);
  for (const t of primitiveTargets()) {
    assert.ok(t.signs && t.signs.length === 5, t.id);
    for (const s of t.signs) assert.ok(s === -1 || s === 0 || s === 1, t.id);
    assert.equal(t.signs[3], 1, `${t.id} own trend enters positively`);
    assert.equal(t.vCoord !== null, t.signs[4] !== 0, `${t.id} V entry needs a valuation coordinate`);
    assert.equal(t.vCoord !== null, t.vSign !== 0, `${t.id} vSign`);
    if (t.vCoord) assert.equal(coordinate(t.vCoord).block, "valuation");
    assert.ok(isMonth(t.firstReturnMonth) && isMonth(t.inferenceStart));
    assert.ok(monthDiff(t.firstReturnMonth, t.inferenceStart) >= 0, `${t.id} inference after first return`);
    assert.ok(t.segments.length >= 1);
    for (const sp of t.splices) assert.ok(sp.between[1] === sp.between[0] + 1 && sp.between[1] < t.segments.length, `${t.id} ${sp.id}`);
    assert.equal(coordForType(t, "G"), "g_mom");
    assert.equal(coordForType(t, "TR"), null);
    assert.equal(coordForType(t, "V"), t.vCoord);
  }
  const eqDur = target("EQ_DUR");
  assert.equal(eqDur.primitive, false);
  assert.equal(eqDur.signs, null);
  assert.deepEqual(eqDur.derived && [eqDur.derived.long, eqDur.derived.short], ["EQ", "DUR"]);
  assert.equal(target("AU").vCoord, "v_bond");
  assert.equal(target("AU").vSign, -1);
  assert.equal(CONFIG.targets.spliceShiftMonths, 24);
});

test("forecast, calls and spec-search constants", () => {
  assert.deepEqual(CONFIG.forecast.horizons, [1, 12]);
  assert.equal(CONFIG.forecast.displayHorizon, 12);
  assert.deepEqual(
    CONFIG.forecast.rungs.map((r) => r.rung),
    [1, 2, 3, 4],
  );
  assert.equal(CONFIG.specSearch.kSpec, 5);
  assert.equal(
    CONFIG.specSearch.itemisation.reduce((s, x) => s + x.count, 0),
    CONFIG.specSearch.kSpec,
  );
  assert.equal(penalise(0.01), 0.05);
  assert.equal(penalise(0.3), 1);
  assert.equal(CONFIG.calls.enter, 0.75);
  assert.equal(CONFIG.calls.maxCards, 5);
  assert.ok(CONFIG.calls.hysteresis < CONFIG.calls.enter);
});

test("test families total 31; placebo draw counts: main L - 119 forward only, macro and pricing 2 (L - 119) (A8)", () => {
  const ev = CONFIG.evaluation;
  assert.deepEqual(
    ev.families.map((f) => [f.id, f.tests]),
    [
      ["ladder", 4],
      ["targetH1", 11],
      ["targetH12", 11],
      ["macro", 2],
      ["pricing", 3],
    ],
  );
  const total = ev.families.reduce((s, f) => s + f.tests, 0);
  assert.equal(total, 31);
  assert.equal(ev.totalTests, total);
  assert.equal(CONFIG.statisticsExamined.v1, total);
  assert.equal(family("ladder").tests, 4);
  assert.equal(ev.placebo.minOffset, 60);
  assert.equal(2 * ev.placebo.minOffset - 1, ev.placebo.drawsOffset);
  assert.equal(ev.placebo.drawsPerUnitLength, ev.placebo.directions.length);
  assert.deepEqual([...ev.placebo.directions], ["forward", "reversed"]);
  // amendment A8: the main family is forward only; macro and pricing (and every pricing row) keep both directions
  assert.deepEqual([...familyDirections("main")], ["forward"]);
  assert.deepEqual([...familyDirections("macro")], ["forward", "reversed"]);
  for (const id of PRICING_IDS) assert.deepEqual([...familyDirections(`pricing:${id}`)], ["forward", "reversed"]);
  assert.equal(placeboDrawCount(658, "main"), 658 - 119);
  assert.equal(placeboDrawCount(658, "main"), 539);
  assert.equal(placeboDrawCount(658, "macro"), 2 * (658 - 119));
  assert.equal(placeboDrawCount(658, "pricing:policy"), 1078);
  assert.equal(placeboDrawCount(100, "main"), 0);
  assert.equal(placeboDrawCount(100, "macro"), 0);
  // power and calibration follow the main family's forward-only null (A8)
  assert.deepEqual([...ev.power.directions], ["forward"]);
  assert.equal(ev.power.offsetStride, 2);
  assert.equal(ev.power.maxDraws, 200);
  assert.deepEqual([...ev.calibration.directions], [...familyDirections("main")]);
  assert.equal(ev.calibration.drawStride, 1);
  assert.ok(ev.calibration.minDatasets >= 500);
  assert.equal(ev.calibration.file, "data/regime-calibration.json");
  assert.equal(CONFIG.output.placeboHistBins, 20);
});

test("calibration consequences are scoped to the failing test (amendment A9)", () => {
  const C = CONFIG.evaluation.calibration;
  assert.deepEqual(Object.keys(C).filter((k) => !k.startsWith("_")), [
    "minDatasets",
    "targetMinutes",
    "ar1Phi",
    "drawStride",
    "directions",
    "nominal",
    "maxRejection",
    "reportUndersize",
    "file",
    "onMissingOrFailed",
    "onOversize",
    "runRule",
    "smokeTest",
  ]);
  assert.deepEqual({ ...C.onOversize }, { ladderRung: "cannot pass", target: "watch", flag: "calibration oversize" });
  assert.equal(C.runRule, "one full run at the configured sizing; its result stands for this version");
  assert.deepEqual({ ...C.onMissingOrFailed }, { verdict: "no-edge", reason: "calibration failed or missing" });
  assert.equal(C.maxRejection, 0.075);
  assert.equal(C.nominal, 0.05);
  assert.match((C as unknown as { _doc: string })._doc, /Amendment A9/);
  assert.match((CONFIG.evaluation.chance as unknown as { _doc: string })._doc, /Amendment A9/);
  // K_spec stays 5: A9 rests on synthetic evidence only
  assert.equal(CONFIG.specSearch.kSpec, 5);
});

test("regime names, pricing rows and macro outcomes follow the id lists", () => {
  assert.deepEqual(
    CONFIG.regimes.names.map((n) => n.id),
    [...NAME_IDS],
  );
  const cells = new Set(CONFIG.regimes.names.map((n) => `${n.phase}/${n.inflation}`));
  assert.equal(cells.size, 8, "each phase x inflation cell named once");
  assert.equal(regimeName("stagflation").phase, "contraction");
  assert.deepEqual(
    CONFIG.pricing.rows.map((r) => r.id),
    [...PRICING_IDS],
  );
  assert.ok(pricingRow("policy").marketImplied);
  assert.deepEqual(
    CONFIG.macroOutcomes.outcomes.map((o) => o.id),
    [...MACRO_OUTCOME_IDS],
  );
  assert.equal(macroOutcome("rec").horizon, 12);
  const h = CONFIG.regimes.measurement.halton;
  assert.equal(h.points, 4096);
  assert.deepEqual(h.bases, [2, 3, 5, 7]);
  assert.equal(CONFIG.regimes.measurement.axes.length, h.bases.length);
  assert.deepEqual([...CONFIG.regimes.measurement.axes], [...REGIME_AXES], "ids.ts REGIME_AXES match the measured axes");
});

test("statistics-examined counter adds up", () => {
  const s = CONFIG.statisticsExamined;
  assert.equal(s.oldPage.total, 1118);
  assert.equal(s.oldPage.regime + s.oldPage.singleReading, s.oldPage.total);
  assert.equal(s.pilots.similarity + s.pilots.clock + s.pilots.latent + s.pilots.skeptic, s.pilots.total);
  assert.ok(s.pilots.total >= s.pilots.specFigure, "the counter only grows");
  assert.equal(s.total, s.oldPage.total + s.pilots.total + s.v1);
});
