/**
 * Time formatting helpers. All times are shown in the VIEWER'S local time
 * zone, with the zone name where space allows.
 */

/** "14:05:09" in local time, 24-hour clock. */
/**
 * Time-axis settings shared by the time charts (uPlot): ticks only on round
 * steps (10 s ... 1 h) at least 80 px apart, labelled "HH:MM" when the step
 * is whole minutes and "HH:MM:SS" otherwise (so labels never repeat).
 */
export const TIME_AXIS = {
  space: 80,
  incrs: [10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600],
  values: (_u: unknown, splits: number[], _axisIdx: number, _space: number, incr: number) =>
    splits.map((v) => formatTime(v * 1000).slice(0, incr % 60 === 0 ? 5 : 8)),
};

export function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

/** "2026-12-07" in local time. */
export function formatDate(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Short name of the viewer's time zone, e.g. "GMT+4" or "CET". */
export function timeZoneLabel(date = new Date()): string {
  const parts = new Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts(date);
  return parts.find((p) => p.type === "timeZoneName")?.value ?? "";
}

/** 95000 -> "1m 35s", 8000 -> "8s". */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}
