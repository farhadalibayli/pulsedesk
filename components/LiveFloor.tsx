"use client";

/**
 * The Live Floor screen: summary strip, filters and the grid of table tiles.
 * Re-renders once per second as new telemetry arrives.
 */
import { useState } from "react";
import { useTelemetry } from "@/lib/telemetry/TelemetryProvider";
import { formatMs } from "@/lib/detect/metrics";
import { formatTime, timeZoneLabel } from "@/lib/format";
import { FilterBar, NO_FILTERS, type FloorFilters } from "./FilterBar";
import { TableTile } from "./TableTile";

export function LiveFloor() {
  const { store } = useTelemetry();
  const [filters, setFilters] = useState<FloorFilters>(NO_FILTERS);

  const tables = store.getTables();
  const summary = store.getSummary();
  const hasData = store.getLatestTs() > 0;

  const visible = tables.filter(
    (t) =>
      (filters.game === null || t.info.game === filters.game) &&
      (filters.studio === null || t.info.studio === filters.studio) &&
      (filters.status === null || (t.current?.status ?? "healthy") === filters.status),
  );

  return (
    <div className="flex flex-col gap-4 p-4">
      {/* Page header */}
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-[16px] font-semibold tracking-tight">Live Floor</h1>
          <p className="text-[12px] text-muted">
            Status from adaptive baselines per table (sustained 3 of 5 s), with fixed hard limits as a safety net.
          </p>
        </div>
        <LastUpdate ts={store.getLatestTs()} />
      </div>

      {/* Summary strip */}
      <div className="grid grid-cols-3 border border-line bg-panel md:grid-cols-6">
        <Kpi label="Healthy" value={summary.healthy} className="text-ok" />
        <Kpi label="Degraded" value={summary.degraded} className={summary.degraded ? "text-warn" : ""} />
        <Kpi label="Down" value={summary.down} className={summary.down ? "text-crit" : ""} />
        <Kpi label="Active players" value={summary.totalPlayers.toLocaleString("en-US")} />
        <Kpi label="Bets / min" value={summary.totalBetsPerMinute.toLocaleString("en-US")} />
        <Kpi label="Avg latency" value={hasData ? formatMs(summary.avgLatencyMs) : "–"} />
      </div>

      <FilterBar
        filters={filters}
        onChange={setFilters}
        statusCounts={{ healthy: summary.healthy, degraded: summary.degraded, down: summary.down }}
        shown={visible.length}
        total={tables.length}
      />

      {/* Tile grid: as many 280px+ columns as fit the screen width */}
      {visible.length > 0 ? (
        <div className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(280px,1fr))]">
          {visible.map((t) => (
            <TableTile key={t.info.id} table={t} />
          ))}
        </div>
      ) : (
        <div className="border border-dashed border-line py-16 text-center text-muted">
          No tables match these filters.
        </div>
      )}
    </div>
  );
}

function Kpi({ label, value, className = "" }: { label: string; value: React.ReactNode; className?: string }) {
  return (
    <div className="border-r border-b border-line px-4 py-2.5 md:border-b-0 [&:nth-child(3n)]:border-r-0 md:[&:nth-child(3n)]:border-r md:last:border-r-0">
      <div className="text-[10px] uppercase tracking-wider text-faint">{label}</div>
      <div className={`num text-[18px] leading-tight ${className || "text-text"}`}>{value}</div>
    </div>
  );
}

function LastUpdate({ ts }: { ts: number }) {
  if (!ts) return <span className="text-[12px] text-faint">Waiting for telemetry…</span>;
  return (
    <span className="text-[12px] text-faint">
      Last sample{" "}
      <span className="num text-muted">
        {formatTime(ts)} {timeZoneLabel(new Date(ts))}
      </span>
    </span>
  );
}
