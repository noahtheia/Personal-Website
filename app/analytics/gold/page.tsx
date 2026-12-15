import type { Metadata } from "next";
import { PageHeader } from "@/components/site/PageHeader";

export const metadata: Metadata = {
  title: "Gold · Analytics",
  description: "Gold analytics. This section is being built out.",
};

export default function GoldAnalyticsPage() {
  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Gold"
        title="Gold"
        lede="Gold analytics will live here. This section is being built out."
      />
    </div>
  );
}
