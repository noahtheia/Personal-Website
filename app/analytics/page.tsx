import type { Metadata } from "next";
import { PlaceholderPage } from "@/components/site/PlaceholderPage";

export const metadata: Metadata = {
  title: "Analytics",
  description: "Charts, comps, and models. This section is being rebuilt.",
};

export default function AnalyticsPage() {
  return (
    <PlaceholderPage
      eyebrow="Analytics"
      title="Analytics"
      lede="Charts, comps, and models will live here. This section is being rebuilt."
    />
  );
}
