import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  assetTotals,
  countries,
  defaultHaircut,
  defaultInputs,
  defaultTax,
  expandProfile,
  goldSensitivity,
  heldValue,
  mineKey,
  usListing,
  canadaListing,
  inMarket,
  median,
  yieldIndex,
  type CompsRow,
  modelCompany,
  totalResourceMoz,
  modelMine,
  money,
  usdOz,
  valuedShare,
  YEARS,
  type Mine,
  type MinerCompany,
  type Quote,
} from "./gold-miners.ts";

const at = (arr: number[], year: number) => arr[YEARS.indexOf(year)];

function mine(over: Partial<Mine> = {}): Mine {
  return {
    name: "Test Mine",
    country: "Canada",
    region: null,
    ownershipPct: 100,
    operator: null,
    stage: "Producing",
    mining: "Open pit",
    firstGold: null,
    reserves: null,
    statedLifeYears: null,
    production: { "2027": 100 },
    aisc: { "2027": 1000 },
    buildCapex: null,
    taxRate: 0.3,
    stream: null,
    basis: "",
    notes: "",
    sources: [],
    ...over,
  };
}

function company(mines: Mine[], over: Partial<MinerCompany> = {}): MinerCompany {
  return {
    slug: "test",
    name: "Test Gold",
    legalName: "Test Gold Inc.",
    ticker: "TST",
    exchange: "NYSE",
    listings: [],
    priceSymbol: "TST",
    priceCurrency: "USD",
    hq: "",
    website: "",
    tier: "Junior",
    description: "",
    thesis: [],
    risks: [],
    catalysts: [],
    results: { production2025Koz: null, aisc2025: null, guidance2026: null, ytd2026: null, source: null },
    reserves: { asOf: null, provenProbableMoz: 2, measuredIndicatedMoz: null, inferredMoz: null, basis: null, source: null },
    capital: { asOf: "2026-12-31", sharesBasicM: 100, sharesDilutedM: 100, cashMusd: 50, debtMusd: 20, investmentsMusd: 0, note: "", source: null },
    corporate: { gaMusd: 10, gaInAisc: true, note: "" },
    mines,
    otherAssets: [],
    management: { insiderOwnershipPct: null, topHolder: null, note: "", people: [], source: null },
    sources: [],
    researchNotes: "",
    ...over,
  };
}

const quote: Quote = { symbol: "TST", currency: "USD", price: 5, priceUsd: 5, asOf: "2026-12-15", high52: null, low52: null };

describe("gold miners: profiles and defaults", () => {
  it("expands single years and inclusive ranges, zero elsewhere", () => {
    const p = expandProfile({ "2025": 10, "2027-2029": 30, "2044-2050": 5 });
    assert.equal(at(p, 2025), 10);
    assert.equal(at(p, 2026), 0);
    assert.equal(at(p, 2027), 30);
    assert.equal(at(p, 2029), 30);
    assert.equal(at(p, 2030), 0);
    assert.equal(at(p, 2045), 5, "ranges past the model window are cut at 2045");
    assert.equal(p.length, YEARS.length);
  });

  it("takes the worst haircut and the average tax across listed countries", () => {
    assert.equal(defaultHaircut({ country: "Canada, Mexico", haircut: null }), 0.1);
    assert.equal(defaultHaircut({ country: "Canada", haircut: 0.2 }), 0.2, "a mine override wins");
    assert.equal(defaultHaircut({ country: "Atlantis", haircut: null }), 0.1, "unknown countries get the default");
    assert.ok(Math.abs(defaultTax({ country: "Canada, Mexico", taxRate: null }) - (0.32 + 0.37) / 2) < 1e-9);
    assert.equal(defaultTax({ country: "Mexico", taxRate: 0.3 }), 0.3);
  });

  it("finds a US exchange listing and ignores OTC and Nasdaq Stockholm", () => {
    assert.equal(usListing(["TSX: BTO", "NYSE American: BTG"]), "NYSE American: BTG");
    assert.equal(usListing(["JSE: HAR", "NYSE: HMY (ADS)"]), "NYSE: HMY (ADS)");
    assert.equal(usListing(["Nasdaq: AUGO", "TSX: ORA"]), "Nasdaq: AUGO");
    assert.equal(usListing(["TSX: LUG", "Nasdaq Stockholm: LUG", "OTCQX: LUGDF"]), null);
    assert.equal(usListing(["TSX: KNT", "US OTC: KNTNF"]), null);
  });

  it("finds a Toronto listing and tells the TSX from the Venture exchange", () => {
    assert.equal(canadaListing(["NYSE: AEM", "TSX: AEM"]), "TSX: AEM");
    assert.equal(canadaListing(["TSXV: WRLG", "OTCQB: WRLGF"]), "TSXV: WRLG");
    assert.equal(canadaListing(["TSX Venture: THX", "AIM: THX"]), "TSXV: THX");
    assert.equal(canadaListing(["TSX-V: RVG"]), "TSXV: RVG");
    assert.equal(canadaListing(["ASX: NST", "OTC: NESRF"]), null);
  });

  it("keeps country names that contain 'and' whole", () => {
    assert.deepEqual(countries("Bosnia and Herzegovina"), ["Bosnia and Herzegovina"]);
    assert.deepEqual(countries("Serbia and Bosnia and Herzegovina"), ["Serbia", "Bosnia and Herzegovina"]);
    assert.deepEqual(countries("Mali, Senegal and Guinea"), ["Mali", "Senegal", "Guinea"]);
  });

  it("maps other spellings to one country name", () => {
    assert.deepEqual(countries("Turkey and DRC"), ["Türkiye", "Democratic Republic of the Congo"]);
    assert.equal(defaultHaircut({ country: "Turkey", haircut: null }), defaultHaircut({ country: "Türkiye", haircut: null }));
    assert.equal(defaultHaircut({ country: "Ivory Coast", haircut: null }), 0.05);
  });

  it("counts the stub of the balance-sheet year and nothing before it", () => {
    assert.equal(valuedShare(2025, "2026-09-30"), 0);
    assert.equal(valuedShare(2026, "2026-09-30"), 0.25);
    assert.equal(valuedShare(2027, "2026-09-30"), 1);
    assert.equal(valuedShare(2026, "2025-12-31"), 1);
    assert.equal(mineKey({ name: "Marmato (Upper + Lower)" }), "marmato-upper-lower");
  });
});

describe("gold miners: mine cash flow", () => {
  it("runs revenue, AISC, tax and haircut for one year", () => {
    const inputs = { ...defaultInputs(3000), discountRate: 0 };
    const r = modelMine(mine({ country: "Mexico", taxRate: 0.3 }), inputs, "2026-12-31");
    const y = r.years[YEARS.indexOf(2027)];
    assert.equal(y.revenue, 300); // 100 koz x 3000 / 1000
    assert.equal(y.aiscCost, 100);
    assert.equal(y.operating, 200);
    assert.equal(y.tax, 60);
    assert.equal(y.afterTax, 140);
    assert.ok(Math.abs(y.afterHaircut - 126) < 1e-9, "Mexico takes a 10% haircut");
    assert.ok(Math.abs(r.operatingValue - 126) < 1e-9, "zero discount rate leaves PV equal to cash flow");
    assert.equal(r.value, r.operatingValue);
  });

  it("applies ownership, stage probability, build capital and payback", () => {
    const inputs = { ...defaultInputs(2000), discountRate: 0 };
    const r = modelMine(
      mine({ stage: "PFS", ownershipPct: 50, production: { "2029-2030": 200 }, aisc: { "2029-2030": 1000 }, buildCapex: { "2027-2028": 100 } }),
      inputs,
      "2026-12-31",
    );
    // 50% of 200 koz x US$1,000 margin = US$100M a year before 30% tax -> 70.
    assert.equal(r.years[YEARS.indexOf(2029)].afterTax, 70);
    assert.equal(r.buildValue, 100, "50% of US$200M build");
    assert.equal(r.operatingValue, 140);
    assert.ok(Math.abs(r.value - 0.55 * (140 - 100)) < 1e-9, "PFS risked at 55%");
    assert.equal(r.payback, 2030);
    assert.equal(r.firstYear, 2029);
    assert.equal(r.lastYear, 2030);
  });

  it("charges a stream on the streamed share of ounces at the spread to the transfer price", () => {
    const inputs = { ...defaultInputs(3000), discountRate: 0 };
    const fixed = modelMine(mine({ stream: { goldPct: 10, transfer: { usdPerOz: 400 } } }), inputs, "2026-12-31");
    assert.ok(Math.abs(fixed.years[YEARS.indexOf(2027)].streamCost - 26) < 1e-9); // 10 koz x 2,600
    const spot = modelMine(mine({ stream: { goldPct: 10, transfer: { pctSpot: 20 } } }), inputs, "2026-12-31");
    assert.ok(Math.abs(spot.years[YEARS.indexOf(2027)].streamCost - 24) < 1e-9); // 10 koz x 2,400
  });

  it("adds a cost set as a share of spot, which moves with gold and not with cost growth", () => {
    // A stream bought at 20% of spot on top of a US$100/oz fixed charge.
    const m = mine({ aisc: { "2027": 100 }, costPctSpot: 20 });
    const at3k = modelMine(m, { ...defaultInputs(3000), discountRate: 0 }, "2026-12-31").years[YEARS.indexOf(2027)];
    assert.equal(at3k.aisc, 700);
    assert.equal(at3k.aiscCost, 70);
    const at4k = modelMine(m, { ...defaultInputs(4000), discountRate: 0, costGrowth: 0.1 }, "2026-12-31").years[YEARS.indexOf(2027)];
    assert.ok(Math.abs(at4k.aisc - (110 + 800)) < 1e-9, "growth applies to the fixed part only");
  });

  it("does not tax losses and grows costs when asked", () => {
    const loss = modelMine(mine({ aisc: { "2027": 4000 } }), { ...defaultInputs(3000), discountRate: 0 }, "2026-12-31");
    assert.equal(loss.years[YEARS.indexOf(2027)].tax, 0);
    assert.equal(loss.years[YEARS.indexOf(2027)].afterTax, -100);
    const grown = modelMine(mine(), { ...defaultInputs(3000), costGrowth: 0.1 }, "2026-12-31");
    assert.ok(Math.abs(grown.years[YEARS.indexOf(2027)].aisc - 1100) < 1e-9);
  });

  it("averages cost over every year, counting those where by-product credits take it below zero", () => {
    const inputs = { ...defaultInputs(3000), discountRate: 0 };
    const m = mine({ production: { "2027": 100, "2028": 300 }, aisc: { "2027": 600, "2028": -400 } });
    assert.equal(modelMine(m, inputs, "2026-12-31").avgAisc, -150); // (100 x 600 - 300 x 400) / 400
    assert.equal(modelMine(mine({ aisc: { "2027": 0 } }), inputs, "2026-12-31").avgAisc, null, "a royalty has no unit cost");
    const grown = modelMine(m, { ...inputs, costGrowth: 0.1 }, "2026-12-31");
    assert.ok(Math.abs(grown.years[YEARS.indexOf(2027)].aisc - 660) < 1e-9);
    assert.equal(grown.years[YEARS.indexOf(2028)].aisc, -400, "a net credit does not grow with costs");
    assert.equal(usdOz(-150), "−US$150");
    assert.equal(usdOz(1248.4), "US$1,248");
  });

  it("puts the minus sign before the currency", () => {
    assert.equal(money(-0.36, "USD"), "−US$0.36");
    assert.equal(money(1.5, "CAD"), "C$1.50");
    assert.equal(money(null, "USD"), "—");
  });

  it("discounts from the balance-sheet date at mid-year", () => {
    const r = modelMine(mine(), { ...defaultInputs(3000), discountRate: 0.05 }, "2026-12-31");
    const y = r.years[YEARS.indexOf(2027)];
    assert.ok(Math.abs(y.discount - 1 / 1.05 ** 0.5) < 1e-9);
  });

  it("discounts at 10% by default", () => {
    assert.equal(defaultInputs(3000).discountRate, 0.1);
    const y = modelMine(mine(), defaultInputs(3000), "2026-12-31").years[YEARS.indexOf(2027)];
    assert.ok(Math.abs(y.discount - 1 / 1.1 ** 0.5) < 1e-9);
  });
});

describe("gold miners: value without a mine plan", () => {
  const line = (bookMusd: number, lowMusd: number, midMusd: number, highMusd: number) => ({ name: "x", bookMusd, lowMusd, midMusd, highMusd, basis: "" });

  it("adds each column and divides by the shares given", () => {
    const view = { asOf: "2026-09-30", intro: "", lines: [line(10, 5, 10, 12), line(0, 20, 40, 60), line(-3, -3, -3, -3)], note: "", sources: [] };
    const t = assetTotals(view, 10);
    assert.deepEqual([t.book.total, t.low.total, t.mid.total, t.high.total], [7, 22, 47, 69]);
    assert.equal(t.mid.perShare, 4.7);
    assert.equal(assetTotals(view, null).mid.perShare, null);
  });

  it("shows a held value only for a listed property without a mine plan", () => {
    const idle = mine({ name: "Idle", stage: "Resource", production: {} });
    const c = company([mine(), idle], {
      otherAssets: [
        { name: "Idle ground", valueMusd: 47, method: "", note: "", source: null, mine: "Idle" },
        { name: "Extra ounces", valueMusd: 9, method: "", note: "", source: null, mine: "Test Mine" },
        { name: "Stake", valueMusd: 30, method: "", note: "", source: null },
      ],
    });
    const r = modelCompany(c, defaultInputs(3000), quote);
    const by = (name: string) => r.mines.find((m) => m.mine.name === name)!;
    assert.equal(heldValue(c, by("Idle")), 47);
    assert.equal(heldValue(c, r.mines.find((m) => m.mine.name !== "Idle")!), null);
    // Linking a value to a property does not change the NAV.
    assert.equal(r.otherAssetsValue, 86);
  });

  it("keeps the committed data in order", () => {
    const { companies } = JSON.parse(readFileSync(new URL("../data/gold-miners.json", import.meta.url), "utf8")) as { companies: MinerCompany[] };
    let views = 0;
    for (const c of companies) {
      for (const o of c.otherAssets) if (o.mine) assert.ok(c.mines.some((m) => m.name === o.mine), `${c.slug}: ${o.mine}`);
      if (!c.assetView) continue;
      views++;
      for (const l of c.assetView.lines) assert.ok(l.lowMusd <= l.midMusd && l.midMusd <= l.highMusd, `${c.slug}: ${l.name}`);
      const t = assetTotals(c.assetView, c.capital.sharesDilutedM);
      assert.ok(t.low.total < t.mid.total && t.mid.total < t.high.total, c.slug);
    }
    assert.ok(views >= 1);
  });
});

describe("gold miners: company NAV and comps", () => {
  it("adds mines, other assets and net cash, less corporate cost outside AISC", () => {
    const inputs = { ...defaultInputs(3000), discountRate: 0 };
    const c = company([mine()], {
      otherAssets: [{ name: "Stake", valueMusd: 30, method: "", note: "", source: null }],
      corporate: { gaMusd: 2, gaInAisc: false, note: "" },
    });
    const r = modelCompany(c, inputs, quote);
    // mine: 100 koz x 2,000 margin x 0.7 after tax = 140, no haircut in Canada.
    assert.ok(Math.abs(r.minesValue - 140) < 1e-9);
    // G&A runs at least ten valued years (2027-2036): 2 x 10 = 20.
    assert.ok(Math.abs(r.corporateValue - 20) < 1e-9);
    assert.ok(Math.abs(r.nav - (140 + 30 - 20 + 50 - 20)) < 1e-9);
    assert.ok(Math.abs((r.navPerShare ?? 0) - 1.8) < 1e-9);
    assert.equal(r.marketCap, 500);
    assert.equal(r.enterpriseValue, 470);
    assert.ok(Math.abs((r.priceToNav ?? 0) - 5 / 1.8) < 1e-9);
    assert.equal(r.evPerReserveOz, 235);
    const fcf2027 = r.years[YEARS.indexOf(2027)].freeCashFlow;
    assert.ok(Math.abs(fcf2027 - (140 - 2)) < 1e-9);
    assert.ok(Math.abs((r.fcfYield[2027] ?? 0) - 138 / 500) < 1e-9);
  });

  it("raises NAV with the gold price", () => {
    const s = goldSensitivity(company([mine()]), defaultInputs(3000), quote, [-0.1, 0, 0.1]);
    assert.equal(s.length, 3);
    assert.ok((s[0].navPerShare ?? 0) < (s[1].navPerShare ?? 0));
    assert.ok((s[1].navPerShare ?? 0) < (s[2].navPerShare ?? 0));
    assert.equal(s[1].gold, 3000);
  });

  it("prices resource ounces, adding reserves only when the resource excludes them", () => {
    const base = { asOf: null, provenProbableMoz: 2, measuredIndicatedMoz: 3, inferredMoz: 1, source: null };
    assert.equal(totalResourceMoz({ ...base, basis: "M&I inclusive of reserves" }), 4);
    assert.equal(totalResourceMoz({ ...base, basis: "M&I exclusive of reserves" }), 6);
    assert.equal(totalResourceMoz({ ...base, measuredIndicatedMoz: null, inferredMoz: null, basis: null }), 2);
    assert.equal(totalResourceMoz({ ...base, provenProbableMoz: null, measuredIndicatedMoz: null, inferredMoz: null, basis: null }), null);
    const r = modelCompany(company([mine()], { reserves: { ...base, basis: "inclusive" } }), { ...defaultInputs(3000), discountRate: 0 }, quote);
    assert.equal(r.resourceMoz, 4);
    assert.equal(r.evPerResourceOz, 470 / 4);
  });

  it("leaves NAV and FCF yields empty for a discovery with nothing to model", () => {
    const discovery = mine({ stage: "Resource", production: {}, aisc: {} });
    const r = modelCompany(company([discovery], { corporate: { gaMusd: 5, gaInAisc: false, note: "" } }), defaultInputs(3000), quote);
    assert.equal(r.modelled, false);
    assert.equal(r.navPerShare, null);
    assert.equal(r.priceToNav, null);
    assert.equal(r.fcfYield[2027], null);
    assert.equal(r.marketCap, 500, "market values still work");
    assert.equal(modelCompany(company([mine()]), defaultInputs(3000), quote).modelled, true);
  });

  it("leaves market multiples empty without a quote", () => {
    const r = modelCompany(company([mine()]), defaultInputs(3000), null);
    assert.equal(r.marketCap, null);
    assert.equal(r.priceToNav, null);
    assert.ok(r.navPerShare != null);
  });
});

describe("sector yield index", () => {
  const row = (tier: CompsRow["tier"], y27: number | null, y28: number | null, y29: number | null, listing: Partial<CompsRow> = {}): CompsRow => ({
    slug: `${tier}-${y27}`,
    name: "X",
    ticker: "X",
    exchange: "TSX",
    usListing: null,
    canadaListing: "TSX: X",
    tier,
    countries: [],
    price: 1,
    priceCurrency: "USD",
    priceAsOf: null,
    marketCap: 100,
    enterpriseValue: 100,
    netCash: 0,
    production2026: null,
    aisc2026: null,
    reservesMoz: null,
    evPerReserveOz: null,
    evPerResourceOz: null,
    navPerShare: null,
    priceToNav: null,
    fcfYield2027: y27,
    fcfYield2028: y28,
    fcfYield2029: y29,
    roic4y: null,
    tsr3y: null,
    mgmtScore: null,
    producingMines: 1,
    mines: 1,
    ...listing,
  });

  it("takes the middle value, or the mean of the middle two", () => {
    assert.equal(median([]), null);
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([4, 1, 3, 2]), 2.5);
  });

  it("gives a median for all companies and for each tier with members, skipping blanks", () => {
    const lines = yieldIndex([
      row("Senior", 0.08, 0.1, 0.12),
      row("Senior", 0.06, 0.08, 0.1),
      row("Developer", -0.2, null, 0.05),
      row("Junior", null, null, null),
    ]);
    assert.deepEqual(lines.map((l) => l.key), ["All", "Senior", "Developer"]);
    const all = lines[0];
    assert.equal(all.count[2027], 3);
    assert.ok(Math.abs((all.median[2027] ?? 0) - 0.06) < 1e-12);
    assert.equal(all.count[2028], 2);
    assert.ok(Math.abs((all.median[2028] ?? 0) - 0.09) < 1e-12);
    assert.equal(lines[2].median[2028], null);
  });

  it("filters by listing: US exchanges, the TSX and the Venture exchange", () => {
    const us = row("Senior", 0.1, 0.1, 0.1, { usListing: "NYSE: X", canadaListing: null });
    const tsxv = row("Junior", 0.1, 0.1, 0.1, { canadaListing: "TSXV: Y" });
    assert.equal(inMarket(us, "US"), true);
    assert.equal(inMarket(us, "TSX"), false);
    assert.equal(inMarket(tsxv, "TSXV"), true);
    assert.equal(inMarket(tsxv, "TSX"), false);
    assert.equal(inMarket(tsxv, "All"), true);
  });
});
