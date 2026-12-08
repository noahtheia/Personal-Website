"use client";

import { MacroHeatmap } from "@/components/InflationHeatmap";
import type { AnalyticsView } from "@/lib/inflation-stats";

export function UnemploymentHeatmap({ heatmap }: { heatmap: AnalyticsView["heatmap"] }) {
  return (
    <MacroHeatmap
      heatmap={heatmap}
      legendLeft="Below trend (low unemployment)"
      legendRight="Above trend (high unemployment)"
      legendCaption="← Unemployment rate →"
      legendAria="Color scale from green, below trend, through yellow, to red, above trend"
      srCaption={`Unemployment rate heatmap, quarterly averages from 2012, then monthly through ${heatmap.asOf}.`}
      ariaLabel="Unemployment rate heatmap. Arrow keys move between cells."
    />
  );
}