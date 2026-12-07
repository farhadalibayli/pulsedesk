"use client";

/**
 * A tiny line chart drawn with uPlot (canvas based, built for streaming data).
 *
 * Why uPlot: it redraws thousands of points in well under a millisecond, so
 * 24 sparklines refreshing every second cost almost nothing. SVG-based chart
 * libraries re-create DOM nodes on every update, which gets heavy at this rate.
 *
 * Usage:
 *   <Sparkline x={secondsArray} y={valuesArray} color="#3fb68b" minMax={800} />
 */
import { useEffect, useRef } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";

interface SparklineProps {
  /** X values: timestamps in SECONDS (uPlot convention). */
  x: number[];
  /** Y values, same length as x. */
  y: number[];
  /** Line colour as a 6-digit hex string, e.g. "#3fb68b". */
  color: string;
  /** Height in pixels. Width always fills the parent. */
  height?: number;
  /**
   * The y-axis always reaches at least this value. Giving every tile the same
   * floor keeps them visually comparable (a flat line means "normal" everywhere).
   */
  minMax?: number;
}

export function Sparkline({ x, y, color, height = 40, minMax = 0 }: SparklineProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<uPlot | null>(null);

  // uPlot reads colour and y-floor through refs on every redraw, so changing
  // them does not require re-creating the chart.
  const colorRef = useRef(color);
  colorRef.current = color;
  const minMaxRef = useRef(minMax);
  minMaxRef.current = minMax;

  // Create the chart once, when the component appears.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const options: uPlot.Options = {
      width: el.clientWidth,
      height,
      pxAlign: false,
      cursor: { show: false },
      legend: { show: false },
      select: { show: false, left: 0, top: 0, width: 0, height: 0 },
      scales: {
        x: { time: false },
        y: { range: (_u, _min, max) => [0, Math.max(minMaxRef.current, max * 1.1)] },
      },
      axes: [{ show: false }, { show: false }],
      series: [
        {},
        {
          stroke: () => colorRef.current,
          fill: () => colorRef.current + "1f", // same colour, ~12% opacity
          width: 1.25,
          points: { show: false },
        },
      ],
    };

    const chart = new uPlot(options, [x, y], el);
    chartRef.current = chart;

    // Keep the chart as wide as its container when the window resizes.
    const observer = new ResizeObserver(() => {
      chart.setSize({ width: el.clientWidth, height });
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.destroy();
      chartRef.current = null;
    };
    // Data updates are handled by the effect below; we only build the chart once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height]);

  // Push new data into the existing chart (cheap) instead of rebuilding it.
  useEffect(() => {
    chartRef.current?.setData([x, y]);
  }, [x, y, color]);

  return <div ref={containerRef} style={{ height }} className="w-full" />;
}
