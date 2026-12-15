"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { DEFAULT_STATUS, gapQueryString, isDefaultStatus, type FacetOptions, type GapFacetId, type GapQuery } from "@/lib/gap-filters";
import { FacetChips } from "./facet-chips";

/**
 * Filters for the gaps list. The list is filtered on the server, so each change updates the URL
 * and the page re-renders with the new results and counts.
 */
export function GapFilters({
  query,
  options,
  pathways,
  total,
}: {
  query: GapQuery;
  options: FacetOptions[];
  pathways: { id: string; name: string }[];
  total: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [q, setQ] = useState(query.q ?? "");

  const go = (next: GapQuery) =>
    startTransition(() => router.replace(`${pathname}${gapQueryString(next)}`, { scroll: false }));

  const toggle = (facet: GapFacetId, value: string) => {
    const cur = query.selected[facet] ?? [];
    const v = cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value];
    go({ ...query, selected: { ...query.selected, [facet]: v } });
  };

  const main = options.filter((f) => !f.more);
  const more = options.filter((f) => f.more);
  const moreActive = more.some((f) => query.selected[f.id]?.length);
  const changed =
    !!query.q ||
    !!query.pathway ||
    options.some((f) => (f.id === "status" ? !isDefaultStatus(query.selected.status) : !!query.selected[f.id]?.length));

  const row = (f: FacetOptions) => (
    <div key={f.id}>
      <FacetChips
        id={f.id}
        label={f.label}
        help={f.help}
        values={f.values}
        selected={query.selected[f.id] ?? []}
        onToggle={(v) => toggle(f.id, v)}
      />
    </div>
  );

  return (
    <div className="mt-8" aria-busy={pending}>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          go({ ...query, q: q.trim() || undefined });
        }}
      >
        <div className="min-w-56 flex-1">
          <label htmlFor="gap-q" className="mb-1 block text-sm font-medium">
            Name or ID contains
          </label>
          <input
            id="gap-q"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onBlur={() => q.trim() !== (query.q ?? "") && go({ ...query, q: q.trim() || undefined })}
            placeholder="e.g. cholesterol or MAR04394"
            className="w-full rounded-lg border border-line px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
          />
        </div>
        <div className="w-full sm:w-auto">
          <label htmlFor="gap-pathway" className="mb-1 block text-sm font-medium">
            Pathway
          </label>
          <select
            id="gap-pathway"
            value={query.pathway ?? ""}
            onChange={(e) => go({ ...query, pathway: e.target.value || undefined })}
            className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm sm:w-80"
          >
            <option value="">All pathways</option>
            {pathways.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <button className="sr-only">Search</button>
      </form>

      <div className="mt-5 space-y-3 rounded-xl border border-line bg-surface p-4">
        {main.map(row)}
        {more.length > 0 && (
          <details open={moreActive} className="group">
            <summary className="cursor-pointer text-sm font-medium text-accent-strong">
              More filters: {more.map((f) => f.label.toLowerCase()).join(", ")}
            </summary>
            <div className="mt-3 space-y-3">{more.map(row)}</div>
          </details>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <p className={`text-muted ${pending ? "opacity-60" : ""}`} aria-live="polite">
          {total.toLocaleString("en-US")} {total === 1 ? "gap" : "gaps"} match.
        </p>
        {changed && (
          <button
            type="button"
            onClick={() => {
              setQ("");
              go({ selected: { status: [...DEFAULT_STATUS] } });
            }}
            className="link"
          >
            Reset filters
          </button>
        )}
      </div>
    </div>
  );
}
