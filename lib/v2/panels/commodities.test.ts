import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fetchWorldBank, WB_GROUP_KEYS, WB_LICENCE, WB_PAGE_URL, type WbGroup, type WorldBankIndices } from "../../../scripts/v2/sources/worldbank.ts";
import { quarantine, TIME_HOLDOUT_BEFORE } from "../quarantine.ts";
import { buildCommodityPanel, commodityPanelFrom, FRENCH_RF_SOURCE, P6_BASIS, P6_MEMBERS, P8_BASIS, P8_MEMBERS, singleCommodityPanelFrom, spotReturns, type RiskFree } from "./commodities.ts";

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

// ---------------------------------------------------------------------------
// P8 (amendment A17)
// ---------------------------------------------------------------------------

/** Synthetic Monthly Prices for every P8 series: price(j, k) = 10·(j + 1)·(1 + 0.002·(j + 1))^k, plus the Index Weights names. */
function prices(months: string[]) {
  const map = new Map<string, Float64Array>();
  P8_MEMBERS.forEach(({ series }, j) => map.set(series, Float64Array.from(months, (_, k) => 10 * (j + 1) * (1 + 0.002 * (j + 1)) ** k)));
  map.set("crude oil, brent", Float64Array.from(months, () => 1));
  return { months, prices: map, weightNames: ["energy", ...P8_MEMBERS.map((m) => m.weight)] };
}

test("P8: one series per commodity the World Bank's indices weight, 40 members with unique ids", () => {
  assert.equal(P8_MEMBERS.length, 40);
  assert.equal(new Set(P8_MEMBERS.map((m) => m.id)).size, 40);
  assert.equal(new Set(P8_MEMBERS.map((m) => m.series)).size, 40);
  const pick = (id: string) => P8_MEMBERS.find((m) => m.id === id)?.series;
  assert.equal(pick("crude_oil"), "crude oil, average", "the World Bank composite where there is one");
  assert.equal(pick("natural_gas"), "natural gas index");
  assert.equal(pick("tea"), "tea, avg 3 auctions");
  assert.equal(pick("sugar"), "sugar, world", "the free-market sugar price");
  assert.equal(pick("wheat"), "wheat, us hrw", "the longest-running grade");
});

test("P8: price change less the T-bill, every member from the sheet, averaged (amendment A1), extra sheet series ignored", () => {
  const months = monthsFrom(2010, 1, 6);
  const rf: RiskFree = new Map(months.map((m) => [m, 0.001]));
  const p = singleCommodityPanelFrom(prices(months), rf, [FRENCH_RF_SOURCE]);
  assert.equal(p.id, "P8");
  assert.equal(p.averaged, true);
  assert.deepEqual(p.members.map((m) => m.id), P8_MEMBERS.map((m) => m.id));
  assert.deepEqual(p.months, months.slice(1), "the calendar starts at the first month with a return");
  P8_MEMBERS.forEach((_, j) => {
    for (let k = 0; k < p.months.length; k++) close(p.members[j].excess[k], 0.002 * (j + 1) - 0.001, 1e-12);
  });
  assert.equal(p.basis, P8_BASIS);
});

test("P8 reads iron ore from 2006-01 and chicken from 1980-01, the months the Description sheet starts calling them market prices", () => {
  assert.equal(P8_MEMBERS.find((m) => m.id === "iron_ore")?.from, "2006-01");
  assert.equal(P8_MEMBERS.find((m) => m.id === "chicken")?.from, "1980-01");
  assert.deepEqual(P8_MEMBERS.filter((m) => m.from).map((m) => m.id), ["chicken", "iron_ore"]);
  const months = monthsFrom(1979, 10, 6);
  const rf: RiskFree = new Map(months.map((m) => [m, 0]));
  const p = singleCommodityPanelFrom(prices(months), rf, []);
  const chicken = p.members.find((m) => m.id === "chicken")!;
  const k = (m: string) => p.months.indexOf(m);
  assert.ok(Number.isNaN(chicken.excess[k("1979-12")]) && Number.isNaN(chicken.excess[k("1980-01")]), "no return before or into the first market-price month");
  assert.ok(Number.isFinite(chicken.excess[k("1980-02")]));
  assert.ok(Number.isFinite(p.members.find((m) => m.id === "beef")!.excess[k("1979-12")]), "other members are untouched");
  const late = monthsFrom(2005, 11, 4);
  const q = singleCommodityPanelFrom(prices(late), new Map(late.map((m) => [m, 0])), []);
  const ore = q.members.find((m) => m.id === "iron_ore")!;
  assert.deepEqual([...ore.excess].map(Number.isFinite), [false, false, true], "first iron ore return 2006-02");
});

test("P8 fails loudly when a member's series or Index Weights name is missing, and keeps a stopped series missing", () => {
  const months = monthsFrom(1990, 1, 6);
  const rf: RiskFree = new Map(months.map((m) => [m, 0]));
  const noSeries = prices(months);
  noSeries.prices.delete("sugar, world");
  assert.throws(() => singleCommodityPanelFrom(noSeries, rf, []), /no Monthly Prices series "sugar, world"/);
  const noWeight = prices(months);
  noWeight.weightNames = noWeight.weightNames.filter((w) => w !== "tea");
  assert.throws(() => singleCommodityPanelFrom(noWeight, rf, []), /"tea" is not a commodity in the Index Weights sheet/);
  const stopped = prices(months);
  stopped.prices.get("barley")!.fill(NaN, 3);
  const p = singleCommodityPanelFrom(stopped, rf, []);
  const barley = p.members.find((m) => m.id === "barley")!;
  assert.ok(Number.isFinite(barley.excess[1]) && Number.isNaN(barley.excess[2]) && Number.isNaN(barley.excess[4]), "a series that stops leaves its months missing");
});

test("the quarantine holds out P8 members by the A17 rule", () => {
  const months = monthsFrom(1960, 1, 60);
  const p = singleCommodityPanelFrom(prices(months), new Map(months.map((m) => [m, 0])), []);
  const q = quarantine(p);
  assert.ok(q.heldOut.length > 5 && q.members.length > 5);
  assert.equal(q.heldOut.length + q.members.length, 40);
  for (const m of q.members) assert.ok(m.excess.slice(0, p.months.indexOf(TIME_HOLDOUT_BEFORE)).every(Number.isNaN), "nothing before the time holdout");
});
