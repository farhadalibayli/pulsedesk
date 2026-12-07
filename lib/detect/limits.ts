/**
 * Hard limits: fixed thresholds that apply to every table regardless of
 * what is "normal" for it.
 *
 * In version 1 these were the only rule. Now they are the SAFETY NET behind
 * adaptive detection: if a baseline ever drifts into accepting something
 * that is objectively bad, these still catch it. The self-test also uses
 * them on their own as the "fixed thresholds" method for comparison.
 */
import type { GameType, TelemetrySample } from "@/lib/sim/types";
import { formatMs } from "./metrics";
import type { Level, MetricKey } from "./types";

type Limit = { degraded: number; down: number };

export const HARD_LIMITS = {
  /** Average video latency over the last 5 seconds. */
  latencyMs: { degraded: 600, down: 2000 } as Limit,
  /** Total errors over the last 30 seconds. */
  errors30s: { degraded: 5, down: 25 } as Limit,
  /** Round duration, per game type (rounds have very different normal lengths). */
  roundSec: {
    roulette: { degraded: 90, down: 180 },
    blackjack: { degraded: 110, down: 220 },
    baccarat: { degraded: 60, down: 120 },
  } satisfies Record<GameType, Limit>,
};

export interface LimitResult {
  /** Worst level across all limits. */
  level: Level;
  /** Human-readable breaches, e.g. "Latency 2.4 s (limit 2.0 s)". */
  reasons: string[];
  /** Level per metric (missing = within limits). */
  metricLevels: Partial<Record<MetricKey, Level>>;
}

/**
 * Check the hard limits.
 * @param recent  the most recent samples of one table, oldest first (up to 30)
 */
export function evaluateLimits(game: GameType, recent: TelemetrySample[]): LimitResult {
  const result: LimitResult = { level: 0, reasons: [], metricLevels: {} };
  const latest = recent[recent.length - 1];
  if (!latest) return result;

  const check = (metric: MetricKey, value: number, limit: Limit, describe: (limit: number) => string) => {
    const level: Level = value >= limit.down ? 2 : value >= limit.degraded ? 1 : 0;
    if (level === 0) return;
    result.metricLevels[metric] = level;
    result.level = Math.max(result.level, level) as Level;
    result.reasons.push(describe(level === 2 ? limit.down : limit.degraded));
  };

  const last5 = recent.slice(-5);
  const latency = last5.reduce((sum, s) => sum + s.videoLatencyMs, 0) / last5.length;
  check("videoLatencyMs", latency, HARD_LIMITS.latencyMs, (l) => `Latency ${formatMs(latency)} (limit ${formatMs(l)})`);

  const errors = recent.slice(-30).reduce((sum, s) => sum + s.errorCount, 0);
  check("errorCount", errors, HARD_LIMITS.errors30s, (l) => `${errors} errors in 30 s (limit ${l})`);

  const round = latest.roundDurationSec;
  check("roundDurationSec", round, HARD_LIMITS.roundSec[game], (l) => `Round ${round} s (limit ${l} s)`);

  return result;
}
