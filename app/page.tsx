import Link from "next/link";
import { SubscribeCta } from "@/components/writing/SubscribeCta";
import { EssayCard } from "@/components/writing/EssayCard";
import { site } from "@/lib/site";
import { getSubstackFeed } from "@/lib/substack";

export const revalidate = 3600;

const RECENT_COUNT = 3;

export default async function HomePage() {
  const result = await getSubstackFeed();
  const recent = result.ok ? result.feed.posts.slice(0, RECENT_COUNT) : [];

  return (
    <div className="page-narrow space-y-16">
      <section>
        <p className="eyebrow">{site.role}</p>
        <h1 className="mt-4 font-display text-[2.5rem] font-semibold leading-[1.1] tracking-tight sm:text-5xl">
          {site.author}
        </h1>
        <p className="mt-6 max-w-[34rem] font-sans text-lg leading-relaxed text-fg-soft">
          {site.shortBio}
        </p>
        <ul className="mt-8 flex flex-wrap gap-x-5 gap-y-2 font-sans text-sm">
          {site.socials.map((social) => (
            <li key={social.href}>
              <a
                href={social.href}
                className="!text-accent no-underline hover:underline"
              >
                {social.label}
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <div className="flex items-baseline justify-between gap-4 border-b border-rule pb-3">
          <h2 className="font-display text-xl font-semibold tracking-tight">
            Recent essays
          </h2>
          <Link
            href="/writing"
            className="font-sans text-sm !text-accent no-underline hover:underline"
          >
            All essays →
          </Link>
        </div>
        {recent.length > 0 ? (
          <div>
            {recent.map((post) => (
              <EssayCard key={post.id} post={post} />
            ))}
          </div>
        ) : result.ok ? (
          <p className="py-8 text-fg-soft">No essays published yet.</p>
        ) : (
          <p className="py-8 text-fg-soft">
            Recent essays couldn&apos;t be loaded just now.{" "}
            <a href={site.substack.url}>Read them on Substack</a>.
          </p>
        )}
      </section>

      <SubscribeCta />
    </div>
  );
}
