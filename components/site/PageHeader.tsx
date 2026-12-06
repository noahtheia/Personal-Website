export function PageHeader({
  eyebrow,
  title,
  lede,
}: {
  eyebrow: string;
  title: string;
  lede?: React.ReactNode;
}) {
  return (
    <header>
      <p className="eyebrow">{eyebrow}</p>
      <h1 className="mt-3 font-display text-4xl font-semibold tracking-tight sm:text-5xl">
        {title}
      </h1>
      {lede ? (
        <div className="mt-4 max-w-[36rem] font-sans text-base leading-relaxed text-fg-soft">
          {lede}
        </div>
      ) : null}
    </header>
  );
}
