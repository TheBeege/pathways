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
  return tx(fn);
}

/** Close the connection (scripts and tests; the app keeps its connection for its lifetime). */
export async function closeDb(): Promise<void> {
  const p = globalThis.__pathwaysDb;
  globalThis.__pathwaysDb = undefined;
  if (p) await (await p).close();
}
