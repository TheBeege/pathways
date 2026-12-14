import Link from "next/link";
import { REPORT_PROBLEMS } from "@/lib/domain";
import type { ReportView } from "@/lib/reports";
import { targetPath } from "@/lib/reports";
import { ResolveReportForm } from "./report-problem";

function citationHref(kind: string, ref: string): string {
  return kind === "pmid" ? `https://pubmed.ncbi.nlm.nih.gov/${ref}/` : kind === "doi" ? `https://doi.org/${ref}` : ref;
}

const STATUS_LABEL = { open: "Open", resolved: "Fixed", dismissed: "Closed, no change" } as const;

/** Problem reports, on an entity page or in the curator queue. */
export function ReportList({
  reports,
  curator,
  showTarget = false,
}: {
  reports: ReportView[];
  curator: boolean;
  showTarget?: boolean;
}) {
  return (
    <ul className="space-y-3">
      {reports.map((r) => (
        <li
          key={r.id}
          className={`rounded-xl border p-4 text-sm ${r.status === "open" ? "border-amber-200 bg-amber-50/50" : "border-line bg-white"}`}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-medium">
              {REPORT_PROBLEMS[r.problem]?.label ?? r.problem}
              {showTarget && (
                <>
                  {" "}
                  <span className="font-normal text-muted">on</span>{" "}
                  <Link className="link" href={targetPath(r.target_kind, r.target_id)}>
                    {r.target_name}
                  </Link>
                </>
              )}
            </p>
            <span className="text-xs text-faint">{STATUS_LABEL[r.status]}</span>
          </div>
          <p className="mt-1 whitespace-pre-wrap">{r.details}</p>
          <p className="mt-2 text-xs text-faint">
            Reported by{" "}
            <Link className="link" href={`/contributors/${encodeURIComponent(r.user_id)}`}>
              {r.user_name}
            </Link>{" "}
            on {r.created_at.slice(0, 10)}
            {r.citation && r.citation_kind && (
              <>
                {" "}
                · source{" "}
                <a className="link" href={citationHref(r.citation_kind, r.citation)} target="_blank" rel="noreferrer">
                  {r.citation_kind === "pmid" ? `PMID ${r.citation}` : r.citation_kind === "doi" ? `doi:${r.citation}` : r.citation}
                </a>
              </>
            )}
          </p>
          {r.status !== "open" && (
            <p className="mt-1 text-xs text-muted">
              {r.status === "resolved" ? "Fixed" : "Closed"} by {r.resolver_name ?? "a curator"}
              {r.resolved_at ? ` on ${r.resolved_at.slice(0, 10)}` : ""}
              {r.resolution_note ? `: ${r.resolution_note}` : "."}
            </p>
          )}
          {curator && r.status === "open" && (
            <div className="mt-3">
              <ResolveReportForm reportId={r.id} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
