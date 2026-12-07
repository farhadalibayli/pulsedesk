import { PlaceholderPage } from "@/components/PlaceholderPage";

export default function OutageForecastPage() {
  return (
    <PlaceholderPage
      title="Outage Forecast"
      description="Estimate which tables are likely to fail in the next minutes."
      planned={[
        "Short-horizon risk score per table and per studio",
        "Leading indicators: latency drift, rising error rate, player drop-off",
        "Ranked watch list for the shift supervisor",
      ]}
    />
  );
}
