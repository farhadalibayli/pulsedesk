"use client";

/**
 * Table Detail screen.
 *
 * Layout:
 *   header       name, game, studio, live status, players, range switch
 *   left column  four live charts (latency, round time, bets, errors) with
 *                adaptive baseline, normal band and anomaly markers
 *   right column selected event details, peer comparison, event list
 */
import Link from "next/link";
import { useState } from "react";
import { METRICS } from "@/lib/detect/metrics";
import { METRIC_KEYS, type AnomalyEvent, type MetricKey } from "@/lib/detect/types";
import { formatDuration, formatTime } from "@/lib/format";
import { gameLabel, studioLabel, TABLES_BY_ID } from "@/lib/sim/roster";
import type { TelemetrySample } from "@/lib/sim/types";
import type { TableHistory } from "@/lib/telemetry/store";
import { useTelemetry } from "@/lib/telemetry/TelemetryProvider";
import { STATUS_COLOR, StatusBadge } from "./StatusBadge";
import { TimeSeriesChart, type ChartEvent } from "./TimeSeriesChart";

type RangeMinutes = 5 | 15;

export function TableDetail({ tableId }: { tableId: string }) {
  const { store } = useTelemetry();
  const [rangeMin, setRangeMin] = useState<RangeMinutes>(5);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const info = TABLES_BY_ID[tableId];
  const table = store.getTable(tableId);
  if (!info || !table) {
    return (
      <div className="p-4 text-muted">
        Unknown table &quot;{tableId}&quot;.{" "}
        <Link href="/tables" className="text-accent hover:underline">
          Choose a table
        </Link>
      </div>
    );
  }

  const status = table.current?.status ?? "healthy";
  const latestSample = table.samples[table.samples.length - 1];
  const events = store.getEvents(tableId);
  const selected = events.find((e) => e.id === selectedId) ?? null;
  const openCount = events.filter((e) => e.endTs === null).length;

  // ---- Visible time window ---------------------------------------------------------
  const latestTs = store.getLatestTs() || Date.now();
  const xMax = latestTs / 1000;
  const xMin = xMax - rangeMin * 60;
  let first = 0;
  while (first < table.samples.length && table.samples[first].ts / 1000 < xMin) first++;
  const frames = table.frames.slice(first);
  const x = frames.map((f) => f.ts / 1000);

  /** Select an event; widen the window if the event started before it. */
  const selectEvent = (id: string) => {
    setSelectedId(id);
    const ev = events.find((e) => e.id === id);
    if (ev && ev.startTs / 1000 < xMin) setRangeMin(15);
  };

  return (
    <div className="flex flex-col gap-4 p-4">
      {/* ---- Header ---- */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="mb-1 text-[11px] text-faint">
            <Link href="/" className="hover:text-muted">
              Live Floor
            </Link>{" "}
            / Table Detail
          </div>
          <div className="flex items-center gap-3">
            <h1 className="text-[18px] font-semibold tracking-tight">{info.name}</h1>
            <StatusBadge status={status} />
          </div>
          <p className="text-[12px] text-muted">
            {gameLabel(info.game)} · {studioLabel(info.studio)} · <span className="num">{info.id}</span>
          </p>
        </div>

        <div className="flex items-stretch gap-0 border border-line bg-panel">
          <HeaderStat label="Active players" value={latestSample ? latestSample.activePlayers.toLocaleString("en-US") : "–"} />
          <HeaderStat label="Open anomalies" value={String(openCount)} tone={openCount > 0 ? "text-warn" : undefined} />
          <HeaderStat label="Events 15m" value={String(events.length)} />
          <div className="flex items-center px-3">
            <RangeSwitch value={rangeMin} onChange={setRangeMin} />
          </div>
        </div>
      </div>

      {/* Why the table is not healthy right now */}
      {table.current && table.current.reasons.length > 0 && (
        <div
          className={`border px-3 py-2 text-[12px] ${
            status === "down" ? "border-crit/40 bg-crit/10 text-crit" : "border-warn/40 bg-warn/10 text-warn"
          }`}
        >
          {table.current.reasons.join(" · ")}
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        {/* ---- Charts ---- */}
        <div className="flex min-w-0 flex-col gap-2">
          {METRIC_KEYS.map((key) => (
            <TimeSeriesChart
              key={key}
              meta={METRICS[key]}
              x={x}
              value={frames.map((f) => f.metrics[key].value)}
              expected={frames.map((f) => f.metrics[key].expected)}
              low={frames.map((f) => f.metrics[key].low)}
              high={frames.map((f) => f.metrics[key].high)}
              xMin={xMin}
              xMax={xMax}
              events={toChartEvents(events, key, latestTs)}
              selectedEventId={selectedId}
              onSelectEvent={selectEvent}
              color={STATUS_COLOR[status]}
              syncKey={`table-${tableId}`}
            />
          ))}
          <Legend />
        </div>

        {/* ---- Side panel ---- */}
        <div className="flex min-w-0 flex-col gap-4">
          {selected && <EventDetail event={selected} latestTs={latestTs} onClose={() => setSelectedId(null)} />}
          <PeerComparison table={table} peers={peersOf(store.getTables(), table)} />
          <EventList events={events} selectedId={selectedId} onSelect={selectEvent} latestTs={latestTs} />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------

function HeaderStat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="border-r border-line px-4 py-2">
      <div className="text-[10px] uppercase tracking-wider text-faint">{label}</div>
      <div className={`num text-[16px] leading-tight ${tone ?? "text-text"}`}>{value}</div>
    </div>
  );
}

function RangeSwitch({ value, onChange }: { value: RangeMinutes; onChange: (v: RangeMinutes) => void }) {
  return (
    <div className="flex overflow-hidden rounded-sm border border-line" role="group" aria-label="Time range">
      {([5, 15] as const).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={value === m}
          onClick={() => onChange(m)}
          className={`h-7 border-r border-line px-3 text-[12px] last:border-r-0 ${
            value === m ? "bg-panel-2 text-text shadow-[inset_0_-2px_0_var(--color-accent)]" : "text-muted hover:text-text"
          }`}
        >
          {m} min
        </button>
      ))}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-4 px-1 text-[11px] text-faint">
      <span className="flex items-center gap-1.5">
        <span className="h-0.5 w-4 bg-ok" /> Value
      </span>
      <span className="flex items-center gap-1.5">
        <span className="w-4 border-t border-dashed border-[#7d8796]" /> Adaptive baseline
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2.5 w-4 bg-accent/20" /> Normal band (baseline ± 2 sd)
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2.5 w-4 border-t-2 border-warn bg-warn/15" /> Anomaly (click for details)
      </span>
    </div>
  );
}

function Panel({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border border-line bg-panel">
      <header className="flex items-center justify-between border-b border-line px-3 py-2">
        <h2 className="text-[10px] uppercase tracking-wider text-faint">{title}</h2>
        {right}
      </header>
      {children}
    </section>
  );
}

/** Details of the selected anomaly event. */
function EventDetail({ event, latestTs, onClose }: { event: AnomalyEvent; latestTs: number; onClose: () => void }) {
  const meta = METRICS[event.metric];
  const end = event.endTs ?? latestTs;
  const rows: [string, string][] = [
    ["Started", formatTime(event.startTs)],
    ["Ended", event.endTs === null ? "Ongoing" : formatTime(event.endTs)],
    ["Duration", formatDuration(end - event.startTs + 1000)],
    ["Peak score", `${event.peakScore.toFixed(1)} sd`],
    ["Peak value", meta.format(event.peakValue)],
    ["Normal range", meta.formatRange(event.normalLow, event.normalHigh)],
  ];
  return (
    <Panel
      title="Selected anomaly"
      right={
        <button type="button" onClick={onClose} className="text-[11px] text-muted hover:text-text">
          Close
        </button>
      }
    >
      <div className="flex items-center gap-2 px-3 pt-3">
        <StatusBadge status={event.severity} />
        <span className="text-[13px] font-medium">{meta.label}</span>
      </div>
      <p className="px-3 py-2 text-[13px] text-text">{event.reason}</p>
      <dl className="grid grid-cols-2 border-t border-line">
        {rows.map(([label, value]) => (
          <div key={label} className="border-b border-r border-line px-3 py-1.5 [&:nth-child(2n)]:border-r-0">
            <dt className="text-[10px] uppercase tracking-wider text-faint">{label}</dt>
            <dd className="num text-[12px]">{value}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

/** Same game type in the same studio, excluding the table itself. */
function peersOf(all: TableHistory[], table: TableHistory): TableHistory[] {
  return all.filter(
    (t) => t.info.game === table.info.game && t.info.studio === table.info.studio && t.info.id !== table.info.id,
  );
}

/** Rows of the peer comparison. `direction`: +1 higher is worse, -1 lower is worse, 0 neutral. */
const PEER_ROWS: {
  label: string;
  get: (t: TableHistory, i: number) => number;
  format: (v: number) => string;
  direction: 1 | -1 | 0;
  /** Below this, both values are "basically zero": percentage differences are noise. */
  minMeaningful?: number;
}[] = [
  { label: "Video latency", get: (t, i) => t.samples[i].videoLatencyMs, format: METRICS.videoLatencyMs.format, direction: 1 },
  { label: "Round time", get: (t, i) => t.samples[i].roundDurationSec, format: METRICS.roundDurationSec.format, direction: 1 },
  { label: "Bets / min", get: (t, i) => t.samples[i].betsPerMinute, format: (v) => Math.round(v).toLocaleString("en-US"), direction: -1 },
  { label: "Bets / player", get: (t, i) => perPlayer(t.samples[i]), format: (v) => v.toFixed(2), direction: -1 },
  { label: "Errors / 10 s", get: (t, i) => t.frames[i].metrics.errorCount.value, format: (v) => v.toFixed(1), direction: 1, minMeaningful: 3 },
  { label: "Players", get: (t, i) => t.samples[i].activePlayers, format: (v) => Math.round(v).toLocaleString("en-US"), direction: 0 },
];

function perPlayer(s: TelemetrySample): number {
  return s.activePlayers > 0 ? s.betsPerMinute / s.activePlayers : 0;
}

/** Average of a value over a table's last `seconds` samples. */
function recentAverage(t: TableHistory, get: (t: TableHistory, i: number) => number, seconds = 60): number | null {
  const n = Math.min(seconds, t.samples.length);
  if (n === 0) return null;
  let sum = 0;
  for (let i = t.samples.length - n; i < t.samples.length; i++) sum += get(t, i);
  return sum / n;
}

/** This table vs the average of its peers, over the last 60 seconds. */
function PeerComparison({ table, peers }: { table: TableHistory; peers: TableHistory[] }) {
  return (
    <Panel
      title="Peer comparison · last 60 s"
      right={<span className="text-[11px] text-faint">vs {peers.map((p) => p.info.name).join(", ") || "no peers"}</span>}
    >
      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-[10px] uppercase tracking-wider text-faint">
            <th className="px-3 py-1.5 text-left font-normal">Metric</th>
            <th className="px-3 py-1.5 text-right font-normal">This table</th>
            <th className="px-3 py-1.5 text-right font-normal">Peer avg</th>
            <th className="px-3 py-1.5 text-right font-normal">Diff</th>
          </tr>
        </thead>
        <tbody>
          {PEER_ROWS.map((row) => {
            const mine = recentAverage(table, row.get);
            const peerValues = peers.map((p) => recentAverage(p, row.get)).filter((v): v is number => v !== null);
            const peerAvg = peerValues.length ? peerValues.reduce((a, b) => a + b, 0) / peerValues.length : null;
            const diff = mine !== null && peerAvg !== null && Math.abs(peerAvg) > 0.05 ? (mine - peerAvg) / peerAvg : null;
            // Tiny values (e.g. 0.2 vs 0.1 errors) give huge but meaningless percentages.
            const meaningful = Math.max(mine ?? 0, peerAvg ?? 0) >= (row.minMeaningful ?? 0);
            // Colour only meaningful differences in the "bad" direction.
            const badness = diff === null || !meaningful ? 0 : row.direction * diff;
            const tone = badness > 1 ? "text-crit" : badness > 0.25 ? "text-warn" : "text-muted";
            return (
              <tr key={row.label} className="border-t border-line">
                <td className="px-3 py-1.5 text-muted">{row.label}</td>
                <td className="num px-3 py-1.5 text-right">{mine === null ? "–" : row.format(mine)}</td>
                <td className="num px-3 py-1.5 text-right text-muted">{peerAvg === null ? "–" : row.format(peerAvg)}</td>
                <td className={`num px-3 py-1.5 text-right ${tone}`}>
                  {/* Tiny values: show the plain difference ("+1.5") instead of a misleading percentage. */}
                  {mine === null || peerAvg === null
                    ? "–"
                    : !meaningful || diff === null
                      ? `${mine - peerAvg >= 0 ? "+" : ""}${row.format(mine - peerAvg)}`
                      : `${diff >= 0 ? "+" : ""}${Math.round(diff * 100)}%`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}

/** This table's anomaly events, newest first. */
function EventList({
  events,
  selectedId,
  onSelect,
  latestTs,
}: {
  events: AnomalyEvent[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  latestTs: number;
}) {
  return (
    <Panel title="Anomaly events · last 15 min" right={<span className="num text-[11px] text-faint">{events.length}</span>}>
      {events.length === 0 ? (
        <p className="px-3 py-6 text-center text-[12px] text-faint">No anomalies in the last 15 minutes.</p>
      ) : (
        <ul className="max-h-[420px] overflow-y-auto">
          {events.map((ev) => {
            const end = ev.endTs ?? latestTs;
            const isSelected = ev.id === selectedId;
            return (
              <li key={ev.id} className="border-b border-line last:border-b-0">
                <button
                  type="button"
                  onClick={() => onSelect(ev.id)}
                  aria-pressed={isSelected}
                  className={`flex w-full flex-col gap-0.5 px-3 py-2 text-left hover:bg-panel-2 ${
                    isSelected ? "bg-panel-2 shadow-[inset_2px_0_0_var(--color-accent)]" : ""
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-[12px]">
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: STATUS_COLOR[ev.severity] }} />
                      {METRICS[ev.metric].label}
                      {ev.endTs === null && (
                        <span className="text-[10px] uppercase tracking-wider text-warn">Ongoing</span>
                      )}
                    </span>
                    <span className="num text-[11px] text-faint">
                      {formatTime(ev.startTs)} · {formatDuration(end - ev.startTs + 1000)} · {ev.peakScore.toFixed(1)} sd
                    </span>
                  </span>
                  <span className="truncate text-[11px] text-muted">{ev.reason}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

/** Events of one metric, converted to chart coordinates (seconds). */
function toChartEvents(events: AnomalyEvent[], metric: MetricKey, latestTs: number): ChartEvent[] {
  return events
    .filter((e) => e.metric === metric)
    .map((e) => ({
      id: e.id,
      start: e.startTs / 1000,
      end: (e.endTs ?? latestTs) / 1000,
      severity: e.severity,
    }));
}
