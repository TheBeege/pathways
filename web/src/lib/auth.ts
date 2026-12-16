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
import { cache } from "react";
import { query, queryOne } from "./db";
import type { Role } from "./domain";

const COOKIE = "pathways_session";
const MAX_AGE = 60 * 60 * 24 * 30;

export interface SessionUser {
  id: string;
  name: string;
}

export interface Viewer extends SessionUser {
  role: Role;
}

/** ORCID iDs (or demo ids) listed in ADMIN_IDS become admins when they sign in. */
const ADMIN_IDS = new Set(
  (process.env.ADMIN_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);


export const orcidEnabled = !!(process.env.ORCID_CLIENT_ID && process.env.ORCID_CLIENT_SECRET);
/**
 * The public site. Vercel sets VERCEL_ENV=production only for the production deployment (not previews);
 * PATHWAYS_PRODUCTION=true marks a self-hosted production site.
 */
export const productionSite = process.env.VERCEL_ENV === "production" || process.env.PATHWAYS_PRODUCTION === "true";
/**
 * Demo sign-in (just a display name). Never on the production site, whatever ALLOW_DEMO_SIGNIN says. Elsewhere
 * it's on until ORCID is configured, or when ALLOW_DEMO_SIGNIN=true (e.g. a preview with ORCID on).
 */
export const demoSignInAllowed = !productionSite && (!orcidEnabled || process.env.ALLOW_DEMO_SIGNIN === "true");
/** Demo deployments (no ORCID) let anyone try the curator tools. Never once real sign-in is on. */
export const demoCuratorsAllowed = demoSignInAllowed && !orcidEnabled;
/** ORCID_BASE_URL is for tests only (a stand-in ORCID server, e2e/fake-orcid.mjs); the production site ignores it. */
export const orcidBase =
  (!productionSite && process.env.ORCID_BASE_URL) ||
  (process.env.ORCID_ENV === "sandbox" ? "https://sandbox.orcid.org" : "https://orcid.org");

export function isDemoId(id: string): boolean {
  return id.startsWith("demo:");
}

const DEMO_SECRET = "pathways-demo-secret-not-for-production";

/**
 * The key that signs sessions and hashes senders. The fallback is public (it's in this file), so it is refused
 * on the production site and wherever ORCID sign-in is on.
 */
export function authSecret(): string {
  const s = process.env.AUTH_SECRET;
  if (s) return s;
  if (productionSite || (process.env.NODE_ENV === "production" && orcidEnabled)) {
    throw new Error("AUTH_SECRET must be set on the production site and whenever ORCID sign-in is enabled");
  }
  return DEMO_SECRET;
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", authSecret()).update(payload).digest("base64url");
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

/** The signed-in user with their current role, read once per request. */
export const getUser = cache(async (): Promise<Viewer | null> => {
  const store = await cookies();
  const session = decodeSession(store.get(COOKIE)?.value);
  if (!session) return null;
  // Old demo cookies stop working once demo sign-in is off (e.g. on the production site).
  if (isDemoId(session.id) && !demoSignInAllowed) return null;
  const row = await queryOne(`SELECT id, name, role FROM app_user WHERE id = $1`, [session.id]);
  if (!row) return null;
  return { id: row.id as string, name: row.name as string, role: row.role as Role };
});

/**
 * Local and CI runs can make a demo user an admin by listing "demo-name:<display name>" in ADMIN_IDS. Never on
 * Vercel (previews hold copies of production data) or the production site.
 */
function demoAdminByName(user: SessionUser): boolean {
  return isDemoId(user.id) && demoSignInAllowed && !process.env.VERCEL_ENV && ADMIN_IDS.has(`demo-name:${user.name}`);
}

export async function signIn(user: SessionUser, opts: { role?: Role } = {}): Promise<void> {
  const role = ADMIN_IDS.has(user.id) || demoAdminByName(user) ? "admin" : (opts.role ?? null);
  await query(
    `INSERT INTO app_user (id, name, role) VALUES ($1, $2, COALESCE($3, 'member'))
     ON CONFLICT (id) DO UPDATE SET name = excluded.name,
       role = CASE WHEN $3::text IS NOT NULL AND app_user.role <> 'banned' THEN $3 ELSE app_user.role END`,
    [user.id, user.name, role],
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
