/**
 * Simulator Web Worker.
 *
 * Runs the SimulationEngine on its own thread so the page never stutters,
 * and posts one batch of 24 samples (one per table) every second.
 *
 * Lifecycle:
 *   page sends "start"  -> worker generates 15 minutes of history instantly
 *                          (so charts are full from the first frame), then
 *                          starts ticking once per second
 *   page sends "pause"  -> ticking stops
 *   page sends "resume" -> ticking continues from the current time
 */
import { SimulationEngine } from "./engine";
import { SIM_CONFIG } from "./profiles";
import type { MainToWorker, WorkerToMain } from "./protocol";
import type { TelemetrySample } from "./types";

const engine = new SimulationEngine();
let started = false;
let running = false;
let timer: ReturnType<typeof setTimeout> | undefined;
/** Timestamp of the last tick, so we never emit the same second twice. */
let lastTs = 0;

function send(message: WorkerToMain): void {
  self.postMessage(message);
}

/** Current time rounded to the nearest whole tick (second). */
function nextTimestamp(): number {
  const rounded = Math.round(Date.now() / SIM_CONFIG.tickMs) * SIM_CONFIG.tickMs;
  lastTs = Math.max(rounded, lastTs + SIM_CONFIG.tickMs);
  return lastTs;
}

/** Simulate the last 15 minutes in one go and send them as one batch. */
function sendBackfill(): void {
  const now = Math.round(Date.now() / SIM_CONFIG.tickMs) * SIM_CONFIG.tickMs;
  const steps = Math.floor((SIM_CONFIG.backfillSec * 1000) / SIM_CONFIG.tickMs);
  const samples: TelemetrySample[] = [];
  for (let i = steps; i >= 1; i--) {
    samples.push(...engine.tick(now - i * SIM_CONFIG.tickMs));
  }
  lastTs = now - SIM_CONFIG.tickMs;
  send({ type: "batch", samples, backfill: true });
}

/**
 * Schedule the next tick at the start of the next whole second. Using
 * setTimeout re-aligned every time avoids the slow drift of setInterval.
 */
function scheduleNextTick(): void {
  const delay = SIM_CONFIG.tickMs - (Date.now() % SIM_CONFIG.tickMs);
  timer = setTimeout(() => {
    if (!running) return;
    send({ type: "batch", samples: engine.tick(nextTimestamp()), backfill: false });
    scheduleNextTick();
  }, delay);
}

self.onmessage = (event: MessageEvent<MainToWorker>) => {
  switch (event.data.type) {
    case "start":
      if (started) return;
      started = true;
      sendBackfill();
      running = true;
      send({ type: "state", running });
      scheduleNextTick();
      break;

    case "pause":
      if (!running) return;
      running = false;
      clearTimeout(timer);
      send({ type: "state", running });
      break;

    case "resume":
      if (running || !started) return;
      running = true;
      send({ type: "state", running });
      scheduleNextTick();
      break;
  }
};
