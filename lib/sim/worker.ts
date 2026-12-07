/**
 * Simulator + detector Web Worker.
 *
 * Runs on its own thread so the page never stutters. Every second it:
 *   1. asks the SimulationEngine for one sample per table,
 *   2. passes them through the AnomalyDetector (scores, baselines, events),
 *   3. posts the result to the page.
 *
 * Lifecycle:
 *   page sends "start"  -> worker simulates and analyses the last 15 minutes
 *                          instantly (so charts and baselines are ready from
 *                          the first frame), then ticks once per second
 *   page sends "pause"  -> ticking stops
 *   page sends "resume" -> ticking continues from the current time
 *   page sends "settings" -> the detector switches to new tuning settings
 *                          (from Detector Tuning) from the next second
 */
import { AnomalyDetector } from "@/lib/detect/detector";
import { sanitizeSettings } from "@/lib/detect/settings";
import type { AnomalyEvent, TableFrame } from "@/lib/detect/types";
import { SimulationEngine } from "./engine";
import { SIM_CONFIG } from "./profiles";
import type { MainToWorker, WorkerToMain } from "./protocol";

const engine = new SimulationEngine();
const detector = new AnomalyDetector();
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

/** Simulate and analyse the last 15 minutes in one go; send as one batch. */
function sendBackfill(): void {
  const now = Math.round(Date.now() / SIM_CONFIG.tickMs) * SIM_CONFIG.tickMs;
  const steps = Math.floor((SIM_CONFIG.backfillSec * 1000) / SIM_CONFIG.tickMs);
  const frames: TableFrame[] = [];
  // Events change every second while open; keep only the latest version of each.
  const events = new Map<string, AnomalyEvent>();

  for (let i = steps; i >= 1; i--) {
    const out = detector.process(engine.tick(now - i * SIM_CONFIG.tickMs));
    frames.push(...out.frames);
    for (const e of out.events) events.set(e.id, e);
  }
  lastTs = now - SIM_CONFIG.tickMs;
  send({ type: "batch", frames, events: [...events.values()], backfill: true });
}

/**
 * Schedule the next tick at the start of the next whole second. Using
 * setTimeout re-aligned every time avoids the slow drift of setInterval.
 */
function scheduleNextTick(): void {
  const delay = SIM_CONFIG.tickMs - (Date.now() % SIM_CONFIG.tickMs);
  timer = setTimeout(() => {
    if (!running) return;
    const out = detector.process(engine.tick(nextTimestamp()));
    send({ type: "batch", frames: out.frames, events: out.events, backfill: false });
    scheduleNextTick();
  }, delay);
}

self.onmessage = (event: MessageEvent<MainToWorker>) => {
  switch (event.data.type) {
    case "start":
      if (started) return;
      started = true;
      if (event.data.settings) detector.setSettings(sanitizeSettings(event.data.settings));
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

    case "settings":
      detector.setSettings(sanitizeSettings(event.data.settings));
      break;
  }
};
