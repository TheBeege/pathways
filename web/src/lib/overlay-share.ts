/**
 * Opt-in share links for overlays. Only the pasted text and settings are stored (not results), under a
 * random token, and they expire. Nothing is stored unless the user asks for a link.
 */
import { createHash, randomBytes } from "node:crypto";
import { query, transaction } from "./db";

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

/**
 * Per day: links one signed-in person can make, and links one network address can make without signing in.
 * Storage: bytes everyone together can add in a day, and the most stored at once (Neon's free tier is 0.5 GB).
 */
export const SHARE_LIMITS = {
  perUser: 30,
  perAddress: 5,
  dailyBytes: 25_000_000,
  storedBytes: 150_000_000,
} as const;

export class ShareLimitError extends Error {}

/** Who made a link: a signed-in user id, or a keyed hash of an anonymous sender's address. */
export type ShareOwner = { userId: string } | { ipHash: string | null };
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

export async function createShare(
  payload: SharedOverlay,
  by: ShareOwner,
): Promise<{ token: string; deleteKey: string; expiresAt: string }> {
  const token = randomBytes(12).toString("base64url");
  const deleteKey = randomBytes(18).toString("base64url");
  const json = JSON.stringify(payload);
  const bytes = Buffer.byteLength(json);
  const signedIn = "userId" in by;
  const owner = signedIn ? `user:${by.userId}` : `ip:${by.ipHash ?? "unknown"}`;
  return transaction(async (q) => {
    await q(`DELETE FROM overlay_share WHERE expires_at < now()`);
    const [row] = await q(
      `SELECT count(*) FILTER (WHERE owner = $1 AND created_at > now() - interval '24 hours')::int AS mine,
              COALESCE(sum(bytes) FILTER (WHERE created_at > now() - interval '24 hours'), 0)::bigint AS today,
              COALESCE(sum(bytes), 0)::bigint AS stored
       FROM overlay_share`,
      [owner],
    );
    const limit = signedIn ? SHARE_LIMITS.perUser : SHARE_LIMITS.perAddress;
    if ((row.mine as number) >= limit) {
      throw new ShareLimitError(
        signedIn
          ? `You've made ${limit} share links today. Please try again tomorrow.`
          : `This network has made ${limit} share links today. Sign in to make more, or try again tomorrow.`,
      );
    }
    if (Number(row.today) + bytes > SHARE_LIMITS.dailyBytes || Number(row.stored) + bytes > SHARE_LIMITS.storedBytes) {
      throw new ShareLimitError("Share links are full for today. Please try again tomorrow, or send the list itself.");
    }
    const rows = await q(
      `INSERT INTO overlay_share (token, payload, delete_key_hash, expires_at, owner, bytes)
       VALUES ($1, $2::jsonb, $3, now() + make_interval(days => $4::int), $5, $6)
       RETURNING expires_at`,
      [token, json, hash(deleteKey), SHARE_DAYS, owner, bytes],
    );
    return { token, deleteKey, expiresAt: new Date(rows[0].expires_at as string).toISOString() };
  });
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
