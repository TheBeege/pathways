import Link from "next/link";
import type { ConflictView } from "@/lib/data-status";
import { ResolveConflictForm } from "./conflict-form";

const FIELD_LABEL: Record<string, string> = { rhea_id: "Rhea reaction", ec_codes: "EC numbers" };
const STATUS_LABEL: Record<ConflictView["status"], string> = {
  open: "Open",
  kept_community: "Kept the community value",
  took_upstream: "Went with upstream",
  dismissed: "Closed by the sync",
};
const PATH: Record<string, string> = { reaction: "reactions", molecule: "molecules", gene: "genes", pathway: "pathways" };

export function entityPath(kind: string, id: string): string {
  return `/${PATH[kind] ?? "reactions"}/${encodeURIComponent(id)}`;
}

/** A field value for people: lists joined, nothing shown as "none". */
export function showValue(v: unknown): string {
  if (v == null || v === "") return "none";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "none";
  return String(v);
}

export function ConflictList({ conflicts, curator }: { conflicts: ConflictView[]; curator: boolean }) {
  return (
    <ul className="space-y-3">
      {conflicts.map((c) => {
        const removal = c.kind === "upstream_removed";
        const d = c.detail;
        return (
          <li
            key={c.id}
            className={`rounded-xl border p-4 text-sm ${c.status === "open" ? "border-amber-200 bg-amber-50/50" : "border-line bg-white"}`}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-medium">
                {removal ? "Removed upstream:" : `${FIELD_LABEL[d.field ?? ""] ?? d.field} changed upstream on`}{" "}
                {removal && c.status !== "open" ? (
                  <span>{c.entityName ?? c.entityId}</span>
                ) : (
                  <Link className="link" href={entityPath(c.entityKind, c.entityId)}>
                    {c.entityName ?? c.entityId}
                  </Link>
                )}{" "}
                <span className="font-normal text-faint">
                  ({c.entityKind} {c.entityId})
                </span>
              </p>
              <span className="text-xs text-faint">{STATUS_LABEL[c.status]}</span>
            </div>
            {removal ? (
              <>
                <p className="mt-1">
                  Human-GEM {c.sourceVersion ?? ""} no longer has this {c.entityKind}. Community work on it:{" "}
                  {(d.work ?? []).join(", ") || "none"}. The sync kept the release already loaded until this is settled.
                </p>
                {d.suggestion && (
                  <p className="mt-1">
                    Likely replacement:{" "}
                    <span className="font-medium">
                      {d.suggestion.name ?? d.suggestion.id} ({d.suggestion.id})
                    </span>
                    , {d.suggestion.reason}. Move the work there by hand before letting this go.
                  </p>
                )}
              </>
            ) : (
              <dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1">
                <dt className="text-muted">Community edit</dt>
                <dd>
                  {showValue(d.community)}
                  {c.submissionId && (
                    <>
                      {" "}
                      (
                      <Link className="link" href={`/review?id=${c.submissionId}`}>
                        contribution #{c.submissionId}
                      </Link>
                      )
                    </>
                  )}
                </dd>
                <dt className="text-muted">Upstream when edited</dt>
                <dd>{showValue(d.upstream_before)}</dd>
                <dt className="text-muted">Upstream now{c.sourceVersion ? ` (${c.sourceVersion})` : ""}</dt>
                <dd>{showValue(d.upstream_now)}</dd>
              </dl>
            )}
            <p className="mt-2 text-xs text-faint">
              Found {c.createdAt.slice(0, 10)}
              {c.status !== "open" &&
                ` · settled${c.resolverName ? ` by ${c.resolverName}` : ""}${c.resolvedAt ? ` on ${c.resolvedAt.slice(0, 10)}` : ""}${c.resolutionNote ? `: ${c.resolutionNote}` : ""}`}
            </p>
            {curator && c.status === "open" && (
              <div className="mt-3">
                <ResolveConflictForm conflictId={c.id} removal={removal} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
