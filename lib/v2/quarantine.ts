// The v2 quarantine (research/v2/PROTOCOL.md section 3). Exploration code reads
// panels only through `quarantine`, which drops held-out members and blanks
// every observation dated before TIME_HOLDOUT_BEFORE. Confirm mode, the one
// confirmatory run of Stage 3, is refused unless the caller presents the hash
// of a frozen research/v2/config-v2.json; until that file exists it is
// refused always.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Panel, PanelId, QuarantinedPanel } from "./types.ts";

export const HOLDOUT_SALT = "signals-v2-holdout";
/** Returns (and inputs) dated before this month are never read in exploration. */
export const TIME_HOLDOUT_BEFORE = "1964-01";
/** Panels with a member holdout under the Stage 0 rule (protocol section 3). */
export const STAGE0_HOLDOUT_PANELS: readonly PanelId[] = ["P1", "P2", "P3"];
/** Panels added by amendment A17, each with a member holdout. */
export const A17_HOLDOUT_PANELS: readonly PanelId[] = ["P8", "P9", "P10", "P11"];
/** Panels added by amendment A24 (research/v2/PROTOCOL.md section 11, A26), each with a member holdout. */
export const A24_HOLDOUT_PANELS: readonly PanelId[] = ["P12", "P13"];
/** Panels with a member holdout. */
export const MEMBER_HOLDOUT_PANELS: readonly PanelId[] = [...STAGE0_HOLDOUT_PANELS, ...A17_HOLDOUT_PANELS, ...A24_HOLDOUT_PANELS];
/**
 * Amendment A17: a panel whose members are the same entities as another
 * panel's takes that panel's holdout, so an entity is held out in both or in
 * neither. P11 (each country's value factor) is keyed by P1's country ids.
 */
export const HOLDOUT_KEY: Readonly<Partial<Record<PanelId, PanelId>>> = { P11: "P1" };

/**
 * Amendment A24 (A25 R2, A26). P12's members are `<P1 country id>.<factor>`;
 * each takes P1's status for its country, so a country is held out in P1,
 * P11 and P12 or in none of them.
 */
export const A24_P12_KEY: PanelId = "P1";
/**
 * A24: a P13 economy whose currency is a P3 or P10 member takes that member's
 * key and id (currency first), so its bond, short rate and currency share one
 * status. The 23 economies of A26's table.
 */
export const A24_P13_CURRENCY: Readonly<Record<string, readonly [PanelId, string]>> = {
  AT: ["P10", "ATS"],
  BE: ["P10", "BEF"],
  CL: ["P10", "CLP"],
  CO: ["P10", "COP"],
  CZ: ["P10", "CZK"],
  DK: ["P3", "DKK"],
  ES: ["P10", "ESP"],
  FR: ["P10", "FRF"],
  GR: ["P10", "GRD"],
  HU: ["P10", "HUF"],
  IL: ["P10", "ILS"],
  IN: ["P10", "INR"],
  IS: ["P10", "ISK"],
  IT: ["P10", "ITL"],
  KR: ["P10", "KRW"],
  MX: ["P10", "MXN"],
  NL: ["P10", "NLG"],
  NO: ["P3", "NOK"],
  NZ: ["P3", "NZD"],
  PL: ["P10", "PLN"],
  PT: ["P10", "PTE"],
  SE: ["P3", "SEK"],
  ZA: ["P10", "ZAR"],
};
/** A24 (R2): P4's six economies, whose bonds were read in exploration by a panel without a member holdout, are P13 exploration members by rule; this is applied before the currency key. */
export const A24_P13_EXPLORE: readonly string[] = ["AU", "CH", "DE", "GB", "JP", "US"];
/** A24: every other P13 economy takes P13's own key and its ISO code (A17's default). */
export const A24_P13_KEY: PanelId = "P13";

/** The unit an A24 panel's member is held out by: a [key, id] pair hashed as section 3 does, or "explore" by rule. */
export function a24Unit(panel: PanelId, id: string): readonly [PanelId, string] | "explore" {
  if (panel === "P12") {
    const dot = id.lastIndexOf(".");
    if (dot < 1) throw new Error(`quarantine: P12 member ${id} is not <P1 country id>.<factor>`);
    return [A24_P12_KEY, id.slice(0, dot)];
  }
  if (panel === "P13") {
    if (A24_P13_EXPLORE.includes(id)) return "explore";
    return A24_P13_CURRENCY[id] ?? [A24_P13_KEY, id];
  }
  throw new Error(`quarantine: ${panel} is not an A24 panel`);
}

function hashOdd(key: PanelId, id: string): boolean {
  return (createHash("sha256").update(`${HOLDOUT_SALT}|${key}|${id}`).digest()[0] & 1) === 1;
}

/**
 * Protocol section 3 (and A17): held out iff the first byte of
 * SHA-256("signals-v2-holdout|" + key + "|" + id) is odd, where key is the
 * panel's id, or for P11 the panel whose holdout it takes (HOLDOUT_KEY). For
 * an A24 panel the key and id are its member's unit (a24Unit), and P4's six
 * economies are explored in P13 by rule.
 */
export function isHeldOut(panel: PanelId, id: string): boolean {
  if (!MEMBER_HOLDOUT_PANELS.includes(panel)) return false;
  if (A24_HOLDOUT_PANELS.includes(panel)) {
    const unit = a24Unit(panel, id);
    return unit !== "explore" && hashOdd(unit[0], unit[1]);
  }
  return hashOdd(HOLDOUT_KEY[panel] ?? panel, id);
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

/**
 * The rule digest a panel's quarantine digest is built on: ruleDigest() for
 * P1–P7; for an A17 panel, the Stage 0 rule plus the A17 panels and holdout
 * keys; for an A24 panel, the Stage 0 rule plus A24's panels and keys. The A17
 * constants are not changed by A24, so P8–P11's recorded digests still hold.
 */
export function ruleDigestFor(panel: PanelId): string {
  if (A24_HOLDOUT_PANELS.includes(panel)) {
    return createHash("sha256")
      .update(
        JSON.stringify({
          stage0: ruleDigest(),
          amendment: "A24",
          panels: A24_HOLDOUT_PANELS,
          p12Key: A24_P12_KEY,
          p13Explore: A24_P13_EXPLORE,
          p13Currency: A24_P13_CURRENCY,
          p13Key: A24_P13_KEY,
        }),
      )
      .digest("hex");
  }
  if (!A17_HOLDOUT_PANELS.includes(panel)) return ruleDigest();
  return createHash("sha256")
    .update(JSON.stringify({ stage0: ruleDigest(), amendment: "A17", panels: A17_HOLDOUT_PANELS, keys: HOLDOUT_KEY }))
    .digest("hex");
}

// Found from this file, not from the directory a command starts in (A36 (j)).
const CONFIG_V2 = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "research", "v2", "config-v2.json");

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
