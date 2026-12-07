/**
 * Types produced by the anomaly detector.
 *
 * For every telemetry sample the detector produces a `DetectionFrame`
 * (scores, adaptive baseline and status for that second), and it opens,
 * updates and closes `AnomalyEvent`s as problems start and end.
 */
import type { TelemetrySample } from "@/lib/sim/types";

export type TableStatus = "healthy" | "degraded" | "down";

/** The four metrics the detector scores. (Active players is context, not scored.) */
export type MetricKey = "videoLatencyMs" | "roundDurationSec" | "betsPerMinute" | "errorCount";

export const METRIC_KEYS: MetricKey[] = ["videoLatencyMs", "roundDurationSec", "betsPerMinute", "errorCount"];

/** 0 = normal, 1 = degraded, 2 = down. */
export type Level = 0 | 1 | 2;

/** One metric at one second, with its adaptive baseline. */
export interface MetricReading {
  /**
   * The value in display units. For errors this is "errors in the last 10 s"
   * (single seconds are almost always 0, so a short window is more useful).
   */
  value: number;
  /** What the baseline expected (null while the baseline is still learning). */
  expected: number | null;
  /** Lower edge of the normal band (expected - 2 standard deviations). */
  low: number | null;
  /** Upper edge of the normal band (expected + 2 standard deviations). */
  high: number | null;
  /** How unusual the value is, in standard deviations, in the "bad" direction only. */
  score: number;
  /** Level this metric contributes to the table status. */
  level: Level;
}

/** Detector output for one table at one second. */
export interface DetectionFrame {
  tableId: string;
  ts: number;
  /** Final status shown in the app: worst of adaptive and hard limits. */
  status: TableStatus;
  /** What adaptive detection alone would say. */
  adaptiveStatus: TableStatus;
  /** What the fixed hard limits alone would say. */
  limitStatus: TableStatus;
  metrics: Record<MetricKey, MetricReading>;
  /** Plain-language reasons for a non-healthy status, worst first. */
  reasons: string[];
}

/** A sustained anomaly on one metric of one table. */
export interface AnomalyEvent {
  /** Unique id: "<tableId>:<metric>:<startTs>". */
  id: string;
  tableId: string;
  metric: MetricKey;
  /** First second of the anomaly (ms). */
  startTs: number;
  /** Last anomalous second (ms), or null while it is still going on. */
  endTs: number | null;
  /** Highest score reached (standard deviations from normal). */
  peakScore: number;
  /** The metric's value at the peak (display units). */
  peakValue: number;
  /** Normal band at the time of the peak (display units). */
  normalLow: number;
  normalHigh: number;
  /** Worst level reached while the event was open. */
  severity: "degraded" | "down";
  /** Built only from numbers, e.g. "Round time 41 s, normally 25-30 s". */
  reason: string;
}

/** A sample together with its detection result: what the worker sends per table per second. */
export interface TableFrame {
  sample: TelemetrySample;
  detection: DetectionFrame;
}

export function levelToStatus(level: Level): TableStatus {
  return level === 2 ? "down" : level === 1 ? "degraded" : "healthy";
}

export function statusToLevel(status: TableStatus): Level {
  return status === "down" ? 2 : status === "degraded" ? 1 : 0;
}
