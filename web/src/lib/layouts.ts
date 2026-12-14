import { query, queryOne, transaction } from "./db";
import { isCurator } from "./domain";
import type { Viewer } from "./auth";
import { CurationError } from "./curation";

export type Positions = Record<string, [number, number]>;

export async function getLayout(pathwayId: string): Promise<{ positions: Positions; updated_at: string; updated_by_name: string | null } | null> {
  const row = await queryOne(
    `SELECT l.positions, l.updated_at::text AS updated_at, u.name AS updated_by_name
     FROM pathway_layout l LEFT JOIN app_user u ON u.id = l.updated_by WHERE l.pathway_id = $1`,
    [pathwayId],
  );
  if (!row) return null;
  const positions = typeof row.positions === "string" ? JSON.parse(row.positions) : row.positions;
  return { positions, updated_at: row.updated_at, updated_by_name: row.updated_by_name };
}

const KEY = /^(r:[A-Za-z0-9_.-]+|m:[A-Za-z0-9_.-]+@[A-Za-z0-9_-]+)$/;

export async function saveLayout(user: Viewer, pathwayId: string, positions: unknown): Promise<void> {
  if (!isCurator(user.role)) throw new CurationError("Only curators can save map layouts.");
  if (!positions || typeof positions !== "object") throw new CurationError("Invalid layout.");
  const clean: Positions = {};
  for (const [k, v] of Object.entries(positions as Record<string, unknown>)) {
    if (!KEY.test(k) || !Array.isArray(v) || v.length !== 2) continue;
    const [x, y] = v.map(Number);
    if (Number.isFinite(x) && Number.isFinite(y)) clean[k] = [Math.round(x), Math.round(y)];
  }
  if (Object.keys(clean).length === 0) throw new CurationError("The layout is empty.");
  if (Object.keys(clean).length > 5000) throw new CurationError("That layout is too large.");
  await transaction(async (q) => {
    const [p] = await q(`SELECT id FROM pathway WHERE id = $1`, [pathwayId]);
    if (!p) throw new CurationError("Unknown pathway.");
    await q(
      `INSERT INTO pathway_layout (pathway_id, positions, updated_by) VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (pathway_id) DO UPDATE SET positions = excluded.positions, updated_by = excluded.updated_by, updated_at = now()`,
      [pathwayId, JSON.stringify(clean), user.id],
    );
    await q(`INSERT INTO moderation_log (actor_id, action, note) VALUES ($1, 'save_layout', $2)`, [user.id, pathwayId]);
  });
}

export async function resetLayout(user: Viewer, pathwayId: string): Promise<void> {
  if (!isCurator(user.role)) throw new CurationError("Only curators can change map layouts.");
  await query(`DELETE FROM pathway_layout WHERE pathway_id = $1`, [pathwayId]);
  await query(`INSERT INTO moderation_log (actor_id, action, note) VALUES ($1, 'reset_layout', $2)`, [user.id, pathwayId]);
}
