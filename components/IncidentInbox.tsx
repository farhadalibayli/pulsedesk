"use client";

/**
 * Incident Inbox screen.
 *
 * Layout:
 *   left   ranked incident list (active first, then severity, then impact)
 *          with filters (status, severity, studio) and a search box
 *   right  the selected incident: summary, actions (acknowledge, assign,
 *          note, resolve), numbers, affected tables, metric charts around the
 *          incident window, and the timeline
 *
 * The selected incident is kept in the URL (/incidents?id=INC-0042), so the
 * toast can link straight to it and the browser's back button works.
 */
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState, useSyncExternalStore } from "react";
import { METRICS } from "@/lib/detect/metrics";
import { ASSIGNEES } from "@/lib/incidents/config";
import { activityEnd } from "@/lib/incidents/severity";
import { formatSpan } from "@/lib/incidents/summary";
import {
  INCIDENT_STATUSES,
  SEVERITIES,
  type Incident,
  type IncidentAction,
  type IncidentSeverity,
  type IncidentStatus,
  type TimelineEntry,
} from "@/lib/incidents/types";
import { formatDate, formatTime } from "@/lib/format";
import { STUDIOS, studioLabel, TABLES_BY_ID } from "@/lib/sim/roster";
import type { StudioId } from "@/lib/sim/types";
import { useIncidents, useTelemetry } from "@/lib/telemetry/TelemetryProvider";
import { IncidentMetricChart } from "./IncidentMetricChart";
import { StatusBadge } from "./StatusBadge";

// ---- Colours and labels -------------------------------------------------------------

const SEVERITY_HEX: Record<IncidentSeverity, string> = { critical: "#ef5350", major: "#e0a43a", minor: "#8a93a0" };
const SEVERITY_STYLE: Record<IncidentSeverity, string> = {
  critical: "border-crit/50 bg-crit/15 text-crit",
  major: "border-warn/40 bg-warn/10 text-warn",
  minor: "border-line-strong bg-panel-2 text-muted",
};
const STATUS_STYLE: Record<IncidentStatus, string> = {
  open: "text-text",
  acknowledged: "text-accent",
  resolved: "text-ok",
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Time, with the date in front when it is not today. */
function stamp(ts: number): string {
  const today = formatDate(Date.now());
  const day = formatDate(ts);
  return day === today ? formatTime(ts) : `${day} ${formatTime(ts)}`;
}

// ---- Filters ------------------------------------------------------------------------

interface Filters {
  status: IncidentStatus | null;
  severity: IncidentSeverity | null;
  studio: StudioId | null;
  query: string;
}
const NO_FILTERS: Filters = { status: null, severity: null, studio: null, query: "" };

function matches(inc: Incident, f: Filters): boolean {
  if (f.status && inc.status !== f.status) return false;
  if (f.severity && inc.severity !== f.severity) return false;
  if (f.studio && inc.studio !== f.studio) return false;
  const q = f.query.trim().toLowerCase();
  if (!q) return true;
  const haystack = [
    inc.id,
    inc.title,
    inc.summary,
    inc.assignee ?? "",
    ...inc.tables.map((t) => `${t.tableId} ${TABLES_BY_ID[t.tableId]?.name ?? ""}`),
    ...inc.timeline.filter((e) => e.kind === "note").map((e) => e.text),
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(q);
}

// ---- Screen -------------------------------------------------------------------------

const noopSubscribe = () => () => {};

/**
 * Saved incidents are restored from localStorage only in the browser, and
 * this screen hydrates late (inside <Suspense>), so it renders its content
 * only once it is running in the browser. Otherwise React would see the
 * pre-rendered "0 incidents" HTML disagree with the restored data.
 */
export function IncidentInbox() {
  const inBrowser = useSyncExternalStore(noopSubscribe, () => true, () => false);
  if (!inBrowser) return <div className="p-4 text-[12px] text-faint">Loading incidents…</div>;
  return <InboxContent />;
}

function InboxContent() {
  const { incidentStore, version } = useIncidents();
  const { store, version: telemetryVersion } = useTelemetry();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` is the change signal
  const all = useMemo(() => incidentStore.getIncidents(), [incidentStore, version]);
  const list = all.filter((i) => matches(i, filters));
  const now = store.getLatestTs() || Date.now();

  const requestedId = params.get("id");
  const selected = (requestedId ? incidentStore.getIncident(requestedId) : undefined) ?? list[0] ?? null;
  const select = (id: string) => router.replace(`${pathname}?id=${id}`, { scroll: false });

  const counts = {
    open: all.filter((i) => i.status === "open").length,
    acknowledged: all.filter((i) => i.status === "acknowledged").length,
    resolved: all.filter((i) => i.status === "resolved").length,
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* ---- Header + filters ---- */}
      <div className="flex flex-col gap-3 border-b border-line px-4 pb-3 pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h1 className="text-[16px] font-semibold tracking-tight">Incident Inbox</h1>
            <p className="text-[12px] text-muted">
              Related anomalies grouped into incidents: same table within 60 s, or 3+ tables in one studio within 30 s.
            </p>
          </div>
          <div className="num flex gap-4 text-[12px] text-muted">
            <span>
              <span className="text-text">{counts.open}</span> open
            </span>
            <span>
              <span className="text-accent">{counts.acknowledged}</span> acknowledged
            </span>
            <span>
              <span className="text-ok">{counts.resolved}</span> resolved
            </span>
          </div>
        </div>
        <FilterRow filters={filters} onChange={setFilters} shown={list.length} total={all.length} />
      </div>

      {/* ---- List + detail ---- */}
      <div className="grid min-h-0 flex-1 grid-cols-[380px_minmax(0,1fr)]">
        <ul className="min-h-0 overflow-y-auto border-r border-line" aria-label="Incidents">
          {list.length === 0 ? (
            <li className="px-4 py-8 text-center text-[12px] text-faint">
              {all.length === 0 ? "No incidents yet. They appear here as anomalies are detected." : "No incidents match the filters."}
            </li>
          ) : (
            list.map((inc) => (
              <IncidentRow key={inc.id} inc={inc} now={now} selected={inc.id === selected?.id} onSelect={() => select(inc.id)} />
            ))
          )}
        </ul>
        <div className="min-h-0 overflow-y-auto">
          {selected ? (
            <IncidentDetail
              key={selected.id}
              inc={selected}
              now={now}
              telemetryVersion={telemetryVersion}
              onAct={(action) => incidentStore.act(selected.id, action)}
            />
          ) : (
            <p className="px-4 py-8 text-center text-[12px] text-faint">Select an incident.</p>
          )}
        </div>
      </div>
    </div>
  );
}

// ---- Filter row ---------------------------------------------------------------------

function FilterRow({
  filters,
  onChange,
  shown,
  total,
}: {
  filters: Filters;
  onChange: (f: Filters) => void;
  shown: number;
  total: number;
}) {
  const active = Boolean(filters.status || filters.severity || filters.studio || filters.query);
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      <Segmented
        label="Status"
        options={INCIDENT_STATUSES.map((s) => ({ value: s, label: cap(s) }))}
        value={filters.status}
        onChange={(status) => onChange({ ...filters, status })}
      />
      <Segmented
        label="Severity"
        options={SEVERITIES.map((s) => ({
          value: s,
          label: (
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: SEVERITY_HEX[s] }} />
              {cap(s)}
            </span>
          ),
        }))}
        value={filters.severity}
        onChange={(severity) => onChange({ ...filters, severity })}
      />
      <Segmented
        label="Studio"
        options={STUDIOS.map((s) => ({ value: s, label: s }))}
        value={filters.studio}
        onChange={(studio) => onChange({ ...filters, studio })}
      />
      <label className="flex items-center gap-2">
        <span className="text-[10px] uppercase tracking-wider text-faint">Search</span>
        <input
          name="incident-search"
          aria-label="Search incidents"
          type="search"
          value={filters.query}
          onChange={(e) => onChange({ ...filters, query: e.target.value })}
          placeholder="INC-0042, roulette, On-call 1…"
          className="h-7 w-56 rounded-sm border border-line bg-panel px-2 text-[12px] text-text placeholder:text-faint focus:border-accent/60 focus:outline-none"
        />
      </label>
      <div className="ml-auto flex items-center gap-3 text-[12px] text-muted">
        <span>
          Showing <span className="num text-text">{shown}</span> of <span className="num">{total}</span>
        </span>
        {active && (
          <button type="button" onClick={() => onChange(NO_FILTERS)} className="text-accent hover:underline">
            Clear filters
          </button>
        )}
      </div>
    </div>
  );
}

function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: React.ReactNode }[];
  value: T | null;
  onChange: (v: T | null) => void;
}) {
  const button = (selected: boolean) =>
    `h-7 px-2.5 text-[12px] border-r border-line last:border-r-0 transition-colors ${
      selected ? "bg-panel-2 text-text shadow-[inset_0_-2px_0_var(--color-accent)]" : "text-muted hover:text-text"
    }`;
  return (
    <div className="flex items-center gap-2" role="group" aria-label={label}>
      <span className="text-[10px] uppercase tracking-wider text-faint">{label}</span>
      <div className="flex overflow-hidden rounded-sm border border-line bg-panel">
        <button type="button" className={button(value === null)} aria-pressed={value === null} onClick={() => onChange(null)}>
          All
        </button>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            className={button(value === o.value)}
            aria-pressed={value === o.value}
            onClick={() => onChange(value === o.value ? null : o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---- List row -----------------------------------------------------------------------

function SeverityBadge({ severity }: { severity: IncidentSeverity }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-sm border px-1.5 py-px text-[10px] font-medium uppercase tracking-wider ${SEVERITY_STYLE[severity]}`}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: SEVERITY_HEX[severity] }} />
      {severity}
    </span>
  );
}

function IncidentRow({ inc, now, selected, onSelect }: { inc: Incident; now: number; selected: boolean; onSelect: () => void }) {
  const ongoing = inc.events.some((e) => e.endTs === null);
  const span = formatSpan(activityEnd(inc.events, now) - inc.startedTs + 1000);
  return (
    <li className="border-b border-line">
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? "true" : undefined}
        className={`flex w-full flex-col gap-1 px-4 py-2.5 text-left hover:bg-panel-2 ${
          selected ? "bg-panel-2 shadow-[inset_2px_0_0_var(--color-accent)]" : ""
        } ${inc.status === "resolved" ? "opacity-70" : ""}`}
      >
        <span className="flex items-center gap-2">
          <SeverityBadge severity={inc.severity} />
          <span className="num text-[11px] text-faint">{inc.id}</span>
          {inc.scope === "studio" && (
            <span className="text-[10px] uppercase tracking-wider text-muted">Studio-wide</span>
          )}
          <span className={`ml-auto text-[10px] uppercase tracking-wider ${STATUS_STYLE[inc.status]}`}>
            {ongoing && inc.status !== "resolved" ? "● " : ""}
            {inc.status}
          </span>
        </span>
        <span className="truncate text-[13px] text-text">{inc.title}</span>
        {/* One line only: the assignee is cut short with "…" when space runs out. */}
        <span className="num flex min-w-0 gap-2 overflow-hidden whitespace-nowrap text-[11px] text-faint">
          <span className="shrink-0">{stamp(inc.startedTs)}</span>·<span className="shrink-0">{span}</span>·
          <span className="shrink-0">~{inc.playersAffected.toLocaleString("en-US")} players</span>
          {inc.assignee && (
            <>
              ·<span className="min-w-[5ch] truncate text-muted">{inc.assignee}</span>
            </>
          )}
        </span>
      </button>
    </li>
  );
}

// ---- Detail -------------------------------------------------------------------------

function Panel({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border border-line bg-panel">
      <header className="flex items-center justify-between border-b border-line px-3 py-2">
        <h2 className="text-[10px] uppercase tracking-wider text-faint">{title}</h2>
        {right}
      </header>
      {children}
    </section>
  );
}

type Act = (action: IncidentAction) => void;

function IncidentDetail({
  inc,
  now,
  telemetryVersion,
  onAct,
}: {
  inc: Incident;
  now: number;
  telemetryVersion: number;
  onAct: Act;
}) {
  const { store } = useTelemetry();
  const end = activityEnd(inc.events, now);
  const ongoing = inc.events.some((e) => e.endTs === null);

  // Charts: one minute either side of the incident's active period.
  const fromTs = inc.startedTs - 60_000;
  const toTs = Math.min(now, end + 60_000);

  const stats: [string, string][] = [
    ["Started", stamp(inc.startedTs)],
    ["Last updated", stamp(inc.updatedTs)],
    [inc.resolvedBy ? `Resolved (${inc.resolvedBy})` : "Resolved", inc.resolvedTs ? stamp(inc.resolvedTs) : "—"],
    ["Duration", `${formatSpan(end - inc.startedTs + 1000)}${ongoing ? " so far" : ""}`],
    ["Players affected", `~${inc.playersAffected.toLocaleString("en-US")}`],
    ["Impact", `${Math.round(inc.impact).toLocaleString("en-US")} player-min`],
    ["Severity score", inc.severityScore.toFixed(0)],
    ["Assignee", inc.assignee ?? "Unassigned"],
  ];

  return (
    <div className="flex flex-col gap-4 p-4">
      {/* Header */}
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <SeverityBadge severity={inc.severity} />
          <span className="num text-[12px] text-muted">{inc.id}</span>
          <span className="text-[10px] uppercase tracking-wider text-muted">
            {inc.scope === "studio" ? `Studio-wide · ${studioLabel(inc.studio)}` : `Single table · ${studioLabel(inc.studio)}`}
          </span>
          <span className={`text-[10px] font-medium uppercase tracking-wider ${STATUS_STYLE[inc.status]}`}>· {inc.status}</span>
          {ongoing && <span className="text-[10px] uppercase tracking-wider text-warn">· anomalies ongoing</span>}
        </div>
        <h2 className="text-[18px] font-semibold tracking-tight">{inc.title}</h2>
        <p className="max-w-3xl text-[13px] leading-relaxed text-text">{inc.summary}</p>
      </div>

      <Actions inc={inc} onAct={onAct} />

      <dl className="grid grid-cols-2 border border-line bg-panel md:grid-cols-4">
        {stats.map(([label, value]) => (
          <div key={label} className="border-b border-r border-line px-3 py-1.5">
            <dt className="text-[10px] uppercase tracking-wider text-faint">{label}</dt>
            <dd className="num truncate text-[12px]">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex min-w-0 flex-col gap-4">
          <AffectedTables inc={inc} />
          <Panel
            title="Metrics around the incident"
            right={<span className="text-[11px] text-faint">shaded = incident active · ±1 min</span>}
          >
            <div className="flex flex-col gap-2 p-2">
              {inc.metrics.map((m) => (
                <IncidentMetricChart
                  key={m}
                  store={store}
                  metric={m}
                  meta={METRICS[m]}
                  tableIds={inc.tables.map((t) => t.tableId)}
                  fromTs={fromTs}
                  toTs={toTs}
                  shadeFrom={inc.startedTs}
                  shadeTo={end}
                  shadeColor={SEVERITY_HEX[inc.severity]}
                  version={telemetryVersion}
                />
              ))}
              <p className="px-1 text-[11px] text-faint">
                {inc.tables.length > 1
                  ? "One line per affected table; dashed = their average baseline."
                  : "Solid = value; dashed = adaptive baseline; blue band = normal range."}
              </p>
            </div>
          </Panel>
        </div>
        <Timeline entries={inc.timeline} />
      </div>
    </div>
  );
}

function Actions({ inc, onAct }: { inc: Incident; onAct: Act }) {
  const [note, setNote] = useState("");
  const resolved = inc.status === "resolved";
  const btn =
    "h-7 rounded-sm border px-2.5 text-[12px] disabled:cursor-not-allowed disabled:opacity-40";

  const addNote = () => {
    if (!note.trim()) return;
    onAct({ type: "note", text: note });
    setNote("");
  };

  return (
    <div className="flex flex-wrap items-center gap-2 border border-line bg-panel px-3 py-2">
      <button
        type="button"
        disabled={inc.status !== "open"}
        onClick={() => onAct({ type: "acknowledge" })}
        className={`${btn} border-accent/50 bg-accent/10 text-accent hover:bg-accent/20`}
      >
        Acknowledge
      </button>
      <label className="flex items-center gap-1.5 text-[12px] text-muted">
        Assign
        <select
          name="assignee"
          aria-label="Assignee"
          value={inc.assignee ?? ""}
          onChange={(e) => e.target.value && onAct({ type: "assign", assignee: e.target.value })}
          className="h-7 rounded-sm border border-line-strong bg-panel-2 px-1.5 text-[12px] text-text"
        >
          <option value="" disabled>
            Unassigned
          </option>
          {ASSIGNEES.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </label>
      <form
        className="flex min-w-[260px] flex-1 items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          addNote();
        }}
      >
        <input
          name="note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Add a note (e.g. 'Encoder restarted')"
          aria-label="Note"
          className="h-7 min-w-0 flex-1 rounded-sm border border-line bg-panel-2 px-2 text-[12px] text-text placeholder:text-faint focus:border-accent/60 focus:outline-none"
        />
        <button type="submit" disabled={!note.trim()} className={`${btn} border-line-strong bg-panel-2 text-text hover:border-accent/60`}>
          Add note
        </button>
      </form>
      <button
        type="button"
        disabled={resolved}
        onClick={() => onAct({ type: "resolve" })}
        className={`${btn} border-ok/50 bg-ok/10 text-ok hover:bg-ok/20`}
      >
        Resolve
      </button>
    </div>
  );
}

function AffectedTables({ inc }: { inc: Incident }) {
  const { store } = useTelemetry();
  return (
    <Panel title="Affected tables" right={<span className="num text-[11px] text-faint">{inc.tables.length}</span>}>
      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-[10px] uppercase tracking-wider text-faint">
            <th className="px-3 py-1.5 text-left font-normal">Table</th>
            <th className="px-3 py-1.5 text-left font-normal">Now</th>
            <th className="px-3 py-1.5 text-left font-normal">Metrics</th>
            <th className="px-3 py-1.5 text-right font-normal">Worst</th>
            <th className="px-3 py-1.5 text-right font-normal">Peak players</th>
          </tr>
        </thead>
        <tbody>
          {inc.tables.map((t) => {
            const info = TABLES_BY_ID[t.tableId];
            const current = store.getTable(t.tableId)?.current?.status ?? "healthy";
            const metrics = [...new Set(inc.events.filter((e) => e.tableId === t.tableId).map((e) => METRICS[e.metric].label))];
            return (
              <tr key={t.tableId} className="border-t border-line">
                <td className="whitespace-nowrap px-3 py-1.5">
                  <Link href={`/tables/${t.tableId}`} className="text-accent hover:underline">
                    {info?.name ?? t.tableId}
                  </Link>
                </td>
                <td className="px-3 py-1.5">
                  <StatusBadge status={current} />
                </td>
                <td className="px-3 py-1.5 text-muted">{metrics.join(", ")}</td>
                <td className={`px-3 py-1.5 text-right ${t.worst === "down" ? "text-crit" : "text-warn"}`}>{cap(t.worst)}</td>
                <td className="num px-3 py-1.5 text-right">{t.peakPlayers.toLocaleString("en-US")}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}

const KIND_STYLE: Record<TimelineEntry["kind"], { dot: string; label: string }> = {
  anomaly: { dot: "bg-warn", label: "Anomaly" },
  system: { dot: "bg-muted", label: "System" },
  action: { dot: "bg-accent", label: "Action" },
  note: { dot: "bg-text", label: "Note" },
};

function Timeline({ entries }: { entries: TimelineEntry[] }) {
  // Newest first; stable for equal timestamps.
  const sorted = entries.map((e, i) => ({ e, i })).sort((a, b) => b.e.ts - a.e.ts || b.i - a.i);
  return (
    <Panel title="Timeline" right={<span className="num text-[11px] text-faint">{entries.length}</span>}>
      <ol className="max-h-[640px] overflow-y-auto">
        {sorted.map(({ e, i }) => (
          <li key={i} className="flex gap-3 border-b border-line px-3 py-2 last:border-b-0">
            <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${KIND_STYLE[e.kind].dot}`} aria-hidden="true" />
            <div className="min-w-0">
              <div className="num flex gap-2 text-[11px] text-faint">
                <span>{stamp(e.ts)}</span>
                <span className="uppercase tracking-wider">{KIND_STYLE[e.kind].label}</span>
                {e.actor && <span className="text-muted">{e.actor}</span>}
              </div>
              <p className={`text-[12px] ${e.kind === "note" ? "italic text-text" : "text-muted"}`}>{e.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </Panel>
  );
}
