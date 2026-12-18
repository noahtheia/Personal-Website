import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  accrueFees,
  accruedInterest,
  companyName,
  estimateNav,
  estimateOn,
  gainsAtFiling,
  groupPositions,
  lastChange,
  managementRate,
  moveHolding,
  navHistory,
  nextFiling,
  premium,
  proxyDrift,
  roundMove,
  runningCosts,
  securityClass,
  sourceMove,
  trackingChecks,
  valueAt,
  type NavFees,
  type NavFund,
  type NavFundHoldings,
  type NavFundPrices,
  type NavPosition,
  type NavQuarter,
  type SecondarySource,
  type Series,
} from "./nav-tracker.ts";

const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

const fund: NavFund = {
  slug: "test",
  name: "Test Ventures Fund",
  shortName: "Test",
  ticker: "TST",
  exchange: "NYSE",
  description: "A test fund.",
  quoteSymbol: "TST",
  cik: "1",
  adviser: "Adviser",
  listedOn: "2026-01-02",
  ipoPrice: 10,
  fundUrl: "https://example.com",
  historyStart: "2026-01-01",
  holdingsForm: "NPORT-P",
  fiscalYearEnd: "03-31",
  // 3.65% a year: a cent a day on $100.
  fees: { management: { rate: 0.0365 }, other: {}, basis: "test" },
  proxy: { symbol: "^IDX", label: "Index" },
  issuers: [
    { key: "cash", name: "Cash", match: ["Money Market"], cash: true },
    { key: "alpha", name: "Alpha", match: ["Alpha"], forge: "alpha_stock", clarity: "alpha-stock" },
    { key: "beta", name: "Beta", match: ["Beta"], forge: "beta_stock", clarity: "beta-stock" },
    { key: "gamma", name: "Gamma", match: ["Gamma"], listed: "GMMA" },
  ],
};

const pos = (name: string, value: number, shares = value / 10, pct = value / 10): NavPosition => ({
  name,
  shares,
  units: "NS",
  value,
  pct,
  assetCat: "EP",
  level: 3,
  restricted: true,
});

// Net assets 1,000: cash 400, Alpha 300 in two classes, Beta 200, Gamma 100, other net assets 0.
const quarter = (asOf: string, extra: Partial<NavQuarter> = {}): NavQuarter => ({
  asOf,
  form: "NPORT-P",
  accession: `acc-${asOf}`,
  filed: "2026-05-29",
  url: "",
  netAssets: 1000,
  totalAssets: 1010,
  totalLiabilities: 10,
  sharesOutstanding: 100,
  sharesSource: "test",
  navPerShare: 10,
  navReported: true,
  positions: [
    pos("Government Money Market Fund", 400),
    pos("Alpha Inc. (Series A Preferred Stock)", 200),
    pos("Alpha Inc. (Class B Common Stock)", 100),
    pos("Beta Corp. (Series C Preferred Stock)", 200),
    pos("Gamma Holdings (Class A Common Stock)", 100, 10),
  ],
  ...extra,
});

const src = (points: Series, rounds: SecondarySource["rounds"] = []): SecondarySource => ({
  url: "",
  price: points.length ? points[points.length - 1][1] : null,
  asOf: points.length ? points[points.length - 1][0] : null,
  points,
  rounds,
  roundDates: "day",
  retrievedAt: "",
});

const prices = (over: Partial<NavFundPrices> = {}): NavFundPrices => ({
  retrievedAt: "",
  since: "2026-01-01",
  market: { symbol: "TST", currency: "USD", retrievedAt: "", closes: [["2026-03-31", 9], ["2026-04-01", 9.5], ["2026-04-02", 8]] },
  bills: { symbol: "^IRX", currency: "USD", retrievedAt: "", closes: [["2026-01-01", 3.65]] },
  proxy: {
    symbol: "^IDX",
    currency: "USD",
    retrievedAt: "",
    closes: [["2026-03-31", 100], ["2026-04-01", 102], ["2026-04-02", 110], ["2026-04-10", 121], ["2026-04-30", 100], ["2026-05-01", 105]],
  },
  listed: { gamma: { symbol: "GMMA", currency: "USD", retrievedAt: "", closes: [["2026-03-31", 10], ["2026-04-02", 12]] } },
  secondary: {
    alpha: {
      forge: src([["2026-03-30", 100], ["2026-04-02", 110]]),
      clarity: src([["2026-03-31", 50], ["2026-04-02", 60]]),
    },
    beta: {
      forge: src([]),
      clarity: src([], [
        { date: "2026-02-28", round: "Series C", pps: 20, postMoney: null },
        { date: "2026-04-30", round: "Series D", pps: 30, postMoney: null },
      ]),
    },
  },
  ...over,
});

describe("series", () => {
  const s: Series = [["2026-01-01", 1], ["2026-01-05", 2], ["2026-01-09", 2], ["2026-01-12", 2]];
  it("carries the last value forward and is null before the first", () => {
    assert.equal(valueAt(s, "2026-01-07"), 2);
    assert.equal(valueAt(s, "2026-01-05"), 2);
    assert.equal(valueAt(s, "2025-12-31"), null);
  });
  it("finds when a price last moved", () => {
    assert.equal(lastChange(s, "2026-01-30"), "2026-01-05");
    assert.equal(lastChange(s, "2026-01-02"), "2026-01-01");
  });
  it("reads the share class off a filed name", () => {
    assert.equal(securityClass("Databricks, Inc. (Series K Preferred Stock)"), "Series K Preferred Stock");
    assert.equal(securityClass("Plain name"), "Plain name");
  });
});

describe("secondary prices", () => {
  it("measures the change from the filing date, carrying the earlier print to it", () => {
    const m = sourceMove(src([["2026-03-30", 100], ["2026-04-02", 110]]), "2026-03-31", "2026-04-02", "forge");
    assert.ok(!("reason" in m) && close(m.change, 0.1) && m.from === 100);
  });
  it("skips a price that starts after the filing, and one that has stopped moving", () => {
    assert.deepEqual(sourceMove(src([["2026-04-01", 5]]), "2026-03-31", "2026-04-02", "forge"), { reason: "No price on 2026-03-31" });
    const flat = src([["2026-01-01", 5], ["2026-12-01", 5]]);
    assert.deepEqual(sourceMove(flat, "2026-09-30", "2026-12-01", "clarity"), { reason: "Unchanged since at least 2026-01-01" });
    const stopped = src([["2026-01-01", 4], ["2026-02-10", 5], ["2026-12-01", 5]]);
    assert.deepEqual(sourceMove(stopped, "2026-09-30", "2026-12-01", "forge"), { reason: "Unchanged since 2026-02-10" });
    assert.deepEqual(sourceMove(src([]), "2026-03-31", "2026-04-02", "forge"), { reason: "No public price" });
  });
  it("moves with the latest priced round, from the first source with a round by the filing", () => {
    const r = roundMove(prices().secondary.beta, "2026-03-31", "2026-05-01");
    assert.ok(r && r.source === "clarity" && close(r.change, 0.5));
    assert.equal(roundMove(prices().secondary.beta, "2026-01-31", "2026-05-01"), null);
  });
});

describe("holdings", () => {
  const q = quarter("2026-03-31");
  const groups = groupPositions(fund, q);
  const g = (key: string) => groups.find((x) => x.key === key)!;

  it("groups share classes by company, largest first", () => {
    assert.deepEqual(groups.map((x) => x.key), ["cash", "alpha", "beta", "gamma"]);
    assert.equal(g("alpha").positions.length, 2);
  });

  it("averages the venues' changes in the blend, and prefers one venue otherwise", () => {
    const blend = moveHolding(fund, prices(), g("alpha"), q, "2026-04-02", "blend");
    assert.equal(blend.method, "secondary");
    // Forge +10%, Clarity +20%: +15% on 300.
    assert.ok(close(blend.factor, 1.15) && close(blend.value, 345));
    assert.ok(close(moveHolding(fund, prices(), g("alpha"), q, "2026-04-02", "forge").factor, 1.1));
    assert.ok(close(moveHolding(fund, prices(), g("alpha"), q, "2026-04-02", "clarity").factor, 1.2));
  });

  it("falls back to the next venue, then to the last round, then to the fund's mark", () => {
    const p = prices({ secondary: { ...prices().secondary, alpha: { clarity: src([["2026-03-31", 50], ["2026-04-02", 60]]) } } });
    assert.ok(close(moveHolding(fund, p, g("alpha"), q, "2026-04-02", "forge").factor, 1.2));
    const beta = moveHolding(fund, prices(), g("beta"), q, "2026-05-01", "blend");
    assert.equal(beta.method, "round");
    assert.ok(close(beta.value, 300));
    assert.deepEqual(beta.skipped.map((s) => s.source), ["forge", "clarity"]);
    assert.equal(moveHolding(fund, prices(), g("beta"), q, "2026-04-02", "blend").factor, 1);
    const none = prices({ secondary: {} });
    const mark = moveHolding(fund, none, g("beta"), q, "2026-05-01", "blend");
    assert.ok(mark.method === "mark" && mark.value === 200);
  });

  it("uses the exchange price for a listed holding, and values shares held when it listed after the filing", () => {
    const listed = moveHolding(fund, prices(), g("gamma"), q, "2026-04-02", "rounds");
    assert.ok(listed.method === "listed" && close(listed.value, 120));
    const later = prices({ listed: { gamma: { symbol: "GMMA", currency: "USD", retrievedAt: "", closes: [["2026-04-02", 12]] } } });
    // 10 shares at 12.
    assert.ok(close(moveHolding(fund, later, g("gamma"), q, "2026-04-02", "blend").value, 120));
  });

  it("carries a holding the fund list does not know at its mark", () => {
    const odd = quarter("2026-03-31", { positions: [...q.positions, pos("Unknown Co (Series A)", 50)] });
    const u = groupPositions(fund, odd).find((x) => x.key.startsWith("unmapped:"))!;
    const m = moveHolding(fund, prices(), u, odd, "2026-04-02", "blend");
    assert.ok(m.method === "mark" && m.value === 50 && m.name === "Unknown Co");
  });

  it("names a company without its share class, keeping a d/b/a", () => {
    assert.equal(companyName("Limrun, Inc. (Series Seed Preferred Stock)"), "Limrun, Inc.");
    assert.equal(companyName("Carnot AI, Inc. (d/b/a Jinba) (SAFE)"), "Carnot AI, Inc. (d/b/a Jinba)");
    assert.equal(companyName("Carnot AI, Inc. (d/b/a Jinba)"), "Carnot AI, Inc. (d/b/a Jinba)");
    // Two share classes of one unlisted company are one holding.
    const two = quarter("2026-03-31", { positions: [pos("Limrun, Inc. (Series Seed Preferred Stock)", 10), pos("Limrun, Inc. (Series Seed-7 Preferred Stock)", 20)] });
    const groups = groupPositions(fund, two);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].positions.length, 2);
  });
});

describe("proxy drift between prints", () => {
  const q = quarter("2026-03-31");
  const groups = groupPositions(fund, q);
  const g = (key: string) => groups.find((x) => x.key === key)!;
  const idx = prices().proxy!.closes;

  it("measures the index from a day to another, beta applied, and nothing over no time", () => {
    assert.ok(close(proxyDrift(idx, 1, "2026-04-02", "2026-04-10")!.change, 0.1));
    assert.ok(close(proxyDrift(idx, 0.5, "2026-04-02", "2026-04-10")!.change, 0.05));
    // Carries the last close over days without one.
    assert.ok(close(proxyDrift(idx, 1, "2026-04-05", "2026-04-12")!.change, 0.1));
    assert.equal(proxyDrift(idx, 1, "2026-04-10", "2026-04-10"), null);
    assert.equal(proxyDrift(undefined, 1, "2026-04-02", "2026-04-10"), null);
  });

  it("drifts each secondary price from its last print, leaving the printed change alone", () => {
    // Both venues last moved on 2 Apr; the index is +10% since: (1.10 × 1.10 + 1.20 × 1.10) / 2.
    const m = moveHolding(fund, prices(), g("alpha"), q, "2026-04-10", "blend", "proxy");
    assert.ok(close(m.factor, 1.265) && close(m.value, 379.5));
    assert.ok(close(m.driftValue, 300 * (1.265 - 1.15)));
    assert.ok(m.sources.every((s) => s.printed === "2026-04-02" && s.drift?.since === "2026-04-02"));
    // Holding the last price ignores the index.
    const hold = moveHolding(fund, prices(), g("alpha"), q, "2026-04-10", "blend", "hold");
    assert.ok(close(hold.factor, 1.15) && hold.driftValue === 0 && hold.sources.every((s) => s.drift === null));
  });

  it("drifts from the filing when the last print is older", () => {
    const p = prices({ secondary: { alpha: { forge: src([["2026-03-30", 100], ["2026-04-10", 100]]) } } });
    const m = moveHolding(fund, p, g("alpha"), q, "2026-04-10", "forge", "proxy");
    assert.equal(m.sources[0].printed, "2026-03-30");
    assert.equal(m.sources[0].drift?.since, "2026-03-31");
    assert.ok(close(m.factor, 1.21));
  });

  it("drifts a round from its date and a fund mark from the filing; listed holdings and cash do not drift", () => {
    // Series D on 30 Apr at +50%; the index is +5% since.
    const round = moveHolding(fund, prices(), g("beta"), q, "2026-05-01", "blend", "proxy");
    assert.ok(round.method === "round" && round.drift?.since === "2026-04-30" && close(round.value, 200 * 1.5 * 1.05));
    assert.ok(close(round.driftValue, 200 * 1.5 * 0.05));
    const mark = moveHolding(fund, prices({ secondary: {} }), g("beta"), q, "2026-05-01", "blend", "proxy");
    assert.ok(mark.method === "mark" && mark.drift?.since === "2026-03-31" && close(mark.value, 210));
    const half = moveHolding({ ...fund, proxy: { ...fund.proxy!, beta: 0.5 } }, prices({ secondary: {} }), g("beta"), q, "2026-05-01", "blend", "proxy");
    assert.ok(close(half.value, 205));
    assert.ok(close(moveHolding(fund, prices(), g("gamma"), q, "2026-04-02", "blend", "proxy").value, 120));
    assert.equal(moveHolding(fund, prices(), g("cash"), q, "2026-04-10", "blend", "proxy").value, 400);
  });

  it("adds the drift to the NAV, and changes nothing without the index's closes", () => {
    const e = estimateNav(fund, prices(), q, "2026-04-10", "blend", "proxy");
    const hold = estimateNav(fund, prices(), q, "2026-04-10", "blend", "hold");
    // Before fees the difference is the drift; the management fee then charges a little more on the larger estimate.
    assert.ok(close((e.beforeFees - hold.beforeFees) * 100, e.drift) && e.drift > 0);
    assert.ok(e.fees.management > hold.fees.management);
    const none = estimateNav(fund, prices({ proxy: undefined }), q, "2026-04-10", "blend", "proxy");
    assert.ok(close(none.netAssets, hold.netAssets) && none.drift === 0);
  });
});

describe("fees", () => {
  const fees: NavFees = {
    management: { rate: 0.02, from: "2026-08-14", steps: [{ until: "2026-09-09", rate: 0.01 }] },
    other: { perYear: 365_000, rate: 0.00365 },
    incentive: { rate: 0.2 },
    basis: "test",
  };

  it("charges the management fee from its start, at a reduced rate through a step's date", () => {
    assert.equal(managementRate(fees, "2026-08-13"), 0);
    assert.equal(managementRate(fees, "2026-08-14"), 0.01);
    assert.equal(managementRate(fees, "2026-09-09"), 0.01);
    assert.equal(managementRate(fees, "2026-09-10"), 0.02);
  });

  it("accrues each day at that day's rate, other expenses by the year and on net assets", () => {
    // 12 and 13 August before the start, then 14 to 17 August at the reduced 1%.
    const f = accrueFees(fees, "2026-08-12", "2026-08-18", 36_500, 0, 0);
    assert.ok(close(f.management, ((0.01 * 4) / 365) * 36_500));
    const g = accrueFees(fees, "2026-09-08", "2026-09-12", 36_500, 0, 0);
    assert.ok(close(g.management, ((0.01 * 2 + 0.02 * 2) / 365) * 36_500));
    // Other: $1,000 a day plus 0.365% a year (a hundredth of a percent a day) on 36,500.
    assert.ok(close(g.other, 4 * 1000 + 4 * 0.00001 * 36_500));
    assert.ok(close(g.total, g.management + g.other + g.incentive));
  });

  it("accrues the incentive fee on gains above cost, and releases it as they fall back", () => {
    // From 1,000 of gains to 1,500: 20% of the 500 added.
    assert.ok(close(accrueFees(fees, "2026-10-01", "2026-10-01", 0, 1000, 500).incentive, 100));
    // Back below cost: the 200 accrued on the 1,000 is released.
    assert.ok(close(accrueFees(fees, "2026-10-01", "2026-10-01", 0, 1000, -1500).incentive, -200));
    // Starting below cost, only the gain above cost counts.
    assert.ok(close(accrueFees(fees, "2026-10-01", "2026-10-01", 0, -300, 500).incentive, 40));
    assert.equal(accrueFees({ ...fees, incentive: undefined }, "2026-10-01", "2026-10-01", 0, 1000, 500).incentive, 0);
  });

  it("reads the gains behind the incentive fee off the filing", () => {
    const q = quarter("2026-09-30", { unrealized: 209_076, incentiveAccrued: 41_815.2 });
    assert.ok(close(gainsAtFiling(fees, q), 209_076));
    // With nothing accrued (gains at or below cost), the unrealized gain or loss itself.
    assert.equal(gainsAtFiling(fees, quarter("2026-09-30", { unrealized: -5000, incentiveAccrued: 0 })), -5000);
  });

  it("charges a fund with an incentive fee 20% of its holdings' gains", () => {
    const withFee: NavFund = { ...fund, fees: { management: { rate: 0 }, other: {}, incentive: { rate: 0.2 }, basis: "" } };
    const q = quarter("2026-03-31", { unrealized: 0 });
    const e = estimateNav(withFee, prices(), q, "2026-04-02", "blend");
    // Alpha +45 and Gamma +20 above the filing: 20% of 65 is set aside.
    assert.ok(close(e.fees.incentive, 13));
    assert.ok(close(e.beforeFees * 100 - e.netAssets, 13));
  });

  it("states the yearly cost at a day's rates", () => {
    const c = runningCosts(fees, "2026-12-18", 1_000_000);
    assert.ok(close(c.management, 20_000) && close(c.other, 365_000 + 3650) && close(c.rate, (20_000 + 368_650) / 1_000_000));
  });

  it("knows when the next schedule of investments is due", () => {
    assert.deepEqual(nextFiling(fund, "2026-09-30"), { quarter: "2026-12-31", due: "2027-03-01", form: "NPORT-P" });
    const bdc: NavFund = { ...fund, holdingsForm: "10-Q" };
    assert.deepEqual(nextFiling(bdc, "2026-09-30"), { quarter: "2026-12-31", due: "2027-02-14", form: "10-Q" });
    assert.deepEqual(nextFiling(bdc, "2026-12-31"), { quarter: "2027-03-31", due: "2027-06-29", form: "10-K" });
  });
});

describe("NAV", () => {
  it("accrues bill interest a day at a time", () => {
    assert.ok(close(accruedInterest(365, [["2026-01-01", 1]], "2026-01-01", "2026-01-11"), 0.1));
    assert.equal(accruedInterest(365, [["2026-01-01", 1]], "2026-01-11", "2026-01-01"), 0);
  });

  it("adds the holdings' moves, interest on cash and other net assets, less fees", () => {
    const q = quarter("2026-03-31", { netAssets: 990 }); // other net assets −10
    const e = estimateNav(fund, prices(), q, "2026-04-02", "blend");
    // Cash 400, Alpha 345, Beta 200 (no round yet), Gamma 120 = 1,065; interest 400 × 3.65% × 2/365 = 0.08.
    const gross = 1065 - 10 + 0.08;
    // Management fee: 3.65% a year for 2 days on the average of 990 and the gross estimate.
    const fee = 0.0002 * ((990 + gross) / 2);
    assert.ok(close(e.fees.management, fee) && e.fees.other === 0 && e.fees.incentive === 0);
    assert.ok(close(e.netAssets, gross - fee, 1e-9));
    assert.ok(close(e.navPerShare, e.netAssets / 100) && close(e.beforeFees, gross / 100));
    assert.ok(close(e.interest, 0.08) && e.other === -10);
  });

  it("starts each quarter's window at its filed NAV and checks it against the next", () => {
    const holdings: NavFundHoldings = {
      retrievedAt: "",
      source: "",
      reports: [],
      quarters: [quarter("2026-03-31", { filed: "2026-04-01" }), quarter("2026-04-01", { filed: "2026-05-29", navPerShare: 10.5, netAssets: 1050 })],
    };
    const h = navHistory(fund, holdings, prices());
    assert.deepEqual(h.dates, ["2026-03-31", "2026-04-01", "2026-04-02"]);
    assert.deepEqual(
      h.windows.map((w) => [w.quarter, w.start, w.end]),
      [
        ["2026-03-31", 0, 1],
        ["2026-04-01", 1, 2],
      ],
    );
    // A window starts at the filed NAV: nothing has moved yet on its first day.
    assert.ok(close(h.windows[0].nav.hold.blend[0], 10));
    assert.ok(close(h.windows[0].nav.proxy.blend[0], 10));
    // The quarter end belongs to the new window.
    assert.ok(close(estimateOn(h, "blend", 1)!, 10.5));
    // NAV is "reported" from the date it was filed.
    assert.deepEqual(h.reported, [null, 10, 10]);
    const [check] = trackingChecks(fund, holdings, prices());
    assert.ok(check.from === "2026-03-31" && check.to === "2026-04-01" && check.reported === 10.5);
    assert.ok(check.estimates.hold.blend > 0 && check.estimates.proxy.blend > 0);
    // The whole NAV moved with the index: 10 × 102 / 100.
    assert.ok(close(check.proxyOnly!, 10.2));
  });

  it("measures premium and discount to NAV", () => {
    assert.ok(close(premium(8, 10)!, -0.2));
    assert.equal(premium(null, 10), null);
  });
});
