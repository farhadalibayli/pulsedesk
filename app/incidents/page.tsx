import { PlaceholderPage } from "@/components/PlaceholderPage";

export default function IncidentInboxPage() {
  return (
    <PlaceholderPage
      title="Incident Inbox"
      description="Every detected anomaly as an incident with an owner and a lifecycle."
      planned={[
        "Incidents opened automatically when a table leaves its normal behaviour",
        "Grouping of correlated incidents (e.g. a whole studio lagging at once)",
        "Severity, duration and affected metrics at a glance",
        "Acknowledge, assign and resolve workflow with notes",
      ]}
    />
  );
}
