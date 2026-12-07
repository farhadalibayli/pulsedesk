/**
 * Plain-language incident summaries and titles, built only from the numbers
 * (no AI). Example:
 *
 *   "Studio B: video latency rose to 1.4 s on 5 tables (normally ~230 ms)
 *    for 2 min 10 s. ~180 players affected."
 */
import { formatMs, METRICS } from "@/lib/detect/metrics";
import type { MetricKey } from "@/lib/detect/types";
import { studioLabel, TABLES_BY_ID } from "@/lib/sim/roster";
import { activityEnd } from "./severity";
import type { Incident, TrackedEvent } from "./types";

/** 130000 -> "2 min 10 s", 45000 -> "45 s", 120000 -> "2 min". */
export function formatSpan(ms: number): string {
  const total = Math.max(1, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m === 0) return `${s} s`;
  return s === 0 ? `${m} min` : `${m} min ${s} s`;
}

/** Middle of the normal band: "what this metric normally is". */
const normalMid = (e: TrackedEvent) => (e.normalLow + e.normalHigh) / 2;
const average = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const round = (v: number) => Math.round(v).toLocaleString("en-US");

/** One clause per metric, e.g. "video latency rose to 1.4 s on 5 tables (normally ~230 ms)". */
function metricClause(metric: MetricKey, events: TrackedEvent[], showTableCount: boolean): string {
  const tables = new Set(events.map((e) => e.tableId)).size;
  const on = showTableCount ? ` on ${tables} table${tables === 1 ? "" : "s"}` : "";
  const normal = average(events.map(normalMid));

  switch (metric) {
    case "videoLatencyMs": {
      const peak = Math.max(...events.map((e) => e.peakValue));
      return `video latency rose to ${formatMs(peak)}${on} (normally ~${formatMs(normal)})`;
    }
    case "roundDurationSec": {
      const peak = Math.max(...events.map((e) => e.peakValue));
      return `round time rose to ${round(peak)} s${on} (normally ~${round(normal)} s)`;
    }
    case "errorCount": {
      const peak = Math.max(...events.map((e) => e.peakValue));
      return `errors rose to ${round(peak)} per 10 s${on} (normally ~${round(normal)})`;
    }
    case "betsPerMinute": {
      // Tables differ a lot in size, so across several tables say how far bets fell in %.
      if (tables > 1) {
        const drop = Math.max(...events.map((e) => (normalMid(e) > 0 ? 1 - e.peakValue / normalMid(e) : 0)));
        return `bets fell by up to ${Math.round(drop * 100)}%${on}`;
      }
      const low = Math.min(...events.map((e) => e.peakValue));
      return `bets fell to ${round(low)}/min (normally ~${round(normal)}/min)`;
    }
  }
}

/** Metrics ordered by how many anomalies they had (most first). */
function metricsByCount(events: TrackedEvent[]): MetricKey[] {
  const counts = new Map<MetricKey, number>();
  for (const e of events) counts.set(e.metric, (counts.get(e.metric) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}

function placeName(inc: Pick<Incident, "scope" | "studio" | "tables">): string {
  return inc.scope === "studio"
    ? studioLabel(inc.studio)
    : (TABLES_BY_ID[inc.tables[0]?.tableId]?.name ?? inc.tables[0]?.tableId ?? "Unknown table");
}

export function buildSummary(inc: Incident, now: number): string {
  if (inc.events.length === 0) return "";
  const end = activityEnd(inc.events, now);
  const ongoing = inc.events.some((e) => e.endTs === null);
  const clauses = metricsByCount(inc.events).map((m) =>
    metricClause(
      m,
      inc.events.filter((e) => e.metric === m),
      inc.scope === "studio",
    ),
  );
  const span = formatSpan(end - inc.startedTs + 1000);
  const players = inc.playersAffected > 0 ? ` ~${round(inc.playersAffected)} players affected.` : "";
  return `${placeName(inc)}: ${clauses.join("; ")} for ${span}${ongoing ? " so far" : ""}.${players}`;
}

export function buildTitle(inc: Incident): string {
  const labels = metricsByCount(inc.events).map((m) => METRICS[m].label);
  const what = labels.length > 2 ? `${labels.slice(0, 2).join(", ")} +${labels.length - 2}` : labels.join(", ");
  return inc.scope === "studio"
    ? `${placeName(inc)} · ${what} on ${inc.tables.length} tables`
    : `${placeName(inc)} · ${what}`;
}
