import Link from "next/link";
import { getUser } from "@/lib/auth";
import { DISMISS_REASONS, GAP_TYPES, formatCoefficient, isCurator, type GapType, type Participant } from "@/lib/domain";
import { CHECK_LABELS, FOCUSED_HINTS, LEFT_OUT_REASONS, getReactionQuality, humanGemIssueUrl, upstreamLabel } from "@/lib/quality";
import { siteUrl } from "@/lib/site";
import { citationText, getUpstreamStatus } from "@/lib/upstream";
import { DismissGapForm, RestoreGapButton } from "./dismiss-gap";
import { Section } from "./ui";

function equationText(participants: Participant[], reversible: boolean): string {
  const side = (sign: number) =>
    participants
      .filter((p) => Math.sign(p.stoichiometry) === sign)
      .map((p) => `${Math.abs(p.stoichiometry) === 1 ? "" : `${formatCoefficient(Math.abs(p.stoichiometry))} `}${p.name}[${p.compartment_id}]`)
      .join(" + ");
  return `${side(-1)} ${reversible ? "<=>" : "=>"} ${side(1)}`;
}

/**
 * What other tools already know about this reaction: Human-GEM's QC flags, fixes already made
 * upstream, candidate enzymes, enzymes humans lack, and curators' "not a gap" notes. Once a fix
 * has passed review here (lib/upstream.ts), a prefilled Human-GEM issue so it can count upstream.
 */
export async function GapQuality({
  reaction,
}: {
  reaction: {
    id: string;
    name: string;
    title: string;
    reversible: boolean;
    participants: Participant[];
    gaps: GapType[];
    gene_rule: string | null;
    geneClaims: { symbol?: string | null; source_id?: string | null }[];
  };
}) {
  const [q, user, status] = await Promise.all([getReactionQuality(reaction.id), getUser(), getUpstreamStatus(reaction.id)]);
  const curator = isCurator(user?.role);
  const orphan = reaction.gaps.includes("orphan_reaction");
  const community = reaction.geneClaims.filter((g) => g.source_id === "community" && g.symbol).map((g) => g.symbol as string);
  const nothing = !q.checks.length && !q.upstream && !q.hints.length && !q.absence && !q.dismissals.length && !q.leftOut;
  if (nothing && !reaction.gaps.length && !community.length && !curator) return null;

  const pageUrl = `${siteUrl()}/reactions/${reaction.id}`;
  const current = [
    `\`${reaction.id}\` (${reaction.name}) currently reads:`,
    "",
    "```",
    equationText(reaction.participants, reaction.reversible),
    `GPR: ${reaction.gene_rule || "(none)"}`,
    "```",
  ].join("\n");
  // Only fixes people here have reviewed get a drafted Human-GEM issue (see lib/upstream.ts).
  const readyEnzymes = status.enzymes.filter((e) => !e.missing.length);
  const pendingEnzymes = status.enzymes.filter((e) => e.missing.length);
  const reviewerText = (names: string[]) => names.join(", ");
  const issue =
    q.absence && status.absence
      ? humanGemIssueUrl({
          title: `\`${reaction.id}\` needs an enzyme humans don't have (${q.absence.symbol ?? "no human gene"})`,
          current,
          evidence: [
            `**Human gene status:** ${q.absence.detail}`,
            `**Reviewed on Pathways** by curator ${status.absence.curator.name}: ${status.absence.note}`,
          ],
          proposal: [`**Remove \`${reaction.id}\`** from the human model, or keep it with a note that humans lack the enzyme.`],
          pageUrl,
        })
      : readyEnzymes.length
        ? humanGemIssueUrl({
            title: `Add ${readyEnzymes.map((e) => e.symbol).join(", ")} as the enzyme for \`${reaction.id}\``,
            current,
            evidence: readyEnzymes.map(
              (e) =>
                `**${e.symbol}:** ${citationText(e.citation!)}. Accepted on Pathways after review by ${reviewerText(e.reviewers.map((r) => r.name))}.`,
            ),
            proposal: [`**Set the GPR of \`${reaction.id}\`** to include ${readyEnzymes.map((e) => e.symbol).join(" or ")}.`],
            pageUrl,
          })
        : null;
  // Why there's no draft yet, for things that could become one.
  const waiting: string[] = [];
  if (q.absence && !status.absence) waiting.push("the \u201chumans lack this enzyme\u201d finding needs a curator to review it and close the gap as not in humans");
  if (!issue) for (const e of pendingEnzymes) waiting.push(`${e.symbol} still needs ${e.missing.join(", ")}`);

  return (
    <Section title="What other tools say" id="checks">
      <div className="space-y-4 text-sm">
        {q.leftOut && (
          <div className="rounded-lg border border-line bg-surface px-4 py-3">
            <p className="font-medium">Not on the gap list: {LEFT_OUT_REASONS[q.leftOut.reason].label.toLowerCase()}</p>
            <p className="mt-1">{LEFT_OUT_REASONS[q.leftOut.reason].help}</p>
            {q.leftOut.reason === "enzyme_elsewhere" && q.leftOut.detail && (
              <p className="mt-1">
                Same chemistry with a known enzyme:{" "}
                <Link className="link" href={`/reactions/${q.leftOut.detail}`}>
                  {q.leftOut.detail_name ?? q.leftOut.detail} ({q.leftOut.detail})
                </Link>
                .
              </p>
            )}
            <p className="mt-1 text-xs text-muted">
              Think this is a real gap? <Link className="link" href="/gaps/checks#left-out">See how we decide</Link> and use
              &ldquo;Report a problem&rdquo; on this page.
            </p>
          </div>
        )}
        {q.absence && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-4 py-3">
            <p className="font-medium text-amber-900">Probably not a human reaction</p>
            <p className="mt-1">{q.absence.detail}</p>
            <p className="mt-1 text-xs text-muted">
              So this is a modeling question, not a missing-enzyme lookup. Checked against UniProt and HGNC.
            </p>
          </div>
        )}

        {q.upstream && (
          <div className="rounded-lg border border-green-200 bg-green-50/60 px-4 py-3">
            <p className="font-medium text-good">✓ {upstreamLabel(q.upstream.change, q.upstream.detail)}</p>
            <p className="mt-1 text-xs text-muted">
              Compared with{" "}
              <a className="link" href="https://github.com/SysBioChalmers/Human-GEM/tree/develop" target="_blank" rel="noreferrer">
                Human-GEM {q.upstream.upstream_ref}
              </a>
              . It will reach this site with Human-GEM&apos;s next release, so there&apos;s no need to work on it here.
            </p>
          </div>
        )}

        {q.hints.length > 0 && (
          <div>
            <p className="font-medium">Candidate human enzymes{orphan ? "" : " (from before an enzyme was known)"}</p>
            <p className="mt-0.5 text-xs text-muted">
              Human proteins that{" "}
              {q.hints.some((h) => h.basis === "rhea") ? "UniProt says catalyze the same Rhea reaction, or that " : ""}
              carry the same complete EC number. Leads to check, not answers.
              {new Set(q.hints.map((h) => h.symbol)).size > FOCUSED_HINTS &&
                " This EC number covers a whole enzyme family, so look for the member shown to act on these metabolites."}
            </p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {q.hints.map((h) => (
                <li key={`${h.symbol}-${h.basis}`} className="rounded-lg border border-line px-2.5 py-1">
                  {h.gene_id ? (
                    <Link className="font-medium hover:text-accent hover:underline" href={`/genes/${h.gene_id}`}>
                      {h.symbol}
                    </Link>
                  ) : (
                    <span className="font-medium">{h.symbol}</span>
                  )}
                  {h.uniprot_id && (
                    <a className="ml-1.5 text-xs text-muted hover:underline" href={`https://www.uniprot.org/uniprotkb/${h.uniprot_id}`} target="_blank" rel="noreferrer">
                      UniProt ↗
                    </a>
                  )}
                  <span className="ml-1.5 text-xs text-faint">{h.basis === "rhea" ? `same reaction (${h.detail})` : `EC ${h.detail}`}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {q.checks.length > 0 && (
          <div>
            <p className="font-medium">Human-GEM&apos;s quality checks</p>
            <ul className="mt-1.5 space-y-2">
              {q.checks.map((c) => (
                <li key={c.check_name}>
                  <span className="font-medium text-gap-strong">{CHECK_LABELS[c.check_name]?.label ?? c.check_name}.</span>{" "}
                  <span className="text-muted">{CHECK_LABELS[c.check_name]?.help}</span>
                  {c.links.length > 0 ? (
                    <span>
                      {" "}
                      {c.check_name === "dead_end" ? "Stuck at " : "See "}
                      {c.links.map((l, i) => (
                        <span key={l.href + i}>
                          {i > 0 && ", "}
                          <Link className="link" href={l.href}>
                            {l.label}
                          </Link>
                        </span>
                      ))}
                      .
                    </span>
                  ) : (
                    c.detail && <span className="text-muted"> ({c.detail})</span>
                  )}
                  {c.cluster_size && c.cluster_size > 1 && (
                    <span className="text-muted">
                      {" "}
                      One of{" "}
                      <Link className="link" href="/gaps/checks">
                        {c.cluster_size} connected dead-end reactions
                      </Link>
                      .
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {q.dismissals.length > 0 && (
          <div>
            <p className="font-medium">Closed as not a gap</p>
            <ul className="mt-1.5 space-y-2">
              {q.dismissals.map((d) => (
                <li key={d.id} className="rounded-lg bg-surface px-3 py-2">
                  <span className="font-medium">{GAP_TYPES[d.gap_type]?.label ?? d.gap_type}:</span> {DISMISS_REASONS[d.reason]}.{" "}
                  {d.note}
                  <span className="mt-0.5 block text-xs text-faint">
                    By{" "}
                    <Link className="link" href={`/contributors/${encodeURIComponent(d.user_id)}`}>
                      {d.user_name}
                    </Link>{" "}
                    on {d.created_at.slice(0, 10)}
                    {curator && (
                      <>
                        {" · "}
                        <RestoreGapButton dismissalId={d.id} />
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {curator && reaction.gaps.length > 0 && (
          <DismissGapForm
            gaps={q.absence && orphan ? ["orphan_reaction", ...reaction.gaps.filter((g) => g !== "orphan_reaction")] : reaction.gaps}
            reactionId={reaction.id}
            suggestedReason={q.absence ? "not_in_humans" : q.upstream ? "fixed_upstream" : undefined}
            suggestedNote={q.absence?.detail ?? (q.upstream ? upstreamLabel(q.upstream.change, q.upstream.detail) + "." : undefined)}
          />
        )}

        {issue ? (
          <p className="text-xs text-muted" data-testid="upstream-ready">
            Reviewed here and ready to share.{" "}
            <a className="link" href={issue} target="_blank" rel="noreferrer">
              Draft a Human-GEM issue
            </a>{" "}
            prefilled with this reaction{status.absence && q.absence ? " and the curator\u2019s review" : ", the paper and its reviewers"}, so the
            fix reaches everyone who uses the model. You check it and submit it on GitHub yourself.
          </p>
        ) : (
          (waiting.length > 0 || reaction.gaps.length > 0) && (
            <p className="text-xs text-muted" data-testid="upstream-waiting">
              Fixes go to Human-GEM only after review here: a supporting paper, approval from two people including a
              curator, and no open flags.{waiting.length > 0 && <> Not yet: {waiting.join("; ")}.</>}
            </p>
          )
        )}
      </div>
    </Section>
  );
}
