"use client";

// The analog strip (spec 3.5, 7.1 item 7): the closest past spells to
// today's whole state, placed on a timeline from the start of the history,
// each coloured by the named regime it was in at the time. Hover, focus or
// tap a spell for its months, weight share and the mean 12-month outcomes
// that followed; the list under the timeline carries the same without
// hovering.

import { useState } from "react";
import type { RegimeView } from "@/lib/regime/schema";
import { NAME_COLOR, NAME_LABEL, TARGET_SHORT, fmtMonthSpan, fmtPp, fmtProb, fmtYears } from "@/lib/regime/labels";

export type AnalogStripProps = {
  analogs: RegimeView["analogs"];
  /** First and last month of the timeline, "YYYY-MM" (history start and the decision month). */
  from: string;
  to: string;
};

function monthNumber(ym: string): number {
  return Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;
}

export function AnalogStrip({ analogs, from, to }: AnalogStripProps) {
  const [active, setActive] = useState<number | null>(null);
  const t0 = monthNumber(from);
  const t1 = monthNumber(to) + 1;
  const at = (ym: string, end = false) => ((monthNumber(ym) + (end ? 1 : 0) - t0) / (t1 - t0)) * 100;
  const embargo = Math.max(0, at(to, true) - (36 / (t1 - t0)) * 100);
  const firstDecade = Math.ceil(Number(from.slice(0, 4)) / 10) * 10;
  const decades: number[] = [];
  for (let y = firstDecade; y <= Number(to.slice(0, 4)); y += 10) decades.push(y);
  const spells = analogs.spells;
  const listed = spells.reduce((s, x) => s + x.share, 0);
  const shown = active != null ? spells[active] : null;

  return (
    <div>
      <p className="text-[13px] leading-relaxed text-fg-soft">
        <span className="font-medium text-fg">Closest past spells: </span>
        {spells.map((s, i) => (
          <span key={s.start}>
            {i ? ", " : ""}
            <span className="whitespace-nowrap">{fmtYears(s.start, s.end)}</span>
          </span>
        ))}{" "}
        <span className="text-muted">
          ({fmtProb(listed)} of the analog weight; effective sample {Math.round(analogs.kish)} months; {analogs.spells80} spells carry 80%)
        </span>
      </p>

      <div className="relative mt-3" onPointerLeave={() => setActive(null)}>
        <div className="relative h-6 rounded-sm bg-bg">
          {/* the last 36 months are never analogs (embargo) */}
          <div className="absolute inset-y-0 right-0 rounded-r-sm bg-rule" style={{ left: `${embargo}%` }} />
          {decades.map((y) => (
            <div key={y} className="absolute inset-y-0 w-px bg-rule" style={{ left: `${at(`${y}-01`)}%` }} />
          ))}
          {spells.map((s, i) => (
            <button
              key={s.start}
              type="button"
              aria-label={`${fmtMonthSpan(s.start, s.end)}: ${fmtProb(s.share)} of the weight, ${NAME_LABEL[s.regime]} at the time`}
              onPointerEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              onClick={() => setActive(i)}
              className={`absolute inset-y-0 -mx-1 rounded-[3px] border-x-4 border-transparent bg-clip-padding outline-none focus-visible:ring-2 focus-visible:ring-fg ${
                active != null && active !== i ? "opacity-50" : ""
              }`}
              style={{ left: `${at(s.start)}%`, width: `calc(${at(s.end, true) - at(s.start)}% + 8px)`, minWidth: 12, background: NAME_COLOR[s.regime] }}
            />
          ))}
        </div>
        <div className="relative mt-1 h-3.5 text-[10px] leading-none text-muted tabular-nums">
          {decades.map((y) => (
            <span key={y} className="absolute -translate-x-1/2" style={{ left: `${at(`${y}-01`)}%` }}>
              {y % 20 === 0 || decades.length <= 4 ? y : <span className="hidden sm:inline">{y}</span>}
            </span>
          ))}
        </div>
        {shown ? (
          <div
            role="status"
            className="pointer-events-none absolute bottom-full z-10 mb-2 w-[16rem] max-w-full rounded-sm border border-rule bg-surface px-2.5 py-1.5 text-[12px] shadow-sm"
            style={{ left: `clamp(0rem, calc(${(at(shown.start) + at(shown.end, true)) / 2}% - 8rem), calc(100% - 16rem))` }}
          >
            <span className="block font-semibold text-fg">{fmtProb(shown.share)} of the weight</span>
            <span className="block text-fg-soft">
              {fmtMonthSpan(shown.start, shown.end)} · {NAME_LABEL[shown.regime]}
            </span>
            {shown.outcomes.length ? (
              <span className="mt-0.5 block text-[11px] text-muted">
                Next 12 months vs cash:{" "}
                {shown.outcomes.map((o, i) => (
                  <span key={o.target}>
                    {i ? ", " : ""}
                    <span className="whitespace-nowrap">
                      {TARGET_SHORT[o.target]} {fmtPp(o.pp12)}
                    </span>
                  </span>
                ))}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-fg-soft">
        {spells.map((s, i) => (
          <li key={s.start} className={`inline-flex items-center gap-1.5 ${active === i ? "text-fg" : ""}`}>
            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-[2px]" style={{ background: NAME_COLOR[s.regime] }} />
            <span className="tabular-nums">{fmtYears(s.start, s.end)}</span>
            <span className="text-muted">
              {fmtProb(s.share)} · {NAME_LABEL[s.regime]}
            </span>
          </li>
        ))}
        <li className="inline-flex items-center gap-1.5 text-muted">
          <span aria-hidden className="inline-block h-2.5 w-3 rounded-[2px] bg-rule" />
          last 3 years excluded
        </li>
      </ul>
    </div>
  );
}
