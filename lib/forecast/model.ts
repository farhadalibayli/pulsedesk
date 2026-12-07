/**
 * Outage Forecast model: turns the data the app already keeps into a risk
 * per table and per studio for the next 5, 15 and 30 minutes.
 *
 * The formula and all weights are in config.ts (read that first). This file:
 *   1. measures the warning signs (x1..x8) for each table (all of them, even
 *      those switched off with weight 0, so the weight fit can re-check them),
 *   2. learns the floor's normal degradation rate,
 *   3. applies the formula,
 *   4. writes a plain-language explanation from the numbers only.
 *
 * It is pure logic (no React, no browser), so the live screen and the
 * backtest (backtest.ts, which runs in Node or a worker) use exactly the same
 * code.
 *
 * What counts as "a degradation": the table's status (adaptive detection +
 * hard limits) going from healthy to degraded or down. Tables that are
 * already degraded are shown as "affected now"; the forecast is about NEW
 * problems on tables that are healthy at the moment.
 */
import { METRICS } from "@/lib/detect/metrics";
import { METRIC_KEYS, type AnomalyEvent, type DetectionFrame, type TableStatus } from "@/lib/detect/types";
import type { IncidentScope } from "@/lib/incidents/types";
import { GAME_PROFILES } from "@/lib/sim/profiles";
import { studioLabel, STUDIOS } from "@/lib/sim/roster";
import type { StudioId, TableInfo, TelemetrySample } from "@/lib/sim/types";
import { FORECAST_CONFIG, type Horizon } from "./config";

const C = FORECAST_CONFIG;
const W = C.windows;

// ---- Inputs -------------------------------------------------------------------

/** One table's recent history (oldest first; anything older than the windows is ignored). */
export interface TableInput {
  info: TableInfo;
  samples: TelemetrySample[];
  /** Detection result per sample (same index as `samples`). */
  frames: DetectionFrame[];
  /** This table's anomaly events (open and recently closed). */
  events: AnomalyEvent[];
}

/** The parts of an incident the forecast needs. */
export interface IncidentInput {
  id: string;
  scope: IncidentScope;
  studio: StudioId;
  tableIds: string[];
  startedTs: number;
}

export interface ForecastInput {
  /** Current data time (ms). */
  now: number;
  tables: TableInput[];
  incidents: IncidentInput[];
}

// ---- Outputs ------------------------------------------------------------------

export type SignKey = keyof typeof C.weights;
export type RiskLevel = "high" | "elevated" | "normal";

/** One warning sign that is present on a table. */
export interface Sign {
  key: SignKey;
  /** The x in the formula. */
  x: number;
  /** exp(w * x): how many times this sign multiplies the risk on its own. */
  multiplier: number;
  /** Plain-language description built from the numbers. */
  text: string;
}

export interface TableForecast {
  info: TableInfo;
  status: TableStatus;
  /** "affected" = already degraded/down; "learning" = not enough history yet. */
  state: "forecast" | "affected" | "learning";
  /** Combined multiplier on the normal rate (1 = nothing unusual). */
  multiplier: number;
  level: RiskLevel;
  /** P(new degradation within H minutes), 0..1, per horizon. Null when affected now. */
  risk: Record<Horizon, number> | null;
  /**
   * Every sign present, strongest first. Includes signs whose weight is 0
   * (switched off: multiplier 1, never shown in the explanation), because the
   * weight fit (fit.ts) needs to measure them too.
   */
  signs: Sign[];
  explanation: string;
}

export interface StudioForecast {
  studio: StudioId;
  /** P(at least one of its healthy tables degrades within H). */
  risk: Record<Horizon, number>;
  /** Tables already degraded/down. */
  affectedNow: number;
  highTables: number;
  tables: TableForecast[];
}

export interface FloorForecast {
  now: number;
  /** Normal degradations per table per hour (the formula's normalRate, per hour). */
  normalPerTableHour: number;
  onsetsSeen: number;
  tableHoursSeen: number;
  /** Ranked: affected now first, then highest multiplier, then name. */
  tables: TableForecast[];
  studios: StudioForecast[];
}

// ---- Main entry -----------------------------------------------------------------

export function forecastFloor(input: ForecastInput): FloorForecast {
  const { now } = input;
  const base = learnNormalRate(input.tables);
  const perMinute = base.perTableHour / 60;

  const tables = input.tables.map((t) => forecastTable(t, input, perMinute));

  const studios: StudioForecast[] = STUDIOS.map((studio) => {
    const own = tables.filter((t) => t.info.studio === studio);
    const risk = {} as Record<Horizon, number>;
    for (const h of C.horizonsMin) {
      let pNone = 1;
      for (const t of own) if (t.risk) pNone *= 1 - t.risk[h];
      risk[h] = 1 - pNone;
    }
    return {
      studio,
      risk,
      affectedNow: own.filter((t) => t.state === "affected").length,
      highTables: own.filter((t) => t.state === "forecast" && t.level === "high").length,
      tables: own,
    };
  });

  const order = (t: TableForecast) => (t.state === "affected" ? 0 : t.state === "forecast" ? 1 : 2);
  const ranked = [...tables].sort(
    (a, b) => order(a) - order(b) || b.multiplier - a.multiplier || a.info.name.localeCompare(b.info.name),
  );

  return {
    now,
    normalPerTableHour: base.perTableHour,
    onsetsSeen: base.onsets,
    tableHoursSeen: base.tableHours,
    tables: ranked,
    studios,
  };
}

/** Risk level for a multiplier. */
export function levelFor(multiplier: number): RiskLevel {
  return multiplier >= C.levels.high ? "high" : multiplier >= C.levels.elevated ? "elevated" : "normal";
}

/** P(at least one degradation within h minutes) for a rate per minute. */
export function probWithin(ratePerMin: number, h: number): number {
  return 1 - Math.exp(-ratePerMin * h);
}

// ---- Normal rate ------------------------------------------------------------------

/**
 * Count healthy -> degraded/down onsets in the kept history and blend with the
 * prior from config (see the formula in config.ts).
 */
export function learnNormalRate(tables: TableInput[]): { perTableHour: number; onsets: number; tableHours: number } {
  const { priorPerTableHour, priorHours, minHealthyGapSec } = C.baseRate;
  let onsets = 0;
  let seconds = 0;
  for (const t of tables) {
    seconds += t.frames.length;
    let healthyRun = 0;
    for (const f of t.frames) {
      if (f.status === "healthy") {
        healthyRun += 1;
      } else {
        if (healthyRun >= minHealthyGapSec) onsets += 1;
        healthyRun = 0;
      }
    }
  }
  const tableHours = seconds / 3600;
  return {
    perTableHour: (priorPerTableHour * priorHours + onsets) / (priorHours + tableHours),
    onsets,
    tableHours,
  };
}

// ---- One table ------------------------------------------------------------------------

function forecastTable(t: TableInput, input: ForecastInput, perMinute: number): TableForecast {
  const current = t.frames[t.frames.length - 1];
  const status: TableStatus = current?.status ?? "healthy";

  if (status !== "healthy") {
    return {
      info: t.info,
      status,
      state: "affected",
      multiplier: 1,
      level: "normal",
      risk: null,
      signs: [],
      explanation: `${status === "down" ? "Down" : "Degraded"} now: ${current?.reasons[0] ?? "see Table Detail"}.`,
    };
  }

  const historySec = t.samples.length ? (input.now - t.samples[0].ts) / 1000 : 0;
  const learning = historySec < C.minHistorySec;
  const signs = learning ? [] : measureSigns(t, input);

  const exponent = signs.reduce((sum, s) => sum + C.weights[s.key] * s.x, 0);
  const multiplier = Math.min(C.maxMultiplier, Math.exp(exponent));
  const risk = {} as Record<Horizon, number>;
  for (const h of C.horizonsMin) risk[h] = probWithin(perMinute * multiplier, h);

  return {
    info: t.info,
    status,
    state: learning ? "learning" : "forecast",
    multiplier,
    level: levelFor(multiplier),
    risk,
    signs,
    explanation: learning ? "Collecting history: using the floor's normal rate." : explain(signs, multiplier),
  };
}

/** Measure x1..x8. Only signs that are present (x > 0) are returned. */
export function measureSigns(t: TableInput, input: ForecastInput): Sign[] {
  const { now } = input;
  const sec = 1000;
  const signs: Sign[] = [];
  const add = (key: SignKey, x: number, text: string) => {
    if (x <= 0) return;
    signs.push({ key, x, multiplier: Math.exp(C.weights[key] * x), text });
  };

  // x1: recent anomalies on this table.
  const anomalies = t.events.filter((e) => e.startTs >= now - W.anomaliesSec * sec).length;
  add(
    "recentAnomalies",
    Math.min(anomalies, 4),
    `${anomalies} anomal${anomalies === 1 ? "y" : "ies"} in the last ${W.anomaliesSec / 60} min`,
  );

  // Trend windows: last 2 min vs 10-12 min ago.
  const recent = range(t.samples, now - W.trendRecentSec * sec, now);
  const past = range(t.samples, now - (W.trendPastEndSec + W.trendPastLenSec) * sec, now - W.trendPastEndSec * sec);
  const hasTrend = recent.length >= 30 && past.length >= 30;

  // x2: latency rise (medians ignore one-second network blips).
  if (hasTrend) {
    const a = median(recent.map((s) => s.videoLatencyMs));
    const b = median(past.map((s) => s.videoLatencyMs));
    const rise = b > 0 ? a / b - 1 : 0;
    add(
      "latencyRise",
      clamp(rise - 0.1, 0, 1),
      `latency up ${Math.round(rise * 100)}% in ${W.trendPastEndSec / 60} min (${Math.round(b)} -> ${Math.round(a)} ms)`,
    );
  }

  // x3: errors above what the baseline expects.
  const errStart = now - W.errorsSec * sec;
  let observed = 0;
  let expected = 0;
  let expectedN = 0;
  for (let i = t.samples.length - 1; i >= 0 && t.samples[i].ts > errStart; i--) {
    observed += t.samples[i].errorCount;
    const e = t.frames[i]?.metrics.errorCount.expected; // errors per 10 s
    if (e !== null && e !== undefined) {
      expected += e / 10;
      expectedN += 1;
    }
  }
  if (expectedN >= 60) {
    // Errors are rare and random, so a few extra are normal: only count the
    // part above a 2-sigma noise band (counts like these have sd = sqrt(mean)).
    const excess = observed - expected - 2 * Math.sqrt(Math.max(expected, 1));
    add(
      "errorExcess",
      clamp(excess, 0, 10),
      `${observed} errors in ${W.errorsSec / 60} min (normally ~${Math.max(0, Math.round(expected))})`,
    );
  }

  // x4: drop in bets per player.
  if (hasTrend) {
    const bpp = (s: TelemetrySample) => (s.activePlayers > 0 ? s.betsPerMinute / s.activePlayers : 0);
    const a = median(recent.map(bpp));
    const b = median(past.map(bpp));
    const drop = b > 0 ? 1 - a / b : 0;
    add(
      "betsPerPlayerDrop",
      clamp(drop - 0.1, 0, 1),
      `bets per player down ${Math.round(drop * 100)}% in ${W.trendPastEndSec / 60} min`,
    );
  }

  // x5: a metric unusual in the last minute (the table is healthy now). Uses the lowest score
  // of any 3 seconds in a row, so a single-second blip does not count.
  let bestScore = 0;
  let bestMetric = METRIC_KEYS[0];
  const fromIdx = firstIndexAfter(t.samples, now - W.elevatedSec * sec);
  for (const m of METRIC_KEYS) {
    for (let i = Math.max(fromIdx, 2); i < t.frames.length; i++) {
      const s = Math.min(
        t.frames[i].metrics[m].score,
        t.frames[i - 1].metrics[m].score,
        t.frames[i - 2].metrics[m].score,
      );
      if (s > bestScore) {
        bestScore = s;
        bestMetric = m;
      }
    }
  }
  add(
    "elevatedScore",
    clamp(bestScore - 2, 0, 2),
    `${METRICS[bestMetric].label.toLowerCase()} reached ${bestScore.toFixed(1)} sd from normal in the last minute`,
  );

  // x6 / x7: recent incidents.
  const since = now - W.incidentsSec * sec;
  const own = input.incidents
    .filter((i) => i.startedTs >= since && i.tableIds.includes(t.info.id))
    .sort((a, b) => b.startedTs - a.startedTs)[0];
  if (own) add("recentIncident", 1, `${own.id} on this table ${minutesAgo(now, own.startedTs)}`);
  const studioWide = input.incidents
    .filter((i) => i.startedTs >= since && i.scope === "studio" && i.studio === t.info.studio)
    .sort((a, b) => b.startedTs - a.startedTs)[0];
  if (studioWide) {
    add(
      "studioIncident",
      1,
      `studio-wide incident in ${studioLabel(t.info.studio)} ${minutesAgo(now, studioWide.startedTs)}`,
    );
  }

  // x8: time of day, as traffic against the table's capacity.
  const last = t.samples[t.samples.length - 1];
  if (last) {
    const load = last.activePlayers / GAME_PROFILES[t.info.game].maxPlayers;
    add("peakTraffic", clamp(load - 0.6, 0, 0.4), `busy period: ${Math.round(load * 100)}% of table capacity`);
  }

  return signs.sort((a, b) => b.multiplier - a.multiplier);
}

// ---- Explanation ----------------------------------------------------------------------

/** "Latency up 42% in 10 min and 3 anomalies in the last 15 min: 2.4x the normal rate." */
export function explain(signs: Sign[], multiplier: number): string {
  const shown = signs.filter((s) => s.multiplier >= 1.05).slice(0, 3);
  if (shown.length === 0) return "No warning signs: risk is the floor's normal rate.";
  const parts = shown.map((s) => s.text);
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}: ${multiplier.toFixed(1)}x the normal rate.`;
}

// ---- Small helpers ----------------------------------------------------------------------

/** Samples with fromTs < ts <= toTs (samples are sorted by time). */
function range(samples: TelemetrySample[], fromTs: number, toTs: number): TelemetrySample[] {
  const out: TelemetrySample[] = [];
  for (let i = samples.length - 1; i >= 0; i--) {
    const ts = samples[i].ts;
    if (ts <= fromTs) break;
    if (ts <= toTs) out.push(samples[i]);
  }
  return out;
}

/** Index of the first sample with ts > fromTs. */
function firstIndexAfter(samples: TelemetrySample[], fromTs: number): number {
  let i = samples.length;
  while (i > 0 && samples[i - 1].ts > fromTs) i--;
  return i;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function minutesAgo(now: number, ts: number): string {
  const m = Math.round((now - ts) / 60000);
  return m <= 0 ? "just now" : `${m} min ago`;
}
