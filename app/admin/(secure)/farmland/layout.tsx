import Link from "next/link";

const LINKS = [
  { href: "/admin/farmland", label: "Listings" },
  { href: "/admin/farmland/sourcing", label: "Sourcing" },
  { href: "/admin/farmland/accuracy", label: "Accuracy" },
  { href: "/admin/farmland/comps", label: "Comps" },
  { href: "/admin/farmland/models", label: "Models" },
  { href: "/admin/farmland/settings", label: "Settings" },
  { href: "/admin/farmland/import", label: "Import" },
  { href: "/admin/farmland/health", label: "Health" },
];

export default function FarmlandLayout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-sans text-[11px] font-semibold uppercase tracking-wider text-muted">Private</p>
          <h1 className="font-display text-2xl font-semibold">Farmland screen</h1>
        </div>
        <nav className="flex flex-wrap gap-3 font-sans text-xs">
          {LINKS.map((link) => (
            <Link key={link.href} href={link.href} className="!text-fg no-underline hover:!text-accent">
              {link.label}
            </Link>
          ))}
        </nav>
      </div>
      {children}
    </div>
  );
}
