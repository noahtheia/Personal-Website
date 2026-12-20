// GDP nowcasts for the quarter in progress, and how close each model's final
// estimate has come to BEA's advance estimate. Server-rendered around the
// client line charts.

import { Fragment } from "react";
import { periodLabel } from "@/lib/macro-series";
import { NOWCAST_COLORS, SOURCES, type Accuracy, type NowcastView } from "@/lib/nowcast";
import { Figure } from "./Figure";
import { MacroLineChart } from "./MacroLineChart";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-17" → "17 Dec". */
function shortDay(day: string): string {
  return `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
}

function rate(v: number | null | undefined, digits = 1): string {
  if (v == null) return "—";
  const body = Math.abs(v).toFixed(digits);
  return `${v < 0 && body !== (0).toFixed(digits) ? "−" : ""}${body}%`;
}

function change(v: number | null | undefined): string {
  if (v == null) return "";
  const body = Math.abs(v).toFixed(1);
  if (body === "0.0") return "0.0";
  return `${v > 0 ? "+" : "−"}${body}`;
}

function changeNote(v: number | null, previousDay: string | null): string {
  if (v == null || !previousDay) return "first estimate";
  const c = change(v);
  return c === "0.0" ? `unchanged from ${shortDay(previousDay)}` : `${c} pt from ${shortDay(previousDay)}`;
}

function Tile({ label, color, value, note, className = "" }: { label: string; color?: string; value: string; note: string; className?: string }) {
  return (
    <div className={`rounded-sm border border-rule p-3 ${className}`}>
      <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
        {color ? <span aria-hidden className="inline-block h-0.5 w-4 rounded-full" style={{ background: color }} /> : null}
        {label}
      </div>
      <p className="mt-1 font-display text-3xl font-semibold tabular-nums tracking-tight text-fg">{value}</p>
      <p className="mt-1 text-[11px] leading-snug text-fg-soft">{note}</p>
    </div>
  );
}

export function NowcastFigure({ view }: { view: NowcastView }) {
  const { latest, lastReleased: last } = view;
  const gap = latest.gdpnow && latest.nyfed ? latest.nyfed.value - latest.gdpnow.value : null;
  return (
    <Figure
      id="nowcasts"
      title={`GDP nowcasts for ${view.quarterLabel}`}
      subtitle="Atlanta Fed GDPNow and New York Fed Staff Nowcast · real GDP growth, percent at an annual rate"
      caption={
        <p>
          GDPNow (Federal Reserve Bank of Atlanta) adds up forecasts of the parts of GDP (consumer spending, investment,
          government, trade and inventories) and updates after each major data release. The New York Fed Staff Nowcast is a
          dynamic factor model that reads a wide set of monthly data and updates on Fridays; it starts on a quarter before
          the quarter begins, so its line runs back further. Neither is an official forecast of either bank. A quarter&apos;s
          nowcasts end when BEA publishes its advance estimate, about four weeks after the quarter closes.
        </p>
      }
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {SOURCES.map((s) => {
          const l = latest[s.key];
          return (
            <Tile
              key={s.key}
              label={s.label}
              color={NOWCAST_COLORS[s.key]}
              value={rate(l?.value)}
              note={l ? `${shortDay(l.day)} · ${changeNote(l.change, l.previousDay)}` : "No estimate for this quarter yet"}
            />
          );
        })}
        {last ? (
          <Tile
            className="col-span-2 sm:col-span-1"
            label={`${last.quarterLabel} advance estimate`}
            value={rate(last.advance)}
            note={`BEA, ${shortDay(last.advanceDate)} · final nowcasts: GDPNow ${rate(last.finals.gdpnow)}, New York Fed ${rate(last.finals.nyfed)}`}
          />
        ) : null}
      </div>
      {gap != null ? (
        <p className="mt-3 text-[12px] leading-snug text-fg-soft">
          {Math.abs(gap) < 0.05
            ? "The two models agree."
            : `The New York Fed's estimate is ${Math.abs(gap).toFixed(1)} points ${gap > 0 ? "above" : "below"} GDPNow's.`}
        </p>
      ) : null}

      <div className="mt-4">
        <MacroLineChart model={view.currentChart} table={false} height={220} hint="Hover or tap the chart to read each estimate on that day." />
      </div>

      <h3 className="mt-5 text-[11px] font-semibold uppercase tracking-wider text-muted">Every update this quarter</h3>
      <div className="mt-2 max-h-72 overflow-auto rounded-sm border border-rule">
        <table className="w-full text-[11px] tabular-nums">
          <thead className="sticky top-0 bg-surface">
            <tr className="border-b border-rule text-left text-muted">
              <th className="px-2 py-1 font-medium">Date</th>
              <th className="px-2 py-1 text-right font-medium">GDPNow</th>
              <th className="px-2 py-1 text-right font-medium">Change</th>
              <th className="px-2 py-1 text-right font-medium">NY Fed</th>
              <th className="px-2 py-1 text-right font-medium">Change</th>
              <th className="hidden px-2 py-1 font-medium sm:table-cell">Releases behind the GDPNow update</th>
            </tr>
          </thead>
          <tbody>
            {view.updates.map((u) => (
              <Fragment key={u.day}>
                <tr className={`align-top ${u.releases ? "sm:border-b" : "border-b"} border-rule last:border-0`}>
                  <td className="whitespace-nowrap px-2 py-1 text-fg-soft">{shortDay(u.day)}</td>
                  <td className="px-2 py-1 text-right font-medium text-fg">{u.gdpnow == null ? "—" : rate(u.gdpnow)}</td>
                  <td className="px-2 py-1 text-right text-fg-soft">{change(u.gdpnowChange)}</td>
                  <td className="px-2 py-1 text-right font-medium text-fg">{u.nyfed == null ? "—" : rate(u.nyfed)}</td>
                  <td className="px-2 py-1 text-right text-fg-soft">{change(u.nyfedChange)}</td>
                  <td className="hidden px-2 py-1 text-fg-soft sm:table-cell">{u.releases}</td>
                </tr>
                {/* On a phone the releases go on a line of their own under the numbers. */}
                {u.releases ? (
                  <tr className="border-b border-rule last:border-0 sm:hidden">
                    <td colSpan={5} className="px-2 pb-1.5 pt-0 text-muted">
                      {u.releases}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </Figure>
  );
}

function AccuracyRow({ label, a }: { label: string; a: Accuracy }) {
  return (
    <tr className="border-b border-rule last:border-0">
      <th scope="row" className="px-2 py-1 text-left font-medium text-fg">
        {label}
      </th>
      <td className="px-2 py-1 text-right text-fg-soft">{a.quarters}</td>
      <td className="whitespace-nowrap px-2 py-1 text-right text-fg-soft">{a.from ? periodLabel(a.from) : "—"}</td>
      <td className="px-2 py-1 text-right font-medium text-fg">{a.mae == null ? "—" : a.mae.toFixed(2)}</td>
      <td className="px-2 py-1 text-right text-fg-soft">{a.rmse == null ? "—" : a.rmse.toFixed(2)}</td>
      <td className="px-2 py-1 text-right text-fg-soft">{a.within1 == null ? "—" : `${Math.round(a.within1 * 100)}%`}</td>
    </tr>
  );
}

export function NowcastAccuracyFigure({ view }: { view: NowcastView }) {
  const { all, common } = view.accuracy;
  const showCommon = common.gdpnow.quarters > 0 && common.gdpnow.quarters < all.gdpnow.quarters;
  return (
    <Figure
      id="nowcast-accuracy"
      title="How close the nowcasts have come"
      subtitle="Final nowcast less BEA's advance estimate · percentage points, by quarter"
      caption={
        <p>
          Misses in percentage points; the same span is the quarters the New York Fed has covered. A model&apos;s final
          nowcast is its last estimate for the quarter: GDPNow&apos;s comes the day before BEA&apos;s advance
          estimate, the New York Fed&apos;s in the same week. Above zero means the nowcast was too high. The yardstick is the
          advance estimate, the first of BEA&apos;s three, which is itself revised later. GDPNow&apos;s largest misses came in
          2020, when output swung by 30% at an annual rate; in early 2025 a surge in gold imports pulled its standard model
          down, and the Atlanta Fed began publishing a gold-adjusted version alongside it. The New York Fed&apos;s history
          starts with its model&apos;s relaunch in 2023.
        </p>
      }
    >
      <div className="overflow-x-auto rounded-sm border border-rule">
        <table className="w-full text-[11px] tabular-nums">
          <thead>
            <tr className="border-b border-rule text-muted">
              <th className="px-2 py-1 text-left font-medium">Model</th>
              <th className="px-2 py-1 text-right font-medium">Quarters</th>
              <th className="px-2 py-1 text-right font-medium">Since</th>
              <th className="px-2 py-1 text-right font-medium">Mean miss</th>
              <th className="px-2 py-1 text-right font-medium">RMS miss</th>
              <th className="px-2 py-1 text-right font-medium">Within 1 pt</th>
            </tr>
          </thead>
          <tbody>
            <AccuracyRow label="GDPNow" a={all.gdpnow} />
            {showCommon ? <AccuracyRow label="GDPNow, same span" a={common.gdpnow} /> : null}
            <AccuracyRow label="New York Fed" a={all.nyfed} />
          </tbody>
        </table>
      </div>
      <div className="mt-4">
        <MacroLineChart model={view.errorChart} />
      </div>
    </Figure>
  );
}
