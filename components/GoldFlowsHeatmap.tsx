"use client";

import { MacroHeatmap } from "@/components/InflationHeatmap";
import { HEAT_CLIP_T, legendGoldFlows, type GoldHeatmap } from "@/lib/gold-flows";

export function GoldFlowsHeatmap({ heatmap }: { heatmap: GoldHeatmap }) {
  return (
    <MacroHeatmap
      heatmap={heatmap}
      legendCss={legendGoldFlows()}
      legendLeft="Holdings fell"
      legendRight="Holdings rose"
      legendCaption={`← Tonnes a month · square-root scale, clipped at ±${HEAT_CLIP_T} →`}
      legendAria={`Color scale from blue, holdings fell, through neutral, to gold, holdings rose, on a square-root scale clipped at ${HEAT_CLIP_T} tonnes a month`}
      rowHeader="Country"
      srCaption={`Change in official gold holdings by country, in tonnes: quarterly from 2012, then monthly through ${heatmap.asOf}, then the last 12 months.`}
      ariaLabel="Central bank gold flows by country. Arrow keys move between cells."
    />
  );
}
