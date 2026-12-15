import Link from "next/link";
import type { PathwaySummary } from "@/lib/summaries";
import { SummaryProposalForm } from "./summary-proposal-form";

/**
 * The short "what this pathway does" text at the top of a pathway page. Shows the first
 * paragraph; longer texts fold the rest away. Says where the text came from.
 */
export function PathwaySummaryBlock({
  pathwayId,
  pathwayName,
  summaries,
  signedIn,
  pendingProposals,
}: {
  pathwayId: string;
  pathwayName: string;
  summaries: PathwaySummary[];
  signedIn: boolean;
  pendingProposals: number;
}) {
  const s = summaries[0];
  const hasCommunity = summaries.some((x) => x.source_id === "community");
  const form = (
    <SummaryProposalForm
      pathwayId={pathwayId}
      pathwayName={pathwayName}
      signedIn={signedIn}
      label={s ? "Suggest a plainer summary" : "No summary yet. Write one?"}
      pendingProposals={pendingProposals}
    />
  );
  if (!s) {
    return (
      <section aria-label="Summary" className="max-w-3xl">
        {form}
      </section>
    );
  }
  const [first, ...rest] = s.text.split(/\n\n+/);
  return (
    <section aria-label="Summary" className="max-w-3xl">
      <p className="text-base leading-relaxed text-ink">{first}</p>
      {rest.length > 0 && (
        <details className="mt-2 group">
          <summary className="cursor-pointer text-sm font-medium text-accent-strong hover:underline">Read the full summary</summary>
          <div className="mt-2 space-y-3 text-base leading-relaxed text-ink">
            {rest.map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
        </details>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        {s.source_id === "reactome" ? (
          <span>
            From Reactome&apos;s &ldquo;{s.source_pathway_name ?? s.source_pathway_id}&rdquo; pathway (CC0), the closest match by shared
            enzymes.{" "}
            {s.url && (
              <a className="link" href={s.url} target="_blank" rel="noreferrer">
                Read more at Reactome
              </a>
            )}
          </span>
        ) : (
          <span>
            Written by{" "}
            {s.author_id ? (
              <Link className="link" href={`/contributors/${encodeURIComponent(s.author_id)}`}>
                {s.author_name ?? "a contributor"}
              </Link>
            ) : (
              "a contributor"
            )}
            , checked by a curator.
            {summaries.length > 1 && summaries[1].url && (
              <>
                {" "}
                <a className="link" href={summaries[1].url} target="_blank" rel="noreferrer">
                  Technical summary at Reactome
                </a>
              </>
            )}
          </span>
        )}
        {!hasCommunity && <span aria-hidden="true">·</span>}
        {!hasCommunity && form}
      </div>
    </section>
  );
}
