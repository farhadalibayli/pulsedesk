/**
 * Tunable detection settings, per game type and per metric.
 *
 * Three knobs decide how the adaptive detector behaves for one metric:
 *   zFlag          sensitivity: how many standard deviations from normal a
 *                  second must be to count as abnormal (lower = more sensitive)
 *   sustainCount   } sustain rule: at least `sustainCount` of the last
 *   sustainWindow  } `sustainWindow` seconds must be abnormal ("3 of 5 s")
 *   alpha          baseline speed: the share of each new second mixed into
 *                  the baseline (EWMA). Memory is roughly 1 / alpha seconds.
 *
 * The defaults come from config.ts. The Detector Tuning screen edits these
 * values, saves them as named profiles (profiles.ts) and sends the active
 * ones to the live detector.
 */
import { GAME_TYPES } from "@/lib/sim/roster";
import type { GameType } from "@/lib/sim/types";
import { DETECT_CONFIG as CFG } from "./config";
import { METRIC_KEYS, type MetricKey } from "./types";

export interface MetricSettings {
  zFlag: number;
  sustainCount: number;
  sustainWindow: number;
  alpha: number;
}

export type GameSettings = Record<MetricKey, MetricSettings>;
export type DetectionSettings = Record<GameType, GameSettings>;

/** Slider ranges for the tuning screen (and the values accepted from storage). */
export const SETTING_RANGES = {
  zFlag: { min: 2, max: 12, step: 0.5 },
  sustainWindow: { min: 1, max: 15, step: 1 },
  sustainCount: { min: 1, max: 15, step: 1 },
  /** Alpha is edited on a log scale: 0.001 (memory ~17 min) to 0.05 (memory ~20 s). */
  alpha: { min: 0.001, max: 0.05 },
};

/** The defaults for one game type, read from config.ts. */
export function defaultGameSettings(): GameSettings {
  const out = {} as GameSettings;
  for (const key of METRIC_KEYS) {
    out[key] = {
      zFlag: CFG.zFlag,
      sustainCount: CFG.sustainCount,
      sustainWindow: CFG.sustainWindow,
      alpha: CFG.alpha[key],
    };
  }
  return out;
}

/** The defaults for every game type. */
export function defaultSettings(): DetectionSettings {
  const out = {} as DetectionSettings;
  for (const game of GAME_TYPES) out[game] = defaultGameSettings();
  return out;
}

/** Deep copy (settings are small plain objects). */
export function cloneSettings<T extends DetectionSettings | GameSettings>(s: T): T {
  return JSON.parse(JSON.stringify(s)) as T;
}

export function sameMetricSettings(a: MetricSettings, b: MetricSettings): boolean {
  return (
    a.zFlag === b.zFlag && a.sustainCount === b.sustainCount && a.sustainWindow === b.sustainWindow && a.alpha === b.alpha
  );
}

export function sameGameSettings(a: GameSettings, b: GameSettings): boolean {
  return METRIC_KEYS.every((k) => sameMetricSettings(a[k], b[k]));
}

export function sameSettings(a: DetectionSettings, b: DetectionSettings): boolean {
  return GAME_TYPES.every((g) => sameGameSettings(a[g], b[g]));
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Make settings safe to use: values inside the slider ranges and the
 * sustain count never larger than its window. Used for anything read from
 * localStorage or received in a message, so bad data cannot break detection.
 */
export function sanitizeGameSettings(input: unknown): GameSettings {
  const out = defaultGameSettings();
  const src = (input ?? {}) as Partial<Record<MetricKey, Partial<MetricSettings>>>;
  const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
  const r = SETTING_RANGES;
  for (const key of METRIC_KEYS) {
    const m = src[key];
    if (!m) continue;
    const window = Math.round(clamp(num(m.sustainWindow, out[key].sustainWindow), r.sustainWindow.min, r.sustainWindow.max));
    out[key] = {
      zFlag: clamp(num(m.zFlag, out[key].zFlag), r.zFlag.min, r.zFlag.max),
      sustainWindow: window,
      sustainCount: Math.round(clamp(num(m.sustainCount, out[key].sustainCount), 1, window)),
      alpha: clamp(num(m.alpha, out[key].alpha), r.alpha.min, r.alpha.max),
    };
  }
  return out;
}

export function sanitizeSettings(input: unknown): DetectionSettings {
  const src = (input ?? {}) as Partial<Record<GameType, unknown>>;
  const out = {} as DetectionSettings;
  for (const game of GAME_TYPES) out[game] = sanitizeGameSettings(src[game]);
  return out;
}
