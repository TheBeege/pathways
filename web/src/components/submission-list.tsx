import Link from "next/link";
import type { SubmissionView } from "@/lib/curation";
import { COMPARTMENT_NAMES, citationUrl } from "@/lib/domain";
import { GapBadge } from "./ui";
import { VoteButtons } from "./vote-buttons";
import { CuratorControls, FlagButton } from "./moderation-controls";
import { isCurator } from "@/lib/domain";

const STATUS_STYLE: Record<string, string> = {
  open: "bg-sky-50 text-sky-800",
  accepted: "bg-green-50 text-good",
  rejected: "bg-slate-100 text-muted",
  reverted: "bg-red-50 text-red-800",
};

export interface ViewerInfo {
  id: string;
  role: string;
  weight: number;
}

export function SubmissionList({
  submissions,
  viewer,
  showTarget = true,
}: {
  submissions: SubmissionView[];
  viewer: ViewerInfo | null;
  showTarget?: boolean;
}) {
  const viewerId = viewer?.id ?? null;
  const curator = isCurator(viewer?.role);
  if (!submissions.length) return <p className="text-sm text-muted">Nothing here yet.</p>;
  return (
    <ul className="space-y-3">
      {submissions.map((s) => (
        <li key={s.id} id={`s${s.id}`} className="scroll-mt-24 rounded-xl border border-line p-4 target:border-accent target:ring-2 target:ring-accent/20">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <GapBadge type={s.gap_type} />
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[s.status]}`}>{s.status}</span>
                {s.open_flags > 0 && (
                  <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-800">
                    {s.open_flags} flag{s.open_flags > 1 ? "s" : ""}
                  </span>
                )}
                {showTarget && (
                  <Link
                    className="link font-medium"
                    href={s.reaction_id ? `/reactions/${s.reaction_id}` : `/molecules/${s.molecule_id}`}
                  >
                    {s.reaction_name ?? s.molecule_name}
                  </Link>
                )}
                {s.compartment_id && <span className="text-faint">in {COMPARTMENT_NAMES[s.compartment_id]?.toLowerCase()}</span>}
                {showTarget && s.reaction_id && (
                  <span className="text-faint">
                    <span className="font-mono text-xs">{s.reaction_id}</span>
                    {s.reaction_compartments?.length
                      ? ` · ${s.reaction_compartments.map((c) => COMPARTMENT_NAMES[c] ?? c).join(", ")}`
                      : ""}
                  </span>
                )}
              </div>
              {s.gene_symbol && (
                <p className="text-sm">
                  Proposed enzyme:{" "}
                  <Link href={`/genes/${s.gene_id}`} className="rounded bg-violet-50 px-1.5 py-0.5 font-medium text-violet-800 hover:underline">
                    {s.gene_symbol}
                  </Link>
                </p>
              )}
              {s.origin !== "human" && (
                <p className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full bg-violet-50 px-2 py-0.5 font-medium text-violet-800">Machine-suggested</span>
                  <span className="text-muted">
                    {s.origin === "literature" ? "Found by the literature crawler" : "Found in a curated database"}
                    {s.confidence !== null && ` (confidence ${Math.round(s.confidence * 100)}%)`}. Check the source before
                    approving.
                  </span>
                </p>
              )}
              {s.evidence_quote && (
                <blockquote className="border-l-2 border-violet-300 pl-3 text-sm italic text-muted">
                  &ldquo;{s.evidence_quote}&rdquo;
                </blockquote>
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
              {s.resolution_note && (
                <p className="rounded-md bg-surface px-2.5 py-1.5 text-xs text-muted">
                  {s.resolved_by_name ? `${s.resolved_by_name}: ` : "Curator: "}
                  {s.resolution_note}
                </p>
              )}
              {viewerId && viewerId !== s.user_id && (s.status === "accepted" || s.status === "open") && !curator && (
                <FlagButton submissionId={s.id} flagged={s.my_flag} />
              )}
            </div>
            {s.status === "open" ? (
              <VoteButtons
                submissionId={s.id}
                score={s.score}
                myVote={s.my_vote}
                disabled={!viewerId || viewerId === s.user_id}
                reason={!viewerId ? "Sign in to review" : viewerId === s.user_id ? "You can't review your own work" : undefined}
                weight={viewer?.weight ?? 1}
              />
            ) : (
              // Decided: voting is over, so show the outcome instead of buttons that can't be used.
              <div className="flex flex-col items-end gap-0.5 text-xs text-faint" data-testid="review-closed">
                <span>
                  Review closed · {s.votes} {s.votes === 1 ? "vote" : "votes"}, score {s.score}
                </span>
                {s.my_vote !== null && <span>You {s.my_vote === 1 ? "approved" : "voted against"} this</span>}
              </div>
            )}
            {curator && viewerId !== s.user_id && <CuratorControls submissionId={s.id} status={s.status} />}
          </div>
        </li>
      ))}
    </ul>
  );
}
