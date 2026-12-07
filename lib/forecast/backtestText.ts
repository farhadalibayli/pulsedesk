/**
 * Plain-text table of a forecast backtest (used by `npm run backtest` and
 * the self-test).
 */
import type { BacktestResult } from "./backtest";

export function formatBacktest(r: BacktestResult): string {
  const pct = (v: number) => `${(v * 100).toFixed(0)}%`.padStart(6);
  const lines: string[] = [];
  lines.push(`Outage forecast backtest  (seed ${r.seed}, ${r.hours} simulated hour(s), reading every ${r.stepSec} s)`);
  lines.push(
    `Healthy table readings: ${r.readings}; at high risk: ${(r.highShare * 100).toFixed(1)}%; ` +
      `warnings: ${r.warningsPerTableHour.toFixed(2)} per table-hour`,
  );
  lines.push("");
  lines.push("Horizon  Faults  Warned  Avg warning  Warnings  False  Hit rate  Chance  Lift  Avg forecast");
  lines.push("-".repeat(94));
  for (const h of r.horizons) {
    lines.push(
      [
        `${h.horizon} min`.padEnd(7),
        String(h.faults).padStart(6),
        pct(h.faultsWarned / Math.max(1, h.faults)).padStart(7),
        (h.avgWarningSec === null ? "-" : `${(h.avgWarningSec / 60).toFixed(1)} min`).padStart(12),
        String(h.warnings).padStart(9),
        pct(h.falseWarningRate),
        pct(h.highHitRate).padStart(9),
        pct(h.chanceRate).padStart(7),
        h.lift.toFixed(2).padStart(5),
        pct(h.meanForecast).padStart(13),
      ].join(" "),
    );
  }
  lines.push("");
  lines.push(`Verdict: ${r.verdict}`);
  return lines.join("\n");
}
