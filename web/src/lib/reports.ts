/** Problem reports on reactions, metabolites and genes. Curators resolve or dismiss them. */
import { query, queryOne, transaction } from "./db";
import type { Viewer } from "./auth";
import { CurationError } from "./curation";
import { notify } from "./notify";
import {
  RATE_LIMITS,
  REPORT_PROBLEMS,
  isCurator,
  parseCitation,
  type ReportProblem,
  type ReportTarget,
} from "./domain";

/**
 * True when the database hasn't had migration 008 yet (the report table is missing). The site
 * then hides existing reports instead of failing, until the migration runs.
 */
function missingTable(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  return e?.code === "42P01" || /relation "report" does not exist/.test(e?.message ?? "");
}

export const REPORT_TARGETS: ReportTarget[] = ["reaction", "molecule", "gene"];

export function targetPath(kind: ReportTarget, id: string): string {
  return `/${kind === "molecule" ? "molecules" : kind === "gene" ? "genes" : "reactions"}/${encodeURIComponent(id)}`;
}

export interface ReportInput {
  targetKind: ReportTarget;
  targetId: string;
  problem: ReportProblem;
  details: string;
  citation?: string | null;
}

const TARGET_TABLE: Record<ReportTarget, string> = { reaction: "reaction", molecule: "molecule", gene: "gene" };

export async function createReport(user: Viewer, input: ReportInput): Promise<number> {
  if (user.role === "banned") throw new CurationError("Your account can't contribute right now. Contact a curator.");
  if (!REPORT_PROBLEMS[input.problem].targets.includes(input.targetKind)) {
    throw new CurationError("That kind of problem doesn't apply here.");
  }
  const details = input.details.trim().slice(0, 2000);
  if (details.length < 5) throw new CurationError("Please say what's wrong in a few words.");
  let citation: { kind: string; ref: string } | null = null;
  if (input.citation?.trim()) {
    citation = parseCitation(input.citation);
    if (!citation) throw new CurationError("Use a PubMed ID, a DOI or a link for the source.");
  }
  try {
    return await insertReport(user, input, details, citation);
  } catch (err) {
    if (missingTable(err)) throw new CurationError("Problem reports aren't switched on yet. Please try again later.");
    throw err;
  }
}

async function insertReport(
  user: Viewer,
  input: ReportInput,
  details: string,
  citation: { kind: string; ref: string } | null,
): Promise<number> {
  return transaction(async (q) => {
    const [target] = await q(`SELECT 1 FROM ${TARGET_TABLE[input.targetKind]} WHERE id = $1`, [input.targetId]);
    if (!target) throw new CurationError("That item doesn't exist.");
    if (!isCurator(user.role)) {
      const [row] = await q(
        `SELECT count(*)::int AS n FROM report WHERE user_id = $1 AND created_at > now() - interval '24 hours'`,
        [user.id],
      );
      if ((row.n as number) >= RATE_LIMITS.reports) {
        throw new CurationError(`You've reached today's limit of ${RATE_LIMITS.reports} reports. Please come back tomorrow.`);
      }
    }
    const [r] = await q(
      `INSERT INTO report (target_kind, target_id, problem, details, citation_kind, citation, user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [input.targetKind, input.targetId, input.problem, details, citation?.kind ?? null, citation?.ref ?? null, user.id],
    );
    const id = Number(r.id);
    // Tell people who follow this item. Reactions also reach followers of their pathways.
    await q(
      `INSERT INTO notification (user_id, kind, message, url, actor_id)
       SELECT DISTINCT w.user_id, 'watched_report', $1, $2, $3
       FROM watch w
       WHERE w.user_id <> $3 AND (
             (w.target_kind = $4 AND w.target_id = $5)
          OR ($4 = 'reaction' AND w.target_kind = 'pathway'
              AND w.target_id IN (SELECT pathway_id FROM pathway_reaction WHERE reaction_id = $5)))`,
      [
        `Problem reported: ${REPORT_PROBLEMS[input.problem].label.toLowerCase()}`,
        `${targetPath(input.targetKind, input.targetId)}#reports`,
        user.id,
        input.targetKind,
        input.targetId,
      ],
    );
    return id;
  });
}

export async function resolveReport(user: Viewer, id: number, outcome: "resolved" | "dismissed", note?: string | null) {
  if (!isCurator(user.role)) throw new CurationError("Only curators can close reports.");
  const cleanNote = note?.trim().slice(0, 1000) || null;
  await transaction(async (q) => {
    const [r] = await q(`SELECT id, status, user_id, target_kind, target_id, problem FROM report WHERE id = $1 FOR UPDATE`, [id]);
    if (!r) throw new CurationError("That report doesn't exist.");
    if (r.status !== "open") throw new CurationError("That report is already closed.");
    await q(
      `UPDATE report SET status = $2, resolved_at = now(), resolved_by = $3, resolution_note = $4 WHERE id = $1`,
      [id, outcome, user.id, cleanNote],
    );
    await q(`INSERT INTO moderation_log (actor_id, action, report_id, note) VALUES ($1, $2, $3, $4)`, [
      user.id,
      outcome === "resolved" ? "resolve_report" : "dismiss_report",
      id,
      cleanNote,
    ]);
    await notify(q, {
      userId: r.user_id as string,
      kind: `report_${outcome}`,
      message:
        outcome === "resolved"
          ? `A curator fixed the problem you reported${cleanNote ? `: ${cleanNote}` : ""}`
          : `A curator closed your report without changes${cleanNote ? `: ${cleanNote}` : ""}`,
      url: `${targetPath(r.target_kind as ReportTarget, r.target_id as string)}#reports`,
      actorId: user.id,
    });
  });
}

export interface ReportView {
  id: number;
  target_kind: ReportTarget;
  target_id: string;
  target_name: string;
  problem: ReportProblem;
  details: string;
  citation_kind: "pmid" | "doi" | "url" | null;
  citation: string | null;
  status: "open" | "resolved" | "dismissed";
  user_id: string;
  user_name: string;
  created_at: string;
  resolved_at: string | null;
  resolver_name: string | null;
  resolution_note: string | null;
}

export async function listReports(opts: {
  targetKind?: ReportTarget;
  targetId?: string;
  status?: "open" | "closed";
  limit?: number;
}): Promise<ReportView[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.targetKind && opts.targetId) {
    params.push(opts.targetKind, opts.targetId);
    where.push(`rp.target_kind = $${params.length - 1} AND rp.target_id = $${params.length}`);
  }
  if (opts.status === "open") where.push(`rp.status = 'open'`);
  if (opts.status === "closed") where.push(`rp.status <> 'open'`);
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
  try {
    return await runList(where, params, limit);
  } catch (err) {
    if (missingTable(err)) return [];
    throw err;
  }
}

async function runList(where: string[], params: unknown[], limit: number): Promise<ReportView[]> {
  return (await query(
    `SELECT rp.id::int AS id, rp.target_kind, rp.target_id,
            COALESCE(r.name, m.name, g.symbol, rp.target_id) AS target_name,
            rp.problem, rp.details, rp.citation_kind, rp.citation, rp.status,
            rp.user_id, u.name AS user_name, rp.created_at::text AS created_at,
            rp.resolved_at::text AS resolved_at, ru.name AS resolver_name, rp.resolution_note
     FROM report rp
     JOIN app_user u ON u.id = rp.user_id
     LEFT JOIN app_user ru ON ru.id = rp.resolved_by
     LEFT JOIN reaction r ON rp.target_kind = 'reaction' AND r.id = rp.target_id
     LEFT JOIN molecule m ON rp.target_kind = 'molecule' AND m.id = rp.target_id
     LEFT JOIN gene g ON rp.target_kind = 'gene' AND g.id = rp.target_id
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY (rp.status = 'open') DESC, rp.created_at DESC
     LIMIT ${limit}`,
    params,
  )) as unknown as ReportView[];
}

export async function openReportCount(): Promise<number> {
  try {
    const row = await queryOne(`SELECT count(*)::int AS n FROM report WHERE status = 'open'`);
    return (row?.n as number) ?? 0;
  } catch (err) {
    if (missingTable(err)) return 0;
    throw err;
  }
}
