"use client";

/**
 * Replay Lab screen.
 *
 * Layout:
 *   left   scenario picker (3 built-ins + saved ones) and the scenario
 *          builder: one row per fault (table or studio, type, severity,
 *          start time, duration); run / save / delete
 *   right  playback (play, pause, step, speed 1x/5x/20x, scrubber with
 *          event ticks), live status of the affected tables, charts with
 *          detector markers, event log; results bar chart (time to detect:
 *          adaptive vs fixed thresholds vs 15-minute polling); export report
 *
 * The scenario runs in the lab Web Worker on a deterministic simulation
 * (lib/lab/replay.ts) using the ACTIVE detection profiles. Playback then
 * simply moves a playhead through the precomputed result.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { METRICS } from "@/lib/detect/metrics";
import { getLabClient } from "@/lib/lab/client";
import type { ReplayMarker, ReplayResult } from "@/lib/lab/replay";
import { buildReplayReport, downloadText } from "@/lib/lab/report";
import {
  BUILT_IN_SCENARIOS,
  FAULT_LABEL,
  formatT,
  LIMITS,
  loadCustomScenarios,
  newFaultId,
  saveCustomScenarios,
  SEVERITY_SPEC,
  type FaultTarget,
  type Scenario,
  type ScenarioFault,
} from "@/lib/lab/scenarios";
import type { FaultKind } from "@/lib/sim/profiles";
import { GAME_TYPES, gameLabel, STUDIOS, studioLabel, TABLES, TABLES_BY_ID } from "@/lib/sim/roster";
import type { StudioId } from "@/lib/sim/types";
import { useProfiles } from "@/lib/telemetry/TelemetryProvider";
import { Panel } from "./Panel";
import { MARKER_STYLE, mmss, ReplayChart } from "./ReplayChart";
import { Segmented } from "./Segmented";
import { StatusBadge } from "./StatusBadge";

const SPEEDS = [1, 5, 20] as const;
type Speed = (typeof SPEEDS)[number];
const MAX_FAULTS = 6;
const FAULT_KINDS: FaultKind[] = ["streamLag", "stalledRound", "errorBurst"];

const clone = (s: Scenario): Scenario => JSON.parse(JSON.stringify(s)) as Scenario;

export function ReplayLab() {
  const { profileStore } = useProfiles();
  const [custom, setCustom] = useState<Scenario[]>([]);
  const [draft, setDraft] = useState<Scenario>(() => clone(BUILT_IN_SCENARIOS[0]));
  const [result, setResult] = useState<ReplayResult | null>(null);
  const [resultKey, setResultKey] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Saved scenarios live in localStorage: read them once in the browser.
  useEffect(() => setCustom(loadCustomScenarios()), []);

  const all = [...BUILT_IN_SCENARIOS, ...custom];
  const source = all.find((s) => s.id === draft.id);
  const dirty = !source || JSON.stringify(source) !== JSON.stringify(draft);
  const stale = result !== null && resultKey !== JSON.stringify(draft);

  const run = useCallback(
    async (scenario: Scenario) => {
      setRunning(true);
      setError(null);
      try {
        // Child effects run before the provider's, so make sure saved profiles are loaded (idempotent).
        profileStore.load();
        const r = await getLabClient().replay({ scenario, settings: profileStore.activeSettings() });
        setResult(r);
        setResultKey(JSON.stringify(scenario));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setRunning(false);
      }
    },
    [profileStore],
  );

  const pick = (s: Scenario) => {
    setDraft(clone(s));
    void run(s);
  };

  const save = () => {
    // Built-ins are read-only: saving one creates a custom copy.
    const toSave: Scenario = draft.builtIn || !source
      ? { ...clone(draft), id: `s-${Date.now().toString(36)}`, builtIn: undefined, name: draft.builtIn ? `${draft.name} (copy)` : draft.name }
      : clone(draft);
    const next = custom.some((s) => s.id === toSave.id) ? custom.map((s) => (s.id === toSave.id ? toSave : s)) : [...custom, toSave];
    setCustom(next);
    saveCustomScenarios(next);
    setDraft(toSave);
    setResultKey(JSON.stringify(toSave)); // same faults: the result still applies
  };

  const remove = () => {
    const next = custom.filter((s) => s.id !== draft.id);
    setCustom(next);
    saveCustomScenarios(next);
    pick(BUILT_IN_SCENARIOS[0]);
  };

  // Run the first built-in once on arrival so the screen is not empty.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run(BUILT_IN_SCENARIOS[0]);
  }, [run]);

  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <h1 className="text-[16px] font-semibold tracking-tight">Replay Lab</h1>
        <p className="max-w-3xl text-[12px] text-muted">
          Build a fault scenario, run it on a deterministic simulation and watch when each detection method notices.
          Uses the live detector&apos;s active profiles (
          {GAME_TYPES.map((g) => `${gameLabel(g)}: ${profileStore.activeName(g)}`).join(" · ")},{" "}
          <Link href="/tuning" className="text-accent hover:underline">
            change
          </Link>
          ).
        </p>
      </div>

      <div className="grid gap-4 xl:grid-cols-[400px_minmax(0,1fr)]">
        {/* ---- Builder ---- */}
        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Scenarios">
            <ul className="flex flex-col">
              {all.map((s) => (
                <li key={s.id} className="border-b border-line last:border-b-0">
                  <button
                    type="button"
                    onClick={() => pick(s)}
                    aria-current={s.id === draft.id ? "true" : undefined}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[12px] hover:bg-panel-2 ${
                      s.id === draft.id ? "bg-panel-2 shadow-[inset_2px_0_0_var(--color-accent)]" : ""
                    }`}
                  >
                    <span className="truncate text-text">{s.name}</span>
                    <span className="shrink-0 text-[10px] uppercase tracking-wider text-faint">
                      {s.builtIn ? "sample" : "saved"} · {s.faults.length} fault{s.faults.length === 1 ? "" : "s"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Panel>

          <ScenarioBuilder
            draft={draft}
            onChange={setDraft}
            dirty={dirty}
            running={running}
            onRun={() => run(draft)}
            onSave={save}
            onDelete={!draft.builtIn && source ? remove : undefined}
          />
        </div>

        {/* ---- Playback + results ---- */}
        <div className="flex min-w-0 flex-col gap-4">
          {error && <p className="border border-crit/40 bg-crit/10 px-3 py-2 text-[12px] text-crit">Replay failed: {error}</p>}
          {stale && (
            <p className="border border-warn/40 bg-warn/10 px-3 py-1.5 text-[12px] text-warn">
              The scenario changed since this replay. Press “Run scenario” to replay it.
            </p>
          )}
          {result ? (
            <Playback key={resultKey} result={result} profileNames={GAME_TYPES.map((g) => `${gameLabel(g)}: ${profileStore.activeName(g)}`).join(", ")} />
          ) : (
            <Panel title="Playback">
              <p className="px-3 py-10 text-center text-[12px] text-faint">{running ? "Simulating…" : "Run a scenario to replay it."}</p>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

// ---- Scenario builder --------------------------------------------------------------------

function ScenarioBuilder({
  draft,
  onChange,
  dirty,
  running,
  onRun,
  onSave,
  onDelete,
}: {
  draft: Scenario;
  onChange: (s: Scenario) => void;
  dirty: boolean;
  running: boolean;
  onRun: () => void;
  onSave: () => void;
  onDelete?: () => void;
}) {
  const btn = "h-7 rounded-sm border px-2.5 text-[12px] disabled:cursor-not-allowed disabled:opacity-40";
  const setFault = (id: string, patch: Partial<ScenarioFault>) =>
    onChange({ ...draft, faults: draft.faults.map((f) => (f.id === id ? { ...f, ...patch } : f)) });
  const addFault = () =>
    onChange({
      ...draft,
      faults: [
        ...draft.faults,
        {
          id: newFaultId(),
          target: { type: "table", tableId: "blackjack-02" },
          kind: "errorBurst",
          severity: SEVERITY_SPEC.errorBurst!.default,
          startSec: 120,
          durationSec: 40,
        },
      ],
    });

  return (
    <Panel
      title={draft.builtIn ? "Scenario (sample, read-only: save makes a copy)" : "Scenario"}
      right={dirty ? <span className="text-[11px] text-warn">unsaved</span> : undefined}
    >
      <div className="flex flex-col gap-3 px-3 py-3">
        <div className="flex gap-2">
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-[10px] uppercase tracking-wider text-faint">
            Name
            <input
              name="scenario-name"
              value={draft.name}
              onChange={(e) => onChange({ ...draft, name: e.target.value })}
              maxLength={60}
              className="h-7 rounded-sm border border-line bg-panel-2 px-2 text-[12px] normal-case tracking-normal text-text focus:border-accent/60 focus:outline-none"
            />
          </label>
          <label className="flex w-20 flex-col gap-1 text-[10px] uppercase tracking-wider text-faint" title="Same seed = same background noise, so replays are repeatable">
            Seed
            <input
              name="scenario-seed"
              type="number"
              min={1}
              value={draft.seed}
              onChange={(e) => onChange({ ...draft, seed: Math.max(1, Math.round(Number(e.target.value) || 1)) })}
              className="num h-7 rounded-sm border border-line bg-panel-2 px-2 text-[12px] text-text focus:border-accent/60 focus:outline-none"
            />
          </label>
        </div>

        <ol className="flex flex-col gap-2">
          {draft.faults.map((f, i) => (
            <FaultEditor
              key={f.id}
              index={i}
              fault={f}
              onChange={(patch) => setFault(f.id, patch)}
              onRemove={draft.faults.length > 1 ? () => onChange({ ...draft, faults: draft.faults.filter((x) => x.id !== f.id) }) : undefined}
            />
          ))}
        </ol>
        <button type="button" onClick={addFault} disabled={draft.faults.length >= MAX_FAULTS} className={`${btn} self-start border-dashed border-line-strong text-muted hover:text-text`}>
          + Add fault
        </button>

        <div className="flex flex-wrap gap-2 border-t border-line pt-3">
          <button type="button" onClick={onRun} disabled={running} className={`${btn} border-accent/60 bg-accent/15 font-medium text-text hover:bg-accent/25`}>
            {running ? "Running…" : "Run scenario"}
          </button>
          <button type="button" onClick={onSave} disabled={!draft.name.trim()} className={`${btn} border-line-strong bg-panel-2 text-text hover:border-accent/60`}>
            {draft.builtIn ? "Save as my scenario" : "Save scenario"}
          </button>
          {onDelete && (
            <button type="button" onClick={onDelete} className={`${btn} ml-auto border-crit/40 text-crit hover:bg-crit/10`}>
              Delete
            </button>
          )}
        </div>
      </div>
    </Panel>
  );
}

function FaultEditor({
  index,
  fault,
  onChange,
  onRemove,
}: {
  index: number;
  fault: ScenarioFault;
  onChange: (patch: Partial<ScenarioFault>) => void;
  onRemove?: () => void;
}) {
  const spec = SEVERITY_SPEC[fault.kind];
  const select = "h-7 min-w-0 rounded-sm border border-line-strong bg-panel-2 px-1.5 text-[12px] text-text";
  const targetValue = fault.target.type === "table" ? `t:${fault.target.tableId}` : `s:${fault.target.studio}`;

  return (
    <li className="border border-line bg-bg/40 px-2.5 py-2">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[10px] uppercase tracking-wider text-faint">Fault {index + 1}</span>
        {onRemove && (
          <button type="button" onClick={onRemove} className="text-[11px] text-faint hover:text-crit" aria-label={`Remove fault ${index + 1}`}>
            Remove
          </button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <select
          name="fault-target"
          aria-label="Target"
          value={targetValue}
          onChange={(e) => {
            const [kind, id] = e.target.value.split(":");
            const target: FaultTarget = kind === "t" ? { type: "table", tableId: id } : { type: "studio", studio: id as StudioId };
            onChange({ target });
          }}
          className={select}
        >
          <optgroup label="Whole studio">
            {STUDIOS.map((s) => (
              <option key={s} value={`s:${s}`}>
                {studioLabel(s)} (all 8 tables)
              </option>
            ))}
          </optgroup>
          {STUDIOS.map((s) => (
            <optgroup key={s} label={`${studioLabel(s)} tables`}>
              {TABLES.filter((t) => t.studio === s).map((t) => (
                <option key={t.id} value={`t:${t.id}`}>
                  {t.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <select
          name="fault-type"
          aria-label="Fault type"
          value={fault.kind}
          onChange={(e) => {
            const kind = e.target.value as FaultKind;
            onChange({ kind, severity: SEVERITY_SPEC[kind]?.default ?? 1 });
          }}
          className={select}
        >
          {FAULT_KINDS.map((k) => (
            <option key={k} value={k}>
              {FAULT_LABEL[k]}
            </option>
          ))}
        </select>
      </div>
      <div className="mt-2 flex flex-col gap-1.5">
        {spec ? (
          <RangeRow
            label="Severity"
            value={fault.severity}
            min={spec.min}
            max={spec.max}
            step={spec.step}
            display={spec.format(fault.severity)}
            onChange={(v) => onChange({ severity: v })}
          />
        ) : (
          <p className="text-[11px] text-faint">Severity: n/a (the round simply stops until the fault ends)</p>
        )}
        <RangeRow
          label="Starts"
          value={fault.startSec}
          min={LIMITS.startSec.min}
          max={LIMITS.startSec.max}
          step={LIMITS.startSec.step}
          display={formatT(fault.startSec)}
          onChange={(v) => onChange({ startSec: v })}
        />
        <RangeRow
          label="Duration"
          value={fault.durationSec}
          min={LIMITS.durationSec.min}
          max={LIMITS.durationSec.max}
          step={LIMITS.durationSec.step}
          display={`${fault.durationSec} s`}
          onChange={(v) => onChange({ durationSec: v })}
        />
      </div>
    </li>
  );
}

function RangeRow(props: { label: string; value: number; min: number; max: number; step: number; display: string; onChange: (v: number) => void }) {
  return (
    <label className="grid grid-cols-[58px_minmax(0,1fr)_118px] items-center gap-2 text-[11px] text-faint">
      {props.label}
      <input
        name={props.label}
        aria-label={props.label}
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        className="min-w-0 accent-[var(--color-accent)]"
      />
      <span className="num truncate text-right text-text">{props.display}</span>
    </label>
  );
}

// ---- Playback ---------------------------------------------------------------------------

function Playback({ result, profileNames }: { result: ReplayResult; profileNames: string }) {
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<Speed>(5);
  const length = result.lengthSec;

  // Animation loop: advance the playhead by real time x speed.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setCursor((c) => {
        const next = Math.min(length, c + dt * speed);
        if (next >= length) setPlaying(false);
        return next;
      });
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, length]);

  const togglePlay = () => {
    if (!playing && cursor >= length) setCursor(0);
    setPlaying((p) => !p);
  };
  const stepBy = (d: number) => {
    setPlaying(false);
    setCursor((c) => Math.max(0, Math.min(length, Math.round(c) + d)));
  };

  const faultsShaded = result.faults.map((f) => ({ start: f.startSec, end: f.endSec }));
  const chartMarkers = useMemo(() => result.markers.filter((m) => m.kind in MARKER_STYLE), [result]);
  const t = Math.floor(cursor);
  const past = result.markers.filter((m) => m.t <= cursor);
  const lines = useMemo(
    () => Object.fromEntries(result.metrics.map((m) => [m, result.tables.map((id) => result.series[id][m].value)])),
    [result],
  );

  const exportReport = () => {
    const slug = result.scenario.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "scenario";
    downloadText(`pulsedesk-replay-${slug}.md`, buildReplayReport(result, profileNames));
  };

  return (
    <>
      <Panel
        title={`Playback · ${result.scenario.name}`}
        right={
          <button type="button" onClick={exportReport} className="h-6 rounded-sm border border-line-strong bg-panel-2 px-2 text-[11px] text-text hover:border-accent/60">
            Export report (.md)
          </button>
        }
      >
        <div className="flex flex-col gap-3 px-3 py-3">
          {/* Controls */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex overflow-hidden rounded-sm border border-line-strong">
              <CtlButton label="Step back 1 s" onClick={() => stepBy(-1)}>
                ⏮
              </CtlButton>
              <CtlButton label={playing ? "Pause" : "Play"} onClick={togglePlay} wide>
                {playing ? "❚❚ Pause" : "▶ Play"}
              </CtlButton>
              <CtlButton label="Step forward 1 s" onClick={() => stepBy(1)}>
                ⏭
              </CtlButton>
            </div>
            <Segmented label="Speed" options={SPEEDS.map((s) => ({ value: s, label: `${s}x` }))} value={speed} onChange={setSpeed} />
            <span className="num ml-auto text-[13px]">
              T+{mmss(cursor)} <span className="text-faint">/ {mmss(length)}</span>
            </span>
          </div>

          {/* Scrubber with event ticks */}
          <div className="relative pt-3">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-3" aria-hidden="true">
              {result.faults.map((f) => (
                <span
                  key={f.faultId}
                  className="absolute top-1 h-1.5 bg-warn/40"
                  style={{ left: `${(f.startSec / length) * 100}%`, width: `${((f.endSec - f.startSec) / length) * 100}%` }}
                />
              ))}
              {chartMarkers.map((m, i) => (
                <span
                  key={i}
                  className="absolute top-0 h-3 w-px"
                  style={{ left: `${(m.t / length) * 100}%`, background: MARKER_STYLE[m.kind as keyof typeof MARKER_STYLE].color }}
                />
              ))}
            </div>
            <input
              name="timeline"
              type="range"
              aria-label="Timeline"
              min={0}
              max={length}
              step={1}
              value={Math.round(cursor)}
              onChange={(e) => {
                setPlaying(false);
                setCursor(Number(e.target.value));
              }}
              className="w-full accent-[var(--color-accent)]"
            />
          </div>
          <MarkerLegend />

          {/* Affected tables right now */}
          <div className="flex flex-wrap gap-1.5">
            {result.tables.map((id) => (
              <Link
                key={id}
                href={`/tables/${id}`}
                className="flex items-center gap-2 border border-line bg-panel-2 px-2 py-1 text-[11px] hover:border-accent/50"
                title="Open the live Table Detail (live data, not this replay)"
              >
                {TABLES_BY_ID[id]?.name ?? id}
                <StatusBadge status={result.status[id][Math.min(t, result.status[id].length - 1)] ?? "healthy"} />
              </Link>
            ))}
          </div>
        </div>
      </Panel>

      <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-2">
          {result.metrics.map((m) => (
            <ReplayChart
              key={m}
              meta={METRICS[m]}
              lengthSec={length}
              lines={lines[m]}
              expected={result.tables.length === 1 ? result.series[result.tables[0]][m].expected : null}
              faults={faultsShaded}
              markers={chartMarkers}
              cursor={cursor}
            />
          ))}
          <p className="px-1 text-[11px] text-faint">
            Amber columns = fault active. {result.tables.length > 1 ? "One line per affected table." : "Dashed = adaptive baseline."}
          </p>
        </div>
        <EventLog markers={past} total={result.markers.length} />
      </div>

      <Results result={result} />
    </>
  );
}

function CtlButton({ label, onClick, children, wide }: { label: string; onClick: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`h-7 border-r border-line-strong bg-panel-2 text-[12px] text-text last:border-r-0 hover:bg-panel ${wide ? "w-20" : "w-8"}`}
    >
      {children}
    </button>
  );
}

function MarkerLegend() {
  return (
    <div className="flex flex-wrap gap-4 text-[11px] text-faint">
      <span className="flex items-center gap-1.5">
        <span className="h-2 w-4 bg-warn/40" /> Fault active
      </span>
      {(
        [
          ["adaptive", "Adaptive fired"],
          ["fixed", "Fixed thresholds fired"],
          ["incident", "Incident opened"],
        ] as const
      ).map(([k, label]) => (
        <span key={k} className="flex items-center gap-1.5">
          <span className="font-mono text-[10px]" style={{ color: MARKER_STYLE[k].color }}>
            {MARKER_STYLE[k].tag}
          </span>
          <span className="h-3 w-px" style={{ background: MARKER_STYLE[k].color }} />
          {label}
        </span>
      ))}
    </div>
  );
}

const LOG_DOT: Record<ReplayMarker["kind"], string> = {
  "fault-start": "bg-warn",
  "fault-end": "bg-faint",
  adaptive: "bg-[#338ced]",
  fixed: "bg-[#e76624]",
  incident: "bg-text",
  grouped: "bg-text",
};

function EventLog({ markers, total }: { markers: ReplayMarker[]; total: number }) {
  return (
    <Panel title="Event log" right={<span className="num text-[11px] text-faint">{markers.length} / {total}</span>}>
      {markers.length === 0 ? (
        <p className="px-3 py-6 text-center text-[12px] text-faint">Nothing yet. Events appear as the playhead passes them.</p>
      ) : (
        <ol className="max-h-[460px] overflow-y-auto">
          {[...markers].reverse().map((m, i) => (
            <li key={i} className="flex gap-2.5 border-b border-line px-3 py-1.5 last:border-b-0">
              <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${LOG_DOT[m.kind]}`} aria-hidden="true" />
              <div className="min-w-0">
                <div className="num text-[11px] text-faint">{formatT(m.t)}</div>
                <p className="text-[12px] text-muted">{m.text}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

// ---- Results ----------------------------------------------------------------------------

/** "6 min 40 s" / "45 s". */
function span(sec: number): string {
  const s = Math.round(sec);
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
}

function Results({ result }: { result: ReplayResult }) {
  // One shared scale for every bar, so faults can be compared too.
  const max = Math.max(
    30,
    ...result.faults.flatMap((f) => [
      f.adaptiveSec ?? 0,
      f.fixedSec ?? 0,
      f.polling.probability >= 0.5 ? (f.polling.expectedSec ?? 0) : 0,
    ]),
  );
  return (
    <Panel title="Results · time to detect" right={<span className="text-[11px] text-faint">shorter is better · shared scale</span>}>
      <div className="flex flex-col gap-4 px-3 py-3">
        {result.faults.map((f) => (
          <div key={f.faultId} className="flex flex-col gap-1.5">
            <p className="text-[12px] text-text">{f.label}</p>
            <Bar label="Adaptive" sec={f.adaptiveSec} max={max} color="bg-accent" />
            <Bar label="Fixed thresholds" sec={f.fixedSec} max={max} color="bg-muted" />
            {/* Polling: a bar only if most check times catch the fault; otherwise it is usually missed. */}
            <Bar
              label="15-min polling"
              sec={f.polling.probability >= 0.5 ? f.polling.expectedSec : null}
              missedLabel={f.polling.expectedSec === null ? "missed" : "usually missed"}
              max={max}
              color="bg-faint"
              note={
                f.polling.expectedSec === null
                  ? "no check time catches it: the fault is over before any 15-min check sees it"
                  : `${Math.round(f.polling.probability * 100)}% chance a check catches it${
                      f.polling.probability >= 0.5 ? "" : ` (then after ~${span(f.polling.expectedSec)})`
                    }`
              }
            />
          </div>
        ))}
        {result.incidents.length > 0 && (
          <div className="border-t border-line pt-3 text-[12px]">
            <div className="mb-1 text-[10px] uppercase tracking-wider text-faint">Incidents opened</div>
            <ul className="flex flex-col gap-0.5 text-muted">
              {result.incidents.map((i) => (
                <li key={i.id}>
                  <span className="num text-faint">{formatT(i.openedSec)}</span> <span className="num text-text">{i.id}</span>{" "}
                  {i.mergedInto ? (
                    <>merged into {i.mergedInto} (studio-wide grouping)</>
                  ) : (
                    <>
                      {i.severity} · {i.scope === "studio" ? "studio-wide" : "single table"} · {i.title}
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-[11px] leading-relaxed text-faint">
          A method detects a fault when any of its tables is flagged between the fault&apos;s start and 30 s after its end.
          15-min polling looks at the fixed thresholds once every 15 minutes; when that check lands is luck, so every
          possible check time is tried.
        </p>
      </div>
    </Panel>
  );
}

function Bar({
  label,
  sec,
  max,
  color,
  note,
  missedLabel = "missed",
}: {
  label: string;
  sec: number | null;
  max: number;
  color: string;
  note?: string;
  missedLabel?: string;
}) {
  return (
    <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2 text-[11px]">
      <span className="text-muted">{label}</span>
      <div className="flex min-w-0 items-center gap-2">
        {sec === null ? (
          <span className="flex h-4 shrink-0 items-center border border-dashed border-line-strong px-2 text-faint">{missedLabel}</span>
        ) : (
          <>
            <span className={`h-4 shrink-0 rounded-r-sm ${color}`} style={{ width: `max(3px, ${(sec / max) * 70}%)` }} />
            <span className="num shrink-0 text-text">{span(sec)}</span>
          </>
        )}
        {note && <span className="truncate text-faint">{note}</span>}
      </div>
    </div>
  );
}
