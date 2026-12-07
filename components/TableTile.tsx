"use client";

/**
 * One table on the Live Floor grid: name, game, studio, status, a latency
 * sparkline for the last 5 minutes and the key numbers. Clicking it opens
 * that table's detail page.
 */
import Link from "next/link";
import { gameLabel, studioLabel } from "@/lib/sim/roster";
import { formatMs, THRESHOLDS } from "@/lib/telemetry/status";
import type { TableHistory } from "@/lib/telemetry/store";
import { Sparkline } from "./Sparkline";
import { STATUS_COLOR, StatusBadge } from "./StatusBadge";

/** How many seconds of latency the sparkline shows. */
const SPARKLINE_SECONDS = 5 * 60;

/** Colour class for a value against a {degraded, down} limit pair. */
function levelClass(value: number, limits: { degraded: number; down: number }): string {
  if (value >= limits.down) return "text-crit";
  if (value >= limits.degraded) return "text-warn";
  return "text-text";
}

export function TableTile({ table }: { table: TableHistory }) {
  const { info, current, latency5s, errors30s } = table;
  const latest = table.samples[table.samples.length - 1];

  // Last 5 minutes of latency for the sparkline (x in seconds for uPlot).
  const recent = table.samples.slice(-SPARKLINE_SECONDS);
  const xs = recent.map((s) => s.ts / 1000);
  const ys = recent.map((s) => s.videoLatencyMs);

  const roundLimits = THRESHOLDS.roundSec[info.game];

  return (
    <Link
      href={`/tables/${info.id}`}
      className="group flex flex-col border border-line bg-panel transition-colors hover:border-line-strong hover:bg-panel-2"
      style={{ boxShadow: `inset 2px 0 0 ${STATUS_COLOR[current.status]}` }}
    >
      {/* Header: name + status */}
      <div className="flex items-start justify-between gap-2 px-3 pt-2.5">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-text">{info.name}</div>
          <div className="text-[11px] text-faint">
            {gameLabel(info.game)} · {studioLabel(info.studio)}
          </div>
        </div>
        <StatusBadge status={current.status} />
      </div>

      {/* Latency sparkline with current value */}
      <div className="px-3 pt-2">
        <div className="mb-0.5 flex items-baseline justify-between text-[10px] uppercase tracking-wider text-faint">
          <span>Video latency · 5m</span>
          <span className={`num text-[13px] normal-case tracking-normal ${levelClass(latency5s, THRESHOLDS.latencyMs)}`}>
            {latest ? formatMs(latency5s) : "–"}
          </span>
        </div>
        <Sparkline x={xs} y={ys} color={STATUS_COLOR[current.status]} height={38} minMax={800} />
      </div>

      {/* Key numbers */}
      <dl className="grid grid-cols-4 border-t border-line mt-2">
        <Stat label="Round" value={latest ? `${latest.roundDurationSec}s` : "–"} className={latest ? levelClass(latest.roundDurationSec, roundLimits) : ""} />
        <Stat label="Bets/min" value={latest ? latest.betsPerMinute.toLocaleString("en-US") : "–"} />
        <Stat label="Err 30s" value={latest ? String(errors30s) : "–"} className={levelClass(errors30s, THRESHOLDS.errors30s)} />
        <Stat label="Players" value={latest ? latest.activePlayers.toLocaleString("en-US") : "–"} />
      </dl>

      {/* Why it is not healthy (only shown when there is a reason) */}
      <div className="h-6 truncate border-t border-line px-3 text-[11px] leading-6">
        {current.reasons.length > 0 ? (
          <span className={current.status === "down" ? "text-crit" : "text-warn"}>{current.reasons.join(" · ")}</span>
        ) : (
          <span className="text-faint">All metrics within limits</span>
        )}
      </div>
    </Link>
  );
}

function Stat({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <div className="border-r border-line px-3 py-1.5 last:border-r-0">
      <dt className="text-[10px] uppercase tracking-wider text-faint">{label}</dt>
      <dd className={`num text-[12px] ${className || "text-text"}`}>{value}</dd>
    </div>
  );
}
