"use client";

import { Fragment, useRef, useState } from "react";
import {
  formatMonth,
  legendGradient,
  type AnalyticsView,
  type HeatCell,
} from "@/lib/inflation-stats";

type Heatmap = AnalyticsView["heatmap"];

type MacroHeatmapProps = {
  heatmap: Heatmap;
  legendCss?: string;
  legendLeft?: string;
  legendRight?: string;
  legendCaption?: string;
  legendAria?: string;
  /** Column header above the row names. */
  rowHeader?: string;
  /** Replaces the default note under the legend. */
  footnote?: string;
  srCaption: string;
  ariaLabel: string;
};

export function MacroHeatmap({ legendCss = legendGradient(), ...props }: MacroHeatmapProps) {
  return <InflationHeatmapInner legendCss={legendCss} {...props} />;
}

const HATCH =
  "repeating-linear-gradient(-45deg, #f4f1e8 0 2px, #e3ddd0 2px 4px)";
const CARRY_HATCH =
  "repeating-linear-gradient(45deg, transparent 0 3px, rgba(30,58,95,0.22) 3px 4px)";

export function InflationHeatmap({ heatmap }: { heatmap: Heatmap }) {
  return (
    <MacroHeatmap
      heatmap={heatmap}
      srCaption={`Headline consumer prices, year-over-year. Quarterly averages from 2012,
            then monthly prints through ${heatmap.asOf}. Hatched cells are not yet published.`}
      ariaLabel="Headline consumer price heatmap. Arrow keys move between cells."
    />
  );
}

function InflationHeatmapInner({
  heatmap,
  legendCss,
  legendLeft = "Below trend",
  legendRight = "Above trend",
  legendCaption = "← Inflation running →",
  legendAria = "Color scale from green, below trend, through yellow, to red, above trend",
  rowHeader = "Market",
  footnote,
  srCaption,
  ariaLabel,
}: MacroHeatmapProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ text: string; x: number; y: number } | null>(null);
  const [cursor, setCursor] = useState<{ r: number; c: number } | null>(null);

  const place = (el: HTMLElement, text: string) => {
    if (!text) {
      setHover(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    setHover({ text, x: rect.left + rect.width / 2, y: rect.top });
  };

  const move = (dr: number, dc: number) => {
    const rows = heatmap.rows;
    if (!rows.length) return;
    const startR = cursor?.r ?? 0;
    const startC = cursor?.c ?? 0;
    let r = startR;
    let c = startC + dc;
    if (dr !== 0) {
      r = Math.min(rows.length - 1, Math.max(0, startR + dr));
      c = startC;
    }
    const row = rows[r];
    while (c >= 0 && c < row.cells.length && row.cells[c].kind === "gap") c += dc || 1;
    if (c < 0 || c >= row.cells.length) return;
    setCursor({ r, c });
    const el = boxRef.current?.querySelector<HTMLElement>(`[data-k="${r}-${c}"]`);
    if (el) {
      el.focus();
      place(el, row.cells[c].tip);
    }
  };

  return (
    <div>
      <div
        ref={boxRef}
        tabIndex={0}
        aria-label={ariaLabel}
        onKeyDown={(event) => {
          const key = event.key;
          if (key === "ArrowRight") {
            event.preventDefault();
            move(0, 1);
          } else if (key === "ArrowLeft") {
            event.preventDefault();
            move(0, -1);
          } else if (key === "ArrowDown") {
            event.preventDefault();
            move(1, 0);
          } else if (key === "ArrowUp") {
            event.preventDefault();
            move(-1, 0);
          }
        }}
        onScroll={() => setHover(null)}
        className="relative overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <table className="border-separate border-spacing-px text-left">
          <caption className="sr-only">{srCaption}</caption>
          <thead>
            <tr>
              <th className="sticky left-0 z-20 bg-surface" />
              {heatmap.header.sections.map((section, i) => (
                <th
                  key={`s-${i}`}
                  colSpan={section.span}
                  className={`pb-1 text-center text-[10px] font-semibold uppercase tracking-wider ${
                    section.label ? "text-fg-soft" : ""
                  }`}
                >
                  {section.label}
                </th>
              ))}
            </tr>
            <tr>
              <th className="sticky left-0 z-20 bg-surface" />
              {heatmap.header.years.map((year, i) => (
                <th
                  key={`y-${i}`}
                  colSpan={year.span}
                  className="pb-0.5 text-center text-[9px] font-medium tabular-nums text-muted"
                >
                  {year.label}
                </th>
              ))}
            </tr>
            <tr>
              <th className="sticky left-0 z-20 bg-surface pr-3 text-left text-[10px] font-medium uppercase tracking-wider text-muted">
                {rowHeader}
              </th>
              {heatmap.header.ticks.map((tick, i) => {
                const col = heatmap.columns[i];
                const wide = col?.kind === "month" || col?.kind === "recent" || col?.kind === "latest";
                return (
                  <th
                    key={`t-${i}`}
                    title={tick.title}
                    className={`pb-1 text-center font-medium text-muted ${
                      wide ? "min-w-[1.85rem] text-[10px]" : "w-2 text-[8px]"
                    } ${col?.kind === "latest" ? "min-w-[3.25rem]" : ""}`}
                  >
                    {tick.label}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {heatmap.rows.map((row, r) => (
              <Fragment key={row.id}>
                {row.showGroup ? (
                  <tr>
                    <th
                      className="sticky left-0 z-10 bg-bg py-1.5 pr-3 text-left text-[10px] font-semibold uppercase tracking-wider text-muted"
                      scope="rowgroup"
                    >
                      {row.groupLabel}
                    </th>
                    <td colSpan={heatmap.columns.length} className="bg-bg" />
                  </tr>
                ) : null}
                <tr>
                  <th
                    scope="row"
                    className="sticky left-0 z-10 whitespace-nowrap bg-surface pr-3 text-left text-[13px] font-medium text-fg"
                  >
                    {row.name}
                  </th>
                  {row.cells.map((cell, c) => (
                    <Cell
                      key={cell.key}
                      cell={cell}
                      dataKey={`${r}-${c}`}
                      active={cursor?.r === r && cursor?.c === c}
                      onEnter={(el) => {
                        setCursor({ r, c });
                        place(el, cell.tip);
                      }}
                      onLeave={() => setHover(null)}
                    />
                  ))}
                </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-4 max-w-md">
        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-muted">
          <span>{legendLeft}</span>
          <span>{legendRight}</span>
        </div>
        <div
          className="mt-1 h-2.5 rounded-sm"
          style={{ background: legendCss }}
          role="img"
          aria-label={legendAria}
        />
        <p className="mt-1 text-center text-[10px] uppercase tracking-wider text-muted">{legendCaption}</p>
      </div>
      <p className="mt-2 text-[11px] text-muted">
        {footnote ?? null}
        {footnote ? null : heatmap.monthlyFrom
          ? `Monthly columns are ${formatMonth(heatmap.monthlyFrom, "long")} through ${heatmap.asOf}. `
          : ""}
        {footnote ? null : "Country names stay put while the history scrolls."}
      </p>

      {hover ? (
        <div
          role="tooltip"
          className="pointer-events-none fixed z-50 max-w-[18rem] -translate-x-1/2 -translate-y-[calc(100%+8px)] rounded-sm border border-rule bg-surface px-2.5 py-1.5 text-[11px] leading-snug text-fg shadow-sm"
          style={{ left: hover.x, top: hover.y }}
        >
          {hover.text}
        </div>
      ) : null}
    </div>
  );
}

function Cell({
  cell,
  dataKey,
  active,
  onEnter,
  onLeave,
}: {
  cell: HeatCell;
  dataKey: string;
  active: boolean;
  onEnter: (el: HTMLElement) => void;
  onLeave: () => void;
}) {
  if (cell.kind === "gap") {
    return <td className="w-2 bg-transparent p-0" aria-hidden />;
  }
  const wide = cell.kind === "month" || cell.kind === "recent" || cell.kind === "latest";
  return (
    <td className="p-0">
      <button
        type="button"
        data-k={dataKey}
        tabIndex={-1}
        aria-label={cell.aria || undefined}
        onMouseEnter={(event) => onEnter(event.currentTarget)}
        onMouseLeave={onLeave}
        onFocus={(event) => onEnter(event.currentTarget)}
        onClick={(event) => onEnter(event.currentTarget)}
        className={`block w-full rounded-[2px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
          cell.kind === "latest"
            ? "h-8 min-w-[3.25rem] px-1"
            : wide
              ? "h-7 min-w-[1.85rem]"
              : "h-[18px] w-2"
        } ${active ? "outline outline-2 outline-offset-1 outline-fg" : ""}`}
        style={{
          background: cell.hatched ? undefined : cell.fill ?? "transparent",
          backgroundImage: cell.hatched ? HATCH : cell.carriedForward ? CARRY_HATCH : undefined,
          color: cell.textColor,
        }}
      >
        {cell.label ? (
          <span
            className={`flex h-full flex-col justify-center leading-none ${
              cell.kind === "latest" ? "items-end pr-0.5" : "items-center"
            }`}
          >
            <span className={`tabular-nums ${cell.kind === "latest" ? "text-[12px] font-semibold" : "text-[10px] font-medium"}`}>
              {cell.label}
            </span>
            {cell.sublabel ? (
              <span className="mt-0.5 text-[9px] font-medium uppercase tracking-wide opacity-80">
                {cell.sublabel}
              </span>
            ) : null}
          </span>
        ) : (
          <span className="sr-only">{cell.aria}</span>
        )}
      </button>
    </td>
  );
}
