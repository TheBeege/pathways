"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { PathwaySummary } from "@/lib/data";
import { Completeness } from "./ui";

const ORDER = [
  "carbohydrate",
  "energy",
  "lipid",
  "amino-acid",
  "nucleotide",
  "cofactor",
  "glycan",
  "protein",
  "xenobiotic",
  "transport",
  "exchange",
  "other",
];

type Sort = "name" | "size" | "gaps";

export function PathwayBrowser({ pathways }: { pathways: PathwaySummary[] }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("name");

  const groups = useMemo(() => {
    const term = q.trim().toLowerCase();
    const filtered = pathways.filter((p) => !term || p.name.toLowerCase().includes(term));
    const sorted = [...filtered].sort((a, b) =>
      sort === "size"
        ? b.reactions - a.reactions
        : sort === "gaps"
          ? b.gapReactions / b.reactions - a.gapReactions / a.reactions
          : a.name.localeCompare(b.name),
    );
    const byCat = new Map<string, { name: string; items: PathwaySummary[] }>();
    for (const p of sorted) {
      const g = byCat.get(p.category.id) ?? { name: p.category.name, items: [] };
      g.items.push(p);
      byCat.set(p.category.id, g);
    }
    return ORDER.filter((id) => byCat.has(id)).map((id) => ({ id, ...byCat.get(id)! }));
  }, [pathways, q, sort]);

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
        <div>
          <label htmlFor="pw-sort" className="mb-1 block text-sm font-medium">
            Sort by
          </label>
          <select
            id="pw-sort"
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            className="rounded-lg border border-line bg-white px-3 py-2"
          >
            <option value="name">Name</option>
            <option value="size">Most reactions</option>
            <option value="gaps">Most gaps</option>
          </select>
        </div>
      </div>

      {groups.length === 0 && <p className="mt-10 text-muted">No pathways match “{q}”.</p>}
      <div className="mt-8 space-y-10">
        {groups.map((g) => (
          <section key={g.id} aria-labelledby={`cat-${g.id}`}>
            <h2 id={`cat-${g.id}`} className="mb-3 text-sm font-semibold uppercase tracking-wide text-faint">
              {g.name} <span className="font-normal">· {g.items.length}</span>
            </h2>
            <ul className="grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
              {g.items.map((p) => (
                <li key={p.id} className="border-b border-line">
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
