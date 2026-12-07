/**
 * Types for incidents: groups of related anomaly events that an operator
 * handles as one problem (acknowledge, assign, add notes, resolve).
 */
import type { AnomalyEvent, MetricKey } from "@/lib/detect/types";
import type { StudioId } from "@/lib/sim/types";

export type IncidentSeverity = "critical" | "major" | "minor";
export type IncidentStatus = "open" | "acknowledged" | "resolved";
/** "table" = one table; "studio" = several tables in one studio with a likely shared cause. */
export type IncidentScope = "table" | "studio";

export const SEVERITIES: IncidentSeverity[] = ["critical", "major", "minor"];
export const INCIDENT_STATUSES: IncidentStatus[] = ["open", "acknowledged", "resolved"];

/** An anomaly event as tracked inside an incident. */
export interface TrackedEvent extends AnomalyEvent {
  /** Last time the detector sent this event (data time, ms). Used to spot events that stopped arriving. */
  lastSeenTs: number;
}

/** One line in an incident's timeline. */
export interface TimelineEntry {
  ts: number;
  /** anomaly = detector event, system = automatic change, action = operator action, note = operator note. */
  kind: "anomaly" | "system" | "action" | "note";
  text: string;
  /** Who did it (operator actions only). */
  actor?: string;
}

/** Per-table numbers inside an incident. */
export interface AffectedTable {
  tableId: string;
  /** Highest active player count seen while the table was affected. */
  peakPlayers: number;
  /** Worst status reached by this table's anomalies. */
  worst: "degraded" | "down";
}

export interface Incident {
  /** "INC-0042". */
  id: string;
  title: string;
  scope: IncidentScope;
  studio: StudioId;
  /** Affected tables, in the order they joined. */
  tables: AffectedTable[];
  /** Metrics with at least one anomaly, in the order they appeared. */
  metrics: MetricKey[];
  severity: IncidentSeverity;
  /** The number behind `severity` (see config.ts for the formula). */
  severityScore: number;
  /** Sum of peak players on the affected tables. */
  playersAffected: number;
  /** Estimated player-minutes of impact (see config.ts). */
  impact: number;
  status: IncidentStatus;
  /** "auto" = all anomalies ended 60 s ago; "manual" = an operator resolved it. */
  resolvedBy: "auto" | "manual" | null;
  assignee: string | null;
  startedTs: number;
  /** Last time something meaningful changed (new anomaly, anomaly ended, action). */
  updatedTs: number;
  resolvedTs: number | null;
  /** Plain-language description built from the numbers. */
  summary: string;
  events: TrackedEvent[];
  timeline: TimelineEntry[];
  /** Ids of table incidents that were folded into this studio incident. */
  mergedFrom: string[];
}

/** Everything the engine needs to continue where it left off (saved to localStorage). */
export interface IncidentEngineState {
  /** Next incident number (INC-0001, INC-0002, ...). */
  nextNumber: number;
  incidents: Incident[];
  /** Newest data timestamp processed. */
  lastTs: number;
}

/** Operator actions. */
export type IncidentAction =
  | { type: "acknowledge" }
  | { type: "assign"; assignee: string }
  | { type: "note"; text: string }
  | { type: "resolve" };
