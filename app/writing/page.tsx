import type { Metadata } from "next";
import { PageHeader } from "@/components/site/PageHeader";
import { EssayCard } from "@/components/writing/EssayCard";
import { SubscribeCta } from "@/components/writing/SubscribeCta";
import { site } from "@/lib/site";
import { getSubstackFeed } from "@/lib/substack";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Writing",
  description: `Essays by ${site.author}, published on ${site.substack.publication}.`,
};

export default async function WritingPage() {
  const result = await getSubstackFeed();

  return (
    <div className="page-narrow">
      <PageHeader
        eyebrow="Writing"
        title="Essays"
        lede={
          <>
            Published on{" "}
            <a href={site.substack.url}>{site.substack.publication}</a>, my
            Substack.
          </>
        }
      />

      <div className="mt-10">
        {result.ok && result.feed.posts.length > 0 ? (
          result.feed.posts.map((post) => (
            <EssayCard key={post.id} post={post} featured />
          ))
        ) : result.ok ? (
          <p className="text-fg-soft">No essays published yet.</p>
        ) : (
          <p className="text-fg-soft">
            Essays couldn&apos;t be loaded just now. You can read them on{" "}
            <a href={site.substack.url}>Substack</a>.
          </p>
        )}
      </div>

      <div className="mt-16">
        <SubscribeCta />
      </div>
    </div>
  );
}
