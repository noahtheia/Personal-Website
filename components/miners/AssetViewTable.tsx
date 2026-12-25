import { assetTotals, money, multiple, num, type AssetView, type Quote } from "@/lib/gold-miners";

/** Low, middle and high value of each balance-sheet item, without future mine cash flows. */
export function AssetViewTable({
  view,
  sharesM,
  quote,
  compact = false,
}: {
  view: AssetView;
  sharesM: number | null;
  quote: Quote | null;
  /** Leave out the basis of each line, the book column and lines worth nothing in every case. */
  compact?: boolean;
}) {
  const totals = assetTotals(view, sharesM);
  const local = quote && quote.priceUsd > 0 && quote.currency !== "USD" ? quote.price / quote.priceUsd : null;
  const price = quote?.priceUsd ?? null;
  const cols = compact ? (["low", "mid", "high"] as const) : (["book", "low", "mid", "high"] as const);
  const heads = { book: "Book", low: "Low", mid: "Middle", high: "High" };
  const cell = (k: (typeof cols)[number]) => `px-2 py-1.5 text-right align-top ${k === "mid" ? "font-semibold text-fg" : "text-fg-soft"}`;
  const lines = compact ? view.lines.filter((l) => l.lowMusd || l.midMusd || l.highMusd) : view.lines;
  const footer: { label: string; show: (k: (typeof cols)[number]) => string }[] = [
    { label: "Total, US$M", show: (k) => num(totals[k].total) },
    { label: "Per diluted share, US$", show: (k) => money(totals[k].perShare, "USD") },
    ...(local && quote
      ? [
          {
            label: `Per diluted share, ${quote.currency}`,
            show: (k: (typeof cols)[number]) => {
              const v = totals[k].perShare;
              return money(v == null ? null : v * local, quote.currency);
            },
          },
        ]
      : []),
    {
      label: "Share price over value",
      show: (k) => {
        const v = totals[k].perShare;
        return multiple(price != null && v != null && v > 0 ? price / v : null);
      },
    },
  ];
  return (
    <div className="overflow-x-auto">
      <table className={`w-full text-[12px] tabular-nums ${compact ? "" : "min-w-[34rem]"}`}>
        <thead>
          <tr className="border-b border-rule text-[10px] uppercase tracking-wider text-muted">
            <th scope="col" className="py-1.5 pr-2 text-left font-semibold">US$M</th>
            {cols.map((k) => (
              <th key={k} scope="col" className="px-2 py-1.5 text-right font-semibold">
                {heads[k]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-rule">
          {lines.map((l) => (
            <tr key={l.name}>
              <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                <span className="font-semibold text-fg">{l.name}</span>
                {compact ? null : <span className="mt-0.5 block text-[11px] leading-snug text-muted">{l.basis}</span>}
              </th>
              {cols.map((k) => (
                <td key={k} className={cell(k)}>
                  {num({ book: l.bookMusd, low: l.lowMusd, mid: l.midMusd, high: l.highMusd }[k])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tbody className="divide-y divide-rule border-t border-fg/40">
          {footer.map((f, i) => (
            <tr key={f.label} className={i === 0 ? "bg-bg font-semibold" : ""}>
              <th scope="row" className={`py-1.5 pr-2 text-left text-fg ${i === 0 ? "font-semibold" : "font-normal"}`}>
                {f.label}
              </th>
              {cols.map((k) => (
                <td key={k} className={cell(k)}>
                  {f.show(k)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
