// The regime chips (spec 3.3): policy stance, priced path, valuation, stress,
// markets vs data and novelty, read off the same state vector as the names.
// Each chip gives its word, the native reading and its observation month.
// These are descriptive readings, not tested claims. Words come from each
// reading's z against its own history (expanding frame); with showZ the z is
// printed beside the word. The policy chip says both of its yardsticks: the
// word (vs history) and where the real rate sits against the neutral band.

import type { RegimeView } from "@/lib/regime/schema";
import { fmtMonth, fmtZ, ordinal, policyChipNote, tidy } from "@/lib/regime/labels";

export type Chip = RegimeView["chips"][number];

export function ChipRow({
  chips,
  exclude = [],
  showZ = false,
  noveltyPct,
}: {
  chips: Chip[];
  exclude?: readonly string[];
  showZ?: boolean;
  /** regime.novelty.pct: when given, the novelty chip's reading is re-printed from it with the same rounding as the other pages (audit CONSISTENCY-13). */
  noveltyPct?: number;
}) {
  const shown = chips.filter((c) => !exclude.includes(c.id));
  const nativeOf = (c: Chip) => (c.id === "novelty" && noveltyPct != null ? `${ordinal(noveltyPct)} percentile of past distances` : tidy(c.native));
  return (
    <ul className="sm:grid sm:grid-cols-2 sm:gap-2 xl:grid-cols-3">
      {shown.map((c) => (
        <li
          key={c.id}
          className="border-t border-rule py-2 first:border-t-0 first:pt-0 last:pb-0 sm:rounded-sm sm:border sm:bg-surface sm:px-3 sm:py-2.5 sm:first:border-t sm:first:pt-2.5 sm:last:pb-2.5"
        >
          <p className="flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">{c.label}</span>
            <span className="text-[10px] text-muted">{fmtMonth(c.obsMonth)}</span>
          </p>
          {c.id === "policy" ? (
            <PolicyChipBody chip={c} />
          ) : (
            <>
              <p className="mt-0.5 text-[14px] font-semibold text-fg first-letter:uppercase">
                {c.word}
                {showZ && c.z != null ? <span className="ml-1.5 whitespace-nowrap text-[11px] font-normal tabular-nums text-muted">({fmtZ(c.z, 1)})</span> : null}
              </p>
              <p className="mt-0.5 text-[11px] leading-snug text-fg-soft">{nativeOf(c)}</p>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The policy chip: "Restrictive vs history (z +0.7)", then "real rate 1.3%, inside the 0.5–1.5% neutral band" so the two yardsticks never read as a contradiction. */
function PolicyChipBody({ chip }: { chip: Chip }) {
  const note = policyChipNote(chip);
  return (
    <>
      <p className="mt-0.5 text-[14px] font-semibold text-fg">{note.word}</p>
      {note.band ? <p className="mt-0.5 text-[12px] leading-snug text-fg">Against r*: {note.band}</p> : null}
      <p className="mt-0.5 text-[11px] leading-snug text-fg-soft">{tidy(chip.native)}</p>
    </>
  );
}
