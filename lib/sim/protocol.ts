/**
 * Messages exchanged between the page (main thread) and the worker.
 *
 * A Web Worker runs in a separate thread and can only talk to the page by
 * sending messages. These two types list every message that is allowed.
 */
import type { AnomalyEvent, TableFrame } from "@/lib/detect/types";

/** Page -> worker commands. */
export type MainToWorker = { type: "start" } | { type: "pause" } | { type: "resume" };

/** Worker -> page messages. */
export type WorkerToMain =
  | { type: "batch"; frames: TableFrame[]; events: AnomalyEvent[]; backfill: boolean }
  | { type: "state"; running: boolean };
