"use client";

import { stepAxis } from "@/lib/chart-helpers";
import { LegendChip, LegendHint, useElementWidth, useHiddenSet } from "@/components/charts/LegendToggle";
import { fiscalLabel } from "@/lib/gold-miner-history";

const INK = "#0a1628";
const PEER = "#9aa5b8";
const MUTED = "#5a6478";
const GRID = "#e5e1d6";
const HEIGHT = 230;
const PAD = { l: 46, r: 12, t: 20, b: 34 };
/** Bars stop at ±100% so one year on a sliver of capital does not flatten the rest; the label keeps the true value. */
const CAP = 1;
const clamp = (v: number) => Math.max(-CAP, Math.min(CAP, v));

export type RoicBar = {
  /** Fiscal year end, "YYYY-MM-DD". */
  fy: string;
  company: number | null;
  peer: number | null;
  peerN: number;
};

function signed(v: number | null, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const r = Number((v * 100).toFixed(digits));
  return `${r < 0 ? "−" : ""}${Math.abs(r).toFixed(digits)}%`;
}

export function RoicChart({
  bars,
  companyLabel,
  peerLabel,
  pooled,
}: {
  bars: RoicBar[];
  companyLabel: string;
  peerLabel: string;
  /** The company's ROIC over these years taken together, for the legend. */
  pooled: number | null;
}) {
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const width = Math.max(300, measured ?? 640);
  const vis = useHiddenSet();
  const keys = ["company", "peer"] as const;
  const shown = keys.filter((k) => vis.isOn(k));

  const values = bars.flatMap((b) => shown.map((k) => b[k]).filter((v): v is number => v != null).map(clamp));
  const axis = values.length ? stepAxis(Math.min(0, ...values), Math.max(0, ...values), 4) : null;
  const innerW = width - PAD.l - PAD.r;
  const plotH = HEIGHT - PAD.t - PAD.b;
  const y = (v: number) => (axis ? PAD.t + ((axis.hi - v) / (axis.hi - axis.lo || 1)) * plotH : 0);
  const slot = innerW / Math.max(1, bars.length);
  const barW = Math.min(34, (slot * 0.7) / Math.max(1, shown.length));
  const digits = axis ? Math.max(0, axis.digits - 2) : 0;
  const color = { company: INK, peer: PEER } as const;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5">
        <LegendChip
          on={vis.isOn("company")}
          onToggle={() => vis.toggle("company")}
          onOnly={() => vis.only("company", [...keys])}
          color={INK}
          label={companyLabel}
          detail={`${bars.length}y ${signed(pooled)}`}
        />
        <LegendChip
          on={vis.isOn("peer")}
          onToggle={() => vis.toggle("peer")}
          onOnly={() => vis.only("peer", [...keys])}
          color={PEER}
          label={peerLabel}
        />
        <LegendHint />
      </div>
      <div ref={boxRef} className="mt-2">
        <svg
          width={width}
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="img"
          aria-label={`Return on invested capital by fiscal year: ${bars
            .map((b) => `${fiscalLabel(b.fy)} ${companyLabel} ${signed(b.company)}, ${peerLabel} ${signed(b.peer)}`)
            .join("; ")}.`}
          className="block select-none"
        >
          {axis ? (
            <>
              {axis.ticks.map((t) => (
                <g key={t}>
                  <line x1={PAD.l} x2={width - PAD.r} y1={y(t)} y2={y(t)} stroke={Math.abs(t) < 1e-9 ? MUTED : GRID} />
                  <text x={PAD.l - 6} y={y(t) + 3} textAnchor="end" fill={MUTED} fontSize="10" className="tabular-nums">
                    {signed(t, digits)}
                  </text>
                </g>
              ))}
              {bars.map((b, i) => {
                const cx = PAD.l + slot * (i + 0.5);
                return (
                  <g key={b.fy}>
                    {shown.map((k, j) => {
                      const v = b[k];
                      const x = cx - (shown.length * barW) / 2 + j * barW;
                      if (v == null) {
                        return (
                          <text key={k} x={x + barW / 2} y={y(0) - 4} textAnchor="middle" fill={MUTED} fontSize="10">
                            {k === "peer" && b.peerN ? `n=${b.peerN}` : "—"}
                          </text>
                        );
                      }
                      const cut = Math.abs(v) > CAP;
                      const top = Math.min(y(clamp(v)), y(0));
                      const h = Math.max(1, Math.abs(y(clamp(v)) - y(0)));
                      const end = v >= 0 ? top : top + h;
                      // A label under a long negative bar would run into the year labels: put it inside instead.
                      const labelInside = v < 0 && top + h + 11 > HEIGHT - PAD.b - 2 && h > 24;
                      return (
                        <g key={k}>
                          <rect x={x + 1} y={top} width={barW - 2} height={h} fill={color[k]} rx={1} />
                          {cut ? (
                            // A white notch across the bar end: the bar runs past the axis.
                            <path
                              d={`M${x + 1} ${end + (v >= 0 ? 7 : -7)} l${(barW - 2) / 2} -3 l${(barW - 2) / 2} 3`}
                              stroke="#ffffff"
                              strokeWidth={2}
                              fill="none"
                            />
                          ) : null}
                          <text
                            x={x + barW / 2}
                            y={labelInside ? top + h - (cut ? 14 : 6) : v >= 0 ? top - 4 : top + h + 11}
                            textAnchor="middle"
                            fill={labelInside ? "#ffffff" : k === "company" ? INK : MUTED}
                            fontSize="10"
                            fontWeight={k === "company" ? 600 : 400}
                            className="tabular-nums"
                          >
                            {signed(v, Math.abs(v) >= 1 ? 0 : 1)}
                          </text>
                        </g>
                      );
                    })}
                    <text x={cx} y={HEIGHT - 16} textAnchor="middle" fill={MUTED} fontSize="10" className="tabular-nums">
                      {fiscalLabel(b.fy)}
                    </text>
                    {vis.isOn("peer") && b.peer != null ? (
                      <text x={cx} y={HEIGHT - 4} textAnchor="middle" fill={MUTED} fontSize="10" className="tabular-nums">
                        {b.peerN} peers
                      </text>
                    ) : null}
                  </g>
                );
              })}
            </>
          ) : (
            <text x={width / 2} y={HEIGHT / 2} textAnchor="middle" fill={MUTED} fontSize="12">
              {bars.length ? "Nothing selected. Turn on a key above." : "No reported financials."}
            </text>
          )}
        </svg>
        {bars.some((b) => shown.some((k) => Math.abs(b[k] ?? 0) > CAP)) ? (
          <p className="text-[10px] text-muted">Bars stop at ±100%; the labels give the full figure.</p>
        ) : null}
      </div>
    </div>
  );
}
