import { formatEssayDate, type SubstackPost } from "@/lib/substack";

export function EssayCard({
  post,
  featured = false,
}: {
  post: SubstackPost;
  featured?: boolean;
}) {
  const dateLabel = formatEssayDate(post.publishedAt);

  return (
    <article className="group border-b border-rule py-8 last:border-b-0">
      <a href={post.url} className="block no-underline">
        {featured && post.imageUrl ? (
          // Substack serves covers from changing CDN hosts, which next/image would need listed one by one.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={post.imageUrl}
            alt=""
            className="mb-5 aspect-[2/1] w-full bg-rule object-cover"
          />
        ) : null}
        {dateLabel ? (
          <p className="eyebrow">
            <time dateTime={post.publishedAt ?? undefined}>{dateLabel}</time>
          </p>
        ) : null}
        <h2 className="mt-2 font-display text-2xl font-semibold leading-snug !text-fg transition-colors group-hover:!text-accent sm:text-[1.65rem]">
          {post.title}
        </h2>
      </a>
      {post.excerpt ? (
        <p className="mt-3 line-clamp-3 text-[1.0625rem] leading-relaxed text-fg-soft">
          {post.excerpt}
        </p>
      ) : null}
      <p className="mt-4">
        <a
          href={post.url}
          className="font-sans text-sm font-medium !text-accent no-underline hover:underline"
        >
          Read on Substack →
        </a>
      </p>
    </article>
  );
}
