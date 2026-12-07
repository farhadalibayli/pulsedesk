"use client";

/**
 * Table Detail (placeholder): shows which table was opened plus its live
 * status and current numbers, so the click-through from the Live Floor is
 * already useful. The full charts arrive in a later step.
 */
import { gameLabel, studioLabel, TABLES_BY_ID } from "@/lib/sim/roster";
import { useTelemetry } from "@/lib/telemetry/TelemetryProvider";
import { formatMs } from "@/lib/telemetry/status";
import { PlaceholderPage } from "./PlaceholderPage";
import { StatusBadge } from "./StatusBadge";

const PLANNED = [
  "Full 15-minute charts for latency, round duration, bets per minute, errors and players",
  "Threshold and adaptive-baseline bands drawn on each chart",
  "Timeline of status changes and the incidents raised for this table",
  "Side-by-side comparison with other tables of the same game type",
];

export function TableDetailPlaceholder({ tableId }: { tableId: string }) {
  const { store } = useTelemetry();
  const info = TABLES_BY_ID[tableId];
  const table = store.getTable(tableId);
  const latest = table?.samples[table.samples.length - 1];

  if (!info || !table) {
    return <PlaceholderPage title="Table Detail" description={`Unknown table "${tableId}".`} planned={PLANNED} />;
  }

  return (
    <PlaceholderPage
      title={`Table Detail · ${info.name}`}
      description={`${gameLabel(info.game)} · ${studioLabel(info.studio)} · id ${info.id}`}
      planned={PLANNED}
    >
      <section className="max-w-2xl border border-line bg-panel">
        <div className="flex items-center justify-between border-b border-line px-4 py-2">
          <span className="text-[10px] uppercase tracking-wider text-faint">Current reading</span>
          <StatusBadge status={table.current.status} />
        </div>
        <dl className="grid grid-cols-5">
          <Reading label="Latency 5s" value={latest ? formatMs(table.latency5s) : "–"} />
          <Reading label="Round" value={latest ? `${latest.roundDurationSec} s` : "–"} />
          <Reading label="Bets/min" value={latest ? latest.betsPerMinute.toLocaleString("en-US") : "–"} />
          <Reading label="Errors 30s" value={latest ? String(table.errors30s) : "–"} />
          <Reading label="Players" value={latest ? latest.activePlayers.toLocaleString("en-US") : "–"} />
        </dl>
        {table.current.reasons.length > 0 && (
          <div className="border-t border-line px-4 py-2 text-[12px] text-warn">{table.current.reasons.join(" · ")}</div>
        )}
      </section>
    </PlaceholderPage>
  );
}

function Reading({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-r border-line px-4 py-2.5 last:border-r-0">
      <dt className="text-[10px] uppercase tracking-wider text-faint">{label}</dt>
      <dd className="num text-[15px]">{value}</dd>
    </div>
  );
}
