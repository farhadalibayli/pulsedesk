/**
 * Tuning knobs for the simulator.
 *
 * Everything that decides "what normal looks like" and "how often things
 * break" lives in this one file, so you can tweak the behaviour without
 * touching the engine logic.
 */
import type { GameType } from "./types";

/** What healthy operation looks like for one game type. */
export interface GameProfile {
  /** Typical video latency in ms (the value noise wanders around). */
  baseLatencyMs: number;
  /** How much latency normally wobbles (standard deviation, ms). */
  latencyJitterMs: number;
  /** Normal round length range in seconds [min, max]. */
  roundSec: [number, number];
  /** Peak-hour player capacity for one table. */
  maxPlayers: number;
  /** Average bets per player per minute. */
  betsPerPlayerPerMin: number;
  /** Background error rate: expected errors per second when healthy. */
  baseErrorRate: number;
}

export const GAME_PROFILES: Record<GameType, GameProfile> = {
  roulette: {
    baseLatencyMs: 240,
    latencyJitterMs: 25,
    roundSec: [42, 58],
    maxPlayers: 420,
    betsPerPlayerPerMin: 2.2,
    baseErrorRate: 0.01,
  },
  blackjack: {
    baseLatencyMs: 270,
    latencyJitterMs: 30,
    roundSec: [32, 70],
    maxPlayers: 140, // 7 seats plus "bet behind" players
    betsPerPlayerPerMin: 1.6,
    baseErrorRate: 0.008,
  },
  baccarat: {
    baseLatencyMs: 220,
    latencyJitterMs: 20,
    roundSec: [24, 36],
    maxPlayers: 600,
    betsPerPlayerPerMin: 2.8,
    baseErrorRate: 0.012,
  },
};

/** Global simulator settings. */
export const SIM_CONFIG = {
  /** One telemetry sample per table every this many milliseconds. */
  tickMs: 1000,

  /** How much history to generate instantly on start-up (seconds). */
  backfillSec: 15 * 60,

  /**
   * Length of one simulated "day" in seconds. Real days are too slow to see
   * in a demo, so the traffic rhythm is compressed into one hour: player
   * counts rise and fall over that hour like a real day's peak and quiet time.
   */
  dayLengthSec: 60 * 60,

  /**
   * Chance per table per second that a fault starts. 1/3000 means each table
   * breaks roughly every 50 minutes; across 24 tables that is about one
   * incident every two minutes somewhere on the floor.
   */
  faultChancePerSec: 1 / 3000,

  /**
   * Chance per studio per second of a studio-wide network problem that lags
   * every table in that studio at once (a correlated incident).
   */
  studioFaultChancePerSec: 1 / 9000,
};

/** The kinds of fault the simulator can inject. */
export type FaultKind = "streamLag" | "stalledRound" | "errorBurst";

/** Duration range (seconds) for each fault kind. */
export const FAULT_DURATION_SEC: Record<FaultKind, [number, number]> = {
  streamLag: [20, 90],
  stalledRound: [40, 180],
  errorBurst: [10, 40],
};

/**
 * Gradual faults: some faults give warning signs before they hit.
 *
 * Real outages are often preceded by something: a stream that slowly gets
 * slower, a few failed bets, players betting less because something feels
 * off. When a random fault is drawn, a share of them (`share`) first go
 * through a "build-up" of 2 to 10 minutes; the fault itself starts when the
 * build-up ends. The rest start suddenly, with no warning at all.
 *
 * During the build-up the effect grows in a straight line from nothing to
 * the maximum below. The sizes are deliberately small: big enough to show in
 * a trend, mostly too small for the detector to flag on its own.
 *
 * Only random faults get a build-up. Replay Lab scenarios stay as planned.
 * Set `share` to 0 to get the old behaviour back (all faults sudden).
 */
export type BuildUpKind = "latencyCreep" | "errorTrickle" | "betsDrop";

export const BUILD_UP = {
  /**
   * Share of random faults that build up gradually (0..1). Applies to
   * single-table faults and to studio-wide lags (whose build-up is latency
   * creeping up on every table of the studio at once).
   */
  share: 0.5,

  /** Build-up length in seconds [min, max]: 2 to 10 minutes. */
  durationSec: [120, 600] as [number, number],

  /** Which build-up comes before which fault. */
  kindFor: {
    streamLag: "latencyCreep", // the stream gets slowly slower, then lags badly
    errorBurst: "errorTrickle", // a few errors, then a burst
    stalledRound: "betsDrop", // players bet less and less, then the round stalls
  } as Record<FaultKind, BuildUpKind>,

  /** Latency creep: latency rises by up to this share (0.35 = +35%) by the end. */
  latencyCreepMax: 0.35,

  /** Error trickle: errors rise to this many times the normal rate by the end. */
  errorTrickleTimes: 4,

  /** Bets drop: bets per player fall by up to this share (0.25 = -25%) by the end. */
  betsDropMax: 0.25,
};
