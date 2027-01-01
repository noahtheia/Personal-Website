export function ErrorBanner({ error }: { error?: string }) {
  if (!error) return null;
  return (
    <p className="mb-4 rounded-sm border border-[var(--negative)] bg-[#fdecea] px-3 py-2 font-sans text-xs text-[var(--negative)]">
      {error}
    </p>
  );
}
