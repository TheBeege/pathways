import type { Metadata } from "next";
import Link from "next/link";
import { Container } from "@/components/ui";
import { entityPath } from "@/components/conflict-list";
import { changeText } from "@/components/change-history";
import {
  openConflictCount,
  recentChanges,
  recentLoads,
  sourceStatuses,
  type Freshness,
  type LoadView,
} from "@/lib/data-status";

export const metadata: Metadata = { title: "Data status" };
export const dynamic = "force-dynamic";

const FRESHNESS: Record<Freshness, { label: string; cls: string }> = {
  current: { label: "Up to date", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  newer: { label: "Newer upstream: the next sync loads it", cls: "bg-amber-50 text-amber-900 border-amber-200" },
  pinned: { label: "Newer release out: upgraded on purpose, not by the sync", cls: "bg-amber-50 text-amber-900 border-amber-200" },
  live: { label: "Live service, read as needed", cls: "bg-surface text-muted border-line" },
  unknown: { label: "Not checked yet", cls: "bg-surface text-muted border-line" },
};

function day(ts: string | null): string {
  return ts ? ts.slice(0, 10) : "never";
}

function loadSummary(l: LoadView): string {
  if (l.detail.changes) {
    const parts = Object.entries(l.detail.changes).flatMap(([kind, c]) =>
      Object.entries(c).map(([what, n]) => `${n} ${kind}${n === 1 ? "" : "s"} ${what}`),
    );
    return parts.length ? parts.join(", ") : "no changes";
  }
  return l.detail.rows != null ? `${l.detail.rows.toLocaleString("en-US")} records` : "";
}

export default async function DataStatusPage() {
  const [sources, loads, changes, conflicts] = await Promise.all([
    sourceStatuses(),
    recentLoads(30),
    recentChanges({ limit: 100 }),
    openConflictCount(),
  ]);
  return (
    <Container className="max-w-4xl py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Data status</h1>
      <p className="mt-2 text-muted">
        Which release of each source Pathways has loaded, what the source offers now, and what each update changed. A
        data sync runs every Monday; the upstream check runs every Thursday and after each sync.
      </p>

      <h2 className="mt-8 text-xl font-semibold">Sources</h2>
      <div className="mt-3 overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-left text-sm">
          <thead className="bg-surface text-xs text-muted">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Source</th>
              <th scope="col" className="px-3 py-2 font-medium">Loaded</th>
              <th scope="col" className="px-3 py-2 font-medium">Upstream now</th>
              <th scope="col" className="px-3 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {sources.map((s) => (
              <tr key={s.id} data-source={s.id}>
                <td className="px-3 py-2 align-top">
                  {s.url ? (
                    <a className="link" href={s.url}>
                      {s.name}
                    </a>
                  ) : (
                    s.name
                  )}
                </td>
                <td className="px-3 py-2 align-top">
                  {s.version ?? "version not recorded"}
                  <span className="block text-xs text-faint">on {day(s.importedAt)}</span>
                </td>
                <td className="px-3 py-2 align-top">
                  {s.id === "europepmc" ? "—" : (s.latestVersion ?? "unknown")}
                  {s.latestCheckedAt && <span className="block text-xs text-faint">checked {day(s.latestCheckedAt)}</span>}
                  {s.latestError && <span className="block text-xs text-red-700">last check failed</span>}
                </td>
                <td className="px-3 py-2 align-top">
                  <span className={`inline-block rounded-full border px-2 py-0.5 text-xs ${FRESHNESS[s.freshness].cls}`}>
                    {FRESHNESS[s.freshness].label}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted">
        UniProt and Reactome name their releases; the Human Protein Atlas and NCBI are dated by their download files.
        Human-GEM is pinned to one release so a new one can&apos;t remove community work unseen.
      </p>

      <h2 className="mt-10 text-xl font-semibold">How a sync treats community work</h2>
      <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[15px] leading-7">
        <li>Community claims, evidence, summaries, map layouts and main-route edits are stored apart from imported data, so a sync never overwrites them.</li>
        <li>
          A contribution that changed an imported field (a reaction&apos;s Rhea id or EC number) is put back after every sync, as
          long as the source still has the value the contributor saw. If the source has changed that field since, its newer
          value shows and a curator decides.
        </li>
        <li>If a new release drops an entry that has community work on it, the sync keeps the release already loaded and a curator decides.</li>
        <li>Every update is kept below: what each Human-GEM release added, removed or changed, field by field.</li>
      </ul>
      <p className="mt-3 text-sm">
        <Link className="link" href="/review?tab=conflicts">
          {conflicts ? `${conflicts} sync conflict${conflicts === 1 ? "" : "s"} waiting for a curator` : "No sync conflicts waiting"}
        </Link>
      </p>

      <h2 className="mt-10 text-xl font-semibold">Recent loads</h2>
      {loads.length ? (
        <ol className="mt-3 divide-y divide-line rounded-xl border border-line text-sm">
          {loads.map((l) => (
            <li key={l.id} className="flex flex-wrap justify-between gap-2 px-3 py-2">
              <span>
                <span className="font-medium">{l.sourceName}</span> {l.version ?? ""}
                <span className="text-muted"> · {loadSummary(l)}</span>
              </span>
              <span className="text-xs text-faint">{new Date(l.loadedAt).toLocaleString("en-US", { timeZone: "UTC" })} UTC</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-3 text-sm text-muted">No loads recorded yet. They appear after the next data sync.</p>
      )}

      <h2 className="mt-10 text-xl font-semibold">What changed in Human-GEM updates</h2>
      {changes.length ? (
        <ol className="mt-3 divide-y divide-line rounded-xl border border-line text-sm">
          {changes.map((c, i) => (
            <li key={i} className="px-3 py-2">
              {c.change === "removed" ? (
                <span className="font-medium">{c.entityId}</span>
              ) : (
                <Link className="link font-medium" href={entityPath(c.entityKind, c.entityId)}>
                  {c.entityId}
                </Link>
              )}{" "}
              <span className="text-faint">({c.entityKind})</span> {changeText(c)}
              <span className="block text-xs text-faint">
                {c.version ? `Human-GEM ${c.version}, ` : ""}loaded {day(c.loadedAt)}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-3 text-sm text-muted">No changes recorded yet. Re-importing the same release changes nothing.</p>
      )}
    </Container>
  );
}
