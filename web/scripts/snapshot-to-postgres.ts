/**
 * Load the bundled PGlite snapshot (data/snapshot.tar.gz) into a real Postgres database, so the
 * app and its tests can run on postgres.js exactly as production does on Neon.
 *
 *   DATABASE_URL=postgresql://pathways:pathways@localhost/pathways_test pnpm snapshot:to-postgres
 *
 * It applies db/migrations to the target, then replaces every table's rows with the snapshot's.
 * The target is wiped first, so the database name must end in `_test`.
 */
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";

const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`Unexpected identifier ${s}`);
  return `"${s}"`;
};

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Set DATABASE_URL to the Postgres database to fill.");
  const dbName = new URL(url).pathname.replace(/^\//, "");
  if (!dbName.endsWith("_test")) {
    throw new Error(`Refusing to wipe "${dbName}": the database name must end in _test.`);
  }

  const dir = path.join(process.cwd(), "..", "db", "migrations");
  const file = path.join(process.cwd(), "data", "snapshot.tar.gz");
  const src = await PGlite.create({ loadDataDir: new Blob([fs.readFileSync(file)]) });
  const dst = postgres(url, { max: 1, onnotice: () => {} });

  try {
    // 1. Schema: a clean public schema with every migration applied.
    await dst.unsafe(`DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public`);
    await dst.unsafe(
      `CREATE TABLE schema_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
    );
    for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      await dst.begin(async (tx) => {
        await tx.unsafe(fs.readFileSync(path.join(dir, name), "utf8"));
        await tx.unsafe(`INSERT INTO schema_migration (name) VALUES ($1)`, [name]);
      });
    }

    // 2. Data: the snapshot's rows replace whatever the migrations seeded.
    const tables = (
      await src.query<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)
    ).rows.map((r) => r.t);
    const missing: string[] = [];
    await dst.begin(async (tx) => {
      // Foreign keys are checked by the snapshot already; skip them so table order doesn't matter.
      await tx.unsafe(`SET LOCAL session_replication_role = replica`);
      // One TRUNCATE for all: truncating tables one by one would cascade into ones already filled.
      await tx.unsafe(`TRUNCATE ${tables.map(ident).join(", ")} CASCADE`);
      for (const t of tables) {
        const cols = (
          await tx.unsafe(
            `SELECT column_name AS c FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = $1 AND is_generated = 'NEVER' ORDER BY ordinal_position`,
            [t],
          )
        ).map((r) => r.c as string);
        if (!cols.length) {
          missing.push(t);
          continue;
        }
        const list = cols.map(ident).join(", ");
        const res = await src.query(`COPY (SELECT ${list} FROM ${ident(t)}) TO '/dev/blob'`);
        const text = res.blob ? Buffer.from(await res.blob.arrayBuffer()) : Buffer.alloc(0);
        if (text.length) {
          const sink = await tx.unsafe(`COPY ${ident(t)} (${list}) FROM STDIN`).writable();
          await pipeline(Readable.from([text]), sink);
        }
      }
      for (const t of tables) {
        const [{ n }] = await tx.unsafe(`SELECT count(*)::int AS n FROM ${ident(t)}`);
        console.log(`${t}: ${n} rows`);
      }

      // 3. Sequences continue after the copied ids.
      const serials = await tx.unsafe(
        `SELECT table_name AS t, column_name AS c FROM information_schema.columns
          WHERE table_schema = 'public' AND column_default LIKE 'nextval(%'`,
      );
      for (const { t, c } of serials) {
        await tx.unsafe(
          `SELECT setval(pg_get_serial_sequence($1, $2), coalesce((SELECT max(${ident(c)}) FROM ${ident(t)}), 0) + 1, false)`,
          [`public.${t}`, c],
        );
      }
    });
    if (missing.length) console.warn(`Not in the migrations (skipped): ${missing.join(", ")}`);

    for (const { v } of await dst.unsafe(`SELECT matviewname AS v FROM pg_matviews WHERE schemaname = 'public'`)) {
      await dst.unsafe(`REFRESH MATERIALIZED VIEW ${ident(v)}`);
    }
    await dst.unsafe(`ANALYZE`);
    console.log(`Loaded the snapshot into ${dbName}.`);
  } finally {
    await dst.end();
    await src.close();
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
