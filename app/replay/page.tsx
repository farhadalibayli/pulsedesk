import { PlaceholderPage } from "@/components/PlaceholderPage";

export default function ReplayLabPage() {
  return (
    <PlaceholderPage
      title="Replay Lab"
      description="Re-run recorded telemetry through the detectors to test changes safely."
      planned={[
        "Replay a recorded window at 1x to 50x speed",
        "Inject synthetic faults (stream lag, stalled round, error burst) on demand",
        "Compare two detector configurations on the same data",
      ]}
    />
  );
}
