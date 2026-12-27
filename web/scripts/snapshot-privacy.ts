/**
 * What the public demo snapshot (data/snapshot.tar.gz) may hold. It ships in the repository, so
 * it carries imported data and the bot accounts only: no person's account, contributions,
 * watches or notifications, even when it is regenerated from production.
 */

/** Tables holding people's activity. Never copied into the snapshot. */
export const PRIVATE_TABLES = new Set([
  "watch",
  "notification",
  "submission",
  "vote",
  "flag",
  "moderation_log",
  "report",
  "gap_dismissal",
  "summary_proposal",
  "beta_feedback",
  "overlay_share",
  "community_override",
  "data_change",
  "data_conflict",
]);

/** Only bot accounts are copied from app_user. */
export const APP_USER_FILTER = `WHERE role = 'bot'`;

/** Columns that name a person. Cleared on copy unless they name a bot account. */
const PERSON_COLUMNS = ["user_id", "updated_by", "resolved_by", "actor_id", "target_user_id"];

/**
 * Clears person columns that don't name a bot, and claim.submission_id (submissions aren't copied).
 */
export function scrubRow(table: string, row: Record<string, unknown>, botIds: Set<string>): Record<string, unknown> {
  const out = { ...row };
  for (const col of PERSON_COLUMNS) {
    if (out[col] != null && !botIds.has(String(out[col]))) out[col] = null;
  }
  if (table === "claim") out.submission_id = null;
  return out;
}
