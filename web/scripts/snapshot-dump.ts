import type { PGlite } from "@electric-sql/pglite";

/**
 * The database's files as the gzipped snapshot. Bulk loading leaves write-ahead log segments ready
 * for reuse, 180 MB of them after a full import, which would ship with the snapshot and sit in the
 * memory of every server that loads it. So use them up first, and delete instead of reusing them.
 */
export async function dumpSnapshot(db: PGlite): Promise<Buffer> {
  await db.exec("SET wal_recycle = off");
  for (let i = 0; i < 100; i++) {
    await db.exec("SELECT pg_switch_wal()");
    await db.exec("CHECKPOINT");
    const [{ n }] = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_ls_waldir()")).rows;
    if (n <= 2) break;
  }
  const blob = await db.dumpDataDir("gzip");
  return Buffer.from(await blob.arrayBuffer());
}
