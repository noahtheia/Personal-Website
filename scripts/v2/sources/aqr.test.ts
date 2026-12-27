import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { P12_COUNTRY, P12_FACTORS } from "../../../lib/v2/panels/a24-members.ts";
import type { Cell } from "../../macro-common.ts";
import { readXlsx, xlsxSheetNames } from "../../macro-common.ts";
import { fetchToCache, refusedUrl } from "../fetch-common.ts";
import {
  AQR_AGGREGATES,
  AQR_COUNTRIES,
  AQR_HEADER,
  AQR_READ_SHEETS,
  AQR_SPECS,
  AQR_WORKBOOKS,
  aqrFetcher,
  crossWorkbookAgreement,
  describeAqr,
  factorColumns,
  fetchAqr,
  loadAqrFactors,
  P12_CODES,
  parseP12Factors,
  readFactorBook,
} from "./aqr.ts";

// Synthetic data only: random returns on AQR's real layout (notes rows, a
// group row, the DATE header row 19, mm/dd/yyyy month-end dates).

const MONTH_END = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function months(n: number, y0 = 1990): [number, number][] {
  return Array.from({ length: n }, (_, k) => [y0 + Math.floor(k / 12), (k % 12) + 1]);
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 0.1;
}

function sheetRows(opts: { notes?: string[]; header?: string[]; n?: number; seed?: number; edit?: (rows: Cell[][]) => void } = {}): Cell[][] {
  const r = rng(opts.seed ?? 1);
  const rows: Cell[][] = [];
  const notes = opts.notes ?? ["AQR Capital Management, LLC — test", "This file contains monthly self-financing excess returns of long/short test factors."];
  notes.forEach((t) => rows.push([t]));
  while (rows.length < 17) rows.push([]);
  rows.push([null, "EQUITIES"]);
  rows.push([...(opts.header ?? AQR_HEADER)]);
  for (const [y, m] of months(opts.n ?? 60)) rows.push([`${String(m).padStart(2, "0")}/${MONTH_END(y, m)}/${y}`, ...AQR_HEADER.slice(1).map(() => r())]);
  opts.edit?.(rows);
  return rows;
}

const book = (sheets: Record<string, Cell[][]>) => new Map(Object.entries(sheets));

function factorBooks(seed = 1) {
  const main = (copyright: string | null) => sheetRows({ seed, notes: ["AQR Capital Management, LLC — test", "This file contains monthly self-financing excess returns.", ...(copyright ? [copyright] : [])] });
  const added = () => sheetRows({ seed: seed + 7 });
  return {
    bab: book({ "BAB Factors": main(AQR_WORKBOOKS.bab.copyright), SMB: added(), UMD: added(), "HML Devil": added() }),
    qmj: book({ "QMJ Factors": main(AQR_WORKBOOKS.qmj.copyright), SMB: added(), UMD: added(), "HML Devil": added() }),
    hmld: book({ "HML Devil": main(AQR_WORKBOOKS.hmld.copyright), SMB: added(), UMD: added() }),
  };
}

test("the specs: the four declared workbooks, each admitted by fetch-common for source aqr only, with AQR's citation and the workbook's copyright line", () => {
  assert.deepEqual(Object.keys(AQR_SPECS).sort(), ["bab", "century", "hmld", "qmj"]);
  for (const [w, spec] of Object.entries(AQR_SPECS)) {
    assert.equal(refusedUrl(spec), null, spec.url);
    assert.ok(refusedUrl({ ...spec, source: "fred" }));
    assert.match(spec.licence, /Cite: AQR Capital Management, LLC\./);
    assert.ok(spec.licence.includes(AQR_WORKBOOKS[w as keyof typeof AQR_WORKBOOKS].copyright!), w);
    assert.match(spec.licence, /derived statistics only/);
    assert.match(spec.licence, /aqr-disclosures\.md/);
  }
});

test("the P12 codes are AQR's codes of the 20 P1 countries; USA, GRC, ISR, PRT and the aggregates are not among them", () => {
  assert.equal(P12_CODES.length, 20);
  assert.deepEqual([...P12_CODES].sort(), Object.keys(P12_COUNTRY).sort());
  for (const c of ["USA", "GRC", "ISR", "PRT", ...AQR_AGGREGATES]) assert.ok(!P12_CODES.includes(c), c);
});

test("a sheet with AQR's layout parses to consecutive months, and only the columns asked for are kept (A25 R1)", () => {
  const rows = sheetRows({ n: 30, edit: (r) => (r[19 + 5][2] = null) });
  const out = factorColumns(book({ S: rows }), "S", ["AUS", "AUT", "JPN"]);
  assert.equal(out.months[0], "1990-01");
  assert.equal(out.months.length, 30);
  assert.deepEqual([...out.columns.keys()], ["AUS", "AUT", "JPN"]);
  // Column AUS of row 20 is the first data row's second cell.
  assert.equal(out.columns.get("AUS")![0], rows[19][1]);
  // A blank cell stays missing (A16).
  assert.ok(Number.isNaN(out.columns.get("AUT")![5]));
  assert.throws(() => factorColumns(book({ S: rows }), "S", ["Global"]), /not a country column/);
  assert.throws(() => factorColumns(book({ S: rows }), "S", ["XXX"]), /not a country column/);
});

test("the layout checks refuse a missing sheet, a changed header, missing notes, non-month-end dates, disorder, text in a data column and non-decimal values", () => {
  const ok = (edit?: (r: Cell[][]) => void, notes?: string[]) => book({ S: sheetRows({ edit, notes }) });
  assert.throws(() => factorColumns(ok(), "T", ["AUS"]), /no sheet/);
  const swapped = [...AQR_HEADER];
  [swapped[1], swapped[2]] = [swapped[2], swapped[1]];
  assert.throws(() => factorColumns(book({ S: sheetRows({ header: swapped }) }), "S", ["AUS"]), /header row/);
  assert.throws(() => factorColumns(book({ S: sheetRows({ header: AQR_HEADER.slice(0, -1) }) }), "S", ["AUS"]), /header row/);
  assert.throws(() => factorColumns(ok(undefined, ["AQR test", "monthly returns"]), "S", ["AUS"]), /self-financing/);
  assert.throws(() => factorColumns(ok(), "S", ["AUS"], { copyright: "Copyright ©2014 Somebody" }), /does not carry the line/);
  assert.throws(() => factorColumns(ok((r) => (r[25][0] = "07/15/1990")), "S", ["AUS"]), /not a month end/);
  assert.throws(() => factorColumns(ok((r) => (r[25][0] = "1990-07-31")), "S", ["AUS"]), /mm\/dd\/yyyy/);
  assert.throws(() => factorColumns(ok((r) => ([r[25], r[26]] = [r[26], r[25]])), "S", ["AUS"]), /out of order/);
  const secret = "Contango";
  const e = (() => {
    try {
      factorColumns(ok((r) => (r[30][1] = secret)), "S", ["AUS"]);
    } catch (err) {
      return err as Error;
    }
    return null;
  })();
  assert.ok(e && /text cell/.test(e.message));
  assert.ok(!e!.message.includes(secret), "the refusal names the position, never the cell's text");
  assert.throws(() => factorColumns(ok((r) => (r[30][1] = 12.5)), "S", ["AUS"]), /not a decimal monthly return/);
});

test("the five P12 factors are read from their declared sheets, with each main sheet's copyright line checked", () => {
  const data = parseP12Factors(factorBooks());
  assert.deepEqual(Object.keys(data), [...P12_FACTORS]);
  for (const f of P12_FACTORS) assert.deepEqual([...data[f].columns.keys()], [...P12_CODES]);
  const noCopyright = factorBooks();
  noCopyright.qmj.set("QMJ Factors", sheetRows({ notes: ["AQR test", "monthly self-financing excess returns"] }));
  assert.throws(() => parseP12Factors(noCopyright), /Quality Minus Junk|does not carry/);
});

test("the shape report and the agreement report print counts and dates, never a value", () => {
  const books = factorBooks(3);
  const data = parseP12Factors(books);
  const lines = [...describeAqr(data), ...crossWorkbookAgreement(books, ["AUS", "JPN"])];
  const values = new Set<string>();
  for (const f of P12_FACTORS) for (const v of data[f].columns.values()) for (const x of v) if (Number.isFinite(x)) values.add(String(x));
  for (const line of lines) {
    for (const tok of line.match(/-?\d+(\.\d+)?(e-?\d+)?/g) ?? []) {
      assert.ok(!values.has(tok) && !tok.includes("."), `"${line}" prints ${tok}`);
    }
  }
  assert.ok(lines.some((l) => /SMB: hmld vs bab, exploration countries: \d+ country-months in both, 0 differ/.test(l)));
});

// A real .xlsx through readXlsx: inline-string cells, as a minimal workbook.
function xlsx(sheets: Record<string, Cell[][]>, opts: { corrupt?: string[]; date1904?: boolean } = {}): Buffer {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const col = (j: number) => {
    let s = "";
    for (let n = j + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  };
  const files: Record<string, string> = {};
  const names = Object.keys(sheets);
  files["xl/workbook.xml"] = `<workbook>${opts.date1904 ? '<workbookPr date1904="1"/>' : ""}<sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`;
  files["xl/_rels/workbook.xml.rels"] = `<Relationships>${names.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`;
  names.forEach((n, i) => {
    const rows = sheets[n].map((r, ri) => {
      const cells = r
        .map((c, j) => {
          if (c === null || c === undefined) return "";
          const ref = `${col(j)}${ri + 1}`;
          return typeof c === "number" ? `<c r="${ref}"><v>${c}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${esc(c)}</t></is></c>`;
        })
        .join("");
      return `<row r="${ri + 1}">${cells}</row>`;
    });
    files[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet><sheetData>${rows.join("")}</sheetData></worksheet>`;
  });
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const corruptParts = new Set((opts.corrupt ?? []).map((n) => `xl/worksheets/sheet${names.indexOf(n) + 1}.xml`));
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, "utf8");
    // A corrupt part: bytes that are not a deflate stream, so decompressing it would throw.
    const comp = corruptParts.has(name) ? Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]) : deflateRawSync(data);
    const nm = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nm.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(crc32(data), 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nm.length, 28);
    cen.writeUInt32LE(offset, 42);
    parts.push(local, nm, comp);
    central.push(cen, nm);
    offset += 30 + nm.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

test("real workbook bytes: fetched into the cache, then read back by their pinned SHA-256 through readXlsx", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2aqr-"));
  const sb = { cacheDir: path.join(dir, "cache"), manifestFile: path.join(dir, "manifest.json") };
  const books = factorBooks(5);
  const bytes = {
    bab: xlsx(Object.fromEntries(books.bab)),
    qmj: xlsx(Object.fromEntries(books.qmj)),
    hmld: xlsx(Object.fromEntries(books.hmld)),
  };
  const pins: Record<string, string> = {};
  for (const w of ["bab", "qmj", "hmld"] as const) {
    const r = await fetchToCache(AQR_SPECS[w], { ...sb, fetcher: async () => bytes[w] });
    pins[AQR_WORKBOOKS[w].file] = r.entry.sha256;
  }
  const { data, sources } = loadAqrFactors(pins, sb);
  const direct = parseP12Factors(books);
  for (const f of P12_FACTORS) {
    assert.deepEqual(data[f].months, direct[f].months);
    for (const c of P12_CODES) assert.deepEqual([...data[f].columns.get(c)!], [...direct[f].columns.get(c)!], `${f} ${c}`);
  }
  assert.deepEqual(sources.map((s) => s.name), ["aqr/Betting-Against-Beta-Equity-Factors-Monthly.xlsx", "aqr/Quality-Minus-Junk-Factors-Monthly.xlsx", "aqr/The-Devil-in-HMLs-Details-Factors-Monthly.xlsx"]);
  assert.throws(() => loadAqrFactors({}, sb), /no pin/);
  assert.equal(AQR_COUNTRIES.length, 24);
});

test("QUA-10: only the declared sheets are decoded; the others (MKT, RF, ...) and every Century worksheet part are never decompressed", () => {
  const books = factorBooks(9);
  const sheets = { MKT: sheetRows(), ...Object.fromEntries(books.bab), RF: sheetRows(), Disclosures: [["Disclosures"]] as Cell[][] };
  const buf = xlsx(sheets, { corrupt: ["MKT", "RF"] });
  assert.throws(() => readXlsx(buf), "decoding every sheet reads the corrupt parts");
  const read = readFactorBook("bab", buf);
  assert.deepEqual([...read.keys()].sort(), [...AQR_READ_SHEETS.bab].sort());
  assert.deepEqual(read.get("BAB Factors"), books.bab.get("BAB Factors")!.map((r) => r.map((c) => c ?? null)));
  // The Century check reads xl/workbook.xml only.
  const century = xlsx({ "Century of Factor Premia": sheetRows(), Disclosures: [["x"]] }, { corrupt: ["Century of Factor Premia", "Disclosures"] });
  assert.deepEqual(xlsxSheetNames(century), ["Century of Factor Premia", "Disclosures"]);
});

test("PAN-1: dates stored as Excel serials (a business-day month end included) parse to the same months and values as mm/dd/yyyy; a sheet mixing both keeps every month", () => {
  const serial = (y: number, m: number, d: number) => (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000;
  const textRows = sheetRows({ n: 30, seed: 3 });
  const at = textRows.findIndex((r) => r[0] === "DATE");
  const toSerial = (rows: Cell[][], every: (k: number) => boolean) => {
    const out = rows.map((r) => [...r]);
    for (let i = at + 1, k = 0; i < out.length; i++, k++) {
      if (!every(k)) continue;
      const [mm, dd, yyyy] = String(out[i][0]).split("/").map(Number);
      // A business-day month end: 1990-03-30 (a Friday) for March 1990.
      out[i][0] = serial(yyyy, mm, yyyy === 1990 && mm === 3 ? 30 : dd);
    }
    return out;
  };
  const base = factorColumns(book({ S: textRows }), "S", P12_CODES);
  for (const [label, rows] of [
    ["all serial", toSerial(textRows, () => true)],
    ["mixed", toSerial(textRows, (k) => k % 3 === 1)],
  ] as const) {
    const got = factorColumns(book({ S: rows }), "S", P12_CODES);
    assert.deepEqual(got.months, base.months, label);
    for (const c of P12_CODES) assert.deepEqual([...got.columns.get(c)!], [...base.columns.get(c)!], `${label} ${c}`);
  }
  // A serial that is not a month end is still refused.
  const bad = toSerial(textRows, (k) => k === 0);
  bad[at + 1][0] = serial(1990, 1, 15);
  assert.throws(() => factorColumns(book({ S: bad }), "S", P12_CODES), /not a month end/);
  // A fractional serial, one before 1926 (0, or a 1904-system serial read as 1900), or one after today is refused, not read as another month (review).
  for (const [label, v] of [
    ["fractional", serial(1990, 1, 31) + 0.6],
    ["zero", 0],
    ["1904 system", (Date.UTC(1925, 0, 31) - Date.UTC(1904, 0, 1)) / 86_400_000],
    ["future", serial(2200, 1, 31)],
  ] as const) {
    const r = toSerial(textRows, (k) => k === 0);
    r[at + 1][0] = v;
    assert.throws(() => factorColumns(book({ S: r }), "S", P12_CODES), /not a whole day from 1926 to today/, label);
  }
  // A workbook in the 1904 date system is refused as a whole.
  const books = factorBooks(5);
  assert.throws(() => readFactorBook("bab", xlsx(Object.fromEntries(books.bab), { date1904: true })), /1904 date system/);
  assert.doesNotThrow(() => readFactorBook("bab", xlsx(Object.fromEntries(books.bab))));
});

test("FET-5: AQR is fetched with redirects refused, so the bytes recorded under an allow-listed URL are that URL's; 429 and 5xx are retried", async () => {
  const url = AQR_SPECS.century.url;
  const calls: { url: string; redirect?: RequestRedirect }[] = [];
  const respond = (res: Response | Error) => (async (u: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(u), redirect: init?.redirect });
    if (res instanceof Error) throw res;
    return res;
  }) as typeof fetch;
  const ok = await aqrFetcher(respond(new Response("bytes", { status: 200 })), { pauseMs: 0 })(url);
  assert.equal(ok.toString(), "bytes");
  assert.equal(calls[0].redirect, "error", "redirects are refused by fetch itself");
  const moved = new Response(null, { status: 301, headers: { location: "https://www.aqr.com/other.xlsx" } });
  await assert.rejects(aqrFetcher(respond(moved), { pauseMs: 0 })(url), /answered with a redirect \(301\); refused/);
  const elsewhere = new Response("x", { status: 200 });
  Object.defineProperty(elsewhere, "url", { value: "https://cdn.example.com/x.xlsx" });
  await assert.rejects(aqrFetcher(respond(elsewhere), { pauseMs: 0 })(url), /answered from another URL; refused/);
  await assert.rejects(aqrFetcher(respond(new Response("no", { status: 404 })), { pauseMs: 0 })(url), /HTTP 404/);
  // undici's refused redirect (a TypeError caused by "unexpected redirect") is refused at once, not retried; a network error is retried and named with its cause.
  calls.length = 0;
  await assert.rejects(aqrFetcher(respond(new TypeError("fetch failed", { cause: new Error("unexpected redirect") })), { pauseMs: 0, tries: 3 })(url), /answered with a redirect; refused \(A30\)/);
  assert.equal(calls.length, 1);
  calls.length = 0;
  await assert.rejects(aqrFetcher(respond(new TypeError("fetch failed", { cause: new Error("ECONNRESET") })), { pauseMs: 0, tries: 2 })(url), /fetch failed \(ECONNRESET\)/);
  assert.equal(calls.length, 2);
  let n = 0;
  const flaky = (async () => (++n < 3 ? new Response("busy", { status: 503 }) : new Response("late", { status: 200 }))) as typeof fetch;
  assert.equal((await aqrFetcher(flaky, { pauseMs: 0 })(url)).toString(), "late");
  await assert.rejects(aqrFetcher(respond(new Response("x", { status: 200 })), { pauseMs: 0 })("https://www.aqr.com/Insights/Datasets/other.xlsx"), /not one of A30's four paths/);
  // The workbook fetch uses it unless a test supplies its own fetcher: a redirecting server leaves nothing cached.
  const dir = mkdtempSync(path.join(tmpdir(), "v2aqr-redir-"));
  const before = globalThis.fetch;
  globalThis.fetch = respond(new Response(null, { status: 302, headers: { location: "https://elsewhere.example/" } }));
  try {
    await assert.rejects(fetchAqr({ cacheDir: dir, manifestFile: path.join(dir, "manifest.json") }, 0), /redirect \(302\); refused/);
  } finally {
    globalThis.fetch = before;
  }
  assert.equal(existsSync(path.join(dir, "aqr")), false);
  assert.equal(existsSync(path.join(dir, "manifest.json")), false);
});
