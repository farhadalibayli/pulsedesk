"use client";

/**
 * Outage Forecast screen.
 *
 * Layout:
 *   header         what the forecast is, the floor's normal rate
 *   heatmap        one row per studio: studio risk for the next 5 / 15 / 30
 *                  min, then one cell per table (15-min risk)
 *   left column    ranked risk list: tables affected now first, then highest
 *                  risk; each with risk %, level and a plain-language reason
 *   right column   backtest (does it work? honest numbers), then the formula
 *                  and weights
 *
 * The forecast itself is lib/forecast/model.ts (same code as the backtest),
 * recomputed every 5 s from the data the app already keeps.
 */
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { FORECAST_CONFIG } from "@/lib/forecast/config";
import type { BacktestResult } from "@/lib/forecast/backtest";
import { forecastFloor, type FloorForecast, type RiskLevel, type TableForecast } from "@/lib/forecast/model";
import { getLabClient } from "@/lib/lab/client";
import { studioLabel } from "@/lib/sim/roster";
import { useIncidents, useTelemetry } from "@/lib/telemetry/TelemetryProvider";
import { Panel } from "./Panel";
import { StatusBadge } from "./StatusBadge";

const HORIZONS = FORECAST_CONFIG.horizonsMin;
/** Backtest settings shown on screen (same as `npm run backtest`). */
const BACKTEST = { seed: 42, hours: 6 };
/** Results are kept for this browser tab, so revisiting the page is instant. */
const BACKTEST_CACHE_KEY = `pulsedesk.forecastBacktest.${BACKTEST.seed}.${BACKTEST.hours}`;

const pct = (p: number) => `${Math.round(p * 100)}%`;

export function OutageForecast() {
  const { store } = useTelemetry();
  const { incidentStore } = useIncidents();

  // Recompute only every 5 s of data time (the store changes every second).
  const latest = store.getLatestTs();
  const bucket = Math.floor(latest / FORECAST_CONFIG.refreshMs);
  const forecast: FloorForecast | null = useMemo(() => {
    if (latest === 0) return null;
    return forecastFloor({
      now: latest,
      tables: store.getTables().map((t) => ({
        info: t.info,
        samples: t.samples,
        frames: t.frames,
        events: store.getEvents(t.info.id),
      })),
      incidents: incidentStore.getIncidents().map((i) => ({
        id: i.id,
        scope: i.scope,
        studio: i.studio,
        tableIds: i.tables.map((x) => x.tableId),
        startedTs: i.startedTs,
      })),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `bucket` is the refresh signal
  }, [bucket, store, incidentStore]);

  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <h1 className="text-[16px] font-semibold tracking-tight">Outage Forecast</h1>
        <p className="max-w-4xl text-[12px] text-muted">
          Chance that a healthy table becomes degraded or down in the next 5, 15 and 30 minutes, from recent anomalies,
          metric trends, traffic and recent incidents. A simple formula with weights in{" "}
          <span className="num text-text">lib/forecast/config.ts</span>; no machine learning.
          {forecast && (
            <>
              {" "}
              Normal rate on this floor:{" "}
              <span className="num text-text">{forecast.normalPerTableHour.toFixed(2)}</span> degradations per table per
              hour ({forecast.onsetsSeen} seen in the last 15 min, blended with a prior).
            </>
          )}
        </p>
      </div>

      <Heatmap forecast={forecast} />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <RiskList forecast={forecast} />
        <div className="flex flex-col gap-4">
          <BacktestPanel />
          <FormulaPanel />
        </div>
      </div>
    </div>
  );
}

// ---- Heatmap ------------------------------------------------------------------------------

/**
 * Sequential single-hue scale (accent blue): fainter = lower risk. The % is
 * always printed in the cell, so colour is never the only cue.
 */
function heat(p: number): string {
  const alpha = 0.06 + 0.64 * Math.min(1, Math.max(0, p));
  return `rgba(79, 140, 255, ${alpha.toFixed(3)})`;
}

function Heatmap({ forecast }: { forecast: FloorForecast | null }) {
  return (
    <Panel
      title="Studio risk"
      right={
        <span className="flex items-center gap-2 text-[11px] text-faint">
          0%
          <span
            className="h-2 w-24 rounded-sm"
            style={{ background: `linear-gradient(to right, ${heat(0)}, ${heat(1)})` }}
            aria-hidden
          />
          100%
        </span>
      }
    >
      {!forecast ? (
        <p className="px-3 py-6 text-[12px] text-faint">Waiting for telemetry…</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] border-separate border-spacing-1 px-2 py-2 text-[12px]">
            <thead>
              <tr className="text-[10px] uppercase tracking-wider text-faint">
                <th className="w-[120px] px-1 text-left font-normal">Studio</th>
                {HORIZONS.map((h) => (
                  <th key={h} className="w-[76px] px-1 text-center font-normal">
                    Next {h} min
                  </th>
                ))}
                <th className="px-1 text-left font-normal" colSpan={8}>
                  Its tables · next 15 min
                </th>
              </tr>
            </thead>
            <tbody>
              {forecast.studios.map((s) => (
                <tr key={s.studio}>
                  <th className="px-1 text-left font-normal">
                    <div className="text-text">{studioLabel(s.studio)}</div>
                    <div className="text-[11px] text-faint">
                      {s.affectedNow > 0 ? <span className="text-warn">{s.affectedNow} affected now</span> : "none affected now"}
                    </div>
                  </th>
                  {HORIZONS.map((h) => (
                    <td
                      key={h}
                      className="num h-11 rounded-sm text-center text-[13px] text-text"
                      style={{ background: heat(s.risk[h]) }}
                      title={`${studioLabel(s.studio)}: ${pct(s.risk[h])} chance at least one healthy table degrades in the next ${h} min`}
                    >
                      {pct(s.risk[h])}
                    </td>
                  ))}
                  {s.tables.map((t) => (
                    <td key={t.info.id} className="h-11 p-0">
                      <TableCell t={t} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function TableCell({ t }: { t: TableForecast }) {
  const affected = t.state === "affected";
  const p = t.risk?.[15] ?? 0;
  return (
    <Link
      href={`/tables/${t.info.id}`}
      className={`flex h-11 flex-col justify-center rounded-sm px-1.5 leading-tight hover:outline hover:outline-1 hover:outline-accent ${
        affected ? "border border-warn/50 bg-warn/10" : ""
      }`}
      style={affected ? undefined : { background: heat(p) }}
      title={affected ? `${t.info.name}: ${t.status} now` : `${t.info.name}: ${pct(p)} in 15 min. ${t.explanation}`}
    >
      <span className="truncate text-[11px] text-text">{t.info.name}</span>
      <span className={`num text-[11px] ${affected ? "text-warn" : "text-text"}`}>
        {affected ? t.status : pct(p)}
      </span>
    </Link>
  );
}

// ---- Ranked list ------------------------------------------------------------------------------

/** Risk level chips: label + multiplier, so colour is never the only cue. */
const LEVEL_STYLE: Record<RiskLevel, { label: string; cls: string }> = {
  high: { label: "High", cls: "border-warn/40 bg-warn/10 text-warn" },
  elevated: { label: "Elevated", cls: "border-line-strong bg-panel-2 text-text" },
  normal: { label: "Normal", cls: "border-line text-faint" },
};

const ROW = "grid grid-cols-[22px_minmax(0,1fr)_repeat(3,48px)] gap-x-3 px-3";

function RiskList({ forecast }: { forecast: FloorForecast | null }) {
  const affected = forecast?.tables.filter((t) => t.state === "affected").length ?? 0;
  const high = forecast?.tables.filter((t) => t.state === "forecast" && t.level === "high").length ?? 0;
  return (
    <Panel
      title="Ranked risk"
      right={
        forecast && (
          <span className="num text-[11px] text-faint">
            {affected} affected now · {high} high · updates every {FORECAST_CONFIG.refreshMs / 1000} s
          </span>
        )
      }
    >
      {!forecast ? (
        <p className="px-3 py-6 text-[12px] text-faint">Waiting for telemetry…</p>
      ) : (
        <ol className="divide-y divide-line">
          <li className={`${ROW} py-1.5 text-[10px] uppercase tracking-wider text-faint`}>
            <span>#</span>
            <span>Table · why</span>
            {HORIZONS.map((h) => (
              <span key={h} className="text-right">
                {h} min
              </span>
            ))}
          </li>
          {forecast.tables.map((t, i) => (
            <li key={t.info.id} className={`${ROW} items-start py-2`}>
              <span className="num pt-px text-[11px] text-faint">{i + 1}</span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/tables/${t.info.id}`} className="text-text hover:text-accent">
                    {t.info.name}
                  </Link>
                  <span className="text-[11px] text-faint">{studioLabel(t.info.studio)}</span>
                  {t.state === "affected" ? (
                    <StatusBadge status={t.status} />
                  ) : t.state === "learning" ? (
                    <span className="text-[10px] uppercase tracking-wider text-faint">Learning</span>
                  ) : (
                    <span
                      className={`rounded-sm border px-1.5 py-px text-[10px] font-medium uppercase tracking-wider ${LEVEL_STYLE[t.level].cls}`}
                    >
                      {LEVEL_STYLE[t.level].label} <span className="num normal-case">{t.multiplier.toFixed(1)}x</span>
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[12px] text-muted">{t.explanation}</p>
              </div>
              {HORIZONS.map((h) => (
                <span key={h} className="num pt-px text-right text-[12px] text-text">
                  {t.risk ? pct(t.risk[h]) : "–"}
                </span>
              ))}
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

// ---- Backtest ---------------------------------------------------------------------------------

function loadCached(): BacktestResult | null {
  try {
    const raw = sessionStorage.getItem(BACKTEST_CACHE_KEY);
    return raw ? (JSON.parse(raw) as BacktestResult) : null;
  } catch {
    return null;
  }
}

function BacktestPanel() {
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  const run = () => {
    setError(null);
    setProgress(0);
    getLabClient()
      .backtest(BACKTEST, (f) => {
        if (mounted.current) setProgress(f);
      })
      .then((r) => {
        if (!mounted.current) return;
        setResult(r);
        try {
          sessionStorage.setItem(BACKTEST_CACHE_KEY, JSON.stringify(r));
        } catch {
          /* storage full or blocked: the result still shows */
        }
      })
      .catch((e: Error) => {
        if (mounted.current) setError(e.message);
      })
      .finally(() => {
        if (mounted.current) setProgress(null);
      });
  };

  // Show the cached result, or run once on arrival.
  useEffect(() => {
    mounted.current = true;
    const cached = loadCached();
    if (cached) setResult(cached);
    else run();
    return () => {
      mounted.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once on mount
  }, []);

  const running = progress !== null;
  const h15 = result?.horizons.find((h) => h.horizon === 15);
  const weak = h15 ? h15.lift < 1.2 : false;

  return (
    <Panel
      title="Backtest: does it work?"
      right={
        <span className="flex items-center gap-3">
          <span className="num text-[11px] text-faint">
            seed {BACKTEST.seed} · {BACKTEST.hours} simulated h
          </span>
          <button
            type="button"
            onClick={run}
            disabled={running}
            className="h-6 rounded-sm border border-line-strong px-2 text-[11px] text-muted hover:text-text disabled:opacity-40"
          >
            {running ? "Running…" : "Run again"}
          </button>
        </span>
      }
    >
      <div className="flex flex-col gap-3 p-3">
        {running && (
          <div>
            <div className="mb-1 text-[11px] text-faint">
              Simulating {BACKTEST.hours} h of the floor and forecasting every 30 s… {Math.round((progress ?? 0) * 100)}%
            </div>
            <div
              className="h-1.5 w-full overflow-hidden rounded-full bg-panel-2"
              role="progressbar"
              aria-valuenow={Math.round((progress ?? 0) * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="h-full bg-accent transition-[width]" style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} />
            </div>
          </div>
        )}
        {error && <p className="text-[12px] text-crit">Backtest failed: {error}</p>}

        {result && (
          <>
            <p className={`border-l-2 pl-2 text-[12px] text-text ${weak ? "border-warn" : "border-ok"}`}>{result.verdict}</p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[440px] text-[12px] [&_td]:pl-3 [&_th]:pl-3 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0">
                <thead>
                  <tr className="border-b border-line text-[10px] uppercase tracking-wider text-faint">
                    <th className="py-1 text-left font-normal">Horizon</th>
                    <th className="py-1 text-right font-normal" title="Real faults with a high-risk warning in the minutes before">
                      Faults warned
                    </th>
                    <th className="py-1 text-right font-normal" title="How long before the fault the first warning came">
                      Avg lead
                    </th>
                    <th className="py-1 text-right font-normal" title="Warnings not followed by a fault within the horizon">
                      False
                    </th>
                    <th
                      className="py-1 text-right font-normal"
                      title="Share of high-risk readings followed by a fault vs share of all healthy readings followed by a fault"
                    >
                      Hit vs chance
                    </th>
                    <th className="py-1 text-right font-normal" title="Hit rate divided by chance: 1.0 = no better than guessing">
                      Lift
                    </th>
                  </tr>
                </thead>
                <tbody className="num">
                  {result.horizons.map((h) => (
                    <tr key={h.horizon} className="border-b border-line last:border-b-0">
                      <td className="whitespace-nowrap py-1.5 font-sans text-muted">{h.horizon} min</td>
                      <td className="whitespace-nowrap py-1.5 text-right">
                        {h.faultsWarned}/{h.faults}{" "}
                        <span className="text-faint">({pct(h.faultsWarned / Math.max(1, h.faults))})</span>
                      </td>
                      <td className="whitespace-nowrap py-1.5 text-right">
                        {h.avgWarningSec === null ? "–" : `${(h.avgWarningSec / 60).toFixed(1)} min`}
                      </td>
                      <td className="py-1.5 text-right">{pct(h.falseWarningRate)}</td>
                      <td className="whitespace-nowrap py-1.5 text-right">
                        {pct(h.highHitRate)} <span className="text-faint">vs</span> {pct(h.chanceRate)}
                      </td>
                      <td className={`py-1.5 text-right ${h.lift < 1.2 ? "text-warn" : "text-ok"}`}>{h.lift.toFixed(2)}x</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-faint">
              {result.readings.toLocaleString("en-US")} healthy table readings (every {result.stepSec} s); high risk on{" "}
              {pct(result.highShare)} of them; {result.warningsPerTableHour.toFixed(1)} warnings per table per hour. Average
              15-min forecast {h15 ? pct(h15.meanForecast) : "–"}, actually seen {h15 ? pct(h15.chanceRate) : "–"}.
            </p>
            <p className="text-[12px] text-muted">
              <span className="text-text">Why it is weak here:</span> the simulator starts faults at random: every table has
              the same small chance every second, with no build-up beforehand. Nothing in the data can predict them, so
              warnings land about as often as chance, and tables that just had a problem get flagged although they are no
              more likely to break again. Real stream faults often build up (latency creep, error trickles); this backtest
              is the test the forecast must pass on real data before anyone relies on it.
            </p>
            <p className="text-[11px] text-faint">
              Real fault = injected by the simulator (the forecast never sees that log). Warning = risk turns high (≥{" "}
              {FORECAST_CONFIG.levels.high}x the normal rate) on a healthy table. Faults warned = high risk on that table at
              some point in the horizon before the fault started; avg lead = how long before. Took{" "}
              {(result.elapsedMs / 1000).toFixed(1)} s.
            </p>
          </>
        )}
      </div>
    </Panel>
  );
}

// ---- Formula ----------------------------------------------------------------------------------

const SIGN_LABEL: Record<keyof typeof FORECAST_CONFIG.weights, string> = {
  recentAnomalies: "Anomalies in the last 15 min (each, max 4)",
  latencyRise: "Latency rise over 10 min above 10% (per +100%)",
  errorExcess: "Errors in 5 min above normal + noise (each, max 10)",
  betsPerPlayerDrop: "Bets-per-player drop over 10 min above 10% (per 100%)",
  elevatedScore: "Metric 2+ sd from normal for 3 s in the last minute (per sd)",
  recentIncident: "Incident on this table in the last 30 min",
  studioIncident: "Studio-wide incident in its studio in the last 30 min",
  peakTraffic: "Traffic above 60% of table capacity (per 100%)",
};

function FormulaPanel() {
  const w = FORECAST_CONFIG.weights;
  return (
    <Panel title="How the risk is calculated">
      <div className="flex flex-col gap-2 p-3 text-[12px]">
        <pre className="num overflow-x-auto rounded-sm border border-line bg-bg px-2 py-1.5 text-[11px] leading-relaxed text-text">
          {`multiplier = exp(w1·x1 + … + w8·x8)     (max ${FORECAST_CONFIG.maxMultiplier}x)
rate       = normal rate × multiplier
P(H min)   = 1 − exp(−rate × H)
studio     = 1 − Π (1 − P(table))`}
        </pre>
        <table className="w-full">
          <thead>
            <tr className="border-b border-line text-[10px] uppercase tracking-wider text-faint">
              <th className="py-1 text-left font-normal">Warning sign (x)</th>
              <th className="py-1 text-right font-normal">Weight (w)</th>
            </tr>
          </thead>
          <tbody>
            {(Object.keys(w) as (keyof typeof w)[]).map((k) => (
              <tr key={k} className="border-b border-line last:border-b-0">
                <td className="py-1 text-muted">{SIGN_LABEL[k]}</td>
                <td className="num py-1 text-right text-text">{w[k]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-[11px] text-faint">
          Levels: high ≥ {FORECAST_CONFIG.levels.high}x, elevated ≥ {FORECAST_CONFIG.levels.elevated}x the normal rate.
          Weights are set by hand, not fitted. Tables already degraded are listed as affected, not forecast.
        </p>
      </div>
    </Panel>
  );
}
