"use client";

/**
 * Trade-off chart for Detector Tuning (uPlot).
 *
 *   x axis  sensitivity: sigma threshold (lower = more sensitive)
 *   y axis  count of false alarms and of missed faults (one shared axis;
 *           asinh scale so 0, 5 and 300 are all readable, labelled as such)
 *   marker  dashed vertical line + dots at the current setting
 *
 * Hovering shows the exact numbers for that sensitivity.
 */
import { useEffect, useRef, useState } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import type { SweepPoint } from "@/lib/lab/evaluateJob";

/** Categorical slots 1 and 2 of the dataviz palette (dark surface). */
export const FALSE_ALARM_COLOR = "#338ced";
export const MISSED_COLOR = "#e76624";
const AXIS_COLOR = "#5a636f";
const GRID_COLOR = "rgba(255,255,255,0.05)";
const MARKER_COLOR = "#d5dae1";
/** Fixed y ticks: on a compressed scale automatic ticks crowd together. */
const Y_TICKS = [0, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];

interface Props {
  points: SweepPoint[];
  current: SweepPoint;
  height?: number;
}

export function TradeoffChart({ points, current, height = 220 }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef({ points, current });
  latest.current = { points, current };
  const [hover, setHover] = useState<number | null>(null);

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

    const chart = new uPlot(
      {
        width: el.clientWidth,
        height,
        padding: [10, 14, 0, 0],
        legend: { show: false },
        cursor: { y: false, drag: { x: false, y: false, setScale: false }, points: { size: 8 } },
        select: { show: false, left: 0, top: 0, width: 0, height: 0 },
        scales: {
          x: {
            time: false,
            range: (_u, min, max) => [
              Math.min(min, latest.current.current.z) - 0.3,
              Math.max(max, latest.current.current.z) + 0.3,
            ],
          },
          y: { distr: 4, asinh: 1, range: (_u, _min, max) => [0, Math.max(10, (max ?? 0) * 1.3)] },
        },
        axes: [
          {
            ...axis,
            size: 24,
            label: "Sensitivity (σ threshold) · lower = more sensitive",
            labelSize: 18,
            labelFont: font,
            splits: () => latest.current.points.map((p) => p.z),
            values: (_u, splits) => splits.map((v) => `${v}`),
          },
          {
            ...axis,
            size: 40,
            splits: (u) => Y_TICKS.filter((t) => t <= (u.scales.y.max ?? 10)),
            // On a compressed scale uPlot would hide every tick that is not a
            // power of ten (it passes null for them); keep all of ours.
            filter: (_u, splits) => splits,
            values: (_u, splits) =>
              splits.map((v) => (v == null ? "" : v >= 1000 ? `${v / 1000}k` : `${v}`)),
          },
        ],
        series: [
          {},
          { stroke: FALSE_ALARM_COLOR, width: 2, points: { show: true, size: 6, fill: FALSE_ALARM_COLOR } },
          { stroke: MISSED_COLOR, width: 2, points: { show: true, size: 6, fill: MISSED_COLOR } },
        ],
        hooks: {
          draw: [(u) => drawCurrent(u, latest.current.current)],
          setCursor: [(u) => setHover(u.cursor.idx ?? null)],
        },
      },
      toData(points),
      el,
    );
    const observer = new ResizeObserver(() => chart.setSize({ width: el.clientWidth, height }));
    observer.observe(el);
    return () => {
      observer.disconnect();
      chart.destroy();
    };
  }, [points, current, height]);

  const shown = hover !== null ? points[hover] : current;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 pb-1 text-[11px]">
        <LegendItem color={FALSE_ALARM_COLOR} label="False alarms" value={shown?.falseAlarms} />
        <LegendItem color={MISSED_COLOR} label="Missed faults" value={shown?.missed} />
        <span className="num text-faint">
          {hover !== null ? "at" : "current"} {shown?.z.toFixed(1)}σ
          {shown?.avgDetectSec != null && ` · detects in ${shown.avgDetectSec.toFixed(1)} s on average`}
        </span>
      </div>
      <div ref={ref} className="w-full" style={{ height }} />
    </div>
  );
}

function LegendItem({ color, label, value }: { color: string; label: string; value: number | undefined }) {
  return (
    <span className="flex items-center gap-1.5 text-muted">
      <span className="h-0.5 w-4" style={{ background: color }} />
      {label}
      <span className="num text-text">{value ?? "–"}</span>
    </span>
  );
}

function toData(points: SweepPoint[]): uPlot.AlignedData {
  return [points.map((p) => p.z), points.map((p) => p.falseAlarms), points.map((p) => p.missed)];
}

/** Dashed vertical line and two ringed dots at the current setting. */
function drawCurrent(u: uPlot, current: SweepPoint): void {
  const { ctx } = u;
  const dpr = window.devicePixelRatio || 1;
  const x = u.valToPos(current.z, "x", true);
  const { top, height } = u.bbox;
  ctx.save();
  ctx.strokeStyle = MARKER_COLOR;
  ctx.lineWidth = dpr;
  ctx.setLineDash([4 * dpr, 3 * dpr]);
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.lineTo(x, top + height);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = MARKER_COLOR;
  ctx.font = `${10 * dpr}px sans-serif`;
  // uPlot leaves the text alignment of its axis labels behind: reset it.
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText("current", x + 4 * dpr, top + 10 * dpr);
  for (const [value, color] of [
    [current.falseAlarms, FALSE_ALARM_COLOR],
    [current.missed, MISSED_COLOR],
  ] as const) {
    const y = u.valToPos(value, "y", true);
    ctx.beginPath();
    ctx.arc(x, y, 5 * dpr, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2 * dpr;
    ctx.strokeStyle = "#0f1216"; // surface ring so overlapping dots stay distinct
    ctx.stroke();
  }
  ctx.restore();
}
