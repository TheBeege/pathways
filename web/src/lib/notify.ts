/** Watchlists and in-app notifications. */
import { query, queryOne, type Query } from "./db";

export type WatchKind = "pathway" | "reaction" | "molecule" | "gene";
export const WATCH_KINDS: WatchKind[] = ["pathway", "reaction", "molecule", "gene"];

export async function isWatching(userId: string, kind: WatchKind, id: string): Promise<boolean> {
  return !!(await queryOne(`SELECT 1 FROM watch WHERE user_id = $1 AND target_kind = $2 AND target_id = $3`, [
    userId,
    kind,
    id,
  ]));
}

export async function setWatch(userId: string, kind: WatchKind, id: string, on: boolean): Promise<void> {
  if (on) {
    await query(`INSERT INTO watch (user_id, target_kind, target_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [
      userId,
      kind,
      id,
    ]);
  } else {
    await query(`DELETE FROM watch WHERE user_id = $1 AND target_kind = $2 AND target_id = $3`, [userId, kind, id]);
  }
}

export interface WatchView {
  target_kind: WatchKind;
  target_id: string;
  name: string;
  created_at: string;
}

export async function listWatches(userId: string): Promise<WatchView[]> {
  return (await query(
    `SELECT w.target_kind, w.target_id, w.created_at::text AS created_at,
            COALESCE(p.name, r.name, m.name, g.symbol, w.target_id) AS name
     FROM watch w
     LEFT JOIN pathway p ON w.target_kind = 'pathway' AND p.id = w.target_id
     LEFT JOIN reaction r ON w.target_kind = 'reaction' AND r.id = w.target_id
     LEFT JOIN molecule m ON w.target_kind = 'molecule' AND m.id = w.target_id
     LEFT JOIN gene g ON w.target_kind = 'gene' AND g.id = w.target_id
     WHERE w.user_id = $1
     ORDER BY w.created_at DESC`,
    [userId],
  )) as unknown as WatchView[];
}

export interface NotificationView {
  id: number;
  kind: string;
  message: string;
  url: string | null;
  read: boolean;
  created_at: string;
  actor_name: string | null;
}

export async function listNotifications(userId: string, limit = 50): Promise<NotificationView[]> {
  return (await query(
    `SELECT n.id::int AS id, n.kind, n.message, n.url, n.read_at IS NOT NULL AS read,
            n.created_at::text AS created_at, u.name AS actor_name
     FROM notification n LEFT JOIN app_user u ON u.id = n.actor_id
     WHERE n.user_id = $1 ORDER BY n.created_at DESC LIMIT ${limit}`,
    [userId],
  )) as unknown as NotificationView[];
}

export async function unreadCount(userId: string): Promise<number> {
  const row = await queryOne(`SELECT count(*)::int AS n FROM notification WHERE user_id = $1 AND read_at IS NULL`, [
    userId,
  ]);
  return (row?.n as number) ?? 0;
}

export async function markAllRead(userId: string): Promise<void> {
  await query(`UPDATE notification SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`, [userId]);
}

/** Send one notification. Never notifies people about their own actions. */
export async function notify(
  q: Query,
  n: { userId: string; kind: string; message: string; url?: string; submissionId?: number; actorId?: string | null },
): Promise<void> {
  if (n.actorId && n.actorId === n.userId) return;
  await q(
    `INSERT INTO notification (user_id, kind, message, url, submission_id, actor_id) VALUES ($1, $2, $3, $4, $5, $6)`,
    [n.userId, n.kind, n.message, n.url ?? null, n.submissionId ?? null, n.actorId ?? null],
  );
}

/**
 * Tell everyone watching the reaction or molecule (or a pathway containing the reaction, or the
 * proposed gene) that a new contribution came in.
 */
export async function notifyWatchers(
  q: Query,
  sub: { id: number; reaction_id: string | null; molecule_id: string | null; gene_id: string | null; user_id: string },
  label: string,
): Promise<void> {
  await q(
    `INSERT INTO notification (user_id, kind, message, url, submission_id, actor_id)
     SELECT DISTINCT w.user_id, 'watched_submission', $1, $2, $3::bigint, $4
     FROM watch w
     WHERE w.user_id <> $4 AND (
           (w.target_kind = 'reaction' AND w.target_id = $5)
        OR (w.target_kind = 'molecule' AND w.target_id = $6)
        OR (w.target_kind = 'gene' AND w.target_id = $7)
        OR (w.target_kind = 'pathway' AND w.target_id IN (SELECT pathway_id FROM pathway_reaction WHERE reaction_id = $5)))`,
    [`New contribution on ${label}`, `/review?id=${sub.id}`, sub.id, sub.user_id, sub.reaction_id, sub.molecule_id, sub.gene_id],
  );
}
