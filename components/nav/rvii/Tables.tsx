// The return model's tables and bar lists, in the site's table style: both datasets at the entry
// valuation, the headline KPIs, the target-IRR table, AngelList's Demo Day funds, the fixed inputs and
// the fund's cash flows. Every cell's text comes from lib/rvii-returns/text.ts.

import type { ReactNode } from "react";
import { BENCHMARKS, type ProfileKey } from "@/lib/rvii-returns/data";
import type { Curves, ModelResult } from "@/lib/rvii-returns/model";
import {
  BUCKET_HEAD,
  DDF_HEAD,
  bothTable,
  bucketRows,
  cashFlowTable,
  ddfRows,
  kpiLabels,
  kpis,
  ladderNote,
  ladderRows,
  simKpiLabels,
  simKpis,
  targetTable,
  termsRows,
  type SimSummary,
  type View,
} from "@/lib/rvii-returns/text";
import { LIGHT, S1 } from "./kit";

const TH = "px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted";
const HEAD_ROW = "border-b border-rule";
/** A first column that stays put while the rest of a wide table scrolls sideways on a phone. */
const PIN = "sticky left-0 z-10 bg-surface";

/**
 * Below the sm breakpoint a wide table stacks each row into a block, as the artifact's .stack did: the
 * head hides, the row's name leads, and each cell shows its column's name (data-l) beside its value.
 */
const STACK = {
  table: "max-sm:block",
  head: "max-sm:hidden",
  body: "max-sm:block",
  row: "max-sm:block max-sm:py-2",
  name: "max-sm:block max-sm:px-0 max-sm:pb-1 max-sm:pt-0 max-sm:font-semibold",
  cell: "max-sm:flex max-sm:gap-3 max-sm:px-0 max-sm:py-0.5 max-sm:text-left max-sm:before:shrink-0 max-sm:before:font-normal max-sm:before:text-muted max-sm:before:content-[attr(data-l)]",
  /** The column names' width: the outcome table's are longer than the benchmarks'. */
  wide: "max-sm:before:w-[8.5rem]",
  narrow: "max-sm:before:w-[6.5rem]",
};

/** "Both datasets at this entry valuation": the selected dataset's row is highlighted. */
export function BothTable({ v, other }: { v: View; other: ModelResult }) {
  const t = bothTable(v, other);
  return (
    <div className="mt-4 overflow-x-auto">
      <table aria-label="Both datasets at this entry valuation" className="w-full table-fixed text-[12px] tabular-nums sm:table-auto sm:text-[13px]">
        <thead>
          <tr className={HEAD_ROW}>
            {t.head.map((h, i) => (
              <th key={i} scope="col" className={`${TH} ${i ? "w-[4.6rem] px-1.5 text-right sm:w-36 sm:px-2" : "pl-0 text-left"}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-rule border-b border-rule">
          {t.rows.map((r) => (
            <tr key={r.name} className={r.on ? "bg-bg font-semibold text-fg" : "text-fg-soft"}>
              <th scope="row" className={`py-2 pl-0 pr-2 text-left ${r.on ? "font-semibold" : "font-normal"}`}>
                {r.on ? <span aria-hidden className="mr-1.5 inline-block h-2 w-2 rounded-full bg-accent-warm align-middle" /> : null}
                {r.name}
              </th>
              <td className="px-1.5 py-2 text-right sm:px-2">{r.ipo}</td>
              <td className="px-1.5 py-2 text-right sm:px-2">{r.mkt}</td>
              <td className="px-1.5 py-2 text-right sm:px-2">{r.gross}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A KPI grid; `hot` tiles carry the site's gold rule. */
export function KpiGrid({ items, cols }: { items: { label: string; value: string; hot?: boolean }[]; cols: string }) {
  return (
    <dl className={`grid gap-px overflow-hidden rounded-sm border border-rule bg-rule ${cols}`}>
      {items.map((k) => (
        <div key={k.label} className={`flex flex-col bg-surface px-3 py-2.5 ${k.hot ? "shadow-[inset_0_2px_0_var(--accent-warm)]" : ""}`}>
          {/* The value reads first, as in the artifact; the term stays first in the markup. */}
          <dt className="order-last mt-1 text-[11px] leading-snug text-muted">{k.label}</dt>
          <dd className="whitespace-nowrap text-lg font-semibold leading-tight tabular-nums text-fg sm:text-xl xl:text-lg 2xl:text-xl">{k.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ModelKpis({ M, px }: { M: ModelResult; px: number }) {
  const k = kpis(M),
    l = kpiLabels(px);
  return (
    <KpiGrid
      cols="grid-cols-2 sm:grid-cols-3 xl:grid-cols-6"
      items={[
        { label: l.ipoM, value: k.ipoM, hot: true },
        { label: l.ipoI, value: k.ipoI },
        { label: l.ipoBack, value: k.ipoBack },
        { label: l.mkt, value: k.mkt, hot: true },
        { label: l.gross, value: k.gross },
        { label: l.fees, value: k.fees },
      ]}
    />
  );
}

export function SimKpis({ o, px }: { o: SimSummary; px: number }) {
  const k = simKpis(o),
    l = simKpiLabels(px);
  return (
    <KpiGrid
      cols="grid-cols-2 lg:grid-cols-5 [&>div:last-child]:col-span-2 lg:[&>div:last-child]:col-span-1"
      items={[
        { label: l.pIpo, value: k.pIpo, hot: true },
        { label: l.pMkt, value: k.pMkt, hot: true },
        { label: l.back, value: k.back },
        { label: l.median, value: k.median },
        { label: l.gross, value: k.gross },
      ]}
    />
  );
}

/** "Highest entry valuation that still earns a target IRR". On a phone its cells wrap, so every column shows. */
export function TargetTable({ C, px }: { C: Curves; px: number }) {
  const t = targetTable(C, px);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[12px] tabular-nums sm:min-w-[36rem]">
        <thead>
          <tr className={HEAD_ROW}>
            {t.head.map((h, i) => (
              <th key={h} scope="col" className={`${TH} align-bottom max-sm:px-1.5 max-sm:tracking-normal ${i ? "text-right" : `${PIN} pl-0 text-left`}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-rule border-b border-rule">
          {t.rows.map((r) => (
            <tr key={r[0]}>
              <th scope="row" className={`${PIN} py-1.5 pl-0 pr-2 text-left align-top font-normal text-fg sm:whitespace-nowrap`}>
                {r[0]}
              </th>
              {r.slice(1).map((c, i) => (
                <td key={i} className="px-2 py-1.5 text-right align-top text-fg-soft max-sm:px-1.5 sm:whitespace-nowrap">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A thin bar on a light track. */
function Bar({ width, color = S1, h = "h-2.5" }: { width: number; color?: string; h?: string }) {
  return (
    <span aria-hidden className={`block ${h} w-full rounded-[2px] bg-rule`}>
      <span className="block h-full rounded-[2px]" style={{ width: `${width}%`, background: color }} />
    </span>
  );
}

/** AngelList Demo Day funds by YC batch. */
export function DdfTable() {
  const rows = ddfRows();
  return (
    <table className="w-full table-fixed text-[12px] tabular-nums">
      <colgroup>
        <col className="w-[7.5rem] sm:w-44" />
        <col />
        <col className="w-[4.25rem] sm:w-24" />
        <col className="w-[3.25rem] sm:w-20" />
      </colgroup>
      <thead>
        <tr className={HEAD_ROW}>
          {DDF_HEAD.map((h, i) => (
            <th key={i} scope="col" className={`${TH} ${i === 0 ? "pl-0 text-left" : "text-right"} ${i === 3 ? "pr-0" : ""}`}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.batch}>
            <th scope="row" className="py-1 pl-0 pr-2 text-left font-normal text-fg">
              {r.batch}
            </th>
            <td className="px-2 py-1 align-middle">
              <Bar width={r.width} />
            </td>
            <td className="px-2 py-1 text-right font-medium text-fg">{r.tvpi}</td>
            <td className="py-1 pl-2 text-right text-muted">{r.irr}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Fund terms, from the prospectus and 10-Q. */
export function TermsGrid() {
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-px overflow-hidden rounded-sm border border-rule bg-rule">
      {termsRows().map(([k, v, n]) => (
        <div key={k} className="bg-surface px-3 py-2.5">
          <dt className="text-[11px] text-muted">{k}</dt>
          <dd className="mt-0.5 text-[13px] font-semibold tabular-nums text-fg">
            {v}
            <small className="mt-0.5 block text-[11px] font-normal leading-snug text-muted">{n}</small>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** What RVII pays against what YC-era investors paid. */
export function Ladder({ v }: { v: View }) {
  return (
    <div>
      {ladderRows(v).map((r) => (
        <div key={r.label} className={`grid grid-cols-[minmax(0,1fr)_4.6em_4.4em] items-center gap-x-2.5 gap-y-1 py-1 text-[12px] tabular-nums ${r.me ? "font-semibold text-fg" : "text-fg-soft"}`}>
          <span className="col-span-full">{r.label}</span>
          <Bar width={r.width} color={r.me ? S1 : LIGHT} h="h-2" />
          <b className={`text-right ${r.me ? "font-semibold" : "font-medium"} text-fg`}>{r.value}</b>
          <em className="text-right font-medium not-italic text-muted">{r.mult}</em>
        </div>
      ))}
      <p className="mt-1.5 text-[11px] leading-relaxed text-muted">{ladderNote(v.pk)}</p>
    </div>
  );
}

/** The outcome groups at the entry valuation. */
export function BucketTable({ pk, M }: { pk: ProfileKey; M: ModelResult }) {
  return (
    <div className="overflow-x-auto">
      <table className={`w-full text-[12px] tabular-nums sm:min-w-[44rem] ${STACK.table}`}>
        <thead className={STACK.head}>
          <tr className={HEAD_ROW}>
            {BUCKET_HEAD.map((h, i) => (
              <th key={h} scope="col" className={`${TH} ${i === 0 ? "pl-0 text-left" : i === 6 ? "w-40 text-left" : "text-right"}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={`divide-y divide-rule border-b border-rule align-top ${STACK.body}`}>
          {bucketRows(pk, M).map((r) => (
            <tr key={r.name} className={STACK.row}>
              <th scope="row" className={`py-2 pl-0 pr-2 text-left font-normal text-fg ${STACK.name}`}>
                {r.name}
              </th>
              {(
                [
                  [r.share, "text-fg-soft"],
                  [r.exit, "text-fg-soft"],
                  [r.kept, "text-fg-soft"],
                  [r.years, "text-fg-soft"],
                  [r.mult, "text-fg"],
                ] as const
              ).map(([c, tone], i) => (
                <td key={i} data-l={BUCKET_HEAD[i + 1]} className={`px-2 py-2 text-right ${tone} ${STACK.cell} ${STACK.wide}`}>
                  {c}
                </td>
              ))}
              <td data-l={BUCKET_HEAD[6]} className={`px-2 py-2 text-left text-fg ${STACK.cell} ${STACK.wide}`}>
                <span className="block min-w-0 flex-1">
                  {r.adds}
                  <span aria-hidden className="mt-1 block h-1.5 rounded-[2px]" style={{ width: `${r.width}%`, background: S1 }} />
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Fund cash flows, $M, the IPO column and years 1 to 15, with the label column pinned on narrow screens. */
export function CashFlowTable({ v }: { v: View }) {
  const t = cashFlowTable(v);
  return (
    <div className="overflow-x-auto">
      <table className="w-max min-w-full text-[12px] tabular-nums">
        <thead>
          <tr className={HEAD_ROW}>
            {t.head.map((h, i) => (
              <th key={h} scope="col" className={`${TH} ${i ? `text-right lg:px-1 ${i === t.head.length - 1 ? "lg:pr-0" : ""}` : `${PIN} pl-0 text-left`}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-rule border-b border-rule">
          {t.rows.map((r) => (
            <tr key={r.label}>
              <th scope="row" className={`${PIN} w-36 min-w-[9rem] py-1.5 pl-0 pr-3 text-left font-normal leading-snug text-fg lg:w-40 lg:min-w-[10rem] lg:pr-2`}>
                {r.label}
              </th>
              {r.cells.map((c, i) => (
                <td key={i} className="whitespace-nowrap px-2 py-1.5 text-right text-fg-soft lg:px-1">
                  {c}
                </td>
              ))}
              <td className={`whitespace-nowrap px-2 py-1.5 text-right lg:pl-1 lg:pr-0 ${r.bold ? "font-semibold text-fg" : ""}`}>{r.total}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const BENCH_HEAD = ["Metric", "Value", "Cohort / as of", "Source", "Feeds"];

/** Appendix B: the benchmarks behind the fixed inputs. */
export function BenchmarkTable() {
  return (
    <div className="overflow-x-auto">
      <table className={`w-full text-[12px] sm:min-w-[48rem] ${STACK.table}`}>
        <thead className={STACK.head}>
          <tr className={HEAD_ROW}>
            {BENCH_HEAD.map((h, i) => (
              <th key={h} scope="col" className={`${TH} text-left ${i ? "" : "pl-0"}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={`divide-y divide-rule border-b border-rule align-top ${STACK.body}`}>
          {BENCHMARKS.map((r) => (
            <tr key={r[0]} className={STACK.row}>
              <th scope="row" className={`py-1.5 pl-0 pr-2 text-left font-normal text-fg ${STACK.name}`}>
                {r[0]}
              </th>
              <td data-l={BENCH_HEAD[1]} className={`px-2 py-1.5 font-medium text-fg ${STACK.cell} ${STACK.narrow}`}>
                {r[1]}
              </td>
              <td data-l={BENCH_HEAD[2]} className={`px-2 py-1.5 text-muted ${STACK.cell} ${STACK.narrow}`}>
                {r[2]}
              </td>
              <td data-l={BENCH_HEAD[3]} className={`px-2 py-1.5 ${STACK.cell} ${STACK.narrow}`}>
                <span className="min-w-0">
                  <ExtLink href={r[4]} blank={false}>
                    {r[3]}
                  </ExtLink>
                </span>
              </td>
              <td data-l={BENCH_HEAD[4]} className={`px-2 py-1.5 text-muted ${STACK.cell} ${STACK.narrow}`}>
                {r[5]}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A source link in the site's underlined style. The artifact opened its chart-note sources in a new tab. */
export function ExtLink({ href, children, blank = true }: { href: string; children: ReactNode; blank?: boolean }) {
  return (
    <a
      href={href}
      {...(blank ? { target: "_blank", rel: "noopener" } : {})}
      className="text-fg underline decoration-rule-strong underline-offset-2 hover:decoration-fg"
    >
      {children}
    </a>
  );
}
