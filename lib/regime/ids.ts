// Canonical id lists for the regime engine, in the order the engine, the
// committed JSON and the pages use. Pure (no imports at runtime), so client
// components can use it too. Each list is checked at compile time against its
// union in types.ts.

import type { BlockId, CoordId, CoordType, Grade, MacroOutcomeId, NameId, PricingId, PrimitiveTargetId, TargetId } from "./types.ts";

export const COORD_IDS = [
  "g_lvl",
  "g_mom",
  "i_lvl",
  "i_mom",
  "p_stance",
  "p_path",
  "p_mom",
  "m_growth",
  "m_infl",
  "v_eq",
  "v_bond",
  "v_credit",
  "s_vol",
  "s_credit",
] as const;

export const BLOCK_IDS = ["growth", "inflation", "policy", "pricing", "valuation", "stress"] as const;

export const PRIMITIVE_TARGET_IDS = ["EQ", "DUR", "IG", "HY", "CD", "SL", "CM", "AU", "USD", "INTL"] as const;

export const TARGET_IDS = [...PRIMITIVE_TARGET_IDS, "EQ_DUR"] as const;

export const NAME_IDS = [
  "overheating",
  "goldilocks",
  "late_cycle",
  "disinflationary_slowdown",
  "stagflation",
  "downturn",
  "reflation",
  "early_recovery",
] as const;

export const GRADES = ["strong", "moderate", "watch", "none"] as const;

/** Order of a target's sign vector. */
export const COORD_TYPES = ["G", "I", "P", "TR", "V"] as const;

export const PRICING_IDS = ["growth", "inflation", "policy"] as const;

export const MACRO_OUTCOME_IDS = ["rec", "inf"] as const;

/** The four axes of the named-regime measurement model. */
export const REGIME_AXES = ["g_lvl", "g_mom", "i_lvl", "i_mom"] as const;

/** The block of each coordinate (spec 2.2; config.test.ts checks it against config-v1.json). */
export const COORD_BLOCK: { readonly [K in CoordId]: BlockId } = {
  g_lvl: "growth",
  g_mom: "growth",
  i_lvl: "inflation",
  i_mom: "inflation",
  p_stance: "policy",
  p_path: "policy",
  p_mom: "policy",
  m_growth: "pricing",
  m_infl: "pricing",
  v_eq: "valuation",
  v_bond: "valuation",
  v_credit: "valuation",
  s_vol: "stress",
  s_credit: "stress",
};

// Compile-time checks that each list covers its union exactly.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _coords: Same<(typeof COORD_IDS)[number], CoordId> = true;
const _blocks: Same<(typeof BLOCK_IDS)[number], BlockId> = true;
const _primitive: Same<(typeof PRIMITIVE_TARGET_IDS)[number], PrimitiveTargetId> = true;
const _targets: Same<(typeof TARGET_IDS)[number], TargetId> = true;
const _names: Same<(typeof NAME_IDS)[number], NameId> = true;
const _grades: Same<(typeof GRADES)[number], Grade> = true;
const _types: Same<(typeof COORD_TYPES)[number], CoordType> = true;
const _pricing: Same<(typeof PRICING_IDS)[number], PricingId> = true;
const _macro: Same<(typeof MACRO_OUTCOME_IDS)[number], MacroOutcomeId> = true;
const _axes: readonly CoordId[] = REGIME_AXES;
