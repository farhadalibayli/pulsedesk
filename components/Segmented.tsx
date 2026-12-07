"use client";

/**
 * A row of toggle buttons ("segmented control") with a small label.
 * `allowNone` adds an "All" button that clears the selection (filters);
 * without it, exactly one option is always selected (mode switches).
 */
export interface SegmentedOption<T extends string | number> {
  value: T;
  label: React.ReactNode;
}

interface SegmentedProps<T extends string | number> {
  label?: string;
  options: SegmentedOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  disabled?: boolean;
}

export function Segmented<T extends string | number>({ label, options, value, onChange, disabled }: SegmentedProps<T>) {
  const button = (selected: boolean) =>
    `h-7 px-2.5 text-[12px] border-r border-line last:border-r-0 transition-colors disabled:opacity-40 ${
      selected ? "bg-panel-2 text-text shadow-[inset_0_-2px_0_var(--color-accent)]" : "text-muted hover:text-text"
    }`;
  return (
    <div className="flex items-center gap-2" role="group" aria-label={label}>
      {label && <span className="text-[10px] uppercase tracking-wider text-faint">{label}</span>}
      <div className="flex overflow-hidden rounded-sm border border-line bg-panel">
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            disabled={disabled}
            className={button(value === o.value)}
            aria-pressed={value === o.value}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
