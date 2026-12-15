"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import type { PathwaySummary } from "@/lib/data";
import { done, FACETS, groupOf, type FacetSelection, type GroupingId } from "@/lib/grouping";
import { Completeness } from "./ui";

export type PathwaySort = "name" | "size" | "least" | "most";
const SORTS: { id: PathwaySort; label: string }[] = [
  { id: "name", label: "Name" },
  { id: "size", label: "Most reactions" },
  { id: "least", label: "Least complete first" },
  { id: "most", label: "Most complete first" },
];


/**
 * One list of pathways, sorted as a whole. Each grouping is a filter: values ticked within one
 * filter widen the list (any of them), and different filters narrow it (all of them).
 */
export function PathwayBrowser({
  pathways,
  initial,
}: {
  pathways: PathwaySummary[];
  initial: { sort: PathwaySort; q: string; selected: FacetSelection };
}) {
  const [q, setQ] = useState(initial.q);
  const [sort, setSort] = useState<PathwaySort>(initial.sort);
  const [selected, setSelected] = useState<FacetSelection>(initial.selected);

  // Mirror the view into the URL (without navigating) so it can be shared or bookmarked.
  const syncUrl = useCallback((next: { q: string; sort: PathwaySort; selected: FacetSelection }) => {
    const url = new URL(window.location.href);
    for (const k of ["q", "sort", "group", "show", ...FACETS.map((f) => f.param)]) url.searchParams.delete(k);
    if (next.q.trim()) url.searchParams.set("q", next.q.trim());
    if (next.sort !== "name") url.searchParams.set("sort", next.sort);
    for (const f of FACETS) {
      const v = next.selected[f.id];
      if (v?.length) url.searchParams.set(f.param, v.join(","));
    }
    window.history.replaceState(null, "", url);
  }, []);

  const update = (patch: Partial<{ q: string; sort: PathwaySort; selected: FacetSelection }>) => {
    const next = { q, sort, selected, ...patch };
    if (patch.q !== undefined) setQ(patch.q);
    if (patch.sort !== undefined) setSort(patch.sort);
    if (patch.selected !== undefined) setSelected(patch.selected);
    syncUrl(next);
  };

  const toggle = (facet: GroupingId, value: string) => {
    const cur = selected[facet] ?? [];
    const v = cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value];
    update({ selected: { ...selected, [facet]: v } });
  };

  // Each pathway's value under every filter, worked out once.
  const tagged = useMemo(
    () =>
      pathways.map((p) => ({
        p,
        tags: Object.fromEntries(FACETS.map((f) => [f.id, groupOf(p, f.id)])) as Record<
          GroupingId,
          ReturnType<typeof groupOf>
        >,
      })),
    [pathways],
  );

  const term = q.trim().toLowerCase();
  const passes = useCallback(
    (t: (typeof tagged)[number], skip?: GroupingId) =>
      (!term || t.p.name.toLowerCase().includes(term)) &&
      FACETS.every((f) => f.id === skip || !selected[f.id]?.length || selected[f.id]!.includes(t.tags[f.id].id)),
    [term, selected],
  );

  // Options for each filter, with how many pathways each would show given the other filters.
  const options = useMemo(
    () =>
      FACETS.map((f) => {
        const seen = new Map<string, { id: string; name: string; order: number; count: number }>();
        for (const t of tagged) {
          const g = t.tags[f.id];
          const e = seen.get(g.id) ?? { ...g, count: 0 };
          if (passes(t, f.id)) e.count++;
          seen.set(g.id, e);
        }
        return { ...f, values: [...seen.values()].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name)) };
      }),
    [tagged, passes],
  );

  const shown = useMemo(() => {
    const list = tagged.filter((t) => passes(t));
    return list.sort((x, y) => {
      const a = x.p;
      const b = y.p;
      return sort === "size"
        ? b.reactions - a.reactions || a.name.localeCompare(b.name)
        : sort === "least"
          ? done(a) - done(b) || b.reactions - a.reactions
          : sort === "most"
            ? done(b) - done(a) || b.reactions - a.reactions
            : a.name.localeCompare(b.name);
    });
  }, [tagged, passes, sort]);

  const active = FACETS.flatMap((f) =>
    (selected[f.id] ?? []).map((v) => ({
      facet: f.id,
      value: v,
      name: options.find((o) => o.id === f.id)?.values.find((x) => x.id === v)?.name ?? v,
    })),
  );

  return (
    <div className="mt-8">
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-64 flex-1">
          <label htmlFor="pw-filter" className="mb-1 block text-sm font-medium">
            Name contains
          </label>
          <input
            id="pw-filter"
            value={q}
            onChange={(e) => update({ q: e.target.value })}
            placeholder="e.g. fatty acid"
            className="w-full rounded-lg border border-line px-3 py-2 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
          />
        </div>
        <div>
          <label htmlFor="pw-sort" className="mb-1 block text-sm font-medium">
            Sort by
          </label>
          <select
            id="pw-sort"
            value={sort}
            onChange={(e) => update({ sort: e.target.value as PathwaySort })}
            className="rounded-lg border border-line bg-white px-3 py-2"
          >
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-5 space-y-3 rounded-xl border border-line bg-surface p-4">
        {options.map((f) => (
          <div
            key={f.id}
            role="group"
            aria-labelledby={`facet-${f.id}`}
            className="flex flex-col gap-2 sm:flex-row sm:items-baseline"
          >
            <span id={`facet-${f.id}`} className="w-40 shrink-0 text-sm font-medium">
              {f.label}
            </span>
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
              {f.values.map((v) => {
                const on = selected[f.id]?.includes(v.id) ?? false;
                return (
                  <label
                    key={v.id}
                    className={`relative inline-flex shrink-0 cursor-pointer items-center whitespace-nowrap gap-1.5 rounded-full border px-3 py-1 text-sm has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${
                      on ? "border-accent bg-accent text-white" : "border-line bg-white hover:border-accent"
                    } ${!on && v.count === 0 ? "text-faint" : ""}`}
                  >
                    <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle(f.id, v.id)} />
                    {v.name}
                    <span className={on ? "text-white" : "text-faint"}>{v.count}</span>
                  </label>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <p className="text-muted" aria-live="polite">
          Showing {shown.length} of {pathways.length} pathways.
        </p>
        {(active.length > 0 || term) && (
          <button type="button" onClick={() => update({ q: "", selected: {} })} className="link">
            Clear all filters
          </button>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="mt-10 text-muted">No pathways match these filters.</p>
      ) : (
        <ul className="mt-4 border-t border-line">
          {shown.map(({ p, tags }) => (
            <li key={p.id} className="border-b border-line">
              <Link
                href={`/pathways/${p.id}`}
                className="grid grid-cols-[auto_auto] justify-start gap-x-6 gap-y-1 py-2.5 hover:text-accent lg:justify-stretch lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)_7rem_11rem] lg:items-center"
              >
                <span className="col-span-2 min-w-0 font-medium lg:col-span-1">{p.name}</span>
                <span className="col-span-2 min-w-0 truncate text-xs text-faint lg:col-span-1">
                  {[tags.class.name, tags.process.name, tags.compartment.id === "other" ? null : tags.compartment.name]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="text-xs text-faint tabular-nums lg:text-right lg:text-sm">
                  {p.reactions.toLocaleString("en-US")} {p.reactions === 1 ? "reaction" : "reactions"}
                </span>
                <Completeness total={p.reactions} gaps={p.gapReactions} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
