// Parsers, specs, fetch and cache loading of scripts/v2/sources/bis.ts, on
// synthetic CSV files in the BIS SDMX API's layout
// (scripts/fixtures/v2/bis/make-fixture.ts). No real data.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readManifest } from "../fetch-common.ts";
import {
  BIS_KEYS,
  BIS_LICENCES,
  BIS_SOURCE,
  BIS_SPECS,
  BIS_TERMS,
  bisSource,
  bisUrl,
  describeBisShape,
  EER_AREAS,
  fetchBis,
  loadBisCached,
  P3_EER_AREAS,
  parseBis,
  parseBisCsv,
  parseCbpolCsv,
  parseEerCsv,
  parseXruCsv,
  XRU_AREAS,
  type BisKey,
} from "./bis.ts";
import { CBPOL_AREAS, cbpolValue, EER_BROAD, EER_NARROW, eerValue, FIXTURE_MONTHS, MISSING, XRU_SERIES, xruValue } from "../../fixtures/v2/bis/make-fixture.ts";

const FIX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../fixtures/v2/bis");
const read = (key: BisKey) => readFileSync(path.join(FIX, BIS_SPECS[key].name), "utf8");
const isMissing = (file: string, area: string, month: string) => MISSING.some((m) => m.file === file && m.area === area && m.month === month);
const close = (a: number | undefined, b: number, eps = 1e-9) => assert.ok(a !== undefined && Math.abs(a - b) <= eps, `${a} vs ${b}`);

function sandbox() {
  const dir = mkdtempSync(path.join(tmpdir(), "v2bis-"));
  return { cacheDir: path.join(dir, "cache"), manifestFile: path.join(dir, "research", "manifest.json") };
}

test("WS_XRU: one end-of-month series per economy in its CURRENCY, averages skipped, missing observations left out", () => {
  const xru = parseXruCsv(read("xru"));
  assert.deepEqual([...xru.keys()], XRU_SERIES.map(([a]) => a));
  XRU_SERIES.forEach(([area, cur], j) => {
    const s = xru.get(area)!;
    assert.equal(s.currency, cur, area);
    FIXTURE_MONTHS.forEach((m, k) => {
      if (isMissing("xru", area, m)) assert.equal(s.values.has(m), false, `${area} ${m} missing`);
      else close(s.values.get(m), xruValue(j, k));
    });
  });
  // The monthly-average row (COLLECTION A, value 999) is not read.
  for (const s of xru.values()) for (const v of s.values.values()) assert.notEqual(v, 999);
  // OBS_STATUS L marks a missing value even when OBS_VALUE has a number; OBS_STATUS M with an empty value too.
  assert.equal(xru.get("KR")!.values.has("1998-11"), false);
  assert.equal(xru.get("PH")!.values.has("1999-02"), false);
  assert.equal(xru.get("PH")!.values.size, FIXTURE_MONTHS.length - 1);
});

test("WS_CBPOL: every economy in the file, percent per year as published, daily rows skipped", () => {
  const cb = parseCbpolCsv(read("cbpol"));
  assert.deepEqual([...cb.keys()], CBPOL_AREAS);
  CBPOL_AREAS.forEach((area, j) => {
    FIXTURE_MONTHS.forEach((m, k) => {
      if (isMissing("cbpol", area, m)) assert.equal(cb.get(area)!.has(m), false, `${area} ${m}`);
      else close(cb.get(area)!.get(m), cbpolValue(j, k));
    });
  });
  // "NaN" is a missing value; the daily row (1998-10-01, 5.5) is not a month.
  assert.equal(cb.get("TR")!.has("1998-12"), false);
  assert.equal(cb.get("US")!.get("1998-10"), cbpolValue(CBPOL_AREAS.indexOf("US"), 0));
});

test("WS_EER: real indices of one basket, nominal rows skipped; an economy is in a basket iff the file has its series", () => {
  const n = parseEerCsv(read("eerN"), "N");
  const b = parseEerCsv(read("eerB"), "B");
  assert.deepEqual([...n.keys()], EER_NARROW);
  assert.deepEqual([...b.keys()], EER_BROAD);
  EER_NARROW.forEach((area, j) => FIXTURE_MONTHS.forEach((m, k) => close(n.get(area)!.get(m), eerValue(j, k))));
  EER_BROAD.forEach((area, j) =>
    FIXTURE_MONTHS.forEach((m, k) => {
      if (isMissing("eerB", area, m)) assert.equal(b.get(area)!.has(m), false);
      else close(b.get(area)!.get(m), eerValue(j, k));
    }),
  );
  // The nominal row (value 77) is not read.
  assert.notEqual(n.get(EER_NARROW[0])!.get(FIXTURE_MONTHS[0]), 77);
  assert.equal(n.has("BR"), false);
  assert.equal(b.has("BR"), true);
  // The narrow file is refused as the broad one.
  assert.throws(() => parseEerCsv(read("eerN"), "B"), /a row of basket N in the B file/);
});

test("BIS CSV quirks: quoted commas and quotes, a byte-order mark, CRLF line ends, a leading space in TITLE", () => {
  const head = "FREQ,REF_AREA,CURRENCY,COLLECTION,UNIT_MULT,TITLE,TIME_PERIOD,OBS_VALUE,OBS_STATUS";
  const text = `\uFEFF${head}\r\nM,KR,KRW,E,0," Korea, Republic of - ""Won"", end of period",2000-01,1130.5,A\r\nM,KR,KRW,E,0," Korea, Republic of",2000-02,NaN,A\r\nM,KR,KRW,E,0, Korea,2000-03,,M\r\nM,KR,KRW,E,,x,2000-04,1100,\r\n`;
  const rows = parseBisCsv(text, ["FREQ", "TITLE"], "test");
  assert.equal(rows[0].TITLE, ' Korea, Republic of - "Won", end of period');
  assert.equal(rows[0].TIME_PERIOD, "2000-01");
  const s = parseXruCsv(text).get("KR")!;
  assert.deepEqual([...s.values], [
    ["2000-01", 1130.5],
    ["2000-04", 1100],
  ]);
});

test("the parsers fail loudly on a wrong layout, unit or duplicate", () => {
  const xh = "FREQ,REF_AREA,CURRENCY,COLLECTION,UNIT_MULT,TIME_PERIOD,OBS_VALUE,OBS_STATUS";
  assert.throws(() => parseXruCsv("FREQ,REF_AREA,TIME_PERIOD,OBS_VALUE\nM,KR,2000-01,1\n"), /no CURRENCY, COLLECTION columns/);
  assert.throws(() => parseXruCsv(`${xh}\nM,KR,KRW,E,3,2000-01,1,A\n`), /UNIT_MULT 3/);
  assert.throws(() => parseXruCsv(`${xh}\nM,KR,KRW,E,0,2000-01,1,A\nM,KR,USD,E,0,2000-02,1,A\n`), /KR has two currencies/);
  assert.throws(() => parseXruCsv(`${xh}\nM,KR,KRW,E,0,2000-01,0,A\n`), /not positive/);
  assert.throws(() => parseXruCsv(`${xh}\nM,KR,KRW,E,0,2000-01,,M\nM,KR,KRW,E,0,2000-01,5,A\n`), /KR 2000-01 appears twice/);
  assert.throws(() => parseXruCsv(`${xh}\nM,KR,KRW,E,0,2000-Q1,5,A\n`), /not a month/);
  // A row with a stray comma or an unclosed quote no longer lines up with the header: refused, not read shifted.
  assert.throws(() => parseXruCsv(`${xh}\nM,KR,KRW,E,0,2000-01,1,A\nM,KR,KRW,E,0,2000-02,1,234,A\n`), /data row 2 has 9 fields, the header 8/);
  assert.throws(() => parseXruCsv(`${xh}\nM,KR,KRW,E,0,"2000-01,1,A\nM,KR,KRW,E,0,2000-02,1,A\n`), /data row 1 has 6 fields, the header 8/);
  assert.throws(() => parseBisCsv(`FREQ,REF_AREA\nM\n`, ["FREQ"], "test"), /test: data row 1 has 1 fields, the header 2/);
  const ch = "FREQ,REF_AREA,UNIT_MEASURE,UNIT_MULT,TIME_PERIOD,OBS_VALUE,OBS_STATUS";
  assert.throws(() => parseCbpolCsv(`${ch}\nM,US,882,0,2000-01,5,A\n`), /UNIT_MEASURE 882 is not 368/);
  assert.equal(parseCbpolCsv(`${ch}\nM,US,368,0,2000-01,-0.75,A\n`).get("US")!.get("2000-01"), -0.75, "negative policy rates are kept");
  const eh = "FREQ,EER_TYPE,EER_BASKET,REF_AREA,TIME_PERIOD,OBS_VALUE,OBS_STATUS";
  assert.throws(() => parseEerCsv(`${eh}\nM,R,N,FR,2000-01,-1,A\n`, "N"), /not positive/);
  assert.deepEqual([...parseEerCsv(`${eh}\nM,R,N,FR,2000-01,,M\n`, "N").get("FR")!], [], "an economy with only missing values is still in the basket");
});

test("specs: four files, sorted area lists in deterministic URLs, CBPOL whole, the BIS terms quoted", () => {
  assert.deepEqual(BIS_KEYS, ["xru", "cbpol", "eerN", "eerB"]);
  assert.deepEqual(
    BIS_KEYS.map((k) => `${BIS_SPECS[k].source}/${BIS_SPECS[k].name}`),
    ["bis/xru-m-e.csv", "bis/cbpol-m.csv", "bis/eer-m-r-n.csv", "bis/eer-m-r-b.csv"],
  );
  assert.deepEqual([...XRU_AREAS], [...new Set(XRU_AREAS)].sort());
  assert.deepEqual([...EER_AREAS], [...new Set([...XRU_AREAS, ...P3_EER_AREAS])].sort());
  assert.equal(BIS_SPECS.xru.url, `https://stats.bis.org/api/v2/data/dataflow/BIS/WS_XRU/1.0/M.${XRU_AREAS.join("+")}..E?format=csv`);
  assert.equal(BIS_SPECS.cbpol.url, "https://stats.bis.org/api/v2/data/dataflow/BIS/WS_CBPOL/1.0/M.*?format=csv");
  assert.equal(BIS_SPECS.eerN.url, bisUrl("WS_EER", `M.R.N.${EER_AREAS.join("+")}`));
  assert.equal(BIS_SPECS.eerB.url, bisUrl("WS_EER", `M.R.B.${EER_AREAS.join("+")}`));
  for (const k of BIS_KEYS) {
    assert.equal(new URL(BIS_SPECS[k].url).hostname, "stats.bis.org");
    assert.ok(BIS_SPECS[k].licence.startsWith(BIS_TERMS));
  }
  assert.match(BIS_TERMS, /'The use of the statistics is unrestricted, provided that: if the statistics are reproduced, the BIS must be cited in your publication or product as the source of the statistics'/);
  assert.match(BIS_TERMS, /no potentially misleading use \(for example implying endorsement by or affiliation with the BIS\)/);
  assert.match(BIS_TERMS, /'No other use is permissible\.'/);
  assert.match(BIS_LICENCES.xru, /appropriate national source is quoted/);
  // The fixture's XRU economies are the requested ones.
  assert.deepEqual(XRU_SERIES.map(([a]) => a), [...XRU_AREAS]);
});

test("a fetch records the four files in the manifest; the loader parses the cache and names each file's manifest URL and licence", async () => {
  const sb = sandbox();
  const asked: string[] = [];
  const byUrl = new Map(BIS_KEYS.map((k) => [BIS_SPECS[k].url, read(k)]));
  const fetcher = async (url: string) => {
    asked.push(url);
    const t = byUrl.get(url);
    if (t === undefined) throw new Error(`unexpected ${url}`);
    return Buffer.from(t);
  };
  const r = await fetchBis({ ...sb, fetcher, now: () => new Date("2026-12-22T00:00:00Z") }, 0);
  assert.deepEqual(asked, BIS_KEYS.map((k) => BIS_SPECS[k].url));
  assert.deepEqual(r.map((x) => [x.key, x.note]), BIS_KEYS.map((k) => [k, "new version"]));
  const m = readManifest(sb.manifestFile);
  assert.deepEqual(m.entries.map((e) => `${e.source}/${e.name}`), BIS_KEYS.map((k) => `${BIS_SOURCE}/${BIS_SPECS[k].name}`));

  const d = loadBisCached(sb);
  assert.deepEqual(d, { ...parseBis(Object.fromEntries(BIS_KEYS.map((k) => [k, read(k)])) as Record<BisKey, string>), files: d.files });
  for (const k of BIS_KEYS) {
    assert.equal(d.files[k].url, BIS_SPECS[k].url);
    assert.equal(d.files[k].retrievedAt, "2026-12-22T00:00:00.000Z");
    assert.deepEqual(bisSource(d, k), { name: `bis/${BIS_SPECS[k].name}`, url: BIS_SPECS[k].url, licence: BIS_SPECS[k].licence });
  }
  // A second fetch of the same bytes appends nothing.
  await fetchBis({ ...sb, fetcher }, 0);
  assert.equal(readManifest(sb.manifestFile).entries.length, 4);

  const lines = describeBisShape(d);
  assert.ok(lines.includes("WS_XRU (27 areas):"));
  assert.ok(lines.includes("  PH PHP  1998-10 .. 1999-03  finite 5"));
  assert.ok(lines.some((l) => l.startsWith("WS_CBPOL (49 areas): AR AT AU")));
});

test("a fetched file that does not parse fails the fetch; a cache without the files, or with bytes the manifest lacks, says what to do", async () => {
  const sb = sandbox();
  await assert.rejects(fetchBis({ ...sb, fetcher: async () => Buffer.from("FREQ,REF_AREA\nM,US\n") }, 0, ["cbpol"]), /no UNIT_MEASURE, TIME_PERIOD, OBS_VALUE columns/);
  await assert.rejects(fetchBis({ ...sb, fetcher: async () => Buffer.from(read("eerB").split("\n")[0]) }, 0, ["eerB"]), /bis\/eer-m-r-b\.csv: no series/);
  assert.throws(() => loadBisCached(sandbox()), /no cached bis\/xru-m-e\.csv: run node --experimental-strip-types scripts\/v2\/sources\/bis\.ts/);
  const sb2 = sandbox();
  for (const k of BIS_KEYS) {
    mkdirSync(path.join(sb2.cacheDir, "bis"), { recursive: true });
    writeFileSync(path.join(sb2.cacheDir, "bis", BIS_SPECS[k].name), read(k));
  }
  const d = loadBisCached(sb2);
  assert.equal(d.files.xru.url, null);
  assert.throws(() => bisSource(d, "xru"), /cached bis\/xru-m-e\.csv is not in the manifest; fetch it again/);
});
