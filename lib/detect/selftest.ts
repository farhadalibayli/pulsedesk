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
 * Definitions (caught, missed, false alarm, time to detect) are in
 * lib/detect/evaluate.ts, which the Detector Tuning screen also uses.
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
 *
 * Outage forecast (lib/forecast)
 * ------------------------------
 * Finally a separate, longer run (same seed, 6 simulated hours) backtests
 * the Outage Forecast: do high-risk warnings come before real faults, how
 * early, how many are false, and is that any better than chance?
 * (Also on its own: npm run backtest.)
 */
import { EVAL_CONFIG, runEvaluation, scoreEpisodes, type StatusView } from "./evaluate";
import { defaultSettings } from "./settings";
import type { AnomalyEvent } from "./types";
import { IncidentEngine } from "@/lib/incidents/engine";
import { INCIDENT_CONFIG } from "@/lib/incidents/config";
import { TABLES_BY_ID } from "@/lib/sim/roster";
import { runForecastBacktest } from "@/lib/forecast/backtest";
import { formatBacktest } from "@/lib/forecast/backtestText";

// ---- Settings -----------------------------------------------------------------
const args = process.argv.slice(2);
const argValue = (name: string, fallback: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const SEED = argValue("seed", 42);
const HOURS = argValue("hours", 1);
const CATCH_GRACE_MS = EVAL_CONFIG.catchGraceMs;

/** The three methods compared, all from the same detector (default settings). */
const METHODS: { name: string; view: StatusView }[] = [
  { name: "Fixed thresholds", view: "limits" },
  { name: "Adaptive only", view: "adaptive" },
  { name: "Adaptive + limits", view: "final" },
];

// ---- Run the simulation (lib/detect/evaluate.ts) --------------------------------
const incidentEngine = new IncidentEngine();
/** Latest version of every anomaly event, by id. */
const rawEvents = new Map<string, AnomalyEvent>();

const run = runEvaluation({
  seed: SEED,
  hours: HOURS,
  settings: [defaultSettings()],
  // Feed the incident engine with the same detector output, second by second.
  onSecond: ([out]) => {
    for (const e of out.events) rawEvents.set(e.id, e);
    incidentEngine.ingest(out.frames, out.events);
  },
});
const { measureStart, measureEnd, allFaults, measuredFaults } = run;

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
for (const method of METHODS) {
  const r = scoreEpisodes(run, run.episodes[0][method.view]);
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

// ---- Outage forecast backtest ----------------------------------------------------------
console.log(formatBacktest(runForecastBacktest({ seed: SEED })));
console.log("");
