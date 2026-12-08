"use client";

import { MacroHeatmap } from "@/components/InflationHeatmap";
import { legendRealRates, type RealPolicyHeatmap } from "@/lib/real-policy-rates";

export function RealPolicyRatesHeatmap({ heatmap }: { heatmap: RealPolicyHeatmap }) {
  return (
    <MacroHeatmap
      heatmap={heatmap}
      legendCss={legendRealRates()}
      legendLeft="Negative real rate"
      legendRight="Positive real rate"
      legendCaption="← Real rate (pp) →"
      legendAria="Color scale from red, negative real rates, through neutral, to blue, positive real rates, clipped at five percentage points"
      srCaption={`Real policy rates (policy rate minus headline CPI year-over-year), quarterly averages from 2012, then monthly through ${heatmap.asOf}.`}
      ariaLabel="Real policy rate heatmap. Arrow keys move between cells."
    />
  );
}