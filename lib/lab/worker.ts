/**
 * Lab worker: runs Detector Tuning evaluations, Replay Lab scenarios and the
 * Outage Forecast backtest on
 * their own thread, so the live dashboard never freezes while they run.
 *
 * It is separate from the live simulator worker (lib/sim/worker.ts): both
 * use the simulator's random numbers, and the lab must seed them for
 * deterministic results without disturbing the live feed.
 *
 * One request at a time; each reply carries the request id.
 */
import { sanitizeSettings } from "@/lib/detect/settings";
import { runForecastBacktest } from "@/lib/forecast/backtest";
import { runEvaluateJob } from "./evaluateJob";
import type { LabCall, LabReply } from "./protocol";
import { runReplay } from "./replay";

function send(reply: LabReply): void {
  self.postMessage(reply);
}

self.onmessage = (event: MessageEvent<LabCall>) => {
  const { id, request } = event.data;
  try {
    if (request.kind === "evaluate") {
      const result = runEvaluateJob(
        { ...request, current: sanitizeSettings(request.current) },
        (fraction) => send({ id, type: "progress", fraction }),
      );
      send({ id, type: "evaluate", result });
    } else if (request.kind === "backtest") {
      const result = runForecastBacktest({
        seed: request.seed,
        hours: request.hours,
        onProgress: (fraction) => send({ id, type: "progress", fraction }),
      });
      send({ id, type: "backtest", result });
    } else {
      const result = runReplay(request.scenario, sanitizeSettings(request.settings));
      send({ id, type: "replay", result });
    }
  } catch (err) {
    send({ id, type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
