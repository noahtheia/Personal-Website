// Amendment A24 (research/v2/PROTOCOL.md section 11, A26): the declared members
// of panels P12 and P13. Pure constants and id lists, no I/O. Every id here is
// fixed by A26's rule and recorded in research/v2/holdout.json before any byte
// of the data is fetched (A25, R2); a builder emits every declared member,
// with an all-missing series where its source lacks one.

/**
 * P12: AQR's country code → P1's country id, for every AQR country that is a
 * P1 member (A26). P1's malaysia is not in AQR's files. GRC, ISR, PRT and USA
 * are in AQR's files but not P12 members.
 */
export const P12_COUNTRY: Readonly<Record<string, string>> = {
  AUS: "austrlia",
  AUT: "austria",
  BEL: "belgium",
  CAN: "canada",
  CHE: "swtzrlnd",
  DEU: "germany",
  DNK: "denmark",
  ESP: "spain",
  FIN: "finland",
  FRA: "france",
  GBR: "uk",
  HKG: "hongkong",
  IRL: "ireland",
  ITA: "italy",
  JPN: "japan",
  NLD: "nethrlnd",
  NOR: "norway",
  NZL: "newzland",
  SGP: "singapor",
  SWE: "sweden",
};

/** P12's five long-short factors, each read from one declared workbook sheet (A26). */
export const P12_FACTORS = ["BAB", "QMJ", "HMLD", "SMB", "UMD"] as const;
export type P12Factor = (typeof P12_FACTORS)[number];

/** Where each P12 factor is read: workbook (an aqr source file name) and sheet. */
export const P12_FACTOR_SHEET: Readonly<Record<P12Factor, { workbook: "bab" | "qmj" | "hmld"; sheet: string }>> = {
  BAB: { workbook: "bab", sheet: "BAB Factors" },
  QMJ: { workbook: "qmj", sheet: "QMJ Factors" },
  HMLD: { workbook: "hmld", sheet: "HML Devil" },
  SMB: { workbook: "hmld", sheet: "SMB" },
  UMD: { workbook: "hmld", sheet: "UMD" },
};

/** A P12 member id: `<P1 country id>.<factor>`, for example `japan.QMJ`. */
export const p12Id = (p1Country: string, factor: P12Factor): string => `${p1Country}.${factor}`;

/** The 100 P12 member ids, by AQR country code then factor. */
export function p12Ids(): string[] {
  return Object.values(P12_COUNTRY).flatMap((c) => P12_FACTORS.map((f) => p12Id(c, f)));
}

/** Splits a P12 id into its P1 country id and factor; throws on any id A26 does not declare. */
export function parseP12Id(id: string): { country: string; factor: P12Factor } {
  const dot = id.lastIndexOf(".");
  const country = id.slice(0, dot);
  const factor = id.slice(dot + 1) as P12Factor;
  if (dot < 1 || !Object.values(P12_COUNTRY).includes(country) || !P12_FACTORS.includes(factor)) throw new Error(`P12: ${id} is not a declared member`);
  return { country, factor };
}

export type P13Member = {
  /** ISO 3166-1 alpha-2 code: the member id. */
  cc: string;
  /** ISO 3166-1 alpha-3 code: the REF_AREA the OECD's notes on FRED print. */
  iso3: string;
  name: string;
  /** FRED id of the OECD 10-year government bond yield, monthly average, percent. */
  y10: string;
  /** FRED id of the OECD 3-month interbank rate, monthly average, percent. */
  s3: string;
  /** The month the economy adopted the euro: no score, input or return from it (A26). Germany has none: it stays as the euro benchmark. */
  euroFrom?: string;
};

const oecd = (cc: string, iso3: string, name: string, euroFrom?: string): P13Member => ({ cc, iso3, name, y10: `IRLTLT01${cc}M156N`, s3: `IR3TIB01${cc}M156N`, ...(euroFrom ? { euroFrom } : {}) });
const oecd3 = (cc: string, iso3: string, name: string, euroFrom?: string): P13Member => ({ cc, iso3, name, y10: `${iso3}IRLTLT01STM`, s3: `${iso3}IR3TIB01STM`, ...(euroFrom ? { euroFrom } : {}) });

/**
 * P13: every economy for which FRED carries both OECD series, as listed by
 * FRED's series metadata on 2026-12-23, except Canada (A6), Russia (P10's rule)
 * and the euro-area aggregate (A25, R1(b)). 37 members (A26's table).
 */
export const P13_MEMBERS: readonly P13Member[] = [
  oecd("AT", "AUT", "Austria", "1999-01"),
  oecd("AU", "AUS", "Australia"),
  oecd("BE", "BEL", "Belgium", "1999-01"),
  oecd("CH", "CHE", "Switzerland"),
  oecd("CL", "CHL", "Chile"),
  oecd3("CO", "COL", "Colombia"),
  oecd3("CR", "CRI", "Costa Rica"),
  oecd("CZ", "CZE", "Czechia"),
  oecd("DE", "DEU", "Germany"),
  oecd("DK", "DNK", "Denmark"),
  oecd("ES", "ESP", "Spain", "1999-01"),
  oecd("FI", "FIN", "Finland", "1999-01"),
  oecd("FR", "FRA", "France", "1999-01"),
  oecd("GB", "GBR", "United Kingdom"),
  oecd("GR", "GRC", "Greece", "2001-01"),
  oecd("HU", "HUN", "Hungary"),
  oecd("IE", "IRL", "Ireland", "1999-01"),
  oecd("IL", "ISR", "Israel"),
  oecd3("IN", "IND", "India"),
  oecd("IS", "ISL", "Iceland"),
  oecd("IT", "ITA", "Italy", "1999-01"),
  oecd("JP", "JPN", "Japan"),
  oecd("KR", "KOR", "Korea"),
  oecd3("LT", "LTU", "Lithuania", "2015-01"),
  oecd("LU", "LUX", "Luxembourg", "1999-01"),
  oecd3("LV", "LVA", "Latvia", "2014-01"),
  oecd("MX", "MEX", "Mexico"),
  oecd("NL", "NLD", "Netherlands", "1999-01"),
  oecd("NO", "NOR", "Norway"),
  oecd("NZ", "NZL", "New Zealand"),
  oecd("PL", "POL", "Poland"),
  oecd("PT", "PRT", "Portugal", "1999-01"),
  oecd("SE", "SWE", "Sweden"),
  oecd("SI", "SVN", "Slovenia", "2007-01"),
  oecd("SK", "SVK", "Slovakia", "2009-01"),
  oecd("US", "USA", "United States"),
  oecd("ZA", "ZAF", "South Africa"),
];

/** The 37 P13 member ids (ISO alpha-2 codes). */
export function p13Ids(): string[] {
  return P13_MEMBERS.map((m) => m.cc);
}

/** The 74 FRED series ids P13 reads, sorted. */
export function p13SeriesIds(): string[] {
  return P13_MEMBERS.flatMap((m) => [m.y10, m.s3]).sort();
}
