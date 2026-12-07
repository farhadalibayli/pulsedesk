"use client";

/**
 * Table Detail index: reached from the sidebar without a table selected.
 * Lists every table, grouped by studio, with its live status, so one can be
 * picked.
 */
import Link from "next/link";
import { StatusBadge } from "@/components/StatusBadge";
import { gameLabel, STUDIOS, studioLabel, TABLES } from "@/lib/sim/roster";
import { useTelemetry } from "@/lib/telemetry/TelemetryProvider";

export default function TablesIndexPage() {
  // Re-renders every second with the store, so statuses stay live.
  const { store } = useTelemetry();
  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <h1 className="text-[16px] font-semibold tracking-tight">Table Detail</h1>
        <p className="text-[12px] text-muted">Select a table, or click a tile on the Live Floor.</p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {STUDIOS.map((studio) => (
          <section key={studio} className="border border-line bg-panel">
            <h2 className="border-b border-line px-3 py-2 text-[10px] uppercase tracking-wider text-faint">
              {studioLabel(studio)}
            </h2>
            <ul>
              {TABLES.filter((t) => t.studio === studio).map((t) => (
                <li key={t.id} className="border-b border-line last:border-b-0">
                  <Link href={`/tables/${t.id}`} className="flex items-center justify-between px-3 py-2 hover:bg-panel-2">
                    <span className="text-[13px] text-text">{t.name}</span>
                    <span className="flex items-center gap-3">
                      <span className="text-[11px] text-faint">{gameLabel(t.game)}</span>
                      {/* No badge until the first data arrives (also keeps the pre-rendered HTML stable). */}
                      {store.getTable(t.id)?.current && <StatusBadge status={store.getTable(t.id)!.current!.status} />}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
