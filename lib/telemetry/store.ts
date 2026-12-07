/**
 * TelemetryStore: the in-browser memory of everything the source has sent.
 *
 * - Keeps the last 15 minutes of samples AND their detection results per
 *   table (older ones are dropped).
 * - Keeps each table's anomaly events (open ones, and closed ones that ended
 *   within the last 15 minutes).
 * - Pre-computes floor-wide numbers (uptime, open anomalies, totals).
 *   Incidents (grouped anomalies) live in lib/incidents/store.ts.
 * - Tells React when something changed (via `subscribe` + `getVersion`).
 *
 * Status is NOT computed here any more: the detector in the Web Worker does
 * that, and the store just keeps what it sends.
 *
 * It is a plain TypeScript class, not React state: 24 tables x 900 seconds is
 * far too much data to copy into React state every second.
 */
import type { AnomalyEvent, DetectionFrame, TableFrame } from "@/lib/detect/types";
import { TABLES } from "@/lib/sim/roster";
import type { TableInfo, TelemetryEvent, TelemetrySample } from "@/lib/sim/types";

/** How much history to keep per table. */
export const HISTORY_MS = 15 * 60 * 1000;

/** Everything the store keeps for one table. */
export interface TableHistory {
  info: TableInfo;
  /** Raw samples, oldest first. */
  samples: TelemetrySample[];
  /** Detection result for each sample (same index as `samples`). */
  frames: DetectionFrame[];
  /** Latest detection result (null before any data arrives). */
  current: DetectionFrame | null;
  /** Anomaly events by id. Use `getEvents()` for a sorted list. */
  events: Map<string, AnomalyEvent>;
}

/** Floor-wide headline numbers, recomputed after every batch. */
export interface FloorSummary {
  healthy: number;
  degraded: number;
  down: number;
  /**
   * Share of table-seconds over the last 15 min that were NOT down, in %.
   * Degraded still counts as "up" because the game keeps running.
   */
  uptimePct: number;
  /** Anomaly events that are still open, across all tables (raw, before grouping into incidents). */
  openAnomalies: number;
  totalPlayers: number;
  totalBetsPerMinute: number;
  avgLatencyMs: number;
}

type Listener = () => void;

export class TelemetryStore {
  private tables = new Map<string, TableHistory>();
  private listeners = new Set<Listener>();
  private version = 0;
  private running = false;
  private latestTs = 0;
  private summary: FloorSummary = emptySummary();

  constructor(tables: TableInfo[] = TABLES) {
    for (const info of tables) {
      this.tables.set(info.id, freshHistory(info));
    }
  }

  // ---- Reading --------------------------------------------------------------

  /** All tables in floor order. */
  getTables(): TableHistory[] {
    return [...this.tables.values()];
  }

  getTable(id: string): TableHistory | undefined {
    return this.tables.get(id);
  }

  /** A table's events, newest first. */
  getEvents(id: string): AnomalyEvent[] {
    const table = this.tables.get(id);
    if (!table) return [];
    return [...table.events.values()].sort((a, b) => b.startTs - a.startTs);
  }

  getSummary(): FloorSummary {
    return this.summary;
  }

  /** Is the source currently producing data? */
  isRunning(): boolean {
    return this.running;
  }

  /** Timestamp of the newest sample anywhere (0 before data arrives). */
  getLatestTs(): number {
    return this.latestTs;
  }

  // ---- React integration ------------------------------------------------------

  /** Register a change listener. Returns an unsubscribe function. */
  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** A number that goes up on every change. React re-renders when it moves. */
  getVersion = (): number => this.version;

  // ---- Writing (called by the source) ---------------------------------------

  /** Feed one event from a TelemetrySource into the store. */
  handleEvent = (event: TelemetryEvent): void => {
    if (event.kind === "state") {
      this.running = event.running;
    } else {
      if (event.backfill) this.reset();
      this.ingest(event.frames, event.events);
    }
    this.notify();
  };

  private reset(): void {
    for (const [id, table] of this.tables) {
      this.tables.set(id, freshHistory(table.info));
    }
    this.latestTs = 0;
  }

  private ingest(frames: TableFrame[], events: AnomalyEvent[]): void {
    for (const { sample, detection } of frames) {
      const table = this.tables.get(sample.tableId);
      if (!table) continue; // unknown table id: ignore rather than crash
      table.samples.push(sample);
      table.frames.push(detection);
      table.current = detection;
      if (sample.ts > this.latestTs) this.latestTs = sample.ts;
    }

    // Insert new events or replace the older version of the same event.
    for (const ev of events) {
      this.tables.get(ev.tableId)?.events.set(ev.id, ev);
    }

    // Drop anything older than 15 minutes.
    const cutoff = this.latestTs - HISTORY_MS;
    for (const table of this.tables.values()) {
      let firstKept = 0;
      while (firstKept < table.samples.length && table.samples[firstKept].ts <= cutoff) firstKept++;
      if (firstKept > 0) {
        table.samples.splice(0, firstKept);
        table.frames.splice(0, firstKept);
      }
      for (const [id, ev] of table.events) {
        if (ev.endTs !== null && ev.endTs <= cutoff) table.events.delete(id);
      }
    }

    this.summary = this.computeSummary();
  }

  private computeSummary(): FloorSummary {
    const s = emptySummary();
    let upSeconds = 0;
    let totalSeconds = 0;
    let latencySum = 0;
    let latencyCount = 0;

    for (const table of this.tables.values()) {
      s[table.current?.status ?? "healthy"] += 1;
      for (const frame of table.frames) {
        totalSeconds += 1;
        if (frame.status !== "down") upSeconds += 1;
      }
      for (const ev of table.events.values()) {
        if (ev.endTs === null) s.openAnomalies += 1;
      }
      const latest = table.samples[table.samples.length - 1];
      if (latest) {
        s.totalPlayers += latest.activePlayers;
        s.totalBetsPerMinute += latest.betsPerMinute;
        latencySum += latest.videoLatencyMs;
        latencyCount += 1;
      }
    }

    s.uptimePct = totalSeconds === 0 ? 100 : (upSeconds / totalSeconds) * 100;
    s.avgLatencyMs = latencyCount === 0 ? 0 : latencySum / latencyCount;
    return s;
  }

  private notify(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}

function freshHistory(info: TableInfo): TableHistory {
  return { info, samples: [], frames: [], current: null, events: new Map() };
}

function emptySummary(): FloorSummary {
  return {
    healthy: 0,
    degraded: 0,
    down: 0,
    uptimePct: 100,
    openAnomalies: 0,
    totalPlayers: 0,
    totalBetsPerMinute: 0,
    avgLatencyMs: 0,
  };
}
