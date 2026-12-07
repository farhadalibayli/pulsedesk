/**
 * Detector settings. Everything that decides "how unusual is unusual" lives
 * here, so the detector logic itself has no magic numbers.
 *
 * zFlag, sustainWindow, sustainCount and alpha are the DEFAULTS for the
 * tunable settings (settings.ts). The Detector Tuning screen can override
 * them per game type and per metric; everything else here is fixed.
 */
import type { GameType } from "@/lib/sim/types";
import type { MetricKey } from "./types";

export const DETECT_CONFIG = {
  /** Samples a baseline needs before it may raise anomalies (1 minute). */
  warmupSamples: 60,

  /**
   * Sustain rule: a metric is anomalous only when at least `sustainCount`
   * of the last `sustainWindow` seconds score above `zFlag`. A single spike
   * therefore never alerts.
   */
  sustainWindow: 5,
  sustainCount: 3,

  /** Score (standard deviations from normal) at which a second counts as abnormal. */
  zFlag: 4,

  /**
   * Score for "down": the metric must be at least this far from normal for
   * 3 of 5 seconds AND also break its hard "degraded" limit. Requiring both
   * means "down" is both very unusual for this table and objectively bad.
   */
  zDown: 20,

  /** Width of the normal band drawn on charts, in standard deviations (mean +/- 2 sd). */
  bandZ: 2,

  /** While learning, values are clipped to mean +/- this many sd so one outlier cannot skew the baseline. */
  winsorZ: 3,

  /**
   * EWMA learning rate per metric: the share of each new second mixed into
   * the baseline. 0.01 means a memory of roughly 100 seconds, fast enough to
   * follow the (one-hour) daily cycle, slow enough to ignore short faults.
   * Round time and errors change slowly, so they learn slower.
   */
  alpha: {
    videoLatencyMs: 0.01,
    roundDurationSec: 0.002,
    betsPerMinute: 0.01,
    errorCount: 0.002,
  } satisfies Record<MetricKey, number>,

  /**
   * Minimum standard deviation, as a share of the mean. Stops the detector
   * from becoming hypersensitive when a metric is unusually steady.
   */
  relativeFloor: {
    videoLatencyMs: 0.05,
    roundDurationSec: 0,
    betsPerMinute: 0.03,
    errorCount: 0,
  } satisfies Record<MetricKey, number>,

  /**
   * Minimum standard deviation in absolute units, separate per game type.
   * Round times in particular vary much more in blackjack (player decisions)
   * than in baccarat (fixed dealing procedure). Bets are scored per player,
   * so their floor is relative only.
   */
  absoluteFloor: {
    roulette: { videoLatencyMs: 12, roundDurationSec: 5, betsPerMinute: 0, errorCount: 1 },
    blackjack: { videoLatencyMs: 15, roundDurationSec: 11, betsPerMinute: 0, errorCount: 1 },
    baccarat: { videoLatencyMs: 10, roundDurationSec: 3.5, betsPerMinute: 0, errorCount: 1 },
  } satisfies Record<GameType, Record<MetricKey, number>>,

  /** Bets per player are only scored when at least this many players are present. */
  minPlayersForBets: 5,

  /** Errors are scored as a sum over this many seconds. */
  errorWindowSec: 10,
};
