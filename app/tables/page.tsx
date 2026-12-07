/**
 * Table Detail index: reached from the sidebar without a table selected.
 * Lists every table so one can be picked.
 */
import Link from "next/link";
import { PlaceholderPage } from "@/components/PlaceholderPage";
import { gameLabel, studioLabel, TABLES } from "@/lib/sim/roster";

export default function TablesIndexPage() {
  return (
    <PlaceholderPage
      title="Table Detail"
      description="Select a table below or click a tile on the Live Floor."
      planned={[
        "Full 15-minute charts for every metric of one table",
        "Threshold and adaptive-baseline bands drawn on each chart",
        "Status-change timeline and incident history for the table",
      ]}
    >
      <section className="max-w-2xl border border-line bg-panel">
        <h2 className="border-b border-line px-4 py-2 text-[10px] uppercase tracking-wider text-faint">Tables</h2>
        <ul className="grid grid-cols-2 sm:grid-cols-3">
          {TABLES.map((t) => (
            <li key={t.id} className="border-b border-r border-line">
              <Link href={`/tables/${t.id}`} className="block px-4 py-2 hover:bg-panel-2">
                <div className="text-[13px] text-text">{t.name}</div>
                <div className="text-[11px] text-faint">
                  {gameLabel(t.game)} · {studioLabel(t.studio)}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </PlaceholderPage>
  );
}
