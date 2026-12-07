/**
 * Messages exchanged between the page (main thread) and the worker.
 *
 * A Web Worker runs in a separate thread and can only talk to the page by
 * sending messages. These two types list every message that is allowed.
 */
import type { DetectionSettings } from "@/lib/detect/settings";
import type { AnomalyEvent, TableFrame } from "@/lib/detect/types";

/**
 * Page -> worker commands. "start" may carry the detection settings to use
 * from the first second; "settings" replaces them while running.
 */
export type MainToWorker =
  | { type: "start"; settings?: DetectionSettings }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "settings"; settings: DetectionSettings };

/** Worker -> page messages. */
export type WorkerToMain =
  | { type: "batch"; frames: TableFrame[]; events: AnomalyEvent[]; backfill: boolean }
  | { type: "state"; running: boolean };
