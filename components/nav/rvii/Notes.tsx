// The artifact's written notes, word for word: "Reading the charts", the valuations chart's notes and
// sources, the 15% section's notes and "How the simulation works", and the appendix's notes. The only
// changes are the ones the site's data and colors force: the price chart's source (the site's Yahoo
// Finance closes through the latest close, and where they differ from the artifact's), the default
// buyer's price, and the discount chart's lines named by color. The purchase price follows the control
// as it did in the artifact.

import type { ReactNode } from "react";
import { ARTIFACT_LAST_DATE, monthDayYear } from "@/lib/rvii-returns/data";
import { pxLabel, pxSourceDiff } from "@/lib/rvii-returns/text";
import { ExtLink } from "./Tables";

/** The artifact's note lists: a bold lead-in, then the note. */
export function NoteList({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <ul className={`max-w-4xl list-disc space-y-1.5 pl-5 text-[12px] leading-relaxed text-muted marker:text-rule-strong ${className}`}>{children}</ul>;
}

const Lead = ({ children }: { children: ReactNode }) => <b className="font-semibold text-fg">{children}</b>;

export function ReadingNotes({ px, navSub, closesThrough }: { px: number; navSub: string; closesThrough: string }) {
  return (
    <NoteList>
      <li>
        <Lead>Price needed for a 15% IRR:</Lead>
        {
          " each dashed line is the most a buyer could pay, buying on the IPO date, and still earn 15% a year if RVII's portfolio lands at the median of its 1,000 simulated outcomes on YC Demo Day data, for entry valuations of $20M to $40M. The lines use YC data whatever the outcome toggle says, follow the payout policy and year-15 sale price set at the top, and are after every fee."
        }
      </li>
      <li>
        <Lead>RVI vs RVII share price:</Lead>
        {` daily NYSE closes divided by the $25 IPO price, times 100. RVI listed on Mar 6, 2026 and RVII on Aug 13, 2026; both IPOs were priced at $25. ${closesThrough}, from Yahoo Finance, the daily closes the NAV tracker uses; through ${monthDayYear(ARTIFACT_LAST_DATE)} they match the closes from `}
        <ExtLink href="https://www.quiverquant.com/stock/RVI/historical-prices/">Quiver Quantitative (RVI)</ExtLink>
        {", "}
        <ExtLink href="https://www.quiverquant.com/stock/RVII/historical-prices/">Quiver Quantitative (RVII)</ExtLink>
        {" and "}
        <ExtLink href="https://www.financialcontent.com/quote/NY:RVII/historical">FinancialContent</ExtLink>
        {`, except ${pxSourceDiff()}. "Trading days since IPO" lines both funds up from their first day of trading.`}
      </li>
      <li>
        <Lead>Cash back by fund age:</Lead>
        {
          " the YC line is an average YC batch held as a Demo Day fund: the YC outcome profile bought at 2015–18 Demo Day prices (about $12M post), all invested at Demo Day, with exits arriving at about 3, 6, 10 and 12 years by size, net of standard fund fees (2% a year for 10 years, so 80% of capital is invested) and 20% carry once capital is returned. It ends near 4.5x, close to the 5.54x median net TVPI of AngelList's Demo Day funds for 2015–18 batches. RVII's own cash back is in the cash flow table below. Seed fund median, top quartile and top decile come from AngelList's seed-focused funds as of Jan 1, 2026, read across vintages by fund age (2024 vintage at 1.5 years through 2017 at 8.5 years). Small dots are each vintage's actual DPI; the lines never step down, since a fund's cumulative DPI can't fall. No seed-fund percentile data run past 8.5 years, so from year 9 to 15 the median and top-quartile lines continue with Cambridge Associates' US venture benchmark as of June 30, 2020 (all stages, 1,529 funds): the 2011 vintage at 9 years through the 2005 vintage at 15, shown as hollow dots. Cambridge publishes quartiles only, so the top-decile line stops at 8.5 years. These are all venture funds rather than seed funds, and the snapshot predates the 2020–21 exit wave, which later lifted some of these vintages. Where the two overlap, Cambridge's 2012 vintage at 8 years (0.42x median, 0.83x top quartile) sits close to AngelList's seed funds at 8.5 years (0.31x, 0.72x)."
        }
      </li>
      <li>
        <Lead>NAV per share:</Lead> {navSub}
      </li>
      <li>
        <Lead>Exit proceeds against fees:</Lead>
        {" fees run from day one on the prior year-end NAV, which includes holdings at marked value; exit cash arrives years later."}
      </li>
      <li>
        <Lead>Net IRR at each entry valuation:</Lead>
        {` 15-year IRR to a shareholder who bought at the $25 IPO price, after the 4.5% sales load, IPO costs, base fee, expenses and incentive fee, on YC Demo Day outcomes and on average US seed outcomes. The vertical line is the entry valuation set above. Returns for a buyer at ${pxLabel(px)} are in the table below.`}
      </li>
    </NoteList>
  );
}

const VAL_SOURCES: [string, string, string][] = [
  ["https://fortune.com/2014/05/05/each-new-y-combinator-class-worth-more-than-a-billion-dollars-president-says/", "Fortune, May 2014", "(Altman: incoming class averages about $10M)"],
  ["https://techcrunch.com/2015/03/27/a-super-angels-view-on-venture-capital-in-2015", "TechCrunch, Mar 2015", "(YC caps $8–12M; seed note caps $4–6M in 2011 and $4–12M in 2012–13)"],
  ["https://www.renthop.com/blog/?p=13979", "RentHop", "($8M cap seen as too high in 2015)"],
  ["https://www.inc.com/tess-townsend/dave-mcclure-braces-for-startup-valuation-drop.html", "Inc., 2016", "(AngelList average YC valuation $6.5M)"],
  ["https://jaredheyman.medium.com/on-why-you-should-invest-in-the-most-expensive-yc-startups-d5edcc9cb684", "Rebel Fund", "(median caps W21 $15M, Spring 2026 $40M)"],
  ["https://lobstercap.substack.com/p/ycs-record-breaking-w26-demo-day", "Lobster Capital", "(default round W23 $20M, W26 $40M)"],
  ["https://news.crunchbase.com/venture/y-combinator-high-startup-valuations-gray-equidam/", "Crunchbase News, Aug 2023", "(S23 most common caps $15M)"],
  ["https://techcrunch.com/2024/06/07/y-combinator-yc-startups-tiny-seed-rounds-vc-investors-not-interested", "TechCrunch, Jun 2024", "(W24 asks about $15M)"],
  ["https://ycinsight.com/questions/demo-day-and-fundraising", "YC Insight", "(2021 $30M+, 2023 ~$15M, 2025 ~$20M; no source given)"],
];

export function ValNotes() {
  return (
    <NoteList>
      <li>
        <Lead>How the blend works:</Lead>
        {
          " YC doesn't publish Demo Day caps, so each dot is one investor's or reporter's figure for a batch (hover for the measure and source). Ranges count at their midpoint. The blended line is the geometric mean of the figures reported for each year, so it is only as good as a handful of samples, and \"default round\", \"most common terms\" and \"median cap\" are not quite the same measure. No public figures were found for 2016–20 or 2022, so the dotted segment across 2016–20 is a straight join, not data."
        }
      </li>
      <li>
        <Lead>What it says for the model:</Lead>
        {
          " the model's $12M reference for 2015–18 sits at the top of the 2014–15 figures (about $8M blended, $6.5–12M reported). If those batches were really bought nearer $8–10M, the valuation drag at today's prices is bigger than the model assumes."
        }
      </li>
      <li>
        <Lead>Sources:</Lead>{" "}
        {VAL_SOURCES.map(([href, name, what]) => (
          <span key={href}>
            <ExtLink href={href}>{name}</ExtLink>
            {` ${what} · `}
          </span>
        ))}
        <ExtLink href="https://carta.com/data/linkedin-seed-valuations-history-2018-to-2025/">Carta, 2018</ExtLink>
        {" and "}
        <ExtLink href="https://carta.com/data/record-setting-valuations/">Carta, Q4 2023–25</ExtLink>
        {" (US seed median post-money $10M, $16M, $18M, $24M)."}
      </li>
    </NoteList>
  );
}

export function TargetNotes() {
  return (
    <NoteList>
      <li>
        <Lead>Discount to NAV needed:</Lead>
        {
          " RVII's portfolio follows the YC Demo Day outcomes, with every exit multiple scaled by $12M ÷ the entry valuation, and pays all of RVII's fees. For each entry valuation, the gold line is the price at which a share's cash over 15 years, RVII's distributions plus the sale of the share in year 15 at the discount set above, returns 15% a year. The purple line is the price at which it returns 5.54x, the median net multiple of AngelList's Demo Day funds for the 2015–18 YC batches, for comparison. Both are shown as a discount to the Sep 30, 2026 NAV of $23.21 a share; below zero means a premium. The dashed line is today's price."
        }
      </li>
      <li>
        <Lead>Chance of a 15% IRR by entry valuation:</Lead>
        {" share of simulated portfolios (300 per point, every $4M) in which each buyer earns at least 15% a year; the vertical line is the entry valuation set at the top."}
      </li>
      <li>
        <Lead>Share of simulations at or above each IRR:</Lead>
        {
          " read across from any IRR to see how many of the 1,000 simulated portfolios reach it at your entry valuation. The dotted line marks the 15% target and the dashed lines each buyer's median IRR, where half the simulations do better."
        }
      </li>
    </NoteList>
  );
}

/** A collapsible block in the site's style: a full-width summary row with a plus that turns to a minus. */
export function Disclosure({ summary, children, className = "" }: { summary: string; children: ReactNode; className?: string }) {
  return (
    <details className={`group ${className}`}>
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-3 py-2 text-[14px] font-semibold text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
        <span>{summary}</span>
        <span aria-hidden className="ml-auto text-lg font-normal leading-none text-muted group-open:hidden">
          +
        </span>
        <span aria-hidden className="ml-auto hidden text-lg font-normal leading-none text-muted group-open:inline">
          {"\u2212"}
        </span>
      </summary>
      <div className="pb-4">{children}</div>
    </details>
  );
}

export function HowSimWorks() {
  return (
    <Disclosure summary="How the simulation works" className="mt-3 border-t border-rule">
      <ul className="max-w-4xl list-disc space-y-1.5 pl-5 text-[12px] leading-relaxed text-fg-soft marker:text-rule-strong">
        <li>
          {
            "Each simulated portfolio draws RVII's roughly 544 companies one at a time: about 181 per yearly cohort, each landing in an outcome group (failure, small exit, mid-size exit, unicorn, $10B+) with the probabilities of the outcome data selected at the top."
          }
        </li>
        <li>
          {
            "Within each group, exit values vary: a lognormal spread with sigma 0.7 (0.9 for the $10B+ group) around the group's exit value, set so the group's average is unchanged. So a $10B+ company is usually $10–40B, occasionally $100B. The average across simulations matches the expected-value model elsewhere on the page."
          }
        </li>
        <li>
          {
            "Every simulated portfolio then runs through the same fund model: deployment over three years, fees on marked NAV, money-market income, the incentive fee, the payout policy and the year-15 sale price set at the top."
          }
        </li>
        <li>
          {
            "Exit timing is fixed by outcome group, and RVII is assumed to get the batch's average company; picking better or worse companies than the batch would shift every result. Reinvested proceeds use the expected outcome rather than a fresh draw."
          }
        </li>
        <li>
          {
            "This replaces the earlier comparison with seed-fund rankings. A single seed fund holds 30–50 companies, so its results scatter widely; RVII's 544 behave much more like an index, so a top-decile seed-fund multiple is far less than a 10% chance for RVII."
          }
        </li>
      </ul>
    </Disclosure>
  );
}

/** Appendix C: how the model works, and what it leaves out. `buyerNote` names the latest close. */
export function ModelNotes({ buyerNote }: { buyerNote: string }) {
  const items = [
    "Day-1 NAV = pre-IPO seed net assets + IPO proceeds after the 4.5% load − offering and organizational costs. Every share owns the same slice of it.",
    "Fees: 2.00% base fee plus 1.17% other expenses, charged each year on the prior year-end NAV, as the filings charge them on net assets (quarterly there, yearly here). NAV includes holdings at marked value: each company is written up geometrically from cost to its exit value over its years to exit, and failures are written down to zero in a straight line. Real marks move in steps at each funding round, so fees in the middle years could run higher or lower. The 0.11% AFFE is the money-market fund's own cost, already netted in its 3.56% yield, so it is not charged again.",
    "RVII buys into Demo Day seed rounds, not YC's incubation deal (7% for $125K, about $1.8M post). The outcome profile is a Demo Day investor's: bucket shares, exit sizes and timing from YC history, stake kept from the Demo Day SAFE through the priced seed, later rounds and option pools, and a $12M reference price for the 2015–18 batches that have mostly matured. Paying more than $12M scales every exit multiple down in proportion.",
    "Average US seed round data: shares of companies by outcome from CB Insights’ 2008–10 seed funnel (30% exited, about 1% unicorns), Carta’s 2016–20 seed cohort (0.8–5.6% unicorns by price quartile) and AngelList (about 2.5%), with the same exit sizes and dilution as the YC case and timing about a year slower for small exits. The reference price is the 2018 median US seed post-money of $10.7M.",
    "Price and quality are linked: Carta finds seeds in the top price quartile became unicorns about 7x as often as the bottom quartile, while about 6% in every quartile reached 50x their seed price. Paying more partly buys better companies, so the drag here, which holds outcomes fixed, is a conservative reading.",
    "The $12M is an estimate: caps of about $8M already looked rich around 2014–15, the median US seed post-money was about $10.7M in 2018, and YC's default cap reached $20M by 2023.",
    "Deployment: the $185.1M of IPO net proceeds goes out in three equal yearly cohorts, matching the 36-month guidance, at about $340K a check (the S26 average), or about 45 companies per YC batch. Every company in a bucket exits that many years after its cohort.",
    "Uninvested cash earns 3.56% a year. Incentive fee: 20% of cumulative realized gains net of realized losses and unrealized depreciation (the marked-down value of companies still held), no hurdle, paid in the year earned.",
    "Exit proceeds, set at the top: either paid out each year, net of incentive fee, once cash covers checks still to write and a year of fees, or reinvested by RVII in new Demo Day rounds on the same terms. As a perpetual fund with no tender offers or buybacks, RVII can keep capital gains and reinvest them. In both cases the buyer sells in year 15 at NAV less the discount set at the top, with holdings still at marked value.",
    buyerNote,
    "Outcome spread: the 15% section and the price-needed chart simulate 1,000 portfolios company by company (exit values vary lognormally within each outcome group, sigma 0.7, or 0.9 for $10B+). Everything else on the page uses the expected outcome, which equals the average of the simulations.",
    "Not modeled: selection (RVII backs about 45 of 200 or so companies per batch, and founders choose their investors), follow-ons, liquidation preferences, step-ups at funding rounds, changes in the discount before year 15, buybacks, leverage and taxes.",
  ];
  return (
    <ul className="max-w-4xl list-disc space-y-1.5 pl-5 text-[12px] leading-relaxed text-fg-soft marker:text-rule-strong">
      {items.map((t) => (
        <li key={t.slice(0, 40)}>{t}</li>
      ))}
    </ul>
  );
}
