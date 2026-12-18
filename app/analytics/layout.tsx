import { AnalyticsSidebar } from "@/components/AnalyticsSidebar";
import { trackedFunds } from "@/lib/nav-data";

export default function AnalyticsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="page-wide">
      <div className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-8">
        <AnalyticsSidebar navFunds={trackedFunds().map((f) => ({ slug: f.slug, label: f.shortName }))} />
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
