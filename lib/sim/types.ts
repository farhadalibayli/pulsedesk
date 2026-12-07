/**
 * Shared types for the telemetry pipeline.
 *
 * These types describe the *shape of the data*, not where it comes from.
 * Today the data is produced by a simulator running in a Web Worker; later a
 * real WebSocket feed can produce exactly the same objects and nothing in the
 * UI has to change.
 */

import type { DetectionSettings } from "@/lib/detect/settings";
import type { AnomalyEvent, TableFrame } from "@/lib/detect/types";

/** The three game types we monitor. */
export type GameType = "roulette" | "blackjack" | "baccarat";

/** Studio identifiers. A studio is a physical building with several tables. */
export type StudioId = "A" | "B" | "C";

/** Static description of one live table (does not change while running). */
export interface TableInfo {
  /** Stable machine id, e.g. "roulette-03". Used in URLs. */
  id: string;
  /** Human-readable name, e.g. "Roulette 03". */
  name: string;
  game: GameType;
  studio: StudioId;
}

/**
 * One telemetry reading from one table. Every table emits one of these per
 * second.
 */
export interface TelemetrySample {
  tableId: string;
  /** Unix timestamp in milliseconds, aligned to a whole second. */
  ts: number;
  /** Delay between the studio camera and the player's screen. */
  videoLatencyMs: number;
  /**
   * How long rounds are taking, in seconds. This is the duration of the last
   * finished round, or the age of the current round if it is already running
   * longer than that (so a stalled round shows up as a climbing value).
   */
  roundDurationSec: number;
  /** Bets placed per minute (rolling rate). */
  betsPerMinute: number;
  /** Number of errors (failed bets, dealer-app errors, ...) in this second. */
  errorCount: number;
  /** Players currently seated or watching with chips on the table. */
  activePlayers: number;
}

/**
 * Events a telemetry source sends to its subscribers.
 *
 * - "batch":  new samples, each with its detection result (`frames`), plus
 *             anomaly events that opened, changed or closed (`events`).
 *             `backfill: true` means "this is the initial history, replace
 *             anything you had".
 * - "state":  the source was paused or resumed.
 */
export type TelemetryEvent =
  | { kind: "batch"; frames: TableFrame[]; events: AnomalyEvent[]; backfill: boolean }
  | { kind: "state"; running: boolean };

/** Callback signature for subscribers. */
export type TelemetryListener = (event: TelemetryEvent) => void;

/**
 * The contract every telemetry source must follow.
 *
 * `WorkerTelemetrySource` (simulator + detector) implements it today. A
 * future `WebSocketTelemetrySource` would implement the same six methods:
 * it would receive raw samples from the socket, pass them through the same
 * `AnomalyDetector` (lib/detect) and emit the result. The app would only
 * need to change the one line that creates the source.
 */
export interface TelemetrySource {
  /** Begin producing data. Safe to call once. */
  start(): void;
  /** Stop for good and release resources (worker, socket, timers). */
  stop(): void;
  /** Temporarily stop emitting samples. */
  pause(): void;
  /** Continue after `pause()`. */
  resume(): void;
  /** Use these detection settings (Detector Tuning's active profiles), right away. */
  setDetectionSettings(settings: DetectionSettings): void;
  /** Register a listener. Returns a function that unsubscribes it. */
  subscribe(listener: TelemetryListener): () => void;
}
