import { PlaceholderPage } from "@/components/PlaceholderPage";

export default function DetectorTuningPage() {
  return (
    <PlaceholderPage
      title="Detector Tuning"
      description="Control how sensitive anomaly detection is, per game type and per table."
      planned={[
        "Adaptive baselines learned from each table's own recent history",
        "Sensitivity sliders with a live preview of how many alerts they would raise",
        "Review of false positives and missed incidents",
      ]}
    />
  );
}
