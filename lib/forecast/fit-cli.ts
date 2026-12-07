/**
 * Prints the forecast weights learned by the rule in fit.ts (training seed 1):
 *
 *   npm run fit-weights
 *
 * Copy the weights into FORECAST_CONFIG.weights (config.ts), then run
 * `npm run backtest` (seeds 42 and 7) to see how they do on unseen data.
 */
import { FIT_CONFIG, fitWeights } from "./fit";

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const rows = fitWeights();

console.log(`\nForecast weight fit  (training seed ${FIT_CONFIG.seed}, ${FIT_CONFIG.hours} h, fault within ${FIT_CONFIG.horizonMin} min)\n`);
console.log("Sign                 Present   Hit with  Hit without  Ratio  Avg x   Weight");
console.log("-".repeat(78));
for (const r of rows) {
  console.log(
    [
      r.key.padEnd(19),
      pct(r.presentShare).padStart(8),
      pct(r.hitWith).padStart(10),
      pct(r.hitWithout).padStart(12),
      r.ratio.toFixed(2).padStart(6),
      r.meanX.toFixed(2).padStart(6),
      (r.weight === 0 ? "0 (off)" : r.weight.toFixed(2)).padStart(8),
    ].join(" "),
  );
}
console.log(`\nweights: { ${rows.map((r) => `${r.key}: ${r.weight}`).join(", ")} }\n`);
