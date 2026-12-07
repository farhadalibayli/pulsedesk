/**
 * Incident Inbox page (/incidents, or /incidents?id=INC-0042 to open one).
 *
 * The inbox reads the `?id=` search parameter. In a static export that is
 * only known in the browser, so Next.js requires a <Suspense> boundary
 * around the component that reads it.
 */
import { Suspense } from "react";
import { IncidentInbox } from "@/components/IncidentInbox";

export default function IncidentInboxPage() {
  return (
    <Suspense fallback={<div className="p-4 text-[12px] text-faint">Loading incidents…</div>}>
      <IncidentInbox />
    </Suspense>
  );
}
