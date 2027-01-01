import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseFirstMid } from "./firstmid.ts";
import { allowedByRobots, parseRobots } from "./robots.ts";
import { parseSullivan } from "./sullivan.ts";

describe("listing parsers", () => {
  it("reads Sullivan acreage, PI, and county", () => {
    const html = `<title>SCHUYLER COUNTY, IL LAND AUCTION - KLINEDINST - Sullivan Auctioneers</title>
      Wednesday, January 6, 2027 SELLER The Heirs of Nina McLaren Klinedinst MANAGED BY John
      110 taxable acres FSA maps indicate 87.41 NHEL cropland acres The soil Productivity Index (PI) is 118.9
      Brooklyn Township live, online auction`;
    const parsed = parseSullivan(html, "https://sullivanauctioneers.com/auction/klinedinst-1-6-2027");
    assert.equal(parsed?.county, "Schuyler");
    assert.equal(parsed?.acres, 110);
    assert.equal(parsed?.tillableAcres, 87.41);
    assert.equal(parsed?.pi, 118.9);
    assert.equal(parsed?.auctionDate, "2027-01-06");
  });

  it("reads First Mid listing fields", () => {
    const html = `<title>The Morey Trust Farmland Auction - First Mid Agricultural Services</title>
      County: Macon, IL Acres: 117.81 +/- LAND AUCTION – 01/15/2027
      January 15, 2027 112.87 FSA tillable acres with a 139.3 soil PI rating open tenancy`;
    const parsed = parseFirstMid(html, "https://www.firstmidag.com/listing/the-morey-trust-farmland-auction/");
    assert.equal(parsed?.county, "Macon");
    assert.equal(parsed?.acres, 117.81);
    assert.equal(parsed?.pi, 139.3);
  });

  it("honors robots disallow and crawl-delay", () => {
    const rules = parseRobots("User-agent: *\nDisallow: /*?\nCrawl-delay: 3\n");
    assert.equal(rules.crawlDelayMs, 3000);
    assert.equal(allowedByRobots("https://sullivanauctioneers.com/auction/x", rules), true);
    assert.equal(allowedByRobots("https://sullivanauctioneers.com/calendar/action?x=1", { disallow: ["/calendar/action*"], crawlDelayMs: 0 }), false);
  });
});
