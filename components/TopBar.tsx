"use client";

/**
 * Top bar: app name, floor-wide health numbers, live clock and the
 * pause/resume control for the simulation.
 *
 * "Open incidents" counts real incidents (open + acknowledged), not raw
 * anomaly events. The number pulses briefly when a new critical incident opens.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatDate, formatTime, timeZoneLabel } from "@/lib/format";
import { useIncidents, useTelemetry } from "@/lib/telemetry/TelemetryProvider";

export function TopBar() {
  const { store, running, togglePause } = useTelemetry();
  const summary = store.getSummary();
  const { incidentStore } = useIncidents();
  const openIncidents = incidentStore.getOpenCount();
  const pulsing = usePulse(incidentStore.getAlert()?.seq ?? 0);

  const uptimeClass =
    summary.uptimePct >= 99.5 ? "text-ok" : summary.uptimePct >= 98 ? "text-warn" : "text-crit";

  return (
    <header className="flex h-11 shrink-0 items-center border-b border-line bg-panel">
      {/* Brand: same width as the sidebar so the columns line up */}
      <div className="flex w-52 shrink-0 items-center gap-2 border-r border-line px-3 self-stretch">
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" className="text-accent">
          <polyline
            points="1,9 4,9 6,4 9,13 11,7 15,7"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </svg>
        <span className="text-[14px] font-semibold tracking-tight">PulseDesk</span>
      </div>

      {/* Headline metrics */}
      <div className="flex items-stretch self-stretch">
        <Metric label="Uptime 15m">
          <span className={uptimeClass}>{summary.uptimePct.toFixed(2)}%</span>
        </Metric>
        <Link href="/incidents" className="flex hover:bg-panel-2" aria-label={`${openIncidents} open incidents`}>
          <Metric label="Open incidents">
            <span className={`inline-block ${openIncidents > 0 ? "text-warn" : "text-text"} ${pulsing ? "counter-pulse text-crit" : ""}`}>
              {openIncidents}
            </span>
          </Metric>
        </Link>
        <Metric label="Tables down">
          <span className={summary.down > 0 ? "text-crit" : "text-text"}>{summary.down}</span>
        </Metric>
      </div>

      <div className="ml-auto flex items-center gap-4 px-4">
        <FeedState running={running} />
        <Clock />
        <button
          type="button"
          onClick={togglePause}
          className="flex h-7 items-center gap-1.5 rounded-sm border border-line-strong bg-panel-2 px-2.5 text-[12px] text-text hover:border-accent/60"
          aria-label={running ? "Pause simulation" : "Resume simulation"}
        >
          {running ? (
            <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
              <rect x="2" y="1.5" width="2.5" height="9" fill="currentColor" />
              <rect x="7.5" y="1.5" width="2.5" height="9" fill="currentColor" />
            </svg>
          ) : (
            <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
              <polygon points="2.5,1.5 10.5,6 2.5,10.5" fill="currentColor" />
            </svg>
          )}
          {running ? "Pause" : "Resume"}
        </button>
      </div>
    </header>
  );
}

/** True for a couple of seconds whenever `seq` increases (a new critical alert). */
function usePulse(seq: number): boolean {
  const [pulsing, setPulsing] = useState(false);
  useEffect(() => {
    if (seq === 0) return;
    setPulsing(true);
    const id = setTimeout(() => setPulsing(false), 2400);
    return () => clearTimeout(id);
  }, [seq]);
  return pulsing;
}

function Metric({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col justify-center border-r border-line px-4">
      <span className="text-[10px] uppercase tracking-wider text-faint">{label}</span>
      <span className="num text-[14px] leading-tight">{children}</span>
    </div>
  );
}

/** "LIVE" with a pulsing dot, or "PAUSED". */
function FeedState({ running }: { running: boolean }) {
  return (
    <span className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider">
      <span className="relative flex h-2 w-2">
        {running && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-ok opacity-60" />}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${running ? "bg-ok" : "bg-warn"}`} />
      </span>
      <span className={running ? "text-ok" : "text-warn"}>{running ? "Live" : "Paused"}</span>
    </span>
  );
}

/**
 * Wall clock in the viewer's local time with the time-zone name, plus UTC
 * as a secondary reference (the usual common clock for operations teams
 * spread across time zones). Updated every second.
 * It only renders after the page has loaded in the browser, because the
 * server-rendered HTML would otherwise show a different time.
 */
function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  if (!now) return <span className="num text-[13px] text-faint">--:--:--</span>;
  return (
    <span className="num flex items-baseline gap-2 text-[13px]">
      <span className="text-faint text-[11px]">{formatDate(now.getTime())}</span>
      {formatTime(now.getTime())}
      <span className="text-faint text-[10px]">{timeZoneLabel(now)}</span>
      <span className="text-faint text-[11px]">
        · {now.toISOString().slice(11, 19)} <span className="text-[10px]">UTC</span>
      </span>
    </span>
  );
}
