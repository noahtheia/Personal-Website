// The click-in tiles (spec 7.1 item 8): Regime, Markets vs data, Asset
// evidence, Method & record, each with one key number and "Open →". The page
// supplies the numbers; this only lays them out.

import Link from "next/link";
import type { ReactNode } from "react";

export type ClickInTile = {
  href: string;
  title: string;
  /** The one key number or word, e.g. "Overheating 41%". */
  value: string;
  /** One short line under the number. */
  detail: ReactNode;
};

export function ClickInTiles({ tiles }: { tiles: ClickInTile[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {tiles.map((t) => (
        <li key={t.href}>
          <Link
            href={t.href}
            className="group flex h-full flex-col rounded-sm border border-rule bg-surface p-4 no-underline transition-colors hover:border-rule-strong hover:no-underline"
          >
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t.title}</span>
            <span className="mt-1.5 font-display text-xl font-semibold leading-tight text-fg">{t.value}</span>
            <span className="mt-1 text-[12px] leading-snug text-fg-soft">{t.detail}</span>
            <span className="mt-auto pt-3 text-[12px] font-medium text-fg-soft group-hover:text-fg">
              Open <span aria-hidden>→</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
