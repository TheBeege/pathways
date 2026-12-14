"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { PathwaySummary } from "@/lib/data";
import { done, groupItems, matchesProgress, type GroupingId, type ProgressFilter } from "@/lib/grouping";
import { GroupBySelect, ProgressSelect, useUrlState } from "./grouping-controls";
import { Completeness } from "./ui";

export type PathwaySort = "name" | "size" | "least" | "most";
const SORTS: { id: PathwaySort; label: string }[] = [
  { id: "name", label: "Name" },
  { id: "size", label: "Most reactions" },
  { id: "least", label: "Least complete first" },
  { id: "most", label: "Most complete first" },
];

export function PathwayBrowser({
  pathways,
  initial,
}: {
  pathways: PathwaySummary[];
  initial: { group: GroupingId; sort: PathwaySort; progress: ProgressFilter };
}) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useUrlState<GroupingId>("group", initial.group, "process");
  const [sort, setSort] = useUrlState<PathwaySort>("sort", initial.sort, "name");
  const [progress, setProgress] = useUrlState<ProgressFilter>("show", initial.progress, "any");

  const { groups, shown } = useMemo(() => {
    const term = q.trim().toLowerCase();
    const filtered = pathways.filter((p) => (!term || p.name.toLowerCase().includes(term)) && matchesProgress(p, progress));
    const sorted = [...filtered].sort((a, b) =>
      sort === "size"
        ? b.reactions - a.reactions
        : sort === "least"
          ? done(a) - done(b) || b.reactions - a.reactions
          : sort === "most"
            ? done(b) - done(a) || b.reactions - a.reactions
            : a.name.localeCompare(b.name),
    );
    const grouped = groupItems(sorted, group);
    // Grouped by completeness, "least complete first" should also put the least complete group first.
    if (group === "progress" && sort === "least") grouped.reverse();
    return { groups: grouped, shown: filtered.length };
  }, [pathways, q, sort, group, progress]);

  return (
    <div className="mt-8">
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-64 flex-1">
          <label htmlFor="pw-filter" className="mb-1 block text-sm font-medium">
            Filter
          </label>
          <input
            id="pw-filter"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="e.g. fatty acid"
            className="w-full rounded-lg border border-line px-3 py-2 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
          />
        </div>
        <GroupBySelect value={group} onChange={setGroup} id="pw-group" />
        <ProgressSelect value={progress} onChange={setProgress} id="pw-progress" />
        <div>
          <label htmlFor="pw-sort" className="mb-1 block text-sm font-medium">
            Sort by
          </label>
          <select
            id="pw-sort"
            value={sort}
            onChange={(e) => setSort(e.target.value as PathwaySort)}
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
      <p className="mt-3 text-sm text-muted" aria-live="polite">
        Showing {shown} of {pathways.length} pathways.
      </p>

      {groups.length === 0 && <p className="mt-10 text-muted">No pathways match these filters.</p>}
      <div className="mt-6 space-y-10">
        {groups.map((g) => (
          <section key={g.id} aria-labelledby={`grp-${g.id}`}>
            <h2 id={`grp-${g.id}`} className="mb-3 text-sm font-semibold uppercase tracking-wide text-faint">
              {g.name} <span className="font-normal">· {g.items.length}</span>
            </h2>
            <ul className="grid grid-cols-1 gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
              {g.items.map((p) => (
                <li key={p.id} className="min-w-0 border-b border-line">
                  <Link
                    href={`/pathways/${p.id}`}
                    className="flex items-center justify-between gap-3 py-3 hover:text-accent"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{p.name}</span>
                      <span className="text-xs text-faint">{p.reactions.toLocaleString("en-US")} reactions</span>
                    </span>
                    <Completeness total={p.reactions} gaps={p.gapReactions} />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
