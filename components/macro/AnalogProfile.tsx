"use client";

// Today's eight index readings against one chosen past month at a time: a dot
// per pillar on a shared σ axis, today filled in the pillar's color, the chosen
// month as a dark ring, the other close months as faint rings. Buttons (or the
// table) pick which month is drawn in full.

import { useEffect, useRef, useState } from "react";
import { periodLabel } from "@/lib/macro-series";

type Today = { key: string; title: string; color: string; value: number; date: string };
type Analog = { month: string; distance: number; values: Record<string, number> };

const ROW = 30;
const PAD = { l: 124, r: 18, t: 26, b: 28 };
const MAX_W = 820;

function signed(v: number): string {
  const body = Math.abs(v).toFixed(2);
  return v > 0 ? `+${body}` : v < 0 ? `−${body}` : body;
}

export function AnalogProfile({ today, analogs }: { today: Today[]; analogs: Analog[] }) {
  const [chosen, setChosen] = useState(0);
  // Drawn at the container's own pixel width, not scaled, so the labels keep
  // their size from a phone to a wide screen.
  const box = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(640);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setBoxW(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const W = Math.max(280, Math.min(boxW, MAX_W));
  const pick = analogs[chosen];
  const all = [...today.map((t) => t.value), ...analogs.flatMap((a) => Object.values(a.values))];
  const lim = Math.max(1.5, Math.ceil(Math.max(...all.map(Math.abs)) * 2) / 2);
  const H = PAD.t + today.length * ROW + PAD.b;
  const x = (v: number) => PAD.l + ((v + lim) / (2 * lim)) * (W - PAD.l - PAD.r);
  // Half-σ gridlines when there is room for their labels, whole σ otherwise.
  const step = (W - PAD.l - PAD.r) / ((2 * lim) / 0.5) >= 44 ? 0.5 : 1;
  const ticks: number[] = [];
  for (let v = -lim; v <= lim + 1e-9; v += step) ticks.push(Number(v.toFixed(1)));
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Choose a past month to compare">
        {analogs.map((a, i) => (
          <button
            key={a.month}
            type="button"
            onClick={() => setChosen(i)}
            aria-pressed={i === chosen}
            className={`rounded-sm border px-2 py-1 text-[11px] tabular-nums transition ${
              i === chosen ? "border-fg bg-fg text-bg" : "border-rule text-fg-soft hover:border-rule-strong hover:text-fg"
            }`}
          >
            {periodLabel(a.month)} <span className={i === chosen ? "opacity-80" : "text-muted"}>· {a.distance.toFixed(2)}σ</span>
          </button>
        ))}
      </div>
      <div ref={box} className="mt-3 w-full">
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block max-w-full" role="img" aria-label={`Today's eight index readings compared with ${pick ? periodLabel(pick.month) : "past months"}`}>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={x(v)} x2={x(v)} y1={PAD.t - 6} y2={H - PAD.b + 4} stroke={v === 0 ? "#0a1628" : "#e5e1d6"} strokeOpacity={v === 0 ? 0.45 : 1} strokeDasharray={v === 0 ? "3 3" : undefined} />
              <text x={x(v)} y={H - 8} textAnchor="middle" fill="#5a6478" fontSize="10" className="tabular-nums">
                {v === 0 ? "0σ" : `${v > 0 ? "+" : "−"}${Math.abs(v)}σ`}
              </text>
            </g>
          ))}
          <text x={x(-lim)} y={12} fill="#5a6478" fontSize="10">
            Below trend
          </text>
          <text x={x(lim)} y={12} textAnchor="end" fill="#5a6478" fontSize="10">
            Above trend
          </text>
          {today.map((t, i) => {
            const cy = PAD.t + i * ROW + ROW / 2;
            const past = pick?.values[t.key];
            return (
              <g key={t.key}>
                <text x={PAD.l - 10} y={cy + 4} textAnchor="end" fill="#0a1628" fontSize="11">
                  {t.title}
                </text>
                {analogs.map((a, j) =>
                  j === chosen || a.values[t.key] == null ? null : (
                    <circle key={a.month} cx={x(a.values[t.key])} cy={cy} r="4" fill="none" stroke="#0a1628" strokeOpacity="0.2" strokeWidth="1.2">
                      <title>{`${t.title}, ${periodLabel(a.month)}: ${signed(a.values[t.key])}σ`}</title>
                    </circle>
                  ),
                )}
                {past != null ? (
                  <line x1={x(past)} x2={x(t.value)} y1={cy} y2={cy} stroke="#0a1628" strokeOpacity="0.35" strokeWidth="1.5" />
                ) : null}
                {past != null ? (
                  <circle cx={x(past)} cy={cy} r="5.5" fill="#fff" stroke="#0a1628" strokeWidth="2">
                    <title>{`${t.title}, ${periodLabel(pick!.month)}: ${signed(past)}σ`}</title>
                  </circle>
                ) : null}
                <circle cx={x(t.value)} cy={cy} r="6" fill={t.color} stroke="#fff" strokeWidth="2">
                  <title>{`${t.title}, latest (${periodLabel(t.date)}): ${signed(t.value)}σ`}</title>
                </circle>
              </g>
            );
          })}
        </svg>
      </div>
      <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <svg width="12" height="12" aria-hidden>
            <circle cx="6" cy="6" r="5" fill="#5a6478" />
          </svg>
          Latest reading (in each index&apos;s color)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="12" height="12" aria-hidden>
            <circle cx="6" cy="6" r="4.5" fill="#fff" stroke="#0a1628" strokeWidth="2" />
          </svg>
          {pick ? periodLabel(pick.month) : "Chosen month"}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="12" height="12" aria-hidden>
            <circle cx="6" cy="6" r="4" fill="none" stroke="#0a1628" strokeOpacity="0.25" strokeWidth="1.2" />
          </svg>
          The other close months
        </span>
      </p>
      <details className="mt-2 text-[11px] text-muted">
        <summary className="cursor-pointer select-none hover:text-fg-soft">Data table</summary>
        <div className="mt-2 overflow-x-auto rounded-sm border border-rule">
          <table className="w-full tabular-nums">
            <thead>
              <tr className="border-b border-rule text-left">
                <th className="px-2 py-1 font-medium">Index</th>
                <th className="px-2 py-1 text-right font-medium">Latest</th>
                {analogs.map((a) => (
                  <th key={a.month} className="px-2 py-1 text-right font-medium">
                    {periodLabel(a.month)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {today.map((t) => (
                <tr key={t.key} className="border-b border-rule last:border-0">
                  <td className="px-2 py-1 text-fg-soft">{t.title}</td>
                  <td className="px-2 py-1 text-right text-fg">{signed(t.value)}</td>
                  {analogs.map((a) => (
                    <td key={a.month} className="px-2 py-1 text-right text-fg-soft">
                      {a.values[t.key] == null ? "—" : signed(a.values[t.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
