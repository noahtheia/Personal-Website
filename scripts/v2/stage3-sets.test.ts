// Stage 3's sets and scorer (scripts/v2/stage3-sets.ts; amendments A33 (a), (b)
// and (g), A34 (b), A36 (b) and (c)). Every return is random; the member ids are
// holdout.json's, so the holdout rule sorts them as in the real run.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { addMonths, monthRange } from "../../lib/regime/months.ts";
import { realityCheck } from "../../lib/v2/lab/reality-check.ts";
import { parseLedger, type TrialSpec } from "../../lib/v2/lab/ledger.ts";
import { explorePanel } from "../../lib/v2/panels/index.ts";
import { isHeldOut } from "../../lib/v2/quarantine.ts";
import type { Month, Panel, PanelId, QuarantinedPanel } from "../../lib/v2/types.ts";
import { ROOT } from "../macro-common.ts";
import { A33_ENTRIES } from "./a33-diagnostics.ts";
import { evaluateTrial, panelState, publicationYearState, publicationYearVariant, realityTrial, rng } from "./explore.ts";
import { buildSet, explorationSet, placebo, scoreSet, type SetKind, type Stage3Set } from "./stage3-sets.ts";

const HOLDOUT = (JSON.parse(readFileSync(path.join(ROOT, "research/v2/holdout.json"), "utf8")) as { panels: Record<string, { heldOut: string[]; explore: string[] }> }).panels;

function raw(id: PanelId, n: number, from: Month, to: Month, seed: number, extra: Partial<Panel> = {}, carry = false): Panel {
  const months = monthRange(from, to);
  const u = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  const ids = [...HOLDOUT[id].explore.slice(0, n), ...HOLDOUT[id].heldOut.slice(0, n)].sort();
  return {
    id,
    label: `synthetic ${id}`,
    months,
    basis: "synthetic",
    sources: [],
    members: ids.map((m, k) => ({
      id: m,
      label: m,
      ...(id === "P9" ? { publicationYear: 1950 + (k % 40) } : {}),
      excess: Float64Array.from(months, (_, t) => (t < 3 * k || u() < 0.01 ? NaN : 0.002 * ((k % 5) - 2) + 0.04 * normal())),
      inputs: (carry ? { carry: Float64Array.from(months, () => 0.02 + 0.01 * normal()), eligible: Float64Array.from(months, () => 1) } : {}) as Record<string, Float64Array>,
    })),
    ...extra,
  };
}

/** As lib/v2/quarantine.ts returns in confirm mode, which needs the frozen file. */
const confirm = (p: Panel): QuarantinedPanel => ({ ...p, mode: "confirm", quarantineDigest: "synthetic", heldOut: [], readableFrom: p.months[0] });
const P9 = raw("P9", 7, "1938-01", "1990-12", 91);
const P8 = raw("P8", 7, "1960-02", "1999-12", 81, { averaged: true });
const P13 = raw("P13", 7, "1960-01", "1999-12", 131, { averaged: true, publicationGap: 2 }, true);

// The short list's own specs, from the ledger.
const LEDGER_TRIALS = parseLedger(readFileSync(path.join(ROOT, "research/v2/trials.jsonl"), "utf8"));
const [ENTRY1, ENTRY2, ENTRY3, ENTRY5] = [1, 2, 3, 5].map((n) => LEDGER_TRIALS.find((t) => t.specHash === A33_ENTRIES.find((e) => e.entry === n)!.specHash)!.spec);

function setOf(p: Panel, kind: SetKind, variant = false): Stage3Set {
  const r = buildSet(confirm(p), kind, { variant });
  assert.ok(r.set, r.notScored ?? "");
  return r.set;
}

/** A copy of the panel with every return and input that `hit` picks replaced by a large number. */
function poison(p: Panel, hit: (id: string, m: Month) => boolean): Panel {
  const f = (id: string, v: Float64Array) => Float64Array.from(v, (x, t) => (hit(id, p.months[t]) ? 7 + t : x));
  return { ...p, members: p.members.map((m) => ({ ...m, excess: f(m.id, m.excess), inputs: Object.fromEntries(Object.entries(m.inputs).map(([k, v]) => [k, f(m.id, v)])) })) };
}

const summary = (set: Stage3Set, spec: TrialSpec) => {
  const s = scoreSet(set, spec);
  return JSON.stringify({ forecast: s.forecast, book: s.book.stats, bh: s.buyAndHold, gross: [...s.book.gross], b: s.fc.b[s.fc.b.length - 1], from: set.from, placebo: placebo(s) });
};

test("on an explore-mode panel the scorer is the lab's: every metric, the book and the placebo p equal evaluateTrial's and realityTrial's, variants included", () => {
  for (const [p, spec, variant] of [
    [P9, ENTRY1, false],
    [P13, ENTRY2, false],
    [P8, ENTRY3, false],
    [P9, ENTRY5, false],
    [P9, publicationYearVariant(ENTRY1), true],
    [P9, publicationYearVariant(ENTRY5), true],
  ] as const) {
    const explore = explorePanel(p);
    const st = variant ? publicationYearState(explore, 2026) : panelState(explore);
    const ev = evaluateTrial(st, spec);
    const s = scoreSet(explorationSet(explore, { variant }), spec);
    assert.equal(s.specHash, ev.specHash);
    assert.deepEqual(s.forecast, ev.forecast, spec.signal);
    assert.deepEqual(s.book.stats, ev.book, spec.signal);
    assert.deepEqual(s.buyAndHold, ev.buyAndHold, spec.signal);
    const rc = realityCheck([realityTrial(st, ev)]);
    const own = placebo(s);
    assert.ok(own.n! > 50);
    assert.deepEqual([own.p, own.pNetSharpe, own.n, own.draws], [rc.p, rc.pNetSharpe, rc.finiteDraws.bss, rc.draws], spec.signal);
    assert.equal(own.p, (1 + own.e!) / (1 + own.n!));
  }
});

test("held-out sets (entries 1 to 3): exactly the held-out members, blank before W, the first month with 3 returns; nothing of an explored member can change the score", () => {
  for (const [p, spec] of [[P9, ENTRY1], [P13, ENTRY2], [P8, ENTRY3]] as const) {
    const set = setOf(p, "held-out");
    const want = p.members.filter((m) => isHeldOut(p.id, m.id));
    assert.deepEqual(set.panel.members.map((m) => m.id), want.map((m) => m.id));
    assert.ok(want.length === 7 && set.explored.every((x) => !x));
    const count = (t: number) => want.filter((m) => Number.isFinite(m.excess[t])).length;
    assert.ok(count(set.from) >= 3);
    for (let t = 0; t < set.from; t++) assert.ok(count(t) < 3);
    for (const m of set.panel.members) for (const v of [m.excess, ...Object.values(m.inputs)]) assert.ok(v.slice(0, set.from).every(Number.isNaN));
    assert.equal(summary(setOf(poison(p, (id) => !isHeldOut(p.id, id)), "held-out"), spec), summary(set, spec));
    assert.notEqual(summary(setOf(poison(p, (id, m) => isHeldOut(p.id, id) && m === "1985-06"), "held-out"), spec), summary(set, spec));
  }
});

test("entry 5's deciding set: every member on a calendar that ends at 1963-12; no value from 1964-01 can change it; forecasts start W + 11 + 35 + 1 + 119 months", () => {
  const set = setOf(P9, "pre-1964");
  assert.equal(set.panel.months[set.panel.months.length - 1], "1963-12");
  assert.equal(set.panel.members.length, 14);
  assert.deepEqual(set.explored, set.panel.members.map((m) => !isHeldOut("P9", m.id)));
  for (const m of set.panel.members) assert.equal(m.excess.length, set.panel.months.length);
  assert.equal(summary(setOf(poison(P9, (_, m) => m >= "1964-01"), "pre-1964"), ENTRY5), summary(set, ENTRY5));
  const s = scoreSet(set, ENTRY5);
  assert.equal(s.forecast.lastMonth, "1963-11");
  assert.ok(s.forecast.firstMonth! >= addMonths(set.windowStart, 11 + 35 + 1 + 119));
  // With every member there from the start, exactly that month (A33 (a)).
  const full = { ...P9, members: P9.members.map((m, k) => ({ ...m, excess: Float64Array.from(m.excess, (v, t) => (Number.isFinite(v) ? v : 0.01 * Math.sin(t + k))) })) };
  const f = setOf(full, "pre-1964");
  assert.equal(f.windowStart, "1938-01");
  assert.equal(scoreSet(f, ENTRY5).forecast.firstMonth, addMonths("1938-01", 166));
});

test("entry 5's broad set: no explored value from 1964-01 can change it, and an explored member has no probability once t + h reaches 1964-01; held-out members keep every date", () => {
  const set = setOf(P9, "broad");
  assert.equal(set.panel.months.length, P9.months.length);
  assert.equal(set.panel.members.length, 14);
  assert.equal(summary(setOf(poison(P9, (id, m) => !isHeldOut("P9", id) && m >= "1964-01"), "broad"), ENTRY5), summary(set, ENTRY5));
  assert.notEqual(summary(setOf(poison(P9, (id, m) => !isHeldOut("P9", id) && m === "1955-05"), "broad"), ENTRY5), summary(set, ENTRY5));
  assert.notEqual(summary(setOf(poison(P9, (id, m) => isHeldOut("P9", id) && m === "1980-05"), "broad"), ENTRY5), summary(set, ENTRY5));
  for (const h of [1, 3]) {
    const s = scoreSet(set, { ...ENTRY5, h });
    const last = set.panel.months.indexOf(addMonths("1963-12", -h));
    // No explored member has a probability after `last`; every held-out one does.
    set.explored.forEach((x, i) => assert.equal(s.fc.p[i].slice(last + 1).some(Number.isFinite), !x, `${set.panel.members[i].id} h ${h}`));
    assert.ok(s.fc.p.some((row, i) => set.explored[i] && Number.isFinite(row[last])), "explored members do forecast up to the last allowed month");
    assert.ok(s.masked > 0);
  }
});

test("the publication-year variant: each member blank before January of its paper's year, a member without a valid year left out and named, W found after the blanking", () => {
  const p = { ...P9, members: P9.members.map((m, k) => (k === 0 ? { ...m, publicationYear: undefined } : k === 1 ? { ...m, publicationYear: 2027 } : m)) } as Panel;
  const variant = publicationYearVariant(ENTRY5);
  const set = setOf(p, "broad", true);
  assert.deepEqual(set.leftOut.map((x) => x.id), [p.members[0].id, p.members[1].id]);
  assert.equal(set.panel.members.length, 12);
  for (const m of set.panel.members) {
    const cut = set.panel.months.indexOf(`${m.publicationYear}-01`);
    assert.ok(m.excess.slice(0, Math.max(cut, set.from)).every(Number.isNaN), m.id);
  }
  assert.ok(set.windowStart > setOf(p, "broad").windowStart);
  assert.ok(scoreSet(set, variant).forecast.n > 0);
  assert.throws(() => scoreSet(set, ENTRY5), /publication-year set/);
  assert.throws(() => scoreSet(setOf(P9, "broad"), variant), /publication-year variant/);
});

test("a set or an entry that cannot be scored has no p, with the reason; a panel outside confirm mode, or a set on the wrong panel, throws", () => {
  // No month with 3 members: every paper is later than 1963.
  const late = { ...P9, members: P9.members.map((m) => ({ ...m, publicationYear: 1990 })) };
  const none = buildSet(confirm(late), "pre-1964", { variant: true });
  assert.equal(none.set, null);
  assert.match(none.notScored!, /^no month in which 3 of its members have a return$/);
  // A set too short for the 120-month burn-in has no scored forecast.
  const short = placebo(scoreSet(setOf(raw("P9", 7, "1958-01", "1990-12", 4), "pre-1964"), ENTRY5));
  assert.equal(short.p, null);
  assert.equal(short.note, "no scored forecast");
  for (const kind of ["held-out", "pre-1964", "broad"] as const) assert.throws(() => buildSet(explorePanel(P9), kind), /not in confirm mode/);
  assert.throws(() => buildSet(confirm(P8), "pre-1964"), /P9's only/);
  assert.throws(() => buildSet(confirm(P8), "held-out", { variant: true }), /P9's only/);
  assert.throws(() => scoreSet(setOf(P8, "held-out"), ENTRY1), /entry on P9/);
  assert.throws(() => explorationSet(confirm(P9) as never), /not an explore-mode panel/);
});
