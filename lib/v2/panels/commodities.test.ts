import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fetchWorldBank, WB_GROUP_KEYS, WB_LICENCE, WB_PAGE_URL, type WbGroup, type WorldBankIndices } from "../../../scripts/v2/sources/worldbank.ts";
import { quarantine, TIME_HOLDOUT_BEFORE } from "../quarantine.ts";
import { buildCommodityPanel, commodityPanelFrom, FRENCH_RF_SOURCE, P6_BASIS, P6_MEMBERS, spotReturns, type RiskFree } from "./commodities.ts";

// Synthetic data only. Months from a start, consecutive.
const monthsFrom = (y: number, m: number, n: number) =>
  Array.from({ length: n }, (_, k) => {
    const t = y * 12 + (m - 1) + k;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
  });

/** Parsed indices for every World Bank group: level(g, k) = 100·(1 + 0.01·(g + 1))^k, with chosen cells blank. */
function indices(months: string[], blank: [WbGroup, number][] = []): WorldBankIndices {
  const index = Object.fromEntries(WB_GROUP_KEYS.map((key, g) => [key, Float64Array.from(months, (_, k) => 100 * (1 + 0.01 * (g + 1)) ** k)])) as Record<WbGroup, Float64Array>;
  for (const [key, k] of blank) index[key][k] = NaN;
  return { months, index, updated: null };
}
const growth = (key: WbGroup) => 0.01 * (WB_GROUP_KEYS.indexOf(key) + 1);

const close = (a: number, b: number, eps = 1e-12) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

test("the spot return is the log change converted to a simple return, which is the price ratio less one", () => {
  const r = spotReturns([100, 110, NaN, 121, 133.1, 0, 50]);
  assert.ok(Number.isNaN(r[0]));
  close(r[1], 0.1);
  assert.ok(Number.isNaN(r[2]) && Number.isNaN(r[3]), "a blank level leaves both months that touch it blank");
  close(r[4], 0.1);
  assert.ok(Number.isNaN(r[5]) && Number.isNaN(r[6]), "a non-positive level has no log");
  const levels = [57.3, 61.9, 44.2, 80.05, 80.05];
  const rs = spotReturns(levels);
  for (let k = 1; k < levels.length; k++) {
    close(rs[k], levels[k] / levels[k - 1] - 1);
    close(Math.log1p(rs[k]), Math.log(levels[k]) - Math.log(levels[k - 1]));
  }
});

test("P6 has the protocol's five members, each month's excess the spot return less that month's T-bill return", () => {
  const months = monthsFrom(1990, 11, 6);
  const rf = { start: "1990-01", values: Array.from({ length: 24 }, (_, k) => 0.001 * (k + 1)) };
  const p = commodityPanelFrom(indices(months), rf, [FRENCH_RF_SOURCE]);
  assert.equal(p.id, "P6");
  assert.deepEqual(
    p.members.map((m) => m.id),
    ["energy", "agriculture", "fertilizers", "base_metals", "precious_metals"],
  );
  assert.deepEqual(p.members.map((m) => m.id), P6_MEMBERS.map((m) => m.id));
  // The first month has no return, so the calendar starts a month in.
  assert.deepEqual(p.months, months.slice(1));
  for (const m of p.members) {
    assert.equal(m.excess.length, p.months.length);
    assert.deepEqual(m.inputs, {});
    p.months.forEach((month, k) => {
      const rfK = rf.values[12 * (Number(month.slice(0, 4)) - 1990) + Number(month.slice(5, 7)) - 1];
      close(m.excess[k], growth(m.id as WbGroup) - rfK);
    });
  }
  assert.equal(p.basis, P6_BASIS);
  assert.match(p.basis, /without roll yield/);
  assert.match(p.basis, /T-bill/);
  assert.deepEqual(p.sources, [FRENCH_RF_SOURCE]);
});

test("the T-bill return may come as a month map or a monthly series, with the same panel", () => {
  const months = monthsFrom(2000, 1, 5);
  const values = [0.002, 0.0021, 0.0022, 0.0023, 0.0024];
  const asSeries: RiskFree = { start: "2000-01", values: Float64Array.from(values) };
  const asMap: RiskFree = new Map(months.map((m, k) => [m, values[k]]));
  const a = commodityPanelFrom(indices(months), asSeries, []);
  const b = commodityPanelFrom(indices(months), asMap, []);
  assert.deepEqual(a.months, b.months);
  a.members.forEach((m, j) => assert.deepEqual(Array.from(m.excess), Array.from(b.members[j].excess)));
});

test("a missing T-bill rate or index level blanks only the months it touches; months with nothing are trimmed from both ends", () => {
  const months = monthsFrom(1999, 1, 10);
  // RF known for 1999-01 .. 1999-08 except 1999-05; the last two index months have no T-bill rate yet.
  const rf = new Map(months.slice(0, 8).filter((m) => m !== "1999-05").map((m) => [m, 0.004]));
  const p = commodityPanelFrom(indices(months, [["fertilizers", 3]]), rf, []);
  assert.deepEqual(p.months, months.slice(1, 8));
  const at = (id: string, m: string) => p.members.find((x) => x.id === id)!.excess[p.months.indexOf(m)];
  for (const id of P6_MEMBERS.map((x) => x.id)) assert.ok(Number.isNaN(at(id, "1999-05")), `${id} without RF`);
  assert.ok(Number.isNaN(at("fertilizers", "1999-04")) && Number.isNaN(at("fertilizers", "1999-05")));
  close(at("fertilizers", "1999-06"), growth("fertilizers") - 0.004);
  close(at("energy", "1999-04"), growth("energy") - 0.004);
  // A group outside P6 may be blank without effect.
  assert.doesNotThrow(() => commodityPanelFrom(indices(months, [["beverages", 2]]), rf, []));
});

test("a T-bill return in percent, no overlap, or an index that does not span the months is refused", () => {
  const months = monthsFrom(2001, 1, 4);
  assert.throws(() => commodityPanelFrom(indices(months), new Map([["2001-02", 0.42]]), []), /not a decimal/);
  assert.throws(() => commodityPanelFrom(indices(months), new Map([["1990-01", 0.004]]), []), /no month has both/);
  const short = indices(months);
  short.index.energy = short.index.energy.slice(0, 2);
  assert.throws(() => commodityPanelFrom(short, new Map(months.map((m) => [m, 0.001])), []), /energy does not span/);
});

test("P6 has no member holdout: the quarantine keeps all five members and blanks only months before the time holdout", () => {
  const months = monthsFrom(1962, 1, 36);
  const p = commodityPanelFrom(indices(months), new Map(months.map((m) => [m, 0.003])), []);
  const q = quarantine(p);
  assert.deepEqual(q.heldOut, []);
  assert.equal(q.members.length, 5);
  const k0 = q.months.indexOf(TIME_HOLDOUT_BEFORE);
  for (const m of q.members) {
    assert.ok(Number.isNaN(m.excess[k0 - 1]));
    assert.ok(Number.isFinite(m.excess[k0]));
  }
});

test("buildCommodityPanel reads the cached workbook and names the manifest's World Bank URL and the T-bill source", async () => {
  // Fill a sandbox cache from the synthetic workbook, through the real fetch path with a fake fetcher.
  const dir = mkdtempSync(path.join(tmpdir(), "v2p6-"));
  const sb = { cacheDir: path.join(dir, "cache"), manifestFile: path.join(dir, "manifest.json") };
  const url = "https://thedocs.worldbank.org/en/doc/x-0050012026/related/CMO-Historical-Data-Monthly.xlsx";
  const fixture = readFileSync(path.join(import.meta.dirname, "..", "..", "..", "scripts", "fixtures", "v2", "worldbank", "monthly-indices.xlsx"));
  await fetchWorldBank({ ...sb, fetcher: async (u) => (u === WB_PAGE_URL ? Buffer.from(`<a href="${url}">`) : fixture) }, 0);

  // Fixture levels: 10·col + k + 0.25 from 1960-01 (energy col 2, blank at k = 2; fertilizers col 13, blank at k = 4).
  const rf = { start: "1960-01", values: Array.from({ length: 14 }, () => 0.0025) };
  const rfSource = { name: "french/test.zip", url: "https://example.org/rf", licence: "test" };
  const p = buildCommodityPanel(rf, { ...sb, rfSource });
  assert.deepEqual(p.sources, [{ name: "worldbank/CMO-Historical-Data-Monthly.xlsx", url, licence: WB_LICENCE }, rfSource]);
  assert.equal(p.months[0], "1960-02");
  assert.equal(p.months[p.months.length - 1], "1961-02");
  const energy = p.members.find((m) => m.id === "energy")!.excess;
  close(energy[0], (21.25 / 20.25 - 1) - 0.0025);
  assert.ok(Number.isNaN(energy[1]) && Number.isNaN(energy[2]));
  close(energy[3], (24.25 / 23.25 - 1) - 0.0025);
  const fert = p.members.find((m) => m.id === "fertilizers")!.excess;
  assert.ok(Number.isNaN(fert[3]) && Number.isNaN(fert[4]));
  close(fert[5], (136.25 / 135.25 - 1) - 0.0025);
  // With no rfSource the French RF line is used.
  assert.deepEqual(buildCommodityPanel(rf, sb).sources[1], FRENCH_RF_SOURCE);
});
