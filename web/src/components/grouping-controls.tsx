"use client";

import { useCallback, useState } from "react";
import { GROUPINGS, PROGRESS_FILTERS, type GroupingId, type ProgressFilter } from "@/lib/grouping";

/** State mirrored into the URL (without a navigation) so a view can be shared or bookmarked. */
export function useUrlState<T extends string>(key: string, initial: T, fallback: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(initial);
  const set = useCallback(
    (v: T) => {
      setValue(v);
      const url = new URL(window.location.href);
      if (v === fallback) url.searchParams.delete(key);
      else url.searchParams.set(key, v);
      window.history.replaceState(null, "", url);
    },
    [key, fallback],
  );
  return [value, set];
}

const selectClass = "rounded-lg border border-line bg-white px-3 py-2";

export function GroupBySelect({
  value,
  onChange,
  includeMapOnly = false,
  id = "group-by",
  compact = false,
}: {
  value: GroupingId;
  onChange: (v: GroupingId) => void;
  includeMapOnly?: boolean;
  id?: string;
  compact?: boolean;
}) {
  const options = GROUPINGS.filter((g) => includeMapOnly || !g.mapOnly);
  const help = options.find((g) => g.id === value)?.help;
  return (
    <div className={compact ? "flex items-center gap-2" : undefined}>
      <label htmlFor={id} className={compact ? "font-medium" : "mb-1 block text-sm font-medium"}>
        Group by
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value as GroupingId)}
        className={compact ? "rounded-md border border-line bg-white px-2 py-1.5" : selectClass}
        title={help}
      >
        {options.map((g) => (
          <option key={g.id} value={g.id}>
            {g.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function ProgressSelect({
  value,
  onChange,
  id = "progress-filter",
  compact = false,
}: {
  value: ProgressFilter;
  onChange: (v: ProgressFilter) => void;
  id?: string;
  compact?: boolean;
}) {
  return (
    <div className={compact ? "flex items-center gap-2" : undefined}>
      <label htmlFor={id} className={compact ? "font-medium" : "mb-1 block text-sm font-medium"}>
        Show
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value as ProgressFilter)}
        className={compact ? "rounded-md border border-line bg-white px-2 py-1.5" : selectClass}
      >
        {PROGRESS_FILTERS.map((f) => (
          <option key={f.id} value={f.id}>
            {f.label}
          </option>
        ))}
      </select>
    </div>
  );
}
