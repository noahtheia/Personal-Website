import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MinerModel } from "@/components/miners/MinerModel";
import { getMiner, minerPrices, quoteFor } from "@/lib/gold-miners-data";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const company = getMiner(slug);
  return company ? { title: `${company.name} model · Gold miners` } : {};
}

export default async function MinerModelPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const company = getMiner(slug);
  if (!company) notFound();
  const { gold } = minerPrices();
  // The model needs mines and capital, not the management research: keep it out of the client payload.
  const modelCompany = { ...company, management: { ...company.management, people: [], governance: null, flags: [], assessment: null, sources: [] } };
  return (
    <MinerModel
      company={modelCompany}
      quote={quoteFor(slug)}
      spotGold={gold.price}
      goldLabel={`${gold.label} US$${gold.price.toLocaleString("en-US", { maximumFractionDigits: 0 })} on ${gold.asOf}`}
    />
  );
}
