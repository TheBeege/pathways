/**
 * Apply any new db/migrations/*.sql files to the bundled PGlite snapshot (data/snapshot.tar.gz),
 * so demo deployments and e2e tests get schema changes without a full re-import.
 *
 *   pnpm snapshot:migrate
 */
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { dumpSnapshot } from "./snapshot-dump";

async function main() {
  const file = path.join(process.cwd(), "data", "snapshot.tar.gz");
  const dir = path.join(process.cwd(), "..", "db", "migrations");
  const db = await PGlite.create({ loadDataDir: new Blob([fs.readFileSync(file)]) });
  const done = new Set((await db.query<{ name: string }>("SELECT name FROM schema_migration")).rows.map((r) => r.name));
  const pending = fs.readdirSync(dir).filter((f) => f.endsWith(".sql") && !done.has(f)).sort();
  if (!pending.length) {
    console.log("Snapshot is up to date.");
    await db.close();
    return;
  }
  for (const name of pending) {
    await db.transaction(async (tx) => {
      await tx.exec(fs.readFileSync(path.join(dir, name), "utf8"));
      await tx.query("INSERT INTO schema_migration (name) VALUES ($1)", [name]);
    });
    console.log(`Applied ${name}`);
  }
  const packed = await dumpSnapshot(db);
  fs.writeFileSync(file, packed);
  console.log(`Wrote ${file}`);
  await db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
