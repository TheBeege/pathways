/**
 * Copy a Postgres database (DATABASE_URL) into a PGlite snapshot at data/snapshot.tar.gz.
 * The site falls back to that snapshot when it runs without DATABASE_URL (demo deployments).
 * The snapshot is public, so people's accounts and activity are left out (snapshot-privacy.ts).
 *
 *   DATABASE_URL=postgresql://pathways:pathways@localhost/pathways pnpm snapshot
 */
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";
import { APP_USER_FILTER, PRIVATE_TABLES, scrubRow } from "./snapshot-privacy";

const TABLES = [
  "schema_migration",
  "source",
  "compartment",
  "molecule",
  "gene",
  "reaction",
  "reaction_participant",
  "pathway",
  "pathway_reaction",
  "app_user",
  "claim",
  "evidence",
  "pathway_layout",
  "gene_expression",
  "xref_pathway",
  "literature_search",
  "gene_disease",
  "paper",
  "landscape_snapshot",
];
// Tables with a bigserial id whose sequence must continue after the copied rows.
const SEQUENCES: [string, string][] = [
  ["claim", "id"],
  ["evidence", "id"],
];
const BATCH = 5000;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const src = postgres(url, { max: 1 });
  const dst = await PGlite.create();

  const migrations = path.resolve(__dirname, "../../db/migrations");
  for (const file of fs.readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort()) {
    await dst.exec(fs.readFileSync(path.join(migrations, file), "utf8"));
  }
  // Migrations may seed rows; the source database is the truth.
  for (const table of [...TABLES].reverse()) await dst.exec(`DELETE FROM ${table}`);

  const leaked = TABLES.filter((t) => PRIVATE_TABLES.has(t));
  if (leaked.length) throw new Error(`Refusing to copy private tables into the public snapshot: ${leaked.join(", ")}`);
  const botIds = new Set((await src.unsafe(`SELECT id FROM app_user ${APP_USER_FILTER}`)).map((r) => r.id as string));

  for (const table of TABLES) {
    const where = table === "app_user" ? APP_USER_FILTER : "";
    let offset = 0;
    for (;;) {
      const rows = await src.unsafe(`SELECT * FROM ${table} ${where} ORDER BY 1 LIMIT ${BATCH} OFFSET ${offset}`);
      if (rows.length === 0) break;
      await dst.query(`INSERT INTO ${table} SELECT * FROM json_populate_recordset(NULL::${table}, $1)`, [
        JSON.stringify(rows.map((r) => scrubRow(table, r, botIds))),
      ]);
      offset += rows.length;
    }
    console.log(`${table}: ${offset} rows`);
  }
  for (const [table, col] of SEQUENCES) {
    await dst.exec(
      `SELECT setval(pg_get_serial_sequence('${table}', '${col}'), COALESCE((SELECT max(${col}) FROM ${table}), 0) + 1, false)`,
    );
  }
  await dst.exec("REFRESH MATERIALIZED VIEW gap");
  await dst.exec("VACUUM ANALYZE");

  const blob = await dst.dumpDataDir("gzip");
  const out = path.resolve(__dirname, "../data/snapshot.tar.gz");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(await blob.arrayBuffer()));
  console.log(`Wrote ${out} (${(fs.statSync(out).size / 1e6).toFixed(1)} MB)`);
  await src.end();
  await dst.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
