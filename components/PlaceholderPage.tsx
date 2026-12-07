/**
 * Shared layout for screens that are not built yet. Shows the screen's name,
 * what it will do, and a short list of planned capabilities.
 */
import Link from "next/link";
import type { ReactNode } from "react";

interface PlaceholderPageProps {
  title: string;
  description: string;
  planned: string[];
  /** Optional extra content (e.g. live readout on Table Detail). */
  children?: ReactNode;
}

export function PlaceholderPage({ title, description, planned, children }: PlaceholderPageProps) {
  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-[16px] font-semibold tracking-tight">{title}</h1>
          <span className="rounded-sm border border-line-strong px-1.5 py-px text-[10px] uppercase tracking-wider text-faint">
            Planned
          </span>
        </div>
        <p className="text-[12px] text-muted">{description}</p>
      </div>

      {children}

      <section className="max-w-2xl border border-line bg-panel">
        <h2 className="border-b border-line px-4 py-2 text-[10px] uppercase tracking-wider text-faint">
          Scope for this screen
        </h2>
        <ul className="flex flex-col gap-1.5 px-4 py-3 text-[13px] text-muted">
          {planned.map((item) => (
            <li key={item} className="flex gap-2">
              <span className="text-faint">—</span>
              {item}
            </li>
          ))}
        </ul>
        <div className="border-t border-line px-4 py-2 text-[12px]">
          <Link href="/" className="text-accent hover:underline">
            Back to Live Floor
          </Link>
        </div>
      </section>
    </div>
  );
}
