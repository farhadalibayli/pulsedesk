/**
 * Per-metric labels, formatting and plain-language descriptions.
 * Reasons are built only from numbers, e.g. "Round time 41 s, normally 25-30 s".
 */
import type { MetricKey } from "./types";

export interface MetricMeta {
  key: MetricKey;
  /** Full label, e.g. "Video latency". */
  label: string;
  /** Unit shown next to chart titles. */
  unit: string;
  /**
   * Which direction is bad: +1 = higher is worse (latency, round time,
   * errors), -1 = lower is worse (bets dropping).
   */
  direction: 1 | -1;
  /** Format one value for display. */
  format: (v: number) => string;
  /** Format a normal range for display. */
  formatRange: (low: number, high: number) => string;
  /** Short axis tick label. */
  axis: (v: number) => string;
  /** Sentence describing a value against its normal range. */
  describe: (value: number, low: number, high: number) => string;
}

/** 640 -> "640 ms", 2400 -> "2.4 s". */
export function formatMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

const int = (v: number) => Math.round(v).toLocaleString("en-US");

export const METRICS: Record<MetricKey, MetricMeta> = {
  videoLatencyMs: {
    key: "videoLatencyMs",
    label: "Video latency",
    unit: "ms",
    direction: 1,
    format: formatMs,
    formatRange: (lo, hi) =>
      hi < 1000 ? `${Math.round(lo)}-${Math.round(hi)} ms` : `${formatMs(lo)}-${formatMs(hi)}`,
    axis: (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}s` : `${Math.round(v)}`),
    describe(value, lo, hi) {
      return `Video latency ${formatMs(value)}, normally ${this.formatRange(lo, hi)}`;
    },
  },
  roundDurationSec: {
    key: "roundDurationSec",
    label: "Round time",
    unit: "s",
    direction: 1,
    format: (v) => `${Math.round(v)} s`,
    formatRange: (lo, hi) => `${Math.round(lo)}-${Math.round(hi)} s`,
    axis: (v) => `${Math.round(v)}`,
    describe(value, lo, hi) {
      return `Round time ${Math.round(value)} s, normally ${this.formatRange(lo, hi)}`;
    },
  },
  betsPerMinute: {
    key: "betsPerMinute",
    label: "Bets per minute",
    unit: "/min",
    direction: -1,
    format: (v) => `${int(v)}/min`,
    formatRange: (lo, hi) => `${int(lo)}-${int(hi)}/min`,
    axis: (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`),
    describe(value, lo, hi) {
      return `Bets ${int(value)}/min, normally ${this.formatRange(lo, hi)}`;
    },
  },
  errorCount: {
    key: "errorCount",
    label: "Errors",
    unit: "per 10 s",
    direction: 1,
    format: (v) => `${Math.round(v)} / 10 s`,
    formatRange: (lo, hi) => `${Math.round(lo)}-${Math.round(hi)}`,
    axis: (v) => `${Math.round(v)}`,
    describe(value, lo, hi) {
      return `${Math.round(value)} errors in 10 s, normally ${this.formatRange(lo, hi)}`;
    },
  },
};
