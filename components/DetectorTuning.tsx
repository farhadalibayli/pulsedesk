"use client";

/**
 * Detector Tuning screen.
 *
 * Layout:
 *   header        which profile the live detector uses, per game type
 *   left column   game type tabs; per metric: sensitivity, sustain rule and
 *                 baseline speed sliders; profile bar (activate, save, delete,
 *                 reset to defaults)
 *   right column  "Evaluate": runs the self-test engine in a Web Worker on a
 *                 fixed seed and compares current settings, defaults and fixed
 *                 thresholds; trade-off chart (sensitivity vs false alarms
 *                 and missed faults)
 *
 * Editing model: the sliders show the ACTIVE profile of each game type until
 * you move one; from then on that game type has unsaved edits (marked).
 * "Save as profile" stores the edits under a name and makes them active, so
 * the live detector uses them right away. Activating another profile or
 * "Reset to defaults" discards the edits for that game type.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { METRICS } from "@/lib/detect/metrics";
import {
  cloneSettings,
  defaultGameSettings,
  sameGameSettings,
  sameMetricSettings,
  SETTING_RANGES,
  type DetectionSettings,
  type GameSettings,
  type MetricSettings,
} from "@/lib/detect/settings";
import { METRIC_KEYS, type MetricKey } from "@/lib/detect/types";
import { getLabClient } from "@/lib/lab/client";
import type { EvaluateResult } from "@/lib/lab/evaluateJob";
import { GAME_TYPES, gameLabel } from "@/lib/sim/roster";
import type { GameType } from "@/lib/sim/types";
import { useProfiles } from "@/lib/telemetry/TelemetryProvider";
import { Panel } from "./Panel";
import { Segmented } from "./Segmented";
import { TradeoffChart } from "./TradeoffChart";

/** Fixed seed for evaluations, so results are comparable between runs. */
const EVAL_SEED = 42;
/** Sensitivity values tried for the trade-off chart. */
const SWEEP_VALUES = [2, 2.5, 3, 4, 5, 6, 8, 10, 12];

type Edits = Partial<Record<GameType, GameSettings>>;

export function DetectorTuning() {
  const { profileStore, version } = useProfiles();
  const [game, setGame] = useState<GameType>("roulette");
  const [edits, setEdits] = useState<Edits>({});
  const [chartMetric, setChartMetric] = useState<MetricKey>("videoLatencyMs");

  // What the sliders show: unsaved edits, otherwise the active profile.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` is the change signal
  const active = useMemo(() => profileStore.activeSettings(), [profileStore, version]);
  const draft: DetectionSettings = useMemo(() => {
    const out = cloneSettings(active);
    for (const g of GAME_TYPES) if (edits[g]) out[g] = edits[g]!;
    return out;
  }, [active, edits]);
  const dirty = (g: GameType) => edits[g] !== undefined && !sameGameSettings(edits[g]!, active[g]);

  const updateMetric = (metric: MetricKey, patch: Partial<MetricSettings>) => {
    const next = cloneSettings(draft[game]);
    next[metric] = { ...next[metric], ...patch };
    // Keep "count of window" valid.
    next[metric].sustainCount = Math.min(next[metric].sustainCount, next[metric].sustainWindow);
    setEdits((e) => ({ ...e, [game]: next }));
  };
  const dropEdits = (g: GameType) =>
    setEdits((e) => {
      const copy = { ...e };
      delete copy[g];
      return copy;
    });

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[16px] font-semibold tracking-tight">Detector Tuning</h1>
          <p className="max-w-3xl text-[12px] text-muted">
            Sensitivity, sustain rule and baseline speed per game type and metric. Saved profiles apply to the live
            detector immediately; Evaluate replays a fixed simulated period to show what a change would do.
          </p>
        </div>
        <div className="flex items-center gap-3 border border-line bg-panel px-3 py-1.5 text-[12px]">
          <span className="text-[10px] uppercase tracking-wider text-faint">Live detector uses</span>
          {GAME_TYPES.map((g) => (
            <span key={g} className="text-muted">
              {gameLabel(g)}: <span className="text-text">{profileStore.activeName(g)}</span>
            </span>
          ))}
        </div>
      </div>

      <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* ---- Settings ---- */}
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented
              label="Game type"
              options={GAME_TYPES.map((g) => ({
                value: g,
                label: (
                  <span className="flex items-center gap-1.5">
                    {gameLabel(g)}
                    {dirty(g) && <span className="h-1.5 w-1.5 rounded-full bg-warn" aria-label="unsaved changes" />}
                  </span>
                ),
              }))}
              value={game}
              onChange={setGame}
            />
          </div>

          <SettingsTable
            settings={draft[game]}
            onChange={updateMetric}
            chartMetric={chartMetric}
            onChartMetric={setChartMetric}
          />

          <ProfileBar
            game={game}
            draft={draft[game]}
            dirty={dirty(game)}
            onDiscard={() => dropEdits(game)}
          />
        </div>

        {/* ---- Evaluate ---- */}
        <EvaluatePanel draft={draft} game={game} chartMetric={chartMetric} />
      </div>
    </div>
  );
}

// ---- Settings table -------------------------------------------------------------------

/** Alpha slider works on a log scale (0..1000 steps between min and max). */
const LOG_MIN = Math.log10(SETTING_RANGES.alpha.min);
const LOG_MAX = Math.log10(SETTING_RANGES.alpha.max);
const alphaToSlider = (a: number) => Math.round(((Math.log10(a) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * 1000);
const sliderToAlpha = (v: number) => Number((10 ** (LOG_MIN + (v / 1000) * (LOG_MAX - LOG_MIN))).toPrecision(2));

/** 100 -> "1 min 40 s", 45 -> "45 s". */
function memory(alpha: number): string {
  const s = Math.round(1 / alpha);
  return s >= 60 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}` : `${s} s`;
}

function SettingsTable({
  settings,
  onChange,
  chartMetric,
  onChartMetric,
}: {
  settings: GameSettings;
  onChange: (metric: MetricKey, patch: Partial<MetricSettings>) => void;
  chartMetric: MetricKey;
  onChartMetric: (m: MetricKey) => void;
}) {
  const defaults = defaultGameSettings();
  const r = SETTING_RANGES;
  return (
    <Panel title="Settings" right={<span className="text-[11px] text-faint">● differs from default (config.ts)</span>}>
      <div className="grid grid-cols-[150px_repeat(3,minmax(0,1fr))] text-[12px]">
        <div className="border-b border-line px-3 py-1.5 text-[10px] uppercase tracking-wider text-faint">Metric</div>
        <ColHead title="Sensitivity" hint="sd from normal that counts as abnormal; lower = more sensitive" />
        <ColHead title="Sustain rule" hint="abnormal seconds needed, out of a window" />
        <ColHead title="Baseline speed" hint="EWMA alpha: how fast 'normal' adapts" />

        {METRIC_KEYS.map((key) => {
          const s = settings[key];
          const d = defaults[key];
          const changed = !sameMetricSettings(s, d);
          return (
            <div key={key} className="contents">
              <div className="flex flex-col justify-center gap-1 border-b border-line px-3 py-2">
                <span className="flex items-center gap-1.5 text-text">
                  {METRICS[key].label}
                  {changed && <span className="text-warn" title="Differs from default">●</span>}
                </span>
                <label className="flex items-center gap-1.5 text-[11px] text-faint">
                  <input
                    type="radio"
                    name="chart-metric"
                    checked={chartMetric === key}
                    onChange={() => onChartMetric(key)}
                    className="accent-[var(--color-accent)]"
                  />
                  chart this metric
                </label>
              </div>
              <SliderCell
                label={`${METRICS[key].label} sensitivity`}
                value={s.zFlag}
                min={r.zFlag.min}
                max={r.zFlag.max}
                step={r.zFlag.step}
                display={`${s.zFlag.toFixed(1)} σ`}
                sub={`default ${d.zFlag} σ`}
                isDefault={s.zFlag === d.zFlag}
                onChange={(v) => onChange(key, { zFlag: v })}
              />
              <div className="flex flex-col gap-1 border-b border-l border-line px-3 py-2">
                <div className="flex flex-col">
                  <span className={`num ${s.sustainCount === d.sustainCount && s.sustainWindow === d.sustainWindow ? "text-text" : "text-warn"}`}>
                    {s.sustainCount} of {s.sustainWindow} s
                  </span>
                  <span className="text-[10px] leading-tight text-faint">
                    default {d.sustainCount} of {d.sustainWindow}
                  </span>
                </div>
                <MiniSlider
                  label={`${METRICS[key].label} sustain count`}
                  prefix="count"
                  value={s.sustainCount}
                  min={1}
                  max={s.sustainWindow}
                  step={1}
                  onChange={(v) => onChange(key, { sustainCount: v })}
                />
                <MiniSlider
                  label={`${METRICS[key].label} sustain window`}
                  prefix="window"
                  value={s.sustainWindow}
                  min={r.sustainWindow.min}
                  max={r.sustainWindow.max}
                  step={1}
                  onChange={(v) => onChange(key, { sustainWindow: v })}
                />
              </div>
              <SliderCell
                label={`${METRICS[key].label} baseline speed`}
                value={alphaToSlider(s.alpha)}
                min={0}
                max={1000}
                step={1}
                display={`α ${s.alpha.toPrecision(2)}`}
                sub={`memory ~${memory(s.alpha)} · default ${d.alpha}`}
                isDefault={s.alpha === d.alpha}
                onChange={(v) => onChange(key, { alpha: sliderToAlpha(v) })}
              />
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

function ColHead({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="border-b border-l border-line px-3 py-1.5">
      <div className="text-[10px] uppercase tracking-wider text-faint">{title}</div>
      <div className="text-[10px] leading-tight text-faint/80">{hint}</div>
    </div>
  );
}

function SliderCell(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  sub: string;
  isDefault: boolean;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex flex-col justify-center gap-1 border-b border-l border-line px-3 py-2">
      <div className="flex flex-col">
        <span className={`num ${props.isDefault ? "text-text" : "text-warn"}`}>{props.display}</span>
        <span className="text-[10px] leading-tight text-faint">{props.sub}</span>
      </div>
      <input
        name={props.label}
        type="range"
        aria-label={props.label}
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        className="w-full accent-[var(--color-accent)]"
      />
    </div>
  );
}

function MiniSlider(props: {
  label: string;
  prefix: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-[10px] text-faint">
      <span className="w-10">{props.prefix}</span>
      <input
        name={props.label}
        type="range"
        aria-label={props.label}
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        className="min-w-0 flex-1 accent-[var(--color-accent)]"
      />
    </label>
  );
}

// ---- Profiles -------------------------------------------------------------------------

function ProfileBar({
  game,
  draft,
  dirty,
  onDiscard,
}: {
  game: GameType;
  draft: GameSettings;
  dirty: boolean;
  onDiscard: () => void;
}) {
  const { profileStore } = useProfiles();
  const profiles = profileStore.list(game);
  const activeId = profileStore.activeId(game);
  const [name, setName] = useState("");
  const btn = "h-7 rounded-sm border px-2.5 text-[12px] disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <Panel
      title={`${gameLabel(game)} profiles`}
      right={
        dirty ? (
          <span className="text-[11px] text-warn">Unsaved changes: the live detector still uses “{profileStore.activeName(game)}”</span>
        ) : (
          <span className="text-[11px] text-faint">Live: {profileStore.activeName(game)}</span>
        )
      }
    >
      <div className="flex flex-col gap-3 px-3 py-3">
        <ul className="flex flex-wrap gap-1.5" aria-label="Saved profiles">
          {[{ id: null as string | null, name: "Default" }, ...profiles].map((p) => {
            const isActive = activeId === p.id;
            return (
              <li key={p.id ?? "default"} className="flex items-center">
                <button
                  type="button"
                  onClick={() => {
                    profileStore.activate(game, p.id);
                    onDiscard();
                  }}
                  aria-pressed={isActive}
                  title={isActive ? "Active: the live detector uses this profile" : "Make active (live detector switches now)"}
                  className={`h-7 rounded-l-sm border px-2.5 text-[12px] ${
                    isActive ? "border-accent/60 bg-accent/15 text-text" : "border-line-strong bg-panel-2 text-muted hover:text-text"
                  } ${p.id ? "" : "rounded-r-sm"}`}
                >
                  {isActive && <span className="mr-1 text-accent">●</span>}
                  {p.name}
                </button>
                {p.id && (
                  <button
                    type="button"
                    onClick={() => profileStore.remove(p.id!)}
                    aria-label={`Delete profile ${p.name}`}
                    className="h-7 rounded-r-sm border border-l-0 border-line-strong bg-panel-2 px-1.5 text-[11px] text-faint hover:text-crit"
                  >
                    ✕
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            profileStore.save(game, name, draft);
            onDiscard();
            setName("");
          }}
        >
          <input
            name="profile-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={`Profile name, e.g. "Strict ${gameLabel(game).toLowerCase()}"`}
            aria-label="Profile name"
            maxLength={40}
            className="h-7 min-w-[220px] flex-1 rounded-sm border border-line bg-panel-2 px-2 text-[12px] text-text placeholder:text-faint focus:border-accent/60 focus:outline-none"
          />
          <button type="submit" disabled={!name.trim()} className={`${btn} border-accent/50 bg-accent/10 text-accent hover:bg-accent/20`}>
            Save as profile &amp; activate
          </button>
          <button type="button" disabled={!dirty} onClick={onDiscard} className={`${btn} border-line-strong bg-panel-2 text-muted hover:text-text`}>
            Discard changes
          </button>
          <button
            type="button"
            onClick={() => {
              profileStore.activate(game, null);
              onDiscard();
            }}
            title="Sliders back to config.ts values, and the live detector uses Default for this game type"
            className={`${btn} border-line-strong bg-panel-2 text-muted hover:text-text`}
          >
            Reset to defaults
          </button>
        </form>
        <p className="text-[11px] text-faint">
          Profiles are stored in this browser. Saving with an existing name overwrites that profile.
        </p>
      </div>
    </Panel>
  );
}

// ---- Evaluate -------------------------------------------------------------------------

function EvaluatePanel({ draft, game, chartMetric }: { draft: DetectionSettings; game: GameType; chartMetric: MetricKey }) {
  const [hours, setHours] = useState<1 | 4>(1);
  const [scope, setScope] = useState<"game" | "metric">("game");
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<EvaluateResult | null>(null);
  const [evaluated, setEvaluated] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const running = progress !== null;

  // Has anything changed since the shown result was computed?
  const key = JSON.stringify({ draft, game, chartMetric, scope, hours });
  const stale = result !== null && key !== evaluated;

  // The worker keeps running if you leave the page; ignore its answer then.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const evaluate = async () => {
    setProgress(0);
    setError(null);
    const started = key;
    try {
      const r = await getLabClient().evaluate(
        { seed: EVAL_SEED, hours, current: draft, sweep: { game, metric: chartMetric, scope, values: SWEEP_VALUES } },
        (f) => mounted.current && setProgress(f),
      );
      if (!mounted.current) return;
      setResult(r);
      setEvaluated(started);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mounted.current) setProgress(null);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Panel title="Evaluate" right={<span className="num text-[11px] text-faint">seed {EVAL_SEED} · 24 tables</span>}>
        <div className="flex flex-wrap items-center gap-4 px-3 py-3">
          <Segmented
            label="Simulated"
            options={[
              { value: 1, label: "1 h" },
              { value: 4, label: "4 h" },
            ]}
            value={hours}
            onChange={(v) => setHours(v as 1 | 4)}
            disabled={running}
          />
          <Segmented
            label="Chart sweeps"
            options={[
              { value: "game", label: `All ${gameLabel(game)} metrics` },
              { value: "metric", label: METRICS[chartMetric].label },
            ]}
            value={scope}
            onChange={(v) => setScope(v as "game" | "metric")}
            disabled={running}
          />
          <button
            type="button"
            onClick={evaluate}
            disabled={running}
            className="ml-auto h-7 rounded-sm border border-accent/60 bg-accent/15 px-3 text-[12px] font-medium text-text hover:bg-accent/25 disabled:opacity-50"
          >
            {running ? "Evaluating…" : "Evaluate"}
          </button>
        </div>
        {running && (
          <div className="px-3 pb-3">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-panel-2" role="progressbar" aria-valuenow={Math.round((progress ?? 0) * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full bg-accent transition-[width]" style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} />
            </div>
            <p className="mt-1 text-[11px] text-faint">
              Simulating {hours} h (+13 min warm-up and tail) with {SWEEP_VALUES.length + 2} detector variants in a
              background thread…
            </p>
          </div>
        )}
        {error && <p className="px-3 pb-3 text-[12px] text-crit">Evaluation failed: {error}</p>}
        {!result && !running && (
          <p className="px-3 pb-3 text-[12px] text-faint">
            Runs the self-test engine on a fixed simulated period (same faults every time) and compares the settings
            on the left with the defaults and with fixed thresholds.
          </p>
        )}
      </Panel>

      {result && (
        <>
          {stale && (
            <p className="border border-warn/40 bg-warn/10 px-3 py-1.5 text-[12px] text-warn">
              Settings or options changed since this evaluation. Run Evaluate again to update.
            </p>
          )}
          <Panel
            title={`Results · ${result.hours} h · ${result.faults} injected faults`}
            right={<span className="num text-[11px] text-faint">{(result.elapsedMs / 1000).toFixed(1)} s</span>}
          >
            <table className="w-full text-[12px]">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-faint">
                  <th className="px-3 py-1.5 text-left font-normal">Method</th>
                  <th className="px-3 py-1.5 text-right font-normal">Caught</th>
                  <th className="px-3 py-1.5 text-right font-normal">Missed</th>
                  <th className="px-3 py-1.5 text-right font-normal">False alarms</th>
                  <th className="px-3 py-1.5 text-right font-normal">Avg time to detect</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <tr key={row.name} className="border-t border-line">
                    <td className="px-3 py-1.5">
                      <div className="text-text">{row.name}</div>
                      <div className="text-[10px] text-faint">{row.note}</div>
                    </td>
                    <td className="num px-3 py-1.5 text-right">
                      {row.score.caught} / {row.score.faults}
                    </td>
                    <td className={`num px-3 py-1.5 text-right ${row.score.missed > 0 ? "text-warn" : ""}`}>{row.score.missed}</td>
                    <td className={`num px-3 py-1.5 text-right ${row.score.falseAlarms > 0 ? "text-warn" : ""}`}>{row.score.falseAlarms}</td>
                    <td className="num px-3 py-1.5 text-right">
                      {row.score.avgDetectSec === null ? "–" : `${row.score.avgDetectSec.toFixed(1)} s`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>

          <Panel
            title={`Trade-off · ${gameLabel(result.sweep.game)} · ${
              result.sweep.scope === "game" ? "all metrics" : METRICS[result.sweep.metric].label
            }`}
            right={<span className="text-[11px] text-faint">{result.sweep.faults} faults on these tables</span>}
          >
            <div className="px-2 pt-2">
              <TradeoffChart points={result.sweep.points} current={result.sweep.current} />
            </div>
            <p className="px-3 pb-3 pt-1 text-[11px] leading-relaxed text-faint">
              Adaptive detector alone (hard limits off, so the effect of sensitivity is visible), {gameLabel(result.sweep.game)}{" "}
              tables only. Lower σ catches faults sooner but raises false alarms; higher σ misses mild faults. y axis is
              compressed (asinh) so small and large counts both stay readable.
              {result.sweep.scope === "game" &&
                !METRIC_KEYS.every((m) => draft[result.sweep.game][m].zFlag === draft[result.sweep.game][METRIC_KEYS[0]].zFlag) &&
                " The four metrics have different sensitivities, so “current” is marked at their average."}
            </p>
          </Panel>
        </>
      )}
    </div>
  );
}
