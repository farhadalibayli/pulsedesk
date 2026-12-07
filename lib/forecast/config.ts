/**
 * Outage Forecast: every number the forecast uses, in one file.
 *
 * THE FORMULA (a simple "hazard" model, no AI, no black box)
 * ----------------------------------------------------------
 *
 *   normalRate   = how many degradations an average table has per minute,
 *                  learned from the floor (see `baseRate` below)
 *
 *   multiplier   = exp( w1*x1 + w2*x2 + ... + w8*x8 )      capped at maxMultiplier
 *
 *                  each x is one warning sign (0 when the sign is absent),
 *                  each w is its weight from `weights` below; a sign that is
 *                  absent leaves the risk unchanged (exp(0) = 1)
 *
 *   tableRate    = normalRate * multiplier                  (degradations per minute)
 *
 *   P(table degrades within H minutes) = 1 - exp( -tableRate * H )
 *
 *   P(studio degrades within H)        = 1 - product over its tables of (1 - P(table))
 *
 * Why this shape: if problems arrive at random at a steady rate, the chance
 * of at least one in H minutes is 1 - exp(-rate * H). Warning signs make the
 * rate higher. Each sign's effect is a plain multiplier ("x1.6"), which is
 * what the explanation on screen shows.
 *
 * The weights were set by hand (operational intuition), NOT fitted to data.
 * The backtest (lib/forecast/backtest.ts) checks whether they help.
 */

export const FORECAST_CONFIG = {
  /** Forecast horizons in minutes. */
  horizonsMin: [5, 15, 30] as const,

  /** How often the screen recomputes the forecast (ms). */
  refreshMs: 5000,

  /** A table needs this much history before its own signs are used (seconds). */
  minHistorySec: 120,

  /**
   * Normal rate of degradations per table, learned from the floor.
   *
   *   normalRate = (prior * priorHours + onsetsSeen) / (priorHours + tableHoursSeen)
   *
   * "onsetsSeen" = times any table went from healthy to degraded/down in the
   * history the app keeps (15 min x 24 tables = 6 table-hours). The prior
   * keeps the rate steady while little has been seen; with a 6 h prior and
   * 6 h of data, both count equally.
   */
  baseRate: {
    priorPerTableHour: 1.5,
    priorHours: 6,
    /** A new onset only counts after this many healthy seconds (ignores flapping). */
    minHealthyGapSec: 30,
  },

  /** Weights (w) per warning sign. The x of each sign is described next to it. */
  weights: {
    /** x1 = anomalies on this table that started in the last 15 min (max 4). */
    recentAnomalies: 0.25,
    /**
     * x2 = rise of median latency, last 2 min vs 10-12 min ago, above a 10%
     * dead band (normal traffic changes move latency a few %), max 1.0.
     * Example: +40% -> x2 = 0.30.
     */
    latencyRise: 1.5,
    /**
     * x3 = errors in the last 5 min above what the baseline expects, beyond a
     * 2-sigma noise band (max 10). Example: expected 3, seen 9 -> x3 = 2.5.
     */
    errorExcess: 0.08,
    /** x4 = drop in bets per player, last 2 min vs 10-12 min ago, above a 10% dead band (max 1.0). */
    betsPerPlayerDrop: 1.5,
    /**
     * x5 = highest anomaly score held for 3 s in the last 60 s, minus 2 sd, max 2.
     * A metric that was unusual very recently on a table that is healthy now.
     */
    elevatedScore: 0.4,
    /** x6 = 1 if an incident involved this table in the last 30 min. */
    recentIncident: 0.3,
    /** x7 = 1 if a studio-wide incident hit this table's studio in the last 30 min. */
    studioIncident: 0.4,
    /**
     * x8 = time of day as traffic: players as a share of table capacity above
     * 60% (max 0.4). Busy periods are when real streams struggle most.
     */
    peakTraffic: 1.0,
  },

  /** Windows used by the signs (seconds). */
  windows: {
    anomaliesSec: 15 * 60,
    trendRecentSec: 120,
    /** The "before" window for trends ends this long ago... */
    trendPastEndSec: 10 * 60,
    /** ...and is this long. */
    trendPastLenSec: 120,
    errorsSec: 5 * 60,
    elevatedSec: 60,
    incidentsSec: 30 * 60,
  },

  /** Upper limit of the combined multiplier, so one table cannot read 100%. */
  maxMultiplier: 8,

  /**
   * Risk levels by multiplier (how many times the normal rate).
   * "high" is what the backtest counts as a warning.
   */
  levels: { high: 2.0, elevated: 1.4 },
} as const;

export type Horizon = (typeof FORECAST_CONFIG.horizonsMin)[number];
