"use client";

import { useEffect, useMemo, useState } from "react";
import { CostChart, MineTimeline, NavWaterfall } from "@/components/miners/ModelCharts";
import { StackedBars } from "@/components/miners/StackedBars";
import { AssetViewTable } from "@/components/miners/AssetViewTable";
import { formatDay } from "@/lib/inflation-stats";
import {
  OTHER_MINES_COLOR,
  assetTotals,
  assetWords,
  VALUE_FROM,
  defaultHaircut,
  defaultInputs,
  defaultTax,
  goldSensitivity,
  heldValue,
  mineColors,
  modelCompany,
  money,
  multiple,
  num,
  pct,
  usdM,
  usdOz,
  STAGE_PROBABILITY,
  type MineOverrides,
  type MineResult,
  type MinerCompany,
  type ModelInputs,
  type Quote,
  type Source,
} from "@/lib/gold-miners";

const DISCOUNTS = [0.05, 0.075, 0.1, 0.125];
const GROWTH = [0, 0.02, 0.04];
const GOLD_PRESETS = [3000, 4000, 5000];

function Section({ id, title, children, aside }: { id: string; title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6 lg:scroll-mt-36 rounded-sm border border-rule bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-rule pb-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted">{title}</h2>
        {aside ? <div className="text-[11px] text-muted">{aside}</div> : null}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Segmented<T extends number>({
  label,
  options,
  value,
  onChange,
  format,
}: {
  label: string;
  options: T[];
  value: T;
  onChange: (v: T) => void;
  format: (v: T) => string;
}) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wider text-muted">{label}</p>
      <div role="group" aria-label={label} className="mt-1 inline-flex overflow-hidden rounded-sm border border-rule text-[11px]">
        {options.map((o) => (
          <button
            key={o}
            type="button"
            aria-pressed={value === o}
            onClick={() => onChange(o)}
            className={`border-r border-rule px-2.5 py-1 last:border-r-0 ${value === o ? "bg-fg text-bg" : "bg-surface text-fg-soft hover:text-fg"}`}
          >
            {format(o)}
          </button>
        ))}
      </div>
    </div>
  );
}

function PctInput({ label, value, fallback, onChange }: { label: string; value: number; fallback: number; onChange: (v: number | undefined) => void }) {
  const changed = Math.abs(value - fallback) > 1e-9;
  return (
    <label className="block">
      <span className="text-[10px] uppercase tracking-wider text-muted">{label}</span>
      <span className="mt-1 flex items-center gap-1">
        <input
          type="number"
          min={0}
          max={100}
          step={1}
          value={Number((value * 100).toFixed(1))}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v)) onChange(Math.min(100, Math.max(0, v)) / 100);
          }}
          className={`w-16 rounded-sm border px-1.5 py-0.5 text-right text-[12px] tabular-nums ${changed ? "border-accent-warm bg-bg" : "border-rule bg-surface"}`}
        />
        <span className="text-[11px] text-muted">%</span>
        {changed ? (
          <button type="button" onClick={() => onChange(undefined)} className="text-[10px] text-fg-soft underline decoration-dotted">
            reset to {Math.round(fallback * 100)}%
          </button>
        ) : null}
      </span>
    </label>
  );
}

function SourceList({ sources }: { sources: Source[] }) {
  if (!sources.length) return null;
  return (
    <ul className="space-y-0.5 text-[11px]">
      {sources.map((s, i) => (
        <li key={i}>
          <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-fg-soft no-underline hover:underline">
            {s.title}
          </a>
          {s.date ? <span className="text-muted"> · {s.date}</span> : null}
        </li>
      ))}
    </ul>
  );
}

type Row = { label: string; values: (number | null)[]; format?: (v: number) => string; strong?: boolean; muted?: boolean };

function YearTable({ years, rows, firstCol = "US$M" }: { years: number[]; rows: Row[]; firstCol?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[11px] tabular-nums">
        <thead>
          <tr className="border-b border-rule text-[10px] text-muted">
            <th scope="col" className="sticky left-0 z-10 bg-surface py-1 pr-3 text-left font-semibold uppercase tracking-wider">
              {firstCol}
            </th>
            {years.map((y) => (
              <th key={y} scope="col" className={`px-1.5 py-1 text-right font-semibold ${y < VALUE_FROM ? "text-muted/70 italic" : ""}`}>
                {y}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className={`border-b border-rule/60 ${r.strong ? "font-semibold text-fg" : r.muted ? "text-muted" : "text-fg-soft"}`}>
              <th scope="row" className="sticky left-0 z-10 whitespace-nowrap bg-surface py-1 pr-3 text-left font-normal">
                <span className={r.strong ? "font-semibold text-fg" : ""}>{r.label}</span>
              </th>
              {r.values.map((v, i) => (
                <td key={years[i]} className={`whitespace-nowrap px-1.5 py-1 text-right ${years[i] < VALUE_FROM ? "opacity-60" : ""}`}>
                  {v == null || Math.abs(v) < 1e-9 ? "" : r.format ? r.format(v) : num(v)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 text-[12px] sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-baseline justify-between gap-3 border-b border-rule/60 py-1">
          <dt className="text-fg-soft">{k}</dt>
          <dd className="text-right font-semibold tabular-nums text-fg">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function MinerModel({
  company,
  quote,
  spotGold,
  goldLabel,
}: {
  company: MinerCompany;
  quote: Quote | null;
  spotGold: number;
  goldLabel: string;
}) {
  const [inputs, setInputs] = useState<ModelInputs>(() => defaultInputs(spotGold));
  const [goldText, setGoldText] = useState(String(Math.round(spotGold)));
  const result = useMemo(() => modelCompany(company, inputs, quote), [company, inputs, quote]);
  const spot = useMemo(() => modelCompany(company, defaultInputs(spotGold), quote), [company, spotGold, quote]);
  const colors = useMemo(() => mineColors(spot), [spot]);
  const sensitivity = useMemo(() => goldSensitivity(company, inputs, quote), [company, inputs, quote]);

  // A link to a collapsed mine (e.g. from the Overview) opens it.
  useEffect(() => {
    const openFromHash = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      const el = id.startsWith("mine-") ? document.getElementById(id) : null;
      if (el instanceof HTMLDetailsElement && !el.open) {
        el.open = true;
        el.scrollIntoView();
      }
    };
    openFromHash();
    window.addEventListener("hashchange", openFromHash);
    return () => window.removeEventListener("hashchange", openFromHash);
  }, []);

  const setGold = (g: number) => {
    setInputs((s) => ({ ...s, gold: g }));
    setGoldText(String(Math.round(g)));
  };
  const setMine = (key: string, patch: MineOverrides) =>
    setInputs((s) => {
      const next = { ...(s.mines[key] ?? {}), ...patch };
      for (const k of Object.keys(next) as (keyof MineOverrides)[]) if (next[k] === undefined) delete next[k];
      return { ...s, mines: { ...s.mines, [key]: next } };
    });
  const changed =
    inputs.gold !== spotGold ||
    inputs.discountRate !== defaultInputs(spotGold).discountRate ||
    inputs.costGrowth !== 0 ||
    Object.values(inputs.mines).some((o) => Object.keys(o).length);

  // Columns run from 2025 to the last year anything happens.
  const lastYear = Math.max(
    VALUE_FROM + 4,
    ...result.mines.map((m) => Math.max(m.lastYear ?? 0, ...m.years.filter((y) => y.build > 0).map((y) => y.year))),
  );
  const span = result.years.filter((y) => y.year <= lastYear);
  const years = span.map((y) => y.year);
  const cut = <T,>(arr: T[]) => arr.slice(0, years.length);
  const big = Math.max(...result.years.map((y) => Math.abs(y.revenue))) >= 1000;
  const m$ = (v: number) => num(v, big ? 0 : 1);
  const minesByValue = [...result.mines].sort((a, b) => b.value - a.value);
  const totalMineValue = minesByValue.reduce((a, m) => a + Math.max(0, m.value), 0) || 1;
  const maxMineValue = Math.max(1, ...minesByValue.map((m) => Math.max(0, m.value)));
  const hasStream = result.years.some((y) => y.streamCost > 0);
  const hasCorporate = result.years.some((y) => y.corporate > 0);
  // Royalty and streaming companies hold assets and pay a cash cost per ounce, not an AISC.
  const words = assetWords(company.tier);
  const royalty = company.tier === "Royalty";
  const buildLeft = result.years.filter((y) => y.year >= VALUE_FROM).reduce((a, y) => a + y.build, 0);
  const netCash = result.cash - result.debt + result.investments;
  const ccy = quote?.currency ?? company.priceCurrency;

  // With nothing to model there are no mines to value, so show only what is known: cash against overhead.
  const waterfall = !result.modelled
    ? [
        ...(result.corporateValue > 0.5 ? [{ label: "Corporate", value: -result.corporateValue }] : []),
        { label: netCash >= 0 ? "Net cash" : "Net debt", value: netCash },
        { label: "Cash less overhead", value: netCash - result.corporateValue, total: true },
      ]
    : [
        { label: words.Many, value: result.minesOperatingValue },
        ...(result.minesBuildValue > 0.5 ? [{ label: "Build", value: -result.minesBuildValue }] : []),
        ...(Math.abs(result.otherAssetsValue) > 0.5 ? [{ label: "Other", value: result.otherAssetsValue }] : []),
        ...(result.corporateValue > 0.5 ? [{ label: "Corporate", value: -result.corporateValue }] : []),
        { label: netCash >= 0 ? "Net cash" : "Net debt", value: netCash },
        { label: "NAV", value: result.nav, total: true },
      ];

  const navLinks: [string, string, string?][] = [
    ["summary", "Summary"],
    ["cash-flow", "Cash flow"],
    ["mines", words.Many, result.modelled ? usdM(result.minesValue) : undefined],
    ...minesByValue.map((m) => [`mine-${m.key}`, m.mine.name, result.modelled ? usdM(heldValue(company, m) ?? m.value) : undefined] as [string, string, string?]),
    ...(company.assetView ? [["assets", "Without a mine plan", usdM(assetTotals(company.assetView, null).mid.total)] as [string, string, string?]] : []),
    ["production", "Production and costs"],
    ["sensitivity", "Sensitivity"],
    ["sources", "Sources and notes"],
  ];

  const sources = useMemo(() => {
    const seen = new Set<string>();
    const list: Source[] = [];
    for (const s of [company.results.source, company.reserves.source, company.capital.source, ...company.sources]) {
      if (s?.url && !seen.has(s.url)) {
        seen.add(s.url);
        list.push(s);
      }
    }
    return list;
  }, [company]);

  return (
    <div className="grid gap-6 lg:grid-cols-[12rem_minmax(0,1fr)]">
      <nav aria-label="Model sections" className="hidden lg:block">
        <ul className="sticky top-6 space-y-0.5 text-[12px]">
          {navLinks.map(([id, label, value]) => (
            <li key={id}>
              <a
                href={`#${id}`}
                className={`flex items-baseline justify-between gap-2 rounded-sm px-2 py-1 no-underline hover:bg-surface hover:no-underline ${
                  id.startsWith("mine-") ? "pl-4 !text-fg-soft" : "!text-fg"
                }`}
              >
                <span className="truncate">{label}</span>
                {value ? <span className="shrink-0 text-[10px] tabular-nums text-muted">{value}</span> : null}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="min-w-0 space-y-5">
        <div className="z-20 rounded-sm border border-rule bg-surface/95 px-4 py-3 backdrop-blur lg:sticky lg:top-0">
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-muted">Gold, US$/oz</p>
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <input
                  type="number"
                  inputMode="numeric"
                  min={500}
                  max={20000}
                  step={50}
                  value={goldText}
                  aria-label="Gold price, US dollars per ounce"
                  onChange={(e) => {
                    setGoldText(e.target.value);
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 500 && v <= 20000) setInputs((s) => ({ ...s, gold: v }));
                  }}
                  className={`w-20 rounded-sm border px-1.5 py-0.5 text-right text-[13px] font-semibold tabular-nums ${
                    inputs.gold !== spotGold ? "border-accent-warm bg-bg" : "border-rule bg-surface"
                  }`}
                />
                <button
                  type="button"
                  aria-pressed={inputs.gold === spotGold}
                  onClick={() => setGold(spotGold)}
                  className={`rounded-sm border px-2 py-0.5 text-[11px] ${inputs.gold === spotGold ? "border-fg bg-fg text-bg" : "border-rule text-fg-soft hover:text-fg"}`}
                  title={goldLabel}
                >
                  Spot
                </button>
                {GOLD_PRESETS.map((g) => (
                  <button
                    key={g}
                    type="button"
                    aria-pressed={inputs.gold === g}
                    onClick={() => setGold(g)}
                    className={`rounded-sm border px-2 py-0.5 text-[11px] tabular-nums ${inputs.gold === g ? "border-fg bg-fg text-bg" : "border-rule text-fg-soft hover:text-fg"}`}
                  >
                    {num(g / 1000, 0)}k
                  </button>
                ))}
              </div>
            </div>
            <Segmented
              label="Discount rate"
              options={DISCOUNTS}
              value={inputs.discountRate}
              onChange={(v) => setInputs((s) => ({ ...s, discountRate: v }))}
              format={(v) => `${(v * 100).toFixed(v * 100 % 1 ? 1 : 0)}%`}
            />
            <Segmented
              label={royalty ? "Fixed cost growth a year" : "AISC growth a year"}
              options={GROWTH}
              value={inputs.costGrowth}
              onChange={(v) => setInputs((s) => ({ ...s, costGrowth: v }))}
              format={(v) => `${(v * 100).toFixed(0)}%`}
            />
            <div className="ml-auto text-right">
              <p className="text-[10px] uppercase tracking-wider text-muted">NAV / share · P / NAV</p>
              <p className="mt-0.5 text-[15px] font-semibold tabular-nums text-fg">
                {money(result.navPerShare, "USD")} · {multiple(result.priceToNav)}
              </p>
            </div>
            {changed ? (
              <button
                type="button"
                onClick={() => {
                  setInputs(defaultInputs(spotGold));
                  setGoldText(String(Math.round(spotGold)));
                }}
                className="text-[11px] text-fg-soft underline decoration-dotted underline-offset-2 hover:text-fg"
              >
                Reset all
              </button>
            ) : null}
          </div>
        </div>

        <Section id="summary" title="Summary" aside={`Valued from ${result.valuationDate}`}>
          {!result.modelled ? (
            <p className="mb-4 rounded-sm border border-rule bg-surface px-3 py-2 text-[12.5px] leading-relaxed text-fg-soft">
              This company has no resource estimate or study yet, so there is nothing to model: NAV and cash flow
              yields are left empty, and the market value is a bet on drilling. The figures below are its balance
              sheet and overhead only.
            </p>
          ) : null}
          <div className="grid gap-6 xl:grid-cols-2">
            <div>
              <Facts
                rows={[
                  ["NAV per share", money(result.navPerShare, "USD")],
                  ["Share price", quote ? `US$${num(quote.priceUsd, 2)}${ccy !== "USD" ? ` (${money(quote.price, ccy)})` : ""}` : "—"],
                  ["Price to NAV", multiple(result.priceToNav)],
                  ["NAV", result.modelled ? `${usdM(result.nav)}${result.sharesM ? ` (${num(result.sharesM, 1)}M shares)` : ""}` : "—"],
                  ["Market cap", usdM(result.marketCap)],
                  ["Enterprise value", usdM(result.enterpriseValue)],
                  ["Free cash flow yield, 2027", pct(result.fcfYield[2027])],
                  ["Free cash flow yield, 2028", pct(result.fcfYield[2028])],
                  [`Build capital from ${VALUE_FROM}`, buildLeft > 0 ? usdM(buildLeft) : "None modelled"],
                  ["Gold price", `US$${num(inputs.gold)}/oz`],
                  ["Discount rate", pct(inputs.discountRate, 1)],
                ]}
              />
              <p className="mt-2 text-[10px] leading-snug text-muted">
                Free cash flow is after tax and build capital, before interest and debt repayment, with no country haircut or
                stage risking; yield is on market cap. The NAV applies both.
              </p>
            </div>
            <div className="space-y-4">
              {result.modelled ? (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Value by {words.one}</p>
                  <ul className="mt-1.5 space-y-1 text-[12px]">
                    {minesByValue.map((m) => (
                      <li key={m.key} className="grid grid-cols-[minmax(0,1fr)_4.5rem_5rem_2.5rem] items-center gap-2">
                        <a href={`#mine-${m.key}`} className="truncate text-fg no-underline hover:underline">
                          {m.mine.name}
                        </a>
                        <span className="text-right tabular-nums text-fg">{usdM(heldValue(company, m) ?? m.value)}</span>
                        {heldValue(company, m) != null ? (
                          <span className="col-span-2 text-[11px] text-muted">other asset</span>
                        ) : (
                          <>
                            <span aria-hidden className="h-1.5 rounded-sm" style={{ width: `${(Math.max(0, m.value) / maxMineValue) * 100}%`, background: colors[m.key] }} />
                            <span className="text-right text-[11px] tabular-nums text-muted">{pct(Math.max(0, m.value) / totalMineValue, 0)}</span>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                  {result.modelled ? `${words.Many} to NAV` : "Cash against overhead"}
                </p>
                <NavWaterfall steps={waterfall} />
              </div>
            </div>
          </div>
        </Section>

        <Section id="cash-flow" title="Cash flow" aside="Attributable, US$M · italic years are reported or guided, not valued">
          <StackedBars
            years={years}
            series={[
              ...minesByValue.map((m) => ({
                key: m.key,
                label: m.mine.name,
                color: colors[m.key],
                values: cut(m.years.map((y) => y.afterTax - y.build)),
              })),
              ...(hasCorporate ? [{ key: "corporate", label: "Corporate G&A", color: OTHER_MINES_COLOR, values: cut(result.years.map((y) => -y.corporate)) }] : []),
            ]}
            format={(v) => (big ? num(v, 0) : num(v, Math.abs(v) < 10 ? 1 : 0))}
            unit="US$M"
            total="Free cash flow"
            label={`Free cash flow by ${words.one} and year`}
            markYear={VALUE_FROM}
          />
          <div className="mt-4">
            <YearTable
              years={years}
              rows={[
                { label: royalty ? "Gold-equivalent oz received, koz" : "Gold produced, koz", values: span.map((y) => y.koz), format: (v) => num(v) },
                { label: royalty ? "Blended cash cost, US$/oz" : "Blended AISC, US$/oz", values: span.map((y) => y.aisc), format: (v) => num(v) },
                { label: "Revenue", values: span.map((y) => y.revenue), format: m$ },
                { label: royalty ? "Cash cost" : "AISC cost", values: span.map((y) => -y.aiscCost), format: m$ },
                ...(hasStream ? [{ label: "Stream", values: span.map((y) => -y.streamCost), format: m$ }] : []),
                { label: "Operating margin", values: span.map((y) => y.operating), format: m$ },
                { label: "Tax", values: span.map((y) => -y.tax), format: m$ },
                { label: "After tax", values: span.map((y) => y.afterTax), format: m$ },
                { label: "Build capital", values: span.map((y) => -y.build), format: m$ },
                ...(hasCorporate ? [{ label: "Corporate G&A", values: span.map((y) => -y.corporate), format: m$ }] : []),
                { label: "Free cash flow", values: span.map((y) => y.freeCashFlow), format: m$, strong: true },
                {
                  label: "Yield on market cap",
                  values: span.map((y) => (result.marketCap ? y.freeCashFlow / result.marketCap : null)),
                  format: (v) => pct(v),
                  muted: true,
                },
                { label: "Cumulative from 2027", values: span.map((y) => (y.year >= VALUE_FROM ? y.cumulative : null)), format: m$, muted: true },
              ]}
            />
          </div>
        </Section>

        <Section id="mines" title={words.Many} aside={result.modelled ? `${result.mines.length} modelled · ${usdM(result.minesValue)} after build` : "No resource or study to value yet"}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[46rem] text-[12px] tabular-nums">
              <thead>
                <tr className="border-b border-rule text-[10px] uppercase tracking-wider text-muted">
                  {[royalty ? "Asset" : "Mine", "Stage", "Own", "Years", "Peak koz", royalty ? "Avg cost" : "Avg AISC", "Chance", "Haircut", "Value", "Share"].map((h, i) => (
                    <th key={h} scope="col" className={`py-1.5 font-semibold ${i < 2 ? "pr-2 text-left" : "px-1.5 text-right"}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {minesByValue.map((m) => (
                  <tr key={m.key}>
                    <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                      <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: colors[m.key] }} />
                      <a href={`#mine-${m.key}`} className="font-semibold text-fg no-underline hover:underline">
                        {m.mine.name}
                      </a>
                      <span className="block pl-4 text-[10px] text-muted">{m.mine.country}</span>
                    </th>
                    <td className="py-1.5 pr-2 text-fg-soft">{m.mine.stage}</td>
                    <td className="px-1.5 py-1.5 text-right">{num(m.mine.ownershipPct, m.mine.ownershipPct % 1 ? 1 : 0)}%</td>
                    <td className="px-1.5 py-1.5 text-right text-fg-soft">{m.firstYear ? `${m.firstYear}–${String(m.lastYear).slice(2)}` : "—"}</td>
                    <td className="px-1.5 py-1.5 text-right">{num(m.peakKoz)}</td>
                    <td className="px-1.5 py-1.5 text-right">{num(m.avgAisc)}</td>
                    <td className="px-1.5 py-1.5 text-right">{pct(m.probability, 0)}</td>
                    <td className="px-1.5 py-1.5 text-right">{pct(m.haircut, 0)}</td>
                    <td className="px-1.5 py-1.5 text-right font-semibold">{usdM(heldValue(company, m) ?? m.value)}</td>
                    <td className="px-1.5 py-1.5 text-right text-muted">
                      {heldValue(company, m) != null ? "other asset" : pct(Math.max(0, m.value) / totalMineValue, 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-1.5 text-[10px] text-muted">
            Peak koz and average {royalty ? "cash cost" : "AISC"} are attributable, over the valued years. Chance of production by stage is site judgment, as is the country haircut; change either in {royalty ? "an asset" : "a mine"}&apos;s section.
          </p>
          <div className="mt-4">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Timeline</p>
            <MineTimeline mines={minesByValue} years={years} colors={colors} />
          </div>
        </Section>

        {minesByValue.map((m) => (
          <MineSection
            key={m.key}
            m={m}
            years={years}
            color={colors[m.key]}
            open={result.mines.length <= 4}
            royalty={royalty}
            held={heldValue(company, m)}
            m$={m$}
            onChange={(patch) => setMine(m.key, patch)}
          />
        ))}

        {company.assetView ? (
          <Section id="assets" title="Value without a mine plan" aside={`US$M · balance sheet of ${formatDay(company.assetView.asOf)} · does not move with the inputs above`}>
            <p className="mb-3 max-w-prose text-[13px] leading-relaxed text-fg-soft">{company.assetView.intro}</p>
            <AssetViewTable view={company.assetView} sharesM={company.capital.sharesDilutedM ?? company.capital.sharesBasicM} quote={quote} />
            <p className="mt-2 text-[12px] leading-relaxed text-fg-soft">{company.assetView.note}</p>
            <div className="mt-3">
              <SourceList sources={company.assetView.sources} />
            </div>
          </Section>
        ) : null}

        <Section id="production" title="Production and costs" aside={royalty ? "Gold-equivalent ounces received" : "Attributable gold"}>
          <StackedBars
            years={years}
            series={minesByValue.map((m) => ({ key: m.key, label: m.mine.name, color: colors[m.key], values: cut(m.years.map((y) => y.koz)) }))}
            format={(v) => num(v)}
            unit="koz"
            total={`All ${words.many}`}
            label={`Attributable ${words.output} by ${words.one} and year`}
            markYear={VALUE_FROM}
          />
          <div className="mt-6">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Unit cost against the gold price</p>
            <div className="mt-1.5">
              <CostChart years={years} aisc={span.map((y) => y.aisc)} gold={inputs.gold} markYear={VALUE_FROM} />
            </div>
          </div>
        </Section>

        <Section id="sensitivity" title="Sensitivity to gold" aside={`Other inputs as set above · discount ${pct(inputs.discountRate, 1)}`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-[12px] tabular-nums">
              <thead>
                <tr className="border-b border-rule text-[10px] uppercase tracking-wider text-muted">
                  {["Gold move", "Gold, US$/oz", "NAV", "NAV / share", "P / NAV", "FCF yield 2027"].map((h, i) => (
                    <th key={h} scope="col" className={`py-1.5 font-semibold ${i === 0 ? "pr-2 text-left" : "px-2 text-right"}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {sensitivity.map((s) => (
                  <tr key={s.move} className={s.move === 0 ? "bg-bg font-semibold text-fg" : "text-fg-soft"}>
                    <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                      {s.move === 0 ? "As set" : `${s.move > 0 ? "+" : "−"}${Math.abs(s.move * 100)}%`}
                    </th>
                    <td className="px-2 py-1.5 text-right">{num(s.gold)}</td>
                    <td className="px-2 py-1.5 text-right">{usdM(s.nav)}</td>
                    <td className="px-2 py-1.5 text-right">{money(s.navPerShare, "USD")}</td>
                    <td className="px-2 py-1.5 text-right">{multiple(s.priceToNav)}</td>
                    <td className="px-2 py-1.5 text-right">{pct(s.fcfYield2027)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-1.5 text-[10px] text-muted">No hedging is modelled: every ounce sells at the price shown.{" "}
            {royalty
              ? "Fixed transfer prices stay put as gold moves; transfer prices set as a share of spot move with it."
              : "AISC does not move with gold here, so royalties tied to price are understated at high prices."}
          </p>
        </Section>

        <Section id="sources" title="Sources and notes">
          {company.otherAssets.length ? (
            <div className="mb-4">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Other assets in the NAV</p>
              <ul className="mt-1.5 space-y-2 text-[12px]">
                {company.otherAssets.map((o) => (
                  <li key={o.name}>
                    <span className="font-semibold text-fg">{o.name}</span>
                    <span className="tabular-nums text-fg"> · {o.valueMusd != null ? usdM(o.valueMusd) : "not valued"}</span>
                    <span className="block text-fg-soft">{o.method}</span>
                    {o.note ? <span className="block text-[11px] text-muted">{o.note}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {company.corporate.note ? (
            <p className="mb-3 text-[12px] text-fg-soft">
              <span className="font-semibold text-fg">Corporate costs.</span>{" "}
              {company.corporate.gaInAisc ? "Inside reported AISC. " : `US$${num(company.corporate.gaMusd ?? 0)}M a year outside AISC. `}
              {company.corporate.note}
            </p>
          ) : null}
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Company sources</p>
          <div className="mt-1.5">
            <SourceList sources={sources} />
          </div>
          {company.researchNotes ? (
            <div className="mt-4 rounded-sm border border-rule bg-bg px-3 py-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">What we could not verify</p>
              <p className="mt-1 text-[12px] leading-relaxed text-fg-soft">{company.researchNotes}</p>
            </div>
          ) : null}
          <p className="mt-3 text-[10px] text-muted">
            Prices: {quote ? `${quote.symbol} ${quote.asOf}` : "no quote"}; {goldLabel}. Model outputs for research, not investment advice.
          </p>
        </Section>
      </div>
    </div>
  );
}

function MineSection({
  m,
  years,
  color,
  open,
  royalty,
  held,
  m$,
  onChange,
}: {
  m: MineResult;
  years: number[];
  color: string;
  open: boolean;
  /** Royalty and streaming assets: say cash cost, ounces received and deposit. */
  royalty: boolean;
  /** Value held in other assets for a property without a mine plan. */
  held: number | null;
  m$: (v: number) => string;
  onChange: (patch: MineOverrides) => void;
}) {
  const mine = m.mine;
  const ys = m.years.slice(0, years.length);
  const build = m.years.reduce((a, y) => a + (y.year >= VALUE_FROM ? y.build : 0), 0);
  const stream = mine.stream
    ? `${mine.stream.goldPct}% of gold at ${"usdPerOz" in mine.stream.transfer ? `US$${mine.stream.transfer.usdPerOz}/oz` : `${mine.stream.transfer.pctSpot}% of spot`}`
    : null;
  return (
    <details id={`mine-${m.key}`} open={open} className="group scroll-mt-6 lg:scroll-mt-36 rounded-sm border border-rule bg-surface">
      <summary className="flex cursor-pointer list-none flex-wrap items-baseline justify-between gap-2 px-4 py-3 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="flex items-baseline gap-2">
          <span aria-hidden className="text-[10px] text-muted transition-transform group-open:rotate-90">▶</span>
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: color }} />
          <span className="font-display text-lg font-semibold tracking-tight text-fg">{mine.name}</span>
          <span className="text-[12px] text-muted">
            {[mine.region, mine.country].filter(Boolean).join(", ")} · {mine.stage}
          </span>
        </span>
        <span className="text-[13px] font-semibold tabular-nums text-fg">{usdM(held ?? m.value)}</span>
      </summary>
      <div className="space-y-4 border-t border-rule px-4 py-4 sm:px-5">
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <PctInput label="Chance of production" value={m.probability} fallback={STAGE_PROBABILITY[mine.stage] ?? 1} onChange={(v) => onChange({ probability: v })} />
          <PctInput label="Country haircut" value={m.haircut} fallback={defaultHaircut(mine)} onChange={(v) => onChange({ haircut: v })} />
          <PctInput label="Tax" value={m.tax} fallback={defaultTax(mine)} onChange={(v) => onChange({ tax: v })} />
        </div>
        <Facts
          rows={[
            ["Ownership", `${num(mine.ownershipPct, mine.ownershipPct % 1 ? 1 : 0)}%${mine.operator ? ` · operated by ${mine.operator}` : ""}`],
            ["Mining", mine.mining ?? "—"],
            [royalty ? "Reserves (attributable)" : "Reserves (100%)", mine.reserves?.moz != null ? `${num(mine.reserves.moz, 2)} Moz${mine.reserves.gradeGt ? ` at ${num(mine.reserves.gradeGt, 2)} g/t` : ""}` : "—"],
            ["Stated life", mine.statedLifeYears != null ? `${num(mine.statedLifeYears, 0)} years` : "—"],
            ["Modelled", m.firstYear ? `${Math.max(m.firstYear, VALUE_FROM)}–${m.lastYear}` : "—"],
            ["Peak, attributable", `${num(m.peakKoz)} koz a year`],
            [royalty ? "Cash cost, life average" : "AISC, life average", m.avgAisc != null ? `${usdOz(m.avgAisc)}/oz` : "—"],
            ...(mine.costPctSpot ? ([["Cost, share of spot", `${num(mine.costPctSpot, mine.costPctSpot % 1 ? 1 : 0)}% of the gold price`]] as [string, string][]) : []),
            [royalty ? "Deposit left to pay" : "Build capital left", build > 0 ? usdM(build) : "None"],
            ...(m.payback && mine.stage !== "Producing" ? ([["Payback", String(m.payback)]] as [string, string][]) : []),
            ...(stream ? ([["Stream", stream]] as [string, string][]) : []),
            ["Value before risking", usdM(m.operatingValue - m.buildValue)],
            ["Value", held != null ? `${usdM(held)}, in other assets` : usdM(m.value)],
          ]}
        />
        <YearTable
          years={years}
          rows={[
            { label: royalty ? "Received, koz" : "Production, koz (100%)", values: ys.map((y) => (m.ownership ? y.koz / m.ownership : 0)), format: (v) => num(v) },
            ...(m.ownership !== 1 ? [{ label: "Attributable, koz", values: ys.map((y) => y.koz), format: (v: number) => num(v) }] : []),
            { label: royalty ? "Cash cost, US$/oz" : "AISC, US$/oz", values: ys.map((y) => (y.koz > 0 ? y.aisc : null)), format: (v) => num(v) },
            { label: "Revenue", values: ys.map((y) => y.revenue), format: m$ },
            { label: royalty ? "Cash cost" : "AISC cost", values: ys.map((y) => -y.aiscCost), format: m$ },
            ...(mine.stream ? [{ label: "Stream", values: ys.map((y) => -y.streamCost), format: m$ }] : []),
            { label: "Operating margin", values: ys.map((y) => y.operating), format: m$ },
            { label: "After tax", values: ys.map((y) => y.afterTax), format: m$ },
            { label: "After haircut", values: ys.map((y) => y.afterHaircut), format: m$ },
            { label: "Build capital", values: ys.map((y) => -y.build), format: m$ },
            { label: "Present value", values: ys.map((y) => y.pv - y.pvBuild), format: m$, strong: true },
          ]}
        />
        <div className="grid gap-4 text-[12px] leading-relaxed md:grid-cols-2">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">How the profile was built</p>
            <p className="mt-1 text-fg-soft">{mine.basis}</p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Notes</p>
            <p className="mt-1 text-fg-soft">{mine.notes}</p>
          </div>
        </div>
        {mine.sources.length ? (
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Sources</p>
            <div className="mt-1">
              <SourceList sources={mine.sources} />
            </div>
          </div>
        ) : null}
      </div>
    </details>
  );
}
