import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ManagementScoreCard } from "@/components/miners/ManagementScoreCard";
import { TenureSection } from "@/components/miners/TenureSection";
import type { FlagSeverity, GovernanceFlag, MinerCompany, Person, Source } from "@/lib/gold-miners";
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

function PersonCard({ person, compact = false }: { person: Person; compact?: boolean }) {
  const rows: [string, string | null | undefined][] = [
    ["Before", person.previously],
    ["Record", person.record],
    ["Committees", person.committees?.length ? person.committees.join(", ") : null],
    ["Owns", person.ownership],
    ["Watch", person.watch],
  ];
  const shown = rows.filter(([, v]) => v && v.trim());
  return (
    <article className="rounded-sm border border-rule bg-surface p-4">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className={`flex shrink-0 items-center justify-center rounded-full bg-bg font-semibold tracking-wide text-fg-soft ${
            compact ? "h-8 w-8 text-[11px]" : "h-10 w-10 text-[12px]"
          }`}
        >
          {initials(person.name)}
        </span>
        <div className="min-w-0">
          <h3 className={`font-display font-semibold leading-tight tracking-tight ${compact ? "text-base" : "text-lg"}`}>{person.name}</h3>
          <p className="text-[12px] text-fg-soft">
            {person.title}
            {person.since ? <span className="text-muted"> · since {person.since}</span> : null}
          </p>
          {person.group === "Board" && person.independent != null ? (
            <p className={`mt-0.5 text-[10px] font-semibold uppercase tracking-wider ${person.independent ? "text-muted" : "text-[#9a6b00]"}`}>
              {person.independent ? "Independent" : "Not independent"}
            </p>
          ) : null}
        </div>
      </div>
      <p className={`mt-3 leading-relaxed text-fg-soft ${compact ? "text-[12px]" : "text-[13px]"}`}>{person.background}</p>
      {shown.length ? (
        <dl className="mt-3 space-y-1.5 border-t border-rule pt-2.5 text-[12px]">
          {shown.map(([label, value]) => (
            <div key={label} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</dt>
              <dd className={label === "Watch" ? "text-fg" : "text-fg-soft"}>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </article>
  );
}

const SEVERITY: Record<FlagSeverity, { label: string; className: string }> = {
  severe: { label: "Severe", className: "border-[#b23a3a] text-[#b23a3a]" },
  moderate: { label: "Moderate", className: "border-[#c08a00] text-[#9a6b00]" },
  minor: { label: "Minor", className: "border-rule-strong text-fg-soft" },
};
const ORDER: FlagSeverity[] = ["severe", "moderate", "minor"];

function SourceLink({ source }: { source: Source | null | undefined }) {
  if (!source?.url) return null;
  return (
    <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-muted hover:text-fg-soft">
      {source.title}
      {source.date ? `, ${source.date}` : ""} ↗
    </a>
  );
}

function Flags({ flags }: { flags: GovernanceFlag[] }) {
  const sorted = [...flags].sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity));
  return (
    <div className="mt-4">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">Flags</h3>
      {sorted.length ? (
        <ul className="mt-2 space-y-2">
          {sorted.map((f) => (
            <li key={f.what} className="grid gap-x-3 gap-y-1 rounded-sm border border-rule bg-surface px-3 py-2.5 text-[12.5px] sm:grid-cols-[6rem_minmax(0,1fr)]">
              <div>
                <span className={`inline-block rounded-sm border px-1.5 py-px text-[10px] font-semibold uppercase tracking-wider ${SEVERITY[f.severity].className}`}>
                  {SEVERITY[f.severity].label}
                </span>
                <p className="mt-1 text-[11px] text-muted">
                  {f.kind}
                  {f.when ? ` · ${f.when}` : ""}
                </p>
              </div>
              <div className="leading-relaxed text-fg-soft">
                <p>{f.what}</p>
                {f.source?.url ? (
                  <p className="mt-0.5 text-[11px]">
                    <SourceLink source={f.source} />
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-[12.5px] text-fg-soft">None found: no regulator actions, related-party issues or other governance flags in what we read.</p>
      )}
    </div>
  );
}

function Governance({ company }: { company: MinerCompany }) {
  const m = company.management;
  const g = m.governance;
  const stats: { label: string; value: string; detail?: string }[] = [
    { label: "Directors and officers own", value: m.insiderOwnershipPct != null ? `${m.insiderOwnershipPct}%` : "Not found" },
    { label: "Largest holder", value: m.topHolder ?? "Not disclosed" },
  ];
  if (g) {
    stats.push(
      {
        label: "Board",
        value: g.boardSize != null ? `${g.boardSize} directors` : "—",
        detail: g.independentDirectors != null && g.boardSize ? `${g.independentDirectors} independent (${Math.round((g.independentDirectors / g.boardSize) * 100)}%)` : undefined,
      },
      { label: "Chair", value: g.chair ?? "—", detail: g.chairIndependent == null ? undefined : g.chairIndependent ? "Independent" : "Not independent" },
      {
        label: "Chief executive pay",
        value: g.ceoPayMusd != null ? `US$${g.ceoPayMusd.toFixed(g.ceoPayMusd < 10 ? 1 : 0)}M` : "Not found",
        detail: g.ceoPayYear ? `${g.ceoPayYear}, total` : undefined,
      },
      { label: "Say on pay", value: g.sayOnPayPct != null ? `${g.sayOnPayPct}%` : "—", detail: g.sayOnPayPct != null ? "Latest vote in favour" : "No vote found" },
    );
    if (g.controllingHolder) stats.push({ label: "Controlling holder", value: g.controllingHolder });
  }
  return (
    <section>
      <h2 className="font-display text-xl font-semibold tracking-tight">Ownership and governance</h2>
      <dl className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-rule bg-rule text-[12px] sm:grid-cols-3 lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="bg-surface px-3 py-2.5">
            <dt className="text-[10px] uppercase tracking-wider text-muted">{s.label}</dt>
            <dd
              className={`mt-0.5 text-fg ${
                s.value.length > 40 ? "text-[12.5px] leading-snug" : "text-[14px] font-semibold"
              }`}
            >
              {s.value}
            </dd>
            {s.detail ? <dd className="text-[11px] text-fg-soft">{s.detail}</dd> : null}
          </div>
        ))}
        {/* Fill the last row so the grid's rule colour does not show through. */}
        {Array.from({ length: (4 - (stats.length % 4)) % 4 }, (_, i) => (
          <div key={`pad${i}`} aria-hidden className="hidden bg-surface lg:block" />
        ))}
      </dl>
      {g?.note ? <p className="mt-3 max-w-3xl text-[13px] leading-relaxed text-fg-soft">{g.note}</p> : null}
      {m.note ? <p className="mt-2 max-w-3xl text-[13px] leading-relaxed text-fg-soft">{m.note}</p> : null}
      {m.flags ? <Flags flags={m.flags} /> : null}
    </section>
  );
}

export default async function MinerManagement({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const company = getMiner(slug);
  if (!company) notFound();
  const m = company.management;
  const executives = m.people.filter((p) => p.group === "Executive");
  const board = m.people.filter((p) => p.group === "Board");
  const sources = m.sources?.length ? m.sources : m.source ? [m.source] : [];

  return (
    <div className="space-y-8">
      <ManagementScoreCard company={company} />

      <TenureSection company={company} />

      <Governance company={company} />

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
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-xl font-semibold tracking-tight">Board</h2>
            <p className="text-[12px] text-muted">
              {board.length} non-executive director{board.length === 1 ? "" : "s"}
              {board.some((p) => p.independent != null) ? ` · ${board.filter((p) => p.independent).length} independent` : ""}
            </p>
          </div>
          <div className="mt-3 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {board.map((p) => (
              <PersonCard key={p.name + p.title} person={p} compact />
            ))}
          </div>
        </section>
      ) : null}

      {sources.length ? (
        <div className="text-[11px] leading-relaxed text-muted">
          <p className="font-semibold uppercase tracking-wider">Sources</p>
          <ul className="mt-1 space-y-0.5">
            {sources.map((s) => (
              <li key={s.url ?? s.title}>
                <SourceLink source={s} />
              </li>
            ))}
          </ul>
          <p className="mt-1">Backgrounds and judgments are summaries in our own words from company disclosures, filings and press coverage.</p>
        </div>
      ) : null}
    </div>
  );
}
