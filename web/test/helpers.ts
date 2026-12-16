/**
 * Shared setup for the unit tests in test/. They run against the bundled PGlite snapshot, or
 * against Postgres when DATABASE_URL is set (CI's postgres job). Every test makes its own users
 * with random ids, so runs never collide and nothing needs cleaning up.
 */
import crypto from "node:crypto";
import { query, queryOne } from "@/lib/db";
import type { Viewer } from "@/lib/auth";
import type { Role } from "@/lib/domain";

export async function makeUser(role: Role = "member", label = "Tester"): Promise<Viewer> {
  const id = `test:${crypto.randomUUID().slice(0, 12)}`;
  const name = `${label} ${id.slice(5, 9)}`;
  await query(`INSERT INTO app_user (id, name, role) VALUES ($1, $2, $3)`, [id, name, role]);
  return { id, name, role };
}

/** An orphan reaction (no known enzyme) that no open or accepted submission is about yet. */
export async function freeOrphanReaction(): Promise<string> {
  const row = await queryOne<{ id: string }>(
    `SELECT g.reaction_id AS id FROM gap g
      WHERE g.gap_type = 'orphan_reaction'
        AND NOT EXISTS (SELECT 1 FROM submission s WHERE s.reaction_id = g.reaction_id)
      ORDER BY random() LIMIT 1`,
  );
  if (!row) throw new Error("No free orphan reaction in the test database");
  return row.id;
}

export async function anyGene(): Promise<string> {
  const row = await queryOne<{ id: string }>(`SELECT id FROM gene ORDER BY random() LIMIT 1`);
  return row!.id;
}

export async function status(submissionId: number): Promise<string> {
  const row = await queryOne<{ status: string }>(`SELECT status FROM submission WHERE id = $1`, [submissionId]);
  return row!.status;
}

/** Give a user `n` accepted contributions directly, the way a long contribution history would. */
export async function giveAcceptedHistory(user: Viewer, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    await query(
      `INSERT INTO submission (kind, gap_type, reaction_id, note, user_id, status, resolved_at)
       VALUES ('citation', 'unsupported_reaction', $1, 'history', $2, 'accepted', now())`,
      [await freeOrphanReaction(), user.id],
    );
  }
}

/**
 * Remove everything the test users made, so a Postgres database shared with the e2e run (CI's
 * postgres job) is left as the snapshot had it. Deleting the users cascades to their
 * submissions, votes, flags and notifications; the claims accepted work created go first.
 */
export async function cleanup(): Promise<void> {
  const mine = `SELECT id FROM submission WHERE user_id LIKE 'test:%'`;
  await query(`DELETE FROM claim WHERE submission_id IN (${mine})`);
  await query(
    `DELETE FROM moderation_log WHERE actor_id LIKE 'test:%' OR target_user_id LIKE 'test:%' OR submission_id IN (${mine})`,
  );
  await query(`DELETE FROM app_user WHERE id LIKE 'test:%'`);
  await query(`REFRESH MATERIALIZED VIEW gap`);
  await query(`REFRESH MATERIALIZED VIEW gap_left_out`);
}
