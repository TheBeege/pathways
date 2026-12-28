/**
 * Copy some tables from a Postgres database (DATABASE_URL) into the bundled PGlite snapshot,
 * replacing their rows, without rebuilding the whole snapshot. Run `pnpm snapshot:migrate` first.
 *
 *   DATABASE_URL=postgresql://... pnpm snapshot:copy model_check upstream_change enzyme_hint human_absence
 */
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";
import { APP_USER_FILTER, PRIVATE_TABLES, scrubRow } from "./snapshot-privacy";
import { dumpSnapshot } from "./snapshot-dump";

async function main() {
  const url = process.env.DATABASE_URL;
  const tables = process.argv.slice(2);
  if (!url || !tables.length) throw new Error("Usage: DATABASE_URL=... pnpm snapshot:copy <table> [...]");
  const file = path.join(process.cwd(), "data", "snapshot.tar.gz");
  const src = postgres(url, { max: 1 });
  const dst = await PGlite.create({ loadDataDir: new Blob([fs.readFileSync(file)]) });
  for (const table of tables) {
    if (!/^[a-z_]+$/.test(table)) throw new Error(`Bad table name ${table}`);
    if (PRIVATE_TABLES.has(table)) throw new Error(`${table} holds people's activity and stays out of the public snapshot`);
    const botIds = new Set((await src.unsafe(`SELECT id FROM app_user ${APP_USER_FILTER}`)).map((r) => r.id as string));
    const where = table === "app_user" ? APP_USER_FILTER : "";
    const rows = (await src.unsafe(`SELECT * FROM ${table} ${where}`)).map((r) => scrubRow(table, r, botIds));
    await dst.transaction(async (tx) => {
      await tx.exec(`TRUNCATE ${table}`);
      for (let i = 0; i < rows.length; i += 2000) {
        const batch = rows.slice(i, i + 2000);
        const cols = Object.keys(batch[0]);
        const params: unknown[] = [];
        const values = batch.map((r) => `(${cols.map((c) => (params.push(r[c]), `$${params.length}`)).join(", ")})`);
        await tx.query(`INSERT INTO ${table} (${cols.join(", ")}) VALUES ${values.join(", ")}`, params);
      }
    });
    console.log(`${table}: ${rows.length} rows`);
  }
  await dst.exec("REFRESH MATERIALIZED VIEW gap");
  const packed = await dumpSnapshot(dst);
  fs.writeFileSync(file, packed);
  await src.end();
  await dst.close();
  console.log(`Wrote ${file}`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);

