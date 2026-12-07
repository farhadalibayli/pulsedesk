/**
 * IncidentStore: the browser-side home of the IncidentEngine.
 *
 * - Feeds every telemetry batch into the engine.
 * - Saves incidents and actions to localStorage, so a page reload keeps them
 *   (saved at most every few seconds, and right away after an action or when
 *   the page is hidden/closed).
 * - Raises an alert when a new critical incident opens (the toast and the
 *   top-bar pulse listen for it). Alerts are not raised for the initial
 *   15-minute backfill, only for incidents that become critical live.
 * - Tells React when something changed (subscribe + getVersion, the same
 *   pattern as TelemetryStore).
 */
import type { TelemetryEvent } from "@/lib/sim/types";
import { IncidentEngine } from "./engine";
import { SEVERITY_RANK } from "./severity";
import type { Incident, IncidentAction, IncidentEngineState } from "./types";

const STORAGE_KEY = "pulsedesk.incidents.v1";
const SAVE_EVERY_MS = 5_000;

/** A "new critical incident" notice for the toast and the counter pulse. */
export interface CriticalAlert {
  /** Increases with every alert, so the UI can tell a new alert from an old one. */
  seq: number;
  incidentId: string;
  title: string;
  summary: string;
}

type Listener = () => void;

export class IncidentStore {
  private engine: IncidentEngine;
  private listeners = new Set<Listener>();
  private version = 0;
  private lastSave = 0;
  private alert: CriticalAlert | null = null;
  private alertSeq = 0;
  private loaded = false;

  constructor() {
    // Start empty; `load()` reads localStorage once the page is running in
    // the browser (reading it during the first render would make the
    // browser's HTML differ from the pre-rendered HTML).
    this.engine = new IncidentEngine();
  }

  /** Restore saved incidents. Call once, before telemetry starts flowing. */
  load(): void {
    if (this.loaded) return; // React development mode runs effects twice
    this.loaded = true;
    const saved = loadState();
    if (saved) {
      this.engine = new IncidentEngine(saved);
      this.notify();
    }
  }

  // ---- Reading ----------------------------------------------------------------

  /** Incidents ranked: unresolved first, then by severity, then by impact. */
  getIncidents(): Incident[] {
    return [...this.engine.incidents].sort(
      (a, b) =>
        Number(a.status === "resolved") - Number(b.status === "resolved") ||
        SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
        b.impact - a.impact ||
        b.startedTs - a.startedTs,
    );
  }

  getIncident(id: string): Incident | undefined {
    return this.engine.get(id);
  }

  /** Open + acknowledged incidents (shown in the top bar). */
  getOpenCount(): number {
    return this.engine.openCount();
  }

  /** The latest critical alert (null if none yet). */
  getAlert(): CriticalAlert | null {
    return this.alert;
  }

  // ---- React integration ------------------------------------------------------

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  // ---- Writing --------------------------------------------------------------------

  /** Feed one event from the TelemetrySource. */
  handleEvent = (event: TelemetryEvent): void => {
    if (event.kind !== "batch") return;
    const { newlyCritical, changed } = this.engine.ingest(event.frames, event.events);

    // No alerts for the instant 15-minute history at start-up.
    if (!event.backfill && newlyCritical.length > 0) {
      const inc = newlyCritical[0];
      this.alert = { seq: ++this.alertSeq, incidentId: inc.id, title: inc.title, summary: inc.summary };
    }
    if (changed) {
      this.maybeSave(event.backfill);
      this.notify();
    }
  };

  /** Apply an operator action and save immediately. */
  act(id: string, action: IncidentAction): void {
    if (this.engine.act(id, action)) {
      this.save();
      this.notify();
    }
  }

  /** Save now (called when the page is hidden or closed). */
  flush = (): void => this.save();

  // ---- Persistence ------------------------------------------------------------------

  private maybeSave(force: boolean): void {
    if (force || Date.now() - this.lastSave >= SAVE_EVERY_MS) this.save();
  }

  private save(): void {
    this.lastSave = Date.now();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.engine.snapshot()));
    } catch (err) {
      // Storage full or blocked (private mode): keep working in memory only.
      console.warn("PulseDesk: could not save incidents to localStorage", err);
    }
  }

  private notify(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}

/** Read saved incidents. Returns null if there are none or they cannot be read. */
function loadState(): IncidentEngineState | null {
  if (typeof localStorage === "undefined") return null; // pre-rendering on the server
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as IncidentEngineState;
    if (!Array.isArray(parsed.incidents) || typeof parsed.nextNumber !== "number") return null;
    return parsed;
  } catch (err) {
    console.warn("PulseDesk: saved incidents could not be read; starting fresh", err);
    return null;
  }
}
