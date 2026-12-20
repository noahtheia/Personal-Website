// The signal track record: every signal against every asset as a table of
// rank correlations, shaded by how far each clears chance, and the few
// relationships that pass the bar with where each signal stands now.

import type { MarketViews, ReliablePair } from "@/lib/market-views";
import type { CellStat, RecordView } from "@/lib/signal-record";
import { RELIABLE_T } from "@/lib/signal-record";
import { periodLabel } from "@/lib/macro-series";

// Diverging pair (validated for colour-vision deficiency) around a neutral midpoint.
const POS: [number, number, number] = [194, 80, 42];
const NEG: [number, number, number] = [37, 99, 184];
const MID: [number, number, number] = [238, 235, 228];

function cellColor(cell: CellStat): { background: string; color: string } {
  const strength = Math.min(1, Math.max(0, (Math.abs(cell.t) - 1.5) / 2.5));
  const pole = cell.ic >= 0 ? POS : NEG;
  const rgb = MID.map((m, i) => Math.round(m + (pole[i] - m) * strength)) as [number, number, number];
  const light = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] > 150;
  return { background: `rgb(${rgb.join(",")})`, color: light ? "#0a1628" : "#ffffff" };
}

const ic = (v: number) => `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(2).replace(/^0/, "")}`;
const pct = (v: number) => (Number.isFinite(v) ? `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%` : "—");

function describeCell(cell: CellStat, signal: string, asset: string, horizon: number): string {
  return [
    `${signal} → ${asset}, next ${horizon} months`,
    `Rank correlation ${ic(cell.ic)} (t ${cell.t.toFixed(1)}); halves ${ic(cell.halves[0])} and ${ic(cell.halves[1])}`,
    `Top third less bottom third: ${pct(cell.spread)} a year`,
    `${cell.n} months, ${periodLabel(cell.from)} to ${periodLabel(cell.to)}`,
    cell.reliable ? "Passes the bar" : "Does not pass the bar",
  ].join("\n");
}

export function RecordMatrix({ view, assets }: { view: RecordView; assets: MarketViews["assets"] }) {
  const groups = [...new Set(view.rows.map((r) => r.group))];
  return (
    <div>
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <table className="w-full min-w-[700px] table-fixed border-separate border-spacing-[2px] text-[11px] tabular-nums">
          <colgroup>
            <col className="w-[8.5rem]" />
            {assets.map((a) => (
              <col key={a.id} />
            ))}
          </colgroup>
          <thead>
            <tr className="text-[10px] font-semibold uppercase tracking-wider text-muted">
              <th className="sticky left-0 z-10 bg-surface pb-1 pr-2 text-left font-semibold">Signal</th>
              {assets.map((a) => (
                <th key={a.id} className="px-0.5 pb-1 text-center align-bottom font-semibold leading-tight" title={`${a.label}, from ${periodLabel(a.from)}`}>
                  {a.short}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <Group key={g} group={g} view={view} assets={assets} />
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-muted">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-5 rounded-sm" style={{ background: `rgb(${POS.join(",")})` }} /> Higher readings came before
          better returns
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-5 rounded-sm" style={{ background: `rgb(${NEG.join(",")})` }} /> before worse returns
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-5 rounded-sm" style={{ background: `rgb(${MID.join(",")})` }} /> |t| under 1.5
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-5 rounded-sm ring-2 ring-fg ring-inset" /> Passes: |t| ≥ {RELIABLE_T} and both halves agree
        </span>
      </div>
    </div>
  );
}

function Group({ group, view, assets }: { group: string; view: RecordView; assets: MarketViews["assets"] }) {
  const rows = view.rows.filter((r) => r.group === group);
  return (
    <>
      <tr>
        <th colSpan={assets.length + 1} className="sticky left-0 bg-surface pb-0.5 pt-2 text-left text-[10px] font-semibold uppercase tracking-wider text-muted">
          {group}
        </th>
      </tr>
      {rows.map((r) => (
        <tr key={r.id}>
          <th scope="row" className="sticky left-0 z-10 truncate whitespace-nowrap bg-surface py-0.5 pr-2 text-left font-normal text-fg" title={r.label}>
            {r.short}
          </th>
          {r.cells.map((c, j) =>
            c ? (
              <td
                key={assets[j].id}
                className={`rounded-sm px-0 py-1 text-center ${c.reliable ? "font-bold ring-2 ring-inset ring-fg" : ""}`}
                style={cellColor(c)}
                title={describeCell(c, r.label, assets[j].label, view.horizon)}
              >
                {ic(c.ic)}
              </td>
            ) : (
              <td key={assets[j].id} className="px-1 py-1 text-center text-muted">
                –
              </td>
            ),
          )}
        </tr>
      ))}
    </>
  );
}

const THIRD: Record<string, string> = { top: "top third", middle: "middle third", bottom: "bottom third" };

function cellNote(cell: CellStat | null): string {
  return cell ? `${ic(cell.ic)}${cell.reliable ? "" : "*"}` : "—";
}

export function ReliableList({ pairs, limit }: { pairs: ReliablePair[]; limit?: number }) {
  const shown = limit ? pairs.slice(0, limit) : pairs;
  if (!shown.length) return <p className="text-[12px] text-fg-soft">No signal and asset pair passes the bar.</p>;
  return (
    <div>
      <table className="w-full text-[12px] tabular-nums">
        <thead>
          <tr className="border-b border-rule-strong text-left text-[10px] font-semibold uppercase tracking-wider text-muted">
            <th className="py-2 pr-3 font-semibold">
              Signal <span className="sm:hidden">→ asset</span>
            </th>
            <th className="hidden px-2 py-2 font-semibold sm:table-cell">Asset</th>
            <th className="hidden px-2 py-2 text-right font-semibold sm:table-cell" title="Rank correlation with the return over cash in the next 3 and 12 months">
              Correlation 3 / 12 mo
            </th>
            <th className="px-2 py-2 font-semibold">Signal now</th>
            <th className="px-2 py-2 text-right font-semibold">After readings like it</th>
            <th className="hidden px-2 py-2 text-right font-semibold sm:table-cell">All months</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((p) => (
            <tr key={`${p.signal}-${p.asset}`} className="border-t border-rule align-top">
              <td className="py-1.5 pr-3 text-fg">
                {p.signalLabel}
                <span className="block text-fg-soft sm:hidden">→ {p.assetLabel}</span>
                <span className="block text-[10px] text-muted sm:hidden">
                  Correlation {cellNote(p.short)} / {cellNote(p.long)}
                </span>
              </td>
              <td className="hidden px-2 py-1.5 text-fg sm:table-cell">{p.assetLabel}</td>
              <td className="hidden whitespace-nowrap px-2 py-1.5 text-right text-fg-soft sm:table-cell">
                {cellNote(p.short)} / {cellNote(p.long)}
              </td>
              <td className="px-2 py-1.5 text-fg-soft">
                <span className="text-fg">{p.display}</span>, {THIRD[p.now.tercile]}
                <span className="block text-[10px] text-muted">{periodLabel(p.now.date)}</span>
              </td>
              <td className="px-2 py-1.5 text-right font-semibold text-fg">
                {pct(p.now.after)}
                <span className="block text-[10px] font-normal text-muted">a year, next {p.horizon} mo</span>
                <span className="block text-[10px] font-normal text-muted sm:hidden">all months {pct(p.now.overall)}</span>
              </td>
              <td className="hidden px-2 py-1.5 text-right text-fg-soft sm:table-cell">{pct(p.now.overall)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
