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
import { dumpSnapshot } from "./snapshot-dump";

/** Imported data, and what is computed from it. Every other public table must be in PRIVATE_TABLES. */
const TABLES = [
  "schema_migration",
  "content_version",
  "source",
  "source_load",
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
  "evidence_type",
  "pathway_layout",
  "pathway_route_step",
  "pathway_summary",
  "gene_expression",
  "gene_kinetics",
  "gene_disease",
  "xref_pathway",
  "literature_search",
  "paper",
  "landscape_snapshot",
  "enzyme_hint",
  "human_absence",
  "model_check",
  "transport_driver",
  "upstream_change",
  "human_molecule",
  "missing_reaction",
  "molecule_energy",
  "reaction_energy",
  "prediction",
  "prediction_benchmark",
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
  // Rows were checked where they came from; skip foreign keys so table order doesn't matter.
  await dst.exec(`SET session_replication_role = replica`);
  // Migrations may seed rows; the source database is the truth.
  for (const table of [...TABLES].reverse()) await dst.exec(`DELETE FROM ${table}`);

  const leaked = TABLES.filter((t) => PRIVATE_TABLES.has(t));
  if (leaked.length) throw new Error(`Refusing to copy private tables into the public snapshot: ${leaked.join(", ")}`);
  const known = new Set([...TABLES, ...PRIVATE_TABLES]);
  const unsorted = (await src.unsafe(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'`))
    .map((r) => r.t as string)
    .filter((t) => !known.has(t));
  if (unsorted.length) {
    throw new Error(`Add to TABLES here or to PRIVATE_TABLES in snapshot-privacy.ts: ${unsorted.join(", ")}`);
  }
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
  await dst.exec(`SET session_replication_role = origin`);
  const serials = await dst.query<{ t: string; c: string }>(
    `SELECT table_name AS t, column_name AS c FROM information_schema.columns
      WHERE table_schema = 'public' AND column_default LIKE 'nextval(%'`,
  );
  for (const { t, c } of serials.rows) {
    await dst.exec(`SELECT setval(pg_get_serial_sequence('${t}', '${c}'), COALESCE((SELECT max(${c}) FROM ${t}), 0) + 1, false)`);
  }
  await dst.exec("REFRESH MATERIALIZED VIEW gap");
  await dst.exec("REFRESH MATERIALIZED VIEW gap_left_out");
  await dst.exec("VACUUM ANALYZE");

  const packed = await dumpSnapshot(dst);
  const out = path.resolve(__dirname, "../data/snapshot.tar.gz");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, packed);
  console.log(`Wrote ${out} (${(fs.statSync(out).size / 1e6).toFixed(1)} MB)`);
  await src.end();
  await dst.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
