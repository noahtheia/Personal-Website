// Signals v2's one live tilt, commodity reversal (research/v2/PROTOCOL.md
// section 6 and amendment A41): the newest probabilities, what the held-out test
// showed, the live record so far and the limits. It is never called a call
// before 36 live months say so. The numbers come from data/signals-v2.json; the
// page passes them in.

import type { ReactNode } from "react";
import { fmtDayYear, fmtMonth, fmtMonthSpan, fmtPct, num, signed } from "@/lib/regime/labels";
import { CALL_MONTHS, commodityLabel, covers, firstIssue, forecastStatus, type V2Entry, type V2Live } from "@/lib/v2/live/view";
import { FIRST_LIVE } from "@/lib/v2/live/rules";
import { KeyFacts, ZBar } from "./evidence";
import { HowToRead, OpenLink, Tag } from "./ui";

/** Members named on each side before the full list. */
const SHOWN = 5;

type Latest = NonNullable<V2Live["latest"]>;

const pct = (x: number, digits = 1) => fmtPct(x * 100, digits);
/** A Brier skill, signed: "+0.86%". */
const skill = (x: number) => `${signed(x * 100, 2)}%`;

function Members({ title, members, latest }: { title: string; members: Latest["members"]; latest: Latest }) {
  const most = Math.max(...latest.members.map((m) => Math.abs(m.p - latest.clim)), 1e-9);
  return (
    <div>
      <h4 className="text-[10px] font-semibold uppercase tracking-wider text-muted">{title}</h4>
      <ol className="mt-1.5 divide-y divide-rule">
        {members.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-3 py-1.5 text-[13px]">
            <span className="min-w-0 text-fg">{commodityLabel(m.id)}</span>
            <span className="flex shrink-0 items-center gap-2.5">
              <ZBar z={((m.p - latest.clim) / most) * 3} />
              <span className="w-12 text-right tabular-nums text-fg">{pct(m.p)}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Forecast({ latest }: { latest: Latest }) {
  const n = latest.members.length;
  const side = Math.min(SHOWN, Math.floor(n / 2));
  return (
    <div className="mt-4 border-t border-rule pt-4">
      <p className="text-[13px] leading-relaxed text-fg-soft">
        <span className="font-medium text-fg">{fmtMonthSpan(...covers(3, latest.formation))}: </span>
        the chance that each beats the average of the group, from {fmtMonth(latest.formation)} prices, issued {fmtDayYear(latest.issuedAt.slice(0, 10))}. The usual chance is{" "}
        {pct(latest.clim)}; the bars show the distance from it.
      </p>
      <div className="mt-3 grid gap-x-8 gap-y-4 sm:grid-cols-2">
        <Members title="Most likely to beat the average" members={latest.members.slice(0, side)} latest={latest} />
        <Members title="Least likely" members={latest.members.slice(-side).reverse()} latest={latest} />
      </div>
      <HowToRead label={`All ${n} commodities`} className="mt-3">
        <ul className="grid grid-cols-2 gap-x-6 gap-y-1 text-[12px] sm:grid-cols-3">
          {latest.members.map((m) => (
            <li key={m.id} className="flex justify-between gap-2">
              <span>{commodityLabel(m.id)}</span>
              <span className="tabular-nums text-fg">{pct(m.p)}</span>
            </li>
          ))}
        </ul>
        {latest.without.length ? <p>No forecast this month, because a price is missing: {latest.without.map(commodityLabel).join(", ")}.</p> : null}
      </HowToRead>
    </div>
  );
}

export function CommodityTilt({ entry, live, month, methodHref }: { entry: V2Entry; live: V2Live; /** The month the page is built in. */ month: string; methodHref: string }) {
  const status = forecastStatus(3, live, month);
  const { heldOut, explored, predicted } = entry;
  const { record } = live;
  let body: ReactNode;
  if (live.state === "withdrawn") {
    body = (
      <p className="mt-3 text-[13px] leading-relaxed text-fg-soft">
        Withdrawn: after {record.liveMonths} live months neither its Brier skill nor its net Sharpe ratio was above zero, so its forecasts are no longer shown as a view.
      </p>
    );
  } else if (status === "current") {
    body = <Forecast latest={live.latest!} />;
  } else if (status === "ended") {
    body = (
      <p className="mt-3 text-[13px] leading-relaxed text-fg-soft">
        No current forecast: the last one was about {fmtMonthSpan(...covers(3, live.latest!.formation))}, which is over. New ones have been missed.
      </p>
    );
  } else {
    body = (
      <p className="mt-3 text-[13px] leading-relaxed text-fg-soft">
        <span className="font-medium text-fg">No forecast yet. </span>
        The first uses {fmtMonth(FIRST_LIVE)} prices, is due in {fmtMonth(firstIssue(3))} and covers {fmtMonthSpan(...covers(3, FIRST_LIVE))}.
      </p>
    );
  }
  return (
    <article aria-labelledby="commodity-tilt-head" className="rounded-sm border border-rule bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-1.5">
        {live.state === "call" ? (
          <Tag kind="call">Call</Tag>
        ) : live.state === "withdrawn" ? (
          <Tag kind="context">Withdrawn</Tag>
        ) : (
          <>
            <Tag kind="tested">Tilt</Tag>
            <Tag kind="watch">Not a call</Tag>
          </>
        )}
      </div>
      <h3 id="commodity-tilt-head" className="mt-2 font-display text-lg font-semibold leading-snug text-fg">
        Commodities that lagged for years have tended to catch up
      </h3>
      <p className="mt-1 max-w-[48rem] text-[13px] leading-relaxed text-fg-soft">
        Each of 26 commodities gets a chance of beating the group&apos;s average over three months, based on how its price did over the four years that ended a
        year ago. The laggards have tended to do better.
      </p>
      {body}
      <KeyFacts
        className="mt-4 border-t border-rule pt-4"
        items={[
          {
            label: "Brier skill, held-out test",
            value: skill(heldOut.bss),
            note: `against giving every commodity the same, average chance; ${heldOut.members} commodities the design had not seen, ${heldOut.months[0].slice(0, 4)} to ${heldOut.months[1].slice(0, 4)}`,
          },
          { label: "Sharpe ratio, held-out test", value: num(heldOut.netSharpe, 2), note: `after trading costs; ${num(explored.netSharpe, 2)} on the commodities it was chosen on` },
          {
            label: "Expected live",
            value: `${skill(predicted.bss[1])} to ${skill(predicted.bss[0])}`,
            note: `Brier skill, written down before the test; Sharpe ratio ${num(predicted.netSharpe[1], 2)} to ${num(predicted.netSharpe[0], 2)}`,
          },
          {
            label: "Live record",
            value: `${record.liveMonths} of ${CALL_MONTHS} months`,
            note:
              record.bss === null
                ? "needed before it can be a call, with Brier skill and Sharpe ratio above zero"
                : `Brier skill ${skill(record.bss)} over ${record.scoredMonths} scored ${record.scoredMonths === 1 ? "month" : "months"}${record.netSharpe === null ? "" : `, Sharpe ratio ${num(record.netSharpe, 2)}`}`,
          },
        ]}
      />
      <p className="mt-4 max-w-[48rem] text-[12px] leading-relaxed text-muted">
        <span className="font-medium text-fg-soft">Limits: </span>
        the edge on any one forecast is small. In the held-out test, a portfolio built on it once fell {pct(heldOut.netMaxDrawdown, 0)} from its peak. Prices are
        monthly averages, not prices you could trade at. Data: World Bank Commodity Price Data (CC BY 4.0); cash return from the Kenneth R. French Data Library.
      </p>
      <p className="mt-2">
        <OpenLink href={methodHref}>How it was tested, and the signals that failed</OpenLink>
      </p>
    </article>
  );
}
