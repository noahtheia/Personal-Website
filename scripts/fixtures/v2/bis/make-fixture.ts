// Rebuild the synthetic BIS CSV files that scripts/v2/sources/bis.test.ts and
// lib/v2/panels/emfx.test.ts read. Every value here is made up. The files copy
// the layout of the BIS SDMX API's CSV output (format=csv) for WS_XRU,
// WS_CBPOL and WS_EER: the same columns in the same order, a TITLE with a
// leading space, quoted fields holding commas and doubled quotes, missing
// observations (an empty OBS_VALUE with OBS_STATUS M, a "NaN" value, a value
// whose OBS_STATUS L marks it missing), and rows the parsers must skip
// (WS_XRU monthly averages, WS_CBPOL daily rows, WS_EER nominal rows).
//
// The CBPOL file has the 49 REF_AREA codes the WS_CBPOL dataset held when
// checked (2026-12-22, from the dataset's availability metadata, not its
// data), so the A17 member rule can be checked on it.
//
// Run: node --experimental-strip-types scripts/fixtures/v2/bis/make-fixture.ts
//
// Values (k = month index from 1998-10, j = the area's index in its list below):
//   xru    (j + 1) · (1 + 0.02·k + 0.001·j·k)  local currency per US dollar
//   cbpol  2 + 0.5·j + 0.1·k                   percent per year
//   eer    100 + j + k                         index
// except the missing cells listed in MISSING. The tests recompute these; change
// both together.

import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const FIXTURE_MONTHS = ["1998-10", "1998-11", "1998-12", "1999-01", "1999-02", "1999-03"];

/** WS_CBPOL's REF_AREA codes as checked 2026-12-22. */
export const CBPOL_AREAS = [
  "AR", "AT", "AU", "BE", "BR", "CA", "CH", "CL", "CN", "CO", "CZ", "DE", "DK", "ES", "FR", "GB", "GR", "HK", "HR", "HU", "ID", "IL", "IN", "IS", "IT",
  "JP", "KR", "KW", "MA", "MK", "MX", "MY", "NL", "NO", "NZ", "PE", "PH", "PL", "PT", "RO", "RS", "RU", "SA", "SE", "TH", "TR", "US", "XM", "ZA",
];

/** The WS_XRU areas and CURRENCY codes (EUR for legacy euro currencies, as the BIS publishes them). */
export const XRU_SERIES: [string, string][] = [
  ["AT", "EUR"], ["BE", "EUR"], ["BR", "BRL"], ["CL", "CLP"], ["CO", "COP"], ["CZ", "CZK"], ["ES", "EUR"], ["FR", "EUR"], ["GR", "EUR"],
  ["HU", "HUF"], ["ID", "IDR"], ["IL", "ILS"], ["IN", "INR"], ["IS", "ISK"], ["IT", "EUR"], ["KR", "KRW"], ["MX", "MXN"], ["MY", "MYR"],
  ["NL", "EUR"], ["PE", "PEN"], ["PH", "PHP"], ["PL", "PLN"], ["PT", "EUR"], ["RO", "RON"], ["TH", "THB"], ["TR", "TRY"], ["ZA", "ZAR"],
];

export const EER_NARROW = ["AT", "AU", "BE", "CA", "CH", "DE", "DK", "ES", "FR", "GB", "GR", "IT", "JP", "KR", "MX", "NL", "NO", "NZ", "PT", "SE", "XM"];
export const EER_BROAD = [
  "AT", "AU", "BE", "BR", "CA", "CH", "CL", "CO", "CZ", "DE", "DK", "ES", "FR", "GB", "GR", "HU", "ID", "IL", "IN", "IS", "IT", "JP", "KR", "MX",
  "MY", "NL", "NO", "NZ", "PE", "PH", "PL", "PT", "RO", "SE", "TH", "TR", "XM", "ZA",
];

export const xruValue = (j: number, k: number) => (j + 1) * (1 + 0.02 * k + 0.001 * j * k);
export const cbpolValue = (j: number, k: number) => 2 + 0.5 * j + 0.1 * k;
export const eerValue = (j: number, k: number) => 100 + j + k;

/** Missing cells: file, area, month, and how the row marks it. */
export const MISSING: { file: "xru" | "cbpol" | "eerN" | "eerB"; area: string; month: string; how: "empty-M" | "NaN" | "status-L" }[] = [
  { file: "xru", area: "PH", month: "1999-02", how: "empty-M" },
  { file: "xru", area: "KR", month: "1998-11", how: "status-L" },
  { file: "cbpol", area: "TR", month: "1998-12", how: "NaN" },
  { file: "eerB", area: "ZA", month: "1999-01", how: "empty-M" },
];

const fmt = (x: number) => String(Math.round(x * 1e10) / 1e10);
const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

function cell(file: (typeof MISSING)[number]["file"], area: string, month: string, v: number): { value: string; status: string } {
  const m = MISSING.find((x) => x.file === file && x.area === area && x.month === month);
  if (!m) return { value: fmt(v), status: "A" };
  if (m.how === "empty-M") return { value: "", status: "M" };
  if (m.how === "NaN") return { value: "NaN", status: "A" };
  return { value: fmt(v), status: "L" };
}

function xru(): string {
  const lines = ["FREQ,REF_AREA,CURRENCY,COLLECTION,UNIT_MULT,DECIMALS,AVAILABILITY,TITLE,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_PRE_BREAK,OBS_CONF"];
  XRU_SERIES.forEach(([area, cur], j) => {
    const title = area === "KR" ? " Exchange rates against USD Korea, Republic of - Won - Monthly - End of period" : ` Exchange rates against USD ${area} - ${cur} - Monthly - End of period`;
    FIXTURE_MONTHS.forEach((m, k) => {
      const c = cell("xru", area, m, xruValue(j, k));
      lines.push(["M", area, cur, "E", "0", "6", "A", q(title), m, c.value, c.status, "", "F"].join(","));
    });
    // A monthly-average row of the same economy: not end of period, skipped.
    lines.push(["M", area, cur, "A", "0", "6", "A", q(title.replace("End of period", "Average")), FIXTURE_MONTHS[0], "999", "A", "", "F"].join(","));
  });
  return `${lines.join("\n")}\n`;
}

function cbpol(): string {
  const lines = ["FREQ,REF_AREA,UNIT_MEASURE,UNIT_MULT,TIME_FORMAT,COMPILATION,DECIMALS,SOURCE_REF,SUPP_INFO_BREAKS,TITLE,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,OBS_PRE_BREAK"];
  CBPOL_AREAS.forEach((area, j) => {
    const compilation = `From 1 Jan 1995 onwards: "policy rate", synthetic; from 1 Jan 1990 to 31 Dec 1994: discount rate, synthetic`;
    FIXTURE_MONTHS.forEach((m, k) => {
      const c = cell("cbpol", area, m, cbpolValue(j, k));
      lines.push(["M", area, "368", "0", "", q(compilation), "4", q("Central bank, synthetic"), "", q(` Central bank policy rates - ${area} - Monthly - End of period`), m, c.value, c.status, "F", ""].join(","));
    });
  });
  // A daily row: skipped.
  lines.push(["D", "US", "368", "0", "", "", "4", "", "", " Central bank policy rates - US - Daily", "1998-10-01", "5.5", "A", "F", ""].join(","));
  return `${lines.join("\n")}\n`;
}

function eer(basket: "N" | "B", areas: string[]): string {
  const name = basket === "N" ? "Narrow (27 economies)" : "Broad (64 economies)";
  const lines = ["FREQ,EER_TYPE,EER_BASKET,REF_AREA,UNIT_MEASURE,TIME_FORMAT,COLLECTION,TITLE_TS,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,OBS_PRE_BREAK"];
  areas.forEach((area, j) => {
    FIXTURE_MONTHS.forEach((m, k) => {
      const c = cell(basket === "N" ? "eerN" : "eerB", area, m, eerValue(j, k));
      lines.push(["M", "R", basket, area, "882", "", "A", q(`${area} - Real - ${name}`), m, c.value, c.status, "F", ""].join(","));
    });
  });
  // A nominal row: skipped.
  lines.push(["M", "N", basket, areas[0], "882", "", "A", q(`${areas[0]} - Nominal - ${name}`), FIXTURE_MONTHS[0], "77", "A", "F", ""].join(","));
  return `${lines.join("\n")}\n`;
}

function isMain(): boolean {
  const arg = process.argv[1];
  return !!arg && path.resolve(arg) === fileURLToPath(import.meta.url);
}

if (isMain()) {
  writeFileSync(path.join(HERE, "xru-m-e.csv"), xru());
  writeFileSync(path.join(HERE, "cbpol-m.csv"), cbpol());
  writeFileSync(path.join(HERE, "eer-m-r-n.csv"), eer("N", EER_NARROW));
  writeFileSync(path.join(HERE, "eer-m-r-b.csv"), eer("B", EER_BROAD));
  console.log(`wrote 4 files to ${HERE}`);
}
