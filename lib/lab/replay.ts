/**
 * Replay Lab: run one scenario on a deterministic simulation and measure how
 * quickly each detection method notices each fault.
 *
 * Steps
 *   1. Seed the random numbers (same scenario = same replay, every time).
 *   2. Simulate a 10-minute warm-up with no faults (baselines learn normal).
 *   3. From T+0, inject exactly the scenario's faults (random faults are off)
 *      and keep simulating, feeding the detector (active tuning profiles)
 *      and the incident engine every second.
 *   4. Record, per affected table and second: metric values, baseline,
 *      statuses. Record when each method fired and when incidents opened.
 *
 * Methods compared
 *   Adaptive          adaptive baselines + sustain rule (the detector alone)
 *   Fixed thresholds  the hard limits alone
 *   15-min polling    someone (or a script) checks the dashboard every 15
 *                     minutes and sees a problem only if the fixed thresholds
 *                     are breached at that moment. When the checks happen
 *                     relative to the fault is luck, so every possible check
 *                     time in a 15-minute cycle is tried: the result is the
 *                     chance a check catches the fault at all, and the
 *                     average delay in the cases where it does.
 *
 * A method "detects" a fault when any of the fault's tables is flagged
 * between the fault's start and 30 s after its end.
 */
import { AnomalyDetector } from "@/lib/detect/detector";
import type { DetectionSettings } from "@/lib/detect/settings";
import { METRIC_KEYS, type MetricKey, type TableStatus } from "@/lib/detect/types";
import { IncidentEngine } from "@/lib/incidents/engine";
import type { IncidentScope, IncidentSeverity } from "@/lib/incidents/types";
import { SimulationEngine } from "@/lib/sim/engine";
import { seedRandom } from "@/lib/sim/random";
import { TABLES } from "@/lib/sim/roster";
import { describeFault, faultTables, scenarioLengthSec, scenarioTables, type Scenario } from "./scenarios";

export const REPLAY_CONFIG = {
  warmupSec: 10 * 60,
  /** Fixed clock for T+0 (the daily traffic cycle depends on the time). */
  startTs: Date.UTC(2026, 0, 1, 12, 0, 0),
  /** A fault counts as detected up to this long after it ends. */
  graceSec: 30,
  /** Polling interval of the "15-minute polling" baseline. */
  pollEverySec: 15 * 60,
};

export type MarkerKind = "fault-start" | "fault-end" | "adaptive" | "fixed" | "incident" | "grouped";

export interface ReplayMarker {
  /** Seconds after T+0. */
  t: number;
  kind: MarkerKind;
  tableId?: string;
  text: string;
}

export interface FaultResult {
  faultId: string;
  label: string;
  startSec: number;
  endSec: number;
  tables: string[];
  /** Seconds from fault start to the first table flagged; null = missed. */
  adaptiveSec: number | null;
  fixedSec: number | null;
  polling: {
    /** Share of possible check times that catch the fault (0..1). */
    probability: number;
    /** Average delay when caught; null if it can never be caught. */
    expectedSec: number | null;
  };
}

export interface ReplayIncident {
  id: string;
  openedSec: number;
  scope: IncidentScope;
  severity: IncidentSeverity;
  title: string;
  /** Set when this incident was later folded into a studio-wide one. */
  mergedInto?: string;
}

export interface ReplayResult {
  scenario: Scenario;
  /** Playback length in seconds (T+0 .. T+lengthSec). */
  lengthSec: number;
  /** Affected tables, in floor order. */
  tables: string[];
  /** Metrics worth charting for this scenario's fault kinds. */
  metrics: MetricKey[];
  /** series[tableId][metric] = values per second, index = seconds after T+0. */
  series: Record<string, Record<MetricKey, { value: number[]; expected: (number | null)[] }>>;
  /** Status the app would show (adaptive + limits) per affected table per second. */
  status: Record<string, TableStatus[]>;
  markers: ReplayMarker[];
  faults: FaultResult[];
  incidents: ReplayIncident[];
}

/** Which metrics show each fault kind best. */
const METRICS_FOR_KIND: Record<string, MetricKey[]> = {
  streamLag: ["videoLatencyMs", "betsPerMinute"],
  stalledRound: ["roundDurationSec", "betsPerMinute"],
  errorBurst: ["errorCount"],
};

export function runReplay(scenario: Scenario, settings: DetectionSettings): ReplayResult {
  const C = REPLAY_CONFIG;
  seedRandom(scenario.seed);
  const engine = new SimulationEngine(TABLES, { recordFaults: true, randomFaults: false });
  const detector = new AnomalyDetector(TABLES, settings);
  const incidents = new IncidentEngine();

  const t0 = C.startTs;
  for (const f of scenario.faults) {
    for (const tableId of faultTables(f)) {
      engine.scheduleFault({
        tableId,
        kind: f.kind,
        startTs: t0 + f.startSec * 1000,
        durationSec: f.durationSec,
        severity: f.severity,
        studioWide: f.target.type === "studio",
      });
    }
  }

  // Warm-up: no faults, nothing recorded.
  for (let i = C.warmupSec; i >= 1; i--) detector.process(engine.tick(t0 - i * 1000));

  const lengthSec = scenarioLengthSec(scenario);
  // Polling needs to know the status up to 15 minutes after each fault starts.
  const lastStart = Math.max(0, ...scenario.faults.map((f) => f.startSec));
  const horizonSec = Math.max(lengthSec, lastStart + C.pollEverySec);

  const tables = scenarioTables(scenario);
  const metrics = METRIC_KEYS.filter((m) => scenario.faults.some((f) => METRICS_FOR_KIND[f.kind].includes(m)));
  const series: ReplayResult["series"] = {};
  const status: ReplayResult["status"] = {};
  const adaptiveBad: Record<string, boolean[]> = {};
  const limitBad: Record<string, boolean[]> = {};
  for (const id of tables) {
    series[id] = {} as ReplayResult["series"][string];
    for (const m of metrics) series[id][m] = { value: [], expected: [] };
    status[id] = [];
    adaptiveBad[id] = [];
    limitBad[id] = [];
  }

  const seenIncidents = new Map<string, IncidentScope>();
  const replayIncidents: ReplayIncident[] = [];
  const markers: ReplayMarker[] = [];

  for (let t = 0; t <= horizonSec; t++) {
    const out = detector.process(engine.tick(t0 + t * 1000));
    for (const { detection } of out.frames) {
      const id = detection.tableId;
      if (!series[id]) continue;
      adaptiveBad[id][t] = detection.adaptiveStatus !== "healthy";
      limitBad[id][t] = detection.limitStatus !== "healthy";
      if (t <= lengthSec) {
        status[id][t] = detection.status;
        for (const m of metrics) {
          series[id][m].value.push(detection.metrics[m].value);
          series[id][m].expected.push(detection.metrics[m].expected);
        }
      }
    }

    if (t > lengthSec) continue;
    incidents.ingest(out.frames, out.events);
    for (const inc of incidents.incidents) {
      const before = seenIncidents.get(inc.id);
      if (before === undefined) {
        replayIncidents.push({ id: inc.id, openedSec: t, scope: inc.scope, severity: inc.severity, title: inc.title });
        markers.push({ t, kind: "incident", text: `${inc.id} opened: ${inc.title}` });
      } else if (before === "table" && inc.scope === "studio") {
        markers.push({ t, kind: "grouped", text: `${inc.id} grouped as studio-wide (${inc.tables.length} tables)` });
      }
      seenIncidents.set(inc.id, inc.scope);
      const r = replayIncidents.find((x) => x.id === inc.id);
      if (r) {
        r.severity = inc.severity;
        r.title = inc.title;
        r.scope = inc.scope;
      }
      // Incidents folded into this one (studio-wide grouping).
      for (const merged of inc.mergedFrom) {
        const m = replayIncidents.find((x) => x.id === merged);
        if (m && !m.mergedInto) m.mergedInto = inc.id;
      }
    }
  }

  // ---- Per fault: who fired, and when ------------------------------------------------
  const faults: FaultResult[] = scenario.faults.map((f) => {
    const ids = faultTables(f);
    const startSec = f.startSec;
    const endSec = f.startSec + f.durationSec;
    const windowEnd = Math.min(horizonSec, endSec + C.graceSec);

    markers.push({ t: startSec, kind: "fault-start", text: `Fault starts: ${describeFault(f)}` });
    markers.push({ t: endSec, kind: "fault-end", text: `Fault ends: ${describeFault(f)}` });

    /** First second each table was flagged by a method inside the fault window. */
    const firstFlag = (bad: Record<string, boolean[]>, kind: "adaptive" | "fixed") => {
      let first: number | null = null;
      for (const id of ids) {
        for (let t = startSec; t <= windowEnd; t++) {
          if (bad[id][t]) {
            const name = kind === "adaptive" ? "Adaptive" : "Fixed thresholds";
            markers.push({ t, kind, tableId: id, text: `${name} fired on ${TABLE_NAME(id)} (+${t - startSec} s)` });
            if (first === null || t < first) first = t;
            break;
          }
        }
      }
      return first === null ? null : first - startSec;
    };

    // Polling: try every possible check time in one 15-minute cycle.
    let caught = 0;
    let delaySum = 0;
    for (let d = 0; d < C.pollEverySec; d++) {
      const t = startSec + d;
      if (ids.some((id) => limitBad[id][t])) {
        caught += 1;
        delaySum += d;
      }
    }

    return {
      faultId: f.id,
      label: describeFault(f),
      startSec,
      endSec,
      tables: ids,
      adaptiveSec: firstFlag(adaptiveBad, "adaptive"),
      fixedSec: firstFlag(limitBad, "fixed"),
      polling: {
        probability: caught / C.pollEverySec,
        expectedSec: caught > 0 ? delaySum / caught : null,
      },
    };
  });

  markers.sort((a, b) => a.t - b.t);
  return { scenario, lengthSec, tables, metrics, series, status, markers, faults, incidents: replayIncidents };
}

const TABLE_NAME = (id: string) => TABLES.find((t) => t.id === id)?.name ?? id;
