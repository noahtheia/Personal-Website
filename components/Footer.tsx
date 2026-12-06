import Link from "next/link";
import { site } from "@/lib/site";

export function Footer() {
  return (
    <footer className="border-t border-rule pt-6 font-sans text-sm text-muted">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <p>
          © {new Date().getFullYear()} {site.author}
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          {site.socials.map((social) => (
            <a
              key={social.href}
              href={social.href}
              className="!text-muted no-underline hover:!text-accent hover:underline"
            >
              {social.label}
            </a>
          ))}
          <Link
            href="/disclosures"
            className="!text-muted no-underline hover:!text-accent hover:underline"
          >
            Disclosures
          </Link>
          <a
            href="/feed.xml"
            className="!text-muted no-underline hover:!text-accent hover:underline"
          >
            RSS
          </a>
        </div>
      </div>
    </footer>
  );
}
