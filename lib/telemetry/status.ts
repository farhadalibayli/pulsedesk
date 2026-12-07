/**
 * Table health status from simple FIXED thresholds.
 *
 * This is deliberately basic: one set of limits per metric. The next step of
 * the project replaces it with adaptive detection (learning each table's own
 * normal behaviour), which is why the logic lives in its own small file.
 */
import type { GameType, TelemetrySample } from "@/lib/sim/types";

export type TableStatus = "healthy" | "degraded" | "down";

/** Result of evaluating one table: the status plus human-readable reasons. */
export interface StatusResult {
  status: TableStatus;
  /** Why the table is not healthy, e.g. "Latency 2.4 s (limit 2.0 s)". Empty when healthy. */
  reasons: string[];
}

/** The fixed limits. "degraded" = warning, "down" = critical. */
export const THRESHOLDS = {
  /** Average video latency over the last 5 seconds. */
  latencyMs: { degraded: 600, down: 2000 },
  /** Total errors over the last 30 seconds. */
  errors30s: { degraded: 5, down: 25 },
  /** Round duration, per game type (rounds have very different normal lengths). */
  roundSec: {
    roulette: { degraded: 90, down: 180 },
    blackjack: { degraded: 110, down: 220 },
    baccarat: { degraded: 60, down: 120 },
  } satisfies Record<GameType, { degraded: number; down: number }>,
};

/** Number of recent samples the evaluation looks at (30 seconds). */
export const STATUS_WINDOW = 30;

/** Average latency of the last 5 samples. */
export function recentLatency(recent: TelemetrySample[]): number {
  const last = recent.slice(-5);
  if (last.length === 0) return 0;
  return last.reduce((sum, s) => sum + s.videoLatencyMs, 0) / last.length;
}

/** Sum of errors in the given samples (normally the last 30 seconds). */
export function recentErrors(recent: TelemetrySample[]): number {
  return recent.reduce((sum, s) => sum + s.errorCount, 0);
}

/**
 * Decide a table's status.
 * @param game    the table's game type (round limits differ per game)
 * @param recent  the most recent samples, oldest first (up to STATUS_WINDOW)
 */
export function evaluateStatus(game: GameType, recent: TelemetrySample[]): StatusResult {
  const latest = recent[recent.length - 1];
  if (!latest) return { status: "healthy", reasons: [] };

  // `level` is 0 (ok), 1 (degraded) or 2 (down): the worst check wins.
  const reasons: string[] = [];
  let level = 0;

  const check = (
    value: number,
    limits: { degraded: number; down: number },
    describe: (limit: number) => string,
  ) => {
    if (value >= limits.down) {
      level = Math.max(level, 2);
      reasons.push(describe(limits.down));
    } else if (value >= limits.degraded) {
      level = Math.max(level, 1);
      reasons.push(describe(limits.degraded));
    }
  };

  const latency = recentLatency(recent);
  check(latency, THRESHOLDS.latencyMs, (limit) => `Latency ${formatMs(latency)} (limit ${formatMs(limit)})`);

  const errors = recentErrors(recent);
  check(errors, THRESHOLDS.errors30s, (limit) => `${errors} errors in 30 s (limit ${limit})`);

  const round = latest.roundDurationSec;
  check(round, THRESHOLDS.roundSec[game], (limit) => `Round ${round} s (limit ${limit} s)`);

  const status: TableStatus = level === 2 ? "down" : level === 1 ? "degraded" : "healthy";
  return { status, reasons };
}

/** 640 -> "640 ms", 2400 -> "2.4 s". */
export function formatMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}
