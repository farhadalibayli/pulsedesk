/**
 * LabClient: the page-side handle to the lab worker.
 *
 *   const lab = getLabClient();
 *   const result = await lab.evaluate(request, (p) => setProgress(p));
 *
 * One shared worker for the whole app, created on first use. Requests are
 * answered in order; progress messages are forwarded to the caller.
 */
import type { BacktestResult } from "@/lib/forecast/backtest";
import type { EvaluateResult } from "./evaluateJob";
import type { BacktestRequest, EvaluateRequest, LabReply, LabRequest, ReplayRequest } from "./protocol";
import type { ReplayResult } from "./replay";

/** Anything the worker can answer with. */
type LabResult = EvaluateResult | ReplayResult | BacktestResult;

type Pending = {
  resolve: (value: LabResult) => void;
  reject: (err: Error) => void;
  onProgress?: (fraction: number) => void;
};

class LabClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  evaluate(request: Omit<EvaluateRequest, "kind">, onProgress?: (f: number) => void): Promise<EvaluateResult> {
    return this.call({ kind: "evaluate", ...request }, onProgress) as Promise<EvaluateResult>;
  }

  replay(request: Omit<ReplayRequest, "kind">): Promise<ReplayResult> {
    return this.call({ kind: "replay", ...request }) as Promise<ReplayResult>;
  }

  /** Outage Forecast backtest (several simulated hours; reports progress). */
  backtest(request: Omit<BacktestRequest, "kind">, onProgress?: (f: number) => void): Promise<BacktestResult> {
    return this.call({ kind: "backtest", ...request }, onProgress) as Promise<BacktestResult>;
  }

  private call(request: LabRequest, onProgress?: (f: number) => void): Promise<LabResult> {
    const worker = this.ensureWorker();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      worker.postMessage({ id, request });
    });
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    // Same pattern as the live simulator: lets the bundler find and compile worker.ts.
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<LabReply>) => {
      const msg = event.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      if (msg.type === "progress") {
        p.onProgress?.(msg.fraction);
        return;
      }
      this.pending.delete(msg.id);
      if (msg.type === "error") p.reject(new Error(msg.message));
      else p.resolve(msg.result);
    };
    worker.onerror = (event) => {
      for (const p of this.pending.values()) p.reject(new Error(event.message || "Lab worker failed"));
      this.pending.clear();
    };
    this.worker = worker;
    return worker;
  }
}

let shared: LabClient | null = null;

/** The app-wide lab client (browser only). */
export function getLabClient(): LabClient {
  shared ??= new LabClient();
  return shared;
}
