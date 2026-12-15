/**
 * Plain-language pathway summaries and each pathway's main route.
 *
 * Summaries come from Reactome (imported by `pathways-import enrich`, see
 * importers/src/pathways_import/summaries.py) or are written here and accepted by a curator.
 * The main route is a first guess from the matched Reactome pathway that curators can edit.
 *
 * Production only gets new tables when the Sync data workflow runs migrations, so every read
 * here tolerates migration 015 not having run yet.
 */
import { query, transaction } from "./db";
import type { Viewer } from "./auth";
import { CurationError } from "./curation";
import { notify } from "./notify";
import { isCurator } from "./domain";

export const SUMMARY_MIN = 80;
export const SUMMARY_MAX = 1500;
/** Open summary proposals one person may have at a time. */
const OPEN_PROPOSALS_PER_USER = 5;

function notMigrated(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  return e?.code === "42P01" || /relation "(pathway_summary|summary_proposal|pathway_route_step)" does not exist/.test(e?.message ?? "");
}

export interface PathwaySummary {
  text: string;
  source_id: "reactome" | "community";
  source_pathway_id: string | null;
  source_pathway_name: string | null;
  url: string | null;
  author_id: string | null;
  author_name: string | null;
  updated_at: string;
}

/** Summaries for a pathway, community-written first (they're written to be plain), then Reactome. */
export async function getPathwaySummaries(pathwayId: string): Promise<PathwaySummary[]> {
  try {
    return (await query(
      `SELECT s.text, s.source_id, s.source_pathway_id, s.source_pathway_name, s.url,
              s.user_id AS author_id, u.name AS author_name, s.updated_at::text AS updated_at
       FROM pathway_summary s LEFT JOIN app_user u ON u.id = s.user_id
       WHERE s.pathway_id = $1
       ORDER BY (s.source_id = 'community') DESC, s.source_id`,
      [pathwayId],
    )) as PathwaySummary[];
  } catch (err) {
    if (notMigrated(err)) return [];
    throw err;
  }
}

/** Reaction ids on the pathway's main route (only ones still in the pathway). */
export async function getMainRoute(pathwayId: string): Promise<string[]> {
  try {
    const rows = await query(
      `SELECT s.reaction_id FROM pathway_route_step s
       JOIN pathway_reaction pr ON pr.pathway_id = s.pathway_id AND pr.reaction_id = s.reaction_id
       WHERE s.pathway_id = $1 AND s.on_route ORDER BY s.reaction_id`,
      [pathwayId],
    );
    return rows.map((r) => r.reaction_id as string);
  } catch (err) {
    if (notMigrated(err)) return [];
    throw err;
  }
}

/** Curators add a reaction to, or take it off, a pathway's main route. Kept across data syncs. */
export async function setRouteStep(user: Viewer, pathwayId: string, reactionId: string, onRoute: boolean): Promise<void> {
  if (!isCurator(user.role)) throw new CurationError("Only curators can change the main route.");
  await transaction(async (q) => {
    const [pr] = await q(`SELECT 1 FROM pathway_reaction WHERE pathway_id = $1 AND reaction_id = $2`, [pathwayId, reactionId]);
    if (!pr) throw new CurationError("That reaction isn't in this pathway.");
    await q(
      `INSERT INTO pathway_route_step (pathway_id, reaction_id, on_route, origin, user_id)
       VALUES ($1, $2, $3, 'curator', $4)
       ON CONFLICT (pathway_id, reaction_id) DO UPDATE
         SET on_route = excluded.on_route, origin = 'curator', user_id = excluded.user_id, updated_at = now()`,
      [pathwayId, reactionId, onRoute, user.id],
    );
    await q(`INSERT INTO moderation_log (actor_id, action, note) VALUES ($1, $2, $3)`, [
      user.id,
      onRoute ? "add_route_step" : "remove_route_step",
      `${pathwayId}:${reactionId}`,
    ]);
  }).catch((err) => {
    if (notMigrated(err)) throw new CurationError("Main routes aren't switched on yet. Please try again later.");
    throw err;
  });
}

export async function proposeSummary(user: Viewer, pathwayId: string, raw: string): Promise<number> {
  if (user.role === "banned") throw new CurationError("Your account can't contribute right now. Contact a curator.");
  const text = raw.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length < SUMMARY_MIN) throw new CurationError(`Please write at least ${SUMMARY_MIN} characters (two or three sentences).`);
  if (text.length > SUMMARY_MAX) throw new CurationError(`Please keep it under ${SUMMARY_MAX} characters.`);
  try {
    return await transaction(async (q) => {
      const [p] = await q(`SELECT name FROM pathway WHERE id = $1`, [pathwayId]);
      if (!p) throw new CurationError("Unknown pathway.");
      const [open] = await q(`SELECT count(*)::int AS n FROM summary_proposal WHERE user_id = $1 AND status = 'open'`, [user.id]);
      if ((open.n as number) >= OPEN_PROPOSALS_PER_USER) {
        throw new CurationError(`You have ${OPEN_PROPOSALS_PER_USER} summaries waiting for review. Please wait for a curator.`);
      }
      const [r] = await q(`INSERT INTO summary_proposal (pathway_id, text, user_id) VALUES ($1, $2, $3) RETURNING id`, [
        pathwayId,
        text,
        user.id,
      ]);
      await q(
        `INSERT INTO notification (user_id, kind, message, url, actor_id)
         SELECT DISTINCT w.user_id, 'watched_summary', $1, '/review?tab=summaries', $2
         FROM watch w WHERE w.user_id <> $2 AND w.target_kind = 'pathway' AND w.target_id = $3`,
        [`New summary suggested for ${p.name}`, user.id, pathwayId],
      );
      return Number(r.id);
    });
  } catch (err) {
    if (notMigrated(err)) throw new CurationError("Summaries aren't switched on yet. Please try again later.");
    throw err;
  }
}

export interface SummaryProposalView {
  id: number;
  pathway_id: string;
  pathway_name: string;
  text: string;
  user_id: string;
  user_name: string;
  status: "open" | "accepted" | "rejected";
  created_at: string;
  resolver_name: string | null;
  resolution_note: string | null;
  current: string | null;
}

export async function listSummaryProposals(opts: { status?: "open" | "closed"; pathwayId?: string; limit?: number } = {}) {
  try {
    return (await query(
      `SELECT sp.id::int AS id, sp.pathway_id, p.name AS pathway_name, sp.text, sp.user_id, u.name AS user_name,
              sp.status, sp.created_at::text AS created_at, ru.name AS resolver_name, sp.resolution_note,
              (SELECT s.text FROM pathway_summary s WHERE s.pathway_id = sp.pathway_id
               ORDER BY (s.source_id = 'community') DESC LIMIT 1) AS current
       FROM summary_proposal sp
       JOIN pathway p ON p.id = sp.pathway_id
       JOIN app_user u ON u.id = sp.user_id
       LEFT JOIN app_user ru ON ru.id = sp.resolved_by
       WHERE ($1::text IS NULL OR (CASE WHEN $1 = 'open' THEN sp.status = 'open' ELSE sp.status <> 'open' END))
         AND ($2::text IS NULL OR sp.pathway_id = $2)
       ORDER BY sp.created_at DESC
       LIMIT $3`,
      [opts.status ?? null, opts.pathwayId ?? null, opts.limit ?? 100],
    )) as SummaryProposalView[];
  } catch (err) {
    if (notMigrated(err)) return [];
    throw err;
  }
}

export async function openSummaryProposalCount(): Promise<number> {
  try {
    const [r] = await query(`SELECT count(*)::int AS n FROM summary_proposal WHERE status = 'open'`);
    return r.n as number;
  } catch (err) {
    if (notMigrated(err)) return 0;
    throw err;
  }
}

/**
 * Accepting makes the text the pathway's community summary (replacing an older one) and credits
 * the writer. A curator may tidy the wording when accepting.
 */
export async function resolveSummaryProposal(
  user: Viewer,
  id: number,
  accept: boolean,
  opts: { text?: string | null; note?: string | null } = {},
): Promise<void> {
  if (!isCurator(user.role)) throw new CurationError("Only curators can accept or reject summaries.");
  const note = opts.note?.trim().slice(0, 1000) || null;
  await transaction(async (q) => {
    const [sp] = await q(
      `SELECT sp.id, sp.pathway_id, sp.text, sp.user_id, sp.status, p.name AS pathway_name
       FROM summary_proposal sp JOIN pathway p ON p.id = sp.pathway_id WHERE sp.id = $1 FOR UPDATE OF sp`,
      [id],
    );
    if (!sp) throw new CurationError("That summary doesn't exist.");
    if (sp.status !== "open") throw new CurationError("That summary was already reviewed.");
    let text = sp.text as string;
    if (accept && opts.text?.trim()) {
      text = opts.text.replace(/\r\n/g, "\n").trim();
      if (text.length < SUMMARY_MIN || text.length > SUMMARY_MAX) {
        throw new CurationError(`The summary must be ${SUMMARY_MIN}–${SUMMARY_MAX} characters.`);
      }
    }
    await q(
      `UPDATE summary_proposal SET status = $2, text = $3, resolved_by = $4, resolved_at = now(), resolution_note = $5 WHERE id = $1`,
      [id, accept ? "accepted" : "rejected", text, user.id, note],
    );
    if (accept) {
      await q(
        `INSERT INTO pathway_summary (pathway_id, source_id, text, user_id)
         VALUES ($1, 'community', $2, $3)
         ON CONFLICT (pathway_id, source_id) DO UPDATE
           SET text = excluded.text, user_id = excluded.user_id, updated_at = now()`,
        [sp.pathway_id, text, sp.user_id],
      );
    }
    await q(`INSERT INTO moderation_log (actor_id, action, note) VALUES ($1, $2, $3)`, [
      user.id,
      accept ? "accept_summary" : "reject_summary",
      sp.pathway_id,
    ]);
    await notify(q, {
      userId: sp.user_id as string,
      kind: accept ? "summary_accepted" : "summary_rejected",
      message: accept
        ? `Your summary of ${sp.pathway_name} is now on the pathway page`
        : `A curator didn't use your summary of ${sp.pathway_name}${note ? `: ${note}` : ""}`,
      url: `/pathways/${sp.pathway_id}`,
      actorId: user.id,
    });
  });
}
