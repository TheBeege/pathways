import { query, queryOne, transaction } from "./db";
import { ACCEPT_SCORE, GAP_TYPES, POINTS, REJECT_SCORE, type GapType, parseCitation } from "./domain";
import type { SessionUser } from "./auth";

export interface SubmissionInput {
  gapType: GapType;
  reactionId?: string | null;
  moleculeId?: string | null;
  compartmentId?: string | null;
  geneId?: string | null;
  citation?: string | null;
  note?: string | null;
}

export class CurationError extends Error {}

export async function createSubmission(user: SessionUser, input: SubmissionInput): Promise<number> {
  const kind = GAP_TYPES[input.gapType].contribution;
  const note = (input.note ?? "").trim().slice(0, 2000);
  const citation = input.citation?.trim() ? parseCitation(input.citation) : null;
  if (input.citation?.trim() && !citation) {
    throw new CurationError("That citation isn't a PubMed ID, DOI or link we recognize.");
  }
  if (kind === "enzyme" && !input.geneId) throw new CurationError("Pick the gene that encodes the enzyme.");
  if (kind === "citation" && !citation && !note) throw new CurationError("Add a citation or a note.");
  if (kind === "note" && !note) throw new CurationError("Describe what's missing.");
  if (!input.reactionId && !input.moleculeId) throw new CurationError("Missing the gap this is about.");

  if (input.geneId) {
    const gene = await queryOne(`SELECT id FROM gene WHERE id = $1`, [input.geneId]);
    if (!gene) throw new CurationError("Unknown gene.");
  }

  const row = await queryOne(
    `INSERT INTO submission (kind, gap_type, reaction_id, molecule_id, compartment_id, gene_id, citation_kind, citation, note, user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id::int AS id`,
    [
      kind,
      input.gapType,
      input.reactionId ?? null,
      input.moleculeId ?? null,
      input.compartmentId ?? null,
      input.geneId ?? null,
      citation?.kind ?? null,
      citation?.ref ?? null,
      note,
      user.id,
    ],
  );
  return row!.id as number;
}

/** Record a vote. Returns the submission's new status. Accepting applies it to the graph. */
export async function castVote(user: SessionUser, submissionId: number, value: 1 | -1): Promise<string> {
  return transaction(async (q) => {
    const [sub] = await q(`SELECT * FROM submission WHERE id = $1 FOR UPDATE`, [submissionId]);
    if (!sub) throw new CurationError("Submission not found.");
    if (sub.status !== "open") return sub.status as string;
    if (sub.user_id === user.id) throw new CurationError("You can't review your own submission.");

    await q(
      `INSERT INTO vote (submission_id, user_id, value) VALUES ($1, $2, $3)
       ON CONFLICT (submission_id, user_id) DO UPDATE SET value = excluded.value, created_at = now()`,
      [submissionId, user.id, value],
    );
    const [{ score }] = await q(`SELECT COALESCE(sum(value), 0)::int AS score FROM vote WHERE submission_id = $1`, [
      submissionId,
    ]);

    if (score <= REJECT_SCORE) {
      await q(`UPDATE submission SET status = 'rejected', resolved_at = now() WHERE id = $1`, [submissionId]);
      return "rejected";
    }
    if (score < ACCEPT_SCORE) return "open";

    await q(`UPDATE submission SET status = 'accepted', resolved_at = now() WHERE id = $1`, [submissionId]);
    await applySubmission(q, sub);
    await q(`REFRESH MATERIALIZED VIEW gap`);
    return "accepted";
  });
}

type Q = (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

async function applySubmission(q: Q, sub: Record<string, unknown>) {
  const addEvidence = async (claimId: unknown) => {
    if (sub.citation) {
      await q(`INSERT INTO evidence (claim_id, kind, ref) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [
        claimId,
        sub.citation_kind,
        sub.citation,
      ]);
    }
  };

  if (sub.kind === "enzyme" && sub.reaction_id && sub.gene_id) {
    const [claim] = await q(
      `INSERT INTO claim (predicate, reaction_id, gene_id, status, source_id, submission_id)
       VALUES ('catalyzed_by', $1, $2, 'accepted', 'community', $3) RETURNING id`,
      [sub.reaction_id, sub.gene_id, sub.id],
    );
    await addEvidence(claim.id);
    return;
  }

  if (sub.kind === "citation" && sub.reaction_id) {
    if (sub.citation) {
      const [claim] = await q(
        `INSERT INTO claim (predicate, reaction_id, status, source_id, submission_id)
         VALUES ('occurs', $1, 'accepted', 'community', $2) RETURNING id`,
        [sub.reaction_id, sub.id],
      );
      await addEvidence(claim.id);
    }
    // For unmapped reactions, contributors name the Rhea reaction or EC number in the note.
    const note = String(sub.note ?? "");
    const rhea = note.match(/RHEA:\s*(\d+)/i);
    if (rhea) {
      await q(`UPDATE reaction SET rhea_id = $1 WHERE id = $2 AND rhea_id IS NULL`, [`RHEA:${rhea[1]}`, sub.reaction_id]);
    }
    const ec = note.match(/\b(?:EC\s*)?(\d+\.\d+\.\d+\.(?:\d+|-))\b/i);
    if (ec) {
      await q(`UPDATE reaction SET ec_codes = array_append(ec_codes, $1) WHERE id = $2 AND NOT ($1 = ANY(ec_codes))`, [
        ec[1],
        sub.reaction_id,
      ]);
    }
  }
  // Notes on dead-end metabolites are kept as accepted curation notes; the gap stays open until
  // the missing reaction is added to the network.
}

export interface SubmissionView {
  id: number;
  kind: string;
  gap_type: GapType;
  reaction_id: string | null;
  reaction_name: string | null;
  molecule_id: string | null;
  molecule_name: string | null;
  compartment_id: string | null;
  gene_id: string | null;
  gene_symbol: string | null;
  citation_kind: string | null;
  citation: string | null;
  note: string;
  user_id: string;
  user_name: string;
  status: string;
  created_at: string;
  score: number;
  votes: number;
  my_vote: number | null;
}

export async function listSubmissions(opts: {
  status?: string;
  reactionId?: string;
  moleculeId?: string;
  userId?: string;
  viewerId?: string | null;
  limit?: number;
}): Promise<SubmissionView[]> {
  const params: unknown[] = [opts.viewerId ?? null];
  const where: string[] = [];
  if (opts.status) {
    params.push(opts.status);
    where.push(`s.status = $${params.length}`);
  }
  if (opts.reactionId) {
    params.push(opts.reactionId);
    where.push(`s.reaction_id = $${params.length}`);
  }
  if (opts.moleculeId) {
    params.push(opts.moleculeId);
    where.push(`s.molecule_id = $${params.length}`);
  }
  if (opts.userId) {
    params.push(opts.userId);
    where.push(`s.user_id = $${params.length}`);
  }
  const rows = await query(
    `SELECT s.id::int AS id, s.kind, s.gap_type, s.reaction_id, r.name AS reaction_name, s.molecule_id, m.name AS molecule_name,
            s.compartment_id, s.gene_id, ge.symbol AS gene_symbol, s.citation_kind, s.citation, s.note,
            s.user_id, u.name AS user_name, s.status, s.created_at::text AS created_at,
            COALESCE((SELECT sum(value) FROM vote v WHERE v.submission_id = s.id), 0)::int AS score,
            (SELECT count(*) FROM vote v WHERE v.submission_id = s.id)::int AS votes,
            (SELECT value FROM vote v WHERE v.submission_id = s.id AND v.user_id = $1)::int AS my_vote
     FROM submission s
     JOIN app_user u ON u.id = s.user_id
     LEFT JOIN reaction r ON r.id = s.reaction_id
     LEFT JOIN molecule m ON m.id = s.molecule_id
     LEFT JOIN gene ge ON ge.id = s.gene_id
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY s.created_at DESC
     LIMIT ${opts.limit ?? 50}`,
    params,
  );
  return rows as unknown as SubmissionView[];
}

export interface LeaderRow {
  id: string;
  name: string;
  accepted: number;
  submitted: number;
  reviews: number;
  points: number;
}

export async function leaderboard(limit = 50): Promise<LeaderRow[]> {
  const rows = await query(
    `SELECT u.id, u.name,
            (SELECT count(*) FROM submission s WHERE s.user_id = u.id AND s.status = 'accepted')::int AS accepted,
            (SELECT count(*) FROM submission s WHERE s.user_id = u.id)::int AS submitted,
            (SELECT count(*) FROM vote v WHERE v.user_id = u.id)::int AS reviews
     FROM app_user u`,
  );
  return (rows as unknown as LeaderRow[])
    .map((r) => ({ ...r, points: r.accepted * POINTS.accepted + r.reviews * POINTS.vote }))
    .filter((r) => r.submitted + r.reviews > 0)
    .sort((a, b) => b.points - a.points || b.accepted - a.accepted)
    .slice(0, limit);
}

export async function getUserProfile(id: string) {
  const user = await queryOne(`SELECT id, name, created_at::text AS created_at FROM app_user WHERE id = $1`, [id]);
  if (!user) return null;
  const board = await leaderboard(10000);
  const rank = board.findIndex((r) => r.id === id);
  const stats = board[rank] ?? { accepted: 0, submitted: 0, reviews: 0, points: 0 };
  return { ...user, ...stats, rank: rank >= 0 ? rank + 1 : null } as Record<string, unknown> & LeaderRow & { rank: number | null };
}
