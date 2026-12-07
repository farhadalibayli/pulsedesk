/**
 * AnomalyDetector: turns raw telemetry into scores, statuses and anomaly events.
 *
 * For every table and every scored metric it keeps an adaptive baseline
 * (EWMA mean and variance, see baseline.ts). Each new value is scored as a
 * z-score: "how many standard deviations away from this table's normal is it,
 * in the bad direction?".
 *
 * Step by step, for each new sample:
 *   1. Score each metric against its baseline.
 *   2. Sustain rule: the metric is anomalous only if 3 of the last 5 seconds
 *      scored 4 or more. A single spike never alerts.
 *   3. Open an AnomalyEvent when that happens; track its peak; close it once
 *      5 clean seconds in a row have passed.
 *   4. Table status = the strongest metric anomaly, combined with the fixed
 *      hard limits as a safety net (the worse of the two wins).
 *   5. Learn: only clean values update the baseline, so faults are not
 *      "learned" as the new normal.
 *
 * How the daily traffic cycle is handled
 * --------------------------------------
 * - Bets are scored as bets PER ACTIVE PLAYER. Total bets rise and fall with
 *   the daily player curve, but bets per player stay steady, so the busy
 *   evening is not mistaken for an anomaly and a stalled round (players
 *   present, nobody can bet) stands out sharply.
 * - Latency rises slightly with load. The EWMA has a memory of about 100 s,
 *   so it follows that slow daily drift while ignoring faults lasting seconds.
 *
 * Separate per game type: every table has its own baselines, and the
 * minimum allowed variation (the "floors" in config.ts) is set per game type.
 *
 * Tunable settings: sensitivity (zFlag), the sustain rule and the baseline
 * speed (alpha) come from a `DetectionSettings` object, per game type and
 * per metric (settings.ts). The defaults are those in config.ts; the
 * Detector Tuning screen can replace them while the detector runs
 * (`setSettings`).
 *
 * This class is pure logic (no timers, no browser APIs). It runs inside the
 * Web Worker next to the simulator, and the self-test runs it in Node.
 */
import { TABLES } from "@/lib/sim/roster";
import type { TableInfo, TelemetrySample } from "@/lib/sim/types";
import { EwmaBaseline } from "./baseline";
import { DETECT_CONFIG as CFG } from "./config";
import { evaluateLimits } from "./limits";
import { METRICS } from "./metrics";
import { defaultSettings, type DetectionSettings } from "./settings";
import {
  levelToStatus,
  METRIC_KEYS,
  type AnomalyEvent,
  type DetectionFrame,
  type Level,
  type MetricKey,
  type MetricReading,
  type TableFrame,
} from "./types";

/** One second in the sustain window. */
interface WindowPoint {
  ts: number;
  score: number;
  flagged: boolean;
}

interface MetricState {
  baseline: EwmaBaseline;
  /** The last `sustainWindow` seconds (sustainWindow comes from the settings). */
  window: WindowPoint[];
  /** The open event for this metric, if any. */
  event: AnomalyEvent | null;
  /** Last second that was flagged while the event was open. */
  lastFlaggedTs: number;
}

interface TableState {
  info: TableInfo;
  /** Last 30 samples, for hard limits and the error window. */
  recent: TelemetrySample[];
  metrics: Record<MetricKey, MetricState>;
}

export interface DetectorOutput {
  frames: TableFrame[];
  /** Events opened, updated or closed during this call (latest version of each). */
  events: AnomalyEvent[];
}

export class AnomalyDetector {
  private tables = new Map<string, TableState>();
  private settings: DetectionSettings;

  constructor(tables: TableInfo[] = TABLES, settings: DetectionSettings = defaultSettings()) {
    this.settings = settings;
    for (const info of tables) {
      const metrics = {} as Record<MetricKey, MetricState>;
      for (const key of METRIC_KEYS) {
        metrics[key] = {
          baseline: new EwmaBaseline(settings[info.game][key].alpha, CFG.warmupSamples),
          window: [],
          event: null,
          lastFlaggedTs: 0,
        };
      }
      this.tables.set(info.id, { info, recent: [], metrics });
    }
  }

  /**
   * Switch to new settings while running. Baselines keep what they learned
   * (only their learning speed changes); sustain windows are trimmed if the
   * new window is shorter. Takes effect from the next second.
   */
  setSettings(settings: DetectionSettings): void {
    this.settings = settings;
    for (const table of this.tables.values()) {
      for (const key of METRIC_KEYS) {
        const ms = settings[table.info.game][key];
        const state = table.metrics[key];
        state.baseline.setAlpha(ms.alpha);
        while (state.window.length > ms.sustainWindow) state.window.shift();
      }
    }
  }

  /** Process a batch of samples (normally one per table, one second). */
  process(samples: TelemetrySample[]): DetectorOutput {
    const frames: TableFrame[] = [];
    const touched = new Map<string, AnomalyEvent>();
    for (const sample of samples) {
      const table = this.tables.get(sample.tableId);
      if (!table) continue; // unknown table id: ignore
      frames.push({ sample, detection: this.processSample(table, sample, touched) });
    }
    return { frames, events: [...touched.values()] };
  }

  // ---------------------------------------------------------------------------

  private processSample(
    table: TableState,
    sample: TelemetrySample,
    touched: Map<string, AnomalyEvent>,
  ): DetectionFrame {
    table.recent.push(sample);
    if (table.recent.length > 30) table.recent.shift();

    const limits = evaluateLimits(table.info.game, table.recent);

    const metrics = {} as Record<MetricKey, MetricReading>;
    let adaptiveLevel: Level = 0;
    const adaptiveReasons: { score: number; text: string }[] = [];

    for (const key of METRIC_KEYS) {
      const reading = this.processMetric(table, key, sample, limits.metricLevels[key] ?? 0, touched);
      metrics[key] = reading;
      adaptiveLevel = Math.max(adaptiveLevel, reading.level) as Level;

      const event = table.metrics[key].event;
      if (event) {
        // Live reason: current value against the normal band.
        const low = reading.low ?? event.normalLow;
        const high = reading.high ?? event.normalHigh;
        adaptiveReasons.push({ score: reading.score, text: METRICS[key].describe(reading.value, low, high) });
      }
    }

    // Worst first.
    const reasons = adaptiveReasons.sort((a, b) => b.score - a.score).map((r) => r.text);
    // If the safety net is stricter than adaptive detection, say why.
    if (limits.level > adaptiveLevel) {
      reasons.push(...limits.reasons.map((r) => `Hard limit: ${r}`));
    }

    return {
      tableId: table.info.id,
      ts: sample.ts,
      status: levelToStatus(Math.max(adaptiveLevel, limits.level) as Level),
      adaptiveStatus: levelToStatus(adaptiveLevel),
      limitStatus: levelToStatus(limits.level),
      metrics,
      reasons,
    };
  }

  private processMetric(
    table: TableState,
    key: MetricKey,
    sample: TelemetrySample,
    hardLevel: Level,
    touched: Map<string, AnomalyEvent>,
  ): MetricReading {
    const state = table.metrics[key];
    const meta = METRICS[key];
    const ms = this.settings[table.info.game][key]; // tunable settings for this game + metric
    const players = sample.activePlayers;

    // --- 1. The value in display units, and the value the baseline models ---
    const value =
      key === "errorCount"
        ? table.recent.slice(-CFG.errorWindowSec).reduce((sum, s) => sum + s.errorCount, 0)
        : sample[key];

    // Bets are modelled per player (removes the daily traffic cycle).
    const isBets = key === "betsPerMinute";
    const modelled: number | null = isBets
      ? players >= CFG.minPlayersForBets
        ? value / players
        : null
      : value;
    const toDisplay = (v: number) => (isBets ? v * players : v);

    // --- 2. Score against the baseline ---------------------------------------
    let score = 0;
    let expected: number | null = null;
    let low: number | null = null;
    let high: number | null = null;
    let std = 0;
    const { baseline } = state;

    if (baseline.ready && modelled !== null) {
      const floor = Math.max(
        CFG.absoluteFloor[table.info.game][key],
        CFG.relativeFloor[key] * Math.abs(baseline.mean),
      );
      std = baseline.std(floor);
      score = Math.max(0, (meta.direction * (modelled - baseline.mean)) / std);
      expected = toDisplay(baseline.mean);
      low = toDisplay(Math.max(0, baseline.mean - CFG.bandZ * std));
      high = toDisplay(baseline.mean + CFG.bandZ * std);
    }

    // --- 3. Sustain window -----------------------------------------------------
    const flagged = score >= ms.zFlag;
    state.window.push({ ts: sample.ts, score, flagged });
    if (state.window.length > ms.sustainWindow) state.window.shift();
    const flaggedCount = state.window.filter((p) => p.flagged).length;
    const severeCount = state.window.filter((p) => p.score >= CFG.zDown).length;

    // --- 4. Event lifecycle ----------------------------------------------------
    if (!state.event && flaggedCount >= ms.sustainCount && low !== null && high !== null) {
      const first = state.window.find((p) => p.flagged)!;
      state.event = {
        id: `${table.info.id}:${key}:${first.ts}`,
        tableId: table.info.id,
        metric: key,
        startTs: first.ts,
        endTs: null,
        peakScore: 0,
        peakValue: value,
        normalLow: low,
        normalHigh: high,
        severity: "degraded",
        reason: "",
      };
    }

    let level: Level = 0;
    const event = state.event;
    if (event) {
      // Down = severe for (by default) 3 of 5 seconds AND breaking the hard "degraded" limit.
      level = severeCount >= ms.sustainCount && hardLevel >= 1 ? 2 : 1;
      if (level === 2) event.severity = "down";
      if (flagged) state.lastFlaggedTs = sample.ts;

      if (score > event.peakScore) {
        event.peakScore = score;
        event.peakValue = value;
        if (low !== null && high !== null) {
          event.normalLow = low;
          event.normalHigh = high;
        }
        event.reason = meta.describe(value, event.normalLow, event.normalHigh);
      }

      if (flaggedCount === 0) {
        // A whole sustain window of clean seconds (5 by default): the anomaly is over.
        event.endTs = state.lastFlaggedTs || sample.ts;
        state.event = null;
        level = 0;
      }
      touched.set(event.id, { ...event });
    }

    // --- 5. Learn (only from clean data) ------------------------------------------
    if (modelled !== null && !state.event && flaggedCount === 0) {
      let x = modelled;
      if (baseline.ready) {
        // Clip extreme values so one odd second cannot drag the baseline.
        const limit = CFG.winsorZ * std;
        x = Math.min(baseline.mean + limit, Math.max(baseline.mean - limit, x));
      }
      baseline.update(x);
    }

    return { value, expected, low, high, score, level };
  }
}
