/**
 * Detection self-test. Run with:   npm run selftest
 * Options:                          npm run selftest -- --seed 7 --hours 1
 *
 * What it does
 * ------------
 * 1. Runs the simulator (seeded, so results are reproducible) for a 10-minute
 *    warm-up, then 1 measured hour, then a 3-minute tail so faults that start
 *    near the end can still be detected.
 * 2. Feeds every sample through the detector, exactly like the Web Worker.
 * 3. Compares three methods against the simulator's log of injected faults:
 *      Fixed thresholds    the hard limits alone (version 1 of the app)
 *      Adaptive only       adaptive baselines + sustain rule, no safety net
 *      Adaptive + limits   what the app now uses
 *
 * Definitions
 * -----------
 * Episode       a continuous run of seconds where a table is not healthy.
 * Caught        a fault is caught if an episode on that table overlaps the
 *               fault (from its start to 30 s after its end).
 * Time to detect  first overlapping episode start minus fault start (0 if
 *               the table was already flagged).
 * False alarm   an episode that overlaps no fault on that table (a fault's
 *               window here extends 90 s past its end, because e.g. a round
 *               that was stalled still reports its long duration until the
 *               next round finishes).
 *
 * Incidents (lib/incidents)
 * -------------------------
 * The same run also feeds the IncidentEngine, and the report shows:
 *   Noise reduction   raw anomaly events vs the incidents they became
 *                     (both counted by start time inside the measured hour).
 *   Studio-wide       for each injected studio-wide lag: were the tables the
 *                     detector caught (3+ needed to count as studio-wide)
 *                     grouped into ONE studio incident? Also counts studio
 *                     incidents that do not match any studio-wide fault.
 */
import { AnomalyDetector } from "./detector";
import type { AnomalyEvent, DetectionFrame, TableStatus } from "./types";
import { IncidentEngine } from "@/lib/incidents/engine";
import { INCIDENT_CONFIG } from "@/lib/incidents/config";
import { SimulationEngine, type InjectedFault } from "@/lib/sim/engine";
import { seedRandom } from "@/lib/sim/random";
import { TABLES, TABLES_BY_ID } from "@/lib/sim/roster";

// ---- Settings -----------------------------------------------------------------
const args = process.argv.slice(2);
const argValue = (name: string, fallback: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const SEED = argValue("seed", 42);
const HOURS = argValue("hours", 1);
const WARMUP_SEC = 10 * 60;
const MEASURE_SEC = Math.round(HOURS * 3600);
const TAIL_SEC = 3 * 60;
const CATCH_GRACE_MS = 30_000;
const FALSE_ALARM_GRACE_MS = 90_000;

type Method = { name: string; status: (f: DetectionFrame) => TableStatus };
const METHODS: Method[] = [
  { name: "Fixed thresholds", status: (f) => f.limitStatus },
  { name: "Adaptive only", status: (f) => f.adaptiveStatus },
  { name: "Adaptive + limits", status: (f) => f.status },
];

interface Episode {
  tableId: string;
  start: number;
  end: number;
}

// ---- Run the simulation -------------------------------------------------------
seedRandom(SEED);
const engine = new SimulationEngine(TABLES, { recordFaults: true });
const detector = new AnomalyDetector();
const incidentEngine = new IncidentEngine();
/** Latest version of every anomaly event, by id. */
const rawEvents = new Map<string, AnomalyEvent>();

const t0 = Date.UTC(2026, 0, 1, 0, 0, 0);
const measureStart = t0 + WARMUP_SEC * 1000;
const measureEnd = measureStart + MEASURE_SEC * 1000;
const totalSec = WARMUP_SEC + MEASURE_SEC + TAIL_SEC;

// Per method, per table: the open episode (if any) and the finished ones.
const open = METHODS.map(() => new Map<string, Episode>());
const episodes: Episode[][] = METHODS.map(() => []);

for (let i = 0; i < totalSec; i++) {
  const ts = t0 + i * 1000;
  const { frames, events } = detector.process(engine.tick(ts));
  for (const e of events) rawEvents.set(e.id, e);
  incidentEngine.ingest(frames, events);
  for (const { detection } of frames) {
    METHODS.forEach((method, m) => {
      const bad = method.status(detection) !== "healthy";
      const current = open[m].get(detection.tableId);
      if (bad && !current) open[m].set(detection.tableId, { tableId: detection.tableId, start: ts, end: ts });
      else if (bad && current) current.end = ts;
      else if (!bad && current) {
        episodes[m].push(current);
        open[m].delete(detection.tableId);
      }
    });
  }
}
open.forEach((map, m) => episodes[m].push(...map.values()));

// ---- Score each method --------------------------------------------------------
const allFaults = engine.faultLog;
const measuredFaults = allFaults.filter((f) => f.startTs >= measureStart && f.startTs < measureEnd);

const overlaps = (e: Episode, from: number, to: number) => e.start <= to && e.end >= from;

interface Result {
  caught: number;
  missed: number;
  falseAlarms: number;
  avgDetectSec: number | null;
  caughtByKind: Record<string, number>;
}

function score(eps: Episode[]): Result {
  const detectTimes: number[] = [];
  const caughtByKind: Record<string, number> = {};
  let caught = 0;

  for (const fault of measuredFaults) {
    const hit = eps
      .filter((e) => e.tableId === fault.tableId && overlaps(e, fault.startTs, fault.endTs + CATCH_GRACE_MS))
      .sort((a, b) => a.start - b.start)[0];
    if (hit) {
      caught += 1;
      caughtByKind[fault.kind] = (caughtByKind[fault.kind] ?? 0) + 1;
      detectTimes.push(Math.max(0, hit.start - fault.startTs) / 1000);
    }
  }

  const isExplained = (e: Episode) =>
    allFaults.some(
      (f: InjectedFault) => f.tableId === e.tableId && overlaps(e, f.startTs, f.endTs + FALSE_ALARM_GRACE_MS),
    );
  const falseAlarms = eps.filter((e) => e.start >= measureStart && e.start < measureEnd && !isExplained(e)).length;

  return {
    caught,
    missed: measuredFaults.length - caught,
    falseAlarms,
    avgDetectSec: detectTimes.length ? detectTimes.reduce((a, b) => a + b, 0) / detectTimes.length : null,
    caughtByKind,
  };
}

// ---- Report -------------------------------------------------------------------
const kinds = ["streamLag", "stalledRound", "errorBurst"] as const;
const faultsByKind = Object.fromEntries(kinds.map((k) => [k, measuredFaults.filter((f) => f.kind === k).length]));

console.log("");
console.log(`PulseDesk detection self-test  (seed ${SEED}, ${HOURS} simulated hour(s), 24 tables)`);
console.log(
  `Injected faults: ${measuredFaults.length}  ` +
    `(stream lag ${faultsByKind.streamLag}, stalled round ${faultsByKind.stalledRound}, error burst ${faultsByKind.errorBurst}; ` +
    `${measuredFaults.filter((f) => f.studioWide).length} from studio-wide lag)`,
);
console.log("");

const pad = (s: string, n: number) => s.padEnd(n);
const lpad = (s: string, n: number) => s.padStart(n);
console.log(
  pad("Method", 20) + lpad("Caught", 8) + lpad("Missed", 8) + lpad("False alarms", 14) + lpad("Avg detect", 12) +
    "   Caught by kind (lag / stall / errors)",
);
console.log("-".repeat(102));
for (const [m, method] of METHODS.entries()) {
  const r = score(episodes[m]);
  const pct = measuredFaults.length ? ` (${Math.round((100 * r.caught) / measuredFaults.length)}%)` : "";
  console.log(
    pad(method.name, 20) +
      lpad(`${r.caught}`, 8) +
      lpad(`${r.missed}`, 8) +
      lpad(`${r.falseAlarms}`, 14) +
      lpad(r.avgDetectSec === null ? "-" : `${r.avgDetectSec.toFixed(1)} s`, 12) +
      `   ${kinds.map((k) => `${r.caughtByKind[k] ?? 0}/${faultsByKind[k]}`).join(" / ")}` +
      pct,
  );
}
console.log("");

// ---- Incidents: noise reduction and studio-wide grouping ------------------------
const inWindow = (ts: number) => ts >= measureStart && ts < measureEnd;
const measuredEvents = [...rawEvents.values()].filter((e) => inWindow(e.startTs));
const incidents = incidentEngine.incidents;
const measuredIncidents = incidents.filter((i) => inWindow(i.startedTs));
const reduction = measuredEvents.length ? 1 - measuredIncidents.length / measuredEvents.length : 0;
const bySeverity = (sev: string) => measuredIncidents.filter((i) => i.severity === sev).length;

console.log("Incidents");
console.log("-".repeat(102));
console.log(
  `Raw anomaly events: ${measuredEvents.length}  ->  incidents: ${measuredIncidents.length}  ` +
    `(noise reduction ${Math.round(reduction * 100)}%)`,
);
console.log(
  `  by scope: ${measuredIncidents.filter((i) => i.scope === "table").length} table, ` +
    `${measuredIncidents.filter((i) => i.scope === "studio").length} studio-wide;  ` +
    `by severity: ${bySeverity("critical")} critical, ${bySeverity("major")} major, ${bySeverity("minor")} minor`,
);

// Which incident holds each event?
const incidentOfEvent = new Map<string, (typeof incidents)[number]>();
for (const inc of incidents) for (const e of inc.events) incidentOfEvent.set(e.id, inc);

// Studio-wide faults: one entry per (studio, start time) in the measured window.
interface StudioFault {
  studio: string;
  startTs: number;
  endTs: number;
  tables: string[];
}
const studioFaults = new Map<string, StudioFault>();
for (const f of allFaults) {
  if (!f.studioWide || !inWindow(f.startTs)) continue;
  const studio = TABLES_BY_ID[f.tableId].studio;
  const key = `${studio}:${f.startTs}`;
  const sf = studioFaults.get(key) ?? { studio, startTs: f.startTs, endTs: f.endTs, tables: [] };
  sf.tables.push(f.tableId);
  studioFaults.set(key, sf);
}

/** Studio incidents that hold events of a studio-wide fault. */
const explainedStudioIncidents = new Set<string>();
let groupedOk = 0;
let tooFewDetected = 0;
const faultLines: string[] = [];
for (const sf of studioFaults.values()) {
  // Events on the fault's tables while the fault was going on.
  const evs = [...rawEvents.values()].filter(
    (e) =>
      sf.tables.includes(e.tableId) &&
      e.startTs <= sf.endTs + CATCH_GRACE_MS &&
      (e.endTs ?? Number.POSITIVE_INFINITY) >= sf.startTs,
  );
  const detectedTables = new Set(evs.map((e) => e.tableId));
  const holders = new Set(evs.map((e) => incidentOfEvent.get(e.id)?.id ?? "none"));
  for (const h of holders) explainedStudioIncidents.add(h);
  const holder = incidents.find((i) => holders.size === 1 && i.id === [...holders][0]);
  let verdict: string;
  if (detectedTables.size < INCIDENT_CONFIG.studioMinTables) {
    tooFewDetected += 1;
    verdict = `only ${detectedTables.size} table(s) detected: not enough to call it studio-wide`;
  } else if (holder && holder.scope === "studio") {
    groupedOk += 1;
    verdict = `OK -> ${holder.id} (studio-wide, ${holder.tables.length} tables)`;
  } else {
    verdict = `NOT grouped: spread over ${holders.size} incident(s) ${[...holders].join(", ")}`;
  }
  faultLines.push(`  Studio ${sf.studio} lag, ${sf.tables.length} tables, ${detectedTables.size} detected: ${verdict}`);
}

const studioIncidents = measuredIncidents.filter((i) => i.scope === "studio");
const unmatchedStudio = studioIncidents.filter((i) => !explainedStudioIncidents.has(i.id));
const gradable = studioFaults.size - tooFewDetected;
console.log(
  `Studio-wide faults: ${studioFaults.size}; grouped correctly ${groupedOk}/${gradable}` +
    (tooFewDetected ? ` (${tooFewDetected} with fewer than ${INCIDENT_CONFIG.studioMinTables} tables detected, not graded)` : "") +
    `; studio incidents with no studio-wide fault: ${unmatchedStudio.length}`,
);
for (const line of faultLines) console.log(line);
for (const inc of unmatchedStudio) {
  console.log(`  ${inc.id}: studio incident without a studio-wide fault (${inc.tables.length} tables, coincident faults?)`);
}
console.log("");
