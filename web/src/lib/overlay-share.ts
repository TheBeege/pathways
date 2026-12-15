/**
 * Opt-in share links for overlays. Only the pasted text and settings are stored (not results), under a
 * random token, and they expire. Nothing is stored unless the user asks for a link.
 */
import { createHash, randomBytes } from "node:crypto";
import { query } from "./db";

export interface SharedOverlay {
  name: string;
  list: string;
  /** Present when two lists are compared. */
  list2?: string;
  names?: [string, string];
  background: string;
  excludeHubs: boolean;
}

export const SHARE_DAYS = 30;
const MAX_CHARS = 800_000;

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const str = (v: unknown, max = MAX_CHARS) => (typeof v === "string" ? v.slice(0, max) : "");

export function cleanShare(v: unknown): SharedOverlay | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const list = str(o.list);
  if (!list.trim()) return null;
  const out: SharedOverlay = {
    name: str(o.name, 120) || "Shared data",
    list,
    background: str(o.background),
    excludeHubs: o.excludeHubs !== false,
  };
  if (typeof o.list2 === "string" && o.list2.trim()) {
    out.list2 = str(o.list2);
    const n = Array.isArray(o.names) ? o.names : [];
    out.names = [str(n[0], 60) || "List 1", str(n[1], 60) || "List 2"];
  }
  if (JSON.stringify(out).length > MAX_CHARS) return null;
  return out;
}

export async function createShare(payload: SharedOverlay): Promise<{ token: string; deleteKey: string; expiresAt: string }> {
  const token = randomBytes(12).toString("base64url");
  const deleteKey = randomBytes(18).toString("base64url");
  await query(`DELETE FROM overlay_share WHERE expires_at < now()`);
  const rows = await query(
    `INSERT INTO overlay_share (token, payload, delete_key_hash, expires_at)
     VALUES ($1, $2::jsonb, $3, now() + make_interval(days => $4::int))
     RETURNING expires_at`,
    [token, JSON.stringify(payload), hash(deleteKey), SHARE_DAYS],
  );
  return { token, deleteKey, expiresAt: new Date(rows[0].expires_at).toISOString() };
}

export async function getShare(token: string): Promise<{ payload: SharedOverlay; expiresAt: string } | null> {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) return null;
  const rows = await query(`SELECT payload, expires_at FROM overlay_share WHERE token = $1 AND expires_at > now()`, [token]);
  if (!rows.length) return null;
  const payload = cleanShare(typeof rows[0].payload === "string" ? JSON.parse(rows[0].payload) : rows[0].payload);
  return payload ? { payload, expiresAt: new Date(rows[0].expires_at).toISOString() } : null;
}

export async function deleteShare(token: string, deleteKey: string): Promise<boolean> {
  const rows = await query(`DELETE FROM overlay_share WHERE token = $1 AND delete_key_hash = $2 RETURNING token`, [
    token,
    hash(String(deleteKey)),
  ]);
  return rows.length > 0;
}
