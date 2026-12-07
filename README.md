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
   └─ SimulationEngine.tick() once per second -> 24 samples
        │  postMessage
        ▼
lib/sim/source.ts  WorkerTelemetrySource  (implements TelemetrySource)
        │  subscribe()
        ▼
lib/telemetry/store.ts  TelemetryStore: 15 min history, status, floor summary
        │  useTelemetry() hook
        ▼
components/*  React UI (Live Floor, top bar, ...)
```

| Folder | What is in it |
| --- | --- |
| `lib/sim/` | The simulator: table roster, per-game normal ranges and fault rates (`profiles.ts`), engine, worker, source |
| `lib/telemetry/` | Browser-side store, fixed-threshold status rules, React provider/hook |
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

### Status rules (fixed thresholds, `lib/telemetry/status.ts`)

| Metric | Degraded | Down |
| --- | --- | --- |
| Latency (avg of last 5 s) | 600 ms | 2 s |
| Errors in last 30 s | 5 | 25 |
| Round duration | 90 / 110 / 60 s | 180 / 220 / 120 s (roulette / blackjack / baccarat) |

### Using real data later

Write a class with the same five methods as `TelemetrySource`
(`lib/sim/types.ts`), for example one that reads a WebSocket, and change the
single `new WorkerTelemetrySource()` line in
`lib/telemetry/TelemetryProvider.tsx`.
