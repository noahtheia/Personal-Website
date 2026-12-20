// The overview's two digests: which indexes moved most in their latest month
// and which components drove each move, and one card per signal page with its
// headline reading.

import Link from "next/link";
import { StatusIcon } from "@/components/macro/SignalBoard";
import { ordinalSuffix } from "@/components/macro/ValuationTable";
import type { AnalogsView } from "@/lib/macro-analogs";
import { moveDrivers, type MoveDriver } from "@/lib/macro-index";
import { PILLARS, type PillarView } from "@/lib/macro-pillars";
import { periodLabel } from "@/lib/macro-series";
import type { LensView, PolicyView, RecessionView, ValuationView } from "@/lib/macro-signals";

function signed(v: number | null, digits = 2): string {
  if (v == null) return "—";
  const body = Math.abs(v).toFixed(digits);
  return v > 0 ? `+${body}` : v < 0 ? `−${body}` : body;
}

// --- what moved ----------------------------------------------------------------------

const BAR_W = 88;
const BAR_H = 12;

function MoveBar({ value, lim, color, label }: { value: number; lim: number; color: string; label: string }) {
  const mid = BAR_W / 2;
  const len = (Math.min(Math.abs(value), lim) / lim) * (mid - 1);
  const x = value >= 0 ? mid : mid - len;
  return (
    <svg width={BAR_W} height={BAR_H} viewBox={`0 0 ${BAR_W} ${BAR_H}`} aria-hidden className="shrink-0">
      <title>{label}</title>
      <line x1={mid} x2={mid} y1="0" y2={BAR_H} stroke="#0a1628" strokeOpacity="0.35" />
      {len > 0 ? <rect x={x} y="2" width={Math.max(len, 1.5)} height={BAR_H - 4} rx="2" fill={color} /> : null}
    </svg>
  );
}

function DriverText({ d }: { d: MoveDriver }) {
  return (
    <span>
      <span className="text-fg">{d.label}</span>{" "}
      <span className="whitespace-nowrap">
        <span className="text-muted">{d.display}</span> <span className="tabular-nums">({signed(d.contribution)}σ)</span>
      </span>
    </span>
  );
}

function Drivers({ pillar }: { pillar: PillarView }) {
  const move = pillar.index.change.m1;
  if (move == null) return <>Not enough history for a one-month change.</>;
  const { direction, with: along, against } = moveDrivers(pillar.index);
  if (direction === 0 || !along.length) return <>Little changed from the month before.</>;
  return (
    <>
      <span className="text-muted">{direction > 0 ? "Up most on" : "Down most on"}</span>{" "}
      {along.map((d, i) => (
        <span key={d.id}>
          {i > 0 ? <span className="text-muted">{i === along.length - 1 ? " and " : ", "}</span> : null}
          <DriverText d={d} />
        </span>
      ))}
      {against ? (
        <>
          <span className="text-muted">; against it, </span>
          <DriverText d={against} />
        </>
      ) : null}
      .
    </>
  );
}

export function WhatMoved({ pillars }: { pillars: PillarView[] }) {
  const rows = [...pillars].sort((a, b) => Math.abs(b.index.change.m1 ?? 0) - Math.abs(a.index.change.m1 ?? 0));
  const lim = Math.max(0.25, ...rows.map((p) => Math.abs(p.index.change.m1 ?? 0)));
  return (
    <ol className="divide-y divide-rule">
      {rows.map((p) => {
        const meta = PILLARS.find((m) => m.key === p.key)!;
        const latest = p.index.latest;
        const move = p.index.change.m1;
        return (
          <li
            key={p.key}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0 md:grid-cols-[11rem_9.5rem_minmax(0,1fr)]"
          >
            <div className="min-w-0">
              <Link href={meta.href} className="flex items-center gap-2 text-[13px] font-semibold text-fg no-underline hover:underline">
                <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: p.color }} />
                {p.title}
              </Link>
              <span className="block pl-4 text-[11px] text-muted">
                {latest ? `${periodLabel(latest.date)} · now ${signed(latest.value)}σ` : "No reading"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {move != null ? (
                <MoveBar value={move} lim={lim} color={p.color} label={`${p.title}: ${signed(move)}σ in the latest month`} />
              ) : null}
              <span className="w-14 text-right text-[13px] font-semibold tabular-nums text-fg">{move == null ? "—" : `${signed(move)}σ`}</span>
            </div>
            <p className="col-span-2 text-[12px] leading-snug text-fg-soft md:col-span-1">
              <Drivers pillar={p} />
            </p>
          </li>
        );
      })}
    </ol>
  );
}

// --- signal cards ----------------------------------------------------------------------

function SignalCard({
  href,
  title,
  value,
  suffix,
  word,
  icon,
  children,
}: {
  href: string;
  title: string;
  value: string;
  suffix?: string;
  word: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="group flex flex-col rounded-sm border border-rule bg-surface p-4 no-underline transition-colors hover:border-rule-strong hover:no-underline"
    >
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{title}</span>
      <span className="mt-2 font-display text-3xl font-semibold tabular-nums tracking-tight text-fg">
        {value}
        {suffix ? <span className="ml-1 text-lg text-muted">{suffix}</span> : null}
      </span>
      <span className="mt-0.5 flex items-center gap-1.5 text-[13px] font-semibold text-fg">
        {icon}
        {word}
      </span>
      <span className="mt-3 border-t border-rule pt-2 text-[11px] leading-snug text-fg-soft">{children}</span>
      <span className="mt-auto pt-3 text-[12px] font-medium text-fg-soft group-hover:text-fg">
        {title} <span aria-hidden>→</span>
      </span>
    </Link>
  );
}

export function SignalCards({
  recession,
  policy,
  commodities,
  valuation,
  analogs,
}: {
  recession: RecessionView;
  policy: PolicyView;
  commodities: LensView;
  valuation: ValuationView;
  analogs: AnalogsView;
}) {
  const total = recession.signals.length;
  const worst = recession.warnings > 0 ? "warning" : recession.watches > 0 ? "watch" : "clear";
  const lit = recession.signals.filter((s) => s.status !== "clear");
  const lens = commodities.index;
  const top = lens.components[0];
  const closest = analogs.analogs[0];
  const spx = analogs.outcomes.findIndex((o) => o.id === "spx");
  const rec = analogs.outcomes.findIndex((o) => o.id === "recession");
  const pctOf = (v: number | null | undefined, digits = 1) => (v == null ? "—" : `${signed(v, digits)}%`);
  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      <SignalCard
        href="/analytics/macro/recession"
        title="Recession risk"
        value={String(recession.warnings)}
        suffix={recession.warnings === 1 ? "warning" : "warnings"}
        word={worst === "clear" ? `All ${total} clear` : `${recession.watches} on watch`}
        icon={<StatusIcon status={worst} />}
      >
        {lit.length
          ? lit.map((s) => (
              <span key={s.id} className="block">
                <span className="text-muted">{s.status === "warning" ? "Warning:" : "Watch:"}</span> {s.label} {s.display}
              </span>
            ))
          : `None of the ${total} lights is at its watch level.`}
      </SignalCard>

      <SignalCard
        href="/analytics/macro/policy"
        title="Policy stance"
        value={policy.stance ? signed(policy.stance.value) : "—"}
        suffix="pp"
        word={policy.stance?.word ?? "No reading"}
      >
        {policy.realRate && policy.neutral ? (
          <span className="block">
            <span className="text-muted">Real rate</span> {signed(policy.realRate.value)}%{" "}
            <span className="text-muted">against neutral</span> {policy.neutral.value.toFixed(2)}%
            {policy.stance ? <span className="text-muted">, {periodLabel(policy.stance.date)}</span> : null}
          </span>
        ) : null}
        {policy.rule ? (
          <span className="block">
            <span className="text-muted">Fed funds less the Taylor rule</span> {signed(policy.rule.value)} pp
          </span>
        ) : null}
      </SignalCard>

      <SignalCard
        href="/analytics/macro/commodities"
        title="Commodities"
        value={lens.latest ? signed(lens.latest.value) : "—"}
        suffix="σ"
        word={lens.word}
      >
        {lens.latest ? <span className="block text-muted">{periodLabel(lens.latest.date)} · 12 mo {signed(lens.change.m12)}</span> : null}
        {top ? (
          <span className="block">
            <span className="text-muted">Pushing up:</span> {top.label} {top.display}
          </span>
        ) : null}
      </SignalCard>

      <SignalCard
        href="/analytics/macro/valuation"
        title="Valuation"
        value={`${valuation.rich}${ordinalSuffix(valuation.rich)}`}
        suffix="percentile"
        word={valuation.word}
      >
        {valuation.groups.map((g, i) => (
          <span key={g.label}>
            {i > 0 ? <span className="text-muted"> · </span> : null}
            <span className="whitespace-nowrap">
              <span className="text-muted">{g.label}</span> {g.rich}
              {ordinalSuffix(g.rich)}
            </span>
          </span>
        ))}
      </SignalCard>

      <SignalCard
        href="/analytics/macro/analogs"
        title="What happened next"
        value={closest ? periodLabel(closest.month) : "—"}
        word={closest ? `Closest month, ${closest.distance.toFixed(2)}σ away` : "No match"}
      >
        {closest ? (
          <span className="block">
            <span className="text-muted">Next 12 months, five closest:</span> S&amp;P 500 {pctOf(analogs.analogMean[spx])}, recession{" "}
            {analogs.analogMean[rec] == null ? "—" : `${Math.round(analogs.analogMean[rec]! * 100)}%`} of the time
          </span>
        ) : null}
      </SignalCard>
    </div>
  );
}
