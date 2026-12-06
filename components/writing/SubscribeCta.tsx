import { site } from "@/lib/site";

export function SubscribeCta() {
  return (
    <aside className="border border-rule bg-surface px-6 py-8 sm:px-8">
      <p className="eyebrow">Subscribe</p>
      <h2 className="mt-3 font-display text-2xl font-semibold tracking-tight">
        New essays by email
      </h2>
      <p className="mt-3 max-w-[34rem] font-sans text-base leading-relaxed text-fg-soft">
        {site.substack.publication} is free. Subscribe on Substack and each
        new essay arrives in your inbox.
      </p>
      <a
        href={site.substack.subscribeUrl}
        className="mt-6 inline-flex items-center rounded bg-[var(--accent-warm)] px-5 py-3 font-sans text-sm font-semibold !text-fg no-underline transition-colors hover:bg-[var(--accent-warm-hover)] hover:!text-fg hover:!no-underline"
      >
        Subscribe on Substack
      </a>
    </aside>
  );
}
