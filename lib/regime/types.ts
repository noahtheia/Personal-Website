// Shared types for the regime engine (lib/regime). The engine builds one
// monthly state vector from data published by each month's end, reads named
// regimes, analogs and asset scores off it, and tests every forecast walk-
// forward against placebo draws. See lib/regime/config-v1.json for every
// pre-registered choice.

/** Calendar month, "YYYY-MM". */
export type Month = string;

/** Contiguous monthly values from `start`; NaN marks a missing month. */
export type MonthlySeries = { start: Month; values: number[] };

/** Daily observations, "YYYY-MM-DD" ascending, no missing entries. */
export type DailySeries = { dates: string[]; values: number[] };

/** The 14 state coordinates. */
export type CoordId =
  | "g_lvl"
  | "g_mom"
  | "i_lvl"
  | "i_mom"
  | "p_stance"
  | "p_path"
  | "p_mom"
  | "m_growth"
  | "m_infl"
  | "v_eq"
  | "v_bond"
  | "v_credit"
  | "s_vol"
  | "s_credit";

export type BlockId = "growth" | "inflation" | "policy" | "pricing" | "valuation" | "stress";

/** The 10 graded primitive targets plus the derived equities-vs-bonds spread. */
export type PrimitiveTargetId = "EQ" | "DUR" | "IG" | "HY" | "CD" | "SL" | "CM" | "AU" | "USD" | "INTL";
export type TargetId = PrimitiveTargetId | "EQ_DUR";

/** Named regimes: growth phase × inflation level. */
export type NameId =
  | "overheating"
  | "goldilocks"
  | "late_cycle"
  | "disinflationary_slowdown"
  | "stagflation"
  | "downturn"
  | "reflation"
  | "early_recovery";

export type Grade = "strong" | "moderate" | "watch" | "none";

/** Coordinate types of a target's sign vector [G, I, P, TR, V]: g_mom, i_mom, p_mom, own trend, own valuation. */
export type CoordType = "G" | "I" | "P" | "TR" | "V";

/** The three "what markets price" readouts. */
export type PricingId = "growth" | "inflation" | "policy";

/** The two tested macro outcomes: recession onset and core inflation up, both within 12 months. */
export type MacroOutcomeId = "rec" | "inf";
