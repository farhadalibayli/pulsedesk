/**
 * "Evaluate" for the Detector Tuning screen.
 *
 * One deterministic simulation (fixed seed) is fed to several detectors at
 * once, so the comparison is fair and the simulation runs only once:
 *   - the current (edited) settings
 *   - the defaults from config.ts (skipped if identical to current)
 *   - one detector per sweep point: the current settings with the
 *     sensitivity (sigma threshold) set to that value, either for the
 *     selected metric of the selected game type, or for all four metrics of
 *     that game type (scope "game")
 *
 * Results
 *   rows   floor-wide, as the app runs them (adaptive + hard limits), plus
 *          fixed thresholds alone
 *   sweep  for the trade-off chart: ADAPTIVE DETECTOR ALONE (the hard limits
 *          would hide the effect of sensitivity) and only the tables of the
 *          selected game type, since only those use the swept setting
 */
import { runEvaluation, scoreEpisodes, type ScoreResult } from "@/lib/detect/evaluate";
import { cloneSettings, defaultSettings, sameSettings, type DetectionSettings } from "@/lib/detect/settings";
import { METRIC_KEYS, type MetricKey } from "@/lib/detect/types";
import { TABLES_BY_ID } from "@/lib/sim/roster";
import type { GameType } from "@/lib/sim/types";
import type { EvaluateRequest } from "./protocol";

export interface SweepPoint {
  /** Sigma threshold. */
  z: number;
  missed: number;
  falseAlarms: number;
  avgDetectSec: number | null;
}

export interface EvaluateResult {
  seed: number;
  hours: number;
  /** Faults injected in the measured window (whole floor). */
  faults: number;
  /** Wall-clock time the evaluation took. */
  elapsedMs: number;
  rows: { name: string; note: string; score: ScoreResult }[];
  sweep: {
    game: GameType;
    metric: MetricKey;
    scope: "metric" | "game";
    /** Faults on that game type's tables. */
    faults: number;
    points: SweepPoint[];
    current: SweepPoint;
  };
}

export function runEvaluateJob(req: EvaluateRequest, onProgress: (f: number) => void): EvaluateResult {
  const started = Date.now();
  const defaults = defaultSettings();
  const { game, metric, scope } = req.sweep;
  // Where the current settings sit on the x axis. With scope "game" and
  // different values per metric, the average is used (marked as such in the UI).
  const swept = scope === "game" ? METRIC_KEYS : [metric];
  const currentZ = swept.reduce((sum, m) => sum + req.current[game][m].zFlag, 0) / swept.length;
  const uniform = swept.every((m) => req.current[game][m].zFlag === currentZ);

  // Detector list: current, defaults (if different), sweep points (the one equal to current reuses it).
  const settings: DetectionSettings[] = [req.current];
  const defaultsIndex = sameSettings(req.current, defaults) ? 0 : settings.push(defaults) - 1;
  const sweepValues = [...new Set(req.sweep.values)].sort((a, b) => a - b);
  const sweepIndex = sweepValues.map((z) => {
    if (uniform && z === currentZ) return 0;
    const s = cloneSettings(req.current);
    for (const m of swept) s[game][m].zFlag = z;
    return settings.push(s) - 1;
  });

  const run = runEvaluation({ seed: req.seed, hours: req.hours, settings, onProgress });

  const ofGame = (tableId: string) => TABLES_BY_ID[tableId]?.game === game;
  const point = (z: number, d: number): SweepPoint => {
    const r = scoreEpisodes(run, run.episodes[d].adaptive, ofGame);
    return { z, missed: r.missed, falseAlarms: r.falseAlarms, avgDetectSec: r.avgDetectSec };
  };

  return {
    seed: req.seed,
    hours: req.hours,
    faults: run.measuredFaults.length,
    elapsedMs: Date.now() - started,
    rows: [
      { name: "Current settings", note: "adaptive + hard limits", score: scoreEpisodes(run, run.episodes[0].final) },
      { name: "Defaults", note: "config.ts, adaptive + hard limits", score: scoreEpisodes(run, run.episodes[defaultsIndex].final) },
      { name: "Fixed thresholds", note: "hard limits only", score: scoreEpisodes(run, run.episodes[0].limits) },
    ],
    sweep: {
      game,
      metric,
      scope,
      faults: run.measuredFaults.filter((f) => ofGame(f.tableId)).length,
      points: sweepValues.map((z, i) => point(z, sweepIndex[i])),
      current: point(currentZ, 0),
    },
  };
}
