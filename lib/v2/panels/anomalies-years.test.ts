// P9's publication years and A17's publication-year variant (amendments A17
// and A33 (g)): the years ride on the members without changing the quarantine
// digest, the members or the arrays, and the variant blanks exactly the months
// before January of each member's year. Synthetic panels and temporary files
// only; nothing here reads the raw data cache.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { monthRange } from "../../regime/months.ts";
import { isHeldOut, quarantine } from "../quarantine.ts";
import { fetchOsap, OSAP_DOC_URL, OSAP_LS_URL, type OsapLongShort } from "../../../scripts/v2/sources/osap.ts";
import type { Panel } from "../types.ts";
import { blankBeforePublicationYear, buildAnomalyPanel, buildAnomalyPanelFrom, osapSources, P9_EXCLUDED } from "./anomalies.ts";
import { explorePanel } from "./index.ts";

const SOURCES = osapSources({ url: OSAP_LS_URL }, { url: OSAP_DOC_URL });
const ROOT = path.join(import.meta.dirname, "..", "..", "..");

/** Deterministic uniform numbers in [0, 1) (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SYN = Array.from({ length: 200 }, (_, j) => `Syn${String(j + 1).padStart(3, "0")}`);
const MONTHS = monthRange("1960-01", "1972-12");

/** A synthetic parsed long-short file: P9's six exclusions, then 200 made-up predictors, with about 10% of months missing. */
function synthetic(seed: number): OsapLongShort {
  const u = rng(seed);
  const columns = new Map<string, Float64Array>();
  for (const name of [...P9_EXCLUDED, ...SYN]) columns.set(name, Float64Array.from(MONTHS, () => (u() < 0.1 ? NaN : (u() - 0.5) * 0.08)));
  return { months: [...MONTHS], columns };
}

/** Years from 1955 to 1974 (before, inside and after the calendar), one per member; a few are missing. */
const YEARS = new Map(SYN.filter((_, j) => j % 41 !== 7).map((id, j) => [id, 1955 + (j % 20)]));

const same = (a: number, b: number) => Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b));
const ids = (p: Panel) => p.members.map((m) => m.id);

test("each member carries its paper's year when SignalDoc.csv gives one; nothing else about the panel changes", () => {
  const parsed = synthetic(1);
  const plain = buildAnomalyPanelFrom(parsed, SOURCES);
  const dated = buildAnomalyPanelFrom(parsed, SOURCES, new Map(), YEARS);
  assert.deepEqual(ids(dated), ids(plain));
  assert.deepEqual(dated.months, plain.months);
  for (const [k, m] of dated.members.entries()) {
    assert.equal(m.publicationYear, YEARS.get(m.id), m.id);
    assert.equal("publicationYear" in m, YEARS.has(m.id), m.id);
    assert.equal("publicationYear" in plain.members[k], false);
    assert.deepEqual(m.excess, plain.members[k].excess, m.id);
    assert.deepEqual(m.inputs, {});
  }
  const { members: _a, ...restDated } = dated;
  const { members: _b, ...restPlain } = plain;
  assert.deepEqual(restDated, restPlain);
  // A year that is not an integer is kept as parsed (NaN); only the variant refuses it.
  const odd = buildAnomalyPanelFrom(parsed, SOURCES, new Map(), new Map([["Syn002", NaN]]));
  assert.ok(Number.isNaN(odd.members[1].publicationYear));
});

test("the quarantine digest, the holdout, the members and the arrays are unchanged by the years (A33 (g))", () => {
  const parsed = synthetic(2);
  const plain = buildAnomalyPanelFrom(parsed, SOURCES);
  const dated = buildAnomalyPanelFrom(parsed, SOURCES, new Map(), YEARS);
  const [qp, qd] = [quarantine(plain, "explore"), quarantine(dated, "explore")];
  assert.equal(qd.quarantineDigest, qp.quarantineDigest);
  assert.deepEqual(qd.heldOut, qp.heldOut);
  assert.equal(qd.readableFrom, qp.readableFrom);
  assert.deepEqual(ids(qd), ids(qp));
  qd.members.forEach((m, k) => {
    assert.deepEqual(m.excess, qp.members[k].excess, m.id);
    // The year survives the quarantine's copy, so the explore-mode panel can be blanked.
    assert.equal(m.publicationYear, YEARS.get(m.id), m.id);
  });
  const [ep, ed] = [explorePanel(plain), explorePanel(dated)];
  assert.equal(ed.quarantineDigest, ep.quarantineDigest);
  assert.equal(ed.explorationFrom, ep.explorationFrom);
  ed.members.forEach((m, k) => {
    assert.deepEqual(m.excess, ep.members[k].excess, m.id);
    assert.equal(m.publicationYear, YEARS.get(m.id), m.id);
  });

  // The digest P9's ledger lines record is a function of the member ids alone: rebuilt from the committed holdout
  // record with made-up arrays, with or without years, it is the same.
  const holdout = JSON.parse(readFileSync(path.join(ROOT, "research", "v2", "holdout.json"), "utf8")) as { panels: Record<string, { explore: string[]; heldOut: string[] }> };
  const all = [...holdout.panels.P9.explore, ...holdout.panels.P9.heldOut];
  const stub = (withYears: boolean): Panel => ({
    id: "P9",
    label: "stub",
    months: ["1964-01"],
    basis: "stub",
    sources: [],
    members: all.map((id, j) => ({ id, label: id, excess: new Float64Array([0.01]), inputs: {}, ...(withYears ? { publicationYear: 1970 + (j % 40) } : {}) })),
  });
  // Grid 2's P9 lines (A20) record P9's digest; later grids' lines are not this test's (grid 4's record the same one).
  const ledger = readFileSync(path.join(ROOT, "research", "v2", "trials.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { spec: { panel: string }; quarantineDigest: string; gridFile: string | null });
  const p9Lines = ledger.filter((t) => t.spec.panel === "P9" && t.gridFile === "research/v2/grid-2.json");
  assert.ok(p9Lines.length > 0);
  const p9Digests = new Set(p9Lines.map((t) => t.quarantineDigest));
  assert.equal(p9Digests.size, 1);
  for (const withYears of [false, true]) {
    const q = quarantine(stub(withYears), "explore");
    assert.deepEqual([...q.heldOut].sort(), [...holdout.panels.P9.heldOut].sort());
    assert.equal(q.quarantineDigest, [...p9Digests][0], `with years: ${withYears}`);
  }
});

test("the variant blanks exactly the months before January of each member's year, in every array, and nothing else", () => {
  const parsed = synthetic(3);
  const years = new Map(SYN.map((id, j) => [id, 1955 + (j % 21)]));
  const base = buildAnomalyPanelFrom(parsed, SOURCES, new Map(), years);
  // P9 has no inputs; give two members one, so the blanking of input arrays is checked too.
  base.members[0].inputs = { x: Float64Array.from(base.months, (_, k) => k / 100) };
  base.members[5].inputs = { x: Float64Array.from(base.months, (_, k) => -k / 100), y: new Float64Array(base.months.length).fill(0.5) };
  const p = explorePanel(base);
  const before = p.members.map((m) => [Float64Array.from(m.excess), Object.fromEntries(Object.entries(m.inputs).map(([k, v]) => [k, Float64Array.from(v)]))] as const);
  const b = blankBeforePublicationYear(p, 2026);
  // The same panel: months, members in order, digest, holdout and window.
  assert.deepEqual(b.months, p.months);
  assert.deepEqual(ids(b), ids(p));
  for (const k of ["id", "label", "basis", "sources", "averaged", "mode", "quarantineDigest", "heldOut", "readableFrom", "explorationFrom"] as const) assert.deepEqual(b[k], p[k], k);
  let blanked = 0;
  b.members.forEach((m, i) => {
    const y = p.members[i].publicationYear!;
    assert.equal(m.publicationYear, y);
    assert.equal(m.label, p.members[i].label);
    const arrays: [string, Float64Array, Float64Array][] = [["excess", m.excess, p.members[i].excess], ...Object.entries(m.inputs).map(([k, v]) => [k, v, p.members[i].inputs[k]] as [string, Float64Array, Float64Array])];
    assert.deepEqual(Object.keys(m.inputs), Object.keys(p.members[i].inputs));
    for (const [name, v, orig] of arrays) {
      assert.notEqual(v, orig, `${m.id} ${name} is a copy`);
      for (let k = 0; k < p.months.length; k++) {
        if (p.months[k] < `${y}-01`) {
          assert.ok(Number.isNaN(v[k]), `${m.id} ${name} ${p.months[k]} (year ${y}) is blanked`);
          if (!Number.isNaN(orig[k])) blanked++;
        } else assert.ok(same(v[k], orig[k]), `${m.id} ${name} ${p.months[k]} (year ${y}) is unchanged`);
      }
    }
  });
  assert.ok(blanked > 1000, `${blanked} readable values blanked`);
  // A member whose year is after the calendar is blank throughout; one whose year is before 1964 loses nothing readable.
  const late = b.members.find((m) => m.publicationYear! > 1972)!;
  assert.ok(late.excess.every((x) => Number.isNaN(x)));
  const early = b.members.findIndex((m) => m.publicationYear! < 1964);
  b.members[early].excess.forEach((x, k) => assert.ok(same(x, p.members[early].excess[k])));
  // The explore-mode panel itself is untouched.
  p.members.forEach((m, i) => {
    assert.deepEqual(m.excess, before[i][0]);
    assert.deepEqual(m.inputs, before[i][1]);
  });
});

test("the variant refuses, naming each member, when a year is missing, not an integer or outside 1900 to the current year", () => {
  const parsed = synthetic(4);
  const years = new Map(SYN.map((id) => [id, 1966]));
  years.delete("Syn003");
  years.set("Syn004", NaN);
  years.set("Syn005", 1899);
  years.set("Syn006", 2027);
  const p = explorePanel(buildAnomalyPanelFrom(parsed, SOURCES, new Map(), years));
  const kept = new Set(ids(p));
  const named = ["Syn003 (missing)", "Syn004 (not an integer)", "Syn005 (1899 is outside 1900 to 2026)", "Syn006 (2027 is outside 1900 to 2026)"].filter((x) => kept.has(x.split(" ")[0]));
  assert.ok(named.length >= 2, "some of the four are explored members");
  assert.throws(
    () => blankBeforePublicationYear(p, 2026),
    (e: Error) => {
      assert.match(e.message, /^P9: the publication-year variant \(amendments A17 and A33 \(g\)\) needs each member's publication year from SignalDoc\.csv's Year column; this lab accepts an integer from 1900 to 2026 \(the protocol names no range\); refused, /);
      assert.ok(e.message.includes(`${named.length} of ${p.members.length} members have no valid year: ${named.join(", ")}`), e.message);
      return true;
    },
  );
  // 2027 is valid a year later, and a panel without years refuses every member.
  const fixed = new Map(SYN.map((id) => [id, id === "Syn006" ? 2027 : 1966]));
  blankBeforePublicationYear(explorePanel(buildAnomalyPanelFrom(parsed, SOURCES, new Map(), fixed)), 2027);
  assert.throws(() => blankBeforePublicationYear(p, 2026.5), /current year must be an integer/);
  const none = explorePanel(buildAnomalyPanelFrom(parsed, SOURCES));
  assert.throws(() => blankBeforePublicationYear(none, 2026), new RegExp(`${none.members.length} of ${none.members.length} members have no valid year: ${none.members[0].id} \\(missing\\)`));
  assert.ok(isHeldOut("P9", SYN.find((id) => !kept.has(id))!));
});

test("P9 from the cache carries SignalDoc.csv's years, and its variant refuses a member without one", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2p9-years-"));
  const sb = { cacheDir: path.join(dir, "cache"), manifestFile: path.join(dir, "research", "manifest.json") };
  // The full-width fixture (anomalies.test.ts): P9's six exclusions, then Syn001 .. Syn194; rows 1963-12 .. 1964-03.
  const FULL = readFileSync(path.join(ROOT, "scripts", "fixtures", "v2", "osap", "ls-wide-200.parquet"));
  const DOC = ["Acronym,LongDescription,Year,Return", "Syn001,First synthetic signal,1964,9.9", "Syn002,Second,,9.9", "Syn003,Third,n/a,9.9", "Size,Size,1981,9.9", ...SYN.slice(3, 194).map((id) => `${id},x,1960,9.9`)].join("\n");
  await fetchOsap({ ...sb, fetcher: async (url: string) => (url === OSAP_LS_URL ? FULL : Buffer.from(DOC)) }, 0);
  const p = await buildAnomalyPanel(sb);
  assert.equal(p.members.length, 194);
  assert.equal(p.members[0].publicationYear, 1964);
  assert.equal("publicationYear" in p.members[1], false);
  assert.ok(Number.isNaN(p.members[2].publicationYear));
  assert.ok(p.members.slice(3).every((m) => m.publicationYear === 1960));
  assert.equal(p.members[0].label, "Syn001: First synthetic signal");
  assert.throws(() => blankBeforePublicationYear(p, 2026), /2 of 194 members have no valid year: Syn002 \(missing\), Syn003 \(not an integer\)/);
});
