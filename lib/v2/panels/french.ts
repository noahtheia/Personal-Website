// Ken French Data Library panels of the Signals v2 lab (research/v2/PROTOCOL.md
// section 2): P1 developed country equities in USD, P2 the 49 US industries
// (value-weighted) and P7 the US equity factors, plus the US one-month T-bill
// and the daily three factors. Pure: the tables come from the parser in
// scripts/v2/sources/french.ts, which also does the fetching.
//
// Every return is a decimal and dated by the month it was earned over. P1 and
// P2 are excess returns over the US one-month T-bill (RF of the factors file);
// P7's members are already excess (Mkt-RF) or long-short.

import { addMonths, monthDiff, monthRange } from "../../regime/months.ts";
import type { Member, Month, Panel, PanelId } from "../types.ts";

export type FrenchFreq = "daily" | "monthly" | "annual";

/** One dated table of a French text file, values as printed (percent for returns), NaN where missing. */
export type FrenchTable = {
  /** The text lines between the previous table and this table's header, whitespace collapsed and joined by " ". */
  title: string;
  /** Column names as printed, trimmed (the date column is not included). */
  columns: string[];
  freq: FrenchFreq;
  /** "YYYY", "YYYY-MM" or "YYYY-MM-DD", strictly increasing. */
  periods: string[];
  /** One array per column, aligned with `periods`. */
  values: Float64Array[];
};

export type PanelSource = Panel["sources"][number];

/** A French value as a decimal; the missing-data codes −99.99 and −999 (anything at or below −99.99) are NaN. */
export const frenchDecimal = (v: number) => (Number.isFinite(v) && v > -99.99 ? v / 100 : NaN);

/** The one table of a frequency whose title matches; throws on none or several. */
export function pickTable(tables: FrenchTable[], freq: FrenchFreq, title: RegExp | null, what: string): FrenchTable {
  const hits = tables.filter((t) => t.freq === freq && (!title || title.test(t.title)));
  if (hits.length !== 1) {
    const seen = tables.map((t) => `${t.freq} "${t.title.slice(0, 70)}"`).join("; ");
    throw new Error(`${what}: ${hits.length} ${freq} tables match ${title ?? "(any)"} (tables: ${seen})`);
  }
  return hits[0];
}

/** The first table of a frequency (French files print monthly before annual; the first monthly table is the returns). */
export function firstTable(tables: FrenchTable[], freq: FrenchFreq, what: string): FrenchTable {
  const t = tables.find((x) => x.freq === freq);
  if (!t) throw new Error(`${what}: no ${freq} table`);
  return t;
}

function columnIndex(t: FrenchTable, name: string, what: string): number {
  const idx = t.columns.flatMap((c, j) => (c === name ? [j] : []));
  if (idx.length !== 1) throw new Error(`${what}: column ${name} found ${idx.length} times in [${t.columns.join(", ")}]`);
  return idx[0];
}

/** One column of a monthly table as decimals by month. */
export function monthlyColumn(t: FrenchTable, name: string, what: string): Map<Month, number> {
  if (t.freq !== "monthly") throw new Error(`${what}: table is ${t.freq}, not monthly`);
  const v = t.values[columnIndex(t, name, what)];
  return new Map(t.periods.map((p, i) => [p, frenchDecimal(v[i])]));
}

/** First and last month with a finite value, or null when there is none. */
function finiteSpan(map: Map<Month, number>): [Month, Month] | null {
  let a: Month | null = null;
  let b: Month | null = null;
  for (const [m, v] of map) {
    if (!Number.isFinite(v)) continue;
    if (a === null || m < a) a = m;
    if (b === null || m > b) b = m;
  }
  return a === null || b === null ? null : [a, b];
}

/** The series on a calendar (NaN off its span). */
function onCalendar(map: Map<Month, number>, months: Month[]): Float64Array {
  return Float64Array.from(months, (m) => map.get(m) ?? NaN);
}

/** Months a..b covering every finite value of every series. */
function calendarOf(maps: Map<Month, number>[], what: string): Month[] {
  const spans = maps.map(finiteSpan).filter((s): s is [Month, Month] => s !== null);
  if (!spans.length) throw new Error(`${what}: no finite observations`);
  const a = spans.map((s) => s[0]).sort()[0];
  const b = spans.map((s) => s[1]).sort()[spans.length - 1];
  return monthRange(a, b);
}

/** Counts of months where two decimal series are both finite and differ by more than `tol` (default half a print unit, 0.005 percent). */
function mismatches(a: Map<Month, number>, b: Map<Month, number>, tol = 0.5e-4): { overlap: number; differ: number } {
  let overlap = 0;
  let differ = 0;
  for (const [m, x] of a) {
    const y = b.get(m);
    if (y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    overlap++;
    if (Math.abs(x - y) > tol) differ++;
  }
  return { overlap, differ };
}

// ---------------------------------------------------------------------------
// The one-month T-bill
// ---------------------------------------------------------------------------

export type RiskFree = { months: Month[]; rf: Float64Array };

/**
 * RF from the three-factor file (monthly from 1926-07), which must agree with
 * the five-factor file's RF wherever both print a value. P1 and P2 are excess
 * over this series.
 */
export function buildRf(ff3: FrenchTable[], ff5: FrenchTable[]): RiskFree {
  const rf3 = monthlyColumn(firstTable(ff3, "monthly", "ff3"), "RF", "ff3");
  const rf5 = monthlyColumn(firstTable(ff5, "monthly", "ff5"), "RF", "ff5");
  const c = mismatches(rf3, rf5);
  if (!c.overlap) throw new Error("rf: the three- and five-factor files do not overlap");
  if (c.differ) throw new Error(`rf: the three- and five-factor files disagree in ${c.differ} of ${c.overlap} months`);
  const months = calendarOf([rf3], "rf");
  return { months, rf: onCalendar(rf3, months) };
}

function rfMap(rf: RiskFree): Map<Month, number> {
  return new Map(rf.months.map((m, k) => [m, rf.rf[k]]));
}

/** Total returns minus RF, month by month (NaN where either is missing). */
function excessOf(total: Map<Month, number>, rf: Map<Month, number>): Map<Month, number> {
  return new Map([...total].map(([m, v]) => [m, v - (rf.get(m) ?? NaN)]));
}

const countFinite = (v: Float64Array) => v.reduce((n, x) => n + (Number.isFinite(x) ? 1 : 0), 0);

// ---------------------------------------------------------------------------
// P1: developed country equities, USD
// ---------------------------------------------------------------------------

/** Display names for the country files' 8-character names. The canonical id is the printed name, lower case (lib/v2/types.ts). */
export const P1_LABELS: Record<string, string> = {
  austrlia: "Australia",
  hongkong: "Hong Kong",
  nethrlnd: "Netherlands",
  newzland: "New Zealand",
  singapor: "Singapore",
  swtzrlnd: "Switzerland",
  uk: "United Kingdom",
};

/**
 * P1 canonical id (protocol amendment A2): the country name as printed in the
 * per-country file names of F-F_International_Countries.zip (the zip member's
 * name without its extension), trimmed, lower case. For example "Austrlia.Dat"
 * is austrlia, "NewZland.Dat" newzland and "UK.Dat" uk.
 */
export const p1Id = (printed: string) => printed.trim().toLowerCase();

/** The table P1 reads from each country file: US-dollar value-weighted returns, all firms (the four data items not required). */
export const P1_TABLE = /Value-Weight\s+Dollar\s+Returns.*Not\s+Req/i;

/**
 * P1 from the country files (one per country, keyed by the printed name):
 * column Mkt of the monthly US-dollar "not required" table, minus US RF.
 * Membership (amendment A2): every country in the file, each entering when its
 * data start. No rule looks at how long a country's data run, so no country is
 * dropped. A country file with no monthly observation at all is refused (a
 * layout change, not a short history). Members are sorted by id.
 */
export function buildP1(countries: { name: string; tables: FrenchTable[] }[], rf: RiskFree, sources: PanelSource[]): Panel {
  const rfm = rfMap(rf);
  const seen = new Set<string>();
  const series = countries.map(({ name, tables }) => {
    const id = p1Id(name);
    if (!id) throw new Error("P1: a country file has no name");
    if (seen.has(id)) throw new Error(`P1: country ${id} appears twice`);
    seen.add(id);
    const t = pickTable(tables, "monthly", P1_TABLE, `P1 ${name}`);
    const total = monthlyColumn(t, "Mkt", `P1 ${name}`);
    if (!finiteSpan(total)) throw new Error(`P1: country ${id} has no monthly return in its file`);
    return { id, label: P1_LABELS[id] ?? name.trim(), excess: excessOf(total, rfm) };
  });
  if (!series.length) throw new Error("P1: the country file holds no country");
  series.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const months = calendarOf(
    series.map((s) => s.excess),
    "P1",
  );
  const members: Member[] = series.map((s) => ({ id: s.id, label: s.label, excess: onCalendar(s.excess, months), inputs: {} }));
  return {
    id: "P1",
    label: "Developed country equities, USD",
    months,
    members,
    basis:
      "Country market return in US dollars, value-weighted, all firms (Ken French international country files, Mkt), minus the US one-month T-bill (French RF); every country in the file, each from its first month (amendment A2); monthly, decimal.",
    sources,
  };
}

// ---------------------------------------------------------------------------
// P11: country value factors (research/v2/PROTOCOL.md amendment A17)
// ---------------------------------------------------------------------------

/**
 * P11 from the country files: in the same table P1 reads (US-dollar,
 * value-weighted, all firms), the BE/ME High return minus the BE/ME Low
 * return, a zero-cost long-short portfolio, so no T-bill is subtracted. The
 * table prints its value sorts as High/Low pairs under the group header
 * "BE/ME  E/P  CE/P  Yld"; the BE/ME pair is the first, which is checked.
 * Members are the P1 countries (ids p1Id), each from its first month with
 * both portfolios; a month where either portfolio is missing (−99.99) is NaN
 * (A16). P11 takes P1's member holdout (lib/v2/quarantine.ts HOLDOUT_KEY).
 */
export function buildP11(countries: { name: string; tables: FrenchTable[] }[], sources: PanelSource[]): Panel {
  const seen = new Set<string>();
  const series = countries.map(({ name, tables }) => {
    const id = p1Id(name);
    const what = `P11 ${name}`;
    if (!id) throw new Error("P11: a country file has no name");
    if (seen.has(id)) throw new Error(`P11: country ${id} appears twice`);
    seen.add(id);
    const t = pickTable(tables, "monthly", P1_TABLE, what);
    if (t.columns[0] !== "Mkt" || t.columns[1] !== "High" || t.columns[2] !== "Low") throw new Error(`${what}: columns are [${t.columns.join(", ")}], expected Mkt, High, Low, ... (BE/ME first)`);
    if (!/BE\/ME.*E\/P/i.test(t.title)) throw new Error(`${what}: the table's group header does not put BE/ME first: "${t.title}"`);
    const hi = t.values[1];
    const lo = t.values[2];
    const hml = new Map<Month, number>(t.periods.map((m, k) => [m, frenchDecimal(hi[k]) - frenchDecimal(lo[k])]));
    return { id, label: P1_LABELS[id] ?? name.trim(), hml };
  });
  if (!series.length) throw new Error("P11: the country file holds no country");
  series.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const live = series.filter((s) => finiteSpan(s.hml));
  const months = calendarOf(
    live.map((s) => s.hml),
    "P11",
  );
  const members: Member[] = live.map((s) => ({ id: s.id, label: s.label, excess: onCalendar(s.hml, months), inputs: {} }));
  return {
    id: "P11",
    label: "Country value factors",
    months,
    members,
    basis:
      "Each country's value factor: the US-dollar return of its high book-to-market portfolio minus its low book-to-market portfolio, value-weighted, all firms (Ken French international country files, BE/ME High − Low); a zero-cost long-short return, so no T-bill is subtracted; the P1 countries, each from its first month with both portfolios, with P1's member holdout (amendment A17); monthly, decimal.",
    sources,
  };
}

// ---------------------------------------------------------------------------
// P2: US industries, 49, value-weighted
// ---------------------------------------------------------------------------

/** French's 49 industries: short name (the canonical id) and description (Siccodes49). */
export const P2_INDUSTRIES: readonly (readonly [string, string])[] = [
  ["Agric", "Agriculture"],
  ["Food", "Food Products"],
  ["Soda", "Candy & Soda"],
  ["Beer", "Beer & Liquor"],
  ["Smoke", "Tobacco Products"],
  ["Toys", "Recreation"],
  ["Fun", "Entertainment"],
  ["Books", "Printing and Publishing"],
  ["Hshld", "Consumer Goods"],
  ["Clths", "Apparel"],
  ["Hlth", "Healthcare"],
  ["MedEq", "Medical Equipment"],
  ["Drugs", "Pharmaceutical Products"],
  ["Chems", "Chemicals"],
  ["Rubbr", "Rubber and Plastic Products"],
  ["Txtls", "Textiles"],
  ["BldMt", "Construction Materials"],
  ["Cnstr", "Construction"],
  ["Steel", "Steel Works Etc"],
  ["FabPr", "Fabricated Products"],
  ["Mach", "Machinery"],
  ["ElcEq", "Electrical Equipment"],
  ["Autos", "Automobiles and Trucks"],
  ["Aero", "Aircraft"],
  ["Ships", "Shipbuilding, Railroad Equipment"],
  ["Guns", "Defense"],
  ["Gold", "Precious Metals"],
  ["Mines", "Non-Metallic and Industrial Metal Mining"],
  ["Coal", "Coal"],
  ["Oil", "Petroleum and Natural Gas"],
  ["Util", "Utilities"],
  ["Telcm", "Communication"],
  ["PerSv", "Personal Services"],
  ["BusSv", "Business Services"],
  ["Hardw", "Computers"],
  ["Softw", "Computer Software"],
  ["Chips", "Electronic Equipment"],
  ["LabEq", "Measuring and Control Equipment"],
  ["Paper", "Business Supplies"],
  ["Boxes", "Shipping Containers"],
  ["Trans", "Transportation"],
  ["Whlsl", "Wholesale"],
  ["Rtail", "Retail"],
  ["Meals", "Restaurants, Hotels, Motels"],
  ["Banks", "Banking"],
  ["Insur", "Insurance"],
  ["RlEst", "Real Estate"],
  ["Fin", "Trading"],
  ["Other", "Almost Nothing"],
];

export const P2_TABLE = /Average\s+Value\s+Weighted\s+Returns\s*--\s*Monthly/i;

/**
 * P2 from the 49-industry file: the "Average Value Weighted Returns --
 * Monthly" table minus RF. The file's columns must be exactly the 49 known
 * short names (the canonical ids of research/v2/holdout.json).
 */
export function buildP2(tables: FrenchTable[], rf: RiskFree, sources: PanelSource[]): Panel {
  const t = pickTable(tables, "monthly", P2_TABLE, "P2");
  const want = P2_INDUSTRIES.map(([id]) => id);
  if (t.columns.length !== want.length || want.some((id) => !t.columns.includes(id))) {
    throw new Error(`P2: columns [${t.columns.join(", ")}] are not the 49 industries`);
  }
  const rfm = rfMap(rf);
  const series = P2_INDUSTRIES.map(([id, label]) => ({ id, label, excess: excessOf(monthlyColumn(t, id, "P2"), rfm) }));
  const months = calendarOf(
    series.map((s) => s.excess),
    "P2",
  );
  return {
    id: "P2",
    label: "US industries (49, value-weighted)",
    months,
    members: series.map((s) => ({ id: s.id, label: s.label, excess: onCalendar(s.excess, months), inputs: {} })),
    basis: "Ken French 49 industry portfolio return, value-weighted, minus the US one-month T-bill (French RF); missing codes -99.99 and -999 are NaN; monthly, decimal.",
    sources,
  };
}

// ---------------------------------------------------------------------------
// P7: US equity factors
// ---------------------------------------------------------------------------

export const P7_MEMBERS: readonly { id: string; label: string; file: "ff5" | "mom"; column: string }[] = [
  { id: "mkt", label: "Market (Mkt-RF)", file: "ff5", column: "Mkt-RF" },
  { id: "smb", label: "Size (SMB)", file: "ff5", column: "SMB" },
  { id: "hml", label: "Value (HML)", file: "ff5", column: "HML" },
  { id: "rmw", label: "Profitability (RMW)", file: "ff5", column: "RMW" },
  { id: "cma", label: "Investment (CMA)", file: "ff5", column: "CMA" },
  { id: "mom", label: "Momentum (Mom)", file: "mom", column: "Mom" },
];

/** The two files' Mkt-RF differ by rounding and small sample differences (a few basis points); more than this in any month means a wrong column or misaligned dates. */
export const MKT_RF_TOLERANCE = 0.005;

/**
 * P7: SMB, HML, RMW and CMA from the five-factor (2x3) file, Mom from the
 * momentum file, and mkt = Mkt-RF from the three-factor file by default
 * (`mktFrom`). The five-factor file starts in 1963-07; the three-factor file's
 * Mkt-RF runs unspliced from 1926-07, which the time holdout (family B) needs.
 * The two files' Mkt-RF are not identical (they differ by a rounding unit in
 * most differing months), so they must agree within MKT_RF_TOLERANCE in every
 * month both print. SMB and HML are the five-factor versions only: the
 * three-factor SMB and HML are built differently and are not spliced in, so
 * before 1963-07 P7 holds mkt and mom only.
 */
export function buildP7(ff3: FrenchTable[], ff5: FrenchTable[], mom: FrenchTable[], sources: PanelSource[], mktFrom: "ff3" | "ff5" = "ff3"): Panel {
  const t5 = firstTable(ff5, "monthly", "ff5");
  const t3 = firstTable(ff3, "monthly", "ff3");
  const tm = firstTable(mom, "monthly", "mom");
  const mkt3 = monthlyColumn(t3, "Mkt-RF", "ff3");
  const mkt5 = monthlyColumn(t5, "Mkt-RF", "ff5");
  const c = mismatches(mkt3, mkt5, MKT_RF_TOLERANCE);
  if (!c.overlap || c.differ) throw new Error(`P7: Mkt-RF of the three- and five-factor files differ by more than ${MKT_RF_TOLERANCE} in ${c.differ} of ${c.overlap} months`);
  const series = P7_MEMBERS.map((m) => ({
    ...m,
    excess: m.id === "mkt" ? (mktFrom === "ff3" ? mkt3 : mkt5) : monthlyColumn(m.file === "mom" ? tm : t5, m.column, `P7 ${m.id}`),
  }));
  const months = calendarOf(
    series.map((s) => s.excess),
    "P7",
  );
  return {
    id: "P7",
    label: "US equity factors",
    months,
    members: series.map((s) => ({ id: s.id, label: s.label, excess: onCalendar(s.excess, months), inputs: {} })),
    basis: `Ken French factor returns: market excess over the one-month T-bill (Mkt-RF of the ${mktFrom === "ff3" ? "three-factor file, from 1926-07" : "five-factor file, from 1963-07"}) and the long-short SMB, HML, RMW, CMA (five-factor 2x3, from 1963-07) and Mom (from 1927-01); monthly, decimal.`,
    sources,
  };
}

// ---------------------------------------------------------------------------
// Daily three factors (for volatility scaling later)
// ---------------------------------------------------------------------------

export type FrenchDaily = { dates: string[]; mkt: Float64Array; smb: Float64Array; hml: Float64Array; rf: Float64Array };

/** The daily three-factor file: mkt = Mkt-RF, smb, hml, rf, decimals by "YYYY-MM-DD". */
export function buildDaily(tables: FrenchTable[]): FrenchDaily {
  const t = firstTable(tables, "daily", "daily");
  const col = (name: string) => Float64Array.from(t.values[columnIndex(t, name, "daily")], frenchDecimal);
  return { dates: [...t.periods], mkt: col("Mkt-RF"), smb: col("SMB"), hml: col("HML"), rf: col("RF") };
}

// ---------------------------------------------------------------------------
// Shapes and the holdout record
// ---------------------------------------------------------------------------

export type MemberShape = { id: string; first: Month | null; last: Month | null; obs: number; nanInside: number };

/** Shape of each member: first and last finite month, finite count, and NaN count between them. No statistics. */
export function memberShapes(p: Panel): MemberShape[] {
  return p.members.map((m) => {
    let a = -1;
    let b = -1;
    m.excess.forEach((v, k) => {
      if (Number.isFinite(v)) {
        if (a < 0) a = k;
        b = k;
      }
    });
    const obs = countFinite(m.excess);
    return { id: m.id, first: a < 0 ? null : p.months[a], last: b < 0 ? null : p.months[b], obs, nanInside: a < 0 ? 0 : b - a + 1 - obs };
  });
}

/** Checks the Panel contract: consecutive months and every array the calendar's length. */
export function checkPanel(p: Panel): void {
  p.months.forEach((m, k) => {
    if (k > 0 && monthDiff(p.months[k - 1], m) !== 1) throw new Error(`${p.id}: calendar gap at ${m}`);
  });
  if (p.months.length && addMonths(p.months[0], p.months.length - 1) !== p.months[p.months.length - 1]) throw new Error(`${p.id}: calendar is not consecutive`);
  for (const m of p.members) {
    if (m.excess.length !== p.months.length) throw new Error(`${p.id} ${m.id}: ${m.excess.length} values for ${p.months.length} months`);
    for (const [k, v] of Object.entries(m.inputs)) if (v.length !== p.months.length) throw new Error(`${p.id} ${m.id} ${k}: wrong length`);
  }
  if (new Set(p.members.map((m) => m.id)).size !== p.members.length) throw new Error(`${p.id}: duplicate member ids`);
}

export type HoldoutRecord = { panels: Record<string, { heldOut: string[]; explore: string[] }> } & Record<string, unknown>;

/**
 * The holdout record with a panel's membership added by `rule` (lib/v2/quarantine.ts
 * isHeldOut). Membership is never edited: if the panel is already recorded
 * the record is returned unchanged when it agrees and an error is thrown when it does not.
 */
export function withHoldout(record: HoldoutRecord, panel: PanelId, ids: string[], rule: (panel: PanelId, id: string) => boolean): { record: HoldoutRecord; added: boolean } {
  const entry = { heldOut: ids.filter((id) => rule(panel, id)), explore: ids.filter((id) => !rule(panel, id)) };
  const have = record.panels[panel];
  if (have) {
    const key = (a: string[]) => JSON.stringify([...a].sort());
    if (key(have.heldOut) === key(entry.heldOut) && key(have.explore) === key(entry.explore)) return { record, added: false };
    throw new Error(`holdout: ${panel} is already recorded with a different membership; the record is never edited (protocol section 7)`);
  }
  const panels = Object.fromEntries(Object.entries({ ...record.panels, [panel]: entry }).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return { record: { ...record, panels }, added: true };
}
