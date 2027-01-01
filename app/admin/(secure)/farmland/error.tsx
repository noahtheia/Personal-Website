"use client";

export default function FarmlandError({
  error,
}: {
  error: Error & { digest?: string };
}) {
  return (
    <div className="rounded-sm border border-[var(--negative)] bg-[#fdecea] px-3 py-3 font-sans text-sm">
      <p className="font-semibold text-[var(--negative)]">Farmland store error</p>
      <p className="mt-1">{error.message || "The farmland store failed."}</p>
      <p className="mt-2 text-xs text-muted">
        Open Health for env names, schema exposure, and table access. Secret values are never shown.
      </p>
    </div>
  );
}
