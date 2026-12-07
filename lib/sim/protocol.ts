/**
 * Messages exchanged between the page (main thread) and the simulator worker.
 *
 * A Web Worker runs in a separate thread and can only talk to the page by
 * sending messages. These two types list every message that is allowed.
 */
import type { TelemetrySample } from "./types";

/** Page -> worker commands. */
export type MainToWorker = { type: "start" } | { type: "pause" } | { type: "resume" };

/** Worker -> page messages. */
export type WorkerToMain =
  | { type: "batch"; samples: TelemetrySample[]; backfill: boolean }
  | { type: "state"; running: boolean };
