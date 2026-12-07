/**
 * IncidentEngine: groups anomaly events into incidents and runs their
 * lifecycle (open -> acknowledged -> resolved).
 *
 * Grouping rules (numbers in config.ts)
 * -------------------------------------
 * For each NEW anomaly event, in order of start time:
 *   1. Same table: if an unresolved incident already contains this table and
 *      that table's anomalies are still going on or ended less than 60 s
 *      before this one started, the event joins that incident.
 *   2. Studio already grouped: if an unresolved studio incident exists for
 *      this studio and one of its anomalies started within 30 s of this one,
 *      the event joins it.
 *   3. Otherwise the event starts a new table incident.
 * Then the studio check: if anomalies on 3+ different tables of the same
 * studio started within 30 s of this one, their table incidents are merged
 * into one studio-wide incident (likely shared cause such as the studio's
 * stream or network). The earliest incident is promoted, so its id is kept.
 *
 * Lifecycle
 * ---------
 * - Severity, players affected, impact, title and summary are recomputed on
 *   every update (see severity.ts and summary.ts).
 * - Auto-resolve: when every anomaly in the incident has been over for 60 s,
 *   the incident is resolved. It stays in the history.
 * - Operator actions (acknowledge, assign, note, resolve) are applied with
 *   `act()`, and every change is written to the incident's timeline.
 *
 * Like the detector, this class is pure logic: no timers, no browser APIs.
 * The browser wraps it in IncidentStore (localStorage, alerts); the
 * self-test runs it directly in Node.
 */
import { METRICS } from "@/lib/detect/metrics";
import type { AnomalyEvent, TableFrame } from "@/lib/detect/types";
import { studioLabel, TABLES_BY_ID } from "@/lib/sim/roster";
import { INCIDENT_CONFIG as CFG, CURRENT_USER } from "./config";
import { activityEnd, scoreIncident } from "./severity";
import { buildSummary, buildTitle } from "./summary";
import type {
  Incident,
  IncidentAction,
  IncidentEngineState,
  TimelineEntry,
  TrackedEvent,
} from "./types";

export interface IngestResult {
  /** Incidents that became critical during this call (new, escalated or merged). */
  newlyCritical: Incident[];
  /** Did anything change? */
  changed: boolean;
}

const tableName = (id: string) => TABLES_BY_ID[id]?.name ?? id;

export class IncidentEngine {
  private state: IncidentEngineState;
  /** Fast lookup: anomaly event id -> the incident holding it. */
  private byEvent = new Map<string, Incident>();
  /**
   * Events that started at or before this time are ignored. After a page
   * reload the simulator invents a fresh 15-minute history; the saved
   * incidents already cover that period, so its events must not be added twice.
   */
  private ignoreBefore: number;

  constructor(saved?: IncidentEngineState | null) {
    this.state = saved ?? { nextNumber: 1, incidents: [], lastTs: 0 };
    this.ignoreBefore = saved?.lastTs ?? 0;
    for (const inc of this.state.incidents) {
      for (const e of inc.events) this.byEvent.set(e.id, inc);
    }
  }

  // ---- Reading ------------------------------------------------------------------

  /** All incidents (unsorted). Treat as read-only. */
  get incidents(): Incident[] {
    return this.state.incidents;
  }

  get(id: string): Incident | undefined {
    return this.state.incidents.find((i) => i.id === id);
  }

  openCount(): number {
    return this.state.incidents.filter((i) => i.status !== "resolved").length;
  }

  /** State to save. Keeps the newest incidents only. */
  snapshot(): IncidentEngineState {
    const incidents = [...this.state.incidents]
      .sort((a, b) => b.startedTs - a.startedTs)
      .slice(0, CFG.maxStoredIncidents);
    return { ...this.state, incidents };
  }

  // ---- Feeding data -----------------------------------------------------------------

  /**
   * Process one batch from the detector: new/updated anomaly events plus the
   * frames of the same seconds (used for player counts and the current time).
   */
  ingest(frames: TableFrame[], events: AnomalyEvent[]): IngestResult {
    let now = this.state.lastTs;
    for (const f of frames) if (f.sample.ts > now) now = f.sample.ts;
    for (const e of events) now = Math.max(now, e.endTs ?? e.startTs);

    const severityBefore = new Map(this.state.incidents.map((i) => [i.id, i.severity]));
    const touched = new Set<Incident>();

    // 1. Events, oldest first so grouping sees them in the order they happened.
    for (const ev of [...events].sort((a, b) => a.startTs - b.startTs)) {
      if (ev.startTs <= this.ignoreBefore) continue; // period already covered by saved incidents
      const existing = this.byEvent.get(ev.id);
      if (existing) {
        this.updateEvent(existing, ev, now);
        touched.add(existing);
      } else {
        touched.add(this.addEvent(ev, now));
      }
    }

    // 2. Player counts: peak players on each affected table while it is affected.
    this.trackPlayers(frames);

    // 3. Events that stopped arriving (e.g. after a reload) count as ended.
    for (const inc of this.unresolved()) {
      for (const e of inc.events) {
        if (e.endTs === null && now - e.lastSeenTs > CFG.staleEventMs) {
          e.endTs = e.lastSeenTs;
          this.log(inc, { ts: e.endTs, kind: "anomaly", text: `${METRICS[e.metric].label} anomaly on ${tableName(e.tableId)} stopped reporting` });
          touched.add(inc);
        }
      }
    }

    // 4. Recompute numbers and text; 5. auto-resolve.
    const newlyCritical: Incident[] = [];
    for (const inc of this.unresolved()) {
      this.refresh(inc, now, severityBefore.get(inc.id));
      if (inc.severity === "critical" && severityBefore.get(inc.id) !== "critical") newlyCritical.push(inc);

      const lastEnd = activityEnd(inc.events, Number.POSITIVE_INFINITY);
      if (lastEnd !== Number.POSITIVE_INFINITY && now - lastEnd >= CFG.autoResolveAfterMs) {
        inc.status = "resolved";
        inc.resolvedBy = "auto";
        inc.resolvedTs = lastEnd + CFG.autoResolveAfterMs;
        inc.updatedTs = inc.resolvedTs;
        inc.summary = buildSummary(inc, now);
        this.log(inc, { ts: inc.resolvedTs, kind: "system", text: "Auto-resolved: all anomalies ended 60 s ago" });
        touched.add(inc);
      }
    }

    this.state.lastTs = now;
    return { newlyCritical, changed: touched.size > 0 || frames.length > 0 };
  }

  // ---- Operator actions -----------------------------------------------------------

  /** Apply an operator action. `ts` defaults to the wall clock. Returns false if not applicable. */
  act(id: string, action: IncidentAction, ts = Date.now()): boolean {
    const inc = this.get(id);
    if (!inc) return false;
    const actor = CURRENT_USER;

    switch (action.type) {
      case "acknowledge":
        if (inc.status !== "open") return false;
        inc.status = "acknowledged";
        this.log(inc, { ts, kind: "action", actor, text: "Acknowledged" });
        break;
      case "assign":
        if (inc.assignee === action.assignee) return false;
        this.log(inc, {
          ts,
          kind: "action",
          actor,
          text: inc.assignee ? `Reassigned from ${inc.assignee} to ${action.assignee}` : `Assigned to ${action.assignee}`,
        });
        inc.assignee = action.assignee;
        break;
      case "note": {
        const text = action.text.trim();
        if (!text) return false;
        this.log(inc, { ts, kind: "note", actor, text });
        break;
      }
      case "resolve":
        if (inc.status === "resolved") return false;
        inc.status = "resolved";
        inc.resolvedBy = "manual";
        inc.resolvedTs = ts;
        this.log(inc, { ts, kind: "action", actor, text: "Resolved" });
        break;
    }
    inc.updatedTs = ts;
    return true;
  }

  // ---- Internals ------------------------------------------------------------------

  private unresolved(): Incident[] {
    return this.state.incidents.filter((i) => i.status !== "resolved");
  }

  private log(inc: Incident, entry: TimelineEntry): void {
    inc.timeline.push(entry);
  }

  /** A newer version of an event we already hold (the detector re-sends open events every second). */
  private updateEvent(inc: Incident, ev: AnomalyEvent, now: number): void {
    const tracked = inc.events.find((e) => e.id === ev.id);
    if (!tracked) return;
    const wentDown = tracked.severity !== "down" && ev.severity === "down";
    const ended = tracked.endTs === null && ev.endTs !== null;
    Object.assign(tracked, ev, { lastSeenTs: ev.endTs ?? now });

    if (wentDown) {
      this.log(inc, { ts: now, kind: "anomaly", text: `${tableName(ev.tableId)} is DOWN: ${ev.reason}` });
      inc.updatedTs = now;
    }
    if (ended && ev.endTs !== null) {
      this.log(inc, {
        ts: ev.endTs,
        kind: "anomaly",
        text: `${METRICS[ev.metric].label} back to normal on ${tableName(ev.tableId)} (peak ${METRICS[ev.metric].format(ev.peakValue)})`,
      });
      inc.updatedTs = Math.max(inc.updatedTs, ev.endTs);
    }
  }

  /** Route a brand-new event to an incident (rules 1-3), then run the studio check. */
  private addEvent(ev: AnomalyEvent, now: number): Incident {
    const studio = TABLES_BY_ID[ev.tableId]?.studio ?? "A";
    const open = this.unresolved();

    // Rule 1: same table, overlapping or within 60 s.
    let target = open.find((inc) => {
      const own = inc.events.filter((e) => e.tableId === ev.tableId);
      return own.length > 0 && ev.startTs - activityEnd(own, now) <= CFG.sameTableGapMs;
    });

    // Rule 2: this studio already has a studio-wide incident that started around the same time.
    target ??= open.find(
      (inc) =>
        inc.scope === "studio" &&
        inc.studio === studio &&
        inc.events.some((e) => Math.abs(e.startTs - ev.startTs) <= CFG.studioWindowMs),
    );

    // Rule 3: a new table incident.
    if (!target) {
      target = this.createIncident(ev, studio);
    }

    this.attach(target, ev, now);
    if (target.scope === "table") target = this.checkStudioWide(target, ev, now);
    return target;
  }

  private createIncident(ev: AnomalyEvent, studio: Incident["studio"]): Incident {
    const inc: Incident = {
      id: `INC-${String(this.state.nextNumber++).padStart(4, "0")}`,
      title: "",
      scope: "table",
      studio,
      tables: [],
      metrics: [],
      severity: "minor",
      severityScore: 0,
      playersAffected: 0,
      impact: 0,
      status: "open",
      resolvedBy: null,
      assignee: null,
      startedTs: ev.startTs,
      updatedTs: ev.startTs,
      resolvedTs: null,
      summary: "",
      events: [],
      timeline: [],
      mergedFrom: [],
    };
    this.state.incidents.push(inc);
    return inc;
  }

  /** Put an event into an incident and log it. */
  private attach(inc: Incident, ev: AnomalyEvent, now: number): void {
    inc.events.push({ ...ev, lastSeenTs: ev.endTs ?? now });
    this.byEvent.set(ev.id, inc);
    if (!inc.tables.some((t) => t.tableId === ev.tableId)) {
      inc.tables.push({ tableId: ev.tableId, peakPlayers: 0, worst: ev.severity });
    }
    if (!inc.metrics.includes(ev.metric)) inc.metrics.push(ev.metric);
    inc.startedTs = Math.min(inc.startedTs, ev.startTs);
    inc.updatedTs = Math.max(inc.updatedTs, ev.startTs);
    this.log(inc, { ts: ev.startTs, kind: "anomaly", text: `${tableName(ev.tableId)}: ${ev.reason}` });
  }

  /**
   * Studio check: did anomalies on 3+ tables of this studio start within
   * 30 s of `ev`? If so, merge their table incidents into one studio incident.
   */
  private checkStudioWide(inc: Incident, ev: AnomalyEvent, now: number): Incident {
    const candidates = this.unresolved().filter(
      (i) =>
        i.studio === inc.studio &&
        i.events.some((e) => Math.abs(e.startTs - ev.startTs) <= CFG.studioWindowMs),
    );
    const tables = new Set<string>();
    for (const i of candidates) {
      for (const e of i.events) if (Math.abs(e.startTs - ev.startTs) <= CFG.studioWindowMs) tables.add(e.tableId);
    }
    if (tables.size < CFG.studioMinTables) return inc;

    // An existing studio incident takes the others; otherwise promote the earliest one.
    const target =
      candidates.find((i) => i.scope === "studio") ?? [...candidates].sort((a, b) => a.startedTs - b.startedTs)[0];
    const others = candidates.filter((i) => i !== target);
    const wasStudio = target.scope === "studio";
    target.scope = "studio";
    for (const other of others) this.merge(target, other);

    // Grouping "happens" when the last of the clustered anomalies started
    // (matters for the instant 15-minute backfill, where `now` is its end).
    let groupedAt = 0;
    for (const i of candidates) {
      for (const e of i.events) if (Math.abs(e.startTs - ev.startTs) <= CFG.studioWindowMs) groupedAt = Math.max(groupedAt, e.startTs);
    }
    groupedAt = Math.min(now, groupedAt);

    this.log(target, {
      ts: groupedAt,
      kind: "system",
      text: wasStudio
        ? `${others.map((o) => o.id).join(", ")} merged in: same studio, started within 30 s`
        : `Grouped as studio-wide: ${tables.size} tables in ${studioLabel(target.studio)} started within 30 s` +
          (others.length ? ` (merged ${others.map((o) => o.id).join(", ")})` : ""),
    });
    target.updatedTs = Math.max(target.updatedTs, groupedAt);
    return target;
  }

  /** Move everything from `source` into `target` and delete `source`. */
  private merge(target: Incident, source: Incident): void {
    for (const e of source.events) {
      target.events.push(e);
      this.byEvent.set(e.id, target);
    }
    for (const t of source.tables) {
      const mine = target.tables.find((x) => x.tableId === t.tableId);
      if (mine) {
        mine.peakPlayers = Math.max(mine.peakPlayers, t.peakPlayers);
        if (t.worst === "down") mine.worst = "down";
      } else target.tables.push({ ...t });
    }
    for (const m of source.metrics) if (!target.metrics.includes(m)) target.metrics.push(m);
    target.timeline.push(...source.timeline);
    target.timeline.sort((a, b) => a.ts - b.ts);
    target.startedTs = Math.min(target.startedTs, source.startedTs);
    target.assignee ??= source.assignee;
    if (source.status === "acknowledged" && target.status === "open") target.status = "acknowledged";
    target.mergedFrom.push(source.id, ...source.mergedFrom);
    this.state.incidents = this.state.incidents.filter((i) => i !== source);
  }

  /** Update each affected table's peak player count from this batch's frames. */
  private trackPlayers(frames: TableFrame[]): void {
    const open = this.unresolved();
    if (open.length === 0) return;
    for (const { sample } of frames) {
      for (const inc of open) {
        const table = inc.tables.find((t) => t.tableId === sample.tableId);
        if (!table) continue;
        // Only count seconds when one of this table's anomalies was going on.
        const affected = inc.events.some(
          (e) => e.tableId === sample.tableId && sample.ts >= e.startTs && (e.endTs === null || sample.ts <= e.endTs),
        );
        if (affected && sample.activePlayers > table.peakPlayers) table.peakPlayers = sample.activePlayers;
      }
    }
  }

  /** Recompute severity, impact, title and summary. Logs severity changes. */
  private refresh(inc: Incident, now: number, before: Incident["severity"] | undefined): void {
    for (const t of inc.tables) {
      if (inc.events.some((e) => e.tableId === t.tableId && e.severity === "down")) t.worst = "down";
    }
    const score = scoreIncident(inc, now);
    inc.severity = score.severity;
    inc.severityScore = score.severityScore;
    inc.playersAffected = score.playersAffected;
    inc.impact = score.impact;
    inc.title = buildTitle(inc);
    inc.summary = buildSummary(inc, now);

    if (before !== undefined && before !== inc.severity) {
      this.log(inc, { ts: now, kind: "system", text: `Severity raised to ${inc.severity}` });
      inc.updatedTs = now;
    }
  }
}
