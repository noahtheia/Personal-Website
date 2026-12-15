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
  return (
    <MinerModel
      company={company}
      quote={quoteFor(slug)}
      spotGold={gold.price}
      goldLabel={`${gold.label} US$${gold.price.toLocaleString("en-US", { maximumFractionDigits: 0 })} on ${gold.asOf}`}
    />
  );
}
