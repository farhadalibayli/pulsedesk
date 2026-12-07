/**
 * WorkerTelemetrySource: the page-side handle to the simulator worker.
 *
 * It implements the generic `TelemetrySource` interface (see types.ts), so
 * the rest of the app does not know or care that the data is simulated.
 *
 * Swapping in real data later
 * ---------------------------
 * Write a `WebSocketTelemetrySource` class with the same five methods:
 *   start()     -> open the socket
 *   stop()      -> close it
 *   pause()     -> stop forwarding messages (or tell the server to pause)
 *   resume()    -> forward again
 *   setDetectionSettings() -> apply to its AnomalyDetector
 *   subscribe() -> same as below
 * then change the single `new WorkerTelemetrySource()` call in
 * `lib/telemetry/TelemetryProvider.tsx`.
 */
import type { DetectionSettings } from "@/lib/detect/settings";
import type { MainToWorker, WorkerToMain } from "./protocol";
import type { TelemetryEvent, TelemetryListener, TelemetrySource } from "./types";

export class WorkerTelemetrySource implements TelemetrySource {
  private worker: Worker | null = null;
  private listeners = new Set<TelemetryListener>();
  /** Latest settings, remembered so "start" can carry them. */
  private settings: DetectionSettings | undefined;

  start(): void {
    if (this.worker) return;
    // This `new URL(..., import.meta.url)` pattern lets the Next.js bundler
    // find worker.ts and compile it into its own file.
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (event: MessageEvent<WorkerToMain>) => {
      const msg = event.data;
      if (msg.type === "batch") {
        this.emit({ kind: "batch", frames: msg.frames, events: msg.events, backfill: msg.backfill });
      } else if (msg.type === "state") {
        this.emit({ kind: "state", running: msg.running });
      }
    };
    this.send({ type: "start", settings: this.settings });
  }

  stop(): void {
    this.worker?.terminate();
    this.worker = null;
  }

  pause(): void {
    this.send({ type: "pause" });
  }

  resume(): void {
    this.send({ type: "resume" });
  }

  setDetectionSettings(settings: DetectionSettings): void {
    this.settings = settings;
    this.send({ type: "settings", settings });
  }

  subscribe(listener: TelemetryListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private send(message: MainToWorker): void {
    this.worker?.postMessage(message);
  }

  private emit(event: TelemetryEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
