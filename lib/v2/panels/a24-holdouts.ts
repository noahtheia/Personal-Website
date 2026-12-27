// Amendment A24 (A25 R2, A26): P12's and P13's holdout lists, recorded in
// research/v2/holdout.json from the declared ids before any byte of their data
// is fetched. The record is written once, by scripts/v2/record-a24-holdouts.ts;
// every later step (the fetch, the explore loader, the tests) only checks it.

import { readFileSync } from "node:fs";
import { A24_HOLDOUT_PANELS, A24_P12_KEY, A24_P13_CURRENCY, A24_P13_EXPLORE, A24_P13_KEY, isHeldOut } from "../quarantine.ts";
import type { PanelId } from "../types.ts";
import { p12Ids, p13Ids } from "./a24-members.ts";
import { withHoldout, type HoldoutRecord } from "./french.ts";

/** The A24 rule as holdout.json states it (rule.a24); a test checks it equals lib/v2/quarantine.ts. */
export function a24RuleRecord() {
  return {
    amendment: "A24",
    panels: [...A24_HOLDOUT_PANELS],
    p12: { id: "<P1 country id>.<factor>", key: A24_P12_KEY, keyId: "the P1 country id" },
    p13: { exploreByRule: [...A24_P13_EXPLORE], currency: Object.fromEntries(Object.entries(A24_P13_CURRENCY).map(([cc, [p, id]]) => [cc, `${p} ${id}`])), otherwiseKey: A24_P13_KEY },
  };
}

/** The declared member ids of each A24 panel (A26). */
export function a24DeclaredIds(): Record<"P12" | "P13", string[]> {
  return { P12: p12Ids(), P13: p13Ids() };
}

export const A24_ABOUT =
  " Amendment A24 (section 11) adds P12, whose members `<P1 country id>.<factor>` take P1's status for their country, and P13, whose economies take their currency's P3 or P10 status, are explored by rule if P4 explored them, and otherwise take key P13 (rule.a24); both were recorded from the declared ids before any of their data was fetched.";

/**
 * The record with rule.a24 and P12's and P13's lists added. Never edits a
 * recorded panel (withHoldout refuses a different membership) and refuses a
 * different rule.a24; returns the record unchanged when all of it is already
 * recorded and agrees.
 */
export function withA24Holdouts(record: HoldoutRecord): { record: HoldoutRecord; added: PanelId[] } {
  const rule = (record.rule ?? {}) as Record<string, unknown>;
  const want = a24RuleRecord();
  if (rule.a24 !== undefined && JSON.stringify(rule.a24) !== JSON.stringify(want)) throw new Error("holdout: rule.a24 is recorded with a different rule; the record is never edited");
  let out: HoldoutRecord = rule.a24 === undefined ? { ...record, rule: { ...rule, a24: want } } : record;
  const added: PanelId[] = [];
  for (const [panel, ids] of Object.entries(a24DeclaredIds()) as ["P12" | "P13", string[]][]) {
    const r = withHoldout(out, panel, ids, isHeldOut);
    out = r.record;
    if (r.added) added.push(panel);
  }
  if (added.length && typeof out.about === "string" && !out.about.includes("Amendment A24")) out = { ...out, about: `${out.about}${A24_ABOUT}` };
  return { record: out, added };
}

/** Throws unless holdout.json records rule.a24 and P12's and P13's lists exactly as the rule and the declared ids give them. Never writes. */
export function checkA24Holdouts(file: string): string[] {
  const record = JSON.parse(readFileSync(file, "utf8")) as HoldoutRecord;
  const { added } = withA24Holdouts(record);
  if (added.length) throw new Error(`holdout: ${added.join(" and ")} not recorded; run scripts/v2/record-a24-holdouts.ts before any A24 fetch (A25, R2)`);
  if (JSON.stringify((record.rule as Record<string, unknown> | undefined)?.a24) !== JSON.stringify(a24RuleRecord())) throw new Error("holdout: rule.a24 is not recorded");
  return (["P12", "P13"] as const).map((p) => `${p}: ${record.panels[p].explore.length} explore, ${record.panels[p].heldOut.length} held out (recorded, agrees with the rule)`);
}
