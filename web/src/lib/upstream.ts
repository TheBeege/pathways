/**
 * When a fix found on Pathways is ready to be offered to Human-GEM.
 *
 * Upstream curators are volunteers, so we only help draft an issue for something people here
 * have already checked. A community enzyme qualifies when:
 *   - it was accepted and not reverted,
 *   - it cites a paper (PubMed ID or DOI; a plain link doesn't count),
 *   - at least two people other than the contributor approved it, one of them a curator,
 *   - nobody has an open or upheld flag on it.
 * A "humans lack this enzyme" finding is an automated check, so it qualifies only once a curator
 * has reviewed it and closed the gap as "not in humans".
 */
import { query, tableExists } from "./db";
import { formatCoefficient, isCurator, type Participant } from "./domain";
import { humanGemIssueUrl, type ReactionQuality } from "./quality";

export const MIN_REVIEWERS = 2;

export type Reviewer = { id: string; name: string; role: string };

export type EnzymeReview = {
  submissionId: number;
  symbol: string;
  citation: { kind: string; ref: string } | null;
  reviewers: Reviewer[];
  flags: number;
};

export type AbsenceReview = { curator: Reviewer; note: string } | null;

/** What still stands between an enzyme contribution and an upstream issue. Empty means ready. */
export function enzymeMissing(e: EnzymeReview): string[] {
  const missing: string[] = [];
  if (!e.citation || !["pmid", "doi"].includes(e.citation.kind)) missing.push("a supporting paper (PubMed ID or DOI)");
  if (e.reviewers.length < MIN_REVIEWERS) {
    const more = MIN_REVIEWERS - e.reviewers.length;
    missing.push(`${more} more reviewer${more === 1 ? "" : "s"} besides the contributor`);
  }
  if (!e.reviewers.some((r) => isCurator(r.role))) missing.push("a curator's approval");
  if (e.flags > 0) missing.push("no open flags");
  return missing;
}

export type UpstreamStatus = {
  /** Accepted community enzymes on this reaction, with what each still needs. */
  enzymes: (EnzymeReview & { missing: string[] })[];
  /** A curator's "not in humans" review of the absence check, if there is one. */
  absence: AbsenceReview;
};

export async function getUpstreamStatus(reactionId: string): Promise<UpstreamStatus> {
  const subs = await query(
    `SELECT s.id::int AS id, s.user_id, s.citation_kind, s.citation, COALESCE(g.symbol, g.id) AS symbol
     FROM submission s JOIN gene g ON g.id = s.gene_id
     WHERE s.reaction_id = $1 AND s.kind = 'enzyme' AND s.status = 'accepted'
     ORDER BY s.id`,
    [reactionId],
  );
  const ids = subs.map((s) => s.id as number);
  const [reviewers, flags, absence] = await Promise.all([
    ids.length
      ? query(
          `SELECT DISTINCT r.submission_id, u.id, u.name, u.role
           FROM (
             SELECT v.submission_id, v.user_id FROM vote v WHERE v.submission_id = ANY($1) AND v.value = 1
             UNION
             SELECT s.id, s.resolved_by FROM submission s WHERE s.id = ANY($1) AND s.resolved_by IS NOT NULL
           ) r(submission_id, user_id)
           JOIN submission s ON s.id = r.submission_id
           JOIN app_user u ON u.id = r.user_id
           WHERE r.user_id <> s.user_id`,
          [ids],
        )
      : Promise.resolve([]),
    ids.length
      ? query(
          `SELECT submission_id::int AS submission_id, count(*)::int AS n FROM flag
           WHERE submission_id = ANY($1) AND status IN ('open', 'upheld') GROUP BY submission_id`,
          [ids],
        )
      : Promise.resolve([]),
    tableExists("gap_dismissal").then((ok) =>
      ok
        ? query(
            `SELECT d.note, u.id, u.name, u.role FROM gap_dismissal d JOIN app_user u ON u.id = d.user_id
             WHERE d.reaction_id = $1 AND d.reason = 'not_in_humans' ORDER BY d.created_at DESC`,
            [reactionId],
          )
        : [],
    ),
  ]);
  const enzymes = subs.map((s) => {
    const e: EnzymeReview = {
      submissionId: s.id as number,
      symbol: s.symbol as string,
      citation: s.citation ? { kind: s.citation_kind as string, ref: s.citation as string } : null,
      reviewers: reviewers
        .filter((r) => Number(r.submission_id) === s.id)
        .map((r) => ({ id: r.id as string, name: r.name as string, role: r.role as string })),
      flags: flags.find((f) => f.submission_id === s.id)?.n ?? 0,
    };
    return { ...e, missing: enzymeMissing(e) };
  });
  const byCurator = absence.find((a) => isCurator(a.role as string));
  return {
    enzymes,
    absence: byCurator
      ? { curator: { id: byCurator.id as string, name: byCurator.name as string, role: byCurator.role as string }, note: byCurator.note as string }
      : null,
  };
}

export function citationText(c: { kind: string; ref: string }): string {
  return c.kind === "pmid" ? `PMID:${c.ref}` : c.kind === "doi" ? `doi:${c.ref}` : c.ref;
}

function equationText(participants: Participant[], reversible: boolean): string {
  const side = (sign: number) =>
    participants
      .filter((p) => Math.sign(p.stoichiometry) === sign)
      .map((p) => `${Math.abs(p.stoichiometry) === 1 ? "" : `${formatCoefficient(Math.abs(p.stoichiometry))} `}${p.name}[${p.compartment_id}]`)
      .join(" + ");
  return `${side(-1)} ${reversible ? "<=>" : "=>"} ${side(1)}`;
}

/** The prefilled Human-GEM issue for a reaction, or null and what it's still waiting for. */
export function upstreamDraft(
  reaction: { id: string; name: string; reversible: boolean; participants: Participant[]; gene_rule: string | null },
  q: Pick<ReactionQuality, "absence">,
  status: UpstreamStatus,
  pageUrl: string,
): { issue: string | null; waiting: string[] } {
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
  return { issue, waiting };
}
