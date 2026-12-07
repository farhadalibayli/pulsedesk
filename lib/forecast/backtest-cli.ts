/**
 * Command-line backtest of the Outage Forecast:
 *
 *   npm run backtest                         # seed 42, 6 simulated hours
 *   npm run backtest -- --seed 7 --hours 12
 *
 * Prints the same numbers the Outage Forecast screen shows.
 */
import { formatBacktest } from "./backtestText";
import { runForecastBacktest } from "./backtest";

function arg(name: string): number | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : undefined;
}

const result = runForecastBacktest({ seed: arg("seed"), hours: arg("hours") });
console.log(formatBacktest(result));
