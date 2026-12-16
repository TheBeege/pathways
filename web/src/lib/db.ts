/**
 * Database access. Uses Postgres when DATABASE_URL is set (local dev, Neon in production).
 * Without it, falls back to an embedded PGlite loaded from data/snapshot.tar.gz, so a
 * deployment works with zero setup. In that demo mode, writes last only while the server
 * instance stays warm.
 */
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;
export type Query = (text: string, params?: unknown[]) => Promise<Row[]>;
interface Backend {
  query: Query;
  transaction: <T>(fn: (q: Query) => Promise<T>) => Promise<T>;
  close: () => Promise<void>;
}

export const demoMode = !process.env.DATABASE_URL;

declare global {
  var __pathwaysDb: Promise<Backend> | undefined;
}

async function connect(): Promise<Backend> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const sql = postgres(url, {
      max: 5,
      // Serverless instances sit idle between requests; drop idle sockets before Neon
      // or the network does, and fail fast instead of hanging on a dead connection.
      idle_timeout: 20,
      connect_timeout: 10,
      max_lifetime: 60 * 30,
      prepare: false, // compatible with poolers such as Neon's pgbouncer
      types: { numeric: { to: 1700, from: [1700], serialize: String, parse: Number } },
    });
    const run =
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (s: any): Query =>
      async (text, params = []) => {
        const rows = await s.unsafe(text, params);
        // postgres.js returns class instances; React Server Components need plain objects.
        return Array.from(rows as Row[], (r) => ({ ...r }));
      };
    return {
      query: run(sql),
      transaction: (fn) => sql.begin((tx) => fn(run(tx))) as never,
      close: () => sql.end(),
    };
  }

  const { PGlite } = await import("@electric-sql/pglite");
  const file = path.join(process.cwd(), "data", "snapshot.tar.gz");
  const buf = fs.readFileSync(file);
  const db = await PGlite.create({ loadDataDir: new Blob([buf]) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const run = (target: any): Query => async (text, params = []) => {
    const res = await target.query(text, params);
    return res.rows as Row[];
  };
  return {
    query: run(db),
    transaction: (fn) => db.transaction((tx) => fn(run(tx))),
    close: () => db.close(),
  };
}

function db(): Promise<Backend> {
  if (!globalThis.__pathwaysDb) {
    const p = connect();
    // Don't cache a failed connect: let the next request try again.
    p.catch(() => {
      if (globalThis.__pathwaysDb === p) globalThis.__pathwaysDb = undefined;
    });
    globalThis.__pathwaysDb = p;
  }
  return globalThis.__pathwaysDb;
}

export async function query<T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> {
  const { query: q } = await db();
  return (await q(text, params)) as T[];
}

export async function queryOne<T extends Row = Row>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

/** Run statements in a transaction. Use the query function passed in, not the global one. */
export async function transaction<T>(fn: (q: Query) => Promise<T>): Promise<T> {
  const { transaction: tx } = await db();
  let refresh = false;
  const result = await tx(async (q) => {
    const out = await fn(q);
    refresh = gapRefreshWanted.has(q);
    return out;
  });
  if (refresh) await refreshGapView();
  return result;
}

const tableChecks = new Map<string, { at: number; ok: Promise<boolean> }>();

/**
 * True once `name` exists in the public schema. Production only migrates when the Sync data
 * workflow runs, so code for newer tables checks first. A table that exists is remembered for the
 * life of the instance; a missing one is checked again after a minute; a failed check isn't cached.
 */
export function tableExists(name: string): Promise<boolean> {
  const hit = tableChecks.get(name);
  if (hit && (hit.at === Infinity || Date.now() - hit.at < 60_000)) return hit.ok;
  const entry = { at: Date.now(), ok: Promise.resolve(false) };
  entry.ok = queryOne(`SELECT to_regclass($1) IS NOT NULL AS ok`, [`public.${name}`]).then((r) => {
    const ok = !!r?.ok;
    if (ok) entry.at = Infinity;
    return ok;
  });
  entry.ok.catch(() => {
    if (tableChecks.get(name) === entry) tableChecks.delete(name);
  });
  tableChecks.set(name, entry);
  return entry.ok;
}

/** True for "relation does not exist" (42P01), as on a database that predates a migration. */
export function isMissingTable(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  return e?.code === "42P01" || /relation "[^"]+" does not exist/.test(e?.message ?? "");
}

/** True for a missing table or column (42P01, 42703): the database predates a migration. */
export function isMissingSchema(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "42P01" || code === "42703" || /does not exist/.test(String(err));
}

/** Transactions that changed what the gap view shows, by their query function. */
const gapRefreshWanted = new WeakSet<Query>();

/**
 * Ask for the gap view to be refreshed once this transaction commits. Refreshing inside the
 * write transaction held the view's lock alongside the transaction's row locks, which blocked
 * readers and let two curators' accept and revert deadlock (code review #16).
 */
export function refreshGapAfterCommit(q: Query): void {
  gapRefreshWanted.add(q);
}

/**
 * Refresh the gap view on its own. CONCURRENTLY (readers aren't blocked) once migration 021's
 * unique index exists and the view is populated; a plain refresh otherwise. A failure is logged,
 * not thrown: the change it follows is already committed, and the next refresh catches up.
 */
export async function refreshGapView(): Promise<void> {
  try {
    const row = await queryOne(
      `SELECT ispopulated AND to_regclass('public.gap_key') IS NOT NULL AS ok FROM pg_matviews
        WHERE schemaname = 'public' AND matviewname = 'gap'`,
    );
    await query(row?.ok ? `REFRESH MATERIALIZED VIEW CONCURRENTLY gap` : `REFRESH MATERIALIZED VIEW gap`);
  } catch (err) {
    console.error("Refreshing the gap view failed", err);
  }
}

/** Close the connection (scripts and tests; the app keeps its connection for its lifetime). */
export async function closeDb(): Promise<void> {
  const p = globalThis.__pathwaysDb;
  globalThis.__pathwaysDb = undefined;
  if (p) await (await p).close();
}
