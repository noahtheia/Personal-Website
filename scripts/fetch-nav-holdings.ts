// Refresh each tracked fund's quarterly holdings into data/nav-holdings.json.
//
// Source: SEC EDGAR, through the fund's filing index (data.sec.gov
// submissions JSON). Quarters ending before the fund listed are skipped: the
// IPO changes the share count, so earlier holdings say little about the
// listed fund.
//
// - Registered funds (holdingsForm "NPORT-P"): Form NPORT-P, one per fiscal
//   quarter, filed about 60 days after it ends. Its XML gives every position's
//   shares, fair value and percent of net assets, and the fund's net assets.
//   Shareholder reports (N-CSR annual, N-CSRS semi-annual) add the shares
//   outstanding and the NAV per share; a quarter without one carries the last
//   share count forward, which is safe only while the fund issues and redeems
//   no shares, so the script stops if the NPORT shows any sales, redemptions
//   or reinvestment.
// - Business development companies (holdingsForm "10-Q"): Forms 10-Q and,
//   for the fiscal year end, 10-K. Their XBRL tags each position's fair value,
//   cost, shares or principal and percent of net assets, and the fund's net
//   assets, shares outstanding, NAV per share and accrued incentive fee. The
//   security type (SAFE, preferred stock...) is read from the schedule's
//   section totals in the document itself.
//
// Only filings not already in the file are downloaded. The file is rewritten
// only when a quarter or report was added or changed.
//
// SEC asks automated tools to declare who they are: set SEC_USER_AGENT to a
// name and contact email ("Jane Doe jane@example.com"). Without it the
// archive answers 403. Run: `npm run nav:holdings` (optionally a fund slug).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { companyName, type NavFund, type NavFundHoldings, type NavHoldingsFile, type NavPosition, type NavQuarter, type NavReport } from "../lib/nav-tracker.ts";
import { HOLDINGS_PATH, ROOT, getText, layoutJson, round, selectFunds, sleep } from "./nav-common.ts";

const SUBMISSIONS = "https://data.sec.gov/submissions/CIK";
const ARCHIVES = "https://www.sec.gov/Archives/edgar/data";

function secHeaders(): Record<string, string> {
  const ua = process.env.SEC_USER_AGENT?.trim();
  if (!ua) {
    throw new Error(
      'SEC_USER_AGENT is not set. SEC EDGAR refuses undeclared automated requests: set it to a name and contact email, e.g. SEC_USER_AGENT="Jane Doe jane@example.com".',
    );
  }
  return { "user-agent": ua, accept: "application/json, text/xml, text/html" };
}

type Filing = { form: string; accession: string; filed: string; reportDate: string; primaryDocument: string };

async function listFilings(cik: string): Promise<Filing[]> {
  const body = await getText(`${SUBMISSIONS}${cik.padStart(10, "0")}.json`, secHeaders());
  const recent = JSON.parse(body)?.filings?.recent;
  if (!recent?.form) throw new Error(`no filings list for CIK ${cik}`);
  return (recent.form as string[]).map((form, i) => ({
    form,
    accession: recent.accessionNumber[i],
    filed: recent.filingDate[i],
    reportDate: recent.reportDate[i],
    primaryDocument: recent.primaryDocument[i],
  }));
}

/** The latest filing per report date among `forms` (an amendment replaces the original). */
function latestByPeriod(filings: Filing[], forms: string[]): Filing[] {
  const by = new Map<string, Filing>();
  for (const f of filings) {
    if (!forms.includes(f.form) || !f.reportDate) continue;
    const prev = by.get(f.reportDate);
    if (!prev || f.filed > prev.filed || (f.filed === prev.filed && f.accession > prev.accession)) by.set(f.reportDate, f);
  }
  return [...by.values()].sort((a, b) => a.reportDate.localeCompare(b.reportDate));
}

const folder = (cik: string, accession: string) => `${ARCHIVES}/${Number(cik)}/${accession.replace(/-/g, "")}`;

// ---------------------------------------------------------------------------
// NPORT-P XML
// ---------------------------------------------------------------------------

const decode = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

function tag(xml: string, name: string): string | null {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : null;
}

function num(xml: string, name: string): number {
  const v = Number(tag(xml, name));
  if (!Number.isFinite(v)) throw new Error(`NPORT: <${name}> is missing or not a number`);
  return v;
}

type NportParse = { asOf: string; netAssets: number; totalAssets: number; totalLiabilities: number; flows: number; positions: NavPosition[] };

export function parseNport(xml: string): NportParse {
  const asOf = tag(xml, "repPdDate");
  if (!asOf || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error("NPORT: no report date");
  // Shares sold, redeemed or issued on reinvestment in each of the quarter's three months.
  let flows = 0;
  for (const m of xml.matchAll(/<mon[123]Flow\s([^>]*)\/?>/g)) {
    for (const a of m[1].matchAll(/(redemption|reinvestment|sales)="([^"]*)"/g)) flows += Math.abs(Number(a[2]) || 0);
  }
  const positions: NavPosition[] = [];
  for (const m of xml.matchAll(/<invstOrSec>([\s\S]*?)<\/invstOrSec>/g)) {
    const s = m[1];
    const level = Number(tag(s, "fairValLevel"));
    const cat = tag(s, "assetCat") ?? s.match(/<assetConditional[^>]*desc="([^"]*)"/)?.[1] ?? null;
    positions.push({
      name: tag(s, "name") ?? tag(s, "title") ?? "Unnamed position",
      shares: num(s, "balance"),
      units: tag(s, "units") ?? "NS",
      value: num(s, "valUSD"),
      pct: round(num(s, "pctVal"), 6),
      assetCat: cat,
      level: Number.isFinite(level) && level > 0 ? level : null,
      restricted: tag(s, "isRestrictedSec") === "Y",
    });
  }
  return {
    asOf,
    netAssets: num(xml, "netAssets"),
    totalAssets: num(xml, "totAssets"),
    totalLiabilities: num(xml, "totLiabs"),
    flows,
    positions,
  };
}

// ---------------------------------------------------------------------------
// Shareholder report (N-CSR / N-CSRS)
// ---------------------------------------------------------------------------

/** Shares outstanding, NAV per share and net assets from the Statement of Assets and Liabilities. */
export function parseShareholderReport(html: string): { sharesOutstanding: number; navPerShare: number; netAssets: number } {
  const text = decode(html.replace(/<[^>]+>/g, " "));
  const block = text.match(/Net Assets\s*\$\s*([\d,]+)[\s\S]{0,400}?Shares outstanding(?:\s*\([a-z]\))?\s*([\d,]+)\s*Net asset value per share\s*\$\s*([\d.]+)/i);
  if (!block) throw new Error("shareholder report: Statement of Assets and Liabilities not found");
  const n = (s: string) => Number(s.replace(/,/g, ""));
  return { netAssets: n(block[1]), sharesOutstanding: n(block[2]), navPerShare: Number(block[3]) };
}

// ---------------------------------------------------------------------------
// BDC 10-Q / 10-K: inline XBRL instance plus the document's text
// ---------------------------------------------------------------------------

type XbrlFact = { name: string; context: string; value: string };
type XbrlContext = { date: string; dims: { axis: string; member: string }[] };

function readXbrl(xml: string): { contexts: Map<string, XbrlContext>; facts: XbrlFact[] } {
  const contexts = new Map<string, XbrlContext>();
  for (const m of xml.matchAll(/<(?:xbrli:)?context id="([^"]+)">([\s\S]*?)<\/(?:xbrli:)?context>/g)) {
    const body = m[2];
    const date = body.match(/<(?:xbrli:)?(?:instant|endDate)>([^<]+)</)?.[1];
    if (!date) continue;
    const dims = [...body.matchAll(/<xbrldi:(?:explicitMember|typedMember) dimension="([^"]+)">([\s\S]*?)<\/xbrldi:(?:explicitMember|typedMember)>/g)].map(
      (d) => ({ axis: d[1], member: decode(d[2].replace(/<[^>]+>/g, " ")) }),
    );
    contexts.set(m[1], { date, dims });
  }
  const facts: XbrlFact[] = [];
  for (const m of xml.matchAll(/<([a-z-]+:[A-Za-z]+)\b[^>]*?contextRef="([^"]+)"[^>]*>([^<]*)<\/\1>/g)) {
    facts.push({ name: m[1], context: m[2], value: m[3].trim() });
  }
  return { contexts, facts };
}

/** Each position's security type from the schedule's "Total <type> in Private Companies" lines, in the document's text. */
function scheduleTypes(text: string, asOf: string, names: string[]): Map<string, string> {
  const long = new Date(`${asOf}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  // The schedule for the date, not the table of contents or the comparative period's.
  const heads = [...text.matchAll(new RegExp(`Schedule of Investments(?: \\(Unaudited\\))? ${long}`, "g"))].map((m) => m.index!);
  const start = heads.find((i) => /^.{0,120}Security/.test(text.slice(i))) ?? heads[0] ?? -1;
  const out = new Map<string, string>();
  if (start < 0) return out;
  const end = text.indexOf("Total Investments", start);
  const section = text.slice(start, end > 0 ? end : undefined);
  const totals = [...section.matchAll(/Total ([A-Z][A-Za-z ,'()\-]+?) in Private Companies/g)].map((m) => ({ at: m.index!, type: m[1] }));
  for (const name of names) {
    const at = section.indexOf(name);
    const total = at >= 0 ? totals.find((t) => t.at > at) : undefined;
    if (total) out.set(name, /^Simple Agreements? for Future Equity$/i.test(total.type) ? "SAFE" : total.type);
  }
  return out;
}

type BdcParse = {
  asOf: string;
  netAssets: number;
  totalAssets: number;
  totalLiabilities: number;
  sharesOutstanding: number;
  navPerShare: number;
  unrealized: number;
  incentiveAccrued: number;
  positions: NavPosition[];
};

export function parseBdcReport(xml: string, html: string, asOf: string): BdcParse {
  const { contexts, facts } = readXbrl(xml);
  const at = (f: XbrlFact) => contexts.get(f.context);
  /** A fund-level fact (no dimensions) at the period end. */
  const total = (...names: string[]): number | null => {
    for (const name of names) {
      const f = facts.find((x) => x.name === name && at(x)?.date === asOf && !at(x)!.dims.length);
      if (f && Number.isFinite(Number(f.value))) return Number(f.value);
    }
    return null;
  };
  const need = (label: string, v: number | null) => {
    if (v == null) throw new Error(`10-Q ${asOf}: no ${label} in the XBRL`);
    return v;
  };

  // Positions: facts whose only dimension is the investment identifier.
  const byId = new Map<string, Record<string, number>>();
  for (const f of facts) {
    const c = at(f);
    if (!c || c.date !== asOf || c.dims.length !== 1 || c.dims[0].axis !== "us-gaap:InvestmentIdentifierAxis") continue;
    if (!f.name.startsWith("us-gaap:InvestmentOwned")) continue;
    const row = byId.get(c.dims[0].member) ?? {};
    row[f.name.slice("us-gaap:".length)] = Number(f.value);
    byId.set(c.dims[0].member, row);
  }
  // A company's second line is tagged "Name 1": the schedule lists both under the name.
  const filedName = (id: string) => id.replace(/\s+\d+$/, "");
  const text = decode(html.replace(/<ix:header>[\s\S]*?<\/ix:header>/, " ").replace(/<[^>]+>/g, " "));
  const types = scheduleTypes(text, asOf, [...new Set([...byId.keys()].map(filedName))]);

  const netAssets = need("net assets", total("us-gaap:AssetsNet", "us-gaap:StockholdersEquity"));
  const positions: NavPosition[] = [];
  let unrealized = 0;
  for (const [id, row] of byId) {
    const value = row.InvestmentOwnedAtFairValue;
    if (!Number.isFinite(value)) continue;
    const name = filedName(id);
    const isCash = /money market|government obligations|treasury obligations/i.test(name);
    const type = types.get(name) ?? (isCash ? "Money Market Fund" : null);
    const cost = row.InvestmentOwnedAtCost;
    if (!isCash && Number.isFinite(cost)) unrealized += value - cost;
    const shares = row.InvestmentOwnedBalanceShares ?? row.InvestmentOwnedBalancePrincipalAmount ?? 0;
    positions.push({
      name: type && companyName(name) === name ? `${name} (${type})` : name,
      shares,
      units: row.InvestmentOwnedBalanceShares != null ? "NS" : "PA",
      value,
      // The XBRL rounds weights to a tenth of a percent; fair value over net assets is exact.
      pct: netAssets > 0 ? round((value / netAssets) * 100, 6) : round((row.InvestmentOwnedPercentOfNetAssets ?? 0) * 100, 6),
      assetCat: type,
      level: null,
      restricted: !isCash,
    });
  }

  const sharesOutstanding = need("shares outstanding", total("us-gaap:CommonStockSharesOutstanding", "us-gaap:SharesOutstanding"));
  return {
    asOf,
    netAssets,
    totalAssets: total("us-gaap:Assets") ?? netAssets,
    totalLiabilities: total("us-gaap:Liabilities") ?? 0,
    sharesOutstanding,
    navPerShare: total("us-gaap:NetAssetValuePerShare") ?? round(netAssets / sharesOutstanding, 4),
    unrealized: round(unrealized, 2),
    incentiveAccrued: total("us-gaap:IncentiveFeePayable") ?? 0,
    positions,
  };
}

/** The XBRL instance of a filing: the "_htm.xml" file in its folder. */
async function xbrlInstance(cik: string, f: Filing): Promise<string> {
  const index = JSON.parse(await getText(`${folder(cik, f.accession)}/index.json`, secHeaders()));
  const items: { name: string }[] = index?.directory?.item ?? [];
  const file = items.find((i) => i.name.endsWith("_htm.xml"))?.name;
  if (!file) throw new Error(`${f.accession}: no XBRL instance in the filing`);
  await sleep(250);
  return getText(`${folder(cik, f.accession)}/${file}`, secHeaders());
}

async function refreshBdc(fund: NavFund, filings: Filing[], previous: NavFundHoldings | undefined): Promise<NavFundHoldings> {
  const reports = latestByPeriod(filings, ["10-Q", "10-Q/A", "10-K", "10-K/A"]).filter((f) => f.reportDate >= fund.listedOn);
  if (!reports.length) throw new Error(`${fund.slug}: no 10-Q or 10-K since listing on ${fund.listedOn}`);
  const quarters: NavQuarter[] = [];
  for (const f of reports) {
    const kept = previous?.quarters.find((q) => q.accession === f.accession);
    if (kept) {
      quarters.push(kept);
      continue;
    }
    const url = `${folder(fund.cik, f.accession)}/${f.primaryDocument}`;
    const xml = await xbrlInstance(fund.cik, f);
    await sleep(250);
    const html = await getText(url, secHeaders());
    await sleep(250);
    const parsed = parseBdcReport(xml, html, f.reportDate);
    const quarter: NavQuarter = {
      asOf: f.reportDate,
      form: f.form,
      accession: f.accession,
      filed: f.filed,
      url,
      netAssets: parsed.netAssets,
      totalAssets: parsed.totalAssets,
      totalLiabilities: parsed.totalLiabilities,
      sharesOutstanding: parsed.sharesOutstanding,
      sharesSource: `${f.form} for ${f.reportDate}`,
      navPerShare: parsed.navPerShare,
      navReported: true,
      unrealized: parsed.unrealized,
      incentiveAccrued: parsed.incentiveAccrued,
      positions: [...parsed.positions].sort((a, b) => b.value - a.value),
    };
    sanityCheck(fund, quarter, quarters[quarters.length - 1]);
    const typed = quarter.positions.filter((p) => p.assetCat).length;
    console.log(
      `${fund.slug}: ${f.form} for ${f.reportDate}: ${quarter.positions.length} positions (${typed} typed), net assets $${(quarter.netAssets / 1e6).toFixed(1)}M, NAV $${quarter.navPerShare.toFixed(2)}`,
    );
    quarters.push(quarter);
  }
  return { retrievedAt: new Date().toISOString(), source: "SEC EDGAR: Forms 10-Q and 10-K (XBRL)", quarters, reports: [] };
}

// ---------------------------------------------------------------------------

function sanityCheck(fund: NavFund, q: NavQuarter, prev: NavQuarter | undefined) {
  const pctSum = q.positions.reduce((s, p) => s + p.pct, 0);
  if (!q.positions.length) throw new Error(`${fund.slug} ${q.asOf}: no positions`);
  if (pctSum < 80 || pctSum > 120) throw new Error(`${fund.slug} ${q.asOf}: positions sum to ${pctSum.toFixed(1)}% of net assets`);
  if (!(q.netAssets > 0)) throw new Error(`${fund.slug} ${q.asOf}: net assets ${q.netAssets}`);
  if (prev && (q.navPerShare > prev.navPerShare * 3 || q.navPerShare < prev.navPerShare / 3)) {
    throw new Error(`${fund.slug} ${q.asOf}: NAV per share ${q.navPerShare.toFixed(2)} against ${prev.navPerShare.toFixed(2)} a quarter earlier`);
  }
}

async function refreshFund(fund: NavFund, previous: NavFundHoldings | undefined): Promise<NavFundHoldings> {
  const filings = await listFilings(fund.cik);
  if (fund.holdingsForm === "10-Q") return refreshBdc(fund, filings, previous);
  const nports = latestByPeriod(filings, ["NPORT-P", "NPORT-P/A"]).filter((f) => f.reportDate >= fund.listedOn);
  const ncsrs = latestByPeriod(filings, ["N-CSR", "N-CSRS", "N-CSR/A", "N-CSRS/A"]);
  if (!nports.length) throw new Error(`${fund.slug}: no NPORT-P filings`);

  // Shareholder reports: reuse those already parsed, fetch the rest.
  const reports: NavReport[] = [];
  for (const f of ncsrs) {
    const kept = previous?.reports.find((r) => r.accession === f.accession);
    if (kept) {
      reports.push(kept);
      continue;
    }
    const url = `${folder(fund.cik, f.accession)}/${f.primaryDocument}`;
    try {
      const parsed = parseShareholderReport(await getText(url, secHeaders()));
      reports.push({ form: f.form, accession: f.accession, asOf: f.reportDate, filed: f.filed, url, ...parsed });
      console.log(`${fund.slug}: ${f.form} for ${f.reportDate}: ${parsed.sharesOutstanding.toLocaleString("en-US")} shares, NAV $${parsed.navPerShare}`);
    } catch (error) {
      console.warn(`${fund.slug}: could not read ${f.form} ${f.accession}: ${error instanceof Error ? error.message : error}`);
    }
    await sleep(250);
  }

  const quarters: NavQuarter[] = [];
  for (const f of nports) {
    const url = `${folder(fund.cik, f.accession)}/`;
    const kept = previous?.quarters.find((q) => q.accession === f.accession);
    let parsed: NportParse & { fromCache?: true };
    if (kept) {
      parsed = { ...kept, flows: 0, fromCache: true };
    } else {
      parsed = parseNport(await getText(`${folder(fund.cik, f.accession)}/primary_doc.xml`, secHeaders()));
      await sleep(250);
      if (parsed.asOf !== f.reportDate) throw new Error(`${f.accession}: report date ${parsed.asOf}, index says ${f.reportDate}`);
    }

    // Share count: the shareholder report for the same date, else the last
    // quarter's count if no shares changed hands with the fund.
    const report = reports.find((r) => r.asOf === f.reportDate);
    const prior = quarters[quarters.length - 1];
    let sharesOutstanding: number;
    let sharesSource: string;
    let navPerShare: number;
    let navReported = false;
    if (report) {
      if (Math.abs(report.netAssets - parsed.netAssets) > parsed.netAssets * 0.005) {
        throw new Error(`${fund.slug} ${f.reportDate}: ${report.form} net assets ${report.netAssets} against NPORT ${parsed.netAssets}`);
      }
      sharesOutstanding = report.sharesOutstanding;
      sharesSource = `${report.form} for ${report.asOf}`;
      navPerShare = report.navPerShare;
      navReported = true;
    } else if (prior && (parsed.flows === 0 || parsed.fromCache)) {
      sharesOutstanding = prior.sharesOutstanding;
      sharesSource = kept && !kept.navReported ? kept.sharesSource : `Carried from ${prior.asOf}: the NPORT reports no shares sold, redeemed or reinvested`;
      navPerShare = round(parsed.netAssets / sharesOutstanding, 4);
    } else {
      throw new Error(
        `${fund.slug} ${f.reportDate}: no shareholder report for the date and ${prior ? "the NPORT reports share flows" : "no earlier quarter"}; the share count cannot be carried forward`,
      );
    }

    const quarter: NavQuarter = {
      asOf: f.reportDate,
      form: f.form,
      accession: f.accession,
      filed: f.filed,
      url,
      netAssets: parsed.netAssets,
      totalAssets: parsed.totalAssets,
      totalLiabilities: parsed.totalLiabilities,
      sharesOutstanding,
      sharesSource,
      navPerShare,
      navReported,
      positions: [...parsed.positions].sort((a, b) => b.value - a.value),
    };
    sanityCheck(fund, quarter, prior);
    if (!kept) console.log(`${fund.slug}: NPORT for ${f.reportDate}: ${quarter.positions.length} positions, net assets $${(quarter.netAssets / 1e6).toFixed(1)}M, NAV $${navPerShare.toFixed(2)}`);
    quarters.push(quarter);
  }

  return { retrievedAt: new Date().toISOString(), source: "SEC EDGAR: Form NPORT-P, N-CSR and N-CSRS", quarters, reports };
}

const content = (h: NavFundHoldings | undefined) => (h ? JSON.stringify({ q: h.quarters, r: h.reports }) : "");

async function main() {
  const funds = selectFunds(process.argv.slice(2));
  const file: NavHoldingsFile = existsSync(HOLDINGS_PATH) ? JSON.parse(readFileSync(HOLDINGS_PATH, "utf8")) : { funds: {} };
  let changed = false;
  const failures: string[] = [];
  for (const fund of funds) {
    try {
      const next = await refreshFund(fund, file.funds[fund.slug]);
      if (content(next) !== content(file.funds[fund.slug])) {
        file.funds[fund.slug] = next;
        changed = true;
      }
    } catch (error) {
      failures.push(`${fund.slug}: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (changed) {
    writeFileSync(HOLDINGS_PATH, layoutJson(file, 6) + "\n");
    console.log(`Wrote ${path.relative(ROOT, HOLDINGS_PATH)}`);
  } else {
    console.log("Holdings unchanged.");
  }
  if (failures.length) throw new Error(`Kept the previous holdings for:\n  ${failures.join("\n  ")}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
