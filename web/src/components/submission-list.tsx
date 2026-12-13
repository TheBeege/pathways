import Link from "next/link";
import type { SubmissionView } from "@/lib/curation";
import { COMPARTMENT_NAMES, citationUrl } from "@/lib/domain";
import { GapBadge } from "./ui";
import { VoteButtons } from "./vote-buttons";

const STATUS_STYLE: Record<string, string> = {
  open: "bg-sky-50 text-sky-800",
  accepted: "bg-green-50 text-good",
  rejected: "bg-slate-100 text-muted",
};

export function SubmissionList({
  submissions,
  viewerId,
  showTarget = true,
}: {
  submissions: SubmissionView[];
  viewerId: string | null;
  showTarget?: boolean;
}) {
  if (!submissions.length) return <p className="text-sm text-muted">Nothing here yet.</p>;
  return (
    <ul className="space-y-3">
      {submissions.map((s) => (
        <li key={s.id} className="rounded-xl border border-line p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <GapBadge type={s.gap_type} />
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[s.status]}`}>{s.status}</span>
                {showTarget && (
                  <Link
                    className="link font-medium"
                    href={s.reaction_id ? `/reactions/${s.reaction_id}` : `/molecules/${s.molecule_id}`}
                  >
                    {s.reaction_name ?? s.molecule_name}
                  </Link>
                )}
                {s.compartment_id && <span className="text-faint">in {COMPARTMENT_NAMES[s.compartment_id]?.toLowerCase()}</span>}
              </div>
              {s.gene_symbol && (
                <p className="text-sm">
                  Proposed enzyme:{" "}
                  <Link href={`/genes/${s.gene_id}`} className="rounded bg-violet-50 px-1.5 py-0.5 font-medium text-violet-800 hover:underline">
                    {s.gene_symbol}
                  </Link>
                </p>
              )}
              {s.note && <p className="whitespace-pre-line text-sm text-ink">{s.note}</p>}
              {s.citation && (
                <p className="text-sm">
                  <a className="link" href={citationUrl(s.citation_kind!, s.citation)} target="_blank" rel="noreferrer">
                    {s.citation_kind === "pmid" ? `PMID ${s.citation}` : s.citation_kind === "doi" ? `doi:${s.citation}` : s.citation}
                  </a>
                </p>
              )}
              <p className="text-xs text-faint">
                by{" "}
                <Link className="hover:underline" href={`/contributors/${encodeURIComponent(s.user_id)}`}>
                  {s.user_name}
                </Link>{" "}
                · {new Date(s.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
              </p>
            </div>
            <VoteButtons
              submissionId={s.id}
              score={s.score}
              myVote={s.my_vote}
              disabled={s.status !== "open" || !viewerId || viewerId === s.user_id}
              reason={!viewerId ? "Sign in to review" : viewerId === s.user_id ? "You can't review your own work" : s.status !== "open" ? "Review closed" : undefined}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
