/**
 * The simulation engine: produces one realistic telemetry sample per table
 * every time `tick()` is called.
 *
 * This file is pure logic. It has no timers and no knowledge of Web Workers,
 * React or the browser, which keeps it easy to read and easy to test. The
 * worker (`worker.ts`) is what calls `tick()` once per second.
 *
 * How realism is achieved
 * -----------------------
 * 1. Daily rhythm   Player counts follow a smooth "day" curve (compressed to
 *                   one hour, see SIM_CONFIG.dayLengthSec).
 * 2. Noise          Values wander slowly (random walk) plus a little
 *                   second-to-second jitter, instead of jumping randomly.
 * 3. Game profiles  Each game type has its own normal ranges (profiles.ts).
 * 4. Faults         Rarely, a table gets a fault: stream lag, a stalled round
 *                   or an error burst. Occasionally a whole studio lags.
 * 5. Build-ups      About half of the random faults are "gradual": for 2-10
 *                   minutes before they hit, latency creeps up, errors
 *                   trickle in or bets per player slowly drop (BUILD_UP in
 *                   profiles.ts). The rest are sudden, with no warning.
 *
 * Scenarios (Replay Lab) switch the random faults off (`randomFaults: false`)
 * and plan exact faults instead with `scheduleFault()`.
 */
import { BUILD_UP, FAULT_DURATION_SEC, GAME_PROFILES, SIM_CONFIG, type BuildUpKind, type FaultKind } from "./profiles";
import { chance, clamp, gaussian, pick, poisson, random, uniform } from "./random";
import { TABLES, STUDIOS } from "./roster";
import type { TableInfo, TelemetrySample } from "./types";

/**
 * Record of one injected fault: the "ground truth" the self-test compares
 * detections against. The live app never looks at this (the detector has to
 * find faults on its own, like it would with real data).
 */
export interface InjectedFault {
  tableId: string;
  kind: FaultKind;
  /** True when it was part of a studio-wide lag. */
  studioWide: boolean;
  startTs: number;
  endTs: number;
  severity: number;
  /** "gradual" = it had a build-up first; "sudden" = it started with no warning. */
  onset: "gradual" | "sudden";
  /** When the build-up began (gradual faults only), else null. */
  buildUpStartTs: number | null;
  /** What the build-up looked like (gradual faults only), else null. */
  buildUpKind: BuildUpKind | null;
}

/** A fault currently affecting a table. */
interface ActiveFault {
  kind: FaultKind;
  startSec: number;
  endSec: number;
  /**
   * Stream lag: how many times the normal latency it peaks at.
   * Error burst: multiplier on the burst's error rate (1 = normal burst).
   * Stalled round: not used (a stalled round simply stops).
   */
  severity: number;
}

/**
 * A build-up in progress: warning signs grow until `endSec`, then the fault
 * stored in `then` starts.
 */
interface BuildUp {
  kind: BuildUpKind;
  startSec: number;
  endSec: number;
  then: { kind: FaultKind; durationSec: number; severity: number; studioWide: boolean };
}

/** A fault planned in advance by a scenario. */
export interface PlannedFault {
  tableId: string;
  kind: FaultKind;
  /** Start time in milliseconds (same clock as `tick(ts)`). */
  startTs: number;
  durationSec: number;
  severity: number;
  /** Logged as studio-wide in the fault log. */
  studioWide?: boolean;
}

/** Everything the engine remembers about one table between ticks. */
interface TableState {
  info: TableInfo;
  /** 0.6..1.0, some tables are simply more popular than others. */
  popularity: number;
  /** Slow random walk added to latency (ms). */
  latencyDrift: number;
  /** Smoothed player count (kept as a float, rounded when emitted). */
  players: number;
  /** Smoothed bets-per-minute rate. */
  betsPerMinute: number;
  /** Seconds the current round has been running. */
  roundElapsed: number;
  /** How long the current round is planned to take. */
  roundTarget: number;
  /** Duration of the last finished round. */
  lastRoundDuration: number;
  /** Players that left because of a bad experience; recovers slowly. 0..1 */
  playerPenalty: number;
  fault: ActiveFault | null;
  /** Build-up before a gradual fault (no fault is active during it). */
  buildUp: BuildUp | null;
}

export class SimulationEngine {
  private states: TableState[];
  /** Every fault started, if `recordFaults` was requested (self-test only). */
  readonly faultLog: InjectedFault[] = [];
  private recordFaults: boolean;
  private randomFaults: boolean;
  /** Faults planned with scheduleFault(), not yet started. */
  private planned: PlannedFault[] = [];

  constructor(
    tables: TableInfo[] = TABLES,
    options: { recordFaults?: boolean; randomFaults?: boolean } = {},
  ) {
    this.recordFaults = options.recordFaults ?? false;
    this.randomFaults = options.randomFaults ?? true;
    this.states = tables.map((info) => {
      const profile = GAME_PROFILES[info.game];
      const roundTarget = uniform(...profile.roundSec);
      return {
        info,
        popularity: uniform(0.6, 1.0),
        latencyDrift: 0,
        players: profile.maxPlayers * 0.5,
        betsPerMinute: profile.maxPlayers * 0.5 * profile.betsPerPlayerPerMin,
        roundElapsed: uniform(0, roundTarget), // start mid-round, not all in sync
        roundTarget,
        lastRoundDuration: roundTarget,
        playerPenalty: 0,
        fault: null,
        buildUp: null,
      };
    });
  }

  /**
   * Advance the simulation by one second and return one sample per table.
   * @param ts  timestamp of this tick in milliseconds
   */
  tick(ts: number): TelemetrySample[] {
    const nowSec = ts / 1000;
    if (this.randomFaults) this.maybeStartStudioFault(nowSec);
    this.startPlannedFaults(nowSec);
    return this.states.map((state) => this.tickTable(state, ts, nowSec));
  }

  // ---------------------------------------------------------------------------
  // Faults
  // ---------------------------------------------------------------------------

  /** Plan a fault for later (Replay Lab scenarios). */
  scheduleFault(fault: PlannedFault): void {
    this.planned.push(fault);
  }

  /** Start planned faults whose time has come (they replace any current fault). */
  private startPlannedFaults(nowSec: number): void {
    if (this.planned.length === 0) return;
    const due = this.planned.filter((p) => p.startTs / 1000 <= nowSec);
    if (due.length === 0) return;
    this.planned = this.planned.filter((p) => p.startTs / 1000 > nowSec);
    for (const p of due) {
      const state = this.states.find((s) => s.info.id === p.tableId);
      if (!state) continue;
      state.buildUp = null;
      state.fault = { kind: p.kind, startSec: nowSec, endSec: nowSec + p.durationSec, severity: p.severity };
      this.logFault(state, p.studioWide ?? false, null);
    }
  }

  /** Rare network problem that lags every table in one studio at once. */
  private maybeStartStudioFault(nowSec: number): void {
    for (const studio of STUDIOS) {
      if (!chance(SIM_CONFIG.studioFaultChancePerSec)) continue;
      const duration = uniform(...FAULT_DURATION_SEC.streamLag);
      const severity = uniform(3, 10);
      // Gradual or sudden? One draw for the whole studio: the same network
      // problem builds up on all its tables together.
      const buildUpSec = this.drawBuildUp();
      for (const state of this.states) {
        if (state.info.studio === studio && !state.fault && !state.buildUp) {
          const then = { kind: "streamLag" as const, durationSec: duration, severity, studioWide: true };
          if (buildUpSec) state.buildUp = { kind: BUILD_UP.kindFor.streamLag, startSec: nowSec, endSec: nowSec + buildUpSec, then };
          else this.startFault(state, nowSec, then, null);
        }
      }
    }
  }

  /** Clear finished faults and occasionally start a new one on this table. */
  private updateFault(state: TableState, nowSec: number): void {
    if (state.fault && nowSec >= state.fault.endSec) {
      state.fault = null;
    }
    // A build-up that has run its course turns into the real fault.
    if (state.buildUp && nowSec >= state.buildUp.endSec) {
      const b = state.buildUp;
      state.buildUp = null;
      this.startFault(state, nowSec, b.then, b);
    }
    if (this.randomFaults && !state.fault && !state.buildUp && chance(SIM_CONFIG.faultChancePerSec)) {
      const kind = pick<FaultKind>(["streamLag", "stalledRound", "errorBurst"]);
      const duration = uniform(...FAULT_DURATION_SEC[kind]);
      // Squaring a 0..1 random number makes mild faults more common than severe ones.
      const severity = kind === "streamLag" ? 2 + random() ** 2 * 10 : 1;
      const then = { kind, durationSec: duration, severity, studioWide: false };
      const buildUpSec = this.drawBuildUp();
      if (buildUpSec) state.buildUp = { kind: BUILD_UP.kindFor[kind], startSec: nowSec, endSec: nowSec + buildUpSec, then };
      else this.startFault(state, nowSec, then, null);
    }
  }

  /**
   * Decide whether a new random fault builds up first. Returns the build-up
   * length in seconds, or 0 for a sudden fault. (When BUILD_UP.share is 0 no
   * random number is drawn, so runs match the old all-sudden simulator.)
   */
  private drawBuildUp(): number {
    if (BUILD_UP.share <= 0 || !chance(BUILD_UP.share)) return 0;
    return Math.round(uniform(...BUILD_UP.durationSec));
  }

  private startFault(state: TableState, nowSec: number, f: BuildUp["then"], from: BuildUp | null): void {
    state.fault = { kind: f.kind, startSec: nowSec, endSec: nowSec + f.durationSec, severity: f.severity };
    this.logFault(state, f.studioWide, from);
  }

  private logFault(state: TableState, studioWide: boolean, from: BuildUp | null): void {
    if (!this.recordFaults || !state.fault) return;
    const f = state.fault;
    this.faultLog.push({
      tableId: state.info.id,
      kind: f.kind,
      studioWide,
      startTs: Math.round(f.startSec * 1000),
      endTs: Math.round(f.endSec * 1000),
      severity: f.severity,
      onset: from ? "gradual" : "sudden",
      buildUpStartTs: from ? Math.round(from.startSec * 1000) : null,
      buildUpKind: from?.kind ?? null,
    });
  }

  /**
   * How far a build-up has come, 0..1 (0 = just started, 1 = the fault is
   * about to hit), or 0 when there is none of this kind.
   */
  private buildUpLevel(state: TableState, kind: BuildUpKind, nowSec: number): number {
    const b = state.buildUp;
    if (!b || b.kind !== kind) return 0;
    return clamp((nowSec - b.startSec) / (b.endSec - b.startSec), 0, 1);
  }

  /**
   * How strongly a fault is felt right now, 0..1. Faults ramp up over the
   * first 20% of their life and ease off over the last 15%, like real
   * incidents, instead of switching on and off instantly.
   */
  private faultEnvelope(fault: ActiveFault, nowSec: number): number {
    const progress = (nowSec - fault.startSec) / (fault.endSec - fault.startSec);
    if (progress < 0.2) return progress / 0.2;
    if (progress > 0.85) return (1 - progress) / 0.15;
    return 1;
  }

  // ---------------------------------------------------------------------------
  // One table, one second
  // ---------------------------------------------------------------------------

  private tickTable(state: TableState, ts: number, nowSec: number): TelemetrySample {
    const profile = GAME_PROFILES[state.info.game];
    this.updateFault(state, nowSec);

    const fault = state.fault;
    const envelope = fault ? this.faultEnvelope(fault, nowSec) : 0;
    const isLagging = fault?.kind === "streamLag";
    const isStalled = fault?.kind === "stalledRound";
    const isErrorBurst = fault?.kind === "errorBurst";

    // --- Active players --------------------------------------------------
    // Target follows the day curve; actual count drifts toward it smoothly.
    const target =
      profile.maxPlayers * state.popularity * dayFactor(nowSec, state.info) * (1 - state.playerPenalty);
    state.players += (target - state.players) * 0.03 + gaussian(0, profile.maxPlayers * 0.004);
    state.players = clamp(state.players, 0, profile.maxPlayers);

    // Players drift away during a bad experience and slowly come back after.
    if (isLagging || isStalled) {
      state.playerPenalty = Math.min(0.5, state.playerPenalty + 0.003 * envelope);
    } else {
      state.playerPenalty = Math.max(0, state.playerPenalty - 0.0015);
    }

    // --- Video latency ---------------------------------------------------
    // Slow random walk (pulled back toward 0) + small per-second jitter.
    state.latencyDrift = state.latencyDrift * 0.92 + gaussian(0, profile.latencyJitterMs * 0.4);
    const load = state.players / profile.maxPlayers; // busier table, slightly slower stream
    let latency =
      profile.baseLatencyMs * (1 + 0.12 * load) +
      state.latencyDrift +
      gaussian(0, profile.latencyJitterMs * 0.3);
    // Very rarely a one-second network blip that is NOT a real incident.
    if (chance(0.003)) latency += uniform(150, 400);
    if (isLagging && fault) {
      latency *= 1 + (fault.severity - 1) * envelope;
    }
    // Build-up before a lag: the stream gets slowly slower.
    latency *= 1 + BUILD_UP.latencyCreepMax * this.buildUpLevel(state, "latencyCreep", nowSec);
    latency = Math.max(40, latency);

    // --- Round timing ----------------------------------------------------
    state.roundElapsed += 1;
    if (!isStalled && state.roundElapsed >= state.roundTarget) {
      // Round finished: remember how long it took and plan the next one.
      state.lastRoundDuration = state.roundElapsed;
      state.roundElapsed = 0;
      state.roundTarget = uniform(...profile.roundSec);
    }
    // Report the last round's length, or the current round's age if it is
    // already longer (this is what makes a stalled round visible).
    const roundDuration = Math.max(state.lastRoundDuration, state.roundElapsed);

    // --- Bets per minute ---------------------------------------------------
    let betTarget = state.players * profile.betsPerPlayerPerMin;
    if (isStalled) betTarget *= 1 - 0.95 * envelope; // betting is closed while stuck
    if (isLagging) betTarget *= 1 - 0.3 * envelope; // laggy video, fewer bets
    // Build-up before a stall: same players, fewer bets each.
    betTarget *= 1 - BUILD_UP.betsDropMax * this.buildUpLevel(state, "betsDrop", nowSec);
    state.betsPerMinute += (betTarget - state.betsPerMinute) * 0.15;
    const bets = Math.max(0, state.betsPerMinute * (1 + gaussian(0, 0.04)));

    // --- Errors ------------------------------------------------------------
    let errorRate = profile.baseErrorRate;
    if (isErrorBurst && fault) errorRate += uniform(0.4, 2.5) * fault.severity * envelope;
    if (isLagging) errorRate += 0.05 * envelope; // timeouts during lag
    // Build-up before a burst: a slowly growing trickle of errors.
    errorRate += profile.baseErrorRate * (BUILD_UP.errorTrickleTimes - 1) * this.buildUpLevel(state, "errorTrickle", nowSec);

    return {
      tableId: state.info.id,
      ts,
      videoLatencyMs: Math.round(latency),
      roundDurationSec: Math.round(roundDuration),
      betsPerMinute: Math.round(bets),
      errorCount: poisson(errorRate),
      activePlayers: Math.round(state.players),
    };
  }
}

/**
 * Traffic level for the time of "day", between 0.35 (quiet) and 1.0 (peak).
 * Each studio is shifted slightly so they do not peak at the exact same time.
 */
function dayFactor(nowSec: number, info: TableInfo): number {
  const studioShift = { A: 0, B: 0.04, C: 0.08 }[info.studio];
  const phase = (nowSec / SIM_CONFIG.dayLengthSec + studioShift) % 1; // 0..1 through the day
  const wave = 0.5 - 0.5 * Math.cos(2 * Math.PI * phase); // 0 at "night", 1 at "peak"
  return 0.35 + 0.65 * wave;
}
