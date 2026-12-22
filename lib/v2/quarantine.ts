// The v2 quarantine (research/v2/PROTOCOL.md section 3). Exploration code reads
// panels only through `quarantine`, which drops held-out members and blanks
// every observation dated before TIME_HOLDOUT_BEFORE. Confirm mode, the one
// confirmatory run of Stage 3, is refused unless the caller presents the hash
// of a frozen research/v2/config-v2.json; until that file exists it is
// refused always.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Panel, PanelId, QuarantinedPanel } from "./types.ts";

export const HOLDOUT_SALT = "signals-v2-holdout";
/** Returns (and inputs) dated before this month are never read in exploration. */
export const TIME_HOLDOUT_BEFORE = "1964-01";
/** Panels with a member holdout under the Stage 0 rule (protocol section 3). */
export const STAGE0_HOLDOUT_PANELS: readonly PanelId[] = ["P1", "P2", "P3"];
/** Panels added by amendment A17, each with a member holdout. */
export const A17_HOLDOUT_PANELS: readonly PanelId[] = ["P8", "P9", "P10", "P11"];
/** Panels with a member holdout. */
export const MEMBER_HOLDOUT_PANELS: readonly PanelId[] = [...STAGE0_HOLDOUT_PANELS, ...A17_HOLDOUT_PANELS];
/**
 * Amendment A17: a panel whose members are the same entities as another
 * panel's takes that panel's holdout, so an entity is held out in both or in
 * neither. P11 (each country's value factor) is keyed by P1's country ids.
 */
export const HOLDOUT_KEY: Readonly<Partial<Record<PanelId, PanelId>>> = { P11: "P1" };

/**
 * Protocol section 3 (and A17): held out iff the first byte of
 * SHA-256("signals-v2-holdout|" + key + "|" + id) is odd, where key is the
 * panel's id, or for P11 the panel whose holdout it takes (HOLDOUT_KEY).
 */
export function isHeldOut(panel: PanelId, id: string): boolean {
  if (!MEMBER_HOLDOUT_PANELS.includes(panel)) return false;
  const key = HOLDOUT_KEY[panel] ?? panel;
  return (createHash("sha256").update(`${HOLDOUT_SALT}|${key}|${id}`).digest()[0] & 1) === 1;
}

/**
 * Digest of the Stage 0 rule (salt, time cut, panels P1–P3); membership follows
 * from it and the member ids. It is the rule digest of panels P1–P7, unchanged
 * by A17 so that their recorded quarantine digests (research/v2/trials.jsonl)
 * still name the rule applied to them.
 */
export function ruleDigest(): string {
  return createHash("sha256").update(JSON.stringify({ salt: HOLDOUT_SALT, before: TIME_HOLDOUT_BEFORE, panels: STAGE0_HOLDOUT_PANELS })).digest("hex");
}

/** The rule digest a panel's quarantine digest is built on: ruleDigest() for P1–P7; for an A17 panel, the Stage 0 rule plus the A17 panels and holdout keys. */
export function ruleDigestFor(panel: PanelId): string {
  if (!A17_HOLDOUT_PANELS.includes(panel)) return ruleDigest();
  return createHash("sha256")
    .update(JSON.stringify({ stage0: ruleDigest(), amendment: "A17", panels: A17_HOLDOUT_PANELS, keys: HOLDOUT_KEY }))
    .digest("hex");
}

const CONFIG_V2 = path.join(process.cwd(), "research", "v2", "config-v2.json");

/** The frozen v2 config's hash, or null while v2 is not frozen. */
export function frozenConfigHash(file = CONFIG_V2): string | null {
  if (!existsSync(file)) return null;
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/**
 * Apply the quarantine. Explore: held-out members are removed, and every
 * array of every remaining member is NaN before TIME_HOLDOUT_BEFORE. Confirm:
 * nothing is removed, but only with the frozen config's hash.
 */
export function quarantine(panel: Panel, mode: "explore" | "confirm" = "explore", frozenHash?: string): QuarantinedPanel {
  if (mode === "confirm") {
    const want = frozenConfigHash();
    if (!want) throw new Error("quarantine: confirm mode is refused until research/v2/config-v2.json is frozen (protocol Stage 2)");
    if (frozenHash !== want) throw new Error("quarantine: confirm mode needs the frozen config-v2.json hash");
    return { ...panel, mode, quarantineDigest: digestFor(panel, []), heldOut: [], readableFrom: panel.months[0] };
  }
  const cut = panel.months.findIndex((m) => m >= TIME_HOLDOUT_BEFORE);
  const k0 = cut < 0 ? panel.months.length : cut;
  const heldOut: string[] = [];
  const members = panel.members
    .filter((m) => {
      const h = isHeldOut(panel.id, m.id);
      if (h) heldOut.push(m.id);
      return !h;
    })
    .map((m) => ({ ...m, excess: blankBefore(m.excess, k0), inputs: Object.fromEntries(Object.entries(m.inputs).map(([k, v]) => [k, blankBefore(v, k0)])) }));
  return {
    ...panel,
    members,
    mode,
    quarantineDigest: digestFor(panel, heldOut),
    heldOut,
    readableFrom: panel.months[Math.min(k0, panel.months.length - 1)] ?? TIME_HOLDOUT_BEFORE,
  };
}

function blankBefore(v: Float64Array, k0: number): Float64Array {
  const out = Float64Array.from(v);
  out.fill(NaN, 0, Math.min(k0, out.length));
  return out;
}

function digestFor(panel: Panel, heldOut: string[]): string {
  return createHash("sha256").update(JSON.stringify({ rule: ruleDigestFor(panel.id), panel: panel.id, members: panel.members.map((m) => m.id).sort(), heldOut: [...heldOut].sort() })).digest("hex");
}
