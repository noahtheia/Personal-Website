// Contracts shared by the Signals v2 research lab (research/v2/PROTOCOL.md).
// Every panel is a set of members on one monthly calendar. Values are NaN where
// a member has no observation. Month t's return is the return earned over
// calendar month t (from the end of t − 1 to the end of t), in decimal.

export type Month = string; // "YYYY-MM"

export type PanelId = "P1" | "P2" | "P3" | "P4" | "P5" | "P6" | "P7" | "P8" | "P9" | "P10" | "P11" | "P12" | "P13";

/** The event a family forecasts (protocol section 1). */
export type EventKind = "directional" | "relative";

export type Member = {
  /** Canonical id (protocol section 3): P1 the country name as printed in the French file, lower case; P2 the French short industry name; P3 the ISO currency code; P4 the ISO country code; P5 "2y" | "5y" | "10y" | "30y"; P6 the group key; P7 the factor key; P8 the commodity key; P9 the Open Source Asset Pricing signal acronym; P10 the ISO currency code; P11 the P1 country id (amendment A17); P12 `<P1 country id>.<factor>`, for example `japan.QMJ`; P13 the ISO 3166-1 alpha-2 code (amendment A24). */
  id: string;
  label: string;
  /** Excess return over the panel's cash rate (US T-bill unless the panel says otherwise), month t over month t; NaN when missing. */
  excess: Float64Array;
  /**
   * Inputs known at the end of month t that a signal may use (for example
   * "carry": the annualised short-rate differential or term spread at the end of t;
   * "yield": the month-end 10-year yield). NaN where unknown. Return-based
   * signals (momentum, reversal) are computed by the lab from `excess` and are not stored here.
   */
  inputs: Record<string, Float64Array>;
  /**
   * P9 only (amendments A17 and A33 (g)): the publication year of the
   * predictor's original paper, SignalDoc.csv's Year column (NaN when the cell
   * is not an integer; absent when it is blank). Only A17's publication-year
   * variant reads it: it blanks the member's months before January of this
   * year, and refuses unless the year is an integer from 1900 to the current
   * year (the lab's bound; the protocol names no range). The quarantine
   * digest (member ids only), the arrays and every other
   * trial ignore it.
   */
  publicationYear?: number;
};

export type Panel = {
  id: PanelId;
  label: string;
  /** The calendar: months[k] labels index k of every member's arrays. Consecutive months, no gaps. */
  months: Month[];
  members: Member[];
  /** How the excess returns are measured, in one line (for the page and the ledger). */
  basis: string;
  /** Source names and URLs (manifest keys) the panel was built from. */
  /** sha256: set when the panel reads a pinned version (A25 R4), whose archived copy manifestHashes checks instead of the latest cached copy. */
  sources: { name: string; url: string; licence: string; sha256?: string }[];
  /**
   * True when the panel is built from period-average prices (P6: World Bank
   * Pink Sheet monthly averages), so month t + 1's return is partly known at
   * the end of month t. The lab then starts every event and book return one
   * month after formation, over t + 2 .. t + h + 1 (research/v2/PROTOCOL.md
   * amendment A1). Absent or false: month-end prices.
   */
  averaged?: boolean;
  /**
   * Amendment A27: months between the end of a member's return month and the
   * month-end by which the source has published it (P12: 2, AQR posts month m
   * in m + 2). A trial's gap is A1's gap (1 when averaged) plus this, so its
   * forecast can be issued when the data exist. Absent: 0.
   */
  publicationGap?: number;
};

/** A loaded panel after the quarantine (lib/v2/quarantine.ts). */
export type QuarantinedPanel = Panel & {
  mode: "explore" | "confirm";
  /** Digest of the quarantine rule and membership the loader applied; written into every output. */
  quarantineDigest: string;
  /** Members dropped by the member holdout (ids only). */
  heldOut: string[];
  /** First month whose returns are readable (the time holdout ends the month before). */
  readableFrom: Month;
};
