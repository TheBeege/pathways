/** Who sent a request, for per-sender limits on anonymous forms. Server only. */
import crypto from "node:crypto";
import { authSecret } from "./auth";

/** The client's address. On Vercel the first x-forwarded-for entry is set by Vercel itself. */
export async function clientIp(): Promise<string | null> {
  const { headers } = await import("next/headers");
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

/** A keyed hash of the sender's address, so the address itself is never stored. */
export function hashSender(ip: string | null, scope: string): string | null {
  if (!ip) return null;
  return crypto.createHmac("sha256", authSecret()).update(`${scope}:${ip}`).digest("base64url").slice(0, 22);
}
