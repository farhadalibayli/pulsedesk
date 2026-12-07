/**
 * Incident settings: how anomaly events are grouped, how severity and player
 * impact are scored, and when incidents close. The logic in engine.ts and
 * severity.ts has no magic numbers; every number it uses lives here.
 */
export const INCIDENT_CONFIG = {
  // ---- Grouping ---------------------------------------------------------------

  /**
   * Same table: a new anomaly joins the table's incident if it starts while
   * the incident's anomalies are still going on, or within this long after
   * the last one ended.
   */
  sameTableGapMs: 60_000,

  /**
   * Studio-wide: when anomalies on at least `studioMinTables` different tables
   * of the same studio start within `studioWindowMs` of each other, they are
   * grouped into one studio incident (likely one shared cause, e.g. the
   * studio's stream encoder or network link).
   */
  studioWindowMs: 30_000,
  studioMinTables: 3,

  // ---- Lifecycle --------------------------------------------------------------

  /** Auto-resolve once every anomaly in the incident has been over for this long. */
  autoResolveAfterMs: 60_000,

  /**
   * The detector re-sends an open anomaly every second. If an open anomaly
   * has not been seen for this long (e.g. the page was reloaded and the old
   * simulator is gone) it is treated as ended at the last time it was seen.
   */
  staleEventMs: 5_000,

  /** History kept (in the browser's localStorage): newest incidents first. */
  maxStoredIncidents: 300,

  // ---- Severity -----------------------------------------------------------------
  //
  // severityScore = statusPoints[worst status]
  //               + perExtraTable  x (affected tables - 1)
  //               + per100Players  x (players affected / 100)
  //               + perMinute      x min(duration in minutes, maxMinutes)
  //
  //   critical  if severityScore >= thresholds.critical
  //   major     if severityScore >= thresholds.major
  //   minor     otherwise
  //
  // Worked examples (numbers below):
  //   1 table degraded, 300 players, 1 min   10 + 0  + 9  + 2  = 21  minor
  //   1 table down, 300 players, 2 min       30 + 0  + 9  + 4  = 43  major
  //   1 roulette table down, 400 players, 6 min  30 + 0 + 12 + 12 = 54  critical
  //   3 tables degraded, 600 players, 1 min  10 + 16 + 18 + 2  = 46  major
  //   Studio lag: 8 tables, 1,500 players    10 + 56 + 45 + ... >= 111 critical

  severity: {
    statusPoints: { degraded: 10, down: 30 },
    perExtraTable: 8,
    per100Players: 3,
    perMinute: 2,
    maxMinutes: 10,
    thresholds: { critical: 50, major: 25 },
  },

  // ---- Player impact ------------------------------------------------------------
  //
  // Players affected = sum over affected tables of the highest active player
  //                    count seen on that table while it was part of the incident.
  //
  // Impact (player-minutes) = sum over affected tables of
  //                    players on that table x minutes affected x statusShare
  //
  // statusShare says how badly those players were hit: a down table stops
  // the game for everyone (1.0); a degraded one (lag, slow rounds) spoils
  // the experience but play continues (0.5). Used to rank incidents of the
  // same severity, and shown in the Inbox.
  impact: {
    statusShare: { degraded: 0.5, down: 1.0 },
  },
} as const;

/** Sample on-call names offered by the Assign action. */
export const ASSIGNEES = ["On-call 1", "On-call 2", "On-call 3", "Studio lead", "Network team"] as const;

/** Who performs actions in this demo (there is no login). */
export const CURRENT_USER = "Operator";
