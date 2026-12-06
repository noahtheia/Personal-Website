import { PageHeader } from "@/components/site/PageHeader";

export function PlaceholderPage({
  eyebrow,
  title,
  lede,
}: {
  eyebrow: string;
  title: string;
  lede: string;
}) {
  return (
    <div className="page-narrow">
      <PageHeader eyebrow={eyebrow} title={title} lede={lede} />
    </div>
  );
}
