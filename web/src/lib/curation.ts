import { cache } from "react";
import { query, queryOne, refreshGapAfterCommit, transaction, type Query } from "./db";
import {
  ACCEPT_SCORE,
  GAP_TYPES,
  pointsForGap,
  RATE_LIMITS,
  REJECT_SCORE,
  TRUSTED_AFTER,
  VOTE_WEIGHT,
  type GapType,
  type Role,
  isCurator,
  parseCitation,
} from "./domain";
import { isDemoId, orcidEnabled, type Viewer } from "./auth";
import { notify, notifyWatchers } from "./notify";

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

/** Throws for a banned account: they can't submit, vote, report or propose. */
export function assertActive(user: Viewer) {
  if (user.role === "banned") throw new CurationError("Your account can't contribute right now. Contact a curator.");
}

/**
 * Throws if the user has a forecast (the game on predictions, migration 025) on the gap this
 * submission is about: they have a stake in the outcome, so they can't help decide it.
 */
async function assertNoStake(q: Query, user: Viewer, sub: Record<string, unknown>): Promise<void> {
  // Checked through `q`: tableExists() would query outside the transaction and deadlock PGlite.
  const [table] = await q(`SELECT to_regclass('public.forecast') IS NOT NULL AS ok`);
  if (!table?.ok) return;
  const [row] = await q(
    `SELECT 1 FROM forecast f WHERE f.user_id = $1 AND f.gap_type = $2
        AND f.reaction_id IS NOT DISTINCT FROM $3 AND f.molecule_id IS NOT DISTINCT FROM $4 LIMIT 1`,
    [user.id, sub.gap_type, sub.reaction_id ?? null, sub.molecule_id ?? null],
  );
  if (row) {
    throw new CurationError(
      "You have a forecast on this gap, so you can't review contributions to it. Someone without a stake in it has to decide.",
    );
  }
}

async function acceptedCount(q: Query, userId: string): Promise<number> {
  const [row] = await q(`SELECT count(*)::int AS n FROM submission WHERE user_id = $1 AND status = 'accepted'`, [userId]);
  return row.n as number;
}

/** How much this user's review counts. */
export async function voteWeight(q: Query, user: Viewer): Promise<number> {
  // Once real sign-in is on, throwaway demo accounts (ALLOW_DEMO_SIGNIN on a preview) can vote but never decide.
  if (orcidEnabled && isDemoId(user.id)) return 0;
  if (isCurator(user.role)) return VOTE_WEIGHT.curator;
  return (await acceptedCount(q, user.id)) >= TRUSTED_AFTER ? VOTE_WEIGHT.trusted : VOTE_WEIGHT.member;
}

async function checkRate(q: Query, user: Viewer, what: "submissions" | "votes" | "flags") {
  if (isCurator(user.role)) return;
  const table = what === "submissions" ? "submission" : what === "votes" ? "vote" : "flag";
  const [row] = await q(
    `SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1 AND created_at > now() - interval '24 hours'`,
    [user.id],
  );
  const limit =
    what === "flags"
      ? RATE_LIMITS.flags
      : (await acceptedCount(q, user.id)) > 0
        ? RATE_LIMITS[what].member
        : RATE_LIMITS[what].newcomer;
  if ((row.n as number) >= limit) {
    throw new CurationError(`You've reached today's limit of ${limit} ${what}. Please come back tomorrow.`);
  }
}

async function log(
  q: Query,
  e: { actorId: string; action: string; submissionId?: number | null; targetUserId?: string | null; note?: string | null },
) {
  await q(`INSERT INTO moderation_log (actor_id, action, submission_id, target_user_id, note) VALUES ($1, $2, $3, $4, $5)`, [
    e.actorId,
    e.action,
    e.submissionId ?? null,
    e.targetUserId ?? null,
    e.note ?? null,
  ]);
}

async function targetLabel(q: Query, sub: Record<string, unknown>): Promise<string> {
  if (sub.reaction_id) {
    const [r] = await q(`SELECT name FROM reaction WHERE id = $1`, [sub.reaction_id]);
    return (r?.name as string) || (sub.reaction_id as string);
  }
  const [m] = await q(`SELECT name FROM molecule WHERE id = $1`, [sub.molecule_id]);
  return (m?.name as string) || (sub.molecule_id as string);
}

/** Several submissions from one paper. Each is filed on its own; returns how many were filed and why any weren't. */
export async function createPaperSubmissions(
  user: Viewer,
  citation: string,
  statements: { reactionId: string; geneId?: string | null }[],
  note?: string | null,
): Promise<{ filed: number; skipped: string[] }> {
  if (!parseCitation(citation)) throw new CurationError("That citation isn't a PubMed ID, DOI or link we recognize.");
  if (!statements.length) throw new CurationError("Tick at least one thing the paper shows.");
  if (statements.length > 20) throw new CurationError("Please file at most 20 statements at a time.");
  let filed = 0;
  const skipped: string[] = [];
  for (const st of statements) {
    try {
      await createSubmission(user, {
        gapType: st.geneId ? "orphan_reaction" : "unsupported_reaction",
        reactionId: st.reactionId,
        geneId: st.geneId ?? null,
        citation,
        note: note ? `From the paper: ${note}` : "Filed from the paper.",
      });
      filed++;
    } catch (err) {
      if (!(err instanceof CurationError)) throw err;
      const label = `${st.reactionId}${st.geneId ? ` (${st.geneId})` : ""}`;
      // A duplicate or unknown gene affects one statement; anything else (bad citation, rate limit) affects them all.
      if (/already proposed|Unknown gene/.test(err.message)) {
        skipped.push(`${label}: ${err.message}`);
        continue;
      }
      if (!filed) throw err;
      skipped.push(`${label} and later ones: ${err.message}`);
      break;
    }
  }
  return { filed, skipped };
}

export async function createSubmission(user: Viewer, input: SubmissionInput): Promise<number> {
  assertActive(user);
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

  return transaction(async (q) => {
    await checkRate(q, user, "submissions");
    // Stale or tampered forms: say so instead of failing on a foreign key.
    const exists = async (table: "reaction" | "molecule" | "compartment", id: string | null | undefined) =>
      !id || (await q(`SELECT 1 FROM ${table} WHERE id = $1`, [id])).length > 0;
    if (!(await exists("reaction", input.reactionId))) throw new CurationError("That reaction could not be found. Please reload the page.");
    if (!(await exists("molecule", input.moleculeId))) throw new CurationError("That molecule could not be found. Please reload the page.");
    if (!(await exists("compartment", input.compartmentId))) {
      throw new CurationError("That compartment could not be found. Please reload the page.");
    }
    if (input.geneId) {
      const [gene] = await q(`SELECT id FROM gene WHERE id = $1`, [input.geneId]);
      if (!gene) throw new CurationError("Unknown gene.");
    }
    if (kind === "enzyme") {
      const [dupe] = await q(
        `SELECT 1 FROM submission WHERE reaction_id = $1 AND gene_id = $2 AND status IN ('open', 'accepted')
           AND citation IS NOT DISTINCT FROM $3`,
        [input.reactionId, input.geneId, citation?.ref ?? null],
      );
      if (dupe) throw new CurationError("Someone has already proposed that enzyme for this reaction with this citation.");
    }
    const [row] = await q(
      `INSERT INTO submission (kind, gap_type, reaction_id, molecule_id, compartment_id, gene_id, citation_kind, citation, note, user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *, id::int AS id`,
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
    await notifyWatchers(q, row as never, await targetLabel(q, row));
    return row.id as number;
  });
}

type Decision = "accepted" | "rejected";

async function resolve(q: Query, sub: Record<string, unknown>, status: Decision, by: Viewer | null, note?: string | null) {
  const id = Number(sub.id);
  let applied = {};
  if (status === "accepted") applied = await applySubmission(q, sub);
  await q(
    `UPDATE submission SET status = $2, resolved_at = now(), resolved_by = $3, resolution_note = $4, applied = $5::jsonb
     WHERE id = $1`,
    [id, status, by?.id ?? null, note ?? null, JSON.stringify(applied)],
  );
  if (status === "accepted") refreshGapAfterCommit(q);
  const label = await targetLabel(q, sub);
  await notify(q, {
    userId: sub.user_id as string,
    kind: status,
    message:
      status === "accepted"
        ? `Your contribution on ${label} was accepted (+${pointsForGap(sub.gap_type as GapType)} points)`
        : `Your contribution on ${label} was not accepted${note ? `: ${note}` : ""}`,
    url: `/review?id=${id}`,
    submissionId: id,
    actorId: by?.id ?? null,
  });
}

/** Record a vote. Returns the submission's new status. Accepting applies it to the graph. */
export async function castVote(user: Viewer, submissionId: number, value: 1 | -1): Promise<string> {
  assertActive(user);
  return transaction(async (q) => {
    const [sub] = await q(`SELECT * FROM submission WHERE id = $1 FOR UPDATE`, [submissionId]);
    if (!sub) throw new CurationError("Submission not found.");
    if (sub.status !== "open") return sub.status as string;
    if (sub.user_id === user.id) throw new CurationError("You can't review your own submission.");
    await assertNoStake(q, user, sub);
    const [existing] = await q(`SELECT value FROM vote WHERE submission_id = $1 AND user_id = $2`, [submissionId, user.id]);
    if (!existing) await checkRate(q, user, "votes");

    const weight = await voteWeight(q, user);
    await q(
      `INSERT INTO vote (submission_id, user_id, value, weight) VALUES ($1, $2, $3, $4)
       ON CONFLICT (submission_id, user_id) DO UPDATE SET value = excluded.value, weight = excluded.weight, created_at = now()`,
      [submissionId, user.id, value, weight],
    );
    const [{ score }] = await q(
      `SELECT COALESCE(sum(value * weight), 0)::int AS score FROM vote WHERE submission_id = $1`,
      [submissionId],
    );

    if (score <= REJECT_SCORE) {
      await resolve(q, sub, "rejected", null);
      return "rejected";
    }
    if (score >= ACCEPT_SCORE) {
      await resolve(q, sub, "accepted", null);
      return "accepted";
    }
    if (!existing) {
      await notify(q, {
        userId: sub.user_id as string,
        kind: "vote",
        message: `${user.name} ${value === 1 ? "approved" : "voted against"} your contribution on ${await targetLabel(q, sub)}`,
        url: `/review?id=${submissionId}`,
        submissionId,
        actorId: user.id,
      });
    }
    return "open";
  });
}

function requireCurator(user: Viewer) {
  if (!isCurator(user.role)) throw new CurationError("Only curators can do that.");
}

/** A curator accepts or rejects an open submission directly. */
export async function curatorDecide(user: Viewer, submissionId: number, decision: Decision, note?: string | null) {
  requireCurator(user);
  return transaction(async (q) => {
    const [sub] = await q(`SELECT * FROM submission WHERE id = $1 FOR UPDATE`, [submissionId]);
    if (!sub) throw new CurationError("Submission not found.");
    if (sub.status !== "open") throw new CurationError(`This contribution is already ${sub.status}.`);
    await assertNoStake(q, user, sub);
    await resolve(q, sub, decision, user, note?.trim() || null);
    await log(q, { actorId: user.id, action: decision === "accepted" ? "accept" : "reject", submissionId, note });
  });
}

/** Undo an accepted submission: remove the claims it created and the identifiers it set. */
async function revertIn(q: Query, user: Viewer, sub: Record<string, unknown>, note: string | null) {
  const id = Number(sub.id);
  await q(`DELETE FROM claim WHERE submission_id = $1`, [id]);
  if (await hasOverrides(q)) {
    await q(`DELETE FROM community_override WHERE submission_id = $1`, [id]);
  }
  const applied = (sub.applied ?? {}) as { rhea?: string; ec?: string };
  if (applied.rhea) {
    await q(`UPDATE reaction SET rhea_id = NULL WHERE id = $1 AND rhea_id = $2`, [sub.reaction_id, applied.rhea]);
  }
  if (applied.ec) {
    await q(`UPDATE reaction SET ec_codes = array_remove(ec_codes, $2) WHERE id = $1`, [sub.reaction_id, applied.ec]);
  }
  await q(
    `UPDATE submission SET status = 'reverted', resolved_at = now(), resolved_by = $2, resolution_note = $3, applied = '{}'
     WHERE id = $1`,
    [id, user.id, note],
  );
  refreshGapAfterCommit(q);
  await notify(q, {
    userId: sub.user_id as string,
    kind: "reverted",
    message: `A curator reverted your contribution on ${await targetLabel(q, sub)}${note ? `: ${note}` : ""}`,
    url: `/review?id=${id}`,
    submissionId: id,
    actorId: user.id,
  });
  await log(q, { actorId: user.id, action: "revert", submissionId: id, note });
}

export async function revertSubmission(user: Viewer, submissionId: number, note?: string | null) {
  requireCurator(user);
  return transaction(async (q) => {
    const [sub] = await q(`SELECT * FROM submission WHERE id = $1 FOR UPDATE`, [submissionId]);
    if (!sub) throw new CurationError("Submission not found.");
    if (sub.status !== "accepted") throw new CurationError("Only accepted contributions can be reverted.");
    await assertNoStake(q, user, sub);
    await revertIn(q, user, sub, note?.trim() || null);
  });
}

export async function flagSubmission(user: Viewer, submissionId: number, reason: string) {
  assertActive(user);
  const text = reason.trim().slice(0, 1000);
  if (text.length < 5) throw new CurationError("Say briefly what's wrong.");
  return transaction(async (q) => {
    const [sub] = await q(`SELECT id, status FROM submission WHERE id = $1`, [submissionId]);
    if (!sub) throw new CurationError("Submission not found.");
    if (sub.status === "rejected" || sub.status === "reverted") throw new CurationError("That contribution is already closed.");
    await checkRate(q, user, "flags");
    const rows = await q(
      `INSERT INTO flag (submission_id, user_id, reason) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id`,
      [submissionId, user.id, text],
    );
    if (!rows.length) throw new CurationError("You've already flagged this one.");
  });
}

/** Uphold (reject or revert the submission) or dismiss a flag. */
export async function resolveFlag(user: Viewer, flagId: number, outcome: "upheld" | "dismissed", note?: string | null) {
  requireCurator(user);
  return transaction(async (q) => {
    const [flag] = await q(`SELECT * FROM flag WHERE id = $1 FOR UPDATE`, [flagId]);
    if (!flag) throw new CurationError("Flag not found.");
    if (flag.status !== "open") throw new CurationError("That flag was already handled.");
    const [sub] = await q(`SELECT * FROM submission WHERE id = $1 FOR UPDATE`, [flag.submission_id]);
    const reason = note?.trim() || (flag.reason as string);
    if (sub) await assertNoStake(q, user, sub);
    if (outcome === "upheld" && sub) {
      if (sub.status === "accepted") await revertIn(q, user, sub, reason);
      else if (sub.status === "open") await resolve(q, sub, "rejected", user, reason);
    }
    // One decision settles every open flag on the same submission.
    const flagged = await q(
      `UPDATE flag SET status = $2, resolved_at = now(), resolved_by = $3
       WHERE submission_id = $1 AND status = 'open' RETURNING user_id`,
      [flag.submission_id, outcome, user.id],
    );
    for (const f of flagged) {
      await notify(q, {
        userId: f.user_id as string,
        kind: "flag_resolved",
        message:
          outcome === "upheld"
            ? "Thanks: a curator agreed with your flag and removed the contribution"
            : "A curator reviewed your flag and kept the contribution",
        url: `/review?id=${flag.submission_id}`,
        submissionId: Number(flag.submission_id),
        actorId: user.id,
      });
    }
    await log(q, {
      actorId: user.id,
      action: outcome === "upheld" ? "uphold_flag" : "dismiss_flag",
      submissionId: Number(flag.submission_id),
      note: reason,
    });
  });
}

export async function setRole(admin: Viewer, targetId: string, role: Role) {
  if (admin.role !== "admin") throw new CurationError("Only admins can change roles.");
  if (targetId === admin.id) throw new CurationError("You can't change your own role.");
  return transaction(async (q) => {
    const rows = await q(`UPDATE app_user SET role = $2 WHERE id = $1 RETURNING id`, [targetId, role]);
    if (!rows.length) throw new CurationError("User not found.");
    await log(q, { actorId: admin.id, action: "set_role", targetUserId: targetId, note: role });
    await notify(q, {
      userId: targetId,
      kind: "role",
      message: role === "banned" ? "Your account can no longer contribute." : `You are now a ${role}.`,
      url: `/contributors/${encodeURIComponent(targetId)}`,
      actorId: admin.id,
    });
  });
}

/**
 * Whether migration 023 has reached this database. Asked on the transaction's own connection:
 * tableExists() would query outside it, which deadlocks PGlite's single connection.
 */
async function hasOverrides(q: Query): Promise<boolean> {
  const [r] = await q(`SELECT to_regclass('public.community_override') IS NOT NULL AS ok`);
  return !!r?.ok;
}

/**
 * Remember a contribution that changed an imported field, with the upstream value it replaced, so
 * Sync data puts it back after re-importing Human-GEM (and flags it if upstream changed the field).
 */
async function keepOverride(q: Query, sub: Record<string, unknown>, field: "rhea_id" | "ec_codes", value: string) {
  if (!(await hasOverrides(q))) return;
  const base = field === "rhea_id" ? `'null'::jsonb` : `to_jsonb(array_remove(ec_codes, $3))`;
  await q(
    `INSERT INTO community_override (reaction_id, field, value, base, submission_id)
     SELECT id, $2, $3, ${base}, $4 FROM reaction WHERE id = $1`,
    [sub.reaction_id, field, value, sub.id],
  );
}

async function applySubmission(q: Query, sub: Record<string, unknown>): Promise<{ rhea?: string; ec?: string }> {
  const applied: { rhea?: string; ec?: string } = {};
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
    // A new paper for an enzyme that's already linked adds evidence instead of a second claim.
    const [existing] = await q(
      `SELECT id FROM claim WHERE predicate = 'catalyzed_by' AND reaction_id = $1 AND gene_id = $2 AND status = 'accepted' LIMIT 1`,
      [sub.reaction_id, sub.gene_id],
    );
    if (existing) {
      await addEvidence(existing.id);
      return applied;
    }
    const [claim] = await q(
      `INSERT INTO claim (predicate, reaction_id, gene_id, status, source_id, submission_id)
       VALUES ('catalyzed_by', $1, $2, 'accepted', 'community', $3) RETURNING id`,
      [sub.reaction_id, sub.gene_id, sub.id],
    );
    await addEvidence(claim.id);
    return applied;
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
      const rows = await q(`UPDATE reaction SET rhea_id = $1 WHERE id = $2 AND rhea_id IS NULL RETURNING id`, [
        `RHEA:${rhea[1]}`,
        sub.reaction_id,
      ]);
      if (rows.length) {
        applied.rhea = `RHEA:${rhea[1]}`;
        await keepOverride(q, sub, "rhea_id", applied.rhea);
      }
    }
    const ec = note.match(/\b(?:EC\s*)?(\d+\.\d+\.\d+\.(?:\d+|-))\b/i);
    if (ec) {
      const rows = await q(
        `UPDATE reaction SET ec_codes = array_append(ec_codes, $1) WHERE id = $2 AND NOT ($1 = ANY(ec_codes)) RETURNING id`,
        [ec[1], sub.reaction_id],
      );
      if (rows.length) {
        applied.ec = ec[1];
        await keepOverride(q, sub, "ec_codes", applied.ec);
      }
    }
  }
  // Notes on dead-end metabolites are kept as accepted curation notes; the gap stays open until
  // the missing reaction is added to the network.
  return applied;
}

export interface SubmissionView {
  id: number;
  kind: string;
  gap_type: GapType;
  reaction_id: string | null;
  reaction_name: string | null;
  /** Compartments the reaction's participants are in; tells same-name reactions apart. */
  reaction_compartments: string[] | null;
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
  resolution_note: string | null;
  resolved_by_name: string | null;
  open_flags: number;
  my_flag: boolean;
  origin: "human" | "literature" | "database";
  confidence: number | null;
  evidence_quote: string | null;
}

export async function listSubmissions(opts: {
  status?: string;
  reactionId?: string;
  moleculeId?: string;
  userId?: string;
  flagged?: boolean;
  id?: number;
  origin?: "human" | "literature" | "database";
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
  if (opts.id) {
    params.push(opts.id);
    where.push(`s.id = $${params.length}`);
  }
  if (opts.origin) {
    params.push(opts.origin);
    where.push(`s.origin = $${params.length}`);
  }
  if (opts.flagged) where.push(`EXISTS (SELECT 1 FROM flag f WHERE f.submission_id = s.id AND f.status = 'open')`);
  const rows = await query(
    `SELECT s.id::int AS id, s.kind, s.gap_type, s.reaction_id, r.name AS reaction_name, s.molecule_id, m.name AS molecule_name,
            (SELECT array_agg(DISTINCT rp.compartment_id ORDER BY rp.compartment_id) FROM reaction_participant rp
              WHERE rp.reaction_id = s.reaction_id) AS reaction_compartments,
            s.compartment_id, s.gene_id, ge.symbol AS gene_symbol, s.citation_kind, s.citation, s.note,
            s.user_id, u.name AS user_name, s.status, s.created_at::text AS created_at,
            COALESCE((SELECT sum(value * weight) FROM vote v WHERE v.submission_id = s.id), 0)::int AS score,
            (SELECT count(*) FROM vote v WHERE v.submission_id = s.id)::int AS votes,
            (SELECT value FROM vote v WHERE v.submission_id = s.id AND v.user_id = $1)::int AS my_vote,
            s.resolution_note, rb.name AS resolved_by_name, s.origin, s.confidence, s.evidence_quote,
            (SELECT count(*) FROM flag f WHERE f.submission_id = s.id AND f.status = 'open')::int AS open_flags,
            EXISTS (SELECT 1 FROM flag f WHERE f.submission_id = s.id AND f.user_id = $1) AS my_flag
     FROM submission s
     JOIN app_user u ON u.id = s.user_id
     LEFT JOIN app_user rb ON rb.id = s.resolved_by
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

async function loadUserProfile(id: string) {
  const user = await queryOne(`SELECT id, name, role, created_at::text AS created_at FROM app_user WHERE id = $1`, [id]);
  if (!user) return null;
  return user as { id: string; name: string; role: Role; created_at: string };
}
/** Cached per request, so generateMetadata and the page share one load. */
export const getUserProfile = cache(loadUserProfile);

export interface FlagView {
  id: number;
  submission_id: number;
  reason: string;
  user_id: string;
  user_name: string;
  created_at: string;
}

export async function listOpenFlags(): Promise<FlagView[]> {
  return (await query(
    `SELECT f.id::int AS id, f.submission_id::int AS submission_id, f.reason, f.user_id, u.name AS user_name,
            f.created_at::text AS created_at
     FROM flag f JOIN app_user u ON u.id = f.user_id
     WHERE f.status = 'open' ORDER BY f.created_at`,
  )) as unknown as FlagView[];
}

export interface LogView {
  id: number;
  action: string;
  actor_id: string | null;
  actor_name: string | null;
  submission_id: number | null;
  report_id: number | null;
  target_user_id: string | null;
  target_name: string | null;
  note: string | null;
  created_at: string;
}

export async function listModerationLog(limit = 100): Promise<LogView[]> {
  return (await query(
    // report_id arrives with migration 008; reading it through jsonb keeps the log working before then.
    `SELECT l.id::int AS id, l.action, l.actor_id, a.name AS actor_name, l.submission_id::int AS submission_id, (to_jsonb(l) ->> 'report_id')::int AS report_id,
            l.target_user_id, t.name AS target_name, l.note, l.created_at::text AS created_at
     FROM moderation_log l
     LEFT JOIN app_user a ON a.id = l.actor_id
     LEFT JOIN app_user t ON t.id = l.target_user_id
     ORDER BY l.created_at DESC LIMIT ${limit}`,
  )) as unknown as LogView[];
}

/** What the submission list needs to know about the person looking at it. */
export async function viewerInfo(user: Viewer | null): Promise<{ id: string; role: string; weight: number } | null> {
  if (!user) return null;
  return { id: user.id, role: user.role, weight: await voteWeight(query, user) };
}
