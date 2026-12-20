// Recession warning lights: each signal's reading, its status against
// thresholds set from past recessions (an icon and a word, never color alone),
// the rule in words, and ten years of history with the two thresholds drawn in.

import type { Signal, Status } from "@/lib/macro-signals";

/** Reserved status hues; each always travels with an icon and a label. */
export const STATUS: Record<Status, { label: string; color: string }> = {
  clear: { label: "Clear", color: "#0aac23" },
  watch: { label: "Watch", color: "#fbb315" },
  warning: { label: "Warning", color: "#dc3c3d" },
};

export function StatusIcon({ status, size = 14 }: { status: Status; size?: number }) {
  const c = STATUS[status].color;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden className="shrink-0">
      {status === "clear" ? (
        <>
          <circle cx="8" cy="8" r="7" fill={c} />
          <path d="M4.6 8.3l2.2 2.2 4.6-4.8" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : status === "watch" ? (
        <>
          <circle cx="8" cy="8" r="7" fill={c} />
          <path d="M8 4.2v4.6" stroke="#0b0b0b" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="8" cy="11.4" r="1.05" fill="#0b0b0b" />
        </>
      ) : (
        <>
          <path d="M8 1.2l7 13H1z" fill={c} strokeLinejoin="round" />
          <path d="M8 5.6v4" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="8" cy="12" r="1.05" fill="#fff" />
        </>
      )}
    </svg>
  );
}

export function StatusChip({ status }: { status: Status }) {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-fg">
      <StatusIcon status={status} />
      {STATUS[status].label}
    </span>
  );
}

const W = 240;
const H = 52;

function Spark({ signal, watch, warning }: { signal: Signal; watch: number; warning: number }) {
  const pts = signal.spark;
  if (pts.length < 2) return null;
  const values = [...pts.map(([, v]) => v), watch, warning];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const t = (d: string) => {
    const [y, m] = d.split("-").map(Number);
    return y * 12 + m;
  };
  const t0 = t(pts[0][0]);
  const t1 = t(pts[pts.length - 1][0]);
  const x = (d: string) => 2 + ((t(d) - t0) / Math.max(1, t1 - t0)) * (W - 4);
  const y = (v: number) => H - 4 - ((v - lo) / span) * (H - 8);
  const line = pts.map(([d, v]) => `${x(d).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 h-[52px] w-full" role="img" aria-label={`${signal.label}, last ten years, with the watch and warning thresholds`}>
      {[
        [warning, STATUS.warning.color],
        [watch, STATUS.watch.color],
      ].map(([v, c]) => (
        <line key={String(v)} x1="0" x2={W} y1={y(v as number)} y2={y(v as number)} stroke={c as string} strokeWidth="1" strokeDasharray="3 3" />
      ))}
      <polyline points={line} fill="none" stroke="#3d5a80" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx={x(last[0])} cy={y(last[1])} r="2.5" fill="#3d5a80" stroke="#fff" strokeWidth="1" />
    </svg>
  );
}

export function SignalBoard({ signals }: { signals: Signal[] }) {
  return (
    <div>
      <ul className="grid gap-3 md:grid-cols-2">
        {signals.map((s) => {
          const t = s.threshold;
          return (
            <li key={s.id} className="rounded-sm border border-rule p-3" style={{ boxShadow: `inset 3px 0 0 ${STATUS[s.status].color}` }}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-fg">{s.label}</p>
                  <p className="text-[10px] text-muted">{s.measure}</p>
                </div>
                <StatusChip status={s.status} />
              </div>
              <p className="mt-2 flex flex-wrap items-baseline gap-x-2">
                <span className="font-display text-2xl font-semibold tabular-nums text-fg">{s.display}</span>
                <span className="text-[11px] text-muted">{s.date}</span>
              </p>
              <Spark signal={s} watch={t.watch} warning={t.warning} />
              <p className="mt-1 text-[11px] text-fg-soft">{s.rule}</p>
              <p className="mt-0.5 text-[10px] leading-snug text-muted">{s.record}</p>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-muted">
        {(Object.keys(STATUS) as Status[]).map((k) => (
          <span key={k} className="inline-flex items-center gap-1">
            <StatusIcon status={k} size={12} />
            {STATUS[k].label}
          </span>
        ))}
        <span>Dashed lines in each sparkline mark the watch and warning levels; ten years shown.</span>
      </p>
    </div>
  );
}
