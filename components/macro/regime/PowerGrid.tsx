// Power by test and true effect size (spec 5.8): one row per gated test, one
// cell per simulated IC (uncentred correlation), shaded on a single-hue sequential ramp
// and printed as a percent, with the minimum detectable effect at the end.
// A grid on wider screens; a list of rows on phones.

import { fmtProb, num } from "@/lib/regime/labels";

/** Sequential blue, light to dark (100–700). Ink text on the light half, white from step 500. */
const RAMP = ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];
const EDGES = [0.1, 0.2, 0.35, 0.5, 0.65, 0.8];

function step(p: number): number {
  const i = EDGES.findIndex((e) => p < e);
  return i < 0 ? RAMP.length - 1 : i;
}

function Cell({ p, rho, test }: { p: number | undefined; rho: number; test: string }) {
  if (p == null) return <span className="block rounded-[2px] bg-bg py-1 text-center text-[11px] text-muted">—</span>;
  const k = step(p);
  return (
    <span
      className="block rounded-[2px] py-1 text-center text-[11px] font-medium tabular-nums"
      style={{ background: RAMP[k], color: k >= 4 ? "#ffffff" : "#0a1628" }}
      data-test={test}
      data-rho={rho}
    >
      {fmtProb(p)}
    </span>
  );
}

export function PowerGrid({ power, mde, testLabel }: { power: { test: string; rho: number; power: number }[]; mde: Record<string, number | null>; testLabel?: (t: string) => string }) {
  const tests = [...new Set(power.map((p) => p.test))];
  const rhos = [...new Set(power.map((p) => p.rho))].sort((a, b) => a - b);
  const get = (t: string, r: number) => power.find((p) => p.test === t && p.rho === r)?.power;
  const name = (t: string) => (testLabel ? testLabel(t) : t);
  const cols = `minmax(9rem,1.3fr) repeat(${rhos.length}, minmax(2.6rem,1fr)) 4.5rem`;
  return (
    <div>
      <div className="hidden md:block">
        <div className="grid items-end gap-[2px] border-b border-rule-strong pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted" style={{ gridTemplateColumns: cols }}>
          <span>Test</span>
          {rhos.map((r) => (
            <span key={r} className="text-center tabular-nums normal-case tracking-normal">
              {num(r, 2)}
            </span>
          ))}
          <span className="text-right">Detectable</span>
        </div>
        {tests.map((t) => (
          <div key={t} className="grid items-center gap-[2px] border-b border-rule py-1 text-[12px]" style={{ gridTemplateColumns: cols }}>
            <span className="pr-2 text-fg-soft">{name(t)}</span>
            {rhos.map((r) => (
              <Cell key={r} p={get(t, r)} rho={r} test={name(t)} />
            ))}
            <span className="text-right font-medium tabular-nums text-fg">{mde[t] == null ? "none" : num(mde[t] as number, 2)}</span>
          </div>
        ))}
        <p className="mt-1 text-[10px] uppercase tracking-wider text-muted">True correlation (IC) injected</p>
      </div>
      <ul className="divide-y divide-rule border-y border-rule md:hidden">
        {tests.map((t) => (
          <li key={t} className="py-2">
            <div className="flex items-baseline justify-between gap-3 text-[12px]">
              <span className="font-medium text-fg">{name(t)}</span>
              <span className="text-muted">
                detectable <span className="font-medium tabular-nums text-fg">{mde[t] == null ? "none" : num(mde[t] as number, 2)}</span>
              </span>
            </div>
            <div className="mt-1 grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${rhos.length}, minmax(0,1fr))` }}>
              {rhos.map((r) => (
                <span key={r} className="min-w-0">
                  <span className="block text-center text-[10px] tabular-nums text-muted">{num(r, 2)}</span>
                  <Cell p={get(t, r)} rho={r} test={name(t)} />
                </span>
              ))}
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fg-soft">
        <span>Power:</span>
        {RAMP.map((c, i) => (
          <span key={c} className="inline-flex items-center gap-1">
            <span aria-hidden className="inline-block h-3 w-4 rounded-[2px]" style={{ background: c }} />
            <span className="tabular-nums">{i === 0 ? `under ${fmtProb(EDGES[0])}` : i === RAMP.length - 1 ? `${fmtProb(EDGES[i - 1])}+` : `${fmtProb(EDGES[i - 1])}–${fmtProb(EDGES[i])}`}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
