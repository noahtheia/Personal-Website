import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TenureSection } from "@/components/miners/TenureSection";
import type { Person } from "@/lib/gold-miners";
import { getMiner } from "@/lib/gold-miners-data";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const company = getMiner(slug);
  return company ? { title: `${company.name} management · Gold miners` } : {};
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((w) => /^[A-Za-zÀ-ž]/.test(w))
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

function PersonCard({ person }: { person: Person }) {
  const rows: [string, string | null][] = [
    ["Before", person.previously],
    ["Ownership", person.ownership],
    ["Watch", person.watch],
  ];
  return (
    <article className="rounded-sm border border-rule bg-surface p-4">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-bg text-[12px] font-semibold tracking-wide text-fg-soft"
        >
          {initials(person.name)}
        </span>
        <div className="min-w-0">
          <h3 className="font-display text-lg font-semibold leading-tight tracking-tight">{person.name}</h3>
          <p className="text-[12px] text-fg-soft">
            {person.title}
            {person.since ? <span className="text-muted"> · since {person.since}</span> : null}
          </p>
        </div>
      </div>
      <p className="mt-3 text-[13px] leading-relaxed text-fg-soft">{person.background}</p>
      <dl className="mt-3 space-y-1.5 border-t border-rule pt-2.5 text-[12px]">
        {rows
          .filter(([, v]) => v && v.trim())
          .map(([label, value]) => (
            <div key={label} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</dt>
              <dd className={label === "Watch" ? "text-fg" : "text-fg-soft"}>{value}</dd>
            </div>
          ))}
      </dl>
    </article>
  );
}

export default async function MinerManagement({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const company = getMiner(slug);
  if (!company) notFound();
  const m = company.management;
  const executives = m.people.filter((p) => p.group === "Executive");
  const board = m.people.filter((p) => p.group === "Board");

  return (
    <div className="space-y-8">
      <TenureSection company={company} />

      <section>
        <h2 className="font-display text-xl font-semibold tracking-tight">Ownership and governance</h2>
        <dl className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-rule bg-rule text-[12px] sm:max-w-xl">
          <div className="bg-surface px-3 py-2.5">
            <dt className="text-[10px] uppercase tracking-wider text-muted">Directors and officers</dt>
            <dd className="mt-0.5 text-[15px] font-semibold tabular-nums text-fg">
              {m.insiderOwnershipPct != null ? `${m.insiderOwnershipPct}%` : "Not found"}
            </dd>
          </div>
          <div className="bg-surface px-3 py-2.5">
            <dt className="text-[10px] uppercase tracking-wider text-muted">Largest holder</dt>
            <dd className="mt-0.5 text-[13px] font-semibold text-fg">{m.topHolder ?? "Not disclosed"}</dd>
          </div>
        </dl>
        {m.note ? <p className="mt-3 max-w-3xl text-[13px] leading-relaxed text-fg-soft">{m.note}</p> : null}
      </section>

      <section>
        <h2 className="font-display text-xl font-semibold tracking-tight">Executives</h2>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          {executives.map((p) => (
            <PersonCard key={p.name + p.title} person={p} />
          ))}
        </div>
      </section>

      {board.length ? (
        <section>
          <h2 className="font-display text-xl font-semibold tracking-tight">Board</h2>
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            {board.map((p) => (
              <PersonCard key={p.name + p.title} person={p} />
            ))}
          </div>
        </section>
      ) : null}

      {m.source?.url ? (
        <p className="text-[11px] text-muted">
          Source:{" "}
          <a href={m.source.url} target="_blank" rel="noopener noreferrer" className="text-muted hover:text-fg-soft">
            {m.source.title}
            {m.source.date ? `, ${m.source.date}` : ""} ↗
          </a>
          . Backgrounds are summaries in our own words from company disclosures and press coverage.
        </p>
      ) : null}
    </div>
  );
}
