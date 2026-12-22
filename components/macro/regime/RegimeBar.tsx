"use client";

// Where we are (spec 3.2, 7.1 item 7): the eight named regimes as one
// horizontal bar of calibrated probabilities, the headline (modal name with
// the inflation direction), "since", the mixed chip with the runner-up, and
// any regime-change alert. Hue = growth phase, lightness = inflation (dark
// hot, light cool), so the eight names read as one system. When calibration
// fails (display "words"), every probability is shown as a word.
// Hover, focus or tap a block for its name and probability; the list below
// the bar carries every value without hovering.

import { useState } from "react";
import { StatusIcon } from "@/components/macro/SignalBoard";
import type { NameId } from "@/lib/regime/types";
import { NAME_COLOR, NAME_INK, NAME_LABEL, PHASE_IDS, PHASE_LABEL, fmtMonth, fmtRegimeP, inflationDirWord, nameBlurb, regimeText } from "@/lib/regime/labels";

export type RegimeBarProps = {
  names: { id: NameId; label: string; p: number }[];
  modal: NameId;
  since: string;
  mixed: boolean;
  inflationDir: { p: number; word: "rising" | "flat" | "falling" };
  display: "numeric" | "words";
  alert: string | null;
  frameNote: string;
  /** Show the headline above the bar (default true). */
  headline?: boolean;
};

export function RegimeBar({ names, modal, since, mixed, inflationDir, display, alert, frameNote, headline = true }: RegimeBarProps) {
  const [active, setActive] = useState<NameId | null>(null);
  const fmt = (p: number) => fmtRegimeP(p, display);
  const modalP = names.find((n) => n.id === modal)?.p ?? 0;
  const runnerUp = [...names].filter((n) => n.id !== modal).sort((a, b) => b.p - a.p)[0];

  // Block geometry in percent of the bar.
  let acc = 0;
  const blocks = names.map((n) => {
    const left = acc;
    acc += n.p * 100;
    return { ...n, left, width: n.p * 100 };
  });
  const shown = blocks.find((b) => b.id === active) ?? null;
  const tipCenter = shown ? shown.left + shown.width / 2 : 0;

  return (
    <div>
      {headline ? (
        <div>
          <p className="font-display text-2xl font-semibold leading-tight text-fg">
            {NAME_LABEL[modal]} {fmt(modalP)}
            <span className="text-muted"> · </span>
            {inflationDirWord(inflationDir.word)}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-fg-soft">
            <span>Since {fmtMonth(since)}</span>
            {mixed && runnerUp ? (
              <span className="inline-flex items-center gap-1 rounded-sm border border-dashed border-rule-strong px-1.5 py-px text-[11px] text-fg-soft">
                Mixed: runner-up {runnerUp.label} {fmt(runnerUp.p)}
              </span>
            ) : null}
            <span className="text-muted">{frameNote}</span>
          </p>
        </div>
      ) : null}

      {alert ? (
        <p className="mt-2 inline-flex items-start gap-1.5 rounded-sm border border-[#fbb315]/60 bg-[#fbb315]/10 px-2 py-1 text-[12px] text-fg-soft">
          <span className="mt-px">
            <StatusIcon status="watch" size={13} />
          </span>
          <span>
            <span className="font-semibold text-fg">Regime change: </span>
            {regimeText(alert.replace(/^Regime change:\s*/i, ""), display)}
          </span>
        </p>
      ) : null}

      <div className="relative mt-3" onPointerLeave={() => setActive(null)}>
        <div role="list" aria-label="Named-regime probabilities" className="flex h-8 w-full gap-[2px] overflow-hidden rounded">
          {blocks
            .filter((b) => b.p > 0)
            .map((b) => (
              <div
                key={b.id}
                role="listitem"
                tabIndex={0}
                aria-label={`${b.label}: ${fmt(b.p)}`}
                onPointerEnter={() => setActive(b.id)}
                onFocus={() => setActive(b.id)}
                onBlur={() => setActive(null)}
                onClick={() => setActive(b.id)}
                className={`relative flex h-full min-w-0 items-center overflow-visible rounded-[4px] outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-fg focus-visible:ring-offset-1 ${
                  active && active !== b.id ? "opacity-60" : ""
                }`}
                style={{ flexBasis: `${b.width}%`, flexGrow: 0, flexShrink: 1, background: NAME_COLOR[b.id] }}
              >
                {display === "numeric" && b.p >= 0.12 ? (
                  <span className="pl-1.5 text-[11px] font-semibold tabular-nums" style={{ color: NAME_INK[b.id] }}>
                    {fmt(b.p)}
                  </span>
                ) : null}
              </div>
            ))}
        </div>
        {shown ? (
          <div
            role="status"
            className="pointer-events-none absolute bottom-full z-10 mb-2 w-[15rem] max-w-full rounded-sm border border-rule bg-surface px-2.5 py-1.5 text-[12px] shadow-sm"
            style={{ left: `clamp(0rem, calc(${tipCenter}% - 7.5rem), calc(100% - 15rem))` }}
          >
            <span className="block font-semibold tabular-nums text-fg">{fmt(shown.p)}</span>
            <span className="block text-fg-soft">{shown.label}</span>
            <span className="block text-[11px] text-muted">{nameBlurb(shown.id)}</span>
          </div>
        ) : null}
      </div>

      {/* Every value without hovering: phases across (desktop) or down (phone); hot above cool. */}
      <div className="mt-3">
        <div className="hidden grid-cols-4 gap-x-4 lg:grid">
          {PHASE_IDS.map((ph) => (
            <span key={ph} className="text-[10px] font-semibold uppercase tracking-wider text-muted">
              {PHASE_LABEL[ph]}
            </span>
          ))}
        </div>
        <ul className="mt-1 grid grid-cols-2 gap-x-2 gap-y-1 sm:gap-x-4 lg:grid-flow-col lg:grid-cols-4 lg:grid-rows-2">
          {names.map((n) => (
            <li
              key={n.id}
              className={`flex min-w-0 items-baseline justify-between gap-2 rounded-sm px-1 py-0.5 text-[12px] ${active === n.id ? "bg-bg" : ""} ${n.id === modal ? "font-semibold text-fg" : "text-fg-soft"}`}
            >
              <span className="flex min-w-0 items-baseline gap-1.5 leading-snug">
                <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 translate-y-[1px] rounded-[2px]" style={{ background: NAME_COLOR[n.id] }} />
                <span>{n.label}</span>
              </span>
              <span className="shrink-0 tabular-nums">{fmt(n.p)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-1.5 text-[11px] text-muted">
          Colour: growth phase. Darker: inflation above its 10-year norm; lighter: below.
          {display === "words" ? " Probabilities are shown as words this month: their calibration is outside the band that allows numbers." : ""}
        </p>
      </div>
    </div>
  );
}
