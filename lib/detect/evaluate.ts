/**
 * The evaluation engine behind `npm run selftest` and the Detector Tuning
 * screen's "Evaluate" button.
 *
 * It runs the simulator with a fixed seed (so every run sees exactly the same
 * faults), feeds the same samples to one or more detectors with different
 * settings, and scores each against the simulator's log of injected faults.
 *
 * Timeline of a run:
 *   10 min warm-up (baselines learn, nothing is scored)
 *   N hours measured
 *   3 min tail (so faults that start near the end can still be detected)
 *
 * Definitions
 * -----------
 * Episode         a continuous run of seconds where a table is not healthy.
 * Caught          an episode on the fault's table overlaps the fault (from its
 *                 start to 30 s after its end).
 * Time to detect  first overlapping episode start minus fault start (0 if
 *                 the table was already flagged).
 * False alarm     an episode that overlaps no fault on that table (a fault's
 *                 window here extends 90 s past its end, because e.g. a round
 *                 that was stalled still reports its long duration until the
 *                 next round finishes). For a gradual fault the window also
 *                 starts earlier, at its build-up: flagging the build-up is
 *                 an early catch, not a false alarm.
 *
 * Pure logic: runs in Node (self-test) and in a Web Worker (Detector Tuning).
 */
import { SimulationEngine, type InjectedFault } from "@/lib/sim/engine";
import { seedRandom } from "@/lib/sim/random";
import { TABLES } from "@/lib/sim/roster";
import { AnomalyDetector, type DetectorOutput } from "./detector";
import type { DetectionSettings } from "./settings";
import type { DetectionFrame, TableStatus } from "./types";

export const EVAL_CONFIG = {
  warmupSec: 10 * 60,
  tailSec: 3 * 60,
  catchGraceMs: 30_000,
  falseAlarmGraceMs: 90_000,
  /** Fixed start time, so runs are identical (the daily cycle depends on the clock). */
  startTs: Date.UTC(2026, 0, 1, 0, 0, 0),
};

/** Which status a method looks at. */
export type StatusView = "final" | "adaptive" | "limits";
export const STATUS_VIEWS: StatusView[] = ["final", "adaptive", "limits"];

const viewStatus: Record<StatusView, (f: DetectionFrame) => TableStatus> = {
  final: (f) => f.status, // adaptive + hard limits: what the app shows
  adaptive: (f) => f.adaptiveStatus, // adaptive baselines only
  limits: (f) => f.limitStatus, // fixed thresholds only
};

export interface Episode {
  tableId: string;
  start: number;
  end: number;
}

export interface EvalRun {
  seed: number;
  hours: number;
  measureStart: number;
  measureEnd: number;
  /** Every fault the simulator injected (also during warm-up and tail). */
  allFaults: InjectedFault[];
  /** Faults that started inside the measured window: these are scored. */
  measuredFaults: InjectedFault[];
  /** episodes[detector][view] */
  episodes: Record<StatusView, Episode[]>[];
}

export interface EvalOptions {
  seed: number;
  hours: number;
  /** One detector per entry, all fed the same samples. */
  settings: DetectionSettings[];
  /** Called after every simulated second with each detector's output (self-test uses it for incidents). */
  onSecond?: (outputs: DetectorOutput[], ts: number) => void;
  /** Called now and then with progress 0..1. */
  onProgress?: (fraction: number) => void;
}

export function runEvaluation(opts: EvalOptions): EvalRun {
  const { seed, hours } = opts;
  seedRandom(seed);
  const engine = new SimulationEngine(TABLES, { recordFaults: true });
  const detectors = opts.settings.map((s) => new AnomalyDetector(TABLES, s));

  const t0 = EVAL_CONFIG.startTs;
  const measureStart = t0 + EVAL_CONFIG.warmupSec * 1000;
  const measureEnd = measureStart + Math.round(hours * 3600) * 1000;
  const totalSec = EVAL_CONFIG.warmupSec + Math.round(hours * 3600) + EVAL_CONFIG.tailSec;

  // Per detector, per view, per table: the open episode, and the finished ones.
  const open = detectors.map(() => ({ final: new Map(), adaptive: new Map(), limits: new Map() }) as Record<StatusView, Map<string, Episode>>);
  const episodes = detectors.map(() => ({ final: [], adaptive: [], limits: [] }) as Record<StatusView, Episode[]>);

  for (let i = 0; i < totalSec; i++) {
    const ts = t0 + i * 1000;
    const samples = engine.tick(ts);
    const outputs = detectors.map((d) => d.process(samples));
    opts.onSecond?.(outputs, ts);

    outputs.forEach((out, d) => {
      for (const { detection } of out.frames) {
        for (const view of STATUS_VIEWS) {
          const bad = viewStatus[view](detection) !== "healthy";
          const current = open[d][view].get(detection.tableId);
          if (bad && !current) open[d][view].set(detection.tableId, { tableId: detection.tableId, start: ts, end: ts });
          else if (bad && current) current.end = ts;
          else if (!bad && current) {
            episodes[d][view].push(current);
            open[d][view].delete(detection.tableId);
          }
        }
      }
    });
    if (opts.onProgress && i % 300 === 0) opts.onProgress(i / totalSec);
  }
  open.forEach((byView, d) => {
    for (const view of STATUS_VIEWS) episodes[d][view].push(...byView[view].values());
  });

  const allFaults = engine.faultLog;
  return {
    seed,
    hours,
    measureStart,
    measureEnd,
    allFaults,
    measuredFaults: allFaults.filter((f) => f.startTs >= measureStart && f.startTs < measureEnd),
    episodes,
  };
}

export interface ScoreResult {
  /** Faults scored (after the table filter). */
  faults: number;
  caught: number;
  missed: number;
  falseAlarms: number;
  avgDetectSec: number | null;
  caughtByKind: Record<string, number>;
}

const overlaps = (e: Episode, from: number, to: number) => e.start <= to && e.end >= from;

/**
 * Score one method's episodes against the injected faults.
 * @param includeTable  optional filter, e.g. only tables of one game type
 */
export function scoreEpisodes(run: EvalRun, eps: Episode[], includeTable: (tableId: string) => boolean = () => true): ScoreResult {
  const faults = run.measuredFaults.filter((f) => includeTable(f.tableId));
  const detectTimes: number[] = [];
  const caughtByKind: Record<string, number> = {};
  let caught = 0;

  for (const fault of faults) {
    let hit: Episode | undefined;
    for (const e of eps) {
      if (e.tableId === fault.tableId && overlaps(e, fault.startTs, fault.endTs + EVAL_CONFIG.catchGraceMs)) {
        if (!hit || e.start < hit.start) hit = e;
      }
    }
    if (hit) {
      caught += 1;
      caughtByKind[fault.kind] = (caughtByKind[fault.kind] ?? 0) + 1;
      detectTimes.push(Math.max(0, hit.start - fault.startTs) / 1000);
    }
  }

  const isExplained = (e: Episode) =>
    run.allFaults.some(
      (f) => f.tableId === e.tableId && overlaps(e, f.buildUpStartTs ?? f.startTs, f.endTs + EVAL_CONFIG.falseAlarmGraceMs),
    );
  const falseAlarms = eps.filter(
    (e) => includeTable(e.tableId) && e.start >= run.measureStart && e.start < run.measureEnd && !isExplained(e),
  ).length;

  return {
    faults: faults.length,
    caught,
    missed: faults.length - caught,
    falseAlarms,
    avgDetectSec: detectTimes.length ? detectTimes.reduce((a, b) => a + b, 0) / detectTimes.length : null,
    caughtByKind,
  };
}
