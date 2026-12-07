/**
 * Status colours and the small status pill used on tiles and pages.
 */
import type { TableStatus } from "@/lib/telemetry/status";

/** Hex colour per status (also used by charts, which need real colour values). */
export const STATUS_COLOR: Record<TableStatus, string> = {
  healthy: "#3fb68b",
  degraded: "#e0a43a",
  down: "#ef5350",
};

export const STATUS_LABEL: Record<TableStatus, string> = {
  healthy: "Healthy",
  degraded: "Degraded",
  down: "Down",
};

/** Tailwind text-colour class per status. */
export const STATUS_TEXT: Record<TableStatus, string> = {
  healthy: "text-ok",
  degraded: "text-warn",
  down: "text-crit",
};

export function StatusBadge({ status }: { status: TableStatus }) {
  const styles: Record<TableStatus, string> = {
    healthy: "border-ok/30 bg-ok/10 text-ok",
    degraded: "border-warn/40 bg-warn/10 text-warn",
    down: "border-crit/50 bg-crit/15 text-crit",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-sm border px-1.5 py-px text-[10px] font-medium uppercase tracking-wider ${styles[status]}`}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: STATUS_COLOR[status] }} />
      {STATUS_LABEL[status]}
    </span>
  );
}
