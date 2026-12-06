import type { Metadata } from "next";
import { PlaceholderPage } from "@/components/site/PlaceholderPage";

export const metadata: Metadata = {
  title: "Targets",
  description: "Price targets and the work behind them. This section is being rebuilt.",
};

export default function TargetsPage() {
  return (
    <PlaceholderPage
      eyebrow="Targets"
      title="Targets"
      lede="Price targets and the work behind them will live here. This section is being rebuilt."
    />
  );
}
