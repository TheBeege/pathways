/**
 * Sessions and ORCID sign-in.
 *
 * ORCID is plain OAuth 2: its token response already carries the user's ORCID iD and name, so
 * no extra API call or library is needed. Set ORCID_CLIENT_ID and ORCID_CLIENT_SECRET (register
 * at https://orcid.org/developer-tools) to enable it. ORCID_ENV=sandbox uses sandbox.orcid.org.
 *
 * Until ORCID is configured, a demo sign-in (just a display name) lets people try curation.
 */
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { query } from "./db";

const COOKIE = "pathways_session";
const MAX_AGE = 60 * 60 * 24 * 30;

export interface SessionUser {
  id: string;
  name: string;
}

export const orcidEnabled = !!(process.env.ORCID_CLIENT_ID && process.env.ORCID_CLIENT_SECRET);
export const orcidBase = process.env.ORCID_ENV === "sandbox" ? "https://sandbox.orcid.org" : "https://orcid.org";

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (s) return s;
  if (process.env.NODE_ENV === "production" && orcidEnabled) {
    throw new Error("AUTH_SECRET must be set when ORCID sign-in is enabled");
  }
  return "pathways-demo-secret-not-for-production";
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function encodeSession(user: SessionUser): string {
  const payload = Buffer.from(JSON.stringify({ ...user, exp: Date.now() + MAX_AGE * 1000 })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function decodeSession(value: string | undefined): SessionUser | null {
  if (!value) return null;
  const [payload, sig] = value.split(".");
  if (!payload || !sig) return null;
  const expected = sign(payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (typeof data.exp !== "number" || data.exp < Date.now()) return null;
    return { id: data.id, name: data.name };
  } catch {
    return null;
  }
}

export async function getUser(): Promise<SessionUser | null> {
  const store = await cookies();
  return decodeSession(store.get(COOKIE)?.value);
}

export async function signIn(user: SessionUser): Promise<void> {
  await query(
    `INSERT INTO app_user (id, name) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET name = excluded.name`,
    [user.id, user.name],
  );
  const store = await cookies();
  store.set(COOKIE, encodeSession(user), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: MAX_AGE,
  });
}

export async function signOut(): Promise<void> {
  const store = await cookies();
  store.delete(COOKIE);
}

export function isOrcid(id: string): boolean {
  return /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(id);
}
