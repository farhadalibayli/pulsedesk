/**
 * TelemetryStore: the in-browser memory of everything the source has sent.
 *
 * - Keeps the last 15 minutes of samples per table (older ones are dropped).
 * - Works out each table's status as every new sample arrives.
 * - Pre-computes floor-wide numbers (uptime, open incidents, totals).
 * - Tells React when something changed (via `subscribe` + `getVersion`).
 *
 * It is a plain TypeScript class, not React state: 24 tables x 900 samples is
 * far too much data to copy into React state every second.
 */
import { TABLES } from "@/lib/sim/roster";
import type { TableInfo, TelemetryEvent, TelemetrySample } from "@/lib/sim/types";
import {
  evaluateStatus,
  recentErrors,
  recentLatency,
  STATUS_WINDOW,
  type StatusResult,
  type TableStatus,
} from "./status";

/** How much history to keep per table. */
export const HISTORY_MS = 15 * 60 * 1000;

/** Everything the store keeps for one table. */
export interface TableHistory {
  info: TableInfo;
  /** Samples, oldest first. */
  samples: TelemetrySample[];
  /** Status at each sample (same index as `samples`). Used for uptime. */
  statuses: TableStatus[];
  /** Current status and the reasons behind it. */
  current: StatusResult;
  /** Average latency of the last 5 s (what the status rule looked at). */
  latency5s: number;
  /** Error total of the last 30 s (what the status rule looked at). */
  errors30s: number;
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
  /**
   * Open incidents = tables currently degraded or down. (A proper incident
   * lifecycle with acknowledge/resolve arrives with the Incident Inbox.)
   */
  openIncidents: number;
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

  getSummary(): FloorSummary {
    return this.summary;
  }

  /** Is the source currently producing data? */
  isRunning(): boolean {
    return this.running;
  }

  /** Timestamp of the newest sample anywhere (0 before data arrives). */
  getLatestTs(): number {
    let latest = 0;
    for (const t of this.tables.values()) {
      const last = t.samples[t.samples.length - 1];
      if (last && last.ts > latest) latest = last.ts;
    }
    return latest;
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
      this.ingest(event.samples);
    }
    this.notify();
  };

  private reset(): void {
    for (const [id, table] of this.tables) {
      this.tables.set(id, freshHistory(table.info));
    }
  }

  private ingest(samples: TelemetrySample[]): void {
    for (const sample of samples) {
      const table = this.tables.get(sample.tableId);
      if (!table) continue; // unknown table id: ignore rather than crash

      table.samples.push(sample);
      const recent = table.samples.slice(-STATUS_WINDOW);
      table.current = evaluateStatus(table.info.game, recent);
      table.latency5s = recentLatency(recent);
      table.errors30s = recentErrors(recent);
      table.statuses.push(table.current.status);
    }

    // Drop anything older than 15 minutes.
    const cutoff = this.getLatestTs() - HISTORY_MS;
    for (const table of this.tables.values()) {
      let firstKept = 0;
      while (firstKept < table.samples.length && table.samples[firstKept].ts <= cutoff) firstKept++;
      if (firstKept > 0) {
        table.samples.splice(0, firstKept);
        table.statuses.splice(0, firstKept);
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
      s[table.current.status] += 1;
      for (const status of table.statuses) {
        totalSeconds += 1;
        if (status !== "down") upSeconds += 1;
      }
      const latest = table.samples[table.samples.length - 1];
      if (latest) {
        s.totalPlayers += latest.activePlayers;
        s.totalBetsPerMinute += latest.betsPerMinute;
        latencySum += table.latency5s;
        latencyCount += 1;
      }
    }

    s.uptimePct = totalSeconds === 0 ? 100 : (upSeconds / totalSeconds) * 100;
    s.openIncidents = s.degraded + s.down;
    s.avgLatencyMs = latencyCount === 0 ? 0 : latencySum / latencyCount;
    return s;
  }

  private notify(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}

function freshHistory(info: TableInfo): TableHistory {
  return {
    info,
    samples: [],
    statuses: [],
    current: { status: "healthy", reasons: [] },
    latency5s: 0,
    errors30s: 0,
  };
}

function emptySummary(): FloorSummary {
  return {
    healthy: 0,
    degraded: 0,
    down: 0,
    uptimePct: 100,
    openIncidents: 0,
    totalPlayers: 0,
    totalBetsPerMinute: 0,
    avgLatencyMs: 0,
  };
}
