// Gold miners comps and per-mine valuation.
//
// Each company in data/gold-miners.json lists its mines with a yearly gold
// production profile (koz at 100%), AISC (US$/oz, by-product basis) and any
// build capital not inside AISC. The model values every mine the same way:
//
//   revenue      = attributable oz x gold price
//   AISC cost    = attributable oz x (AISC grown by `costGrowth` a year
//                  + any cost set as a share of the gold price)
//   stream cost  = streamed share of oz x (gold price - transfer price)
//   tax          = operating profit x tax rate (no tax on losses)
//   haircut      = after-tax cash flow x country haircut
//   present value: discounted to the valuation date at `discountRate`
//   mine value   = stage probability x (PV of cash flow - PV of build capital)
//
// Company NAV = mine values + other assets - corporate G&A not in AISC
// + cash - debt + investments. Everything is in US$ millions unless named.
//
// Royalty and streaming companies use the same shape: each stream or royalty
// is an asset whose production is the gold-equivalent ounces the company
// receives, whose cost is the transfer price it pays (a fixed US$/oz in
// `aisc`, a share of spot in `costPctSpot`, nothing for a royalty), and whose
// build capital is any deposit still to be paid.
// Plain TS, no React or fs, so the Model tab can rerun it in the browser.

import type { ResearchedPillar } from "./management-score.ts";

export const FIRST_YEAR = 2025;
export const LAST_YEAR = 2045;
export const YEARS: number[] = Array.from({ length: LAST_YEAR - FIRST_YEAR + 1 }, (_, i) => FIRST_YEAR + i);
/** First full year valued; the stub of the year before counts from the balance-sheet date. */
export const VALUE_FROM = 2027;
export const DEFAULT_DISCOUNT = 0.1;

// ---------------------------------------------------------------------------
// Data shape (data/gold-miners.json)
// ---------------------------------------------------------------------------

export type Source = { title: string; url: string; date: string };
export type YearMap = Record<string, number>;
export type MineStage = "Producing" | "Construction" | "Feasibility" | "PFS" | "PEA" | "Resource";
export type Tier = "Senior" | "Mid-tier" | "Junior" | "Developer" | "Royalty";

/** Royalty and streaming companies hold assets, not mines; the pages say so. */
export function assetWords(tier: Tier) {
  return tier === "Royalty"
    ? { one: "asset", many: "assets", Many: "Assets", output: "gold-equivalent ounces received" }
    : { one: "mine", many: "mines", Many: "Mines", output: "gold production" };
}

export type Mine = {
  name: string;
  country: string;
  region: string | null;
  ownershipPct: number;
  operator: string | null;
  stage: MineStage;
  mining: string | null;
  firstGold: number | null;
  reserves: { moz: number | null; gradeGt: number | null } | null;
  statedLifeYears: number | null;
  production: YearMap;
  aisc: YearMap;
  /**
   * Optional cost per ounce as a percent of the gold price, on top of `aisc`:
   * a stream's transfer price set as a share of spot (e.g. 20 for 20%).
   */
  costPctSpot?: number | null;
  buildCapex: YearMap | null;
  taxRate: number | null;
  /** Optional override of the country haircut, as a fraction. */
  haircut?: number | null;
  stream: { goldPct: number; transfer: { usdPerOz: number } | { pctSpot: number } } | null;
  basis: string;
  notes: string;
  sources: Source[];
};

export type Person = {
  group: "Executive" | "Board";
  name: string;
  title: string;
  since: string | null;
  background: string;
  previously: string | null;
  ownership: string | null;
  watch: string | null;
  /** Directors: the company's own independence call. Null for executives or when not stated. */
  independent?: boolean | null;
  committees?: string[];
  /** Outcomes at earlier companies: mines built, companies sold, write-downs. */
  record?: string | null;
};

export type Governance = {
  boardSize: number | null;
  independentDirectors: number | null;
  /** "Independent chair", "Former CEO as chair", "CEO is chair", "Executive chair"... */
  chair: string | null;
  chairIndependent: boolean | null;
  /** Latest reported total chief executive pay, US$ millions. */
  ceoPayMusd: number | null;
  ceoPayYear: number | null;
  sayOnPayPct: number | null;
  /** A holder with 20% or more, or effective control. */
  controllingHolder: string | null;
  note: string;
};

export type FlagSeverity = "minor" | "moderate" | "severe";

export type GovernanceFlag = {
  severity: FlagSeverity;
  kind: string;
  what: string;
  when: string | null;
  source: Source | null;
};

export type PillarAssessment = { score: number; why: string; evidence: string[] };

/** Researched part of the management score; see lib/management-score.ts. */
export type ManagementAssessment = {
  asOf: string;
  summary: string;
  pillars: Record<ResearchedPillar, PillarAssessment>;
};

export type OtherAsset = {
  name: string;
  valueMusd: number | null;
  method: string;
  note: string;
  source: Source | null;
  /** The listed property this value belongs to, when that property has no mine plan of its own. */
  mine?: string;
};

/** One line of the balance sheet, at a low, middle and high value, US$ millions. */
export type AssetLine = {
  name: string;
  /** Carrying value in the accounts; zero when the company expensed what it spent. */
  bookMusd: number;
  lowMusd: number;
  midMusd: number;
  highMusd: number;
  basis: string;
};

/** What the assets are worth without relying on future mine cash flows. A check on the NAV, not part of it. */
export type AssetView = { asOf: string; intro: string; lines: AssetLine[]; note: string; sources: Source[] };

export type MinerCompany = {
  slug: string;
  name: string;
  legalName: string;
  ticker: string;
  exchange: string;
  listings: string[];
  priceSymbol: string;
  priceCurrency: string;
  hq: string;
  website: string;
  tier: Tier;
  description: string;
  thesis: string[];
  risks: string[];
  catalysts: { when: string; event: string }[];
  results: {
    production2025Koz: number | null;
    aisc2025: number | null;
    guidance2026: { productionKoz: [number, number] | null; aisc: [number, number] | null; status: string | null } | null;
    ytd2026: { through: string; productionKoz: number | null; aisc: number | null } | null;
    source: Source | null;
  };
  reserves: {
    asOf: string | null;
    provenProbableMoz: number | null;
    measuredIndicatedMoz: number | null;
    inferredMoz: number | null;
    basis: string | null;
    source: Source | null;
  };
  capital: {
    asOf: string;
    sharesBasicM: number | null;
    sharesDilutedM: number | null;
    cashMusd: number | null;
    debtMusd: number | null;
    investmentsMusd: number | null;
    note: string;
    source: Source | null;
  };
  corporate: { gaMusd: number | null; gaInAisc: boolean; note: string };
  mines: Mine[];
  otherAssets: OtherAsset[];
  assetView?: AssetView | null;
  management: {
    insiderOwnershipPct: number | null;
    topHolder: string | null;
    note: string;
    people: Person[];
    source: Source | null;
    governance?: Governance | null;
    flags?: GovernanceFlag[];
    assessment?: ManagementAssessment | null;
    /** Pages the people, governance and assessment were researched from. */
    sources?: Source[];
  };
  sources: Source[];
  researchNotes: string;
};

export type MinersFile = { researchedAt: string; companies: MinerCompany[] };

export type Quote = {
  symbol: string;
  currency: string;
  price: number;
  priceUsd: number;
  asOf: string;
  high52: number | null;
  low52: number | null;
};

export type MinerPrices = {
  retrievedAt: string;
  source: string;
  gold: { symbol: string; label: string; price: number; asOf: string; high52: number | null; low52: number | null };
  fxToUsd: Record<string, number>;
  quotes: Record<string, Quote>;
};

// ---------------------------------------------------------------------------
// Site judgment: country haircut, default tax, stage probability
// ---------------------------------------------------------------------------

/**
 * Share of after-tax cash flow taken off for country risk (fiscal changes,
 * permits, security, expropriation). Site judgment, editable per mine on the
 * Model tab. Countries not listed get DEFAULT_HAIRCUT.
 */
export const COUNTRY_HAIRCUT: Record<string, number> = {
  Australia: 0,
  Canada: 0,
  Finland: 0,
  "New Zealand": 0,
  Sweden: 0,
  "United States": 0,
  Botswana: 0.05,
  Brazil: 0.05,
  Bulgaria: 0.05,
  Chile: 0.05,
  "Côte d'Ivoire": 0.05,
  "Dominican Republic": 0.05,
  Greenland: 0.05,
  Namibia: 0.05,
  Portugal: 0.05,
  Senegal: 0.05,
  Spain: 0.05,
  Argentina: 0.1,
  Ecuador: 0.1,
  Fiji: 0.1,
  Ghana: 0.1,
  Greece: 0.1,
  Guyana: 0.1,
  Malaysia: 0.1,
  Mauritania: 0.1,
  Mexico: 0.1,
  Peru: 0.1,
  Philippines: 0.1,
  Romania: 0.1,
  "Saudi Arabia": 0.1,
  Serbia: 0.1,
  "South Africa": 0.1,
  Suriname: 0.1,
  Armenia: 0.15,
  "Bosnia and Herzegovina": 0.15,
  China: 0.15,
  Colombia: 0.15,
  Egypt: 0.15,
  Indonesia: 0.15,
  Kenya: 0.15,
  Mongolia: 0.15,
  "Papua New Guinea": 0.15,
  Tanzania: 0.15,
  Türkiye: 0.15,
  Bolivia: 0.2,
  Ethiopia: 0.2,
  Guinea: 0.2,
  Honduras: 0.2,
  Kazakhstan: 0.2,
  Liberia: 0.2,
  Nicaragua: 0.2,
  "Sierra Leone": 0.2,
  Uganda: 0.2,
  Zambia: 0.2,
  "Burkina Faso": 0.25,
  "Democratic Republic of the Congo": 0.25,
  Guatemala: 0.25,
  Kyrgyzstan: 0.25,
  Mali: 0.25,
  Nigeria: 0.25,
  Zimbabwe: 0.3,
  Niger: 0.4,
  Sudan: 0.4,
};
export const DEFAULT_HAIRCUT = 0.1;

/** Effective income plus mining tax on operating profit, when a mine gives none. */
export const COUNTRY_TAX: Record<string, number> = {
  Argentina: 0.35,
  Armenia: 0.18,
  Australia: 0.3,
  Bolivia: 0.375,
  "Bosnia and Herzegovina": 0.15,
  Botswana: 0.22,
  Brazil: 0.25,
  Bulgaria: 0.15,
  "Burkina Faso": 0.275,
  Canada: 0.32,
  Chile: 0.3,
  China: 0.25,
  Colombia: 0.35,
  "Côte d'Ivoire": 0.25,
  "Democratic Republic of the Congo": 0.3,
  "Dominican Republic": 0.3,
  Ecuador: 0.33,
  Egypt: 0.225,
  Ethiopia: 0.25,
  Fiji: 0.2,
  Finland: 0.2,
  Ghana: 0.35,
  Greece: 0.22,
  Greenland: 0.25,
  Guatemala: 0.25,
  Guinea: 0.3,
  Guyana: 0.27,
  Honduras: 0.25,
  Indonesia: 0.22,
  Kazakhstan: 0.2,
  Kenya: 0.3,
  Kyrgyzstan: 0.2,
  Liberia: 0.25,
  Malaysia: 0.24,
  Mali: 0.3,
  Mauritania: 0.25,
  Mexico: 0.37,
  Mongolia: 0.25,
  Namibia: 0.375,
  "New Zealand": 0.28,
  Nicaragua: 0.3,
  Niger: 0.3,
  Nigeria: 0.3,
  "Papua New Guinea": 0.3,
  Peru: 0.32,
  Philippines: 0.25,
  Portugal: 0.25,
  Romania: 0.16,
  "Saudi Arabia": 0.2,
  Senegal: 0.3,
  Serbia: 0.15,
  "Sierra Leone": 0.25,
  "South Africa": 0.3,
  Spain: 0.25,
  Sudan: 0.3,
  Suriname: 0.36,
  Sweden: 0.206,
  Tanzania: 0.3,
  Türkiye: 0.25,
  Uganda: 0.3,
  "United States": 0.25,
  Zambia: 0.3,
  Zimbabwe: 0.25,
};
export const DEFAULT_TAX = 0.3;

/** Chance a mine reaches production as modelled, by stage. Site judgment. */
export const STAGE_PROBABILITY: Record<MineStage, number> = {
  Producing: 1,
  Construction: 0.9,
  Feasibility: 0.7,
  PFS: 0.55,
  PEA: 0.4,
  Resource: 0.2,
};

/** Other spellings researchers use, mapped to the table names above. */
const COUNTRY_ALIAS: Record<string, string> = {
  DRC: "Democratic Republic of the Congo",
  "DR Congo": "Democratic Republic of the Congo",
  Bosnia: "Bosnia and Herzegovina",
  BiH: "Bosnia and Herzegovina",
  "Ivory Coast": "Côte d'Ivoire",
  "Cote d'Ivoire": "Côte d'Ivoire",
  "Côte d’Ivoire": "Côte d'Ivoire",
  PNG: "Papua New Guinea",
  PRC: "China",
  "People's Republic of China": "China",
  Turkey: "Türkiye",
  USA: "United States",
  US: "United States",
};

/** Country names that contain "and", kept whole when a mine lists several countries. */
const COUNTRIES_WITH_AND = ["Bosnia and Herzegovina", "Trinidad and Tobago"];

export function countries(country: string): string[] {
  let text = country;
  COUNTRIES_WITH_AND.forEach((name, i) => (text = text.split(name).join(`\u0000${i}`)));
  return text
    .split(/,| and /)
    .map((c) => c.replace(/\u0000(\d)/g, (_, i: string) => COUNTRIES_WITH_AND[Number(i)]))
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => COUNTRY_ALIAS[c] ?? c);
}

export function defaultHaircut(mine: Pick<Mine, "country" | "haircut">): number {
  if (mine.haircut != null) return mine.haircut;
  const list = countries(mine.country);
  const known = list.filter((c) => c in COUNTRY_HAIRCUT);
  if (!known.length) return DEFAULT_HAIRCUT;
  return Math.max(...known.map((c) => COUNTRY_HAIRCUT[c]));
}

export function defaultTax(mine: Pick<Mine, "country" | "taxRate">): number {
  if (mine.taxRate != null) return mine.taxRate;
  const known = countries(mine.country).filter((c) => c in COUNTRY_TAX);
  if (!known.length) return DEFAULT_TAX;
  return known.reduce((a, c) => a + COUNTRY_TAX[c], 0) / known.length;
}

// ---------------------------------------------------------------------------
// Profiles
// ---------------------------------------------------------------------------

/** Expand {"2025": 228, "2027-2034": 300} into one value per model year (0 where absent). */
export function expandProfile(map: YearMap | null | undefined): number[] {
  const out = YEARS.map(() => 0);
  if (!map) return out;
  for (const [key, value] of Object.entries(map)) {
    if (value == null || !Number.isFinite(value)) continue;
    const m = /^(\d{4})(?:\s*-\s*(\d{4}))?$/.exec(key.trim());
    if (!m) continue;
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    for (let y = Math.max(from, FIRST_YEAR); y <= Math.min(to, LAST_YEAR); y++) out[y - FIRST_YEAR] = value;
  }
  return out;
}

export const mineKey = (mine: Pick<Mine, "name">): string =>
  mine.name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

export type MineOverrides = { probability?: number; haircut?: number; tax?: number };

export type ModelInputs = {
  gold: number;
  discountRate: number;
  /** Annual AISC escalation from 2027, e.g. 0.02. */
  costGrowth: number;
  mines: Record<string, MineOverrides>;
};

export type MineYear = {
  year: number;
  koz: number; // attributable
  aisc: number;
  revenue: number;
  aiscCost: number;
  streamCost: number;
  operating: number;
  tax: number;
  afterTax: number;
  afterHaircut: number;
  build: number; // attributable build capital, US$M
  /** Share of the year counted in value (0 before the balance-sheet date). */
  valued: number;
  discount: number;
  pv: number; // PV of afterHaircut x valued
  pvBuild: number;
};

export type MineResult = {
  key: string;
  mine: Mine;
  ownership: number;
  probability: number;
  haircut: number;
  tax: number;
  years: MineYear[];
  /** PV of operating cash flow after tax and haircut, unrisked. */
  operatingValue: number;
  buildValue: number;
  /** probability x (operatingValue - buildValue) */
  value: number;
  firstYear: number | null;
  lastYear: number | null;
  peakKoz: number;
  lifeKoz: number;
  avgAisc: number | null;
  payback: number | null;
};

export type CompanyYear = {
  year: number;
  koz: number;
  aisc: number | null;
  revenue: number;
  aiscCost: number;
  streamCost: number;
  operating: number;
  tax: number;
  afterTax: number;
  build: number;
  corporate: number;
  /** Before interest and debt repayment, unrisked, no haircut. */
  freeCashFlow: number;
  cumulative: number;
};

export type CompanyResult = {
  inputs: ModelInputs;
  mines: MineResult[];
  years: CompanyYear[];
  minesOperatingValue: number;
  minesBuildValue: number;
  minesValue: number;
  otherAssetsValue: number;
  corporateValue: number;
  cash: number;
  debt: number;
  investments: number;
  nav: number;
  sharesM: number | null;
  navPerShare: number | null;
  priceUsd: number | null;
  priceToNav: number | null;
  marketCap: number | null;
  enterpriseValue: number | null;
  fcfYield: Record<number, number | null>;
  /** EV per attributable reserve ounce, US$/oz. */
  evPerReserveOz: number | null;
  /** Attributable gold in all categories, reserves included (Moz). */
  resourceMoz: number | null;
  /** EV per ounce of `resourceMoz`, US$/oz. */
  evPerResourceOz: number | null;
  /** False when no asset has a production profile (a discovery with no resource): NAV and FCF yields are then left empty. */
  modelled: boolean;
  reserveLifeYears: number | null;
  valuationDate: string;
};

/** Share of `year` counted from the balance-sheet date (end of month). */
export function valuedShare(year: number, balanceDate: string): number {
  const [by, bm] = balanceDate.split("-").map(Number);
  if (!by) return year >= VALUE_FROM ? 1 : 0;
  if (year > by) return 1;
  if (year < by) return 0;
  return Math.max(0, Math.min(1, (12 - (bm || 12)) / 12));
}

function discountFactor(year: number, share: number, rate: number, balanceDate: string): number {
  // Mid-period of the valued part of the year, measured from the balance-sheet date.
  const [by, bm] = balanceDate.split("-").map(Number);
  const start = by + (bm || 12) / 12;
  const periodStart = Math.max(year, start);
  const mid = periodStart + (year + 1 - periodStart) / 2;
  const t = Math.max(0, mid - start);
  return share > 0 ? 1 / (1 + rate) ** t : 0;
}

export function defaultInputs(gold: number): ModelInputs {
  return { gold, discountRate: DEFAULT_DISCOUNT, costGrowth: 0, mines: {} };
}

export function modelMine(mine: Mine, inputs: ModelInputs, balanceDate: string): MineResult {
  const key = mineKey(mine);
  const o = inputs.mines[key] ?? {};
  const ownership = mine.ownershipPct / 100;
  const probability = o.probability ?? STAGE_PROBABILITY[mine.stage] ?? 1;
  const haircut = o.haircut ?? defaultHaircut(mine);
  const tax = o.tax ?? defaultTax(mine);
  const prod = expandProfile(mine.production);
  const aisc = expandProfile(mine.aisc);
  const capex = expandProfile(mine.buildCapex);
  const gold = inputs.gold;

  let operatingValue = 0;
  let buildValue = 0;
  let cumulative = 0;
  let payback: number | null = null;
  let spent = false;
  const years: MineYear[] = YEARS.map((year, i) => {
    const koz = prod[i] * ownership;
    const growth = year >= VALUE_FROM ? (1 + inputs.costGrowth) ** (year - VALUE_FROM + 1) : 1;
    // Below zero the figure is a net by-product credit, which does not grow with costs.
    const unit = (aisc[i] > 0 ? aisc[i] * growth : aisc[i]) + ((mine.costPctSpot ?? 0) / 100) * gold;
    const revenue = (koz * gold) / 1000;
    const aiscCost = (koz * unit) / 1000;
    let streamCost = 0;
    if (mine.stream && koz > 0) {
      const transfer = "usdPerOz" in mine.stream.transfer
        ? Math.min(mine.stream.transfer.usdPerOz, gold)
        : (mine.stream.transfer.pctSpot / 100) * gold;
      streamCost = (koz * (mine.stream.goldPct / 100) * (gold - transfer)) / 1000;
    }
    const operating = revenue - aiscCost - streamCost;
    const taxPaid = Math.max(0, operating) * tax;
    const afterTax = operating - taxPaid;
    const afterHaircut = afterTax * (1 - haircut);
    const build = capex[i] * ownership;
    const valued = valuedShare(year, balanceDate);
    const discount = discountFactor(year, valued, inputs.discountRate, balanceDate);
    const pv = afterHaircut * valued * discount;
    const pvBuild = build * valued * discount;
    operatingValue += pv;
    buildValue += pvBuild;
    if (build > 0) spent = true;
    cumulative += afterTax - build;
    if (spent && payback == null && cumulative > 0 && year >= VALUE_FROM) payback = year;
    return { year, koz, aisc: unit, revenue, aiscCost, streamCost, operating, tax: taxPaid, afterTax, afterHaircut, build, valued, discount, pv, pvBuild };
  });

  const producing = years.filter((y) => y.koz > 0);
  const lifeKoz = producing.filter((y) => y.year >= VALUE_FROM).reduce((a, y) => a + y.koz, 0);
  // Zero means no unit cost (a royalty); by-product credits can take a mine's cost below zero.
  const costed = producing.filter((y) => y.year >= VALUE_FROM && y.aisc !== 0);
  const costedKoz = costed.reduce((a, y) => a + y.koz, 0);
  return {
    key,
    mine,
    ownership,
    probability,
    haircut,
    tax,
    years,
    operatingValue,
    buildValue,
    value: probability * (operatingValue - buildValue),
    firstYear: producing[0]?.year ?? null,
    lastYear: producing.at(-1)?.year ?? null,
    peakKoz: Math.max(0, ...years.map((y) => y.koz)),
    lifeKoz,
    avgAisc: costedKoz > 0 ? costed.reduce((a, y) => a + y.koz * y.aisc, 0) / costedKoz : null,
    payback,
  };
}

function pvAnnuity(amount: number, rate: number, years: number[], balanceDate: string): number {
  return years.reduce((a, y) => {
    const share = valuedShare(y, balanceDate);
    return a + amount * share * discountFactor(y, share, rate, balanceDate);
  }, 0);
}

/**
 * All attributable gold ounces: measured, indicated and inferred, plus reserves when the
 * resource is stated exclusive of them. Null when no resource is reported.
 */
export function totalResourceMoz(r: MinerCompany["reserves"]): number | null {
  const mi = r.measuredIndicatedMoz;
  const inf = r.inferredMoz;
  if (mi == null && inf == null) return r.provenProbableMoz || null;
  const exclusive = /\bexclusive\b/i.test(r.basis ?? "");
  const total = (mi ?? 0) + (inf ?? 0) + (exclusive ? r.provenProbableMoz ?? 0 : 0);
  return total > 0 ? total : null;
}

export function modelCompany(company: MinerCompany, inputs: ModelInputs, quote: Quote | null): CompanyResult {
  const balanceDate = company.capital.asOf;
  const mines = company.mines.map((m) => modelMine(m, inputs, balanceDate));
  const lastProducing = Math.max(VALUE_FROM + 9, ...mines.map((m) => m.lastYear ?? 0));
  const gaYears = YEARS.filter((y) => y <= lastProducing);
  const ga = !company.corporate.gaInAisc && company.corporate.gaMusd ? company.corporate.gaMusd : 0;

  let cumulative = 0;
  const years: CompanyYear[] = YEARS.map((year, i) => {
    const sum = (f: (y: MineYear) => number) => mines.reduce((a, m) => a + f(m.years[i]), 0);
    const koz = sum((y) => y.koz);
    const aiscCost = sum((y) => y.aiscCost);
    const corporate = gaYears.includes(year) ? ga : 0;
    const afterTax = sum((y) => y.afterTax);
    const build = sum((y) => y.build);
    const freeCashFlow = afterTax - build - corporate;
    if (year >= VALUE_FROM) cumulative += freeCashFlow;
    return {
      year,
      koz,
      aisc: koz > 0 ? (aiscCost * 1000) / koz : null,
      revenue: sum((y) => y.revenue),
      aiscCost,
      streamCost: sum((y) => y.streamCost),
      operating: sum((y) => y.operating),
      tax: sum((y) => y.tax),
      afterTax,
      build,
      corporate,
      freeCashFlow,
      cumulative,
    };
  });

  const minesOperatingValue = mines.reduce((a, m) => a + m.probability * m.operatingValue, 0);
  const minesBuildValue = mines.reduce((a, m) => a + m.probability * m.buildValue, 0);
  const minesValue = minesOperatingValue - minesBuildValue;
  const otherAssetsValue = company.otherAssets.reduce((a, o) => a + (o.valueMusd ?? 0), 0);
  const corporateValue = ga ? pvAnnuity(ga, inputs.discountRate, gaYears, balanceDate) : 0;
  const cash = company.capital.cashMusd ?? 0;
  const debt = company.capital.debtMusd ?? 0;
  const investments = company.capital.investmentsMusd ?? 0;
  const nav = minesValue + otherAssetsValue - corporateValue + cash - debt + investments;
  const modelled = mines.some((m) => m.lifeKoz > 0) || otherAssetsValue > 0;
  const sharesM = company.capital.sharesDilutedM ?? company.capital.sharesBasicM;
  const navPerShare = modelled && sharesM ? nav / sharesM : null;
  const priceUsd = quote?.priceUsd ?? null;
  const marketCap = priceUsd != null && sharesM ? priceUsd * sharesM : null;
  const enterpriseValue = marketCap != null ? marketCap + debt - cash - investments : null;
  const fcfYield: Record<number, number | null> = {};
  for (const y of [2027, 2028, 2029, 2030]) {
    const row = years.find((r) => r.year === y);
    fcfYield[y] = modelled && marketCap && row ? row.freeCashFlow / marketCap : null;
  }
  const reserves = company.reserves.provenProbableMoz;
  const resourceMoz = totalResourceMoz(company.reserves);
  const prod2026 = years.find((y) => y.year === 2026)?.koz ?? 0;
  return {
    inputs,
    mines,
    years,
    minesOperatingValue,
    minesBuildValue,
    minesValue,
    otherAssetsValue,
    corporateValue,
    cash,
    debt,
    investments,
    nav,
    sharesM,
    navPerShare,
    priceUsd,
    priceToNav: priceUsd != null && navPerShare && navPerShare > 0 ? priceUsd / navPerShare : null,
    marketCap,
    enterpriseValue,
    fcfYield,
    evPerReserveOz: enterpriseValue != null && reserves ? enterpriseValue / reserves : null,
    resourceMoz,
    evPerResourceOz: enterpriseValue != null && resourceMoz ? enterpriseValue / resourceMoz : null,
    modelled,
    reserveLifeYears: reserves && prod2026 > 0 ? (reserves * 1000) / prod2026 : null,
    valuationDate: balanceDate,
  };
}

/** Value held in other assets for a listed property that has no mine plan. Null when it has a plan or no such value. */
export function heldValue(company: Pick<MinerCompany, "otherAssets">, m: MineResult): number | null {
  if (m.lifeKoz > 0 || m.value !== 0) return null;
  const held = company.otherAssets.filter((o) => o.mine === m.mine.name && o.valueMusd != null);
  return held.length ? held.reduce((a, o) => a + (o.valueMusd ?? 0), 0) : null;
}

export type AssetTotals = Record<"book" | "low" | "mid" | "high", { total: number; perShare: number | null }>;

/** Totals of the asset-by-asset view, in US$ millions and US$ per diluted share. */
export function assetTotals(view: AssetView, sharesM: number | null): AssetTotals {
  const sum = (f: (l: AssetLine) => number) => {
    const total = view.lines.reduce((a, l) => a + f(l), 0);
    return { total, perShare: sharesM ? total / sharesM : null };
  };
  return {
    book: sum((l) => l.bookMusd),
    low: sum((l) => l.lowMusd),
    mid: sum((l) => l.midMusd),
    high: sum((l) => l.highMusd),
  };
}

/** NAV per share, P/NAV and FCF yield as the gold price moves. */
export function goldSensitivity(
  company: MinerCompany,
  inputs: ModelInputs,
  quote: Quote | null,
  moves: number[] = [-0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3],
) {
  return moves.map((move) => {
    const r = modelCompany(company, { ...inputs, gold: inputs.gold * (1 + move) }, quote);
    return { move, gold: inputs.gold * (1 + move), navPerShare: r.navPerShare, priceToNav: r.priceToNav, nav: r.nav, fcfYield2027: r.fcfYield[2027] ?? null };
  });
}

// ---------------------------------------------------------------------------
// Comps
// ---------------------------------------------------------------------------

export type CompsRow = {
  slug: string;
  name: string;
  ticker: string;
  exchange: string;
  /** The company's NYSE, NYSE American or Nasdaq line, if it has one (OTC does not count). */
  usListing: string | null;
  /** The company's Toronto line, "TSX: X" or "TSXV: X", if it has one. */
  canadaListing: string | null;
  tier: Tier;
  countries: string[];
  price: number | null;
  priceCurrency: string;
  priceAsOf: string | null;
  marketCap: number | null;
  enterpriseValue: number | null;
  /** Null when the latest cash balance was not found. */
  netCash: number | null;
  production2026: number | null;
  aisc2026: number | null;
  reservesMoz: number | null;
  evPerReserveOz: number | null;
  /** Enterprise value per ounce of all attributable resource (reserves included). */
  evPerResourceOz: number | null;
  navPerShare: number | null;
  priceToNav: number | null;
  fcfYield2027: number | null;
  fcfYield2028: number | null;
  fcfYield2029: number | null;
  /** ROIC over the last four reported fiscal years pooled (filled from the history file). */
  roic4y: number | null;
  /** Annualized three-year total shareholder return in US$ (filled from the history file). */
  tsr3y: number | null;
  /** Management score, 1-10 (filled from the management research). */
  mgmtScore: number | null;
  producingMines: number;
  mines: number;
};

/** First listing on a US national exchange: "NYSE: X", "NYSE American: X" or "Nasdaq: X" (not OTC, not Nasdaq Stockholm). */
export function usListing(listings: string[]): string | null {
  return listings.find((l) => /^(NYSE( American)?|Nasdaq)\s*:/.test(l.trim())) ?? null;
}

/** First Toronto listing, normalised to "TSX: X" or "TSXV: X" (TSX Venture, TSX-V and TSXV all count as TSXV). */
export function canadaListing(listings: string[]): string | null {
  for (const l of listings) {
    const m = l.trim().match(/^TSX(V| Venture| ?-V)?\s*:\s*(.+)$/i);
    if (m) return `${m[1] ? "TSXV" : "TSX"}: ${m[2]}`;
  }
  return null;
}

export type Market = "All" | "US" | "TSX" | "TSXV";
export const MARKETS: { id: Market; label: string; title: string }[] = [
  { id: "All", label: "All listings", title: "Every company on the sheet" },
  { id: "US", label: "US", title: "Listed on the NYSE, NYSE American or Nasdaq (not OTC)" },
  { id: "TSX", label: "TSX", title: "Listed on the Toronto Stock Exchange" },
  { id: "TSXV", label: "TSXV", title: "Listed on the TSX Venture Exchange" },
];
export const inMarket = (r: Pick<CompsRow, "usListing" | "canadaListing">, m: Market): boolean =>
  m === "All" ||
  (m === "US" && r.usListing != null) ||
  (m === "TSX" && r.canadaListing?.startsWith("TSX:") === true) ||
  (m === "TSXV" && r.canadaListing?.startsWith("TSXV:") === true);

const mid = (r: [number, number] | null | undefined) => (r ? (r[0] + r[1]) / 2 : null);

/** Countries by attributable value, largest first. */
export function mainCountries(result: CompanyResult): string[] {
  const byCountry = new Map<string, number>();
  for (const m of result.mines) {
    for (const c of countries(m.mine.country)) byCountry.set(c, (byCountry.get(c) ?? 0) + Math.max(0, m.value));
  }
  return [...byCountry.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c).filter((c) => c !== "Multiple");
}

export function compsRow(company: MinerCompany, result: CompanyResult, quote: Quote | null): CompsRow {
  const g = company.results.guidance2026;
  return {
    slug: company.slug,
    name: company.name,
    ticker: company.ticker,
    exchange: company.exchange,
    usListing: usListing(company.listings),
    canadaListing: canadaListing(company.listings),
    tier: company.tier,
    countries: mainCountries(result),
    price: quote?.price ?? null,
    priceCurrency: quote?.currency ?? company.priceCurrency,
    priceAsOf: quote?.asOf ?? null,
    marketCap: result.marketCap,
    enterpriseValue: result.enterpriseValue,
    netCash: company.capital.cashMusd == null ? null : result.cash - result.debt,
    production2026: mid(g?.productionKoz) ?? (result.years.find((y) => y.year === 2026)?.koz || null),
    aisc2026: mid(g?.aisc) ?? result.years.find((y) => y.year === 2026)?.aisc ?? null,
    reservesMoz: company.reserves.provenProbableMoz,
    evPerReserveOz: result.evPerReserveOz,
    evPerResourceOz: result.evPerResourceOz,
    navPerShare: result.navPerShare,
    priceToNav: result.priceToNav,
    fcfYield2027: result.fcfYield[2027] ?? null,
    fcfYield2028: result.fcfYield[2028] ?? null,
    fcfYield2029: result.fcfYield[2029] ?? null,
    roic4y: null,
    tsr3y: null,
    mgmtScore: null,
    producingMines: company.mines.filter((m) => m.stage === "Producing").length,
    mines: company.mines.length,
  };
}

// ---------------------------------------------------------------------------
// Sector free cash flow yield index
// ---------------------------------------------------------------------------

/** The three years after this one, as shown on the comps sheet and the yield index. */
export const YIELD_YEARS = [2027, 2028, 2029] as const;
export type YieldYear = (typeof YIELD_YEARS)[number];

const yieldOf = (r: CompsRow, y: YieldYear) => (y === 2027 ? r.fcfYield2027 : y === 2028 ? r.fcfYield2028 : r.fcfYield2029);

export function median(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export type YieldIndexLine = {
  key: Tier | "All";
  /** Median model free cash flow over market cap, per year; null when no company in the group has a market cap. */
  median: Record<YieldYear, number | null>;
  /** Companies behind each median. */
  count: Record<YieldYear, number>;
};

/** Median free cash flow yield across all rows and within each tier, for each of the next three years. */
export function yieldIndex(rows: CompsRow[]): YieldIndexLine[] {
  const groups: (Tier | "All")[] = ["All", "Senior", "Mid-tier", "Junior", "Developer", "Royalty"];
  return groups.flatMap((key) => {
    const members = key === "All" ? rows : rows.filter((r) => r.tier === key);
    const line: YieldIndexLine = { key, median: {} as YieldIndexLine["median"], count: {} as YieldIndexLine["count"] };
    for (const y of YIELD_YEARS) {
      const values = members.map((r) => yieldOf(r, y)).filter((v): v is number => v != null && Number.isFinite(v));
      line.median[y] = median(values);
      line.count[y] = values.length;
    }
    return YIELD_YEARS.some((y) => line.count[y] > 0) ? [line] : [];
  });
}

// ---------------------------------------------------------------------------
// Colors: a mine keeps its color on every chart and table of a profile
// ---------------------------------------------------------------------------

/** Validated categorical palette (same order as the central bank charts). */
export const MINE_PALETTE = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2"];
export const OTHER_MINES_COLOR = "#a9aeb8";

/** Largest mines by value take the palette in order; the rest share gray. */
export function mineColors(result: Pick<CompanyResult, "mines">): Record<string, string> {
  const ranked = [...result.mines].sort((a, b) => b.value - a.value || b.peakKoz - a.peakKoz);
  const out: Record<string, string> = {};
  ranked.forEach((m, i) => (out[m.key] = MINE_PALETTE[i] ?? OTHER_MINES_COLOR));
  return out;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/** US$M to a short string: US$1.2B, US$340M. */
export function usdM(v: number | null | undefined, digits?: number): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const sign = v < 0 ? "−" : "";
  const a = Math.abs(v);
  if (a >= 1000) return `${sign}US$${(a / 1000).toFixed(digits ?? (a >= 10000 ? 1 : 2))}B`;
  return `${sign}US$${a.toFixed(digits ?? (a >= 100 ? 0 : 1))}M`;
}

export function pct(v: number | null | undefined, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(digits)}%`;
}

export function multiple(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v.toFixed(2)}×`;
}

export function num(v: number | null | undefined, digits = 0): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return v < 0 ? `−${s}` : s;
}

/** A cost in US$ an ounce, below zero when by-product credits exceed it. */
export function usdOz(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v < 0 ? "−" : ""}US$${num(Math.abs(v))}`;
}

const CURRENCY_PREFIX: Record<string, string> = { USD: "US$", CAD: "C$", AUD: "A$", GBP: "£", GBp: "", ZAR: "R", EUR: "€" };

export function money(v: number | null | undefined, currency: string, digits = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (currency === "GBp") return `${num(v, 0)}p`;
  return `${v < 0 ? "−" : ""}${CURRENCY_PREFIX[currency] ?? currency + " "}${num(Math.abs(v), digits)}`;
}
