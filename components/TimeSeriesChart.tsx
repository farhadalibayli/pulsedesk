"use client";

/**
 * Live time-series chart for one metric (uPlot, canvas based).
 *
 * Draws, from back to front:
 *   - anomaly events as shaded columns with a coloured marker on top
 *     (amber = degraded, red = down); click one to select it
 *   - the normal band (expected +/- 2 standard deviations), light blue
 *   - the adaptive baseline (expected value), dashed grey
 *   - the actual value, in the table's status colour
 *
 * Charts with the same `syncKey` share one cursor: hovering one chart shows
 * the same moment on all of them.
 */
import { useEffect, useRef, useState } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import type { MetricMeta } from "@/lib/detect/metrics";
import { formatTime } from "@/lib/format";

/** An anomaly event in chart coordinates (seconds). */
export interface ChartEvent {
  id: string;
  start: number;
  end: number;
  severity: "degraded" | "down";
}

interface TimeSeriesChartProps {
  meta: MetricMeta;
  /** Timestamps in seconds. */
  x: number[];
  value: number[];
  expected: (number | null)[];
  low: (number | null)[];
  high: (number | null)[];
  /** Visible time window in seconds. */
  xMin: number;
  xMax: number;
  events: ChartEvent[];
  selectedEventId: string | null;
  onSelectEvent: (id: string) => void;
  /** Colour of the value line (hex). */
  color: string;
  syncKey: string;
  height?: number;
}

const AXIS_COLOR = "#5a636f";
const GRID_COLOR = "rgba(255,255,255,0.05)";
const BAND_COLOR = "rgba(79,140,255,0.12)";
const EXPECTED_COLOR = "#7d8796";
const SEVERITY_COLOR = { degraded: "#e0a43a", down: "#ef5350" };

export function TimeSeriesChart(props: TimeSeriesChartProps) {
  const { meta, x, value, expected, low, high, events, selectedEventId, syncKey, height = 132 } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<uPlot | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  // uPlot callbacks are created once; they read the newest props through this ref.
  const latest = useRef(props);
  latest.current = props;

  // ---- Create the chart once ----------------------------------------------------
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

    const options: uPlot.Options = {
      width: el.clientWidth,
      height,
      padding: [6, 12, 0, 0],
      legend: { show: false },
      cursor: {
        sync: { key: syncKey },
        y: false, // vertical time line only; no horizontal crosshair
        drag: { x: false, y: false, setScale: false },
        points: { show: false },
      },
      select: { show: false, left: 0, top: 0, width: 0, height: 0 },
      scales: {
        x: { time: true, range: () => [latest.current.xMin, latest.current.xMax] },
        // Always start at 0 and leave 15% headroom above the highest line.
        y: { range: (_u, _min, max) => [0, Math.max((max ?? 0) * 1.15, 1)] },
      },
      axes: [
        {
          ...axisStyle,
          size: 22,
          values: (_u, splits) => splits.map((v) => formatTime(v * 1000).slice(0, 5)),
        },
        { ...axisStyle, size: 46, values: (_u, splits) => splits.map((v) => latest.current.meta.axis(v)) },
      ],
      series: [
        {},
        { stroke: "transparent", width: 0, points: { show: false } }, // 1: band low
        { stroke: "transparent", width: 0, points: { show: false } }, // 2: band high
        { stroke: EXPECTED_COLOR, width: 1, dash: [3, 3], points: { show: false } }, // 3: expected
        { stroke: () => latest.current.color, width: 1.5, points: { show: false } }, // 4: value
      ],
      // Fill between "high" (series 2) and "low" (series 1): the normal band.
      bands: [{ series: [2, 1], fill: BAND_COLOR }],
      hooks: {
        // Runs right after the canvas is cleared, so events sit behind the lines.
        drawClear: [(u) => drawEvents(u, latest.current.events, latest.current.selectedEventId)],
        setCursor: [
          (u) => {
            setHoverIdx(u.cursor.idx ?? null);
            u.over.style.cursor = eventAtCursor(u, latest.current.events) ? "pointer" : "default";
          },
        ],
      },
    };

    const chart = new uPlot(options, buildData(latest.current), el);
    chartRef.current = chart;

    // Clicking a shaded event selects it.
    const onClick = () => {
      const ev = eventAtCursor(chart, latest.current.events);
      if (ev) latest.current.onSelectEvent(ev.id);
    };
    chart.over.addEventListener("click", onClick);

    // Follow the container's width.
    const observer = new ResizeObserver(() => chart.setSize({ width: el.clientWidth, height }));
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.over.removeEventListener("click", onClick);
      chart.destroy();
      chartRef.current = null;
    };
  }, [height, syncKey]);

  // ---- Push new data (cheap) instead of rebuilding ------------------------------
  useEffect(() => {
    chartRef.current?.setData(buildData(latest.current));
  }, [x, value, expected, low, high, props.xMin, props.xMax]);

  // Redraw when the event shading or the selection changes.
  useEffect(() => {
    chartRef.current?.redraw(false);
  }, [events, selectedEventId]);

  // ---- Header readout: hovered moment, or the latest value ------------------------
  const idx = hoverIdx !== null && hoverIdx < x.length ? hoverIdx : x.length - 1;
  const v = idx >= 0 ? value[idx] : null;
  const lo = idx >= 0 ? low[idx] : null;
  const hi = idx >= 0 ? high[idx] : null;

  return (
    <section className="border border-line bg-panel">
      <header className="flex items-baseline justify-between gap-3 px-3 pt-2">
        <h3 className="text-[11px] uppercase tracking-wider text-muted">
          {meta.label} <span className="normal-case tracking-normal text-faint">· {meta.unit}</span>
        </h3>
        <div className="num flex items-baseline gap-3 text-[12px]">
          {hoverIdx !== null && idx >= 0 && <span className="text-faint">{formatTime(x[idx] * 1000)}</span>}
          {lo !== null && hi !== null && <span className="text-faint">normal {meta.formatRange(lo, hi)}</span>}
          <span className="text-text">{v !== null && v !== undefined ? meta.format(v) : "–"}</span>
        </div>
      </header>
      <div ref={containerRef} className="w-full" style={{ height }} />
    </section>
  );
}

/** uPlot wants one array per series, in series order. */
function buildData(p: TimeSeriesChartProps): uPlot.AlignedData {
  return [p.x, p.low, p.high, p.expected, p.value];
}

/** The event under the mouse pointer, allowing a few pixels of slack. */
function eventAtCursor(u: uPlot, events: ChartEvent[]): ChartEvent | null {
  const left = u.cursor.left;
  if (left === undefined || left < 0) return null;
  const t = u.posToVal(left, "x");
  const slack = u.posToVal(left + 4, "x") - t;
  return events.find((e) => t >= e.start - slack && t <= e.end + slack) ?? null;
}

/** Shade each event's time span; selected events are darker and outlined. */
function drawEvents(u: uPlot, events: ChartEvent[], selectedId: string | null): void {
  const { ctx } = u;
  const { left, top, width, height } = u.bbox;
  const dpr = window.devicePixelRatio || 1;

  ctx.save();
  for (const ev of events) {
    let x0 = u.valToPos(ev.start, "x", true);
    let x1 = u.valToPos(ev.end, "x", true);
    if (x1 < left || x0 > left + width) continue; // outside the visible window
    x0 = Math.max(x0, left);
    x1 = Math.min(x1, left + width);
    const w = Math.max(x1 - x0, 2 * dpr);
    const color = SEVERITY_COLOR[ev.severity];
    const selected = ev.id === selectedId;

    ctx.globalAlpha = selected ? 0.3 : 0.13;
    ctx.fillStyle = color;
    ctx.fillRect(x0, top, w, height);

    ctx.globalAlpha = 1;
    ctx.fillRect(x0, top, w, 3 * dpr); // marker strip along the top edge

    if (selected) {
      ctx.strokeStyle = color;
      ctx.lineWidth = dpr;
      ctx.strokeRect(x0, top, w, height);
    }
  }
  ctx.restore();
}
