# PulseDesk

Real-time anomaly monitor for live casino tables (roulette, blackjack,
baccarat). All telemetry is **simulated in the browser**: there is no backend,
so the app builds to a static site.

**Live demo:** https://farhadalibayli.github.io/pulsedesk/

> Simulated data only. PulseDesk is a portfolio project and is not connected
> to any real casino, studio or operator system.

Built by Farhad Alibayli.

## Screens

| | |
| --- | --- |
| **Live Floor**: every table's health, every second ![Live Floor](docs/screenshots/live-floor.png) | **Table Detail**: 15 min per metric with adaptive normal band ![Table Detail](docs/screenshots/table-detail.png) |
| **Incident Inbox**: anomalies grouped into incidents, with workflow ![Incident Inbox](docs/screenshots/incident-inbox.png) | **Detector Tuning**: settings, profiles, evaluation, trade-off chart ![Detector Tuning](docs/screenshots/detector-tuning.png) |
| **Replay Lab**: inject faults, compare detection methods ![Replay Lab](docs/screenshots/replay-lab.png) | **Outage Forecast**: risk per table and studio, with an honest backtest ![Outage Forecast](docs/screenshots/outage-forecast.png) |
| **About**: what it is and how it works ![About](docs/screenshots/about.png) | |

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
        ├──────────────────────────────────────────────┐
        ▼                                              ▼
lib/telemetry/store.ts  TelemetryStore:      lib/incidents/store.ts  IncidentStore:
  15 min of samples + detection, events,       IncidentEngine (grouping, severity, auto-resolve)
  floor summary                                + localStorage + critical alerts
        │  useTelemetry() hook
        ▼
components/*  React UI (Live Floor, Table Detail, top bar, ...)
```

| Folder | What is in it |
| --- | --- |
| `lib/sim/` | The simulator: table roster, per-game normal ranges and fault rates (`profiles.ts`), engine, worker, source |
| `lib/detect/` | Adaptive anomaly detection: baselines, scoring, events, hard limits, self-test |
| `lib/incidents/` | Groups anomaly events into incidents: grouping, severity/impact, summaries, lifecycle, localStorage |
| `lib/telemetry/` | Browser-side store, React provider/hooks (telemetry, incidents, profiles) |
| `lib/lab/` | Detector Tuning evaluation, Replay Lab and forecast backtest jobs: scenarios, replay, report, their own Web Worker |
| `lib/forecast/` | Outage Forecast: formula and weights (`config.ts`), model, backtest |
| `docs/screenshots/` | README screenshots |
| `.github/workflows/` | Build and deploy to GitHub Pages |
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
   score 4 or more, so single spikes never alert. (These are the defaults;
   they can be changed per game type and metric on the Detector Tuning screen.)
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
npm run selftest                         # seed 42, 1 simulated hour (+ 6 h forecast backtest)
npm run selftest -- --seed 7 --hours 4   # other runs
npm run backtest                         # forecast backtest only (seed 42, 6 h)
```

It runs the simulator and detector together in Node and compares fixed
thresholds, adaptive only, and adaptive + limits against the simulator's log
of injected faults. Seed 42, 1 hour:

| Method | Caught | Missed | False alarms | Avg time to detect |
| --- | --- | --- | --- | --- |
| Fixed thresholds | 38 / 39 | 1 | 0 | 22.8 s |
| Adaptive only | 39 / 39 | 0 | 0 | 6.5 s |
| Adaptive + limits (used by the app) | 39 / 39 | 0 | 0 | 6.2 s |

It also feeds the incident engine and reports noise reduction and
studio-wide grouping:

| Run | Raw anomaly events | Incidents | Noise reduction | Studio-wide faults grouped |
| --- | --- | --- | --- | --- |
| Seed 42, 1 h | 70 | 30 | 57% | 1 / 1 |
| Seed 42, 6 h | 427 | 179 | 58% | 9 / 9 |
| Seed 7, 6 h | 379 | 173 | 54% | 6 / 6 (plus 1 studio incident from 4 unrelated faults that started within 30 s) |

### Incidents (`lib/incidents/`)

Raw anomaly events are grouped into **incidents**, which is what an operator
actually handles (Incident Inbox screen, "Open incidents" in the top bar).

**Grouping** (`engine.ts`):

1. *Same table:* an anomaly joins the table's unresolved incident if it starts
   while that table's anomalies are ongoing or within 60 s after they ended.
2. *Studio-wide:* when anomalies on 3+ tables of the same studio start within
   30 s of each other, their incidents are merged into one studio incident
   (likely shared cause: stream, network). The earliest incident keeps its id.

**Severity and impact** (`severity.ts`, numbers in `config.ts`):

```
severityScore = 10 (degraded) or 30 (down)
              + 8 x (tables - 1)
              + 3 x (players affected / 100)
              + 2 x minutes (max 10)
critical >= 50, major >= 25, else minor

players affected = sum of each table's peak players while affected
impact (player-min) = sum of players x minutes affected x (down 1.0, degraded 0.5)
```

**Lifecycle:** open -> acknowledged -> resolved. An incident auto-resolves 60 s
after all its anomalies ended and stays in history. Every anomaly, system
change and operator action (acknowledge, assign, note, resolve) is written to
its timeline with a timestamp.

**Summary** (`summary.ts`) is built only from numbers, e.g. *"Studio B: video
latency rose to 5.1 s on 8 tables (normally ~265 ms); bets fell by up to 95%
on 8 tables for 4 min 41 s. ~2,635 players affected."*

**Persistence:** incidents and actions are saved in `localStorage`
(key `pulsedesk.incidents.v1`, newest 300 kept). After a reload the simulator
starts a fresh history, so events from before the saved point are ignored
and anomalies that were still open are closed as "stopped reporting".

**Alerts:** when an incident becomes critical live, a toast appears and the
top-bar counter pulses.

### Detector Tuning (screen `/tuning`)

Per game type and per metric, three settings can be changed (`lib/detect/settings.ts`;
defaults from `lib/detect/config.ts`):

| Setting | Meaning | Default |
| --- | --- | --- |
| Sensitivity | sigma threshold a second must reach to count (lower = more sensitive) | 4 |
| Sustain | how many of the last N seconds must count | 3 of 5 |
| Baseline speed | EWMA alpha: how fast "normal" adapts (shown as memory in seconds) | 0.01 (latency, bets), 0.002 (round time, errors) |

**Profiles** (`lib/detect/profiles.ts`): settings are saved as named profiles
per game type in `localStorage` (key `pulsedesk.profiles.v1`). One profile per
game type is *active*; the live detector switches to it immediately (no
reload). "Reset to defaults" makes the built-in Default active again and keeps
the saved profiles.

**Evaluate** runs the self-test engine (`lib/detect/evaluate.ts`) in a separate
Web Worker (`lib/lab/worker.ts`) on a fixed seed (42), 1 h or 4 h of simulated
time, and shows caught / missed / false alarms / average time to detect for the
current settings, the defaults and the fixed thresholds. One simulation feeds
all detector variants at once; 1 h takes about 6-9 s, 4 h about 15-20 s.

**Trade-off chart:** the same run is scored at sensitivities 2 to 12 for one
game type (all four metrics together, or one chosen metric). Seed 42, 1 h,
roulette, all metrics:

| Sensitivity (sigma) | 2 | 3 | 4 (default) | 8 | 10 | 12 |
| --- | --- | --- | --- | --- | --- | --- |
| False alarms | 341 | 5 | 0 | 0 | 0 | 0 |
| Missed faults | 0 | 0 | 0 | 1 | 5 | 9 |

### Replay Lab (screen `/replay`)

Build a scenario (`lib/lab/scenarios.ts`): one or more faults, each with a
target (a table or a whole studio), type (stream lag, stalled round, error
burst), severity, start time and duration. Three samples are built in; your
own scenarios are saved in `localStorage` (key `pulsedesk.scenarios.v1`).

**Run** (`lib/lab/replay.ts`): seeded simulation, 10-minute fault-free
warm-up, then exactly the scenario's faults (random faults off). The same
scenario always replays the same way. It uses the live detector's active
profiles. Playback has play/pause, step, 1x/5x/20x and a scrubber; charts show
the affected tables with markers for when the adaptive detector (A), the fixed
thresholds (F) fired and when an incident opened (INC).

**Results:** time to detect per fault for

- *Adaptive*: the detector with the active profiles;
- *Fixed thresholds*: the hard limits alone;
- *15-min polling*: someone checks the dashboard every 15 minutes and sees the
  fixed thresholds at that moment. Every possible check time in the cycle is
  tried; the result is the chance a check catches the fault and the average
  delay when it does. Below 50% it is shown as "usually missed".

Sample results (default settings):

| Scenario | Adaptive | Fixed thresholds | 15-min polling |
| --- | --- | --- | --- |
| Single table stream lag (5x, 75 s) | 6 s | 12 s | usually missed (7%) |
| Stalled roulette round (150 s) | 15 s | 1 min 21 s | usually missed (13%) |
| Studio-wide network lag (4x, 90 s) | 4 s | 10 s | usually missed (9%) |

**Export report** downloads a Markdown summary (`lib/lab/report.ts`): faults,
time-to-detect table, incidents, timeline and method notes.

### Outage Forecast (screen `/forecast`, `lib/forecast/`)

For each healthy table: the chance it becomes degraded or down in the next 5,
15 and 30 minutes; for each studio: the chance at least one of its tables
does. Ranked list, studio heatmap, and a reason per table built from the
numbers (e.g. *"Latency up 42% in 10 min and 2 anomalies in the last 15 min:
2.4x the normal rate."*).

The model is a simple hazard formula, no machine learning (all weights in
`lib/forecast/config.ts`):

```
multiplier = exp(w1*x1 + ... + w8*x8)          (max 8x)
rate       = normal rate x multiplier          (normal rate learned from the floor)
P(H min)   = 1 - exp(-rate x H)
studio     = 1 - product of (1 - P(table))
```

Warning signs (x): anomalies in the last 15 min, latency rise over 10 min,
errors above normal, drop in bets per player, a metric recently unusual,
incident on the table or studio-wide incident in the last 30 min, and traffic
(time of day) against table capacity. Weights are set by hand, not fitted.

**Backtest** (`backtest.ts`, also on the screen): simulator + detector +
incident engine for 6 h on seed 42, forecast every 30 s, compared with the
simulator's log of injected faults. A warning = risk turns "high" (2x the
normal rate) on a healthy table.

| Horizon | Faults warned | Avg lead | False warnings | Hit rate vs chance | Lift |
| --- | --- | --- | --- | --- | --- |
| 5 min | 75 / 197 (38%) | 4.3 min | 90% | 11% vs 14% | 0.76 |
| 15 min | 113 / 197 (57%) | 12.1 min | 68% | 31% vs 38% | 0.81 |
| 30 min | 144 / 197 (73%) | 23.4 min | 42% | 55% vs 63% | 0.87 |

**Honest verdict: weak.** A high-risk warning is followed by a fault *less*
often than a random healthy moment is (lift below 1; seed 7 gives about 1.0).
The reason is the simulator: faults start at random (every table has the same
small chance every second, with no build-up), so nothing in the data can
predict them, and tables that just had a problem are flagged although they are
no more likely to break again. Checked sign by sign: none of the eight signs
has a lift above about 1.05. Real stream failures often build up (latency
creep, error trickles); the forecast machinery and this backtest are ready to
be judged on such data, but on this simulator the forecast should be read as
a watch list of recently troubled tables, not a prediction.

### About (screen `/about`)

What PulseDesk is, the problem, how detection and grouping work, the key
self-test numbers and the tech stack. The top bar shows a **Simulated data**
label on every screen.

### Using real data later

Write a class with the same six methods as `TelemetrySource`
(`lib/sim/types.ts`), for example one that reads a WebSocket, and change the
single `new WorkerTelemetrySource()` line in
`lib/telemetry/TelemetryProvider.tsx`.

## Deploy (GitHub Pages)

`.github/workflows/deploy.yml` builds and publishes the site on every push to
`main`. The site is served from a sub-folder (`/pulsedesk/`), so the workflow
sets `PAGES_BASE_PATH=/pulsedesk`; local builds leave it empty and work at the
root of any static host. In the repository: Settings -> Pages -> Source:
**GitHub Actions** (one time).
