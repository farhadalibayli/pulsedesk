/**
 * Replay Lab scenarios: a list of planned faults to inject into a
 * deterministic simulation, plus the three built-in samples and saving
 * custom scenarios in localStorage (`pulsedesk.scenarios.v1`).
 */
import { studioLabel, TABLES, TABLES_BY_ID } from "@/lib/sim/roster";
import type { FaultKind } from "@/lib/sim/profiles";
import type { StudioId } from "@/lib/sim/types";

export type FaultTarget = { type: "table"; tableId: string } | { type: "studio"; studio: StudioId };

export interface ScenarioFault {
  id: string;
  target: FaultTarget;
  kind: FaultKind;
  /** Meaning depends on the kind; see SEVERITY_SPEC. */
  severity: number;
  /** Seconds after the scenario starts (T+0). */
  startSec: number;
  durationSec: number;
}

export interface Scenario {
  id: string;
  name: string;
  /** Built-in samples cannot be deleted or overwritten. */
  builtIn?: boolean;
  /** Seed for the simulation's normal noise: same seed, same replay. */
  seed: number;
  faults: ScenarioFault[];
}

export const FAULT_LABEL: Record<FaultKind, string> = {
  streamLag: "Stream lag",
  stalledRound: "Stalled round",
  errorBurst: "Error burst",
};

/** What "severity" means per fault kind (null: the kind has no severity). */
export const SEVERITY_SPEC: Record<
  FaultKind,
  { label: string; min: number; max: number; step: number; default: number; format: (v: number) => string } | null
> = {
  streamLag: { label: "Peak latency", min: 2, max: 12, step: 0.5, default: 5, format: (v) => `${v}x latency` },
  errorBurst: { label: "Error rate", min: 0.5, max: 3, step: 0.1, default: 1.5, format: (v) => `${v.toFixed(1)}x error rate` },
  stalledRound: null, // a stalled round simply stops; there is nothing to scale
};

export const LIMITS = {
  startSec: { min: 0, max: 900, step: 5 },
  durationSec: { min: 10, max: 300, step: 5 },
};

/** Scenario length shown in playback: until 2 minutes after the last fault ends (5-25 min). */
export function scenarioLengthSec(s: Scenario): number {
  const lastEnd = Math.max(0, ...s.faults.map((f) => f.startSec + f.durationSec));
  return Math.min(1500, Math.max(300, Math.ceil((lastEnd + 120) / 30) * 30));
}

/** "T+01:30". */
export function formatT(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `T+${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function targetLabel(t: FaultTarget): string {
  return t.type === "table" ? (TABLES_BY_ID[t.tableId]?.name ?? t.tableId) : `${studioLabel(t.studio)} (all 8 tables)`;
}

/** "Stream lag (5x normal) on Roulette 03 at T+01:00 for 75 s". */
export function describeFault(f: ScenarioFault): string {
  const spec = SEVERITY_SPEC[f.kind];
  const sev = spec ? ` (${spec.format(f.severity)})` : "";
  return `${FAULT_LABEL[f.kind]}${sev} on ${targetLabel(f.target)} at ${formatT(f.startSec)} for ${f.durationSec} s`;
}

export function newFaultId(): string {
  return `f-${Date.now().toString(36)}-${Math.round(Math.random() * 1e6).toString(36)}`;
}

// ---- Built-in samples ---------------------------------------------------------------

export const BUILT_IN_SCENARIOS: Scenario[] = [
  {
    id: "builtin-single-lag",
    name: "Single table stream lag",
    builtIn: true,
    seed: 11,
    faults: [
      { id: "b1", target: { type: "table", tableId: "roulette-03" }, kind: "streamLag", severity: 5, startSec: 60, durationSec: 75 },
    ],
  },
  {
    id: "builtin-stalled-roulette",
    name: "Stalled roulette round",
    builtIn: true,
    seed: 12,
    faults: [
      { id: "b2", target: { type: "table", tableId: "roulette-05" }, kind: "stalledRound", severity: 1, startSec: 60, durationSec: 150 },
    ],
  },
  {
    id: "builtin-studio-lag",
    name: "Studio-wide network lag",
    builtIn: true,
    seed: 13,
    faults: [
      { id: "b3", target: { type: "studio", studio: "B" }, kind: "streamLag", severity: 4, startSec: 60, durationSec: 90 },
    ],
  },
];

// ---- Custom scenarios in localStorage ---------------------------------------------------

const STORAGE_KEY = "pulsedesk.scenarios.v1";
const FAULT_KINDS: FaultKind[] = ["streamLag", "stalledRound", "errorBurst"];

const clamp = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

/** Validate one fault read from storage (returns null if unusable). */
function cleanFault(f: Partial<ScenarioFault> | undefined): ScenarioFault | null {
  if (!f || !f.target || !FAULT_KINDS.includes(f.kind as FaultKind)) return null;
  const t = f.target;
  const target: FaultTarget | null =
    t.type === "table" && TABLES_BY_ID[t.tableId]
      ? { type: "table", tableId: t.tableId }
      : t.type === "studio" && ["A", "B", "C"].includes(t.studio)
        ? { type: "studio", studio: t.studio }
        : null;
  if (!target) return null;
  const kind = f.kind as FaultKind;
  const spec = SEVERITY_SPEC[kind];
  return {
    id: typeof f.id === "string" ? f.id : newFaultId(),
    target,
    kind,
    severity: spec ? clamp(f.severity, spec.min, spec.max, spec.default) : 1,
    startSec: clamp(f.startSec, LIMITS.startSec.min, LIMITS.startSec.max, 60),
    durationSec: clamp(f.durationSec, LIMITS.durationSec.min, LIMITS.durationSec.max, 60),
  };
}

export function loadCustomScenarios(): Scenario[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as Partial<Scenario>[];
    if (!Array.isArray(list)) return [];
    return list
      .filter((s) => s && typeof s.id === "string" && typeof s.name === "string")
      .map((s) => ({
        id: s.id!,
        name: s.name!,
        seed: clamp(s.seed, 1, 1e9, 1),
        faults: (s.faults ?? []).map(cleanFault).filter((f): f is ScenarioFault => f !== null),
      }));
  } catch (err) {
    console.warn("PulseDesk: saved scenarios could not be read", err);
    return [];
  }
}

export function saveCustomScenarios(list: Scenario[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.filter((s) => !s.builtIn)));
  } catch (err) {
    console.warn("PulseDesk: could not save scenarios", err);
  }
}

/** The table ids one fault hits. */
export function faultTables(f: ScenarioFault): string[] {
  const target = f.target;
  return target.type === "table" ? [target.tableId] : TABLES.filter((t) => t.studio === target.studio).map((t) => t.id);
}

/** Every table a scenario touches, in floor order. */
export function scenarioTables(s: Scenario): string[] {
  const ids = new Set(s.faults.flatMap(faultTables));
  return TABLES.filter((t) => ids.has(t.id)).map((t) => t.id);
}
