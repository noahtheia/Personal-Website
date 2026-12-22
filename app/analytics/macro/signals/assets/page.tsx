import type { Metadata } from "next";
import Link from "next/link";
import { assetState, AssetStateTag, operativeRungsFor, rungWords } from "@/components/macro/regime/AssetEvidence";
import { Block, ClickInFoot, PageIntro, ResponsiveTable, type Column } from "@/components/macro/regime/evidence";
import { NoRegimeData } from "@/components/macro/regime/NoRegimeData";
import { SignalsHeader } from "@/components/macro/regime/SignalsHeader";
import { Tag } from "@/components/macro/regime/ui";
import config from "@/lib/regime/config-v1.json";
import {
  CALIBRATION_BAR,
  CALIBRATION_LIMIT_TEXT,
  fmtCalibrationRate,
  GRADE_WORD,
  RUNG_LABEL,
  TARGET_LABEL,
  TARGET_VS,
  UNGRADED,
  UNGRADED_NOTE,
  assetHref,
  fmtMonth,
  edgeParts,
  fmtPct,
  fmtPp,
  ordinal,
  rungList,
  signed,
  targetPair,
  verdictWords,
} from "@/lib/regime/labels";
import type { RegimeNow, RegimeRecord, TargetRow } from "@/lib/regime/schema";
import type { TargetId } from "@/lib/regime/types";
import { asOfItems, calibrationOversize, getNow, getRecord, recordTarget, regimeProblems, verdictFacts } from "@/lib/regime/view";

export const metadata: Metadata = {
  title: "Asset evidence · Signals · Macro · Analytics",
  description:
    "Every asset the Signals engine scores: today's 12-month tilt, its grade, whether it is a call, Watch or neither, the inputs that drive it and how far back its history goes.",
};

type TargetCfg = { id: TargetId; firstReturnMonth: string; inferenceStart: string };
const TARGETS = (config as unknown as { targets: { list: TargetCfg[] } }).targets.list;
const ENTER = (config as unknown as { calls: { enter: number } }).calls.enter;

type Row = { t: TargetRow; now: RegimeNow; record: RegimeRecord | null; capped: number | null };

export default function AssetsPage() {
  const now = getNow();
  const shows =
    "One row per asset the engine scores: 10 assets against cash or a matched leg, and the equities-versus-Treasuries spread. Each row gives today's model reading for the next 12 months (the asset's normal plus the model's tilt), the grade its walk-forward record earns, whether it is a call, on Watch or neither, which tested inputs drive it, and how far back its history goes.";
  const feeds =
    "A call on the takeaways needs a Moderate or Strong grade here (which includes the 12-month test clearing its bar), a score of at least 0.75 in size, and the 1- and 12-month forecasts pointing the same way. Watch rows have a test that beats 90% of placebo draws and a strong reading today, but not the bar for a call: they are not calls. Open a row for the full evidence.";
  if (!now) {
    return (
      <div>
        <SignalsHeader title="Asset evidence" asOf={null} />
        <PageIntro shows={shows} feeds={feeds} />
        <div className="mt-6">
          <NoRegimeData problems={regimeProblems()} />
        </div>
      </div>
    );
  }
  const record = getRecord();
  const rungs = now.verdict.operativeRungs;
  const noEdge = now.verdict.kind === "no-edge";
  // Amendment A9: assets the accepted calibration capped at Watch (rate on pure noise), and rungs it blocked.
  const oversize = calibrationOversize(record);
  const rows: Row[] = now.targets.map((t) => ({ t, now, record, capped: oversize.targets.find((o) => o.target === t.id)?.rate ?? null }));
  const limitText = CALIBRATION_LIMIT_TEXT;
  // A tilt that rounds to 0.0 pp on an asset that uses a layer in use: a near-neutral reading, not a missing one (audit CONSISTENCY-06, HONESTY-18).
  const nearNeutral = (t: TargetRow) => t.tiltPp12 === 0 && t.status === "ok" && !noEdge && operativeRungsFor(t.id, rungs).length > 0;
  const neutralNow = now.targets.filter(nearNeutral).map((t) => {
    const name = t.id === "EQ_DUR" ? targetPair(t.id) : TARGET_LABEL[t.id];
    return /^(IG|US)\b/.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1);
  });

  const columns: Column<Row>[] = [
    {
      key: "asset",
      label: "Asset",
      phone: "title",
      className: "text-fg",
      render: ({ t }) => (
        <Link href={assetHref(t.id)} className="group font-medium !text-fg no-underline hover:!text-fg">
          <span className="underline decoration-rule-strong underline-offset-2 group-hover:decoration-fg">{TARGET_LABEL[t.id]}</span>
          <span className="block text-[11px] font-normal text-muted">vs {TARGET_VS[t.id]}</span>
        </Link>
      ),
    },
    {
      key: "tilt",
      label: "Model reading, 12 months",
      align: "right",
      render: ({ t }) =>
        nearNeutral(t) ? (
          <span className="whitespace-nowrap">
            <span className="text-fg-soft">{edgeParts(t.normalPp12, 0).expected}</span>
            <span className="block text-[11px] text-muted">normal · tilt rounds to 0.0 pp</span>
          </span>
        ) : t.tiltPp12 === 0 || t.status === "stale" ? (
          <span className="whitespace-nowrap text-muted">
            —<span className="block text-[11px]">normal {edgeParts(t.normalPp12, 0).normal}</span>
          </span>
        ) : (
          <span className="whitespace-nowrap">
            <span className="font-medium text-fg">{edgeParts(t.normalPp12, t.tiltPp12).expected}</span>
            <span className="block text-[11px] text-muted">
              normal {edgeParts(t.normalPp12, t.tiltPp12).normal} · tilt {fmtPp(t.tiltPp12)}
            </span>
          </span>
        ),
    },
    {
      key: "grade",
      label: "Grade",
      render: ({ t, capped }) => (
        <span>
          {t.grade === "none" ? <span className="text-muted">{GRADE_WORD.none}</span> : <Tag kind="grade">{GRADE_WORD[t.grade]}</Tag>}
          {capped != null ? (
            <span className="mt-0.5 block text-[11px] leading-snug text-muted">
              capped: its test passed {fmtCalibrationRate(capped)} on pure noise (limit {limitText})
            </span>
          ) : null}
        </span>
      ),
    },
    { key: "status", label: "Status", render: ({ t, now }) => <AssetStateTag state={assetState(now, t.id)} /> },
    {
      key: "s",
      label: "Score",
      align: "right",
      render: ({ t }) => (
        <span className={Math.abs(t.s) >= ENTER ? "font-medium text-fg" : "text-fg-soft"}>
          {signed(t.s, 1)}
          {noEdge ? <span className="block text-[10px] text-muted">descriptive</span> : null}
        </span>
      ),
    },
    {
      key: "rungs",
      label: "Layer in use",
      phone: "full",
      render: ({ t }) => {
        const r = operativeRungsFor(t.id, rungs);
        return r.length ? <span>{rungWords(r)}</span> : <span className="text-muted">none</span>;
      },
    },
    {
      key: "history",
      label: "History",
      phone: "full",
      render: ({ t, record }) => {
        const c = TARGETS.find((x) => x.id === t.id);
        const rt = recordTarget(record, t.id);
        return (
          <span className="whitespace-nowrap">
            {c ? `Returns from ${c.firstReturnMonth.slice(0, 4)}` : "—"}
            <span className="block text-[11px] text-muted">tested from {fmtMonth(rt?.start ?? c?.inferenceStart ?? "")}</span>
          </span>
        );
      },
    },
    {
      key: "pct",
      label: "1-month placebo percentile",
      align: "right",
      phone: "hide",
      render: ({ t, record }) => {
        const rt = recordTarget(record, t.id);
        return rt ? ordinal(rt.h1.pct) : "—";
      },
    },
  ];

  const counts = {
    calls: now.calls.length,
    watch: now.watch.length,
    stale: now.targets.filter((t) => t.status === "stale").length,
  };

  return (
    <div>
      <SignalsHeader title="Asset evidence" asOf={asOfItems(now)} />
      <PageIntro shows={shows} feeds={feeds} sections={[{ id: "assets", label: "Scored assets" }, { id: "ungraded", label: "Too short to grade" }]} />

      <Block
        id="assets"
        title="Scored assets"
        meta={`${counts.calls} ${counts.calls === 1 ? "call" : "calls"} · ${counts.watch} on Watch${counts.stale ? ` · ${counts.stale} stale` : ""}`}
        className="mt-6"
        caption={
          <>
            <p>
              Model reading: the asset&apos;s normal (its long-run average return over its benchmark, cash or the matched leg named under each
              asset) plus the model&apos;s tilt, for the next 12 months. It is a tested forecast only for a Moderate or Strong grade.
              &ldquo;Tilt rounds to 0.0 pp&rdquo; means today&apos;s reading is near neutral
              {neutralNow.length ? ` (this month ${neutralNow.join(", ").replace(/, ([^,]*)$/, " and $1")})` : ""}; &ldquo;—&rdquo; means no tilt
              because no layer in use applies to the asset, nothing has a demonstrated edge this month, or an input is stale. The forecast is
              then the normal. Score: the call strength s, in units of its own typical size; a call needs |s| ≥ {ENTER}.
              {noEdge ? " With no demonstrated edge this month, scores are descriptive only." : ""}
            </p>
            <p>
              Layer in use: the forecast layers that passed their pooled test across the assets this month (
              {rungs.length ? rungList(rungs) : "none"}) and that this asset uses. Whether the asset itself shows an edge is its grade. History:
              the first month of returns, and the first month its tests count.
            </p>
            {oversize.rungs.length || oversize.targets.length ? (
              <p>
                Calibration: on synthetic data with nothing to find, a test should pass about {fmtPct(CALIBRATION_BAR.nominal * 100, 0)} of the
                time; above {limitText} its pass is not trusted.{" "}
                {oversize.rungs.map((r) => `The ${RUNG_LABEL[r.rung]} layer passed ${r.rate != null ? fmtCalibrationRate(r.rate) : `more than ${limitText}`}, so it is blocked: it cannot pass or feed any forecast. `).join("")}
                {oversize.targets.length
                  ? `${oversize.targets.map((o) => `${TARGET_LABEL[o.target]} passed ${fmtCalibrationRate(o.rate)}`).join("; ")}, so ${oversize.targets.length === 1 ? "it is" : "they are"} capped at Watch: never a call.`
                  : ""}
              </p>
            ) : null}
          </>
        }
      >
        <p className="mb-3 text-[13px] leading-snug text-fg-soft">{verdictWords(now.verdict.sentence, verdictFacts(record))}</p>
        <ResponsiveTable columns={columns} rows={rows} rowKey={({ t }) => t.id} caption="Scored assets" breakpoint="lg" />
      </Block>

      <Block id="ungraded" title="History too short to grade" meta={<Tag kind="context">Not scored</Tag>}>
        <p className="text-[13px] leading-relaxed text-fg-soft">
          These have too little history for an out-of-sample test, so they get no tilt and no grade: {UNGRADED_NOTE}.
        </p>
        <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {UNGRADED.map((u) => (
            <li key={u.id} className="rounded-sm border border-dashed border-rule-strong px-3 py-2 text-[13px] text-fg-soft">
              {u.label}
              <span className="block text-[11px] text-muted">{UNGRADED_NOTE}</span>
            </li>
          ))}
        </ul>
      </Block>

      <ClickInFoot current="assets" />
    </div>
  );
}
