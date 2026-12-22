// The header every Signals page shares: eyebrow, title, lede, the as-of strip,
// the sticky sub-nav and, when a regime file besides this month's output
// failed its checks, a calm notice naming it (so hidden figures never read as
// measurements that were never made).

import type { ReactNode } from "react";
import { PageHeader } from "@/components/site/PageHeader";
import { regimeFileProblems, type AsOfItem } from "@/lib/regime/view";
import { AsOfStrip } from "./AsOfStrip";
import { RegimeFilesNotice } from "./NoRegimeData";
import { SubNav } from "./SubNav";

export function SignalsHeader({ title, lede, asOf, eyebrow = "Analytics · Macro · Signals" }: { title: string; lede?: ReactNode; asOf: AsOfItem[] | null; eyebrow?: string }) {
  // Only with this month's output loaded (asOf set): otherwise the page shows the whole-page "could not be read" state.
  const failed = asOf ? regimeFileProblems() : [];
  return (
    <>
      <PageHeader eyebrow={eyebrow} title={title} lede={lede} />
      {asOf ? <AsOfStrip items={asOf} className="mt-4" /> : null}
      <SubNav className="mt-3" />
      {failed.length ? <RegimeFilesNotice problems={failed} className="mt-3" /> : null}
    </>
  );
}
