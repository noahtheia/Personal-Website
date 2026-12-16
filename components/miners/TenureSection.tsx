// Management tab: the record under the current chief executive. Shareholder
// return since the start of the tenure against GDX and gold, ROIC over the
// fiscal years in office and cash paid out. Falls back to the last five years
// when the start date is not known. Server-rendered around a client chart.

import { TrackRecordChart } from "@/components/miners/TrackRecordChart";
import { TIER_PLURAL, pp } from "@/components/miners/ReturnsSection";
import {
  findCeo,
  fiscalLabel,
  monthLabel,
  rebaseAt,
  shiftMonth,
  tenureRecord,
  tenureStart,
  type Return,
} from "@/lib/gold-miner-history";
import { fxToUsd, historyFor, minerHistory, roicPeers } from "@/lib/gold-miners-data";
import { pct, usdM, type MinerCompany } from "@/lib/gold-miners";

const INK = "#0a1628";
const GDX = "#f47230";
const GOLD = "#c99700";
const MAX_YEARS = 10;

const tone = (v: number | null | undefined) => (v == null ? "text-muted" : v < 0 ? "text-[#b23a3a]" : "text-fg");

/** "+85%" cumulative with the yearly rate when the period runs a year or more. */
function returnText(r: Return | null): { main: string; sub: string } {
  if (!r) return { main: "—", sub: "" };
  const cum = `${r.cumulative >= 0 ? "+" : ""}${pct(r.cumulative, 0)}`;
  return { main: cum, sub: r.months >= 12 ? `${pct(r.annualized)} a year` : `${r.months} months, not annualized` };
}

function Stat({ label, main, sub, mainClass }: { label: string; main: string; sub?: string; mainClass?: string }) {
  return (
    <div className="bg-surface px-3 py-2.5">
      <dt className="text-[10px] uppercase tracking-wider text-muted">{label}</dt>
      <dd className={`mt-0.5 text-[17px] font-semibold tabular-nums ${mainClass ?? "text-fg"}`}>{main}</dd>
      {sub ? <dd className="text-[11px] tabular-nums text-fg-soft">{sub}</dd> : null}
    </div>
  );
}

export function TenureSection({ company }: { company: MinerCompany }) {
  const h = historyFor(company.slug);
  const last = h?.monthlyUsd.at(-1)?.[0];
  if (!h || !last) return null;
  const { benchmarks } = minerHistory();
  const ceo = findCeo(company.management.people);
  const known = tenureStart(ceo?.since);
  const start = known ?? shiftMonth(last, -60);
  const fx = h.fundamentals ? (fxToUsd(h.fundamentals.currency) ?? 1) : 1;
  const record = tenureRecord(h, benchmarks, start, fx);
  if (!record) return null;

  const months = record.company?.months ?? 0;
  // Short tenures get the three years before them for context; the lines still meet at 100 at the start.
  const chartFrom = months < 36 ? [shiftMonth(last, -36), h.monthlyUsd[0][0]].reduce((a, b) => (a > b ? a : b)) : record.from;
  const shownFrom = chartFrom < record.from ? chartFrom : record.from;
  const line = (data: typeof h.monthlyUsd) => rebaseAt(data, record.from, shownFrom);
  const peers = roicPeers(company.tier);
  const peerYears = record.roic.map((r) => peers.byYear[r.year]?.median).filter((v): v is number => v != null);
  const peerAvg = peerYears.length === record.roic.length && peerYears.length ? peerYears.reduce((a, b) => a + b, 0) / peerYears.length : null;
  const company3 = returnText(record.company);
  const gdx = returnText(record.gdx);
  const gold = returnText(record.gold);
  const years = [...record.years].reverse().slice(0, MAX_YEARS);
  const surname = ceo?.name.split(/\s+/).at(-1) ?? "";

  const heading = known && ceo ? `Track record under ${ceo.name}` : "Five-year shareholder record";
  const fromText = `${monthLabel(record.from)} close`;

  return (
    <section id="track-record">
      <h2 className="font-display text-xl font-semibold tracking-tight">{heading}</h2>
      <p className="mt-1 max-w-3xl text-[13px] leading-relaxed text-fg-soft">
        {known && ceo ? (
          <>
            {ceo.title}, in the role since {ceo.since}. Returns run from the {fromText}
            {record.clipped ? ", the first month with prices for the company, GDX and gold" : ""} to {monthLabel(last)}, in US dollars with dividends
            reinvested.
            {months < 12 ? " Under a year in the role is too short to judge; the chart shows the three years before for context." : null}
          </>
        ) : (
          <>
            {ceo ? `${ceo.name}'s start date as chief executive was not found` : "No chief executive is named"}, so this shows the
            five years from the {fromText} to {monthLabel(last)}, in US dollars with dividends reinvested.
          </>
        )}
      </p>

      <dl className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-rule bg-rule sm:grid-cols-3 lg:grid-cols-5">
        <Stat label={`${company.ticker} return`} main={company3.main} sub={company3.sub} mainClass={tone(record.company?.cumulative)} />
        <Stat
          label="Gold miners (GDX)"
          main={gdx.main}
          sub={record.company && record.gdx ? `${company.ticker} ${pp(record.company.annualized, record.gdx.annualized)}${months >= 12 ? " a year" : ""}` : gdx.sub}
        />
        <Stat
          label="Gold"
          main={gold.main}
          sub={record.company && record.gold ? `${company.ticker} ${pp(record.company.annualized, record.gold.annualized)}${months >= 12 ? " a year" : ""}` : gold.sub}
        />
        <Stat
          label="ROIC in the role"
          main={record.pooledRoic != null ? pct(record.pooledRoic) : "—"}
          sub={
            record.roic.length
              ? `${record.roic.length} fiscal year${record.roic.length > 1 ? "s" : ""}${peerAvg != null ? `; ${TIER_PLURAL[company.tier].toLowerCase()} ${pct(peerAvg)}` : ""}`
              : "No fiscal year closed yet in the data"
          }
          mainClass={tone(record.pooledRoic)}
        />
        <Stat
          label="Cash returned"
          main={record.roic.length ? usdM(record.cashReturnedUsd) : "—"}
          sub={record.roic.length ? "Dividends and buybacks, same years" : ""}
        />
      </dl>

      <div className="mt-4">
        <TrackRecordChart
          base={record.from}
          baseLabel={known && ceo ? `${surname} from ${monthLabel(shiftMonth(record.from, 1))}` : `Start ${monthLabel(record.from)}`}
          lines={[
            { key: "company", label: company.ticker, color: INK, data: line(h.monthlyUsd), detail: company3.main, bold: true },
            { key: "gdx", label: "Gold miners (GDX)", color: GDX, data: line(benchmarks.gdx.monthlyUsd), detail: gdx.main },
            { key: "gold", label: "Gold", color: GOLD, data: line(benchmarks.gold.monthlyUsd), detail: gold.main },
          ]}
        />
      </div>

      {years.length ? (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[30rem] max-w-2xl text-[12px] tabular-nums">
            <caption className="pb-1.5 text-left text-[11px] font-semibold uppercase tracking-wider text-muted">
              Calendar-year returns{known && ceo ? " in the role" : ""}
            </caption>
            <thead>
              <tr className="border-b border-rule text-[10px] uppercase tracking-wider text-muted">
                <th scope="col" className="py-1 pr-2 text-left font-semibold">
                  Year
                </th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">
                  {company.ticker}
                </th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">
                  GDX
                </th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">
                  Gold
                </th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">
                  vs GDX
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {years.map((y) => (
                <tr key={y.year}>
                  <th scope="row" className="py-1.5 pr-2 text-left font-normal text-fg-soft">
                    {y.year}
                    {y.partial ? <span className="text-muted"> to date</span> : null}
                  </th>
                  <td className={`px-2 py-1.5 text-right font-semibold ${tone(y.company)}`}>{pct(y.company)}</td>
                  <td className={`px-2 py-1.5 text-right ${tone(y.gdx)}`}>{pct(y.gdx)}</td>
                  <td className={`px-2 py-1.5 text-right ${tone(y.gold)}`}>{pct(y.gold)}</td>
                  <td className={`whitespace-nowrap px-2 py-1.5 text-right ${tone(y.gdx != null ? y.company - y.gdx : null)}`}>{pp(y.company, y.gdx)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {record.years.length > MAX_YEARS ? (
            <p className="mt-1 text-[10px] text-muted">Latest {MAX_YEARS} of {record.years.length} years shown.</p>
          ) : null}
        </div>
      ) : null}

      {record.roic.length ? (
        <p className="mt-3 max-w-3xl text-[11px] text-fg-soft">
          ROIC by fiscal year in the role:{" "}
          {record.roic.map((r, i) => (
            <span key={r.fy}>
              {i ? ", " : ""}
              {fiscalLabel(r.fy)} <span className={`font-semibold tabular-nums ${tone(r.roic)}`}>{pct(r.roic)}</span>
            </span>
          ))}
          .
        </p>
      ) : null}

      <p className="mt-2 max-w-3xl text-[10px] leading-relaxed text-muted">
        Share prices go back to 2005 where the company was listed; reported financials cover only the last four fiscal years, so
        ROIC and cash returned are for the part of a long tenure those years cover. The start date comes from the profile below
        and is to the month only where the profile gives one. Past returns depend heavily on the gold price and on where a
        company was in its build cycle; they are context, not a forecast.
      </p>
    </section>
  );
}
