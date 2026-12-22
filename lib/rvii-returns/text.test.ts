// The text functions against what the original artifact rendered (golden.json's `text`: five states
// driven through its UI in Chromium). Every sentence, KPI, table and chart label must come out
// character for character; those that now name the latest close are given the artifact's Dec 15
// close here, so they too must match.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ARTIFACT_CLOSE,
  BENCHMARKS,
  ENTRY_PRESETS,
  F,
  PAY_OPTIONS,
  PRICE_PRESETS,
  PROFILE_KEYS,
  facts,
  salePresets,
  type Pay,
  type ProfileKey,
} from "./data.ts";
import { curves, discCurve, model, scenPrices, simAt, ticks, ycLine } from "./model.ts";
import {
  BUCKET_HEAD,
  DDF_HEAD,
  bothTable,
  bucketRows,
  buyerMethodNote,
  cashFlowTable,
  closesThrough,
  ddfRows,
  discLabels,
  dpiLabels,
  dpiTip,
  dragNote,
  headline,
  irrEntryLabel,
  kick,
  kpiLabels,
  kpis,
  ladderNote,
  ladderRows,
  navLabels,
  navSub,
  navTip,
  payNote,
  profHead,
  profNote,
  pxEndLabel,
  pxLabel,
  pxLegend,
  pxNote,
  pxPeakLabel,
  pxSourceDiff,
  pxTipRow,
  scenLabels,
  shareLabels,
  simKpiLabels,
  simKpis,
  sub,
  targetTable,
  termsRows,
  tgHead,
  tgSub,
  valLabels,
  type View,
} from "./text.ts";

type TextState = {
  name: string;
  state: { entry: number; prof: ProfileKey; px: number; pay: Pay; xd: number };
  textContent: Record<string, string>;
  innerText: Record<string, string>;
  svgText: Record<string, string[]>;
  pressed: Record<string, [string, string][]>;
  pxv: string[];
  iPx: string;
  iEntry: string;
  barWidths: string[];
};
type Golden = { text: TextState[]; static: { PX_RVI: [string, number][]; PX_RVII: [string, number][] } };

const G = JSON.parse(readFileSync(join(import.meta.dirname, "golden.json"), "utf8")) as Golden;

/** Everything the page computes for a state. */
function build(s: TextState["state"]) {
  const opts = { pay: s.pay, xd: s.xd, px: s.px };
  const M = model(s.entry, s.prof, opts),
    other = model(s.entry, s.prof === "yc" ? "seed" : "yc", opts);
  const v: View = { entry: s.entry, pk: s.prof, px: s.px, pay: s.pay, xd: s.xd, M };
  return { v, other, o: simAt(s.entry, s.prof, opts), C: curves(opts), D: discCurve(opts, false), SP: scenPrices("yc", opts) };
}

const tsv = (rows: string[][]) => rows.map((r) => r.join("\t")).join("\n");

for (const T of G.text) {
  describe(`rendered text: ${T.name}`, () => {
    const { v, other, o, C, D, SP } = build(T.state);
    const { px, pk, M } = v;
    const tc = T.textContent;

    it("writes the header sentences", () => {
      assert.strictEqual(headline(v), tc.headline);
      assert.strictEqual(sub(v), tc.sub);
      assert.strictEqual(dragNote(v), tc.dragNote);
      assert.strictEqual(pxNote(px), tc.pxNote);
      assert.strictEqual(payNote(v), tc.payNote);
      assert.strictEqual(kick(pk), tc.kick2);
      assert.strictEqual(`$${v.entry}M`, tc.oEntry);
      assert.strictEqual(pxLegend(px), tc.pxLeg);
      assert.ok(T.pxv.every((x) => x === pxLabel(px)));
    });

    it("fills the KPIs and the both-datasets rows", () => {
      const k = kpis(M);
      assert.deepStrictEqual([k.ipoM, k.ipoI, k.ipoBack, k.mkt, k.gross, k.fees], [tc.kIpoM, tc.kIpoI, tc.kIpoBack, tc.kMkt, tc.kGr, tc.kFees]);
      const both = bothTable(v, other);
      assert.strictEqual(both.rows.map((r) => r.name + r.ipo + r.mkt + r.gross).join(""), tc.both);
      assert.strictEqual(both.rows.find((r) => r.on)?.name, kick(pk));
    });

    it("writes the simulation headline, KPIs and note", () => {
      assert.strictEqual(tgHead(v, o), tc.tgHead);
      assert.strictEqual(tgSub(v, o), tc.tgSub);
      const k = simKpis(o);
      assert.deepStrictEqual([k.pIpo, k.pMkt, k.back, k.median, k.gross], [tc.tq1, tc.tq2, tc.tq3, tc.tq4, tc.tq5]);
    });

    it("writes the fee-drag note", () => assert.strictEqual(navSub(px), tc.navSub));

    it("fills the target-IRR table", () => {
      const t = targetTable(C, px);
      assert.strictEqual([...t.head, ...t.rows.flat()].join(""), tc.tgt);
      assert.strictEqual(tsv([t.head, ...t.rows]), T.innerText.tgt);
    });

    it("fills the cash-flow table", () => {
      const t = cashFlowTable(v);
      assert.strictEqual([...t.head, ...t.rows.flatMap((r) => [r.label, ...r.cells, r.total])].join(""), tc.cft);
      assert.strictEqual(tsv([t.head, ...t.rows.map((r) => [r.label, ...r.cells, r.total])]), T.innerText.cft);
    });

    it("fills the outcome buckets, the ladder and the fixed tables", () => {
      assert.strictEqual(profHead(pk), tc.profHead);
      assert.strictEqual(profNote(pk), tc.profNote);
      const rows = bucketRows(pk, M);
      assert.strictEqual(rows.map((r) => r.name + r.share + r.exit + r.kept + r.years + r.mult + r.adds).join(""), tc.bb);
      // The browser keeps six significant digits of a style width.
      rows.forEach((r, k) => assert.ok(Math.abs(r.width - parseFloat(T.barWidths[k])) <= 1e-4 * Math.max(1, r.width), `bar ${k}`));
      assert.strictEqual(BUCKET_HEAD.length, 7);
      assert.strictEqual(ladderRows(v).map((r) => r.label + r.value + r.mult).join("") + ladderNote(pk), tc.ladder);
      assert.strictEqual([...DDF_HEAD, ...ddfRows().flatMap((r) => [r.batch, r.tvpi, r.irr])].join(""), tc.ddf);
      assert.strictEqual(termsRows().flat().join(""), tc.terms);
      assert.strictEqual(facts(ARTIFACT_CLOSE).flat().join(""), tc.facts);
      assert.strictEqual(BENCHMARKS.map((r) => r[0] + r[1] + r[2] + r[3] + r[5]).join(""), tc.bench);
    });

    it("presses the same buttons", () => {
      const pressed = (sel: string) => T.pressed[sel].map(([, p]) => p === "true");
      assert.deepStrictEqual(
        ENTRY_PRESETS.map((p) => p.e === v.entry),
        pressed("data-e"),
      );
      assert.deepStrictEqual(
        PROFILE_KEYS.map((k) => k === pk),
        pressed("data-o"),
      );
      assert.deepStrictEqual(
        T.pressed["data-bp"].map(([bp]) => +bp),
        PRICE_PRESETS.map((p) => p.px),
      );
      assert.deepStrictEqual(
        PRICE_PRESETS.map((p) => Math.abs(p.px - px) < 0.001),
        pressed("data-bp"),
      );
      assert.deepStrictEqual(
        PAY_OPTIONS.map((p) => p.pay === v.pay),
        pressed("data-pay"),
      );
      const sale = salePresets(ARTIFACT_CLOSE);
      assert.deepStrictEqual(
        T.pressed["data-xd"].map(([xd]) => +xd),
        sale.map((p) => p.xd),
      );
      assert.deepStrictEqual(
        sale.map((p) => p.xd === v.xd),
        pressed("data-xd"),
      );
      assert.strictEqual(T.iPx, px.toFixed(2));
      assert.strictEqual(T.iEntry, String(v.entry));
    });

    it("labels the charts", () => {
      const S = T.svgText;
      const tail = (a: string[], n: number) => a.slice(a.length - n);
      // Cumulative cash back
      const d = dpiLabels(),
        ymax = Math.max(2, ...ycLine()) * 1.08;
      assert.deepStrictEqual(
        tail(S.dpi, 5),
        [d.returned, d.med.join(" "), d.q.join(" "), d.d.join(" "), d.yc.join(" ")],
      );
      assert.deepStrictEqual(
        S.dpi.slice(0, 5),
        ticks(ymax).map((t) => t.toFixed(t % 1 ? 2 : 0) + "x"),
      );
      // NAV per share
      const n = navLabels(px);
      assert.deepStrictEqual(tail(S.navc, 3), [n.price, n.start, n.end]);
      // Exit proceeds against fees: the y-axis ticks
      const cost = M.fees.map((x, t) => x + M.inc[t]);
      assert.deepStrictEqual(
        S.flows.slice(0, S.flows.length - M.H),
        ticks(Math.max(1, ...M.proc.slice(1)), -Math.max(1, ...cost.slice(1))).map(String),
      );
      // Net IRR by entry valuation
      assert.strictEqual(S.irrc[S.irrc.length - 1], irrEntryLabel(v.entry));
      // Discount to NAV needed (labels after the 14 y ticks and 11 x ticks), on the artifact's
      // distributions-only curve; the page adds the year-15 sale (model.test.ts checks that).
      const L = discLabels(D, px, v.entry);
      assert.deepStrictEqual(S.discc.slice(25), [...(L.cross != null && L.cross <= 60 ? [L.crossText] : []), L.irr, L.tvpi, L.today, L.entry]);
      // Share of simulations at or above each IRR
      const sl = shareLabels(o, px);
      assert.deepStrictEqual(S.dc.slice(S.dc.indexOf(sl.target)), [sl.target, ...sl.medians.map((m) => m.text), ...sl.dots.map((x) => x.text)]);
      // Price needed for 15%, labelled top to bottom
      assert.deepStrictEqual(
        tail(S.scc, 5),
        scenLabels(SP)
          .map((x, k) => ({ ...x, px: SP[k].px }))
          .sort((a, b) => b.px - a.px)
          .map((x) => x.text),
      );
      // YC Demo Day valuations
      const vl = valLabels();
      assert.deepStrictEqual(tail(S.valc, 5), [vl.gap, vl.model, vl.seed, vl.y2015, vl.last]);
    });
  });
}

describe("labels that use the artifact's own price data", () => {
  const S = G.text[0].svgText;
  const last = (a: [string, number][]) => a[a.length - 1];
  it("labels the price chart's line ends and RVI's peak", () => {
    const rvii = last(G.static.PX_RVII),
      rvi = last(G.static.PX_RVI),
      peak = G.static.PX_RVI.reduce((a, p) => (p[1] > a[1] ? p : a));
    assert.deepStrictEqual(S.pxc.slice(-3), [pxEndLabel("RVII", rvii[1]), pxEndLabel("RVI", rvi[1]), pxPeakLabel(`2026-${peak[0]}`, peak[1])]);
    assert.strictEqual(S.scc[S.scc.length - 6], "$" + rvii[1].toFixed(2));
    assert.strictEqual(pxTipRow("RVI", "2026-05-13", 73.71), "RVI: 294.8 ($73.71, May 13)");
  });
});

describe("prose that names the latest close", () => {
  it("gives the artifact's sentences for its own dates", () => {
    assert.strictEqual(closesThrough("2026-12-18"), "Closes run through Dec 18, 2026");
    assert.strictEqual(
      buyerMethodNote(ARTIFACT_CLOSE),
      "The buyer at your purchase price (set at the top; $11.86, the Dec 15 close, by default) is treated as buying at the IPO date and holding to year 15; the discount to NAV then closes only through payouts and the year-15 sale price.",
    );
  });
  it("names a later close", () => {
    assert.strictEqual(closesThrough("2026-12-21"), "Closes run through Dec 21, 2026");
    assert.match(buyerMethodNote({ date: "2026-12-21", close: 12.69 }), /\(set at the top; \$12\.69, the Dec 21 close, by default\)/);
  });
  it("names the close where the site's prices differ from the artifact's", () => {
    assert.strictEqual(pxSourceDiff(), "RVI on Apr 9 ($25.71 against $25.70)");
  });
});

describe("a year-15 sale above NAV", () => {
  // A close above the $23.21 NAV gives a negative sale discount; the artifact's were never negative.
  const xd = -5.6;
  it("says above NAV in the payout note and the cash-flow table", () => {
    const out = model(40, "yc", { pay: "out", xd, px: 24.5 });
    assert.match(payNote({ entry: 40, pk: "yc", px: 24.5, pay: "out", xd, M: out }), /left is sold with your shares at 5\.6% above NAV\.$/);
    const rows = cashFlowTable({ entry: 40, pk: "yc", px: 24.5, pay: "out", xd, M: out }).rows;
    assert.ok(rows.some((r) => r.label === "Shareholders sell in year 15, 5.6% above NAV"));
    const re = model(40, "yc", { pay: "reinvest", xd, px: 24.5 });
    const ps = re.nav[re.H] / F.sh;
    assert.match(payNote({ entry: 40, pk: "yc", px: 24.5, pay: "reinvest", xd, M: re }), new RegExp(`, sold 5\\.6% above NAV at \\$${(ps * 1.056).toFixed(2).replace(".", "\\.")}, with holdings`));
  });
});

describe("captions and tooltips", () => {
  it("puts the price in the buyer captions", () => {
    assert.strictEqual(kpiLabels(11.86).mkt, "Buyer at $11.86: MOIC / IRR");
    assert.deepStrictEqual(simKpiLabels(12.69), {
      pIpo: "IPO buyer: chance of a 15% IRR",
      pMkt: "Buyer at $12.69: chance of a 15% IRR",
      back: "Chance of getting at least your money back (IPO / $12.69)",
      median: "Median IRR across simulations (IPO / $12.69)",
      gross: "Portfolio gross multiple, 10th to 90th percentile",
    });
  });
  it("writes the cash-back tooltip shown in the artifact at year 8", () => {
    assert.deepStrictEqual(dpiTip(8), ["Year 8", "YC Demo Day fund, average batch: 1.19x", "Seed funds: median 0.38x · top quartile 0.70x · top decile 1.81x"]);
  });
  it("writes the NAV tooltip at day one and later years", () => {
    assert.deepStrictEqual(navTip(11.86, 0), ["Day-1 NAV $23.23 a share", "92.9% of $25 after the load and IPO costs"]);
    assert.strictEqual(navTip(11.86, 15)[1], "NAV $14.09 a share");
  });
});
