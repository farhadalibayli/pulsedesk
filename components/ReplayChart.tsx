"use client";

/**
 * One metric during a Replay Lab playback (uPlot).
 *
 * - x axis: the whole scenario (T+00:00 .. end), so the playhead moves
 *   across a fixed chart; data appears up to the playhead only.
 * - One line per affected table (same colour: they are compared as a group;
 *   one table also shows its adaptive baseline, dashed).
 * - Shaded columns: when each fault was active.
 * - Vertical markers, drawn once the playhead has passed them:
 *     A    adaptive detector fired          (blue, solid)
 *     F    fixed thresholds fired           (orange, dashed)
 *     INC  incident opened                  (light, dotted)
 *   Each marker carries its letter, so colour is never the only cue.
 */
import { useEffect, useRef } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import type { MetricMeta } from "@/lib/detect/metrics";
import type { ReplayMarker } from "@/lib/lab/replay";

export const MARKER_STYLE = {
  adaptive: { color: "#338ced", dash: [] as number[], tag: "A" },
  fixed: { color: "#e76624", dash: [5, 3], tag: "F" },
  incident: { color: "#d5dae1", dash: [2, 3], tag: "INC" },
};
const AXIS_COLOR = "#5a636f";
const GRID_COLOR = "rgba(255,255,255,0.05)";
const LINE_SINGLE = "#4f8cff";
const LINE_BUNDLE = "rgba(79,140,255,0.6)";
const EXPECTED_COLOR = "#7d8796";
const FAULT_FILL = "rgba(224,164,58,0.10)";
const PLAYHEAD = "#d5dae1";

/** "01:30" from seconds. */
export const mmss = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

interface Props {
  meta: MetricMeta;
  lengthSec: number;
  /** One array per table, index = seconds after T+0. */
  lines: number[][];
  /** Baseline, shown only with a single table. */
  expected: (number | null)[] | null;
  faults: { start: number; end: number }[];
  markers: ReplayMarker[];
  /** Playhead position in seconds. */
  cursor: number;
  height?: number;
}

export function ReplayChart(props: Props) {
  const { meta, lines, height = 130 } = props;
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<uPlot | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const single = lines.length === 1;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mono = getComputedStyle(document.documentElement).getPropertyValue("--font-plex-mono").trim();
    const font = `10px ${mono || "Consolas, monospace"}`;
    const axis = {
      stroke: AXIS_COLOR,
      font,
      grid: { stroke: GRID_COLOR, width: 1 },
      ticks: { stroke: GRID_COLOR, width: 1, size: 4 },
    };
    const series: uPlot.Series[] = [
      {},
      ...(single
        ? [{ stroke: EXPECTED_COLOR, width: 1, dash: [3, 3], points: { show: false } } as uPlot.Series]
        : []),
      ...lines.map(() => ({ stroke: single ? LINE_SINGLE : LINE_BUNDLE, width: single ? 1.5 : 1, points: { show: false } })),
    ];
    const chart = new uPlot(
      {
        width: el.clientWidth,
        height,
        padding: [14, 20, 0, 0], // right: room for the last time label
        legend: { show: false },
        cursor: { show: false },
        select: { show: false, left: 0, top: 0, width: 0, height: 0 },
        scales: {
          x: { time: false, range: () => [0, latest.current.lengthSec] },
          // Fixed y range from the WHOLE replay, so the axis does not jump while the playhead reveals data.
          y: { range: () => [0, Math.max(fullMax(latest.current) * 1.15, 1)] },
        },
        axes: [
          {
            ...axis,
            size: 22,
            splits: (u) => {
              const len = latest.current.lengthSec;
              const step = len > 900 ? 180 : len > 420 ? 60 : 30;
              const out: number[] = [];
              for (let t = 0; t <= (u.scales.x.max ?? len); t += step) out.push(t);
              return out;
            },
            values: (_u, splits) => splits.map((v) => mmss(v)),
          },
          { ...axis, size: 44, values: (_u, splits) => splits.map((v) => latest.current.meta.axis(v)) },
        ],
        series,
        hooks: {
          drawClear: [(u) => drawFaults(u, latest.current)],
          draw: [(u) => drawMarkers(u, latest.current)],
        },
      },
      buildData(latest.current),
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt only when the set of lines changes
  }, [lines, single, height]);

  // Move the playhead: show data up to the cursor.
  useEffect(() => {
    chartRef.current?.setData(buildData(latest.current));
  }, [props.cursor]);

  const idx = Math.min(Math.floor(props.cursor), (lines[0]?.length ?? 1) - 1);
  const values = lines.map((l) => l[idx]).filter((v) => v !== undefined);
  const worst = values.length ? (meta.direction === 1 ? Math.max(...values) : Math.min(...values)) : null;

  return (
    <section className="border border-line bg-panel">
      <header className="flex items-baseline justify-between gap-3 px-3 pt-2">
        <h3 className="text-[11px] uppercase tracking-wider text-muted">
          {meta.label} <span className="normal-case tracking-normal text-faint">· {meta.unit}</span>
        </h3>
        <div className="num flex items-baseline gap-2 text-[12px]">
          <span className="text-faint">T+{mmss(props.cursor)}</span>
          {!single && <span className="text-faint">worst of {lines.length}</span>}
          <span className="text-text">{worst === null ? "–" : meta.format(worst)}</span>
        </div>
      </header>
      <div ref={ref} className="w-full" style={{ height }} />
    </section>
  );
}

/** Highest value in the whole replay (all tables, and the baseline). */
function fullMax(p: Props): number {
  let max = 0;
  for (const line of p.lines) for (const v of line) if (v > max) max = v;
  for (const v of p.expected ?? []) if (v !== null && v > max) max = v;
  return max;
}

function buildData(p: Props): uPlot.AlignedData {
  const n = p.lines[0]?.length ?? 0;
  const x = Array.from({ length: n }, (_, i) => i);
  const upTo = Math.floor(p.cursor);
  const cut = (arr: (number | null)[]) => arr.map((v, i) => (i <= upTo ? v : null));
  const lines = p.lines.map(cut);
  return (p.lines.length === 1 && p.expected ? [x, cut(p.expected), ...lines] : [x, ...lines]) as uPlot.AlignedData;
}

function drawFaults(u: uPlot, p: Props): void {
  const { ctx } = u;
  const { top, height } = u.bbox;
  ctx.save();
  ctx.fillStyle = FAULT_FILL;
  for (const f of p.faults) {
    const x0 = u.valToPos(f.start, "x", true);
    const x1 = u.valToPos(f.end, "x", true);
    ctx.fillRect(x0, top, Math.max(1, x1 - x0), height);
  }
  ctx.restore();
}

function drawMarkers(u: uPlot, p: Props): void {
  const { ctx } = u;
  const dpr = window.devicePixelRatio || 1;
  const { left, top, width, height } = u.bbox;
  ctx.save();
  ctx.font = `${10 * dpr}px sans-serif`;
  // uPlot leaves the canvas text alignment set by its own axis labels
  // (centred), which would put each tag on top of its line: reset it.
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  // Stagger labels that land on the same spot; a studio fault fires on many
  // tables within seconds, so repeated tags of the same kind are drawn once.
  const shown = p.markers.filter((m) => m.t <= p.cursor && m.kind in MARKER_STYLE);
  // Pass 1: all the vertical lines.
  for (const m of shown) {
    const style = MARKER_STYLE[m.kind as keyof typeof MARKER_STYLE];
    const x = u.valToPos(m.t, "x", true);
    ctx.strokeStyle = style.color;
    ctx.lineWidth = 1.5 * dpr;
    ctx.setLineDash(style.dash.map((d) => d * dpr));
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, top + height);
    ctx.stroke();
  }
  // Pass 2: the tags, on top of every line so none is crossed out.
  ctx.setLineDash([]);
  const used: number[] = [];
  const lastTagX: Record<string, number> = {};
  for (const m of shown) {
    const style = MARKER_STYLE[m.kind as keyof typeof MARKER_STYLE];
    const x = u.valToPos(m.t, "x", true);
    if (lastTagX[m.kind] !== undefined && Math.abs(lastTagX[m.kind] - x) < 26 * dpr) continue;
    lastTagX[m.kind] = x;
    const row = used.filter((ux) => Math.abs(ux - x) < 26 * dpr).length;
    used.push(x);
    // Tag on a small dark patch so it stays readable over lines and shading.
    const tx = x + 3 * dpr;
    const ty = top - 3 * dpr + row * 11 * dpr + 11 * dpr;
    ctx.fillStyle = "#0f1216";
    ctx.fillRect(tx - dpr, ty - 9 * dpr, ctx.measureText(style.tag).width + 2 * dpr, 11 * dpr);
    ctx.fillStyle = style.color;
    ctx.fillText(style.tag, tx, ty);
  }
  // Playhead.
  const px = u.valToPos(p.cursor, "x", true);
  if (px >= left && px <= left + width) {
    ctx.setLineDash([]);
    ctx.strokeStyle = PLAYHEAD;
    ctx.lineWidth = dpr;
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.moveTo(px, top);
    ctx.lineTo(px, top + height);
    ctx.stroke();
  }
  ctx.restore();
}
