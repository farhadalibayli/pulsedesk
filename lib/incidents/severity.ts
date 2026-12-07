/**
 * Severity and estimated player impact of an incident.
 *
 * The formula (numbers are in config.ts):
 *
 *   severityScore = statusPoints[worst status]          down 30, degraded 10
 *                 + perExtraTable x (tables - 1)        8 per extra table
 *                 + per100Players x (players / 100)     3 per 100 players
 *                 + perMinute x min(minutes, 10)        2 per minute, capped
 *
 *   critical >= 50,  major >= 25,  otherwise minor
 *
 *   playersAffected = sum of each affected table's peak player count
 *   impact (player-minutes) = sum over tables of
 *                             peak players x minutes affected x statusShare
 *                             (statusShare: down 1.0, degraded 0.5)
 *
 * Every input only grows while an incident runs (worst status, tables,
 * peak players, duration), so severity never goes down by itself.
 */
import { INCIDENT_CONFIG as CFG } from "./config";
import type { Incident, IncidentSeverity, TrackedEvent } from "./types";

export interface IncidentScore {
  severity: IncidentSeverity;
  severityScore: number;
  playersAffected: number;
  impact: number;
  /** Minutes from the first anomaly start to the last anomaly end (or now). */
  durationMin: number;
}

/** When the last anomaly ended, or `now` if any is still going on. */
export function activityEnd(events: TrackedEvent[], now: number): number {
  let end = 0;
  for (const e of events) {
    if (e.endTs === null) return now;
    end = Math.max(end, e.endTs);
  }
  return end;
}

export function scoreIncident(inc: Pick<Incident, "events" | "tables" | "startedTs">, now: number): IncidentScore {
  const sev = CFG.severity;
  const worstDown = inc.events.some((e) => e.severity === "down");
  const durationMin = Math.max(0, activityEnd(inc.events, now) - inc.startedTs) / 60_000;
  const playersAffected = inc.tables.reduce((sum, t) => sum + t.peakPlayers, 0);

  const severityScore =
    sev.statusPoints[worstDown ? "down" : "degraded"] +
    sev.perExtraTable * Math.max(0, inc.tables.length - 1) +
    sev.per100Players * (playersAffected / 100) +
    sev.perMinute * Math.min(durationMin, sev.maxMinutes);

  const severity: IncidentSeverity =
    severityScore >= sev.thresholds.critical ? "critical" : severityScore >= sev.thresholds.major ? "major" : "minor";

  // Impact: each table's players x how long that table was affected x how badly.
  let impact = 0;
  for (const t of inc.tables) {
    const own = inc.events.filter((e) => e.tableId === t.tableId);
    if (own.length === 0) continue;
    const start = Math.min(...own.map((e) => e.startTs));
    const minutes = Math.max(0, activityEnd(own, now) - start) / 60_000;
    impact += t.peakPlayers * minutes * CFG.impact.statusShare[t.worst];
  }

  return { severity, severityScore, playersAffected, impact, durationMin };
}

/** For sorting: critical first. */
export const SEVERITY_RANK: Record<IncidentSeverity, number> = { critical: 0, major: 1, minor: 2 };
