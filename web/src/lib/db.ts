/**
 * Database access. Uses Postgres when DATABASE_URL is set (local dev, Neon in production).
 * Without it, falls back to an embedded PGlite loaded from data/snapshot.tar.gz, so a
 * deployment works with zero setup. In that demo mode, writes last only while the server
 * instance stays warm.
 *
 * With DATABASE_URL set, the snapshot is also the safety net: when Postgres refuses connections
 * (Neon suspends a free project that has used up its month) or can't be reached, reads come from
 * the snapshot, changes are refused with a ReadOnlyError, and Postgres is tried again every minute.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { CurationError } from "./errors";
import { sharedRows } from "./shared-cache";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;
export type Query = (text: string, params?: unknown[]) => Promise<Row[]>;
interface Backend {
  query: Query;
  transaction: <T>(fn: (q: Query) => Promise<T>) => Promise<T>;
  close: () => Promise<void>;
  /** The snapshot standing in for a Postgres that can't be used. */
  standIn?: { retryAt: number };
}

export const demoMode = !process.env.DATABASE_URL;

declare global {
  var __pathwaysDb: Promise<Backend> | undefined;
  var __pathwaysStandIn: Promise<Backend> | undefined;
}

/** How long to serve the snapshot before trying Postgres again. */
const RETRY_AFTER = 60_000;

/** A change was attempted while the site runs on its read-only copy. The message is shown to the user. */
export class ReadOnlyError extends CurationError {
  constructor() {
    super("Pathways is showing a read-only copy of its data right now, so changes can't be saved. Please try again later.");
  }
}

/** Errors that mean the database as a whole can't be used, as opposed to one bad query. */
export function isDatabaseDown(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  return (
    /exceeded the .*quota|compute time quota|endpoint (is|has been) disabled/i.test(e?.message ?? "") ||
    // 57P03: starting up or shutting down. 53300: out of connections.
    /^(CONNECT_TIMEOUT|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|57P03|53300)$/.test(e?.code ?? "")
  );
}

async function connect(): Promise<Backend> {
  const url = process.env.DATABASE_URL;
  if (!url) return connectSnapshot();
  try {
    return await connectLive(url);
  } catch (err) {
    if (!isDatabaseDown(err)) throw err;
    console.error("Postgres is unavailable; serving the bundled snapshot, read-only", err);
    return standIn();
  }
}

async function connectLive(url: string): Promise<Backend> {
  const live = connectPostgres(url);
  try {
    // postgres.js connects on first use: find out now whether the database accepts us.
    await live.query("SELECT 1");
    return live;
  } catch (err) {
    void live.close().catch(() => {});
    throw err;
  }
}

/** The snapshot as a read-only stand-in. Kept once loaded, since unpacking it takes a second or more. */
async function standIn(): Promise<Backend> {
  const loading = (globalThis.__pathwaysStandIn ??= connectSnapshot().then(async (db) => {
    // The database itself refuses writes, whatever a statement looks like.
    await db.query("SET default_transaction_read_only = on");
    return db;
  }));
  loading.catch(() => (globalThis.__pathwaysStandIn = undefined));
  const db = await loading;
  const refuseWrites = (err: unknown): never => {
    if ((err as { code?: string } | null)?.code === "25006") throw new ReadOnlyError();
    throw err;
  };
  return {
    query: (text, params) => db.query(text, params).catch(refuseWrites),
    transaction: () => Promise.reject(new ReadOnlyError()),
    close: async () => {
      globalThis.__pathwaysStandIn = undefined;
      await db.close();
    },
    standIn: { retryAt: Date.now() + RETRY_AFTER },
  };
}

function connectPostgres(url: string): Backend {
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
    close: () => sql.end({ timeout: 1 }),
  };
}

async function connectSnapshot(): Promise<Backend> {
  const { PGlite } = await import("@electric-sql/pglite");
  const file = path.join(process.cwd(), "data", "snapshot.tar.gz");
  const buf = fs.readFileSync(file);
  const db = await PGlite.create({
    loadDataDir: new Blob([buf]),
    parsers: { 1700: Number }, // numeric as a number, like connectPostgres
  });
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

/** Replace the connection `p`, forgetting everything remembered from it: the snapshot and the live database hold different rows, and may differ in tables. */
function replaceConnection(p: Promise<Backend>, next?: Backend): void {
  if (globalThis.__pathwaysDb !== p) return;
  globalThis.__pathwaysDb = next && Promise.resolve(next);
  forgetCachedReads();
  tableChecks.clear();
}

async function db(): Promise<Backend> {
  if (!globalThis.__pathwaysDb) {
    const p = connect();
    // Don't cache a failed connect: let the next request try again.
    p.catch(() => replaceConnection(p));
    globalThis.__pathwaysDb = p;
  }
  const current = globalThis.__pathwaysDb;
  const backend = await current;
  if (!backend.standIn || Date.now() < backend.standIn.retryAt) return backend;
  // Time to see whether Postgres is back. Requests arriving meanwhile keep using the snapshot.
  backend.standIn.retryAt = Date.now() + RETRY_AFTER;
  try {
    const live = await connectLive(process.env.DATABASE_URL!);
    replaceConnection(current, live);
    return live;
  } catch {
    return backend;
  }
}

/** True while reads come from the bundled snapshot because Postgres can't be used. */
export async function readOnlyCopy(): Promise<boolean> {
  return !!(await db()).standIn;
}

export async function query<T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> {
  const backend = await db();
  let rows: T[];
  try {
    rows = (await backend.query(text, params)) as T[];
  } catch (err) {
    // The database went away after we connected. Reconnect, or fall back to the snapshot. Only for
    // reads: a write may have gone through before the connection broke.
    if (backend.standIn || demoMode || WRITE.test(text) || !isDatabaseDown(err)) throw err;
    const current = globalThis.__pathwaysDb;
    if (current && (await current.catch(() => null)) === backend) replaceConnection(current);
    rows = (await (await db()).query(text, params)) as T[];
  }
  if (WRITE.test(text)) forgetCachedReads();
  return rows;
}

/** A statement that changes data (a data-modifying CTE counts too). */
const WRITE = /\b(insert\s+into|update\s+[\w.]+\s+set|delete\s+from|refresh\s+materialized|truncate)\b/i;

declare global {
  var __pathwaysReadCache: Map<string, { at: number; stamp: string; rows: Promise<Row[]> }> | undefined;
  var __pathwaysWriteStamp: { at: number; stamp: Promise<string> } | undefined;
}

/** How often a server instance asks whether anything in the database changed. */
const STAMP_TTL = 60_000;
/** The longest a cached read is reused, even when nothing seems to have changed. */
export const CACHED_READ_MAX_AGE = 6 * 60 * 60_000;

/**
 * A value that changes whenever a transaction that touched the imported or curated data commits
 * (migration 027). Reading it costs one tiny row, checked at most once a minute. Until that
 * migration has run it is Postgres's own count of row writes, which starts over when the database
 * restarts, so it can't be used for anything that outlives this server instance.
 */
export function writeStamp(): Promise<string> {
  const hit = globalThis.__pathwaysWriteStamp;
  if (hit && Date.now() - hit.at < STAMP_TTL) return hit.stamp;
  const entry = {
    at: Date.now(),
    stamp: tableExists("content_version")
      .then((lasting) =>
        queryOne(
          lasting
            ? `SELECT 'v' || count(*) || '.' || coalesce(max(tx)::text, '') AS s FROM content_version`
            : `SELECT coalesce(sum(n_tup_ins + n_tup_upd + n_tup_del), 0)::text AS s FROM pg_stat_user_tables`,
        ),
      )
      .then((r) => String(r?.s ?? "0")),
  };
  entry.stamp.catch(() => {
    if (globalThis.__pathwaysWriteStamp === entry) globalThis.__pathwaysWriteStamp = undefined;
  });
  globalThis.__pathwaysWriteStamp = entry;
  return entry.stamp;
}

/**
 * `query` for big reads over the whole dataset (every gap, every pathway's molecules), which only
 * change with a data sync or a curation. Neon's free plan meters the bytes it sends, and these
 * reads were a megabyte or more on every page view. So each server instance keeps the rows until
 * the database changes (see writeStamp), and a new instance gets them from a cache all instances
 * share. A write through this module empties this instance's copy at once; another instance
 * notices within STAMP_TTL. Don't use it for anything about the signed-in user, and add any new
 * table it reads to the triggers of migration 027.
 * The rows are shared between callers: read them, don't change them.
 */
export async function cachedQuery<T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> {
  const stamp = await writeStamp();
  const store = (globalThis.__pathwaysReadCache ??= new Map());
  const key = JSON.stringify([text, params]);
  const hit = store.get(key);
  if (hit && hit.stamp === stamp && Date.now() - hit.at < CACHED_READ_MAX_AGE) return hit.rows as Promise<T[]>;
  const load = () => query(text, params);
  const shareable = stamp.startsWith("v") && !demoMode && !(await db()).standIn;
  const entry = { at: Date.now(), stamp, rows: shareable ? sharedRows([databaseId(), stamp, key], load) : load() };
  entry.rows.catch(() => {
    if (store.get(key) === entry) store.delete(key);
  });
  store.set(key, entry);
  return entry.rows as Promise<T[]>;
}

/** Tells databases apart in the shared cache, without putting the connection string in it. */
function databaseId(): string {
  return crypto.createHash("sha256").update(process.env.DATABASE_URL ?? "").digest("hex").slice(0, 16);
}

/** Drop every cached read, after a write. */
export function forgetCachedReads(): void {
  globalThis.__pathwaysReadCache?.clear();
  globalThis.__pathwaysWriteStamp = undefined;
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
  forgetCachedReads();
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
    if (await tableExists("content_version")) await query(`SELECT bump_content_version()`);
    forgetCachedReads();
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
