/**
 * Messages between the page and the lab worker (lib/lab/worker.ts).
 *
 * The lab worker runs the heavy, deterministic simulations for the Detector
 * Tuning screen ("Evaluate"), the Replay Lab ("Run scenario") and the Outage
 * Forecast backtest off the
 * main thread, so the live dashboard keeps updating while they run.
 */
import type { DetectionSettings } from "@/lib/detect/settings";
import type { MetricKey } from "@/lib/detect/types";
import type { GameType } from "@/lib/sim/types";
import type { BacktestResult } from "@/lib/forecast/backtest";
import type { EvaluateResult } from "./evaluateJob";
import type { ReplayResult } from "./replay";
import type { Scenario } from "./scenarios";

export interface EvaluateRequest {
  kind: "evaluate";
  seed: number;
  hours: number;
  /** The settings being edited ("current"). */
  current: DetectionSettings;
  /**
   * What the trade-off chart sweeps: the sensitivity of one metric of one
   * game type ("metric"), or of all four metrics of that game type ("game").
   */
  sweep: { game: GameType; metric: MetricKey; scope: "metric" | "game"; values: number[] };
}

export interface ReplayRequest {
  kind: "replay";
  scenario: Scenario;
  settings: DetectionSettings;
}

export interface BacktestRequest {
  kind: "backtest";
  seed: number;
  hours: number;
}

export type LabRequest = EvaluateRequest | ReplayRequest | BacktestRequest;

/** Page -> worker. */
export interface LabCall {
  id: number;
  request: LabRequest;
}

/** Worker -> page. */
export type LabReply =
  | { id: number; type: "progress"; fraction: number }
  | { id: number; type: "evaluate"; result: EvaluateResult }
  | { id: number; type: "replay"; result: ReplayResult }
  | { id: number; type: "backtest"; result: BacktestResult }
  | { id: number; type: "error"; message: string };
