"use client";

/**
 * Left navigation. Highlights the screen you are on.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ABOUT_ITEM, NAV_ITEMS } from "./nav";

export function Sidebar() {
  const pathname = usePathname();

  // "/" must match exactly; other items also match their sub-pages
  // (e.g. "/tables/roulette-03" highlights "Table Detail").
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

  return (
    <nav className="flex w-52 shrink-0 flex-col border-r border-line bg-panel" aria-label="Main">
      <div className="px-3 pb-1 pt-3 text-[10px] font-medium uppercase tracking-wider text-faint">Monitor</div>
      <ul className="flex flex-col gap-px px-2">
        {NAV_ITEMS.map((item) => {
          const active = isActive(item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-2.5 rounded-sm px-2 py-1.5 transition-colors ${
                  active
                    ? "bg-panel-2 text-text shadow-[inset_2px_0_0_var(--color-accent)]"
                    : "text-muted hover:bg-panel-2/60 hover:text-text"
                }`}
              >
                <span className={active ? "text-accent" : "text-faint"}>{item.icon}</span>
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>

      <ul className="mt-3 flex flex-col gap-px border-t border-line px-2 pt-3">
        <li>
          <Link
            href={ABOUT_ITEM.href}
            aria-current={isActive(ABOUT_ITEM.href) ? "page" : undefined}
            className={`flex items-center gap-2.5 rounded-sm px-2 py-1.5 transition-colors ${
              isActive(ABOUT_ITEM.href)
                ? "bg-panel-2 text-text shadow-[inset_2px_0_0_var(--color-accent)]"
                : "text-muted hover:bg-panel-2/60 hover:text-text"
            }`}
          >
            <span className={isActive(ABOUT_ITEM.href) ? "text-accent" : "text-faint"}>{ABOUT_ITEM.icon}</span>
            {ABOUT_ITEM.label}
          </Link>
        </li>
      </ul>

      <div className="mt-auto border-t border-line px-3 py-3 text-[11px] leading-relaxed text-faint">
        Data source: <span className="text-muted">simulator</span>
        <br />
        24 tables · 3 studios · 1 s resolution
      </div>
    </nav>
  );
}
