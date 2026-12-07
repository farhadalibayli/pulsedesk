"use client";

/**
 * Small chart of one metric around an incident's time window (uPlot).
 *
 * - One table:      the value, its adaptive baseline (dashed) and normal band,
 *                   exactly like Table Detail but smaller.
 * - Several tables: one thin line per affected table, all in the same colour.
 *                   The question here is "did they all move together?", which
 *                   a bundle of lines answers at a glance; per-table detail is
 *                   one click away on Table Detail. The dashed line is the
 *                   average baseline of those tables.
 * The incident's active period is shaded in its severity colour, with a
 * strip along the top edge.
 *
 * Data comes from the TelemetryStore, which keeps the last 15 minutes.
 */
import { useEffect, useRef, useState } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import type { MetricMeta } from "@/lib/detect/metrics";
import type { MetricKey } from "@/lib/detect/types";
import { formatTime } from "@/lib/format";
import type { TelemetryStore } from "@/lib/telemetry/store";

const AXIS_COLOR = "#5a636f";
const GRID_COLOR = "rgba(255,255,255,0.05)";
const BAND_COLOR = "rgba(79,140,255,0.12)";
const EXPECTED_COLOR = "#7d8796";
const LINE_SINGLE = "#4f8cff";
const LINE_BUNDLE = "rgba(79,140,255,0.55)";

interface Props {
  store: TelemetryStore;
  metric: MetricKey;
  meta: MetricMeta;
  tableIds: string[];
  /** Visible window and shaded incident period, in ms. */
  fromTs: number;
  toTs: number;
  shadeFrom: number;
  shadeTo: number;
  shadeColor: string;
  /** Changes every second while data flows, so the chart refreshes. */
  version: number;
  height?: number;
}

interface ChartData {
  data: uPlot.AlignedData;
  /** Worst value per second across tables (for the readout). */
  worst: (number | null)[];
}

/** Collect aligned series for the window from the store. */
function collect(p: Props): ChartData {
  const fromSec = p.fromTs / 1000;
  const toSec = p.toTs / 1000;
  const histories = p.tableIds.map((id) => p.store.getTable(id)).filter((t) => t !== undefined);
  const base = histories[0];
  if (!base) return { data: [[]], worst: [] };

  // x axis: the first table's timestamps inside the window (all tables tick together).
  const idx: number[] = [];
  for (let i = 0; i < base.frames.length; i++) {
    const t = base.frames[i].ts / 1000;
    if (t >= fromSec && t <= toSec) idx.push(i);
  }
  const x = idx.map((i) => base.frames[i].ts / 1000);

  // Per table: reading by timestamp (one pass over each table's frames).
  const readings = histories.map((h) => {
    const byTs = new Map<number, { value: number; expected: number | null }>();
    for (const f of h.frames) {
      const t = f.ts / 1000;
      if (t >= fromSec && t <= toSec) byTs.set(t, f.metrics[p.metric]);
    }
    return byTs;
  });
  const lines = readings.map((byTs) => x.map((t) => byTs.get(t)?.value ?? null));
  // Average baseline across the tables.
  const expected = x.map((t) => {
    let sum = 0;
    let n = 0;
    for (const byTs of readings) {
      const e = byTs.get(t)?.expected;
      if (e !== null && e !== undefined) {
        sum += e;
        n += 1;
      }
    }
    return n ? sum / n : null;
  });
  const worst = x.map((_, i) => {
    const vals = lines.map((l) => l[i]).filter((v): v is number => v !== null);
    if (vals.length === 0) return null;
    return p.meta.direction === 1 ? Math.max(...vals) : Math.min(...vals);
  });

  if (histories.length === 1) {
    const frames = idx.map((i) => base.frames[i].metrics[p.metric]);
    return {
      data: [x, frames.map((m) => m.low), frames.map((m) => m.high), expected, lines[0]],
      worst,
    };
  }
  return { data: [x, expected, ...lines], worst };
}

export function IncidentMetricChart(props: Props) {
  const { meta, tableIds, height = 104 } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<uPlot | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const single = tableIds.length === 1;
  const seriesKey = `${props.metric}:${tableIds.join(",")}`;

  // Build the chart (again only when the metric or the set of tables changes).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const mono = getComputedStyle(document.documentElement).getPropertyValue("--font-plex-mono").trim();
    const font = `10px ${mono || "Consolas, monospace"}`;
    const axisStyle = {
      stroke: AXIS_COLOR,
      font,
      grid: { stroke: GRID_COLOR, width: 1 },
      ticks: { stroke: GRID_COLOR, width: 1, size: 4 },
    };

    const series: uPlot.Series[] = single
      ? [
          {},
          { stroke: "transparent", width: 0, points: { show: false } }, // band low
          { stroke: "transparent", width: 0, points: { show: false } }, // band high
          { stroke: EXPECTED_COLOR, width: 1, dash: [3, 3], points: { show: false } },
          { stroke: LINE_SINGLE, width: 1.5, points: { show: false } },
        ]
      : [
          {},
          { stroke: EXPECTED_COLOR, width: 1, dash: [3, 3], points: { show: false } },
          ...tableIds.map(() => ({ stroke: LINE_BUNDLE, width: 1, points: { show: false } })),
        ];

    const chart = new uPlot(
      {
        width: el.clientWidth,
        height,
        padding: [6, 10, 0, 0],
        legend: { show: false },
        cursor: {
          y: false,
          drag: { x: false, y: false, setScale: false },
          points: { show: false },
        },
        select: { show: false, left: 0, top: 0, width: 0, height: 0 },
        scales: {
          x: { time: true, range: () => [latest.current.fromTs / 1000, latest.current.toTs / 1000] },
          y: { range: (_u, _min, max) => [0, Math.max((max ?? 0) * 1.15, 1)] },
        },
        axes: [
          { ...axisStyle, size: 20, values: (_u, splits) => splits.map((v) => formatTime(v * 1000).slice(0, 5)) },
          { ...axisStyle, size: 42, values: (_u, splits) => splits.map((v) => latest.current.meta.axis(v)) },
        ],
        series,
        bands: single ? [{ series: [2, 1], fill: BAND_COLOR }] : [],
        hooks: {
          drawClear: [(u) => drawShade(u, latest.current)],
          setCursor: [(u) => setHoverIdx(u.cursor.idx ?? null)],
        },
      },
      collect(latest.current).data,
      el,
    );
    chartRef.current = chart;
    const observer = new ResizeObserver(() => chart.setSize({ width: el.clientWidth, height }));
    observer.observe(el);
    return () => {
      observer.disconnect();
      chart.destroy();
      chartRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt only when the series layout changes
  }, [seriesKey, height]);

  // New data every second: push it in without rebuilding.
  const { data, worst } = collect(props);
  useEffect(() => {
    chartRef.current?.setData(data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.version, props.fromTs, props.toTs, props.shadeFrom, props.shadeTo]);

  const x = data[0] as number[];
  const i = hoverIdx !== null && hoverIdx < x.length ? hoverIdx : x.length - 1;
  const v = i >= 0 ? worst[i] : null;

  return (
    <section className="border border-line bg-panel">
      <header className="flex items-baseline justify-between gap-3 px-3 pt-2">
        <h3 className="text-[11px] uppercase tracking-wider text-muted">
          {meta.label} <span className="normal-case tracking-normal text-faint">· {meta.unit}</span>
        </h3>
        <div className="num flex items-baseline gap-2 text-[12px]">
          {i >= 0 && x[i] !== undefined && <span className="text-faint">{formatTime(x[i] * 1000)}</span>}
          {!single && <span className="text-faint">worst of {tableIds.length}</span>}
          <span className="text-text">{v !== null && v !== undefined ? meta.format(v) : "–"}</span>
        </div>
      </header>
      {x.length === 0 ? (
        <p className="flex items-center justify-center text-[11px] text-faint" style={{ height }}>
          Telemetry for this period is no longer in memory (the last 15 minutes are kept).
        </p>
      ) : null}
      <div ref={containerRef} className="w-full" style={{ height, display: x.length === 0 ? "none" : undefined }} />
    </section>
  );
}

/** Shade the incident's active period. */
function drawShade(u: uPlot, p: Props): void {
  const { ctx } = u;
  const { left, top, width, height } = u.bbox;
  const dpr = window.devicePixelRatio || 1;
  let x0 = u.valToPos(p.shadeFrom / 1000, "x", true);
  let x1 = u.valToPos(p.shadeTo / 1000, "x", true);
  if (x1 < left || x0 > left + width) return;
  x0 = Math.max(x0, left);
  x1 = Math.min(x1, left + width);
  ctx.save();
  ctx.fillStyle = p.shadeColor;
  ctx.globalAlpha = 0.12;
  ctx.fillRect(x0, top, Math.max(x1 - x0, 2 * dpr), height);
  ctx.globalAlpha = 1;
  ctx.fillRect(x0, top, Math.max(x1 - x0, 2 * dpr), 3 * dpr);
  ctx.restore();
}
