import Link from "next/link";
import { getAllPosts } from "@/lib/posts";
import { PostCard } from "@/components/PostCard";

export const metadata = {
  title: "Notes",
  description: "Essays drafted and published on this site.",
};

export default function PostsPage() {
  const posts = getAllPosts();
  return (
    <div className="page-narrow">
      <p className="eyebrow">Notes</p>
      <h1 className="mt-3 font-display text-4xl font-semibold tracking-tight sm:text-5xl">
        On this site
      </h1>
      <p className="mt-4 max-w-[36rem] font-sans text-base leading-relaxed text-fg-soft">
        Pieces drafted here, separate from the{" "}
        <Link href="/writing" className="!text-accent">
          essays on Substack
        </Link>
        .
      </p>
      <div className="mt-10">
        {posts.length === 0 ? (
          <p className="text-muted">No notes published yet.</p>
        ) : (
          posts.map((post) => <PostCard key={post.slug} post={post} />)
        )}
      </div>
    </div>
  );
}
