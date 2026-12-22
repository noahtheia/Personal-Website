import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { frozenConfigHash, HOLDOUT_KEY, isHeldOut, MEMBER_HOLDOUT_PANELS, quarantine, ruleDigest, ruleDigestFor, TIME_HOLDOUT_BEFORE } from "./quarantine.ts";
import type { Panel } from "./types.ts";

const months = (a: number, n: number) => Array.from({ length: n }, (_, k) => `${a + Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`);

function panel(id: Panel["id"], ids: string[], start = 1960, n = 120): Panel {
  const ms = months(start, n);
  return {
    id,
    label: id,
    months: ms,
    basis: "test",
    sources: [],
    members: ids.map((m, j) => ({ id: m, label: m, excess: Float64Array.from(ms, (_, k) => 0.001 * (k + j)), inputs: { carry: Float64Array.from(ms, () => 0.02) } })),
  };
}

const P2_IDS = "Agric Food Soda Beer Smoke Toys Fun Books Hshld Clths Hlth MedEq Drugs Chems Rubbr Txtls BldMt Cnstr Steel FabPr Mach ElcEq Autos Aero Ships Guns Gold Mines Coal Oil Util Telcm PerSv BusSv Hardw Softw Chips LabEq Paper Boxes Trans Whlsl Rtail Meals Banks Insur RlEst Fin Other".split(" ");

test("the membership rule is fixed: known members of P2 and P3 fall where the protocol's commit recorded them", () => {
  // Recorded in research/v2/holdout.json at Stage 0; a change to the salt or the hash rule breaks these.
  assert.deepEqual(
    P2_IDS.filter((m) => isHeldOut("P2", m)),
    ["Food", "Soda", "Beer", "Smoke", "Fun", "Books", "MedEq", "Txtls", "BldMt", "Cnstr", "FabPr", "Mach", "Autos", "Aero", "Guns", "Gold", "Mines", "Coal", "Util", "PerSv", "Softw", "Whlsl", "Rtail", "Banks", "Other"],
  );
  assert.deepEqual(["AUD", "CAD", "CHF", "DKK", "EUR", "GBP", "JPY", "NOK", "NZD", "SEK"].filter((m) => isHeldOut("P3", m)), ["CAD", "DKK", "EUR", "JPY", "SEK"]);
});

test("panels without a member holdout keep every member", () => {
  for (const id of ["P4", "P5", "P6", "P7"] as const) {
    assert.ok(!MEMBER_HOLDOUT_PANELS.includes(id));
    assert.equal(quarantine(panel(id, ["a", "b", "c"])).members.length, 3);
  }
});

test("explore mode drops every held-out member and blanks everything before the time holdout", () => {
  const p = panel("P2", P2_IDS, 1955, 240);
  const q = quarantine(p);
  assert.equal(q.mode, "explore");
  assert.equal(q.members.length + q.heldOut.length, P2_IDS.length);
  for (const m of q.members) assert.ok(!isHeldOut("P2", m.id));
  const k0 = p.months.indexOf(TIME_HOLDOUT_BEFORE);
  assert.ok(k0 > 0);
  for (const m of q.members) {
    for (const arr of [m.excess, ...Object.values(m.inputs)]) {
      for (let k = 0; k < k0; k++) assert.ok(Number.isNaN(arr[k]), `${m.id} ${p.months[k]} readable`);
      assert.ok(Number.isFinite(arr[k0]));
    }
  }
  assert.equal(q.readableFrom, TIME_HOLDOUT_BEFORE);
  // the input panel is not mutated
  assert.ok(Number.isFinite(p.members[0].excess[0]));
});

test("a panel that starts after the time holdout loses no months", () => {
  const q = quarantine(panel("P3", ["AUD", "GBP"], 1972, 60));
  for (const m of q.members) assert.ok(m.excess.every(Number.isFinite));
});

test("confirm mode is refused before the freeze and with a wrong hash", () => {
  assert.equal(frozenConfigHash(path.join(mkdtempSync(path.join(tmpdir(), "v2q-")), "none.json")), null);
  assert.throws(() => quarantine(panel("P2", P2_IDS), "confirm"), /refused|frozen/);
  assert.throws(() => quarantine(panel("P2", P2_IDS), "confirm", "0".repeat(64)), /refused|frozen/);
  const dir = mkdtempSync(path.join(tmpdir(), "v2q-"));
  const f = path.join(dir, "config-v2.json");
  writeFileSync(f, "{}");
  assert.match(frozenConfigHash(f) ?? "", /^[0-9a-f]{64}$/);
});

test("the digest changes with the membership and is stable otherwise", () => {
  const a = quarantine(panel("P2", P2_IDS)).quarantineDigest;
  assert.equal(quarantine(panel("P2", P2_IDS)).quarantineDigest, a);
  assert.notEqual(quarantine(panel("P2", P2_IDS.slice(1))).quarantineDigest, a);
});

test("research/v2/holdout.json agrees with the rule for every recorded member", async () => {
  const { readFileSync } = await import("node:fs");
  const rec = JSON.parse(readFileSync(path.join(process.cwd(), "research", "v2", "holdout.json"), "utf8")) as { panels: Record<string, { heldOut: string[]; explore: string[] }> };
  assert.ok(rec.panels.P2 && rec.panels.P3, "P2 and P3 are recorded at Stage 0");
  for (const [p, { heldOut, explore }] of Object.entries(rec.panels)) {
    for (const id of heldOut) assert.ok(isHeldOut(p as Panel["id"], id), `${p} ${id} recorded as held out`);
    for (const id of explore) assert.ok(!isHeldOut(p as Panel["id"], id), `${p} ${id} recorded as explore`);
  }
});

test("amendment A17: P8–P11 have member holdouts, P11 takes P1's, and P1–P7 keep the Stage 0 rule digest", () => {
  for (const id of ["P8", "P9", "P10", "P11"] as const) assert.ok(MEMBER_HOLDOUT_PANELS.includes(id));
  for (const id of ["austria", "austrlia", "uk", "japan", "nethrlnd", "malaysia"]) assert.equal(isHeldOut("P11", id), isHeldOut("P1", id), id);
  // The digest every P1–P7 trial in research/v2/trials.jsonl was run under (sha256 of the Stage 0 rule).
  assert.equal(ruleDigest(), "b2513c6b4daced5cd4e42a0d06dc53095a2d2318313a3a7eb18f43adf672e93e");
  for (const id of ["P1", "P2", "P3", "P4", "P5", "P6", "P7"] as const) assert.equal(ruleDigestFor(id), ruleDigest());
  for (const id of ["P8", "P9", "P10", "P11"] as const) assert.notEqual(ruleDigestFor(id), ruleDigest());
  // The same members under another panel id get another digest, so a P11 digest never passes for P1's.
  const a = quarantine(panel("P1", ["austria", "japan"]));
  const b = quarantine(panel("P11", ["austria", "japan"]));
  assert.deepEqual(a.heldOut, b.heldOut);
  assert.notEqual(a.quarantineDigest, b.quarantineDigest);
});

test("research/v2/holdout.json states the rule the code applies: its keys are HOLDOUT_KEY, and every recorded panel agrees with isHeldOut", () => {
  const rec = JSON.parse(readFileSync(path.join(process.cwd(), "research", "v2", "holdout.json"), "utf8")) as { rule: { keys?: Record<string, string> }; panels: Record<string, { heldOut: string[]; explore: string[] }> };
  assert.deepEqual(rec.rule.keys, { ...HOLDOUT_KEY });
  for (const [panel, e] of Object.entries(rec.panels)) {
    for (const id of e.heldOut) assert.ok(isHeldOut(panel as Panel["id"], id), `${panel} ${id}`);
    for (const id of e.explore) assert.ok(!isHeldOut(panel as Panel["id"], id), `${panel} ${id}`);
  }
  assert.deepEqual(Object.keys(rec.panels).sort(), [...MEMBER_HOLDOUT_PANELS].sort());
});
