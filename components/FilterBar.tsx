"use client";

/**
 * Filter controls for the Live Floor: game type, studio and status.
 * Each filter is a row of toggle buttons ("segmented control"); "All" clears it.
 */
import type { GameType, StudioId } from "@/lib/sim/types";
import { GAME_TYPES, STUDIOS, gameLabel, studioLabel } from "@/lib/sim/roster";
import type { TableStatus } from "@/lib/telemetry/status";
import { STATUS_COLOR, STATUS_LABEL } from "./StatusBadge";

/** The current filter selection. `null` means "All". */
export interface FloorFilters {
  game: GameType | null;
  studio: StudioId | null;
  status: TableStatus | null;
}

export const NO_FILTERS: FloorFilters = { game: null, studio: null, status: null };

const STATUSES: TableStatus[] = ["healthy", "degraded", "down"];

interface FilterBarProps {
  filters: FloorFilters;
  onChange: (filters: FloorFilters) => void;
  /** Tables per status across the whole floor, shown next to each status option. */
  statusCounts: Record<TableStatus, number>;
  shown: number;
  total: number;
}

export function FilterBar({ filters, onChange, statusCounts, shown, total }: FilterBarProps) {
  const active = filters.game !== null || filters.studio !== null || filters.status !== null;

  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      <Segmented
        label="Game"
        options={GAME_TYPES.map((g) => ({ value: g, label: gameLabel(g) }))}
        value={filters.game}
        onChange={(game) => onChange({ ...filters, game })}
      />
      <Segmented
        label="Studio"
        options={STUDIOS.map((s) => ({ value: s, label: studioLabel(s) }))}
        value={filters.studio}
        onChange={(studio) => onChange({ ...filters, studio })}
      />
      <Segmented
        label="Status"
        options={STATUSES.map((s) => ({
          value: s,
          label: (
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: STATUS_COLOR[s] }} />
              {STATUS_LABEL[s]}
              <span className="num text-faint">{statusCounts[s]}</span>
            </span>
          ),
        }))}
        value={filters.status}
        onChange={(status) => onChange({ ...filters, status })}
      />

      <div className="ml-auto flex items-center gap-3 text-[12px] text-muted">
        <span>
          Showing <span className="num text-text">{shown}</span> of <span className="num">{total}</span> tables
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

interface SegmentedProps<T extends string> {
  label: string;
  options: { value: T; label: React.ReactNode }[];
  value: T | null;
  onChange: (value: T | null) => void;
}

function Segmented<T extends string>({ label, options, value, onChange }: SegmentedProps<T>) {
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
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            className={button(value === opt.value)}
            aria-pressed={value === opt.value}
            // Clicking the selected option again clears it.
            onClick={() => onChange(value === opt.value ? null : opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}
