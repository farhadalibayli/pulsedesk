# PulseDesk

Real-time anomaly monitor for live casino tables (roulette, blackjack,
baccarat). All telemetry is **simulated in the browser**: there is no backend,
so the app builds to a static site.

## Run it

```bash
npm install        # first time only
npm run dev        # development server at http://localhost:3000
```

Static build (output goes to `out/`, which can be uploaded to any static host):

```bash
npm run build
npm start          # serves out/ locally to preview the build
```

## How it works

```
lib/sim/worker.ts  (Web Worker, own thread)
   ├─ SimulationEngine.tick() once per second -> 24 samples
   └─ AnomalyDetector.process()               -> scores, baselines, status, events
        │  postMessage
        ▼
lib/sim/source.ts  WorkerTelemetrySource  (implements TelemetrySource)
        │  subscribe()
        ▼
lib/telemetry/store.ts  TelemetryStore: 15 min of samples + detection, events, floor summary
        │  useTelemetry() hook
        ▼
components/*  React UI (Live Floor, Table Detail, top bar, ...)
```

| Folder | What is in it |
| --- | --- |
| `lib/sim/` | The simulator: table roster, per-game normal ranges and fault rates (`profiles.ts`), engine, worker, source |
| `lib/detect/` | Adaptive anomaly detection: baselines, scoring, events, hard limits, self-test |
| `lib/telemetry/` | Browser-side store, React provider/hook |
| `components/` | UI building blocks |
| `app/` | One folder per screen (Next.js App Router) |

### Metrics per table (every second)

`videoLatencyMs`, `roundDurationSec`, `betsPerMinute`, `errorCount`, `activePlayers`.

### Simulated faults

| Fault | Effect |
| --- | --- |
| Stream lag | Latency climbs 2x to 12x, bets drop, players drift away |
| Stalled round | Round never finishes, so round duration climbs and betting stops |
| Error burst | Error count jumps for 10 to 40 s |
| Studio-wide lag | Every table in one studio lags at once (rare) |

Tune frequency and severity in `lib/sim/profiles.ts`.

### Anomaly detection (`lib/detect/`)

For each table and each metric (latency, round time, bets, errors) the
detector keeps an **adaptive baseline**: an EWMA mean and variance learned from
that table's own recent history (`baseline.ts`).

1. **Score** every new value as a z-score: how many standard deviations it
   is from normal, in the bad direction only.
2. **Sustain rule:** a metric is anomalous only if 3 of the last 5 seconds
   score 4 or more, so single spikes never alert.
3. **Events:** an anomaly event opens when that happens and closes after
   5 clean seconds. It records table, metric, start, end, peak score and a
   reason built from numbers ("Round time 41 s, normally 25-30 s").
4. **Status:** degraded = any sustained anomaly. Down = an anomaly of 20+ sd
   that also breaks the hard "degraded" limit. The fixed **hard limits**
   (`limits.ts`) remain as a safety net: the worse verdict wins.
5. **Learning:** the baseline only learns from clean seconds, so a fault is
   never learned as the new normal.

**Daily cycle:** bets are scored *per active player*, which cancels out the
daily traffic curve. The EWMA (about 100 s memory) follows slow drift such as
latency rising at peak load. Minimum variation floors are set **per game
type** in `config.ts`.

Hard limits (safety net):

| Metric | Degraded | Down |
| --- | --- | --- |
| Latency (avg of last 5 s) | 600 ms | 2 s |
| Errors in last 30 s | 5 | 25 |
| Round duration | 90 / 110 / 60 s | 180 / 220 / 120 s (roulette / blackjack / baccarat) |

### Self-test

```bash
npm run selftest                         # seed 42, 1 simulated hour
npm run selftest -- --seed 7 --hours 4   # other runs
```

It runs the simulator and detector together in Node and compares fixed
thresholds, adaptive only, and adaptive + limits against the simulator's log
of injected faults. Seed 42, 1 hour:

| Method | Caught | Missed | False alarms | Avg time to detect |
| --- | --- | --- | --- | --- |
| Fixed thresholds | 38 / 39 | 1 | 0 | 22.8 s |
| Adaptive only | 39 / 39 | 0 | 0 | 6.5 s |
| Adaptive + limits (used by the app) | 39 / 39 | 0 | 0 | 6.2 s |

### Using real data later

Write a class with the same five methods as `TelemetrySource`
(`lib/sim/types.ts`), for example one that reads a WebSocket, and change the
single `new WorkerTelemetrySource()` line in
`lib/telemetry/TelemetryProvider.tsx`.
