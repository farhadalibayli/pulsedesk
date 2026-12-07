/**
 * Bordered panel with a small uppercase title bar (used across screens).
 */
export function Panel({
  title,
  right,
  children,
  className = "",
}: {
  title: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`border border-line bg-panel ${className}`}>
      <header className="flex min-h-[33px] items-center justify-between gap-3 border-b border-line px-3 py-1.5">
        <h2 className="text-[10px] uppercase tracking-wider text-faint">{title}</h2>
        {right}
      </header>
      {children}
    </section>
  );
}
