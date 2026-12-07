"use client";

/**
 * Small toast in the bottom-right corner when a new critical incident opens.
 * Disappears after 8 seconds or when dismissed; clicking it opens the
 * incident in the Inbox. Lives in the root layout, so it shows on every page.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import type { CriticalAlert } from "@/lib/incidents/store";
import { useIncidents } from "@/lib/telemetry/TelemetryProvider";

const SHOW_MS = 8_000;

export function CriticalToast() {
  const { incidentStore } = useIncidents();
  const alert = incidentStore.getAlert();
  const [visible, setVisible] = useState<CriticalAlert | null>(null);

  // Show each new alert (identified by its sequence number) once.
  const seq = alert?.seq ?? 0;
  useEffect(() => {
    if (!alert) return;
    setVisible(alert);
    const id = setTimeout(() => setVisible(null), SHOW_MS);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new seq should re-trigger
  }, [seq]);

  if (!visible) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="toast-in fixed bottom-4 right-4 z-50 w-[360px] border border-crit/50 bg-panel shadow-lg shadow-black/40"
    >
      <div className="flex items-start gap-3 px-3 py-2.5">
        <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-crit" aria-hidden="true" />
        <Link href={`/incidents?id=${visible.incidentId}`} className="min-w-0 flex-1" onClick={() => setVisible(null)}>
          <div className="text-[10px] font-medium uppercase tracking-wider text-crit">
            New critical incident · <span className="num">{visible.incidentId}</span>
          </div>
          <div className="truncate text-[13px] text-text">{visible.title}</div>
          <div className="line-clamp-2 text-[11px] text-muted">{visible.summary}</div>
        </Link>
        <button
          type="button"
          onClick={() => setVisible(null)}
          className="text-[11px] text-faint hover:text-text"
          aria-label="Dismiss"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
