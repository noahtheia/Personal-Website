// The Signals page's pieces: the flags (what markets price that the data do
// not show yet, and regimes whose history says something about returns), the
// table of what today's prices imply for the data, each market reading
// against its own history, and the regime record.

import Link from "next/link";
import { periodLabel } from "@/lib/macro-series";
import { REGIMES } from "@/lib/macro-regime";
import { NEAR_LINE, PASS_T, type FamilyRecord, type RegimeFlag, type RegimeRecord, type StateStat } from "@/lib/regime-signals";
import { LEAD_MONTHS, type MarketReading, type PricingRow, type SignalsView, type Translation } from "@/lib/signals-view";
import { ordinalSuffix } from "./ValuationTable";

// --- formatting ------------------------------------------------------------------------------

const minus = (v: number) => (v < 0 ? "−" : v > 0 ? "+" : "");
const signed = (v: number, digits = 2) => `${minus(v)}${Math.abs(v).toFixed(digits)}`;
const withUnit = (v: number, unit: string, digits = 2) => (unit === "pp" || unit === " pp" ? `${signed(v, digits)} pp` : unit === "%" ? `${v.toFixed(1)}%` : `${signed(v, digits)}σ`);
const ordinal = (p: number) => `${Math.round(p)}${ordinalSuffix(Math.round(p))}`;
const year = (ym: string) => ym.slice(0, 4);
const r2 = (v: number) => v.toFixed(2).replace(/^0/, "").replace(/^-0/, "−");
const tStat = (t: number) => `t ${signed(t, 1).replace(/^\+/, "")}`;
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const regimeLabel = (key: string | undefined) => (key && key in REGIMES ? REGIMES[key as keyof typeof REGIMES].label : "—");

function edgeText(s: StateStat, horizon: number): string {
  const size = `${Math.abs(s.edge).toFixed(1)}% a year ${s.edge >= 0 ? "above" : "below"} average`;
  return `${size} over the next ${horizon} months (${tStat(s.t)}${s.passes ? "" : ", does not pass"})`;
}

// --- flags -----------------------------------------------------------------------------------

const PRICING_TITLE: Record<PricingRow["id"], [string, string]> = {
  growth: ["Markets price weaker growth than the data show", "Markets price stronger growth than the data show"],
  inflation: ["Markets price cooler inflation than the data show", "Markets price hotter inflation than the data show"],
  policy: ["Markets price a lower rate path than the rule calls for", "Markets price a higher rate path than the rule calls for"],
};

function translationText(t: Translation, first: boolean): string {
  if (t.unit === "%") {
    const fit = Math.abs(t.lead.t) < 2 ? `markets add little here (${tStat(t.lead.t)})` : `the market reading lifts the fit's R² from ${r2(t.lead.r2Base)} to ${r2(t.lead.r2With)}, ${tStat(t.lead.t)}`;
    return `${t.label}: about ${t.lead.implied.toFixed(1)}% ${t.outcome}, against ${t.lead.base.toFixed(1)}% from its own trend${t.now ? ` and ${t.now.value.toFixed(1)}% over the ${t.now.label}` : ""}; ${fit}.`;
  }
  if (t.unit === " pp") {
    return `${t.label}: today's pricing has preceded a ${t.lead.implied >= 0 ? "rise" : "fall"} of about ${Math.abs(t.lead.implied).toFixed(2)} pp ${t.outcome.replace("change ", "")}, against an average ${signed(t.lead.base)} pp since ${year(t.lead.from)} (R² ${r2(t.lead.r2With)}, ${tStat(t.lead.t)}).`;
  }
  const move = (v: number) => `${v >= 0 ? "rise" : "fall"} of ${Math.abs(v).toFixed(2)}σ`;
  return `${first ? "Today's prices point to a " : "Prices point to a "}${move(t.lead.implied)} in the ${lower(t.label)} over the next ${LEAD_MONTHS} months; its own drift alone points to a ${move(t.lead.base)} (R² ${r2(t.lead.r2Base)} → ${r2(t.lead.r2With)}, ${tStat(t.lead.t)}).`;
}

function PricingFlag({ row, view, compact }: { row: PricingRow; view: SignalsView; compact: boolean }) {
  const below = row.percentile != null && row.percentile <= 50;
  const share = row.percentile == null ? null : below ? 100 - row.percentile : row.percentile;
  const economy = view.record.families.find((f) => f.id === "economy")?.current;
  const markets = view.record.families.find((f) => f.id === "markets")?.current;
  const regimesDiffer = row.id !== "policy" && economy && markets && economy.key !== markets.key;
  const unit = row.unit === "pp" ? " pp" : "σ";
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">What markets price · {row.label}</p>
      <p className="mt-0.5 text-[14px] font-semibold text-fg">{PRICING_TITLE[row.id][row.gap < 0 ? 0 : 1]}</p>
      <p className="mt-1 text-[12px] leading-relaxed text-fg-soft">
        {row.dataLabel} {withUnit(row.data, unit)}, priced by markets {withUnit(row.market, unit)} ({periodLabel(row.date)}): a gap of {withUnit(row.gap, unit)}
        {share != null ? `, ${below ? "lower" : "higher"} than in ${Math.round(share)}% of months since ${year(row.since)}` : ""}.
        {regimesDiffer ? ` On the growth-inflation map the data sit in ${lower(regimeLabel(economy.key))} and markets price ${lower(regimeLabel(markets.key))}.` : ""}
      </p>
      {compact ? null : (
        <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[12px] leading-relaxed text-fg-soft">
          {row.translations.map((t, i) => (
            <li key={t.label}>{translationText(t, i === 0)}</li>
          ))}
          {row.convergence ? (
            <li>
              When the two sides sat 0.5σ or more apart, the {row.dataPhrase} moved toward the market side within {LEAD_MONTHS} months{" "}
              {Math.round(row.convergence.toward * 100)}% of the time ({row.convergence.months} months since {year(row.since)}).
            </li>
          ) : null}
        </ul>
      )}
    </li>
  );
}

function readingsText(flag: RegimeFlag): string {
  return flag.current.readings.map((r) => `${lower(r.label)} ${withUnit(r.value, r.unit)}`).join(", ");
}

function RegimeFlagItem({ flag, compact }: { flag: RegimeFlag; compact: boolean }) {
  const hits = compact ? flag.hits.slice(0, 2) : flag.hits;
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">
        Regime · {flag.familyTitle}
        {flag.borderline.length ? <span className="ml-1.5 rounded-sm bg-bg px-1 py-px normal-case tracking-normal text-fg-soft">borderline</span> : null}
      </p>
      <p className="mt-0.5 text-[14px] font-semibold text-fg">{flag.state.label}</p>
      <p className="mt-1 text-[12px] leading-relaxed text-fg-soft">
        {readingsText(flag).charAt(0).toUpperCase() + readingsText(flag).slice(1)} ({periodLabel(flag.current.date)}).
      </p>
      <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[12px] leading-relaxed text-fg-soft">
        {hits.map((h) => {
          const parts = Object.entries(h.stats)
            .filter((e): e is [string, StateStat] => e[1] != null)
            .sort((a, b) => Number(b[1].passes) - Number(a[1].passes));
          const months = Math.max(...parts.map(([, s]) => s.inState));
          return (
            <li key={h.asset}>
              <span className="font-medium text-fg">{h.label}:</span> {parts.map(([hz, s]) => edgeText(s, Number(hz))).join("; ")}
              {compact ? "" : `. ${months} months in this state.`}
            </li>
          );
        })}
      </ul>
      {!compact && (flag.borderline.length || flag.thinnest < 36) ? (
        <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
          {flag.borderline.length
            ? `Borderline: ${flag.borderline.map((r) => `${lower(r.label)} sits at ${withUnit(r.value, r.unit)}`).join(" and ")}, within ${NEAR_LINE} of the line, so a small move or revision would change the state. `
            : ""}
          {flag.thinnest < 36 ? `Thin history: ${flag.thinnest} months in this state behind the result.` : ""}
        </p>
      ) : null}
    </li>
  );
}

/**
 * Every flag, pricing first. `compact` trims each to its headline for the overview and lists
 * borderline flags by name only.
 */
export function FlagList({ view, compact = false }: { view: SignalsView; compact?: boolean }) {
  const pricing = view.pricing.filter((p) => p.extreme);
  if (!pricing.length && !view.flags.length) return <p className="text-[12px] text-fg-soft">Nothing passes the bar this month.</p>;
  const shown = compact ? view.flags.filter((f) => !f.borderline.length) : view.flags;
  const named = compact ? view.flags.filter((f) => f.borderline.length) : [];
  return (
    <div>
      <ol className="divide-y divide-rule">
        {pricing.map((row) => (
          <PricingFlag key={row.id} row={row} view={view} compact={compact} />
        ))}
        {shown.map((f) => (
          <RegimeFlagItem key={f.family} flag={f} compact={compact} />
        ))}
      </ol>
      {named.length ? (
        <p className="mt-3 border-t border-rule pt-3 text-[12px] leading-relaxed text-fg-soft">
          <span className="font-medium text-fg">Near the line: </span>
          {named.map((f, i) => (
            <span key={f.family}>
              {i ? "; " : ""}
              {f.state.label} ({lower(f.familyTitle)})
            </span>
          ))}
          . These would flag, but a reading sits close to a boundary between states.
        </p>
      ) : null}
      {!compact && view.conflicts.length ? (
        <p className="mt-3 border-t border-rule pt-3 text-[12px] leading-relaxed text-fg-soft">
          <span className="font-medium text-fg">Where flags disagree: </span>
          {view.conflicts.map((c, i) => (
            <span key={c.asset}>
              {i ? "; " : ""}
              {lower(c.label)} did better in {c.better.map(lower).join(" and ")}, worse in {c.worse.map(lower).join(" and ")}
            </span>
          ))}
          . Firm, longer-history flags deserve more weight than borderline or thin ones.
        </p>
      ) : null}
    </div>
  );
}

// --- what markets price ----------------------------------------------------------------------

function Bar({ value, lim = 3 }: { value: number; lim?: number }) {
  const w = (Math.min(lim, Math.abs(value)) / lim) * 50;
  return (
    <span className="relative block h-3 min-w-[4rem]" aria-hidden>
      <span className="absolute inset-y-0 left-1/2 w-px bg-rule-strong" />
      <span className="absolute inset-y-0.5 rounded-sm bg-fg-soft" style={{ width: `${w}%`, left: value >= 0 ? "50%" : `${50 - w}%` }} />
    </span>
  );
}

function fmtOutcome(t: Translation, v: number): string {
  return t.unit === "%" ? `${v.toFixed(1)}%` : t.unit === " pp" ? `${signed(v)} pp` : `${signed(v)}σ`;
}

export function PricingTable({ rows }: { rows: PricingRow[] }) {
  return (
    <div className="space-y-6">
      {rows.map((row) => {
        const unit = row.unit === "pp" ? " pp" : "σ";
        return (
          <section key={row.id} aria-labelledby={`pricing-${row.id}`}>
            <div className="border-b border-rule-strong pb-2 md:grid md:grid-cols-[minmax(0,1fr)_6rem_6rem_12rem_7rem] md:items-baseline md:gap-x-3">
              <h3 id={`pricing-${row.id}`} className="text-[13px] font-semibold text-fg">
                {row.label}
                <span className="block text-[11px] font-normal text-muted">
                  {row.marketLabel} against the {row.dataPhrase}
                </span>
              </h3>
              <span className="hidden text-right text-[12px] tabular-nums text-fg-soft md:block">
                <span className="block text-[10px] uppercase tracking-wider text-muted">Data</span>
                {withUnit(row.data, unit)}
              </span>
              <span className="hidden text-right text-[12px] tabular-nums text-fg-soft md:block">
                <span className="block text-[10px] uppercase tracking-wider text-muted">Markets</span>
                {withUnit(row.market, unit)}
              </span>
              <span className="mt-1.5 flex items-center gap-2 md:mt-0">
                <span className="w-24 shrink-0 md:w-auto md:flex-1">
                  <Bar value={row.gap} />
                </span>
                <span className="text-[12px] font-semibold tabular-nums text-fg md:w-16 md:text-right">
                  {withUnit(row.gap, unit)}
                  <span className="font-normal text-muted md:hidden">
                    {" "}
                    gap · data {withUnit(row.data, unit)}, markets {withUnit(row.market, unit)}
                  </span>
                </span>
              </span>
              <span className="mt-0.5 block text-[11px] tabular-nums text-muted md:mt-0 md:text-right">
                {row.percentile != null ? `${ordinal(row.percentile)} percentile since ${year(row.since)}` : "—"}
              </span>
            </div>
            <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
              <table className="mt-2 w-full min-w-[520px] text-[12px] tabular-nums">
                <thead>
                  <tr className="text-left text-[10px] font-semibold uppercase tracking-wider text-muted">
                    <th className="py-1 pr-3 font-semibold">What today&apos;s prices imply</th>
                    <th className="px-2 py-1 text-right font-semibold">With prices</th>
                    <th className="px-2 py-1 text-right font-semibold">Data alone</th>
                    <th className="px-2 py-1 text-right font-semibold">Now</th>
                    <th className="px-2 py-1 text-right font-semibold" title="Share of the outcome's variation the fit explains, from the data alone and with the market reading added">
                      R²
                    </th>
                    <th className="py-1 pl-2 text-right font-semibold" title="t-statistic on the market reading, Newey-West">
                      t
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {row.translations.map((t) => {
                    const weak = Math.abs(t.lead.t) < 2;
                    return (
                      <tr key={t.label} className="border-t border-rule">
                        <td className="py-1.5 pr-3 text-fg">
                          {t.label}
                          <span className="block text-[10px] text-muted">
                            {t.outcome}, since {year(t.lead.from)}
                          </span>
                        </td>
                        <td className={`px-2 py-1.5 text-right ${weak ? "text-fg-soft" : "font-semibold text-fg"}`}>{fmtOutcome(t, t.lead.implied)}</td>
                        <td className="px-2 py-1.5 text-right text-fg-soft">{fmtOutcome(t, t.lead.base)}</td>
                        <td className="px-2 py-1.5 text-right text-fg-soft">
                          {t.now ? fmtOutcome(t, t.now.value) : "—"}
                          {t.now && t.unit === "%" ? <span className="block text-[10px] text-muted">{t.now.label}</span> : null}
                        </td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-right text-fg-soft">
                          {t.unit === " pp" ? r2(t.lead.r2With) : `${r2(t.lead.r2Base)} → ${r2(t.lead.r2With)}`}
                        </td>
                        <td className={`py-1.5 pl-2 text-right ${weak ? "text-muted" : "text-fg"}`}>{signed(t.lead.t, 1).replace(/^\+/, "")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {row.convergence ? (
              <p className="mt-1.5 text-[11px] text-muted">
                When markets and the data sat 0.5σ or more apart, the index moved toward markets within {LEAD_MONTHS} months{" "}
                {Math.round(row.convergence.toward * 100)}% of the time ({row.convergence.months} months).
              </p>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

export function MarketBoard({ readings }: { readings: MarketReading[] }) {
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <table className="w-full min-w-[520px] text-[12px] tabular-nums">
        <thead>
          <tr className="border-b border-rule-strong text-left text-[10px] font-semibold uppercase tracking-wider text-muted">
            <th className="py-2 pr-3 font-semibold">Market reading</th>
            <th className="px-2 py-2 text-right font-semibold">Now</th>
            <th className="px-2 py-2 text-center font-semibold">Against the last 10 years</th>
            <th className="py-2 pl-2 text-right font-semibold">Percentile</th>
          </tr>
        </thead>
        <tbody>
          {readings.map((r) => (
            <tr key={r.id} className="border-t border-rule">
              <td className="py-1.5 pr-3 text-fg">
                {r.label}
                <span className="block text-[10px] text-muted">{r.side}</span>
              </td>
              <td className="px-2 py-1.5 text-right text-fg">{r.display}</td>
              <td className="px-2 py-1.5">
                {r.score != null ? (
                  <span className="flex items-center gap-2">
                    <span className="flex-1">
                      <Bar value={r.score} />
                    </span>
                    <span className="w-12 text-right text-fg-soft">{signed(r.score)}σ</span>
                  </span>
                ) : (
                  "—"
                )}
              </td>
              <td className="py-1.5 pl-2 text-right text-fg-soft">
                {r.percentile != null ? ordinal(r.percentile) : "—"}
                <span className="block text-[10px] text-muted">since {year(r.since)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[10px] text-muted">
        Bars run from −3σ to +3σ: each reading&apos;s robust z-score against its prior 10 years, signed so right means more growth or more
        inflation priced. The percentile places today&apos;s reading among every earlier month.
      </p>
    </div>
  );
}

// --- the regime record -----------------------------------------------------------------------

// Diverging pair (validated for colour-vision deficiency) around a neutral midpoint.
const POS: [number, number, number] = [194, 80, 42];
const NEG: [number, number, number] = [37, 99, 184];
const MID: [number, number, number] = [238, 235, 228];

function cellColor(cell: StateStat): { background: string; color: string } {
  const strength = Math.min(1, Math.max(0, (Math.abs(cell.t) - 1.5) / 2.5));
  const pole = cell.t >= 0 ? POS : NEG;
  const rgb = MID.map((m, i) => Math.round(m + (pole[i] - m) * strength)) as [number, number, number];
  const light = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] > 150;
  return { background: `rgb(${rgb.join(",")})`, color: light ? "#0a1628" : "#ffffff" };
}

const halfText = (h: number | null) => (h == null ? "—" : `${signed(h, 1)}%`);

function describeCell(cell: StateStat, state: string, asset: string, horizon: number): string {
  return [
    `${state} → ${asset}, next ${horizon} months`,
    `${signed(cell.after, 1)}% a year over cash, against ${signed(cell.average, 1)}% after every month (${tStat(cell.t)})`,
    `Halves of the sample, in-state less other months: ${halfText(cell.halves[0])} and ${halfText(cell.halves[1])} a year`,
    `${cell.inState} of ${cell.months} months in this state`,
    cell.passes ? "Passes the bar" : "Does not pass the bar",
  ].join("\n");
}

function FamilyRows({ family, record, horizon }: { family: FamilyRecord; record: RegimeRecord; horizon: number }) {
  return (
    <>
      <tr>
        <th colSpan={record.assets.length + 1} className="sticky left-0 bg-surface pb-0.5 pt-2.5 text-left text-[10px] font-semibold uppercase tracking-wider text-muted">
          {family.title} <span className="font-normal normal-case tracking-normal">· from {year(family.from)}</span>
        </th>
      </tr>
      {family.rows.map((r) => {
        const now = family.current?.key === r.key;
        // A state too rare to test anywhere is left out, unless it is today's.
        if (!now && !(r.cells[horizon] ?? []).some(Boolean)) return null;
        return (
          <tr key={r.key}>
            <th
              scope="row"
              className={`sticky left-0 z-10 bg-surface py-0.5 pr-2 text-left leading-tight ${now ? "font-semibold text-fg" : "font-normal text-fg-soft"}`}
              title={`${r.label}: ${r.months} months since ${year(family.from)}${now ? `; the state in ${periodLabel(family.current!.date)}` : ""}`}
            >
              {now ? <span className="mr-1 rounded-sm bg-fg px-1 text-[9px] font-semibold uppercase tracking-wider text-surface">now</span> : null}
              {r.label}
            </th>
            {(r.cells[horizon] ?? []).map((c, j) =>
              c ? (
                <td
                  key={record.assets[j].id}
                  className={`rounded-sm px-0 py-1 text-center ${c.passes ? "font-bold ring-2 ring-inset ring-fg" : ""}`}
                  style={cellColor(c)}
                  title={describeCell(c, r.label, record.assets[j].label, horizon)}
                >
                  {signed(c.edge, 1).replace(/^\+/, "+")}
                </td>
              ) : (
                <td key={record.assets[j].id} className="px-1 py-1 text-center text-muted" title={`${r.months} months in this state: too few to test`}>
                  –
                </td>
              ),
            )}
          </tr>
        );
      })}
    </>
  );
}

export function RegimeMatrix({ record, horizon }: { record: RegimeRecord; horizon: number }) {
  return (
    <div>
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <table className="w-full min-w-[860px] table-fixed border-separate border-spacing-[2px] text-[11px] tabular-nums">
          <colgroup>
            <col className="w-[13rem]" />
            {record.assets.map((a) => (
              <col key={a.id} />
            ))}
          </colgroup>
          <thead>
            <tr className="text-[10px] font-semibold uppercase tracking-wider text-muted">
              <th className="sticky left-0 z-10 bg-surface pb-1 pr-2 text-left font-semibold">State</th>
              {record.assets.map((a) => (
                <th key={a.id} className="px-0.5 pb-1 text-center align-bottom font-semibold normal-case leading-tight tracking-normal" title={a.label}>
                  {a.short}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {record.families.map((f) => (
              <FamilyRows key={f.id} family={f} record={record} horizon={horizon} />
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-muted">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-5 rounded-sm" style={{ background: `rgb(${POS.join(",")})` }} /> Better than average after months in the state
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-5 rounded-sm" style={{ background: `rgb(${NEG.join(",")})` }} /> worse
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-5 rounded-sm" style={{ background: `rgb(${MID.join(",")})` }} /> |t| under 1.5
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-5 rounded-sm ring-2 ring-inset ring-fg" /> Passes: |t| ≥ {PASS_T} and both halves agree
        </span>
      </div>
    </div>
  );
}

/** The overview's link into the page. */
export function SignalsLink({ children = "All signals" }: { children?: React.ReactNode }) {
  return (
    <Link href="/analytics/macro/signals" className="text-[12px] font-medium text-fg-soft hover:text-fg">
      {children} <span aria-hidden>→</span>
    </Link>
  );
}
