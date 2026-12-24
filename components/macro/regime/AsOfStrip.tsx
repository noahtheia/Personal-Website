// The as-of strip under the Signals header (spec 7.1): decision month, the
// observation months behind it, market date, method version and the next
// update and CPI dates. Late inputs and a held month are flagged with an
// amber icon and a word, never colour alone.

import { StatusIcon } from "@/components/macro/SignalBoard";
import type { AsOfItem } from "@/lib/regime/view";

/** Items left out on phones to keep the top layer short (they stay on wider screens; the version and its configuration hash are also on the technical method page). */
const PHONE_HIDDEN = new Set(["method", "update"]);

export function AsOfStrip({ items, className = "" }: { items: AsOfItem[]; className?: string }) {
  const normal = items.filter((i) => i.tone === "normal");
  const stale = items.filter((i) => i.tone === "stale");
  return (
    <div className={`text-[12px] leading-relaxed text-muted ${className}`}>
      <p>
        {/* Each item stays on one line; lines break between items, the dot staying at the end of a line. */}
        {normal.map((item, i) => (
          <span key={item.key} className={PHONE_HIDDEN.has(item.key) ? "hidden sm:inline" : undefined}>
            <span className={`whitespace-nowrap ${i === 0 ? "font-medium text-fg-soft" : ""}`}>
              {item.text}
              {i < normal.length - 1 ? <span className="ml-1.5 font-normal text-rule-strong">·</span> : null}
            </span>{" "}
          </span>
        ))}
      </p>
      {stale.length ? (
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {stale.map((item) => (
            <li key={item.key} className="inline-flex items-center gap-1.5 rounded-sm border border-[#fbb315]/60 bg-[#fbb315]/10 px-2 py-0.5 text-[11px] text-fg-soft">
              <StatusIcon status="watch" size={12} />
              <span className="font-semibold text-fg">{item.label}:</span>
              <span>{item.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
