/**
 * Learn the forecast weights from data, with one simple published rule.
 *
 * Why: weights picked by hand gave the wrong signs too much say (see the
 * README). Picking new numbers after looking at the backtest would just be
 * tuning until the numbers look good. Instead, every weight comes from the
 * rule below, measured on a TRAINING run (seed 1) that the backtest never
 * uses. The backtest (seeds 42 and 7) is therefore a fair test on data the
 * weights have not seen.
 *
 * THE RULE, for each warning sign separately
 * ------------------------------------------
 *   Over all healthy-table readings of the training run (one per table every
 *   30 s), look at whether a new fault started on that table within 15 min.
 *
 *     hit rate with the sign     = share of readings WITH the sign that were followed by a fault
 *     hit rate without the sign  = same, for readings WITHOUT it
 *     ratio                      = hit rate with / hit rate without
 *
 *   If ratio < minRatio (1.1), or the sign was seen too rarely, the sign does
 *   not help: weight = 0 (switched off).
 *   Otherwise:  weight = ln(ratio) / (average x when the sign is present)
 *
 *   so that a typical occurrence of the sign multiplies the risk by about
 *   `ratio`, which is exactly how much more often a fault followed it.
 *
 * Limits (said plainly): each sign is judged on its own, so two signs that
 * usually appear together (e.g. latency rising and a latency score) are both
 * counted, which overstates the combined risk a little. The multiplier cap in
 * config.ts limits this.
 *
 *   npm run fit-weights      prints the weights to paste into config.ts
 */
import { FORECAST_CONFIG } from "./config";
import { simulateForecasts } from "./backtest";
import type { SignKey } from "./model";
import { TABLES } from "@/lib/sim/roster";

export const FIT_CONFIG = {
  /** Training seed. Must differ from the backtest seeds (42, 7). */
  seed: 1,
  hours: 6,
  /** Horizon (minutes) whose hits are counted. */
  horizonMin: 15,
  /** A sign must make a fault at least this many times as likely to be kept. */
  minRatio: 1.1,
  /** ...and be present on at least this share of readings (too rare = too noisy to trust). */
  minPresentShare: 0.005,
};

export interface FittedSign {
  key: SignKey;
  /** Share of readings with the sign present. */
  presentShare: number;
  hitWith: number;
  hitWithout: number;
  ratio: number;
  meanX: number;
  weight: number;
}

export function fitWeights(onProgress?: (fraction: number) => void): FittedSign[] {
  const keys = Object.keys(FORECAST_CONFIG.weights) as SignKey[];
  const rows: { i: number; ts: number; x: Partial<Record<SignKey, number>> }[] = [];

  const run = simulateForecasts({
    seed: FIT_CONFIG.seed,
    hours: FIT_CONFIG.hours,
    onProgress,
    onReading: (i, now, tf) => {
      // The signs are measured whatever their weight, so the current weights do not affect the fit.
      if (tf.state === "forecast") rows.push({ i, ts: now, x: Object.fromEntries(tf.signs.map((s) => [s.key, s.x])) });
    },
  });

  const starts = TABLES.map(() => [] as number[]);
  const index = new Map(TABLES.map((t, i) => [t.id, i]));
  for (const f of run.faults) starts[index.get(f.tableId)!].push(f.startTs);
  const hMs = FIT_CONFIG.horizonMin * 60_000;
  const hit = rows.map((r) => starts[r.i].some((s) => s > r.ts && s <= r.ts + hMs));

  return keys.map((key) => {
    let nWith = 0;
    let hitsWith = 0;
    let hitsWithout = 0;
    let xSum = 0;
    rows.forEach((r, k) => {
      const x = r.x[key] ?? 0;
      if (x > 0) {
        nWith += 1;
        xSum += x;
        if (hit[k]) hitsWith += 1;
      } else if (hit[k]) {
        hitsWithout += 1;
      }
    });
    const nWithout = rows.length - nWith;
    const hitWith = nWith ? hitsWith / nWith : 0;
    const hitWithout = nWithout ? hitsWithout / nWithout : 0;
    const ratio = hitWithout > 0 ? hitWith / hitWithout : 0;
    const meanX = nWith ? xSum / nWith : 0;
    const presentShare = rows.length ? nWith / rows.length : 0;
    const keep = ratio >= FIT_CONFIG.minRatio && presentShare >= FIT_CONFIG.minPresentShare && meanX > 0;
    return {
      key,
      presentShare,
      hitWith,
      hitWithout,
      ratio,
      meanX,
      // Two decimals is plenty for a weight a person reads.
      weight: keep ? Math.round((Math.log(ratio) / meanX) * 100) / 100 : 0,
    };
  });
}
