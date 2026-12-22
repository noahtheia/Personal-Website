// Two regime mixes side by side as tall segmented bars (spec 3.5, 7.2): today's
// calibrated probabilities and the descriptive mix 12 months after the
// closest past states ("not tested"). Each block prints its share when it
// fits; hover or focus (tap on phones) shows its name and share; the table
// beside the bars lists every value.

import type { NameId } from "@/lib/regime/types";
import { NAME_COLOR, NAME_IDS, NAME_INK, NAME_LABEL } from "@/lib/regime/labels";

export type Mix = {
  key: string;
  label: string;
  note?: string;
  p: Record<NameId, number>;
  format: (p: number) => string;
  /** Smallest share whose value is printed inside its block (default 0.1; raise it for word labels). */
  inlineMin?: number;
};

function Bar({ mix }: { mix: Mix }) {
  // Where each block's centre sits, so tooltips near the ends open inward and never leave the screen.
  let acc = 0;
  const centre: Partial<Record<NameId, number>> = {};
  for (const id of NAME_IDS) {
    centre[id] = acc + mix.p[id] / 2;
    acc += mix.p[id];
  }
  const tipPos = (id: NameId) => ((centre[id] ?? 0.5) < 0.25 ? "left-0" : (centre[id] ?? 0.5) > 0.75 ? "right-0" : "left-1/2 -translate-x-1/2");
  return (
    <div>
      <p className="text-[12px] text-fg-soft">
        <span className="font-semibold text-fg">{mix.label}</span>
        {mix.note ? <span className="text-muted"> · {mix.note}</span> : null}
      </p>
      <div role="list" aria-label={mix.label} className="mt-1.5 flex h-7 w-full gap-[2px]">
        {NAME_IDS.filter((id) => mix.p[id] > 0).map((id) => (
          <div
            key={id}
            role="listitem"
            tabIndex={0}
            aria-label={`${NAME_LABEL[id]}: ${mix.format(mix.p[id])}`}
            className="group relative flex min-w-0 items-center rounded-[4px] outline-none focus-visible:ring-2 focus-visible:ring-fg focus-visible:ring-offset-1"
            style={{ flexBasis: `${mix.p[id] * 100}%`, flexGrow: 0, flexShrink: 1, background: NAME_COLOR[id] }}
          >
            {mix.p[id] >= (mix.inlineMin ?? 0.1) ? (
              <span className="pl-1.5 text-[11px] font-semibold tabular-nums" style={{ color: NAME_INK[id] }}>
                {mix.format(mix.p[id])}
              </span>
            ) : null}
            <span
              role="presentation"
              className={`pointer-events-none absolute bottom-full z-10 mb-1.5 hidden w-max max-w-[12rem] ${tipPos(id)} rounded-sm border border-rule bg-surface px-2 py-1 text-[11px] shadow-sm group-hover:block group-focus:block`}
            >
              <span className="block font-semibold tabular-nums text-fg">{mix.format(mix.p[id])}</span>
              <span className="block text-fg-soft">{NAME_LABEL[id]}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MixCompare({ mixes }: { mixes: Mix[] }) {
  return (
    <div className="grid gap-x-8 gap-y-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        {mixes.map((m) => (
          <Bar key={m.key} mix={m} />
        ))}
      </div>
      <table className="w-full self-start text-[12px] tabular-nums">
        <caption className="sr-only">Regime mixes compared</caption>
        <thead>
          <tr className="border-b border-rule-strong text-left text-[10px] uppercase tracking-wider text-muted">
            <th scope="col" className="pb-1 font-semibold">
              Regime
            </th>
            {mixes.map((m) => (
              <th key={m.key} scope="col" className="pb-1 text-right font-semibold">
                {m.key === mixes[0].key ? "Today" : "+12 months, analog weight"}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {NAME_IDS.map((id) => (
            <tr key={id} className="border-b border-rule last:border-0">
              <td className="py-1 text-fg-soft">
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px]" style={{ background: NAME_COLOR[id] }} />
                  {NAME_LABEL[id]}
                </span>
              </td>
              {mixes.map((m) => (
                <td key={m.key} className="py-1 text-right text-fg-soft">
                  {m.format(m.p[id])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

