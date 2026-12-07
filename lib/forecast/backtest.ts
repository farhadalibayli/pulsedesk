/**
 * Outage Forecast backtest: does the forecast warn before real faults?
 *
 * How it works
 *   1. Seed the random numbers and run the simulator (random faults ON, as in
 *      the live app), the detector (default settings) and the incident engine,
 *      second by second, for N simulated hours.
 *   2. Keep the same 15 minutes of history the live app keeps.
 *   3. Every 30 s, run the forecast (model.ts, the same code as the screen)
 *      on that history and note each healthy table's risk level and risk %.
 *   4. Compare with the simulator's log of injected faults (the "real
 *      faults"; the forecast itself never sees this log).
 *
 * What is measured, per horizon H (5, 15, 30 min)
 *   Warning            a table's risk level turns "high" (2x the normal rate or
 *                      more) while it is healthy.
 *   Correct warning    a real fault starts on that table within H after it.
 *   False warning rate share of warnings NOT followed by a fault within H.
 *   Faults warned      share of real faults that had a high-risk level on
 *                      their table at some point in the H minutes before.
 *   Warning time       for warned faults: fault start minus the first high
 *                      reading in that window (average).
 *   Chance rate        how often ANY healthy moment is followed by a fault
 *                      within H. A warning that is right no more often than
 *                      this has no skill: it is no better than guessing.
 *   Lift               (share of high readings followed by a fault) / chance rate.
 *                      1.0 = no skill, 2.0 = twice as good as guessing.
 *   Calibration        average forecast % vs the chance rate actually seen.
 */
import { AnomalyDetector } from "@/lib/detect/detector";
import { defaultSettings } from "@/lib/detect/settings";
import type { AnomalyEvent, DetectionFrame } from "@/lib/detect/types";
import { IncidentEngine } from "@/lib/incidents/engine";
import { SimulationEngine } from "@/lib/sim/engine";
import { seedRandom } from "@/lib/sim/random";
import { TABLES } from "@/lib/sim/roster";
import type { TelemetrySample } from "@/lib/sim/types";
import { FORECAST_CONFIG, type Horizon } from "./config";
import { forecastFloor, type TableInput } from "./model";

export const BACKTEST_CONFIG = {
  seed: 42,
  hours: 6,
  /** Fault-free learning time for the detector before the clock starts. */
  warmupSec: 10 * 60,
  /** Forecast every this many seconds. */
  stepSec: 30,
  /** History the app keeps (the forecast sees no more than this). */
  historySec: 15 * 60,
  startTs: Date.UTC(2026, 0, 1, 0, 0, 0),
};

export interface HorizonScore {
  horizon: Horizon;
  /** Real faults scored. */
  faults: number;
  faultsWarned: number;
  /** Average warning time in seconds for warned faults (null if none). */
  avgWarningSec: number | null;
  warnings: number;
  warningsCorrect: number;
  /** 0..1 */
  falseWarningRate: number;
  /** 0..1: share of all healthy readings followed by a fault within H. */
  chanceRate: number;
  /** 0..1: share of high readings followed by a fault within H. */
  highHitRate: number;
  lift: number;
  /** Average forecast probability over all healthy readings (0..1). */
  meanForecast: number;
}

export interface BacktestResult {
  seed: number;
  hours: number;
  stepSec: number;
  /** Healthy table readings scored. */
  readings: number;
  /** Share of readings at "high". */
  highShare: number;
  /** Warnings per table per hour. */
  warningsPerTableHour: number;
  horizons: HorizonScore[];
  /** One plain sentence on how good the forecast is. */
  verdict: string;
  elapsedMs: number;
}

interface Reading {
  ts: number;
  high: boolean;
  /** True if the previous reading of this table was not high (or missing). */
  rising: boolean;
  p: Record<Horizon, number>;
}

export function runForecastBacktest(
  options: { seed?: number; hours?: number; onProgress?: (fraction: number) => void } = {},
): BacktestResult {
  const B = BACKTEST_CONFIG;
  const seed = options.seed ?? B.seed;
  const hours = options.hours ?? B.hours;
  const started = Date.now();

  seedRandom(seed);
  const engine = new SimulationEngine(TABLES, { recordFaults: true });
  const detector = new AnomalyDetector(TABLES, defaultSettings());
  const incidents = new IncidentEngine();

  // Rolling history per table, like the live TelemetryStore.
  const buf = TABLES.map((info) => ({
    info,
    samples: [] as TelemetrySample[],
    frames: [] as DetectionFrame[],
    events: new Map<string, AnomalyEvent>(),
  }));
  const index = new Map(TABLES.map((t, i) => [t.id, i]));

  // Detector warm-up (no recording).
  for (let i = B.warmupSec; i >= 1; i--) detector.process(engine.tick(B.startTs - i * 1000));
  engine.faultLog.length = 0; // faults during warm-up are not scored

  const totalSec = Math.round(hours * 3600);
  const longest = Math.max(...FORECAST_CONFIG.horizonsMin) * 60;
  // Readings: once a full history exists, until the longest horizon still fits.
  const readFrom = B.historySec;
  const readTo = totalSec - longest;
  const readings: Reading[][] = TABLES.map(() => []);
  const wasHigh = TABLES.map(() => false);

  for (let t = 0; t < totalSec; t++) {
    const now = B.startTs + t * 1000;
    const out = detector.process(engine.tick(now));
    incidents.ingest(out.frames, out.events);
    for (const f of out.frames) {
      const b = buf[index.get(f.sample.tableId)!];
      b.samples.push(f.sample);
      b.frames.push(f.detection);
    }
    for (const ev of out.events) buf[index.get(ev.tableId)!].events.set(ev.id, ev);

    // Trim to the kept history (in chunks, cheaper than every second).
    if (t % 60 === 0) {
      const cutoff = now - B.historySec * 1000;
      for (const b of buf) {
        let k = 0;
        while (k < b.samples.length && b.samples[k].ts <= cutoff) k++;
        if (k > 0) {
          b.samples.splice(0, k);
          b.frames.splice(0, k);
        }
        for (const [id, ev] of b.events) if (ev.endTs !== null && ev.endTs <= cutoff) b.events.delete(id);
      }
    }

    if (t >= readFrom && t <= readTo && t % B.stepSec === 0) {
      const tables: TableInput[] = buf.map((b) => ({
        info: b.info,
        samples: b.samples,
        frames: b.frames,
        events: [...b.events.values()],
      }));
      const since = now - FORECAST_CONFIG.windows.incidentsSec * 1000;
      const recentIncidents = incidents.incidents
        .filter((i) => i.startedTs >= since)
        .map((i) => ({
          id: i.id,
          scope: i.scope,
          studio: i.studio,
          tableIds: i.tables.map((x) => x.tableId),
          startedTs: i.startedTs,
        }));
      const fc = forecastFloor({ now, tables, incidents: recentIncidents });
      for (const tf of fc.tables) {
        const i = index.get(tf.info.id)!;
        if (tf.state !== "forecast" || !tf.risk) {
          wasHigh[i] = false;
          continue;
        }
        const high = tf.level === "high";
        readings[i].push({ ts: now, high, rising: high && !wasHigh[i], p: tf.risk });
        wasHigh[i] = high;
      }
    }

    if (options.onProgress && t % 600 === 0) options.onProgress(t / totalSec);
  }

  // ---- Scoring ------------------------------------------------------------------------
  const faultStarts: number[][] = TABLES.map(() => []);
  for (const f of engine.faultLog) faultStarts[index.get(f.tableId)!].push(f.startTs);
  // Faults scored: those whose whole look-back window lies inside the reading period.
  const scoredFrom = B.startTs + (readFrom + longest) * 1000;
  const scoredTo = B.startTs + readTo * 1000;

  const horizons: HorizonScore[] = FORECAST_CONFIG.horizonsMin.map((h) => {
    const hMs = h * 60 * 1000;
    let all = 0;
    let allHit = 0;
    let high = 0;
    let highHit = 0;
    let warnings = 0;
    let warningsCorrect = 0;
    let pSum = 0;
    let faults = 0;
    let warned = 0;
    let warnSum = 0;

    readings.forEach((list, i) => {
      const starts = faultStarts[i];
      const followed = (ts: number) => starts.some((s) => s > ts && s <= ts + hMs);
      for (const r of list) {
        const hit = followed(r.ts);
        all += 1;
        pSum += r.p[h];
        if (hit) allHit += 1;
        if (r.high) {
          high += 1;
          if (hit) highHit += 1;
        }
        if (r.rising) {
          warnings += 1;
          if (hit) warningsCorrect += 1;
        }
      }
      for (const s of starts) {
        if (s < scoredFrom || s > scoredTo) continue;
        faults += 1;
        const first = list.find((r) => r.high && r.ts >= s - hMs && r.ts < s);
        if (first) {
          warned += 1;
          warnSum += (s - first.ts) / 1000;
        }
      }
    });

    const chanceRate = all ? allHit / all : 0;
    const highHitRate = high ? highHit / high : 0;
    return {
      horizon: h,
      faults,
      faultsWarned: warned,
      avgWarningSec: warned ? warnSum / warned : null,
      warnings,
      warningsCorrect,
      falseWarningRate: warnings ? 1 - warningsCorrect / warnings : 0,
      chanceRate,
      highHitRate,
      lift: chanceRate > 0 ? highHitRate / chanceRate : 0,
      meanForecast: all ? pSum / all : 0,
    };
  });

  const readingsTotal = readings.reduce((n, l) => n + l.length, 0);
  const highTotal = readings.reduce((n, l) => n + l.filter((r) => r.high).length, 0);
  const tableHours = (readingsTotal * B.stepSec) / 3600;
  const warningsTotal = horizons[0].warnings;
  options.onProgress?.(1);

  return {
    seed,
    hours,
    stepSec: B.stepSec,
    readings: readingsTotal,
    highShare: readingsTotal ? highTotal / readingsTotal : 0,
    warningsPerTableHour: tableHours ? warningsTotal / tableHours : 0,
    horizons,
    verdict: verdictFor(horizons.find((x) => x.horizon === 15) ?? horizons[0]),
    elapsedMs: Date.now() - started,
  };
}

/** Honest one-line summary, from the 15-minute lift. */
function verdictFor(s: HorizonScore): string {
  if (s.warnings === 0) return "No high-risk warnings were raised, so the forecast cannot be judged on this run.";
  if (s.lift < 1.2) {
    const compare = s.lift < 0.95 ? "less often than" : "about as often as";
    return `Weak: high-risk warnings are followed by a fault ${pct(s.highHitRate)} of the time, ${compare} any random moment (${pct(s.chanceRate)}). The forecast has no real predictive skill on this data.`;
  }
  if (s.lift < 2) {
    return `Modest: high-risk warnings are followed by a fault ${pct(s.highHitRate)} of the time vs ${pct(s.chanceRate)} at random (${s.lift.toFixed(1)}x). Useful as a watch list, not as an alarm.`;
  }
  return `Useful: high-risk warnings are followed by a fault ${pct(s.highHitRate)} of the time vs ${pct(s.chanceRate)} at random (${s.lift.toFixed(1)}x).`;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
